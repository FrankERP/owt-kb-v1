/** @vitest-environment jsdom */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NavbarUnderPage from "../NavbarUnderPage";

let say: (e: { isIntersecting: boolean }[]) => void = () => {};
beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", class {
    constructor(cb: typeof say) { say = cb; }
    observe() {} disconnect() {}
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const bar = () => render(<nav><NavbarUnderPage /></nav>).container.querySelector("nav")!;

describe("NavbarUnderPage", () => {
  it("says «top» before the first paint, and stops saying it once the page goes under", () => {
    const nav = bar();
    expect(nav.getAttribute("data-at")).toBe("top");
    act(() => say([{ isIntersecting: false }]));
    expect(nav.getAttribute("data-at")).toBe("under");
  });

  it("leaves the bar whole where it cannot know", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    expect(bar().hasAttribute("data-at")).toBe(false);
  });

  it("takes its strip away with it", () => {
    const before = document.body.childElementCount;
    bar();
    cleanup();
    expect(document.body.childElementCount).toBe(before);
  });
});
