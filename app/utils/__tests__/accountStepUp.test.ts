import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() }, writeClient: {} }));
vi.mock("@/app/appAuth/grantStore", () => ({ APP_REVOKE_REASON: { password: "password_changed" }, revokeAllAppGrants: vi.fn() }));
vi.mock("@/app/mcp/oauth/origin", () => ({ canonicalOrigin: () => "https://example.test" }));
vi.mock("@/app/utils/memberPasswordCommit", () => ({
  PASSWORD_ATTEMPTS_TYPE: "passwordAttempts",
  passwordAttemptsDocId: (id: string) => `passwordAttempts.${id}`,
  reserveAttempt: vi.fn(),
  resetAttempts: vi.fn(),
}));
vi.mock("@/app/appAuth/recentSignIn", async () => {
  const RECENT_SIGN_IN_MS = 10 * 60 * 1000;
  return {
    RECENT_SIGN_IN_MS,
    signedInRecently: (createdAt: string | null, now: Date) => {
      if (!createdAt) return { recent: false, until: null };
      const at = Date.parse(createdAt);
      return at + RECENT_SIGN_IN_MS > now.getTime() ? { recent: true, until: "" } : { recent: false, until: null };
    },
  };
});

import { serverClient } from "@/sanity/lib/serverClient";
import {
  proveIdentityForChange,
  sessionEndedByPasswordChange,
  sessionProof,
  verifySessionProof,
  webSignedInRecently,
} from "../accountStepUp";
import { maskEmail } from "../loginEmailChangedEmail";
import { accessFromDoc } from "../memberAccess";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("webSignedInRecently", () => {
  const now = new Date("2026-12-23T12:00:00Z");
  it("is true within ten minutes and false after, or when unknown", () => {
    expect(webSignedInRecently(now.getTime() - 5 * 60_000, now)).toBe(true);
    expect(webSignedInRecently(now.getTime() - 11 * 60_000, now)).toBe(false);
    expect(webSignedInRecently(undefined, now)).toBe(false);
  });
});

describe("sessionEndedByPasswordChange", () => {
  it("ends a session that signed in before the change, and one with no sign-in time", () => {
    expect(sessionEndedByPasswordChange(Date.parse("2026-12-20T00:00:00Z"), "2026-12-23T00:00:00Z")).toBe(true);
    expect(sessionEndedByPasswordChange(undefined, "2026-12-23T00:00:00Z")).toBe(true);
  });
  it("keeps a session that signed in after, and every session when no change happened", () => {
    expect(sessionEndedByPasswordChange(Date.parse("2026-12-24T00:00:00Z"), "2026-12-23T00:00:00Z")).toBe(false);
    expect(sessionEndedByPasswordChange(undefined, undefined)).toBe(false);
  });
});

describe("session proof", () => {
  it("verifies only for the same member and stamp", () => {
    vi.stubEnv("NEXTAUTH_SECRET", "s3cret");
    const proof = sessionProof("m1", "2026-12-23T00:00:00.000Z");
    const soon = Date.parse("2026-12-23T00:01:00.000Z");
    expect(verifySessionProof("m1", "2026-12-23T00:00:00.000Z", proof, soon)).toBe(true);
    expect(verifySessionProof("m2", "2026-12-23T00:00:00.000Z", proof, soon)).toBe(false);
    expect(verifySessionProof("m1", "2026-12-24T00:00:00.000Z", proof, soon)).toBe(false);
    expect(verifySessionProof("m1", undefined, proof, soon)).toBe(false);
    expect(verifySessionProof("m1", "2026-12-23T00:00:00.000Z", "nope", soon)).toBe(false);
    // Ten minutes after the change the proof is spent: a cookie found later cannot renew with it.
    expect(verifySessionProof("m1", "2026-12-23T00:00:00.000Z", proof, Date.parse("2026-12-23T00:11:00.000Z"))).toBe(false);
  });
  it("gives no proof without a secret", () => {
    vi.stubEnv("NEXTAUTH_SECRET", "");
    expect(sessionProof("m1", "2026-12-23T00:00:00.000Z")).toBeNull();
  });
});

describe("proveIdentityForChange without a stored password", () => {
  it("needs a recent sign-in", async () => {
    vi.mocked(serverClient.fetch).mockResolvedValue({ passwordHash: null } as never);
    const now = () => new Date("2026-12-23T12:00:00Z");
    expect(await proveIdentityForChange("m1", { signedInAt: Date.parse("2026-12-23T11:55:00Z") }, now)).toEqual({ ok: true });
    expect(await proveIdentityForChange("m1", { signedInAt: Date.parse("2026-12-23T10:00:00Z") }, now)).toMatchObject({ ok: false, status: 403, code: "reauth_required" });
  });
  it("asks for the current password when one is stored, unless told the caller compares it", async () => {
    vi.mocked(serverClient.fetch).mockResolvedValue({ passwordHash: "$2a$12$x" } as never);
    expect(await proveIdentityForChange("m1", {})).toMatchObject({ ok: false, status: 400, code: "current_password_required" });
    expect(await proveIdentityForChange("m1", { skipWhenPasswordStored: true })).toEqual({ ok: true });
  });
});

describe("maskEmail", () => {
  it("keeps two letters and the domain", () => {
    expect(maskEmail("francisco@example.com")).toBe("fr***@example.com");
    expect(maskEmail("bad")).toBe("***");
  });
});

describe("accessFromDoc sessionsValidAfter", () => {
  it("carries a valid stamp and drops anything else", () => {
    expect(accessFromDoc({ _id: "m1", sessionsValidAfter: "2026-12-23T00:00:00.000Z" }).sessionsValidAfter).toBe("2026-12-23T00:00:00.000Z");
    expect("sessionsValidAfter" in accessFromDoc({ _id: "m1", sessionsValidAfter: "nope" })).toBe(false);
    expect("sessionsValidAfter" in accessFromDoc({ _id: "m1" })).toBe(false);
  });
});
