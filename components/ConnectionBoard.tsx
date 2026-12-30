"use client";

import { useEffect, useMemo, useState } from "react";
import { Maximize, Minus, Plus } from "lucide-react";
import { boardPath, mainLinks } from "@/lib/board";
import type { BoardLink, Entity, Puzzle } from "@/lib/types";
import { entityKind } from "./entityKind";
import { EntityCircle } from "./EntityCircle";
import { boardMap, layoutBoard, placeLabel, shapeFor, type Point } from "./layout";
import { usePanZoom, ZOOM_STEP } from "./usePanZoom";

interface ConnectionBoardProps {
  puzzle: Puzzle;
  /** Start, target, then guesses in order. */
  nodes: Entity[];
  links: BoardLink[];
}

const isOnRoute = (route: string[], { from, to }: BoardLink) =>
  route.includes(from) &&
  route.includes(to) &&
  Math.abs(route.indexOf(from) - route.indexOf(to)) === 1;

/** Every entity is a circle on a map that can be moved, with a line for each connection. */
export function ConnectionBoard({ puzzle, nodes, links }: ConnectionBoardProps) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const map = boardMap(shapeFor(size.width));

  const { points, main, winning, labels } = useMemo(() => {
    const points = layoutBoard(nodes.map(({ id }) => id), links, map);
    const main = mainLinks(links);
    const route = boardPath(links, puzzle.start.id, puzzle.target.id) ?? [];
    const winning = new Set(links.filter((link) => isOnRoute(route, link)));
    const labels: { link: BoardLink; movie: Entity; spot: Point }[] = [];
    for (const link of links) {
      const { from, to, movie } = link;
      if (!movie || !(main.has(link) || winning.has(link))) continue;
      const taken = labels.map(({ spot }) => spot);
      const spot = placeLabel(points.get(from)!, points.get(to)!, points.values(), taken, map.label);
      labels.push({ link, movie, spot });
    }
    return { points, main, winning, labels };
  }, [nodes, links, puzzle, map]);

  const { element, view, dragging, glide, zoomBy, fit, handlers } = usePanZoom({
    map,
    window: size,
    newest: points.get(nodes[nodes.length - 1].id),
    count: nodes.length,
  });

  useEffect(() => {
    if (!element.current) return;
    const observer = new ResizeObserver(([{ contentRect }]) =>
      setSize({ width: Math.round(contentRect.width), height: Math.round(contentRect.height) }),
    );
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [element]);

  const names = new Map(nodes.map(({ id, name }) => [id, name]));
  const joined = new Set([...winning].flatMap(({ from, to }) => [from, to]));

  return (
    <div className="overflow-hidden rounded border border-line">
      <div
        ref={element}
        role="group"
        tabIndex={0}
        aria-label="Map. Arrow keys move it, plus and minus zoom, and 0 shows all of it."
        className={`h-[60svh] max-h-[760px] min-h-96 touch-none overflow-hidden -outline-offset-2 select-none ${
          dragging ? "cursor-grabbing" : "cursor-grab"
        }`}
        {...handlers}
      >
        {size.width > 0 && (
          <div
            className={`relative origin-top-left ${glide ? "motion-safe:transition-transform motion-safe:duration-300" : ""}`}
            style={{
              width: map.width,
              height: map.height,
              transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
            }}
          >
            <svg aria-hidden width={map.width} height={map.height} className="absolute inset-0">
              {links.map((link) => {
                const a = points.get(link.to)!;
                const b = points.get(link.from)!;
                return (
                  <line
                    key={`${link.from}-${link.to}`}
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    pathLength={1}
                    className={`board-line ${
                      winning.has(link)
                        ? "stroke-marquee stroke-[2.5]"
                        : main.has(link)
                          ? "stroke-ink/70 stroke-2"
                          : "stroke-muted/40 stroke-1"
                    }`}
                  />
                );
              })}
            </svg>
            {/* Before the circles, so that a name is never covered by a movie. */}
            {labels.map(({ link, movie, spot }) => (
              <span
                key={`${link.from}-${link.to}`}
                aria-hidden
                className={`board-node pointer-events-none absolute w-max max-w-24 -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-bg px-1.5 py-px text-center text-[0.6875rem] leading-tight font-medium sm:max-w-28 ${
                  winning.has(link) ? "border-marquee text-ink" : "border-line text-muted"
                }`}
                style={{ left: spot.x, top: spot.y }}
              >
                <span className="line-clamp-2">{movie.name}</span>
              </span>
            ))}
            <ul aria-label="Board">
              {nodes.map((entity, index) => {
                const { x, y } = points.get(entity.id)!;
                const end = index === 0 ? "Start" : index === 1 ? "Target" : null;
                const linkedTo = links
                  .filter(({ from, to }) => from === entity.id || to === entity.id)
                  .map(({ from, to, movie }) => {
                    const name = names.get(from === entity.id ? to : from);
                    return movie ? `${name} through ${movie.name}` : name;
                  })
                  .join(", ");
                return (
                  <li
                    key={entity.id}
                    className="absolute"
                    style={{ left: x, top: y, width: map.label }}
                  >
                    <div className="board-node flex -translate-x-1/2 -translate-y-7 flex-col items-center text-center">
                      <EntityCircle
                        entity={entity}
                        highlight={end !== null || joined.has(entity.id)}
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
                        {end ?? entityKind(entity).label}.{" "}
                        {linkedTo ? `Linked to ${linkedTo}.` : "Not linked to anything yet."}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
      {/* Below the map, so that it never covers a circle. */}
      <div className="flex items-center border-t border-line bg-surface">
        <p className="min-w-0 flex-1 px-3 text-xs text-muted">Drag to move the map</p>
        <MapButton label="Zoom out" Icon={Minus} onClick={() => zoomBy(1 / ZOOM_STEP)} />
        <MapButton label="Zoom in" Icon={Plus} onClick={() => zoomBy(ZOOM_STEP)} />
        <MapButton label="Show the whole map" Icon={Maximize} onClick={fit} />
      </div>
    </div>
  );
}

interface MapButtonProps {
  label: string;
  Icon: typeof Plus;
  onClick: () => void;
}

function MapButton({ label, Icon, onClick }: MapButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex size-11 touch-manipulation items-center justify-center text-ink -outline-offset-2 transition-colors hover:bg-raised"
    >
      <Icon aria-hidden className="size-5" />
    </button>
  );
}
