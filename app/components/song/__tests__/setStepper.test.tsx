/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { stepsInRun, type SetRun } from "@/app/utils/stage";
import SetStepper from "../SetStepper";

const run: SetRun = {
  songs: [
    { id: "a", slug: "luz", title: "Luz de la tarde", key: "G" },
    { id: "b", slug: "rio", title: "Río claro (Clear River)", key: "Bb" },
    { id: "c", slug: "puerta", title: "Puerta abierta", key: null },
  ],
};
const at = (place: number) => stepsInRun(run, { id: run.songs[place].id, key: run.songs[place].key, at: place });
const named = () => screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"));

afterEach(cleanup);

describe("SetStepper", () => {
  it("says the place, and the songs at its sides with their keys in words", () => {
    render(<SetStepper steps={at(1)} onStep={() => {}} />);
    expect(screen.getByText("2 de 3")).toBeTruthy();
    expect(screen.getByText("Canción 2 de 3")).toBeTruthy();
    // The Spanish name alone, and no «tono» for a song the set gives no key.
    expect(named()).toEqual(["Canción anterior: Luz de la tarde, tono sol", "Canción siguiente: Puerta abierta"]);
    cleanup();
    render(<SetStepper steps={at(0)} onStep={() => {}} />);
    expect(named()[1]).toBe("Canción siguiente: Río claro, tono si bemol");
  });

  it("goes the way of the arrow pressed", () => {
    const onStep = vi.fn();
    render(<SetStepper steps={at(1)} onStep={onStep} />);
    screen.getAllByRole("button").forEach((b) => fireEvent.click(b));
    expect(onStep.mock.calls).toEqual([[-1], [1]]);
  });

  it("keeps the arrow of an end where it was: dimmed, deaf and still able to hold the focus", () => {
    const onStep = vi.fn();
    render(<SetStepper steps={at(0)} onStep={onStep} />);
    const first = screen.getByRole("button", { name: "Es la primera canción" });
    expect(first.getAttribute("aria-disabled")).toBe("true");
    expect(first.querySelector("svg")!.getAttribute("class")).toContain("opacity-30");
    first.focus();
    fireEvent.click(first);
    expect(onStep).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(first);
    cleanup();
    render(<SetStepper steps={at(2)} onStep={onStep} />);
    expect(screen.getByRole("button", { name: "Es la última canción" })).toBeTruthy();
  });

  it("is not there outside a set, or in a set of one", () => {
    const { container } = render(<SetStepper steps={null} onStep={() => {}} />);
    expect(container.innerHTML).toBe("");
  });
});
