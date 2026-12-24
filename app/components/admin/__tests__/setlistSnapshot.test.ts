import { describe, expect, it } from "vitest";
import { setlistSnapshot, type SetlistEntry } from "../SetlistEditor";

const song = (id: string) => ({ _id: id, title: id }) as unknown as SetlistEntry["song"];
const row = (id: string, key: string, over: Partial<SetlistEntry> = {}): SetlistEntry => ({
  localId: Math.random().toString(36), play_key: key, song: song(id), leadIds: [], ...over,
});

describe("setlistSnapshot", () => {
  it("ignores the per-load React keys", () => {
    expect(setlistSnapshot([row("a", "G")])).toBe(setlistSnapshot([row("a", "G")]));
  });
  it("sees a new key, a new order and a new leader", () => {
    const base = setlistSnapshot([row("a", "G"), row("b", "D")]);
    expect(setlistSnapshot([row("a", "A"), row("b", "D")])).not.toBe(base);
    expect(setlistSnapshot([row("b", "D"), row("a", "G")])).not.toBe(base);
    expect(setlistSnapshot([row("a", "G", { leadIds: ["m1"] }), row("b", "D")])).not.toBe(base);
  });
  it("does not care about the order leaders were picked in", () => {
    expect(setlistSnapshot([row("a", "G", { leadIds: ["m1", "m2"] })])).toBe(setlistSnapshot([row("a", "G", { leadIds: ["m2", "m1"] })]));
  });
});
