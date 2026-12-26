"use client";

// Dragging a row of a short list to another place («Una sola Backstage» I): the picked row lifts and
// follows the pointer, the others make room as it passes, it leans up to 2° with the speed of the drag,
// and settles without a bounce. The same on the three apps.
//
// Pointer events on a HANDLE, not the browser's drag and drop: that one draws a snapshot nobody can
// lift, never starts from a finger, and on iOS a long press on a `draggable` row takes the page's
// scroll. The handle alone is `touch-action: none`, so a finger anywhere else still scrolls. While a
// row is held nothing re-renders: positions are written on the nodes, and the list changes once, on
// release. The caller keeps its «subir / bajar» buttons for who cannot drag.
//
// Reduced motion: no lift and no lean, and the others make room at once.

import { useCallback, useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { MS } from "@/app/utils/motionPresets";

/** Tops and heights of the rows as they lay when the drag began. */
export type RowBox = { top: number; height: number };

/** Where a row dragged `dy` px lands: past the middle of a neighbour, it takes that neighbour's place. */
export function reorderTarget(rows: readonly RowBox[], from: number, dy: number): number {
  const top = rows[from].top + dy;
  const bottom = top + rows[from].height;
  let to = from;
  for (let i = from + 1; i < rows.length && bottom > rows[i].top + rows[i].height / 2; i++) to = i;
  for (let i = from - 1; i >= 0 && top < rows[i].top + rows[i].height / 2; i--) to = i;
  return to;
}

/** How far each row stands from where it was, with `from` over the place of `to`: the others close its gap and open the new one. */
export function reorderShift(rows: readonly RowBox[], from: number, to: number, i: number): number {
  if (i === from) {
    return to > from ? rows[to].top + rows[to].height - rows[from].top - rows[from].height : rows[to].top - rows[from].top;
  }
  if (i > from && i <= to) return rows[from].top - rows[from + 1].top;
  if (i < from && i >= to) return rows[from].top + rows[from].height - rows[from - 1].top - rows[from - 1].height;
  return 0;
}

/** The lean, in degrees: 2 at a fast drag (1.2 px/ms), never more. */
export const reorderTilt = (velocity: number): number => Math.max(-2, Math.min(2, (velocity / 1.2) * 2));

/** Within this many px of the scroller's edge, the list scrolls under the held row, at this many px per ms. */
const EDGE = 56;
const SCROLL_SPEED = 0.48;
/** A press that moved less than this is a press: it neither scrolls nor moves anything. */
const SLOP = 6;

function scrollerOf(node: HTMLElement): HTMLElement {
  for (let el = node.parentElement; el; el = el.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight) return el;
  }
  return document.scrollingElement as HTMLElement ?? document.documentElement;
}

const still = (): boolean =>
  document.documentElement.dataset.motion === "off" || !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * `list` goes on the rows' container. A row carries `data-reorder-row`; what stands between two rows
 * (a medley's link) carries `data-reorder-gap` and steps out while one is held.
 * `handle(i)` is spread on the row's grip.
 */
export function useReorder(onMove: (from: number, to: number) => void) {
  const list = useRef<HTMLDivElement>(null);
  const stop = useRef<(() => void) | null>(null);
  const move = useRef(onMove);
  useEffect(() => { move.current = onMove; });
  // A list that leaves mid-drag takes its listeners with it.
  useEffect(() => () => stop.current?.(), []);

  const start = useCallback((from: number, e: React.PointerEvent<HTMLElement>) => {
    const host = list.current;
    if (!host || stop.current || e.button !== 0) return;
    const rows = Array.from(host.querySelectorAll<HTMLElement>("[data-reorder-row]"));
    const row = rows[from];
    if (!row || rows.length < 2) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const pointer = e.pointerId;
    handle.setPointerCapture?.(pointer);
    const boxes = rows.map((r) => { const b = r.getBoundingClientRect(); return { top: b.top, height: b.height }; });
    const scroller = scrollerOf(host);
    const scroll0 = scroller.scrollTop;
    const calm = still();
    const glide = calm ? "none" : `translate ${MS.base}ms var(--ease-out), scale ${MS.fast}ms var(--ease-out), box-shadow ${MS.fast}ms var(--ease-out)`;

    let y = e.clientY;
    let moved = false;
    let to = from;
    let frame = 0;
    let settling: ReturnType<typeof setTimeout> | undefined;
    let frameAt = performance.now();
    let last = { at: frameAt, dy: 0 };
    let tilt = 0;

    host.dataset.reordering = "";
    // `translate`/`scale`/`rotate`, one property each: the lift eases while the place follows the pointer.
    row.style.cssText += `;position:relative;z-index:20;transition:${calm ? "none" : `scale ${MS.fast}ms var(--ease-out), box-shadow ${MS.fast}ms var(--ease-out)`}`;
    row.dataset.reorderHeld = "";
    if (!calm) row.style.scale = "1.02";
    rows.forEach((r, i) => { if (i !== from) r.style.transition = glide; });

    // From the first row's top to the last one's bottom, no further: past it a held row would make the scroller
    // taller, and the scroll at the edge would never reach an end.
    const end = boxes[boxes.length - 1];
    const least = boxes[0].top - boxes[from].top;
    const most = end.top + end.height - boxes[from].top - boxes[from].height;
    const pull = () => (moved ? y - e.clientY + scroller.scrollTop - scroll0 : 0);
    const travel = () => Math.min(most, Math.max(least, pull()));
    const place = () => {
      const dy = travel();
      row.style.translate = `0 ${dy}px`;
      const next = reorderTarget(boxes, from, dy);
      if (next === to) return;
      to = next;
      rows.forEach((r, i) => { if (i !== from) r.style.translate = `0 ${reorderShift(boxes, from, to, i)}px`; });
    };
    const tick = (now: number) => {
      const isPage = scroller === document.scrollingElement || scroller === document.documentElement;
      const box = isPage ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
      // By the clock, not by the frame: a 120 Hz screen would scroll twice as fast.
      const step = Math.min(50, Math.max(0, now - frameAt)) * SCROLL_SPEED;
      frameAt = now;
      if (moved && y < box.top + EDGE && pull() > least) scroller.scrollTop -= step;
      else if (moved && y > box.bottom - EDGE && pull() < most) scroller.scrollTop += step;
      place();
      if (!calm) {
        const dy = travel();
        const speed = now > last.at ? (dy - last.dy) / (now - last.at) : 0;
        last = { at: now, dy };
        tilt += (reorderTilt(speed) - tilt) * 0.2;
        row.style.rotate = `${tilt.toFixed(2)}deg`;
      }
      frame = requestAnimationFrame(tick);
    };

    const clear = () => {
      cancelAnimationFrame(frame);
      clearTimeout(settling);
      window.removeEventListener("keydown", onKey, true);
      handle.removeEventListener("pointermove", onPointerMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", cancel);
      for (const r of rows) {
        delete r.dataset.reorderHeld;
        for (const p of ["position", "z-index", "transition", "translate", "scale", "rotate"]) r.style.removeProperty(p);
      }
      delete host.dataset.reordering;
      stop.current = null;
    };
    const settle = (at: number) => {
      cancelAnimationFrame(frame);
      const done = () => {
        // One task for both, or a frame shows the old order between them.
        if (at !== from) flushSync(() => move.current(from, at));
        clear();
      };
      if (calm) return done();
      row.style.transition = `${glide}, rotate ${MS.base}ms var(--ease-out)`;
      row.style.translate = `0 ${reorderShift(boxes, from, at, from)}px`;
      row.style.scale = "1";
      row.style.rotate = "0deg";
      if (at === from) rows.forEach((r, i) => { if (i !== from) r.style.translate = "0 0"; });
      settling = setTimeout(done, MS.base);
    };
    const onPointerMove = (m: PointerEvent) => {
      if (m.pointerId !== pointer) return;
      y = m.clientY;
      if (Math.abs(y - e.clientY) >= SLOP) moved = true;
    };
    const release = () => {
      handle.removeEventListener("pointermove", onPointerMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", onKey, true);
    };
    const onUp = () => { place(); release(); settle(to); };
    const cancel = () => { release(); settle(from); };
    // Escape puts the row back, and stays here: a dialog around the list must not close with it.
    const onKey = (k: KeyboardEvent) => {
      if (k.key !== "Escape") return;
      k.preventDefault();
      k.stopImmediatePropagation();
      cancel();
    };

    handle.addEventListener("pointermove", onPointerMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", onKey, true);
    stop.current = clear;
    frame = requestAnimationFrame(tick);
  }, []);

  const handle = (index: number) => ({
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => start(index, e),
    style: { touchAction: "none" } as const,
    // The pull-to-refresh and the sheet's own drag keep off it.
    "data-pull-ignore": "",
  });
  return { list, handle };
}
