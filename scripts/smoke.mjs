// End-to-end API checks against a running server. Usage: npm run smoke
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const SETS = 100;
const PAR = { easy: 2, medium: 3, hard: 4 };
const MIN_ROUTES = 3;
const MAX_GUESSES = 9;
const ROLES = ["ACTED IN", "DIRECTED", "COMPOSED FOR"];

const read = async (name) =>
  JSON.parse(await readFile(new URL(`../data/${name}`, import.meta.url), "utf8"));
const graph = await read("graph.json");
const fair = await read("fair.json");

function decode(ids, links) {
  const lists = Object.fromEntries(ids.map((id) => [id, []]));
  for (let i = 0; i < links.length; i += 3) {
    const [a, b, bits] = [ids[links[i]], ids[links[i + 1]], links[i + 2]];
    const roles = ROLES.filter((_, n) => bits & (2 ** n));
    lists[a].push({ to: b, roles });
    lists[b].push({ to: a, roles });
  }
  return lists;
}
const all = decode(graph.entities.map((e) => e.id), graph.links);
const known = decode(fair.ids, fair.links);
const neighbours = (id) => all[id];
const isPerson = (id) => id.startsWith("nm");
const workedTogether = (a, b) => {
  const movies = new Set(neighbours(a).map((e) => e.to));
  return isPerson(a) && isPerson(b) && neighbours(b).some((e) => movies.has(e.to));
};
/** What the API should answer for a guess, worked out separately. */
const expectedLinks = (guessed, board) =>
  board.flatMap((to) => {
    const credit = neighbours(guessed).find((e) => e.to === to);
    if (credit) return [{ from: guessed, to, roles: credit.roles }];
    return workedTogether(guessed, to) ? [{ from: guessed, to, roles: [] }] : [];
  });

// Deliberately separate from lib/graph.ts so the two can disagree.
function distances(from, lists = all) {
  const dist = new Map([[from, 0]]);
  for (const id of dist.keys()) {
    for (const { to } of lists[id]) if (!dist.has(to)) dist.set(to, dist.get(id) + 1);
  }
  return dist;
}

/** How many shortest routes lead back from `to`. */
function countRoutes(dist, to, lists) {
  const memo = new Map([...dist].filter(([, d]) => d === 0).map(([id]) => [id, 1]));
  const count = (id) => {
    if (!memo.has(id)) {
      const before = lists[id].filter((e) => dist.get(e.to) === dist.get(id) - 1);
      memo.set(id, before.reduce((sum, e) => sum + count(e.to), 0));
    }
    return memo.get(id);
  };
  return count(to);
}

/** Whether credits alone join the ends of this board. */
function joined(board, start, target) {
  const reached = new Set([start]);
  for (const id of reached) for (const { to } of all[id]) if (board.includes(to)) reached.add(to);
  return reached.has(target);
}

async function get(path) {
  const res = await fetch(BASE + path);
  return { status: res.status, headers: res.headers, body: await res.json() };
}
async function guess(body, raw = false) {
  const res = await fetch(`${BASE}/api/guess`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: raw ? body : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const search = async (q, type) =>
  (await get(`/api/search?q=${encodeURIComponent(q)}${type ? `&type=${type}` : ""}`)).body.results;

async function puzzles() {
  const sets = [];
  for (let i = 0; i < SETS; i += 10) {
    sets.push(...(await Promise.all(Array.from({ length: 10 }, () => get("/api/puzzles")))));
  }
  const seen = new Set();
  const routes = [];
  const names = new Set();
  for (const { status, body, headers } of sets) {
    assert.equal(status, 200);
    assert.match(headers.get("cache-control") ?? "", /no-store/);
    const ends = new Set();
    for (const [difficulty, par] of Object.entries(PAR)) {
      const p = body[difficulty];
      assert.equal(p.difficulty, difficulty);
      assert.ok(!("optimalPath" in p));
      assert.equal(p.par, par);
      assert.equal(p.start.type, "person");
      assert.equal(p.target.type, difficulty === "medium" ? "person" : "movie");
      assert.equal(distances(p.start.id).get(p.target.id), par + 1, "par can be beaten");
      const dist = distances(p.start.id, known);
      assert.equal(dist.get(p.target.id), par + 1);
      routes.push(countRoutes(dist, p.target.id, known));
      assert.ok(routes.at(-1) >= MIN_ROUTES);
      assert.ok(fair.ends.includes(p.start.id) && fair.ends.includes(p.target.id));
      ends.add(p.start.id).add(p.target.id);
      names.add(p.start.id).add(p.target.id);
    }
    assert.equal(ends.size, 6, "endpoints repeat within a set");
    seen.add([...ends].join());
  }
  assert.equal(seen.size, SETS, "puzzle sets repeat");
  routes.sort((a, b) => a - b);
  return `${SETS} sets, par never beatable, ${routes[0]} to ${routes.at(-1)} routes (median ${routes[150]}), ${names.size} different names`;
}

async function searches() {
  const cases = [
    ["tom hanks", "person", "Tom Hanks"],
    ["TOM HANKS", undefined, "Tom Hanks"],
    ["goransson", "person", "Ludwig Göransson"],
    ["Göransson", "person", "Ludwig Göransson"],
    ["casino royale", "movie", "Casino Royale"],
    ["hans zim", undefined, "Hans Zimmer"],
    ["wall-e", "movie", "WALL·E"],
    ["inception", "movie", "Inception"],
  ];
  await Promise.all(
    cases.map(async ([q, type, expected]) => {
      const results = await search(q, type);
      assert.equal(results[0]?.name, expected, `search "${q}"`);
      if (type) assert.ok(results.every((r) => r.type === type));
    }),
  );
  const composers = (await search("john williams")).filter((r) => r.primaryRole === "composer");
  assert.deepEqual(composers.map((r) => r.id), ["nm0002354"]);
  assert.equal((await search("the")).length, 10);
  assert.deepEqual(await search("   "), []);
  assert.deepEqual(await search("zzzzqqqq"), []);
  assert.equal((await get("/api/search?q=a&type=show")).status, 400);
  return `${cases.length} lookups, cap, empty and bad type`;
}

async function badGuesses() {
  const [a, b, c] = graph.entities.filter((e) => e.type === "movie");
  const ok = { startId: a.id, targetId: b.id, boardIds: [a.id, b.id], guessedId: c.id };
  const loose = await guess(ok);
  assert.equal(loose.status, 200);
  assert.deepEqual([loose.body.links, loose.body.solved, loose.body.miss], [[], false, true]);
  for (const bad of [null, [], {},
    { ...ok, guessedId: a.id }, { ...ok, boardIds: [a.id] }, { ...ok, boardIds: 1 }]) {
    assert.equal((await guess(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await guess("{nope", true)).status, 400);
  for (const id of ["tt0", "__proto__"]) assert.equal((await guess({ ...ok, guessedId: id })).status, 404, id);
  return "loose, malformed, duplicate and unknown guesses";
}

async function paths() {
  const { body: set } = await get("/api/puzzles");
  const { start } = set.easy;
  assert.equal((await get(`/api/path?from=${start.id}`)).status, 400);
  assert.equal((await get(`/api/path?from=${start.id}&to=nope`)).status, 404);
  for (const p of Object.values(set)) {
    const { body } = await get(`/api/path?from=${p.start.id}&to=${p.target.id}`);
    const ids = body.path.map((s) => s.entity.id);
    assert.ok(ids.every((id) => fair.ids.includes(id)), "optimal path leaves the fair set");
    assert.equal(body.routes, countRoutes(distances(p.start.id, known), p.target.id, known));
    assert.deepEqual([ids[0], ids.at(-1), ids.length], [p.start.id, p.target.id, p.par + 2]);
    assert.equal(await play(ids[0], ids.at(-1), ids.slice(1, -1)), true);
  }
  return `3 optimal paths stay in the fair set and win`;
}

/** Guesses `order`, checking every line and that no response names a shared movie. Returns whether it won. */
async function play(startId, targetId, order) {
  const boardIds = [startId, targetId];
  let solved = false;
  for (const guessedId of order) {
    const { status, body } = await guess({ startId, targetId, boardIds, guessedId });
    assert.equal(status, 200);
    assert.deepEqual(body.links, expectedLinks(guessedId, boardIds));
    assert.deepEqual(Object.keys(body).sort(), ["entity", "links", "miss", "solved"]);
    const onBoard = new Set([...boardIds, guessedId]);
    for (const id of JSON.stringify(body).match(/(tt|nm)\d+/g)) assert.ok(onBoard.has(id), "leaks another id");
    assert.equal(body.miss, body.links.length === 0);
    boardIds.push(guessedId);
    assert.equal(body.solved, joined(boardIds, startId, targetId));
    solved ||= body.solved;
  }
  return solved;
}

/** A hard puzzle with its loose pieces placed first, movies only, then the people between them. */
async function outOfOrder() {
  const { body: set } = await get("/api/puzzles");
  const { start, target } = set.hard;
  const { body } = await get(`/api/path?from=${start.id}&to=${target.id}`);
  const inside = body.path.slice(1, -1).map((s) => s.entity.id);
  const movies = inside.filter((id) => !isPerson(id));
  assert.equal(await play(start.id, target.id, [...movies, ...inside.filter(isPerson)]), true);
  return "loose circles joined up later and won";
}

/** Naming only the people on the optimal path draws hints but never wins. */
async function hintsDontWin() {
  const { body: set } = await get("/api/puzzles");
  for (const { start, target } of Object.values(set)) {
    const { body } = await get(`/api/path?from=${start.id}&to=${target.id}`);
    const people = body.path.slice(1, -1).map((s) => s.entity.id).filter(isPerson);
    assert.equal(await play(start.id, target.id, people), false);
  }
  return "people alone never connect the ends";
}

/** Reported: Robert De Niro alone used to win this. */
async function damonToHeat() {
  const [damon, heat, deNiro, shepherd] = ["nm0000354", "tt0113277", "nm0000134", "tt0343737"];
  assert.equal(await play(damon, heat, [deNiro]), false);
  assert.equal(await play(damon, heat, [deNiro, shepherd]), true);
  assert.equal(await play(damon, heat, [shepherd, deNiro]), true);
  return "De Niro needs The Good Shepherd, in either order";
}

/** The connections players reported as missing. */
async function reported() {
  const [diCaprio, deNiro, tatum, deadpool] = ["nm0000138", "nm0000134", "nm1475594", "tt6263850"];
  const ask = async (guessedId, boardIds) =>
    (await guess({ startId: boardIds[0], targetId: boardIds[1], boardIds, guessedId })).body.links;
  const link = (links, to) => links.find((l) => l.to === to);
  assert.deepEqual(link(await ask(tatum, [deadpool, "tt0111161"]), deadpool).roles, ["ACTED IN"]);
  assert.deepEqual(link(await ask(deNiro, [diCaprio, "tt0111161"]), diCaprio).roles, []);
  for (const title of ["This Boy's Life", "Marvin's Room", "Killers of the Flower Moon"]) {
    const [movie] = await search(title, "movie");
    const links = await ask(movie.id, [diCaprio, deNiro]);
    assert.ok(link(links, diCaprio) && link(links, deNiro), title);
  }
  return "Tatum in Deadpool & Wolverine; DiCaprio with De Niro, directly and in 3 films";
}

async function misses() {
  const { body: set } = await get("/api/puzzles");
  const { start, target } = set.hard;
  // Movies never link to each other, and these share nobody with either end.
  const near = new Set([start.id, target.id].flatMap((id) => neighbours(id).map((e) => e.to)));
  const fillers = graph.entities.filter(
    (e) => e.type === "movie" && !near.has(e.id) && ![start.id, target.id].includes(e.id),
  );
  const loose = fillers.slice(0, MAX_GUESSES + 1).map((e) => e.id);
  assert.equal(await play(start.id, target.id, loose.slice(0, MAX_GUESSES)), false);
  const boardIds = [start.id, target.id, ...loose.slice(0, MAX_GUESSES)];
  const tenth = await guess({ startId: start.id, targetId: target.id, boardIds, guessedId: loose[MAX_GUESSES] });
  assert.equal(tenth.status, 400);
  return `${MAX_GUESSES} loose movies are ${MAX_GUESSES} misses, and another guess is refused`;
}

const failures = [];
async function run(check) {
  try {
    console.log(`PASS ${check.name}: ${await check()}`);
  } catch (error) {
    failures.push(check.name);
    console.error(`FAIL ${check.name}:`, error);
  }
}
await Promise.all([searches, badGuesses, paths, outOfOrder, hintsDontWin, damonToHeat, reported, misses].map(run));
// Last and alone: its own checking blocks this process for seconds, long
// enough for the server to drop connections the others would reuse.
await run(puzzles);
process.exitCode = failures.length > 0 ? 1 : 0;
