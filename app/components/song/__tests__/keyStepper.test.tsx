/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import KeyStepper from "../KeyStepper";
import { MotionProvider } from "../../ui/MotionProvider";
import { installMotionTestEnv } from "../../ui/__tests__/motionTestSetup";

installMotionTestEnv();
afterEach(cleanup);

describe("KeyStepper", () => {
  const row = (soundingKey: string, onReset = vi.fn()) => (
    <MotionProvider>
      <KeyStepper soundingKey={soundingKey} home={{ key: "G", service: false }} capo={{ fret: 1, shapeKey: "G" }} onStep={vi.fn()} onReset={onReset} />
    </MotionProvider>
  );

  it("keeps the same controls and the same caption when the key moves; only ↺ appears, out of the flow", () => {
    const { container, rerender } = render(row("G"));
    const shape = () => Array.from(container.querySelector("div")!.children, (n) => n.tagName).join();
    const key = () => container.querySelector("[data-key-readout]")!;
    const atRest = shape();
    expect(key().lastElementChild!.textContent).toBe("capo 1 · G");
    expect(container.querySelector("[data-icon=undo]")).toBeNull();
    const reset = vi.fn();
    rerender(row("Ab", reset));
    expect(shape()).toBe(atRest);
    expect(key().lastElementChild!.textContent).toBe("capo 1 · G");
    expect(container.querySelector("[data-icon=undo]")!.getAttribute("class")).toContain("absolute");
    fireEvent.click(screen.getByRole("button", { name: "Tono A♭. Volver al original, G" }));
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
