import type { RefObject } from "react";
import { boardPath } from "@/lib/board";
import { LEVELS } from "@/lib/types";
import { listAll, plural } from "./copy";
import { OptimalAnswers } from "./OptimalAnswers";
import { guessesUsed, roundPoints, type Round } from "./useGame";

interface ResultPanelProps {
  round: Round;
  headingRef: RefObject<HTMLHeadingElement | null>;
}

/** Whether a won round found an optimal answer, in words. */
function verdict(round: Round): string {
  const { puzzle, links, nodes } = round;
  const { par } = LEVELS[puzzle.difficulty];
  const used = guessesUsed(round);
  if (used === par) return `You found an optimal answer: ${par} actors, the fewest possible.`;
  const actors = boardPath(links, puzzle.start.id, puzzle.target.id)!.slice(1, -1);
  if (actors.length > par) {
    return `Not an optimal answer. Your path has ${actors.length} actors, and the fewest possible is ${par}.`;
  }
  const names = actors.map((id) => nodes.find((node) => node.id === id)!.name);
  return `Your path is optimal: ${listAll(names)}, the fewest possible. You could have done without ${plural(used - par, "guess", "guesses")}.`;
}

export function ResultPanel({ round, headingRef }: ResultPanelProps) {
  const { puzzle, status, nodes } = round;
  const won = status === "won";
  const hinted = round.hint !== null;

  return (
    <section
      aria-labelledby="result-heading"
      className={`flex flex-col gap-4 rounded border p-4 sm:p-5 ${won ? "border-good" : "border-line"}`}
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
        <p className="max-w-prose text-muted wrap-anywhere">
          {won
            ? `${verdict(round)}${hinted ? " You used the hint." : ""}`
            : `${puzzle.start.name} and ${puzzle.target.name} are still apart. The shortest path is ${LEVELS[puzzle.difficulty].par} actors.`}
        </p>
      </div>
      <OptimalAnswers puzzle={puzzle} nodes={nodes} />
    </section>
  );
}
