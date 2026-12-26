"use client";

// Whether something read at `at` is now older than `maxAge`. A tab left in the background has its timers held
// back, so the clock is looked at again when it returns. `null`: nothing read yet, so nothing expired.

import { useEffect, useState, useSyncExternalStore } from "react";

export function useExpired(at: number | null, maxAge: number): boolean {
  const [expired, setExpired] = useState<number | null>(null);
  useEffect(() => {
    if (at === null) return;
    const check = () => { if (Date.now() - at >= maxAge) setExpired(at); };
    const timer = setTimeout(check, Math.max(0, at + maxAge - Date.now()));
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [at, maxAge]);
  return at !== null && expired === at;
}

function subscribe(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

/** Whether the tab is the one being looked at. */
export function useTabVisible(): boolean {
  return useSyncExternalStore(subscribe, () => !document.hidden, () => true);
}
