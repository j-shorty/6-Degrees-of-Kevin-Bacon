/**
 * Graph engine. Server only: importing this module bundles the datasets,
 * so client components should import from lib/types.ts instead.
 *
 * The complete set decides what connects. The fair set, a small part of it
 * with well-known names only, supplies the puzzles and the routes we show.
 */
import fairJson from "@/data/fair.json";
import graphJson from "@/data/graph.json";
import {
  DIFFICULTIES,
  LEVELS,
  type BoardLink,
  type Difficulty,
  type Entity,
  type FairFile,
  type GraphFile,
  type HintResponse,
  type Links,
  type PathResponse,
  type PuzzleSet,
  type SearchResult,
} from "./types";

/** Added to a route through a cameo. Obscurity adds up to less than this. */
const CAMEO_COST = 3;

/** Starts whose targets are pooled for each puzzle. */
const POOLED_STARTS = 3;

export interface Graph {
  readonly entities: readonly Entity[];
  getEntity(id: string): Entity | undefined;
  /** An actor's movies or a movie's cast, in the complete set. */
  getCredits(id: string): ReadonlySet<string>;
  /** The line from an actor to one of the two ends, or null if they weren't in it. */
  linkToEnd(actor: string, end: string): BoardLink | null;
  /** The line between two actors who share a movie other than the ends, or null. */
  linkActors(from: string, to: string, ends: readonly string[]): BoardLink | null;
  /** The best-known way to join two movies through two actors in the fair set, or null. */
  bestRoute(start: string, target: string): PathResponse | null;
  /** Describes the movie in the middle of the best route, without naming anything. */
  hint(start: string, target: string): HintResponse | null;
  /** Finds actors by name. */
  search(query: string, limit?: number): SearchResult[];
  /** `random` must return values in [0, 1), like Math.random. */
  generatePuzzleSet(random?: () => number): PuzzleSet;
}

// Letters that Unicode decomposition does not reduce to ASCII.
const SPECIAL_LETTERS: ReadonlyMap<string, string> = new Map([
  ["ø", "o"],
  ["ł", "l"],
  ["æ", "ae"],
  ["œ", "oe"],
  ["ß", "ss"],
  ["đ", "d"],
  ["ð", "d"],
  ["þ", "th"],
  ["ı", "i"],
]);

/** Lowercase, unaccented words separated by single spaces. */
export function normalizeName(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[øłæœßđðþı]/g, (letter) => SPECIAL_LETTERS.get(letter) ?? letter)
    .replace(/['’‘ʼ`´]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

interface SearchEntry {
  entity: Entity;
  name: string;
  /** `name` without spaces, so "spiderman" finds "Spider-Man". */
  compact: string;
}

/** 0 exact, 1 name prefix, 2 word prefix, 3 substring, -1 no match. */
function matchRank(entry: SearchEntry, query: string, compactQuery: string): number {
  if (entry.name === query || entry.compact === compactQuery) return 0;
  if (entry.name.startsWith(query)) return 1;
  const singleWord = query === compactQuery;
  if (singleWord && entry.compact.startsWith(compactQuery)) return 1;
  if (entry.name.includes(` ${query}`)) return 2;
  if (entry.name.includes(query)) return 3;
  // Matches across word breaks are only meaningful for longer queries.
  if (compactQuery.length >= 3 && entry.compact.includes(compactQuery)) return 3;
  return -1;
}

function byPopularity(a: Entity, b: Entity): number {
  return b.popularity - a.popularity || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

type Credits = Map<string, Set<string>>;

/** Turns the data files' flat pairs into credits in both directions. */
export function decodeLinks(ids: readonly string[], links: Links): Credits {
  const credits: Credits = new Map(ids.map((id) => [id, new Set()]));
  for (let i = 0; i < links.length; i += 2) {
    const [movie, actor] = [ids[links[i]], ids[links[i + 1]]];
    credits.get(movie)!.add(actor);
    credits.get(actor)!.add(movie);
  }
  return credits;
}

const NOTHING: ReadonlySet<string> = new Set();

function shared(a: ReadonlySet<string>, b: ReadonlySet<string>): string[] {
  const [few, many] = a.size <= b.size ? [a, b] : [b, a];
  return [...few].filter((id) => many.has(id));
}

interface Route {
  /** Actor in the start, the movie the two share, actor in the target. */
  middle: [string, string, string];
  /** Lower is better known. A cameo costs more than any main part. */
  cost: number;
}

export function createGraph(complete: GraphFile, fair: FairFile): Graph {
  const { entities } = complete;
  const entityById = new Map(entities.map((entity) => [entity.id, entity]));
  const unknown = fair.ids.find((id) => !entityById.has(id));
  if (unknown) throw new Error(`The fair set has an unknown entity "${unknown}"`);

  const credits = decodeLinks(entities.map(({ id }) => id), complete.links);
  const known = decodeLinks(fair.ids, fair.links);
  const getCredits = (id: string) => credits.get(id) ?? NOTHING;
  const getKnown = (id: string) => known.get(id) ?? NOTHING;

  const nameCounts = new Map<string, number>();
  const searchEntries: SearchEntry[] = entities
    .filter(({ type }) => type === "person")
    .sort(byPopularity)
    .map((entity) => {
      const name = normalizeName(entity.name);
      nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
      return { entity, name, compact: name.replaceAll(" ", "") };
    });

  const mains = new Map(Object.entries(fair.mains).map(([id, cast]) => [id, new Set(cast)]));

  /** 0 for the best-known name of its type, up to 1 for the least known in the fair set. */
  const obscurity = new Map<string, number>();
  for (const type of ["movie", "person"] as const) {
    const ranked = fair.ids.filter((id) => entityById.get(id)!.type === type);
    ranked.forEach((id, index) => obscurity.set(id, index / ranked.length));
  }

  function linkToEnd(actor: string, end: string): BoardLink | null {
    return getCredits(actor).has(end) ? { from: actor, to: end, movie: null } : null;
  }

  function linkActors(from: string, to: string, ends: readonly string[]): BoardLink | null {
    // Two actors who only share an end are both linked to it already.
    const movies = shared(getCredits(from), getCredits(to))
      .filter((id) => !ends.includes(id))
      .map((id) => entityById.get(id)!)
      .sort(byPopularity);
    return movies.length > 0 ? { from, to, movie: movies[0] } : null;
  }

  const cameoCost = (movie: string, actors: string[]) =>
    actors.every((actor) => mains.get(movie)!.has(actor)) ? 0 : CAMEO_COST;

  /** The best-known movie two fair actors share, preferably with main parts for both. */
  const meetings = new Map<string, string | null>();
  function meeting(a: string, b: string): string | null {
    const key = a < b ? `${a} ${b}` : `${b} ${a}`;
    let movie = meetings.get(key);
    if (movie === undefined) {
      const movies = shared(getKnown(a), getKnown(b));
      const cost = (id: string) => obscurity.get(id)! + cameoCost(id, [a, b]);
      movies.sort((x, y) => cost(x) - cost(y));
      movie = movies[0] ?? null;
      meetings.set(key, movie);
    }
    return movie;
  }

  /** One route for each pair of fair actors that joins the two movies, best known first. */
  function routesBetween(start: string, target: string): Route[] {
    if (shared(getCredits(start), getCredits(target)).length > 0) return [];
    const routes: Route[] = [];
    for (const a of mains.get(start) ?? []) {
      for (const b of mains.get(target) ?? []) {
        const movie = meeting(a, b);
        if (movie === null) continue;
        const middle: Route["middle"] = [a, movie, b];
        const cost = middle.reduce((sum, id) => sum + obscurity.get(id)!, cameoCost(movie, [a, b]));
        routes.push({ middle, cost });
      }
    }
    return routes.sort((x, y) => x.cost - y.cost);
  }

  function bestRoute(start: string, target: string): PathResponse | null {
    const routes = routesBetween(start, target);
    if (routes.length === 0) return null;
    const ids = [start, ...routes[0].middle, target];
    return { path: ids.map((id) => entityById.get(id)!), routes: routes.length };
  }

  function hint(start: string, target: string): HintResponse | null {
    const movie = bestRoute(start, target)?.path[2];
    return movie ? { year: movie.year!, genres: fair.genres[movie.id] } : null;
  }

  function search(query: string, limit = 10): SearchResult[] {
    const normalized = normalizeName(query);
    if (normalized === "") return [];
    const compactQuery = normalized.replaceAll(" ", "");
    // Entries are already in popularity order, so each rank's bucket is too.
    const buckets: SearchEntry[][] = [[], [], [], []];
    for (const entry of searchEntries) {
      const rank = matchRank(entry, normalized, compactQuery);
      if (rank >= 0) buckets[rank].push(entry);
    }
    return buckets.flat().slice(0, limit).map(({ entity, name }) => {
      if (nameCounts.get(name) === 1) return entity;
      const movies = [...getCredits(entity.id)].map((id) => entityById.get(id)!);
      return { ...entity, knownFor: movies.sort(byPopularity)[0]?.name };
    });
  }

  type Targets = Record<Difficulty, string[]>;
  const knownTargets = new Map<string, Targets>();

  /** Every movie that makes a fair puzzle with `start`, by difficulty. */
  function targetsFor(start: string): Targets {
    let targets = knownTargets.get(start);
    if (!targets) {
      targets = { easy: [], medium: [], hard: [] };
      for (const target of fair.ends) {
        if (target === start) continue;
        const routes = routesBetween(start, target);
        // The optimal path must not need a cameo.
        if (routes.length === 0 || routes[0].cost >= CAMEO_COST) continue;
        const count = routes.length;
        const difficulty = DIFFICULTIES.find((name) => {
          const [fewest, most] = LEVELS[name].routes;
          return count >= fewest && count <= most;
        });
        if (difficulty) targets[difficulty].push(target);
      }
      knownTargets.set(start, targets);
    }
    return targets;
  }

  function generatePuzzleSet(random: () => number = Math.random): PuzzleSet {
    const used = new Set<string>();
    const generate = (difficulty: Difficulty) => {
      // Pooled, so that a start with only a few targets doesn't keep dealing the same puzzle.
      const pool: [string, string][] = [];
      let pooled = 0;
      for (const start of shuffled(fair.ends, random)) {
        if (used.has(start)) continue;
        const targets = targetsFor(start)[difficulty].filter((id) => !used.has(id));
        pool.push(...targets.map((target): [string, string] => [start, target]));
        if (targets.length > 0 && ++pooled === POOLED_STARTS) break;
      }
      if (pool.length === 0) throw new Error(`No fair ${difficulty} puzzle is left`);
      const [start, target] = pool[Math.floor(random() * pool.length)];
      used.add(start).add(target);
      return {
        id: `${difficulty}-${crypto.randomUUID()}`,
        difficulty,
        start: entityById.get(start)!,
        target: entityById.get(target)!,
      };
    };
    return Object.fromEntries(
      DIFFICULTIES.map((difficulty) => [difficulty, generate(difficulty)]),
    ) as PuzzleSet;
  }

  return {
    entities,
    getEntity: (id) => entityById.get(id),
    getCredits,
    linkToEnd,
    linkActors,
    bestRoute,
    hint,
    search,
    generatePuzzleSet,
  };
}

let instance: Graph | undefined;

/** The game's graph, built from the data files on first use. */
export function getGraph(): Graph {
  instance ??= createGraph(graphJson as unknown as GraphFile, fairJson as unknown as FairFile);
  return instance;
}
