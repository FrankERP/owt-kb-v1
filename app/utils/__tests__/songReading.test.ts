/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SONG_READING_SCRIPT,
  SONG_TEXT_STEPS,
  parseSongText,
  readSongChords,
  readSongText,
  saveSongChords,
  saveSongText,
  stepSongText,
} from "../songReading";

const root = document.documentElement;
const runScript = () => new Function(SONG_READING_SCRIPT)();
const onHtml = () => [root.style.getPropertyValue("--song-text"), root.getAttribute("data-song-chords")];

beforeEach(() => {
  localStorage.clear();
  root.removeAttribute("style");
  root.removeAttribute("data-song-chords");
});
afterEach(() => vi.restoreAllMocks());

describe("the song's text size", () => {
  it("walks the six shared steps and stops at each end", () => {
    expect([...SONG_TEXT_STEPS]).toEqual([0.9, 1, 1.15, 1.3, 1.5, 1.75]);
    expect(stepSongText(1, 1)).toBe(1.15);
    expect(stepSongText(1, -1)).toBe(0.9);
    expect(stepSongText(0.9, -1)).toBeNull();
    expect(stepSongText(1.75, 1)).toBeNull();
  });

  it("reads anything that is not a step as 1", () => {
    for (const raw of [null, "", "2", "bogus", "0"]) expect(parseSongText(raw)).toBe(1);
    expect(parseSongText("1.5")).toBe(1.5);
  });

  it("the script puts the stored choices on <html> before React, and nothing by default", () => {
    runScript();
    expect(onHtml()).toEqual(["", null]);
    localStorage.setItem("owt-song-text", "7");
    runScript();
    expect(onHtml()).toEqual(["", null]);
    localStorage.setItem("owt-song-text", "1.5");
    localStorage.setItem("owt-song-chords", "0");
    runScript();
    expect(onHtml()).toEqual(["1.5", "off"]);
  });

  it("a change is stored and applied at once", () => {
    saveSongText(1.3);
    saveSongChords(false);
    expect([readSongText(), readSongChords()]).toEqual([1.3, false]);
    expect(onHtml()).toEqual(["1.3", "off"]);
    saveSongChords(true);
    expect(onHtml()[1]).toBeNull();
  });

  it("with storage refused, nothing throws and the choice holds for the visit", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
    expect(runScript).not.toThrow();
    saveSongText(1.5);
    expect(readSongText()).toBe(1.5);
  });
});
