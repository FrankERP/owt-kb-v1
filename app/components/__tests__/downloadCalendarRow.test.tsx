/** @vitest-environment jsdom */
// «Descargar mis servicios» on /me: the file comes from the server (it carries the three ministries), so the
// row can now fail. It saves only a calendar with something in it, and says so otherwise.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MotionProvider } from "@/app/components/ui/MotionProvider";
import { ToastProvider } from "@/app/components/ui/Toast";
import { installMotionTestEnv } from "@/app/components/ui/__tests__/motionTestSetup";

installMotionTestEnv();

const saveICS = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/icsDownload", () => ({ saveICS }));

import DownloadCalendarRow from "../account/DownloadCalendarRow";

beforeAll(async () => {
  await import("@/app/components/ui/motionFeatures");
});
const fetchMock = vi.fn();
beforeEach(() => {
  saveICS.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const press = () => {
  render(<MotionProvider><ToastProvider><ul><DownloadCalendarRow /></ul></ToastProvider></MotionProvider>);
  const row = screen.getByRole("button", { name: /^Descargar mis servicios/ });
  fireEvent.click(row);
  return row;
};
const FILE = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nEND:VEVENT\r\nEND:VCALENDAR";

describe("DownloadCalendarRow", () => {
  it("saves the server's file as it came", async () => {
    fetchMock.mockResolvedValue(new Response(FILE, { status: 200 }));
    const row = press();
    expect(row.getAttribute("aria-busy")).toBe("true");
    await waitFor(() => expect(saveICS).toHaveBeenCalledWith(FILE, "mis-servicios.ics"));
    expect(fetchMock).toHaveBeenCalledWith("/api/me/calendar.ics");
    await waitFor(() => expect(row.getAttribute("aria-busy")).toBe("false"));
  });

  it.each([
    ["a refusal", () => Promise.resolve(new Response(FILE, { status: 503 }))],
    ["the sign-in page of an expired session, which answers 200", () => Promise.resolve(new Response("<!DOCTYPE html>", { status: 200 }))],
    ["no network", () => Promise.reject(new Error("offline"))],
  ])("saves nothing and says so on %s", async (_name, answer) => {
    fetchMock.mockImplementation(answer);
    const row = press();
    await screen.findAllByText("No se pudo descargar. Intenta de nuevo.");
    expect(saveICS).not.toHaveBeenCalled();
    expect(row.getAttribute("aria-busy")).toBe("false");
  });

  it("has nothing to save when nothing is coming", async () => {
    fetchMock.mockResolvedValue(new Response("BEGIN:VCALENDAR\r\nEND:VCALENDAR", { status: 200 }));
    press();
    await screen.findAllByText("Por ahora no tienes servicios próximos.");
    expect(saveICS).not.toHaveBeenCalled();
  });
});
