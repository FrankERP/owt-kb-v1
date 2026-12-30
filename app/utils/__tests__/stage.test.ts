/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it } from "vitest";
import { countStageHint, lastPageTop, nextInRun, nextPageTop, placeInRun, prevPageTop, parseRun, readStageHint, readStageText, readStoredRun, saveRun, saveStageText, stageTextDefault, stepStageText, topLineAt, stepsInRun, STAGE_TEXT_STEPS, type SetRun, type StageLine } from "../stage";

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

  it("knows what comes next from the place the song was opened at", () => {
    expect(nextInRun(run, { id: "a", key: "G", at: 0 })?.title).toBe("Casa de luz");
    // The page knows the slug, and the address may spell the key the other way.
    expect(nextInRun(run, { slug: "casa-de-luz", key: "C#", at: 1 })?.key).toBe("A");
    expect(nextInRun(run, { id: "a", key: "A", at: 2 })).toBeNull();
  });

  it("tells the two times of a repeated song apart", () => {
    const twice: SetRun = { songs: [run.songs[0], run.songs[1], run.songs[0], { id: "z", slug: "final", title: "Final", key: null }] };
    expect(nextInRun(twice, { id: "a", key: "G", at: 0 })?.title).toBe("Casa de luz");
    expect(nextInRun(twice, { id: "a", key: "G", at: 2 })?.title).toBe("Final");
  });

  it("knows the songs at both sides, and which end it is at", () => {
    expect(stepsInRun(run, { id: "b", key: "Db", at: 1 })).toEqual({
      index: 1,
      total: 3,
      before: { song: run.songs[0], at: 0 },
      after: { song: run.songs[2], at: 2 },
    });
    expect(stepsInRun(run, { id: "a", key: "G", at: 0 })?.before).toBeNull();
    expect(stepsInRun(run, { id: "a", key: "A", at: 2 })?.after).toBeNull();
  });

  it("has nothing at the sides outside a set, or in a set of one", () => {
    expect(stepsInRun(run, { id: "a", key: "G" })).toBeNull();
    expect(stepsInRun(null, { id: "a", key: "G", at: 0 })).toBeNull();
    expect(stepsInRun({ songs: [run.songs[0]] }, { id: "a", key: "G", at: 0 })).toBeNull();
  });

  it("is not this set's song from the Biblioteca, in another key, in another set, or with no set", () => {
    expect(placeInRun(run, { id: "a", key: "G" })).toBe(-1);
    // Neither carries a key: only the way in says it is not the set's.
    expect(placeInRun({ songs: [{ id: "n", slug: "n", title: "N", key: null }] }, { id: "n", key: null })).toBe(-1);
    expect(placeInRun(run, { id: "b", key: "D", at: 1 })).toBe(-1);
    expect(placeInRun(run, { id: "a", key: "G", at: 1 })).toBe(-1);
    expect(placeInRun(run, { id: "a", key: "G", at: 9 })).toBe(-1);
    expect(placeInRun(null, { id: "a", key: "G", at: 0 })).toBe(-1);
    expect(placeInRun(run, { key: "G", at: 0 })).toBe(-1);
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

describe("the end of a song, and the line at the top", () => {
  const lines: StageLine[] = Array.from({ length: 12 }, (_, i) => ({ top: i * 30, bottom: i * 30 + 30, heading: false }));

  it("the last page is the one the pedal reaches", () => {
    // 0, 150, 300: the third page holds only the last two lines.
    expect(lastPageTop(lines, 165)).toBe(300);
    expect(lastPageTop(lines, 400)).toBe(0);
    expect(lastPageTop([], 400)).toBe(0);
    expect(lastPageTop([{ top: 0, bottom: 400, heading: false }], 150)).toBe(300);
  });

  it("names the first whole line on screen, and the top of the song as 0", () => {
    expect(topLineAt(lines, 0)).toBe(0);
    expect(topLineAt(lines, 150)).toBe(5);
    expect(topLineAt(lines, 151)).toBe(5);
    expect(topLineAt(lines, 160)).toBe(6);
    expect(topLineAt(lines, 900)).toBe(11);
  });
});

describe("where to tap, on a new device", () => {
  it("is told twice and no more", () => {
    localStorage.clear();
    expect(readStageHint()).toBe(true);
    countStageHint();
    expect(readStageHint()).toBe(true);
    countStageHint();
    expect(readStageHint()).toBe(false);
  });
});

describe("Atril's letter size", () => {
  it("steps along its own scale and stops at both ends", () => {
    expect(stepStageText(1.3, 1)).toBe(1.5);
    expect(stepStageText(STAGE_TEXT_STEPS[0], -1)).toBeNull();
    expect(stepStageText(STAGE_TEXT_STEPS[STAGE_TEXT_STEPS.length - 1], 1)).toBeNull();
  });

  it("starts larger on a wide window, until somebody chooses", () => {
    expect([stageTextDefault(390), stageTextDefault(599), stageTextDefault(600)]).toEqual([1.3, 1.3, 1.75]);
    localStorage.clear();
    expect(readStageText()).toBe(stageTextDefault(window.innerWidth));
    saveStageText(1);
    expect(readStageText()).toBe(1);
  });
});
