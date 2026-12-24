import { RotateCcw } from "lucide-react";
import { Button } from "./Button";

export function PuzzleSkeleton() {
  const block = "rounded bg-surface motion-safe:animate-pulse";
  return (
    <div role="status" className="flex flex-col gap-8">
      <span className="sr-only">Loading puzzles</span>
      <div className={`h-14 max-w-xl ${block}`} />
      <div className={`h-12 ${block}`} />
      <div className="flex flex-col items-center justify-between gap-8 md:flex-row">
        <div className={`h-24 w-full md:w-44 ${block}`} />
        <div className={`h-24 w-full md:w-44 ${block}`} />
      </div>
    </div>
  );
}

export function PuzzleError({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-4 py-12">
      <h2 className="font-display text-5xl leading-none">
        The puzzles didn&apos;t load
      </h2>
      <p className="text-muted">Check your connection, then try again.</p>
      <Button variant="primary" onClick={onRetry}>
        <RotateCcw aria-hidden className="size-4" />
        Try again
      </Button>
    </div>
  );
}
