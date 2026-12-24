// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import {
  __resetUnsavedGuardForTests,
  confirmLeaveIfUnsaved,
  hasUnsavedWork,
  useUnsavedGuard,
} from "../useUnsavedGuard";

function Holder({ dirty }: { dirty: boolean }) {
  useUnsavedGuard(dirty);
  return <a href="/schedule">Agenda</a>;
}

afterEach(() => {
  cleanup();
  __resetUnsavedGuardForTests();
  vi.restoreAllMocks();
});

describe("useUnsavedGuard", () => {
  it("registers only while dirty, and unmounting clears it", () => {
    const { rerender, unmount } = render(<Holder dirty={false} />);
    expect(hasUnsavedWork()).toBe(false);
    rerender(<Holder dirty />);
    expect(hasUnsavedWork()).toBe(true);
    unmount();
    expect(hasUnsavedWork()).toBe(false);
  });

  it("confirmLeaveIfUnsaved does not ask when nothing is unsaved", () => {
    const confirm = vi.spyOn(window, "confirm");
    expect(confirmLeaveIfUnsaved()).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("confirmLeaveIfUnsaved asks, and goes by the answer", () => {
    render(<Holder dirty />);
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    expect(confirmLeaveIfUnsaved()).toBe(false);
    expect(confirmLeaveIfUnsaved()).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("cancels an in-app link click when the person says no", () => {
    const { getByText } = render(<Holder dirty />);
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    act(() => { getByText("Agenda").dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
  });

  it("lets the click through when the person says yes, and never asks when clean", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { getByText, rerender } = render(<Holder dirty />);
    const yes = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    act(() => { getByText("Agenda").dispatchEvent(yes); });
    expect(yes.defaultPrevented).toBe(false);
    rerender(<Holder dirty={false} />);
    confirm.mockClear();
    const clean = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    act(() => { getByText("Agenda").dispatchEvent(clean); });
    expect(confirm).not.toHaveBeenCalled();
  });

  it("ignores a modified click (new tab)", () => {
    const { getByText } = render(<Holder dirty />);
    const confirm = vi.spyOn(window, "confirm");
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, metaKey: true });
    act(() => { getByText("Agenda").dispatchEvent(event); });
    expect(confirm).not.toHaveBeenCalled();
  });
});
