import { describe, expect, it } from "vitest";
import { buildBelow, needsUpgrade, parseBuild } from "../minBuild";

describe("minBuild (Fable review 2026-12-23)", () => {
  it("parses dotted builds and refuses anything else", () => {
    expect(parseBuild("68.1")).toEqual([68, 1]);
    expect(parseBuild(" 9 ")).toEqual([9]);
    expect(parseBuild("1.0.1 (68)")).toBeNull();
    expect(parseBuild(undefined)).toBeNull();
  });
  it("compares segment by segment", () => {
    expect(buildBelow([67, 1], [68])).toBe(true);
    expect(buildBelow([68], [68, 0])).toBe(false);
    expect(buildBelow([68, 2], [68, 1])).toBe(false);
  });
  it("asks only when a minimum is set and the app sent a lower build", () => {
    expect(needsUpgrade("ios", "67.1", { APP_MIN_BUILD_IOS: "68" })).toBe(true);
    expect(needsUpgrade("ios", "68.1", { APP_MIN_BUILD_IOS: "68" })).toBe(false);
    expect(needsUpgrade("ios", null, { APP_MIN_BUILD_IOS: "68" })).toBe(false);
    expect(needsUpgrade("ios", "1", {})).toBe(false);
    expect(needsUpgrade("android", "8", { APP_MIN_BUILD_IOS: "68", APP_MIN_BUILD_ANDROID: "9" })).toBe(true);
  });
  it("holds the Mac to its own minimum, never the iPhone's", () => {
    expect(needsUpgrade("ios", "3.1", { APP_MIN_BUILD_IOS: "68" }, "mac")).toBe(false);
    expect(needsUpgrade("ios", "3.1", { APP_MIN_BUILD_IOS: "68", APP_MIN_BUILD_MAC: "4" }, "mac")).toBe(true);
  });
});
