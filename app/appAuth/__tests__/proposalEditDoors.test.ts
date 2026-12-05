// app/appAuth/__tests__/proposalEditDoors.test.ts — the native app's «Editar la propuesta» doors
// (ADR-0091 A-M2, spec `2026-12-05-native-edit-month-proposal-design.md` D2–D4): the check and the
// save onto the chat card's proposal editor. Who may use them is A-M1's rule (an active manager who
// is not a content-editor); both re-read access fresh, bind the member-read scope to the LIVE role,
// narrow the body to one service BEFORE the editor runs, and call it under their own log label.
// The editor itself is mocked here; `appProposalEditWorld.test.ts` runs the real one.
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

const checkTool = vi.hoisted(() => vi.fn());
const saveTool = vi.hoisted(() => vi.fn());
vi.mock("@/app/mcp/tools/proposalEditor", async (original) => ({
  ...(await original<typeof import("@/app/mcp/tools/proposalEditor")>()),
  checkProposalEditsResult: (...a: unknown[]) => checkTool(...a),
  saveProposalEditsResult: (...a: unknown[]) => saveTool(...a),
}));

import { POST as CHECK } from "@/app/api/app/v1/admin/month-plans/edits/check/route";
import { POST as SAVE } from "@/app/api/app/v1/admin/month-plans/edits/save/route";
import { signAppAccessToken } from "../tokens";

const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";
const ADMIN = { active: true, role: "admin", ministries: ["worship"], managesMinistries: [], ministryRoles: [] };
const SUPER = { ...ADMIN, role: "super-admin" };
const HANDLE = "0123456789abcdefghjkmnpqrs";
const SVC = "draft-1";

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

const board = (members: string[]) => [
  {
    service: SVC, label: "Domingo 10 de enero", date: "2099-01-10", type: "sunday_role", editable: true,
    seats: [{ row: "bgv", label: "BGV", target: 2, members: members.map((t) => ({ token: t, name: t.toUpperCase(), unavailable: false })) }],
  },
];
const checkAnswer = (members: string[]) => ({
  content: [{ type: "text", text: "Revisa con check_proposal_edits; la tarjeta." }],
  structuredContent: { ok: true, proposal: HANDLE, revision: 1, board: board(members), rules: { diff: [], appeared: [], solver: [], waivers: [] } },
});

beforeEach(() => {
  loadAppGrant.mockReset().mockResolvedValue({
    ok: true,
    grant: { _id: GRANT_ID, _rev: "r1", sub: "m1", clientId: "backstage-ios", platform: "ios", origin: ORIGIN, revoked: false },
  });
  getMemberAccess.mockReset().mockResolvedValue(ADMIN);
  fetchMemberAccessFresh.mockReset().mockResolvedValue(ADMIN);
  checkTool.mockReset().mockResolvedValue(checkAnswer(["t-anel"]));
  saveTool.mockReset().mockResolvedValue({
    content: [{ type: "text", text: "Guardé la versión 2. Llama apply_schedule." }],
    structuredContent: { ok: true, proposal: "child", revision: 2, expiresAt: "2099-01-08T00:00:00.000Z", checked: true, board: board(["t-anel"]), waivers: [] },
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

async function bearer(): Promise<Record<string, string>> {
  const { token } = await signAppAccessToken({ key: KEY, origin: ORIGIN, sub: "m1", grantId: GRANT_ID });
  return { host: "localhost:3000", authorization: `Bearer ${token}` };
}

type CallOpts = { body?: unknown; headers?: Record<string, string> };
const door = (handler: typeof CHECK, url: string, fallback: unknown) => async (o: CallOpts = {}) =>
  handler(
    new Request(`${ORIGIN}${url}`, {
      method: "POST",
      headers: { ...(o.headers ?? (await bearer())), "content-type": "application/json" },
      body: typeof o.body === "string" ? o.body : JSON.stringify(o.body ?? fallback),
    }),
  );
const place = { op: "place", service: SVC, row: "bgv", member: "t-anel" };
const check = door(CHECK, "/api/app/v1/admin/month-plans/edits/check", { proposal: HANDLE, service: SVC, edits: [] });
const save = door(SAVE, "/api/app/v1/admin/month-plans/edits/save", {
  proposal: HANDLE, service: SVC, changes: [{ service: SVC, lines: ["x"], diff: { added: [{ row: "bgv", member: "t-anel" }] }, edits: [place], confirms: [] }],
});

const doors = [
  { name: "POST edits/check", call: check, tool: () => checkTool, label: "app_check_proposal_edits" },
  { name: "POST edits/save", call: save, tool: () => saveTool, label: "app_save_proposal_edits" },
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

  it("re-reads access fresh: inactive 401, demoted 403, failed 503, and the editor never runs", async () => {
    fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, active: false });
    expect((await call()).status).toBe(401);
    fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, role: "content-editor" });
    expect((await call()).status).toBe(403);
    fetchMemberAccessFresh.mockRejectedValueOnce(new Error("sanity down"));
    expect((await call()).status).toBe(503);
    expect(tool()).not.toHaveBeenCalled();
  });

  it("refuses bad JSON and a body outside the schema with 400, before the editor", async () => {
    expect((await call({ body: "{" })).status).toBe(400);
    expect((await call({ body: { proposal: HANDLE, service: SVC, edits: [], changes: [], extra: 1 } })).status).toBe(400);
    expect(tool()).not.toHaveBeenCalled();
  });

  it("binds the member-read scope to the LIVE role, never the token's, under its own label (D8)", async () => {
    getMemberAccess.mockResolvedValue(SUPER);
    fetchMemberAccessFresh.mockResolvedValue(ADMIN);
    await call();
    expect(tool().mock.calls[0][1]).toEqual({ sub: "m1", origin: ORIGIN, allMembers: false });
    expect(tool().mock.calls[0][3]).toBe(label);
    fetchMemberAccessFresh.mockResolvedValue(SUPER);
    await call();
    expect(tool().mock.calls.at(-1)![1]).toEqual({ sub: "m1", origin: ORIGIN, allMembers: true });
  });

  it("never forwards the editor's text", async () => {
    const text = JSON.stringify(await (await call()).json());
    for (const word of ["check_proposal_edits", "apply_schedule", "tarjeta", "Llama"]) expect(text).not.toContain(word);
  });
});

describe("the check door's narrowing (D2)", () => {
  it.each([
    ["a move", { edits: [{ op: "move", from: { service: SVC, row: "bgv", member: "t-anel" }, to: { service: SVC, row: "coro" } }] }],
    ["another service", { edits: [{ ...place, service: "draft-2" }] }],
    ["an exchange reaching another service", { edits: [{ op: "exchange", a: { service: SVC, row: "bgv", member: "a" }, b: { service: "draft-2", row: "bgv", member: "b" } }] }],
    ["a seat of another service", { seat: { service: "draft-2", row: "bgv" } }],
    ["more than 40 edits", { edits: Array.from({ length: 41 }, () => place) }],
  ])("refuses %s with 400 before the editor", async (_name, extra) => {
    const res = await check({ body: { proposal: HANDLE, service: SVC, edits: [], ...extra } });
    expect(res.status).toBe(400);
    expect(checkTool).not.toHaveBeenCalled();
  });

  it("with edits: the base first (no edits, the first edit's row as seat), then the request; the change measured between", async () => {
    checkTool.mockResolvedValueOnce(checkAnswer([])).mockResolvedValueOnce(checkAnswer(["t-anel"]));
    const res = await check({ body: { proposal: HANDLE, service: SVC, edits: [place] } });
    expect(checkTool.mock.calls[0][0]).toEqual({ proposal: HANDLE, edits: [], seat: { service: SVC, row: "bgv" } });
    expect(checkTool.mock.calls[1][0]).toEqual({ proposal: HANDLE, edits: [place] });
    const body = (await res.json()) as { changes: Array<{ diff: unknown; lines: string[] }> };
    expect(body.changes).toHaveLength(1);
    expect(body.changes[0].diff).toEqual({ added: [{ row: "bgv", member: "t-anel" }], removed: [] });
    expect(body.changes[0].lines).toEqual(["Domingo 10 de enero · BGV: entra T-ANEL"]);
  });

  it("a candidate check is one call and answers no changes (A4)", async () => {
    const res = await check({ body: { proposal: HANDLE, service: SVC, edits: [place], seat: { service: SVC, row: "bgv" } } });
    expect(checkTool).toHaveBeenCalledTimes(1);
    expect(((await res.json()) as { changes: unknown[] }).changes).toEqual([]);
  });

  it("a service that is not editable, or not in the board, is 404", async () => {
    checkTool.mockResolvedValueOnce({ ...checkAnswer([]), structuredContent: { ok: true, board: [{ ...board([])[0], editable: false }] } });
    expect((await check()).status).toBe(404);
  });

  it("a tool throw is 503", async () => {
    checkTool.mockResolvedValueOnce({ isError: true, content: [{ type: "text", text: "x" }] });
    expect((await check()).status).toBe(503);
  });
});

describe("the save door (D3)", () => {
  it.each([
    ["two changes", { changes: [{ service: SVC, edits: [place] }, { service: SVC, edits: [place] }] }],
    ["a change for another service", { changes: [{ service: "draft-2", edits: [{ ...place, service: "draft-2" }] }] }],
    ["an edit outside the service", { changes: [{ service: SVC, edits: [{ ...place, service: "draft-2" }] }] }],
    ["a move", { changes: [{ service: SVC, edits: [{ op: "move", from: { service: SVC, row: "bgv", member: "a" }, to: { service: SVC, row: "coro" } }] }] }],
    ["no edits", { changes: [{ service: SVC, edits: [] }] }],
  ])("refuses %s with 400 before the editor", async (_name, extra) => {
    const res = await save({ body: { proposal: HANDLE, service: SVC, ...extra } });
    expect(res.status).toBe(400);
    expect(saveTool).not.toHaveBeenCalled();
  });

  it("saves the change's edits and confirms under a saveId derived from the body, stable on a resend", async () => {
    await save();
    await save();
    const [first, second] = saveTool.mock.calls.map((c) => c[0] as { proposal: string; edits: unknown; confirms: unknown; saveId: string });
    expect(first).toMatchObject({ proposal: HANDLE, edits: [place], confirms: [] });
    expect(first.saveId).toMatch(/^app-[0-9a-f]{40}$/);
    expect(second.saveId).toBe(first.saveId);
  });

  it("answers the saved board in the solve's shape plus id, and the waivers, never lineage or text", async () => {
    const body = (await (await save()).json()) as Record<string, unknown>;
    expect(body).toEqual({
      ok: true, proposal: "child", revision: 2, expiresAt: "2099-01-08T00:00:00.000Z", checked: true, waivers: [],
      services: [{ id: SVC, service: "Domingo 10 de enero", date: "2099-01-10", type: "sunday_role", planned: true, lead: [], bgv: ["T-ANEL"], coro: [], instruments: [], foh: [] }],
    });
  });

  it("a tool throw is a lost outcome", async () => {
    saveTool.mockResolvedValueOnce({ isError: true, content: [{ type: "text", text: "x" }] });
    expect(await (await save()).json()).toEqual({ refused: true, code: "outcome_unknown" });
  });
});
