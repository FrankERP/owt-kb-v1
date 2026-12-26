import { describe, expect, it } from "vitest";
import { openingChart, parseKeyParam, parsePlaceParam, songPageHref, songSeat } from "../songOpening";

const inA = { key: "A", content: "[A]Santo" };
const inDb = { key: "Db", content: "[Db]Santo" };
const plainG = { key: "G", content: "G   D\nSanto" };

describe("openingChart", () => {
  it("opens the first chart as written with no service key, or one that is not a key", () => {
    expect(openingChart([inA, inDb], null)).toEqual({ index: 0, semitones: 0 });
    expect(openingChart([inA, inDb], "Modal")).toEqual({ index: 0, semitones: 0 });
  });

  it("prefers the chart written in the service's key, enharmonics equal, over moving another", () => {
    expect(openingChart([inA, inDb], "C#")).toEqual({ index: 1, semitones: 0 });
    expect(openingChart([inA, plainG], "G")).toEqual({ index: 1, semitones: 0 });
  });

  it("else moves the first ChordPro chart, wherever it is, and never a plain-text one", () => {
    expect(openingChart([inA], "G")).toEqual({ index: 0, semitones: 10 });
    expect(openingChart([plainG, inA], "B")).toEqual({ index: 1, semitones: 2 });
    expect(openingChart([plainG], "B")).toEqual({ index: 0, semitones: 0 });
    expect(openingChart([], "B")).toEqual({ index: 0, semitones: 0 });
  });
});

describe("a chart saved without a key", () => {
  it("is written in the song's key, as the native apps read it", () => {
    const keyless = { content: "[A]Santo" };
    expect(openingChart([keyless], "G", "A")).toEqual({ index: 0, semitones: 10 });
    expect(openingChart([keyless], "A", "A")).toEqual({ index: 0, semitones: 0 });
    expect(songSeat({ charts: [keyless], songKey: "A", serviceKey: "G" })).toEqual({ nativeKey: "A", semitones: 10, transposable: true });
  });
});

describe("songSeat", () => {
  it("seats on the opening chart's key, moved to the service's", () => {
    expect(songSeat({ charts: [inA], songKey: "Ab", serviceKey: "G" })).toEqual({ nativeKey: "A", semitones: 10, transposable: true });
    expect(songSeat({ charts: [inA, inDb], songKey: "A", serviceKey: "Db" })).toEqual({ nativeKey: "Db", semitones: 0, transposable: true });
  });

  it("without a service key is what the library opens: the first chart's key, else the song's", () => {
    expect(songSeat({ charts: [inA], songKey: "Ab", serviceKey: null })).toEqual({ nativeKey: "A", semitones: 0, transposable: true });
    expect(songSeat({ charts: [plainG], songKey: "Ab", serviceKey: null })).toEqual({ nativeKey: "Ab", semitones: 0, transposable: false });
    expect(songSeat({ charts: [], songKey: null, serviceKey: null })).toEqual({ nativeKey: null, semitones: 0, transposable: false });
  });

  it("a chart that cannot move still leaves the hero and the mixes in the service's key", () => {
    expect(songSeat({ charts: [plainG], songKey: "G", serviceKey: "A" })).toEqual({ nativeKey: "G", semitones: 2, transposable: false });
    expect(songSeat({ charts: [], songKey: "Modal", serviceKey: "A" })).toEqual({ nativeKey: "A", semitones: 0, transposable: false });
  });
});

describe("the key in the URL", () => {
  it("takes a real key and nothing else", () => {
    for (const k of ["A", "Bb", "F#", "C#m"]) expect(parseKeyParam(k)).toBe(k);
    for (const k of ["", "H", "a", "Modal", "A<script>", "E##", ["A"], undefined, null]) expect(parseKeyParam(k)).toBeNull();
  });

  it("the page's link carries it encoded, and drops it when there is none", () => {
    expect(songPageHref("santo", "F#")).toBe("/posts/santo?tono=F%23");
    expect(songPageHref("santo", null)).toBe("/posts/santo");
    expect(songPageHref("santo", "—")).toBe("/posts/santo");
    expect(songPageHref("santo", "B♭")).toBe("/posts/santo?tono=Bb");
  });

  it("the place in the set goes with it, counted as a person counts, and comes back", () => {
    expect(songPageHref("santo", "G", 0)).toBe("/posts/santo?tono=G&lugar=1");
    expect(songPageHref("santo", null, 2)).toBe("/posts/santo?lugar=3");
    expect(songPageHref("santo", "G", -1)).toBe("/posts/santo?tono=G");
    expect(parsePlaceParam("3")).toBe(2);
    for (const v of ["0", "-1", "1.5", "300", "x", "", ["1"], undefined, null]) expect(parsePlaceParam(v)).toBeNull();
  });
});
