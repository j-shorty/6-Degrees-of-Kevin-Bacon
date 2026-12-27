import { MAX_GUESSES, PAR } from "@/lib/types";

interface GameHeaderProps {
  /** Null while no puzzle is loaded. */
  score: { guesses: number; points: number; playing: boolean } | null;
  total: number;
}

export function GameHeader({ score, total }: GameHeaderProps) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
      <h1 className="font-display text-4xl leading-none sm:text-5xl">
        6 Degrees of Kevin Bacon
      </h1>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-muted">
        {score && (
          <>
            <Count label="Guesses" value={`${score.guesses} / ${MAX_GUESSES}`} />
            <Count label="Par" value={PAR} />
            <Count label={score.playing ? "Playing for" : "Scored"} value={score.points} />
          </>
        )}
        <Count label="Total" value={total} />
      </div>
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
