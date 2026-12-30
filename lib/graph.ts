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

/** Genres no puzzle starts or ends with. They still count as connections. */
const POOL_EXCLUDES = ["Animation"];

/** How many of the most popular actors count as well known, which decides the level. */
const KNOWN_ACTORS = 1000;

/**
 * The most often any one movie may come up in a level, as a share of its puzzles.
 * Few famous movies are three actors apart, so some would otherwise be in 1 in 10.
 */
const MAX_SHARE = 0.04;
/** Rounds of evening out before settling for the best so far. */
const BALANCE_ROUNDS = 200;

/** Two movies that make a puzzle, in either order. */
export interface Pair {
  movies: readonly [string, string];
  /** How likely it is to be picked. A level's chances add up to 1. */
  chance: number;
}

export interface Graph {
  readonly entities: readonly Entity[];
  getEntity(id: string): Entity | undefined;
  /** Movies that may start or end a puzzle of this level, the most popular first. */
  pool(difficulty: Difficulty): readonly string[];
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
  /** Every puzzle a level can give. */
  pairs(difficulty: Difficulty): readonly Pair[];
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

/** Gives each pair a chance, equal except where that would put a movie in more than MAX_SHARE of them. */
function balance(found: readonly (readonly [string, string])[]): Pair[] {
  let chances = found.map(() => 1 / found.length);
  for (let round = 0; round < BALANCE_ROUNDS; round++) {
    const shares = new Map<string, number>();
    found.forEach((movies, i) => {
      for (const id of movies) shares.set(id, (shares.get(id) ?? 0) + chances[i]);
    });
    if (Math.max(...shares.values()) <= MAX_SHARE * 1.01) break;
    const excess = (id: string) => Math.max(1, shares.get(id)! / MAX_SHARE);
    chances = chances.map((chance, i) => chance / excess(found[i][0]) / excess(found[i][1]));
    const total = chances.reduce((sum, chance) => sum + chance, 0);
    chances = chances.map((chance) => chance / total);
  }
  return found.map((movies, i) => ({ movies, chance: chances[i] }));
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

  const eligible = entities
    .filter(({ id, type }) => type === "movie" && !genres[id].some((name) => POOL_EXCLUDES.includes(name)))
    .sort(byPopularity)
    .map(({ id }) => id);
  const pool = (difficulty: Difficulty) => eligible.slice(0, LEVELS[difficulty].pool);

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
   * Every way across by the fewest actors, in order. Empty unless the
   * movies are exactly `par` apart.
   */
  function chains(start: string, target: string, par: number): string[][] {
    const [first, last] = [getCredits(start), getCredits(target)];
    if (start === target || shared(first, last).length > 0) return [];
    const [from, to] = [[...first], [...last]];
    if (par === 2) {
      return from.flatMap((a) => to.filter((b) => costarsOf(a).has(b)).map((b) => [a, b]));
    }
    if (shared(costarsOfAll(first), last).length > 0) return [];
    // Who in the target each possible middle actor has worked with.
    const across = new Map<string, string[]>();
    for (const b of to) {
      for (const middle of costarsOf(b)) {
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

  /**
   * For each pair of movies a level could use, checks the distance by the full
   * set and counts the answers that use only well-known actors.
   */
  function findPairs(difficulty: Difficulty): Pair[] {
    const { par, answers: [fewest, most] } = LEVELS[difficulty];
    const movies = pool(difficulty).map((id) => {
      const cast = [...getCredits(id)];
      const known = cast.map((actor) => rank.get(actor)!).filter((r) => r < KNOWN_ACTORS);
      // How many of the well-known cast each well-known actor has worked with.
      const ways = new Uint16Array(KNOWN_ACTORS);
      for (const r of known) {
        for (const costar of costarsOf(searchEntries[r].entity.id)) {
          const other = rank.get(costar)!;
          if (other < KNOWN_ACTORS) ways[other]++;
        }
      }
      return { id, cast, known, ways, near: costarsOfAll(cast) };
    });
    const found: [string, string][] = [];
    movies.forEach((a, i) => {
      for (const b of movies.slice(i + 1)) {
        if (b.cast.some((actor) => getCredits(a.id).has(actor))) continue;
        if (b.cast.some((actor) => a.near.has(actor)) !== (par === 2)) continue;
        const count = par === 2
          ? b.known.reduce((sum, r) => sum + a.ways[r], 0)
          : a.ways.reduce((sum, ways, r) => sum + ways * b.ways[r], 0);
        if (count >= fewest && count <= most) found.push([a.id, b.id]);
      }
    });
    return balance(found);
  }

  const pairsByLevel = new Map<Difficulty, readonly Pair[]>();
  function pairs(difficulty: Difficulty): readonly Pair[] {
    let found = pairsByLevel.get(difficulty);
    if (!found) pairsByLevel.set(difficulty, (found = findPairs(difficulty)));
    return found;
  }

  function generatePuzzleSet(random: () => number = Math.random): PuzzleSet {
    const used = new Set<string>();
    const generate = (difficulty: Difficulty) => {
      const left = pairs(difficulty).filter(({ movies }) => !movies.some((id) => used.has(id)));
      if (left.length === 0) throw new Error(`No ${difficulty} puzzle is left`);
      let at = random() * left.reduce((sum, { chance }) => sum + chance, 0);
      const { movies } = left.find(({ chance }) => (at -= chance) < 0) ?? left[left.length - 1];
      const [start, target] = random() < 0.5 ? movies : [movies[1], movies[0]];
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
    pool,
    getCredits,
    linkToEnd,
    linkActors,
    solutions,
    hint,
    search,
    pairs,
    generatePuzzleSet,
  };
}

let instance: Graph | undefined;

/** The game's graph, built from the data file on first use. */
export function getGraph(): Graph {
  instance ??= createGraph(graphJson as unknown as GraphFile);
  return instance;
}
