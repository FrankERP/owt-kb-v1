// app/appAuth/__tests__/noticesDoors.test.ts — the native app's «Avisos» doors (N-N1, spec
// `docs/superpowers/specs/2026-12-11-member-notices-design.md` D6). The reads and the mark are mocked
// (`memberNoticeCommit.test.ts` owns their behaviour; the body parser stays real): here, the guard, the
// caller's own id from the session, the shapes, the 400s and the 503s.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

const loadAppGrant = vi.hoisted(() => vi.fn());
vi.mock("@/app/appAuth/grantStore", () => ({
  APP_REVOKE_REASON: { signOut: "app_sign_out", member: "member_revoked", admin: "admin_revoked" },
  loadAppGrant,
  listLiveAppGrants: vi.fn(),
  revokeAppGrant: vi.fn(),
}));
const getMemberAccess = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/memberAccess", () => ({
  getMemberAccess: (...a: unknown[]) => getMemberAccess(...a),
  fetchMemberAccessFresh: (...a: unknown[]) => getMemberAccess(...a),
}));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() }, writeClient: {} }));

const readNotices = vi.hoisted(() => vi.fn());
const markNoticesRead = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/memberNoticeCommit", async (original) => ({
  ...(await original<typeof import("@/app/utils/memberNoticeCommit")>()),
  readNotices: (...a: unknown[]) => readNotices(...a),
  markNoticesRead: (...a: unknown[]) => markNoticesRead(...a),
}));

// MA2 D2: after a mark that answered ok, the activity record notes it, in `after()`.
const afterCallbacks: (() => unknown)[] = [];
vi.mock("next/server", async (importOriginal) => {
  const mod = await importOriginal<typeof import("next/server")>();
  return { ...mod, after: (fn: () => unknown) => void afterCallbacks.push(fn) };
});
const recordActivity = vi.hoisted(() => vi.fn(async () => "written"));
vi.mock("@/app/utils/memberActivityGate", () => ({
  recordAppActivityIfWorship: (...a: unknown[]) => (recordActivity as (...x: unknown[]) => unknown)(...a),
}));

import { GET as LIST } from "@/app/api/app/v1/me/notices/route";
import { GET as COUNT } from "@/app/api/app/v1/me/notices/count/route";
import { POST as READ } from "@/app/api/app/v1/me/notices/read/route";
import { signAppAccessToken } from "../tokens";

const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";
// Any active member: a Jóvenes-only member reaches the doors too (visibility is the recipient list alone).
const MEMBER = { active: true, role: "member", ministries: ["jovenes"], managesMinistries: [], ministryRoles: [] };
const UNREAD = { worship: 2, jovenes: 0, kids: 0 };
const ITEM = {
  id: "memberNotice.6f1c2a9e-4b7d-4c1e-9a3f-2d8b5e7c1a04",
  ministry: "worship",
  kind: "setlist",
  title: "Setlist de la semana",
  body: "Ya están las canciones de este servicio.",
  path: "/?service=role-1",
  createdAt: "2026-12-13T17:00:00.000Z",
  unread: true,
};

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

beforeEach(() => {
  loadAppGrant.mockReset().mockResolvedValue({
    ok: true,
    grant: { _id: GRANT_ID, _rev: "r1", sub: "m1", clientId: "backstage-ios", platform: "ios", origin: ORIGIN, revoked: false, createdAt: "2026-12-01T00:00:00.000Z" },
  });
  getMemberAccess.mockReset().mockResolvedValue(MEMBER);
  readNotices.mockReset().mockResolvedValue({ ok: true, items: [ITEM], unread: UNREAD });
  markNoticesRead.mockReset().mockResolvedValue({ ok: true, unread: { worship: 1, jovenes: 0, kids: 0 } });
  afterCallbacks.length = 0;
  recordActivity.mockClear();
});

async function bearer(): Promise<Record<string, string>> {
  const { token } = await signAppAccessToken({ key: KEY, origin: ORIGIN, sub: "m1", grantId: GRANT_ID });
  return { host: "localhost:3000", authorization: `Bearer ${token}`, "content-type": "application/json" };
}
const NONE = { host: "localhost:3000", "content-type": "application/json" };
const get = async (handler: (r: Request) => Promise<Response>, path: string, headers?: Record<string, string>) =>
  handler(new Request(`${ORIGIN}${path}`, { headers: headers ?? (await bearer()) }));
const post = async (body: unknown, headers?: Record<string, string>) =>
  READ(
    new Request(`${ORIGIN}/api/app/v1/me/notices/read`, {
      method: "POST",
      headers: headers ?? (await bearer()),
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

describe("the guard", () => {
  it("refuses every door without a bearer, reading nothing", async () => {
    expect((await get(LIST, "/api/app/v1/me/notices", NONE)).status).toBe(401);
    expect((await get(COUNT, "/api/app/v1/me/notices/count", NONE)).status).toBe(401);
    expect((await post({ ids: [ITEM.id] }, NONE)).status).toBe(401);
    expect(readNotices).not.toHaveBeenCalled();
    expect(markNoticesRead).not.toHaveBeenCalled();
  });

  it("refuses an inactive member", async () => {
    getMemberAccess.mockResolvedValue({ ...MEMBER, active: false });
    expect((await get(LIST, "/api/app/v1/me/notices")).status).not.toBe(200);
    expect(readNotices).not.toHaveBeenCalled();
  });
});

describe("GET /me/notices", () => {
  it("answers { items, unread } for the session's own member, no-store", async () => {
    const res = await get(LIST, "/api/app/v1/me/notices");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toMatch(/no-store/);
    expect(await res.json()).toEqual({ items: [ITEM], unread: UNREAD });
    expect(readNotices).toHaveBeenCalledWith("m1", { items: true });
  });

  it("a failed read is 503, never an empty list", async () => {
    readNotices.mockResolvedValue({ ok: false });
    const res = await get(LIST, "/api/app/v1/me/notices");
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("5");
  });
});

describe("GET /me/notices/count", () => {
  it("answers { unread } only, from the ids-and-dates read", async () => {
    const res = await get(COUNT, "/api/app/v1/me/notices/count");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ unread: UNREAD });
    expect(readNotices).toHaveBeenCalledWith("m1");
  });

  it("a failed read is 503, never zeros", async () => {
    readNotices.mockResolvedValue({ ok: false });
    expect((await get(COUNT, "/api/app/v1/me/notices/count")).status).toBe(503);
  });
});

describe("POST /me/notices/read", () => {
  it("marks ids for the session's own member and answers { unread }", async () => {
    const res = await post({ ids: [ITEM.id] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ unread: { worship: 1, jovenes: 0, kids: 0 } });
    expect(markNoticesRead).toHaveBeenCalledWith("m1", { ids: [ITEM.id] });
  });

  it("«Marcar todo» passes `through` normalized", async () => {
    await post({ all: true, through: "2026-12-13T11:00:00-06:00" });
    expect(markNoticesRead).toHaveBeenCalledWith("m1", { all: true, through: "2026-12-13T17:00:00.000Z" });
  });

  it.each([
    ["malformed JSON", "{"],
    ["no ids", { ids: [] }],
    ["a non-ISO through", { all: true, through: "ayer" }],
    ["a member id", { ids: [ITEM.id], member: "m2" }],
  ])("refuses %s with a 400, marking nothing", async (_label, body) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Solicitud no válida." });
    expect(markNoticesRead).not.toHaveBeenCalled();
  });

  it.each(["conflict", "unavailable"])("a mark that failed (%s) is 503", async (reason) => {
    markNoticesRead.mockResolvedValue({ ok: false, reason });
    expect((await post({ ids: [ITEM.id] })).status).toBe(503);
    expect(afterCallbacks).toHaveLength(0);
  });

  // MA2 D2: the activity record notes the mark only after it answered ok, in `after()`, with the route's instant.
  it("records the ids opened for «Actividad» after an ok mark, in after()", async () => {
    const before = Date.now();
    await post({ ids: [ITEM.id] });
    expect(recordActivity).not.toHaveBeenCalled();
    expect(afterCallbacks).toHaveLength(1);
    await afterCallbacks[0]!();
    expect(recordActivity).toHaveBeenCalledTimes(1);
    const [memberId, access, event] = recordActivity.mock.calls[0] as unknown as [string, unknown, { noticeRead: unknown; at: Date }];
    expect(memberId).toBe("m1");
    expect(access).toMatchObject({ ministries: ["jovenes"] });
    expect(event.noticeRead).toEqual({ ids: [ITEM.id] });
    expect(event.at.getTime()).toBeGreaterThanOrEqual(before);
  });

  it("records a «Marcar todo» with its normalized cursor", async () => {
    await post({ all: true, through: "2026-12-13T11:00:00-06:00" });
    await afterCallbacks[0]!();
    expect((recordActivity.mock.calls[0] as unknown as [string, unknown, { noticeRead: unknown }])[2].noticeRead).toEqual({
      through: "2026-12-13T17:00:00.000Z",
    });
  });

  it("records nothing on a 400", async () => {
    await post({ ids: [] });
    expect(afterCallbacks).toHaveLength(0);
  });
});
