/** @vitest-environment jsdom */
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SeekBar from "../SeekBar";

const realRect = Element.prototype.getBoundingClientRect;
beforeEach(() => {
  Element.prototype.getBoundingClientRect = () => ({ left: 0, width: 200, top: 0, height: 40, right: 200, bottom: 40, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
});
afterEach(() => {
  cleanup();
  Element.prototype.getBoundingClientRect = realRect;
});

const at = (x: number) => ({ clientX: x, isPrimary: true, pointerId: 1, button: 0 });

describe("dragging a seek control", () => {
  it("shows the time under the finger and moves the sound once, on release", () => {
    const onSeek = vi.fn();
    const { getByRole, queryByText } = render(<SeekBar progress={0.1} duration={200} label="Posición" onSeek={onSeek} />);
    const bar = getByRole("button", { name: "Posición" });
    fireEvent.pointerDown(bar, at(50));
    fireEvent.pointerMove(bar, at(100));
    expect(queryByText("1:40")).toBeTruthy();
    expect(onSeek).not.toHaveBeenCalled();
    fireEvent.pointerUp(bar, at(100));
    fireEvent.click(bar, { clientX: 100, detail: 1 });
    expect(onSeek.mock.calls).toEqual([[0.5]]);
    expect(queryByText("1:40")).toBeNull();
  });

  it("a swipe the page took back seeks nothing, and a move with no press is nobody's drag", () => {
    const onSeek = vi.fn();
    const { getByRole } = render(<SeekBar progress={0.1} duration={200} label="Posición" onSeek={onSeek} />);
    const bar = getByRole("button", { name: "Posición" });
    fireEvent.pointerMove(bar, at(100));
    fireEvent.pointerDown(bar, at(50));
    fireEvent.pointerCancel(bar, at(50));
    fireEvent.pointerUp(bar, at(50));
    expect(onSeek).not.toHaveBeenCalled();
  });

  it("stays inside the track, and draws the part being repeated", () => {
    const onSeek = vi.fn();
    const { container, getByRole } = render(<SeekBar progress={0.1} duration={200} label="Posición" onSeek={onSeek} loop={{ a: 50, b: 100 }} />);
    const bar = getByRole("button", { name: "Posición" });
    fireEvent.pointerDown(bar, at(50));
    fireEvent.pointerUp(bar, at(50));
    fireEvent.pointerDown(bar, at(50));
    fireEvent.pointerMove(bar, at(900));
    fireEvent.pointerUp(bar, at(900));
    expect(onSeek.mock.calls).toEqual([[0.25], [1]]);
    const part = container.querySelector<HTMLElement>("[data-loop]")!;
    expect([part.style.left, part.style.width]).toEqual(["25%", "25%"]);
  });
});
