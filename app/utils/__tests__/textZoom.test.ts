import { describe, it, expect, vi, beforeEach } from "vitest";

import {
  getStoredMode, setStoredMode, resolveValue, applyScale, PRESETS,
} from "../textZoom";

const store: Record<string, string> = {};
beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => (k in store ? store[k] : null),
    setItem: (k: string, v: string) => { store[k] = v; },
  });
  vi.stubGlobal("document", { documentElement: { style: { setProperty: vi.fn() } } });
});

describe("storage", () => {
  it("defaults to auto when unset", () => { expect(getStoredMode()).toBe("auto"); });
  it("round-trips a valid mode", () => { setStoredMode("1.4"); expect(getStoredMode()).toBe("1.4"); });
  it("resets an invalid stored value to auto", () => { store["owt-text-scale"] = "bogus"; expect(getStoredMode()).toBe("auto"); });
});

describe("resolveValue", () => {
  it("maps a fixed preset to its value", () => { expect(resolveValue("1.2")).toBe(1.2); });
  it("maps auto to 1.0 (web fallback)", () => { expect(resolveValue("auto")).toBe(1.0); });
});

describe("applyScale", () => {
  it("sets -webkit-text-size-adjust", async () => {
    await applyScale("1.4");
    expect((document.documentElement.style.setProperty as any)).toHaveBeenCalledWith("-webkit-text-size-adjust", "140%");
  });
  it("never throws when the style write fails", async () => {
    vi.stubGlobal("document", { documentElement: { style: { setProperty: () => { throw new Error("boom"); } } } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(applyScale("1.2")).resolves.toBeUndefined();
  });
});

describe("PRESETS", () => {
  it("has auto + four fixed presets in order", () => {
    expect(PRESETS.map(p => p.mode)).toEqual(["auto", "1.0", "1.2", "1.4", "1.6"]);
  });
});
