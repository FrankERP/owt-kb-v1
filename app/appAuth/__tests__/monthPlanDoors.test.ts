// app/appAuth/__tests__/monthPlanDoors.test.ts — the native app's «Generar mes» doors (ADR-0091 A-M1,
// spec `2026-12-04-native-generate-month-design.md` D2–D4): the solve and the apply onto the chat's
// `solve_month` / `apply_schedule`. Who may use them is the web's rule (an active manager who is not a
// content-editor); both re-read access fresh, bind the member-read scope to the LIVE role, call the
// tool under their own log label, and never forward the tool's model text. The apply forwards
// `waivers` verbatim (A-M2 D5), and stays unwrapped only because drafts send nothing (D2).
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

const solveTool = vi.hoisted(() => vi.fn());
const applyTool = vi.hoisted(() => vi.fn());
vi.mock("@/app/mcp/tools/solveMonth", async (original) => ({
  ...(await original<typeof import("@/app/mcp/tools/solveMonth")>()),
  solveMonthResult: (...a: unknown[]) => solveTool(...a),
}));
vi.mock("@/app/mcp/tools/applySchedule", async (original) => ({
  ...(await original<typeof import("@/app/mcp/tools/applySchedule")>()),
  applyScheduleResult: (...a: unknown[]) => applyTool(...a),
}));

import { POST as SOLVE } from "@/app/api/app/v1/admin/month-plans/route";
import { POST as APPLY } from "@/app/api/app/v1/admin/month-plans/apply/route";
import { signAppAccessToken } from "../tokens";

const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";
const ADMIN = { active: true, role: "admin", ministries: ["worship"], managesMinistries: [], ministryRoles: [] };
const SUPER = { ...ADMIN, role: "super-admin" };
const HANDLE = "0123456789abcdefghjkmnpqrs";
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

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
  solveTool.mockReset().mockResolvedValue({
    content: [{ type: "text", text: `Propuesta ${HANDLE}. Para crear estos servicios como borradores, llama apply_schedule con esa propuesta.` }],
    structuredContent: { ok: true, proposal: HANDLE, expiresAt: "2099-01-08T00:00:00.000Z", stored: true, months: ["2099-01"], services: [] },
  });
  applyTool.mockReset().mockResolvedValue({
    content: [{ type: "text", text: "Listo. Revísalos y publícalos en /admin. Vuelve a llamar apply_schedule." }],
    structuredContent: { ok: true, complete: true, months: ["2099-01"], revision: 1, recordsSaved: true, services: [] },
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

async function bearer(): Promise<Record<string, string>> {
  const { token } = await signAppAccessToken({ key: KEY, origin: ORIGIN, sub: "m1", grantId: GRANT_ID });
  return { host: "localhost:3000", authorization: `Bearer ${token}` };
}

type CallOpts = { body?: unknown; headers?: Record<string, string> };
const door = (handler: typeof SOLVE, url: string, fallback: unknown) => async (o: CallOpts = {}) =>
  handler(
    new Request(`${ORIGIN}${url}`, {
      method: "POST",
      headers: { ...(o.headers ?? (await bearer())), "content-type": "application/json" },
      body: typeof o.body === "string" ? o.body : JSON.stringify(o.body ?? fallback),
    }),
  );
const solve = door(SOLVE, "/api/app/v1/admin/month-plans", { month: "2099-01" });
const apply = door(APPLY, "/api/app/v1/admin/month-plans/apply", { proposal: HANDLE });

const doors = [
  { name: "POST month-plans", call: solve, tool: () => solveTool, label: "app_solve_month" },
  { name: "POST month-plans/apply", call: apply, tool: () => applyTool, label: "app_apply_month" },
] as const;

describe.each(doors)("$name", ({ call, tool, label }) => {
  it("401s without a token and 403s a member or a content-editor, before any read", async () => {
    expect((await call({ headers: { host: "localhost:3000" } })).status).toBe(401);
    getMemberAccess.mockResolvedValueOnce({ ...ADMIN, role: "member" });
    expect((await call()).status).toBe(403);
    getMemberAccess.mockResolvedValueOnce({ ...ADMIN, role: "content-editor" });
    expect((await call()).status).toBe(403);
    expect(fetchMemberAccessFresh).not.toHaveBeenCalled();
    expect(tool()).not.toHaveBeenCalled();
  });

  it("re-reads access fresh: inactive 401, demoted 403, failed 503, and the tool never runs", async () => {
    fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, active: false });
    expect((await call()).status).toBe(401);
    fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, role: "content-editor" });
    expect((await call()).status).toBe(403);
    fetchMemberAccessFresh.mockRejectedValueOnce(new Error("sanity down"));
    expect((await call()).status).toBe(503);
    expect(tool()).not.toHaveBeenCalled();
  });

  it("refuses bad JSON and a body outside the schema with 400, before the tool", async () => {
    expect((await call({ body: "{" })).status).toBe(400);
    const res = await call({ body: { month: "nope", proposal: 3 } });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_request");
    expect(tool()).not.toHaveBeenCalled();
  });

  it("binds the member-read scope to the LIVE role, never the token's (D3), under its own label", async () => {
    getMemberAccess.mockResolvedValue(SUPER);
    fetchMemberAccessFresh.mockResolvedValue(ADMIN);
    await call();
    expect(tool().mock.calls[0][1]).toEqual({ sub: "m1", origin: ORIGIN, allMembers: false });
    expect(tool().mock.calls[0][3]).toBe(label);
    fetchMemberAccessFresh.mockResolvedValue(SUPER);
    await call();
    expect(tool().mock.calls[1][1]).toEqual({ sub: "m1", origin: ORIGIN, allMembers: true });
  });

  it("never forwards the tool's text", async () => {
    const text = JSON.stringify(await (await call()).json());
    for (const word of ["solve_month", "apply_schedule", "llama", "/admin"]) expect(text).not.toContain(word);
  });
});

describe("the solve door", () => {
  it("the contract fixture's request passes the tool's own schema and reaches it as parsed", async () => {
    const contract = JSON.parse(readFileSync(path.join(REPO_ROOT, "native/contract/month-plan-bodies.json"), "utf8")) as { solveRequest: unknown };
    expect((await solve({ body: contract.solveRequest })).status).toBe(200);
    expect(solveTool.mock.calls[0][0]).toEqual(contract.solveRequest);
  });

  it("passes the form to the tool as parsed", async () => {
    const body = { month: "2099-01", months: 2, excludeSundays: ["2099-01-04"], specials: [{ date: "2099-01-07", name: "Bautizos" }] };
    await solve({ body });
    expect(solveTool.mock.calls[0][0]).toEqual(body);
  });

  it("answers the stored proposal", async () => {
    const res = await solve();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, outcome: "stored", proposal: HANDLE, months: ["2099-01"] });
  });

  it("answers 503 when the tool threw", async () => {
    solveTool.mockResolvedValueOnce({ isError: true, content: [{ type: "text", text: "No se pudo completar solve_month" }] });
    expect((await solve()).status).toBe(503);
  });
});

describe("the apply door", () => {
  it("calls the tool with exactly { proposal, waivers? } — the waivers forwarded verbatim (A-M2 D5)", async () => {
    await apply();
    expect(applyTool.mock.calls[0][0]).toEqual({ proposal: HANDLE });
    const waivers = [{ service: "domingo 10 ene · BGV", members: ["Anel"], rule: "Anel no canta en BGV" }];
    await apply({ body: { proposal: HANDLE, waivers } });
    expect(applyTool.mock.calls[1][0]).toEqual({ proposal: HANDLE, waivers });
    expect((await apply({ body: { proposal: HANDLE, waivers: [{ ...waivers[0], key: "x" }] } })).status).toBe(400);
    expect((await apply({ body: { proposal: HANDLE, extra: 1 } })).status).toBe(400);
    expect(applyTool).toHaveBeenCalledTimes(2);
  });

  it("answers a lost outcome when the tool threw", async () => {
    applyTool.mockResolvedValueOnce({ isError: true, content: [{ type: "text", text: "No pude confirmar qué escribió esta llamada." }] });
    const res = await apply();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ refused: true, code: "outcome_unknown" });
  });

  it("stays unwrapped only while apply_schedule creates drafts (D2)", () => {
    const route = readFileSync(path.join(REPO_ROOT, "app/api/app/v1/admin/month-plans/apply/route.ts"), "utf8");
    expect(route).toMatch(/^export async function POST\(/m);
    const tool = readFileSync(path.join(REPO_ROOT, "app/mcp/tools/applySchedule.ts"), "utf8");
    // The one confirm call, and it creates drafts: a change here must wrap the door first.
    expect(tool.match(/runV3ConfirmAttempt\(\{/g)).toHaveLength(1);
    expect(tool).toMatch(/runV3ConfirmAttempt\(\{[\s\S]{0,400}?published: false,/);
  });
});
