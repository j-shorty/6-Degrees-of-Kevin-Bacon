/**
 * Tests for the graph engine, the board, the scoring and the API routes.
 * Run with: node --test scripts/test_graph.mts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";
import type { BoardLink, Entity, FairFile, GraphFile, PuzzleSet } from "../lib/types";

const root = new URL("../", import.meta.url);
const readData = (name: string) =>
  JSON.parse(readFileSync(new URL(`data/${name}`, root), "utf8")) as unknown;

const movie = (id: string, name = id, popularity = 1): Entity => ({ id, name, type: "movie", year: 2000, popularity });
const person = (id: string, name = id, popularity = 1): Entity => ({ id, name, type: "person", popularity });

/** Casts written as "movie: actor actor". Earlier names are better known. */
function files(casts: string[], ends: string[], entities?: Entity[]): [GraphFile, FairFile] {
  const parsed = casts.map((line) => line.split(": ")).map(([m, actors]) => ({ m, actors: actors.split(" ") }));
  const movies = parsed.map(({ m }) => m);
  const people = [...new Set(parsed.flatMap(({ actors }) => actors))];
  const ids = [...movies, ...people];
  const links = parsed.flatMap(({ m, actors }) => actors.flatMap((a) => [ids.indexOf(m), ids.indexOf(a)]));
  const all = entities ?? [
    ...movies.map((id, i) => movie(id, id, movies.length - i)),
    ...people.map((id) => person(id)),
  ];
  const genres = Object.fromEntries(movies.map((id) => [id, ["Drama"]]));
  const mains = Object.fromEntries(parsed.map(({ m, actors }) => [m, actors]));
  return [{ entities: all, links }, { ids, links, ends, mains, genres }];
}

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
    if (specifier === "./types" || specifier === "./errors") return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});

const graphFile = readData("graph.json") as GraphFile;
const fairFile = readData("fair.json") as FairFile;

const load = (path: string): Promise<unknown> => import(new URL(path, root).href);
const { createGraph, getGraph, normalizeName } = (await load("lib/graph.ts")) as typeof import("../lib/graph");
const { DIFFICULTIES, LEVELS, MAX_GUESSES, PAR } = (await load("lib/types.ts")) as typeof import("../lib/types");
const { boardPath, mainLinks } = (await load("lib/board.ts")) as typeof import("../lib/board");
const { hintCost, pointsFor } = (await load("lib/score.ts")) as typeof import("../lib/score");
const { boardHeight, layoutBoard, labelWidth } = (await load(
  "components/layout.ts",
)) as typeof import("../components/layout");

function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Reference decoder, independent of the engine. */
function plainCredits(ids: string[], links: number[]): Record<string, string[]> {
  const credits: Record<string, string[]> = Object.fromEntries(ids.map((id) => [id, []]));
  for (let i = 0; i < links.length; i += 2) {
    credits[ids[links[i]]].push(ids[links[i + 1]]);
    credits[ids[links[i + 1]]].push(ids[links[i]]);
  }
  return credits;
}

/** Every "actor movie actor" that joins two movies, found the long way round. */
function plainRoutes(credits: Record<string, string[]>, start: string, target: string): string[] {
  const { mains } = fairFile;
  return mains[start].flatMap((a) =>
    credits[a].flatMap((m) =>
      m === start || m === target
        ? []
        : credits[m].filter((b) => b !== a && mains[target].includes(b)).map((b) => `${a} ${m} ${b}`),
    ),
  );
}
const pairsOf = (routes: string[]) => new Set(routes.map((r) => r.split(" ").filter((_, i) => i !== 1).join(" ")));

function checkPuzzleSet(all: Record<string, string[]>, fair: Record<string, string[]>, set: PuzzleSet) {
  const ends = new Set<string>();
  for (const difficulty of DIFFICULTIES) {
    const { start, target, ...puzzle } = set[difficulty];
    assert.equal(puzzle.difficulty, difficulty);
    // Par is two: one actor can't do it with any credit we know, and well-known pairs can.
    assert.ok(!all[start.id].some((id) => all[target.id].includes(id)), "one actor would be enough");
    const count = pairsOf(plainRoutes(fair, start.id, target.id)).size;
    const [fewest, most] = LEVELS[difficulty].routes;
    assert.ok(count >= fewest && count <= most, `${difficulty}: ${count} routes`);
    const [, a, m, b] = getGraph().bestRoute(start.id, target.id)!.path.map((e) => e.id);
    assert.ok([a, b].every((id) => fairFile.mains[m].includes(id)), "the optimal path needs a cameo");
    ends.add(start.id).add(target.id);
  }
  assert.equal(ends.size, 6);
}

test("bestRoute joins two movies through the best-known actors and movie", () => {
  const graph = createGraph(...files(
    ["hit: a b", "S: x a", "T: b y", "dull: a b x y", "S2: a"], ["S", "T", "S2"]));
  const route = graph.bestRoute("S", "T")!;
  assert.deepEqual(route.path.map((e) => e.id), ["S", "a", "hit", "b", "T"]);
  assert.equal(route.routes, 4, "one for each pair of actors");
  assert.equal(graph.bestRoute("S", "S2"), null, "one actor would do");
  assert.equal(graph.bestRoute("S", "nope"), null);
  assert.deepEqual(graph.hint("S", "T"), { year: 2000, genres: ["Drama"] });
});

test("optimal paths stay in the fair set; guesses use everything", () => {
  const [all] = files(["S: a c", "T: b c2", "m: a b", "old: c c2"], []);
  const [, fair] = files(["S: a", "T: b", "m: a b"], ["S", "T"]);
  const graph = createGraph(all, fair);
  assert.equal(graph.bestRoute("S", "T")!.routes, 1);
  assert.equal(graph.linkActors("c", "c2", ["S", "T"])?.movie?.id, "old");
});

test("optimal paths avoid cameos, and puzzles never depend on one", () => {
  const casts = ["famous: a1 a2 a3 b1 b2 b3", "S: a1 a2 a3", "T: b1 b2 b3", "minor: a3 b3"];
  const [all, fair] = files(casts, ["S", "T"]);
  fair.mains.famous = ["a1", "a2", "a3"];
  assert.deepEqual(createGraph(all, fair).bestRoute("S", "T")!.path.map((e) => e.id), ["S", "a3", "minor", "b3", "T"]);
  fair.mains.minor = [];
  assert.throws(() => createGraph(all, fair).generatePuzzleSet(), /No fair easy/);
});

test("board links: roles in the ends, and the best-known other movie two actors share", () => {
  const graph = createGraph(...files(["S: a b", "T: c", "one: a b", "two: a b c"], []));
  const ends = ["S", "T"];
  assert.deepEqual(graph.linkToEnd("a", "S"), { from: "a", to: "S", movie: null });
  assert.equal(graph.linkToEnd("a", "T"), null);
  assert.equal(graph.linkActors("a", "b", ends)?.movie?.id, "one");
  assert.equal(graph.linkActors("a", "c", ends)?.movie?.id, "two");
  assert.equal(graph.linkActors("a", "b", ["S", "one"])?.movie?.id, "two");
  assert.equal(graph.linkActors("a", "c", ["two", "S"]), null, "sharing only an end adds nothing");
  assert.equal(graph.linkActors("a", "nope", ends), null);
});

const film = movie("film");
const shares = (from: string, to: string): BoardLink => ({ from, to, movie: film });
const isIn = (from: string, to: string): BoardLink => ({ from, to, movie: null });

test("boardPath joins start and target in any order, ignoring loose circles", () => {
  assert.equal(boardPath([], "s", "t"), null);
  assert.equal(boardPath([isIn("a", "s"), isIn("b", "t"), shares("d", "c")], "s", "t"), null);
  assert.deepEqual(boardPath([isIn("b", "t"), isIn("a", "s"), shares("a", "b")], "s", "t"), ["s", "a", "b", "t"]);
  assert.deepEqual(boardPath([isIn("a", "s"), shares("b", "a"), isIn("c", "s"), isIn("c", "t")], "s", "t"), ["s", "c", "t"]);
});

test("mainLinks keeps lines that join something new, and never changes its mind", () => {
  const links = [isIn("a", "s"), shares("b", "a"), shares("c", "a"), shares("c", "b"), isIn("c", "s"), isIn("d", "t"), shares("d", "c"), shares("d", "b")];
  const main = [...mainLinks(links)];
  assert.deepEqual(main, [links[0], links[1], links[2], links[4], links[5], links[6]]);
  for (let i = 0; i <= links.length; i++) {
    assert.deepEqual([...mainLinks(links.slice(0, i))], main.filter((l) => links.indexOf(l) < i));
  }
});

test("points fall with extra guesses and the hint, but a win always scores", () => {
  assert.deepEqual(DIFFICULTIES.map((d) => pointsFor(d, PAR, false)), [100, 200, 300]);
  assert.deepEqual(DIFFICULTIES.map(hintCost), [25, 50, 75]);
  for (const d of DIFFICULTIES) {
    assert.equal(pointsFor(d, 1, false), LEVELS[d].points);
    for (let guesses = PAR; guesses <= MAX_GUESSES; guesses++) {
      const [plain, hinted] = [pointsFor(d, guesses, false), pointsFor(d, guesses, true)];
      assert.ok(Number.isInteger(plain) && Number.isInteger(hinted) && hinted > 0 && hinted < plain);
      if (guesses > PAR) assert.ok(plain < pointsFor(d, guesses - 1, false));
    }
  }
});

test("search finds only actors, tells namesakes apart, normalizes and ranks", () => {
  const entities = [movie("up", "Up", 99), movie("s", "Spider", 9), movie("c", "Chucky", 5), movie("c2", "Minor", 1),
    person("t1", "Tom Holland", 9), person("t2", "Tom Holland", 5), person("x", "Tom Hanks"),
    person("penelope", "Penélope Cruz"), person("jorgen", "Jørgen Łęcki"), person("ae", "Æon Strauß"),
    person("jj", "J.J. Abrams"), person("upton", "Kate Upton", 10), person("upshaw", "Upshaw Lee", 2), person("cup", "Tin Cupid", 1000)];
  const at = (id: string) => entities.findIndex((e) => e.id === id);
  const links = [["s", "t1"], ["c2", "t2"], ["c", "t2"], ["s", "x"]].flatMap(([m, a]) => [at(m), at(a)]);
  const graph = createGraph({ entities, links }, { ids: [], links: [], ends: [], mains: {}, genres: {} });
  const ids = (query: string, limit?: number) => graph.search(query, limit).map((e) => e.id);
  assert.deepEqual(graph.search("tom holland").map((r) => r.knownFor), ["Spider", "Chucky"]);
  assert.equal(graph.search("tom hanks")[0].knownFor, undefined);
  for (const query of ["penelope", "PENÉLOPE cruz", "  penelopecruz "]) assert.deepEqual(ids(query), ["penelope"]);
  assert.deepEqual(ids("jorgen lecki"), ["jorgen"]);
  assert.deepEqual(ids("aeon strauss"), ["ae"]);
  assert.deepEqual(ids("jj abrams"), ["jj"]);
  assert.deepEqual(ids("up"), ["upshaw", "upton", "cup"], "prefix, word prefix, substring");
  assert.deepEqual(ids("up", 2), ["upshaw", "upton"]);
  for (const query of ["", "   ", "!!!", "spider", "__proto__"]) assert.deepEqual(ids(query), [], query);
  assert.equal(normalizeName("  Æ & ß! "), "ae and ss");
});

test("lookups ignore Object.prototype keys, and unknown fair names are refused", () => {
  const graph = createGraph(...files(["m: a b"], []));
  for (const id of ["__proto__", "constructor", "toString", ""]) {
    assert.equal(graph.getEntity(id), undefined);
    assert.equal(graph.getCredits(id).size, 0);
  }
  const [all] = files(["m: a"], []);
  const [, fair] = files(["m: a z"], []);
  assert.throws(() => createGraph(all, fair), /unknown entity "z"/);
});

test("puzzles are refused when one actor is enough", () => {
  const casts = ["S: a1 a2 a3", "T: b1 b2 b3", "m: a1 a2 a3 b1 b2 b3"];
  const error = (extra: string[]) => {
    const [, fair] = files(casts, ["S", "T"]);
    const [all] = files([...casts.slice(0, 1).map((c) => c + extra.map((e) => ` ${e}`).join("")), ...casts.slice(1)], []);
    try {
      createGraph(all, fair).generatePuzzleSet();
    } catch (e) {
      return (e as Error).message;
    }
  };
  assert.match(error([])!, /medium/, "nine routes make an easy puzzle, and the two ends are then used up");
  assert.match(error(["b1"])!, /easy/, "b1 has a cameo in S");
});

test("board layout keeps full boards apart, in bounds and unambiguous", (t) => {
  const random = seededRandom(5);
  const ids = ["s", "t", ...Array.from({ length: MAX_GUESSES }, (_, i) => `g${i}`)];
  /** Every guess links to each earlier circle with this probability. */
  const board = (chance: number) =>
    ids.slice(2).flatMap((from, i) =>
      ids.slice(0, i + 2).filter(() => random() < chance).map((to) => (["s", "t"].includes(to) ? isIn : shares)(from, to)));
  for (const [kind, chance, rounds] of [["sparse", 0.2, 8], ["crowded", 0.7, 4]] as const) {
    for (const width of [1104, 700, 343]) {
      let [tight, covered, slowest] = [0, 0, 0];
      for (let round = 0; round < rounds; round++) {
        const links = board(chance);
        const started = performance.now();
        const points = layoutBoard(ids, links, width);
        slowest = Math.max(slowest, performance.now() - started);
        // The same board earlier in the game: nothing has moved since.
        for (let guesses = 1; guesses <= MAX_GUESSES; guesses++) {
          const early = ids.slice(0, guesses + 2);
          for (const [id, p] of layoutBoard(early, links.filter((l) => early.includes(l.from)), width)) {
            assert.deepEqual(points.get(id), p, "circles never move");
            assert.ok(p.y < boardHeight(width, guesses) - 28, "the board has grown enough");
          }
        }
        for (const [id, p] of points) {
          const half = labelWidth(width) / 2;
          assert.ok(p.x >= half && p.x <= width - half && p.y > 28);
          for (const [other, q] of points) {
            if (id < other) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) >= 60, `${id} overlaps ${other}`);
            // A one-line name sits 34 to 50 px below its circle's centre.
            if (other !== id && Math.abs(p.x - q.x) < half + 20 && q.y - p.y > 8 && q.y - p.y < 76) covered++;
          }
          for (const { from, to } of mainLinks(links)) {
            if (from === id || to === id) continue;
            const [a, b] = [points.get(from)!, points.get(to)!];
            const [dx, dy] = [b.x - a.x, b.y - a.y];
            const u = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
            if (Math.hypot(p.x - a.x - u * dx, p.y - a.y - u * dy) < 28) tight++;
          }
        }
      }
      t.diagnostic(`${kind}, ${width}px: ${tight} main lines pass through an unrelated circle on ${rounds} boards, ${covered} names covered; slowest ${slowest.toFixed(0)} ms`);
      if (kind === "sparse") assert.ok(tight <= rounds / 4);
      assert.ok(covered <= rounds, "names stay readable");
      assert.ok(slowest < 2000, "a full layout must not freeze the page");
    }
  }
});

test("API routes", async () => {
  const guess = (await load("app/api/guess/route.ts")) as typeof import("../app/api/guess/route");
  const path = (await load("app/api/path/route.ts")) as typeof import("../app/api/path/route");
  const hint = (await load("app/api/hint/route.ts")) as typeof import("../app/api/hint/route");
  const search = (await load("app/api/search/route.ts")) as typeof import("../app/api/search/route");
  const puzzles = (await load("app/api/puzzles/route.ts")) as typeof import("../app/api/puzzles/route");
  const get = async (handler: (request: Request) => Promise<Response>, query: string) => {
    const response = await handler(new Request(`http://localhost/api?${query}`));
    return { status: response.status, body: await response.json() };
  };
  const post = async (body: unknown) => {
    const response = await guess.POST(
      new Request("http://localhost/api/guess", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }),
    );
    return { status: response.status, body: await response.json() };
  };
  const [titanic, heat, diCaprio, deNiro, damon] = ["tt0120338", "tt0113277", "nm0000138", "nm0000134", "nm0000354"];
  const good = { startId: titanic, targetId: heat, actorIds: [diCaprio], guessedId: deNiro };
  const { status, body } = await post(good);
  assert.equal(status, 200);
  assert.equal(body.entity.name, "Robert De Niro");
  assert.deepEqual(body.links.map((l: BoardLink) => [l.to, l.movie?.type ?? null]), [[heat, null], [diCaprio, "movie"]]);
  const others = Array.from({ length: MAX_GUESSES }, (_, i) => `x${i}`);
  for (const bad of ["{", "", "null", "[]", '"x"', "1", {}, { ...good, startId: 1 }, { ...good, actorIds: "x" },
    { ...good, actorIds: [3] }, { ...good, actorIds: [diCaprio, diCaprio] }, { ...good, guessedId: diCaprio },
    { ...good, actorIds: others }, { ...good, guessedId: "tt1375666" }, { ...good, actorIds: ["tt1375666"] },
    { ...good, targetId: titanic }, { ...good, startId: damon }]) {
    const result = await post(bad);
    assert.equal(result.status, 400, JSON.stringify(bad));
    assert.equal(typeof result.body.error, "string");
  }
  assert.equal((await post({ ...good, guessedId: "constructor" })).status, 404);
  assert.equal((await post({ ...good, actorIds: ["__proto__"] })).status, 404);

  assert.deepEqual((await get(search.GET, "")).body, { results: [] });
  assert.equal((await get(search.GET, `q=${"a".repeat(5000)}`)).status, 200);
  assert.equal((await get(search.GET, "q=matt%20damon")).body.results[0].id, damon);

  const response = await puzzles.GET();
  assert.equal(response.headers.get("cache-control"), "no-store");
  const set = (await response.json()) as PuzzleSet;
  assert.deepEqual(Object.keys(set).sort(), [...DIFFICULTIES].sort());
  for (const { start, target } of Object.values(set)) {
    const query = `from=${start.id}&to=${target.id}`;
    const route = (await get(path.GET, query)).body.path as Entity[];
    assert.deepEqual(route.map((e) => e.type), ["movie", "person", "movie", "person", "movie"]);
    const clue = (await get(hint.GET, query)).body;
    assert.deepEqual(Object.keys(clue).sort(), ["genres", "year"], "nothing that names anyone");
    assert.equal(clue.year, route[2].year);
    assert.ok(clue.genres.length > 0);
  }
  for (const { GET } of [path, hint]) {
    assert.equal((await get(GET, `from=${heat}`)).status, 400);
    assert.equal((await get(GET, `from=${heat}&to=__proto__`)).status, 404);
    assert.equal((await get(GET, `from=${heat}&to=${heat}`)).status, 404);
  }
});

test("real data", async (t) => {
  const all = plainCredits(graphFile.entities.map((e) => e.id), graphFile.links);
  const fair = plainCredits(fairFile.ids, fairFile.links);
  const graph = getGraph();
  const random = seededRandom(42);

  await t.test("credits join movies and actors, without dead ends", () => {
    for (const [id, linked] of Object.entries(all)) {
      assert.deepEqual([...graph.getCredits(id)], linked);
      assert.ok(linked.length > 1, "no dead ends");
      assert.ok(linked.every((other) => other.slice(0, 2) !== id.slice(0, 2)));
    }
  });

  await t.test("best routes and their number match a plain search", () => {
    const { ends } = fairFile;
    for (let i = 0; i < 400; i++) {
      const [a, b] = [0, 1].map(() => ends[Math.floor(random() * ends.length)]);
      const near = a === b || all[a].some((id) => all[b].includes(id));
      const routes = near ? [] : plainRoutes(fair, a, b);
      const best = graph.bestRoute(a, b);
      assert.equal(best?.routes ?? 0, pairsOf(routes).size);
      if (best) assert.ok(routes.includes(best.path.slice(1, -1).map((e) => e.id).join(" ")));
    }
  });

  await t.test("200 puzzle sets", (t) => {
    const started = performance.now();
    const sets = Array.from({ length: 200 }, () => graph.generatePuzzleSet(random));
    t.diagnostic(`${((performance.now() - started) / 200).toFixed(1)} ms per set`);
    const ends = new Set(fairFile.ends);
    const names = new Set<string>();
    const pairs = new Set<string>();
    for (const set of sets) {
      checkPuzzleSet(all, fair, set);
      for (const { start, target } of Object.values(set)) {
        assert.ok(ends.has(start.id) && ends.has(target.id));
        names.add(start.id).add(target.id);
        pairs.add([start.id, target.id].sort().join());
      }
    }
    t.diagnostic(`${names.size} different movies and ${pairs.size} different pairs in 600 puzzles`);
    assert.ok(names.size > 90);
    assert.ok(pairs.size > 400);
  });
});
