// How a musical key is SHOWN. Neutral module — no "use client" — so
// Server Components (the song page's history) and client rows share it.
//
// The catalogue stores keys as typed in Studio: "Bb", "F#m", "Db". That spelling
// is the identity (the transposer's tables, the library's key filter and the
// setlist's `play_key` all compare on it) and is NOT touched here. What a musician
// reads is "B♭" and "F♯": `LibraryRow` used to force `uppercase` on the chip and
// showed "BB" and "GB", which is a different note. One formatter for every place
// a key is displayed — the library chip, the setlist row, the song sheet, the
// hero badge, the rehearsal mixes and the play history — so the same key can
// never be spelled two ways on one screen (Frank, 2026-10-22: «Prefiero B♭»).
//
// The root is upper-cased (the chip no longer does it) and the accidental right
// after it becomes a symbol; a suffix ("m", "maj7") is left as written. A slash
// key ("Gb/Bb") is two roots and both are spelled the same way. Anything that is
// not a key ("—", "Modal", "") is returned untouched, apart from trimming.

//
// A key is also shown by the name it goes by, whatever spelling was stored (2026-12-26, ADR-0101's own
// table): «C#» reads «D♭», «Abm» reads «G♯m», «Gb» reads «F♯». The transposer already named them so, and a
// service stored as «C#» read one way on its row and another over its chart. A CHORD keeps its author's
// spelling (`formatChord`): what it is called depends on the chart around it.

import { isMinorKey, keyRootAt, plainKey, rootIndex } from "./transpose";

const SYMBOL: Record<string, string> = { b: "♭", "#": "♯" };
const KEY_RE = /^([A-Ga-g])([b#])?(.*)$/;

function formatRoot(part: string): string {
  const m = KEY_RE.exec(part);
  if (!m) return part;
  const [, root, accidental, rest] = m;
  return `${root.toUpperCase()}${accidental ? SYMBOL[accidental] : ""}${rest}`;
}

/** A plain major or minor key by the name it goes by; a slash or a longer suffix is not renamed. */
function byItsName(key: string): string {
  if (!/^[A-Ga-g][b#]?m?$/.test(key)) return key;
  const upper = key[0].toUpperCase() + key.slice(1);
  const minor = isMinorKey(upper);
  return keyRootAt(rootIndex(upper), minor) + (minor ? "m" : "");
}

export function formatKey(key: string | null | undefined): string {
  if (!key) return "";
  return byItsName(plainKey(key.trim())).split("/").map(formatRoot).join("/");
}

const NOTE: Record<string, string> = { C: "do", D: "re", E: "mi", F: "fa", G: "sol", A: "la", B: "si" };

/** A key for a screen reader, under the name it is shown by: «si bemol», «fa sostenido menor». A lone «G» is read as a
 *  letter, and «♭» as nothing. What is not a plain key is left as it is shown. */
export function spokenKey(key: string | null | undefined): string {
  return formatKey(key)
    .split("/")
    .map((part) => {
      const m = /^([A-G])([♭♯])?(m)?$/.exec(part);
      if (!m) return part;
      return [NOTE[m[1]], m[2] && (m[2] === "♭" ? "bemol" : "sostenido"), m[3] && "menor"].filter(Boolean).join(" ");
    })
    .join(" sobre ");
}

/**
 * A CHORD as a musician reads it: «C#m7b5» is «C♯m7♭5», «Bb/D» is «B♭/D». Its root and its bass like a
 * key's, and an accidental before a number («b5», «#11») too: that one alters a note, and any other «b»
 * or «#» in what an author typed is left alone. For the screen only; the chart keeps what was typed.
 */
export function formatChord(chord: string): string {
  // «[G Bb]» is two chords over one word.
  if (/\s/.test(chord)) return chord.split(/(\s+)/).map((p) => (/\s/.test(p) ? p : formatChord(p))).join("");
  return plainKey(chord)
    .split("/")
    .map((part) => {
      const m = /^([A-G])([b#])?(.*)$/.exec(part);
      if (!m) return part;
      const [, root, accidental, rest] = m;
      return `${root}${accidental ? SYMBOL[accidental] : ""}${rest.replace(/[b#](?=\d)/g, (a) => SYMBOL[a])}`;
    })
    .join("/");
}

/** Several keys on one line, as a history reads: «B♭ · A♭». One separator, everywhere, and a key stored
 *  under two names once. */
export function formatKeys(keys: ReadonlyArray<string>, separator = " · "): string {
  return [...new Set(keys.map(formatKey))].join(separator);
}
