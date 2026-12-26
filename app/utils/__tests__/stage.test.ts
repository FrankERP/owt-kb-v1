/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it } from "vitest";
import { nextInRun, nextPageTop, placeInRun, prevPageTop, parseRun, readStoredRun, saveRun, stepStageText, STAGE_TEXT_STEPS, type SetRun, type StageLine } from "../stage";

const run: SetRun = {
  songs: [
    { id: "a", slug: "santo", title: "Santo", key: "G" },
    { id: "b", slug: "casa-de-luz", title: "Casa de luz", key: "Db" },
    { id: "a", slug: "santo", title: "Santo", key: "A" },
  ],
};

const readRun = () => parseRun(readStoredRun());

describe("the set a song was opened from", () => {
  beforeEach(() => sessionStorage.clear());

  it("knows what comes next, by the song and the key it was opened in", () => {
    expect(nextInRun(run, { id: "a", key: "G" })?.title).toBe("Casa de luz");
    // The page knows the slug, and the address may spell the key the other way.
    expect(nextInRun(run, { slug: "casa-de-luz", key: "C#" })?.key).toBe("A");
    expect(nextInRun(run, { id: "a", key: "A" })).toBeNull();
  });

  it("is not this set's song from the Biblioteca, in another key, or with no set", () => {
    expect(placeInRun(run, { id: "a", key: null })).toBe(-1);
    expect(placeInRun(run, { id: "b", key: "D" })).toBe(-1);
    expect(placeInRun(null, { id: "a", key: "G" })).toBe(-1);
    expect(placeInRun(run, { key: "G" })).toBe(-1);
  });

  it("survives a reload, and a stored value that is no set is no set", () => {
    expect(readRun()).toBeNull();
    saveRun(run);
    expect(readRun()).toEqual(run);
    sessionStorage.setItem("owt-set-run", "{\"songs\":\"x\"}");
    expect(readRun()).toBeNull();
    sessionStorage.setItem("owt-set-run", "no");
    expect(readRun()).toBeNull();
  });
});

describe("Atril's pages", () => {
  // Twelve lines of 30, a heading at 6, on a screen that holds five and a half.
  const lines: StageLine[] = Array.from({ length: 12 }, (_, i) => ({ top: i * 30, bottom: i * 30 + 30, heading: i === 5 || i === 10 }));
  const height = 165;

  it("starts a page on the first line that did not fit whole", () => {
    expect(nextPageTop(lines.map((l) => ({ ...l, heading: false })), 0, height)).toBe(150);
  });

  it("takes a heading left at the foot to the page its words are on", () => {
    // Line 5 is a heading and is cut itself; from 60, line 7 is cut and line 10 is far.
    expect(nextPageTop(lines, 0, 185)).toBe(150);
  });

  it("walks the whole song without skipping a line, and ends on null", () => {
    const seen = new Set<number>();
    let at: number | null = 0;
    for (let guard = 0; at !== null && guard < 20; guard++) {
      lines.forEach((l, i) => { if (l.top >= at! - 2 && l.bottom <= at! + height + 2) seen.add(i); });
      at = nextPageTop(lines, at, height);
    }
    expect(at).toBeNull();
    expect(seen.size).toBe(12);
  });

  it("moves by the screen over a line taller than it", () => {
    const tall: StageLine[] = [{ top: 0, bottom: 400, heading: false }, { top: 400, bottom: 430, heading: false }];
    expect(nextPageTop(tall, 0, 150)).toBe(150);
    expect(nextPageTop(tall, 150, 150)).toBe(300);
  });

  it("goes back a page on a whole line, to the top, and then to the song before", () => {
    expect(prevPageTop(lines, 300, height)).toBe(150);
    expect(prevPageTop(lines, 150, height)).toBe(0);
    expect(prevPageTop(lines, 0, height)).toBeNull();
  });
});

describe("Atril's letter size", () => {
  it("steps along its own scale and stops at both ends", () => {
    expect(stepStageText(1.3, 1)).toBe(1.5);
    expect(stepStageText(STAGE_TEXT_STEPS[0], -1)).toBeNull();
    expect(stepStageText(STAGE_TEXT_STEPS[STAGE_TEXT_STEPS.length - 1], 1)).toBeNull();
  });
});
