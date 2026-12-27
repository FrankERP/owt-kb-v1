/** @vitest-environment jsdom */
// «Letra» in the song's menu says the part being read and opens the list to jump to another (Frank, 2026-12-27:
// «Con saltos»). The words are invented.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SectionNav from "../SectionNav";
import { MotionProvider } from "../ui/MotionProvider";
import { installMotionTestEnv } from "../ui/__tests__/motionTestSetup";

installMotionTestEnv();
vi.mock("@/app/context/PlayerContext", () => ({ usePlayer: () => ({ player: { track: null, isPlaying: false } }) }));

const sections = [{ id: "letra", label: "Letra" }, { id: "ensayo", label: "Ensayo" }];
const lyric = "# Verso\nUna línea\n# Coro\nCanta\n# Verso 2\nOtra\n# Coro\nCanta";
const NAMES = ["Verso", "Coro", "Verso 2", "Coro (2)"];

/** jsdom lays nothing out: each element stands where it is told, minus the scroll. */
function stands(el: Element, top: number) {
  el.getBoundingClientRect = () => ({ top: top - window.scrollY, height: 20, bottom: 0, left: 0, right: 0, width: 0, x: 0, y: 0, toJSON: () => null });
}

function mount(words: Parameters<typeof SectionNav>[0]["words"] = { lyric }) {
  document.body.innerHTML = `<section id="letra">${NAMES.map(() => "<div data-part></div>").join("")}</section><section id="ensayo"></section>`;
  document.querySelectorAll("[data-part]").forEach((el, i) => { el.textContent = NAMES[i]; stands(el, 1000 + i * 400); });
  stands(document.getElementById("letra")!, 900);
  stands(document.getElementById("ensayo")!, 2700);
  const host = document.body.appendChild(document.createElement("div"));
  render(<MotionProvider><SectionNav sections={sections} words={words} /></MotionProvider>, { container: host });
}

const scrollTo = vi.fn();
const into = vi.fn();
function scroll(y: number) {
  Object.defineProperty(window, "scrollY", { value: y, writable: true, configurable: true });
  act(() => { fireEvent.scroll(window); vi.advanceTimersByTime(20); });
}
const tab = () => screen.getByRole("button", { name: /^Letra, / });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
  Element.prototype.scrollIntoView = into;
  Object.defineProperty(document.documentElement, "scrollHeight", { value: 5000, configurable: true });
  scroll(0);
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
  scrollTo.mockReset();
  into.mockReset();
});

describe("the parts inside «Letra»", () => {
  it("says the part being read, and which time a chorus is", () => {
    mount();
    expect(tab().getAttribute("aria-label")).toBe("Letra, Verso");
    scroll(1400);
    expect(tab().getAttribute("aria-label")).toBe("Letra, Coro");
    scroll(2100);
    expect(tab().getAttribute("aria-label")).toBe("Letra, Coro (2)");
  });

  it("opens the list with each part's first words, and goes to the one picked", () => {
    mount();
    fireEvent.click(tab());
    const items = within(screen.getByRole("menu", { name: "Partes de Letra" })).getAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual(["VersoUna línea", "CoroCanta", "Verso 2Otra", "Coro (2)Canta"]);
    expect(items[0].getAttribute("aria-current")).toBe("true");
    fireEvent.click(items[3]);
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo.mock.calls[0][0].top).toBe(2200 - 16);
    // The mark goes with the tap, before the page arrives.
    expect(tab().getAttribute("aria-label")).toBe("Letra, Coro (2)");
  });

  it("from another section the first tap goes back to the words, with no list", () => {
    mount();
    scroll(2650);
    expect(tab().getAttribute("aria-current")).toBeNull();
    into.mockClear();
    fireEvent.click(tab());
    expect(screen.queryByRole("menu")).toBeNull();
    expect(into.mock.instances).toContain(document.getElementById("letra"));
    expect(tab().getAttribute("aria-current")).toBe("location");
  });

  it("a song with no headings keeps its plain tab", () => {
    mount({ lyric: "Una línea\nOtra" });
    expect(screen.getByRole("link", { name: "Letra" }).getAttribute("href")).toBe("#letra");
  });

  it("a chart names its own parts, and one in plain text has none", () => {
    mount({ lyric, charts: [{ key: "G", content: "# Intro\n[G]\n# Puente\n[D]Brilla" }] });
    expect(tab().getAttribute("aria-label")).toBe("Letra, Intro");
    cleanup();
    mount({ lyric, charts: [{ key: "G", content: "# Intro\nG   D\n# Puente\nBrilla" }] });
    expect(screen.getByRole("link", { name: "Letra" })).toBeTruthy();
  });
});
