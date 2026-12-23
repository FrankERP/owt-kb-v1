// app/appAuth/__tests__/profileDoors.test.ts — the native app's «Tu perfil» doors (N-PF1, spec
// `docs/superpowers/specs/2026-12-10-native-profile-design.md` D2/D3/D8). Writers are mocked: their own
// tests own their behaviour; here: the guard, the recent sign-in rule for the two identity changes, the
// shapes, and the own-grant refusal.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

const loadAppGrant = vi.hoisted(() => vi.fn());
const listLiveAppGrants = vi.hoisted(() => vi.fn());
const revokeAppGrant = vi.hoisted(() => vi.fn());
vi.mock("@/app/appAuth/grantStore", () => ({
  APP_REVOKE_REASON: { signOut: "app_sign_out", member: "member_revoked", admin: "admin_revoked" },
  loadAppGrant,
  listLiveAppGrants,
  revokeAppGrant,
}));

const getMemberAccess = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/memberAccess", () => ({
  getMemberAccess: (...a: unknown[]) => getMemberAccess(...a),
  fetchMemberAccessFresh: (...a: unknown[]) => getMemberAccess(...a),
}));

const sanityFetch = vi.hoisted(() => vi.fn());
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: (...a: unknown[]) => sanityFetch(...a) }, writeClient: {} }));

const patchOwnProfile = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/memberCommit", () => ({ patchOwnProfile: (...a: unknown[]) => patchOwnProfile(...a) }));
const setOwnPassword = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/memberPasswordCommit", () => ({ setOwnPassword: (...a: unknown[]) => setOwnPassword(...a) }));
vi.mock("@/app/utils/accountStepUp", () => ({ endOtherSessions: vi.fn(async () => null) }));
const setOwnNotifPrefs = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/notifPrefsCommit", async (original) => ({
  ...(await original<typeof import("@/app/utils/notifPrefsCommit")>()),
  setOwnNotifPrefs: (...a: unknown[]) => setOwnNotifPrefs(...a),
}));
const loadCalendarFeedState = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/calendarFeedState", () => ({ loadCalendarFeedState: (...a: unknown[]) => loadCalendarFeedState(...a) }));

import { GET as SETTINGS } from "@/app/api/app/v1/me/settings/route";
import { POST as PROFILE } from "@/app/api/app/v1/me/profile/route";
import { POST as PASSWORD } from "@/app/api/app/v1/me/password/route";
import { POST as EMAIL_PREFS } from "@/app/api/app/v1/me/email-prefs/route";
import { POST as PUSH_PREFS } from "@/app/api/app/v1/me/push-prefs/route";
import { POST as REVOKE } from "@/app/api/app/v1/me/app-sessions/[grantId]/revoke/route";
import { RECENT_SIGN_IN_MS, signedInRecently } from "../recentSignIn";
import { signAppAccessToken } from "../tokens";
import { parse, evaluate } from "groq-js";
import { SEAL_MODES, sealMembers } from "@/app/utils/__tests__/__fixtures__/sealMembers";

const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";
const OTHER_GRANT = "appAuthGrant.9c1f0b8e-0f4c-4c2a-9d7e-2b8a1c3d4e5f";
const MEMBER = { active: true, role: "member", ministries: ["worship"], managesMinistries: [], ministryRoles: [] };

const saved: Record<string, string | undefined> = {};
beforeAll(() => {
  for (const k of ["APP_AUTH_SECRET", "APP_AUTH_DISABLED", "VERCEL_ENV"]) saved[k] = process.env[k];
  process.env.APP_AUTH_SECRET = SECRET;
  delete process.env.APP_AUTH_DISABLED;
  delete process.env.VERCEL_ENV;
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

/** The grant the guard and the recent-sign-in check read; `createdAt` decides D3. */
function grant(createdAt: string | null) {
  return {
    ok: true,
    grant: { _id: GRANT_ID, _rev: "r1", sub: "m1", clientId: "backstage-ios", platform: "ios", origin: ORIGIN, revoked: false, createdAt },
  };
}
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

beforeEach(() => {
  loadAppGrant.mockReset().mockResolvedValue(grant(minutesAgo(60)));
  listLiveAppGrants.mockReset().mockResolvedValue({ ok: true, grants: [] });
  revokeAppGrant.mockReset().mockResolvedValue({ ok: true });
  getMemberAccess.mockReset().mockResolvedValue(MEMBER);
  sanityFetch.mockReset().mockResolvedValue("anel@example.com");
  patchOwnProfile.mockReset().mockResolvedValue({ ok: true, status: 200, body: { alias: "Anel", email: "anel@example.com", passwordHash: "SECRET" } });
  setOwnPassword.mockReset().mockResolvedValue({ status: 200, body: { ok: true } });
  setOwnNotifPrefs.mockReset().mockResolvedValue({ status: 200, body: { email: true, emailAssigned: false, emailRemoved: true, emailRoleChanged: true, emailSetlist: true, emailProposals: true } });
  loadCalendarFeedState.mockReset().mockResolvedValue({ kind: "unavailable", message: "x" });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

async function bearer(): Promise<Record<string, string>> {
  const { token } = await signAppAccessToken({ key: KEY, origin: ORIGIN, sub: "m1", grantId: GRANT_ID });
  return { host: "localhost:3000", authorization: `Bearer ${token}`, "content-type": "application/json" };
}
const post = async (handler: (r: Request) => Promise<Response>, path: string, body: unknown, headers?: Record<string, string>) =>
  handler(new Request(`${ORIGIN}${path}`, { method: "POST", headers: headers ?? (await bearer()), body: JSON.stringify(body) }));

describe("the guard", () => {
  it("refuses every door without a bearer", async () => {
    const none = { host: "localhost:3000", "content-type": "application/json" };
    expect((await post(PROFILE, "/api/app/v1/me/profile", { alias: "A" }, none)).status).toBe(401);
    expect((await post(PASSWORD, "/api/app/v1/me/password", { next: "12345678" }, none)).status).toBe(401);
    expect((await SETTINGS(new Request(`${ORIGIN}/api/app/v1/me/settings`, { headers: none }))).status).toBe(401);
    expect((await post(PUSH_PREFS, "/api/app/v1/me/push-prefs", { setlist: false }, none)).status).toBe(401);
  });
});

describe("POST /me/profile — D3 for the email only", () => {
  it("saves an alias with no recent sign-in and answers only alias and email", async () => {
    const res = await post(PROFILE, "/api/app/v1/me/profile", { alias: "Anita" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ alias: "Anel", email: "anel@example.com" });
    expect(patchOwnProfile).toHaveBeenCalledWith("m1", { alias: "Anita" });
  });

  it("refuses a NEW email without a recent sign-in, writing nothing", async () => {
    const res = await post(PROFILE, "/api/app/v1/me/profile", { email: "thief@example.com" });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("reauth_required");
    expect(patchOwnProfile).not.toHaveBeenCalled();
  });

  it("refuses a new email when the grant has no createdAt", async () => {
    loadAppGrant.mockResolvedValue(grant(null));
    expect((await post(PROFILE, "/api/app/v1/me/profile", { email: "thief@example.com" })).status).toBe(403);
  });

  it("strips an UNCHANGED email (case and spaces aside) instead of asking for a sign-in", async () => {
    const res = await post(PROFILE, "/api/app/v1/me/profile", { alias: "Anita", email: "  ANEL@example.com " });
    expect(res.status).toBe(200);
    expect(patchOwnProfile).toHaveBeenCalledWith("m1", { alias: "Anita" });
  });

  it("drops an empty email", async () => {
    await post(PROFILE, "/api/app/v1/me/profile", { alias: "Anita", email: "   " });
    expect(patchOwnProfile).toHaveBeenCalledWith("m1", { alias: "Anita" });
  });

  it("saves a new email after a recent sign-in", async () => {
    loadAppGrant.mockResolvedValue(grant(minutesAgo(2)));
    const res = await post(PROFILE, "/api/app/v1/me/profile", { email: "new@example.com" });
    expect(res.status).toBe(200);
    expect(patchOwnProfile).toHaveBeenCalledWith("m1", { email: "new@example.com" });
  });
});

// The stored email is read with the app's real GROQ, on a member as it is today and as it will be
// after the seal (ADR-0095: the stub has no email; the profile holds it). Reading the stub directly
// made every unchanged email look new after the seal and asked for a fresh sign-in.
describe.each(SEAL_MODES)("POST /me/profile reads the stored email where it lives (%s)", (mode) => {
  const docs = [{ _id: "m1", _type: "teamMembers", _rev: "r1", email: "anel@example.com", alias: "Anel" }];
  const lake = mode === "sealed" ? sealMembers(docs) : docs;
  beforeEach(() => {
    sanityFetch.mockImplementation(async (q: string, params: Record<string, unknown>) =>
      (await evaluate(parse(q, { params }), { dataset: lake, params })).get(),
    );
  });

  it("strips an unchanged email with no sign-in", async () => {
    const res = await post(PROFILE, "/api/app/v1/me/profile", { alias: "Anita", email: "ANEL@example.com" });
    expect(res.status).toBe(200);
    expect(patchOwnProfile).toHaveBeenCalledWith("m1", { alias: "Anita" });
  });

  it("still asks for a sign-in for a new email", async () => {
    const res = await post(PROFILE, "/api/app/v1/me/profile", { email: "new@example.com" });
    expect(res.status).toBe(403);
    expect(patchOwnProfile).not.toHaveBeenCalled();
  });
});

describe("POST /me/password — D3 always", () => {
  it("refuses without a recent sign-in, writing nothing", async () => {
    const res = await post(PASSWORD, "/api/app/v1/me/password", { current: "old", next: "brand-new-1" });
    expect(res.status).toBe(403);
    expect(setOwnPassword).not.toHaveBeenCalled();
  });

  it("passes current and next to the web's writer after a recent sign-in", async () => {
    loadAppGrant.mockResolvedValue(grant(minutesAgo(5)));
    const res = await post(PASSWORD, "/api/app/v1/me/password", { current: "old", next: "brand-new-1" });
    expect(res.status).toBe(200);
    expect(setOwnPassword).toHaveBeenCalledWith("m1", { currentPassword: "old", newPassword: "brand-new-1" });
  });
});

describe("POST /me/email-prefs", () => {
  it("accepts only the five per-kind booleans and answers only them", async () => {
    const res = await post(EMAIL_PREFS, "/api/app/v1/me/email-prefs", { emailAssigned: false });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ emailAssigned: false, emailRemoved: true, emailRoleChanged: true, emailSetlist: true, emailProposals: true });
  });

  it("refuses the legacy and push fields", async () => {
    for (const body of [{ email: false }, { setlist: false }, { emailAssigned: "no" }, {}]) {
      expect((await post(EMAIL_PREFS, "/api/app/v1/me/email-prefs", body)).status).toBe(400);
    }
    expect(setOwnNotifPrefs).not.toHaveBeenCalled();
  });
});

describe("POST /me/push-prefs (N-N1 D9)", () => {
  it("accepts only the push booleans, writes through the web's writer and answers every switch resolved", async () => {
    setOwnNotifPrefs.mockResolvedValueOnce({
      status: 200,
      body: { email: true, assignments: true, proposals: true, reminders: true, setlist: false, emailAssigned: true, jovenesAssigned: true, jovenesDates: true, jovenesClasses: true, jovenesReminders: true, jovenesMusic: true, kidsAssigned: true },
    });
    const res = await post(PUSH_PREFS, "/api/app/v1/me/push-prefs", { setlist: false });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toMatch(/no-store/);
    expect(await res.json()).toEqual({ assignments: true, proposals: true, reminders: true, setlist: false, jovenesAssigned: true, jovenesDates: true, jovenesClasses: true, jovenesReminders: true, jovenesMusic: true, kidsAssigned: true });
    expect(setOwnNotifPrefs).toHaveBeenCalledWith("m1", { setlist: false });
  });

  it("takes each switch alone (Alabanza's four and Jóvenes' five, N-N2)", async () => {
    for (const field of ["assignments", "proposals", "reminders", "setlist", "jovenesAssigned", "jovenesDates", "jovenesClasses", "jovenesReminders", "jovenesMusic", "kidsAssigned"]) {
      setOwnNotifPrefs.mockClear();
      expect((await post(PUSH_PREFS, "/api/app/v1/me/push-prefs", { [field]: true })).status).toBe(200);
      expect(setOwnNotifPrefs).toHaveBeenCalledWith("m1", { [field]: true });
    }
  });

  it("refuses the email and legacy fields, non-booleans, an empty body and a non-object", async () => {
    for (const body of [{ emailSetlist: false }, { email: false }, { setlist: "off" }, { reminders: 0 }, {}, [], null, { setlist: true, other: true }]) {
      const res = await post(PUSH_PREFS, "/api/app/v1/me/push-prefs", body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(setOwnNotifPrefs).not.toHaveBeenCalled();
  });

  it("the email door still refuses the push fields", async () => {
    for (const body of [{ assignments: false }, { proposals: false }, { reminders: false }, { setlist: false }, { jovenesAssigned: false }]) {
      expect((await post(EMAIL_PREFS, "/api/app/v1/me/email-prefs", body)).status).toBe(400);
    }
  });
});

describe("POST /me/app-sessions/[grantId]/revoke — D8", () => {
  const revoke = async (id: string) =>
    REVOKE(new Request(`${ORIGIN}/api/app/v1/me/app-sessions/${id}/revoke`, { method: "POST", headers: await bearer() }), {
      params: Promise.resolve({ grantId: id }),
    });

  it("refuses the calling session's own grant", async () => {
    const res = await revoke(GRANT_ID);
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("use_sign_out");
    expect(revokeAppGrant).not.toHaveBeenCalled();
  });

  it("answers 404 for another person's grant", async () => {
    loadAppGrant.mockImplementation(async (id: string) =>
      id === OTHER_GRANT ? { ok: true, grant: { _id: OTHER_GRANT, sub: "someone-else", origin: ORIGIN } } : grant(minutesAgo(60)),
    );
    expect((await revoke(OTHER_GRANT)).status).toBe(404);
    expect(revokeAppGrant).not.toHaveBeenCalled();
  });

  it("closes another of the person's own sessions", async () => {
    loadAppGrant.mockImplementation(async (id: string) =>
      id === OTHER_GRANT ? { ok: true, grant: { _id: OTHER_GRANT, sub: "m1", origin: ORIGIN } } : grant(minutesAgo(60)),
    );
    expect((await revoke(OTHER_GRANT)).status).toBe(200);
    expect(revokeAppGrant).toHaveBeenCalledWith(OTHER_GRANT, "member_revoked");
  });
});

describe("GET /me/settings", () => {
  it("never carries the hash, resolves the email switches, marks the current device and the recent window", async () => {
    loadAppGrant.mockResolvedValue(grant(minutesAgo(3)));
    sanityFetch.mockResolvedValue({
      member_name: "Anel Luján",
      alias: "Anel",
      email: "anel@example.com",
      photoUrl: null,
      hasPassword: true,
      themePref: "dark",
      notifPrefs: { email: false },
    });
    listLiveAppGrants.mockResolvedValue({
      ok: true,
      grants: [
        { _id: GRANT_ID, label: "ios", createdAt: minutesAgo(3), lastRefreshAt: null },
        { _id: OTHER_GRANT, label: "ios", createdAt: minutesAgo(900), lastRefreshAt: minutesAgo(30) },
      ],
    });
    const res = await SETTINGS(new Request(`${ORIGIN}/api/app/v1/me/settings`, { headers: await bearer() }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toMatch(/no-store/);
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain("passwordHash");
    expect(body.hasPassword).toBe(true);
    expect(body.themePref).toBe("dark");
    expect(Object.values(body.emailPrefs)).toEqual([false, false, false, false, false]);
    expect(body.devices.map((d: { current: boolean }) => d.current)).toEqual([true, false]);
    expect(body.recentSignIn).toBe(true);
  });

  it.each([
    ["unset (all on)", undefined, { assignments: true, proposals: true, reminders: true, setlist: true , jovenesAssigned: true, jovenesDates: true, jovenesClasses: true, jovenesReminders: true, jovenesMusic: true, kidsAssigned: true }],
    ["a stored false", { reminders: false, proposals: false }, { assignments: true, proposals: false, reminders: false, setlist: true , jovenesAssigned: true, jovenesDates: true, jovenesClasses: true, jovenesReminders: true, jovenesMusic: true, kidsAssigned: true }],
    ["setlist \"off\"", { setlist: "off" }, { assignments: true, proposals: true, reminders: true, setlist: false , jovenesAssigned: true, jovenesDates: true, jovenesClasses: true, jovenesReminders: true, jovenesMusic: true, kidsAssigned: true }],
    ["the legacy \"assigned\" reads as on", { setlist: "assigned" }, { assignments: true, proposals: true, reminders: true, setlist: true , jovenesAssigned: true, jovenesDates: true, jovenesClasses: true, jovenesReminders: true, jovenesMusic: true, kidsAssigned: true }],
    ["an email opt-out leaves the push switches on", { email: false, emailSetlist: false }, { assignments: true, proposals: true, reminders: true, setlist: true , jovenesAssigned: true, jovenesDates: true, jovenesClasses: true, jovenesReminders: true, jovenesMusic: true, kidsAssigned: true }],
  ])("pushPrefs (N-N1 D9): %s", async (_label, notifPrefs, expected) => {
    sanityFetch.mockResolvedValue({
      member_name: "Anel",
      alias: null,
      email: null,
      photoUrl: null,
      hasPassword: false,
      themePref: null,
      notifPrefs,
    });
    const res = await SETTINGS(new Request(`${ORIGIN}/api/app/v1/me/settings`, { headers: await bearer() }));
    expect(res.status).toBe(200);
    expect((await res.json()).pushPrefs).toEqual(expected);
  });
});

describe("signedInRecently", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  it("is recent only inside the window, never without a createdAt or from the future", () => {
    expect(signedInRecently(null, now).recent).toBe(false);
    expect(signedInRecently(new Date(now.getTime() - RECENT_SIGN_IN_MS + 1000).toISOString(), now).recent).toBe(true);
    expect(signedInRecently(new Date(now.getTime() - RECENT_SIGN_IN_MS).toISOString(), now).recent).toBe(false);
    expect(signedInRecently(new Date(now.getTime() + 10 * 60_000).toISOString(), now).recent).toBe(false);
    expect(signedInRecently("garbage", now).recent).toBe(false);
  });
});
