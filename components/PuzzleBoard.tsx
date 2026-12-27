import type { RefObject } from "react";
import { MAX_GUESSES, type Entity } from "@/lib/types";
import { ConnectionBoard } from "./ConnectionBoard";
import { GuessNotice } from "./GuessNotice";
import { HintPanel } from "./HintPanel";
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
  onShowPath: () => void;
}

export function PuzzleBoard({
  round,
  busy,
  inputRef,
  resultRef,
  onGuess,
  onHint,
  onShowPath,
}: PuzzleBoardProps) {
  const { puzzle, nodes, links, status, notice } = round;
  const playing = status === "playing";

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <h2 className="font-display text-4xl leading-none text-balance wrap-anywhere sm:text-6xl">
          <span className="text-muted">Connect</span> {puzzle.start.name}{" "}
          <span className="text-muted">to</span> {puzzle.target.name}
        </h2>
        <p className="max-w-prose text-sm text-muted">
          Name actors, in any order, until a line runs from one movie to the
          other. Actors link to each other when they have made a movie together.
          Every actor you enter uses one of your {MAX_GUESSES} guesses.
        </p>
      </div>

      <div className="flex flex-col gap-3">
        {playing && (
          <SearchCombobox
            resetKey={`${puzzle.id}:${nodes.length}`}
            busy={busy}
            inputRef={inputRef}
            onChoose={onGuess}
          />
        )}
        <GuessNotice
          notice={notice}
          reserveSpace={playing}
          onRetry={onGuess}
        />
        {playing && <HintPanel round={round} onHint={onHint} />}
        {!playing && (
          <ResultPanel
            key={puzzle.id}
            round={round}
            headingRef={resultRef}
            onShowPath={onShowPath}
          />
        )}
      </div>

      <ConnectionBoard
        key={puzzle.id}
        puzzle={puzzle}
        nodes={nodes}
        links={links}
      />
    </div>
  );
}
