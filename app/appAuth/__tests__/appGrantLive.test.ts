import { describe, it, expect } from "vitest";

import { appGrantLive, type AppGrant } from "../grantDocument";

const PROD = "https://owt-backstage.vercel.app";
const NOW = new Date("2026-12-09T00:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const LIFE = 90 * DAY;

function g(over: Partial<AppGrant> = {}): AppGrant {
  return {
    _id: "appAuthGrant.x",
    _rev: "r",
    sub: "m1",
    clientId: "backstage-ios",
    platform: "ios",
    origin: PROD,
    createdAt: "2026-12-01T00:00:00Z",
    lastRefreshAt: null,
    currentRefreshJti: "j",
    revoked: false,
    ...over,
  } as AppGrant;
}

describe("appGrantLive (N-P1 D5.3)", () => {
  it("live: not revoked, this origin, used within the lifetime", () => {
    expect(appGrantLive(g(), PROD, NOW, LIFE)).toBe(true);
  });
  it("revoked", () => {
    expect(appGrantLive(g({ revoked: true }), PROD, NOW, LIFE)).toBe(false);
  });
  it("lapsed by lastRefreshAt", () => {
    expect(appGrantLive(g({ createdAt: "2026-12-08T00:00:00Z", lastRefreshAt: new Date(NOW.getTime() - LIFE - 1).toISOString() }), PROD, NOW, LIFE)).toBe(false);
  });
  it("lapsed by createdAt when never refreshed", () => {
    expect(appGrantLive(g({ createdAt: new Date(NOW.getTime() - LIFE - 1).toISOString() }), PROD, NOW, LIFE)).toBe(false);
  });
  it("other origin, or a null origin", () => {
    expect(appGrantLive(g(), "http://localhost:3000", NOW, LIFE)).toBe(false);
    expect(appGrantLive(g(), null, NOW, LIFE)).toBe(false);
  });
  it("no timestamps at all", () => {
    expect(appGrantLive(g({ createdAt: null }), PROD, NOW, LIFE)).toBe(false);
  });
});
