/** @vitest-environment jsdom */
//
// N-A1 D5b: the web «Actividad» counts the native app's use. A member who only uses the iPhone app has a
// `lastAppUse` and nothing else; the row must read «Activo», open, and say when the app was used, with «—»
// for the web visit and the sign-in. The status is by calendar days, as the iPhone's.

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ActivityPanel from "../ActivityPanel";

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function serve(rows: unknown[]) {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => rows })));
}

describe("ActivityPanel — app use (N-A1 D5b)", () => {
  it("an app-only member reads «Activo» and shows «Último uso de la app»", async () => {
    const used = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    serve([
      { _id: "m1", member_name: "Anel", lastSeen: null, lastLogin: null, lastAppUse: used, lastActive: used, loginCount: 0, events: [] },
    ]);
    const { container } = render(<ActivityPanel />);
    await waitFor(() => expect(screen.getByText("Anel")).not.toBeNull());
    const row = container.querySelector("[data-activity-row]") as HTMLElement;
    expect(row.textContent).toContain("Activo");
    // With only app use there is still detail to open.
    const button = row.querySelector("button") as HTMLButtonElement;
    expect(button).not.toBeNull();
    fireEvent.click(button);
    expect(row.textContent).toContain("Último uso de la app");
    expect(row.textContent).toContain("Última visita en la web");
    const dashes = (row.textContent ?? "").split("—").length - 1;
    expect(dashes).toBe(2);
  });

  it("names the retired wrap's sign-in, not its raw provider", async () => {
    const at = new Date().toISOString();
    serve([
      {
        _id: "m1", member_name: "Anel", lastSeen: null, lastLogin: at, lastAppUse: null, lastActive: at, loginCount: 1,
        events: [{ _id: "e1", timestamp: at, provider: "google-native" }],
      },
    ]);
    const { container } = render(<ActivityPanel />);
    await waitFor(() => expect(screen.getByText("Anel")).not.toBeNull());
    fireEvent.click(container.querySelector("[data-activity-row] button") as HTMLButtonElement);
    expect(container.textContent).toContain("Google (app anterior)");
    expect(container.textContent).not.toContain("google-native");
  });

  it("decides «Activo» by calendar days: 7 calendar days ago is still active, 8 is «Reciente»", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 10, 9, 0, 0)); // local 10 Dec, 09:00
    const sevenDays = new Date(2026, 11, 3, 1, 0, 0).toISOString(); // 7 calendar days, 7.33 elapsed
    const eightDays = new Date(2026, 11, 2, 23, 0, 0).toISOString(); // 8 calendar days, 7.42 elapsed
    serve([
      { _id: "a", member_name: "Anel", lastSeen: sevenDays, lastLogin: null, lastAppUse: null, lastActive: sevenDays, loginCount: 0, events: [] },
      { _id: "b", member_name: "Beto", lastSeen: eightDays, lastLogin: null, lastAppUse: null, lastActive: eightDays, loginCount: 0, events: [] },
    ]);
    const { container } = render(<ActivityPanel />);
    await waitFor(() => expect(screen.getByText("Beto")).not.toBeNull());
    const rows = [...container.querySelectorAll("[data-activity-row]")] as HTMLElement[];
    expect(rows[0].textContent).toContain("Anel");
    expect(rows[0].textContent).toContain("Activo");
    expect(rows[1].textContent).toContain("Beto");
    expect(rows[1].textContent).toContain("Reciente");
  });
});
