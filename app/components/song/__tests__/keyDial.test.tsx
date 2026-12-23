/** @vitest-environment jsdom */
// The hero key: a dial that reads the SOUNDING key and opens the 12-key drawer.
// Covers `KeyDial` on its own and `SongHeroPills`, which owns the disclosure —
// the two halves are one control and a test of either alone would not see the
// wiring between them.
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import KeyDial from "../KeyDial";
import SongHeroPills from "../SongHeroPills";
import { TransposeProvider, useTransposeOptional } from "../TransposeProvider";
import { MotionProvider } from "../../ui/MotionProvider";
import { installMotionTestEnv } from "../../ui/__tests__/motionTestSetup";

installMotionTestEnv();
afterEach(() => cleanup());

function Stepper() {
  const t = useTransposeOptional();
  return (
    <button type="button" onClick={() => t?.setSemitones(2)}>
      dos
    </button>
  );
}

function Probe() {
  const t = useTransposeOptional();
  return <p data-testid="semitones">{t?.semitones ?? "—"}</p>;
}

describe("KeyDial", () => {
  it("reads the sounding key and follows the provider", () => {
    const { container, getByRole, getByText } = render(
      <MotionProvider>
        <TransposeProvider nativeKey="G">
          <KeyDial open={false} onToggle={() => {}} controls="song-transposer" keyLabel="G" />
          <Stepper />
        </TransposeProvider>
      </MotionProvider>,
    );

    // The hero key wears the 48 px ring (ADR-0070), not the sheet's `.brand-key-dial`
    // badge — so the dial is found by what it IS, a button named after its key.
    const dial = getByRole("button", { name: /Tonalidad G/ });
    expect(dial.textContent).toContain("G");
    expect(dial.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(getByText("dos"));
    expect(getByRole("button", { name: /Tonalidad A/ }).textContent).toContain("A");
    expect(container.querySelector(".brand-key-dial")).toBeNull();
  });

  it("points at the drawer it opens", () => {
    const { getByRole } = render(
      <MotionProvider>
        <TransposeProvider nativeKey="G">
          <KeyDial open onToggle={() => {}} controls="song-transposer" keyLabel="G" />
        </TransposeProvider>
      </MotionProvider>,
    );
    const dial = getByRole("button", { name: /Transponer/ });
    expect(dial.getAttribute("aria-expanded")).toBe("true");
    expect(dial.getAttribute("aria-controls")).toBe("song-transposer");
  });
});

describe("SongHeroPills", () => {
  it("leaves the key a static badge when the song carries no ChordPro chart", () => {
    const { getByText, queryByRole } = render(
      <MotionProvider>
        <TransposeProvider nativeKey="G">
          <SongHeroPills keyLabel="G" bpm={null} timeSig="4/4" transposable={false} />
        </TransposeProvider>
      </MotionProvider>,
    );

    expect(queryByRole("radiogroup")).toBeNull();
    expect(queryByRole("button", { name: /Tonalidad/ })).toBeNull();
    const badge = getByText("G");
    expect(badge.tagName).toBe("SPAN");
    // Same ring the dial wears — a static key is not a different-looking key.
    expect(badge.className).toContain("min-h-[48px]");
    expect(badge.className).toContain("font-display");
  });

  it("says the song's own key beside a service's key, on the badge and on the dial, only while they differ", () => {
    const pills = (transposable: boolean, semitones: number) =>
      render(
        <MotionProvider>
          <TransposeProvider nativeKey="A" initialSemitones={semitones}>
            <SongHeroPills keyLabel="A" originalKey="A" bpm={null} timeSig={null} transposable={transposable} />
          </TransposeProvider>
        </MotionProvider>,
      );
    const badge = pills(false, 10);
    expect(badge.container.textContent).toBe("Gorig. A");
    cleanup();
    const dial = pills(true, 10);
    expect(dial.getByRole("button", { name: "Tonalidad G (original A). Transponer" })).toBeTruthy();
    cleanup();
    expect(pills(true, 0).queryByText(/orig\./)).toBeNull();
  });

  it("opens the drawer from the dial and transposes the shared seat", () => {
    const { getByRole, getByTestId } = render(
      <MotionProvider>
        <TransposeProvider nativeKey="G">
          <SongHeroPills keyLabel="G" bpm={null} timeSig={null} transposable />
          <Probe />
        </TransposeProvider>
      </MotionProvider>,
    );

    const dial = getByRole("button", { name: /Transponer/ });
    expect(dial.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(dial);
    expect(dial.getAttribute("aria-expanded")).toBe("true");

    const group = getByRole("radiogroup", { name: "Transponer a" });
    expect(group).toBeTruthy();

    fireEvent.click(getByRole("radio", { name: "A" }));
    expect(getByTestId("semitones").textContent).toBe("2");
  });

  it("keeps a flat's spelling — the group's uppercase would read «EB»", () => {
    const { getByRole } = render(
      <MotionProvider>
        <TransposeProvider nativeKey="G">
          <SongHeroPills keyLabel="G" bpm={null} timeSig={null} transposable />
        </TransposeProvider>
      </MotionProvider>,
    );

    fireEvent.click(getByRole("button", { name: /Transponer/ }));
    const flat = getByRole("radio", { name: "E♭" });
    expect(flat.textContent).toBe("E♭");
    expect(flat.querySelector("span.normal-case")?.textContent).toBe("E♭");
  });

  it("arms the dial over a plain-text chart when mixes exist in more than one key, and marks those keys", () => {
    const { getByRole, queryByRole, rerender } = render(
      <MotionProvider>
        <TransposeProvider nativeKey="G">
          <SongHeroPills keyLabel="G" bpm={null} timeSig={null} transposable={false} mixTones={["G"]} />
        </TransposeProvider>
      </MotionProvider>,
    );
    expect(queryByRole("button", { name: /Transponer/ })).toBeNull();
    rerender(
      <MotionProvider>
        <TransposeProvider nativeKey="G">
          <SongHeroPills keyLabel="G" bpm={null} timeSig={null} transposable={false} mixTones={["Gb", "G", "Ab"]} />
        </TransposeProvider>
      </MotionProvider>,
    );
    fireEvent.click(getByRole("button", { name: /Transponer/ }));
    expect(getByRole("radio", { name: "G (original), con mix de ensayo" })).toBeTruthy();
    expect(getByRole("radio", { name: "F♯, con mix de ensayo" })).toBeTruthy();
    expect(getByRole("radio", { name: "A" })).toBeTruthy();
  });
});
