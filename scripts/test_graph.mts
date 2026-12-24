/**
 * Tests for the graph engine, the board and the API routes.
 * Run with: node --test scripts/test_graph.mts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";
import type { BoardLink, Edge, Entity, EntityType, FairFile, GraphData, GraphFile, PuzzleSet, Role } from "../lib/types";

const root = new URL("../", import.meta.url);
const readData = (name: string) =>
  JSON.parse(readFileSync(new URL(`data/${name}`, root), "utf8")) as unknown;

const movie = (id: string, name: string, popularity = 1): Entity => ({
  id,
  name,
  type: "movie",
  year: 2000,
  popularity,
});
const person = (id: string, name: string, popularity = 1): Entity => ({
  id,
  name,
  type: "person",
  primaryRole: "actor",
  popularity,
});

function buildData(entities: Entity[], credits: [string, string, Role[]?][]): GraphData {
  const adjacency: Record<string, Edge[]> = Object.fromEntries(entities.map((e) => [e.id, []]));
  const defaultRoles: Role[] = ["ACTED IN"];
  for (const [a, b, roles = defaultRoles] of credits) {
    adjacency[a].push({ to: b, roles });
    adjacency[b].push({ to: a, roles });
  }
  return { entities, adjacency };
}

// p1 - m1 - p2 - m2 - p3, plus the longer p1 - m3 - p4 - m4 - p5 - m2, and an island.
const fixture = buildData(
  [
    person("p1", "Ann One"),
    person("p2", "Bob Two"),
    person("p3", "Cy Three"),
    person("p4", "Di Four"),
    person("p5", "Ed Five"),
    person("p9", "Lone Star"),
    movie("m1", "First"),
    movie("m2", "Second"),
    movie("m3", "Third"),
    movie("m4", "Fourth"),
    movie("m9", "Island"),
  ],
  [
    ["p1", "m1", ["ACTED IN", "DIRECTED"]],
    ["p2", "m1"],
    ["p2", "m2"],
    ["p3", "m2"],
    ["p1", "m3"],
    ["p4", "m3"],
    ["p4", "m4"],
    ["p5", "m4"],
    ["p5", "m2"],
    ["p9", "m9"],
  ],
);

// Lets Node load the app's modules as written: "@/" aliases, extensionless
// imports, and JSON without an import attribute.
interface Resolved {
  url: string;
  format?: string;
  shortCircuit?: boolean;
  importAttributes?: Record<string, string>;
}
interface Hooks {
  resolve(
    specifier: string,
    context: { parentURL?: string },
    next: (specifier: string, context: object) => Resolved,
  ): Resolved;
}
// @types/node 20 predates registerHooks.
const { registerHooks } = nodeModule as unknown as { registerHooks(hooks: Hooks): void };
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/data/")) {
      return {
        url: new URL(specifier.slice(2), root).href,
        format: "json",
        importAttributes: { type: "json" },
        shortCircuit: true,
      };
    }
    // connection() only works inside a running Next server.
    if (specifier === "next/server") {
      return {
        url: "data:text/javascript,export async function connection() {}",
        format: "module",
        shortCircuit: true,
      };
    }
    if (specifier.startsWith("@/")) return next(new URL(`${specifier.slice(2)}.ts`, root).href, context);
    if (specifier === "./types") return next("./types.ts", context);
    return next(specifier, context);
  },
});

const graphFile = readData("graph.json") as GraphFile;
const fairFile = readData("fair.json") as FairFile;

/** Reference decoder, independent of the engine. */
function plainDecode(ids: string[], links: number[]): Record<string, Edge[]> {
  const names: Role[] = ["ACTED IN", "DIRECTED", "COMPOSED FOR"];
  const adjacency: Record<string, Edge[]> = {};
  for (let i = 0; i < links.length; i += 3) {
    const bits = links[i + 2];
    const roles = names.filter((_, n) => Math.floor(bits / 2 ** n) % 2 === 1);
    const [a, b] = [ids[links[i]], ids[links[i + 1]]];
    (adjacency[a] ??= []).push({ to: b, roles });
    (adjacency[b] ??= []).push({ to: a, roles });
  }
  return adjacency;
}

const load = (path: string): Promise<unknown> => import(new URL(path, root).href);
const { createGraph, decodeLinks, getGraph, normalizeName } = (await load(
  "lib/graph.ts",
)) as typeof import("../lib/graph");
const { DIFFICULTIES, LEVELS, MAX_GUESSES, MIN_ROUTES } = (await load(
  "lib/types.ts",
)) as typeof import("../lib/types");
const { boardPath, visibleLinks } = (await load("lib/board.ts")) as typeof import("../lib/board");
const { boardHeight, layoutBoard, labelWidth } = (await load(
  "components/layout.ts",
)) as typeof import("../components/layout");
type Graph = ReturnType<typeof createGraph>;

function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const surveyed = new WeakMap<GraphData["adjacency"], Map<string, Map<string, number>>>();

/** Reference implementation, independent of the engine. Remembers its answers. */
function plainBfs(data: Pick<GraphData, "adjacency">, start: string): Map<string, number> {
  if (!surveyed.has(data.adjacency)) surveyed.set(data.adjacency, new Map());
  const answers = surveyed.get(data.adjacency)!;
  if (!answers.has(start)) answers.set(start, searchFrom(data, start));
  return answers.get(start)!;
}

function searchFrom(data: Pick<GraphData, "adjacency">, start: string): Map<string, number> {
  const distances = new Map([[start, 0]]);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    for (const { to } of data.adjacency[queue[i]] ?? []) {
      if (distances.has(to)) continue;
      distances.set(to, distances.get(queue[i])! + 1);
      queue.push(to);
    }
  }
  return distances;
}

/** How many shortest routes lead to `to`, counted backwards from it. */
function plainRoutes(data: Pick<GraphData, "adjacency">, distances: Map<string, number>, to: string) {
  const counts = new Map<string, number>();
  const count = (id: string): number => {
    const distance = distances.get(id)!;
    if (distance === 0) return 1;
    if (!counts.has(id)) {
      const before = data.adjacency[id].filter((e) => distances.get(e.to) === distance - 1);
      counts.set(id, before.reduce((sum, e) => sum + count(e.to), 0));
    }
    return counts.get(id)!;
  };
  return count(to);
}

function checkRoute(data: GraphData, graph: Graph, from: string, to: string, distances: Map<string, number>) {
  const route = graph.bestRoute(from, to);
  const expected = distances.get(to);
  if (expected === undefined) {
    assert.equal(route, null);
    return;
  }
  assert.ok(route, `${from} -> ${to} should be reachable`);
  const { path, routes } = route;
  assert.equal(path.length - 1, expected, `${from} -> ${to}`);
  assert.equal(routes, plainRoutes(data, distances, to), `routes ${from} -> ${to}`);
  assert.equal(path[0].entity.id, from);
  assert.equal(path.at(-1)!.entity.id, to);
  assert.equal(path[0].rolesFromPrevious, null);
  for (let i = 1; i < path.length; i++) {
    const edge: Edge | undefined = data.adjacency[path[i - 1].entity.id].find((e) => e.to === path[i].entity.id);
    assert.ok(edge, "consecutive steps share a credit");
    assert.deepEqual(path[i].rolesFromPrevious, edge.roles);
  }
}

function randomData(
  random: () => number,
  movies: number,
  people: number,
  credits: number,
): GraphData {
  const entities = [
    ...Array.from({ length: movies }, (_, i) => movie(`m${i}`, `Movie ${i}`, i)),
    ...Array.from({ length: people }, (_, i) => person(`p${i}`, `Person ${i}`, i)),
  ];
  const pairs = new Set<string>();
  for (let i = 0; i < credits; i++) {
    pairs.add(`p${Math.floor(random() * people)} m${Math.floor(random() * movies)}`);
  }
  return buildData(
    entities,
    [...pairs].map((pair) => pair.split(" ") as [string, string]),
  );
}

function checkPuzzleSet(data: GraphData, set: PuzzleSet, fair: Pick<GraphData, "adjacency"> = data) {
  const ids = new Set<string>();
  const endpoints = new Set<string>();
  for (const difficulty of DIFFICULTIES) {
    const { par, start, target } = LEVELS[difficulty];
    const puzzle = set[difficulty];
    assert.equal(puzzle.difficulty, difficulty);
    assert.equal(puzzle.par, par);
    assert.deepEqual([puzzle.start.type, puzzle.target.type], [start, target]);
    // Par is every circle between the two ends, and nothing in the full data beats it.
    assert.equal(plainBfs(data, puzzle.start.id).get(puzzle.target.id), par + 1);
    const known = plainBfs(fair, puzzle.start.id);
    assert.equal(known.get(puzzle.target.id), par + 1);
    assert.ok(plainRoutes(fair, known, puzzle.target.id) >= MIN_ROUTES);
    ids.add(puzzle.id);
    endpoints.add(puzzle.start.id).add(puzzle.target.id);
  }
  assert.equal(ids.size, 3);
  assert.equal(endpoints.size, 6);
}

test("bestRoute on the fixture matches plain BFS for every pair", () => {
  const graph = createGraph(fixture);
  for (const a of fixture.entities) {
    const distances = plainBfs(fixture, a.id);
    for (const b of fixture.entities) checkRoute(fixture, graph, a.id, b.id, distances);
  }
  assert.equal(graph.bestRoute("p1", "p1")?.path.length, 1);
  assert.equal(graph.bestRoute("p1", "p9"), null);
  assert.equal(graph.bestRoute("p1", "nope"), null);
});

test("bestRoute on seeded random graphs matches plain BFS", () => {
  const random = seededRandom(1);
  for (let round = 0; round < 60; round++) {
    const data = randomData(random, 25, 40, 40 + round * 2);
    const graph = createGraph(data);
    for (const a of data.entities) {
      const distances = plainBfs(data, a.id);
      for (const b of data.entities) checkRoute(data, graph, a.id, b.id, distances);
    }
  }
});

test("bestRoute prefers the best-known names among equally short routes", () => {
  const data = buildData(
    [person("a", "A"), person("b", "B"), movie("dull", "Dull"), movie("hit", "Hit")],
    [["a", "dull"], ["b", "dull"], ["a", "hit"], ["b", "hit"]],
  );
  const { adjacency } = data;
  const graph = createGraph(data, { ids: ["hit", "dull", "a", "b"], adjacency, ends: ["a", "b"] });
  const { path, routes } = graph.bestRoute("a", "b")!;
  assert.deepEqual(path.map((step) => step.entity.id), ["a", "hit", "b"]);
  assert.equal(routes, 2);
});

test("best routes stay in the fair set; guesses use everything", () => {
  const all = buildData(
    [person("a", "A"), person("b", "B"), person("c", "C"), movie("m1", "One"), movie("m2", "Two"), movie("cameo", "Cameo")],
    [["a", "m1"], ["b", "m1"], ["b", "m2"], ["c", "m2"], ["a", "cameo"], ["c", "cameo"]],
  );
  const adjacency = structuredClone(all.adjacency);
  delete adjacency.cameo;
  for (const id of ["a", "c"]) adjacency[id] = adjacency[id].filter((edge) => edge.to !== "cameo");
  const graph = createGraph(all, { ids: Object.keys(adjacency), adjacency, ends: ["a", "c"] });
  assert.equal(graph.bestRoute("a", "c")!.path.length - 1, 4);
  assert.equal(graph.bestRoute("a", "cameo"), null);
  assert.deepEqual(graph.getBoardLink("a", "cameo"), { from: "a", to: "cameo", roles: ["ACTED IN"] });
  assert.deepEqual(graph.search("cameo").map((r) => r.id), ["cameo"]);
});

test("co-stars get a hint, without saying which movie", () => {
  const graph = createGraph(fixture);
  assert.deepEqual(graph.getBoardLink("p1", "p2"), { from: "p1", to: "p2", roles: [] });
  assert.equal(graph.getBoardLink("p1", "p3"), null);
  assert.equal(graph.getBoardLink("m1", "m2"), null, "movies sharing a person are not linked");
  assert.equal(graph.getBoardLink("p1", "p1x"), null);
  assert.deepEqual(graph.getBoardLink("m1", "p1")?.roles, ["ACTED IN", "DIRECTED"]);
});

test("decodeLinks reads role bits in both directions", () => {
  assert.deepEqual(decodeLinks(["m", "p", "q"], [0, 1, 3, 0, 2, 4]), {
    m: [{ to: "p", roles: ["ACTED IN", "DIRECTED"] }, { to: "q", roles: ["COMPOSED FOR"] }],
    p: [{ to: "m", roles: ["ACTED IN", "DIRECTED"] }],
    q: [{ to: "m", roles: ["COMPOSED FOR"] }],
  });
});

test("search tells people with the same name apart", () => {
  const data = buildData(
    [person("t1", "Tom Holland", 9), person("t2", "Tom Holland", 5), person("x", "Tom Hanks"),
      movie("s", "Spider", 9), movie("c", "Chucky", 5), movie("c2", "Minor", 1)],
    [["t1", "s"], ["t2", "c2"], ["t2", "c"], ["x", "s"]],
  );
  const graph = createGraph(data);
  assert.deepEqual(graph.search("tom holland").map((r) => r.knownFor), ["Spider", "Chucky"]);
  assert.equal(graph.search("tom hanks")[0].knownFor, undefined);
});

test("boardPath joins start and target in any order, ignoring loose circles", () => {
  const link = (from: string, to: string): BoardLink => ({ from, to, roles: ["ACTED IN"] });
  assert.equal(boardPath([], "s", "t"), null);
  assert.equal(boardPath([link("a", "s"), link("b", "t"), link("c", "d")], "s", "t"), null);
  assert.deepEqual(boardPath([link("b", "t"), link("a", "s"), link("b", "a")], "s", "t"), ["s", "a", "b", "t"]);
  assert.deepEqual(boardPath([link("a", "s"), link("b", "a"), link("t", "b"), link("a", "t")], "s", "t"), ["s", "a", "t"]);
});

test("hints never win, and give way once credits join the same two", () => {
  const hint = (from: string, to: string): BoardLink => ({ from, to, roles: [] });
  const credit = (from: string, to: string): BoardLink => ({ from, to, roles: ["DIRECTED"] });
  const apart = [hint("b", "a"), credit("a", "s"), credit("t", "b")];
  assert.equal(boardPath(apart, "s", "t"), null);
  assert.deepEqual(visibleLinks(apart), apart);
  const named = [...apart, credit("m", "a"), credit("m", "b")];
  assert.deepEqual(boardPath(named, "s", "t"), ["s", "a", "m", "b", "t"]);
  assert.deepEqual(visibleLinks(named), named.slice(1));
  // Joined the long way round, the hint has still done its job.
  const around = [hint("c", "a"), credit("m", "a"), credit("m", "b"), credit("n", "b"), credit("n", "c")];
  assert.deepEqual(visibleLinks(around), around.slice(1));
});

test("board layout keeps full boards apart, in bounds and unambiguous", (t) => {
  const random = seededRandom(5);
  const ids = ["s", "t", ...Array.from({ length: MAX_GUESSES }, (_, i) => `g${i}`)];
  /** Every guess links to up to `most` earlier circles. */
  const board = (most: number, roles: Role[]) =>
    ids.slice(2).flatMap((from, i) =>
      ids
        .slice(0, i + 2)
        .sort(() => random() - 0.5)
        .slice(0, Math.floor(random() * (most + 1)))
        .map((to): BoardLink => ({ from, to, roles })),
    );
  const kinds = { credits: () => board(2, ["ACTED IN"]), "co-stars": () => board(ids.length, []) };
  for (const [kind, deal] of Object.entries(kinds)) {
    for (const width of [1104, 700, 343]) {
      const rounds = kind === "credits" ? 8 : 2;
      let [tight, covered, slowest] = [0, 0, 0];
      for (let round = 0; round < rounds; round++) {
        const links = deal();
        const started = performance.now();
        const points = layoutBoard(ids, links, width);
        slowest = Math.max(slowest, performance.now() - started);
        for (const [id, p] of points) {
          const half = labelWidth(width) / 2;
          assert.ok(p.x >= half && p.x <= width - half);
          assert.ok(p.y > 28 && p.y < boardHeight(width, MAX_GUESSES) - 28);
          for (const [other, q] of points) {
            if (id < other) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) >= 60, `${id} overlaps ${other}`);
          }
        }
        // The same board earlier in the game: nothing has moved since.
        for (let guesses = 1; guesses < MAX_GUESSES; guesses++) {
          const early = ids.slice(0, guesses + 2);
          const before = layoutBoard(early, links.filter((l) => early.includes(l.from)), width);
          for (const [id, p] of before) {
            assert.deepEqual(points.get(id), p, "circles never move");
            assert.ok(p.y < boardHeight(width, guesses) - 28, "the board has grown enough");
          }
        }
        for (const [id, p] of points) {
          for (const [other, q] of points) {
            // A one-line name sits 34 to 50 px below its circle's centre.
            if (other !== id && Math.abs(p.x - q.x) < labelWidth(width) / 2 + 20 && q.y - p.y > 8 && q.y - p.y < 76) covered++;
          }
          for (const { from, to } of visibleLinks(links)) {
            if (from === id || to === id) continue;
            const [a, b] = [points.get(from)!, points.get(to)!];
            const [dx, dy] = [b.x - a.x, b.y - a.y];
            const u = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
            if (Math.hypot(p.x - a.x - u * dx, p.y - a.y - u * dy) < 28) tight++;
          }
        }
      }
      t.diagnostic(`${kind}, ${width}px: ${tight} lines pass through an unrelated circle on ${rounds} boards, ${covered} names covered; slowest full layout ${slowest.toFixed(0)} ms`);
      // A crowd of co-stars can't avoid it, but credits must stay readable.
      if (kind === "credits") assert.ok(tight <= rounds / 4);
      assert.ok(covered <= rounds, "names stay readable");
      assert.ok(slowest < 2000, "a full layout must not freeze the page");
    }
  }
});

test("lookups ignore Object.prototype keys and reject dangling edges", () => {
  const graph = createGraph(fixture);
  for (const id of ["__proto__", "constructor", "toString", ""]) {
    assert.equal(graph.getEntity(id), undefined);
    assert.deepEqual(graph.getNeighbors(id), []);
    assert.equal(graph.getEdge(id, "m1"), undefined);
    assert.equal(graph.getEdge("p1", id), undefined);
  }
  assert.deepEqual(graph.getEdge("m1", "p1")?.roles, ["ACTED IN", "DIRECTED"]);
  assert.throws(() =>
    createGraph({ entities: [], adjacency: { p1: [{ to: "m1", roles: ["ACTED IN"] }] } }),
  );
});

test("search normalizes and ranks", () => {
  const graph = createGraph({
    entities: [
      movie("walle", "WALL·E", 50),
      movie("sm", "Spider-Man", 40),
      movie("smnwh", "Spider-Man: No Way Home", 90),
      movie("tasm", "The Amazing Spider-Man", 95),
      movie("dlu", "Don't Look Up", 30),
      movie("up", "Up", 5),
      movie("upgrade", "Upgrade", 10),
      movie("upstream", "Upstream Color", 20),
      movie("cup", "Tin Cupid", 1000),
      person("penelope", "Penélope Cruz", 10),
      person("jorgen", "Jørgen Łęcki", 10),
      person("ae", "Æon Strauß", 10),
      person("jj", "J.J. Abrams", 10),
      person("upton", "Kate Upton", 10),
    ],
    adjacency: {},
  });
  const ids = (query: string, type?: EntityType, limit?: number) =>
    graph.search(query, type, limit).map((entity) => entity.id);

  for (const query of ["wall-e", "WALL·E", "wall e", "walle", " Wall•E "]) {
    assert.deepEqual(ids(query), ["walle"], query);
  }
  for (const query of ["spider man", "spider-man", "spiderman", "SPIDER  MAN"]) {
    assert.deepEqual(ids(query), ["sm", "smnwh", "tasm"], query);
  }
  assert.deepEqual(ids("dont look up"), ["dlu"]);
  assert.deepEqual(ids("don’t look"), ["dlu"]);
  assert.deepEqual(ids("penelope"), ["penelope"]);
  assert.deepEqual(ids("PENÉLOPE cruz"), ["penelope"]);
  assert.deepEqual(ids("jorgen lecki"), ["jorgen"]);
  assert.deepEqual(ids("aeon strauss"), ["ae"]);
  assert.deepEqual(ids("jj abrams"), ["jj"]);
  // Exact, name prefix (by popularity), word prefix (by popularity), substring.
  assert.deepEqual(ids("up"), ["up", "upstream", "upgrade", "dlu", "upton", "cup"]);
  assert.deepEqual(ids("up", "person"), ["upton"]);
  assert.deepEqual(ids("up", undefined, 2), ["up", "upstream"]);
  for (const query of ["", "   ", "!!!", "zzzz"]) assert.deepEqual(ids(query), [], query);
  assert.equal(normalizeName("  Æ & ß! "), "ae and ss");
});

test("puzzle sets have a true par and enough routes on a synthetic graph", () => {
  const random = seededRandom(7);
  const data = randomData(random, 300, 200, 900);
  const graph = createGraph(data);
  for (let i = 0; i < 100; i++) checkPuzzleSet(data, graph.generatePuzzleSet(random));
});

test("puzzle generation refuses a shortcut outside the fair set, and too few routes", () => {
  assert.throws(() => createGraph(fixture).generatePuzzleSet(), /No fair easy puzzle/);
  // Three routes a - m? - p? - target, which only count while nothing is shorter.
  const middle = [1, 2, 3];
  const entities = [person("a", "A"), movie("target", "Target"), person("cameo", "Cameo"),
    ...middle.flatMap((i) => [movie(`m${i}`, `M${i}`), person(`p${i}`, `P${i}`)])];
  const credits = middle.flatMap((i): [string, string][] => [["a", `m${i}`], [`p${i}`, `m${i}`], [`p${i}`, "target"]]);
  const known = buildData(entities, credits);
  const fair = { ids: entities.map((e) => e.id), adjacency: known.adjacency, ends: ["a", "target"] };
  const error = (all: GraphData) => {
    try {
      createGraph(all, fair).generatePuzzleSet();
    } catch (e) {
      return (e as Error).message;
    }
  };
  assert.match(error(known)!, /medium/, "easy works, and the two ends are then used up");
  assert.match(error(buildData(entities, [...credits, ["a", "target"]]))!, /easy/);
});

test("API routes", async () => {
  const guess = (await load("app/api/guess/route.ts")) as typeof import("../app/api/guess/route");
  const path = (await load("app/api/path/route.ts")) as typeof import("../app/api/path/route");
  const search = (await load("app/api/search/route.ts")) as typeof import("../app/api/search/route");
  const puzzles = (await load("app/api/puzzles/route.ts")) as typeof import("../app/api/puzzles/route");
  const graph = getGraph();
  const get = async (handler: (request: Request) => Promise<Response>, query: string) => {
    const response = await handler(new Request(`http://localhost/api?${query}`));
    return { status: response.status, body: await response.json() };
  };
  const post = async (body: unknown) => {
    const response = await guess.POST(
      new Request("http://localhost/api/guess", {
        method: "POST",
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
    );
    return { status: response.status, body: await response.json() };
  };

  const current = graph.entities.find((e) => e.type === "person" && graph.getNeighbors(e.id).length > 1)!;
  const [edge, second] = graph.getNeighbors(current.id);
  const linked = new Set(graph.getNeighbors(current.id).map((e) => e.to));
  const stranger = graph.entities.find((e) => e.type === "movie" && !linked.has(e.id))!;
  const good = {
    startId: edge.to,
    targetId: second.to,
    boardIds: [edge.to, second.to, stranger.id],
    guessedId: current.id,
  };

  assert.deepEqual(await post(good), {
    status: 200,
    body: {
      entity: graph.getEntity(current.id),
      links: [edge, second].map(({ to, roles }) => ({ from: current.id, to, roles })),
      solved: true,
      miss: false,
    },
  });
  // The middle can be on the board first: the last guess then closes the gap.
  const closing = await post({
    startId: stranger.id, targetId: edge.to, boardIds: [stranger.id, edge.to, current.id],
    guessedId: second.to,
  });
  assert.equal(closing.body.solved, false);
  assert.deepEqual(closing.body.links.map((l: BoardLink) => l.to), [current.id]);
  // Same type and nothing shared: accepted, but no lines.
  const loose = await post({ ...good, boardIds: [edge.to, second.to], guessedId: stranger.id });
  assert.deepEqual([loose.status, loose.body.links, loose.body.solved, loose.body.miss], [200, [], false, true]);

  const badBodies = ["{", "", "null", "[]", '"x"', "1", {}, { ...good, startId: 1 },
    { ...good, boardIds: "x" }, { ...good, boardIds: [edge.to] }, { ...good, boardIds: [edge.to, second.to, 3] },
    { ...good, boardIds: [edge.to, second.to, edge.to] }, { ...good, guessedId: edge.to },
    { ...good, boardIds: [edge.to, second.to, ...Array.from({ length: MAX_GUESSES }, (_, i) => `x${i}`)] }];
  for (const body of badBodies) {
    const result = await post(body);
    assert.equal(result.status, 400, JSON.stringify(body));
    assert.equal(typeof result.body.error, "string");
  }
  assert.equal((await post({ ...good, guessedId: "constructor" })).status, 404);
  assert.equal((await post({ ...good, boardIds: [...good.boardIds, "__proto__"] })).status, 404);

  assert.equal((await get(search.GET, "q=a&type=dog")).status, 400);
  assert.deepEqual((await get(search.GET, "")).body, { results: [] });
  assert.equal((await get(search.GET, `q=${"a".repeat(5000)}`)).status, 200);
  const found = await get(search.GET, `q=${encodeURIComponent(current.name)}&type=person`);
  assert.equal(found.body.results[0].name, current.name);

  const [fairMovie, fairPerson] = fairFile.links.map((index) => fairFile.ids[index]);
  assert.equal((await get(path.GET, `from=${fairMovie}`)).status, 400);
  assert.equal((await get(path.GET, `from=${fairMovie}&to=__proto__`)).status, 404);
  assert.equal((await get(path.GET, `from=${fairMovie}&to=${fairPerson}`)).body.path.length, 2);
  assert.equal((await get(path.GET, `from=${fairMovie}&to=${fairMovie}`)).body.path.length, 1);

  // Reported by players: co-stars connect, and the answer doesn't give the movie away.
  const [diCaprio, deNiro, tatum, deadpool] = ["nm0000138", "nm0000134", "nm1475594", "tt6263850"];
  const coStars = await post({
    startId: diCaprio, targetId: deadpool, boardIds: [diCaprio, deadpool], guessedId: deNiro,
  });
  assert.deepEqual(coStars.body.links, [{ from: deNiro, to: diCaprio, roles: [] }]);
  assert.deepEqual([coStars.body.miss, coStars.body.solved], [false, false]);
  const cameo = await post({
    startId: diCaprio, targetId: deadpool, boardIds: [diCaprio, deadpool], guessedId: tatum,
  });
  assert.ok(cameo.body.links.some((l: BoardLink) => l.to === deadpool && l.roles[0] === "ACTED IN"));

  // Robert De Niro alone used to win Matt Damon to Heat. The Good Shepherd has to be named too.
  const [damon, heat, shepherd] = ["nm0000354", "tt0113277", "tt0343737"];
  const ends = { startId: damon, targetId: heat };
  assert.equal((await post({ ...ends, boardIds: [damon, heat], guessedId: deNiro })).body.solved, false);
  assert.equal((await post({ ...ends, boardIds: [damon, heat, deNiro], guessedId: shepherd })).body.solved, true);
  assert.equal((await post({ ...ends, boardIds: [damon, heat, shepherd], guessedId: deNiro })).body.solved, true);

  const response = await puzzles.GET();
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(Object.keys(body).sort(), [...DIFFICULTIES].sort());
});

test("real data", async (t) => {
  const data: GraphData = {
    entities: graphFile.entities,
    adjacency: plainDecode(graphFile.entities.map((e) => e.id), graphFile.links),
  };
  const fair = { adjacency: plainDecode(fairFile.ids, fairFile.links) };
  const graph = getGraph();
  const random = seededRandom(42);

  await t.test("every edge is person-movie, has roles and is symmetric", () => {
    assert.equal(new Set(data.entities.map((e) => e.id)).size, data.entities.length);
    for (const [id, edges] of Object.entries(data.adjacency)) {
      assert.deepEqual(graph.getNeighbors(id), edges);
      assert.ok(edges.length > 1, "no dead ends");
      for (const { to, roles } of edges) {
        assert.notEqual(graph.getEntity(id)!.type, graph.getEntity(to)!.type);
        assert.ok(roles.length > 0);
      }
    }
  });

  await t.test("bestRoute matches plain BFS over the fair set", () => {
    for (let i = 0; i < 40; i++) {
      const from = fairFile.ids[Math.floor(random() * fairFile.ids.length)];
      const distances = plainBfs(fair, from);
      for (let j = 0; j < 100; j++) {
        const to = fairFile.ids[Math.floor(random() * fairFile.ids.length)];
        checkRoute({ ...data, ...fair }, graph, from, to, distances);
      }
    }
  });

  await t.test("100 puzzle sets", (t) => {
    const counts: Record<string, number> = {};
    const started = performance.now();
    const sets = Array.from({ length: 100 }, () => graph.generatePuzzleSet(random));
    t.diagnostic(`${((performance.now() - started) / 100).toFixed(1)} ms per set`);
    const ends = new Set(fairFile.ends);
    const pairs = new Set<string>();
    for (const set of sets) {
      checkPuzzleSet(data, set, fair);
      for (const { start, target } of Object.values(set)) {
        assert.ok(ends.has(start.id) && ends.has(target.id));
        assert.equal(graph.getBoardLink(start.id, target.id), null);
        for (const { id } of [start, target]) counts[id] = (counts[id] ?? 0) + 1;
        pairs.add([start.id, target.id].sort().join());
      }
    }
    t.diagnostic(`${Object.keys(counts).length} different starts and targets`);
    t.diagnostic(`${pairs.size} different pairs in 300 puzzles`);
    assert.ok(Object.keys(counts).length > 120);
    assert.ok(pairs.size > 280);
  });
});
