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

/** A song as a page or the sheet shows it, and its place in the set it was opened from. */
export interface PlacedSong {
  id?: string | null;
  slug?: string | null;
  key?: string | null;
  /** 0-based; absent when it was not opened from a set. */
  at?: number | null;
}

/**
 * Where a song stands in the set it was opened from, or -1. The way in says it (`at`): a song repeated in a
 * set has two places, and one opened from the Biblioteca has none, even when neither carries a key. The song
 * and its key only check that the set kept by the tab is still that one.
 */
export function placeInRun(run: SetRun | null | undefined, { at, id, slug, key }: PlacedSong): number {
  if (!run || at == null) return -1;
  const there = run.songs[at];
  if (!there) return -1;
  const same = id ? there.id === id : !!slug && there.slug === slug;
  return same && keysAgree(there.key, key) ? at : -1;
}

export function nextInRun(run: SetRun | null | undefined, song: PlacedSong): SetRunSong | null {
  const i = placeInRun(run, song);
  return i < 0 ? null : run!.songs[i + 1] ?? null;
}

/** One of the songs beside the one on screen, and its place, which is what opens it. */
export interface BesideSong {
  song: SetRunSong;
  at: number;
}

/** Where a song stands in its set and what is at its sides: what «‹ 2 de 5 ›» says and a swipe goes to (ADR-0113). */
export interface SetSteps {
  /** 0-based. */
  index: number;
  total: number;
  before: BesideSong | null;
  after: BesideSong | null;
}

/** Null for a song that was not opened from a set, and for a set of one. */
export function stepsInRun(run: SetRun | null | undefined, song: PlacedSong): SetSteps | null {
  const index = placeInRun(run, song);
  const songs = run?.songs ?? [];
  if (index < 0 || songs.length < 2) return null;
  const beside = (at: number): BesideSong | null => (songs[at] ? { song: songs[at], at } : null);
  return { index, total: songs.length, before: beside(index - 1), after: beside(index + 1) };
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
const STAGE_TEXT_KEY = "owt-stage-text";

/** Where nobody has chosen: a tablet on a stand is read from farther than a phone. */
export const stageTextDefault = (windowWidth: number): number => (windowWidth >= 600 ? 1.75 : 1.3);

export function readStageText(): number {
  const unset = stageTextDefault(window.innerWidth);
  try {
    const n = Number(localStorage.getItem(STAGE_TEXT_KEY));
    return (STAGE_TEXT_STEPS as readonly number[]).includes(n) ? n : unset;
  } catch {
    return unset;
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

// ─── The first times ─────────────────────────────────────────────────────────

/** How many times this device is told where to tap. */
const STAGE_HINTS = 2;
const STAGE_HINT_KEY = "owt-stage-hints";

const hintsShown = (): number => {
  try {
    return Number(localStorage.getItem(STAGE_HINT_KEY)) || 0;
  } catch {
    // Where nothing is remembered it would be told every time.
    return STAGE_HINTS;
  }
};

export const readStageHint = (): boolean => hintsShown() < STAGE_HINTS;

export function countStageHint(): void {
  try {
    localStorage.setItem(STAGE_HINT_KEY, String(hintsShown() + 1));
  } catch {
    /* nothing to count with */
  }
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

/** Where the song's last page starts, walking it as the pedal does: going back to a song lands there. */
export function lastPageTop(lines: readonly StageLine[], height: number): number {
  let top = 0;
  // Each step moves down, and never by more than it can be walked: one page per line, or per screen of a tall one.
  for (let next = nextPageTop(lines, top, height); next !== null && next > top; next = nextPageTop(lines, top, height)) top = next;
  return top;
}

/** The first whole line on screen: what stays put when the letters change size or the screen turns. 0 is the top. */
export function topLineAt(lines: readonly StageLine[], scrollTop: number): number {
  if (scrollTop <= SLACK) return 0;
  const i = lines.findIndex((l) => l.top >= scrollTop - SLACK);
  return i < 0 ? Math.max(0, lines.length - 1) : i;
}
