"use client";

// The solver's answer landing on the grid («Los momentos» H): each name the answer put there fades in,
// in its place, one after the other in reading order, the whole month in under 600 ms. Only opacity and
// transform, on chips that already occupy their final box, so nothing is pushed. It says WHERE the
// answer is, which a full grid that changed at once did not.
//
// The Web Animations API on the nodes, not a class per chip: the grid has up to ~120 of them, and a
// staggered class would re-render every cell twice to say something none of them needs to know.

import { useLayoutEffect, useRef, type RefObject } from "react";
import { EASE_OUT, MS } from "@/app/utils/motionPresets";

/** From the first chip's start to the last one's end. */
export const FILL_TOTAL_MS = 560;

/** When each of `n` chips starts: 40 ms apart, closer when they would not all fit in the total. */
export function fillDelay(index: number, n: number): number {
  const step = n > 1 ? Math.min(40, (FILL_TOTAL_MS - MS.base) / (n - 1)) : 0;
  return index * step;
}

function stillMotion(): boolean {
  return (
    document.documentElement.dataset.motion === "off" ||
    !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

/** Seat key → the chip, for every occupant on the grid. */
function occupants(root: HTMLElement): Map<string, HTMLElement> {
  const out = new Map<string, HTMLElement>();
  root.querySelectorAll<HTMLElement>("[data-occupant]").forEach((chip) => {
    const cell = chip.closest<HTMLElement>("[data-row-id]");
    if (cell) out.set(`${cell.dataset.columnId}|${cell.dataset.rowId}|${chip.dataset.occupant}`, chip);
  });
  return out;
}

/**
 * `pending`: the solve is running. The seats are read when it starts; when it ends, the ones that were
 * not there are animated. A refusal or a failed run changes nothing, so nothing moves.
 */
export function useSeatFill(root: RefObject<HTMLElement | null>, pending: boolean) {
  const before = useRef<Set<string> | null>(null);
  useLayoutEffect(() => {
    if (!root.current) return;
    if (pending) {
      before.current = new Set(occupants(root.current).keys());
      return;
    }
    const seen = before.current;
    before.current = null;
    if (!seen || stillMotion()) return;
    const landed = [...occupants(root.current)].filter(([key]) => !seen.has(key)).map(([, chip]) => chip);
    landed.forEach((chip, i) => {
      // Optional: jsdom has no Web Animations API.
      chip.animate?.(
        [{ opacity: 0, transform: "scale(0.9)" }, { opacity: 1, transform: "none" }],
        { duration: MS.base, delay: fillDelay(i, landed.length), easing: `cubic-bezier(${EASE_OUT.join(",")})`, fill: "backwards" },
      );
    });
  }, [root, pending]);
}
