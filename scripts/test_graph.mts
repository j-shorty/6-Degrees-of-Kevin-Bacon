/**
 * Tests for the graph engine, the board, the scoring and the API routes.
 * Run with: node --test scripts/test_graph.mts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";
import type { BoardLink, Entity, FairFile, GraphFile, PuzzleSet, SolutionsResponse } from "../lib/types";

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
    if (["./types", "./errors", "./panZoom", "./layout"].includes(specifier)) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});

const graphFile = readData("graph.json") as GraphFile;
const fairFile = readData("fair.json") as FairFile;

const load = (path: string): Promise<unknown> => import(new URL(path, root).href);
const { createGraph, getGraph, normalizeName } = (await load("lib/graph.ts")) as typeof import("../lib/graph");
const { DIFFICULTIES, LEVELS } = (await load("lib/types.ts")) as typeof import("../lib/types");
const { isSolved, mainLinks, optimalActors, winningLinks } = (await load("lib/board.ts")) as typeof import("../lib/board");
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

/** Every choice of one main actor per movie that is joined up, found by brute force. */
function plainAnswers(fair: Record<string, string[]>, movies: string[]): string[] {
  let choices: string[][] = [[]];
  for (const m of movies) choices = choices.flatMap((c) => fairFile.mains[m].map((a) => [...c, a]));
  const costars = new Map<string, Set<string>>();
  const costarsOf = (a: string) => {
    if (!costars.has(a)) costars.set(a, new Set(fair[a].flatMap((m) => fair[m])));
    return costars.get(a)!;
  };
  return choices
    .filter((actors) => {
      let group = [actors[0]];
      for (let i = 0; i < actors.length; i++) {
        group = actors.filter((a) => group.some((b) => costarsOf(b).has(a)));
      }
      return group.length === actors.length;
    })
    .map((actors) => actors.join());
}

function checkPuzzleSet(all: Record<string, string[]>, fair: Record<string, string[]>, set: PuzzleSet) {
  const used = new Set<string>();
  for (const difficulty of DIFFICULTIES) {
    const { movies, ...puzzle } = set[difficulty];
    const ids = movies.map((m) => m.id);
    assert.equal(puzzle.difficulty, difficulty);
    assert.equal(ids.length, { easy: 2, medium: 4, hard: 6 }[difficulty]);
    // This is what makes the minimum certain: every movie needs an actor of its own.
    const cast = ids.flatMap((id) => all[id]);
    assert.equal(new Set(cast).size, cast.length, "an actor is in two of the movies");
    const expected = plainAnswers(fair, ids);
    assert.ok(expected.length >= LEVELS[difficulty].answers, `${difficulty}: ${expected.length} answers`);
    const { solutions, total } = getGraph().solutions(ids)!;
    assert.equal(total, expected.length);
    assert.equal(solutions.length, Math.min(100, total));
    for (const { actors, links } of solutions) {
      assert.ok(expected.includes(actors.map((a) => a.id).join()));
      assert.equal(links.length, ids.length - 1);
      for (const { from, to, movie } of links) {
        assert.ok(all[from.id].includes(movie.id) && all[to.id].includes(movie.id));
        assert.ok(!ids.includes(movie.id));
      }
    }
    for (const { from, to, movie } of solutions[0].links) {
      assert.ok([from.id, to.id].every((id) => fairFile.mains[movie.id].includes(id)), "needs a cameo");
    }
    for (const id of ids) used.add(id);
  }
  assert.equal(used.size, 12, "a movie is used twice");
}

const actorIds = (found: ReturnType<ReturnType<typeof createGraph>["solutions"]>) =>
  found!.solutions.map(({ actors }) => actors.map((a) => a.id).join(" "));

test("solutions lists every optimal answer, the best known first", () => {
  const graph = createGraph(...files(
    ["hit: a b", "S: x a", "T: b y", "dull: a b x y", "S2: a"], ["S", "T", "S2"]));
  const found = graph.solutions(["S", "T"])!;
  assert.equal(found.total, 4, "one for each pair of actors");
  assert.equal(new Set(actorIds(found)).size, 4);
  assert.deepEqual(found.solutions.find(({ actors }) => actors[0].id === "a" && actors[1].id === "b")!
    .links.map((l) => [l.from.id, l.movie.id, l.to.id]), [["a", "hit", "b"]]);
  assert.equal(actorIds(found)[0], "a b");
  assert.equal(graph.solutions(["S", "S2"]), null, "one actor would do");
  assert.equal(graph.solutions(["S", "S"]), null);
  assert.equal(graph.solutions(["S", "nope"]), null);
  assert.deepEqual(graph.hint(["S", "T"]), { year: 2000, genres: ["Drama"] });
});

test("solutions join four movies through a hub as well as in a chain", () => {
  const casts = ["A: a", "B: b", "C: c c2", "D: d", "m1: a b", "m2: a c", "m3: a d", "m4: d c2"];
  const graph = createGraph(...files(casts, ["A", "B", "C", "D"]));
  assert.deepEqual(actorIds(graph.solutions(["A", "B", "C", "D"])).sort(), ["a b c d", "a b c2 d"]);
  assert.equal(createGraph(...files(casts.slice(0, 7), [])).solutions(["A", "B", "C", "D"])!.total, 1);
  assert.equal(createGraph(...files(casts.slice(0, 6), [])).solutions(["A", "B", "C", "D"]), null);
});

test("optimal answers stay in the fair set; guesses use everything", () => {
  const [all] = files(["S: a c", "T: b c2", "m: a b", "old: c c2"], []);
  const [, fair] = files(["S: a", "T: b", "m: a b"], ["S", "T"]);
  const graph = createGraph(all, fair);
  assert.equal(graph.solutions(["S", "T"])!.total, 1);
  assert.equal(graph.linkActors("c", "c2", ["S", "T"])?.movie?.id, "old");
});

test("the best-known answer avoids cameos, and puzzles never depend on one", () => {
  const casts = ["famous: a1 a2 a3 b1 b2 b3", "S: a1 a2 a3", "T: b1 b2 b3", "minor: a3 b3"];
  const [all, fair] = files(casts, ["S", "T"]);
  fair.mains.famous = ["a1", "a2", "a3"];
  const [best] = createGraph(all, fair).solutions(["S", "T"])!.solutions;
  assert.deepEqual([...best.actors.map((a) => a.id), best.links[0].movie.id], ["a3", "b3", "minor"]);
  fair.mains.minor = [];
  assert.throws(() => createGraph(all, fair).generatePuzzleSet(), /No fair easy/);
});

test("board links: roles in the puzzle's movies, and the best-known other movie two actors share", () => {
  const graph = createGraph(...files(["S: a b", "T: c", "one: a b", "two: a b c"], []));
  const ends = ["S", "T"];
  assert.deepEqual(graph.linkToMovie("a", "S"), { from: "a", to: "S", movie: null });
  assert.equal(graph.linkToMovie("a", "T"), null);
  assert.equal(graph.linkActors("a", "b", ends)?.movie?.id, "one");
  assert.equal(graph.linkActors("a", "c", ends)?.movie?.id, "two");
  assert.equal(graph.linkActors("a", "b", ["S", "one"])?.movie?.id, "two");
  assert.equal(graph.linkActors("a", "c", ["two", "S"]), null, "sharing only an end adds nothing");
  assert.equal(graph.linkActors("a", "nope", ends), null);
});

const film = movie("film");
const shares = (from: string, to: string): BoardLink => ({ from, to, movie: film });
const isIn = (from: string, to: string): BoardLink => ({ from, to, movie: null });

test("a board is solved once every movie is joined, in any order, ignoring loose circles", () => {
  assert.equal(isSolved([], ["s", "t"]), false);
  assert.equal(isSolved([isIn("a", "s"), isIn("b", "t"), shares("d", "c")], ["s", "t"]), false);
  assert.equal(isSolved([isIn("b", "t"), isIn("a", "s"), shares("a", "b")], ["s", "t"]), true);
  const three = [isIn("a", "s"), isIn("b", "t"), shares("b", "a"), isIn("c", "u")];
  assert.equal(isSolved(three, ["s", "t", "u"]), false, "every movie, not just two");
  assert.equal(isSolved([...three, shares("c", "b")], ["s", "t", "u"]), true);
});

test("optimalActors finds an optimal answer among extra guesses, and only a real one", () => {
  const optimal = [isIn("a", "s"), shares("x", "a"), isIn("b", "t"), shares("b", "x"), shares("b", "a")];
  assert.deepEqual(optimalActors(optimal, ["s", "t"]), ["a", "b"]);
  const detour = optimal.slice(0, 4);
  assert.equal(isSolved(detour, ["s", "t"]), true);
  assert.equal(optimalActors(detour, ["s", "t"]), null, "x is needed to join them");
  // The first actor from s is no use, but the second is.
  assert.deepEqual(optimalActors([isIn("z", "s"), ...optimal], ["s", "t"]), ["a", "b"]);
  assert.equal(optimalActors(optimal, ["s", "t", "u"]), null, "u is missing");
});

test("winningLinks leaves out dead ends and detours", () => {
  const all = [isIn("a", "s"), shares("x", "a"), isIn("b", "t"), shares("b", "x"), shares("dead", "x"), isIn("dead", "s")];
  assert.equal(winningLinks(all.slice(0, 3), ["s", "t"]).size, 0, "not solved yet");
  const won = [...winningLinks(all, ["s", "t"])];
  assert.equal(won.length, 4, "three actors, two movies");
  assert.ok(isSolved(won, ["s", "t"]));
  assert.deepEqual([...winningLinks([...all, shares("b", "a")], ["s", "t"])], [all[0], all[2], shares("b", "a")]);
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
  assert.deepEqual(DIFFICULTIES.map((d) => pointsFor(d, LEVELS[d].movies, false)), [100, 200, 300]);
  assert.deepEqual(DIFFICULTIES.map(hintCost), [25, 50, 75]);
  for (const d of DIFFICULTIES) {
    const { movies: par, guesses: limit, points } = LEVELS[d];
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
  assert.match(error([])!, /medium/, "nine answers make an easy puzzle, and both movies are then used up");
  assert.match(error(["b1"])!, /easy/, "b1 has a cameo in S");
});

test("board layout keeps full boards apart, in bounds and unambiguous", (t) => {
  const random = seededRandom(5);
  for (const { movies: count, guesses } of Object.values(LEVELS)) {
    const movies = Array.from({ length: count }, (_, i) => `m${i}`);
    const actors = Array.from({ length: guesses }, (_, i) => `g${i}`);
    /** Every guess links to each earlier guess with this probability, and usually to one movie. */
    const board = (chance: number) =>
      actors.flatMap((from, i) => [
        ...(random() < 0.6 ? [isIn(from, movies[Math.floor(random() * count)])] : []),
        ...actors.slice(0, i).filter(() => random() < chance).map((to) => shares(from, to)),
      ]);
    for (const [kind, chance, rounds] of [["sparse", 0.2, 8], ["crowded", 0.7, 4]] as const) {
      for (const width of [1104, 700, 343]) {
        const map = boardMap(shapeFor(width), count);
        let [tight, covered, slowest] = [0, 0, 0];
        for (let round = 0; round < rounds; round++) {
          const links = board(chance);
          const started = performance.now();
          const points = layoutBoard(movies, actors, links, map);
          slowest = Math.max(slowest, performance.now() - started);
          assert.equal(points.size, count + guesses);
          // The same board earlier in the game: nothing has moved since.
          for (let made = 0; made <= guesses; made++) {
            const early = actors.slice(0, made);
            for (const [id, p] of layoutBoard(movies, early, links.filter((l) => early.includes(l.from)), map)) {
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
        t.diagnostic(`${count} movies, ${kind}, ${width}px: ${tight} main lines pass through an unrelated circle on ${rounds} boards, ${covered} names covered; slowest ${slowest.toFixed(0)} ms`);
        if (kind === "sparse") assert.ok(tight <= rounds / 4, `${tight} lines pass through circles`);
        assert.ok(covered <= rounds, "names stay readable");
        assert.ok(slowest < 2000, "a full layout must not freeze the page");
      }
    }
  }
});

test("the map opens at the top, zooms around a point and can't be lost", () => {
  for (const { movies } of Object.values(LEVELS)) {
    for (const [width, height] of [[1104, 600], [720, 700], [343, 420]]) {
      const [map, window] = [boardMap(shapeFor(width), movies), { width, height }];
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
  const good = { movieIds: [titanic, heat], actorIds: [diCaprio], guessedId: deNiro };
  const { status, body } = await post(good);
  assert.equal(status, 200);
  assert.equal(body.entity.name, "Robert De Niro");
  assert.deepEqual(body.links.map((l: BoardLink) => [l.to, l.movie?.type ?? null]), [[heat, null], [diCaprio, "movie"]]);
  const others = Array.from({ length: LEVELS.easy.guesses }, (_, i) => `x${i}`);
  for (const bad of ["{", "", "null", "[]", '"x"', "1", {}, { ...good, movieIds: [1, heat] }, { ...good, movieIds: titanic }, { ...good, movieIds: [titanic] },
    { ...good, movieIds: [titanic, heat, "tt1375666"] }, { ...good, actorIds: "x" },
    { ...good, actorIds: [3] }, { ...good, actorIds: [diCaprio, diCaprio] }, { ...good, guessedId: diCaprio },
    { ...good, actorIds: others }, { ...good, guessedId: "tt1375666" }, { ...good, actorIds: ["tt1375666"] },
    { ...good, movieIds: [titanic, titanic] }, { ...good, movieIds: [damon, heat] }]) {
    const result = await post(bad);
    assert.equal(result.status, 400, JSON.stringify(bad));
    assert.equal(typeof result.body.error, "string");
  }
  assert.equal((await post({ ...good, guessedId: "constructor" })).status, 404);
  assert.equal((await post({ ...good, actorIds: ["__proto__"] })).status, 404);
  assert.equal((await post({ ...good, movieIds: [titanic, "nope"] })).status, 404);

  assert.deepEqual((await get(search.GET, "")).body, { results: [] });
  assert.equal((await get(search.GET, `q=${"a".repeat(5000)}`)).status, 200);
  assert.equal((await get(search.GET, "q=matt%20damon")).body.results[0].id, damon);

  const response = await puzzles.GET();
  assert.equal(response.headers.get("cache-control"), "no-store");
  const set = (await response.json()) as PuzzleSet;
  assert.deepEqual(Object.keys(set).sort(), [...DIFFICULTIES].sort());
  for (const { movies } of Object.values(set)) {
    const query = `movies=${movies.map((m) => m.id).join()}`;
    const found = (await get(solutions.GET, query)).body as SolutionsResponse;
    assert.ok(found.total >= 2);
    assert.ok(found.solutions.every(({ actors }) => actors.length === movies.length));
    const clue = (await get(hint.GET, query)).body;
    assert.deepEqual(Object.keys(clue).sort(), ["genres", "year"], "nothing that names anyone");
    assert.ok(found.solutions[0].links.some(({ movie }) => movie.year === clue.year));
    assert.ok(clue.genres.length > 0);
  }
  for (const { GET } of [solutions, hint]) {
    assert.equal((await get(GET, "")).status, 400);
    assert.equal((await get(GET, `movies=${heat}`)).status, 400);
    assert.equal((await get(GET, `movies=${heat},${heat}`)).status, 400);
    assert.equal((await get(GET, `movies=${heat},${damon}`)).status, 400);
    assert.equal((await get(GET, `movies=${heat},__proto__`)).status, 404);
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

  await t.test("optimal answers for any famous movies match a brute-force search", () => {
    const { ends } = fairFile;
    for (let i = 0; i < 300; i++) {
      const movies = Array.from({ length: i % 6 ? 2 : 4 }, () => ends[Math.floor(random() * ends.length)]);
      const cast = movies.flatMap((id) => all[id]);
      const expected = new Set(cast).size < cast.length ? [] : plainAnswers(fair, movies);
      assert.equal(graph.solutions(movies)?.total ?? 0, expected.length);
    }
  });

  await t.test("the most work any request can ask for stays quick", (t) => {
    // Every movie apart, with the biggest casts: the longest list of choices to try.
    const picked: string[] = [];
    for (const id of Object.keys(fairFile.mains).sort((a, b) => fairFile.mains[b].length - fairFile.mains[a].length)) {
      if (picked.length < 6 && picked.every((p) => !all[p].some((a) => all[id].includes(a)))) picked.push(id);
    }
    const started = performance.now();
    graph.solutions(picked);
    const took = performance.now() - started;
    t.diagnostic(`casts of ${picked.map((id) => fairFile.mains[id].length)}: ${took.toFixed(0)} ms`);
    assert.ok(took < 3000);
  });

  await t.test("200 puzzle sets", (t) => {
    const started = performance.now();
    const sets = Array.from({ length: 200 }, () => graph.generatePuzzleSet(random));
    t.diagnostic(`${((performance.now() - started) / 200).toFixed(1)} ms per set`);
    const ends = new Set(fairFile.ends);
    const answers: Record<string, number[]> = { easy: [], medium: [], hard: [] };
    const names = new Set<string>();
    const pairs = new Set<string>();
    for (const set of sets) {
      checkPuzzleSet(all, fair, set);
      for (const { difficulty, movies } of Object.values(set)) {
        const ids = movies.map((m) => m.id);
        for (const id of ids) names.add(id);
        assert.ok(ids.every((id) => ends.has(id)));
        pairs.add(ids.sort().join());
        answers[difficulty].push(graph.solutions(ids)!.total);
      }
    }
    t.diagnostic(`${names.size} different movies and ${pairs.size} different puzzles out of 600`);
    for (const [level, counts] of Object.entries(answers)) {
      counts.sort((a, b) => a - b);
      t.diagnostic(`${level}: ${counts[0]} to ${counts.at(-1)} well-known answers, usually ${counts[100]}`);
    }
    assert.ok(names.size > 90);
    assert.ok(pairs.size > 400);
  });
});
