// End-to-end API checks against a running server. Usage: npm run smoke
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const SETS = 100;
const MAX_GUESSES = 9;
const DIFFICULTIES = ["easy", "medium", "hard"];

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
const query = ({ start, target }) => `from=${start.id}&to=${target.id}`;

/** The movie the API should name between two actors, worked out separately. */
function bestShared(a, b, ends) {
  const movies = all[a].filter((m) => all[b].includes(m) && !ends.includes(m));
  return movies.sort((x, y) => entity[y].popularity - entity[x].popularity)[0];
}

/** Guesses actors in this order, checking every line. Returns whether the ends got joined. */
async function play(startId, targetId, order) {
  const ends = [startId, targetId];
  const actorIds = [];
  const joined = new Set([startId]);
  const lines = [];
  for (const guessedId of order) {
    const { status, body } = await guess({ startId, targetId, actorIds, guessedId });
    assert.equal(status, 200);
    assert.deepEqual(Object.keys(body).sort(), ["entity", "links"]);
    assert.deepEqual(
      body.links.map(({ from, to, movie }) => [from, to, movie?.id ?? null]),
      [
        ...ends.filter((end) => all[guessedId].includes(end)).map((end) => [guessedId, end, null]),
        ...actorIds.filter((a) => bestShared(a, guessedId, ends)).map((a) => [guessedId, a, bestShared(guessedId, a, ends)]),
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
  return joined.has(targetId);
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
    const counts = DIFFICULTIES.map((difficulty) => {
      const { start, target, ...rest } = body[difficulty];
      assert.deepEqual(Object.keys(rest).sort(), ["difficulty", "id"]);
      assert.ok(fair.ends.includes(start.id) && fair.ends.includes(target.id));
      assert.ok(!all[start.id].some((id) => all[target.id].includes(id)), "one actor is enough");
      names.add(start.id).add(target.id);
      pairs.add([start.id, target.id].sort().join());
      return fair.mains[start.id].flatMap((a) =>
        fair.mains[target.id].filter((b) => known[a].some((m) => known[b].includes(m))),
      ).length;
    });
    assert.ok(counts[0] > counts[1] && counts[1] > counts[2] && counts[2] >= 2, `${counts}`);
  }
  return `${SETS} sets, always two actors apart, ${pairs.size} different pairs, ${names.size} different movies`;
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
  const ok = { startId: easy.start.id, targetId: easy.target.id, actorIds: [a], guessedId: b };
  assert.equal((await guess(ok)).status, 200);
  const nine = fair.ids.filter((id) => id.startsWith("nm")).slice(2, 2 + MAX_GUESSES);
  for (const bad of [null, [], {}, { ...ok, guessedId: a }, { ...ok, actorIds: 1 }, { ...ok, actorIds: nine },
    { ...ok, guessedId: "tt0081505" }, { ...ok, targetId: ok.startId }]) {
    assert.equal((await guess(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await guess("{nope", true)).status, 400);
  for (const id of ["nm0", "__proto__"]) assert.equal((await guess({ ...ok, guessedId: id })).status, 404, id);
  return "malformed, repeated, movie, unknown and tenth guesses are refused";
}

async function paths() {
  const set = await deal();
  assert.equal((await get(`/api/path?from=${set.easy.start.id}`)).status, 400);
  assert.equal((await get(`/api/path?from=${set.easy.start.id}&to=nope`)).status, 404);
  for (const p of Object.values(set)) {
    const { body } = await get(`/api/path?${query(p)}`);
    const ids = body.path.map((e) => e.id);
    assert.equal(ids.length, 5);
    assert.ok(ids.every((id) => fair.ids.includes(id)), "optimal path leaves the fair set");
    assert.ok([ids[1], ids[3]].every((id) => fair.mains[ids[2]].includes(id)), "needs a cameo");
    assert.deepEqual([ids[0], ids[4]], [p.start.id, p.target.id]);
    assert.equal(await play(ids[0], ids[4], [ids[1], ids[3]]), true);
    assert.equal(await play(ids[0], ids[4], [ids[3], ids[1]]), true);
    assert.equal(await play(ids[0], ids[4], [ids[1]]), false);
    const hint = (await get(`/api/hint?${query(p)}`)).body;
    assert.deepEqual(hint, { year: body.path[2].year, genres: fair.genres[ids[2]] });
  }
  return "3 optimal paths win in either order, and hints name nothing";
}

/** Two actors joined only by a movie outside the fair set, such as an old or animated one. */
async function wholeSet() {
  const [shining, nicholson, duvall] = ["tt0081505", "nm0000197", "nm0001167"];
  assert.ok(!fair.ids.includes(shining));
  const { body } = await guess({ startId: "tt0110912", targetId: "tt0111161", actorIds: [nicholson], guessedId: duvall });
  assert.equal(body.links[0]?.movie.name, "The Shining");
  const [hanks, allen] = ["nm0000158", "nm0000741"];
  const toys = await guess({ startId: "tt0110912", targetId: "tt0111161", actorIds: [hanks], guessedId: allen });
  assert.match(toys.body.links[0]?.movie.name, /^Toy Story/);
  return "The Shining and Toy Story link their actors";
}

async function fullBoard() {
  const { hard } = await deal();
  const actors = fair.ids.filter((id) => id.startsWith("nm")).slice(-MAX_GUESSES);
  await play(hard.start.id, hard.target.id, actors);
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
await Promise.all([searches, badGuesses, paths, wholeSet, fullBoard].map(run));
// Last and alone: its own checking keeps this process busy.
await run(puzzles);
process.exitCode = failures.length > 0 ? 1 : 0;
