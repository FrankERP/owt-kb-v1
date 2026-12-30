"use client";

// A song's page inside the set it was opened from (ADR-0112): the provider goes around all of it, because the arrows stand
// in the top bar (`NavbarSongSteps`), and `SongTurnPages` around what moves.
//
// The next song takes this one's place in the history (`replace`), where «Sigue» adds to it: whoever passes four songs
// with a finger goes back to the service with one Back, not through the four.

import { createContext, useContext, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useStage } from "@/app/context/StageContext";
import { arrived, arrivingAt, setArriving } from "@/app/utils/arrivingSong";
import { songPageHref } from "@/app/utils/songOpening";
import type { PlacedSong } from "@/app/utils/stage";
import SetStepper, { saidStep } from "./SetStepper";
import SongPageAhead from "./SongPageAhead";
import { useSongTurn, type SongTurn } from "./useSongTurn";

/** Whether an arrow is what is focused: Safari does not focus a button that is clicked, and then there is none to keep. */
const hasFocus = () => !!document.activeElement?.hasAttribute("data-step");

const SongTurnContext = createContext<SongTurn | null>(null);

export function SongTurnProvider({ song, loading = false, children }: {
  song: PlacedSong;
  /** The page is still on its way: it hands the arrival on to the one that comes after. */
  loading?: boolean;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const { run } = useStage();
  const [leaving, startLeaving] = useTransition();
  const [said, setSaid] = useState("");
  const total = run?.songs.length ?? 0;

  const turn = useSongTurn(
    song,
    (next, by) => {
      if (!next.song.slug) return;
      setArriving({ ...next, arrow: by === "arrow" && hasFocus() ? (next.at > (song.at ?? 0) ? 1 : -1) : null });
      const href = songPageHref(next.song.slug, next.song.key, next.at);
      startLeaving(() => router.replace(href));
      return true;
    },
    (next) => { if (next.song.slug) router.prefetch(songPageHref(next.song.slug, next.song.key, next.at)); },
  );

  // The router keeps this page for the same song later in the set, and a change that was called off leaves it here: either
  // way the pages go back to their place once the router is done.
  const { rest } = turn;
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !leaving) rest();
    was.current = leaving;
  }, [leaving, rest]);

  const { slug, at } = song;
  useEffect(() => {
    const here = arrivingAt(slug, at);
    if (!here) return;
    if (here.arrow) {
      // Two are drawn, the phone's and the desktop's: the one on screen.
      const arrows = document.querySelectorAll<HTMLElement>(`[data-step="${here.arrow}"]`);
      if (document.activeElement === document.body) Array.from(arrows).find((el) => el.offsetParent)?.focus({ preventScroll: true });
    }
    if (loading) return;
    // A live region says what changes in it, not what it was born with.
    const timer = window.setTimeout(() => {
      arrived();
      setSaid(saidStep(here, total));
    }, 100);
    return () => window.clearTimeout(timer);
  }, [slug, at, loading, total]);

  return (
    <SongTurnContext.Provider value={turn}>
      {children}
      <span className="sr-only" aria-live="polite">{said}</span>
    </SongTurnContext.Provider>
  );
}

/** What follows the finger, and the page that comes in beside it. */
export function SongTurnPages({ children }: { children: React.ReactNode }) {
  const turn = useContext(SongTurnContext);
  if (!turn) return <>{children}</>;
  const { steps, coming, hostRef, frontRef, comingRef } = turn;
  return (
    <div ref={hostRef} className={`overflow-x-clip ${steps ? "touch-pan-y touch-pinch-zoom" : ""}`}>
      <div ref={frontRef}>{children}</div>
      {coming && (
        // The whole window under the bars, wherever the other page had been scrolled to: a song starts at its top.
        <div
          key={coming.at}
          ref={comingRef}
          data-coming=""
          aria-hidden="true"
          inert
          className="pointer-events-none fixed inset-0 z-30 overflow-hidden bg-surface-base pt-[calc(5rem+env(safe-area-inset-top)+var(--impersonation-offset))] lg:pt-[calc(4rem+env(safe-area-inset-top)+var(--impersonation-offset))]"
        >
          <SongPageAhead title={coming.song.title} songKey={coming.song.key} />
        </div>
      )}
    </div>
  );
}

/** «‹ 2 de 5 ›» in the top bar, in the place of what the bar says there (`children`) when the song is in no set. */
export function NavbarSongSteps({ className, children }: { className?: string; children: React.ReactNode }) {
  const turn = useContext(SongTurnContext);
  if (!turn?.steps) return <>{children}</>;
  return <SetStepper steps={turn.steps} onStep={turn.go} className={`pointer-events-auto ${className ?? ""}`} />;
}
