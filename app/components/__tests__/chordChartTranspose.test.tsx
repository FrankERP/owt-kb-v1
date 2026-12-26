/** @vitest-environment jsdom */
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import ChordChart from "../ChordChart";
import { TransposeProvider, useTransposeOptional } from "../song/TransposeProvider";
import { MotionProvider } from "../ui/MotionProvider";
import { installMotionTestEnv } from "../ui/__tests__/motionTestSetup";

installMotionTestEnv();
afterEach(() => cleanup());

const CHARTS = [{ key: "G", content: "[G]Santo [D]Dios" }];

const chords = (root: HTMLElement) =>
  Array.from(root.querySelectorAll("[data-chord]")).map((n) => n.textContent?.trim());
const readout = (root: HTMLElement) => root.querySelector("[data-key-readout] .font-display")?.textContent?.trim();
const chart = (root: HTMLElement) => root.querySelector("[data-chart]") as HTMLElement;
const BACK = /Volver al original/;

describe("ChordChart transposition", () => {
  it("steps the chart up and back with the ± pair, and the key itself is the way back", () => {
    const { container, getByRole, queryByRole } = render(
      <MotionProvider><ChordChart charts={CHARTS} /></MotionProvider>,
    );

    expect(chords(container)).toEqual(["G", "D"]);
    expect(readout(container)).toBe("G");
    expect(queryByRole("button", { name: BACK })).toBeNull();

    // Nothing animates on arrival; after a step the CHORDS do, upwards, and the chart and its words
    // are the same nodes they were.
    const before = chart(container);
    const words = container.querySelector("[data-line]")!.querySelectorAll(".whitespace-pre")[0];
    expect(container.querySelector(".animate-chord-up, .animate-chord-down")).toBeNull();

    fireEvent.click(getByRole("button", { name: "Subir medio tono" }));

    expect(chords(container)).toEqual(["A♭", "E♭"]);
    expect(readout(container)).toBe("A♭");
    expect(chart(container)).toBe(before);
    expect(words.isConnected).toBe(true);
    expect(container.querySelectorAll(".animate-chord-up")).toHaveLength(2);

    fireEvent.click(getByRole("button", { name: BACK }));

    expect(chords(container)).toEqual(["G", "D"]);
    expect(readout(container)).toBe("G");
    expect(queryByRole("button", { name: BACK })).toBeNull();
  });

  it("steps the chart down with the minus button", () => {
    const { container, getByRole } = render(
      <MotionProvider><ChordChart charts={CHARTS} /></MotionProvider>,
    );

    fireEvent.click(getByRole("button", { name: "Bajar medio tono" }));
    expect(chords(container)).toEqual(["F♯", "C♯"]);
    expect(readout(container)).toBe("F♯");
    expect(container.querySelectorAll(".animate-chord-down")).toHaveLength(2);
  });

  it("takes its transposition from the provider when one is present", () => {
    function Sibling() {
      const t = useTransposeOptional();
      return <button type="button" onClick={() => t?.setSemitones(2)}>dos</button>;
    }

    const { container, getByText } = render(
      <MotionProvider>
        <TransposeProvider nativeKey="G">
          <Sibling />
          <ChordChart charts={CHARTS} />
        </TransposeProvider>
      </MotionProvider>,
    );

    fireEvent.click(getByText("dos"));
    expect(chords(container)).toEqual(["A", "E"]);
    expect(readout(container)).toBe("A");
  });

  it("opens in the service's key: the version written in it, else the first one moved to it", () => {
    const two = [...CHARTS, { key: "A", content: "[A]Santo [E]Dios" }];
    const written = render(<MotionProvider><ChordChart charts={two} defaultKey="A" /></MotionProvider>);
    expect(chords(written.container)).toEqual(["A", "E"]);
    expect(written.queryByRole("button", { name: BACK })).toBeNull();
    cleanup();
    const moved = render(<MotionProvider><ChordChart charts={CHARTS} defaultKey="A" /></MotionProvider>);
    expect(chords(moved.container)).toEqual(["A", "E"]);
    // It is in the service's key already: ↺ shows once it leaves it, and goes back to it.
    expect(moved.queryByRole("button", { name: /Volver al/ })).toBeNull();
    fireEvent.click(moved.getByRole("button", { name: "Subir medio tono" }));
    fireEvent.click(moved.getByRole("button", { name: "Tono B♭. Volver al tono del servicio, A" }));
    expect(chords(moved.container)).toEqual(["A", "E"]);
  });

  it("a chart saved with no content leaves the page standing", () => {
    const broken = [{ key: "G", content: null as unknown as string }, ...CHARTS];
    const { container } = render(<MotionProvider><ChordChart charts={broken} defaultKey="A" /></MotionProvider>);
    expect(chords(container)).toEqual(["A", "E"]);
  });

  it("changing version moves the page's one key with it, so the hero and the chart agree", () => {
    const two = [...CHARTS, { key: "A", content: "[A]Santo [E]Dios" }];
    const Sounding = () => <p data-testid="hero">{useTransposeOptional()?.soundingKey}</p>;
    const { container, getByRole, getByTestId } = render(
      <MotionProvider>
        {/* What the page renders for `?tono=A`. */}
        <TransposeProvider nativeKey="A">
          <Sounding />
          <ChordChart charts={two} defaultKey="A" />
        </TransposeProvider>
      </MotionProvider>,
    );
    fireEvent.click(getByRole("radio", { name: /versión 1 de 2/ }));
    expect(getByTestId("hero").textContent).toBe("G");
    expect(chords(container)).toEqual(["G", "D"]);
    expect(readout(container)).toBe("G");
    fireEvent.click(getByRole("button", { name: "Subir medio tono" }));
    expect(getByTestId("hero").textContent).toBe("Ab");
    expect(chords(container)).toEqual(["A♭", "E♭"]);
  });
});
