import { MAX_GUESSES, MAX_MISSES } from "@/lib/types";

interface GameHeaderProps {
  /** Null while no puzzle is loaded. */
  score: { misses: number; guesses: number; par: number } | null;
}

export function GameHeader({ score }: GameHeaderProps) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
      <h1 className="font-display text-4xl leading-none sm:text-5xl">
        6 Degrees of Kevin Bacon
      </h1>
      {score && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-muted">
          <div className="flex items-center gap-2">
            <p>
              Misses{" "}
              <strong className="font-semibold tabular-nums text-ink">
                {score.misses} / {MAX_MISSES}
              </strong>
            </p>
            <span aria-hidden className="flex gap-1">
              {Array.from({ length: MAX_MISSES }, (_, index) => (
                <span
                  key={index}
                  className={`size-2.5 rounded-full border ${
                    index < score.misses ? "border-bad bg-bad" : "border-muted"
                  }`}
                />
              ))}
            </span>
          </div>
          <Count label="Guesses" value={`${score.guesses} / ${MAX_GUESSES}`} />
          <Count label="Par" value={score.par} />
        </div>
      )}
    </header>
  );
}

function Count({ label, value }: { label: string; value: number | string }) {
  return (
    <p className="whitespace-nowrap">
      {label}{" "}
      <strong className="font-semibold tabular-nums text-ink">{value}</strong>
    </p>
  );
}
