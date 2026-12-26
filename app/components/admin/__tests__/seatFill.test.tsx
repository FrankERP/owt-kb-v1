/** @vitest-environment jsdom */
// The solver's wait and its answer («Los momentos» H): time that passed, and the seats the answer
// filled, in order, inside the budget; nothing for a seat that was already there, for a run that
// failed, or under reduced motion.
import { act, cleanup, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MS } from "@/app/utils/motionPresets";
import ElapsedTime, { WaitNote } from "../ElapsedTime";
import { FILL_TOTAL_MS, fillDelay, useSeatFill } from "../useSeatFill";

type Seat = [row: string, column: string, member: string];
let animated: Array<{ member: string; delay: number }>;
let reduced: boolean;

beforeEach(() => {
  animated = [];
  reduced = false;
  vi.stubGlobal("matchMedia", () => ({ matches: reduced }));
  HTMLElement.prototype.animate = function (this: HTMLElement, _frames: unknown, options: unknown) {
    animated.push({ member: this.dataset.occupant!, delay: (options as { delay: number }).delay });
    return {} as Animation;
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  delete (HTMLElement.prototype as { animate?: unknown }).animate;
});

function Grid({ seats, pending }: { seats: Seat[]; pending: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useSeatFill(ref, pending);
  return (
    <div ref={ref}>
      {seats.map(([row, column, member]) => (
        <div key={`${row}${column}`} data-row-id={row} data-column-id={column}><span data-occupant={member}>{member}</span></div>
      ))}
    </div>
  );
}

const OLD: Seat[] = [["lead", "s1", "anel"]];
const NEW: Seat[] = [["lead", "s1", "anel"], ["lead", "s2", "beto"], ["bajo", "s1", "anel"], ["bajo", "s2", "caro"]];

it("fills only the seats the answer put there, in reading order", () => {
  const { rerender } = render(<Grid seats={OLD} pending={false} />);
  rerender(<Grid seats={OLD} pending />);
  expect(animated).toEqual([]);
  rerender(<Grid seats={NEW} pending={false} />);
  expect(animated).toEqual([{ member: "beto", delay: 0 }, { member: "anel", delay: 40 }, { member: "caro", delay: 80 }]);
});

it("moves nothing for a hand edit, a run that failed, or a reader who asked for no motion", () => {
  const { rerender } = render(<Grid seats={OLD} pending={false} />);
  rerender(<Grid seats={NEW} pending={false} />);
  rerender(<Grid seats={NEW} pending />);
  rerender(<Grid seats={NEW} pending={false} />);
  reduced = true;
  rerender(<Grid seats={OLD} pending />);
  rerender(<Grid seats={NEW} pending={false} />);
  expect(animated).toEqual([]);
});

it("a whole month ends under 600 ms, however many seats it has", () => {
  for (const n of [1, 2, 10, 120]) expect(fillDelay(n - 1, n) + MS.base).toBeLessThanOrEqual(FILL_TOTAL_MS);
  expect(FILL_TOTAL_MS).toBeLessThan(600);
});

it("the time is what passed, and a screen reader is not read each second", () => {
  vi.useFakeTimers();
  render(<ElapsedTime />);
  expect(screen.getByText("0:00").getAttribute("aria-hidden")).toBe("true");
  act(() => { vi.advanceTimersByTime(65_000); });
  expect(screen.getByText("1:05")).toBeTruthy();
});

it("says how long is normal, and after a minute that this is not", () => {
  vi.useFakeTimers();
  const { container } = render(<WaitNote />);
  act(() => { vi.advanceTimersByTime(59_000); });
  expect(container.textContent).toBe("Puede tardar hasta un minuto");
  act(() => { vi.advanceTimersByTime(1_000); });
  expect(container.textContent).toBe("Está tardando más de lo normal");
});
