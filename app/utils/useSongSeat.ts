"use client";

// One seat for a song's key: how far its opening chart is moved, and which of its charts is on screen. With a
// `place` it is the shared pick (`songKeys.ts`), so the page, the sheet and Atril agree; without one (the
// admin's preview, the gallery) it is this component's own.
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { readPicked, savePicked, subscribePicked, type PickedKey } from "./songKeys";
import { rootIndex, semitonesBetween, transposeKey } from "./transpose";

export interface SongSeatState {
  /** The key the offset is counted from: the opening chart's, or the song's own. */
  nativeKey: string | null;
  /** 0..11, whatever a caller hands in. */
  semitones: number;
  setSemitones: (n: number) => void;
  /** nativeKey shifted by `semitones`; null when nativeKey is null. */
  soundingKey: string | null;
  /** The chart on screen; null for the one the song opens on. */
  chart: number | null;
  /** Another version of the chart, in the key it is written in. */
  openChart: (index: number, semitones: number) => void;
}

const wrap = (n: number) => ((n % 12) + 12) % 12;

export function usePicked(place: string | null): PickedKey | null {
  return useSyncExternalStore(subscribePicked, () => readPicked(place), () => null);
}

export function useSongSeat({
  nativeKey,
  initialSemitones = 0,
  place = null,
}: {
  nativeKey: string | null;
  initialSemitones?: number;
  place?: string | null;
}): SongSeatState {
  const [own, setOwn] = useState<{ chart: number | null; semitones: number }>({ chart: null, semitones: wrap(initialSemitones) });
  // A key the maths cannot read has nothing to share: the seat stays this component's own.
  const shared = nativeKey && rootIndex(nativeKey) >= 0 ? place : null;
  const pick = usePicked(shared);
  const chart = shared ? pick?.chart ?? null : own.chart;
  const semitones = pick && nativeKey ? semitonesBetween(nativeKey, pick.key) : shared ? wrap(initialSemitones) : own.semitones;

  const put = useCallback(
    (nextChart: number | null, n: number) => {
      if (shared && nativeKey) savePicked(shared, { chart: nextChart, key: transposeKey(nativeKey, wrap(n)) });
      else setOwn({ chart: nextChart, semitones: wrap(n) });
    },
    [nativeKey, shared],
  );
  return useMemo(
    () => ({
      nativeKey,
      semitones,
      setSemitones: (n: number) => put(chart, n),
      soundingKey: nativeKey ? transposeKey(nativeKey, semitones) : null,
      chart,
      openChart: put,
    }),
    [chart, nativeKey, put, semitones],
  );
}
