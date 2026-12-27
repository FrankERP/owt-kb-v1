"use client";

// The part of a page (or of a scrolling box inside it) being read, for the menu over it. Measured on scroll, not with
// an IntersectionObserver band: a short last section never reaches a band in the middle of the screen, so tapping
// «Historial» used to leave the mark on the section before it.
import { useCallback, useEffect, useRef, useState } from "react";
import { sectionAt } from "@/app/utils/sectionAt";

/** How far down the box the reading line stands. */
const LINE = 0.3;
/** No scroll event for this long means a picked section's own scroll is over. */
const SETTLED_MS = 250;

/**
 * Which of the elements `find` answers is being read, by its place in that list. `names` says when the list is
 * another one; `line` is a share of the box's height, and never above `least` pixels.
 */
export function useActiveIndex(names: string, find: () => (HTMLElement | null)[], { box, line = LINE, least }: { box?: React.RefObject<HTMLElement | null>; line?: number; least?: () => number } = {}) {
  const [active, setActive] = useState(0);
  // A tapped one keeps the mark while the page travels to it, and until the reader moves the page again.
  const held = useRef<"no" | "travelling" | "arrived">("no");
  const timer = useRef<number | null>(null);
  const finder = useRef(find);
  const floor = useRef(least);
  useEffect(() => { finder.current = find; floor.current = least; });

  const settle = useCallback(() => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { held.current = "arrived"; }, SETTLED_MS);
  }, []);

  useEffect(() => {
    if (!names) return;
    const root = box?.current ?? null;
    const target: HTMLElement | Window = root ?? window;
    let frame: number | null = null;
    const measure = () => {
      frame = null;
      const present = finder.current().flatMap((el, i) => (el ? [{ i, top: el.getBoundingClientRect().top }] : []));
      const page = root ?? document.documentElement;
      const top = root ? root.getBoundingClientRect().top : 0;
      const height = root ? root.clientHeight : window.innerHeight;
      const y = root ? root.scrollTop : window.scrollY;
      const at = sectionAt(present.map((p) => p.top), top + Math.max(height * line, floor.current?.() ?? 0), y > 0 && y + height >= page.scrollHeight - 2);
      if (at >= 0) setActive(present[at].i);
    };
    const onScroll = () => {
      if (held.current === "travelling") { settle(); return; }
      held.current = "no";
      if (frame === null) frame = requestAnimationFrame(measure);
    };
    measure();
    target.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      target.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [names, box, line, settle]);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);

  const pick = useCallback((index: number) => {
    held.current = "travelling";
    setActive(index);
    settle();
  }, [settle]);
  return { active, pick };
}

/** The same for sections with an id. */
export function useActiveSection(ids: readonly string[], box?: React.RefObject<HTMLElement | null>) {
  const { active, pick } = useActiveIndex(ids.join("|"), () => ids.map((id) => document.getElementById(id)), { box });
  return { active: ids[active] ?? ids[0] ?? "", pick: (id: string) => pick(ids.indexOf(id)) };
}
