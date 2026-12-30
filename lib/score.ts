import { LEVELS, type Difficulty } from "./types";

/** Shares of a level's points. Together they leave something for a win on the last guess. */
const EXTRA_GUESS = 0.1;
const HINT = 0.25;

export const hintCost = (difficulty: Difficulty) => Math.round(LEVELS[difficulty].points * HINT);

/** Points for solving a puzzle with this many guesses. */
export function pointsFor(difficulty: Difficulty, guesses: number, hintUsed: boolean): number {
  const { points, movies: par } = LEVELS[difficulty];
  const extra = Math.max(0, guesses - par);
  return Math.round(points * (1 - EXTRA_GUESS * extra)) - (hintUsed ? hintCost(difficulty) : 0);
}
