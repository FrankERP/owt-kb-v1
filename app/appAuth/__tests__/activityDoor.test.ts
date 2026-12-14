// app/appAuth/__tests__/activityDoor.test.ts — the native app's «Actividad» door (ADR-0091 N-A1, spec
// `2026-12-10-native-activity-design.md`): who may call (an admin, re-read fresh; never a content-editor),
// `all` from the FRESH role, fail-closed reads (503), and no member id, email, grant id or event id in the
// answer. The shared read itself is `app/utils/__tests__/memberActivityRead.test.ts`.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

const loadAppGrant = vi.hoisted(() => vi.fn());
const readAppGrantsForActivity = vi.hoisted(() => vi.fn());
vi.mock("@/app/appAuth/grantStore", () => ({
  APP_REVOKE_REASON: { signOut: "app_sign_out", member: "member_revoked", admin: "admin_revoked" },
  loadAppGrant,
  readAppGrantsForActivity: (...a: unknown[]) => readAppGrantsForActivity(...a),
}));

const getMemberAccess = vi.hoisted(() => vi.fn());
const fetchMemberAccessFresh = vi.hoisted(() => vi.fn());
// The real pure helpers (MA2's read builds each row's access with `accessFromDoc`); only the reads are stubbed.
vi.mock("@/app/utils/memberAccess", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/utils/memberAccess")>()),
  getMemberAccess: (...a: unknown[]) => getMemberAccess(...a),
  fetchMemberAccessFresh: (...a: unknown[]) => fetchMemberAccessFresh(...a),
}));

const serverFetch = vi.hoisted(() => vi.fn());
vi.mock("@/sanity/lib/serverClient", () => ({
  serverClient: { fetch: (...a: unknown[]) => serverFetch(...a) },
  writeClient: { fetch: vi.fn() },
}));
// MA1 D5: the service conversations, proposals and role labels (none in these fixtures).
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: async () => [] } }));

import { GET } from "@/app/api/app/v1/admin/activity/route";
import { activityKey } from "@/app/utils/appActivityDoor";
import { signAppAccessToken } from "../tokens";

const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";
const access = (role: string) => ({ active: true, role, ministries: ["worship"], managesMinistries: [], ministryRoles: [] });

const MEMBERS = [
  { _id: "member-anel", member_name: "Anel Ruiz", alias: "Anita", lastSeen: "2026-12-01T10:00:00Z", photoUrl: null },
  { _id: "member-beto", member_name: "Beto", lastSeen: null, photoUrl: "https://cdn.sanity.io/images/x/y/beto.jpg" },
];
const EVENTS = [
  { _id: "loginEvent.11111111-1111-4111-8111-111111111111", memberId: "member-anel", provider: "google", timestamp: "2026-12-02T10:00:00Z" },
];

const saved: Record<string, string | undefined> = {};
beforeAll(() => {
  for (const k of ["APP_AUTH_SECRET", "APP_AUTH_DISABLED", "VERCEL_ENV", "SANITY_API_READ_TOKEN"]) saved[k] = process.env[k];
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

beforeEach(() => {
  process.env.SANITY_API_READ_TOKEN = "read-token";
  loadAppGrant.mockReset().mockResolvedValue({
    ok: true,
    grant: { _id: GRANT_ID, _rev: "r1", sub: "m1", clientId: "backstage-ios", platform: "ios", origin: ORIGIN, revoked: false },
  });
  getMemberAccess.mockReset().mockResolvedValue(access("admin"));
  fetchMemberAccessFresh.mockReset().mockResolvedValue(access("admin"));
  serverFetch.mockReset().mockImplementation(async (q: string) => (q.includes("teamMembers") ? MEMBERS : q.includes("memberActivity") ? [] : EVENTS));
  readAppGrantsForActivity.mockReset().mockResolvedValue({
    ok: true,
    grants: [{ _id: GRANT_ID, sub: "member-beto", createdAt: "2026-11-01T10:00:00Z", lastRefreshAt: "2026-12-03T10:00:00Z", revoked: true }],
  });
});

async function call(): Promise<Response> {
  const { token } = await signAppAccessToken({ key: KEY, origin: ORIGIN, sub: "m1", grantId: GRANT_ID });
  return GET(new Request(`${ORIGIN}/api/app/v1/admin/activity`, { headers: { host: "localhost:3000", authorization: `Bearer ${token}` } }));
}

describe("who may call", () => {
  it("refuses a content-editor before any read", async () => {
    getMemberAccess.mockResolvedValue(access("content-editor"));
    fetchMemberAccessFresh.mockResolvedValue(access("content-editor"));
    expect((await call()).status).toBe(403);
    expect(serverFetch).not.toHaveBeenCalled();
    expect(readAppGrantsForActivity).not.toHaveBeenCalled();
  });

  it("refuses when the fresh read says the token's admin is now a content-editor", async () => {
    fetchMemberAccessFresh.mockResolvedValue(access("content-editor"));
    expect((await call()).status).toBe(403);
    expect(serverFetch).not.toHaveBeenCalled();
  });

  it("answers 503 when the fresh access read fails", async () => {
    fetchMemberAccessFresh.mockRejectedValue(new Error("down"));
    expect((await call()).status).toBe(503);
  });

  it("reads every ministry only for a FRESH super-admin", async () => {
    await call();
    expect(serverFetch.mock.calls.find(([q]) => String(q).includes("teamMembers"))?.[1]).toEqual({ all: false });
    serverFetch.mockClear();
    fetchMemberAccessFresh.mockResolvedValue(access("super-admin"));
    await call();
    expect(serverFetch.mock.calls.find(([q]) => String(q).includes("teamMembers"))?.[1]).toEqual({ all: true });
  });
});

describe("fail closed (D2)", () => {
  it("503 without the read token, and no read at all", async () => {
    delete process.env.SANITY_API_READ_TOKEN;
    expect((await call()).status).toBe(503);
    expect(serverFetch).not.toHaveBeenCalled();
    expect(readAppGrantsForActivity).not.toHaveBeenCalled();
  });

  it("503 when the grant read fails (a missing write token included)", async () => {
    readAppGrantsForActivity.mockResolvedValue({ ok: false });
    expect((await call()).status).toBe(503);
  });

  it("503 when a read throws or is not an array", async () => {
    serverFetch.mockRejectedValueOnce(new Error("down"));
    expect((await call()).status).toBe(503);
    serverFetch.mockImplementation(async (q: string) => (q.includes("teamMembers") ? { nope: true } : EVENTS));
    expect((await call()).status).toBe(503);
  });

  it("answers no-store", async () => {
    expect((await call()).headers.get("cache-control")).toContain("no-store");
  });
});

describe("what crosses (D4)", () => {
  it("names and times, never an id or an email", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const text = await res.text();
    for (const secret of ["member-anel", "member-beto", "loginEvent.", "appAuthGrant", GRANT_ID, "@"]) {
      expect(text).not.toContain(secret);
    }
    const body = JSON.parse(text) as { people: Record<string, unknown>[] };
    expect(Object.keys(body)).toEqual(["people"]);
    // Beto used the app on 3 Dec (a revoked grant still counts): newest first.
    expect(body.people[0]).toMatchObject({
      key: activityKey("member-beto"), name: "Beto", fullName: null, lastAppUse: "2026-12-03T10:00:00.000Z",
      lastActive: "2026-12-03T10:00:00.000Z", loginCount: 0, events: [],
    });
    expect(body.people[1]).toMatchObject({
      key: activityKey("member-anel"), name: "Anita", fullName: "Anel Ruiz", lastLogin: "2026-12-02T10:00:00.000Z",
      lastAppUse: null, loginCount: 1,
      events: [{ key: activityKey(EVENTS[0]!._id), at: "2026-12-02T10:00:00.000Z", via: "google" }],
    });
  });
});

describe("one malformed stored row never fails the phone's screen (review M1)", () => {
  it("leaves out a nameless member, drops an event without a time, and gives a missing provider an empty word", async () => {
    serverFetch.mockImplementation(async (q: string) =>
      q.includes("teamMembers")
        ? [...MEMBERS, { _id: "member-ghost", member_name: null, alias: "  ", lastSeen: "2026-12-05T10:00:00Z", photoUrl: null }]
        : [
            ...EVENTS,
            { _id: "loginEvent.22222222-2222-4222-8222-222222222222", memberId: "member-anel", provider: null, timestamp: "2026-11-20T10:00:00Z" },
            { _id: "loginEvent.33333333-3333-4333-8333-333333333333", memberId: "member-anel", provider: "google", timestamp: null },
          ],
    );
    const res = await call();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { people: { name: unknown; events: { at: unknown; via: unknown }[] }[] };
    expect(body.people.map((p) => p.name)).toEqual(["Beto", "Anita"]);
    for (const p of body.people) {
      expect(typeof p.name).toBe("string");
      for (const e of p.events) {
        expect(typeof e.at).toBe("string");
        expect(typeof e.via).toBe("string");
      }
    }
    const anel = body.people[1]!;
    expect(anel.events.map((e) => e.via)).toEqual(["google", ""]);
  });

  it("sends instants as strict ISO-8601, whatever spelling Date.parse accepted", async () => {
    serverFetch.mockImplementation(async (q: string) =>
      q.includes("teamMembers") ? [{ _id: "member-anel", member_name: "Anel", lastSeen: "2026-12-01T10:00:00+00:00", photoUrl: null }] : [],
    );
    readAppGrantsForActivity.mockResolvedValue({ ok: true, grants: [] });
    const body = (await (await call()).json()) as { people: { lastSeen: unknown; lastActive: unknown }[] };
    expect(body.people[0]).toMatchObject({ lastSeen: "2026-12-01T10:00:00.000Z", lastActive: "2026-12-01T10:00:00.000Z" });
  });
});
