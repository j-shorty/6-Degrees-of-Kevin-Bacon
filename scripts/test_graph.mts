/**
 * Tests for the graph engine, the board, the scoring and the API routes.
 * Run with: node --test scripts/test_graph.mts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";
import type { BoardLink, Entity, GraphFile, PuzzleSet, SolutionsResponse } from "../lib/types";

const root = new URL("../", import.meta.url);
const readData = (name: string) =>
  JSON.parse(readFileSync(new URL(`data/${name}`, root), "utf8")) as unknown;

const movie = (id: string, name = id, popularity = 1): Entity => ({ id, name, type: "movie", year: 2000, popularity });
const person = (id: string, name = id, popularity = 1): Entity => ({ id, name, type: "person", popularity });

/** Casts written as "movie: actor actor". Earlier movies are better known. */
function file(casts: string[], genres: Record<string, string[]> = {}): GraphFile {
  const parsed = casts.map((line) => line.split(": ")).map(([m, actors]) => ({ m, actors: actors.split(" ") }));
  const movies = parsed.map(({ m }) => m);
  const people = [...new Set(parsed.flatMap(({ actors }) => actors))];
  const ids = [...movies, ...people];
  return {
    entities: [
      ...movies.map((id, i) => movie(id, id, movies.length - i)),
      ...people.map((id, i) => person(id, id, people.length - i)),
    ],
    links: parsed.flatMap(({ m, actors }) => actors.flatMap((a) => [ids.indexOf(m), ids.indexOf(a)])),
    genres: Object.fromEntries(movies.map((id) => [id, genres[id] ?? ["Drama"]])),
  };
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
    if (["./types", "./errors", "./panZoom", "./layout"].includes(specifier)) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});

const graphFile = readData("graph.json") as GraphFile;

const load = (path: string): Promise<unknown> => import(new URL(path, root).href);
const { createGraph, getGraph, normalizeName } = (await load("lib/graph.ts")) as typeof import("../lib/graph");
const { DIFFICULTIES, LEVELS, MAX_GUESSES } = (await load("lib/types.ts")) as typeof import("../lib/types");
const { boardPath, mainLinks } = (await load("lib/board.ts")) as typeof import("../lib/board");
const { hintCost, pointsFor } = (await load("lib/score.ts")) as typeof import("../lib/score");
const { boardMap, layoutBoard, shapeFor } = (await load(
  "components/layout.ts",
)) as typeof import("../components/layout");
const { clampView, fitView, openingView, reveal, zoomAt, MIN_SCALE, MAX_SCALE } = (await load(
  "components/panZoom.ts",
)) as typeof import("../components/panZoom");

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

type Credits = Record<string, string[]>;
/** How many actors apart two movies are, by plain breadth-first search. */
function plainDistance(all: Credits, start: string, target: string): number {
  const steps = new Map([[start, 0]]);
  for (const [id, step] of steps) {
    if (id === target) return step / 2;
    for (const next of all[id]) if (!steps.has(next)) steps.set(next, step + 1);
  }
  return Infinity;
}

const plainCostars = new Map<string, Set<string>>();
function costarsIn(all: Credits, actor: string): Set<string> {
  let found = plainCostars.get(actor);
  if (!found) plainCostars.set(actor, (found = new Set(all[actor].flatMap((m) => all[m]))));
  return found;
}

/** Every chain of `par` actors from start to target, walking movie by movie. */
function plainAnswers(all: Credits, start: string, target: string, par: number): Set<string> {
  let chains = all[start].map((a) => [a]);
  for (let i = 1; i < par; i++) {
    const last = i === par - 1 ? new Set(all[target]) : null;
    chains = chains.flatMap((chain) => {
      return [...costarsIn(all, chain[i - 1])].filter((b) => !last || last.has(b)).map((b) => [...chain, b]);
    });
  }
  return new Set(chains.map((chain) => chain.join()));
}

const isAnimated = (id: string) => graphFile.genres[id].includes("Animation");
const ranked = (type: string) =>
  graphFile.entities.filter((e) => e.type === type).sort((a, b) => b.popularity - a.popularity).map((e) => e.id);
const knownActors = new Set(ranked("person").slice(0, 1000));

function checkPuzzleSet(all: Credits, set: PuzzleSet) {
  const used = new Set<string>();
  for (const difficulty of DIFFICULTIES) {
    const { start, target, ...puzzle } = set[difficulty];
    assert.deepEqual(Object.keys(puzzle).sort(), ["difficulty", "id"]);
    assert.equal(puzzle.difficulty, difficulty);
    const { par, answers: [fewest, most] } = LEVELS[difficulty];
    assert.equal(par, { easy: 2, medium: 2, hard: 3 }[difficulty]);
    assert.equal(plainDistance(all, start.id, target.id), par, "the shortest path is guaranteed");
    const expected = plainAnswers(all, start.id, target.id, par);
    const known = [...expected].filter((chain) => chain.split(",").every((id) => knownActors.has(id)));
    assert.ok(known.length >= fewest && known.length <= most, `${difficulty}: ${known.length} known answers`);
    const { solutions, total } = getGraph().solutions(start.id, target.id)!;
    assert.equal(total, expected.size);
    assert.equal(solutions.length, Math.min(100, total));
    for (const { actors, movies } of solutions) {
      assert.ok(expected.has(actors.map((a) => a.id).join()));
      assert.equal(movies.length, par - 1);
      movies.forEach(({ id }, i) => {
        assert.ok(all[id].includes(actors[i].id) && all[id].includes(actors[i + 1].id));
        assert.ok(id !== start.id && id !== target.id);
      });
    }
    used.add(start.id).add(target.id);
  }
  assert.equal(used.size, 6, "a movie is used twice");
}

const chainsOf = (found: ReturnType<ReturnType<typeof createGraph>["solutions"]>) =>
  found!.solutions.map(({ actors, movies }) =>
    actors.map((a, i) => (i ? `${movies[i - 1].id} ${a.id}` : a.id)).join(" "));

test("solutions lists every way across by two actors, the best known first", () => {
  const graph = createGraph(file(["hit: a b", "S: a x", "T: b y", "dull: a b x y", "S2: a"]));
  const found = graph.solutions("S", "T")!;
  assert.equal(found.total, 4, "one for each pair of actors");
  assert.deepEqual(chainsOf(found).sort(), ["a dull y", "a hit b", "x dull b", "x dull y"]);
  assert.equal(chainsOf(found)[0], "a hit b");
  assert.equal(graph.solutions("S", "S2"), null, "one actor would do");
  assert.equal(graph.solutions("S", "S"), null);
  assert.equal(graph.solutions("S", "nope"), null);
  assert.deepEqual(graph.hint("S", "T"), { year: 2000, genres: ["Drama"] });
  assert.equal(graph.hint("S", "S2"), null);
});

test("solutions uses three actors only when two can't do it", () => {
  const casts = ["S: a a2", "T: b", "m1: a c", "m2: c b", "m3: a2 d", "m4: d b", "m5: d c"];
  const graph = createGraph(file(casts));
  assert.deepEqual(chainsOf(graph.solutions("S", "T")).sort(), ["a m1 c m2 b", "a2 m3 d m4 b"]);
  assert.deepEqual(chainsOf(createGraph(file([...casts, "m6: a2 b"])).solutions("S", "T")), ["a2 m6 b"]);
  assert.equal(createGraph(file(["S: a", "T: b", "m1: a c", "m2: c d", "m3: d b"])).solutions("S", "T"), null, "four apart");
});

test("the starting pool only decides the ends: it leaves out animation, which still connects", () => {
  const casts = ["toon: a b", "S: a", "T: b"];
  const graph = createGraph(file(casts, { toon: ["Comedy", "Animation"] }));
  assert.deepEqual(graph.pool("easy"), ["S", "T"]);
  assert.deepEqual(chainsOf(graph.solutions("S", "T")), ["a toon b"]);
  assert.throws(() => graph.generatePuzzleSet(), /No easy puzzle/);
});

test("board links: roles in the ends, and the best-known other movie two actors share", () => {
  const graph = createGraph(file(["S: a b", "T: c", "one: a b", "two: a b c"]));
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
  assert.deepEqual(DIFFICULTIES.map((d) => pointsFor(d, LEVELS[d].par, false)), [100, 200, 300]);
  assert.deepEqual(DIFFICULTIES.map(hintCost), [25, 50, 75]);
  for (const d of DIFFICULTIES) {
    const { par, guesses: limit, points } = LEVELS[d];
    assert.equal(pointsFor(d, 1, false), points);
    for (let guesses = par; guesses <= limit; guesses++) {
      const [plain, hinted] = [pointsFor(d, guesses, false), pointsFor(d, guesses, true)];
      assert.ok(Number.isInteger(plain) && Number.isInteger(hinted) && hinted > 0 && hinted < plain);
      if (guesses > par) assert.ok(plain < pointsFor(d, guesses - 1, false));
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
  const graph = createGraph({
    entities, links, genres: Object.fromEntries(entities.map(({ id }) => [id, []])) });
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

test("lookups ignore Object.prototype keys", () => {
  const graph = createGraph(file(["m: a b"]));
  for (const id of ["__proto__", "constructor", "toString", ""]) {
    assert.equal(graph.getEntity(id), undefined);
    assert.equal(graph.getCredits(id).size, 0);
    assert.equal(graph.solutions("m", id), null);
  }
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
      const map = boardMap(shapeFor(width));
      let [tight, covered, slowest] = [0, 0, 0];
      for (let round = 0; round < rounds; round++) {
        const links = board(chance);
        const started = performance.now();
        const points = layoutBoard(ids, links, map);
        slowest = Math.max(slowest, performance.now() - started);
        // The same board earlier in the game: nothing has moved since.
        for (let guesses = 1; guesses <= MAX_GUESSES; guesses++) {
          const early = ids.slice(0, guesses + 2);
          for (const [id, p] of layoutBoard(early, links.filter((l) => early.includes(l.from)), map)) {
            assert.deepEqual(points.get(id), p, "circles never move");
          }
        }
        for (const [id, p] of points) {
          const half = map.label / 2;
          assert.ok(p.x >= half && p.x <= map.width - half && p.y > 28 && p.y < map.height - 60);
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

test("the map opens at the top, zooms around a point and can't be lost", () => {
  {
    for (const [width, height] of [[1104, 600], [720, 700], [343, 420]]) {
      const [map, window] = [boardMap(shapeFor(width)), { width, height }];
      const [opening, fit] = [openingView(map, window), fitView(map, window)];
      assert.equal(opening.y, 0);
      assert.ok(opening.scale >= 0.65, `${width}px opens at ${opening.scale}`);
      assert.ok(fit.scale * map.width <= width + 1e-6 && fit.scale * map.height <= height + 1e-6);
      for (const view of [opening, fit]) assert.deepEqual(clampView(view, map, window), view);
      for (const away of [-1e6, 1e6]) {
        const { x, y, scale } = clampView({ x: away, y: away, scale: 1 }, map, window);
        assert.ok(x <= width - 100 && x + map.width * scale >= 100);
        assert.ok(y <= height - 100 && y + map.height * scale >= 100);
      }
      const at = { x: 200, y: 150 };
      const zoomed = zoomAt(opening, 1.5, at);
      const under = (v: typeof opening) => [(at.x - v.x) / v.scale, (at.y - v.y) / v.scale];
      under(zoomed).forEach((value, i) => assert.ok(Math.abs(value - under(opening)[i]) < 1e-6));
      assert.equal(zoomAt(opening, 1e9, at).scale, MAX_SCALE);
      assert.equal(zoomAt(opening, 1e-9, at).scale, MIN_SCALE);
      const corner = { x: map.width - 70, y: map.height - 92 };
      const shown = reveal(opening, corner, window);
      assert.ok(shown.x + corner.x * shown.scale <= width && shown.y + corner.y * shown.scale <= height);
      assert.deepEqual(reveal(shown, corner, window), shown, "already in view");
    }
  }
});

test("requests work without AbortSignal.any, and still cancel", async (t) => {
  const { fetchPuzzles } = (await load("components/api.ts")) as typeof import("../components/api");
  const [any, timeout, realFetch] = [AbortSignal.any, AbortSignal.timeout, globalThis.fetch];
  t.after(() => Object.assign(AbortSignal, { any, timeout }) && (globalThis.fetch = realFetch));
  Object.assign(AbortSignal, { any: undefined, timeout: undefined });
  globalThis.fetch = async () => Response.json({ ok: true });
  assert.deepEqual(await fetchPuzzles(new AbortController().signal), { ok: true });
  globalThis.fetch = (_, init) =>
    new Promise((_, reject) => {
      if (init!.signal!.aborted) reject(new Error("cancelled"));
      init!.signal!.addEventListener("abort", () => reject(new Error("cancelled")));
    });
  const controller = new AbortController();
  const pending = fetchPuzzles(controller.signal);
  controller.abort();
  await assert.rejects(pending, /cancelled/);
  await assert.rejects(fetchPuzzles(AbortSignal.abort()), /cancelled/);
});

test("API routes", async () => {
  const guess = (await load("app/api/guess/route.ts")) as typeof import("../app/api/guess/route");
  const solutions = (await load("app/api/solutions/route.ts")) as typeof import("../app/api/solutions/route");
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
  for (const bad of ["{", "", "null", "[]", '"x"', "1", {}, { ...good, startId: 1 }, { ...good, targetId: null }, { ...good, actorIds: "x" },
    { ...good, actorIds: [3] }, { ...good, actorIds: [diCaprio, diCaprio] }, { ...good, guessedId: diCaprio },
    { ...good, actorIds: others }, { ...good, guessedId: "tt1375666" }, { ...good, actorIds: ["tt1375666"] },
    { ...good, targetId: titanic }, { ...good, startId: damon }]) {
    const result = await post(bad);
    assert.equal(result.status, 400, JSON.stringify(bad));
    assert.equal(typeof result.body.error, "string");
  }
  assert.equal((await post({ ...good, guessedId: "constructor" })).status, 404);
  assert.equal((await post({ ...good, actorIds: ["__proto__"] })).status, 404);
  assert.equal((await post({ ...good, targetId: "nope" })).status, 404);

  assert.deepEqual((await get(search.GET, "")).body, { results: [] });
  assert.equal((await get(search.GET, `q=${"a".repeat(5000)}`)).status, 200);
  assert.equal((await get(search.GET, "q=matt%20damon")).body.results[0].id, damon);

  const response = await puzzles.GET();
  assert.equal(response.headers.get("cache-control"), "no-store");
  const set = (await response.json()) as PuzzleSet;
  assert.deepEqual(Object.keys(set).sort(), [...DIFFICULTIES].sort());
  for (const { difficulty, start, target } of Object.values(set)) {
    const query = `from=${start.id}&to=${target.id}`;
    const found = (await get(solutions.GET, query)).body as SolutionsResponse;
    assert.ok(found.solutions.every(({ actors }) => actors.length === LEVELS[difficulty].par));
    const clue = (await get(hint.GET, query)).body;
    assert.deepEqual(Object.keys(clue).sort(), ["genres", "year"], "nothing that names anyone");
    assert.ok(found.solutions[0].movies.some(({ id, year }) => year === clue.year && String(graphFile.genres[id]) === String(clue.genres)));
  }
  for (const { GET } of [solutions, hint]) {
    assert.equal((await get(GET, `from=${heat}`)).status, 400);
    assert.equal((await get(GET, `from=${heat}&to=${heat}`)).status, 400);
    assert.equal((await get(GET, `from=${heat}&to=${damon}`)).status, 400);
    assert.equal((await get(GET, `from=${heat}&to=__proto__`)).status, 404);
  }
});

test("real data", async (t) => {
  const all = plainCredits(graphFile.entities.map((e) => e.id), graphFile.links);
  const graph = getGraph();
  const random = seededRandom(42);
  const widest = ranked("movie").filter((id) => !isAnimated(id)).slice(0, 1000);

  await t.test("credits join movies and actors, without dead ends", () => {
    for (const [id, linked] of Object.entries(all)) {
      assert.deepEqual([...graph.getCredits(id)], linked);
      assert.ok(linked.length > 1, "no dead ends");
      assert.ok(linked.every((other) => other.slice(0, 2) !== id.slice(0, 2)));
    }
  });

  await t.test("each level starts from the most popular movies that aren't animated, Easy from the fewest", (t) => {
    const eligible = ranked("movie").filter((id) => !isAnimated(id));
    for (const [d, size] of [["easy", 200], ["medium", 300], ["hard", 400]] as const) {
      assert.deepEqual(graph.pool(d), eligible.slice(0, size));
    }
    const old = graph.pool("hard").filter((id) => graph.getEntity(id)!.year! < 1990).length;
    const animated = Object.keys(graphFile.genres).filter(isAnimated).length;
    t.diagnostic(`${old} from before 1990; ${animated} animated movies only connect`);
    assert.ok(old > 30 && animated > 300);
    assert.equal(Object.keys(graphFile.genres).length, ranked("movie").length);
    assert.ok(Object.values(graphFile.genres).every((names) => names.length > 0 && !names.includes("Documentary")));
  });

  await t.test("answers for any two starting movies match a plain search", () => {
    for (let i = 0; i < 150; i++) {
      const [a, b] = [0, 1].map(() => widest[Math.floor(random() * widest.length)]);
      const apart = plainDistance(all, a, b);
      const found = graph.solutions(a, b);
      if (apart !== 2 && apart !== 3) assert.equal(found, null);
      else assert.equal(found!.total, plainAnswers(all, a, b, apart).size);
    }
  });

  await t.test("the most work any request can ask for stays quick", (t) => {
    // The biggest casts take the longest, whichever distance they turn out to be.
    const biggest = ranked("movie").sort((a, b) => all[b].length - all[a].length).slice(0, 12);
    let [slowest, most] = [0, 0];
    for (const a of biggest) for (const b of [...biggest, ...widest.slice(-12)]) {
      const started = performance.now();
      most = Math.max(most, graph.solutions(a, b)?.total ?? 0);
      slowest = Math.max(slowest, performance.now() - started);
    }
    t.diagnostic(`slowest ${slowest.toFixed(0)} ms, up to ${most} answers`);
    assert.ok(slowest < 3000);
  });

  await t.test("no movie comes up in more than about 1 in 25 puzzles of a level", (t) => {
    for (const difficulty of DIFFICULTIES) {
      const pairs = graph.pairs(difficulty);
      const shares = new Map<string, number>();
      for (const { movies, chance } of pairs) {
        assert.ok(chance > 0);
        for (const id of movies) shares.set(id, (shares.get(id) ?? 0) + chance);
      }
      const most = Math.max(...shares.values());
      const total = pairs.reduce((sum, { chance }) => sum + chance, 0);
      t.diagnostic(`${difficulty}: ${pairs.length} pairs of ${shares.size} movies, the commonest in ${(most * 100).toFixed(1)}%`);
      assert.ok(Math.abs(total - 1) < 1e-9 && most <= 0.041);
      assert.ok(pairs.length > 500 && shares.size > 150);
    }
  });

  await t.test("120 puzzle sets", (t) => {
    let [spent, slowest] = [0, 0];
    const names = new Set<string>();
    const pairs = new Set<string>();
    const old = { easy: 0, medium: 0, hard: 0 };
    for (let i = 0; i < 120; i++) {
      const started = performance.now();
      const set = graph.generatePuzzleSet(random);
      const took = performance.now() - started;
      spent += took;
      slowest = Math.max(slowest, took);
      checkPuzzleSet(all, set);
      for (const { difficulty, start, target } of Object.values(set)) {
        const pool = graph.pool(difficulty);
        assert.ok(pool.includes(start.id) && pool.includes(target.id));
        names.add(start.id).add(target.id);
        pairs.add([start.id, target.id].sort().join());
        if (Math.min(start.year!, target.year!) < 1990) old[difficulty]++;
      }
    }
    t.diagnostic(`${(spent / 120).toFixed(0)} ms per set, slowest ${slowest.toFixed(0)} ms`);
    t.diagnostic(`${names.size} different movies and ${pairs.size} different pairs in 360 puzzles; with a movie from before 1990: ${JSON.stringify(old)}`);
    assert.ok(names.size > 250 && pairs.size > 340);
  });
});
