"use client";

import { useEffect, useReducer, useRef } from "react";
import { fetchPuzzles, postGuess } from "./api";
import { listNames, missesLeft } from "./copy";
import { isHint, visibleLinks } from "@/lib/board";
import {
  MAX_GUESSES,
  MAX_MISSES,
  type BoardLink,
  type Difficulty,
  type Entity,
  type GuessResponse,
  type Puzzle,
  type PuzzleSet,
} from "@/lib/types";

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
  /** Guesses that connected to nothing when they were made. */
  misses: number;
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
  | { type: "showPath" };

const initialState: GameState = {
  loadKey: 0,
  load: "loading",
  rounds: null,
  active: "easy",
  pending: null,
  focusKey: 0,
};

function newRound(puzzle: Puzzle): Round {
  return {
    puzzle,
    nodes: [puzzle.start, puzzle.target],
    links: [],
    misses: 0,
    status: "playing",
    notice: null,
    pathShown: false,
  };
}

/** Every guess stays on the board, so the board is also the count. */
export function guessesUsed(round: Round): number {
  return round.nodes.length - 2;
}

function applyGuess(round: Round, response: GuessResponse): Round {
  const { entity, links, solved, miss } = response;
  const next: Round = {
    ...round,
    nodes: [...round.nodes, entity],
    links: [...round.links, ...links],
    misses: round.misses + (miss ? 1 : 0),
  };
  if (solved) return { ...next, status: "won", notice: null };
  if (next.misses >= MAX_MISSES || guessesUsed(next) >= MAX_GUESSES) {
    return { ...next, status: "lost", notice: null };
  }
  return { ...next, notice: { tone: "info", text: describeGuess(next, entity) } };
}

/** What the latest guess connected to, in words. */
function describeGuess({ nodes, links, misses }: Round, entity: Entity): string {
  const drawn = visibleLinks(links).filter(({ from }) => from === entity.id);
  const namesOf = (group: BoardLink[]) =>
    group.map(({ to }) => nodes.find(({ id }) => id === to)!.name);
  const credits = namesOf(drawn.filter((link) => !isHint(link)));
  const hints = namesOf(drawn.filter(isHint));

  if (credits.length === 0 && hints.length === 0) {
    return `Miss. ${entity.name} doesn't connect to anything yet. ${missesLeft(MAX_MISSES - misses)}`;
  }
  const found = [
    ...(credits.length > 0 ? [`links to ${listNames(credits)}`] : []),
    ...(hints.length > 0 ? [`has worked with ${listNames(hints)}`] : []),
  ].join(", and ");
  const next =
    hints.length > 0 ? ` Name ${hints.length === 1 ? "the" : "a"} movie to link them.` : "";
  return `${entity.name} ${found}.${next}`;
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
      return updateActive(
        { ...state, pending: null, focusKey: state.focusKey + 1 },
        (round) => applyGuess(round, action.response),
      );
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
          boardIds: round.nodes.map(({ id }) => id),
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

  return {
    state,
    round,
    submitGuess,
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
