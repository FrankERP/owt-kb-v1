/** @vitest-environment jsdom */
// It HIDES content until someone gets to it, so what is asserted is every way it must not: on screen, above, with no
// observer, under reduced motion, on a change of width and on the way out.
import { act, cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import RevealOnScroll, { REVEAL_BATCH_CAP } from "../RevealOnScroll";

type Seen = { target: Element; isIntersecting: boolean };
let see: (entries: Seen[]) => void = () => {};
let lines: { rootMargin: string; threshold?: number }[] = [];
let reduced = false;

beforeEach(() => {
  reduced = false;
  lines = [];
  vi.stubGlobal("IntersectionObserver", class {
    constructor(cb: (e: Seen[]) => void, o: { rootMargin: string }) { see = cb; lines.push(o); }
    observe() {} unobserve() {} disconnect() {}
  });
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduced && q.includes("reduce"), media: q }));
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return { top: Number(this.getAttribute("data-y") ?? 0) } as DOMRect;
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); document.documentElement.removeAttribute("style"); });

const Page = ({ ys }: { ys: number[] }) => (
  <main data-route-main="">
    {ys.map((y) => <div key={y} data-reveal="" data-y={y} data-testid={`b${y}`} />)}
    <RevealOnScroll />
  </main>
);
const below = (c: Element) => Array.from(c.querySelectorAll("[data-below]")).map((n) => n.getAttribute("data-y"));

describe("RevealOnScroll", () => {
  it("holds only what is under the fold, and lets it go in turn", () => {
    const { container, getByTestId } = render(<Page ys={[0, 400, 2000, 2100, -300]} />);
    expect(below(container)).toEqual(["2000", "2100"]);
    act(() => see([{ target: getByTestId("b2000"), isIntersecting: true }, { target: getByTestId("b2100"), isIntersecting: false }]));
    expect(below(container)).toEqual(["2100"]);
    expect(getByTestId("b2000").style.getPropertyValue("--reveal-i")).toBe("0");
  });

  it("never makes a block wait long: many at once are capped", () => {
    const ys = [2000, 2100, 2200, 2300, 2400, 2500, 2600];
    const { getByTestId } = render(<Page ys={ys} />);
    act(() => see(ys.map((y) => ({ target: getByTestId(`b${y}`), isIntersecting: true }))));
    expect(getByTestId("b2600").style.getPropertyValue("--reveal-i")).toBe(String(REVEAL_BATCH_CAP));
  });

  it("reads what the page streams in after it", async () => {
    const { container, rerender } = render(<Page ys={[0]} />);
    rerender(<Page ys={[0, 2000]} />);
    await act(async () => {});
    expect(below(container)).toEqual(["2000"]);
  });

  it("starts a block once some of it shows over the tab bar, or all of it if it is short, and counts whatever is above as seen", () => {
    document.documentElement.style.setProperty("--bottom-nav-h", "72px");
    render(<Page ys={[2000]} />);
    // The second line is what a short last block crosses at the very end of a page.
    expect(lines).toEqual([{ rootMargin: "100000px 0px -128px 0px" }, { rootMargin: "100000px 0px -72px 0px", threshold: 0.98 }]);
  });

  it("holds nothing under reduced motion, nor without an observer", () => {
    reduced = true;
    expect(below(render(<Page ys={[2000]} />).container)).toEqual([]);
    cleanup();
    reduced = false;
    vi.stubGlobal("IntersectionObserver", undefined);
    expect(below(render(<Page ys={[2000]} />).container)).toEqual([]);
  });

  it("lets everything go when the width changes (another foot), and not when a phone folds its address bar away", () => {
    const { container } = render(<Page ys={[2000, 2100]} />);
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(below(container)).toEqual(["2000", "2100"]);
    vi.stubGlobal("innerWidth", window.innerWidth + 300);
    act(() => { window.dispatchEvent(new Event("resize")); });
    expect(below(container)).toEqual([]);
  });

  it("lets everything go when it leaves", () => {
    const Leaves = ({ on }: { on: boolean }) => (
      <main data-route-main=""><div data-reveal="" data-y={2000} />{on && <RevealOnScroll />}</main>
    );
    const { container, rerender } = render(<Leaves on />);
    expect(below(container)).toEqual(["2000"]);
    rerender(<Leaves on={false} />);
    expect(below(container)).toEqual([]);
  });

  it("measures again when the tab bar comes after it, as on the first page of a visit", async () => {
    const { container } = render(<Page ys={[2000]} />);
    lines = [];
    document.documentElement.style.setProperty("--bottom-nav-h", "72px");
    await act(async () => {});
    expect(lines.map((l) => l.rootMargin)).toEqual(["100000px 0px -128px 0px", "100000px 0px -72px 0px"]);
    expect(below(container)).toEqual(["2000"]);
  });

  it("hides on a screen only: in print a held block is there, and so is all it holds", () => {
    const css = readFileSync(path.resolve(__dirname, "../../../brand.css"), "utf8");
    expect(css).toMatch(/@media screen \{\s*\[data-reveal\]\[data-below\] \{ animation: none; opacity: 0; \}/);
    // Out of `screen` the entrance would start again from nothing: paper has none at all.
    expect(css).toMatch(/@media print \{\s*\[data-reveal\],\s*\[data-reveal\] \*,[^{]*\{ animation: none !important; \}/);
  });
});
