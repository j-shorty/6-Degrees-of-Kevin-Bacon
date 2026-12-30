// End-to-end API checks against a running server. Usage: npm run smoke
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const SETS = 100;
/** The fewest actors that can do it. */
const PAR = { easy: 2, medium: 3, hard: 3 };
const MAX_GUESSES = 10;

const read = async (name) =>
  JSON.parse(await readFile(new URL(`../data/${name}`, import.meta.url), "utf8"));
const graph = await read("graph.json");

function decode(ids, links) {
  const credits = Object.fromEntries(ids.map((id) => [id, []]));
  for (let i = 0; i < links.length; i += 2) {
    credits[ids[links[i]]].push(ids[links[i + 1]]);
    credits[ids[links[i + 1]]].push(ids[links[i]]);
  }
  return credits;
}
// Deliberately separate from lib/graph.ts so the two can disagree.
const all = decode(graph.entities.map((e) => e.id), graph.links);
const actorIdsByFame = graph.entities.filter((e) => e.type === "person").sort((a, b) => b.popularity - a.popularity).map((e) => e.id);
const entity = Object.fromEntries(graph.entities.map((e) => [e.id, e]));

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
const deal = async () => (await get("/api/puzzles")).body;
const query = ({ start, target }) => `from=${start.id}&to=${target.id}`;

/** The movie the API should name between two actors, worked out separately. */
function bestShared(a, b, movieIds) {
  const movies = all[a].filter((m) => all[b].includes(m) && !movieIds.includes(m));
  return movies.sort((x, y) => entity[y].popularity - entity[x].popularity)[0];
}

/** Guesses actors in this order, checking every line. Returns whether every movie got joined. */
async function play(startId, targetId, order) {
  const movieIds = [startId, targetId];
  const actorIds = [];
  const joined = new Set([movieIds[0]]);
  const lines = [];
  for (const guessedId of order) {
    const { status, body } = await guess({ startId, targetId, actorIds, guessedId });
    assert.equal(status, 200);
    assert.deepEqual(Object.keys(body).sort(), ["entity", "links"]);
    assert.deepEqual(
      body.links.map(({ from, to, movie }) => [from, to, movie?.id ?? null]),
      [
        ...movieIds.filter((id) => all[guessedId].includes(id)).map((id) => [guessedId, id, null]),
        ...actorIds.filter((a) => bestShared(a, guessedId, movieIds)).map((a) => [guessedId, a, bestShared(guessedId, a, movieIds)]),
      ],
    );
    lines.push(...body.links);
    actorIds.push(guessedId);
  }
  for (const id of joined) {
    for (const { from, to } of lines) {
      if (from === id) joined.add(to);
      if (to === id) joined.add(from);
    }
  }
  return movieIds.every((id) => joined.has(id));
}

function distance(start, target) {
  const steps = new Map([[start, 0]]);
  for (const [id, step] of steps) {
    if (id === target) return step / 2;
    for (const next of all[id]) if (!steps.has(next)) steps.set(next, step + 1);
  }
}

async function puzzles() {
  const sets = [];
  for (let i = 0; i < SETS; i += 10) {
    sets.push(...(await Promise.all(Array.from({ length: 10 }, () => get("/api/puzzles")))));
  }
  const names = new Set();
  const pairs = new Set();
  for (const { status, body, headers } of sets) {
    assert.equal(status, 200);
    assert.match(headers.get("cache-control") ?? "", /no-store/);
    const used = [];
    for (const [difficulty, par] of Object.entries(PAR)) {
      const { start, target, ...rest } = body[difficulty];
      assert.deepEqual(Object.keys(rest).sort(), ["difficulty", "id"]);
      assert.equal(distance(start.id, target.id), par, difficulty);
      for (const { id } of [start, target]) assert.ok(!graph.genres[id].includes("Animation"));
      used.push(start.id, target.id);
      pairs.add([start.id, target.id].sort().join());
    }
    assert.equal(new Set(used).size, 6);
    for (const id of used) names.add(id);
  }
  return `${SETS} sets exactly 2, 3 and 3 actors apart, ${pairs.size} different puzzles, ${names.size} different movies`;
}

async function searches() {
  const cases = [["tom hanks", "Tom Hanks"], ["TOM HANKS", "Tom Hanks"], ["penelope cruz", "Penélope Cruz"],
    ["shelley duvall", "Shelley Duvall"], ["ryan reynolds", "Ryan Reynolds"], ["judi dench", "Judi Dench"]];
  await Promise.all(cases.map(async ([q, expected]) => {
    const { body } = await get(`/api/search?q=${encodeURIComponent(q)}`);
    assert.equal(body.results[0]?.name, expected, `search "${q}"`);
    assert.ok(body.results.every((r) => r.type === "person"), "only actors");
  }));
  assert.equal((await get("/api/search?q=an")).body.results.length, 10);
  for (const q of ["%20%20", "zzzzqqqq"]) assert.deepEqual((await get(`/api/search?q=${q}`)).body.results, []);
  return `${cases.length} lookups, cap and empty`;
}

async function badGuesses() {
  const { easy } = await deal();
  const [a, b] = actorIdsByFame;
  const ok = { startId: easy.start.id, targetId: easy.target.id, actorIds: [a], guessedId: b };
  assert.equal((await guess(ok)).status, 200);
  const full = actorIdsByFame.slice(2, 2 + MAX_GUESSES);
  for (const bad of [null, [], {}, { ...ok, guessedId: a }, { ...ok, actorIds: 1 }, { ...ok, actorIds: full },
    { ...ok, guessedId: "tt0081505" }, { ...ok, targetId: ok.startId }]) {
    assert.equal((await guess(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await guess("{nope", true)).status, 400);
  for (const id of ["nm0", "__proto__"]) assert.equal((await guess({ ...ok, guessedId: id })).status, 404, id);
  return "malformed, repeated, movie, unknown and eleventh guesses are refused";
}

async function solutions() {
  const set = await deal();
  const { id } = set.easy.start;
  assert.equal((await get(`/api/solutions?from=${id}`)).status, 400);
  assert.equal((await get(`/api/solutions?from=${id}&to=${id}`)).status, 400);
  assert.equal((await get(`/api/solutions?from=${id}&to=nope`)).status, 404);
  for (const [difficulty, par] of Object.entries(PAR)) {
    const { start, target } = set[difficulty];
    const { body } = await get(`/api/solutions?${query(set[difficulty])}`);
    assert.ok(body.total >= body.solutions.length && body.solutions.length >= 3);
    for (const { actors, movies } of body.solutions) {
      assert.equal(actors.length, par);
      assert.ok(all[start.id].includes(actors[0].id) && all[target.id].includes(actors.at(-1).id));
      movies.forEach((m, i) => assert.ok(all[m.id].includes(actors[i].id) && all[m.id].includes(actors[i + 1].id)));
    }
    const best = body.solutions[0];
    const order = best.actors.map((a) => a.id);
    assert.equal(await play(start.id, target.id, order), true);
    assert.equal(await play(start.id, target.id, [...order].reverse()), true);
    assert.equal(await play(start.id, target.id, order.slice(1)), false);
    const hint = (await get(`/api/hint?${query(set[difficulty])}`)).body;
    assert.deepEqual(Object.keys(hint).sort(), ["genres", "year"]);
    assert.ok(best.movies.some((m) => m.year === hint.year && String(graph.genres[m.id]) === String(hint.genres)));
  }
  return "optimal answers win in either order but not with an actor missing, and hints name nothing";
}

/** Old and animated movies connect actors too. */
async function wholeSet() {
  const [nicholson, duvall] = ["nm0000197", "nm0001167"];
  const { body } = await guess({ startId: "tt0110912", targetId: "tt0111161", actorIds: [nicholson], guessedId: duvall });
  assert.equal(body.links[0]?.movie.name, "The Shining");
  const [hanks, allen] = ["nm0000158", "nm0000741"];
  const toys = await guess({ startId: "tt0110912", targetId: "tt0111161", actorIds: [hanks], guessedId: allen });
  assert.match(toys.body.links[0]?.movie.name, /^Toy Story/);
  return "The Shining and Toy Story link their actors";
}

async function fullBoard() {
  const { hard } = await deal();
  await play(hard.start.id, hard.target.id, actorIdsByFame.slice(-MAX_GUESSES));
  return `${MAX_GUESSES} guesses are accepted`;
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
await Promise.all([searches, badGuesses, solutions, wholeSet, fullBoard].map(run));
// Last and alone: its own checking keeps this process busy.
await run(puzzles);
process.exitCode = failures.length > 0 ? 1 : 0;
