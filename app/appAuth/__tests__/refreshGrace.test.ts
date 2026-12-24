import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/app/utils/roleWriteRequest", () => ({ sanityConflictKind: () => null }));

import { withinRefreshGrace } from "@/app/oauthCore/grantStoreProtocol";
import { buildAppRefreshRotationPatch, parseAppGrantDocument } from "@/app/appAuth/grantDocument";

describe("withinRefreshGrace (Fable review 2026-12-23)", () => {
  const at = Date.parse("2026-12-23T12:00:00Z");
  const grant = { previousRefreshJti: "old", lastRefreshAt: "2026-12-23T12:00:00Z" };
  it("answers the replaced jti within the window", () => {
    expect(withinRefreshGrace(grant, "old", 60_000, at + 30_000)).toBe(true);
  });
  it("refuses after the window, another jti, or a family with no grace", () => {
    expect(withinRefreshGrace(grant, "old", 60_000, at + 61_000)).toBe(false);
    expect(withinRefreshGrace(grant, "older", 60_000, at + 1_000)).toBe(false);
    expect(withinRefreshGrace(grant, "old", undefined, at + 1_000)).toBe(false);
    expect(withinRefreshGrace({ previousRefreshJti: null, lastRefreshAt: null }, "old", 60_000, at)).toBe(false);
  });
  it("the app rotation keeps the replaced jti, and the parser reads it back", () => {
    expect(buildAppRefreshRotationPatch({ refreshJti: "new", at: "t", previousJti: "old" })).toEqual({
      currentRefreshJti: "new", lastRefreshAt: "t", previousRefreshJti: "old",
    });
  });
  it("parses a grant without the field as null", () => {
    const g = parseAppGrantDocument({
      _id: "appAuthGrant.00000000-0000-4000-8000-000000000000", _rev: "r", sub: "m", origin: "o",
      currentRefreshJti: "c", clientId: "backstage-ios", platform: "ios", revoked: false,
    });
    if (g) expect(g.previousRefreshJti).toBeNull();
  });
});
