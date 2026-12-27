/**
 * Shared contract between the data pipeline (scripts/build_graph.py),
 * the graph engine / API routes, and the UI.
 */

export type EntityType = "movie" | "person";

export interface Entity {
  /** IMDb tconst (movies) or nconst (people). */
  id: string;
  name: string;
  /** Every person is an actor. */
  type: EntityType;
  /** Release year. Movies only. */
  year?: number;
  /** Movies: numVotes. People: summed numVotes of their movies in the graph. */
  popularity: number;
}

/** Flat pairs of indexes: movie, actor, movie, actor, ... */
export type Links = number[];

/**
 * data/graph.json, the complete set: US movies of any year, animated ones
 * included, and everyone who acted in them. Used for search and checking guesses.
 */
export interface GraphFile {
  entities: Entity[];
  /** Indexes point into `entities`. */
  links: Links;
}

/**
 * data/fair.json, the fair set: well-known live-action movies from 1990 on, and
 * well-known actors in them. The only source of starts, targets, optimal paths
 * and hints.
 */
export interface FairFile {
  /** Best known first within each type. */
  ids: string[];
  /** Indexes point into `ids`. */
  links: Links;
  /** Movies that may start or end a puzzle. */
  ends: string[];
  /** For every movie in the set, the actors who have a main part and not a cameo. */
  mains: Record<string, string[]>;
  /** IMDb genres of every movie in the set. */
  genres: Record<string, string[]>;
}

export type Difficulty = "easy" | "medium" | "hard";

export interface Puzzle {
  id: string;
  difficulty: Difficulty;
  start: Entity;
  target: Entity;
}

export type PuzzleSet = Record<Difficulty, Puzzle>;

export interface SearchResult extends Entity {
  /** Their best-known movie, set only when several people share the name. */
  knownFor?: string;
}

/** GET /api/search?q= Actors only. */
export interface SearchResponse {
  results: SearchResult[];
}

/** A line on the board, from an actor to the start, the target or another actor. */
export interface BoardLink {
  from: string;
  to: string;
  /** Between two actors, the best-known movie they share. Null when `to` is a movie. */
  movie: Entity | null;
}

/** POST /api/guess */
export interface GuessRequest {
  startId: string;
  targetId: string;
  /** Actors guessed so far, in order. */
  actorIds: string[];
  guessedId: string;
}

export interface GuessResponse {
  entity: Entity;
  /** Lines from the guess to everything on the board it is connected to. May be empty. */
  links: BoardLink[];
}

/** GET /api/path?from=&to= */
export interface PathResponse {
  /** Start, actor, the movie they share, actor, target. */
  path: Entity[];
  /** How many pairs of well-known actors solve it this quickly. */
  routes: number;
}

/** GET /api/hint?from=&to= Describes the movie in the middle of the optimal path. */
export interface HintResponse {
  year: number;
  genres: string[];
}

/** Body of every non-2xx API response. */
export interface ApiError {
  error: string;
}

/** Every guess uses one up, connected or not. */
export const MAX_GUESSES = 9;
/**
 * The fewest actors that solve any puzzle. One would be too easy, and almost no
 * two famous movies are three apart.
 */
export const PAR = 2;

export const DIFFICULTIES: readonly Difficulty[] = ["easy", "medium", "hard"];

export interface Level {
  /** For solving it at par. */
  points: number;
  /** Fewest and most pairs of well-known actors that solve it at par. */
  routes: readonly [number, number];
}

/** The fewer well-known answers, the harder the puzzle. */
export const LEVELS: Record<Difficulty, Level> = {
  easy: { points: 100, routes: [5, Infinity] },
  medium: { points: 200, routes: [3, 4] },
  hard: { points: 300, routes: [2, 2] },
};
