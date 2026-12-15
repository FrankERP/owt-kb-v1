/** @vitest-environment jsdom */
// MA1 D4: the web's service-view call, its 30-minute throttle and the read-only runner's opt-out. (Moved
// here from the notice card's test when the card was removed on 2026-12-15.)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordServiceView } from "../recordServiceView";

afterEach(() => {
  vi.unstubAllGlobals();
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
