import { mainLinks } from "@/lib/board";
import type { BoardLink } from "@/lib/types";

export interface Point {
  x: number;
  y: number;
}

/** Room a circle and the label under it need, measured from the circle's centre. */
const TOP = 58;
const BOTTOM = 92;
const GRID = 20;

/** Phones, tablets held upright, and everything wider. */
export type Shape = "tall" | "medium" | "wide";
export const shapeFor = (width: number): Shape =>
  width < 640 ? "tall" : width < 960 ? "medium" : "wide";

export interface BoardMap {
  width: number;
  height: number;
  /** Width of the names under the circles. */
  label: number;
  /** Where the puzzle's movies go, as shares of the free space. */
  spots: Point[];
}

/** Rows of movies from the top edge to the bottom one, which leaves the middle for guesses. */
function rows(columns: number, count: number): Point[] {
  return Array.from({ length: columns * count }, (_, i) => ({
    x: (i % columns) / (columns - 1),
    y: count === 1 ? 0 : Math.floor(i / columns) / (count - 1),
  }));
}
const STACKED = [{ x: 0.5, y: 0 }, { x: 0.5, y: 1 }];

/** The map for each number of movies. It has room for every guess from the start. */
const MAPS: Record<Shape, Record<number, BoardMap>> = {
  tall: {
    2: { width: 360, height: 900, label: 92, spots: STACKED },
    4: { width: 460, height: 960, label: 92, spots: rows(2, 2) },
    6: { width: 520, height: 1060, label: 92, spots: rows(2, 3) },
  },
  medium: {
    2: { width: 720, height: 640, label: 124, spots: rows(2, 1) },
    4: { width: 780, height: 820, label: 124, spots: rows(2, 2) },
    6: { width: 860, height: 960, label: 124, spots: rows(2, 3) },
  },
  wide: {
    2: { width: 1100, height: 580, label: 124, spots: rows(2, 1) },
    4: { width: 1160, height: 680, label: 124, spots: rows(2, 2) },
    6: { width: 1240, height: 760, label: 124, spots: rows(3, 2) },
  },
};
export const boardMap = (shape: Shape, movies: number): BoardMap => MAPS[shape][movies];

/** Distance from `p` to the segment `a`-`b`. */
function toSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const along = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1);
  const t = Math.min(1, Math.max(0, along));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

function crosses(a: Point, b: Point, c: Point, d: Point): boolean {
  const side = (p: Point, q: Point, r: Point) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return (
    side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0
  );
}

/** Half the size of a movie label, which is at most two lines. */
const PILL = { x: 56, y: 15 };

/** Slides a movie label along its line to the spot that covers the least text. */
export function placeLabel(
  a: Point,
  b: Point,
  circles: Iterable<Point>,
  taken: readonly Point[],
  label: number,
): Point {
  const boxes = [...circles];
  const half = label / 2;
  let best = a;
  let bestCost = Infinity;
  for (const t of [0.5, 0.45, 0.55, 0.4, 0.6, 0.35, 0.65, 0.3, 0.7, 0.25, 0.75, 0.2, 0.8]) {
    const spot = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    let cost = Math.abs(t - 0.5);
    for (const box of boxes) {
      // The circle itself, then the name and year beneath it.
      const dx = Math.max(0, PILL.x + 30 - Math.abs(spot.x - box.x));
      const dy = Math.max(0, PILL.y + 30 - Math.abs(spot.y - box.y));
      const nameX = Math.max(0, PILL.x + half * 0.8 - Math.abs(spot.x - box.x));
      const nameY = Math.max(0, PILL.y + 22 - Math.abs(spot.y - box.y - 52));
      cost += (Math.min(dx, dy) + Math.min(nameX, nameY)) / 4;
    }
    for (const other of taken) {
      if (Math.abs(spot.x - other.x) < PILL.x * 2 && Math.abs(spot.y - other.y) < PILL.y * 2) cost += 25;
    }
    if (cost < bestCost) {
      bestCost = cost;
      best = spot;
    }
  }
  return best;
}

/** How much the faint lines matter: a crowd of co-stars has dozens. */
const FAINT_WEIGHT = 0.15;

/** Cost of a line passing a circle it doesn't belong to. Touching it is all but ruled out. */
const passing = (distance: number, clearance: number) =>
  Math.max(0, 1 - distance / clearance) * 20 + (distance < 32 ? 200 : 0);

const short = (distance: number, wanted: number) =>
  Math.max(0, 1 - distance / wanted);

/**
 * Places the puzzle's movies around the edge, then each guess in turn at the
 * clearest free spot. Earlier circles never move, and lines keep away from
 * circles they don't belong to, so a loose guess never looks connected. Each
 * step uses only what was on the board at the time, which keeps it that way.
 */
export function layoutBoard(
  movies: readonly string[],
  guesses: readonly string[],
  links: readonly BoardLink[],
  { width, height, label, spots }: BoardMap,
): Map<string, Point> {
  const side = label / 2 + 6;
  const placed = new Map<string, Point>(
    movies.map((id, i) => [
      id,
      {
        x: side + spots[i].x * (width - side * 2),
        y: TOP + spots[i].y * (height - TOP - BOTTOM),
      },
    ]),
  );
  const wantedLink = label < 100 ? 125 : 185;

  for (const id of guesses) {
    const drawn = links.filter(({ from, to }) =>
      [from, to].every((end) => end === id || placed.has(end)),
    );
    const main = mainLinks(drawn);
    const lines = drawn.filter(({ from, to }) => from !== id && to !== id);
    const strong = lines.filter((line) => main.has(line));
    const joined = drawn.filter((link) => link.from === id || link.to === id);
    const otherEnd = (link: BoardLink) => (link.from === id ? link.to : link.from);
    const linked = new Set(joined.map(otherEnd));
    const faint = new Set(joined.filter((link) => !main.has(link)).map(otherEnd));

    let best: Point = { x: width / 2, y: height / 2 };
    let bestCost = Infinity;
    for (let y = TOP; y <= height - BOTTOM; y += GRID) {
      for (let x = side; x <= width - side; x += GRID) {
        const spot = { x, y };
        // A light pull to the middle settles otherwise equal spots.
        let cost = Math.hypot(x / width - 0.5, y / height - 0.5) * 0.4;
        // The cheap test first, which rules out most spots straight away.
        for (const point of placed.values()) {
          if (Math.hypot(x - point.x, y - point.y) < 76) cost += 5000;
        }
        for (const [other, point] of placed) {
          if (cost >= bestCost) break;
          const dx = Math.abs(x - point.x);
          const dy = Math.abs(y - point.y);
          const distance = Math.hypot(dx, dy);
          // Names touching is untidy. A circle over a name makes it unreadable.
          if (dx < label + 8 && dy < 112) cost += dx < label / 2 + 28 && dy < 90 ? 180 : 60;
          cost += short(distance, wantedLink * (linked.has(other) ? 0.8 : 1.2)) * 4;
          if (linked.has(other)) {
            const weight = faint.has(other) ? FAINT_WEIGHT : 1;
            cost += (Math.max(0, distance - wantedLink) / wantedLink) * 1.5;
            for (const [third, obstacle] of placed) {
              if (cost >= bestCost) break;
              if (third === other) continue;
              cost += passing(toSegment(obstacle, spot, point), 56) * weight;
            }
            for (const line of strong) {
              if (line.from === other || line.to === other) continue;
              if (crosses(spot, point, placed.get(line.from)!, placed.get(line.to)!)) cost += 5;
            }
          }
        }
        for (const line of lines) {
          if (cost >= bestCost) break;
          const distance = toSegment(spot, placed.get(line.from)!, placed.get(line.to)!);
          cost += passing(distance, 72) * (main.has(line) ? 1 : FAINT_WEIGHT);
        }
        if (cost < bestCost) {
          bestCost = cost;
          best = spot;
        }
      }
    }
    placed.set(id, best);
  }
  return placed;
}
