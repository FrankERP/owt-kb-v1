"use client";

import { useState, useEffect, useRef } from "react";
import Presence from "./ui/Presence";
import SectionStrip, { type StripSection } from "./ui/SectionStrip";
import { useActiveSection } from "./ui/useActiveSection";
import { useSongParts, type SongWords } from "./song/useSongParts";
import PracticeCluster, { type PracticeInfo } from "./song/PracticeCluster";

export type { PracticeInfo };

/** Where the bar's lower edge stands once it is stuck. */
const stuckBottom = (bar: HTMLElement | null) => (bar ? (parseFloat(getComputedStyle(bar).top) || 0) + bar.getBoundingClientRect().height : 0);

export default function SectionNav({ sections, practice, words }: {
  sections: StripSection[];
  practice?: PracticeInfo;
  /** What «Letra» holds, for the jumps to its parts. */
  words?: SongWords;
}) {
  const { active, pick } = useActiveSection(sections.map((s) => s.id));
  // The bar picks up the hero's practice controls exactly when the hero stops
  // carrying them (R4, ruling 1) — one observer on `#song-hero`, threshold 0.
  const [heroGone, setHeroGone] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const parts = useSongParts("letra", words, { under: () => stuckBottom(barRef.current) });
  /** The tab with the list is a button, so it has no `#letra` of its own to follow. */
  const go = (id: string) => {
    pick(id);
    if (id !== parts?.of) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(id)?.scrollIntoView?.({ behavior: still ? "auto" : "smooth", block: "start" });
  };

  useEffect(() => {
    const hero = document.getElementById("song-hero");
    if (!hero) return;
    // The hand-off happens when the hero passes under the CHROME, not under the
    // viewport's top edge: the navbar and this sticky bar cover that edge, so
    // without the inset the hero's controls are already hidden behind them while
    // the observer still reports it visible and the bar still shows nothing.
    //
    // The inset is the bar's STUCK position — its `top` (which resolves the
    // navbar's height plus the safe-area inset) plus its own height — never its
    // rect's `bottom` at mount. At mount the page is at scrollY 0 and the bar is
    // still in flow BELOW the hero, so that bottom is most of the hero's height:
    // the root would shrink past the hero entirely and `heroGone` would latch
    // true from load, showing the cluster over a hero that is still on screen.
    const barBottom = stuckBottom(barRef.current);
    const obs = new IntersectionObserver(
      ([entry]) => setHeroGone(!entry.isIntersecting),
      { threshold: 0, rootMargin: `-${Math.round(barBottom)}px 0px 0px 0px` }
    );
    obs.observe(hero);
    return () => obs.disconnect();
  }, []);

  return (
    <div ref={barRef} className="sticky top-[calc(5rem+env(safe-area-inset-top)+var(--impersonation-offset))] lg:top-[calc(4rem+env(safe-area-inset-top)+var(--impersonation-offset))] z-40 bg-surface-base/90 backdrop-blur-sm border-b border-edge-accent-subtle">
      <div className="max-w-7xl mx-auto px-6 flex items-center">
        <SectionStrip sections={sections} active={active} onPick={go} name="section-nav" links parts={parts} />
        {/* Always rendered, so the bar's height never changes when the cluster
            fades in — motion must not shift the layout under a reader's thumb. */}
        <div className="ml-auto flex shrink-0 items-center gap-2 pl-3 min-h-[44px]">
          <Presence show={heroGone && !!practice} variant="fade" as="div" className="flex items-center gap-2">
            {practice && <PracticeCluster {...practice} />}
          </Presence>
        </div>
      </div>
    </div>
  );
}
