// app/appAuth/__tests__/monthEditDoors.test.ts — the native app's «Editar mes» doors (ADR-0091 A-M3,
// spec `2026-12-05-native-edit-month-design.md` D2–D3, D5, D11). Eight doors onto functions the chat
// already uses: the saved-month editor (check, save), `create_service`, `swap_assignment`, the two
// delete tools, and the fairness ledger's read and its one writer. Who may use them is the web's rule
// (an active manager who is not a content-editor); each re-reads access fresh, binds the member-read
// scope to the LIVE role, narrows the body before the tool runs, labels the tool's log line as the
// app's, and never forwards the tool's model text.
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
const createTool = vi.hoisted(() => vi.fn());
vi.mock("@/app/mcp/tools/createService", async (original) => ({
  ...(await original<typeof import("@/app/mcp/tools/createService")>()),
  createServiceResult: (...a: unknown[]) => createTool(...a),
}));
const swapTool = vi.hoisted(() => vi.fn());
vi.mock("@/app/mcp/tools/swapAssignment", async (original) => ({
  ...(await original<typeof import("@/app/mcp/tools/swapAssignment")>()),
  swapAssignmentResult: (...a: unknown[]) => swapTool(...a),
}));
const deletesCheckTool = vi.hoisted(() => vi.fn());
const deleteTool = vi.hoisted(() => vi.fn());
vi.mock("@/app/mcp/tools/serviceDeletes", async (original) => ({
  ...(await original<typeof import("@/app/mcp/tools/serviceDeletes")>()),
  checkServiceDeletesResult: (...a: unknown[]) => deletesCheckTool(...a),
  deleteServicesResult: (...a: unknown[]) => deleteTool(...a),
}));
const loadRoles = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/roleWriteOps", async (original) => ({
  ...(await original<typeof import("@/app/utils/roleWriteOps")>()),
  loadCanonicalRolesByIds: (...a: unknown[]) => loadRoles(...a),
}));
const fairnessView = vi.hoisted(() => vi.fn());
const registerMonth = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/appMonthEditDoor", async (original) => ({
  ...(await original<typeof import("@/app/utils/appMonthEditDoor")>()),
  monthFairnessView: (...a: unknown[]) => fairnessView(...a),
  registerMonth: (...a: unknown[]) => registerMonth(...a),
}));
vi.mock("@/app/components/admin/serviceReadiness", async (original) => ({
  ...(await original<typeof import("@/app/components/admin/serviceReadiness")>()),
  serviceTodayIso: () => "2099-01-02",
}));

import { POST as CHECK } from "@/app/api/app/v1/admin/month-edits/check/route";
import { POST as SAVE } from "@/app/api/app/v1/admin/month-edits/save/route";
import { POST as CREATE } from "@/app/api/app/v1/admin/month-services/route";
import { POST as SWAP } from "@/app/api/app/v1/admin/month-swaps/route";
import { POST as DELETES_CHECK } from "@/app/api/app/v1/admin/month-deletes/check/route";
import { POST as DELETE } from "@/app/api/app/v1/admin/month-deletes/delete/route";
import { POST as REGISTER } from "@/app/api/app/v1/admin/fairness/register/route";
import { GET as FAIRNESS } from "@/app/api/app/v1/admin/fairness/route";
import { signAppAccessToken } from "../tokens";

const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";
const ADMIN = { active: true, role: "admin", ministries: ["worship"], managesMinistries: [], ministryRoles: [] };
const SUPER = { ...ADMIN, role: "super-admin" };
const MONTH = "2099-01";
const CHANGE = {
  service: "sun-4",
  baseRev: "r1",
  target: { _type: "sunday_role", date: "2099-01-11", countsForFairness: true, leads: [], bgvs: [], chorus: [], instruments: [], foh: [] },
  diff: { removed: [], added: [] },
  mac: "m",
  unit: ["sun-4"],
  lines: ["domingo 4 ene: la fecha cambia del 4 ene al 11 ene"],
};
const SWAP_BODY = { month: MONTH, kind: "team", services: [{ serviceId: "sun-4", rev: "r1" }, { serviceId: "sun-11", rev: "r2" }] };
const DELETE_BODY = { month: MONTH, deletes: [{ service: "sun-4", baseRev: "r1", line: "domingo 4 ene" }], token: "t" };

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

const MODEL_TEXT = "Argumentos para save_service_edits (pásalos tal cual): {}";
beforeEach(() => {
  loadAppGrant.mockReset().mockResolvedValue({
    ok: true,
    grant: { _id: GRANT_ID, _rev: "r1", sub: "m1", clientId: "backstage-ios", platform: "ios", origin: ORIGIN, revoked: false },
  });
  getMemberAccess.mockReset().mockResolvedValue(ADMIN);
  fetchMemberAccessFresh.mockReset().mockResolvedValue(ADMIN);
  const text = [{ type: "text", text: MODEL_TEXT }];
  checkEditor.mockReset().mockResolvedValue({ content: text, structuredContent: { ok: true, month: MONTH, board: [], changes: [] } });
  saveEditor.mockReset().mockResolvedValue({ content: text, structuredContent: { ok: true, month: MONTH, services: [{ service: "sun-4", status: "saved" }] } });
  createTool.mockReset().mockResolvedValue({ content: text, structuredContent: { ok: true, status: "created", service: "new-1" } });
  swapTool.mockReset().mockResolvedValue({
    content: text,
    structuredContent: { ok: true, kind: "team", services: [], freshRevs: [{ serviceId: "sun-4", rev: "r9" }, { serviceId: "sun-11", changedAgainAfterSave: true, current: null }] },
  });
  deletesCheckTool.mockReset().mockResolvedValue({ content: text, structuredContent: { ok: true, month: MONTH, deletes: [], kept: [], token: "t" } });
  deleteTool.mockReset().mockResolvedValue({ content: text, structuredContent: { ok: true, month: MONTH, services: [{ service: "sun-4", status: "deleted" }] } });
  loadRoles.mockReset().mockResolvedValue([
    { _id: "sun-4", _type: "sunday_role", week: "2099-01-04" },
    { _id: "sun-11", _type: "sunday_role", week: "2099-01-11" },
  ]);
  fairnessView.mockReset().mockResolvedValue({ month: MONTH, tabs: [] });
  registerMonth.mockReset().mockResolvedValue({ status: 200, body: { months: [{ month: MONTH, outcome: "created", rev: "x" }] } });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

async function bearer(): Promise<Record<string, string>> {
  const { token } = await signAppAccessToken({ key: KEY, origin: ORIGIN, sub: "m1", grantId: GRANT_ID });
  return { host: "localhost:3000", authorization: `Bearer ${token}` };
}

type CallOpts = { body?: unknown; headers?: Record<string, string> };
const post = (handler: (r: Request) => Promise<Response>, url: string, fallback: unknown) => async (o: CallOpts = {}) =>
  handler(
    new Request(`${ORIGIN}${url}`, {
      method: "POST",
      headers: { ...(o.headers ?? (await bearer())), "content-type": "application/json" },
      body: typeof o.body === "string" ? o.body : JSON.stringify(o.body ?? fallback),
    }),
  );
const check = post(CHECK, "/api/app/v1/admin/month-edits/check", { month: MONTH, edits: [] });
const save = post(SAVE, "/api/app/v1/admin/month-edits/save", { month: MONTH, changes: [CHANGE] });
const create = post(CREATE, "/api/app/v1/admin/month-services", { date: "2099-01-18", type: "sunday" });
const swap = post(SWAP, "/api/app/v1/admin/month-swaps", SWAP_BODY);
const deletesCheck = post(DELETES_CHECK, "/api/app/v1/admin/month-deletes/check", { month: MONTH, include: "drafts" });
const del = post(DELETE, "/api/app/v1/admin/month-deletes/delete", DELETE_BODY);
const register = post(REGISTER, "/api/app/v1/admin/fairness/register", { month: MONTH, expectedRev: null });
const fairness = async (o: { month?: string; headers?: Record<string, string> } = {}) =>
  FAIRNESS(new Request(`${ORIGIN}/api/app/v1/admin/fairness?month=${o.month ?? MONTH}`, { headers: o.headers ?? (await bearer()) }));

const doors = [
  { name: "month-edits/check", call: check, tool: () => checkEditor, principalAt: 1 },
  { name: "month-edits/save", call: save, tool: () => saveEditor, principalAt: 1 },
  { name: "month-services", call: create, tool: () => createTool, principalAt: 1 },
  { name: "month-swaps", call: swap, tool: () => swapTool, principalAt: null },
  { name: "month-deletes/check", call: deletesCheck, tool: () => deletesCheckTool, principalAt: 1 },
  { name: "month-deletes/delete", call: del, tool: () => deleteTool, principalAt: 1 },
  { name: "fairness/register", call: register, tool: () => registerMonth, principalAt: 2 },
  { name: "fairness (GET)", call: (o: CallOpts = {}) => fairness(o), tool: () => fairnessView, principalAt: 1 },
] as const;

describe.each(doors)("$name", ({ call, tool, principalAt }) => {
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

  it("answers 200 and never the tool's model text", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain("save_service_edits");
  });

  it.runIf(principalAt !== null)("binds the member-read scope to the LIVE role, never the token's", async () => {
    getMemberAccess.mockResolvedValue(SUPER);
    fetchMemberAccessFresh.mockResolvedValue(ADMIN);
    await call();
    expect(tool().mock.calls[0][principalAt!]).toEqual({ sub: "m1", origin: ORIGIN, allMembers: false });
    fetchMemberAccessFresh.mockResolvedValue(SUPER);
    await call();
    expect(tool().mock.calls[1][principalAt!]).toEqual({ sub: "m1", origin: ORIGIN, allMembers: true });
  });
});

describe.each(doors.filter((d) => d.name !== "fairness (GET)"))("$name body", ({ call, tool }) => {
  it("refuses bad JSON and a body outside the door's schema with 400, before the tool", async () => {
    expect((await call({ body: "{" })).status).toBe(400);
    const res = await call({ body: { month: "nope", extra: 1 } });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("invalid_request");
    expect(tool()).not.toHaveBeenCalled();
  });
});

describe("the check door", () => {
  it("calls the editor in month mode under its own label", async () => {
    await check({ body: { month: MONTH, edits: [{ op: "header", service: "sun-4", date: "2099-01-11" }] } });
    expect(checkEditor.mock.calls[0][3]).toBe("app_check_month_edit");
    expect(checkEditor.mock.calls[0][4]).toEqual({ month: true });
  });

  it("refuses two lookups at once, and an incoming service without its one date edit, with 400", async () => {
    const two = await check({ body: { month: MONTH, edits: [], seat: { service: "sun-4", row: "bgv" }, copy: { service: "sun-4", row: "foh:Console" } } });
    expect(two.status).toBe(400);
    const incoming = await check({ body: { month: MONTH, edits: [], incoming: ["feb-1"] } });
    expect(incoming.status).toBe(400);
    expect(checkEditor).not.toHaveBeenCalled();
  });

  it("answers 503 when the editor threw", async () => {
    checkEditor.mockResolvedValueOnce({ isError: true, content: [{ type: "text", text: "No se pudo revisar el mes" }] });
    expect((await check()).status).toBe(503);
  });
});

describe("the save door", () => {
  it("calls the editor allowing a signed date move, under its own label", async () => {
    await save();
    expect(saveEditor.mock.calls[0][3]).toBe("app_save_month_edit");
    expect(saveEditor.mock.calls[0][4]).toEqual({ allowDateMove: true });
  });

  it("a throw is «outcome unknown», so the phone repeats the same body", async () => {
    saveEditor.mockResolvedValueOnce({ isError: true, content: [{ type: "text", text: "No pude confirmar qué se guardó." }] });
    expect(await (await save()).json()).toEqual({ refused: true, code: "outcome_unknown" });
  });
});

describe("the create door", () => {
  it("accepts only the phone's range, today or later (D3)", async () => {
    expect((await create({ body: { date: "2099-01-01", type: "special", name: "Ayer" } })).status).toBe(400);
    expect((await create({ body: { date: "2099-06-07", type: "sunday" } })).status).toBe(400);
    expect(createTool).not.toHaveBeenCalled();
    expect(await (await create()).json()).toEqual({ status: "created", service: "new-1" });
    expect(createTool.mock.calls[0][3]).toBe("app_create_service");
  });

  it("an unknown outcome answers outcome_unknown (the same body is safe to repeat)", async () => {
    createTool.mockResolvedValueOnce({ isError: true, structuredContent: { ok: false, status: "unknown", next: "repeat_same_call" } });
    expect(await (await create()).json()).toEqual({ refused: true, code: "outcome_unknown" });
  });
});

describe("the swap door", () => {
  it("takes the month off, gives the tool its own schema's body, and answers the fresh revisions only", async () => {
    const res = await swap();
    const { month: _month, ...rest } = SWAP_BODY;
    expect(swapTool.mock.calls[0]).toEqual([rest, "app_swap_month_services", "m1"]);
    expect(await res.json()).toEqual({ ok: true, services: [{ service: "sun-4", rev: "r9" }, { service: "sun-11" }] });
  });

  it("refuses a service of another month or a past one by its STORED date, before the tool", async () => {
    loadRoles.mockResolvedValueOnce([{ _id: "sun-4", _type: "sunday_role", week: "2098-12-28" }, { _id: "sun-11", _type: "sunday_role", week: "2099-01-11" }]);
    expect((await swap()).status).toBe(400);
    loadRoles.mockResolvedValueOnce([{ _id: "sun-11", _type: "sunday_role", week: "2099-01-11" }]);
    expect((await swap()).status).toBe(400);
    loadRoles.mockResolvedValueOnce([{ _id: "sun-4", _type: "sunday_role", week: "2099-01-01" }, { _id: "sun-11", _type: "sunday_role", week: "2099-01-11" }]);
    expect((await swap()).status).toBe(400);
    expect(swapTool).not.toHaveBeenCalled();
  });

  it("a failed date read is 503; a section swap without its path is 400", async () => {
    loadRoles.mockRejectedValueOnce(new Error("down"));
    expect((await swap()).status).toBe(503);
    expect((await swap({ body: { ...SWAP_BODY, kind: "section" } })).status).toBe(400);
    expect(swapTool).not.toHaveBeenCalled();
  });

  it("a refusal keeps its code; anything else is outcome_unknown (never a blind resend)", async () => {
    swapTool.mockResolvedValueOnce({ isError: true, structuredContent: { refused: true, code: "stale_revision", serviceId: "sun-4" } });
    expect(await (await swap()).json()).toEqual({ refused: true, code: "stale_revision", service: "sun-4" });
    swapTool.mockResolvedValueOnce({ isError: true, content: [{ type: "text", text: "?" }] });
    expect(await (await swap()).json()).toEqual({ refused: true, code: "outcome_unknown" });
  });
});

describe("the delete doors", () => {
  it("the check takes no `services` and calls the tool under its own label", async () => {
    expect((await deletesCheck({ body: { month: MONTH, include: "drafts", services: ["sun-4"] } })).status).toBe(400);
    await deletesCheck();
    expect(deletesCheckTool.mock.calls[0][0]).toEqual({ month: MONTH, include: "drafts" });
    expect(deletesCheckTool.mock.calls[0][3]).toBe("app_check_month_deletes");
  });

  it("the delete forwards the check's list and token untouched", async () => {
    await del();
    expect(deleteTool.mock.calls[0][0]).toEqual(DELETE_BODY);
    expect(deleteTool.mock.calls[0][3]).toBe("app_delete_month_services");
  });
});

describe("the fairness doors", () => {
  it("the read refuses a bad month and answers 503 on a failed read", async () => {
    expect((await fairness({ month: "2099-13" })).status).toBe(400);
    fairnessView.mockRejectedValueOnce(new Error("down"));
    expect((await fairness()).status).toBe(503);
    expect(await (await fairness()).json()).toEqual({ month: MONTH, tabs: [] });
  });

  it("register answers the commit's outcome, the resolver's lines, or outcome_unknown", async () => {
    expect(await (await register()).json()).toEqual({ status: "created" });
    expect(registerMonth.mock.calls.at(-1)!.slice(0, 2)).toEqual([MONTH, null]);
    registerMonth.mockResolvedValueOnce({ eligibility: ["Anel no tiene Tipo."] });
    expect(await (await register()).json()).toEqual({ refused: "eligibility", lines: ["Anel no tiene Tipo."] });
    registerMonth.mockResolvedValueOnce({ status: 409, body: { error: "conflict", details: { detail: "stale_revision" } } });
    expect(await (await register()).json()).toEqual({ refused: true, code: "conflict", detail: "stale_revision" });
    registerMonth.mockResolvedValueOnce(null);
    expect(await (await register()).json()).toEqual({ refused: true, code: "outcome_unknown" });
    registerMonth.mockRejectedValueOnce(new Error("read failed"));
    expect((await register()).status).toBe(503);
  });
});

describe("the route files", () => {
  const routes = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../api/app/v1/admin");
  const read = (p: string) => readFileSync(path.join(routes, p, "route.ts"), "utf8");

  it.each(["month-edits/save", "month-services", "month-swaps", "month-deletes/delete", "fairness/register"])(
    "%s is wrapped: its writer may deliver mail",
    (p) => {
      expect(read(p)).toContain("export const POST = withVerificationRunContext(postHandler);");
    },
  );

  it.each(["month-edits/check", "month-deletes/check", "fairness"])("%s writes nothing and is not wrapped", (p) => {
    expect(read(p)).not.toContain("withVerificationRunContext");
  });
});
