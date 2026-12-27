// app/appAuth/__tests__/peopleDoors.test.ts — the native app's «Personas» doors (ADR-0091 N-PE1, spec
// `docs/superpowers/specs/2026-12-10-native-people-design.md`). The writers are mocked (their own tests own
// their behaviour); here: who may call (a FRESH super-admin), tokens not ids, the projection (no id, no
// password hash), the step-up rule per door and per access field (D7), the body allowlist (D5), the self
// refusals (D11, D12, A5), the delete retry over the pools (D12) and the Spanish words (A4, A11).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

const loadAppGrant = vi.hoisted(() => vi.fn());
const revokeAllAppGrants = vi.hoisted(() => vi.fn());
vi.mock("@/app/appAuth/grantStore", () => ({
  APP_REVOKE_REASON: { signOut: "app_sign_out", member: "member_revoked", admin: "admin_revoked" },
  loadAppGrant,
  revokeAllAppGrants: (...a: unknown[]) => revokeAllAppGrants(...a),
}));

const getMemberAccess = vi.hoisted(() => vi.fn());
const fetchMemberAccessFresh = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/memberAccess", () => ({
  getMemberAccess: (...a: unknown[]) => getMemberAccess(...a),
  fetchMemberAccessFresh: (...a: unknown[]) => fetchMemberAccessFresh(...a),
}));

const opFetch = vi.hoisted(() => vi.fn());
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: (...a: unknown[]) => opFetch(...a) } }));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() }, writeClient: {} }));

const createMember = vi.hoisted(() => vi.fn());
const patchMember = vi.hoisted(() => vi.fn());
const deleteMember = vi.hoisted(() => vi.fn());
const deletedMemberPoolIds = vi.hoisted(() => vi.fn());
const setMemberDisabled = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/memberCommit", () => ({
  createMember: (...a: unknown[]) => createMember(...a),
  patchMember: (...a: unknown[]) => patchMember(...a),
  deleteMember: (...a: unknown[]) => deleteMember(...a),
  deletedMemberPoolIds: (...a: unknown[]) => deletedMemberPoolIds(...a),
  setMemberDisabled: (...a: unknown[]) => setMemberDisabled(...a),
}));
const setMemberPasswordAsAdmin = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/memberPasswordCommit", () => ({ setMemberPasswordAsAdmin: (...a: unknown[]) => setMemberPasswordAsAdmin(...a) }));
const setMemberPhoto = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/memberPhotoCommit", () => ({ setMemberPhoto: (...a: unknown[]) => setMemberPhoto(...a) }));
const storedRevisionOfType = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/typePin", () => ({ storedRevisionOfType: (...a: unknown[]) => storedRevisionOfType(...a) }));

import { GET as LIST, POST as CREATE } from "@/app/api/app/v1/admin/people/route";
import { DELETE as REMOVE, PATCH as EDIT } from "@/app/api/app/v1/admin/people/[token]/route";
import { PATCH as ACCESS } from "@/app/api/app/v1/admin/people/[token]/access/route";
import { POST as PASSWORD } from "@/app/api/app/v1/admin/people/[token]/password/route";
import { POST as PHOTO } from "@/app/api/app/v1/admin/people/[token]/photo/route";
import { POST as REVOKE } from "@/app/api/app/v1/admin/people/[token]/app-sessions/revoke/route";
import { memberToken } from "@/app/mcp/monthProposals/memberTokens";
import { PEOPLE_TOKEN_ROOT } from "@/app/utils/appPeopleDoor";
import { signAppAccessToken } from "../tokens";

const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const OAUTH = "o".repeat(48);
const OAUTH_KEY = new TextEncoder().encode(OAUTH);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";
const SELF = "m-self";
const access = (role: string) => ({ active: true, role, ministries: ["worship"], managesMinistries: [], ministryRoles: [] });
const tokenOf = (id: string) => memberToken(OAUTH_KEY, PEOPLE_TOKEN_ROOT, id);

const ROWS = [
  {
    _id: "m-anel", member_name: "Anel Ruiz", alias: "Anita", email: "anel@example.com", role: "member", memberType: ["voz"],
    instruments: [], notifPrefs: { emailAssigned: false }, ministries: ["worship", "jovenes"], managesMinistries: [],
    ministryRoles: [{ _key: "k", ministry: "jovenes", level: "leader", groups: ["invencibles"], leaderOf: ["invencibles"] }],
    disabled: false, hasPassword: true, photoUrl: "https://cdn.sanity.io/images/p/d/anel.jpg", passwordHash: "LEAK",
    unavailableDates: ["2026-12-20"], unavailabilityNotes: "LEAKNOTE",
  },
  { _id: SELF, member_name: "Frank", email: "frank@example.com", role: "super-admin", hasPassword: false },
];

const saved: Record<string, string | undefined> = {};
beforeAll(() => {
  for (const k of ["APP_AUTH_SECRET", "APP_AUTH_DISABLED", "VERCEL_ENV", "MCP_OAUTH_SECRET"]) saved[k] = process.env[k];
  process.env.APP_AUTH_SECRET = SECRET;
  process.env.MCP_OAUTH_SECRET = OAUTH;
  delete process.env.APP_AUTH_DISABLED;
  delete process.env.VERCEL_ENV;
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
function grant(createdAt: string) {
  return { ok: true, grant: { _id: GRANT_ID, _rev: "r1", sub: SELF, clientId: "backstage-ios", platform: "ios", origin: ORIGIN, revoked: false, createdAt } };
}
const recent = () => loadAppGrant.mockResolvedValue(grant(minutesAgo(2)));

beforeEach(() => {
  loadAppGrant.mockReset().mockResolvedValue(grant(minutesAgo(60)));
  revokeAllAppGrants.mockReset().mockResolvedValue({ ok: true, revoked: 2 });
  getMemberAccess.mockReset().mockResolvedValue(access("super-admin"));
  fetchMemberAccessFresh.mockReset().mockResolvedValue(access("super-admin"));
  opFetch.mockReset().mockImplementation(async (q: string, params?: { id?: string }) => {
    // The id list (`*[...]._id`); priv() reads carry `^._id` inside, so match the END of the query.
    if (/\]\._id\s*$/.test(q)) return ROWS.map((r) => r._id);
    if (q.includes("_id == $id")) return ROWS.find((r) => r._id === params?.id) ?? null;
    return ROWS;
  });
  createMember.mockReset().mockResolvedValue({ ok: true, status: 201, body: { _id: "m-anel", passwordHash: "LEAK" }, effects: { id: "m-anel" } });
  patchMember.mockReset().mockResolvedValue({ ok: true, status: 200, body: { _id: "m-anel", passwordHash: "LEAK" }, effects: { ruleLines: [], notes: [] } });
  deleteMember.mockReset().mockResolvedValue({ status: 200, body: { ok: true } });
  deletedMemberPoolIds.mockReset().mockResolvedValue([]);
  setMemberDisabled.mockReset().mockResolvedValue({ ok: true, status: 200, body: { _id: "m-anel", passwordHash: "LEAK" }, effects: { changed: true } });
  setMemberPasswordAsAdmin.mockReset().mockResolvedValue({ ok: true });
  setMemberPhoto.mockReset().mockResolvedValue({ ok: true, photoUrl: "https://cdn.sanity.io/images/p/d/new.jpg" });
  storedRevisionOfType.mockReset().mockResolvedValue("rev");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

async function headers(json = true): Promise<Record<string, string>> {
  const { token } = await signAppAccessToken({ key: KEY, origin: ORIGIN, sub: SELF, grantId: GRANT_ID });
  return { host: "localhost:3000", authorization: `Bearer ${token}`, ...(json ? { "content-type": "application/json" } : {}) };
}
type Handler = (r: Request, ctx: { params: Promise<{ token: string }> }) => Promise<Response>;
async function call(handler: Handler, method: string, token: string, body?: unknown, path = ""): Promise<Response> {
  const init: RequestInit = { method, headers: await headers() };
  if (body !== undefined) init.body = JSON.stringify(body);
  return handler(new Request(`${ORIGIN}/api/app/v1/admin/people/${token}${path}`, init), { params: Promise.resolve({ token }) });
}
const list = async () => LIST(new Request(`${ORIGIN}/api/app/v1/admin/people`, { headers: await headers() }));
const create = async (body: unknown) =>
  CREATE(new Request(`${ORIGIN}/api/app/v1/admin/people`, { method: "POST", headers: await headers(), body: JSON.stringify(body) }));

const ANEL = tokenOf("m-anel");

describe("who may call (D1)", () => {
  it("refuses an admin on the token's level, before any read", async () => {
    getMemberAccess.mockResolvedValue(access("admin"));
    expect((await list()).status).toBe(403);
    expect(opFetch).not.toHaveBeenCalled();
  });

  it("refuses when the FRESH read says the caller is now only an admin", async () => {
    fetchMemberAccessFresh.mockResolvedValue(access("admin"));
    expect((await list()).status).toBe(403);
    expect((await call(EDIT, "PATCH", ANEL, { alias: "A" })).status).toBe(403);
    expect(patchMember).not.toHaveBeenCalled();
  });

  it("answers 503 without the token key, before any read", async () => {
    const was = process.env.MCP_OAUTH_SECRET;
    delete process.env.MCP_OAUTH_SECRET;
    try {
      expect((await list()).status).toBe(503);
      expect(opFetch).not.toHaveBeenCalled();
    } finally {
      process.env.MCP_OAUTH_SECRET = was;
    }
  });
});

describe("the read (D3)", () => {
  it("projects tokens, names, emails and prefs — never an id, a hash or a day away", async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const text = await res.text();
    for (const leak of ["m-anel", SELF, "LEAK", "LEAKNOTE", "2026-12-20", "_id", "passwordHash"]) expect(text).not.toContain(leak);
    const body = JSON.parse(text) as { people: Record<string, unknown>[]; options: Record<string, unknown> };
    expect(body.people[0]).toMatchObject({
      token: ANEL, name: "Anel Ruiz", alias: "Anita", email: "anel@example.com", role: "member", hasPassword: true,
      ministries: ["worship", "jovenes"], self: false,
      ministryRoles: [{ ministry: "jovenes", level: "leader", groups: ["invencibles"], leaderOf: ["invencibles"] }],
      photoUrl: "https://cdn.sanity.io/images/p/d/anel.jpg?w=144&h=144&fit=crop&fm=jpg",
    });
    expect((body.people[0]!.emailPrefs as Record<string, boolean>).emailAssigned).toBe(false);
    expect(body.people[1]).toMatchObject({ self: true, role: "super-admin", alias: null });
    expect(Object.keys(body.options).sort()).toEqual(["emailPrefs", "instruments", "leveled", "levels", "manageable", "ministries", "roleWords", "roles", "types"]);
  });

  it("binds `all` from the fresh role", async () => {
    await list();
    const params = opFetch.mock.calls.map((c) => c[1] as { all?: boolean } | undefined).find((p) => p && "all" in p);
    expect(params?.all).toBe(true);
  });

  it("answers 503 on a failed read, never an empty list", async () => {
    opFetch.mockRejectedValue(new Error("down"));
    expect((await list()).status).toBe(503);
  });
});

describe("the step-up (D7)", () => {
  it("create always needs a recent sign-in, before the writer", async () => {
    const res = await create({ member_name: "Nueva", email: "n@example.com" });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "reauth_required" });
    expect(createMember).not.toHaveBeenCalled();
    recent();
    const ok = await create({ member_name: "Nueva", email: "n@example.com" });
    expect(ok.status).toBe(201);
    const text = await ok.text();
    expect(text).not.toContain("LEAK");
    expect(text).not.toContain("m-anel");
  });

  it.each(["email", "role", "ministries", "ministryRoles", "managesMinistries"])(
    "a PATCH carrying %s needs a recent sign-in, and nothing is read or written without it",
    async (key) => {
      const res = await call(EDIT, "PATCH", ANEL, { [key]: key === "email" ? "x@example.com" : key === "role" ? "admin" : [] });
      expect(res.status).toBe(403);
      expect(patchMember).not.toHaveBeenCalled();
      expect(opFetch).not.toHaveBeenCalled();
    },
  );

  it("a PATCH of name, alias, Tipo and switches only needs none", async () => {
    const res = await call(EDIT, "PATCH", ANEL, { member_name: "Anel R", alias: "An", memberType: ["voz"], emailPrefs: { emailAssigned: true } });
    expect(res.status).toBe(200);
    expect(patchMember).toHaveBeenCalledWith("m-anel", { member_name: "Anel R", alias: "An", memberType: ["voz"], emailAssigned: true }, SELF);
    const text = await res.text();
    expect(text).not.toContain("LEAK");
    expect(text).not.toContain("m-anel");
  });

  it("access and delete need it, per method", async () => {
    expect((await call(ACCESS, "PATCH", ANEL, { disabled: true }, "/access")).status).toBe(403);
    expect((await call(REMOVE, "DELETE", ANEL)).status).toBe(403);
    expect(setMemberDisabled).not.toHaveBeenCalled();
    expect(deleteMember).not.toHaveBeenCalled();
  });

  it("the password needs it, after its shape", async () => {
    expect((await call(PASSWORD, "POST", ANEL, { password: "short" }, "/password")).status).toBe(400);
    expect((await call(PASSWORD, "POST", ANEL, { password: 12345678 }, "/password")).status).toBe(400);
    expect((await call(PASSWORD, "POST", ANEL, { password: "longenough" }, "/password")).status).toBe(403);
    expect(setMemberPasswordAsAdmin).not.toHaveBeenCalled();
    recent();
    expect((await call(PASSWORD, "POST", ANEL, { password: "longenough" }, "/password")).status).toBe(200);
    expect(setMemberPasswordAsAdmin).toHaveBeenCalledWith("m-anel", "longenough");
  });
});

describe("the body (D5)", () => {
  it("refuses an unknown key and a switch that is not one of the five", async () => {
    recent();
    expect((await call(EDIT, "PATCH", ANEL, { passwordHash: "x" })).status).toBe(400);
    expect((await call(EDIT, "PATCH", ANEL, { disabled: true })).status).toBe(400);
    expect((await call(EDIT, "PATCH", ANEL, { emailPrefs: { role: "super-admin" } })).status).toBe(400);
    expect((await call(EDIT, "PATCH", ANEL, { emailPrefs: { emailAssigned: "yes" } })).status).toBe(400);
    expect((await call(EDIT, "PATCH", ANEL, {})).status).toBe(400);
    expect(patchMember).not.toHaveBeenCalled();
  });

  it("answers 404 for a token that names nobody", async () => {
    expect((await call(EDIT, "PATCH", tokenOf("m-gone"), { alias: "A" })).status).toBe(404);
    expect((await call(EDIT, "PATCH", "m-anel", { alias: "A" })).status).toBe(404);
    expect(patchMember).not.toHaveBeenCalled();
  });

  it("A5: never takes super-admin away from the caller", async () => {
    recent();
    const res = await call(EDIT, "PATCH", tokenOf(SELF), { role: "admin" });
    expect(res.status).toBe(409);
    expect(patchMember).not.toHaveBeenCalled();
  });

  it("A11: the writer's English reaches the phone in Spanish", async () => {
    recent();
    patchMember.mockResolvedValue({ ok: false, status: 400, body: { error: "Invalid role" } });
    const res = await call(EDIT, "PATCH", ANEL, { role: "boss" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "Ese rol no existe." });
  });

  it("a refusal with no words reads «not saved», never «unknown» (nothing was written)", async () => {
    recent();
    patchMember.mockResolvedValue({ ok: false, status: 400, body: {} });
    expect(await (await call(EDIT, "PATCH", ANEL, { role: "admin" })).json()).toEqual({ error: "No se pudo guardar. Intenta de nuevo." });
  });

  it.each(["Not found", "name and email required", "Invalid role", "Invalid ministry", "Nothing to update", "singsAndPlays must be a boolean"])(
    "A11: «%s» (every English refusal the people writers and validateMinistryWrite still answer) reaches the phone in Spanish",
    async (english) => {
      recent();
      patchMember.mockResolvedValue({ ok: false, status: 400, body: { error: english } });
      const { error } = (await (await call(EDIT, "PATCH", ANEL, { role: "admin" })).json()) as { error: string };
      expect(error).not.toBe(english);
      expect(error).toMatch(/[áéíóúñ]|^[A-ZÁÉÍÓÚ¿¡][a-záéíóúñ]/);
    },
  );
});

describe("delete (D12)", () => {
  beforeEach(() => recent());

  it("refuses deleting yourself", async () => {
    expect((await call(REMOVE, "DELETE", tokenOf(SELF))).status).toBe(409);
    expect(deleteMember).not.toHaveBeenCalled();
  });

  it("reaches a person already deleted whose id is still in a pool (the retry), and 404 once clean", async () => {
    deletedMemberPoolIds.mockResolvedValue(["m-gone"]);
    expect((await call(REMOVE, "DELETE", tokenOf("m-gone"))).status).toBe(200);
    expect(deleteMember).toHaveBeenCalledWith("m-gone");
    deletedMemberPoolIds.mockResolvedValue([]);
    expect((await call(REMOVE, "DELETE", tokenOf("m-gone"))).status).toBe(404);
  });

  it("answers 503 when the pools read fails, nothing written", async () => {
    deletedMemberPoolIds.mockRejectedValue(new Error("down"));
    expect((await call(REMOVE, "DELETE", ANEL)).status).toBe(503);
    expect(deleteMember).not.toHaveBeenCalled();
  });

  it("carries the referenced-person refusal and the failed cleanup", async () => {
    deleteMember.mockResolvedValue({ status: 409, body: { error: "member_has_references", message: "No se puede eliminar…", offerRetire: true } });
    expect(await (await call(REMOVE, "DELETE", ANEL)).json()).toMatchObject({ code: "has_references", offerRetire: true });
    deleteMember.mockResolvedValue({ status: 409, body: { error: "member_deleted_pool_cleanup_failed", message: "El miembro fue eliminado…", deleted: true } });
    expect(await (await call(REMOVE, "DELETE", ANEL)).json()).toMatchObject({ code: "cleanup_failed", deleted: true });
  });
});

describe("access, photo and app sessions", () => {
  it("access passes the caller as the operator and answers the projected person", async () => {
    recent();
    const res = await call(ACCESS, "PATCH", ANEL, { disabled: true }, "/access");
    expect(res.status).toBe(200);
    expect(setMemberDisabled).toHaveBeenCalledWith("m-anel", true, { operatorIds: new Set([SELF]) });
    expect(await res.text()).not.toContain("LEAK");
    setMemberDisabled.mockResolvedValue({ ok: false, status: 404, body: { error: "Not found" } });
    expect(await (await call(ACCESS, "PATCH", ANEL, { disabled: false }, "/access")).json()).toMatchObject({ error: "Esta persona ya no existe." });
  });

  it("the photo pins the type before reading the body, and answers in Spanish", async () => {
    const form = () => {
      const f = new FormData();
      f.append("photo", new File([new Uint8Array([0xff, 0xd8, 0xff, 0])], "a.jpg", { type: "image/jpeg" }));
      return f;
    };
    const send = async () => {
      const h = await headers(false);
      return PHOTO(new Request(`${ORIGIN}/api/app/v1/admin/people/${ANEL}/photo`, { method: "POST", headers: h, body: form() }), {
        params: Promise.resolve({ token: ANEL }),
      });
    };
    storedRevisionOfType.mockResolvedValue(null);
    expect((await send()).status).toBe(404);
    expect(setMemberPhoto).not.toHaveBeenCalled();
    storedRevisionOfType.mockResolvedValue("rev");
    setMemberPhoto.mockResolvedValue({ ok: false, code: "too_large" });
    const big = await send();
    expect(big.status).toBe(413);
    expect(await big.json()).toMatchObject({ error: "La imagen no puede superar 5 MB." });
    setMemberPhoto.mockResolvedValue({ ok: true, photoUrl: "https://cdn.sanity.io/images/p/d/new.jpg" });
    expect(await (await send()).json()).toEqual({ photoUrl: "https://cdn.sanity.io/images/p/d/new.jpg?w=144&h=144&fit=crop&fm=jpg" });
  });

  it("closes someone else's app sessions, never your own", async () => {
    const res = await call(REVOKE, "POST", ANEL, undefined, "/app-sessions/revoke");
    expect(await res.json()).toEqual({ ok: true, revoked: 2 });
    expect(revokeAllAppGrants).toHaveBeenCalledWith("m-anel", expect.any(String), "admin_revoked");
    expect((await call(REVOKE, "POST", tokenOf(SELF), undefined, "/app-sessions/revoke")).status).toBe(409);
    expect(revokeAllAppGrants).toHaveBeenCalledTimes(1);
  });
});

// D15: the contract the XCTests decode, `native/contract/people-bodies.json`, built from the doors' real
// answers (regenerate after a deliberate change with
// `UPDATE_PEOPLE_CONTRACT=1 npx vitest run app/appAuth/__tests__/peopleDoors.test.ts`).
describe("contract fixture", () => {
  it("matches native/contract/people-bodies.json", async () => {
    const { readFileSync, writeFileSync } = await import("node:fs");
    const path = await import("node:path");
    const FIXTURE = path.resolve(__dirname, "../../../native/contract/people-bodies.json");
    const body = async (res: Promise<Response>) => {
      const r = await res;
      return { status: r.status, body: (await r.json()) as unknown };
    };
    const reauth = await body(call(REMOVE, "DELETE", ANEL));
    recent();
    const listed = await body(list());
    const created = await body(create({ member_name: "Nueva", email: "n@example.com" }));
    const edited = await body(call(EDIT, "PATCH", ANEL, { alias: "An" }));
    const gone = await body(call(EDIT, "PATCH", tokenOf("m-gone"), { alias: "A" }));
    const noChanges = await body(call(EDIT, "PATCH", ANEL, {}));
    const selfRole = await body(call(EDIT, "PATCH", tokenOf(SELF), { role: "admin" }));
    const selfDelete = await body(call(REMOVE, "DELETE", tokenOf(SELF)));
    const selfRevoke = await body(call(REVOKE, "POST", tokenOf(SELF), undefined, "/app-sessions/revoke"));
    const access = await body(call(ACCESS, "PATCH", ANEL, { disabled: true }, "/access"));
    const password = await body(call(PASSWORD, "POST", ANEL, { password: "longenough" }, "/password"));
    const passwordShort = await body(call(PASSWORD, "POST", ANEL, { password: "short" }, "/password"));
    setMemberPasswordAsAdmin.mockResolvedValueOnce({ ok: false, code: "leaked" });
    const passwordLeaked = await body(call(PASSWORD, "POST", ANEL, { password: "password123" }, "/password"));
    const revoked = await body(call(REVOKE, "POST", ANEL, undefined, "/app-sessions/revoke"));
    const deleted = await body(call(REMOVE, "DELETE", ANEL));
    deleteMember.mockResolvedValue({ status: 409, body: { error: "member_has_references", message: "No se puede eliminar: tiene servicios.", offerRetire: true } });
    const hasReferences = await body(call(REMOVE, "DELETE", ANEL));
    deleteMember.mockResolvedValue({ status: 409, body: { error: "member_deleted_pool_cleanup_failed", message: "El miembro fue eliminado, pero falta limpiar las reglas.", deleted: true } });
    const cleanupFailed = await body(call(REMOVE, "DELETE", ANEL));
    patchMember.mockResolvedValue({ ok: false, status: 409, body: { error: "Ese correo ya lo tiene Beto.", code: "email_taken" } });
    const writerRefusal = await body(call(EDIT, "PATCH", ANEL, { email: "taken@example.com" }));
    patchMember.mockRejectedValue(new Error("network"));
    const unknown = await body(call(EDIT, "PATCH", ANEL, { alias: "Z" }));
    const contract = {
      _comment:
        "N-PE1 spec D15. The «Personas» doors under /api/app/v1/admin/people. Built by app/appAuth/__tests__/peopleDoors.test.ts from the real handlers. Regenerate with UPDATE_PEOPLE_CONTRACT=1.",
      list: listed, create: created, edit: edited, access, password, revoke: revoked, delete: deleted,
      errors: { reauth, gone, noChanges, selfRole, selfDelete, selfRevoke, passwordShort, passwordLeaked, hasReferences, cleanupFailed, writerRefusal, unknown },
    };
    const built = `${JSON.stringify(contract, null, 2)}\n`;
    if (process.env.UPDATE_PEOPLE_CONTRACT === "1") writeFileSync(FIXTURE, built);
    expect(readFileSync(FIXTURE, "utf8")).toBe(built);
    for (const leak of ['"m-anel"', '"m-self"', "LEAK", "passwordHash", "_id"]) expect(built).not.toContain(leak);
  });
});
