// app/appAuth/__tests__/publicationDoors.test.ts — the native app's «Publicar / despublicar» doors
// (ADR-0091 A-W3, spec `2026-11-30-native-publish-design.md` D2–D4): the read and the two writes
// onto the web's `publishReady` and `unpublishRoles`. Who may use them is the web's rule (an
// active manager who is not a content-editor); every door 404s a malformed id before the fresh
// access read, re-reads access fresh, answers a throw with 503, builds the writer body itself, and
// sends no member id.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const loadAppGrant = vi.hoisted(() => vi.fn());
vi.mock("@/app/appAuth/grantStore", () => ({
  APP_REVOKE_REASON: { signOut: "app_sign_out", member: "member_revoked", admin: "admin_revoked" },
  loadAppGrant,
}));

const getMemberAccess = vi.fn();
const fetchMemberAccessFresh = vi.fn();
vi.mock("@/app/utils/memberAccess", () => ({
  getMemberAccess: (...a: unknown[]) => getMemberAccess(...a),
  fetchMemberAccessFresh: (...a: unknown[]) => fetchMemberAccessFresh(...a),
}));

const publishReady = vi.fn();
vi.mock("@/app/utils/publishReadyCommit", () => ({ publishReady: (...a: unknown[]) => publishReady(...a) }));
const unpublishRoles = vi.fn();
vi.mock("@/app/utils/roleUnpublishCommit", () => ({ unpublishRoles: (...a: unknown[]) => unpublishRoles(...a) }));

const loadSources = vi.fn();
const assembleService = vi.fn();
vi.mock("@/app/utils/publishReadyBundle", () => ({
  loadServiceReadinessSources: (...a: unknown[]) => loadSources(...a),
  assembleService: (...a: unknown[]) => assembleService(...a),
}));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() } }));
const publishRefusalFor = vi.fn();
vi.mock("@/app/mcp/reads/publishRefusal", () => ({ publishRefusalFor: (...a: unknown[]) => publishRefusalFor(...a) }));

import { GET } from "@/app/api/app/v1/admin/publication/[roleId]/route";
import { POST as PUBLISH } from "@/app/api/app/v1/admin/publication/[roleId]/publish/route";
import { POST as UNPUBLISH } from "@/app/api/app/v1/admin/publication/[roleId]/unpublish/route";
import { signAppAccessToken } from "../tokens";

const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";
const ADMIN = { active: true, role: "admin", ministries: ["worship"], managesMinistries: [], ministryRoles: [] };
const ROLE_ID = "sun-1";
const ROLE = {
  _id: ROLE_ID,
  _rev: "r1",
  _type: "sunday_role",
  published: false,
  week: "2099-01-04",
  Lead: [{ _key: "l1", _type: "reference", _ref: "m7" }],
  BGVs: [],
  Chorus: [],
  instruments: [],
  foh_team: [],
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

function sources(rolesOk = true) {
  return {
    sources: { roles: rolesOk ? "ready" : "error" },
    rolesById: rolesOk ? new Map([[ROLE_ID, ROLE]]) : new Map(),
    roleSummary: {
      targets: [{ canonicalIds: [ROLE_ID], records: [{ id: ROLE_ID, rev: "r1", members: [{ _id: "m7", alias: "Luis" }] }] }],
    },
  };
}

beforeEach(() => {
  loadAppGrant.mockReset().mockResolvedValue({
    ok: true,
    grant: { _id: GRANT_ID, _rev: "r1", sub: "m1", clientId: "backstage-ios", platform: "ios", origin: ORIGIN, revoked: false },
  });
  getMemberAccess.mockReset().mockResolvedValue(ADMIN);
  fetchMemberAccessFresh.mockReset().mockResolvedValue(ADMIN);
  publishReady.mockReset();
  unpublishRoles.mockReset();
  loadSources.mockReset().mockResolvedValue(sources());
  assembleService.mockReset().mockReturnValue({
    readiness: { publishState: "draft", setlistStatus: "none" },
    observation: { roleRev: "r1", role: ROLE },
  });
  publishRefusalFor.mockReset().mockReturnValue({
    ready: true,
    refusals: [],
    copy: [],
    blockers: { hard: [], workflow: [] },
    blockerCopy: { hard: [], workflow: [] },
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

async function bearer(): Promise<Record<string, string>> {
  const { token } = await signAppAccessToken({ key: KEY, origin: ORIGIN, sub: "m1", grantId: GRANT_ID });
  return { host: "localhost:3000", authorization: `Bearer ${token}` };
}

type CallOpts = { id?: string; body?: string; headers?: Record<string, string> };
const base = (id: string) => `${ORIGIN}/api/app/v1/admin/publication/${encodeURIComponent(id)}`;
const ctx = (id: string) => ({ params: Promise.resolve({ roleId: id }) });

const read = async (o: CallOpts = {}) =>
  GET(new Request(base(o.id ?? ROLE_ID), { headers: o.headers ?? (await bearer()) }), ctx(o.id ?? ROLE_ID));
const write = (handler: typeof PUBLISH, path: string, fallback: unknown) => async (o: CallOpts = {}) =>
  handler(
    new Request(`${base(o.id ?? ROLE_ID)}/${path}`, {
      method: "POST",
      headers: { ...(o.headers ?? (await bearer())), "content-type": "application/json" },
      body: o.body ?? JSON.stringify(fallback),
    }),
    ctx(o.id ?? ROLE_ID),
  );
const publish = write(PUBLISH, "publish", { rev: "r1" });
const unpublish = write(UNPUBLISH, "unpublish", { rev: "r1" });

const doors = [
  { name: "GET read", call: read, touched: () => loadSources },
  { name: "POST publish", call: publish, touched: () => publishReady },
  { name: "POST unpublish", call: unpublish, touched: () => unpublishRoles },
] as const;

describe.each(doors)("$name", ({ call, touched }) => {
  it("401s without a token and 403s a member or a content-editor, before any read or write", async () => {
    expect((await call({ headers: { host: "localhost:3000" } })).status).toBe(401);
    getMemberAccess.mockResolvedValueOnce({ ...ADMIN, role: "member" });
    expect((await call()).status).toBe(403);
    getMemberAccess.mockResolvedValueOnce({ ...ADMIN, role: "content-editor" });
    expect((await call()).status).toBe(403);
    expect(fetchMemberAccessFresh).not.toHaveBeenCalled();
    expect(touched()).not.toHaveBeenCalled();
  });

  it("404s a malformed id before the fresh access read", async () => {
    expect((await call({ id: "drafts.sun-1" })).status).toBe(404);
    expect(fetchMemberAccessFresh).not.toHaveBeenCalled();
    expect(touched()).not.toHaveBeenCalled();
  });

  it("re-reads access fresh: inactive 401, demoted 403, failed 503 — nothing read or written after", async () => {
    fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, active: false });
    const res = await call();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "account_disabled" });
    fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, role: "member" });
    expect((await call()).status).toBe(403);
    fetchMemberAccessFresh.mockRejectedValueOnce(new Error("sanity down"));
    expect((await call()).status).toBe(503);
    expect(touched()).not.toHaveBeenCalled();
  });

  it("a throw from the read or the writer is 503", async () => {
    touched().mockRejectedValueOnce(new Error("boom"));
    expect((await call()).status).toBe(503);
  });
});

describe("GET /api/app/v1/admin/publication/[roleId]", () => {
  it("answers the snapshot's service, team and verdict, names only, no-store", async () => {
    const res = await read();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = await res.json();
    expect(body.service).toEqual({ id: ROLE_ID, kind: "sunday", date: "2099-01-04", time: null, title: "Domingo", leads: ["Luis"] });
    expect(body).toMatchObject({ state: "draft", rev: "r1", canPublish: true, assignees: 1 });
    expect(JSON.stringify(body)).not.toContain('"m7"');
    expect(assembleService).toHaveBeenCalledWith(expect.anything(), ROLE_ID);
  });

  it("a failed roles source is 503, never 404 and never a state", async () => {
    loadSources.mockResolvedValueOnce(sources(false));
    assembleService.mockReturnValueOnce(null);
    expect((await read()).status).toBe(503);
    expect(assembleService).not.toHaveBeenCalled();
  });

  it("an unknown service is 404", async () => {
    assembleService.mockReturnValueOnce(null);
    expect((await read()).status).toBe(404);
  });
});

describe("POST …/publish", () => {
  it("builds the ready body itself; nothing else the client sent reaches the writer", async () => {
    publishReady.mockResolvedValueOnce({ ok: true, status: 200, body: { ok: true }, effects: {} });
    const res = await publish({ body: JSON.stringify({ rev: "r1", mode: "recover", roles: [{ id: "other" }] }) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ published: true });
    expect(publishReady).toHaveBeenCalledWith({ mode: "ready", roles: [{ id: ROLE_ID, rev: "r1" }] });
  });

  it("acknowledged blockers make it an override, passed as sent", async () => {
    publishReady.mockResolvedValueOnce({ ok: true, status: 200, body: { ok: true }, effects: {} });
    await publish({ body: JSON.stringify({ rev: "r1", acknowledgedBlockers: ["team_empty"] }) });
    expect(publishReady).toHaveBeenCalledWith({ mode: "override", roles: [{ id: ROLE_ID, rev: "r1", acknowledgedBlockers: ["team_empty"] }] });
  });

  it("bad JSON, a non-object body or a missing rev is 400 with no write", async () => {
    for (const body of ["{nope", "null", "[]", "{}"]) {
      const res = await publish({ body });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("invalid_request");
    }
    expect(publishReady).not.toHaveBeenCalled();
  });

  it("a refusal is reduced to code, conflict and string issues — no ids, no per-service detail", async () => {
    publishReady.mockResolvedValueOnce({
      ok: false,
      status: 409,
      body: { error: "stale_revision", conflict: true, details: { mode: "ready", services: [{ id: ROLE_ID, reasons: ["already_published"], storedRev: "r2" }] } },
    });
    const res = await publish();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "stale_revision", conflict: true });
  });
});

describe("POST …/unpublish", () => {
  it("builds { roles: [{ id, rev }] } itself and answers unpublished", async () => {
    unpublishRoles.mockResolvedValueOnce({ ok: true, status: 200, body: { ok: true }, effects: { toPatch: [], alreadyDraft: [] } });
    const res = await unpublish({ body: JSON.stringify({ rev: "r1", mode: "recover" }) });
    expect(await res.json()).toEqual({ unpublished: true });
    expect(unpublishRoles).toHaveBeenCalledWith({ roles: [{ id: ROLE_ID, rev: "r1" }] });
  });

  it("a refusal keeps only code and conflict", async () => {
    unpublishRoles.mockResolvedValueOnce({ ok: false, status: 409, body: { error: "ambiguous_target", conflict: true, details: { conflictingIds: ["x"] } } });
    const res = await unpublish();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "ambiguous_target", conflict: true });
  });
});
