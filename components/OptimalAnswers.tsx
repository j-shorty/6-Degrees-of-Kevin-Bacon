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
    fetchSolutions(puzzle.movies, controller.signal).then(settle, () => settle(null));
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
        You found every optimal answer that uses only well-known actors.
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
          All of these are equally short. They use only well-known actors, so
          there may be more with lesser-known ones.
        </p>
        <ul className="grid gap-3 lg:grid-cols-2">
          {others.slice(0, shown).map((solution) => (
            <li
              key={solution.actors.map(({ id }) => id).join()}
              className="flex flex-col gap-3 rounded border border-line p-3 text-sm wrap-anywhere"
            >
              <SolutionDetails movies={puzzle.movies} solution={solution} />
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

function SolutionDetails({ movies, solution }: { movies: Entity[]; solution: Solution }) {
  return (
    <>
      <ul className="flex flex-col gap-1">
        {solution.actors.map((actor, index) => (
          <li key={actor.id}>
            <span className="font-medium text-actor">{actor.name}</span>{" "}
            <span className="text-muted">was in</span>{" "}
            <span className="text-movie">{movies[index].name}</span>
          </li>
        ))}
      </ul>
      <ul className="flex flex-col gap-1 border-t border-line pt-3">
        {solution.links.map(({ from, to, movie }) => (
          <li key={`${from.id}-${to.id}`} className="text-muted">
            <span className="text-ink">{from.name}</span> and{" "}
            <span className="text-ink">{to.name}</span> made{" "}
            <span className="text-movie">{movie.name}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
