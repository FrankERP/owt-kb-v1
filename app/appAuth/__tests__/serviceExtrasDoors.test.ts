// app/appAuth/__tests__/serviceExtrasDoors.test.ts — the native app's «Copiar la banda» and «Datos de
// servicios» doors (ADR-0091 N-SV1, spec `2026-12-10-native-services-extras-design.md`): who may call (an
// admin, re-read fresh; never a content-editor), the band list's range, seat states and fail-closed reads,
// the write passed unchanged to the web's copy writer and its outcome translated (D4), and no member id in
// any answer.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

const loadAppGrant = vi.hoisted(() => vi.fn());
vi.mock("@/app/appAuth/grantStore", () => ({
  APP_REVOKE_REASON: { signOut: "app_sign_out", member: "member_revoked", admin: "admin_revoked" },
  loadAppGrant,
}));

const getMemberAccess = vi.hoisted(() => vi.fn());
const fetchMemberAccessFresh = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/memberAccess", () => ({
  getMemberAccess: (...a: unknown[]) => getMemberAccess(...a),
  fetchMemberAccessFresh: (...a: unknown[]) => fetchMemberAccessFresh(...a),
}));

const copyInstruments = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/copyInstrumentsCommit", () => ({ copyInstruments: (...a: unknown[]) => copyInstruments(...a) }));

const readIntegrityQueue = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/integrityQueueRead", () => ({ readIntegrityQueue: (...a: unknown[]) => readIntegrityQueue(...a) }));

const opFetch = vi.hoisted(() => vi.fn());
vi.mock("@/sanity/lib/operationalClient", () => ({
  operationalClient: { fetch: (...a: unknown[]) => opFetch(...a) },
  rawIntegrityClient: { fetch: vi.fn() },
}));

import { POST } from "@/app/api/app/v1/admin/band-copy/route";
import { GET as LIST } from "@/app/api/app/v1/admin/band-copy/[roleId]/route";
import { GET as INTEGRITY } from "@/app/api/app/v1/admin/service-integrity/route";
import { bandCopyRange, bandLineup, translateBandCopyOutcome } from "@/app/utils/appBandCopyDoor";
import { integrityEntryKey, integritySummary, presentAppIntegrity } from "@/app/utils/appServiceIntegrityDoor";
import type { IntegrityQueue, IntegrityQueueEntry } from "@/app/components/admin/serviceIntegrityQueue";
import { signAppAccessToken } from "../tokens";

const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";
const access = (role: string) => ({ active: true, role, ministries: ["worship"], managesMinistries: [], ministryRoles: [] });
const ADMIN = access("admin");
const EDITOR = access("content-editor");

// A Sunday today («here»), its Saturday, a past Sunday, a draft special, and two weekend duplicates.
const TODAY = new Date().toLocaleDateString("sv", { timeZone: "America/Mexico_City" });
const day = (n: number) => {
  const [y, m, d] = TODAY.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + n, 12)).toISOString().slice(0, 10);
};
const MEMBER_IDS = ["member-luis", "member-anel", "member-gone", "member-noname"];
const ROWS = [
  { _id: "sun-here", _rev: "r-here", _type: "sunday_role", day: day(0), published: true, time: null, service_name: null,
    instruments: [{ instrument: "Bajo", ref: "member-luis" }, { instrument: "Batería", ref: null }, { instrument: "Teclado", ref: "member-noname" }] },
  { _id: "sat-next", _rev: "r-sat", _type: "saturday_role", day: day(6), published: false, time: null, service_name: null,
    instruments: [{ instrument: "Bajo", ref: "member-anel" }] },
  { _id: "sun-past", _rev: "r-past", _type: "sunday_role", day: `${day(-7)}T00:00:00Z`, published: true, time: null, service_name: null,
    instruments: [{ instrument: "Bajo", ref: "member-gone" }] },
  { _id: "special-1", _rev: "r-sp", _type: "special_role", day: day(10), published: true, time: "19:00", service_name: "Noche de alabanza",
    instruments: [] },
  { _id: "dup-a", _rev: "r-a", _type: "sunday_role", day: day(14), published: true, instruments: [] },
  { _id: "dup-b", _rev: "r-b", _type: "sunday_role", day: day(14), published: true, instruments: [] },
  { _id: "too-old", _rev: "r-old", _type: "sunday_role", day: day(-36), published: true, instruments: [] },
];
const MEMBERS = [
  { _id: "member-luis", alias: "Luis", member_name: "Luis Peralta" },
  { _id: "member-anel", alias: null, member_name: "Anel" },
  { _id: "member-noname", alias: "", member_name: "" },
];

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
  copyInstruments.mockReset().mockResolvedValue({ ok: true, status: 200, body: { ok: true, sourceId: "a", targetId: "b", copied: 3 }, effects: {} });
  readIntegrityQueue.mockReset();
  opFetch.mockReset().mockImplementation(async (q: string) => (q.includes("teamMembers") ? MEMBERS : ROWS));
});

async function headers(): Promise<Record<string, string>> {
  const { token } = await signAppAccessToken({ key: KEY, origin: ORIGIN, sub: "m1", grantId: GRANT_ID });
  return { host: "localhost:3000", authorization: `Bearer ${token}`, "content-type": "application/json" };
}
const json = async (r: Response) => (await r.json()) as Record<string, unknown>;
const list = async (id = "sun-here") =>
  LIST(new Request(`${ORIGIN}/api/app/v1/admin/band-copy/${id}`, { headers: await headers() }), { params: Promise.resolve({ roleId: id }) });
const copy = async (body: unknown) =>
  POST(new Request(`${ORIGIN}/api/app/v1/admin/band-copy`, { method: "POST", headers: await headers(), body: typeof body === "string" ? body : JSON.stringify(body) }));
const integrity = async () => INTEGRITY(new Request(`${ORIGIN}/api/app/v1/admin/service-integrity`, { headers: await headers() }));

const BODY = { source: { id: "sun-here", rev: "r-here" }, target: { id: "sat-next", rev: "r-sat" } };

describe("who may call", () => {
  it("refuses a content-editor on every door, before any read or write", async () => {
    getMemberAccess.mockResolvedValue(EDITOR);
    fetchMemberAccessFresh.mockResolvedValue(EDITOR);
    for (const r of [await list(), await copy(BODY), await integrity()]) expect(r.status).toBe(403);
    expect(opFetch).not.toHaveBeenCalled();
    expect(copyInstruments).not.toHaveBeenCalled();
    expect(readIntegrityQueue).not.toHaveBeenCalled();
  });

  it("refuses when the fresh read says the token's admin is now a content-editor", async () => {
    fetchMemberAccessFresh.mockResolvedValue(EDITOR);
    expect((await copy(BODY)).status).toBe(403);
    expect(copyInstruments).not.toHaveBeenCalled();
  });

  it("answers 503 when the fresh access read fails, with no write", async () => {
    fetchMemberAccessFresh.mockRejectedValue(new Error("sanity down"));
    expect((await copy(BODY)).status).toBe(503);
    expect(copyInstruments).not.toHaveBeenCalled();
  });

  it("refuses without a token", async () => {
    const r = await LIST(new Request(`${ORIGIN}/api/app/v1/admin/band-copy/sun-here`, { headers: { host: "localhost:3000" } }), { params: Promise.resolve({ roleId: "sun-here" }) });
    expect(r.status).toBe(401);
  });
});

describe("the band list (D2, D5, D6)", () => {
  it("lists here and the others in range, by date, with seat states and no member id", async () => {
    const r = await list();
    expect(r.status).toBe(200);
    const body = await json(r);
    const text = JSON.stringify(body);
    for (const id of MEMBER_IDS) expect(text).not.toContain(id);
    const here = body.here as Record<string, unknown>;
    expect(here).toMatchObject({ id: "sun-here", rev: "r-here", kind: "sunday", date: day(0), published: true, past: false, people: 2, missing: 0 });
    expect(here.band).toEqual([
      { instrument: "Bajo", state: "person", name: "Luis" },
      { instrument: "Batería", state: "empty", name: null },
      { instrument: "Teclado", state: "person", name: "Sin nombre" },
    ]);
    const others = body.others as Array<Record<string, unknown>>;
    // The duplicates and the one older than five weeks are left out.
    expect(others.map((o) => o.id)).toEqual(["sun-past", "sat-next", "special-1"]);
    expect(others[0]).toMatchObject({ date: day(-7), past: true, missing: 1, people: 0 });
    expect((others[0]!.band as unknown[])[0]).toEqual({ instrument: "Bajo", state: "missing", name: null });
    expect(others[1]).toMatchObject({ kind: "saturday", published: false });
    expect(others[2]).toMatchObject({ kind: "special", time: "19:00" });
    expect(String(others[2]!.title)).toContain("Noche de alabanza");
  });

  it("reads one day wider than the range and asks the members of every seat once", async () => {
    await list();
    const range = bandCopyRange(TODAY);
    const roleCall = opFetch.mock.calls.find(([q]) => !String(q).includes("teamMembers"))!;
    expect(roleCall[1]).toEqual({ from: range.queryFrom, to: range.queryTo });
    const memberCalls = opFetch.mock.calls.filter(([q]) => String(q).includes("teamMembers"));
    expect(memberCalls).toHaveLength(1);
    expect(new Set((memberCalls[0]![1] as { ids: string[] }).ids)).toEqual(new Set(MEMBER_IDS));
  });

  it("answers 404 for a past service, an unknown id or a non-document id; 409 for a weekend duplicate", async () => {
    expect((await list("sun-past")).status).toBe(404);
    expect((await list("nope")).status).toBe(404);
    expect((await list("drafts.sun-here")).status).toBe(404);
    const dup = await list("dup-a");
    expect(dup.status).toBe(409);
    expect(await json(dup)).toEqual({ error: "ambiguous" });
  });

  it("fails closed (503) on a failed or non-array read — never «nobody exists»", async () => {
    opFetch.mockImplementation(async (q: string) => (q.includes("teamMembers") ? null : ROWS));
    expect((await list()).status).toBe(503);
    opFetch.mockImplementation(async (q: string) => {
      if (q.includes("teamMembers")) throw new Error("down");
      return ROWS;
    });
    expect((await list()).status).toBe(503);
    opFetch.mockImplementation(async () => {
      throw new Error("down");
    });
    expect((await list()).status).toBe(503);
  });

  it("lineup: same seats in the same order are equal; `_key`s and non-objects do not count", () => {
    const a = [{ instrument: "Bajo", ref: "m1", _key: "k1" }, "junk", { instrument: "Batería", ref: null }];
    const b = [{ instrument: "Bajo", ref: "m1", _key: "zz" }, { instrument: "Batería" }];
    expect(bandLineup(a)).toBe(bandLineup(b));
    expect(bandLineup(a)).not.toBe(bandLineup([{ instrument: "Batería", ref: null }, { instrument: "Bajo", ref: "m1" }]));
    expect(bandLineup(a)).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("the copy (D3, D4)", () => {
  it("passes the body unchanged to the web's writer, with the admin as actor and deferred notices", async () => {
    const r = await copy(BODY);
    expect(r.status).toBe(200);
    expect(await json(r)).toEqual({ status: "copied", copied: 3 });
    expect(copyInstruments).toHaveBeenCalledTimes(1);
    expect(copyInstruments).toHaveBeenCalledWith(BODY, { actorId: "m1" });
  });

  it("answers 400 invalid for a body that is not JSON, before the writer", async () => {
    const r = await copy("{nope");
    expect(r.status).toBe(400);
    expect(await json(r)).toEqual({ error: "invalid" });
    expect(copyInstruments).not.toHaveBeenCalled();
  });

  it("answers 500 failed when the writer throws (outcome unknown) — never a retry", async () => {
    copyInstruments.mockRejectedValue(new Error("commit"));
    const r = await copy(BODY);
    expect(r.status).toBe(500);
    expect(await json(r)).toEqual({ error: "failed" });
    expect(copyInstruments).toHaveBeenCalledTimes(1);
  });

  const refusal = (error: string, status: number, details?: Record<string, unknown>) => ({
    ok: false,
    status,
    body: { error, message: "x", conflict: status === 409, ...(details ? { details } : {}) },
  });

  it.each([
    [refusal("stale_revision", 409, { memberId: "member-luis" }), 409, { error: "changed" }],
    [refusal("bootstrap_completed_reload", 409), 409, { error: "changed" }],
    [refusal("bootstrap_outcome_unknown", 409), 409, { error: "stuck" }],
    [
      refusal("invalid_request", 400, {
        issues: ["seat_clash"],
        seatClashes: [{ memberId: "member-anel", name: "Anel", seats: ["Bajo", "BGV"], sentence: "Anel quedaría en Bajo y en BGV." }],
      }),
      409,
      { error: "clash", sentences: ["Anel quedaría en Bajo y en BGV."] },
    ],
    [refusal("integrity_conflict", 409, { danglingRefs: ["member-gone", "member-x"] }), 409, { error: "dangling", count: 2 }],
    [refusal("integrity_conflict", 409, { detail: "seat_arrays" }), 409, { error: "blocked" }],
    [refusal("integrity_conflict", 409, { rawDrafts: ["drafts.sun-here"] }), 409, { error: "blocked" }],
    [refusal("ambiguous_target", 409), 409, { error: "blocked" }],
    [refusal("invalid_request", 400, { issues: ["_type"] }), 400, { error: "invalid" }],
    [refusal("not_found", 404), 404, { error: "not_found" }],
  ])("translates the writer's refusal %# without its body", (outcome, status, body) => {
    const t = translateBandCopyOutcome(outcome);
    expect(t).toEqual({ status, body });
    for (const id of ["member-luis", "member-anel", "member-gone", "member-x"]) expect(JSON.stringify(t)).not.toContain(id);
  });

  it("sends a translated refusal through the door too", async () => {
    copyInstruments.mockResolvedValue(refusal("integrity_conflict", 409, { danglingRefs: ["member-gone"] }));
    const r = await copy(BODY);
    expect(r.status).toBe(409);
    expect(await json(r)).toEqual({ error: "dangling", count: 1 });
  });
});

describe("«Datos de servicios» (D8–D11, D9a)", () => {
  const entry = (over: Partial<IntegrityQueueEntry>): IntegrityQueueEntry => ({
    key: "roles|role_target_duplicate|a,b",
    domain: "roles",
    kind: "role_target_duplicate",
    ids: ["sun-a", "sun-b"],
    reasons: ["duplicate"],
    relatedIds: [],
    targetKey: null,
    blocking: true,
    action: "select_canonical_via_operator",
    cardId: null,
    ...over,
  });
  const queue = (over: Partial<IntegrityQueue>): IntegrityQueue => ({
    entries: [],
    byCard: {},
    cardIssues: {},
    incomplete: false,
    unproven: [],
    count: 0,
    associatedCount: 0,
    ...over,
  });
  const ROLES = [
    { _id: "sun-old", _rev: "r", _type: "sunday_role", date: "2026-11-01" },
    { _id: "sun-new", _rev: "r", _type: "sunday_role", date: "2026-12-13" },
    { _id: "sun-clean", _rev: "r", _type: "sunday_role", date: "2026-12-20" },
  ] as never[];
  const dangling = entry({
    key: "roles|dangling_assignment|member-gone",
    kind: "dangling_assignment",
    ids: ["member-gone"],
    reasons: ["dangling_assignment"],
    relatedIds: ["sun-new"],
    action: "repair_record_via_operator",
    cardId: "sun-new",
  });

  it("lists global and per-service entries, newest service first, with no member id anywhere (key included)", () => {
    const body = presentAppIntegrity(
      queue({ entries: [entry({})], byCard: { "sun-new": [dangling], "sun-old": [entry({ key: "x", cardId: "sun-old" })] }, count: 1, associatedCount: 2 }),
      ROLES,
    );
    expect(JSON.stringify(body)).not.toContain("member-gone");
    expect(body.clean).toBe(false);
    expect(body.summary).toBe("3 problemas");
    expect(body.general).toHaveLength(1);
    expect(body.inServices.map((s) => s.service.id)).toEqual(["sun-new", "sun-old"]);
    const d = body.inServices[0]!.entries[0]!;
    expect(d).toMatchObject({ kind: "Asignación a un miembro inexistente", ids: ["sun-new"], brokenRefs: 1 });
    expect(d.key).toBe(integrityEntryKey(dangling.key));
    expect(d.key).toMatch(/^[0-9a-f]{16}$/);
    expect(body.general[0]).toMatchObject({ ids: ["sun-a", "sun-b"], brokenRefs: null, blocking: true });
  });

  it("is clean only when complete with no entry at all; four summaries", () => {
    expect(presentAppIntegrity(queue({}), ROLES)).toMatchObject({ clean: true, summary: "Todo en orden" });
    // A service's problem alone is not clean (the web panel would say «Sin problemas» here).
    expect(presentAppIntegrity(queue({ byCard: { "sun-new": [dangling] } }), ROLES)).toMatchObject({ clean: false, summary: "1 problema" });
    expect(presentAppIntegrity(queue({ incomplete: true }), ROLES)).toMatchObject({ clean: false, summary: "No se pudo revisar todo" });
    expect(integritySummary(2, true)).toBe("2 problemas · puede haber más");
  });

  it("answers 503 when the shared read fails (a failed roles or members read, D8a)", async () => {
    readIntegrityQueue.mockRejectedValue(new Error("integrity_read_failed:members"));
    expect((await integrity()).status).toBe(503);
  });

  it("answers the presented queue", async () => {
    readIntegrityQueue.mockResolvedValue({ queue: queue({ byCard: { "sun-new": [dangling] } }), roles: ROLES });
    const r = await integrity();
    expect(r.status).toBe(200);
    const body = await json(r);
    expect(body.summary).toBe("1 problema");
    expect(JSON.stringify(body)).not.toContain("member-gone");
  });
});
