/** @vitest-environment jsdom */
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import ChordChart from "../ChordChart";
import SongReadingHeader from "../song/SongReadingHeader";

afterEach(() => { cleanup(); localStorage.clear(); });

describe("ChordChart accessibility", () => {
  it("names duplicate chart selectors and exposes pressed state", () => {
    const { getByRole } = render(
      <ChordChart
        charts={[
          { key: "D", content: "[D]Santo" },
          { key: "D", content: "[D]Digno" },
        ]}
      />,
    );

    const first = getByRole("radio", { name: "D · versión 1 de 2" });
    const second = getByRole("radio", { name: "D · versión 2 de 2" });
    expect(first.getAttribute("aria-checked")).toBe("true");
    expect(second.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(second);
    expect(first.getAttribute("aria-checked")).toBe("false");
    expect(second.getAttribute("aria-checked")).toBe("true");
  });

  it("names the half-step buttons", () => {
    const { getByRole } = render(<ChordChart charts={[{ key: "C", content: "[C]Gloria" }]} />);

    expect(getByRole("button", { name: "Bajar medio tono" })).toBeTruthy();
    expect(getByRole("button", { name: "Subir medio tono" })).toBeTruthy();
  });

  it("names the chord visibility switch while preserving checked state", () => {
    const { getByRole } = render(<SongReadingHeader title={<h2>Letra</h2>} chords />);

    fireEvent.click(getByRole("button", { name: "Tamaño de letra y acordes" }));
    const toggle = getByRole("switch", { name: "Mostrar acordes" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });
});
