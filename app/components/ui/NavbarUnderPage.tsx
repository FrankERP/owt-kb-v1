"use client";

// Says whether the page is at its top or has gone under the bar (`data-at` on the <nav>), so
// the bar can come out only once something goes under it (`brand.css`). The bar's HEIGHT never changes: everything
// sticky below it is measured from it (`navbarHeight.ts`).
//
// One IntersectionObserver over a strip at the very top of the document, never a scroll
// listener. The strip lives in <body>, not in the bar, which is sticky and never leaves.
// The first answer is given before the first paint, so arriving at a page moves nothing.

import { useLayoutEffect, useRef } from "react";

/** How far the page goes before the bar answers. */
const STRIP_PX = 12;

export default function NavbarUnderPage() {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const nav = ref.current?.closest("nav");
    if (!nav || typeof IntersectionObserver === "undefined") return;
    const say = (top: boolean) => nav.setAttribute("data-at", top ? "top" : "under");
    say(window.scrollY < STRIP_PX);
    const strip = document.createElement("div");
    strip.setAttribute("aria-hidden", "true");
    strip.style.cssText = `position:absolute;top:0;left:0;width:1px;height:${STRIP_PX}px;pointer-events:none`;
    document.body.appendChild(strip);
    const io = new IntersectionObserver((entries) => say(entries[entries.length - 1].isIntersecting));
    io.observe(strip);
    return () => {
      io.disconnect();
      strip.remove();
    };
  }, []);
  return <span ref={ref} hidden />;
}
