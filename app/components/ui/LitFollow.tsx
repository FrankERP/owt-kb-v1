"use client";

// The lit card's light, following the mouse along the card's edge once the pass is over
// (ADR-0110). Rendered INSIDE a `.brand-lit-card[data-lit]` wrapper and nowhere else
// (`litCard.test.ts`): that wrapper clips, and its card covers everything but the 1 px
// gap, so all that shows of this spot is a stretch of the border.
//
// Only with a mouse: a finger covers the very edge it would light and is on its way to
// scroll. Under reduced motion there is nothing. The place is written straight to the
// node, at most once a frame, so moving the mouse never renders React.

import { useEffect, useRef } from "react";

/** The pass itself: 480 ms of wait and 900 of light (`brand-lit-pass`). */
const AFTER_THE_PASS = 1380;

export default function LitFollow() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const spot = ref.current;
    const card = spot?.parentElement;
    if (!spot || !card || !window.matchMedia?.("(hover: hover) and (pointer: fine)").matches) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const after = performance.now() + AFTER_THE_PASS;
    let frame = 0;
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || performance.now() < after) return;
      const { clientX, clientY } = e;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = card.getBoundingClientRect();
        spot.style.transform = `translate(${clientX - box.left}px, ${clientY - box.top}px)`;
        spot.setAttribute("data-on", "");
      });
    };
    const leave = () => {
      cancelAnimationFrame(frame);
      spot.removeAttribute("data-on");
    };
    card.addEventListener("pointermove", move);
    card.addEventListener("pointerleave", leave);
    return () => {
      cancelAnimationFrame(frame);
      card.removeEventListener("pointermove", move);
      card.removeEventListener("pointerleave", leave);
    };
  }, []);
  return <span ref={ref} aria-hidden className="brand-lit-follow" />;
}
