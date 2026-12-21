// AD1 D2/D7: the app's «Eliminar mi cuenta» door. The orchestrator is mocked (its own test owns steps
// A-C); here: the guard before the body, the recent sign-in, the exact body, the id from the session only,
// step C scheduled in `after()` only on success, and the answers.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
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

const deleteOwnAccount = vi.hoisted(() => vi.fn());
const finishAccountDeletion = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/memberSelfDeleteCommit", () => ({
  deleteOwnAccount: (...a: unknown[]) => deleteOwnAccount(...a),
  finishAccountDeletion: (...a: unknown[]) => finishAccountDeletion(...a),
}));

const notifyAdminsOfDeletedSeats = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/deletedSeatsNotify", () => ({
  notifyAdminsOfDeletedSeats: (...a: unknown[]) => notifyAdminsOfDeletedSeats(...a),
}));

const afterCallbacks = vi.hoisted(() => [] as Array<() => unknown>);
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (fn: () => unknown) => {
    afterCallbacks.push(fn);
  },
}));

import { POST } from "@/app/api/app/v1/me/delete-account/route";
import { signAppAccessToken } from "../tokens";

const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";
const MEMBER = { active: true, role: "member", ministries: ["worship"], managesMinistries: [], ministryRoles: [] };
const BODY = { confirm: "delete-account" };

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

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const grant = (createdAt: string) => ({
  ok: true,
  grant: { _id: GRANT_ID, _rev: "r1", sub: "m1", clientId: "backstage-ios", platform: "ios", origin: ORIGIN, revoked: false, createdAt },
});

beforeEach(() => {
  loadAppGrant.mockReset().mockResolvedValue(grant(minutesAgo(5)));
  getMemberAccess.mockReset().mockResolvedValue(MEMBER);
  deleteOwnAccount.mockReset().mockResolvedValue({ status: 200, body: { ok: true }, match: { memberId: "m1", member_name: "Anel", alias: null } });
  finishAccountDeletion.mockReset().mockResolvedValue(undefined);
  afterCallbacks.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

async function bearer(): Promise<Record<string, string>> {
  const { token } = await signAppAccessToken({ key: KEY, origin: ORIGIN, sub: "m1", grantId: GRANT_ID });
  return { host: "localhost:3000", authorization: `Bearer ${token}`, "content-type": "application/json" };
}
const post = async (body: unknown, headers?: Record<string, string>) =>
  POST(
    new Request(`${ORIGIN}/api/app/v1/me/delete-account`, {
      method: "POST",
      headers: headers ?? (await bearer()),
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

describe("POST /api/app/v1/me/delete-account", () => {
  it("refuses without a session before reading the body", async () => {
    const req = new Request(`${ORIGIN}/api/app/v1/me/delete-account`, {
      method: "POST",
      headers: { host: "localhost:3000", "content-type": "application/json" },
      body: JSON.stringify(BODY),
    });
    const json = vi.spyOn(req, "json");
    expect((await POST(req)).status).toBe(401);
    expect(json).not.toHaveBeenCalled();
    expect(deleteOwnAccount).not.toHaveBeenCalled();
  });

  it("passes reauth_required through without a recent sign-in, writing nothing", async () => {
    loadAppGrant.mockResolvedValue(grant(minutesAgo(60)));
    const res = await post(BODY);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "reauth_required" });
    expect(deleteOwnAccount).not.toHaveBeenCalled();
  });

  it("answers 400 for any other body", async () => {
    for (const body of [{}, { confirm: "yes" }, { confirm: true }, [BODY], "not json", null]) {
      expect((await post(body)).status).toBe(400);
    }
    expect(deleteOwnAccount).not.toHaveBeenCalled();
  });

  it("deletes the session's own member only, answers 200 no-store and runs step C after the response", async () => {
    const res = await post({ ...BODY, memberId: "someone-else" });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: true });
    expect(deleteOwnAccount).toHaveBeenCalledWith("m1");
    expect(finishAccountDeletion).not.toHaveBeenCalled();
    expect(afterCallbacks).toHaveLength(1);
    await afterCallbacks[0]!();
    expect(finishAccountDeletion).toHaveBeenCalledWith({ memberId: "m1", member_name: "Anel", alias: null });
    // AD1 D4's follow-up: the admins hear which upcoming seats the account left, beside step C.
    expect(notifyAdminsOfDeletedSeats).toHaveBeenCalledWith("m1");
  });

  it("passes the refusals through and schedules no step C", async () => {
    for (const out of [
      { status: 403, body: { error: "x", code: "super_admin" } },
      { status: 409, body: { error: "x", code: "changed" } },
      { status: 503, body: { error: "x", code: "unavailable" } },
    ]) {
      deleteOwnAccount.mockResolvedValueOnce(out);
      const res = await post(BODY);
      expect(res.status).toBe(out.status);
      expect(await res.json()).toEqual(out.body);
      if (out.status === 503) expect(res.headers.get("Retry-After")).toBe("30");
    }
    expect(afterCallbacks).toEqual([]);
  });
});

describe("who calls the orchestrator", () => {
  const ROOT = process.cwd();
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      if (name === "node_modules" || name === "__tests__" || name.startsWith(".")) return [];
      const full = join(dir, name);
      return statSync(full).isDirectory() ? walk(full) : /\.(ts|tsx)$/.test(name) ? [full] : [];
    });
  const sources = walk(join(ROOT, "app")).map((f) => ({ rel: relative(ROOT, f), code: readFileSync(f, "utf8") }));
  const callers = (fn: string) =>
    sources.filter((s) => s.rel !== "app/utils/memberSelfDeleteCommit.ts" && new RegExp(`\\b${fn}\\b`).test(s.code)).map((s) => s.rel);

  it("only the door deletes an account, and only the daily cron sweeps", () => {
    expect(callers("deleteOwnAccount")).toEqual(["app/api/app/v1/me/delete-account/route.ts"]);
    expect(callers("finishAccountDeletion")).toEqual(["app/api/app/v1/me/delete-account/route.ts"]);
    expect(callers("sweepDeletedAccounts")).toEqual(["app/api/cron/service-reminders/route.ts"]);
  });
});
