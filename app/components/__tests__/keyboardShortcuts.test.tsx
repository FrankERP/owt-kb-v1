/** @vitest-environment jsdom */
// The keyboard presses what is already on the page: the chart's own buttons, the library's own field, the player.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CueDialogProvider } from "@/app/components/ui/CueDialogProvider";
import { MotionProvider } from "@/app/components/ui/MotionProvider";
import { installMotionTestEnv } from "@/app/components/ui/__tests__/motionTestSetup";

installMotionTestEnv();
const h = vi.hoisted(() => ({ togglePlay: vi.fn(), track: null as object | null, stage: null as object | null, ministries: ["worship"] }));
vi.mock("@/app/context/PlayerContext", () => ({ usePlayer: () => ({ player: { track: h.track }, togglePlay: h.togglePlay }) }));
vi.mock("@/app/context/StageContext", () => ({ useStage: () => ({ stage: h.stage }) }));
vi.mock("next-auth/react", () => ({ useSession: () => ({ data: { user: { role: "member", ministries: h.ministries } } }) }));

import KeyboardShortcuts from "../KeyboardShortcuts";
import KeyStepper from "../song/KeyStepper";

const none = window.matchMedia;
const step = vi.fn();
beforeAll(async () => { await import("@/app/components/ui/motionFeatures"); });
beforeEach(() => {
  Object.assign(h, { track: { url: "x" }, stage: null, ministries: ["worship"] });
  h.togglePlay.mockReset();
  step.mockReset();
  window.matchMedia = ((q: string) => ({ ...none(q), matches: q === "(pointer: fine)" })) as typeof window.matchMedia;
});
afterEach(() => { cleanup(); window.matchMedia = none; });

const mount = (children?: React.ReactNode) =>
  render(<MotionProvider><CueDialogProvider>{children}<KeyboardShortcuts /></CueDialogProvider></MotionProvider>);
const stepper = <KeyStepper soundingKey="G" home={{ key: "G", service: false }} capo={null} onStep={step} onReset={() => {}} />;
const key = (k: string, target: Element = document.body) => fireEvent.keyDown(target, { key: k });

describe("KeyboardShortcuts", () => {
  it("+ and − press the chart's own half steps, and leave the page alone where there is no chart", () => {
    mount(stepper);
    expect(key("+")).toBe(false);
    key("-");
    expect(step.mock.calls).toEqual([[1], [-1]]);
    cleanup();
    mount();
    expect(key("+")).toBe(true);
  });
  it("a chart folded away is not the one on screen", () => {
    mount(<div inert>{stepper}</div>);
    key("+");
    expect(step).not.toHaveBeenCalled();
  });
  it("Space plays and pauses, once per press, and scrolls as ever with no mix", () => {
    mount(<button type="button">Otro</button>);
    expect(key(" ")).toBe(false);
    expect(h.togglePlay).toHaveBeenCalledTimes(1);
    key(" ", screen.getByText("Otro"));
    expect(h.togglePlay).toHaveBeenCalledTimes(1);
    cleanup();
    h.track = null;
    mount();
    expect(key(" ")).toBe(true);
  });
  it("«/» focuses the library's field there, and follows a real link to it from any other page", () => {
    mount(<input id="buscar" type="search" />);
    key("/");
    expect(document.activeElement?.id).toBe("buscar");
    // Typed in the field, it is a letter like any other.
    expect(key("/", document.activeElement!)).toBe(true);
    cleanup();
    mount();
    const link = document.querySelector<HTMLAnchorElement>('a[href="/biblioteca#buscar"]')!;
    const clicked = vi.fn((e: Event) => e.preventDefault());
    link.addEventListener("click", clicked);
    key("/");
    expect(clicked).toHaveBeenCalledTimes(1);
  });
  it("offers no songs to someone who is not in Alabanza", () => {
    h.ministries = ["kids"];
    mount();
    expect(key("/")).toBe(true);
    key("?");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("«?» lists them, in a dialog where the other keys rest", async () => {
    mount(stepper);
    await act(async () => { key("?"); });
    expect(screen.getByRole("dialog", { name: "Atajos de teclado" }).textContent).toContain("Subir o bajar el tono");
    key("+");
    key(" ");
    expect(step).not.toHaveBeenCalled();
    expect(h.togglePlay).not.toHaveBeenCalled();
  });
  it("answers nothing in Atril, nor on a device with no mouse", () => {
    h.stage = {};
    mount(stepper);
    key("+");
    key(" ");
    cleanup();
    h.stage = null;
    window.matchMedia = none;
    mount(stepper);
    key("+");
    key(" ");
    expect(step).not.toHaveBeenCalled();
    expect(h.togglePlay).not.toHaveBeenCalled();
  });
});
