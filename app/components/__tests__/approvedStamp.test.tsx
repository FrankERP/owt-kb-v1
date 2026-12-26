/** @vitest-environment jsdom */
// «Aprobada» («Los momentos» E): one shine the first time this device has the whole stamp in view,
// still afterwards.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ApprovedStamp from "../ApprovedStamp";

let see: ((ratio: number) => void) | null = null;

const mount = (id: string | null) => {
  const { container } = render(<ApprovedStamp proposalId={id} label="Aprobada" />);
  return () => container.querySelector("[data-shine]") !== null;
};
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => {
  localStorage.clear();
  see = null;
  vi.useFakeTimers();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(cb: (entries: { intersectionRatio: number }[]) => void) { see = (r) => cb([{ intersectionRatio: r }]); }
    observe() {}
    disconnect() { see = null; }
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("waits until the whole stamp has been in view for a moment", () => {
  const shines = mount("p1");
  wait(5000);
  expect(shines()).toBe(false); // below the fold
  see!(0.5);
  wait(5000);
  expect(shines()).toBe(false);
  see!(1);
  wait(299);
  expect(shines()).toBe(false);
  see!(0.4); // scrolled away before it played: it is still owed
  wait(5000);
  expect(shines()).toBe(false);
  see!(1);
  wait(300);
  expect(shines()).toBe(true);
});

it("shines once per proposal on this device", () => {
  mount("p1");
  see!(1);
  wait(300);
  cleanup();
  mount("p1");
  expect(see).toBeNull();
  const other = mount("p2");
  see!(1);
  wait(300);
  expect(other()).toBe(true);
});

it("is a still stamp when the device keeps nothing", () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
  const shines = mount("p1");
  expect(see).toBeNull();
  expect(shines()).toBe(false);
});
