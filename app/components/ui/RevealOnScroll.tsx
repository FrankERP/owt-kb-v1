"use client";

// The route reveal for what is BELOW the fold (the ten transitions, 2026-12-28;
// `docs/MOTION.md`, «The reveal»). Every `[data-reveal]` block plays on arrival, so the
// ones nobody can see yet used to finish their entrance before anyone got there. This
// holds those (`data-below`) and lets each go as it comes into view.
//
// Mounted once by `template.tsx`, beside the page and never around it, and it draws
// nothing. It must fail towards «visible»: without IntersectionObserver, under reduced
// motion or in print nothing is held, and nothing that is on screen or above it is ever
// touched. A page streams its content in after the template mounts (its `loading.tsx`
// shows first), so a MutationObserver reads the blocks that arrive later too.

import { useEffect } from "react";

/** How much of a block shows before it comes in, so its entrance is seen and not only its edge. */
const SHOWING_PX = 56;

/** A block that comes in with others waits its turn, but never long: the reader is scrolling. */
export const REVEAL_BATCH_CAP = 4;

export default function RevealOnScroll() {
  useEffect(() => {
    const main = document.querySelector("[data-route-main]");
    if (!main || typeof IntersectionObserver === "undefined" || typeof MutationObserver === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    const held = new Set<HTMLElement>();
    const release = (el: HTMLElement) => {
      held.delete(el);
      for (const io of lines) io.unobserve(el);
      // Taking the hold away starts the block's own entrance (`[data-reveal]`), and that of whatever is inside it.
      el.removeAttribute("data-below");
    };
    // The tab bar covers the foot of a phone, and a page already leaves that much room under its last
    // block (`[data-route-main]`). Two lines, because no block may be left waiting: one a little above
    // the bar, which anything taller than that crosses, and the bar itself, which a short last block
    // clears whole. The room above is endless: a block jumped over (a link to a part of the page, the
    // way back) counts as seen.
    const foot = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bottom-nav-h")) || 0;
    const seen = (entries: IntersectionObserverEntry[]) => {
      let turn = 0;
      for (const e of entries) {
        const el = e.target as HTMLElement;
        if (!e.isIntersecting || !held.has(el)) continue;
        el.style.setProperty("--reveal-i", String(Math.min(turn++, REVEAL_BATCH_CAP)));
        release(el);
      }
    };
    const lines = [
      new IntersectionObserver(seen, { rootMargin: `100000px 0px -${foot + SHOWING_PX}px 0px` }),
      new IntersectionObserver(seen, { rootMargin: `100000px 0px -${foot}px 0px`, threshold: 0.98 }),
    ];

    const hold = (root: Element) => {
      const blocks = root.querySelectorAll<HTMLElement>("[data-reveal]");
      const line = window.innerHeight;
      for (const el of root.matches("[data-reveal]") ? [root as HTMLElement, ...blocks] : blocks) {
        if (held.has(el) || el.getBoundingClientRect().top < line) continue;
        held.add(el);
        el.setAttribute("data-below", "");
        for (const io of lines) io.observe(el);
      }
    };
    hold(main);
    const arrivals = new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n instanceof Element && n.isConnected) hold(n);
    });
    arrivals.observe(main, { childList: true, subtree: true });
    // Another width is another foot, and perhaps no tab bar at all: nothing waits on the old one.
    const letGo = () => [...held].forEach(release);
    window.addEventListener("resize", letGo);

    return () => {
      window.removeEventListener("resize", letGo);
      arrivals.disconnect();
      letGo();
      for (const io of lines) io.disconnect();
    };
  }, []);
  return null;
}
