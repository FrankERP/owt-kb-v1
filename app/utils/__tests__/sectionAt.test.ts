import { describe, expect, it } from "vitest";
import { sectionAt } from "../sectionAt";

// The three apps share this table: a change goes to the three.
describe("sectionAt", () => {
  it.each([
    ["the top of the page", [400, 1200, 1900], 240, false, 0],
    ["a part that crossed the line", [-900, 200, 800], 240, false, 1],
    ["one that has not", [-900, 260, 800], 240, false, 0],
    ["several gone by", [-2000, -900, 100], 240, false, 2],
    ["a short last part, at the end of the page", [-900, -100, 700], 240, true, 2],
    ["two side by side are the first", [100, 100, 900], 240, false, 0],
    ["no parts", [], 240, false, -1],
  ])("%s", (_, tops, line, atEnd, at) => {
    expect(sectionAt(tops as number[], line as number, atEnd as boolean)).toBe(at);
  });
});
