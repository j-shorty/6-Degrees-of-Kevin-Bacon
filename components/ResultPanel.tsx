import type { RefObject } from "react";
import { plural } from "./copy";
import { OptimalPathReveal } from "./OptimalPathReveal";
import { MAX_MISSES } from "@/lib/types";
import { guessesUsed, type Round } from "./useGame";

interface ResultPanelProps {
  round: Round;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onShowPath: () => void;
}

export function ResultPanel({
  round,
  headingRef,
  onShowPath,
}: ResultPanelProps) {
  const { puzzle, status, pathShown } = round;
  const won = status === "won";
  const used = guessesUsed(round);
  const { par } = puzzle;

  return (
    <section
      aria-labelledby="result-heading"
      className={`flex flex-col gap-5 rounded border p-4 sm:p-6 ${won ? "border-good" : "border-line"}`}
    >
      <div className="flex flex-col gap-2">
        <h3
          id="result-heading"
          ref={headingRef}
          tabIndex={-1}
          className={`font-display text-4xl leading-none text-balance outline-none sm:text-5xl ${won ? "text-good" : "text-ink"}`}
        >
          {won
            ? `Connected in ${plural(used, "guess", "guesses")}, par ${par}`
            : round.misses >= MAX_MISSES
              ? `That's ${MAX_MISSES} misses`
              : "You're out of guesses"}
        </h3>
        <p className="text-muted wrap-anywhere">
          {won
            ? used === par
              ? "Right on par. It can't be done in fewer."
              : `${used - par} over par. You found your own way there.`
            : `${puzzle.start.name} and ${puzzle.target.name} are still apart. Par was ${plural(par, "guess", "guesses")}.`}
        </p>
      </div>
      <OptimalPathReveal
        from={puzzle.start.id}
        to={puzzle.target.id}
        shown={pathShown}
        onShow={onShowPath}
      />
    </section>
  );
}
