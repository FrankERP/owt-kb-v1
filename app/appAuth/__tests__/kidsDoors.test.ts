// app/appAuth/__tests__/kidsDoors.test.ts — the native app's Oasis Kids doors (ADR-0091 K, spec
// `docs/superpowers/specs/2026-12-10-native-kids-design.md`). The reads, the writers and the fresh access read are
// injected (their own tests own them); here: each door's guard order (fresh access before the body, 401/403), that no
// member id crosses, the stale check (equal / changed / none / duplicate) before any write, token reversal, the D4d
// re-apply, refusals before any write, the writers' refusals in the phone's words, and the contract golden.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() } }));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() }, writeClient: {} }));
vi.mock("@/app/utils/memberAccess", () => ({ getMemberAccess: vi.fn(), fetchMemberAccessFresh: vi.fn() }));

import { memberToken } from "@/app/mcp/monthProposals/memberTokens";
import {
  KIDS_TOKEN_ROOT,
  generateKids,
  getKids,
  getKidsPlanner,
  historyFrom,
  parseGenerate,
  type KidsReadDeps,
  type MemberSundayRow,
  type PlannerRows,
} from "@/app/utils/appKidsRead";
import {
  BUSY_WORDS,
  CHANGED_WORDS,
  KIDS_WORDS,
  cleanNotes,
  createPair,
  editPair,
  saveAbsences,
  saveSunday,
  type KidsDoorDeps,
} from "@/app/utils/appKidsDoor";
import { KIDS_ERROR } from "@/app/utils/kidsCommit";
import type { KidsMonthProposal } from "@/app/utils/kidsMonthPlan";
import type { MemberAccess } from "@/app/utils/memberAccess";

const KEY = new TextEncoder().encode("k".repeat(40));
const tok = (id: string) => memberToken(KEY, KIDS_TOKEN_ROOT, id);

const MANAGER: MemberAccess = { active: true, role: "member", ministries: ["kids"], managesMinistries: ["kids"], ministryRoles: [] };
const MEMBER: MemberAccess = { ...MANAGER, managesMinistries: [] };
const session = (access: MemberAccess = MANAGER) => ({ sanityId: "m-me", access });

const ROSTER = ["m-anel", "m-luis", "m-vero", "m-me"];

function readDeps(over: Partial<KidsReadDeps> = {}): KidsReadDeps {
  return {
    today: () => "2026-12-10",
    tokenKey: () => KEY,
    memberSundays: vi.fn(async () => []),
    memberWindow: vi.fn(async () => []),
    month: vi.fn(async () => []),
    plannerRows: vi.fn(async () => ({ pairs: [], people: [], history: [] })),
    propose: vi.fn(),
    kidsMemberIds: vi.fn(async () => ROSTER),
    ...over,
  };
}

function doorDeps(over: Partial<KidsDoorDeps> = {}): KidsDoorDeps {
  return {
    freshAccess: vi.fn(async () => MANAGER),
    tokenKey: () => KEY,
    kidsMemberIds: vi.fn(async () => ROSTER),
    readSunday: vi.fn(async () => []),
    save: vi.fn(async (raw: unknown) => {
      const r = raw as { date: string; seats: Record<string, string>; published?: boolean };
      return { ok: true as const, status: 200 as const, body: {}, effects: { date: r.date, seats: r.seats, ...(r.published !== undefined ? { published: r.published } : {}) } };
    }) as unknown as KidsDoorDeps["save"],
    create: vi.fn(async () => ({ ok: true as const, status: 201 as const, body: { _id: "p-new", members: [{ _ref: "m-anel" }] }, effects: { id: "p-new" } })) as unknown as KidsDoorDeps["create"],
    patch: vi.fn(async (id: string) => ({ ok: true as const, status: 200 as const, body: { _id: id, members: [{ _ref: "m-anel" }] }, effects: { id } })) as unknown as KidsDoorDeps["patch"],
    readAvailability: vi.fn(async () => ({ _id: "m-anel", _rev: "r1", unavailableDates: ["2026-12-13"], unavailabilityNotes: [{ date: "2026-12-13", note: "viaje" }] })),
    setAvailability: vi.fn(async (_id: string, raw: unknown) => {
      const r = raw as { unavailableDates: string[]; unavailabilityNotes: unknown[] };
      return { ok: true as const, status: 200 as const, body: {}, effects: { rev: "r2", unavailableDates: r.unavailableDates, unavailabilityNotes: r.unavailabilityNotes as { date: string; note: string }[] } };
    }) as unknown as KidsDoorDeps["setAvailability"],
    ...over,
  };
}

const json = (body: unknown) => new Request("https://x.test/", { method: "POST", body: JSON.stringify(body) });
const read = async (res: Response) => ({ status: res.status, body: await res.json() });
const noMemberId = (body: unknown) => expect(JSON.stringify(body)).not.toMatch(/"m-(anel|luis|vane|me|gone)"/);

// ── D1 ───────────────────────────────────────────────────────────────────────

const MEMBER_ROWS: MemberSundayRow[] = [
  {
    date: "2026-12-13",
    published: true,
    ensenanza: { _id: "p1", name: "Anel y Luis", memberIds: ["m-anel", "m-luis"] },
    chiquitos: { _id: "p2", name: "Vero y Yo", memberIds: ["m-vero", "m-me"] },
    medianos: null,
  },
  { date: "nope" },
];

describe("D1 the member read", () => {
  it("marks the viewer's seats, drops a malformed date, sends no id, and says canPlan from live access", async () => {
    const deps = readDeps({ memberSundays: vi.fn(async () => MEMBER_ROWS) });
    const { status, body } = await read(await getKids(session(MEMBER), deps));
    expect(status).toBe(200);
    expect(body.canPlan).toBe(false);
    expect(body.sundays).toHaveLength(1);
    expect(body.sundays[0].mine).toEqual(["RG Chiquitos"]);
    expect(body.sundays[0].seats.map((s: { pair: string | null }) => s.pair)).toEqual(["Anel y Luis", "Vero y Yo", null, null]);
    noMemberId(body);
    expect(JSON.stringify(body)).not.toContain("p1");
    expect((await read(await getKids(session(MANAGER), deps))).body.canPlan).toBe(true);
  });

  it("503s on a failed read", async () => {
    const deps = readDeps({ memberSundays: vi.fn(async () => { throw new Error("x"); }) });
    expect((await getKids(session(), deps)).status).toBe(503);
  });

  it("N-C1: a Calendario window reads every published Sunday in it, never the next-8 read", async () => {
    const deps = readDeps({ memberWindow: vi.fn(async () => MEMBER_ROWS) });
    const { status, body } = await read(await getKids(session(MEMBER), deps, { from: "2026-12-01", to: "2027-02-28" }));
    expect(status).toBe(200);
    expect(deps.memberWindow).toHaveBeenCalledWith("2026-12-01", "2027-02-28");
    expect(deps.memberSundays).not.toHaveBeenCalled();
    expect(body.sundays[0].mine).toEqual(["RG Chiquitos"]);
    noMemberId(body);
  });
});

// ── D2 ───────────────────────────────────────────────────────────────────────

const ROWS: PlannerRows = {
  pairs: [
    { id: "aB2", name: "Vero y Anel", room: "chiquitos", active: true, memberIds: ["m-vero", "m-anel"] },
    { id: "Ab1", name: "Luis y Ex", room: "medianos", active: false, memberIds: ["m-luis", "m-gone"] },
  ],
  people: [
    { _id: "m-anel", member_name: "Anel Peralta", alias: "Anita", unavailableDates: ["2026-12-20", "bad", "2026-12-20"] },
    { _id: "m-luis", member_name: "Luis", alias: null, unavailableDates: [] },
    { _id: "m-vero", member_name: "Vero", alias: " ", unavailableDates: null },
  ],
  history: [
    { date: "2026-11-01", chiquitos: "aB2" },
    { date: "2026-09-06", ensenanza: "Ab1" },
  ],
};

describe("D2 the planner read", () => {
  it("validates the month and reads the page's 3-month history window", async () => {
    expect((await getKidsPlanner(session(), new URL("https://x.test/?month=2026-13"), readDeps())).status).toBe(400);
    expect(historyFrom("2027-02")).toBe("2026-11-01");
    const deps = readDeps({ plannerRows: vi.fn(async () => ROWS) });
    await getKidsPlanner(session(), new URL("https://x.test/?month=2026-12"), deps);
    expect(deps.plannerRows).toHaveBeenCalledWith("2026-09-01", "2026-12-01");
  });

  it("sends tokens (null for an ex-member's slot), localeCompare ranks, days without notes, history ascending", async () => {
    const deps = readDeps({
      plannerRows: vi.fn(async () => ROWS),
      month: vi.fn(async () => [
        { date: "2026-12-13", published: true, seats: { chiquitos: "aB2" } },
        { date: "2026-12-14", published: false, seats: {} },
      ]),
    });
    const { status, body } = await read(await getKidsPlanner(session(), new URL("https://x.test/?month=2026-12"), deps));
    expect(status).toBe(200);
    expect(body.sundays).toEqual(["2026-12-06", "2026-12-13", "2026-12-20", "2026-12-27"]);
    expect(body.saved).toEqual([{ date: "2026-12-13", published: true, seats: { chiquitos: "aB2" } }]);
    expect(body.history.map((h: { date: string }) => h.date)).toEqual(["2026-09-06", "2026-11-01"]);
    const byId = Object.fromEntries(body.pairs.map((p: { id: string }) => [p.id, p]));
    expect(byId.aB2.members).toEqual([tok("m-vero"), tok("m-anel")]);
    expect(byId.Ab1.members).toEqual([tok("m-luis"), null]);
    expect(byId.Ab1.active).toBe(false);
    expect([byId.Ab1.order, byId.aB2.order]).toEqual([["Ab1", "aB2"].sort((a, b) => a.localeCompare(b)).indexOf("Ab1"), ["Ab1", "aB2"].sort((a, b) => a.localeCompare(b)).indexOf("aB2")]);
    expect(body.people).toEqual([
      { token: tok("m-anel"), name: "Anita", away: ["2026-12-20"] },
      { token: tok("m-luis"), name: "Luis", away: [] },
      { token: tok("m-vero"), name: "Vero", away: [] },
    ]);
    noMemberId(body);
    expect(JSON.stringify(body)).not.toContain("note");
  });

  it("503s without the token key or on a failed read", async () => {
    expect((await getKidsPlanner(session(), new URL("https://x.test/?month=2026-12"), readDeps({ tokenKey: () => null }))).status).toBe(503);
    const failing = readDeps({ plannerRows: vi.fn(async () => { throw new Error("x"); }) });
    expect((await getKidsPlanner(session(), new URL("https://x.test/?month=2026-12"), failing)).status).toBe(503);
  });
});

// ── D3 ───────────────────────────────────────────────────────────────────────

const PLAN: KidsMonthProposal = {
  proposal: [{ date: "2026-12-06", seats: { ensenanza: "aB2", chiquitos: "Ab1" } }],
  warnings: [
    { date: "2026-12-06", seat: "ensenanza", pairId: "aB2", memberId: "m-anel", kind: "worship-overlap" },
    { date: "2026-12-06", seat: "chiquitos", pairId: "Ab1", memberId: "m-gone", kind: "worship-overlap" },
  ],
  diagnostics: [{ date: "2026-12-06", seat: "grandes", kind: "unfillable", reason: "Sin parejas" }],
  seed: 3,
  fingerprint: "2026-12-06:chiquitos=Ab1,ensenanza=aB2",
  exhausted: false,
};

describe("D3 the proposal", () => {
  it("reads the body like the web route, with the MCP's bounds", () => {
    expect(parseGenerate({ month: "2026-12" })).toEqual({ month: "2026-12", seed: 0, exclude: new Set() });
    expect(parseGenerate({ month: "2026-12", seed: null })).toBeNull();
    expect(parseGenerate({ month: "2026-12", seed: -1 })).toBeNull();
    expect(parseGenerate({ month: "2026-12", exclude: Array(51).fill("x") })).toBeNull();
    expect(parseGenerate({ month: "2026-12", exclude: ["x".repeat(4001)] })).toBeNull();
    expect(parseGenerate({ month: "12-2026" })).toBeNull();
  });

  it("answers the proposal with tokens, and null for an id off the Kids roster (A8)", async () => {
    const deps = readDeps({ propose: vi.fn(async () => PLAN) });
    const { status, body } = await read(await generateKids(session(), json({ month: "2026-12", seed: 3, exclude: ["f"] }), deps));
    expect(status).toBe(200);
    expect(deps.propose).toHaveBeenCalledWith("2026-12", 3, new Set(["f"]));
    expect(body.warnings).toEqual([
      { date: "2026-12-06", seat: "ensenanza", pairId: "aB2", member: tok("m-anel") },
      { date: "2026-12-06", seat: "chiquitos", pairId: "Ab1", member: null },
    ]);
    expect(body.unfillable).toEqual([{ date: "2026-12-06", seat: "grandes" }]);
    noMemberId(body);
  });
});

// ── D4: the gate ─────────────────────────────────────────────────────────────

describe("D4 the fresh access gate", () => {
  const calls: [string, (d: KidsDoorDeps) => Promise<Response>][] = [
    ["sunday", (d) => saveSunday(session(), "2026-12-13", json({ seats: {}, seen: null }), d)],
    ["create", (d) => createPair(session(), json({ name: "X", room: "chiquitos", members: [tok("m-anel"), tok("m-luis")] }), d)],
    ["edit", (d) => editPair(session(), "aB2", json({ name: "X" }), d)],
    ["absences", (d) => saveAbsences(session(), tok("m-anel"), json({ changes: [{ date: "2026-12-20", away: true }] }), d)],
  ];
  it.each(calls)("%s: 401 when inactive, 403 when no longer a Kids manager, no writer called", async (_name, call) => {
    for (const [access, status] of [[{ ...MANAGER, active: false }, 401], [MEMBER, 403]] as const) {
      const deps = doorDeps({ freshAccess: vi.fn(async () => access) });
      expect((await call(deps)).status).toBe(status);
      expect(deps.save).not.toHaveBeenCalled();
      expect(deps.create).not.toHaveBeenCalled();
      expect(deps.patch).not.toHaveBeenCalled();
      expect(deps.setAvailability).not.toHaveBeenCalled();
    }
  });
});

// ── D4a ──────────────────────────────────────────────────────────────────────

describe("D4a one Sunday", () => {
  it("refuses a non-Sunday and a malformed body before any read", async () => {
    const deps = doorDeps();
    expect((await saveSunday(session(), "2026-12-14", json({ seats: {}, seen: null }), deps)).status).toBe(400);
    expect((await saveSunday(session(), "2026-02-30", json({ seats: {}, seen: null }), deps)).status).toBe(400);
    expect((await saveSunday(session(), "2026-12-13", json({ seats: { sala: "p" }, seen: null }), deps)).status).toBe(400);
    expect((await saveSunday(session(), "2026-12-13", json({ seats: {} }), deps)).status).toBe(400);
    expect((await saveSunday(session(), "2026-12-13", json({ seats: { grandes: "drafts.p" }, seen: null }), deps)).status).toBe(400);
    expect(deps.readSunday).not.toHaveBeenCalled();
    expect(deps.save).not.toHaveBeenCalled();
  });

  it("writes when the Sunday is what the phone saw (none, or equal), clearing null seats", async () => {
    const deps = doorDeps();
    const fresh = await read(await saveSunday(session(), "2026-12-13", json({ seats: { chiquitos: "aB2", grandes: null }, seen: null }), deps));
    expect(fresh).toEqual({ status: 200, body: { ok: true, saved: { seats: { chiquitos: "aB2" }, published: false } } });
    expect(deps.save).toHaveBeenCalledWith({ date: "2026-12-13", seats: { chiquitos: "aB2" } });

    const stored = doorDeps({ readSunday: vi.fn(async () => [{ date: "2026-12-13", published: true, seats: { chiquitos: "aB2" } }]) });
    const res = await read(await saveSunday(session(), "2026-12-13", json({ seats: { chiquitos: "Ab1" }, seen: { seats: { chiquitos: "aB2", medianos: null }, published: true } }), stored));
    expect(res.body.saved).toEqual({ seats: { chiquitos: "Ab1" }, published: true });
    const pub = await read(await saveSunday(session(), "2026-12-13", json({ seats: { chiquitos: "aB2" }, published: false, seen: { seats: { chiquitos: "aB2" }, published: true } }), stored));
    expect(pub.body.saved.published).toBe(false);
    expect(stored.save).toHaveBeenLastCalledWith({ date: "2026-12-13", seats: { chiquitos: "aB2" }, published: false });
  });

  it("409 changed with the fresh state when the Sunday moved, and duplicate with two rows; never writes", async () => {
    const moved = doorDeps({ readSunday: vi.fn(async () => [{ date: "2026-12-13", published: false, seats: { chiquitos: "Ab1" } }]) });
    for (const seen of [null, { seats: { chiquitos: "aB2" }, published: false }, { seats: { chiquitos: "Ab1" }, published: true }]) {
      const res = await read(await saveSunday(session(), "2026-12-13", json({ seats: {}, seen }), moved));
      expect(res).toEqual({ status: 409, body: { ok: false, error: "changed", message: CHANGED_WORDS, current: { seats: { chiquitos: "Ab1" }, published: false } } });
    }
    const gone = doorDeps();
    expect((await saveSunday(session(), "2026-12-13", json({ seats: {}, seen: { seats: {}, published: false } }), gone)).status).toBe(409);
    const dup = doorDeps({ readSunday: vi.fn(async () => [{ date: "2026-12-13", published: false, seats: {} }, { date: "2026-12-13", published: false, seats: {} }]) });
    expect((await read(await saveSunday(session(), "2026-12-13", json({ seats: {}, seen: null }), dup))).body.error).toBe("duplicate");
    expect(moved.save).not.toHaveBeenCalled();
    expect(gone.save).not.toHaveBeenCalled();
    expect(dup.save).not.toHaveBeenCalled();
  });

  it("translates the writer's refusals into the phone's words, and a throw into 503 unknown", async () => {
    const refusing = doorDeps({ save: vi.fn(async () => ({ ok: false, status: 400, body: { error: KIDS_ERROR.wrongRoom } })) as unknown as KidsDoorDeps["save"] });
    expect(await read(await saveSunday(session(), "2026-12-13", json({ seats: { grandes: "aB2" }, seen: null }), refusing))).toEqual({
      status: 400,
      body: { ok: false, error: "invalid", message: KIDS_WORDS[KIDS_ERROR.wrongRoom] },
    });
    const throwing = doorDeps({ save: vi.fn(async () => { throw new Error("x"); }) as unknown as KidsDoorDeps["save"] });
    expect(await read(await saveSunday(session(), "2026-12-13", json({ seats: {}, seen: null }), throwing))).toEqual({ status: 503, body: { ok: false, error: "unknown" } });
  });
});

// ── D4b / D4c ────────────────────────────────────────────────────────────────

describe("D4b/D4c pairs", () => {
  it("creates with reversed tokens and answers only the id", async () => {
    const deps = doorDeps();
    const res = await read(await createPair(session(), json({ name: "Anel y Luis", room: "chiquitos", members: [tok("m-anel"), tok("m-luis")] }), deps));
    expect(res).toEqual({ status: 201, body: { ok: true, id: "p-new" } });
    expect(deps.create).toHaveBeenCalledWith({ name: "Anel y Luis", room: "chiquitos", memberIds: ["m-anel", "m-luis"] });
  });

  it("refuses an unknown, a repeated or an off-roster token before the writer", async () => {
    for (const members of [[tok("m-anel"), tok("m-anel")], [tok("m-anel"), "nope"], [tok("m-anel"), tok("m-gone")], [tok("m-anel")]]) {
      const deps = doorDeps();
      expect((await read(await createPair(session(), json({ name: "X", room: "chiquitos", members }), deps))).body.error).toBe("bad_member");
      expect(deps.create).not.toHaveBeenCalled();
    }
    const deps = doorDeps();
    expect((await createPair(session(), json({ name: "X", room: "sala", members: [] }), deps)).status).toBe(400);
    expect((await createPair(session(), json({ name: "X", room: "chiquitos", members: [], extra: 1 }), deps)).status).toBe(400);
  });

  it("edits only the fields sent, answers no document, and refuses a dotted id", async () => {
    const deps = doorDeps();
    expect(await read(await editPair(session(), "aB2", json({ room: "grandes", active: false }), deps))).toEqual({ status: 200, body: { ok: true } });
    expect(deps.patch).toHaveBeenCalledWith("aB2", { room: "grandes", active: false });
    await editPair(session(), "aB2", json({ members: [tok("m-vero"), tok("m-me")] }), deps);
    expect(deps.patch).toHaveBeenLastCalledWith("aB2", { memberIds: ["m-vero", "m-me"] });
    expect((await editPair(session(), "drafts.aB2", json({ name: "X" }), deps)).status).toBe(404);
    expect((await editPair(session(), "aB2", json({}), deps)).status).toBe(400);
    const gone = doorDeps({ patch: vi.fn(async () => ({ ok: false, status: 404, body: { error: KIDS_ERROR.notAPair } })) as unknown as KidsDoorDeps["patch"] });
    expect(await read(await editPair(session(), "zz", json({ name: "X" }), gone))).toEqual({ status: 404, body: { ok: false, error: "gone", message: KIDS_WORDS[KIDS_ERROR.notAPair] } });
  });
});

// ── D4d ──────────────────────────────────────────────────────────────────────

describe("D4d a volunteer's absences", () => {
  it("applies changes on a fresh read, keeps kept dates' notes, and passes the read's revision", async () => {
    const deps = doorDeps();
    const res = await read(await saveAbsences(session(), tok("m-anel"), json({ changes: [{ date: "2026-12-20", away: true }, { date: "2026-12-27", away: false }] }), deps));
    expect(res).toEqual({ status: 200, body: { ok: true, away: ["2026-12-13", "2026-12-20"] } });
    expect(deps.setAvailability).toHaveBeenCalledWith("m-anel", {
      _rev: "r1",
      unavailableDates: ["2026-12-13", "2026-12-20"],
      unavailabilityNotes: [{ date: "2026-12-13", note: "viaje" }],
    });
  });

  it("writes nothing when nothing changes (a repeat)", async () => {
    const deps = doorDeps();
    expect((await read(await saveAbsences(session(), tok("m-anel"), json({ changes: [{ date: "2026-12-13", away: true }] }), deps))).body).toEqual({ ok: true, away: ["2026-12-13"] });
    expect(deps.setAvailability).not.toHaveBeenCalled();
  });

  it("re-applies once on a lost race, then answers busy", async () => {
    const conflict = { ok: false, status: 409, body: { error: KIDS_ERROR.staleRevision, _rev: "r9", unavailableDates: ["2026-12-06"], unavailabilityNotes: [] } };
    const once = doorDeps({
      setAvailability: vi.fn()
        .mockResolvedValueOnce(conflict)
        .mockImplementationOnce(async (_id: string, raw: { unavailableDates: string[] }) => ({ ok: true, status: 200, body: {}, effects: { rev: "r10", unavailableDates: raw.unavailableDates, unavailabilityNotes: [] } })) as unknown as KidsDoorDeps["setAvailability"],
    });
    const res = await read(await saveAbsences(session(), tok("m-anel"), json({ changes: [{ date: "2026-12-20", away: true }] }), once));
    expect(res.body.away).toEqual(["2026-12-06", "2026-12-20"]);
    expect((once.setAvailability as ReturnType<typeof vi.fn>).mock.calls[1][1]._rev).toBe("r9");
    const twice = doorDeps({ setAvailability: vi.fn(async () => conflict) as unknown as KidsDoorDeps["setAvailability"] });
    expect(await read(await saveAbsences(session(), tok("m-anel"), json({ changes: [{ date: "2026-12-20", away: true }] }), twice))).toEqual({
      status: 409,
      body: { ok: false, error: "busy", message: BUSY_WORDS },
    });
  });

  it("refuses an unknown token, a bad change, and drops malformed stored notes (A3)", async () => {
    const deps = doorDeps();
    expect((await saveAbsences(session(), tok("m-gone"), json({ changes: [{ date: "2026-12-20", away: true }] }), deps)).status).toBe(404);
    expect((await saveAbsences(session(), tok("m-anel"), json({ changes: [{ date: "2026-02-30", away: true }] }), deps)).status).toBe(400);
    expect((await saveAbsences(session(), tok("m-anel"), json({ changes: [] }), deps)).status).toBe(400);
    expect(deps.setAvailability).not.toHaveBeenCalled();
    expect(cleanNotes([null, 3, { date: 1 }, { date: "2026-12-13", note: "x" }])).toEqual([{ date: "2026-12-13", note: "x" }]);
  });
});

// ── The contract (D7) ────────────────────────────────────────────────────────
// `native/contract/kids-bodies.json`, built from the doors' real answers (regenerate after a deliberate change with
// `UPDATE_KIDS_CONTRACT=1 npx vitest run app/appAuth/__tests__/kidsDoors.test.ts`). Tokens are made with a fixed
// test key, so the golden is stable.

describe("contract fixture", () => {
  it("matches native/contract/kids-bodies.json", async () => {
    const { readFileSync, writeFileSync } = await import("node:fs");
    const path = await import("node:path");
    const FIXTURE = path.resolve(__dirname, "../../../native/contract/kids-bodies.json");
    const body = async (res: Response | Promise<Response>) => (await res).json();

    const member = await body(getKids(session(MANAGER), readDeps({ memberSundays: vi.fn(async () => MEMBER_ROWS) })));
    const planner = await body(
      getKidsPlanner(
        session(),
        new URL("https://x.test/?month=2026-12"),
        readDeps({
          plannerRows: vi.fn(async () => ROWS),
          month: vi.fn(async () => [{ date: "2026-12-13", published: true, seats: { chiquitos: "aB2", ensenanza: "Ab1" } }]),
        }),
      ),
    );
    const proposal = await body(generateKids(session(), json({ month: "2026-12" }), readDeps({ propose: vi.fn(async () => PLAN) })));
    const exhausted = await body(
      generateKids(session(), json({ month: "2026-12", seed: 13, exclude: ["f"] }), readDeps({ propose: vi.fn(async () => ({ proposal: [], warnings: [], diagnostics: [], seed: 25, fingerprint: null, exhausted: true })) })),
    );
    const saved = await body(saveSunday(session(), "2026-12-13", json({ seats: { chiquitos: "aB2" }, published: true, seen: null }), doorDeps()));
    const changed = await body(saveSunday(session(), "2026-12-13", json({ seats: {}, seen: null }), doorDeps({ readSunday: vi.fn(async () => [{ date: "2026-12-13", published: true, seats: { grandes: "c5" } }]) })));
    const refused = await body(saveSunday(session(), "2026-12-13", json({ seats: { grandes: "aB2" }, seen: null }), doorDeps({ save: vi.fn(async () => ({ ok: false, status: 400, body: { error: KIDS_ERROR.pairRetired } })) as unknown as KidsDoorDeps["save"] })));
    const notSunday = await body(saveSunday(session(), "2026-12-14", json({ seats: {}, seen: null }), doorDeps()));
    const created = await body(createPair(session(), json({ name: "Anel y Luis", room: "chiquitos", members: [tok("m-anel"), tok("m-luis")] }), doorDeps()));
    const badMember = await body(createPair(session(), json({ name: "X", room: "chiquitos", members: [tok("m-anel"), tok("m-anel")] }), doorDeps()));
    const edited = await body(editPair(session(), "aB2", json({ active: false }), doorDeps()));
    const absences = await body(saveAbsences(session(), tok("m-anel"), json({ changes: [{ date: "2026-12-20", away: true }] }), doorDeps()));
    const busy = await body(saveAbsences(session(), tok("m-anel"), json({ changes: [{ date: "2026-12-20", away: true }] }), doorDeps({ setAvailability: vi.fn(async () => ({ ok: false, status: 409, body: { error: KIDS_ERROR.staleRevision, _rev: "r9", unavailableDates: [], unavailabilityNotes: [] } })) as unknown as KidsDoorDeps["setAvailability"] })));
    const unknown = await body(createPair(session(), json({ name: "X", room: "chiquitos", members: [tok("m-anel"), tok("m-luis")] }), doorDeps({ create: vi.fn(async () => { throw new Error("x"); }) as unknown as KidsDoorDeps["create"] })));

    const contract = {
      _about:
        "K spec D7. GET /api/app/v1/kids, GET …/kids/planner, POST …/kids/generate, PUT …/kids/sundays/{date}, POST …/kids/pairs, PATCH …/kids/pairs/{id}, POST …/kids/people/{token}/availability. Built by app/appAuth/__tests__/kidsDoors.test.ts from the real door functions with a fixed test key. Regenerate with UPDATE_KIDS_CONTRACT=1.",
      tokens: { anel: tok("m-anel"), luis: tok("m-luis"), vane: tok("m-vero") },
      member,
      planner,
      proposal,
      exhausted,
      saved,
      changed,
      refused,
      notSunday,
      created,
      badMember,
      edited,
      absences,
      busy,
      unknown,
    };
    const built = `${JSON.stringify(contract, null, 2)}\n`;
    if (process.env.UPDATE_KIDS_CONTRACT === "1") writeFileSync(FIXTURE, built);
    expect(readFileSync(FIXTURE, "utf8")).toBe(built);
  });
});
