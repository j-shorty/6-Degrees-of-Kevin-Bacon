import { Lightbulb, LoaderCircle } from "lucide-react";
import { hintCost } from "@/lib/score";
import { Button } from "./Button";
import { listNames } from "./copy";
import type { Round } from "./useGame";

const givenHint = ({ hint }: Round) => (hint === "loading" ? null : hint);

interface HintButtonProps {
  round: Round;
  onHint: () => void;
}

/** One hint per puzzle, paid for in points. Gone once it has been given. */
export function HintButton({ round, onHint }: HintButtonProps) {
  if (givenHint(round)) return null;
  const loading = round.hint === "loading";
  return (
    <Button aria-disabled={loading} className="min-h-12" onClick={onHint}>
      {loading ? (
        <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />
      ) : (
        <Lightbulb aria-hidden className="size-4" />
      )}
      Hint for {hintCost(round.puzzle.difficulty)} points
    </Button>
  );
}

/** Stays mounted so that screen readers announce the hint. */
export function HintText({ round }: { round: Round }) {
  const hint = givenHint(round);
  return (
    <p role="status" className="max-w-prose text-sm text-ink">
      {hint && (
        <>
          <Lightbulb aria-hidden className="mr-1.5 inline size-4 text-marquee" />
          {`In one optimal answer, two of the actors met on a movie released in ${hint.year}. Its genres are ${listNames(hint.genres.map((genre) => genre.toLowerCase()))}.`}
        </>
      )}
    </p>
  );
}
