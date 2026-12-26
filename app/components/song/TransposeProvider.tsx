"use client";

// One transposition seat per song page (R4, ruling 2). The hero owns the key
// PICKER; `ChordChart` only steps the same value by half tones. Both read this
// context, so the chart can never disagree with the key shown above it.
//
// `ChordChart` uses `useTransposeOptional`, not a required hook: the component is
// also rendered without a provider (the sheet from the library, the admin preview),
// and there it takes a seat of its own (`useSongSeat`).

import { createContext, useContext } from "react";
import { useSongSeat, type SongSeatState } from "@/app/utils/useSongSeat";

export type TransposeState = SongSeatState;

export const TransposeContext = createContext<TransposeState | null>(null);

export function TransposeProvider({
  nativeKey,
  initialSemitones = 0,
  place = null,
  children,
}: {
  /** The song's own key as written on the document (`post.key`), or null. */
  nativeKey: string | null;
  /** Where the seat starts: a song opened from a service starts in the service's key (`songSeat`). */
  initialSemitones?: number;
  /** Shares the key with Atril and the song's other surface (`keyPlace`); without it the seat is the provider's own. */
  place?: string | null;
  children: React.ReactNode;
}) {
  const seat = useSongSeat({ nativeKey, initialSemitones, place });
  return <TransposeContext.Provider value={seat}>{children}</TransposeContext.Provider>;
}

/** null when rendered outside a provider — `ChordChart` uses this to fall back to its own seat. */
export function useTransposeOptional(): TransposeState | null {
  return useContext(TransposeContext);
}
