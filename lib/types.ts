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
 * data/graph.json, the full set: US movies of any year, animated ones included,
 * and everyone who acted in them. It decides every connection. The starting
 * pool, which only decides what a puzzle asks for, is picked from it in lib/graph.ts.
 */
export interface GraphFile {
  entities: Entity[];
  /** Indexes point into `entities`. */
  links: Links;
  /** IMDb genres of every movie, by id. */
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

/** A shortest way from the start to the target. */
export interface Solution {
  /** In order. The first was in the start, the last in the target. */
  actors: Entity[];
  /** The best-known movie shared by each actor and the next, so one fewer. */
  movies: Entity[];
}

/** GET /api/solutions?from=&to= */
export interface SolutionsResponse {
  /** The best-known first, at most MAX_SOLUTIONS. */
  solutions: Solution[];
  /** How many there are in the full set. */
  total: number;
}

/** GET /api/hint?from=&to= Describes a movie that links two actors in an optimal answer. */
export interface HintResponse {
  year: number;
  genres: string[];
}

/** Body of every non-2xx API response. */
export interface ApiError {
  error: string;
}

export const DIFFICULTIES: readonly Difficulty[] = ["easy", "medium", "hard"];

export interface Level {
  /** The fewest actors that connect the two movies, counting every credit in the full set. */
  par: number;
  /** Size of the starting pool: how many of the most popular movies it picks the two from. */
  pool: number;
  /** Every guess uses one up, connected or not. */
  guesses: number;
  /** For solving it at par. */
  points: number;
  /** Fewest and most optimal answers that use only well-known actors. */
  answers: readonly [number, number];
}

/**
 * Medium is as far apart as Easy, but with only a few well-known ways across.
 * Hard is further apart. It can't also have few ways across: among famous movies
 * that leaves little but a handful of old ones, over and over.
 */
export const LEVELS: Record<Difficulty, Level> = {
  easy: { par: 2, pool: 200, guesses: 9, points: 100, answers: [10, Infinity] },
  medium: { par: 2, pool: 300, guesses: 9, points: 200, answers: [2, 4] },
  hard: { par: 3, pool: 400, guesses: 10, points: 300, answers: [10, Infinity] },
};

/** The most guesses any level allows. */
export const MAX_GUESSES = Math.max(...Object.values(LEVELS).map(({ guesses }) => guesses));

export const MAX_SOLUTIONS = 100;
