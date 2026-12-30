import { describe, it, expect } from "vitest";
import { formatChord, formatKey, formatKeys, spokenKey } from "../formatKey";

describe("formatKey", () => {
  it("turns the accidental after the root into a symbol", () => {
    expect(formatKey("Bb")).toBe("B♭");
    expect(formatKey("F#")).toBe("F♯");
    expect(formatKey("Db")).toBe("D♭");
    expect(formatKey("Ebm")).toBe("E♭m");
    expect(formatKey("C#m7")).toBe("C♯m7");
  });

  it("keeps a natural key and a suffix as written", () => {
    expect(formatKey("E")).toBe("E");
    expect(formatKey("Am")).toBe("Am");
    expect(formatKey("G/B")).toBe("G/B");
  });

  it("upper-cases a lower-case root, since the chip no longer forces uppercase", () => {
    expect(formatKey("bb")).toBe("B♭");
    expect(formatKey("e")).toBe("E");
    expect(formatKey("am")).toBe("Am");
  });

  it("spells both roots of a slash key the same way", () => {
    expect(formatKey("Gb/Bb")).toBe("G♭/B♭");
    expect(formatKey("D/F#")).toBe("D/F♯");
  });

  it("trims whatever it is given", () => {
    expect(formatKey(" Bb ")).toBe("B♭");
    expect(formatKey(" Modal ")).toBe("Modal");
  });

  it("leaves anything that is not a key alone", () => {
    expect(formatKey("—")).toBe("—");
    expect(formatKey("Modal")).toBe("Modal");
    expect(formatKey("")).toBe("");
    expect(formatKey(null)).toBe("");
    expect(formatKey(undefined)).toBe("");
  });

  it("never changes the stored spelling it is given (display only)", () => {
    const stored = "Bb";
    formatKey(stored);
    expect(stored).toBe("Bb");
  });
});

describe("formatKeys", () => {
  it("spells a history on one line with the one separator («B♭ · A♭»)", () => {
    expect(formatKeys(["Bb", "Ab"])).toBe("B♭ · A♭");
    expect(formatKeys([])).toBe("");
    expect(formatKeys(["F#m", "G"], ", ")).toBe("F♯m, G");
  });
});

describe("spokenKey", () => {
  it("is the shown key in words, under the same name", () => {
    expect(spokenKey("G")).toBe("sol");
    expect(spokenKey("Bb")).toBe("si bemol");
    expect(spokenKey("F#m")).toBe("fa sostenido menor");
    expect(spokenKey("C#")).toBe("re bemol");
    expect(spokenKey("D/F#")).toBe("re sobre fa sostenido");
  });

  it("leaves alone what is not a plain key", () => {
    expect(spokenKey("Modal")).toBe("Modal");
    expect(spokenKey(null)).toBe("");
  });
});

describe("formatChord", () => {
  it("spells the root, the bass and the altered notes with real symbols", () => {
    expect(formatChord("Bbmaj7")).toBe("B♭maj7");
    expect(formatChord("Ab/C")).toBe("A♭/C");
    expect(formatChord("D/F#")).toBe("D/F♯");
    expect(formatChord("C#m7b5")).toBe("C♯m7♭5");
    expect(formatChord("E7#9")).toBe("E7♯9");
    expect(formatChord("G7(b9)")).toBe("G7(♭9)");
  });

  it("leaves what is not a chord as it was typed", () => {
    expect(formatChord("N.C.")).toBe("N.C.");
    expect(formatChord("x2")).toBe("x2");
    expect(formatChord("Break")).toBe("Break");
    expect(formatChord("")).toBe("");
  });
});

describe("a key by the name it goes by", () => {
  it.each([
    ["C#", "D♭"], ["Abm", "G♯m"], ["Gb", "F♯"], ["D#m", "E♭m"], ["Dbm", "C♯m"], ["G#", "A♭"], ["A#", "B♭"], ["C♯", "D♭"],
    // What already had it, and what is more than a key.
    ["F#m", "F♯m"], ["Bb", "B♭"], ["C#m7", "C♯m7"], ["Gb/Bb", "G♭/B♭"],
  ])("%s reads %s", (stored, shown) => {
    expect(formatKey(stored)).toBe(shown);
  });

  it("says a key stored under two names once", () => {
    expect(formatKeys(["C#", "Db", "A"])).toBe("D♭ · A");
  });
});
