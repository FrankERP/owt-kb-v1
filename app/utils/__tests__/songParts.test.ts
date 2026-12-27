import { describe, expect, it } from "vitest";
import { songParts } from "../songParts";

// The three apps share this table: a change goes to the three. The words are invented.
describe("songParts", () => {
  it.each([
    ["no words", "", []],
    ["words with no headings", "Una línea\nOtra", []],
    ["a single part has nowhere to jump", "# Coro\nUna línea", []],
    ["each part with its first words", "# Verso\nUna línea\nOtra\n\n# Coro\n\nCanta", [["Verso", "Una línea"], ["Coro", "Canta"]]],
    [
      "one that comes back says which time it is",
      "# Coro\nCanta\n# Verso 2\nOtra\n# CORO\nCanta\n# Coro\nMás",
      [["Coro", "Canta"], ["Verso 2", "Otra"], ["CORO (2)", "Canta"], ["Coro (3)", "Más"]],
    ],
    ["without chords, marks nor repeat signs", "# Intro\n[G] [D]\n# Verso\n[G]Una [D/F#]línea  // x\n", [["Intro", ""], ["Verso", "Una línea x"]]],
    ["marks of bold and italics", "# Verso\n**Una** *línea*\r\n# Coro\r\n", [["Verso", "Una línea"], ["Coro", ""]]],
    ["a heading with no name is not a part", "# \nUna\n# Verso\nDos\n# Coro\nTres", [["Verso", "Dos"], ["Coro", "Tres"]]],
  ])("%s", (_, text, parts) => {
    expect(songParts(text as string).map((p) => [p.name, p.first])).toEqual(parts);
  });
});
