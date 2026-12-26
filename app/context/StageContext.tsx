"use client";

// The set a song was opened from, and Atril over it. Apart from `PlayerContext` on purpose: that one is
// sound and every song card listens to it; this one changes when somebody opens a set.

import { createContext, useCallback, useContext, useMemo, useState, useSyncExternalStore } from "react";
import { parseRun, readStoredRun, saveRun, subscribeRun, type SetRun } from "@/app/utils/stage";

interface StageValue {
  /** The set the last song was opened from, or null. */
  run: SetRun | null;
  rememberRun: (run: SetRun) => void;
  /** Atril's own set and where it is; null while closed. */
  stage: { run: SetRun; index: number } | null;
  openStage: (run: SetRun, index?: number) => void;
  goToSong: (index: number) => void;
  closeStage: () => void;
}

const NONE: StageValue = {
  run: null,
  rememberRun: () => {},
  stage: null,
  openStage: () => {},
  goToSong: () => {},
  closeStage: () => {},
};

const StageContext = createContext<StageValue>(NONE);

/** Inert outside the provider (the gallery, a test): no «Sigue», and Atril opens nothing. */
export const useStage = () => useContext(StageContext);

export function StageProvider({ children }: { children: React.ReactNode }) {
  // The server has no tab to read: it paints without «Sigue», and so does the first client frame.
  const stored = useSyncExternalStore(subscribeRun, readStoredRun, () => null);
  const run = useMemo(() => parseRun(stored), [stored]);
  const [stage, setStage] = useState<StageValue["stage"]>(null);

  const openStage = useCallback((next: SetRun, index = 0) => {
    if (next.songs.length > 0) setStage({ run: next, index: Math.min(Math.max(0, index), next.songs.length - 1) });
  }, []);
  const goToSong = useCallback(
    (index: number) => setStage((s) => (s && index >= 0 && index < s.run.songs.length ? { ...s, index } : s)),
    [],
  );
  const closeStage = useCallback(() => setStage(null), []);

  const value = useMemo(
    () => ({ run, rememberRun: saveRun, stage, openStage, goToSong, closeStage }),
    [run, stage, openStage, goToSong, closeStage],
  );
  return <StageContext.Provider value={value}>{children}</StageContext.Provider>;
}
