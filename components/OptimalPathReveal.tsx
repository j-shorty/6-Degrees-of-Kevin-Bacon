"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { LoaderCircle, RotateCcw, Route } from "lucide-react";
import type { PathResponse } from "@/lib/types";
import { fetchPath } from "./api";
import { Button } from "./Button";
import { EdgePill } from "./EdgePill";
import { EntityBadge } from "./EntityBadge";
import { EntityCircle } from "./EntityCircle";

interface OptimalPathRevealProps {
  from: string;
  to: string;
  shown: boolean;
  onShow: () => void;
}

/** `route` is null when the request failed. */
interface Answer {
  attempt: number;
  route: PathResponse | null;
}

export function OptimalPathReveal({
  from,
  to,
  shown,
  onShow,
}: OptimalPathRevealProps) {
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [replays, setReplays] = useState(0);

  useEffect(() => {
    if (!shown) return;
    const controller = new AbortController();
    const settle = (route: PathResponse | null) => {
      if (!controller.signal.aborted) setAnswer({ attempt, route });
    };
    fetchPath(from, to, controller.signal).then(
      settle,
      () => settle(null),
    );
    return () => controller.abort();
  }, [shown, from, to, attempt]);

  const settled = answer?.attempt === attempt;
  const route = settled ? answer.route : null;
  const path = route?.path;
  const failed = settled && route === null;
  const loading = shown && !settled;

  function handleClick() {
    if (!shown) onShow();
    else if (failed) setAttempt((value) => value + 1);
    else if (path) setReplays((value) => value + 1);
  }

  // One button throughout, so keyboard focus is never lost.
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant={path ? "secondary" : "primary"}
          aria-disabled={loading}
          onClick={handleClick}
        >
          {loading ? (
            <>
              <LoaderCircle
                aria-hidden
                className="size-4 motion-safe:animate-spin"
              />
              Finding the path
            </>
          ) : failed ? (
            <>
              <RotateCcw aria-hidden className="size-4" />
              Try again
            </>
          ) : path ? (
            <>
              <RotateCcw aria-hidden className="size-4" />
              Replay
            </>
          ) : (
            <>
              <Route aria-hidden className="size-4" />
              Show optimal path
            </>
          )}
        </Button>
        <p role="alert" className="text-sm text-bad">
          {failed && "Couldn't load the path."}
        </p>
        {route && route.routes > 1 && (
          <p className="text-sm text-muted">
            One of {route.routes} well-known routes this short.
          </p>
        )}
      </div>

      {path && (
        <ol
          key={replays}
          aria-label="Optimal path"
          className="flex flex-col"
        >
          {path.map(({ entity, rolesFromPrevious }, index) => (
            <li key={entity.id} className="flex flex-col">
              {rolesFromPrevious && (
                <span
                  className="path-reveal ml-7 flex min-h-12 items-center border-l-2 border-marquee py-2 pl-7"
                  style={order(index * 2 - 1)}
                >
                  <EdgePill roles={rolesFromPrevious} />
                </span>
              )}
              <span
                className="path-reveal flex items-center gap-4"
                style={order(index * 2)}
              >
                <EntityCircle entity={entity} highlight />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-display text-3xl leading-none wrap-anywhere">
                    {entity.name}
                  </span>
                  <span className="flex items-center gap-2">
                    <EntityBadge entity={entity} />
                    {entity.year !== undefined && (
                      <span className="text-xs tabular-nums text-muted">
                        {entity.year}
                      </span>
                    )}
                  </span>
                </span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function order(index: number) {
  return { "--i": index } as CSSProperties;
}
