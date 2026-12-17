// The two preference writers: `PATCH /api/me/notif-prefs` (a member editing
// their own prefs) and `PATCH /api/admin/members/[id]` (a super-admin editing
// someone else's).
//
// The property under test is not "the field round-trips" — it is that every
// value these routes hand back is the RESOLVED preference, computed by the same
// `wantsNotification` the senders use. There is no data migration, so a member
// who opted out of the legacy `notifPrefs.email` has all five per-type fields
// unset; an unset boolean renders as its `true` default, so a route that echoed
// the raw field would tell the panel to draw five switches ON for someone
// receiving nothing.
//
// The store is the shared fake Content Lake, and every case runs with the member
// in both storage shapes (ADR-0095): all on `teamMembers.<id>`, or moved to the
// hidden `memberPrivate.<id>` profile.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({
  requireActiveSession: vi.fn(),
  requireActiveManager: vi.fn(),
  revalidateServiceViews: vi.fn(),
  revalidatePath: vi.fn(),
}));
const lake = vi.hoisted(() => ({ ref: null as null | import("@/app/utils/__tests__/__fixtures__/fakeLake").FakeLake }));

vi.mock("@/app/utils/authGuards", () => ({
  requireActiveSession: () => h.requireActiveSession(),
  requireActiveManager: () => h.requireActiveManager(),
}));

vi.mock("@/sanity/lib/serverClient", async () => {
  const { createFakeLake } = await import("@/app/utils/__tests__/__fixtures__/fakeLake");
  lake.ref = createFakeLake();
  return { serverClient: lake.ref.readClient, writeClient: lake.ref.writeClient };
});
vi.mock("@/sanity/lib/operationalClient", () => ({
  operationalClient: { fetch: (q: string, p?: Record<string, unknown>) => lake.ref!.fetch(q, p) },
}));

vi.mock("@/app/utils/revalidate", () => ({
  revalidateServiceViews: (...a: unknown[]) => h.revalidateServiceViews(...a),
}));
vi.mock("next/cache", () => ({
  revalidatePath: (...a: unknown[]) => h.revalidatePath(...a),
}));

import { PATCH } from "@/app/api/me/notif-prefs/route";
import { PATCH as ADMIN_PATCH } from "@/app/api/admin/members/[id]/route";

function req(body: unknown): NextRequest {
  return { json: async () => body } as unknown as NextRequest;
}

const L = () => lake.ref!;
/** The member's stored prefs, wherever their data lives. */
const storedPrefs = () => (L().dataDoc("member-1")?.notifPrefs ?? {}) as Record<string, unknown>;
const params = Promise.resolve({ id: "member-1" });

function seed(notifPrefs?: Record<string, unknown>) {
  L().put({
    _id: "member-1",
    _type: "teamMembers",
    member_name: "Anel Uno",
    email: "anel@x.test",
    role: "member",
    ...(notifPrefs ? { notifPrefs } : {}),
  });
}

for (const mode of ["public", "moved"] as const) {
describe(`member stored ${mode}`, () => {
beforeEach(() => {
  vi.clearAllMocks();
  L().reset(mode);
  h.requireActiveSession.mockResolvedValue({ user: { sanityId: "member-1" } });
  h.requireActiveManager.mockResolvedValue({ user: { sanityId: "boss", role: "super-admin" } });
});

describe("PATCH /api/me/notif-prefs", () => {
  it("accepts the five per-type fields", async () => {
    seed();
    const res = await PATCH(req({ emailSetlist: false, emailRemoved: true }));
    expect(res.status).toBe(200);
    expect(storedPrefs()).toMatchObject({ emailSetlist: false, emailRemoved: true });
    if (mode === "moved") expect(L().docs.get("member-1")).not.toHaveProperty("notifPrefs");
  });

  it("writes all five, and keeps them distinct from the push prefs of the same name", async () => {
    seed();
    await PATCH(req({
      emailAssigned: false, emailRemoved: false, emailRoleChanged: false,
      emailSetlist: false, emailProposals: false,
      proposals: true, setlist: true,
    }));
    expect(storedPrefs()).toEqual({
      emailAssigned: false,
      emailRemoved: false,
      emailRoleChanged: false,
      emailSetlist: false,
      emailProposals: false,
      // Push prefs, untouched by the email toggles.
      proposals: true,
      setlist: "all",
    });
  });

  it("keeps the other stored prefs when writing one", async () => {
    seed({ email: false, reminders: false });
    await PATCH(req({ emailSetlist: true }));
    expect(storedPrefs()).toEqual({ email: false, reminders: false, emailSetlist: true });
  });

  it("returns RESOLVED values, not raw fields", async () => {
    // A member with legacy email:false and the five unset resolves to "no mail".
    // Rendering unset booleans as their true default would show five switches ON
    // to someone receiving nothing.
    seed({ email: false });
    const body = await (await PATCH(req({ reminders: true }))).json();
    expect(body.emailAssigned).toBe(false);
    expect(body.emailRemoved).toBe(false);
    expect(body.emailRoleChanged).toBe(false);
    expect(body.emailSetlist).toBe(false);
    expect(body.emailProposals).toBe(false);
  });

  it("lets an explicit per-type field win over the legacy fallback", async () => {
    seed({ email: false });
    const body = await (await PATCH(req({ emailSetlist: true }))).json();
    expect(body.emailSetlist).toBe(true);
    expect(body.emailAssigned).toBe(false);
  });

  it("resolves an unset bag to all five on", async () => {
    seed();
    const body = await (await PATCH(req({ emailAssigned: true }))).json();
    expect(body.emailAssigned).toBe(true);
    expect(body.emailProposals).toBe(true);
  });

  it("still rejects a body with no recognised field", async () => {
    seed();
    const res = await PATCH(req({ nope: true }));
    expect(res.status).toBe(400);
    expect(L().writes).toEqual([]);
  });

  it("answers 404 for a member that is gone, writing nothing", async () => {
    const res = await PATCH(req({ emailAssigned: false }));
    expect(res.status).toBe(404);
    expect(L().writes).toEqual([]);
  });
});

describe("PATCH /api/admin/members/[id]", () => {
  it("accepts the five per-type fields on their own", async () => {
    seed();
    const res = await ADMIN_PATCH(req({ emailRoleChanged: false }), { params });
    expect(res.status).toBe(200);
    expect(storedPrefs()).toMatchObject({ emailRoleChanged: false });
  });

  it("returns RESOLVED values for the member being edited", async () => {
    seed({ email: false });
    const body = await (await ADMIN_PATCH(req({ emailRoleChanged: false }), { params })).json();
    expect(body.emailPrefs).toEqual({
      emailAssigned: false,
      emailRemoved: false,
      emailRoleChanged: false,
      emailSetlist: false,
      emailProposals: false,
    });
  });

  it("rejects a body with nothing to update", async () => {
    seed();
    const res = await ADMIN_PATCH(req({}), { params });
    expect(res.status).toBe(400);
    expect(L().writes).toEqual([]);
  });

  it("stays super-admin only", async () => {
    seed();
    h.requireActiveManager.mockResolvedValue({ user: { sanityId: "a", role: "admin" } });
    const res = await ADMIN_PATCH(req({ emailAssigned: false }), { params });
    expect(res.status).toBe(403);
    expect(L().writes).toEqual([]);
  });
});
});
}
