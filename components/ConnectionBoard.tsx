"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { boardPath, isHint, visibleLinks } from "@/lib/board";
import type { BoardLink, Entity, Puzzle } from "@/lib/types";
import { entityKind } from "./EntityBadge";
import { EntityCircle } from "./EntityCircle";
import { boardHeight, labelWidth, layoutBoard, placeLabel, type Point } from "./layout";

interface ConnectionBoardProps {
  puzzle: Puzzle;
  /** Start, target, then guesses in order. */
  nodes: Entity[];
  links: BoardLink[];
}

/** Every entity is a circle in open space, with a line for each connection. */
export function ConnectionBoard({ puzzle, nodes, links }: ConnectionBoardProps) {
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.round(entry.contentRect.width)),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const height = boardHeight(width, nodes.length - 2);
  const { points, labels, lines, credits } = useMemo(() => {
    const points = layoutBoard(nodes.map(({ id }) => id), links, width);
    const lines = visibleLinks(links);
    const credits = lines.filter((link) => !isHint(link));
    const labels: Point[] = [];
    for (const { from, to } of credits) {
      labels.push(
        placeLabel(points.get(from)!, points.get(to)!, points.values(), labels, width),
      );
    }
    return { points, labels, lines, credits };
  }, [nodes, links, width]);
  const route = boardPath(lines, puzzle.start.id, puzzle.target.id) ?? [];
  const onRoute = ({ from, to }: BoardLink) =>
    route.includes(from) &&
    route.includes(to) &&
    Math.abs(route.indexOf(from) - route.indexOf(to)) === 1;
  const names = new Map(nodes.map(({ id, name }) => [id, name]));

  return (
    <div ref={container} className="relative" style={{ height }}>
      {width > 0 && (
        <>
          <svg aria-hidden width={width} height={height} className="absolute inset-0">
            {lines.map((link) => {
              const a = points.get(link.to)!;
              const b = points.get(link.from)!;
              return (
                <line
                  key={`${link.from}-${link.to}`}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  pathLength={isHint(link) ? undefined : 1}
                  className={
                    isHint(link)
                      ? "board-hint stroke-muted/80 stroke-[1.5]"
                      : `board-line ${onRoute(link) ? "stroke-marquee stroke-[2.5]" : "stroke-ink/70 stroke-2"}`
                  }
                />
              );
            })}
          </svg>
          {/* Before the circles, so that a name is never covered by a role. */}
          {credits.map((link, index) => {
            const { x, y } = labels[index];
            return (
              <span
                key={`${link.from}-${link.to}`}
                aria-hidden
                className={`board-node pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border bg-bg px-1.5 py-px text-center text-[0.625rem] leading-tight font-medium tracking-wide whitespace-nowrap ${
                  onRoute(link) ? "border-marquee text-ink" : "border-line text-muted"
                }`}
                style={{ left: x, top: y }}
              >
                {link.roles.map((role) => (
                  <span key={role} className="block">
                    {role}
                  </span>
                ))}
              </span>
            );
          })}
          <ul aria-label="Board">
            {nodes.map((entity, index) => {
              const { x, y } = points.get(entity.id)!;
              const end = index === 0 ? "Start" : index === 1 ? "Target" : null;
              const joined = lines.filter(
                ({ from, to }) => from === entity.id || to === entity.id,
              );
              const namesOf = (group: BoardLink[]) =>
                group
                  .map(({ from, to }) => names.get(from === entity.id ? to : from))
                  .join(", ");
              const linkedTo = namesOf(joined.filter((link) => !isHint(link)));
              const workedWith = namesOf(joined.filter(isHint));
              return (
                <li
                  key={entity.id}
                  className="absolute"
                  style={{ left: x, top: y, width: labelWidth(width) }}
                >
                  <div className="board-node flex -translate-x-1/2 -translate-y-7 flex-col items-center text-center">
                    {end && (
                      <span className="absolute bottom-full mb-1 rounded bg-bg/85 px-1 text-xs font-medium text-marquee">
                        {end}
                      </span>
                    )}
                    <EntityCircle
                      entity={entity}
                      highlight={end !== null || route.includes(entity.id)}
                    />
                    <span className="mt-1.5 rounded bg-bg/85 px-1 text-xs leading-tight font-medium text-balance wrap-anywhere sm:text-sm sm:leading-tight">
                      {entity.name}
                    </span>
                    {entity.year !== undefined && (
                      <span className="rounded bg-bg/85 px-1 text-xs tabular-nums text-muted">
                        {entity.year}
                      </span>
                    )}
                    <span className="sr-only">
                      {entityKind(entity).label}.{" "}
                      {linkedTo && `Linked to ${linkedTo}. `}
                      {workedWith && `Has worked with ${workedWith}, movie not named yet.`}
                      {joined.length === 0 && "Not linked to anything yet."}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
