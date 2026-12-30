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
 * well-known actors in them. The only source of puzzles, optimal answers and hints.
 */
export interface FairFile {
  /** Best known first within each type. */
  ids: string[];
  /** Indexes point into `ids`. */
  links: Links;
  /** Movies that a puzzle may ask to connect. */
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
  /** The movies to connect. No actor is in two of them. */
  movies: Entity[];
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

/** A line on the board, from an actor to one of the puzzle's movies or to another actor. */
export interface BoardLink {
  from: string;
  to: string;
  /** Between two actors, the best-known movie they share. Null when `to` is a movie. */
  movie: Entity | null;
}

/** POST /api/guess */
export interface GuessRequest {
  movieIds: string[];
  /** Actors guessed so far, in order. */
  actorIds: string[];
  guessedId: string;
}

export interface GuessResponse {
  entity: Entity;
  /** Lines from the guess to everything on the board it is connected to. May be empty. */
  links: BoardLink[];
}

/** One actor from each movie, joined to each other. */
export interface Solution {
  /** In the same order as the puzzle's movies. */
  actors: Entity[];
  /** One fewer than the actors, each naming a movie that two of them share. */
  links: { from: Entity; to: Entity; movie: Entity }[];
}

/** GET /api/solutions?movies=a,b */
export interface SolutionsResponse {
  /** The best-known first, at most MAX_SOLUTIONS. */
  solutions: Solution[];
  /** How many there are in the fair set. */
  total: number;
}

/** GET /api/hint?movies=a,b Describes a movie that links two actors in an optimal answer. */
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
  /**
   * How many movies to connect. This is also par, the fewest actors that can do
   * it: no actor is in two of the movies, so each needs one of its own.
   */
  movies: number;
  /** Every guess uses one up, connected or not. */
  guesses: number;
  /** For solving it at par. */
  points: number;
  /** Fewest optimal answers that use only well-known actors. */
  answers: number;
}

export const LEVELS: Record<Difficulty, Level> = {
  easy: { movies: 2, guesses: 9, points: 100, answers: 5 },
  medium: { movies: 4, guesses: 11, points: 200, answers: 2 },
  hard: { movies: 6, guesses: 13, points: 300, answers: 2 },
};

/** The level that connects this many movies. */
export const levelFor = (movies: number): Level | undefined =>
  Object.values(LEVELS).find((level) => level.movies === movies);

export const MAX_SOLUTIONS = 100;
