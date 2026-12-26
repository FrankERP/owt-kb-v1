/** @vitest-environment jsdom */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMotionTestEnv } from "./motionTestSetup";
import { MotionProvider } from "../MotionProvider";
import { clearOfFoot, TOAST_ACTION_MS, TOAST_MS, ToastProvider, useToast } from "../Toast";

installMotionTestEnv();
afterEach(() => { cleanup(); document.body.innerHTML = ""; vi.useRealTimers(); });
beforeEach(() => vi.useFakeTimers());

function Trigger({ opts }: { opts: Parameters<ReturnType<typeof useToast>["toast"]>[0] }) {
  const { toast } = useToast();
  return <button onClick={() => toast(opts)}>go</button>;
}
const wrap = (ui: React.ReactNode) => render(<MotionProvider><ToastProvider>{ui}</ToastProvider></MotionProvider>);

describe("where it stands", () => {
  const phone = { width: 390, height: 800 };
  const stack = { left: 16, right: 374, height: 48 };
  const foot = (top: number, height: number, left = 0, right = 390) => ({ top, height, bottom: top + height, left, right });

  it("over the tab bar, and over the bar that stands on it", () => {
    expect(clearOfFoot([], phone, stack)).toBe(0);
    expect(clearOfFoot([foot(736, 64)], phone, stack)).toBe(64);
    expect(clearOfFoot([foot(660, 76), foot(736, 64)], phone, stack)).toBe(140);
  });

  it("not over what it does not touch: a bar at rest up the page, one hidden, a button to one side", () => {
    expect(clearOfFoot([foot(300, 76)], phone, stack)).toBe(0);
    expect(clearOfFoot([foot(0, 0)], phone, stack)).toBe(0);
    expect(clearOfFoot([foot(720, 56, 1360, 1416)], { width: 1440, height: 800 }, { left: 496, right: 944, height: 48 })).toBe(0);
  });

  it("over a floating button in its way", () => {
    expect(clearOfFoot([foot(720, 56, 318, 374)], phone, stack)).toBe(80);
  });
});

describe("Toast", () => {
  it("shows a status toast and removes it after its duration", () => {
    // No `waitFor` here: with fake timers, its internal polling never fires (the
    // interval it schedules is itself faked), so it hangs rather than resolving
    // on its first, already-true check. `skipAnimations` makes the exit complete
    // in the same tick as the timer, so a direct assertion is enough.
    wrap(<Trigger opts={{ message: "Guardado", tone: "ok" }} />);
    fireEvent.click(screen.getByText("go"));
    expect(screen.getByRole("status").textContent).toContain("Guardado");
    act(() => { vi.advanceTimersByTime(TOAST_MS); });
    // The polite region persists (M0b-2) — a toast leaving clears its own text,
    // not the always-mounted region itself.
    expect(screen.queryByText("Guardado")).toBeNull();
  });

  it("one with something to press stays longer", () => {
    wrap(<Trigger opts={{ message: "Se quitó", tone: "info", action: { label: "Deshacer", onClick: () => {} } }} />);
    fireEvent.click(screen.getByText("go"));
    act(() => { vi.advanceTimersByTime(TOAST_MS); });
    expect(screen.getByText("Se quitó")).toBeTruthy();
    act(() => { vi.advanceTimersByTime(TOAST_ACTION_MS - TOAST_MS); });
    expect(screen.queryByText("Se quitó")).toBeNull();
  });

  it.each([["ok", "check"], ["info", "info"], ["error", "warning"]] as const)("only good news wears the check (%s)", (tone, icon) => {
    wrap(<Trigger opts={{ message: "Algo", tone }} />);
    fireEvent.click(screen.getByText("go"));
    expect(document.querySelector("[data-toast-root] [data-icon]")!.getAttribute("data-icon")).toBe(icon);
  });

  it("an error toast is an alert", () => {
    wrap(<Trigger opts={{ message: "Error al guardar", tone: "error" }} />);
    fireEvent.click(screen.getByText("go"));
    expect(screen.getByRole("alert").textContent).toContain("Error al guardar");
  });

  it("hold keeps the toast until dismissed", () => {
    wrap(<Trigger opts={{ message: "Verifica", tone: "ok", hold: true }} />);
    fireEvent.click(screen.getByText("go"));
    act(() => { vi.advanceTimersByTime(60000); });
    expect(screen.getByRole("status").textContent).toContain("Verifica");
  });

  it("renders an action and runs it", () => {
    const onClick = vi.fn();
    wrap(<Trigger opts={{ message: "Cambios sin verificar", tone: "ok", hold: true, action: { label: "Recargar", onClick } }} />);
    fireEvent.click(screen.getByText("go"));
    fireEvent.click(screen.getByRole("button", { name: "Recargar" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("portals outside the app root so it stays usable while a dialog inerts the page", () => {
    wrap(<Trigger opts={{ message: "Hola", tone: "ok" }} />);
    fireEvent.click(screen.getByText("go"));
    const root = document.querySelector("[data-toast-root]");
    expect(root).not.toBeNull();
    const viewport = root!.querySelector("[role=status]");
    expect(viewport).not.toBeNull();
    expect(root!.closest("[data-cue-app-root]")).toBeNull();
    // Viewport uses max() to clear the bar's height when present, and the inset when absent.
    const styleAttr = viewport!.getAttribute("style");
    expect(styleAttr).toBeTruthy();
    expect(styleAttr).toContain("max(");
  });

  it("caps the stack at three, dropping the oldest", () => {
    function FourTriggers() {
      const { toast } = useToast();
      return (
        <>
          <button onClick={() => toast({ message: "Uno", tone: "ok", hold: true })}>one</button>
          <button onClick={() => toast({ message: "Dos", tone: "ok", hold: true })}>two</button>
          <button onClick={() => toast({ message: "Tres", tone: "ok", hold: true })}>three</button>
          <button onClick={() => toast({ message: "Cuatro", tone: "ok", hold: true })}>four</button>
        </>
      );
    }
    wrap(<FourTriggers />);
    fireEvent.click(screen.getByText("one"));
    fireEvent.click(screen.getByText("two"));
    fireEvent.click(screen.getByText("three"));
    fireEvent.click(screen.getByText("four"));
    // The region itself is a single always-mounted element (M0b-2); count the
    // individual toast items inside it instead.
    const visible = document.querySelectorAll('[data-toast-root] .pointer-events-auto');
    expect(visible).toHaveLength(3);
    expect(screen.queryByText("Uno")).toBeNull();
    expect(screen.getByText("Dos")).toBeTruthy();
    expect(screen.getByText("Tres")).toBeTruthy();
    expect(screen.getByText("Cuatro")).toBeTruthy();
  });

  it("keeps a polite live region mounted with zero toasts, so the first toast is announced", () => {
    render(<ToastProvider><span /></ToastProvider>);
    const region = document.querySelector('[data-toast-root] [role="status"]');
    expect(region).not.toBeNull();
    expect(region?.getAttribute("aria-live")).toBe("polite");
    expect(document.querySelector('[data-toast-root] [role="alert"]')).not.toBeNull();
  });
});
