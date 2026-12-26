import { beforeEach, describe, expect, it } from "vitest";
import { forgetPicked, keyPlace, readPicked, savePicked, soundingKeyOf } from "../songKeys";

const song = { key: "G", chords: [{ key: "G", content: "[G]Santo" }, { key: "A", content: "[A]Santo" }, { key: "", content: "G  D\nSanto" }] };

describe("the key a person left a song in", () => {
  beforeEach(forgetPicked);

  it("is filed by the song and the service's key, by pitch", () => {
    savePicked(keyPlace("a", "C#"), { chart: null, key: "D" });
    expect(readPicked(keyPlace("a", "Db"))?.key).toBe("D");
    expect(readPicked(keyPlace("a", "D"))).toBeNull();
    expect(readPicked(keyPlace("a", null))).toBeNull();
    expect(readPicked(keyPlace("b", "C#"))).toBeNull();
    expect(readPicked(null)).toBeNull();
  });

  it("says what sounds: the opening key, the picked one, and a plain chart as written", () => {
    expect(soundingKeyOf(song, null, null)).toBe("G");
    // The version written in the service's key, untouched; else the first one moved.
    expect(soundingKeyOf(song, "A", null)).toBe("A");
    expect(soundingKeyOf(song, "E", null)).toBe("E");
    expect(soundingKeyOf(song, "E", { chart: null, key: "F" })).toBe("F");
    expect(soundingKeyOf(song, "E", { chart: 1, key: "B" })).toBe("B");
    expect(soundingKeyOf(song, "E", { chart: 2, key: "B" })).toBe("G");
    // The song lost a chart since.
    expect(soundingKeyOf(song, "E", { chart: 7, key: "F" })).toBe("F");
  });

  it("with only words, is the set's key, else the song's", () => {
    expect(soundingKeyOf({ key: "G" }, "E", null)).toBe("E");
    expect(soundingKeyOf({ key: "G", chords: [] }, null, null)).toBe("G");
    expect(soundingKeyOf({}, null, null)).toBeNull();
  });
});
