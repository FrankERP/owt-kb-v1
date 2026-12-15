/** @vitest-environment jsdom */
// MA1 D8: the one-time notice on `/` shows only on `{ show: true }`, stays open until the dismissal
// saves, and says so when it did not. Plus the web's service-view call and its 30-minute throttle.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ActivityNotice from "../ActivityNotice";
import { recordServiceView } from "../recordServiceView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubFetch(answers: Array<{ ok: boolean; body?: unknown } | Error>) {
  const fetchMock = vi.fn(async () => {
    const next = answers.shift();
    if (!next) throw new Error("unexpected fetch");
    if (next instanceof Error) throw next;
    return { ok: next.ok, json: async () => next.body } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("ActivityNotice", () => {
  it("shows nothing unless the server says show", async () => {
    const fetchMock = stubFetch([{ ok: true, body: { show: false } }]);
    const { container } = render(<ActivityNotice />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(container.textContent).toBe("");
  });

  it("shows nothing when the read fails", async () => {
    const fetchMock = stubFetch([new Error("offline")]);
    const { container } = render(<ActivityNotice />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(container.textContent).toBe("");
  });

  it("stays open with a message when the dismissal fails, and closes once it saves", async () => {
    const fetchMock = stubFetch([{ ok: true, body: { show: true } }, { ok: false }, { ok: true, body: { ok: true } }]);
    render(<ActivityNotice />);
    expect(await screen.findByText("Tu actividad en Backstage")).toBeTruthy();
    expect(document.body.textContent).toContain("qué avisos lees y cuándo");
    fireEvent.click(screen.getByRole("button", { name: "Entendido" }));
    expect(await screen.findByText("No se pudo guardar, intenta otra vez")).toBeTruthy();
    expect(screen.getByText("Tu actividad en Backstage")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Entendido" }));
    await waitFor(() => expect(screen.queryByText("Tu actividad en Backstage")).toBeNull());
    expect(fetchMock).toHaveBeenLastCalledWith("/api/me/activity-notice", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ version: 2 }),
    });
    // MA2 D4: the client names the words it shows, so a v1 dismisser sees the avisos line once more.
    expect(fetchMock.mock.calls[0]).toEqual(["/api/me/activity-notice?version=2", { cache: "no-store" }]);
    expect(document.body.textContent).not.toContain("qué avisos lees");
  });
});

describe("recordServiceView", () => {
  beforeEach(() => sessionStorage.clear());

  it("posts the role once per 30 minutes, and nothing without an id", () => {
    const fetchMock = vi.fn(async () => ({ ok: true }) as Response);
    vi.stubGlobal("fetch", fetchMock);
    recordServiceView(undefined);
    recordServiceView("role-1");
    recordServiceView("role-1");
    recordServiceView("role-2");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledWith("/api/activity/service-view", expect.objectContaining({ method: "POST", body: JSON.stringify({ roleId: "role-1" }) }));
  });

  it("sends nothing while the read-only runner's key is set", () => {
    const fetchMock = vi.fn(async () => ({ ok: true }) as Response);
    vi.stubGlobal("fetch", fetchMock);
    sessionStorage.setItem("owt_seen_off", "1");
    recordServiceView("role-1");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
