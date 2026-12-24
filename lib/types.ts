/**
 * Shared contract between the data pipeline (scripts/build_graph.py),
 * the graph engine / API routes, and the UI.
 */

export type EntityType = "movie" | "person";

export type Role = "ACTED IN" | "DIRECTED" | "COMPOSED FOR";

export type PersonRole = "actor" | "director" | "composer";

export interface Entity {
  /** IMDb tconst (movies) or nconst (people). */
  id: string;
  name: string;
  type: EntityType;
  /** Release year. Movies only. */
  year?: number;
  /** The person's most frequent role in the graph. People only. */
  primaryRole?: PersonRole;
  /** Movies: numVotes. People: summed numVotes of their movies in the graph. */
  popularity: number;
}

/** One adjacency entry. Every edge is stored in both directions. */
export interface Edge {
  to: string;
  /** Never empty. Ordered ACTED IN, DIRECTED, COMPOSED FOR. */
  roles: Role[];
}

/** data/graph.json: every known connection. Used for search and checking guesses. */
export interface GraphFile {
  entities: Entity[];
  /**
   * Flat triplets: movie index, person index, role bits (1 acted, 2 directed,
   * 4 composed). Indexes point into `entities`.
   */
  links: number[];
}

/** data/fair.json: well-known names only. Used for puzzles and showing the best route. */
export interface FairFile {
  /** Best known first within each type. */
  ids: string[];
  /** As in GraphFile, with indexes into `ids`. */
  links: number[];
  /** Ids that may start or end a puzzle. */
  ends: string[];
}

export type Adjacency = Record<string, Edge[]>;

/** The complete set, decoded. */
export interface GraphData {
  entities: Entity[];
  adjacency: Adjacency;
}

/** The fair set, decoded. */
export interface FairData {
  /** Best known first within each type. */
  ids: string[];
  adjacency: Adjacency;
  ends: string[];
}

/** One node in a path or chain, with the credit linking it to the previous node. */
export interface PathStep {
  entity: Entity;
  /** null for the first node only. */
  rolesFromPrevious: Role[] | null;
}

export type Difficulty = "easy" | "medium" | "hard";

export interface Puzzle {
  id: string;
  difficulty: Difficulty;
  start: Entity;
  target: Entity;
  /** The fewest guesses that can solve it, using every known credit. */
  par: number;
}

export type PuzzleSet = Record<Difficulty, Puzzle>;

export interface SearchResult extends Entity {
  /** Their best-known movie, set only when several people share the name. */
  knownFor?: string;
}

/** GET /api/search?q=&type= */
export interface SearchResponse {
  results: SearchResult[];
}

/** A line between two entities on the board. */
export interface BoardLink {
  from: string;
  to: string;
  /**
   * Empty when they are two people who worked together. That is only a hint:
   * the movie still has to be named to connect them.
   */
  roles: Role[];
}

/** POST /api/guess */
export interface GuessRequest {
  startId: string;
  targetId: string;
  /** Everything on the board, including start and target, but not the guess. */
  boardIds: string[];
  guessedId: string;
}

export interface GuessResponse {
  entity: Entity;
  /** Lines from the guess to everything on the board it is connected to. May be empty. */
  links: BoardLink[];
  /** True when credits now join start to target. */
  solved: boolean;
  /** True when the guess has no links at all. */
  miss: boolean;
}

/** GET /api/path?from=&to= */
export interface PathResponse {
  /** The best-known shortest route. */
  path: PathStep[];
  /** How many equally short routes use only well-known names. */
  routes: number;
}

/** Body of every non-2xx API response. */
export interface ApiError {
  error: string;
}

/** The game ends on this many guesses that connect to nothing. */
export const MAX_MISSES = 5;
/** The game also ends on this many guesses, whether or not they connect. */
export const MAX_GUESSES = 9;
export const DIFFICULTIES: readonly Difficulty[] = ["easy", "medium", "hard"];

export interface Level {
  par: number;
  start: EntityType;
  target: EntityType;
}

/** People and movies alternate, so par fixes whether the two ends are alike. */
export const LEVELS: Record<Difficulty, Level> = {
  easy: { par: 2, start: "person", target: "movie" },
  medium: { par: 3, start: "person", target: "person" },
  hard: { par: 4, start: "person", target: "movie" },
};

/** Every puzzle has at least this many shortest routes through well-known names. */
export const MIN_ROUTES = 3;
