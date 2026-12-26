/** @vitest-environment jsdom */
// The countdown that keeps itself current («Los momentos» A). The words are `serviceCountdown`'s
// (`daysUntil.test.ts`); here: it moves by itself once a minute, only while the tab is visible, and the
// server's HTML never carries a minute the browser would contradict.
import { act, cleanup, render } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installMotionTestEnv } from "@/app/components/ui/__tests__/motionTestSetup";
import { CountdownChip, useServiceCountdown } from "../ServiceCountdown";

installMotionTestEnv();

function Label() {
  return <p>{useServiceCountdown("2026-07-05", "18:00")}</p>;
}
const hide = (hidden: boolean) => {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-07-05T23:30:20Z")); // 17:30 in CDMX
});
afterEach(() => {
  cleanup();
  hide(false);
  vi.useRealTimers();
});

it("moves with the minute, and leaves no timer behind", () => {
  const { container, unmount } = render(<Label />);
  expect(container.textContent).toBe("Empieza en 30 min");
  act(() => { vi.advanceTimersByTime(40_000); });
  expect(container.textContent).toBe("Empieza en 29 min");
  act(() => { vi.advanceTimersByTime(29 * 60_000); });
  expect(container.textContent).toBe("En curso");
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it("rests while the tab is hidden and catches up when it comes back", () => {
  const { container } = render(<Label />);
  act(() => hide(true));
  expect(vi.getTimerCount()).toBe(0);
  act(() => { vi.advanceTimersByTime(10 * 60_000); });
  expect(container.textContent).toBe("Empieza en 30 min");
  act(() => hide(false));
  expect(container.textContent).toBe("Empieza en 20 min");
});

it("the server says the day, never the minute", () => {
  expect(renderToString(<Label />)).toBe("<p>Hoy</p>");
});

it("the chip speaks up in the last hour and while it runs, and the server's is the quiet one", () => {
  const chip = <CountdownChip date="2026-07-05" time="18:00" />;
  expect(renderToString(chip)).toContain("text-ink-muted");
  const { container } = render(chip);
  const cls = () => container.firstElementChild!.className;
  expect(cls()).toMatch(/border-accent\/40.*text-accent/);
  act(() => { vi.advanceTimersByTime(30 * 60_000); });
  expect(container.textContent).toBe("En curso");
  expect(cls()).toMatch(/border-positive-fg\/40 bg-positive-fg\/15 text-positive-fg/);
  act(() => { vi.advanceTimersByTime(120 * 60_000); });
  expect(container.textContent).toBe("Hoy");
  expect(cls()).toContain("text-ink-muted");
});
