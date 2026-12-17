// Ministry scoping of the two worship admin reads of `teamMembers`
// (`GET /api/admin/members`, `GET /api/admin/login-events`).
//
// The rule is ROLE-DEPENDENT and destructive when written backwards:
//   - admin / content-editor  → worship members only;
//   - super-admin             → EVERYONE, unfiltered. They are the only role
//     that can edit `ministries`, so filtering their view would make a
//     Kids-only member permanently uneditable through the UI.
//
// The query is not asserted as a string: it is PARSED AND EVALUATED with
// groq-js (the same engine Sanity runs) against a fixture dataset, so a filter
// written against the wrong default fails here instead of in production. The
// assertion that catches that is the LEGACY member — no `ministries` field at
// all, which is every member predating the kids feature. A bare
// `"worship" in ministries` hides all of them.
//
// The login-events route also fails CLOSED without `SANITY_API_READ_TOKEN`: login
// events have private (dotted) ids, so an untokened read would answer an empty list
// with no error. The token is stubbed for every test in this file.
//
// Every case runs twice: on the dataset as is and on its sealed twin (ADR-0095: each member a
// bare stub plus a hidden `memberPrivate.<id>` profile). The answers must be the same, so a read
// that still filters on the stub's (now absent) `ministries` would show up as a kids member leak.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { evaluate, parse } from "groq-js";
import { SEAL_MODES, inMode, type SealMode } from "@/app/utils/__tests__/__fixtures__/sealMembers";

const h = vi.hoisted(() => ({ requireActiveManager: vi.fn(), serverFetch: vi.fn(), grants: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@/app/utils/authGuards", () => ({
  requireActiveManager: () => h.requireActiveManager(),
}));

/** Which storage shape the current run evaluates (set per `describe.each` run below). */
const seal: { mode: SealMode } = { mode: "public" };

/** Runs the route's real GROQ against the fixture dataset, in the current shape. */
async function groq(query: string, params: Record<string, unknown> = {}) {
  const value = await evaluate(parse(query), { dataset: inMode(seal.mode, DATASET), params });
  return (await value.get()) as unknown;
}

vi.mock("@/sanity/lib/serverClient", () => ({
  serverClient: { fetch: (q: string, p?: Record<string, unknown>) => h.serverFetch(q, p) },
  writeClient: { create: vi.fn(), patch: vi.fn() },
}));

// The app-use read (N-A1 D3): the grant store's one reader, and the origin it filters on.
vi.mock("@/app/appAuth/grantStore", () => ({
  readAppGrantsForActivity: (origin: string) => h.grants(origin),
}));
vi.mock("@/app/mcp/oauth/origin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/mcp/oauth/origin")>()),
  canonicalOrigin: () => "https://owt-backstage.vercel.app",
}));

vi.mock("@/sanity/lib/operationalClient", () => ({
  operationalClient: { fetch: (q: string, p?: Record<string, unknown>) => groq(q, p) },
}));

const DATASET = [
  // No `ministries` field: the legacy shape, which is every member who predates
  // the kids feature. Absent ⇒ worship.
  { _id: "m-legacy", _type: "teamMembers", member_name: "Anel Legado", email: "anel@example.com", role: "member" },
  { _id: "m-kids", _type: "teamMembers", member_name: "Beto Kids", email: "beto@example.com", role: "member", ministries: ["kids"] },
  { _id: "m-dual", _type: "teamMembers", member_name: "Carla Ambos", email: "carla@example.com", role: "member", ministries: ["worship", "kids"] },
  // Rejected at every write boundary, but a hand-edited document could hold it;
  // it reads as worship, so it must stay visible to a worship admin.
  { _id: "m-empty", _type: "teamMembers", member_name: "Dani Vacío", email: "dani@example.com", role: "member", ministries: [] },
  { _id: "ev-1", _type: "loginEvent", member: { _ref: "m-kids" }, email: "beto@example.com", provider: "google", timestamp: "2026-08-18T10:00:00Z" },
  { _id: "ev-2", _type: "loginEvent", member: { _ref: "m-legacy" }, email: "anel@example.com", provider: "google", timestamp: "2026-08-19T10:00:00Z" },
  // A private (dotted) id, the shape every new event has: read alongside the undotted ones.
  { _id: "loginEvent.33333333-3333-4333-8333-333333333333", _type: "loginEvent", member: { _ref: "m-legacy" }, email: "anel@example.com", provider: "credentials", timestamp: "2026-08-20T10:00:00Z" },
];

import { GET as membersGET } from "@/app/api/admin/members/route";
import { GET as loginEventsGET } from "@/app/api/admin/login-events/route";

function signedInAs(role: string) {
  h.requireActiveManager.mockResolvedValue({ user: { sanityId: "boss", role } });
}

async function idsFrom(res: Response): Promise<string[]> {
  const body = (await res.json()) as { _id: string }[];
  return body.map((m) => m._id).sort();
}

beforeEach(() => {
  vi.clearAllMocks();
  h.serverFetch.mockImplementation((q: string, p?: Record<string, unknown>) => groq(q, p));
  h.grants.mockResolvedValue({
    ok: true,
    grants: [{ sub: "m-dual", createdAt: "2026-08-01T10:00:00Z", lastRefreshAt: "2026-08-21T10:00:00Z" }],
  });
  vi.stubEnv("SANITY_API_READ_TOKEN", "test-read-token");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe.each(SEAL_MODES)("%s members", (mode) => {
  beforeEach(() => {
    seal.mode = mode;
  });

  describe("GET /api/admin/members — ministry scoping", () => {
    it("omits a Kids-only member from a worship admin's list", async () => {
      signedInAs("admin");
      expect(await idsFrom(await membersGET())).not.toContain("m-kids");
    });

    it("INCLUDES a member with no `ministries` field — absent means worship", async () => {
      // If this fails, every member who predates the kids feature has vanished
      // from the Miembros and Disponibilidad panels.
      signedInAs("admin");
      const ids = await idsFrom(await membersGET());
      expect(ids).toEqual(["m-dual", "m-empty", "m-legacy"]);
    });

    it("returns EVERYONE to a super-admin — the only role that can edit ministries", async () => {
      signedInAs("super-admin");
      expect(await idsFrom(await membersGET())).toEqual(["m-dual", "m-empty", "m-kids", "m-legacy"]);
    });

    it("keeps projecting the fields the admin panels need", async () => {
      signedInAs("super-admin");
      const body = (await (await membersGET()).json()) as Record<string, unknown>[];
      const kid = body.find((m) => m._id === "m-kids")!;
      expect(kid).toMatchObject({ member_name: "Beto Kids", ministries: ["kids"] });
      expect(kid).toHaveProperty("hasPassword");
      expect(kid).toHaveProperty("photoUrl");
    });
  });

  describe("GET /api/admin/login-events — ministry scoping", () => {
    it("omits a Kids-only member from a worship admin's list", async () => {
      signedInAs("admin");
      expect(await idsFrom(await loginEventsGET())).not.toContain("m-kids");
    });

    it("INCLUDES a member with no `ministries` field", async () => {
      signedInAs("admin");
      expect(await idsFrom(await loginEventsGET())).toEqual(["m-dual", "m-empty", "m-legacy"]);
    });

    it("returns EVERYONE to a super-admin", async () => {
      signedInAs("super-admin");
      expect(await idsFrom(await loginEventsGET())).toEqual(["m-dual", "m-empty", "m-kids", "m-legacy"]);
    });

    it("still joins login events onto the members it does return", async () => {
      signedInAs("admin");
      const body = (await (await loginEventsGET()).json()) as { _id: string; loginCount: number }[];
      expect(body.find((m) => m._id === "m-legacy")!.loginCount).toBe(2);
    });

    it("reads dotted and undotted events alike, newest first", async () => {
      signedInAs("admin");
      const body = (await (await loginEventsGET()).json()) as {
        _id: string;
        events: { _id: string; provider: string }[];
      }[];
      const legacy = body.find((m) => m._id === "m-legacy")!;
      expect(legacy.events.map((e) => e.provider).sort()).toEqual(["credentials", "google"]);
      expect(legacy.events[0]._id).toBe("loginEvent.33333333-3333-4333-8333-333333333333");
    });

    it("sends no email, member ref or grant field (N-A1 D4, A2), and counts app use (D3)", async () => {
      signedInAs("admin");
      const res = await loginEventsGET();
      const text = JSON.stringify(await res.json());
      expect(text).not.toContain("@example.com");
      expect(text).not.toContain("memberId");
      expect(text).not.toContain("providers");
      expect(text).not.toContain("createdAt");
      const body = JSON.parse(text) as { _id: string; lastAppUse: string | null; lastActive: string | null; loginCount: number }[];
      const dual = body.find((m) => m._id === "m-dual")!;
      expect(dual).toMatchObject({ lastAppUse: "2026-08-21T10:00:00Z", lastActive: "2026-08-21T10:00:00Z", loginCount: 0 });
      // App use alone puts Carla first (newest activity).
      expect(body[0]._id).toBe("m-dual");
    });

    it("fails closed when the app-use read fails (a missing write token included)", async () => {
      signedInAs("admin");
      h.grants.mockResolvedValue({ ok: false });
      const res = await loginEventsGET();
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "activity_unavailable" });
    });
  });
});

describe("GET /api/admin/login-events — read token (fail closed)", () => {
  it.each([
    ["admin", ""],
    ["admin", undefined],
    ["super-admin", ""],
    ["super-admin", undefined],
  ])("as %s with the read token %j: 500 activity_unavailable and no data read", async (role, token) => {
    signedInAs(role);
    vi.stubEnv("SANITY_API_READ_TOKEN", token as string);
    const res = await loginEventsGET();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "activity_unavailable" });
    expect(h.serverFetch).not.toHaveBeenCalled();
    expect(h.grants).not.toHaveBeenCalled();
  });

  it.each([["test-read-token"], [undefined]])("still answers 403 first when unauthorized (read token %j)", async (token) => {
    vi.stubEnv("SANITY_API_READ_TOKEN", token as string);
    h.requireActiveManager.mockResolvedValue(null);
    expect((await loginEventsGET()).status).toBe(403);
    signedInAs("content-editor");
    expect((await loginEventsGET()).status).toBe(403);
    expect(h.serverFetch).not.toHaveBeenCalled();
  });
});
