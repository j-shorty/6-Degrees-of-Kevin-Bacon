import { Lightbulb, LoaderCircle } from "lucide-react";
import { hintCost } from "@/lib/score";
import { Button } from "./Button";
import { listNames } from "./copy";
import type { Round } from "./useGame";

interface HintPanelProps {
  round: Round;
  onHint: () => void;
}

/** One hint per puzzle, paid for in points. */
export function HintPanel({ round, onHint }: HintPanelProps) {
  const { hint, puzzle } = round;
  const given = hint !== null && hint !== "loading" ? hint : null;
  return (
    <div className="flex flex-col items-start gap-2 text-sm">
      {!given && (
        <Button aria-disabled={hint === "loading"} onClick={onHint}>
          {hint === "loading" ? (
            <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />
          ) : (
            <Lightbulb aria-hidden className="size-4" />
          )}
          Hint for {hintCost(puzzle.difficulty)} points
        </Button>
      )}
      <p role="status" className="max-w-prose text-ink">
        {given && (
          <>
            <Lightbulb aria-hidden className="mr-1.5 inline size-4 text-marquee" />
            {`One actor from each movie met on a third, released in ${given.year}. Its genres are ${listNames(given.genres.map((genre) => genre.toLowerCase()))}.`}
          </>
        )}
      </p>
    </div>
  );
}
