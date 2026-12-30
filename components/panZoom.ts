import type { Point } from "./layout";

export interface Size {
  width: number;
  height: number;
}

/** Where the map's top left corner sits in the window, and how large it is drawn. */
export interface View extends Point {
  scale: number;
}

export const MIN_SCALE = 0.3;
export const MAX_SCALE = 2;
/** Below this, names on the map are too small to read. */
const READABLE = 0.7;
/** How much of the map always stays in the window. */
const KEPT = 120;

const clamp = (value: number, low: number, high: number) =>
  Math.min(Math.max(low, high), Math.max(Math.min(low, high), value));

/** Keeps the zoom in range and part of the map in the window. */
export function clampView({ x, y, scale: wanted }: View, map: Size, window: Size): View {
  const scale = clamp(wanted, MIN_SCALE, MAX_SCALE);
  const along = (at: number, length: number, room: number) => {
    const kept = Math.min(KEPT, length * scale, room);
    return clamp(at, kept - length * scale, room - kept);
  };
  return {
    x: along(x, map.width, window.width),
    y: along(y, map.height, window.height),
    scale,
  };
}

/** Centred, and at the top so the circles start right under the search box. */
const atTop = (scale: number, map: Size, window: Size): View => ({
  x: (window.width - map.width * scale) / 2,
  y: 0,
  scale,
});

const fitScale = (map: Size, window: Size) =>
  Math.min(1, window.width / map.width, window.height / map.height);

/** The whole map. */
export const fitView = (map: Size, window: Size): View =>
  atTop(clamp(fitScale(map, window), MIN_SCALE, 1), map, window);

/** As much of the map as fits while names stay readable. */
export const openingView = (map: Size, window: Size): View =>
  atTop(Math.max(fitScale(map, window), Math.min(READABLE, window.width / map.width)), map, window);

/** Zooms by `factor` around a point in the window, which stays where it is. */
export function zoomAt(view: View, factor: number, at: Point): View {
  const scale = clamp(view.scale * factor, MIN_SCALE, MAX_SCALE);
  const change = scale / view.scale;
  return { x: at.x - (at.x - view.x) * change, y: at.y - (at.y - view.y) * change, scale };
}

/** Moves just far enough to show the circle at `point` with its name. */
export function reveal(view: View, point: Point, window: Size): View {
  const along = (at: number, before: number, after: number, room: number) => {
    const [low, high] = [at - before * view.scale, at + after * view.scale];
    if (high - low > room) return room / 2 - (low + high) / 2;
    return low < 0 ? -low : high > room ? room - high : 0;
  };
  return {
    x: view.x + along(view.x + point.x * view.scale, 70, 70, window.width),
    y: view.y + along(view.y + point.y * view.scale, 58, 92, window.height),
    scale: view.scale,
  };
}
