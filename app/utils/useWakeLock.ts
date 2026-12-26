"use client";

// The screen stays on while a song is being read, as the apps have done since 1.0: a musician reads with
// both hands on the instrument. The browser drops the lock by itself when the tab is hidden, so it is
// asked for again on the way back. A browser without the API (iOS before 16.4) or a phone in low power
// mode refuses, and then the page is simply as it was.

import { useEffect } from "react";

export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let live = true;
    let lock: WakeLockSentinel | null = null;
    const ask = async () => {
      if (!live || document.visibilityState !== "visible" || (lock && !lock.released)) return;
      try {
        const got = await navigator.wakeLock.request("screen");
        if (live) lock = got;
        else await got.release();
      } catch {
        /* refused: nothing to say, the screen dims as it always did */
      }
    };
    void ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", ask);
      lock?.release().catch(() => {});
    };
  }, [active]);
}
