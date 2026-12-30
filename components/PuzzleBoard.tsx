import type { RefObject } from "react";
import type { Entity } from "@/lib/types";
import { ConnectionBoard } from "./ConnectionBoard";
import { GuessNotice } from "./GuessNotice";
import { HintButton, HintText } from "./HintPanel";
import { ResultPanel } from "./ResultPanel";
import { SearchCombobox } from "./SearchCombobox";
import type { Round } from "./useGame";

interface PuzzleBoardProps {
  round: Round;
  busy: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  resultRef: RefObject<HTMLHeadingElement | null>;
  onGuess: (entity: Entity) => void;
  onHint: () => void;
}

export function PuzzleBoard({
  round,
  busy,
  inputRef,
  resultRef,
  onGuess,
  onHint,
}: PuzzleBoardProps) {
  const { puzzle, nodes, links, status, notice } = round;
  const { movies } = puzzle;
  const playing = status === "playing";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h2
          className={`font-display leading-none text-balance wrap-anywhere ${
            movies.length > 2 ? "text-2xl sm:text-3xl" : "text-4xl sm:text-5xl"
          }`}
        >
          <span className="text-muted">Connect</span>{" "}
          {movies.map(({ id, name }, index) => (
            <span key={id}>
              {index > 0 && (
                <span className="text-muted">
                  {index === movies.length - 1 ? (movies.length > 2 ? " and " : " to ") : ", "}
                </span>
              )}
              {name}
            </span>
          ))}
        </h2>
        <p className="text-sm text-muted">
          Name actors until lines join {movies.length > 2 ? "every movie" : "both movies"}. Two
          actors link if they made a movie together. No actor is in more than one
          of these, so you need at least {movies.length}.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        {playing && (
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="min-w-0 flex-1">
              <SearchCombobox
                resetKey={`${puzzle.id}:${nodes.length}`}
                busy={busy}
                inputRef={inputRef}
                onChoose={onGuess}
              />
            </div>
            <HintButton round={round} onHint={onHint} />
          </div>
        )}
        {playing && <HintText round={round} />}
        <GuessNotice notice={notice} reserveSpace={playing} onRetry={onGuess} />
        {!playing && <ResultPanel key={puzzle.id} round={round} headingRef={resultRef} />}
      </div>

      <ConnectionBoard key={puzzle.id} puzzle={puzzle} nodes={nodes} links={links} />
    </div>
  );
}
