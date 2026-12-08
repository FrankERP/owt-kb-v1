// app/appAuth/__tests__/rulesDoors.test.ts — the native app's «Reglas del planeador» doors (ADR-0091 A-M4,
// spec `2026-12-08-native-rules-design.md` D2–D5). Three doors onto the chat's by-parts rules pair and the
// view read. Who: the web panel's rule (an active manager who is not a content-editor), access re-read
// fresh; the token binds `{rev, edits, lines}`; a throw past the token key on the save is `unknown`.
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

const readRules = vi.hoisted(() => vi.fn());
const checkRules = vi.hoisted(() => vi.fn());
const saveRules = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/solverConfigCommit", async (original) => ({
  ...(await original<typeof import("@/app/utils/solverConfigCommit")>()),
  readRulesForApp: (...a: unknown[]) => readRules(...a),
  checkRuleEdits: (...a: unknown[]) => checkRules(...a),
  saveRuleEdits: (...a: unknown[]) => saveRules(...a),
}));

import { GET } from "@/app/api/app/v1/admin/rules/route";
import { POST as CHECK } from "@/app/api/app/v1/admin/rules/check/route";
import { POST as SAVE } from "@/app/api/app/v1/admin/rules/save/route";
import type { SolverConfig } from "@/app/components/admin/plannerModel";
import type { RuleRosterMember } from "@/app/utils/ruleEdits";
import { signAppAccessToken } from "../tokens";

const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";
const ADMIN = { active: true, role: "admin", ministries: ["worship"], managesMinistries: [], ministryRoles: [] };
const REV = "rules-rev-1";
const EDITS = [{ op: "never", person: "Gaby", pattern: { day: "domingo", seat: "líder" } }];
const LINES = ["Regla: «Gaby: Nunca en sábado» → «Gaby: Nunca en sábado · No dirige en domingo»"];
const ITEMS = [{ kind: "changed", person: "Gaby", before: "Gaby: Nunca en sábado", after: "Gaby: Nunca en sábado · No dirige en domingo" }];

const ROSTER: RuleRosterMember[] = [
  { _id: "m-gaby", member_name: "Gabriela Soto", alias: "Gaby", memberType: ["voz", "support"] },
  { _id: "m-mkz", member_name: "Marco Kuri", alias: "Mkz", memberType: ["voz", "sunday_lead"] },
];
const CONFIG: SolverConfig = {
  sundayLeads: ["m-mkz"],
  saturdayLeads: [],
  support: ["m-gaby"],
  restrictions: [{ id: "r-1", person: "Gaby", excludedPatterns: ["Sat.*"], fairness: "none", fairnessSlack: 1, weekExclusions: [], caps: [] }],
  conflicts: [],
  presence: [],
} as unknown as SolverConfig;

const saved: Record<string, string | undefined> = {};
beforeAll(() => {
  for (const k of ["APP_AUTH_SECRET", "APP_AUTH_DISABLED", "VERCEL_ENV", "MCP_OAUTH_SECRET"]) saved[k] = process.env[k];
  process.env.APP_AUTH_SECRET = SECRET;
  process.env.MCP_OAUTH_SECRET = "o".repeat(48);
  delete process.env.APP_AUTH_DISABLED;
  delete process.env.VERCEL_ENV;
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

/** A save that asks `verify` exactly as `saveRuleEdits` does, on a fresh read of `{rev, lines}`. */
function saveLike(world: { rev?: string; lines?: string[] } = {}) {
  return async (_edits: unknown, _ids: unknown, opts: { actorId: string; verify: (rev: string, lines: readonly string[]) => unknown }) => {
    const lines = world.lines ?? LINES;
    if (!lines.length) return { ok: true, unchanged: true, lines: [], items: [] };
    const refused = opts.verify(world.rev ?? REV, lines) as null | string | { code: string; message: string };
    if (refused) {
      return typeof refused === "string"
        ? { ok: false, status: 409, code: "not_the_checked", message: refused }
        : { ok: false, status: 409, code: refused.code, message: refused.message };
    }
    return { ok: true, unchanged: false, lines, items: ITEMS };
  };
}

beforeEach(() => {
  loadAppGrant.mockReset().mockResolvedValue({
    ok: true,
    grant: { _id: GRANT_ID, _rev: "r1", sub: "m1", clientId: "backstage-ios", platform: "ios", origin: ORIGIN, revoked: false },
  });
  getMemberAccess.mockReset().mockResolvedValue(ADMIN);
  fetchMemberAccessFresh.mockReset().mockResolvedValue(ADMIN);
  readRules.mockReset().mockResolvedValue({ present: true, editable: true, rev: REV, config: CONFIG, roster: ROSTER, back: new Map(), existing: [] });
  checkRules.mockReset().mockResolvedValue({
    ok: true,
    rev: REV,
    lines: LINES,
    items: ITEMS,
    noops: [],
    notes: [],
    existing: [],
    fields: {},
    config: CONFIG,
    roster: ROSTER,
    back: new Map(),
  });
  saveRules.mockReset().mockImplementation(saveLike());
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});

async function bearer(): Promise<Record<string, string>> {
  const { token } = await signAppAccessToken({ key: KEY, origin: ORIGIN, sub: "m1", grantId: GRANT_ID });
  return { host: "localhost:3000", authorization: `Bearer ${token}` };
}

type CallOpts = { body?: unknown; headers?: Record<string, string> };
const post = (handler: (r: Request) => Promise<Response>, url: string, fallback: () => unknown) => async (o: CallOpts = {}) =>
  handler(
    new Request(`${ORIGIN}${url}`, {
      method: "POST",
      headers: { ...(o.headers ?? (await bearer())), "content-type": "application/json" },
      body: typeof o.body === "string" ? o.body : JSON.stringify(o.body ?? fallback()),
    }),
  );
const get = async (o: CallOpts = {}) => GET(new Request(`${ORIGIN}/api/app/v1/admin/rules`, { headers: o.headers ?? (await bearer()) }));
const check = post(CHECK, "/api/app/v1/admin/rules/check", () => ({ edits: EDITS }));
const save = post(SAVE, "/api/app/v1/admin/rules/save", () => ({ edits: EDITS, token: "t" }));

const doors = [
  { name: "rules (GET)", call: get, tool: () => readRules },
  { name: "rules/check", call: check, tool: () => checkRules },
  { name: "rules/save", call: save, tool: () => saveRules },
] as const;

describe.each(doors)("$name", ({ call, tool }) => {
  it("401s without a token and 403s a member or a content-editor, before any read", async () => {
    expect((await call({ headers: { host: "localhost:3000" } })).status).toBe(401);
    getMemberAccess.mockResolvedValueOnce({ ...ADMIN, role: "member" });
    expect((await call()).status).toBe(403);
    getMemberAccess.mockResolvedValueOnce({ ...ADMIN, role: "content-editor" });
    expect((await call()).status).toBe(403);
    expect(fetchMemberAccessFresh).not.toHaveBeenCalled();
    expect(tool()).not.toHaveBeenCalled();
  });

  it("re-reads access fresh: inactive 401, demoted 403, failed 503, and nothing runs", async () => {
    fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, active: false });
    expect((await call()).status).toBe(401);
    fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, role: "content-editor" });
    expect((await call()).status).toBe(403);
    fetchMemberAccessFresh.mockRejectedValueOnce(new Error("sanity down"));
    expect((await call()).status).toBe(503);
    expect(tool()).not.toHaveBeenCalled();
  });

  it("503s without the token secret, before any read", async () => {
    const was = process.env.MCP_OAUTH_SECRET;
    delete process.env.MCP_OAUTH_SECRET;
    try {
      expect((await call()).status).toBe(503);
      expect(tool()).not.toHaveBeenCalled();
    } finally {
      process.env.MCP_OAUTH_SECRET = was;
    }
  });

  it("lets a super-admin in too", async () => {
    getMemberAccess.mockResolvedValueOnce({ ...ADMIN, role: "super-admin" });
    fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, role: "super-admin" });
    expect([401, 403]).not.toContain((await call()).status);
    expect(tool()).toHaveBeenCalledTimes(1);
  });
});

describe("GET", () => {
  it("answers the view with names and person keys, never an id", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ present: true, editable: true, rev: REV });
    expect(body.view.cards[0]).toMatchObject({ person: "Gaby", canAdd: true });
    expect(body.view.cards[0].pkey).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(JSON.stringify(body)).not.toMatch(/m-gaby|m-mkz/);
  });

  it("answers absent rules as such, and a failed read as 503", async () => {
    readRules.mockResolvedValueOnce({ present: false });
    expect(await (await get()).json()).toEqual({ present: false });
    readRules.mockRejectedValueOnce(new Error("down"));
    expect((await get()).status).toBe(503);
  });
});

describe("check", () => {
  it("400s a body outside the chat's schema, before the check", async () => {
    expect((await check({ body: { edits: [] } })).status).toBe(400);
    expect((await check({ body: { edits: EDITS, extra: 1 } })).status).toBe(400);
    expect((await check({ body: "{" })).status).toBe(400);
    expect(checkRules).not.toHaveBeenCalled();
  });

  it("answers items, the after view and a token the save accepts for the same edits", async () => {
    const res = await check();
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, unchanged: false, rev: REV, items: ITEMS });
    expect(body.after.cards).toHaveLength(1);
    expect(body).not.toHaveProperty("lines");
    const ok = await save({ body: { edits: EDITS, token: body.token } });
    expect(await ok.json()).toEqual({ ok: true, saved: true, items: ITEMS });
    expect(saveRules.mock.calls[0]![2]).toMatchObject({ actorId: "m1" });
  });

  it("refuses with the plan's code and status, and answers unchanged without a token", async () => {
    checkRules.mockResolvedValueOnce({ ok: false, status: 422, code: "edit", message: "Gaby no tiene reglas." });
    const r = await check();
    expect(r.status).toBe(422);
    expect(await r.json()).toEqual({ ok: false, code: "edit", message: "Gaby no tiene reglas." });
    checkRules.mockResolvedValueOnce({ ok: true, rev: REV, lines: [], items: [], noops: ["Ya estaba así: Gaby."], notes: [], existing: [], fields: {}, config: CONFIG, roster: ROSTER, back: new Map() });
    const u = await (await check()).json();
    expect(u).toMatchObject({ ok: true, unchanged: true, noops: ["Ya estaba así: Gaby."] });
    expect(u).not.toHaveProperty("token");
  });

  it("503s a failed read", async () => {
    checkRules.mockRejectedValueOnce(new Error("down"));
    expect((await check()).status).toBe(503);
  });
});

describe("save", () => {
  async function token(): Promise<string> {
    return (await (await check()).json()).token as string;
  }

  it("refuses a token for other edits, other lines or another revision: not_the_checked", async () => {
    const t = await token();
    const other = await save({ body: { edits: [{ ...EDITS[0], person: "Mkz" }], token: t } });
    expect(other.status).toBe(409);
    expect(await other.json()).toMatchObject({ ok: false, code: "not_the_checked" });
    saveRules.mockImplementationOnce(saveLike({ rev: "rules-rev-2" }));
    expect(await (await save({ body: { edits: EDITS, token: t } })).json()).toMatchObject({ code: "not_the_checked" });
    saveRules.mockImplementationOnce(saveLike({ lines: ["Nueva regla: «otra»"] }));
    expect(await (await save({ body: { edits: EDITS, token: t } })).json()).toMatchObject({ code: "not_the_checked" });
  });

  it("answers expired for a token over 30 minutes old", async () => {
    const t = await token();
    const real = Date.now;
    Date.now = () => real() + 31 * 60 * 1000;
    try {
      expect(await (await save({ body: { edits: EDITS, token: t } })).json()).toMatchObject({ ok: false, code: "expired" });
    } finally {
      Date.now = real;
    }
  });

  it("answers unchanged when the rules already read that way", async () => {
    saveRules.mockImplementationOnce(saveLike({ lines: [] }));
    expect(await (await save()).json()).toEqual({ ok: true, saved: false });
  });

  it("answers unknown (500) when the save throws", async () => {
    saveRules.mockRejectedValueOnce(new Error("socket hang up"));
    const r = await save();
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({ error: "unknown" });
  });
});
