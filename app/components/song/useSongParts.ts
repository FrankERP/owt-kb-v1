"use client";

// The parts of the words on screen (Verso, Coro, Puente) and the way to each: what the «Letra» tab of the song's menu
// says and opens. The names come from the text; where each one stands, from its heading's `data-part`.
import { useCallback, useMemo } from "react";
import { useActiveIndex } from "@/app/components/ui/useActiveSection";
import type { StripParts } from "@/app/components/ui/SectionStrip";
import { songParts } from "@/app/utils/songParts";
import { useOpenChart, type Chart } from "./useOpenChart";

/** The words a song's page or sheet is showing: its lyric, or its charts and what decides which one is open. */
export interface SongWords {
  /** The lyric in the editor's plain format (`bodyToLyrics`). */
  lyric?: string;
  charts?: readonly Chart[];
  playKey?: string | null;
  songKey?: string | null;
  place?: string | null;
}

const NONE: readonly Chart[] = [];
/** Air between the menu and a heading it went to. */
const AIR = 16;

export function useSongParts(sectionId: string, words: SongWords | undefined, { box, under }: {
  /** The scrolling box the words are in; none for the page's own scroll. */
  box?: React.RefObject<HTMLElement | null>;
  /** How much of the top the menu and what is over it cover. */
  under: () => number;
}): StripParts | undefined {
  const charts = words?.charts ?? NONE;
  const { chart, chordPro } = useOpenChart({ charts, playKey: words?.playKey, songKey: words?.songKey, place: words?.place });
  // A chart in plain text is one block: it has no headings to go to.
  const text = charts.length > 0 ? (chordPro ? chart?.content : "") : words?.lyric;
  const parts = useMemo(() => songParts(text), [text]);
  const headings = useCallback(
    () => Array.from(document.getElementById(sectionId)?.querySelectorAll<HTMLElement>("[data-part]") ?? []).filter((el) => el.textContent?.trim()),
    [sectionId],
  );
  // Higher up than the sections' own line: a part can be two lines long. Never above where a jump leaves a heading,
  // or on a low window (a phone on its side) the part before it would take the mark.
  const { active, pick } = useActiveIndex(parts.map((p) => p.name).join("|"), headings, {
    box,
    line: box ? 0.15 : 0.22,
    least: () => under() + AIR + 1,
  });

  if (parts.length === 0) return undefined;
  return {
    of: sectionId,
    list: parts,
    active: Math.min(active, parts.length - 1),
    onPick: (index) => {
      const heading = headings()[index];
      if (!heading) return;
      pick(index);
      const root = box?.current ?? null;
      const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const from = root ? root.scrollTop - root.getBoundingClientRect().top : window.scrollY;
      const top = Math.max(0, heading.getBoundingClientRect().top + from - under() - AIR);
      (root ?? window).scrollTo?.({ top, behavior: still ? "auto" : "smooth" });
      // The eye lands on a page that just moved: its heading is lit for a moment. Colour only, no movement.
      heading.animate?.([{ color: "rgb(var(--accent-rgb))", offset: 0 }, { color: "rgb(var(--accent-rgb))", offset: 0.6 }, {}], { duration: 1600 });
    },
  };
}
