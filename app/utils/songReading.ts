// How this device reads a song: the size of its lyrics and chords, and whether the chords show.
// Kept on the device (localStorage), shared by the song sheet and the song page.
//
// The size is the CSS variable `--song-text` on <html>, not a prop: `SONG_READING_SCRIPT` sets it
// before the first paint, so a member who reads at 1.5 never sees the page land at 1 and jump when
// React wakes up. Same for hidden chords, through `data-song-chords` and one rule in `brand.css`.
// It multiplies the system's (or «Tamaño de texto»'s) own scale; it does not replace it.
//
// Neutral module: the client layout, a Server Component, reads the script from here (ADR-0028).
// The React side is `useSongReading.ts`.

/** The steps the three platforms share. */
export const SONG_TEXT_STEPS = [0.9, 1, 1.15, 1.3, 1.5, 1.75] as const;
export const SONG_TEXT_DEFAULT = 1;
export const SONG_TEXT_VAR = "--song-text";
export const SONG_CHORDS_ATTR = "data-song-chords";
const SIZE_KEY = "owt-song-text";
const CHORDS_KEY = "owt-song-chords";

// Whole class strings, so Tailwind's scan finds them.
/** Lyrics in the sheet; the song page writes the same size in its wrapper (`lyricMarkers.test.tsx`). */
export const SONG_LYRIC_TEXT = "text-[length:calc(17px*var(--song-text,1))]";
/** A ChordPro chart, chords and lyrics alike: 16 px at rest, on a phone too (it was 14). */
export const SONG_CHART_TEXT = "text-[length:calc(16px*var(--song-text,1))]";
/** A plain-text chart lines its chords up by COLUMN, so it starts at 14 px: at 16 a phone fits 29
 *  characters and nearly every line wraps, which breaks the alignment it exists for. */
export const SONG_PLAIN_CHART_TEXT = "text-[length:calc(14px*var(--song-text,1))]";

/** A stored size, or the default for anything that is not one of the steps. */
export function parseSongText(raw: string | null | undefined): number {
  const n = Number(raw);
  return raw && (SONG_TEXT_STEPS as readonly number[]).includes(n) ? n : SONG_TEXT_DEFAULT;
}

/** One step bigger (+1) or smaller (-1); null at the end of the scale. */
export function stepSongText(current: number, by: 1 | -1): number | null {
  const i = (SONG_TEXT_STEPS as readonly number[]).indexOf(current);
  return SONG_TEXT_STEPS[(i < 0 ? 1 : i) + by] ?? null;
}

export const SONG_READING_SCRIPT = `try{var d=document.documentElement,s=localStorage.getItem("${SIZE_KEY}");if(${JSON.stringify(
  SONG_TEXT_STEPS.map(String),
)}.indexOf(s)>=0)d.style.setProperty("${SONG_TEXT_VAR}",s);if(localStorage.getItem("${CHORDS_KEY}")==="0")d.setAttribute("${SONG_CHORDS_ATTR}","off")}catch(e){}`;

// Where storage is refused (private mode, a full disk) the choice still holds until the tab closes.
const memory = new Map<string, string>();
const listeners = new Set<() => void>();

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}

function write(key: string, value: string): void {
  memory.set(key, value);
  try {
    localStorage.setItem(key, value);
  } catch {
    /* kept in `memory` */
  }
  applySongReading();
  listeners.forEach((l) => l());
}

export const readSongText = (): number => parseSongText(read(SIZE_KEY));
export const readSongChords = (): boolean => read(CHORDS_KEY) !== "0";
export const saveSongText = (size: number): void => write(SIZE_KEY, String(size));
export const saveSongChords = (show: boolean): void => write(CHORDS_KEY, show ? "1" : "0");

/** Puts the stored choices on <html>; what the script did before paint, for every change after it. */
export function applySongReading(): void {
  const root = document.documentElement;
  root.style.setProperty(SONG_TEXT_VAR, String(readSongText()));
  if (readSongChords()) root.removeAttribute(SONG_CHORDS_ATTR);
  else root.setAttribute(SONG_CHORDS_ATTR, "off");
}

/** Both surfaces hear a change, and so does another tab. */
export function subscribeSongReading(onChange: () => void): () => void {
  const onStorage = () => {
    applySongReading();
    onChange();
  };
  listeners.add(onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}
