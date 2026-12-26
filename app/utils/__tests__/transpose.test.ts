import { describe, it, expect } from "vitest";
import { formatChord } from "../formatKey";
import { rootIndex, noteAt, semitonesBetween, transposeKey, transposeChord, transposeBracket, capoSuggestion, isChordBracket, isChordPro, isMinorKey, keyRootAt, sameKey } from "../transpose";

describe("rootIndex", () => {
  it("parses a known root", () => {
    expect(rootIndex("Gb")).toBe(6);
  });

  it("returns -1 when unparsable", () => {
    expect(rootIndex("H")).toBe(-1);
  });
});

describe("noteAt", () => {
  it("wraps negative indices", () => {
    expect(noteAt(-1)).toBe("B");
  });

  it("wraps indices past the octave", () => {
    expect(noteAt(12)).toBe("C");
  });
});

describe("semitonesBetween", () => {
  it("computes the distance up from one key to another", () => {
    expect(semitonesBetween("G", "A")).toBe(2);
  });

  it("wraps around the octave", () => {
    expect(semitonesBetween("A", "G")).toBe(10);
  });

  it("returns 0 when either key is unparsable", () => {
    expect(semitonesBetween("?", "G")).toBe(0);
  });
});

describe("transposeKey", () => {
  it("transposes a minor key", () => {
    expect(transposeKey("Gm", 2)).toBe("Am");
  });

  it("transposes a flat key", () => {
    expect(transposeKey("Db", 1)).toBe("D");
  });

  it("returns the key unchanged when unparsable", () => {
    expect(transposeKey("", 3)).toBe("");
  });

  it("keeps the written spelling at rest", () => {
    // At rest nothing moves, so nothing is re-spelled: the author typed that name.
    expect(transposeKey("Db", 0)).toBe("Db");
    expect(transposeKey("Gb", 0)).toBe("Gb");
  });
});

describe("capoSuggestion", () => {
  it("suggests a fret and open-chord shape", () => {
    expect(capoSuggestion(rootIndex("Ab"))).toEqual({ fret: 1, shapeKey: "G" });
  });

  it("returns null for an unparsable root", () => {
    expect(capoSuggestion(-1)).toBeNull();
  });
});

describe("isChordPro", () => {
  it("detects a bracketed chord token", () => {
    expect(isChordPro("[G]Santo")).toBe(true);
  });

  it("returns false for plain lyrics", () => {
    expect(isChordPro("Santo")).toBe(false);
  });
});

describe("transposeChord", () => {
  it("returns the chord unchanged for zero semitones", () => {
    expect(transposeChord("G/B", 5)).not.toBe("G/B"); // sanity: non-zero does change
    expect(transposeChord("Cmaj7", 0)).toBe("Cmaj7");
  });

  it("transposes a simple root up", () => {
    expect(transposeChord("C", 2)).toBe("D");
    expect(transposeChord("G", 5)).toBe("C");
  });

  it("preserves chord quality/extensions", () => {
    expect(transposeChord("Cmaj7", 2)).toBe("Dmaj7");
    expect(transposeChord("Am7", 3)).toBe("Cm7");
    expect(transposeChord("Dsus4", 2)).toBe("Esus4");
  });

  it("wraps around the octave", () => {
    expect(transposeChord("B", 1)).toBe("C");
    expect(transposeChord("C", -1)).toBe("B");
  });

  it("transposes both sides of a slash chord (the bug fix)", () => {
    // Previously the bass note was left untransposed (G/B -> A/B). It must move.
    expect(transposeChord("G/B", 2)).toBe("A/C#");
    expect(transposeChord("C/E", 2)).toBe("D/F#");
    expect(transposeChord("D/F#", -2)).toBe("C/E");
    expect(transposeChord("G/B", 5)).toBe("C/E");
  });

  it("preserves quality on the root of a slash chord", () => {
    expect(transposeChord("Am7/G", 2)).toBe("Bm7/A");
  });

  it("leaves non-chord tokens untouched", () => {
    expect(transposeChord("N.C.", 2)).toBe("N.C.");
    expect(transposeChord("%", 2)).toBe("%");
  });
});

describe("keys by the name they go by (ADR-0101)", () => {
  it("names a major and a minor key each with fewer accidentals", () => {
    expect(transposeKey("C", 1)).toBe("Db");
    expect(transposeKey("Cm", 1)).toBe("C#m");
    expect(transposeKey("G", 1)).toBe("Ab");
    expect(transposeKey("Gm", 1)).toBe("G#m");
    expect(transposeKey("F", 1)).toBe("F#");
    expect(transposeKey("Dm", 1)).toBe("Ebm");
    // «maj7» starts with an m and is not minor.
    expect(transposeKey("Cmaj7", 1)).toBe("Dbmaj7");
  });

  it("keeps the written name a whole octave later", () => {
    expect(transposeKey("Gb", 12)).toBe("Gb");
    expect(transposeChord("Gb", -12, "Gb")).toBe("Gb");
  });

  it("answers a root for any index", () => {
    expect(keyRootAt(-11)).toBe("Db");
    expect(keyRootAt(13, true)).toBe("C#");
  });

  it("knows one key under two names", () => {
    expect(sameKey("C#", "Db")).toBe(true);
    expect(sameKey("C#m", "Dbm")).toBe(true);
    expect(sameKey("A", "Am")).toBe(false);
    expect(sameKey("Do", "Do")).toBe(true);
    expect(sameKey("Do", "D")).toBe(false);
  });
});

describe("a moved chord is written as its key writes it (ADR-0101)", () => {
  // The seven chords of a major key and the same seven a chart in G carries.
  const inG = ["G", "Am", "Bm", "C", "D", "Em", "F#dim"];
  const moved = (by: number) => {
    const key = transposeKey("G", by);
    return [key, inG.map((c) => transposeChord(c, by, key)).join(" ")];
  };

  it.each([
    [1, "Ab", "Ab Bbm Cm Db Eb Fm Gdim"],
    [2, "A", "A Bm C#m D E F#m G#dim"],
    [3, "Bb", "Bb Cm Dm Eb F Gm Adim"],
    [4, "B", "B C#m D#m E F# G#m A#dim"],
    [5, "C", "C Dm Em F G Am Bdim"],
    [6, "Db", "Db Ebm Fm Gb Ab Bbm Cdim"],
    [7, "D", "D Em F#m G A Bm C#dim"],
    [8, "Eb", "Eb Fm Gm Ab Bb Cm Ddim"],
    [9, "E", "E F#m G#m A B C#m D#dim"],
    [10, "F", "F Gm Am Bb C Dm Edim"],
    [11, "F#", "F# G#m A#m B C# D#m E#dim"],
  ])("G moved %i is %s", (by, key, chords) => {
    expect(moved(by)).toEqual([key, chords]);
  });

  it("writes the borrowed chords as flats of the scale and a leading chord as its raised note", () => {
    const from = (key: string, by: number, chord: string) => transposeChord(chord, by, transposeKey(key, by));
    // ♭VII, ♭III and ♭VI in C.
    expect(from("D", -2, "C")).toBe("Bb");
    expect(from("D", -2, "F")).toBe("Eb");
    expect(from("D", -2, "Bb")).toBe("Ab");
    // The diminished chord that walks up to the ii and to the vi.
    expect(from("D", -2, "D#dim7")).toBe("C#dim7");
    expect(from("D", -2, "A#dim")).toBe("G#dim");
    expect(from("D", -2, "G#m7b5")).toBe("F#m7b5");
    // A flat of D♭'s scale that is a white key keeps its plain name.
    expect(from("C", 1, "Eb")).toBe("E");
    expect(from("C", 1, "Bb")).toBe("B");
    expect(from("C", 1, "Ab")).toBe("A");
  });

  it("spells the bass from the chord above it, in any key", () => {
    // V of the vi, first inversion: the third of A is C♯, though F has no sharps.
    expect(transposeChord("E/G#", 5, "F")).toBe("A/C#");
    expect(transposeChord("G/B", 1, "Ab")).toBe("Ab/C");
    expect(transposeChord("C/E", 11, "F#")).toBe("B/D#");
    expect(transposeChord("D/F#", 11, "F#")).toBe("C#/E#");
    expect(transposeChord("C/Bb", 2, "D")).toBe("D/C");
    expect(transposeChord("Am/G", 4, "B")).toBe("C#m/B");
    // A bass outside the chord takes its place in the key.
    expect(transposeChord("F/G", 1, "Db")).toBe("Gb/Ab");
    expect(transposeChord("Am/F#", 2, "A")).toBe("Bm/G#");
    // Two sharps are nobody's bass.
    expect(transposeChord("B/D#", 4, "B")).toBe("D#/G");
  });

  it("reads a minor key in its relative major", () => {
    const am = (by: number) => ["Am", "F", "C", "G", "E/G#", "Dm"].map((c) => transposeChord(c, by, transposeKey("Am", by)));
    expect(am(4)).toEqual(["C#m", "A", "E", "B", "G#/B#", "F#m"]);
    expect(am(3)).toEqual(["Cm", "Ab", "Eb", "Bb", "G/B", "Fm"]);
    expect(am(6)).toEqual(["Ebm", "Cb", "Gb", "Db", "Bb/D", "Abm"]);
  });

  it("corrects a chart typed with the other name, and leaves what is no chord alone", () => {
    expect(transposeChord("Abm", 1, "F")).toBe("Am");
    expect(transposeChord("Abm", 7, "B")).toBe("D#m");
    expect(transposeChord("N.C.", 2, "A")).toBe("N.C.");
    expect(transposeChord("/F#", 2, "A")).toBe("/G#");
  });

  it("falls back to one name per pitch with no key to go by", () => {
    expect(transposeChord("G", 1)).toBe("Ab");
    expect(transposeChord("C", 1, "—")).toBe("C#");
  });
});

// The three apps share this table (ADR-0101's rule for what a bracket is): a change goes to the three.
describe("what stands in a bracket", () => {
  // [typed, is it chords, two half steps up from G]
  it.each([
    ["G", true, "A"],
    ["G D", true, "A E"],
    ["C#m7/G#", true, "D#m7/A#"],
    ["Bb", true, "C"],
    ["B♭", true, "C"],
    ["F♯m", true, "G#m"],
    ["Am - G", true, "Bm - A"],
    ["Cmaj7", true, "Dmaj7"],
    ["Dsus4", true, "Esus4"],
    ["Gadd9/B", true, "Aadd9/C#"],
    ["F#m7b5", true, "G#m7b5"],
    ["C6/9", true, "D6/9"],
    ["D7(b9)", true, "E7(b9)"],
    ["Co7", true, "Do7"],
    ["GMaj7", true, "AMaj7"],
    ["G.", true, "A."],
    ["G*", true, "A*"],
    ["Em7/", true, "F#m7/"],
    ["G///", true, "A///"],
    ["Em7 / D", true, "F#m7 / E"],
    ["G | D", true, "A | E"],
    ["G|D", true, "A|E"],
    ["Am-G", true, "Bm-A"],
    ["G-7", true, "A-7"],
    ["G D x2", true, "A E x2"],
    ["G D 2x", true, "A E 2x"],
    ["G x 2", true, "A x 2"],
    ["G (x3)", true, "A (x3)"],
    ["G (D)", true, "A (E)"],
    ["D (add9)", true, "E (add9)"],
    ["D no3", true, "E no3"],
    ["G Coro", false, "G Coro"],
    ["A tempo", false, "A tempo"],
    ["D.C.", false, "D.C."],
    ["2x", false, "2x"],
    ["//", false, "//"],
    ["N.C.", false, "N.C."],
    ["Coro", false, "Coro"],
    ["Estribillo", false, "Estribillo"],
    ["Final", false, "Final"],
    ["Bridge", false, "Bridge"],
    ["Do", false, "Do"],
    ["x2", false, "x2"],
    ["Coro G", false, "Coro G"],
    ["-", false, "-"],
  ])("[%s]", (typed, chords, moved) => {
    expect(isChordBracket(typed)).toBe(chords);
    expect(transposeBracket(typed, 2, "A")).toBe(moved);
    expect(transposeBracket(typed, 0, "G")).toBe(typed);
  });

  it("a chart whose brackets are only words has nothing to move", () => {
    expect(isChordPro("[Coro]\nG    D\nSanto [x2]")).toBe(false);
    expect(isChordPro("[Coro]\n[G]Santo")).toBe(true);
  });

  it("a chart saved with no content has nothing to move, and takes nothing down", () => {
    expect(isChordPro(null)).toBe(false);
    expect(isChordPro(undefined)).toBe(false);
  });

  it("reads the accidentals a phone types as the keyboard's", () => {
    expect(rootIndex("B♭")).toBe(10);
    expect(isMinorKey("B♭m")).toBe(true);
    expect(sameKey("C♯m", "Dbm")).toBe(true);
    expect(transposeKey("B♭m", 2)).toBe("Cm");
  });

  it("shows two chords of one bracket with their symbols", () => {
    expect(formatChord("Bb - F#m7b5/Eb")).toBe("B♭ - F♯m7♭5/E♭");
  });
});
