"use client";

// The set a song was opened from, and Atril over it. Apart from `PlayerContext` on purpose: that one is
// sound and every song card listens to it; this one changes when somebody opens a set.
//
// Atril covers the screen, so the browser's Back closes IT and stays on the page: opening pushes one history
// entry for the same address, and closing by any other way takes that entry back out. Done in the calls, not
// in an effect: a push and a `back()` from an effect's cleanup race each other under React's strict mode.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { parseRun, readStoredRun, saveRun, subscribeRun, type SetRun } from "@/app/utils/stage";

interface StageValue {
  /** The set the last song was opened from, or null. */
  run: SetRun | null;
  rememberRun: (run: SetRun) => void;
  /** Atril's own set and where it is; null while closed. */
  stage: { run: SetRun; index: number } | null;
  /** `opener` is what gets the focus back: Safari does not focus a button that is clicked, so it is handed over. */
  openStage: (run: SetRun, index?: number, opener?: HTMLElement | null) => void;
  goToSong: (index: number) => void;
  closeStage: () => void;
  openerRef: React.RefObject<HTMLElement | null>;
}

const NONE: StageValue = {
  run: null,
  rememberRun: () => {},
  stage: null,
  openStage: () => {},
  goToSong: () => {},
  closeStage: () => {},
  openerRef: { current: null },
};

const StageContext = createContext<StageValue>(NONE);

/** Inert outside the provider (the gallery, a test): no «Sigue», and Atril opens nothing. */
export const useStage = () => useContext(StageContext);

/** Marks Atril's own history entry. */
const ENTRY = "owtStage";
const onStageEntry = (): boolean => !!(window.history.state as Record<string, unknown> | null)?.[ENTRY];

/** The part of the Navigation API read here (TypeScript has no types for it, an older browser has none of it). */
type Entries = EventTarget & { currentEntry: { index: number } | null; canGoForward: boolean };
const entries = (): Entries | undefined => (window as unknown as { navigation?: Entries }).navigation;

export function StageProvider({ children }: { children: React.ReactNode }) {
  // The server has no tab to read: it paints without «Sigue», and so does the first client frame.
  const stored = useSyncExternalStore(subscribeRun, readStoredRun, () => null);
  const run = useMemo(() => parseRun(stored), [stored]);
  const [stage, setStage] = useState<StageValue["stage"]>(null);
  const isOpen = useRef(false);
  /** Its entry is on the way out: `back()` was called and has not landed. */
  const stepping = useRef(false);
  const openerRef = useRef<HTMLElement | null>(null);

  const leave = useCallback(() => {
    isOpen.current = false;
    setStage(null);
  }, []);

  const openStage = useCallback((next: SetRun, index = 0, opener: HTMLElement | null = null) => {
    if (next.songs.length === 0) return;
    if (!isOpen.current) {
      isOpen.current = true;
      openerRef.current = opener;
      // Reloaded with Atril open, the page is already on that entry: a second one would take two Backs to close.
      // The router's own state goes with it, or Next reloads the page on the way back.
      if (!onStageEntry() || stepping.current) window.history.pushState({ ...window.history.state, [ENTRY]: true }, "");
    }
    setStage({ run: next, index: Math.min(Math.max(0, index), next.songs.length - 1) });
  }, []);
  const goToSong = useCallback(
    (index: number) => setStage((s) => (s && index >= 0 && index < s.run.songs.length ? { ...s, index } : s)),
    [],
  );
  const closeStage = useCallback(() => {
    if (isOpen.current && onStageEntry()) {
      stepping.current = true;
      window.history.back();
    }
    leave();
  }, [leave]);

  useEffect(() => {
    // Which way the last step went. `popstate` does not say; this event comes just before it.
    let forward = false;
    const onStep = (e: Event) => {
      const from = (e as Event & { from?: { index: number } }).from?.index ?? 0;
      forward = (entries()?.currentEntry?.index ?? 0) > from;
    };
    const onPop = () => {
      stepping.current = false;
      if (isOpen.current && !onStageEntry()) leave();
      // Its entry with Atril closed (a page opened from under it, then Back) is the same page twice: step over it,
      // the way the person was going. Without the API, or with nothing further on, that is back.
      else if (!isOpen.current && onStageEntry()) {
        if (forward && entries()?.canGoForward) window.history.forward();
        else window.history.back();
      }
    };
    const nav = entries();
    nav?.addEventListener("currententrychange", onStep);
    window.addEventListener("popstate", onPop);
    return () => {
      nav?.removeEventListener("currententrychange", onStep);
      window.removeEventListener("popstate", onPop);
    };
  }, [leave]);

  // Another page opened under it (a notification's link): Atril belongs to the one it was opened on.
  const pathname = usePathname();
  const lastPath = useRef(pathname);
  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    if (isOpen.current) leave();
  }, [pathname, leave]);

  const value = useMemo(
    () => ({ run, rememberRun: saveRun, stage, openStage, goToSong, closeStage, openerRef }),
    [run, stage, openStage, goToSong, closeStage],
  );
  return <StageContext.Provider value={value}>{children}</StageContext.Provider>;
}
