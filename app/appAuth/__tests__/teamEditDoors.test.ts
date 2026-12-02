// app/appAuth/__tests__/teamEditDoors.test.ts — the native app's «Editar equipo» doors (ADR-0091 A-W4,
// spec `2026-12-02-native-team-edit-design.md` D2–D5): the check and the save onto the chat card's
// server editor. Who may use them is the web's rule (an active manager who is not a content-editor);
// both 404 a malformed id before the fresh access read, re-read access fresh, bind the member-read
// scope to the LIVE role, narrow the edit to one service before the editor runs, and never forward
// the editor's model text.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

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

const checkEditor = vi.hoisted(() => vi.fn());
const saveEditor = vi.hoisted(() => vi.fn());
vi.mock("@/app/mcp/tools/serviceEditor", async (original) => ({
  ...(await original<typeof import("@/app/mcp/tools/serviceEditor")>()),
  checkServiceEditsAppResult: (...a: unknown[]) => checkEditor(...a),
  saveServiceEditsResult: (...a: unknown[]) => saveEditor(...a),
}));

import { POST as CHECK } from "@/app/api/app/v1/admin/team-edits/[roleId]/check/route";
import { POST as SAVE } from "@/app/api/app/v1/admin/team-edits/[roleId]/save/route";
import { signAppAccessToken } from "../tokens";

const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";
const ADMIN = { active: true, role: "admin", ministries: ["worship"], managesMinistries: [], ministryRoles: [] };
const SUPER = { ...ADMIN, role: "super-admin" };
const ROLE_ID = "sun-8";
const CHANGE = {
  service: ROLE_ID,
  baseRev: "r1",
  target: { _type: "sunday_role", date: "2099-01-04", countsForFairness: true, leads: [], bgvs: ["t1"], chorus: [], instruments: [], foh: [] },
  diff: { removed: [], added: [{ row: "bgv", member: "t1" }] },
  mac: "m",
  unit: [ROLE_ID],
  lines: ["domingo 4 · BGV: entra Anel"],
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
    grant: { _id: GRANT_ID, _rev: "r1", sub: "m1", clientId: "backstage-ios", platform: "ios", origin: ORIGIN, revoked: false },
  });
  getMemberAccess.mockReset().mockResolvedValue(ADMIN);
  fetchMemberAccessFresh.mockReset().mockResolvedValue(ADMIN);
  checkEditor.mockReset().mockResolvedValue({
    content: [{ type: "text", text: "Argumentos para save_service_edits (pásalos tal cual): {}" }],
    structuredContent: { ok: true, month: "2099-01", board: [{ service: "sun-1" }, { service: ROLE_ID, seats: [] }], changes: [], warnings: [] },
  });
  saveEditor.mockReset().mockResolvedValue({
    content: [{ type: "text", text: "Resultado del guardado:" }],
    structuredContent: { ok: true, month: "2099-01", services: [{ service: ROLE_ID, status: "saved" }] },
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

async function bearer(): Promise<Record<string, string>> {
  const { token } = await signAppAccessToken({ key: KEY, origin: ORIGIN, sub: "m1", grantId: GRANT_ID });
  return { host: "localhost:3000", authorization: `Bearer ${token}` };
}

type CallOpts = { id?: string; body?: unknown; headers?: Record<string, string> };
const ctx = (id: string) => ({ params: Promise.resolve({ roleId: id }) });
const door = (handler: typeof CHECK, step: string, fallback: unknown) => async (o: CallOpts = {}) =>
  handler(
    new Request(`${ORIGIN}/api/app/v1/admin/team-edits/${encodeURIComponent(o.id ?? ROLE_ID)}/${step}`, {
      method: "POST",
      headers: { ...(o.headers ?? (await bearer())), "content-type": "application/json" },
      body: typeof o.body === "string" ? o.body : JSON.stringify(o.body ?? fallback),
    }),
    ctx(o.id ?? ROLE_ID),
  );
const check = door(CHECK, "check", { month: "2099-01", edits: [] });
const save = door(SAVE, "save", { month: "2099-01", changes: [CHANGE] });

const doors = [
  { name: "POST check", call: check, editor: () => checkEditor },
  { name: "POST save", call: save, editor: () => saveEditor },
] as const;

describe.each(doors)("$name", ({ call, editor }) => {
  it("401s without a token and 403s a member or a content-editor, before any read", async () => {
    expect((await call({ headers: { host: "localhost:3000" } })).status).toBe(401);
    getMemberAccess.mockResolvedValueOnce({ ...ADMIN, role: "member" });
    expect((await call()).status).toBe(403);
    getMemberAccess.mockResolvedValueOnce({ ...ADMIN, role: "content-editor" });
    expect((await call()).status).toBe(403);
    expect(fetchMemberAccessFresh).not.toHaveBeenCalled();
    expect(editor()).not.toHaveBeenCalled();
  });

  it("404s a malformed id before the fresh access read", async () => {
    expect((await call({ id: "drafts.sun-8" })).status).toBe(404);
    expect(fetchMemberAccessFresh).not.toHaveBeenCalled();
    expect(editor()).not.toHaveBeenCalled();
  });

  it("re-reads access fresh: inactive 401, demoted 403, failed 503, and the editor never runs", async () => {
    fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, active: false });
    expect((await call()).status).toBe(401);
    fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, role: "content-editor" });
    expect((await call()).status).toBe(403);
    fetchMemberAccessFresh.mockRejectedValueOnce(new Error("sanity down"));
    expect((await call()).status).toBe(503);
    expect(editor()).not.toHaveBeenCalled();
  });

  it("refuses bad JSON and a body outside the editor's schema with 400, before the editor", async () => {
    expect((await call({ body: "{" })).status).toBe(400);
    const res = await call({ body: { month: "nope" } });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_request");
    expect(editor()).not.toHaveBeenCalled();
  });

  it("binds the member-read scope to the LIVE role, never the token's (D3)", async () => {
    getMemberAccess.mockResolvedValue(SUPER);
    fetchMemberAccessFresh.mockResolvedValue(ADMIN);
    await call();
    expect(editor().mock.calls[0][1]).toEqual({ sub: "m1", origin: ORIGIN, allMembers: false });
    fetchMemberAccessFresh.mockResolvedValue(SUPER);
    await call();
    expect(editor().mock.calls[1][1]).toEqual({ sub: "m1", origin: ORIGIN, allMembers: true });
  });
});

describe("the check door", () => {
  it("narrows to one service: a move, a header, another service or a foreign seat is 400 before the editor (D4)", async () => {
    const seat = { service: ROLE_ID, row: "bgv", member: "t" };
    for (const edits of [
      [{ op: "move", from: seat, to: { service: "sun-15", row: "bgv" } }],
      [{ op: "header", service: ROLE_ID, countsForFairness: false }],
      [{ op: "place", service: "sun-15", row: "bgv", member: "t" }],
    ]) {
      const res = await check({ body: { month: "2099-01", edits } });
      expect(res.status).toBe(400);
    }
    expect((await check({ body: { month: "2099-01", edits: [], seat: { service: "sun-15", row: "bgv" } } })).status).toBe(400);
    expect(checkEditor).not.toHaveBeenCalled();
  });

  it("calls the editor under its own label and answers the one service, without the model's text", async () => {
    const res = await check();
    expect(res.status).toBe(200);
    expect(checkEditor.mock.calls[0][3]).toBe("app_check_team_edit");
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.board).toEqual([{ service: ROLE_ID, seats: [] }]);
    expect(JSON.stringify(body)).not.toContain("save_service_edits");
  });

  it("answers 503 when the editor threw", async () => {
    checkEditor.mockResolvedValueOnce({ isError: true, content: [{ type: "text", text: "No se pudo revisar el mes" }] });
    expect((await check()).status).toBe(503);
  });
});

describe("the save door", () => {
  it("takes one change of this service, saved alone (D4)", async () => {
    expect((await save({ body: { month: "2099-01", changes: [CHANGE, CHANGE] } })).status).toBe(400);
    expect((await save({ body: { month: "2099-01", changes: [{ ...CHANGE, unit: [ROLE_ID, "sun-15"] }] } })).status).toBe(400);
    expect(saveEditor).not.toHaveBeenCalled();
  });

  it("calls the editor under its own label and answers its statuses", async () => {
    const res = await save();
    expect(saveEditor.mock.calls[0][3]).toBe("app_save_team_edit");
    expect(await res.json()).toEqual({ ok: true, month: "2099-01", services: [{ service: ROLE_ID, status: "saved" }] });
  });

  it("a throw is «outcome unknown», so the phone repeats the same body", async () => {
    saveEditor.mockResolvedValueOnce({ isError: true, content: [{ type: "text", text: "No pude confirmar qué se guardó." }] });
    const res = await save();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ refused: true, code: "outcome_unknown" });
  });

  it("is wrapped: the writer delivers mail (pinned here, since appAuthStatic also accepts an unwrapped door)", () => {
    const route = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../api/app/v1/admin/team-edits/[roleId]/save/route.ts");
    expect(readFileSync(route, "utf8")).toContain("export const POST = withVerificationRunContext(postHandler);");
  });
});
