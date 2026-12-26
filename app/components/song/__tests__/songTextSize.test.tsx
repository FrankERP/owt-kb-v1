/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import SongTextSize from "../SongTextSize";
import SongReadingHeader from "../SongReadingHeader";
import ChordChart from "../../ChordChart";
import { MotionProvider } from "../../ui/MotionProvider";
import { installMotionTestEnv } from "../../ui/__tests__/motionTestSetup";

installMotionTestEnv();
beforeEach(() => localStorage.clear());
afterEach(() => cleanup());

const smaller = () => screen.getByRole("button", { name: "Letra más chica" }) as HTMLButtonElement;
const bigger = () => screen.getByRole("button", { name: "Letra más grande" }) as HTMLButtonElement;

describe("SongTextSize", () => {
  it("steps the size, keeps it on the device and disables each end", () => {
    render(<SongTextSize />);
    fireEvent.click(smaller());
    expect(localStorage.getItem("owt-song-text")).toBe("0.9");
    expect([smaller().disabled, bigger().disabled]).toEqual([true, false]);
    for (let i = 0; i < 5; i++) fireEvent.click(bigger());
    expect(localStorage.getItem("owt-song-text")).toBe("1.75");
    expect([smaller().disabled, bigger().disabled]).toEqual([false, true]);
    cleanup();
    // The next song opens at the size this one was left at.
    render(<SongTextSize />);
    expect(bigger().disabled).toBe(true);
  });
});

describe("«Acordes» is remembered", () => {
  it("a chart opened later starts with the chords as they were left", () => {
    const chart = () => render(
      <MotionProvider>
        <SongReadingHeader title={<h2>Letra</h2>} chords />
        <ChordChart charts={[{ key: "G", content: "[G]Santo" }]} />
      </MotionProvider>,
    );
    const first = chart();
    expect(first.container.querySelector("[data-chord]")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tamaño de letra y acordes" }));
    fireEvent.click(screen.getByRole("switch", { name: "Mostrar acordes" }));
    cleanup();
    const next = chart();
    expect(next.container.querySelector("[data-chord]")).toBeNull();
    // With no chords on screen there is no key to step either.
    expect(screen.queryByRole("button", { name: "Subir medio tono" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Tamaño de letra y acordes" }));
    expect(screen.getByRole("switch", { name: "Mostrar acordes" }).getAttribute("aria-checked")).toBe("false");
  });
});
