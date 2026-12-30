"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { Point } from "./layout";
import {
  clampView,
  fitView,
  openingView,
  reveal,
  zoomAt,
  type Size,
  type View,
} from "./panZoom";

const KEY_STEP = 60;
export const ZOOM_STEP = 1.25;

interface PanZoomOptions {
  map: Size;
  /** Size of the element the map is seen through. Zero until it is measured. */
  window: Size;
  /** The newest circle. The view moves to show it when `count` goes up. */
  newest: Point | undefined;
  count: number;
}

/** Dragging, pinching, Ctrl+wheel and keys for a map seen through a window. */
export function usePanZoom({ map, window, newest, count }: PanZoomOptions) {
  const element = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const [dragging, setDragging] = useState(false);
  /** Null until the player moves the map, so that it refits when the window changes. */
  const [moved, setMoved] = useState<View | null>(null);
  /** Buttons, keys and new circles glide. A drag must follow the finger exactly. */
  const [glide, setGlide] = useState(false);

  const settle = (view: View | null) => clampView(view ?? openingView(map, window), map, window);
  const view = settle(moved);

  // A map of another shape has its circles elsewhere, so the old position means nothing.
  const shape = `${map.width}x${map.height}`;
  const [seenShape, setSeenShape] = useState(shape);
  const [seenCount, setSeenCount] = useState(count);
  if (seenShape !== shape) {
    setSeenShape(shape);
    setMoved(null);
  } else if (seenCount !== count && window.width > 0) {
    setSeenCount(count);
    if (newest && count > seenCount) {
      const shown = reveal(view, newest, window);
      if (shown.x !== view.x || shown.y !== view.y) {
        setGlide(true);
        setMoved(shown);
      }
    }
  }

  function change(update: (view: View) => View, gliding: boolean) {
    setGlide(gliding);
    setMoved((previous) => settle(update(settle(previous))));
  }

  // React's wheel listeners are passive, so they can't stop the page from zooming.
  const latestChange = useRef(change);
  useEffect(() => {
    latestChange.current = change;
  });
  useEffect(() => {
    const target = element.current;
    if (!target) return;
    const onWheel = (event: WheelEvent) => {
      // A plain wheel scrolls the page. Trackpad pinches arrive with ctrlKey set.
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const box = target.getBoundingClientRect();
      const at = { x: event.clientX - box.left, y: event.clientY - box.top };
      const pixels = Math.max(-60, Math.min(60, event.deltaY * (event.deltaMode === 1 ? 20 : 1)));
      latestChange.current((view) => zoomAt(view, Math.exp(-pixels / 200), at), false);
    };
    target.addEventListener("wheel", onWheel, { passive: false });
    return () => target.removeEventListener("wheel", onWheel);
  }, []);

  function positionOf(event: PointerEvent): Point {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  function onPointerDown(event: PointerEvent) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    // A third finger adds nothing to a pinch.
    if (pointers.current.size >= 2) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, positionOf(event));
    setDragging(true);
  }

  function onPointerMove(event: PointerEvent) {
    const before = pointers.current.get(event.pointerId);
    if (!before) return;
    const now = positionOf(event);
    pointers.current.set(event.pointerId, now);
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    if (!other) {
      change((view) => ({ ...view, x: view.x + now.x - before.x, y: view.y + now.y - before.y }), false);
      return;
    }
    const middle = (point: Point) => ({ x: (point.x + other.x) / 2, y: (point.y + other.y) / 2 });
    const spread = (point: Point) => Math.max(1, Math.hypot(point.x - other.x, point.y - other.y));
    const [from, to] = [middle(before), middle(now)];
    const factor = spread(now) / spread(before);
    change((view) => {
      const zoomed = zoomAt(view, factor, from);
      return { ...zoomed, x: zoomed.x + to.x - from.x, y: zoomed.y + to.y - from.y };
    }, false);
  }

  function onPointerEnd(event: PointerEvent) {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size === 0) setDragging(false);
  }

  const zoomBy = (factor: number) =>
    change((view) => zoomAt(view, factor, { x: window.width / 2, y: window.height / 2 }), true);
  const fit = () => change(() => fitView(map, window), true);

  function onKeyDown(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const move = (x: number, y: number) =>
      change((view) => ({ ...view, x: view.x + x, y: view.y + y }), true);
    switch (event.key) {
      case "ArrowLeft":
        move(KEY_STEP, 0);
        break;
      case "ArrowRight":
        move(-KEY_STEP, 0);
        break;
      case "ArrowUp":
        move(0, KEY_STEP);
        break;
      case "ArrowDown":
        move(0, -KEY_STEP);
        break;
      case "+":
      case "=":
        zoomBy(ZOOM_STEP);
        break;
      case "-":
        zoomBy(1 / ZOOM_STEP);
        break;
      case "0":
        fit();
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  return {
    element,
    view,
    dragging,
    glide,
    zoomBy,
    fit,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
      onLostPointerCapture: onPointerEnd,
      onKeyDown,
    },
  };
}
