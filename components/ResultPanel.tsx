import type { RefObject } from "react";
import { plural } from "./copy";
import { OptimalPathReveal } from "./OptimalPathReveal";
import { PAR } from "@/lib/types";
import { guessesUsed, roundPoints, type Round } from "./useGame";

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
  const hinted = round.hint !== null;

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
            ? `Connected for ${plural(roundPoints(round), "point")}`
            : "You're out of guesses"}
        </h3>
        <p className="text-muted wrap-anywhere">
          {won
            ? `${used === PAR ? `${PAR} guesses, right on par. It can't be done in fewer.` : `${used} guesses, ${used - PAR} over par.`}${hinted ? " You used the hint." : ""}`
            : `${puzzle.start.name} and ${puzzle.target.name} are still apart. Par was ${PAR} guesses.`}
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
