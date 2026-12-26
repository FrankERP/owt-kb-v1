// Atril: the song on a music stand. The maths and the shapes, apart from React so a test can hold them.
//
// Neutral module: no "use client" (ADR-0028).
import { sameKey } from "./transpose";
import { SONG_TEXT_STEPS } from "./songReading";

/** One song of a set, as whoever opens it knows it: enough to say «Sigue: Casa de luz · G». */
export interface SetRunSong {
  id: string;
  slug: string | null;
  title: string;
  /** The key the team plays it in that day; null when the set names none. */
  key: string | null;
}

/** The set a song was opened from, in its order. */
export interface SetRun {
  songs: SetRunSong[];
}

/** Two keys as the same place in a set: both missing, or one key under any of its names. */
function keysAgree(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return sameKey(a, b);
}

/**
 * Where a song stands in the set it was opened from, or -1. By the song AND its key: the same song opened
 * from another service, or from the Biblioteca (no key), is not this set's.
 */
export function placeInRun(
  run: SetRun | null | undefined,
  song: { id?: string | null; slug?: string | null; key?: string | null },
): number {
  if (!run) return -1;
  return run.songs.findIndex(
    (s) => (song.id ? s.id === song.id : !!song.slug && s.slug === song.slug) && keysAgree(s.key, song.key),
  );
}

export function nextInRun(run: SetRun | null | undefined, song: Parameters<typeof placeInRun>[1]): SetRunSong | null {
  const i = placeInRun(run, song);
  return i < 0 ? null : run!.songs[i + 1] ?? null;
}

const RUN_KEY = "owt-set-run";

// Where storage is refused (private mode) the set still holds until the reload.
let memory: string | null = null;
const listeners = new Set<() => void>();

/** The set stays with the tab, so «Sigue» survives a reload of the song's page. */
export function saveRun(run: SetRun): void {
  memory = JSON.stringify(run);
  try {
    sessionStorage.setItem(RUN_KEY, memory);
  } catch {
    /* kept in `memory` */
  }
  listeners.forEach((l) => l());
}

export function subscribeRun(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

/** The set as it is stored: a string, so an unchanged set is the same snapshot to React. */
export function readStoredRun(): string | null {
  try {
    return sessionStorage.getItem(RUN_KEY);
  } catch {
    return memory;
  }
}

export function parseRun(stored: string | null): SetRun | null {
  try {
    const parsed: unknown = JSON.parse(stored ?? "null");
    const songs = (parsed as SetRun | null)?.songs;
    if (!Array.isArray(songs)) return null;
    return { songs: songs.filter((s) => typeof s?.id === "string" && typeof s?.title === "string") };
  } catch {
    return null;
  }
}

// ─── Letter size ─────────────────────────────────────────────────────────────

/** A stand is read from farther than a phone in the hand: the reading steps, then two more. */
export const STAGE_TEXT_STEPS = [...SONG_TEXT_STEPS.slice(1), 2.1, 2.5] as const;
export const STAGE_TEXT_DEFAULT = 1.3;
const STAGE_TEXT_KEY = "owt-stage-text";

export function readStageText(): number {
  try {
    const n = Number(localStorage.getItem(STAGE_TEXT_KEY));
    return (STAGE_TEXT_STEPS as readonly number[]).includes(n) ? n : STAGE_TEXT_DEFAULT;
  } catch {
    return STAGE_TEXT_DEFAULT;
  }
}

export function saveStageText(size: number): void {
  try {
    localStorage.setItem(STAGE_TEXT_KEY, String(size));
  } catch {
    /* kept in the open Atril */
  }
}

export function stepStageText(current: number, by: 1 | -1): number | null {
  const i = (STAGE_TEXT_STEPS as readonly number[]).indexOf(current);
  return STAGE_TEXT_STEPS[(i < 0 ? 0 : i) + by] ?? null;
}

// ─── Pages ───────────────────────────────────────────────────────────────────

/** One line of the song as it was laid out, in the scroller's own coordinates. */
export interface StageLine {
  top: number;
  bottom: number;
  /** «Coro»: never left alone at the foot of a page. */
  heading: boolean;
}

/** Rounding: a line a pixel under the edge was read. */
const SLACK = 2;

/**
 * Where the next page starts: at the first line that did not fit whole, so no line is ever cut in two or
 * skipped. Null when the song's last line is already on screen: the next step is the next song.
 */
export function nextPageTop(lines: readonly StageLine[], scrollTop: number, height: number): number | null {
  const foot = scrollTop + height;
  const cut = lines.findIndex((l) => l.bottom > foot + SLACK);
  if (cut < 0) return null;
  let start = cut;
  while (start > 0 && lines[start - 1].heading && lines[start - 1].top > scrollTop + SLACK) start -= 1;
  // A line taller than the screen has no whole page to start on: move by the screen.
  return lines[start].top <= scrollTop + SLACK ? foot : lines[start].top;
}

/** Where the page before starts; null at the top, where back means the song before. */
export function prevPageTop(lines: readonly StageLine[], scrollTop: number, height: number): number | null {
  if (scrollTop <= SLACK) return null;
  const from = scrollTop - height;
  if (from <= 0) return 0;
  const first = lines.find((l) => l.top >= from - SLACK);
  return first && first.top < scrollTop - SLACK ? first.top : from;
}
