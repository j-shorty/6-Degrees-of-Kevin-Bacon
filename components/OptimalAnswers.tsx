"use client";

import { useEffect, useState } from "react";
import { ChevronDown, RotateCcw } from "lucide-react";
import type { Entity, Puzzle, Solution, SolutionsResponse } from "@/lib/types";
import { fetchSolutions } from "./api";
import { Button } from "./Button";

const PAGE = 5;

interface OptimalAnswersProps {
  puzzle: Puzzle;
  /** Everything on the board, to leave out answers the player already found. */
  nodes: Entity[];
}

/** `found` is null when the request failed. */
interface Answer {
  attempt: number;
  found: SolutionsResponse | null;
}

/** Every well-known optimal answer the player didn't give, for the curious. */
export function OptimalAnswers({ puzzle, nodes }: OptimalAnswersProps) {
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(PAGE);

  useEffect(() => {
    const controller = new AbortController();
    const settle = (found: SolutionsResponse | null) => {
      if (!controller.signal.aborted) setAnswer({ attempt, found });
    };
    fetchSolutions(puzzle, controller.signal).then(settle, () => settle(null));
    return () => controller.abort();
  }, [puzzle, attempt]);

  if (answer?.attempt !== attempt) {
    return <p className="text-sm text-muted">Looking up the optimal answers…</p>;
  }
  if (answer.found === null) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p role="alert" className="text-sm text-bad">
          Couldn&apos;t load the optimal answers.
        </p>
        <Button onClick={() => setAttempt((value) => value + 1)}>
          <RotateCcw aria-hidden className="size-4" />
          Try again
        </Button>
      </div>
    );
  }

  const { solutions, total } = answer.found;
  const onBoard = new Set(nodes.map(({ id }) => id));
  const isFound = ({ actors }: Solution) => actors.every(({ id }) => onBoard.has(id));
  const others = solutions.filter((solution) => !isFound(solution));
  const count = total - (solutions.length - others.length);
  const mine = others.length < solutions.length;
  if (others.length === 0) {
    return (
      <p className="text-sm text-muted">
        You found the only optimal answer.
      </p>
    );
  }

  return (
    <div className="flex flex-col items-start gap-4">
      <Button aria-expanded={open} aria-controls="optimal-answers" onClick={() => setOpen(!open)}>
        <ChevronDown
          aria-hidden
          className={`size-4 transition-transform ${open ? "rotate-180" : ""}`}
        />
        {open ? "Hide" : "See"} {mine ? "other " : ""}optimal answers ({count})
      </Button>
      <div id="optimal-answers" hidden={!open} className="w-full">
        <p className="mb-3 max-w-prose text-sm text-muted">
          All of these are equally short. The ones with the best-known actors
          come first.
        </p>
        <ul className="grid gap-3 lg:grid-cols-2">
          {others.slice(0, shown).map((solution) => (
            <li
              key={solution.actors.map(({ id }) => id).join()}
              className="rounded border border-line p-3 text-sm wrap-anywhere"
            >
              <Chain puzzle={puzzle} solution={solution} />
            </li>
          ))}
        </ul>
        {shown < others.length ? (
          <Button className="mt-3" onClick={() => setShown(shown + PAGE)}>
            Show more
          </Button>
        ) : (
          count > others.length && (
            <p className="mt-3 text-sm text-muted">
              These are the {others.length} best known of {count}.
            </p>
          )
        )}
      </div>
    </div>
  );
}

/** One answer as sentences, each starting where the last one ended. */
function Chain({ puzzle, solution: { actors, movies } }: { puzzle: Puzzle; solution: Solution }) {
  const actor = ({ name }: Entity) => <span className="font-medium text-actor">{name}</span>;
  const movie = ({ name }: Entity) => <span className="text-movie">{name}</span>;
  return (
    <ol className="flex flex-col gap-1 text-muted">
      <li>
        {movie(puzzle.start)} has {actor(actors[0])}
      </li>
      {movies.map((shared, i) => (
        <li key={actors[i].id}>
          who made {movie(shared)} with {actor(actors[i + 1])}
        </li>
      ))}
      <li>who was in {movie(puzzle.target)}</li>
    </ol>
  );
}
