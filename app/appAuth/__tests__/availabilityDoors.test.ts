// app/appAuth/__tests__/availabilityDoors.test.ts — the native app's «Disponibilidad» doors (ADR-0091 A-M5,
// spec `2026-12-08-native-availability-design.md` D1–D8). Four doors onto the web tab's functions
// (`availabilityFixCommit.ts`, ADR-0079), called in process. Who: the web tab's rule, access re-read fresh;
// people cross as tokens reversed over the fresh roster plus the role's seated ids; a fallback's waiver
// crosses sealed; every refusal becomes one sentence; a throw once the writer runs is `unknown`.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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

const readPanel = vi.hoisted(() => vi.fn());
const applyFix = vi.hoisted(() => vi.fn());
const setKept = vi.hoisted(() => vi.fn());
const sweepAll = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/availabilityFixCommit", async (original) => ({
  ...(await original<typeof import("@/app/utils/availabilityFixCommit")>()),
  readConflictPanel: (...a: unknown[]) => readPanel(...a),
  applyAvailabilityFix: (...a: unknown[]) => applyFix(...a),
  setConflictKept: (...a: unknown[]) => setKept(...a),
  sweepAvailabilityConflicts: (...a: unknown[]) => sweepAll(...a),
}));

const sanityFetch = vi.hoisted(() => vi.fn());
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: (...a: unknown[]) => sanityFetch(...a) } }));

const environment = vi.hoisted(() => ({ value: "local" as "production" | "preview" | "local" }));
vi.mock("@/app/utils/solverDeployment", async (original) => ({
  ...(await original<typeof import("@/app/utils/solverDeployment")>()),
  fairnessRecordEnvironment: () => environment.value,
}));

import { GET } from "@/app/api/app/v1/admin/availability/route";
import { POST as APPLY } from "@/app/api/app/v1/admin/availability/apply/route";
import { POST as KEEP } from "@/app/api/app/v1/admin/availability/keep/route";
import { POST as SWEEP } from "@/app/api/app/v1/admin/availability/sweep/route";
import { memberToken } from "@/app/mcp/monthProposals/memberTokens";
import { sealWaive } from "@/app/appAuth/availabilitySeal";
import { AVAILABILITY_TOKEN_ROOT } from "@/app/utils/appAvailability";
import { SWEEP_WINDOW_MS } from "@/app/utils/availabilityFixCommit";
import { signAppAccessToken } from "../tokens";
import { ALL_ROSTER, BREAK_M, BREAK_S, ID, PANEL, R1, R2, READ_AT, ROLES, ROLE_READS, WORSHIP_ROSTER } from "@/app/utils/__tests__/__fixtures__/availabilityWorld";

const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const OAUTH = "o".repeat(48);
const TOKEN_KEY = new TextEncoder().encode(OAUTH);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";
const ADMIN = { active: true, role: "admin", ministries: ["worship"], managesMinistries: [], ministryRoles: [] };
const tok = (id: string) => memberToken(TOKEN_KEY, AVAILABILITY_TOKEN_ROOT, id);

const saved: Record<string, string | undefined> = {};
beforeAll(() => {
  // The world's dates (Dec 12, 13, 19) are «upcoming» only as of its own day: pin the clock to it, or the
  // projection drops people as the real calendar passes them (main went red at 00:33 CDMX on 2026-12-13).
  // Only Date is faked, so timers and awaits run as usual.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(READ_AT));
  for (const k of ["APP_AUTH_SECRET", "APP_AUTH_DISABLED", "VERCEL_ENV", "MCP_OAUTH_SECRET", "AVAILABILITY_SWEEP_DISABLED"]) saved[k] = process.env[k];
  process.env.APP_AUTH_SECRET = SECRET;
  process.env.MCP_OAUTH_SECRET = OAUTH;
  delete process.env.APP_AUTH_DISABLED;
  delete process.env.VERCEL_ENV;
  delete process.env.AVAILABILITY_SWEEP_DISABLED;
});
afterAll(() => {
  vi.useRealTimers();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

function fakeSanity(query: string, params: Record<string, unknown>) {
  if (query.includes('"seated"')) return ROLE_READS[params.roleId as string] ?? { seated: null, meta: null };
  if (query.includes("_id in $ids")) return ALL_ROSTER.filter((m) => (params.ids as string[]).includes(m._id));
  if (query.includes("teamMembers")) return params.all ? ALL_ROSTER : WORSHIP_ROSTER;
  if (query.includes("$today")) return ROLES;
  throw new Error(`unexpected query: ${query.slice(0, 60)}`);
}

beforeEach(() => {
  loadAppGrant.mockReset().mockResolvedValue({
    ok: true,
    grant: { _id: GRANT_ID, _rev: "r1", sub: "m1", clientId: "backstage-ios", platform: "ios", origin: ORIGIN, revoked: false },
  });
  getMemberAccess.mockReset().mockResolvedValue(ADMIN);
  fetchMemberAccessFresh.mockReset().mockResolvedValue(ADMIN);
  readPanel.mockReset().mockResolvedValue(PANEL);
  applyFix.mockReset().mockResolvedValue({ ok: true, status: 200, body: { ok: true, recorded: true } });
  setKept.mockReset().mockResolvedValue({ ok: true, status: 200, body: { ok: true } });
  sweepAll.mockReset().mockImplementation(async (o: { mode: string }) => ({ ok: true, mode: o.mode, proposed: [], none: [], kept: [], gone: [], skipped: [], emailed: 0 }));
  sanityFetch.mockReset().mockImplementation(async (q: string, p: Record<string, unknown>) => fakeSanity(q, p));
  environment.value = "local";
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
const get = async (o: CallOpts = {}) => GET(new Request(`${ORIGIN}/api/app/v1/admin/availability`, { headers: o.headers ?? (await bearer()) }));

/** «Aplicar» on Anel's first option (a moved-up singer), echoed as the read gives it. */
const APPLY_BODY = () => ({
  key: { roleId: R1, date: "2026-12-12", person: tok(ID.anel) },
  rev: "role-rev-1",
  replacements: [{ rowId: "lead", to: tok(ID.beto) }, { rowId: "bgv", to: tok(ID.caro) }],
});
const KEEP_BODY = () => ({ key: { roleId: R1, date: "2026-12-12", person: tok(ID.anel) }, serviceKind: "saturday_role", published: true, kept: true, rev: "rec-rev-1" });
const apply = post(APPLY, "/api/app/v1/admin/availability/apply", APPLY_BODY);
const keep = post(KEEP, "/api/app/v1/admin/availability/keep", KEEP_BODY);
const sweep = post(SWEEP, "/api/app/v1/admin/availability/sweep", () => ({}));

const doors = [
  { name: "availability (GET)", call: get, tool: () => readPanel, keyed: true },
  { name: "availability/apply", call: apply, tool: () => applyFix, keyed: true },
  { name: "availability/keep", call: keep, tool: () => setKept, keyed: true },
  { name: "availability/sweep", call: sweep, tool: () => sweepAll, keyed: false },
] as const;

describe.each(doors)("$name", ({ call, tool, keyed }) => {
  it("401s without a token and 403s a member or a content-editor, before any read", async () => {
    expect((await call({ headers: { host: "localhost:3000" } })).status).toBe(401);
    getMemberAccess.mockResolvedValueOnce({ ...ADMIN, role: "member" });
    expect((await call()).status).toBe(403);
    getMemberAccess.mockResolvedValueOnce({ ...ADMIN, role: "content-editor" });
    expect((await call()).status).toBe(403);
    expect(fetchMemberAccessFresh).not.toHaveBeenCalled();
    expect(tool()).not.toHaveBeenCalled();
    expect(sanityFetch).not.toHaveBeenCalled();
  });

  it("re-reads access fresh: inactive 401, demoted 403, failed 503, and nothing runs", async () => {
    fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, active: false });
    expect((await call()).status).toBe(401);
    fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, role: "content-editor" });
    expect((await call()).status).toBe(403);
    fetchMemberAccessFresh.mockRejectedValueOnce(new Error("sanity down"));
    expect((await call()).status).toBe(503);
    expect(tool()).not.toHaveBeenCalled();
    expect(sanityFetch).not.toHaveBeenCalled();
  });

  it(keyed ? "503s without the token secret, before any data read" : "runs without the token secret (it names nobody)", async () => {
    const was = process.env.MCP_OAUTH_SECRET;
    delete process.env.MCP_OAUTH_SECRET;
    try {
      const res = await call();
      if (keyed) {
        expect(res.status).toBe(503);
        expect(await res.json()).toEqual({ error: "unavailable" });
        expect(tool()).not.toHaveBeenCalled();
        expect(sanityFetch).not.toHaveBeenCalled();
      } else {
        expect(res.status).toBe(200);
      }
    } finally {
      process.env.MCP_OAUTH_SECRET = was;
    }
  });

  it("lets a super-admin in too", async () => {
    getMemberAccess.mockResolvedValueOnce({ ...ADMIN, role: "super-admin" });
    fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, role: "super-admin" });
    expect((await call()).status).toBe(200);
    expect(tool()).toHaveBeenCalledTimes(1);
  });
});

describe("GET", () => {
  // The world's services are dated around its TODAY; the overview reads from the real clock, so pin it there
  // (the test began failing on 2026-12-13, once a fixture service fell into the past).
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date(READ_AT) }));
  afterEach(() => vi.useRealTimers());

  it("answers the projection; the roster scope follows the LIVE role", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const body = await res.json();
    expect(body.counts).toEqual({ toResolve: 2, kept: 1 });
    expect(body.open[1].note).toBe("Campamento"); // the by-id read, for a worship admin
    expect(sanityFetch.mock.calls.find((c) => String(c[0]).includes("teamMembers") && !String(c[0]).includes("$ids"))![1]).toEqual({ all: false });
    expect(sanityFetch.mock.calls.find((c) => String(c[0]).includes("$ids"))![1]).toEqual({ ids: [ID.left, ID.kids] });

    // The token says admin, the live read says super-admin: every ministry.
    sanityFetch.mockClear();
    fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, role: "super-admin" });
    const sa = await (await get()).json();
    expect(sanityFetch.mock.calls.find((c) => String(c[0]).includes("teamMembers"))![1]).toEqual({ all: true });
    expect(sanityFetch.mock.calls.some((c) => String(c[0]).includes("$ids"))).toBe(false);
    expect(sa.overview.people).toHaveLength(6);
  });

  it("503s each failure branch: the panel rejects, the panel cannot read, the overview fails, the by-id read fails", async () => {
    readPanel.mockRejectedValueOnce(new Error("boom"));
    expect((await get()).status).toBe(503);
    readPanel.mockResolvedValueOnce({ ok: false, reason: "sources" });
    const r = await get();
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: "unavailable", message: "No se pudieron leer los servicios o las reglas." });
    sanityFetch.mockImplementationOnce(async () => { throw new Error("roster down"); });
    expect((await get()).status).toBe(503);
    sanityFetch.mockImplementation(async (q: string, p: Record<string, unknown>) => {
      if (q.includes("$ids")) throw new Error("by-id down");
      return fakeSanity(q, p);
    });
    expect((await get()).status).toBe(503);
  });

  it("a blocked read is a 200 with the sentence (the phone shows the bare list)", async () => {
    readPanel.mockResolvedValueOnce({ ok: true, blocked: "engine", open: [], applied: [], kept: [] });
    const body = await (await get()).json();
    expect(body).toMatchObject({ blocked: "engine", blockedMessage: "El planificador no está en solver v3.", open: [], kept: [] });
  });
});

describe("apply", () => {
  it("A12: the writer receives exactly the panel option's member ids, the actor is the session member", async () => {
    const read = await (await get()).json();
    const anel = read.open[0];
    const res = await apply({ body: { key: anel.key, rev: anel.roleRev, replacements: anel.options[0].replacements } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, recorded: true });
    expect(applyFix).toHaveBeenCalledWith({
      roleId: R1, rev: "role-rev-1", memberId: ID.anel,
      replacements: [{ rowId: "lead", to: ID.beto }, { rowId: "bgv", to: ID.caro }],
      actor: "m1",
    });
  });

  it("A12: a fallback's sealed waiver opens to the exact break keys, for a seated person outside the roster", async () => {
    const read = await (await get()).json();
    const leo = read.open[1];
    const fb = leo.fallbacks[0];
    expect((await apply({ body: { key: leo.key, rev: leo.roleRev, replacements: fb.replacements, waive: fb.waive } })).status).toBe(200);
    expect(applyFix).toHaveBeenCalledWith({
      roleId: R1, rev: "role-rev-1", memberId: ID.left, replacements: [{ rowId: "coro", to: ID.caro }], waive: [BREAK_S, BREAK_M], actor: "m1",
    });
  });

  it("400s a body outside the schema, before any data read", async () => {
    const base = APPLY_BODY();
    const bad = [
      { ...base, extra: 1 },
      { ...base, key: { ...base.key, person: "not-a-token" } },
      { ...base, key: { ...base.key, date: "12/12/2026" } },
      { ...base, key: { ...base.key, memberId: ID.anel } },
      { ...base, replacements: [] },
      { ...base, replacements: Array.from({ length: 13 }, (_, i) => ({ rowId: `r${i}`, to: null })) },
      { ...base, replacements: [{ rowId: "lead", to: ID.beto }] },
      { ...base, waive: "" },
      { ...base, rev: "" },
      "{",
    ];
    for (const body of bad) expect((await apply({ body })).status).toBe(400);
    expect(sanityFetch).not.toHaveBeenCalled();
    expect(applyFix).not.toHaveBeenCalled();
  });

  it("409 changed: a token the roster and the seats cannot reverse (someone outside Alabanza, not seated)", async () => {
    const res = await apply({ body: { ...APPLY_BODY(), replacements: [{ rowId: "lead", to: tok(ID.kids) }] } });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ ok: false, code: "changed", message: "El servicio cambió; vuelve a revisar." });
    expect((await apply({ body: { ...APPLY_BODY(), key: { ...APPLY_BODY().key, person: tok("m-nobody") } } })).status).toBe(409);
    expect(applyFix).not.toHaveBeenCalled();
  });

  it("409 changed: a seal that does not open or names another role, revision or person", async () => {
    const leoBody = { key: { roleId: R1, date: "2026-12-12", person: tok(ID.left) }, rev: "role-rev-1", replacements: [{ rowId: "coro", to: tok(ID.caro) }] };
    const seal = (p: Partial<{ roleId: string; rev: string; person: string }>) =>
      sealWaive(TOKEN_KEY, { roleId: R1, rev: "role-rev-1", person: tok(ID.left), keys: [BREAK_S], ...p })!;
    for (const waive of [seal({ roleId: R2 }), seal({ rev: "role-rev-0" }), seal({ person: tok(ID.anel) }), "A".repeat(64), sealWaive(new TextEncoder().encode("x".repeat(48)), { roleId: R1, rev: "role-rev-1", person: tok(ID.left), keys: [BREAK_S] })!]) {
      const res = await apply({ body: { ...leoBody, waive } });
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe("changed");
    }
    expect(applyFix).not.toHaveBeenCalled();
    expect((await apply({ body: { ...leoBody, waive: seal({}) } })).status).toBe(200);
  });

  it("A4: its own reads failing answer 503 (not saved), before the writer", async () => {
    sanityFetch.mockImplementationOnce(async () => { throw new Error("down"); });
    expect((await apply()).status).toBe(503);
    expect(applyFix).not.toHaveBeenCalled();
  });

  it("maps every writer outcome to one answer", async () => {
    const cases: Array<[unknown, number, Record<string, unknown>]> = [
      [{ ok: true, status: 200, body: { ok: true, recorded: false } }, 200, { ok: true, recorded: false }],
      [{ ok: false, status: 409, body: { error: "no_conflict" } }, 409, { ok: false, code: "changed", message: "El servicio cambió; vuelve a revisar." }],
      [{ ok: false, status: 409, body: { error: "not_editable" } }, 409, { code: "changed" }],
      [{ ok: false, status: 409, body: { error: "stale_revision" } }, 409, { code: "changed" }],
      [{ ok: false, status: 409, body: { error: "refused", reason: "changed" } }, 409, { code: "changed" }],
      [{ ok: false, status: 409, body: { error: "conflict", conflict: true } }, 409, { code: "changed" }],
      [{ ok: false, status: 409, body: { error: "unjudgeable", reason: "engine" } }, 409, { ok: false, code: "unjudgeable", message: "No se pudo revisar: El planificador no está en solver v3." }],
      [{ ok: false, status: 400, body: { error: "seats" } }, 409, { code: "changed" }],
      [{ ok: false, status: 422, body: { error: "seat_clash", details: { seatClashes: [{ sentence: "Caro ya está en Bass." }, { sentence: "Y en BGV." }] } } }, 422, { ok: false, code: "clash", message: "Caro ya está en Bass. Y en BGV." }],
      [{ ok: false, status: 400, body: { error: "invalid_request" } }, 400, { ok: false, code: "refused", message: "No se pudo guardar. Intenta de nuevo." }],
      [{ ok: false, status: 500, body: { error: "server" } }, 500, { error: "unknown" }],
    ];
    for (const [outcome, status, body] of cases) {
      applyFix.mockResolvedValueOnce(outcome);
      const res = await apply();
      expect(res.status).toBe(status);
      expect(await res.json()).toMatchObject(body);
    }
  });

  it("a throw from the writer is 500 unknown: the write may have landed", async () => {
    applyFix.mockRejectedValueOnce(new Error("socket hang up"));
    const res = await apply();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "unknown" });
  });
});

describe("keep", () => {
  it("passes the record revision and the ROLE's publish state, the session member as actor", async () => {
    const read = await (await get()).json();
    const kept = read.kept[0];
    // The phone saw a draft; the role is published now: not a stale keep.
    const res = await keep({ body: { key: kept.key, serviceKind: kept.serviceKind, published: false, kept: false, rev: kept.recordRev } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(setKept).toHaveBeenCalledWith({
      roleId: R2, memberId: ID.dani, date: "2026-12-13", serviceKind: "sunday_role", published: true, kept: false, actor: "m1", rev: "rec-rev-2",
    });
  });

  it("sends no rev when the open conflict has no record yet", async () => {
    const body = { ...KEEP_BODY(), key: { roleId: R1, date: "2026-12-12", person: tok(ID.left) } } as Record<string, unknown>;
    delete body.rev;
    expect((await keep({ body })).status).toBe(200);
    expect(setKept.mock.calls[0][0]).not.toHaveProperty("rev");
    expect(setKept.mock.calls[0][0]).toMatchObject({ memberId: ID.left });
  });

  it("409 changed when the role no longer matches: missing, another day, another type, the person not on it", async () => {
    const variants = [
      { ...KEEP_BODY(), key: { ...KEEP_BODY().key, roleId: "role-gone" } },
      { ...KEEP_BODY(), key: { ...KEEP_BODY().key, date: "2026-12-19" } },
      { ...KEEP_BODY(), serviceKind: "sunday_role" },
      { ...KEEP_BODY(), key: { ...KEEP_BODY().key, person: tok(ID.eva) } },
    ];
    for (const body of variants) {
      const res = await keep({ body });
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe("changed");
    }
    expect(setKept).not.toHaveBeenCalled();
  });

  it("400s a body outside the schema", async () => {
    for (const body of [{ ...KEEP_BODY(), x: 1 }, { ...KEEP_BODY(), serviceKind: "kids" }, { ...KEEP_BODY(), kept: "yes" }, { ...KEEP_BODY(), rev: "" }]) {
      expect((await keep({ body })).status).toBe(400);
    }
    expect(setKept).not.toHaveBeenCalled();
  });

  it("maps the writer's outcomes; a throw is unknown", async () => {
    setKept.mockResolvedValueOnce({ ok: false, status: 409, body: { error: "unjudgeable", reason: "no_token" } });
    expect(await (await keep()).json()).toEqual({ ok: false, code: "unjudgeable", message: "No se pudo revisar: El servidor no puede leer los registros privados." });
    for (const error of ["no_record", "stale_revision", "not_kept"]) {
      setKept.mockResolvedValueOnce({ ok: false, status: 409, body: { error } });
      expect(await (await keep()).json()).toMatchObject({ code: "changed" });
    }
    setKept.mockRejectedValueOnce(new Error("down"));
    const res = await keep();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "unknown" });
  });
});

describe("sweep", () => {
  it("acts only on Production with the kill switch off; dry anywhere else", async () => {
    expect(await (await sweep()).json()).toEqual({ ok: true, mode: "dry", message: "Revisado. Fuera de producción no se guarda ni se envía correo." });
    environment.value = "production";
    expect(await (await sweep()).json()).toEqual({ ok: true, mode: "act", message: "Revisado." });
    process.env.AVAILABILITY_SWEEP_DISABLED = "1";
    try {
      expect((await (await sweep()).json()).mode).toBe("dry");
    } finally {
      delete process.env.AVAILABILITY_SWEEP_DISABLED;
    }
    expect(sweepAll.mock.calls.map((c) => c[0].mode)).toEqual(["dry", "act", "dry"]);
    expect(sweepAll.mock.calls[0][0].trigger).toBe("manual");
  });

  it("its 50 s window starts before the fresh access read", async () => {
    let freshAt = 0;
    fetchMemberAccessFresh.mockImplementationOnce(async () => {
      // The clock is pinned: move it, so «before the fresh read» and «after it» are different instants.
      vi.setSystemTime(Date.now() + 1000);
      freshAt = Date.now();
      return ADMIN;
    });
    const before = Date.now();
    await sweep();
    const deadline = sweepAll.mock.calls[0][0].deadlineMs as number;
    expect(deadline).toBeGreaterThanOrEqual(before + SWEEP_WINDOW_MS);
    expect(deadline).toBeLessThanOrEqual(freshAt + SWEEP_WINDOW_MS);
  });

  it("503 with the web's sentence when it cannot judge; 500 on a throw", async () => {
    sweepAll.mockResolvedValueOnce({ ok: false, mode: "dry", reason: "incoherent", proposed: [], none: [], kept: [], gone: [], skipped: [], emailed: 0 });
    const r = await sweep();
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ ok: false, mode: "dry", message: "No se pudo revisar: Algún mes tiene servicios duplicados o incompletos; revísalo en Servicios." });
    sweepAll.mockRejectedValueOnce(new Error("down"));
    const t = await sweep();
    expect(t.status).toBe(500);
    expect(await t.json()).toEqual({ ok: false, mode: "dry", message: "No se pudo revisar. Intenta de nuevo." });
  });
});
