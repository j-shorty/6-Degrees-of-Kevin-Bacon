"use client";

import { useEffect, useReducer, useRef } from "react";
import { boardPath } from "@/lib/board";
import { pointsFor } from "@/lib/score";
import {
  MAX_GUESSES,
  type BoardLink,
  type Difficulty,
  type Entity,
  type GuessResponse,
  type HintResponse,
  type Puzzle,
  type PuzzleSet,
} from "@/lib/types";
import { fetchHint, fetchPuzzles, postGuess } from "./api";
import { listNames, plural } from "./copy";

export type RoundStatus = "playing" | "won" | "lost";

export interface Notice {
  tone: "info" | "error";
  text: string;
  /** Set when the guess never reached the server and can be sent again. */
  retry?: Entity;
}

export interface Round {
  puzzle: Puzzle;
  /** Start, target, then every guess in order, linked or not. */
  nodes: Entity[];
  links: BoardLink[];
  hint: HintResponse | "loading" | null;
  status: RoundStatus;
  notice: Notice | null;
  pathShown: boolean;
}

export type Rounds = Record<Difficulty, Round>;

export interface GameState {
  /** Identifies the current puzzle request. Responses for other keys are dropped. */
  loadKey: number;
  load: "loading" | "ready" | "error";
  rounds: Rounds | null;
  active: Difficulty;
  /** Points won since the page was opened. */
  total: number;
  /** The guess in flight. Always belongs to the active round. */
  pending: { id: number; entity: Entity } | null;
  /** Bumped whenever focus should return to the search box or the result. */
  focusKey: number;
}

type Action =
  | { type: "newSet" }
  | { type: "loaded"; loadKey: number; puzzles: PuzzleSet }
  | { type: "loadFailed"; loadKey: number }
  | { type: "select"; difficulty: Difficulty }
  | { type: "duplicate"; entity: Entity }
  | { type: "guessSent"; id: number; entity: Entity }
  | { type: "guessResolved"; id: number; response: GuessResponse }
  | { type: "guessFailed"; id: number }
  | { type: "hintSent" }
  | { type: "hintSettled"; puzzleId: string; hint: HintResponse | null }
  | { type: "showPath" };

const initialState: GameState = {
  loadKey: 0,
  load: "loading",
  rounds: null,
  active: "easy",
  total: 0,
  pending: null,
  focusKey: 0,
};

function newRound(puzzle: Puzzle): Round {
  return {
    puzzle,
    nodes: [puzzle.start, puzzle.target],
    links: [],
    hint: null,
    status: "playing",
    notice: null,
    pathShown: false,
  };
}

/** Every guess stays on the board, so the board is also the count. */
export function guessesUsed(round: Round): number {
  return round.nodes.length - 2;
}

/** What the round was won for, or would be if the next guess solved it. */
export function roundPoints(round: Round): number {
  const { puzzle, status, hint } = round;
  const guesses = guessesUsed(round) + (status === "playing" ? 1 : 0);
  return pointsFor(puzzle.difficulty, guesses, hint !== null && hint !== "loading");
}

function applyGuess(round: Round, { entity, links }: GuessResponse): Round {
  const { puzzle } = round;
  const next: Round = {
    ...round,
    nodes: [...round.nodes, entity],
    links: [...round.links, ...links],
    notice: null,
  };
  if (boardPath(next.links, puzzle.start.id, puzzle.target.id)) return { ...next, status: "won" };
  if (guessesUsed(next) >= MAX_GUESSES) return { ...next, status: "lost" };
  return { ...next, notice: { tone: "info", text: describeGuess(next, entity, links) } };
}

/** What the latest guess connected to, in words. */
function describeGuess(round: Round, entity: Entity, links: BoardLink[]): string {
  const namesOf = (group: BoardLink[]) =>
    listNames(group.map(({ to }) => round.nodes.find(({ id }) => id === to)!.name));
  const ends = links.filter(({ movie }) => movie === null);
  const actors = links.filter(({ movie }) => movie !== null);
  const found = [
    ...(ends.length > 0 ? [`was in ${namesOf(ends)}`] : []),
    ...(actors.length > 0 ? [`has made a movie with ${namesOf(actors)}`] : []),
  ].join(", and ");
  const left = plural(MAX_GUESSES - guessesUsed(round), "guess", "guesses");
  return `${entity.name} ${found || "doesn't connect to anything yet"}. ${left} left.`;
}

/** Replaces the active round, leaving the other difficulties alone. */
function updateActive(
  state: GameState,
  update: (round: Round) => Round,
): GameState {
  if (!state.rounds) return state;
  return {
    ...state,
    rounds: {
      ...state.rounds,
      [state.active]: update(state.rounds[state.active]),
    },
  };
}

function reducer(state: GameState, action: Action): GameState {
  switch (action.type) {
    case "newSet":
      return {
        ...state,
        loadKey: state.loadKey + 1,
        load: "loading",
        rounds: null,
        pending: null,
      };

    case "loaded":
      if (action.loadKey !== state.loadKey) return state;
      return {
        ...state,
        load: "ready",
        rounds: {
          easy: newRound(action.puzzles.easy),
          medium: newRound(action.puzzles.medium),
          hard: newRound(action.puzzles.hard),
        },
        focusKey: state.focusKey + 1,
      };

    case "loadFailed":
      if (action.loadKey !== state.loadKey) return state;
      return { ...state, load: "error" };

    case "select":
      if (action.difficulty === state.active) return state;
      // Dropping `pending` makes any in-flight response stale.
      return { ...state, active: action.difficulty, pending: null };

    case "duplicate":
      return updateActive(state, (round) => ({
        ...round,
        notice: {
          tone: "error",
          text: `${action.entity.name} is already on the board.`,
        },
      }));

    case "guessSent":
      return updateActive(
        { ...state, pending: { id: action.id, entity: action.entity } },
        (round) => ({ ...round, notice: null }),
      );

    case "guessResolved": {
      const { pending } = state;
      if (pending?.id !== action.id) return state;
      const next = updateActive(
        { ...state, pending: null, focusKey: state.focusKey + 1 },
        (round) => applyGuess(round, action.response),
      );
      const round = next.rounds![next.active];
      return round.status === "won" ? { ...next, total: next.total + roundPoints(round) } : next;
    }

    case "guessFailed": {
      const { pending } = state;
      if (pending?.id !== action.id) return state;
      return updateActive(
        { ...state, pending: null, focusKey: state.focusKey + 1 },
        (round) => ({
          ...round,
          notice: {
            tone: "error",
            text: `Couldn't check ${pending.entity.name}. It doesn't count.`,
            retry: pending.entity,
          },
        }),
      );
    }

    case "hintSent":
      return updateActive(state, (round) => ({ ...round, hint: "loading", notice: null }));

    case "hintSettled": {
      if (!state.rounds) return state;
      // The player may have switched level, or finished the puzzle, in the meantime.
      const settle = (round: Round): Round => {
        if (round.puzzle.id !== action.puzzleId) return round;
        if (round.status !== "playing") return { ...round, hint: null };
        const notice: Notice | null = action.hint
          ? round.notice
          : { tone: "error", text: "Couldn't load the hint. It didn't cost you anything." };
        return { ...round, hint: action.hint, notice };
      };
      const { easy, medium, hard } = state.rounds;
      return {
        ...state,
        rounds: { easy: settle(easy), medium: settle(medium), hard: settle(hard) },
      };
    }

    case "showPath":
      return updateActive(state, (round) =>
        round.status === "playing" ? round : { ...round, pathShown: true },
      );
  }
}

export function useGame() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const { loadKey } = state;
  const round = state.rounds?.[state.active] ?? null;

  const nextGuessId = useRef(0);
  // Mirrors `state.pending` synchronously, so two events in one tick can't both submit.
  const inFlight = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchPuzzles(controller.signal).then(
      (puzzles) => {
        if (!controller.signal.aborted)
          dispatch({ type: "loaded", loadKey, puzzles });
      },
      () => {
        if (!controller.signal.aborted)
          dispatch({ type: "loadFailed", loadKey });
      },
    );
    return () => controller.abort();
  }, [loadKey]);

  function cancelGuess() {
    inFlight.current?.abort();
    inFlight.current = null;
  }

  async function submitGuess(entity: Entity) {
    if (!round || round.status !== "playing" || inFlight.current) return;
    if (round.nodes.some(({ id }) => id === entity.id)) {
      dispatch({ type: "duplicate", entity });
      return;
    }

    const id = ++nextGuessId.current;
    const controller = new AbortController();
    inFlight.current = controller;
    dispatch({ type: "guessSent", id, entity });

    try {
      const response = await postGuess(
        {
          startId: round.puzzle.start.id,
          targetId: round.puzzle.target.id,
          actorIds: round.nodes.slice(2).map(({ id }) => id),
          guessedId: entity.id,
        },
        controller.signal,
      );
      dispatch({ type: "guessResolved", id, response });
    } catch {
      dispatch({ type: "guessFailed", id });
    }
    if (inFlight.current === controller) inFlight.current = null;
  }

  async function takeHint() {
    if (!round || round.status !== "playing" || round.hint !== null) return;
    const { id: puzzleId, start, target } = round.puzzle;
    dispatch({ type: "hintSent" });
    const hint = await fetchHint(start.id, target.id).catch(() => null);
    dispatch({ type: "hintSettled", puzzleId, hint });
  }

  return {
    state,
    round,
    submitGuess,
    takeHint,
    selectDifficulty(difficulty: Difficulty) {
      if (difficulty === state.active) return;
      cancelGuess();
      dispatch({ type: "select", difficulty });
    },
    newSet() {
      cancelGuess();
      dispatch({ type: "newSet" });
    },
    showPath() {
      dispatch({ type: "showPath" });
    },
  };
}
