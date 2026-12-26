// Neutral module: no "use client", no imports. Chord/key transposition maths and spelling
// shared by ChordChart (client) and any future server-side reader.

/** One name per pitch, for a note with no key to be read in. Inside a key the name comes from the key: see below. */
export const DISPLAY_NOTES = [
  "C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B",
] as const;

export type Note = (typeof DISPLAY_NOTES)[number];

export const NOTE_INDEX: Record<string, number> = {
  C: 0, "B#": 0,
  "C#": 1, Db: 1,
  D: 2,
  "D#": 3, Eb: 3,
  E: 4, Fb: 4,
  F: 5, "E#": 5,
  "F#": 6, Gb: 6,
  G: 7,
  "G#": 8, Ab: 8,
  A: 9,
  "A#": 10, Bb: 10,
  B: 11, Cb: 11,
};

export function rootIndex(key: string): number {
  const m = key.match(/^([A-G][b#]?)/);
  if (!m) return -1;
  return NOTE_INDEX[m[1]] ?? -1;
}

export function noteAt(index: number): Note {
  return DISPLAY_NOTES[((index % 12) + 12) % 12];
}

export function semitonesBetween(fromKey: string, toKey: string): number {
  const from = rootIndex(fromKey);
  const to = rootIndex(toKey);
  if (from < 0 || to < 0) return 0;
  return ((to - from) % 12 + 12) % 12;
}

// ─── Spelling ────────────────────────────────────────────────────────────────
//
// A pitch has two names and only the key says which one is right: the same black key is G♯ in E and
// A♭ in E♭. One fixed name per pitch wrote «Abm» in the middle of a chart in E, and a musician reads
// that as a mistake (ADR-0101). So a moved chord is named by what it DOES in the key that sounds:
//
//   - its root by its degree («the third of E» is a G, so G♯), chromatic degrees as a chart writes
//     them: ♭III, ♭VI and ♭VII as flats of the scale, ♯IV and ♯I as sharps, a diminished chord
//     always as the raised note it leads from (C♯dim on the way to Dm);
//   - its bass by the chord above it: the third of A is C♯ in every key, so A/C♯ even in F.
//
// Not two tables, «sharp keys» and «flat keys»: a table gives C♯/F for the first inversion of the V
// in F♯, and A/D♭ for the one that leads to the vi in F.
//
// A chart that is not moved keeps every letter its author typed.

/** The name each key goes by, by pitch: the one with fewer accidentals. The two six-accidental ties
 *  keep the names the app has always used, F♯ and E♭m. */
const MAJOR_KEYS = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"] as const;
const MINOR_KEYS = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"] as const;

const LETTERS = "CDEFGAB";
const LETTER_PITCH = [0, 2, 4, 5, 7, 9, 11];
/** Semitones above the tonic → letters above it, for a chord's root. */
const DEGREE = [0, 0, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6];
/** The same for a diminished chord: a leading note, so the raised degree and never the lowered one. */
const DIMINISHED_DEGREE = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const DIATONIC = new Set([0, 2, 4, 5, 7, 9, 11]);

const TOKEN_RE = /^([A-G][b#]?)(.*)$/;
const MINOR_RE = /^m(?!aj)/;
const DIMINISHED_RE = /^(?:dim|°|º|ø|o(?:7|$)|m7?\(?(?:b5|-5))/;

const mod12 = (n: number) => ((n % 12) + 12) % 12;

/** The pitch written with this letter, or null when it would take a double accidental. */
function named(letter: number, pitch: number): string | null {
  const l = ((letter % 7) + 7) % 7;
  const off = mod12(pitch - LETTER_PITCH[l] + 6) - 6;
  if (off < -1 || off > 1) return null;
  return LETTERS[l] + (off < 0 ? "b" : off > 0 ? "#" : "");
}

/** Where the key's major scale starts: its own tonic, or the relative major's for a minor key. */
function scaleOf(key: string): { letter: number; pitch: number } | null {
  const pitch = rootIndex(key);
  if (pitch < 0) return null;
  const minor = MINOR_RE.test(key.slice(key.match(/^[A-G][b#]?/)![0].length));
  const letter = LETTERS.indexOf(key[0]);
  return minor ? { letter: letter + 2, pitch: mod12(pitch + 3) } : { letter, pitch };
}

/** A root, or a bass that is not a note of its chord, named by its degree in the key. */
function namedInKey(pitch: number, scale: { letter: number; pitch: number }, diminished = false): string {
  const interval = mod12(pitch - scale.pitch);
  const name = named(scale.letter + (diminished ? DIMINISHED_DEGREE : DEGREE)[interval], pitch);
  // Outside the scale a white key keeps its plain name: «E» over a chart in D♭, never «F♭».
  if (!name || (!DIATONIC.has(interval) && /^(?:[CF]b|[EB]#)$/.test(name))) return noteAt(pitch);
  return name;
}

/** The bass of a slash chord: a note of the chord is spelled from its root, anything else from the key. */
function namedBass(pitch: number, root: string, quality: string, scale: { letter: number; pitch: number }): string {
  const minor = MINOR_RE.test(quality) || DIMINISHED_RE.test(quality);
  const interval = mod12(pitch - rootIndex(root));
  const letters = interval === (minor ? 3 : 4) ? 2 : interval === 7 ? 4 : interval === 10 || interval === 11 ? 6 : null;
  return letters === null
    ? namedInKey(pitch, scale)
    : named(LETTERS.indexOf(root[0]) + letters, pitch) ?? noteAt(pitch);
}

/** The root a key goes by at this pitch: «Db» for a major song, «C#» for a minor one. */
export function keyRootAt(index: number, minor = false): string {
  return (minor ? MINOR_KEYS : MAJOR_KEYS)[mod12(index)];
}

export function isMinorKey(key: string): boolean {
  const m = key.match(TOKEN_RE);
  return !!m && MINOR_RE.test(m[2]);
}

/** One key under two names: «C#» and «Db» are, «A» and «Am» are not. A word that is no key compares as written. */
export function sameKey(a: string, b: string): boolean {
  const [x, y] = [a.trim(), b.trim()];
  const [i, j] = [rootIndex(x), rootIndex(y)];
  if (i < 0 || j < 0) return x === y;
  return i === j && x.replace(TOKEN_RE, "$2") === y.replace(TOKEN_RE, "$2");
}

export function transposeKey(key: string, semitones: number): string {
  // At rest the key keeps the spelling the song was written in.
  if (mod12(semitones) === 0) return key;
  const m = key.match(TOKEN_RE);
  if (!m) return key;
  const [, root, quality] = m;
  const idx = NOTE_INDEX[root];
  if (idx === undefined) return key;
  return keyRootAt(idx + semitones, MINOR_RE.test(quality)) + quality;
}

/**
 * A chord moved by `semitones` and written as the key that then sounds writes it (`soundingKey`,
 * what `transposeKey` answered for the chart). With no key to go by, each pitch takes its one name
 * from `DISPLAY_NOTES`.
 */
export function transposeChord(chord: string, semitones: number, soundingKey?: string | null): string {
  if (mod12(semitones) === 0) return chord;
  const scale = soundingKey ? scaleOf(soundingKey) : null;
  let above: { root: string; quality: string } | null = null;
  // Each side of a slash chord moves on its own («G/B» → «A/C#»), so the bass goes with the root.
  return chord
    .split("/")
    .map((part, i) => {
      const m = part.match(TOKEN_RE);
      const idx = m ? NOTE_INDEX[m[1]] : undefined;
      if (!m || idx === undefined) return part;
      const pitch = mod12(idx + semitones);
      const name = !scale
        ? noteAt(pitch)
        : above
          ? namedBass(pitch, above.root, above.quality, scale)
          : namedInKey(pitch, scale, DIMINISHED_RE.test(m[2]));
      if (i === 0) above = { root: name, quality: m[2] };
      return name + m[2];
    })
    .join("/");
}

// Open-chord-friendly keys (CAGED): C, A, G, E, D.
const OPEN_KEY_IDX = [0, 9, 7, 4, 2];

// Smallest capo position that lets you play the sounding key with open shapes.
export function capoSuggestion(soundingIdx: number): { fret: number; shapeKey: Note } | null {
  if (soundingIdx < 0) return null;
  for (let fret = 0; fret <= 11; fret++) {
    const shapeIdx = ((soundingIdx - fret) % 12 + 12) % 12;
    if (OPEN_KEY_IDX.includes(shapeIdx)) return { fret, shapeKey: DISPLAY_NOTES[shapeIdx] };
  }
  return null;
}

export const CHORD_RE = /\[[^\]]+\]/;

export function isChordPro(content: string): boolean {
  return CHORD_RE.test(content);
}
