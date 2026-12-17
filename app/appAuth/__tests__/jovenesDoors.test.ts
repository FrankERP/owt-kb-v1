// app/appAuth/__tests__/jovenesDoors.test.ts — the native app's «Jóvenes» doors (ADR-0091 J1, spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-design.md`). The reader and the writer are mocked (their own
// tests own them); here: the order (guard, rollout, read), member mode over Inicio's window, 503 never «no
// meetings», the part door's four keys, its translation (no dotted id) and its emails in `after()` only on success.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

const loadAppGrant = vi.hoisted(() => vi.fn());
vi.mock("@/app/appAuth/grantStore", () => ({
  APP_REVOKE_REASON: { signOut: "app_sign_out", member: "member_revoked", admin: "admin_revoked" },
  loadAppGrant,
  revokeAllAppGrants: vi.fn(),
}));

const getMemberAccess = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/memberAccess", () => ({
  getMemberAccess: (...a: unknown[]) => getMemberAccess(...a),
  fetchMemberAccessFresh: vi.fn(),
}));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() } }));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() }, writeClient: {} }));

const rolloutAllows = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/rollout", () => ({ rolloutAllows: (...a: unknown[]) => rolloutAllows(...a) }));

const ReadUnavailable = vi.hoisted(() => class ReadUnavailable extends Error {});
const readMinistryEvents = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/ministryEventReads", async (orig) => ({
  ...(await orig<typeof import("@/app/utils/ministryEventReads")>()),
  MinistryEventReadUnavailable: ReadUnavailable,
  readMinistryEvents: (...a: unknown[]) => readMinistryEvents(...a),
}));
const readSaturdaySets = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/jovenesWorshipSet", () => ({ readSaturdaySets: (...a: unknown[]) => readSaturdaySets(...a) }));

const updateMinistryEventPart = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/ministryEventCommit", async (orig) => ({
  ...(await orig<typeof import("@/app/utils/ministryEventCommit")>()),
  updateMinistryEventPart: (...a: unknown[]) => updateMinistryEventPart(...a),
}));
const sendMinistryEventNotices = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/ministryEventNotify", () => ({ sendMinistryEventNotices: (...a: unknown[]) => sendMinistryEventNotices(...a) }));

const afterCallbacks: (() => unknown)[] = [];
vi.mock("next/server", async (importOriginal) => {
  const mod = await importOriginal<typeof import("next/server")>();
  return { ...mod, after: (fn: () => unknown) => void afterCallbacks.push(fn) };
});

import { GET } from "@/app/api/app/v1/jovenes/route";
import { PATCH } from "@/app/api/app/v1/jovenes/meetings/[token]/parts/[part]/route";
import { EVENT_ERROR } from "@/app/utils/ministryEventCommit";
import { signAppAccessToken } from "../tokens";
import { EVENTS, ME, MEMBER_ACCESS, SAT_UUID, SETS } from "@/app/utils/__tests__/jovenesAppFixture";

const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";

const saved: Record<string, string | undefined> = {};
beforeAll(() => {
  for (const k of ["APP_AUTH_SECRET", "APP_AUTH_DISABLED", "VERCEL_ENV"]) saved[k] = process.env[k];
  process.env.APP_AUTH_SECRET = SECRET;
  delete process.env.APP_AUTH_DISABLED;
  delete process.env.VERCEL_ENV;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-10T18:00:00Z"));
});
afterAll(() => {
  vi.useRealTimers();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

beforeEach(() => {
  afterCallbacks.splice(0);
  loadAppGrant.mockReset().mockResolvedValue({
    ok: true,
    grant: { _id: GRANT_ID, _rev: "r1", sub: ME, clientId: "backstage-ios", platform: "ios", origin: ORIGIN, revoked: false, createdAt: new Date().toISOString() },
  });
  getMemberAccess.mockReset().mockResolvedValue(MEMBER_ACCESS);
  rolloutAllows.mockReset().mockReturnValue(true);
  readMinistryEvents.mockReset().mockResolvedValue(EVENTS);
  readSaturdaySets.mockReset().mockResolvedValue(SETS);
  updateMinistryEventPart.mockReset().mockResolvedValue({
    ok: true,
    status: 200,
    body: { ok: true, id: `ministryEvent.${SAT_UUID}`, rev: "rev-2" },
    effects: { id: `ministryEvent.${SAT_UUID}`, rev: "rev-2", notices: { kind: "music" }, classNotices: null },
  });
  sendMinistryEventNotices.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

async function headers(): Promise<Record<string, string>> {
  const { token } = await signAppAccessToken({ key: KEY, origin: ORIGIN, sub: ME, grantId: GRANT_ID });
  return { host: "localhost:3000", authorization: `Bearer ${token}`, "content-type": "application/json" };
}
const read = async (h?: Record<string, string>) => GET(new Request(`${ORIGIN}/api/app/v1/jovenes`, { headers: h ?? (await headers()) }));
async function save(body: unknown, part = "oracion", token = SAT_UUID, raw = false): Promise<Response> {
  return PATCH(
    new Request(`${ORIGIN}/api/app/v1/jovenes/meetings/${token}/parts/${part}`, {
      method: "PATCH",
      headers: await headers(),
      body: raw ? (body as string) : JSON.stringify(body),
    }),
    { params: Promise.resolve({ token, part }) },
  );
}
const refusal = (status: number, error: string) => ({ ok: false, status, body: { error } });

describe("GET /api/app/v1/jovenes (D1)", () => {
  it("no session: 401 before the rollout or any read", async () => {
    const res = await read({ host: "localhost:3000" });
    expect(res.status).toBe(401);
    expect(rolloutAllows).not.toHaveBeenCalled();
    expect(readMinistryEvents).not.toHaveBeenCalled();
  });

  it("not in Jóvenes: 403 from the guard, before the rollout (A10)", async () => {
    getMemberAccess.mockResolvedValue({ ...MEMBER_ACCESS, ministries: ["worship"], ministryRoles: [] });
    const res = await read();
    expect(res.status).toBe(403);
    expect(rolloutAllows).not.toHaveBeenCalled();
    expect(readMinistryEvents).not.toHaveBeenCalled();
  });

  it("rollout closed: 404 before any read", async () => {
    rolloutAllows.mockReturnValue(false);
    const res = await read();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
    expect(readMinistryEvents).not.toHaveBeenCalled();
  });

  it("N-C1: ?month= reads the Calendario's window through the same reader, member mode; a bad month reads nothing", async () => {
    const h = await headers();
    const res = await GET(new Request(`${ORIGIN}/api/app/v1/jovenes?month=2027-01`, { headers: h }));
    expect(res.status).toBe(200);
    expect(readMinistryEvents).toHaveBeenCalledWith(MEMBER_ACCESS, { me: ME, ministry: "jovenes", from: "2027-01-01", to: "2027-03-31", mode: "member" });
    readMinistryEvents.mockClear();
    const bad = await GET(new Request(`${ORIGIN}/api/app/v1/jovenes?month=2027-1`, { headers: await headers() }));
    expect(bad.status).toBe(400);
    expect(readMinistryEvents).not.toHaveBeenCalled();
  });

  it("ONE read, member mode, with the session's access, over Inicio's window", async () => {
    const res = await read();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(readMinistryEvents).toHaveBeenCalledTimes(1);
    expect(readMinistryEvents).toHaveBeenCalledWith(MEMBER_ACCESS, { me: ME, ministry: "jovenes", from: "2026-11-19", to: "2027-12-10", mode: "member" });
    expect(readSaturdaySets).toHaveBeenCalledWith(["2026-12-05", "2026-12-12"]);
    const body = (await res.json()) as { today: string; plans: boolean };
    expect(body.today).toBe("2026-12-10");
    expect(body.plans).toBe(false);
  });

  it("no read token or a failed read: 503, never «no meetings»", async () => {
    readMinistryEvents.mockRejectedValue(new ReadUnavailable());
    expect((await read()).status).toBe(503);
    readMinistryEvents.mockRejectedValue(new Error("sanity"));
    expect((await read()).status).toBe(503);
  });
});

describe("PATCH …/meetings/[token]/parts/[part] (D3)", () => {
  it("forwards only the writer's four keys, with the literal ministry, and answers no dotted id", async () => {
    const res = await save({ _rev: "rev-sat", note: "Hola", music: "track", helpers: null, published: false, program: [], member: "m-x" });
    expect(updateMinistryEventPart).toHaveBeenCalledWith(ME, "jovenes", SAT_UUID, "oracion", { _rev: "rev-sat", note: "Hola", music: "track", helpers: null });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ ok: true, rev: "rev-2" });
    expect(text).not.toContain("ministryEvent");
  });

  it("anything but a JSON object goes on as null (A2)", async () => {
    for (const raw of ["[1]", '"x"', "3", "not json"]) {
      updateMinistryEventPart.mockClear();
      await save(raw, "oracion", SAT_UUID, true);
      expect(updateMinistryEventPart.mock.calls[0][4]).toBeNull();
    }
  });

  it("the emails go out in after(), only on success", async () => {
    await save({ _rev: "rev-sat", music: "alabanza" });
    expect(sendMinistryEventNotices).not.toHaveBeenCalled();
    expect(afterCallbacks).toHaveLength(1);
    await afterCallbacks[0]();
    expect(sendMinistryEventNotices).toHaveBeenCalledWith({ kind: "music" });
    afterCallbacks.splice(0);
    updateMinistryEventPart.mockResolvedValue(refusal(409, EVENT_ERROR.stale));
    await save({ _rev: "old", music: "alabanza" });
    expect(afterCallbacks).toHaveLength(0);
  });

  it("rollout closed: 404 before the body or the writer", async () => {
    rolloutAllows.mockReturnValue(false);
    const res = await save({ _rev: "rev-sat", note: "x" });
    expect(res.status).toBe(404);
    expect(updateMinistryEventPart).not.toHaveBeenCalled();
  });

  it("translates the writer's refusals (D3, A1, A12)", async () => {
    const cases: Array<[unknown, number, unknown]> = [
      [refusal(404, EVENT_ERROR.notFound), 404, { error: "gone" }],
      [refusal(409, EVENT_ERROR.stale), 409, { error: "stale" }],
      [refusal(403, EVENT_ERROR.partForbidden), 403, { error: "part_forbidden", message: "No puedes editar esta parte." }],
      [refusal(400, EVENT_ERROR.invalidPart), 400, { error: "invalid_part", message: "Revisa lo que escribiste." }],
      [refusal(400, EVENT_ERROR.nothingToUpdate), 400, { error: "nothing_to_update", message: "No hay cambios que guardar." }],
      [refusal(400, EVENT_ERROR.invalidProgram), 400, { error: "invalid_program", message: "La reunión ya tiene demasiadas partes; avísale a quien la organiza." }],
      [refusal(400, "something_new"), 400, { error: "something_new", message: "No se pudo guardar." }],
    ];
    for (const [outcome, status, body] of cases) {
      updateMinistryEventPart.mockResolvedValue(outcome);
      const res = await save({ _rev: "rev-sat", note: "x" });
      expect(res.status).toBe(status);
      expect(await res.json()).toEqual(body);
    }
  });

  it("an inactive person is account_disabled; a throw is 503", async () => {
    updateMinistryEventPart.mockResolvedValue(refusal(403, EVENT_ERROR.inactive));
    const res = await save({ _rev: "rev-sat", note: "x" });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "account_disabled" });
    updateMinistryEventPart.mockRejectedValue(new Error("network"));
    expect((await save({ _rev: "rev-sat", note: "x" })).status).toBe(503);
  });

  it("AD1: a person who deleted their own account is account_deleted, not account_disabled", async () => {
    updateMinistryEventPart.mockResolvedValue(refusal(403, EVENT_ERROR.deleted));
    const res = await save({ _rev: "rev-sat", note: "x" });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "account_deleted" });
  });
});

// D10: the contract the XCTests decode, `native/contract/jovenes-bodies.json`, built from the doors' real answers
// (regenerate after a deliberate change with `UPDATE_JOVENES_CONTRACT=1 npx vitest run app/appAuth/__tests__/jovenesDoors.test.ts`).
describe("contract fixture", () => {
  it("matches native/contract/jovenes-bodies.json", async () => {
    const { readFileSync, writeFileSync } = await import("node:fs");
    const path = await import("node:path");
    const FIXTURE = path.resolve(__dirname, "../../../native/contract/jovenes-bodies.json");
    const answer = async (res: Promise<Response>) => {
      const r = await res;
      return { status: r.status, body: (await r.json()) as unknown };
    };
    const list = await answer(read());
    const saved = await answer(save({ _rev: "rev-sat", note: "Oramos por la semana", music: "track" }));
    const errors: Record<string, unknown> = {};
    for (const [name, outcome] of [
      ["gone", refusal(404, EVENT_ERROR.notFound)],
      ["stale", refusal(409, EVENT_ERROR.stale)],
      ["forbidden", refusal(403, EVENT_ERROR.partForbidden)],
      ["invalid", refusal(400, EVENT_ERROR.invalidPart)],
      ["disabled", refusal(403, EVENT_ERROR.inactive)],
    ] as const) {
      updateMinistryEventPart.mockResolvedValue(outcome);
      errors[name] = await answer(save({ _rev: "rev-sat", note: "x" }));
    }
    updateMinistryEventPart.mockRejectedValue(new Error("network"));
    errors.unknown = await answer(save({ _rev: "rev-sat", note: "x" }));
    const contract = {
      _comment:
        "J1 spec D10. GET /api/app/v1/jovenes and PATCH /api/app/v1/jovenes/meetings/{token}/parts/{part}. Built by app/appAuth/__tests__/jovenesDoors.test.ts from the real handlers. Regenerate with UPDATE_JOVENES_CONTRACT=1.",
      list,
      save: saved,
      errors,
    };
    const built = `${JSON.stringify(contract, null, 2)}\n`;
    if (process.env.UPDATE_JOVENES_CONTRACT === "1") writeFileSync(FIXTURE, built);
    expect(readFileSync(FIXTURE, "utf8")).toBe(built);
    for (const leak of ["ministryEvent", '"m-', "createdBy", "memberId", "lesson"]) expect(built).not.toContain(leak);
  });
});
