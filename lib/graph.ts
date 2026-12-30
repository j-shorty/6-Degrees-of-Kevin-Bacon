/**
 * Graph engine. Server only: importing this module bundles the dataset,
 * so client components should import from lib/types.ts instead.
 *
 * The full set decides everything about a puzzle: what connects, how far apart
 * two movies are, the optimal answers and the hint. The starting pool only
 * decides which movies a puzzle may start or end with.
 */
import graphJson from "@/data/graph.json";
import {
  DIFFICULTIES,
  LEVELS,
  MAX_SOLUTIONS,
  type BoardLink,
  type Difficulty,
  type Entity,
  type GraphFile,
  type HintResponse,
  type Links,
  type PuzzleSet,
  type SearchResult,
  type Solution,
  type SolutionsResponse,
} from "./types";

/** The starting pool: this many of the movies with the most votes, from any year... */
const POOL_SIZE = 1000;
/** ...except these. They still count as connections. */
const POOL_EXCLUDES = ["Animation"];

/** How many of the most popular actors count as well known, which decides the level. */
const KNOWN_ACTORS = 1000;

/** Starts tried before giving up, and targets tried for each. */
const START_ATTEMPTS = 300;
const TARGET_ATTEMPTS = 25;

export interface Graph {
  readonly entities: readonly Entity[];
  getEntity(id: string): Entity | undefined;
  /** Movies that may start or end a puzzle, the most popular first. */
  readonly pool: readonly string[];
  /** An actor's movies or a movie's cast. */
  getCredits(id: string): ReadonlySet<string>;
  /** The line from an actor to one of the two ends, or null if they weren't in it. */
  linkToEnd(actor: string, end: string): BoardLink | null;
  /** The line between two actors who share a movie other than the ends, or null. */
  linkActors(from: string, to: string, ends: readonly string[]): BoardLink | null;
  /** Every shortest way to connect two movies, or null unless they are two or three actors apart. */
  solutions(start: string, target: string): SolutionsResponse | null;
  /** Describes a linking movie in the best-known answer, without naming anything. */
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

/** Turns the data file's flat pairs into credits in both directions. */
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

export function createGraph({ entities, links, genres }: GraphFile): Graph {
  const entityById = new Map(entities.map((entity) => [entity.id, entity]));
  const credits = decodeLinks(entities.map(({ id }) => id), links);
  const getCredits = (id: string) => credits.get(id) ?? NOTHING;

  const pool = entities
    .filter(({ id, type }) => type === "movie" && !genres[id].some((name) => POOL_EXCLUDES.includes(name)))
    .sort(byPopularity)
    .slice(0, POOL_SIZE)
    .map(({ id }) => id);

  const nameCounts = new Map<string, number>();
  const searchEntries: SearchEntry[] = entities
    .filter(({ type }) => type === "person")
    .sort(byPopularity)
    .map((entity) => {
      const name = normalizeName(entity.name);
      nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
      return { entity, name, compact: name.replaceAll(" ", "") };
    });

  /** 0 for the most popular actor. */
  const rank = new Map(searchEntries.map(({ entity }, index) => [entity.id, index]));
  const isKnown = (actor: string) => rank.get(actor)! < KNOWN_ACTORS;

  function linkToEnd(actor: string, end: string): BoardLink | null {
    return getCredits(actor).has(end) ? { from: actor, to: end, movie: null } : null;
  }

  /** The best-known movie two actors share, other than the ends. */
  function sharedMovie(a: string, b: string, ends: readonly string[]): Entity | null {
    let best: Entity | null = null;
    for (const id of shared(getCredits(a), getCredits(b))) {
      const movie = entityById.get(id)!;
      if (!ends.includes(id) && (!best || byPopularity(movie, best) < 0)) best = movie;
    }
    return best;
  }

  function linkActors(from: string, to: string, ends: readonly string[]): BoardLink | null {
    // Two actors who only share an end are both linked to it already.
    const movie = sharedMovie(from, to, ends);
    return movie && { from, to, movie };
  }

  const costars = new Map<string, ReadonlySet<string>>();
  /** Everyone who has shared a movie with this actor, themselves included. */
  function costarsOf(actor: string): ReadonlySet<string> {
    let found = costars.get(actor);
    if (!found) {
      found = new Set([...getCredits(actor)].flatMap((movie) => [...getCredits(movie)]));
      costars.set(actor, found);
    }
    return found;
  }

  /** Everyone who has shared a movie with one of these actors. */
  const costarsOfAll = (actors: Iterable<string>) =>
    new Set([...actors].flatMap((actor) => [...costarsOf(actor)]));

  /**
   * Every way across by the fewest actors, in order, using only actors that
   * `allow` accepts. Empty unless the movies are exactly `par` apart, which is
   * always judged by the full set.
   */
  function chains(
    start: string,
    target: string,
    par: number,
    allow: (actor: string) => boolean = () => true,
  ): string[][] {
    const [first, last] = [getCredits(start), getCredits(target)];
    if (start === target || shared(first, last).length > 0) return [];
    const [from, to] = [[...first].filter(allow), [...last].filter(allow)];
    if (par === 2) {
      return from.flatMap((a) => to.filter((b) => costarsOf(a).has(b)).map((b) => [a, b]));
    }
    if (shared(costarsOfAll(first), last).length > 0) return [];
    // Who in the target each possible middle actor has worked with.
    const across = new Map<string, string[]>();
    for (const b of to) {
      for (const middle of costarsOf(b)) {
        if (!allow(middle)) continue;
        const reached = across.get(middle);
        if (reached) reached.push(b);
        else across.set(middle, [b]);
      }
    }
    return from.flatMap((a) =>
      [...costarsOf(a)].flatMap((middle) => (across.get(middle) ?? []).map((b) => [a, middle, b])),
    );
  }

  /** The chains at whichever distance the movies are, the best-known actors first. */
  function shortestChains(start: string, target: string): string[][] {
    const near = chains(start, target, 2);
    const found = near.length > 0 ? near : chains(start, target, 3);
    const cost = (chain: string[]) => chain.reduce((sum, actor) => sum + rank.get(actor)!, 0);
    return found
      .map((chain) => ({ chain, cost: cost(chain) }))
      .sort((a, b) => a.cost - b.cost)
      .map(({ chain }) => chain);
  }

  const moviesAlong = (chain: string[], ends: readonly string[]) =>
    chain.slice(1).map((actor, i) => sharedMovie(chain[i], actor, ends)!);

  function solutions(start: string, target: string): SolutionsResponse | null {
    const found = shortestChains(start, target);
    if (found.length === 0) return null;
    return {
      solutions: found.slice(0, MAX_SOLUTIONS).map(
        (chain): Solution => ({
          actors: chain.map((id) => entityById.get(id)!),
          movies: moviesAlong(chain, [start, target]),
        }),
      ),
      total: found.length,
    };
  }

  function hint(start: string, target: string): HintResponse | null {
    const [best] = shortestChains(start, target);
    if (!best) return null;
    const [movie] = moviesAlong(best, [start, target]).sort(byPopularity);
    return { year: movie.year!, genres: genres[movie.id] };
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

  function generatePuzzleSet(random: () => number = Math.random): PuzzleSet {
    const used = new Set<string>();
    const generate = (difficulty: Difficulty) => {
      const { par, answers: [fewest, most] } = LEVELS[difficulty];
      for (const start of shuffled(pool, random).slice(0, START_ATTEMPTS)) {
        if (used.has(start)) continue;
        const cast = getCredits(start);
        const near = costarsOfAll(cast);
        const targets = pool.filter((id) => {
          if (id === start || used.has(id)) return false;
          const others = [...getCredits(id)];
          return !others.some((a) => cast.has(a)) && others.some((a) => near.has(a)) === (par === 2);
        });
        for (const target of shuffled(targets, random).slice(0, TARGET_ATTEMPTS)) {
          const count = chains(start, target, par, isKnown).length;
          if (count < fewest || count > most) continue;
          used.add(start).add(target);
          return {
            id: `${difficulty}-${crypto.randomUUID()}`,
            difficulty,
            start: entityById.get(start)!,
            target: entityById.get(target)!,
          };
        }
      }
      throw new Error(`No ${difficulty} puzzle is left`);
    };
    return Object.fromEntries(
      DIFFICULTIES.map((difficulty) => [difficulty, generate(difficulty)]),
    ) as PuzzleSet;
  }

  return {
    entities,
    getEntity: (id) => entityById.get(id),
    pool,
    getCredits,
    linkToEnd,
    linkActors,
    solutions,
    hint,
    search,
    generatePuzzleSet,
  };
}

let instance: Graph | undefined;

/** The game's graph, built from the data file on first use. */
export function getGraph(): Graph {
  instance ??= createGraph(graphJson as unknown as GraphFile);
  return instance;
}
