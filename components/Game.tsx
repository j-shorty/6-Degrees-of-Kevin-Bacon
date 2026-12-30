"use client";

import { useEffect, useRef } from "react";
import { Shuffle } from "lucide-react";
import { LEVELS } from "@/lib/types";
import { Button } from "./Button";
import { DifficultyTabs, PANEL_ID, tabId } from "./DifficultyTabs";
import { GameHeader } from "./GameHeader";
import { PuzzleError, PuzzleSkeleton } from "./LoadStates";
import { PuzzleBoard } from "./PuzzleBoard";
import { guessLimit, guessesUsed, roundPoints, useGame } from "./useGame";

export function Game() {
  const {
    state,
    round,
    submitGuess,
    takeHint,
    selectDifficulty,
    newSet,
  } = useGame();
  const { active, load, rounds, pending, focusKey } = state;
  const loading = load === "loading";

  const inputRef = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLHeadingElement>(null);

  // Runs after a load or a guess, but not on a tab switch, which
  // would pull focus out of the tab list.
  useEffect(() => {
    if (focusKey === 0) return;
    if (inputRef.current) inputRef.current.focus({ preventScroll: true });
    else resultRef.current?.focus();
  }, [focusKey]);

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-4 pt-5 pb-12 sm:px-6 sm:pt-6">
      <GameHeader
        score={
          round && {
            guesses: guessesUsed(round),
            limit: guessLimit(round),
            par: LEVELS[round.puzzle.difficulty].par,
            points: round.status === "lost" ? 0 : roundPoints(round),
            playing: round.status === "playing",
          }
        }
        total={state.total}
      />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:border-b sm:border-line">
        <DifficultyTabs
          active={active}
          rounds={rounds}
          onSelect={selectDifficulty}
        />
        <Button
          variant="primary"
          aria-disabled={loading}
          className="sm:mb-2"
          onClick={() => {
            if (!loading) newSet();
          }}
        >
          <Shuffle aria-hidden className="size-4" />
          New puzzle
        </Button>
      </div>
      <div role="tabpanel" id={PANEL_ID} aria-labelledby={tabId(active)}>
        {round ? (
          <PuzzleBoard
            round={round}
            busy={pending !== null}
            inputRef={inputRef}
            resultRef={resultRef}
            onGuess={submitGuess}
            onHint={takeHint}
          />
        ) : loading ? (
          <PuzzleSkeleton />
        ) : (
          <PuzzleError onRetry={newSet} />
        )}
      </div>
    </main>
  );
}
