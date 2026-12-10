// app/appAuth/__tests__/jovenesClassesDoors.test.ts — the native app's «Clases del grupo» doors (ADR-0091 J2b, spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-classes-design.md`). The reader, the people read, the writers and
// the senders are mocked (their own tests own them); here: guard and rollout order, the window and mode of each read,
// who receives marked days (ADR-0090: the read's `awayFor`, D2), that no member id or dotted id crosses, each door's
// form → the web's body (D4), refusals before any write (a group not planned, a non-class row, a group change, stale
// before reversal), the chunked «Nuevo libro» (D4d, A3, A4), the shift handshake's ids and 409 kinds, and notices in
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
const readJovenesPeople = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/jovenesPeople", () => ({ readJovenesPeople: (...a: unknown[]) => readJovenesPeople(...a) }));

const writers = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), remove: vi.fn(), program: vi.fn(), shift: vi.fn(), swap: vi.fn() }));
vi.mock("@/app/utils/ministryEventCommit", async (orig) => ({
  ...(await orig<typeof import("@/app/utils/ministryEventCommit")>()),
  createMinistryEvent: (...a: unknown[]) => writers.create(...a),
  updateMinistryEvent: (...a: unknown[]) => writers.update(...a),
  deleteMinistryEvent: (...a: unknown[]) => writers.remove(...a),
  updateMinistryEventProgram: (...a: unknown[]) => writers.program(...a),
  shiftMinistryLesson: (...a: unknown[]) => writers.shift(...a),
  swapMinistryLessons: (...a: unknown[]) => writers.swap(...a),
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

import { GET as classesGET, POST as classesPOST } from "@/app/api/app/v1/jovenes/classes/route";
import { PATCH as classPATCH } from "@/app/api/app/v1/jovenes/classes/[token]/route";
import { POST as donePOST } from "@/app/api/app/v1/jovenes/classes/[token]/done/route";
import { POST as bookPOST } from "@/app/api/app/v1/jovenes/classes/book/route";
import { GET as shiftGET, POST as shiftPOST } from "@/app/api/app/v1/jovenes/classes/[token]/shift/route";
import { POST as swapPOST } from "@/app/api/app/v1/jovenes/classes/[token]/swap/route";
import { createBook, type ClassesDoorDeps, defaultClassesDoorDeps } from "@/app/utils/appJovenesClassesDoor";
import { EVENT_ERROR } from "@/app/utils/ministryEventCommit";
import { memberToken } from "@/app/mcp/monthProposals/memberTokens";
import { JOVENES_TOKEN_ROOT } from "@/app/utils/appJovenesPlannerBody";
import type { MinistryEventView } from "@/app/utils/ministryEventReads";
import { signAppAccessToken } from "../tokens";
import { ME, MEMBER_ACCESS } from "@/app/utils/__tests__/jovenesAppFixture";

const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const TOKEN_SECRET = "t".repeat(48);
const TOKEN_KEY = new TextEncoder().encode(TOKEN_SECRET);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";

const ADMIN_ACCESS = { ...MEMBER_ACCESS, ministryRoles: [{ ministry: "jovenes" as const, level: "admin" as const, groups: ["otro-nivel"], leaderOf: [] }] };
/** Leads Otro Nivel; also a member of Invencibles (so a published Invencibles class is READABLE, never plannable). */
const LEADER_ACCESS = {
  ...MEMBER_ACCESS,
  ministryRoles: [{ ministry: "jovenes" as const, level: "leader" as const, groups: ["otro-nivel", "invencibles"], leaderOf: ["otro-nivel"] }],
};

// ── A roster of Otro Nivel («Romanos»), one class of Invencibles, a Saturday ──────────────────────────────
const U = {
  c1: "a1000000-0000-4000-8000-000000000001",
  c2: "a1000000-0000-4000-8000-000000000002",
  gap: "a1000000-0000-4000-8000-000000000003",
  c3: "a1000000-0000-4000-8000-000000000004",
  held: "a1000000-0000-4000-8000-000000000005",
  inv: "a1000000-0000-4000-8000-000000000006",
  sat: "a1000000-0000-4000-8000-000000000007",
  junta: "a1000000-0000-4000-8000-000000000008",
  fresh: "4fc06d82-5e6f-4071-8283-9e0f1a2b3c45",
  marker: "5ad17e93-6f70-4182-9394-a0b1c2d3e4f5",
};
const seat = (key: string, memberId: string | null, name: string | null) => ({ _key: key, memberId, name, photo: null, mine: memberId === ME, role: "encargado" });
function cls(token: string, date: string, title: string, extra: Partial<MinistryEventView> = {}, group = "otro-nivel"): MinistryEventView {
  return {
    _id: `ministryEvent.${token}`,
    rev: `rev-${token.slice(-1)}`,
    ministry: "jovenes",
    audience: { kind: "groups", groups: [group] },
    kind: "group",
    date,
    time: "11:40",
    arrival: null,
    title,
    notes: null,
    place: "Oasis Tepepan",
    lesson: { series: "Romanos", track: "libro", done: false },
    published: true,
    seats: [],
    program: [],
    createdById: "m-creator",
    createdByName: "Creator",
    ...extra,
  } as MinistryEventView;
}
const EVENTS: MinistryEventView[] = [
  cls(U.held, "2026-12-01", "Cap 1", { lesson: { series: "Romanos", track: "libro", done: true }, seats: [seat("k0", ME, "Frank")] }),
  cls(U.c1, "2026-12-15", "Cap 2", { seats: [seat("k1", "m-anel", "Anel")] }),
  cls(U.gap, "2026-12-22", "No hubo clase", { lesson: { series: "Romanos", track: "sin_clase", done: false }, published: false }),
  // Lu LEFT Otro Nivel; the admin's web card still says she marked the date (awayNames before the group filter).
  cls(U.c2, "2026-12-29", "Cap 3", { seats: [seat("k2", "m-lu", "Lu")] }),
  cls(U.c3, "2027-01-05", "Cap 4", { seats: [seat("k3", null, "Todos")] }),
  cls(U.inv, "2026-12-16", "Clase Inv", { seats: [seat("k4", "m-pau", "Pau")] }, "invencibles"),
  { ...cls(U.junta, "2026-12-29", "Junta"), lesson: null, title: "Junta" },
  { ...cls(U.sat, "2026-12-19", "Sábado"), audience: { kind: "ministry" }, kind: "saturday", lesson: null },
];
const PEOPLE = [
  { id: "m-anel", name: "Anel", groups: ["otro-nivel"], away: ["2026-12-15"] },
  { id: ME, name: "Frank", groups: ["otro-nivel"] },
  { id: "m-pau", name: "Pau", groups: ["invencibles"] },
  { id: "m-lu", name: "Lu", groups: ["emprendedores"], away: ["2026-12-29"] },
];
const MEMBER_IDS = ["m-anel", ME, "m-pau", "m-lu", "m-creator"];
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

const okOutcome = (rev = "rev-new", classNotices: unknown = null) => ({
  ok: true,
  status: 200,
  body: { ok: true, rev },
  effects: { id: "x", rev, notices: null, classNotices },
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
  readJovenesPeople.mockReset().mockResolvedValue(PEOPLE);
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
function strings(x: unknown, out: string[] = []): string[] {
  if (typeof x === "string") out.push(x);
  else if (Array.isArray(x)) x.forEach((v) => strings(v, out));
  else if (x && typeof x === "object") Object.values(x).forEach((v) => strings(v, out));
  return out;
}
function expectNoIds(body: unknown) {
  const all = strings(body);
  for (const id of MEMBER_IDS) expect(all.filter((s) => s === id)).toEqual([]);
  expect(all.filter((s) => s.includes("ministryEvent."))).toEqual([]);
}
const anyWriter = () => Object.values(writers).some((w) => w.mock.calls.length > 0);

const classForm = (patch: Record<string, unknown> = {}) => ({
  group: "otro-nivel",
  series: "Romanos",
  date: "2027-01-12",
  time: "11:40",
  place: "Oasis Tepepan",
  title: "Cap 5",
  track: "libro",
  done: false,
  responsable: { member: tok("m-anel"), name: null, storedName: null },
  notes: "",
  published: false,
  ...patch,
});

// ── D1 ─────────────────────────────────────────────────────────────────────────────────────────────────

describe("GET /api/app/v1/jovenes/classes (D1, D2)", () => {
  const read = async (q = "") => classesGET(await req(`/api/app/v1/jovenes/classes${q}`));

  it("a pastor who plans nothing: 403 from the guard, before the rollout or any read", async () => {
    getMemberAccess.mockResolvedValue(MEMBER_ACCESS);
    expect((await read()).status).toBe(403);
    expect(rolloutAllows).not.toHaveBeenCalled();
    expect(readMinistryEvents).not.toHaveBeenCalled();
  });

  it("rollout closed: 404 before any read", async () => {
    rolloutAllows.mockReturnValue(false);
    expect((await read()).status).toBe(404);
    expect(readMinistryEvents).not.toHaveBeenCalled();
  });

  it("an admin: the web page's window in EDITOR mode, people with `awayFor`, the group's rosters, no id", async () => {
    const res = await read("?group=otro-nivel");
    expect(res.status).toBe(200);
    expect(readMinistryEvents).toHaveBeenCalledWith(ADMIN_ACCESS, expect.objectContaining({ from: "2025-12-01", to: "9999-12-31", mode: "editor", ministry: "jovenes" }));
    expect(readJovenesPeople).toHaveBeenCalledWith({ awayFor: ADMIN_ACCESS, today: "2026-12-10" });
    const body = await res.json();
    expectNoIds(body);
    expect(body.group).toBe("otro-nivel");
    expect(body.groups.map((g: { id: string }) => g.id)).toEqual(["otro-nivel", "invencibles", "emprendedores", "adrenalin", "guerreras"]);
    expect(body.rosters).toHaveLength(1);
    const r = body.rosters[0];
    expect([r.series, r.held, r.total]).toEqual(["Romanos", 1, 4]);
    expect(r.past.map((c: { token: string }) => c.token)).toEqual([U.held]);
    expect(r.months.map((m: { month: string; label: string }) => [m.month, m.label])).toEqual([["2026-12", "diciembre de 2026"], ["2027-01", "enero de 2027"]]);
    const cards = r.months.flatMap((m: { classes: unknown[] }) => m.classes);
    const c1 = cards.find((c: { token: string }) => c.token === U.c1);
    expect(c1).toMatchObject({ rev: "rev-1", track: "libro", done: false, open: true, responsable: { name: "Anel", photo: null, mine: false }, awayNames: ["Anel"] });
    expect(c1.form.responsable).toEqual({ member: tok("m-anel"), name: null, storedName: "Anel" });
    expect(c1.form.group).toBe("otro-nivel");
    // Lu left the group: she is not in `people`, but the card still names her marked day (D1).
    expect(cards.find((c: { token: string }) => c.token === U.c2).awayNames).toEqual(["Lu"]);
    expect(body.people.map((p: { name: string }) => p.name)).toEqual(["Anel", "Frank"]);
    expect(body.people[0]).toEqual({ token: tok("m-anel"), name: "Anel", away: ["2026-12-15"] });
    const gap = cards.find((c: { token: string }) => c.token === U.gap);
    expect([gap.open, gap.track, gap.awayNames]).toEqual([false, "sin_clase", []]);
    expect(cards.find((c: { token: string }) => c.token === U.c3).form.responsable).toEqual({ member: null, name: "Todos", storedName: "Todos" });
    // Not a class: never on a roster.
    expect(strings(body)).not.toContain(U.junta);
    expect(body.newClass).toMatchObject({ group: "otro-nivel", date: "2026-12-10", series: "", time: "11:40", place: "Oasis Tepepan" });
    expect(body.newBook).toMatchObject({ group: "otro-nivel", firstDate: "2026-12-10", rotation: [{ member: null, name: null }] });
  });

  it("a leader: their led group by default; another group is 403 `not_allowed` before any read; days via `awayFor`", async () => {
    getMemberAccess.mockResolvedValue(LEADER_ACCESS);
    const res = await read();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.group).toBe("otro-nivel");
    expect(body.groups.map((g: { id: string }) => g.id)).toEqual(["otro-nivel"]);
    // ADR-0090: the read narrows a leader by `awayVisibleTo`; the door hands it the guard's access.
    expect(readJovenesPeople).toHaveBeenCalledWith({ awayFor: LEADER_ACCESS, today: "2026-12-10" });
    readMinistryEvents.mockClear();
    const other = await read("?group=invencibles");
    expect(other.status).toBe(403);
    expect(await other.json()).toEqual({ ok: false, error: "not_allowed", message: "No planeas las clases de este grupo." });
    expect(readMinistryEvents).not.toHaveBeenCalled();
  });

  it("no read token or a failed read: 503, never an empty roster", async () => {
    readMinistryEvents.mockRejectedValue(new ReadUnavailable("x"));
    expect((await read()).status).toBe(503);
    readMinistryEvents.mockRejectedValue(new Error("boom"));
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

// ── D3 ─────────────────────────────────────────────────────────────────────────────────────────────────

describe("GET …/classes/[token]/shift (D3)", () => {
  const preview = async (token: string) => shiftGET(await req(`/api/app/v1/jovenes/classes/${token}/shift`), ctx(token));

  it("the web's own preview as tokens: the anchor and every later class, a week on, skipping the gap", async () => {
    const res = await preview(U.c1);
    expect(res.status).toBe(200);
    const body = await res.json();
    expectNoIds(body);
    expect(body.rev).toBe("rev-1");
    expect(body.moves).toEqual([
      { token: U.c1, title: "Cap 2", from: "2026-12-15", to: "2026-12-29" },
      { token: U.c2, title: "Cap 3", from: "2026-12-29", to: "2027-01-05" },
      { token: U.c3, title: "Cap 4", from: "2027-01-05", to: "2027-01-12" },
    ]);
    // The junta already sits on 2026-12-29.
    expect(body.collisions).toEqual(["2026-12-29"]);
    expect(body.marker).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("a held class or a gap: 400 with the web's words; an unknown token: 404 `gone`", async () => {
    expect((await preview(U.held)).status).toBe(400);
    expect((await preview(U.gap)).status).toBe(400);
    expect((await preview(U.fresh)).status).toBe(404);
  });

  it("a leader on a READABLE class of a group they do not lead: the door's own 403, before a marker", async () => {
    getMemberAccess.mockResolvedValue(LEADER_ACCESS);
    const res = await preview(U.inv);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("not_allowed");
  });
});

// ── D4a ────────────────────────────────────────────────────────────────────────────────────────────────

describe("POST /api/app/v1/jovenes/classes (D4a)", () => {
  const create = async (body: unknown) => classesPOST(await req("/api/app/v1/jovenes/classes", "POST", body));

  it("builds the web's classBody with the member id and the token; class notices go to after()", async () => {
    writers.create.mockResolvedValue(okOutcome("rev-x", { holders: 1 }));
    const res = await create({ token: U.fresh, form: classForm() });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, rev: "rev-x" });
    expect(writers.create).toHaveBeenCalledWith(ME, "jovenes", {
      audience: { kind: "groups", groups: ["otro-nivel"] },
      date: "2027-01-12",
      time: "11:40",
      place: "Oasis Tepepan",
      title: "Cap 5",
      notes: null,
      published: false,
      seats: [{ role: "encargado", member: "m-anel" }],
      lesson: { series: "Romanos", track: "libro", done: false },
      token: U.fresh,
    });
    expect(afterCallbacks).toHaveLength(1);
    await afterCallbacks[0]();
    expect(sendClassNotices).toHaveBeenCalledWith({ holders: 1 });
  });

  it("refuses before any write: a group the leader does not plan, an unknown person, the web's check", async () => {
    getMemberAccess.mockResolvedValue(LEADER_ACCESS);
    expect((await create({ token: U.fresh, form: classForm({ group: "invencibles", responsable: { member: null, name: null } }) })).status).toBe(403);
    getMemberAccess.mockResolvedValue(ADMIN_ACCESS);
    expect((await create({ token: U.fresh, form: classForm({ responsable: { member: "x".repeat(20), name: null } }) })).status).toBe(400);
    const bad = await create({ token: U.fresh, form: classForm({ series: " " }) });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: "invalid_form", message: "Escribe el nombre del rol (por ejemplo, el libro)." });
    // member AND name, an unknown key, an upper-case token
    expect((await create({ token: U.fresh, form: classForm({ responsable: { member: tok("m-anel"), name: "Anel" } }) })).status).toBe(400);
    expect((await create({ token: U.fresh, form: { ...classForm(), extra: 1 } })).status).toBe(400);
    expect((await create({ token: U.fresh.toUpperCase(), form: classForm() })).status).toBe(400);
    expect(anyWriter()).toBe(false);
  });

  it("a repeat of a create that landed: 409 `already_created`", async () => {
    writers.create.mockResolvedValue(refusal(409, EVENT_ERROR.alreadyCreated));
    const res = await create({ token: U.fresh, form: classForm() });
    expect([res.status, (await res.json()).error]).toEqual([409, "already_created"]);
  });
});

// ── D4b ────────────────────────────────────────────────────────────────────────────────────────────────

describe("PATCH …/classes/[token] (D4b)", () => {
  const patch = async (token: string, body: unknown) => classPATCH(await req(`/api/app/v1/jovenes/classes/${token}`, "PATCH", body), ctx(token));

  it("keeps the stored responsable's key, writes under the shown rev", async () => {
    const res = await patch(U.c1, { rev: "rev-1", seenDate: "2026-12-15", form: classForm({ date: "2026-12-15", title: "Cap 2" }) });
    expect(res.status).toBe(200);
    expect(writers.update).toHaveBeenCalledWith(ME, "jovenes", U.c1, expect.objectContaining({ _rev: "rev-1", seats: [{ _key: "k1", role: "encargado", member: "m-anel" }] }));
  });

  it("a person who left (on the stored class) still saves unchanged", async () => {
    operationalFetch.mockResolvedValue(["m-anel", ME]);
    const res = await patch(U.c2, { rev: "rev-2", seenDate: "2026-12-29", form: classForm({ date: "2026-12-29", responsable: { member: tok("m-lu"), name: null, storedName: "Lu" } }) });
    expect(res.status).toBe(200);
  });

  it("stale before anything is reversed; non-class, group change and a leader's other group refused before a write", async () => {
    const stale = await patch(U.c1, { rev: "old", seenDate: "2026-12-15", form: classForm() });
    expect([stale.status, (await stale.json()).error]).toEqual([409, "stale"]);
    expect(operationalFetch).not.toHaveBeenCalled();
    expect((await patch(U.junta, { rev: "rev-8", seenDate: "2026-12-29", form: classForm() })).status).toBe(400);
    expect((await patch(U.c1, { rev: "rev-1", seenDate: "2026-12-15", form: classForm({ group: "invencibles" }) })).status).toBe(400);
    getMemberAccess.mockResolvedValue(LEADER_ACCESS);
    const other = await patch(U.inv, { rev: "rev-6", seenDate: "2026-12-16", form: classForm({ group: "invencibles" }) });
    expect([other.status, (await other.json()).error]).toEqual([403, "not_allowed"]);
    // Moved away from the date the phone showed: «cambió».
    getMemberAccess.mockResolvedValue(ADMIN_ACCESS);
    expect((await patch(U.c1, { rev: "rev-1", seenDate: "2026-12-16", form: classForm() })).status).toBe(409);
    expect(anyWriter()).toBe(false);
  });
});

// ── D4c ────────────────────────────────────────────────────────────────────────────────────────────────

describe("POST …/classes/[token]/done (D4c)", () => {
  const done = async (token: string, body: unknown) => donePOST(await req(`/api/app/v1/jovenes/classes/${token}/done`, "POST", body), ctx(token));

  it("the web's toggle body: the STORED lesson with `done` replaced", async () => {
    expect((await done(U.c1, { rev: "rev-1", seenDate: "2026-12-15", done: true })).status).toBe(200);
    expect(writers.update).toHaveBeenCalledWith(ME, "jovenes", U.c1, { _rev: "rev-1", lesson: { series: "Romanos", track: "libro", done: true } });
  });

  it("a gap row, a stale rev, a non-boolean: refused before a write", async () => {
    expect((await done(U.gap, { rev: "rev-3", seenDate: "2026-12-22", done: true })).status).toBe(400);
    expect((await done(U.c1, { rev: "old", seenDate: "2026-12-15", done: true })).status).toBe(409);
    expect((await done(U.c1, { rev: "rev-1", seenDate: "2026-12-15", done: "yes" })).status).toBe(400);
    expect(anyWriter()).toBe(false);
  });

  it("a leader on a readable class of a group they do not lead: 403 `not_allowed` before the writer", async () => {
    getMemberAccess.mockResolvedValue(LEADER_ACCESS);
    const other = await done(U.inv, { rev: "rev-6", seenDate: "2026-12-16", done: true });
    expect([other.status, (await other.json()).error]).toEqual([403, "not_allowed"]);
    expect(anyWriter()).toBe(false);
  });
});

// ── D4d ────────────────────────────────────────────────────────────────────────────────────────────────

const bookForm = (patch: Record<string, unknown> = {}) => ({
  group: "otro-nivel",
  series: "Hechos",
  firstChapter: 1,
  count: 12,
  firstDate: "2027-02-06",
  everyDays: 7,
  time: "11:40",
  place: "Oasis Tepepan",
  rotation: [{ member: tok("m-anel"), name: null }, { member: null, name: "Todos" }],
  published: false,
  ...patch,
});
const TOKENS = Array.from({ length: 12 }, (_, i) => `b0000000-0000-4000-8000-0000000000${String(i).padStart(2, "0")}`);

describe("POST …/classes/book (D4d, A3, A4)", () => {
  const book = async (body: unknown) => bookPOST(await req("/api/app/v1/jovenes/classes/book", "POST", body));

  it("one chunk of 10 from `from`, each row the web's classBody + its token + `announce: false`; then the rest", async () => {
    const first = await book({ form: bookForm(), tokens: TOKENS, from: 0 });
    expect(await first.json()).toEqual({ ok: true, created: 10 });
    expect(writers.create).toHaveBeenCalledTimes(10);
    expect(writers.create.mock.calls[0][2]).toEqual({
      audience: { kind: "groups", groups: ["otro-nivel"] },
      date: "2027-02-06",
      time: "11:40",
      place: "Oasis Tepepan",
      title: "Cap 1",
      notes: null,
      published: false,
      seats: [{ role: "encargado", member: "m-anel" }],
      lesson: { series: "Hechos", track: "libro", done: false },
      token: TOKENS[0],
      announce: false,
    });
    expect(writers.create.mock.calls[1][2]).toMatchObject({ date: "2027-02-13", title: "Cap 2", seats: [{ role: "encargado", name: "Todos" }], token: TOKENS[1] });
    writers.create.mockClear();
    const rest = await book({ form: bookForm(), tokens: TOKENS, from: 10 });
    expect(await rest.json()).toEqual({ ok: true, created: 12 });
    expect(writers.create.mock.calls.map((c) => (c[2] as { token: string }).token)).toEqual([TOKENS[10], TOKENS[11]]);
    // A book is quiet: nothing goes to after().
    expect(afterCallbacks).toHaveLength(0);
  });

  it("a repeat over rows that already landed counts them (`already_created`)", async () => {
    writers.create.mockResolvedValueOnce(refusal(409, EVENT_ERROR.alreadyCreated)).mockResolvedValueOnce(refusal(409, EVENT_ERROR.alreadyCreated));
    expect(await (await book({ form: bookForm(), tokens: TOKENS, from: 0 })).json()).toEqual({ ok: true, created: 10 });
  });

  it("a writer refusal mid-chunk stops there with `created` and the web's words", async () => {
    writers.create.mockResolvedValueOnce(okOutcome()).mockResolvedValueOnce(okOutcome()).mockResolvedValueOnce(refusal(400, "invalid_place"));
    const res = await book({ form: bookForm(), tokens: TOKENS, from: 0 });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false, created: 2, error: "invalid_place" });
    expect(writers.create).toHaveBeenCalledTimes(3);
  });

  it("a writer throw: 503 `unknown` with no `created` (the phone repeats the chunk)", async () => {
    writers.create.mockResolvedValueOnce(okOutcome()).mockRejectedValueOnce(new Error("boom"));
    const res = await book({ form: bookForm(), tokens: TOKENS, from: 0 });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, error: "unknown" });
  });

  it("refusals before any write carry no `created`: form, group, tokens, `from`", async () => {
    for (const body of [
      { form: bookForm({ series: "" }), tokens: TOKENS, from: 0 },
      { form: bookForm({ count: 61 }), tokens: TOKENS, from: 0 },
      { form: bookForm(), tokens: TOKENS.slice(1), from: 0 },
      { form: bookForm(), tokens: [...TOKENS.slice(1), TOKENS[0].toUpperCase()], from: 0 },
      { form: bookForm(), tokens: [...TOKENS.slice(1), TOKENS[1]], from: 0 },
      { form: bookForm(), tokens: TOKENS, from: 12 },
      { form: bookForm(), tokens: TOKENS, from: -1 },
      { form: bookForm(), tokens: TOKENS, from: 1.5 },
      { form: bookForm({ rotation: [] }), tokens: TOKENS, from: 0 },
    ]) {
      const res = await book(body);
      expect(res.status).toBe(400);
      expect(Object.hasOwn(await res.json(), "created")).toBe(false);
    }
    getMemberAccess.mockResolvedValue(LEADER_ACCESS);
    const other = await book({ form: bookForm({ group: "invencibles", rotation: [{ member: null, name: null }] }), tokens: TOKENS, from: 0 });
    expect(other.status).toBe(403);
    expect(anyWriter()).toBe(false);
  });

  it("A3: the deadline stops BEFORE a row, never the chunk's first; a retry from `created` finishes the book", async () => {
    const session = { sanityId: ME, access: ADMIN_ACCESS };
    let clock = 0;
    // Each create takes 20 s: rows 1, 2 and 3 run (0, 20, 40 s), the fourth would start past 50 s.
    const deps: ClassesDoorDeps = { ...defaultClassesDoorDeps(), now: () => clock };
    writers.create.mockImplementation(async () => {
      clock += 20_000;
      return okOutcome();
    });
    const body = (from: number) => new Request(`${ORIGIN}/x`, { method: "POST", body: JSON.stringify({ form: bookForm(), tokens: TOKENS, from }) });
    const first = await createBook(session, body(0), deps);
    expect(await first.response.json()).toEqual({ ok: true, created: 3 });
    let created = 3;
    while (created < 12) {
      clock = 0;
      const next = await createBook(session, body(created), deps);
      const json = (await next.response.json()) as { created: number };
      expect(json.created).toBeGreaterThan(created);
      created = json.created;
    }
    expect(writers.create.mock.calls.map((c) => (c[2] as { token: string }).token)).toEqual(TOKENS);
  });
});

// ── D4e ────────────────────────────────────────────────────────────────────────────────────────────────

describe("POST …/classes/[token]/shift (D4e)", () => {
  const shift = async (token: string, body: unknown) => shiftPOST(await req(`/api/app/v1/jovenes/classes/${token}/shift`, "POST", body), ctx(token));
  const BODY = { rev: "rev-1", seenDate: "2026-12-15", marker: U.marker, moves: [U.c1, U.c2, U.c3] };

  it("maps the previewed tokens to the ids the handshake compares, `rev` → `_rev`", async () => {
    writers.shift.mockResolvedValue(okOutcome("rev-s", { holders: 2 }));
    const res = await shift(U.c1, BODY);
    expect(res.status).toBe(200);
    expect(writers.shift).toHaveBeenCalledWith(ME, "jovenes", U.c1, {
      _rev: "rev-1",
      token: U.marker,
      ids: [`ministryEvent.${U.c1}`, `ministryEvent.${U.c2}`, `ministryEvent.${U.c3}`],
    });
    await afterCallbacks[0]();
    expect(sendClassNotices).toHaveBeenCalledWith({ holders: 2 });
  });

  it("the writer's 409 kinds keep their names: `shift_done` with its words, `shift_changed`, `stale`", async () => {
    writers.shift.mockResolvedValue(refusal(409, EVENT_ERROR.shiftDone));
    const done = await shift(U.c1, BODY);
    expect(await done.json()).toEqual({ ok: false, error: "shift_done", message: EVENT_ERROR.shiftDone });
    writers.shift.mockResolvedValue(refusal(409, EVENT_ERROR.shiftChanged));
    expect((await (await shift(U.c1, BODY)).json()).error).toBe("shift_changed");
    writers.shift.mockResolvedValue(refusal(409, EVENT_ERROR.stale));
    expect((await (await shift(U.c1, BODY)).json()).error).toBe("stale");
    expect(afterCallbacks).toHaveLength(0);
  });

  it("refused before the writer: a leader's other group, a bad marker, duplicate moves, a stale anchor", async () => {
    expect((await shift(U.c1, { ...BODY, marker: "nope" })).status).toBe(400);
    expect((await shift(U.c1, { ...BODY, moves: [U.c1, U.c1] })).status).toBe(400);
    expect((await shift(U.c1, { ...BODY, rev: "old" })).status).toBe(409);
    getMemberAccess.mockResolvedValue(LEADER_ACCESS);
    expect((await shift(U.inv, { ...BODY, rev: "rev-6", seenDate: "2026-12-16", moves: [U.inv] })).status).toBe(403);
    expect(anyWriter()).toBe(false);
  });
});

// ── D4f ────────────────────────────────────────────────────────────────────────────────────────────────

describe("POST …/classes/[token]/swap (D4f)", () => {
  const swap = async (token: string, body: unknown) => swapPOST(await req(`/api/app/v1/jovenes/classes/${token}/swap`, "POST", body), ctx(token));

  it("forwards both revisions in the writer's shape", async () => {
    const res = await swap(U.c1, { rev: "rev-1", seenDate: "2026-12-15", with: { token: U.c2, rev: "rev-2", seenDate: "2026-12-29" } });
    expect(res.status).toBe(200);
    expect(writers.swap).toHaveBeenCalledWith(ME, "jovenes", U.c1, { _rev: "rev-1", with: { token: U.c2, _rev: "rev-2" } });
  });

  it("the second class of a group the leader does not plan: 403 before the writer", async () => {
    getMemberAccess.mockResolvedValue(LEADER_ACCESS);
    const res = await swap(U.c1, { rev: "rev-1", seenDate: "2026-12-15", with: { token: U.inv, rev: "rev-6", seenDate: "2026-12-16" } });
    expect(res.status).toBe(403);
    expect(anyWriter()).toBe(false);
  });

  it("a stale second revision and a missing `seenDate`: refused before the writer", async () => {
    expect((await swap(U.c1, { rev: "rev-1", seenDate: "2026-12-15", with: { token: U.c2, rev: "old", seenDate: "2026-12-29" } })).status).toBe(409);
    expect((await swap(U.c1, { rev: "rev-1", seenDate: "2026-12-15", with: { token: U.c2, rev: "rev-2" } })).status).toBe(400);
    expect(anyWriter()).toBe(false);
  });
});

// ── The contract (D7) ──────────────────────────────────────────────────────────────────────────────────

// `native/contract/jovenes-classes-bodies.json`, built from the doors' real answers (regenerate after a deliberate
// change with `UPDATE_JOVENES_CLASSES_CONTRACT=1 npx vitest run app/appAuth/__tests__/jovenesClassesDoors.test.ts`).
// Tokens are minted under this test's own key, so the fixture's tokens name nobody in any deployment.
describe("contract fixture", () => {
  it("matches native/contract/jovenes-classes-bodies.json", async () => {
    const { readFileSync, writeFileSync } = await import("node:fs");
    const path = await import("node:path");
    const FIXTURE = path.resolve(__dirname, "../../../native/contract/jovenes-classes-bodies.json");
    const answer = async (res: Promise<Response>) => {
      const r = await res;
      return { status: r.status, body: (await r.json()) as unknown };
    };
    const classes = await answer(classesGET(await req("/api/app/v1/jovenes/classes?group=otro-nivel")));
    const shiftPreview = await answer(shiftGET(await req(`/api/app/v1/jovenes/classes/${U.c1}/shift`), ctx(U.c1)));
    // The marker is random; pin it for the golden.
    (shiftPreview.body as { marker: string }).marker = U.marker;
    const saved = await answer(classesPOST(await req("/api/app/v1/jovenes/classes", "POST", { token: U.fresh, form: classForm() })));
    const bookBody = (from: number) => ({ form: bookForm(), tokens: TOKENS, from });
    const bookFull = await answer(bookPOST(await req("/api/app/v1/jovenes/classes/book", "POST", bookBody(10))));
    writers.create.mockResolvedValueOnce(okOutcome()).mockResolvedValueOnce(refusal(400, "invalid_place"));
    const bookPartial = await answer(bookPOST(await req("/api/app/v1/jovenes/classes/book", "POST", bookBody(0))));
    const bookInvalid = await answer(bookPOST(await req("/api/app/v1/jovenes/classes/book", "POST", { form: bookForm({ series: "" }), tokens: TOKENS, from: 0 })));
    writers.shift.mockResolvedValue(refusal(409, EVENT_ERROR.shiftDone));
    const shiftDone = await answer(shiftPOST(await req(`/api/app/v1/jovenes/classes/${U.c1}/shift`, "POST", { rev: "rev-1", seenDate: "2026-12-15", marker: U.marker, moves: [U.c1] }), ctx(U.c1)));
    writers.shift.mockResolvedValue(refusal(409, EVENT_ERROR.shiftChanged));
    const shiftChanged = await answer(shiftPOST(await req(`/api/app/v1/jovenes/classes/${U.c1}/shift`, "POST", { rev: "rev-1", seenDate: "2026-12-15", marker: U.marker, moves: [U.c1] }), ctx(U.c1)));
    getMemberAccess.mockResolvedValue(LEADER_ACCESS);
    const notPlannable = await answer(classesGET(await req("/api/app/v1/jovenes/classes?group=invencibles")));
    const contract = {
      _comment:
        "J2b spec D7. GET /api/app/v1/jovenes/classes, GET …/classes/{token}/shift, POST …/classes, POST …/classes/book and the class doors' own refusals. Built by app/appAuth/__tests__/jovenesClassesDoors.test.ts from the real handlers. Regenerate with UPDATE_JOVENES_CLASSES_CONTRACT=1.",
      classes,
      shiftPreview,
      saved,
      bookFull,
      bookPartial,
      bookInvalid,
      shiftDone,
      shiftChanged,
      notPlannable,
    };
    const built = `${JSON.stringify(contract, null, 2)}\n`;
    if (process.env.UPDATE_JOVENES_CLASSES_CONTRACT === "1") writeFileSync(FIXTURE, built);
    expect(readFileSync(FIXTURE, "utf8")).toBe(built);
    for (const leak of ["ministryEvent", '"m-', "createdById", "memberId", "lesson"]) expect(built).not.toContain(leak);
  });
});
