// The chart and the key a person left a song in, shared by its page, its sheet and Atril: a key moved in one
// is the key of the other two. The iPhone's `SongKeyMemory`, with the same place for each pick: the song AND
// the key it was opened to be played in, so the same song in another service, or from the Biblioteca, opens in
// its own key and never in what was picked for this one.
//
// In memory, not on the device: a key moved on a Sunday is not the song's key next month.
//
// Neutral module (ADR-0028); the React side is `useSongSeat.ts`.
import { openingChart } from "./songOpening";
import { isChordPro, rootIndex, semitonesBetween, transposeKey } from "./transpose";

export interface PickedKey {
  /** Which of the song's charts, by its place in the song; null for the one it opens on. */
  chart: number | null;
  /** The key that sounds. */
  key: string;
}

const picked = new Map<string, PickedKey>();
const listeners = new Set<() => void>();

/** Where a song's pick is filed. By pitch: «C#» and «Db» are one place. */
export function keyPlace(songId: string, playKey: string | null | undefined): string {
  const root = playKey ? rootIndex(playKey) : -1;
  return `${songId}|${root >= 0 ? root : playKey ?? ""}`;
}

export const readPicked = (place: string | null): PickedKey | null => (place && picked.get(place)) || null;

export function savePicked(place: string, pick: PickedKey): void {
  picked.set(place, pick);
  listeners.forEach((l) => l());
}

export function subscribePicked(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

/** For the tests: a new visit to the app. */
export function forgetPicked(): void {
  picked.clear();
  listeners.forEach((l) => l());
}

/** The key a song sounds in as Atril opens it: its chart's, moved or as written, or the set's when it has only words. */
export function soundingKeyOf(
  song: { chords?: readonly { key?: string | null; content: string }[] | null; key?: string | null },
  playKey: string | null | undefined,
  pick: PickedKey | null,
): string | null {
  const charts = song.chords ?? [];
  const opening = openingChart(charts, playKey, song.key);
  const chart = charts[pick?.chart ?? opening.index] ?? charts[opening.index];
  if (!chart) return pick?.key || playKey || song.key || null;
  const written = chart.key || song.key || "";
  // A chart in plain text cannot be moved: what is on the stand is what sounds.
  if (!isChordPro(chart.content) || rootIndex(written) < 0) return written || null;
  const semitones = pick
    ? semitonesBetween(written, pick.key)
    : chart === charts[opening.index] ? opening.semitones : 0;
  return transposeKey(written, semitones);
}
