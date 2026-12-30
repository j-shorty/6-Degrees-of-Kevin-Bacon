/**
 * Graph engine. Server only: importing this module bundles the datasets,
 * so client components should import from lib/types.ts instead.
 *
 * The complete set decides what connects. The fair set, a small part of it
 * with well-known names only, supplies the puzzles and the answers we show.
 */
import fairJson from "@/data/fair.json";
import graphJson from "@/data/graph.json";
import {
  DIFFICULTIES,
  LEVELS,
  MAX_SOLUTIONS,
  type BoardLink,
  type Difficulty,
  type Entity,
  type FairFile,
  type GraphFile,
  type HintResponse,
  type Links,
  type PuzzleSet,
  type SearchResult,
  type Solution,
  type SolutionsResponse,
} from "./types";

/** Added for each link through a cameo. Obscurity adds up to far less than this. */
const CAMEO_COST = 100;

/** Random puzzles tried before giving up. A few are enough with the real data. */
const ATTEMPTS = 2000;

export interface Graph {
  readonly entities: readonly Entity[];
  getEntity(id: string): Entity | undefined;
  /** An actor's movies or a movie's cast, in the complete set. */
  getCredits(id: string): ReadonlySet<string>;
  /** The line from an actor to one of the puzzle's movies, or null if they weren't in it. */
  linkToMovie(actor: string, movie: string): BoardLink | null;
  /** The line between two actors who share a movie outside the puzzle, or null. */
  linkActors(from: string, to: string, puzzle: readonly string[]): BoardLink | null;
  /** Every way to join these movies with one well-known actor from each, or null. */
  solutions(movies: readonly string[]): SolutionsResponse | null;
  /** Describes a linking movie in the best-known answer, without naming anything. */
  hint(movies: readonly string[]): HintResponse | null;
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

interface Meeting {
  movie: string;
  /** Lower is better known. A cameo costs more than any main part. */
  cost: number;
}

/** One actor from each movie, by id. */
interface Answer {
  actors: string[];
  links: { from: string; to: string; movie: string }[];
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

  function linkToMovie(actor: string, movie: string): BoardLink | null {
    return getCredits(actor).has(movie) ? { from: actor, to: movie, movie: null } : null;
  }

  function linkActors(from: string, to: string, puzzle: readonly string[]): BoardLink | null {
    // Two actors who only share one of the puzzle's movies are both linked to it already.
    const movies = shared(getCredits(from), getCredits(to))
      .filter((id) => !puzzle.includes(id))
      .map((id) => entityById.get(id)!)
      .sort(byPopularity);
    return movies.length > 0 ? { from, to, movie: movies[0] } : null;
  }

  const cameoCost = (movie: string, actors: string[]) =>
    actors.every((actor) => mains.get(movie)!.has(actor)) ? 0 : CAMEO_COST;

  /** The best-known movie two fair actors share, preferably with main parts for both. */
  const meetings = new Map<string, Meeting | null>();
  function meeting(a: string, b: string): Meeting | null {
    const key = a < b ? `${a} ${b}` : `${b} ${a}`;
    let best = meetings.get(key);
    if (best === undefined) {
      best = null;
      for (const movie of shared(getKnown(a), getKnown(b))) {
        const cost = obscurity.get(movie)! + cameoCost(movie, [a, b]);
        if (!best || cost < best.cost) best = { movie, cost };
      }
      meetings.set(key, best);
    }
    return best;
  }

  /** The best-known links that join all these actors to each other, or null. */
  function join(actors: readonly string[]): Pick<Answer, "links" | "cost"> | null {
    const links: Answer["links"] = [];
    let cost = 0;
    const joined = new Set([actors[0]]);
    while (joined.size < actors.length) {
      let next: (Meeting & { from: string; to: string }) | null = null;
      for (const from of joined) {
        for (const to of actors) {
          if (joined.has(to)) continue;
          const met = meeting(from, to);
          if (met && (!next || met.cost < next.cost)) next = { ...met, from, to };
        }
      }
      if (!next) return null;
      joined.add(next.to);
      cost += next.cost;
      links.push({ from: next.from, to: next.to, movie: next.movie });
    }
    return { links, cost };
  }

  const apart = (a: string, b: string) => shared(getCredits(a), getCredits(b)).length === 0;

  /** Every choice of one well-known actor per movie that joins them all, best known first. */
  function answersFor(movies: readonly string[]): Answer[] {
    if (movies.some((a, i) => movies.slice(i + 1).some((b) => a === b || !apart(a, b)))) return [];
    const answers: Answer[] = [];
    const actors: string[] = [];
    const choose = () => {
      if (actors.length === movies.length) {
        const joined = join(actors);
        if (!joined) return;
        const cost = actors.reduce((sum, id) => sum + obscurity.get(id)!, joined.cost);
        answers.push({ actors: [...actors], links: joined.links, cost });
        return;
      }
      for (const actor of mains.get(movies[actors.length]) ?? []) {
        actors.push(actor);
        choose();
        actors.pop();
      }
    };
    choose();
    return answers.sort((a, b) => a.cost - b.cost);
  }

  function solutions(movies: readonly string[]): SolutionsResponse | null {
    const answers = answersFor(movies);
    if (answers.length === 0) return null;
    const entity = (id: string) => entityById.get(id)!;
    return {
      solutions: answers.slice(0, MAX_SOLUTIONS).map(
        ({ actors, links }): Solution => ({
          actors: actors.map(entity),
          links: links.map(({ from, to, movie }) => ({
            from: entity(from),
            to: entity(to),
            movie: entity(movie),
          })),
        }),
      ),
      total: answers.length,
    };
  }

  function hint(movies: readonly string[]): HintResponse | null {
    const links = answersFor(movies)[0]?.links;
    if (!links) return null;
    const [movie] = links.map((link) => link.movie).sort((a, b) => obscurity.get(a)! - obscurity.get(b)!);
    return { year: entityById.get(movie)!.year!, genres: fair.genres[movie] };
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

  /** The movies each actor has a main part in, of those a puzzle may ask for. */
  const endsWith = new Map<string, string[]>();
  for (const end of fair.ends) {
    for (const actor of mains.get(end) ?? []) {
      endsWith.set(actor, [...(endsWith.get(actor) ?? []), end]);
    }
  }
  const partners = new Map<string, string[]>();
  /** Actors who have shared a movie with this one, both in main parts. */
  function partnersOf(actor: string): string[] {
    let found = partners.get(actor);
    if (!found) {
      found = [...endsWith.keys()].filter((other) => {
        const met = other === actor ? null : meeting(actor, other);
        return met !== null && met.cost < CAMEO_COST;
      });
      partners.set(actor, found);
    }
    return found;
  }

  /**
   * Movies that one actor each can join, grown outwards from an actor. Drawn at
   * random, four or six famous movies hardly ever have a well-known answer.
   */
  function growMovies(count: number, used: ReadonlySet<string>, random: () => number): string[] | null {
    const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)];
    const free = fair.ends.filter((id) => !used.has(id) && mains.get(id)!.size > 0);
    if (free.length === 0) return null;
    const movies = [pick(free)];
    const actors = [pick([...mains.get(movies[0])!])];
    while (movies.length < count) {
      const ways = new Map<string, string[]>();
      for (const partner of new Set(actors.flatMap(partnersOf))) {
        for (const end of endsWith.get(partner)!) {
          if (used.has(end)) continue;
          ways.set(end, [...(ways.get(end) ?? []), partner]);
        }
      }
      // By movie and not by actor, so that the busiest actors don't decide every puzzle.
      const next = shuffled([...ways.keys()], random).find((end) =>
        movies.every((movie) => movie !== end && apart(movie, end)),
      );
      if (next === undefined) return null;
      movies.push(next);
      actors.push(pick(ways.get(next)!));
    }
    return shuffled(movies, random);
  }

  function generatePuzzleSet(random: () => number = Math.random): PuzzleSet {
    const used = new Set<string>();
    const generate = (difficulty: Difficulty) => {
      const level = LEVELS[difficulty];
      for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
        const movies = growMovies(level.movies, used, random);
        if (!movies) continue;
        const answers = answersFor(movies);
        // The best-known answer must not need a cameo.
        if (answers.length < level.answers || answers[0].cost >= CAMEO_COST) continue;
        for (const id of movies) used.add(id);
        return {
          id: `${difficulty}-${crypto.randomUUID()}`,
          difficulty,
          movies: movies.map((id) => entityById.get(id)!),
        };
      }
      throw new Error(`No fair ${difficulty} puzzle is left`);
    };
    return Object.fromEntries(
      DIFFICULTIES.map((difficulty) => [difficulty, generate(difficulty)]),
    ) as PuzzleSet;
  }

  return {
    entities,
    getEntity: (id) => entityById.get(id),
    getCredits,
    linkToMovie,
    linkActors,
    solutions,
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
