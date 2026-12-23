"use client";

// The React side of `songReading.ts`. `useSyncExternalStore` with the defaults as the server
// snapshot: hydration matches the server's markup, and the first paint is already right because the
// size and the hidden chords are on <html> before it.
import { useSyncExternalStore } from "react";
import { SONG_TEXT_DEFAULT, readSongChords, readSongText, subscribeSongReading } from "./songReading";

export function useSongText(): number {
  return useSyncExternalStore(subscribeSongReading, readSongText, () => SONG_TEXT_DEFAULT);
}

export function useSongChords(): boolean {
  return useSyncExternalStore(subscribeSongReading, readSongChords, () => true);
}
