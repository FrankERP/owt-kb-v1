// app/appAuth/__tests__/jovenesPlannerDoors.test.ts — the native app's «Planear Jóvenes» doors (ADR-0091 J2a, spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-planner-design.md`). The reader, the people read, the writers
// and the senders are mocked (their own tests own them); here: guard order, the mode of each read, who receives
// marked days (an admin only, D1), that no member id or dotted id crosses, the door's form → the web's body (D4),
// the reverser over roster ∪ stored people, 409 before anything else (A1), D5's answer table, and notices in
// `after()` only on success.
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
const operationalFetch = vi.hoisted(() => vi.fn());
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: (...a: unknown[]) => operationalFetch(...a) } }));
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
const readJovenesPeople = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/jovenesPeople", () => ({ readJovenesPeople: (...a: unknown[]) => readJovenesPeople(...a) }));

const writers = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), remove: vi.fn(), program: vi.fn() }));
vi.mock("@/app/utils/ministryEventCommit", async (orig) => ({
  ...(await orig<typeof import("@/app/utils/ministryEventCommit")>()),
  createMinistryEvent: (...a: unknown[]) => writers.create(...a),
  updateMinistryEvent: (...a: unknown[]) => writers.update(...a),
  deleteMinistryEvent: (...a: unknown[]) => writers.remove(...a),
  updateMinistryEventProgram: (...a: unknown[]) => writers.program(...a),
}));
const sendMinistryEventNotices = vi.hoisted(() => vi.fn());
const sendClassNotices = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/ministryEventNotify", () => ({
  sendMinistryEventNotices: (...a: unknown[]) => sendMinistryEventNotices(...a),
  sendClassNotices: (...a: unknown[]) => sendClassNotices(...a),
}));

const afterCallbacks: (() => unknown)[] = [];
vi.mock("next/server", async (importOriginal) => {
  const mod = await importOriginal<typeof import("next/server")>();
  return { ...mod, after: (fn: () => unknown) => void afterCallbacks.push(fn) };
});

import { GET as plannerGET } from "@/app/api/app/v1/jovenes/planner/route";
import { POST as meetingsPOST } from "@/app/api/app/v1/jovenes/meetings/route";
import { DELETE as meetingDELETE, GET as meetingGET, PATCH as meetingPATCH } from "@/app/api/app/v1/jovenes/meetings/[token]/route";
import { GET as programGET, PATCH as programPATCH } from "@/app/api/app/v1/jovenes/meetings/[token]/program/route";
import { EVENT_ERROR } from "@/app/utils/ministryEventCommit";
import { memberToken } from "@/app/mcp/monthProposals/memberTokens";
import { JOVENES_TOKEN_ROOT } from "@/app/utils/appJovenesPlannerBody";
import { signAppAccessToken } from "../tokens";
import { CLASS_UUID, EVENTS, ME, MEMBER_ACCESS, SAT_UUID, SETS } from "@/app/utils/__tests__/jovenesAppFixture";

const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const TOKEN_SECRET = "t".repeat(48);
const TOKEN_KEY = new TextEncoder().encode(TOKEN_SECRET);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";
const NEW_UUID = "4fc06d82-5e6f-4071-8283-9e0f1a2b3c45";

const ADMIN_ACCESS = { ...MEMBER_ACCESS, ministryRoles: [{ ministry: "jovenes" as const, level: "admin" as const, groups: ["otro-nivel"], leaderOf: [] }] };
const LEADER_ACCESS = { ...MEMBER_ACCESS, ministryRoles: [{ ministry: "jovenes" as const, level: "leader" as const, groups: ["otro-nivel"], leaderOf: ["otro-nivel"] }] };
const PEOPLE = [
  { id: "m-anel", name: "Anel", groups: ["otro-nivel"], away: ["2026-12-12"] },
  { id: ME, name: "Frank", groups: ["otro-nivel"] },
  { id: "m-pau", name: "Pau", groups: ["invencibles"] },
];
/** Every published member id; `m-lu` and `m-mau` are NOT here (left, or gone) but sit on the stored meeting. */
const MEMBER_IDS = ["m-anel", ME, "m-pau", "m-creator"];
const tok = (id: string) => memberToken(TOKEN_KEY, JOVENES_TOKEN_ROOT, id);

const saved: Record<string, string | undefined> = {};
beforeAll(() => {
  for (const k of ["APP_AUTH_SECRET", "APP_AUTH_DISABLED", "VERCEL_ENV", "MCP_OAUTH_SECRET"]) saved[k] = process.env[k];
  process.env.APP_AUTH_SECRET = SECRET;
  process.env.MCP_OAUTH_SECRET = TOKEN_SECRET;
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

const okOutcome = (rev = "rev-2", notices: unknown = null, classNotices: unknown = null) => ({
  ok: true,
  status: 200,
  body: { ok: true, id: `ministryEvent.${SAT_UUID}`, rev },
  effects: { id: `ministryEvent.${SAT_UUID}`, rev, notices, classNotices },
});
const refusal = (status: number, error: string) => ({ ok: false, status, body: { error } });

beforeEach(() => {
  afterCallbacks.splice(0);
  loadAppGrant.mockReset().mockResolvedValue({
    ok: true,
    grant: { _id: GRANT_ID, _rev: "r1", sub: ME, clientId: "backstage-ios", platform: "ios", origin: ORIGIN, revoked: false, createdAt: new Date().toISOString() },
  });
  getMemberAccess.mockReset().mockResolvedValue(ADMIN_ACCESS);
  rolloutAllows.mockReset().mockReturnValue(true);
  readMinistryEvents.mockReset().mockImplementation(async (_a: unknown, opts: { from: string; to: string }) =>
    EVENTS.filter((e) => e.date >= opts.from && e.date <= opts.to),
  );
  readSaturdaySets.mockReset().mockResolvedValue(SETS);
  readJovenesPeople.mockReset().mockImplementation(async (opts?: unknown) =>
    opts ? PEOPLE : PEOPLE.map(({ away: _away, ...p }) => p),
  );
  operationalFetch.mockReset().mockResolvedValue(MEMBER_IDS);
  for (const w of Object.values(writers)) w.mockReset().mockResolvedValue(okOutcome());
  sendMinistryEventNotices.mockReset().mockResolvedValue(undefined);
  sendClassNotices.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

async function headers(): Promise<Record<string, string>> {
  const { token } = await signAppAccessToken({ key: KEY, origin: ORIGIN, sub: ME, grantId: GRANT_ID });
  return { host: "localhost:3000", authorization: `Bearer ${token}`, "content-type": "application/json" };
}
const ctx = (token: string) => ({ params: Promise.resolve({ token }) });
async function req(path: string, method = "GET", body?: unknown): Promise<Request> {
  return new Request(`${ORIGIN}${path}`, { method, headers: await headers(), ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

/** Every string anywhere in a JSON value. */
function strings(x: unknown, out: string[] = []): string[] {
  if (typeof x === "string") out.push(x);
  else if (Array.isArray(x)) x.forEach((v) => strings(v, out));
  else if (x && typeof x === "object") Object.values(x).forEach((v) => strings(v, out));
  return out;
}
const MEMBER_ID_SET = ["m-anel", ME, "m-pau", "m-lu", "m-mau", "m-creator"];
function expectNoIds(body: unknown) {
  const all = strings(body);
  for (const id of MEMBER_ID_SET) expect(all.filter((s) => s === id)).toEqual([]);
  expect(all.filter((s) => s.includes("ministryEvent."))).toEqual([]);
}

// ── D1 ─────────────────────────────────────────────────────────────────────────────────────────────────

describe("GET /api/app/v1/jovenes/planner (D1, D2)", () => {
  const read = async () => plannerGET(await req("/api/app/v1/jovenes/planner?month=2026-12"));

  it("a pastor who plans nothing: 403 from the guard, before the rollout or any read", async () => {
    getMemberAccess.mockResolvedValue(MEMBER_ACCESS);
    const res = await read();
    expect(res.status).toBe(403);
    expect(rolloutAllows).not.toHaveBeenCalled();
    expect(readMinistryEvents).not.toHaveBeenCalled();
  });

  it("rollout closed: 404 before any read", async () => {
    rolloutAllows.mockReturnValue(false);
    expect((await read()).status).toBe(404);
    expect(readMinistryEvents).not.toHaveBeenCalled();
  });

  it("an admin: the month in EDITOR mode, people with their marked days (awayFor = the guard's access)", async () => {
    const res = await read();
    expect(res.status).toBe(200);
    expect(readMinistryEvents).toHaveBeenCalledWith(ADMIN_ACCESS, expect.objectContaining({ from: "2026-12-01", to: "2026-12-31", mode: "editor", ministry: "jovenes" }));
    expect(readJovenesPeople).toHaveBeenCalledWith({ awayFor: ADMIN_ACCESS, today: "2026-12-10" });
    const body = await res.json();
    expectNoIds(body);
    expect(body.people.find((p: { name: string }) => p.name === "Anel").away).toEqual(["2026-12-12"]);
    const sat = body.saturdays.find((s: { date: string }) => s.date === "2026-12-12").meetings[0];
    expect(sat.token).toBe(SAT_UUID);
    expect(sat.canEdit).toBe(true);
    expect(sat.form.picks.encargado).toEqual({ key: "s1", member: tok(ME), name: null, storedName: "Frank" });
    expect(sat.columns.map((c: { label: string }) => c.label)).toEqual(["Encargado", "Apoyo", "Comparte"]);
    // Classes are J2b's: never on the group list.
    expect(body.groupMeetings.map((m: { token: string }) => m.token)).not.toContain(CLASS_UUID);
    expect(body.whatsapp).toContain("*Rol de Jóvenes");
    expect(body.classesHref).toBe("/jovenes/admin?mes=2026-12");
  });

  it("a leader: the people read BARE — no marked day reaches a leader in J2a, no away line on a card", async () => {
    getMemberAccess.mockResolvedValue(LEADER_ACCESS);
    const res = await read();
    expect(res.status).toBe(200);
    expect(readJovenesPeople).toHaveBeenCalledWith();
    const body = await res.json();
    expect(body.people.every((p: Record<string, unknown>) => !("away" in p))).toBe(true);
    expect(body.saturdays.flatMap((s: { meetings: Array<{ awayNames: string[]; canEdit: boolean }> }) => s.meetings).every((m: { awayNames: string[]; canEdit: boolean }) => m.awayNames.length === 0 && !m.canEdit)).toBe(true);
    expect(body.viewer).toMatchObject({ isManager: false, canCreateGroup: true, led: ["otro-nivel"] });
  });

  it("a failed read: 503, never an empty month", async () => {
    readMinistryEvents.mockRejectedValue(new ReadUnavailable());
    expect((await read()).status).toBe(503);
  });

  it("no token key: 503 before any read", async () => {
    delete process.env.MCP_OAUTH_SECRET;
    try {
      expect((await read()).status).toBe(503);
      expect(readMinistryEvents).not.toHaveBeenCalled();
    } finally {
      process.env.MCP_OAUTH_SECRET = TOKEN_SECRET;
    }
  });
});

// ── D3b ────────────────────────────────────────────────────────────────────────────────────────────────

describe("GET /api/app/v1/jovenes/meetings/[token] (D3b)", () => {
  it("a planner reads the exact day in EDITOR mode and gets J1's body with that one meeting", async () => {
    const res = await meetingGET(await req(`/api/app/v1/jovenes/meetings/${SAT_UUID}?date=2026-12-12`), ctx(SAT_UUID));
    expect(res.status).toBe(200);
    expect(readMinistryEvents).toHaveBeenCalledWith(ADMIN_ACCESS, expect.objectContaining({ from: "2026-12-12", to: "2026-12-12", mode: "editor" }));
    const body = await res.json();
    expect(body.meetings.map((m: { token: string }) => m.token)).toEqual([SAT_UUID]);
    expect(body.meetings[0].programEditable).toBe(true);
    expectNoIds(body);
  });

  it("a pastor who plans nothing reads in MEMBER mode", async () => {
    getMemberAccess.mockResolvedValue(MEMBER_ACCESS);
    await meetingGET(await req(`/api/app/v1/jovenes/meetings/${SAT_UUID}?date=2026-12-12`), ctx(SAT_UUID));
    expect(readMinistryEvents).toHaveBeenCalledWith(MEMBER_ACCESS, expect.objectContaining({ mode: "member" }));
  });

  it("no meeting with that token on that day, or a malformed one: 404 gone", async () => {
    const res = await meetingGET(await req(`/api/app/v1/jovenes/meetings/${SAT_UUID}?date=2026-12-13`), ctx(SAT_UUID));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ ok: false, error: "gone" });
    const bad = await meetingGET(await req(`/api/app/v1/jovenes/meetings/NOPE?date=2026-12-12`), ctx("NOPE"));
    expect(bad.status).toBe(404);
  });
});

// ── D3 ─────────────────────────────────────────────────────────────────────────────────────────────────

describe("GET /api/app/v1/jovenes/meetings/[token]/program (D3)", () => {
  const read = async () => programGET(await req(`/api/app/v1/jovenes/meetings/${SAT_UUID}/program?date=2026-12-12`), ctx(SAT_UUID));

  it("the editor's lines with tokens and stored names; people read BARE", async () => {
    const res = await read();
    expect(res.status).toBe(200);
    expect(readJovenesPeople).toHaveBeenCalledWith();
    const body = await res.json();
    expectNoIds(body);
    const din = body.lines.find((l: { part: string }) => l.part === "dinamica1");
    expect(din).toMatchObject({ key: "l2", member: tok("m-lu"), member2: tok("m-mau"), storedName: "Lu", storedName2: "Mau" });
    expect(body.speakers).toEqual(["Pau"]);
    expect(body.rev).toBe("rev-sat");
  });

  it("a free line's people after the first are tokens too, and the installed apps' body leaves them to the writer", async () => {
    // m-lu left the roster and m-mau is gone; both still sit on the line.
    const others = ["m-lu", "m-mau"].map((id) => ({ _key: id, memberId: id, name: id === "m-lu" ? "Lu" : null, photo: null, mine: false }));
    readMinistryEvents.mockResolvedValue(
      EVENTS.map((e) => (e.rev === "rev-sat" ? { ...e, program: e.program.map((l) => (l._key === "l3" ? { ...l, memberId: "m-anel", name: "Anel", others } : l)) } : e)),
    );
    const body = await (await read()).json();
    expectNoIds(body);
    const line = body.lines.find((l: { key: string }) => l.key === "l3");
    expect(line).toMatchObject({ member: tok("m-anel"), others: [tok("m-lu"), tok("m-mau")] });

    // The apps in people's hands decode the fields below and send only those back: the save says nothing of
    // `others`, which is what makes the writer keep the stored ones (`keepOthers`).
    const KNOWN = ["key", "label", "part", "member", "member2", "note", "music", "helpers", "storedName", "storedName2"];
    const lines = body.lines.map((l: Record<string, unknown>) => Object.fromEntries(KNOWN.map((k) => [k, l[k] ?? null])));
    const res = await programPATCH(await req(`/api/app/v1/jovenes/meetings/${SAT_UUID}/program`, "PATCH", { rev: "rev-sat", seenDate: "2026-12-12", lines }), ctx(SAT_UUID));
    expect(res.status).toBe(200);
    expect(writers.program.mock.calls[0][3].program).toContainEqual({ _key: "l3", label: "Anuncios", member: "m-anel" });
  });

  it("someone who may not edit the program: 403 not_allowed with words, not a bare 403", async () => {
    getMemberAccess.mockResolvedValue(MEMBER_ACCESS);
    readMinistryEvents.mockResolvedValue([{ ...EVENTS[1], seats: [] }]);
    const res = await read();
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ ok: false, error: "not_allowed", message: EVENT_ERROR.programForbidden });
  });
});

// ── D4: create ─────────────────────────────────────────────────────────────────────────────────────────

const saturdayForm = (over: Record<string, unknown> = {}) => ({
  kind: "saturday",
  date: "2026-12-19",
  time: "18:10",
  arrival: "17:30",
  title: "",
  place: "",
  notes: "",
  published: false,
  picks: {
    encargado: { key: null, member: tok("m-anel"), name: null, storedName: null },
    apoyo: { key: null, member: null, name: null, storedName: null },
    comparte: { key: null, member: null, name: "Emprendedores", storedName: null },
    comparte2: { key: null, member: null, name: null, storedName: null },
  },
  extra: [],
  ...over,
});

describe("POST /api/app/v1/jovenes/meetings (D4, D5)", () => {
  const create = async (body: unknown) => meetingsPOST(await req("/api/app/v1/jovenes/meetings", "POST", body));

  it("builds the web's body from the form (ids from tokens, a typed name, the token) and answers no id", async () => {
    writers.create.mockResolvedValue(okOutcome("rev-new", { kind: "assign" }));
    const res = await create({ token: NEW_UUID, kind: "saturday", form: saturdayForm() });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, rev: "rev-new" });
    expect(writers.create).toHaveBeenCalledWith(ME, "jovenes", {
      audience: { kind: "ministry" },
      kind: "saturday",
      date: "2026-12-19",
      time: "18:10",
      arrival: "17:30",
      title: null,
      place: null,
      notes: null,
      published: false,
      seats: [
        { role: "encargado", member: "m-anel" },
        { role: "comparte", name: "Emprendedores" },
      ],
      token: NEW_UUID,
    });
    expect(afterCallbacks).toHaveLength(1);
    await afterCallbacks[0]();
    expect(sendMinistryEventNotices).toHaveBeenCalledWith({ kind: "assign" });
  });

  it("an upper-case token, an unknown key, a wrong kind: 400 invalid_body, no write", async () => {
    for (const body of [
      { token: NEW_UUID.toUpperCase(), kind: "saturday", form: saturdayForm() },
      { token: NEW_UUID, kind: "saturday", form: saturdayForm(), extraKey: 1 },
      { token: NEW_UUID, kind: "class", form: saturdayForm() },
      { token: NEW_UUID, kind: "saturday", form: saturdayForm({ lesson: { series: "x" } }) },
    ]) {
      const res = await create(body);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("invalid_body");
    }
    expect(writers.create).not.toHaveBeenCalled();
  });

  it("a token that names nobody this door may name: 400 invalid_member", async () => {
    const form = saturdayForm();
    (form.picks as Record<string, { member: string | null }>).apoyo.member = memberToken(TOKEN_KEY, "app-people", "m-anel");
    const res = await create({ token: NEW_UUID, kind: "saturday", form });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_member");
    expect(writers.create).not.toHaveBeenCalled();
  });

  it("the web's problem check runs first: a bad clock is 400 invalid_form with its words", async () => {
    const res = await create({ token: NEW_UUID, kind: "saturday", form: saturdayForm({ time: "7pm" }) });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: "invalid_form", message: "La hora debe ser HH:mm (por ejemplo 18:10)." });
  });

  it("a group form: the web's group check (a leader keeps one of their groups) and body", async () => {
    getMemberAccess.mockResolvedValue(LEADER_ACCESS);
    const form = { date: "2026-12-17", time: "19:30", title: "", place: "", notes: "", groups: ["invencibles"], published: true };
    const res = await create({ token: NEW_UUID, kind: "group", form });
    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe("Incluye uno de los grupos que lideras.");
    const ok = await create({ token: NEW_UUID, kind: "group", form: { ...form, groups: ["invencibles", "otro-nivel"] } });
    expect(ok.status).toBe(200);
    expect(writers.create).toHaveBeenCalledWith(ME, "jovenes", expect.objectContaining({ audience: { kind: "groups", groups: ["otro-nivel", "invencibles"] }, token: NEW_UUID }));
  });

  it.each([
    [refusal(409, EVENT_ERROR.alreadyCreated), 409, { ok: false, error: "already_created" }],
    [refusal(409, EVENT_ERROR.stale), 409, { ok: false, error: "stale" }],
    [refusal(404, EVENT_ERROR.notFound), 404, { ok: false, error: "gone" }],
    [refusal(403, EVENT_ERROR.createForbidden), 403, { ok: false, error: "not_allowed", message: EVENT_ERROR.createForbidden }],
    [refusal(400, EVENT_ERROR.invalidMember), 400, { ok: false, error: "invalid_member", message: "Alguna persona elegida ya no está en Jóvenes (o en ese grupo)." }],
  ])("D5: writer %j → %i", async (outcome, status, body) => {
    writers.create.mockResolvedValue(outcome);
    const res = await create({ token: NEW_UUID, kind: "saturday", form: saturdayForm() });
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual(body);
    expect(afterCallbacks).toHaveLength(0);
  });

  it("D5: an inactive actor is 401 account_disabled; a throw is 503 unknown", async () => {
    writers.create.mockResolvedValue(refusal(403, EVENT_ERROR.inactive));
    const res = await create({ token: NEW_UUID, kind: "saturday", form: saturdayForm() });
    expect(res.status).toBe(401);
    writers.create.mockRejectedValue(new Error("boom"));
    const thrown = await create({ token: NEW_UUID, kind: "saturday", form: saturdayForm() });
    expect(thrown.status).toBe(503);
    expect(await thrown.json()).toEqual({ ok: false, error: "unknown" });
  });

  it("AD1: an actor who deleted their own account is 401 account_deleted; a plain inactive one stays account_disabled", async () => {
    writers.create.mockResolvedValue(refusal(403, EVENT_ERROR.deleted));
    const res = await create({ token: NEW_UUID, kind: "saturday", form: saturdayForm() });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "account_deleted" });
    writers.create.mockResolvedValue(refusal(403, EVENT_ERROR.inactive));
    const disabled = await create({ token: NEW_UUID, kind: "saturday", form: saturdayForm() });
    expect(await disabled.json()).toEqual({ error: "account_disabled" });
  });
});

// ── D4: edit, delete ───────────────────────────────────────────────────────────────────────────────────

describe("PATCH and DELETE /api/app/v1/jovenes/meetings/[token] (D4, A1)", () => {
  const edit = async (body: unknown, token = SAT_UUID) => meetingPATCH(await req(`/api/app/v1/jovenes/meetings/${token}`, "PATCH", body), ctx(token));
  const storedForm = () =>
    saturdayForm({
      date: "2026-12-12",
      picks: {
        encargado: { key: "s1", member: tok(ME), name: null, storedName: "Frank" },
        apoyo: { key: null, member: null, name: null, storedName: null },
        comparte: { key: "s2", member: tok("m-pau"), name: null, storedName: "Pau" },
        comparte2: { key: null, member: null, name: null, storedName: null },
      },
    });

  it("an edit: the stored day read in the page's mode, then the web's body under the phone's rev", async () => {
    const res = await edit({ rev: "rev-sat", seenDate: "2026-12-12", kind: "saturday", form: storedForm() });
    expect(res.status).toBe(200);
    expect(writers.update).toHaveBeenCalledWith(ME, "jovenes", SAT_UUID, expect.objectContaining({
      _rev: "rev-sat",
      seats: [
        { _key: "s1", role: "encargado", member: ME },
        { _key: "s2", role: "comparte", member: "m-pau" },
      ],
    }));
  });

  it("A1: a moved revision is 409 stale before any token is judged", async () => {
    const form = storedForm();
    (form.picks as Record<string, { member: string | null }>).apoyo.member = "not-a-token-at-all";
    const res = await edit({ rev: "rev-OLD", seenDate: "2026-12-12", kind: "saturday", form });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ ok: false, error: "stale" });
    expect(operationalFetch).not.toHaveBeenCalled();
    expect(writers.update).not.toHaveBeenCalled();
  });

  it("the meeting is not on the day the phone saw: 409 stale", async () => {
    const res = await edit({ rev: "rev-sat", seenDate: "2026-12-19", kind: "saturday", form: storedForm() });
    expect(res.status).toBe(409);
  });

  it("a class row, or a form that does not fit the meeting: 400, no write", async () => {
    const cls = await edit({ rev: "rev-class", seenDate: "2026-12-15", kind: "group", form: { date: "2026-12-15", time: "", title: "", place: "", notes: "", groups: ["otro-nivel"], published: true } }, CLASS_UUID);
    expect(cls.status).toBe(400);
    const mismatch = await edit({ rev: "rev-sat", seenDate: "2026-12-12", kind: "group", form: { date: "2026-12-12", time: "", title: "", place: "", notes: "", groups: ["otro-nivel"], published: true } });
    expect(mismatch.status).toBe(400);
    expect(writers.update).not.toHaveBeenCalled();
  });

  it("DELETE forwards only the rev and sends a class's notices in after()", async () => {
    writers.remove.mockResolvedValue(okOutcome("ignored", null, { notices: [1] }));
    const res = await meetingDELETE(await req(`/api/app/v1/jovenes/meetings/${SAT_UUID}`, "DELETE", { rev: "rev-sat" }), ctx(SAT_UUID));
    expect(res.status).toBe(200);
    expect(writers.remove).toHaveBeenCalledWith(ME, "jovenes", SAT_UUID, { _rev: "rev-sat" });
    expect(afterCallbacks).toHaveLength(1);
    await afterCallbacks[0]();
    expect(sendClassNotices).toHaveBeenCalledWith({ notices: [1] });
  });

  it("a pastor who plans nothing: 403 from the guard on the planner-only doors, before any read", async () => {
    getMemberAccess.mockResolvedValue(MEMBER_ACCESS);
    const res = await edit({ rev: "rev-sat", seenDate: "2026-12-12", kind: "saturday", form: storedForm() });
    expect(res.status).toBe(403);
    expect(readMinistryEvents).not.toHaveBeenCalled();
  });
});

// ── D4: program ────────────────────────────────────────────────────────────────────────────────────────

describe("PATCH /api/app/v1/jovenes/meetings/[token]/program (D4)", () => {
  const save = async (body: unknown) => programPATCH(await req(`/api/app/v1/jovenes/meetings/${SAT_UUID}/program`, "PATCH", body), ctx(SAT_UUID));
  const lines = () => [
    { key: "l1", label: "Oración", part: "oracion", member: tok(ME), member2: null, note: "", music: null, helpers: "", storedName: "Frank", storedName2: null },
    // Lu and Mau are not in the member-id read (left, or gone): the stored meeting's people reverse them.
    { key: "l2", label: "Dinámica 1", part: "dinamica1", member: tok("m-lu"), member2: tok("m-mau"), note: "Carrera de relevos", music: null, helpers: "Toño", storedName: "Lu", storedName2: "Mau" },
    { key: "l3", label: "Anuncios", part: null, member: null, member2: null, note: "", music: null, helpers: "", storedName: null, storedName2: null },
    { key: null, label: "Bienvenida", part: null, member: tok("m-pau"), member2: null, note: "Breve", music: null, helpers: "", storedName: null, storedName2: null },
  ];

  it("keyed part lines send their people only (the writer keeps the filled text); stored people reverse", async () => {
    writers.program.mockResolvedValue(okOutcome("rev-3", { kind: "assign" }));
    const res = await save({ rev: "rev-sat", seenDate: "2026-12-12", lines: lines() });
    expect(res.status).toBe(200);
    expect(writers.program).toHaveBeenCalledWith(ME, "jovenes", SAT_UUID, {
      _rev: "rev-sat",
      program: [
        { _key: "l1", part: "oracion", member: ME },
        { _key: "l2", part: "dinamica1", member: "m-lu", member2: "m-mau" },
        { _key: "l3", label: "Anuncios" },
        { label: "Bienvenida", member: "m-pau", note: "Breve" },
      ],
    });
    expect(afterCallbacks).toHaveLength(1);
  });

  it("an app that knows the order sends it, and its refs name the lines the writer gets (ADR-0104)", async () => {
    writers.program.mockResolvedValue(okOutcome("rev-3"));
    // An empty line in between is sent in neither list, so the ones after it move up a place.
    const all = [...lines().slice(0, 3), { ...lines()[2], key: null, label: " " }, lines()[3]];
    const order = ["line-4", "part-alabanza", "part-oracion", "line-3", "line-2", "part-dinamica1", "part-dinamica2", "part-platica"];
    expect((await save({ rev: "rev-sat", seenDate: "2026-12-12", lines: all, order })).status).toBe(200);
    expect(writers.program).toHaveBeenLastCalledWith(ME, "jovenes", SAT_UUID, {
      _rev: "rev-sat",
      program: [
        { _key: "l1", part: "oracion", member: ME },
        { _key: "l2", part: "dinamica1", member: "m-lu", member2: "m-mau" },
        { label: "Bienvenida", member: "m-pau", note: "Breve" },
        { _key: "l3", label: "Anuncios" },
      ],
      order: ["line-2", "part-alabanza", "part-oracion", "line-3", "part-dinamica1", "part-dinamica2", "part-platica"],
    });
    for (const bad of [null, "line-1", [1], Array.from({ length: 26 }, (_, i) => `line-${i}`)]) {
      expect((await save({ rev: "rev-sat", seenDate: "2026-12-12", lines: lines(), order: bad })).status, JSON.stringify(bad)).toBe(400);
    }
  });

  it("a stranger token is 400 invalid_member; an over-long stored text on a keyed part never blocks the save (A10)", async () => {
    const bad = lines();
    bad[3].member = tok("m-nobody");
    expect((await save({ rev: "rev-sat", seenDate: "2026-12-12", lines: bad })).status).toBe(400);
    const long = lines();
    long[1].note = "x".repeat(5000);
    expect((await save({ rev: "rev-sat", seenDate: "2026-12-12", lines: long })).status).toBe(200);
  });
});

// D9: the contract the XCTests decode, `native/contract/jovenes-planner-bodies.json`, built from the doors' real
// answers (regenerate after a deliberate change with
// `UPDATE_JOVENES_PLANNER_CONTRACT=1 npx vitest run app/appAuth/__tests__/jovenesPlannerDoors.test.ts`).
// Tokens are minted under this test's own key, so the fixture's tokens name nobody in any deployment.
describe("contract fixture", () => {
  it("matches native/contract/jovenes-planner-bodies.json", async () => {
    const { readFileSync, writeFileSync } = await import("node:fs");
    const path = await import("node:path");
    const FIXTURE = path.resolve(__dirname, "../../../native/contract/jovenes-planner-bodies.json");
    const answer = async (res: Promise<Response>) => {
      const r = await res;
      return { status: r.status, body: (await r.json()) as unknown };
    };
    // A shared junta in December so the golden carries a group card (the shared fixture's December group
    // meeting is a class, which the planner leaves to «Clases»). Only this block sees it.
    const JUNTA = {
      ...EVENTS[3],
      _id: "ministryEvent.5ad17e93-6f70-4182-9394-a0b1c2d3e4f5",
      rev: "rev-junta",
      date: "2026-12-19",
      time: "17:00",
      place: "Casa de Anel",
      notes: "Traer algo de cenar",
      createdById: ME,
      createdByName: "Frank",
    };
    readMinistryEvents.mockImplementation(async (_a: unknown, opts: { from: string; to: string }) =>
      [...EVENTS, JUNTA].filter((e) => e.date >= opts.from && e.date <= opts.to),
    );
    const adminPlanner = await answer(plannerGET(await req("/api/app/v1/jovenes/planner?month=2026-12")));
    getMemberAccess.mockResolvedValue(LEADER_ACCESS);
    const leaderPlanner = await answer(plannerGET(await req("/api/app/v1/jovenes/planner?month=2026-12")));
    getMemberAccess.mockResolvedValue(ADMIN_ACCESS);
    const program = await answer(programGET(await req(`/api/app/v1/jovenes/meetings/${SAT_UUID}/program?date=2026-12-12`), ctx(SAT_UUID)));
    const meeting = await answer(meetingGET(await req(`/api/app/v1/jovenes/meetings/${SAT_UUID}?date=2026-12-12`), ctx(SAT_UUID)));
    const created = await answer(meetingsPOST(await req("/api/app/v1/jovenes/meetings", "POST", { token: NEW_UUID, kind: "saturday", form: saturdayForm() })));
    const errors: Record<string, unknown> = {};
    for (const [name, outcome] of [
      ["already_created", refusal(409, EVENT_ERROR.alreadyCreated)],
      ["stale", refusal(409, EVENT_ERROR.stale)],
      ["gone", refusal(404, EVENT_ERROR.notFound)],
      ["not_allowed", refusal(403, EVENT_ERROR.createForbidden)],
      ["invalid_member", refusal(400, EVENT_ERROR.invalidMember)],
      ["disabled", refusal(403, EVENT_ERROR.inactive)],
    ] as const) {
      writers.create.mockResolvedValue(outcome);
      errors[name] = await answer(meetingsPOST(await req("/api/app/v1/jovenes/meetings", "POST", { token: NEW_UUID, kind: "saturday", form: saturdayForm() })));
    }
    errors.invalid_form = await answer(meetingsPOST(await req("/api/app/v1/jovenes/meetings", "POST", { token: NEW_UUID, kind: "saturday", form: saturdayForm({ time: "7pm" }) })));
    writers.create.mockRejectedValue(new Error("network"));
    errors.unknown = await answer(meetingsPOST(await req("/api/app/v1/jovenes/meetings", "POST", { token: NEW_UUID, kind: "saturday", form: saturdayForm() })));
    const contract = {
      _comment:
        "J2a spec D9. GET /api/app/v1/jovenes/planner, GET …/meetings/{token}, GET …/meetings/{token}/program, POST …/meetings and its refusals. Built by app/appAuth/__tests__/jovenesPlannerDoors.test.ts from the real handlers. Regenerate with UPDATE_JOVENES_PLANNER_CONTRACT=1.",
      adminPlanner,
      leaderPlanner,
      program,
      meeting,
      created,
      errors,
    };
    const built = `${JSON.stringify(contract, null, 2)}\n`;
    if (process.env.UPDATE_JOVENES_PLANNER_CONTRACT === "1") writeFileSync(FIXTURE, built);
    expect(readFileSync(FIXTURE, "utf8")).toBe(built);
    for (const leak of ["ministryEvent", '"m-', "createdById", "memberId", "lesson", "SerieOculta"]) expect(built).not.toContain(leak);
  });
});
