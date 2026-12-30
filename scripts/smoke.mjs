// End-to-end API checks against a running server. Usage: npm run smoke
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const SETS = 100;
/** Movies to connect, which is also the fewest actors that can do it, then the guess limit. */
const RULES = { easy: [2, 9], medium: [4, 11], hard: [6, 13] };

const read = async (name) =>
  JSON.parse(await readFile(new URL(`../data/${name}`, import.meta.url), "utf8"));
const graph = await read("graph.json");
const fair = await read("fair.json");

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
const known = decode(fair.ids, fair.links);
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
const query = ({ movies }) => `movies=${movies.map((m) => m.id).join()}`;

/** The movie the API should name between two actors, worked out separately. */
function bestShared(a, b, movieIds) {
  const movies = all[a].filter((m) => all[b].includes(m) && !movieIds.includes(m));
  return movies.sort((x, y) => entity[y].popularity - entity[x].popularity)[0];
}

/** Guesses actors in this order, checking every line. Returns whether every movie got joined. */
async function play(movieIds, order) {
  const actorIds = [];
  const joined = new Set([movieIds[0]]);
  const lines = [];
  for (const guessedId of order) {
    const { status, body } = await guess({ movieIds, actorIds, guessedId });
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
    for (const [difficulty, [count]] of Object.entries(RULES)) {
      const { movies, ...rest } = body[difficulty];
      const ids = movies.map((m) => m.id);
      assert.deepEqual(Object.keys(rest).sort(), ["difficulty", "id"]);
      assert.equal(ids.length, count);
      assert.ok(ids.every((id) => fair.ends.includes(id)));
      const cast = ids.flatMap((id) => all[id]);
      assert.equal(new Set(cast).size, cast.length, "one actor is in two of the movies");
      used.push(...ids);
      pairs.add([...ids].sort().join());
    }
    assert.equal(new Set(used).size, used.length);
    for (const id of used) names.add(id);
  }
  return `${SETS} sets needing at least 2, 4 and 6 actors, ${pairs.size} different puzzles, ${names.size} different movies`;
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
  const [a, b] = fair.ids.filter((id) => id.startsWith("nm"));
  const ok = { movieIds: easy.movies.map((m) => m.id), actorIds: [a], guessedId: b };
  assert.equal((await guess(ok)).status, 200);
  const nine = fair.ids.filter((id) => id.startsWith("nm")).slice(2, 2 + RULES.easy[1]);
  for (const bad of [null, [], {}, { ...ok, guessedId: a }, { ...ok, actorIds: 1 }, { ...ok, actorIds: nine },
    { ...ok, guessedId: "tt0081505" }, { ...ok, movieIds: [ok.movieIds[0], ok.movieIds[0]] }, { ...ok, movieIds: ok.movieIds.slice(1) }]) {
    assert.equal((await guess(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await guess("{nope", true)).status, 400);
  for (const id of ["nm0", "__proto__"]) assert.equal((await guess({ ...ok, guessedId: id })).status, 404, id);
  return "malformed, repeated, movie, unknown and tenth guesses are refused";
}

async function solutions() {
  const set = await deal();
  const [first] = set.easy.movies;
  assert.equal((await get("/api/solutions")).status, 400);
  assert.equal((await get(`/api/solutions?movies=${first.id}`)).status, 400);
  assert.equal((await get(`/api/solutions?movies=${first.id},nope`)).status, 404);
  for (const p of Object.values(set)) {
    const { body } = await get(`/api/solutions?${query(p)}`);
    const movieIds = p.movies.map((m) => m.id);
    assert.ok(body.total >= body.solutions.length && body.solutions.length >= 2);
    for (const { actors, links } of body.solutions) {
      assert.equal(actors.length, movieIds.length);
      actors.forEach((a, i) => assert.ok(fair.mains[movieIds[i]].includes(a.id)));
      for (const { from, to, movie } of links) assert.ok(known[from.id].includes(movie.id) && known[to.id].includes(movie.id));
    }
    const best = body.solutions[0];
    for (const { from, to, movie } of best.links) {
      assert.ok([from, to].every((a) => fair.mains[movie.id].includes(a.id)), "needs a cameo");
    }
    const order = best.actors.map((a) => a.id);
    assert.equal(await play(movieIds, order), true);
    assert.equal(await play(movieIds, [...order].reverse()), true);
    assert.equal(await play(movieIds, order.slice(1)), false);
    const hint = (await get(`/api/hint?${query(p)}`)).body;
    assert.deepEqual(Object.keys(hint).sort(), ["genres", "year"]);
    assert.ok(best.links.some(({ movie }) => movie.year === hint.year && String(fair.genres[movie.id]) === String(hint.genres)));
  }
  return "optimal answers win in either order but not with an actor missing, and hints name nothing";
}

/** Two actors joined only by a movie outside the fair set, such as an old or animated one. */
async function wholeSet() {
  const [shining, nicholson, duvall] = ["tt0081505", "nm0000197", "nm0001167"];
  assert.ok(!fair.ids.includes(shining));
  const { body } = await guess({ movieIds: ["tt0110912", "tt0111161"], actorIds: [nicholson], guessedId: duvall });
  assert.equal(body.links[0]?.movie.name, "The Shining");
  const [hanks, allen] = ["nm0000158", "nm0000741"];
  const toys = await guess({ movieIds: ["tt0110912", "tt0111161"], actorIds: [hanks], guessedId: allen });
  assert.match(toys.body.links[0]?.movie.name, /^Toy Story/);
  return "The Shining and Toy Story link their actors";
}

async function fullBoard() {
  const set = await deal();
  const people = fair.ids.filter((id) => id.startsWith("nm"));
  for (const [difficulty, [, limit]] of Object.entries(RULES)) {
    await play(set[difficulty].movies.map((m) => m.id), people.slice(-limit));
  }
  return "9, 11 and 13 guesses are accepted";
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
