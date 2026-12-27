// N-PF1 D10 — the contract fixture `native/contract/profile-bodies.json` the XCTests decode: the doors' own
// answers over a mocked world (writers mocked; their tests own their behaviour), the email rows as the web
// renders them (A12: read here, by the generator, from the client module — no route imports it), and the
// writers' refusal sentences.
//
// Regenerate after a deliberate change with
// `UPDATE_PROFILE_CONTRACT=1 npx vitest run app/appAuth/__tests__/profileContract.test.ts`.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

const loadAppGrant = vi.hoisted(() => vi.fn());
const listLiveAppGrants = vi.hoisted(() => vi.fn());
vi.mock("@/app/appAuth/grantStore", () => ({
  APP_REVOKE_REASON: { signOut: "app_sign_out", member: "member_revoked", admin: "admin_revoked" },
  loadAppGrant,
  listLiveAppGrants,
  revokeAppGrant: vi.fn(),
}));
vi.mock("@/app/utils/memberAccess", () => ({
  getMemberAccess: async () => ({ active: true, role: "admin", ministries: ["worship"], managesMinistries: [], ministryRoles: [] }),
}));
const sanityFetch = vi.hoisted(() => vi.fn());
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: (...a: unknown[]) => sanityFetch(...a) }, writeClient: {} }));
vi.mock("@/app/utils/memberCommit", () => ({
  patchOwnProfile: async () => ({ ok: true, status: 200, body: { alias: "Anel", email: "anel@example.com" } }),
}));
vi.mock("@/app/utils/notifPrefsCommit", async (original) => ({
  ...(await original<typeof import("@/app/utils/notifPrefsCommit")>()),
  setOwnNotifPrefs: async () => ({
    status: 200,
    body: {
      email: true,
      assignments: true,
      proposals: true,
      reminders: false,
      setlist: true,
      emailAssigned: false,
      emailRemoved: true,
      emailRoleChanged: true,
      emailSetlist: true,
      emailProposals: true,
    },
  }),
}));
vi.mock("@/app/utils/themePrefCommit", () => ({ setOwnTheme: async (_: string, theme: string) => ({ status: 200, body: { themePref: theme } }) }));
const URLS = {
  all: "https://example.test/api/calendar/m1/2/t.ics",
  mine: "https://example.test/api/calendar/m1/2/t.ics?solo=mios",
  webcalAll: "webcal://example.test/api/calendar/m1/2/t.ics",
  webcalMine: "webcal://example.test/api/calendar/m1/2/t.ics?solo=mios",
  googleAll: "https://calendar.google.com/calendar/r?cid=webcal%3A%2F%2Fexample.test%2Fall",
  googleMine: "https://calendar.google.com/calendar/r?cid=webcal%3A%2F%2Fexample.test%2Fmine",
};
const INTRO = feedIntro(["worship", "kids", "jovenes"]);
vi.mock("@/app/utils/calendarFeedState", () => ({ loadCalendarFeedState: async () => ({ kind: "ready", urls: URLS, preview: false, intro: INTRO }) }));
vi.mock("@/app/utils/calendarFeedCommit", () => ({ rotateOwnFeed: async () => ({ status: 200, body: { urls: URLS, intro: INTRO } }) }));

import { feedIntro } from "@/app/utils/calendarFeedMinistries";
import { GET as SETTINGS } from "@/app/api/app/v1/me/settings/route";
import { POST as PROFILE } from "@/app/api/app/v1/me/profile/route";
import { POST as EMAIL_PREFS } from "@/app/api/app/v1/me/email-prefs/route";
import { POST as PUSH_PREFS } from "@/app/api/app/v1/me/push-prefs/route";
import { POST as THEME } from "@/app/api/app/v1/me/theme/route";
import { POST as FEED } from "@/app/api/app/v1/me/calendar-feed/route";
import { POST as REVOKE } from "@/app/api/app/v1/me/app-sessions/[grantId]/revoke/route";
import { EMAIL_PREF_ROWS } from "@/app/components/ui/EmailPrefToggles";
import { PASSWORD_ERROR } from "@/app/utils/memberPasswordCommit";
import { REAUTH_REQUIRED } from "../recentSignIn";
import { signAppAccessToken } from "../tokens";

const FIXTURE = path.join(process.cwd(), "native/contract/profile-bodies.json");
const SECRET = "s".repeat(40);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";
const OTHER = "appAuthGrant.9c1f0b8e-0f4c-4c2a-9d7e-2b8a1c3d4e5f";
const SIGNED_IN = "2026-12-10T11:58:00.000Z";

const saved: Record<string, string | undefined> = {};
beforeAll(() => {
  for (const k of ["APP_AUTH_SECRET", "APP_AUTH_DISABLED", "VERCEL_ENV"]) saved[k] = process.env[k];
  process.env.APP_AUTH_SECRET = SECRET;
  delete process.env.APP_AUTH_DISABLED;
  delete process.env.VERCEL_ENV;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-10T12:00:00.000Z"));
});
afterAll(() => {
  vi.useRealTimers();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

async function headers(): Promise<Record<string, string>> {
  const { token } = await signAppAccessToken({ key: new TextEncoder().encode(SECRET), origin: ORIGIN, sub: "m1", grantId: GRANT_ID });
  return { host: "localhost:3000", authorization: `Bearer ${token}`, "content-type": "application/json" };
}
const answer = async (res: Response) => ({ status: res.status, body: await res.json() });
const post = async (h: (r: Request) => Promise<Response>, p: string, body?: unknown) =>
  answer(await h(new Request(`${ORIGIN}${p}`, { method: "POST", headers: await headers(), body: body === undefined ? undefined : JSON.stringify(body) })));

function grant(createdAt: string) {
  return { ok: true, grant: { _id: GRANT_ID, _rev: "r1", sub: "m1", clientId: "backstage-ios", platform: "ios", origin: ORIGIN, revoked: false, createdAt } };
}

async function buildContract() {
  loadAppGrant.mockResolvedValue(grant(SIGNED_IN));
  listLiveAppGrants.mockResolvedValue({
    ok: true,
    grants: [
      { _id: GRANT_ID, label: "ios", createdAt: SIGNED_IN, lastRefreshAt: null },
      { _id: OTHER, label: "android", createdAt: "2026-11-02T18:00:00.000Z", lastRefreshAt: "2026-12-09T03:00:00.000Z" },
    ],
  });
  sanityFetch.mockResolvedValue({
    member_name: "Anel Luján",
    alias: "Anel",
    email: "anel@example.com",
    photoUrl: "https://cdn.example.test/anel.jpg",
    hasPassword: true,
    themePref: "dark",
    // N-N1 D9: two push switches off, read back as `pushPrefs` (the email switches are untouched by them).
    notifPrefs: { emailAssigned: false, setlist: "off", reminders: false },
  });
  const settings = await answer(await SETTINGS(new Request(`${ORIGIN}/api/app/v1/me/settings`, { headers: await headers() })));

  // A new email with an OLD sign-in: the step-up refusal the phone turns into «Volver a entrar».
  loadAppGrant.mockResolvedValue(grant("2026-12-10T09:00:00.000Z"));
  sanityFetch.mockResolvedValue("anel@example.com");
  const reauth = await post(PROFILE, "/api/app/v1/me/profile", { email: "nueva@example.com" });
  const profile = await post(PROFILE, "/api/app/v1/me/profile", { alias: "Anel" });
  const emailPrefs = await post(EMAIL_PREFS, "/api/app/v1/me/email-prefs", { emailAssigned: false });
  const pushPrefs = await post(PUSH_PREFS, "/api/app/v1/me/push-prefs", { reminders: false });
  // An email field through the push door: the 400 the phone never sends, pinned so its sentence is known.
  const pushPrefsRefusal = await post(PUSH_PREFS, "/api/app/v1/me/push-prefs", { emailAssigned: false });
  if (pushPrefsRefusal.status !== 400) throw new Error("push-prefs: expected a 400 for an email field");
  const theme = await post(THEME, "/api/app/v1/me/theme", { theme: "light" });
  const feed = await post(FEED, "/api/app/v1/me/calendar-feed");
  const ownRevoke = await answer(
    await REVOKE(new Request(`${ORIGIN}/api/app/v1/me/app-sessions/${GRANT_ID}/revoke`, { method: "POST", headers: await headers() }), {
      params: Promise.resolve({ grantId: GRANT_ID }),
    }),
  );

  return {
    emailRows: EMAIL_PREF_ROWS.map((r) => ({ field: r.field, label: r.label, hint: r.hint, adminOnly: r.adminOnly === true })),
    answers: { settings, reauth, profile, emailPrefs, pushPrefs, theme, feed, ownRevoke },
    refusals: { reauth: { ...REAUTH_REQUIRED }, password: { ...PASSWORD_ERROR }, pushPrefs: pushPrefsRefusal.body },
  };
}

describe("profile contract fixture (N-PF1 D10)", () => {
  it("matches the committed fixture", async () => {
    const built = await buildContract();
    if (process.env.UPDATE_PROFILE_CONTRACT === "1") writeFileSync(FIXTURE, JSON.stringify(built, null, 2) + "\n");
    expect(JSON.parse(readFileSync(FIXTURE, "utf8"))).toEqual(built);
  });
});
