/** @vitest-environment jsdom */
// Dragging a row to another place («Una sola Backstage» I). jsdom lays nothing out, so the geometry is
// tested as plain numbers and the gesture over rows whose boxes are given.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reorderShift, reorderTarget, reorderTilt, useReorder } from "../useReorder";

// Three rows of 60, 80 and 60 px, 10 apart.
const ROWS = [{ top: 0, height: 60 }, { top: 70, height: 80 }, { top: 160, height: 60 }];

describe("the geometry", () => {
  it("takes a neighbour's place past its middle, and not before", () => {
    expect(reorderTarget(ROWS, 0, 49)).toBe(0); // its foot at 109, the middle at 110
    expect(reorderTarget(ROWS, 0, 51)).toBe(1);
    expect(reorderTarget(ROWS, 0, 900)).toBe(2);
    expect(reorderTarget(ROWS, 2, -51)).toBe(1);
    expect(reorderTarget(ROWS, 2, -900)).toBe(0);
  });

  it("leaves the rows exactly where the new order lays them out", () => {
    for (const [from, to] of [[0, 2], [2, 0], [0, 1], [1, 0], [1, 2], [1, 1]]) {
      const order = [0, 1, 2];
      order.splice(to, 0, ...order.splice(from, 1));
      let top = 0;
      for (const i of order) {
        expect(ROWS[i].top + reorderShift(ROWS, from, to, i), `${from}→${to}, row ${i}`).toBe(top);
        top += ROWS[i].height + 10;
      }
    }
  });

  it("leans at most two degrees", () => {
    expect(reorderTilt(0)).toBe(0);
    expect(reorderTilt(0.3)).toBeCloseTo(0.5);
    expect([reorderTilt(50), reorderTilt(-50)]).toEqual([2, -2]);
  });
});

describe("the gesture", () => {
  const onMove = vi.fn();
  function List() {
    const { list, handle } = useReorder(onMove);
    return (
      <div ref={list}>
        {["a", "b", "c"].map((k, i) => (
          <div key={k} data-reorder-row="" data-testid={k}><span {...handle(i)}>{`grip ${k}`}</span></div>
        ))}
      </div>
    );
  }
  let reduced = false;
  beforeEach(() => {
    vi.useFakeTimers();
    onMove.mockReset();
    reduced = false;
    vi.stubGlobal("matchMedia", () => ({ matches: reduced }));
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const box = ROWS["abc".indexOf(this.dataset.testid ?? "-")] ?? { top: 0, height: 0 };
      return { ...box, bottom: box.top + box.height, left: 0, right: 0, width: 0, x: 0, y: box.top, toJSON: () => null } as DOMRect;
    });
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  // Far from both edges of the 768 px window, so nothing scrolls.
  const pick = () => { render(<List />); fireEvent.pointerDown(screen.getByText("grip a"), { button: 0, clientY: 300 }); };
  const drag = (y: number) => act(() => {
    fireEvent.pointerMove(screen.getByText("grip a"), { clientY: y });
    vi.advanceTimersByTime(20);
  });
  const drop = () => act(() => { fireEvent.pointerUp(screen.getByText("grip a")); });

  it("lifts the row, makes room for it, and changes the list once, when it has settled", () => {
    pick();
    expect(screen.getByTestId("a").style.scale).toBe("1.02");
    drag(360);
    expect(screen.getByTestId("b").style.translate).toBe("0 -70px");
    expect(screen.getByTestId("c").style.translate).toBe("0 0px");
    drop();
    expect(onMove).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(200); });
    expect(onMove.mock.calls).toEqual([[0, 1]]);
    for (const k of ["a", "b", "c"]) expect(screen.getByTestId(k).getAttribute("style") ?? "").toBe("");
  });

  it("Escape puts it back and reaches nobody else", () => {
    const outside = vi.fn();
    document.addEventListener("keydown", outside, true);
    pick();
    drag(360);
    fireEvent.keyDown(document.body, { key: "Escape" });
    act(() => { vi.advanceTimersByTime(200); });
    expect(onMove).not.toHaveBeenCalled();
    expect(outside).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(outside).toHaveBeenCalledTimes(1);
    document.removeEventListener("keydown", outside, true);
  });

  it("under reduced motion nothing lifts, leans or glides: the others are simply there", () => {
    reduced = true;
    pick();
    drag(360);
    const a = screen.getByTestId("a").style;
    expect([a.scale, a.rotate, a.transition]).toEqual(["", "", "none"]);
    expect(screen.getByTestId("b").style.transition).toBe("none");
    expect(screen.getByTestId("b").style.translate).toBe("0 -70px");
    drop();
    expect(onMove.mock.calls).toEqual([[0, 1]]);
  });

  it("a press near the edge that never moves neither scrolls nor moves anything", () => {
    render(<List />);
    const page = document.documentElement;
    page.scrollTop = 0;
    fireEvent.pointerDown(screen.getByText("grip a"), { button: 0, clientY: 760 });
    act(() => { vi.advanceTimersByTime(400); });
    drag(763); // a finger is never quite still
    drop();
    act(() => { vi.advanceTimersByTime(200); });
    expect(page.scrollTop).toBe(0);
    expect(onMove).not.toHaveBeenCalled();
  });

  it("scrolls at the edge by the clock, and only until the row is over the last place", () => {
    render(<List />);
    const page = document.documentElement;
    page.scrollTop = 0;
    fireEvent.pointerDown(screen.getByText("grip a"), { button: 0, clientY: 740 });
    fireEvent.pointerMove(screen.getByText("grip a"), { clientY: 750 });
    act(() => { vi.advanceTimersByTime(100); });
    expect(page.scrollTop).toBeGreaterThan(35); // 0.48 px a ms
    expect(page.scrollTop).toBeLessThan(55);
    act(() => { vi.advanceTimersByTime(5000); });
    // The last row's foot is 160 px under the first's: the row stops there, and so does the scroll.
    expect(screen.getByTestId("a").style.translate).toBe("0 160px");
    expect(page.scrollTop).toBeLessThan(165);
    page.scrollTop = 0;
  });

  it("a right button drags nothing", () => {
    render(<List />);
    fireEvent.pointerDown(screen.getByText("grip a"), { button: 2, clientY: 300 });
    expect(screen.getByTestId("a").style.scale).toBe("");
  });
});
