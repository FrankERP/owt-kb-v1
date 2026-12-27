// app/utils/__tests__/outboxSweep.test.ts
//
// The sweep is one pipeline: gate, select, claim, classify, filter, group, send,
// consume. These tests exercise the SEMANTICS of that pipeline against fake
// clients — who is emailed, what the claim and the consume actually assert, and
// which notices survive — rather than the order in which mocks were touched.
//
// The one member read that runs as real GROQ here, the setlist listeners query, also runs on the
// sealed twin of its members (ADR-0095: each a bare stub plus a hidden profile), with the same
// recipients. The by-id member reads are hand-routed literals, so the seal cannot reach them here.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { evaluate, parse } from "groq-js";
import { SEAL_MODES, inMode, type SealMode } from "./__fixtures__/sealMembers";

// operationalClient/outboxSweep are `import "server-only"` guarded; neutralize
// the marker so the modules load under vitest's node environment.
vi.mock("server-only", () => ({}));

const operationalFetch = vi.fn();
const sendEmailMock = vi.fn();
const isDeliveryBlockedMock = vi.fn();
const patchCommit = vi.fn();
const txCommit = vi.fn();
const writeClientDelete = vi.fn();

interface RecordedPatch {
  id: string;
  rev: string;
  set: Record<string, unknown>;
}
interface RecordedTx {
  patches: RecordedPatch[];
  deletes: string[];
}

const claimPatches: RecordedPatch[] = [];
const transactions: RecordedTx[] = [];

interface FakePatch {
  ifRevisionId(rev: string): FakePatch;
  set(value: Record<string, unknown>): FakePatch;
  commit(): Promise<unknown>;
}

function fakePatch(record: RecordedPatch, onCommit?: () => Promise<unknown>): FakePatch {
  const p: FakePatch = {
    ifRevisionId(rev) {
      record.rev = rev;
      return p;
    },
    set(value) {
      Object.assign(record.set, value);
      return p;
    },
    commit() {
      return onCommit ? onCommit() : Promise.resolve(undefined);
    },
  };
  return p;
}

const writeClientPatch = vi.fn((id: string) => {
  const record: RecordedPatch = { id, rev: "", set: {} };
  return fakePatch(record, () => {
    claimPatches.push(record);
    return patchCommit(record);
  });
});

interface FakeTransaction {
  patch(id: string, build: (p: FakePatch) => FakePatch): FakeTransaction;
  delete(id: string): FakeTransaction;
  commit(): Promise<unknown>;
}

const writeClientTransaction = vi.fn(() => {
  const call: RecordedTx = { patches: [], deletes: [] };
  const tx: FakeTransaction = {
    patch(id, build) {
      const record: RecordedPatch = { id, rev: "", set: {} };
      build(fakePatch(record));
      call.patches.push(record);
      return tx;
    },
    delete(id) {
      call.deletes.push(id);
      writeClientDelete(id);
      return tx;
    },
    commit() {
      transactions.push(call);
      return txCommit(call);
    },
  };
  return tx;
});

vi.mock("@/sanity/lib/operationalClient", () => ({
  operationalClient: { fetch: (...a: unknown[]) => operationalFetch(...a) },
  rawIntegrityClient: { fetch: vi.fn() },
}));
vi.mock("@/sanity/lib/serverClient", () => ({
  serverClient: { fetch: vi.fn() },
  writeClient: {
    patch: (id: string) => writeClientPatch(id),
    transaction: () => writeClientTransaction(),
  },
}));
// Mirrors `email.ts`'s real value — the sweep sends in waves this wide. Inlined
// rather than referenced: `vi.mock` is hoisted above every const in this file.
vi.mock("@/app/utils/email", () => ({
  sendEmail: (...a: unknown[]) => sendEmailMock(...a),
  SEND_CONCURRENCY: 8, SEND_TIMEOUT_MS: 20_000,
}));
vi.mock("@/app/utils/deliveryFirewall", () => ({
  isDeliveryBlocked: (...a: unknown[]) => isDeliveryBlockedMock(...a),
}));

// N-P1 D11.4: stage 9 is stubbed here (it never runs without `routeDeadlineAt`);
// its own behaviour is `outboxFlushPush.test.ts`. These tests pin WHAT the sweep
// hands it: only the notices stage 8 deleted, and their lines before any filter.
const runFlushPushStageMock = vi.fn(async (..._a: unknown[]) => ({ ran: true, sends: 0 }));
vi.mock("@/app/utils/outboxFlushPush", () => ({
  runFlushPushStage: (...a: unknown[]) => runFlushPushStageMock(...a),
}));

import { EMAIL_LIMIT, SEND_BUDGET_MS, STAGE_8_RESERVE_MS, sweepOutbox } from "@/app/utils/outboxSweep";
import { SEND_CONCURRENCY, SEND_TIMEOUT_MS } from "@/app/utils/email";
import { priv } from "@/app/utils/memberPrivateGroq";

/** The leader-names read's distinguishing filter (through priv(), ADR-0095). */
const LEADER_NAMES_FRAGMENT = `defined(${priv("member_name")})`;

// ── Fixtures ────────────────────────────────────────────────────────────────

// 12:00 local in America/Mexico_City (UTC-6) on 2026-08-01, so "today" is
// unambiguous and every fixture service date is in the future.
const NOW = new Date("2026-08-01T18:00:00.000Z");

type Doc = Record<string, unknown>;

interface World {
  notices: Doc[];
  /** roleId → assigned member ids (the `assignedMemberRefsQuery` answer). */
  recipients: Record<string, string[]>;
  /** roleId → stored role document, or absent for a deleted role. */
  roles: Record<string, Doc>;
  /** `${setlistType}:${week}` → stored songs array. */
  weekendSongs: Record<string, Doc[]>;
  proposals: Record<string, Doc>;
  admins: string[];
  members: Record<string, Doc>;
  /** Whole `teamMembers` documents the listeners query runs over (ADR-0054).
   *  Separate from `members`, which answers the by-id reads, so a suite that
   *  never populates it keeps a participants-only audience. */
  team: Doc[];
  titles: Record<string, string>;
  /** The catalogue's own key of a song: what the app shows on a row with no `play_key`. */
  songKeys: Record<string, string>;
}

let world: World;
/** Every (query, params) pair the sweep issued, for contract assertions. */
let reads: { query: string; params: Doc }[];

function member(id: string, notifPrefs: Doc = {}): Doc {
  return { _id: id, email: `${id}@example.com`, alias: id, member_name: id, notifPrefs };
}

function members(ids: string[], notifPrefs: Doc = {}): Record<string, Doc> {
  return Object.fromEntries(ids.map((id) => [id, member(id, notifPrefs)]));
}

function ids(prefix: string, n: number): string[] {
  return Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);
}

function roleNotice(over: Doc = {}): Doc {
  return {
    _id: "outbox.role.aaa",
    _rev: "rev-role-1",
    kind: "role",
    subjectKey: "m1__r1",
    memberId: "m1",
    roleId: "r1",
    proposalId: null,
    serviceDate: "2026-08-09",
    roleType: "sunday_role",
    before: { beforeRoles: [] },
    knownRecipients: ["m1"],
    firstQueuedAt: "2026-08-01T17:00:00.000Z",
    notifyAfter: "2026-08-01T17:15:00.000Z",
    deadline: "2026-08-01T18:00:00.000Z",
    status: "pending",
    claimedAt: null,
    ...over,
  };
}

function setlistNotice(over: Doc = {}): Doc {
  return {
    _id: "outbox.setlist.bbb",
    _rev: "rev-setlist-1",
    kind: "setlist",
    subjectKey: "r2",
    memberId: null,
    roleId: "r2",
    proposalId: null,
    serviceDate: "2026-08-08",
    roleType: "saturday_role",
    before: { beforeSongs: [] },
    knownRecipients: [],
    firstQueuedAt: "2026-08-01T17:01:00.000Z",
    notifyAfter: "2026-08-01T17:16:00.000Z",
    deadline: "2026-08-01T18:01:00.000Z",
    status: "pending",
    claimedAt: null,
    ...over,
  };
}

function roleDoc(over: Doc = {}): Doc {
  return {
    _id: "r1",
    _type: "sunday_role",
    published: true,
    week: "2026-08-09",
    Lead: [{ _key: "l1", _ref: "m1" }],
    BGVs: [],
    Chorus: [],
    instruments: [],
    foh_team: [],
    ...over,
  };
}

function storedSong(ref: string, key = "G", medleyTag?: string): Doc {
  return { _key: `k-${ref}`, song: { _ref: ref }, play_key: key, ...(medleyTag ? { medley_tag: medleyTag } : {}) };
}

function snapshotRow(ref: string, key = "G"): Doc {
  return { _key: `s-${ref}`, ref, key };
}

function emptyWorld(): World {
  return {
    notices: [],
    recipients: {},
    roles: {},
    weekendSongs: {},
    proposals: {},
    admins: [],
    members: {},
    team: [],
    titles: {},
    songKeys: {},
  };
}

/**
 * A stored thread message, in the shape the routes actually append. WHOLE
 * objects, because `world.proposals` now feeds `groq-js`: the projection has to
 * do its own filtering and narrowing rather than being handed a pre-shaped row.
 */
const threadMessage = (kind: string, body: string, key: string) => ({
  _key: key,
  _type: "proposal_message",
  author: { _ref: kind === "lead_note" ? "lead-1" : "a1" },
  author_role: kind === "lead_note" ? "lead" : "admin",
  kind,
  body,
  at: "2026-08-08T10:00:00.000Z",
});

let msgKey = 0;
const note = (body: string) => threadMessage("lead_note", body, `k${++msgKey}`);
const adminNote = (body: string) => threadMessage("admin_change_request", body, `k${++msgKey}`);

/** A whole `setlistProposal`, for the query to project rather than replace. */
const proposalDoc = (over: Doc = {}): Doc => ({
  _id: "p1",
  _type: "setlistProposal",
  status: "pending",
  service_date: "2026-08-09",
  lead_notes: "",
  messages: [],
  ...over,
});

/** Which storage shape `runGroq` evaluates (set by the listeners suite; public everywhere else). */
const seal: { mode: SealMode } = { mode: "public" };

/** Executes a real query against an in-memory dataset, as Sanity would, in the current shape. */
async function runGroq(query: string, dataset: Doc[], params: Doc): Promise<unknown> {
  const value = await evaluate(parse(query), { dataset: inMode(seal.mode, dataset), params });
  return value.get();
}

/**
 * Routes the sweep's reads by their distinguishing shape. Deliberately strict:
 * an unrouted query throws rather than silently answering `null`, so a change to
 * the read contract surfaces as a failure instead of an empty sweep.
 */
function routeRead(query: string, params: Doc): unknown {
  const p = params as { roleId?: string; roleType?: string; setlistType?: string; week?: string; proposalId?: string; ids?: string[] };
  if (query.includes("notificationOutbox")) return world.notices;
  if (query.includes("array::unique")) return world.recipients[p.roleId ?? ""] ?? [];
  // The admin recipients read: its role filter goes through priv() (ADR-0095).
  if (query.includes('in ["super-admin","admin"]')) return world.admins;
  // EXECUTED, not hand-written. `world.proposals` holds whole documents and the
  // real `PROPOSAL_QUERY` runs over them with `groq-js`, so the projection and
  // the fixture cannot drift apart. Answering with a literal is what let this
  // suite stay green through a projection change for as long as it did: the
  // classifier would have been fed a shape the query no longer returns.
  if (query.includes("setlistProposal")) {
    const doc = world.proposals[p.proposalId ?? ""];
    // The roles ride along so `service_ref->` resolves the way Sanity resolves it.
    return doc ? runGroq(query, [doc, ...Object.values(world.roles)], params) : null;
  }
  if (query.includes('_type == "post"') && query.includes("_id, key }")) {
    return (p.ids ?? []).filter((id) => world.songKeys[id]).map((id) => ({ _id: id, key: world.songKeys[id] }));
  }
  if (query.includes('_type == "post"')) {
    return (p.ids ?? [])
      .filter((id) => world.titles[id] !== undefined)
      .map((id) => ({ _id: id, title: world.titles[id] }));
  }
  // The setlist listeners query (ADR-0054), EXECUTED like the proposal read: the
  // roles ride along so its `published != false` subquery resolves for real.
  if (query.includes("$everyone")) return runGroq(query, [...world.team, ...Object.values(world.roles)], params);
  if (query.includes("teamMembers")) {
    return (p.ids ?? []).map((id) => world.members[id]).filter(Boolean);
  }
  if (query.includes("$setlistType")) return world.weekendSongs[`${p.setlistType}:${p.week}`] ?? null;
  if (query.includes("foh_team")) return world.roles[p.roleId ?? ""] ?? null;
  throw new Error(`unrouted query: ${query}`);
}

function readsMatching(fragment: string): { query: string; params: Doc }[] {
  return reads.filter((r) => r.query.includes(fragment));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.clearAllMocks();
  claimPatches.length = 0;
  transactions.length = 0;
  world = emptyWorld();
  reads = [];
  seal.mode = "public";
  isDeliveryBlockedMock.mockReturnValue(false);
  // Every claim hands back the patched document, carrying the revision the
  // consume asserts. `outbox.<id>` keeps the returned revision distinguishable
  // from the one the SELECT read observed.
  patchCommit.mockImplementation(async (rec: RecordedPatch) => ({ _id: rec.id, _rev: `claimed-${rec.id}` }));
  txCommit.mockResolvedValue({ transactionId: "tx" });
  sendEmailMock.mockResolvedValue({ ok: true });
  operationalFetch.mockImplementation(async (query: string, params: Doc = {}) => {
    reads.push({ query, params });
    return routeRead(query, params);
  });
});

afterEach(() => {
  vi.useRealTimers();
});

// ── Tests ───────────────────────────────────────────────────────────────────

describe("sweepOutbox — the gate", () => {
  it("exits without touching the outbox when delivery is blocked", async () => {
    world.notices = [roleNotice()];
    world.roles = { r1: roleDoc() };
    world.recipients = { r1: ["m1"] };
    world.members = members(["m1"]);
    isDeliveryBlockedMock.mockReturnValue(true);

    const report = await sweepOutbox();

    expect(report.claimed).toBe(0);
    expect(writeClientPatch).not.toHaveBeenCalled();
    expect(writeClientDelete).not.toHaveBeenCalled();
    expect(operationalFetch).not.toHaveBeenCalled();
    expect(sendEmailMock).not.toHaveBeenCalled();
  });
});

describe("sweepOutbox — grouping and fan-out", () => {
  it("sends one email per recipient across several notices", async () => {
    // The whole point of the debounce: a member with a role change on Sunday and
    // a new setlist on Saturday gets ONE email with two sections.
    world.notices = [roleNotice(), setlistNotice({ knownRecipients: ["m1"] })];
    world.roles = {
      r1: roleDoc(),
      r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08", Lead: [{ _key: "l", _ref: "m1" }] }),
    };
    world.recipients = { r1: ["m1"], r2: ["m1"] };
    world.weekendSongs = { "saturdarSongs:2026-08-08": [storedSong("song1")] };
    world.titles = { song1: "Cuán grande es Él" };
    world.members = members(["m1"]);

    const report = await sweepOutbox();

    expect(report.claimed).toBe(2);
    expect(report.consumed).toBe(2);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(report.emailed).toBe(1);
    const sent = sendEmailMock.mock.calls[0][0] as { to: string; subject: string; html: string };
    expect(sent.to).toBe("m1@example.com");
    // Two lines in one email → the grouped subject, not either single subject.
    expect(sent.subject).toBe("Novedades de tus servicios");
    expect(sent.html).toContain("Nueva asignación");
    expect(sent.html).toContain("Setlist listo");
    expect(sent.html).toContain("Cuán grande es Él");
  });

  it("sends one email to every participant of a setlist notice", async () => {
    // The regression test for notify-one-participant-then-delete.
    const team = ids("m", 5);
    world.notices = [
      setlistNotice({ before: { beforeSongs: [snapshotRow("song1")] }, knownRecipients: team }),
    ];
    world.roles = { r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }) };
    world.recipients = { r2: team };
    world.weekendSongs = { "saturdarSongs:2026-08-08": [storedSong("song1"), storedSong("song2", "D")] };
    world.titles = { song1: "Santo", song2: "Digno" };
    world.members = members(team);

    const report = await sweepOutbox();

    expect(sendEmailMock).toHaveBeenCalledTimes(5);
    expect(report.emailed).toBe(5);
    // One notice, one consume — the fan-out does not multiply the delete.
    expect(report.claimed).toBe(1);
    expect(report.consumed).toBe(1);
    expect(writeClientDelete).toHaveBeenCalledTimes(1);
    const recipients = sendEmailMock.mock.calls.map((c) => (c[0] as { to: string }).to).sort();
    expect(recipients).toEqual(team.map((m) => `${m}@example.com`).sort());
    expect((sendEmailMock.mock.calls[0][0] as { subject: string }).subject).toContain("El setlist cambió");
  });

  it("never exceeds SEND_CONCURRENCY in flight, whatever that is set to", async () => {
    // The 2026-08-07 throughput defect. One send costs ~13 s against this mail
    // server — the probe put connect+AUTH at ~0.4 s of that, so the cost is the
    // message — and serialized that is ~220 s for a Sunday inside a 60 s
    // function. The sweep emailed one person and dropped sixteen, because stage 8
    // consumes whether or not stage 7 reached them.
    const team = ids("m", 12);
    world.notices = [setlistNotice({ knownRecipients: team })];
    world.roles = { r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }) };
    world.recipients = { r2: team };
    world.weekendSongs = { "saturdarSongs:2026-08-08": [storedSong("song1")] };
    world.titles = { song1: "Santo" };
    world.members = members(team);

    let inFlight = 0;
    let peakInFlight = 0;
    sendEmailMock.mockImplementation(async () => {
      inFlight++;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await Promise.resolve();
      inFlight--;
      return { ok: true };
    });

    const report = await sweepOutbox();

    expect(report.emailed).toBe(12);
    expect(report.unserved).toBe(0);
    // Asserted against the constant rather than a hard-coded width, because the
    // right width has moved twice: 8 produced ZERO deliveries against
    // mail.oasis.mx where serial produced one, so it went to 1; the sender then
    // moved to Gmail and it is 8 again as of 2026-08-27. Asserting the constant
    // means this row follows without editing.
    // The machinery must be correct at whatever value that turns out to be.
    const { SEND_CONCURRENCY } = await import("@/app/utils/email");
    expect(peakInFlight).toBe(Math.min(SEND_CONCURRENCY, 12));
  });

  it("introduces a recipient absent from knownRecipients", async () => {
    // A member added after the setlist was queued gets "Setlist listo", not a
    // diff against a list they never saw.
    world.notices = [
      setlistNotice({ before: { beforeSongs: [snapshotRow("song1")] }, knownRecipients: ["m1"] }),
    ];
    world.roles = { r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }) };
    // m2 (new to the service) is resolved first so the assertion is unambiguous.
    world.recipients = { r2: ["m2", "m1"] };
    world.weekendSongs = { "saturdarSongs:2026-08-08": [storedSong("song1"), storedSong("song2", "D")] };
    world.titles = { song1: "Santo", song2: "Digno" };
    world.members = members(["m1", "m2"]);

    await sweepOutbox();

    expect(sendEmailMock).toHaveBeenCalledTimes(2);
    expect((sendEmailMock.mock.calls[0][0] as { subject: string }).subject).toContain("Setlist listo");
    expect((sendEmailMock.mock.calls[1][0] as { subject: string }).subject).toContain("El setlist cambió");
  });

  it("tells the assignees of a deleted role that they no longer serve", async () => {
    // `roleExists: false`, never a fabricated `published: false` — the deleted
    // role rule lives outside the unpublish guard on purpose.
    world.notices = [roleNotice({ before: { beforeRoles: ["BGV"] } })];
    world.roles = {}; // the role document is gone
    world.recipients = {};
    world.members = members(["m1"]);

    const report = await sweepOutbox();

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect((sendEmailMock.mock.calls[0][0] as { subject: string }).subject).toContain("Ya no participas");
    expect(report.consumed).toBe(1);
  });

  it("drops a setlist notice whose live service date no longer matches its snapshot", async () => {
    world.notices = [setlistNotice({ knownRecipients: ["m1"] })];
    // The service moved a week: `before.songs` was captured against another week.
    world.roles = { r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-15" }) };
    world.recipients = { r2: ["m1"] };
    world.weekendSongs = { "saturdarSongs:2026-08-15": [storedSong("song1")] };
    world.titles = { song1: "Santo" };
    world.members = members(["m1"]);

    const report = await sweepOutbox();

    expect(sendEmailMock).not.toHaveBeenCalled();
    // Dropped, but still consumed — a notice with nothing to say is not immortal.
    expect(report.claimed).toBe(1);
    expect(report.consumed).toBe(1);
  });

  it("resolves departed song titles from the union of before- and after-refs", async () => {
    world.notices = [
      setlistNotice({ before: { beforeSongs: [snapshotRow("gone1")] }, knownRecipients: ["m1"] }),
    ];
    world.roles = { r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }) };
    world.recipients = { r2: ["m1"] };
    world.weekendSongs = { "saturdarSongs:2026-08-08": [storedSong("stay1")] };
    // `gone1` still has a title; `stay1` too. A ref with no title must not throw.
    world.titles = { gone1: "Se fue", stay1: "Sigue" };
    world.members = members(["m1"]);

    await sweepOutbox();

    const titleReads = readsMatching('_type == "post"');
    expect(titleReads).toHaveLength(1);
    expect(((titleReads[0].params as { ids: string[] }).ids ?? []).sort()).toEqual(["gone1", "stay1"]);
    const html = (sendEmailMock.mock.calls[0][0] as { html: string }).html;
    expect(html).toContain("Se fue");
    expect(html).toContain("Sigue");
  });

  it("renders a song whose document was deleted in the interim without failing", async () => {
    world.notices = [
      setlistNotice({ before: { beforeSongs: [snapshotRow("ghost")] }, knownRecipients: ["m1"] }),
    ];
    world.roles = { r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }) };
    world.recipients = { r2: ["m1"] };
    world.weekendSongs = { "saturdarSongs:2026-08-08": [storedSong("stay1")] };
    world.titles = { stay1: "Sigue" }; // `ghost` resolves to no title at all
    world.members = members(["m1"]);

    const report = await sweepOutbox();

    expect(report.emailed).toBe(1);
    expect((sendEmailMock.mock.calls[0][0] as { html: string }).html).toContain("Sigue");
  });
});

describe.each(SEAL_MODES)("sweepOutbox — setlist listeners beyond the participants (ADR-0054) (%s members)", (mode) => {
  beforeEach(() => {
    seal.mode = mode;
  });

  /** A whole `teamMembers` document, as the listeners query reads it. */
  const teamDoc = (id: string, over: Doc = {}): Doc => ({ _id: id, _type: "teamMembers", ...over });

  function saturdayWithSongs(): void {
    world.roles = { r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }) };
    world.recipients = { r2: ["m1"] };
    world.weekendSongs = { "saturdarSongs:2026-08-08": [storedSong("song1"), storedSong("song2", "D")] };
    world.titles = { song1: "Santo", song2: "Digno" };
  }

  const sentTo = () => sendEmailMock.mock.calls.map((c) => (c[0] as { to: string }).to).sort();
  const subjectFor = (to: string) =>
    (sendEmailMock.mock.calls.find((c) => (c[0] as { to: string }).to === to)?.[0] as { subject: string }).subject;

  it("sends «Setlist listo» to the whole worship team, serving or not", async () => {
    saturdayWithSongs();
    world.notices = [setlistNotice({ knownRecipients: ["m1"] })];
    world.team = [
      teamDoc("m1", { memberType: ["voz"] }),
      teamDoc("v1", { memberType: ["voz"] }),
      teamDoc("c1", { memberType: ["foh"] }),
      // No `ministries` is worship (absent ⇒ worship).
      teamDoc("w1", { memberType: ["instrumento"] }),
      // No Tipo: in no seat, but still on the team for this announcement.
      teamDoc("n1"),
      teamDoc("e1", { memberType: [] }),
      // No app access.
      teamDoc("d1", { memberType: ["voz"], disabled: true }),
      // Kids-only: not the worship team.
      teamDoc("k1", { ministries: ["kids"], memberType: ["voz"] }),
      // Accounts, not people.
      teamDoc("service-account-claude"),
      teamDoc("member-dev-verify"),
    ];
    world.members = members([
      "m1", "v1", "c1", "w1", "n1", "e1", "d1", "k1", "service-account-claude", "member-dev-verify",
    ]);

    const report = await sweepOutbox();

    expect(sentTo()).toEqual([
      "c1@example.com", "e1@example.com", "m1@example.com", "n1@example.com", "v1@example.com", "w1@example.com",
    ]);
    for (const to of sentTo()) expect(subjectFor(to)).toContain("Setlist listo");
    expect(report.consumed).toBe(1);
  });

  it("sends «El setlist cambió» to the participants and the console team only", async () => {
    saturdayWithSongs();
    world.notices = [
      setlistNotice({ before: { beforeSongs: [snapshotRow("song1")] }, knownRecipients: ["m1"] }),
    ];
    world.team = [
      teamDoc("m1", { memberType: ["voz"] }),
      teamDoc("v1", { memberType: ["voz", "instrumento"] }),
      teamDoc("c1", { memberType: ["foh"] }),
      teamDoc("c2", { memberType: ["instrumento", "foh"] }),
      // No Tipo: hears new setlists, not changes.
      teamDoc("n1"),
    ];
    world.members = members(["m1", "v1", "c1", "c2", "n1"]);

    await sweepOutbox();

    expect(sentTo()).toEqual(["c1@example.com", "c2@example.com", "m1@example.com"]);
    // A listener is not re-introduced by a change: they get the diff, like a participant.
    for (const to of sentTo()) expect(subjectFor(to)).toContain("El setlist cambió");
  });

  it("gives a draft service no listeners", async () => {
    saturdayWithSongs();
    world.roles.r2 = { ...world.roles.r2, published: false };
    world.notices = [setlistNotice({ knownRecipients: ["m1"] })];
    world.team = [teamDoc("v1", { memberType: ["voz"] }), teamDoc("c1", { memberType: ["foh"] })];
    world.members = members(["v1", "c1"]);

    await sweepOutbox();

    expect(sendEmailMock).not.toHaveBeenCalled();
    const listenerReads = readsMatching("$everyone");
    expect(listenerReads.length).toBeGreaterThan(0);
    // Gated at the query, not only by the classifier.
    for (const r of listenerReads) {
      expect(await runGroq(r.query, [...world.team, ...Object.values(world.roles)], r.params)).toEqual([]);
    }
  });

  it("does not re-announce to the team after an edit lands on a part-sent announcement", async () => {
    // The writer's re-queue cleared `servedRecipients`; `announcedRecipients`
    // survived it. v1/v2 were reached; v3 was not yet. The console member and the
    // participant hear the edit; v1/v2 do not get «Setlist listo» a second time.
    saturdayWithSongs();
    world.notices = [
      setlistNotice({ knownRecipients: ["m1"], servedRecipients: [], announcedRecipients: ["m1", "v1", "v2", "c1"] }),
    ];
    world.team = [
      teamDoc("m1", { memberType: ["voz"] }),
      teamDoc("v1", { memberType: ["voz"] }),
      teamDoc("v2", { memberType: ["voz"] }),
      teamDoc("v3", { memberType: ["voz"] }),
      teamDoc("c1", { memberType: ["foh"] }),
    ];
    world.members = members(["m1", "v1", "v2", "v3", "c1"]);

    await sweepOutbox();

    expect(sentTo()).toEqual(["c1@example.com", "m1@example.com", "v3@example.com"]);
  });

  it("records who the announcement reached when it re-pends the tail", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    saturdayWithSongs();
    world.notices = [
      setlistNotice({ knownRecipients: ["m1"], servedRecipients: ["v1"], announcedRecipients: ["v0", "v1"] }),
    ];
    world.team = [teamDoc("v1", { memberType: ["voz"] }), teamDoc("v2", { memberType: ["voz"] })];
    world.members = members(["m1", "v1", "v2"]);

    const report = await sweepOutbox({ sendBudgetMs: 0 });

    expect(report.repended).toBe(1);
    const repend = claimPatches.find((p) => p.set.status === "pending");
    expect(repend?.set.servedRecipients).toEqual(["v1"]);
    expect(repend?.set.announcedRecipients).toEqual(["v0", "v1"]);
    logSpy.mockRestore();
  });

  it("honours a listener's own setlist email opt-out", async () => {
    saturdayWithSongs();
    world.notices = [setlistNotice({ knownRecipients: ["m1"] })];
    world.team = [
      teamDoc("m1", { memberType: ["voz"] }),
      teamDoc("v1", { memberType: ["voz"] }),
      teamDoc("off1", { memberType: ["voz"] }),
    ];
    world.members = { ...members(["m1", "v1"]), ...members(["off1"], { emailSetlist: false }) };

    await sweepOutbox();

    expect(sentTo()).toEqual(["m1@example.com", "v1@example.com"]);
  });
});

describe("sweepOutbox — a worship night's song leaders", () => {
  // End to end, because the property lives in the STORED snapshot: the flush
  // side re-reads `beforeSongs` from Sanity, and a reader that dropped `leads`
  // there would compare a leaderless snapshot against a led live setlist.
  const team = ["m1", "m2", "m3"];
  const leadRef = (id: string) => ({ _key: `l-${id}`, _ref: id });

  function worshipNight(songs: Doc[]): void {
    world.notices = [
      setlistNotice({
        roleType: "special_role", roleId: "r9", subjectKey: "r9", serviceDate: "2026-08-08",
        before: { beforeSongs: [{ ...snapshotRow("song1"), leads: ["m1"] }] },
        knownRecipients: team,
      }),
    ];
    world.roles = {
      r9: roleDoc({
        _id: "r9", _type: "special_role", date: "2026-08-08", week: undefined, format: "worship_night",
        Lead: [leadRef("m1"), leadRef("m2")], songs,
      }),
    };
    world.recipients = { r9: team };
    world.titles = { song1: "Santo" };
    world.members = { ...members(team), m2: { ...member("m2"), alias: "Beto" } };
  }

  it("says nothing when the songs and their leaders are unchanged", async () => {
    worshipNight([{ ...storedSong("song1"), leads: [leadRef("m1")] }]);

    const report = await sweepOutbox();

    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(report.claimed).toBe(1);
    expect(report.consumed).toBe(1);
  });

  it("tells every participant when a song's leader changes, and names the new one", async () => {
    worshipNight([{ ...storedSong("song1"), leads: [leadRef("m2")] }]);

    const report = await sweepOutbox();

    expect(sendEmailMock).toHaveBeenCalledTimes(team.length);
    expect(report.emailed).toBe(team.length);
    const sent = sendEmailMock.mock.calls[0][0] as { subject: string; html: string };
    expect(sent.subject).toContain("El setlist cambió");
    expect(sent.html).toContain("— dirige Beto");
    // One names read, for who leads and who led, in the read stage.
    const nameReads = readsMatching(LEADER_NAMES_FRAGMENT);
    expect(nameReads).toHaveLength(1);
    expect((nameReads[0].params as { ids: string[] }).ids.sort()).toEqual(["m1", "m2"]);
  });

  it("tells every participant when every leader is cleared", async () => {
    worshipNight([storedSong("song1")]);

    const report = await sweepOutbox();

    expect(sendEmailMock).toHaveBeenCalledTimes(team.length);
    expect(report.emailed).toBe(team.length);
    expect((sendEmailMock.mock.calls[0][0] as { html: string }).html).not.toContain("— dirige");
    // Who led it before is still named, in «Qué cambió» (ADR-0106).
    expect(readsMatching(LEADER_NAMES_FRAGMENT)).toHaveLength(1);
  });

  it("still sends, without names, when the leader-names read fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    worshipNight([{ ...storedSong("song1"), leads: [leadRef("m2")] }]);
    // Only the leader-names read fails; the recipients' MEMBERS_QUERY still works.
    operationalFetch.mockImplementation(async (query: string, params: Doc = {}) => {
      reads.push({ query, params });
      if (query.includes(LEADER_NAMES_FRAGMENT)) throw new Error("names read down");
      return routeRead(query, params);
    });

    const report = await sweepOutbox();

    expect(sendEmailMock).toHaveBeenCalledTimes(team.length);
    expect(report.emailed).toBe(team.length);
    expect(report.failed).toBe(0);
    expect(report.skipped).toBe(0);
    expect(report.consumed).toBe(1);
    for (const call of sendEmailMock.mock.calls) {
      expect((call[0] as { html: string }).html).not.toContain("— dirige");
    }
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("notify_sweep_leader_names_failed"), expect.anything());
    // It was the names read that failed, not the sweep.
    expect(errorSpy).not.toHaveBeenCalledWith(expect.stringContaining("notify_sweep_failed"), expect.anything());
    errorSpy.mockRestore();
  });

  it("charges the leader-names read to the read phase, never to the send budget", async () => {
    // The names read costs 25 s here. Charged to the send stage, it alone would
    // exhaust a 20 s budget and nothing would go out; before `sendStartedAt` it
    // costs the budget nothing. The sweep deadline is lifted so only the send
    // budget can decide.
    worshipNight([{ ...storedSong("song1"), leads: [leadRef("m2")] }]);
    operationalFetch.mockImplementation(async (query: string, params: Doc = {}) => {
      reads.push({ query, params });
      if (query.includes(LEADER_NAMES_FRAGMENT)) vi.setSystemTime(new Date(Date.now() + 25_000));
      return routeRead(query, params);
    });

    const report = await sweepOutbox({ sendBudgetMs: 20_000, sweepDeadlineMs: 120_000 });

    expect(report.emailed).toBe(team.length);
    expect(report.unserved).toBe(0);
    expect((sendEmailMock.mock.calls[0][0] as { html: string }).html).toContain("— dirige Beto");
  });
});

describe("sweepOutbox — a special names itself", () => {
  // A camp: two sets on one day, one member seated in both. Without the name,
  // the sections of that member's one email read identically.
  const special = (id: string, serviceName: string, time: string) => roleDoc({
    _id: id, _type: "special_role", date: "2026-08-08", week: undefined,
    service_name: serviceName, time, songs: [storedSong("song1")],
  });

  function camp(): void {
    world.notices = [
      roleNotice({ _id: "outbox.role.s1", subjectKey: "m1__r21", roleId: "r21", roleType: "special_role", serviceDate: "2026-08-08" }),
      roleNotice({ _id: "outbox.role.s2", subjectKey: "m1__r22", roleId: "r22", roleType: "special_role", serviceDate: "2026-08-08" }),
      setlistNotice({ _id: "outbox.setlist.s1", subjectKey: "r21", roleId: "r21", roleType: "special_role", serviceDate: "2026-08-08", knownRecipients: ["m1"] }),
    ];
    world.roles = { r21: special("r21", "CAMP - Set 1", "09:00"), r22: special("r22", "CAMP - Set 2", "12:30") };
    world.recipients = { r21: ["m1"], r22: ["m1"] };
    world.titles = { song1: "Santo" };
    world.members = members(["m1"]);
  }

  it("heads every section with the set's own name and time", async () => {
    camp();

    const report = await sweepOutbox();

    expect(report.emailed).toBe(1);
    const sent = sendEmailMock.mock.calls[0][0] as { subject: string; html: string };
    expect(sent.subject).toBe("Novedades de tus servicios");
    expect(sent.html).toContain("Nueva asignación — Sábado 8 ago · CAMP - Set 1 · 09:00");
    expect(sent.html).toContain("Nueva asignación — Sábado 8 ago · CAMP - Set 2 · 12:30");
    expect(sent.html).toContain("Setlist listo — Sábado 8 ago · CAMP - Set 1 · 09:00");
  });

  it("asks Sanity for the name and time in the role read itself", async () => {
    // The harness answers the role read with the whole fixture, so a projection
    // that dropped the fields would still pass the test above. Run the query the
    // sweep actually issued against that fixture, as Sanity would.
    camp();

    await sweepOutbox();

    const roleRead = reads.find((r) => r.query.includes("foh_team") && !r.query.includes("array::unique"));
    expect(roleRead).toBeDefined();
    const projected = await runGroq(roleRead!.query, [world.roles.r21], roleRead!.params);
    expect(projected).toMatchObject({ service_name: "CAMP - Set 1", time: "09:00" });
  });

  it("still marks a deleted special as a special", async () => {
    world.notices = [
      roleNotice({ subjectKey: "m1__r29", roleId: "r29", roleType: "special_role", serviceDate: "2026-08-08", before: { beforeRoles: ["Líder"] } }),
    ];
    world.members = members(["m1"]);

    await sweepOutbox();

    expect((sendEmailMock.mock.calls[0][0] as { subject: string }).subject)
      .toBe("Ya no participas — Sábado 8 ago · Servicio especial");
  });

  describe("a proposal thread («Mensajes de la propuesta»)", () => {
    const threadNotice = (): Doc => ({
      ...roleNotice(),
      _id: "outbox.leadnotes.sp",
      _rev: "rev-notes-sp",
      kind: "leadNotes",
      subjectKey: "p9",
      memberId: null,
      roleId: null,
      roleType: null,
      proposalId: "p9",
      serviceDate: "2026-08-08",
      before: { beforeNotes: "", beforeMessageCount: 0 },
      knownRecipients: [],
    });
    const proposalFor = (over: Doc): Doc =>
      proposalDoc({ _id: "p9", service_date: "2026-08-08", messages: [note("Ensayo 7pm")], ...over });

    beforeEach(() => {
      world.notices = [threadNotice()];
      world.admins = ["a1"];
      world.members = members(["a1"]);
    });

    const subject = () => (sendEmailMock.mock.calls[0][0] as { subject: string }).subject;

    it("names the special the proposal is for, read through its service_ref", async () => {
      world.roles = { r21: special("r21", "CAMP - Set 1", "09:00"), r22: special("r22", "CAMP - Set 2", "12:30") };
      world.proposals = { p9: proposalFor({ service_type: "special", service_ref: { _type: "reference", _ref: "r22" } }) };

      await sweepOutbox();

      expect(subject()).toBe("Mensajes de la propuesta — Sábado 8 ago · CAMP - Set 2 · 12:30");
    });

    it("still marks a special proposal whose service cannot be read", async () => {
      world.proposals = { p9: proposalFor({ service_type: "special", service_ref: { _type: "reference", _ref: "gone" } }) };

      await sweepOutbox();

      expect(subject()).toBe("Mensajes de la propuesta — Sábado 8 ago · Servicio especial");
    });

    it("trusts the referenced service over a stale service_type, both ways", async () => {
      // The two cannot disagree today (service_type is rewritten from the role on
      // every save); if they ever do, the document the proposal points at wins.
      world.roles = { r21: special("r21", "CAMP - Set 1", "09:00"), r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }) };
      world.proposals = { p9: proposalFor({ service_type: "sunday", service_ref: { _type: "reference", _ref: "r21" } }) };
      await sweepOutbox();
      expect(subject()).toBe("Mensajes de la propuesta — Sábado 8 ago · CAMP - Set 1 · 09:00");

      sendEmailMock.mockClear();
      world.notices = [threadNotice()];
      world.proposals = { p9: proposalFor({ service_type: "special", service_ref: { _type: "reference", _ref: "r2" } }) };
      await sweepOutbox();
      expect(subject()).toBe("Mensajes de la propuesta — Sábado 8 ago");
    });

    it("leaves a weekend proposal's header exactly as it was", async () => {
      world.roles = { r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }) };
      world.proposals = { p9: proposalFor({ service_type: "saturday", service_ref: { _type: "reference", _ref: "r2" } }) };

      await sweepOutbox();

      expect(subject()).toBe("Mensajes de la propuesta — Sábado 8 ago");
    });
  });
});

describe("sweepOutbox — selection bounds the recipient union", () => {
  it("does not treat a 20-recipient setlist notice as oversized", async () => {
    // Regression for the 12-vs-20 defect: a Sunday service routinely has 12-20
    // seats, so "taken alone" must be exceptional, not the normal path.
    const team = ids("m", 20);
    world.notices = [setlistNotice({ knownRecipients: team })];
    world.roles = { r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }) };
    world.recipients = { r2: team };
    world.weekendSongs = { "saturdarSongs:2026-08-08": [storedSong("song1")] };
    world.titles = { song1: "Santo" };
    world.members = members(team);

    const report = await sweepOutbox();

    expect(report.deferred).toBe(0);
    expect(report.claimed).toBe(1);
    expect(sendEmailMock).toHaveBeenCalledTimes(20);
  });

  it("defers a second notice whose recipients would exceed the budget", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    world.notices = [
      setlistNotice({ _id: "outbox.setlist.a", roleId: "r2", subjectKey: "r2", knownRecipients: ["m1", "m2"] }),
      setlistNotice({ _id: "outbox.setlist.b", _rev: "rev-setlist-2", roleId: "r3", subjectKey: "r3", knownRecipients: ["m3", "m4"] }),
    ];
    world.roles = {
      r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }),
      r3: roleDoc({ _id: "r3", _type: "saturday_role", week: "2026-08-08" }),
    };
    world.recipients = { r2: ["m1", "m2"], r3: ["m3", "m4"] };
    world.weekendSongs = { "saturdarSongs:2026-08-08": [storedSong("song1")] };
    world.titles = { song1: "Santo" };
    world.members = members(ids("m", 4));

    const report = await sweepOutbox({ emailLimit: 3 });

    expect(report.deferred).toBe(1);
    expect(report.claimed).toBe(1);
    expect(claimPatches.map((c) => c.id)).toEqual(["outbox.setlist.a"]);
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("deferred"));
    logSpy.mockRestore();
  });

  it("takes a single oversized notice alone rather than truncating it", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const team = ids("m", 4);
    world.notices = [
      setlistNotice({ _id: "outbox.setlist.a", roleId: "r2", subjectKey: "r2", knownRecipients: team }),
      roleNotice({ _id: "outbox.role.b" }),
    ];
    world.roles = {
      r1: roleDoc(),
      r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }),
    };
    world.recipients = { r2: team, r1: ["m1"] };
    world.weekendSongs = { "saturdarSongs:2026-08-08": [storedSong("song1")] };
    world.titles = { song1: "Santo" };
    world.members = members(team);

    const report = await sweepOutbox({ emailLimit: 2 });

    // Its own recipients exceed the budget, so it is taken ALONE — never split.
    expect(report.claimed).toBe(1);
    expect(claimPatches.map((c) => c.id)).toEqual(["outbox.setlist.a"]);
    expect(report.deferred).toBe(1);
    expect(sendEmailMock).toHaveBeenCalledTimes(4);
    logSpy.mockRestore();
  });
});

describe("sweepOutbox — claim and consume", () => {
  it("claims with a revision-asserting patch commit, one per notice", async () => {
    world.notices = [roleNotice()];
    world.roles = { r1: roleDoc() };
    world.recipients = { r1: ["m1"] };
    world.members = members(["m1"]);

    await sweepOutbox();

    expect(writeClientPatch).toHaveBeenCalledTimes(1);
    expect(claimPatches).toHaveLength(1);
    expect(claimPatches[0].id).toBe("outbox.role.aaa");
    // The revision the SELECT read observed.
    expect(claimPatches[0].rev).toBe("rev-role-1");
    expect(claimPatches[0].set.status).toBe("sending");
    expect(claimPatches[0].set.claimedAt).toBe(NOW.toISOString());
  });

  it("consumes with a revision-asserting no-op patch plus the delete in one transaction", async () => {
    world.notices = [roleNotice()];
    world.roles = { r1: roleDoc() };
    world.recipients = { r1: ["m1"] };
    world.members = members(["m1"]);

    await sweepOutbox();

    expect(transactions).toHaveLength(1);
    const tx = transactions[0];
    expect(tx.deletes).toEqual(["outbox.role.aaa"]);
    expect(tx.patches).toHaveLength(1);
    // `delete()` takes no precondition, so the guard is the patch — and it
    // asserts the revision the CLAIM returned, not the one SELECT saw.
    expect(tx.patches[0].id).toBe("outbox.role.aaa");
    expect(tx.patches[0].rev).toBe("claimed-outbox.role.aaa");
    expect(tx.patches[0].set).toEqual({ status: "sending" });
  });

  it("skips a notice whose claim fails, and claims the rest", async () => {
    world.notices = [roleNotice(), roleNotice({ _id: "outbox.role.b", _rev: "rev-role-2", memberId: "m2", subjectKey: "m2__r1" })];
    world.roles = { r1: roleDoc({ Lead: [{ _key: "l1", _ref: "m1" }, { _key: "l2", _ref: "m2" }] }) };
    world.recipients = { r1: ["m1", "m2"] };
    world.members = members(["m1", "m2"]);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    patchCommit.mockRejectedValueOnce(Object.assign(new Error("conflict"), { statusCode: 409 }));

    const report = await sweepOutbox();

    // One conflict drops only that notice — it never aborts the sweep.
    expect(report.claimed).toBe(1);
    expect(report.consumed).toBe(1);
    expect(writeClientDelete).toHaveBeenCalledTimes(1);
    expect(writeClientDelete).toHaveBeenCalledWith("outbox.role.b");
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect((sendEmailMock.mock.calls[0][0] as { to: string }).to).toBe("m2@example.com");
    errSpy.mockRestore();
  });

  it("sends nothing when every claim fails", async () => {
    world.notices = [roleNotice()];
    world.roles = { r1: roleDoc() };
    world.recipients = { r1: ["m1"] };
    world.members = members(["m1"]);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    patchCommit.mockRejectedValueOnce(Object.assign(new Error("conflict"), { statusCode: 409 }));

    const report = await sweepOutbox();

    expect(report.claimed).toBe(0);
    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(writeClientDelete).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it("leaves a notice re-pended during the send undeleted, and reports it", async () => {
    world.notices = [roleNotice()];
    world.roles = { r1: roleDoc() };
    world.recipients = { r1: ["m1"] };
    world.members = members(["m1"]);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    txCommit.mockRejectedValueOnce(Object.assign(new Error("stale"), { statusCode: 409 }));

    const report = await sweepOutbox();

    expect(report.claimed).toBe(1);
    expect(report.emailed).toBe(1);
    // The revision assertion lost: the notice survives to be re-classified.
    expect(report.consumed).toBe(0);
    errSpy.mockRestore();
  });

  it("consumes the batch even when a send fails", async () => {
    world.notices = [roleNotice()];
    world.roles = { r1: roleDoc() };
    world.recipients = { r1: ["m1"] };
    world.members = members(["m1"]);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    sendEmailMock.mockResolvedValue({ ok: false, error: "bad address" });

    const report = await sweepOutbox();

    expect(writeClientDelete).toHaveBeenCalled();
    expect(report.consumed).toBe(1);
    expect(report.emailed).toBe(0);
    // COUNTED. The notice is consumed either way — `sendOne` marks a recipient
    // attempted before awaiting, so the at-most-once contract holds and `lost`
    // cannot see this. Before `failed` existed the only trace was one error log,
    // and the flush workflow gates on the REPORT, so a throttled wave of eight
    // destroyed eight notifications while the job stayed green.
    expect(report.failed).toBe(1);
    expect(report.lost).toBe(0);
    errSpy.mockRestore();
  });

  it("counts a recipient discharged without any send attempt", async () => {
    // The other silent path, and it said nothing at all before: a member with no
    // email address returned early from `sendOne`, was consumed like everyone
    // else, and was indistinguishable in the report from one who was mailed.
    // A SETLIST notice, because a `role` notice resolves to its single
    // `memberId` and cannot express two recipients at all.
    world.notices = [setlistNotice()];
    world.roles = { r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }) };
    world.recipients = { r2: ["m1", "m2"] };
    world.members = { m1: member("m1"), m2: { ...member("m2"), email: "" } };
    world.weekendSongs = { "saturdarSongs:2026-08-08": [storedSong("song1")] };
    world.titles = { song1: "Santo" };

    const report = await sweepOutbox();

    expect(report.emailed).toBe(1);
    expect(report.skipped).toBe(1);
    expect(report.failed).toBe(0);
    // Still consumed, and still not `lost` — the point is visibility, not a
    // change to the consume contract, which spec §1 says must be designed
    // deliberately rather than discovered here.
    expect(report.consumed).toBe(1);
    expect(report.lost).toBe(0);
  });

  it("counts a RENDER failure, the last path that had no counter at all", async () => {
    // `buildGroupedEmail` throwing left a recipient consumed with no counter in
    // ANY bucket: already in `attemptedRecipientIds`, so not `lost`; never
    // reaching the send, so neither `emailed` nor `failed`. Attempted and not
    // delivered is exactly `failed`.
    world.notices = [roleNotice()];
    world.roles = { r1: roleDoc() };
    world.recipients = { r1: ["m1"] };
    world.members = members(["m1"]);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const mod = await import("@/app/utils/notificationEmail");
    const spy = vi.spyOn(mod, "buildGroupedEmail").mockImplementation(() => {
      throw new Error("render exploded");
    });

    const report = await sweepOutbox();

    expect(report.failed).toBe(1);
    expect(report.emailed).toBe(0);
    expect(report.lost).toBe(0);
    // Still consumed — the contract is unchanged; only the silence is fixed.
    expect(report.consumed).toBe(1);
    spy.mockRestore();
    errSpy.mockRestore();
  });

  it("separates a failed send from a skipped recipient in one sweep", async () => {
    // Both at once, because the two were previously the same invisible thing:
    // `emailed` lower than the recipient count, with no way to tell which.
    world.notices = [setlistNotice()];
    world.roles = { r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }) };
    world.recipients = { r2: ["m1", "m2"] };
    world.members = { m1: member("m1"), m2: { ...member("m2"), email: "" } };
    world.weekendSongs = { "saturdarSongs:2026-08-08": [storedSong("song1")] };
    world.titles = { song1: "Santo" };
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    sendEmailMock.mockResolvedValue({ ok: false, error: "throttled" });

    const report = await sweepOutbox();

    expect(report.emailed).toBe(0);
    expect(report.failed).toBe(1);
    expect(report.skipped).toBe(1);
    errSpy.mockRestore();
  });

  it("consumes a notice whose classification throws", async () => {
    world.notices = [roleNotice()];
    world.recipients = { r1: ["m1"] };
    world.members = members(["m1"]);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    // The role read blows up AFTER the claim has already been taken.
    let seen = 0;
    operationalFetch.mockImplementation(async (query: string, params: Doc = {}) => {
      reads.push({ query, params });
      if (query.includes("foh_team") && seen++ === 0) throw new Error("content lake down");
      return routeRead(query, params);
    });

    const report = await sweepOutbox();

    expect(report.claimed).toBe(1);
    expect(report.consumed).toBe(1);
    expect(sendEmailMock).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });
});

describe("sweepOutbox — due-ness, preferences and the send budget", () => {
  it("does not claim a notice whose lease has not expired", async () => {
    world.notices = [
      roleNotice({ status: "sending", claimedAt: NOW.toISOString(), notifyAfter: "2026-08-01T17:15:00.000Z" }),
    ];
    world.roles = { r1: roleDoc() };
    world.recipients = { r1: ["m1"] };
    world.members = members(["m1"]);

    const report = await sweepOutbox();

    expect(report.claimed).toBe(0);
    expect(report.deferred).toBe(0);
    expect(writeClientPatch).not.toHaveBeenCalled();
  });

  it("filters lines by their own preference and sends nothing when none survive", async () => {
    // A setlist notice whose only participant set emailSetlist:false is consumed,
    // not left immortal.
    world.notices = [setlistNotice({ knownRecipients: ["m1"] })];
    world.roles = { r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }) };
    world.recipients = { r2: ["m1"] };
    world.weekendSongs = { "saturdarSongs:2026-08-08": [storedSong("song1")] };
    world.titles = { song1: "Santo" };
    world.members = members(["m1"], { emailSetlist: false });

    const report = await sweepOutbox();

    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(writeClientDelete).toHaveBeenCalled();
    expect(report.consumed).toBe(1);
  });

  it("honours the legacy notifPrefs.email opt-out through wantsNotification", async () => {
    world.notices = [roleNotice()];
    world.roles = { r1: roleDoc() };
    world.recipients = { r1: ["m1"] };
    world.members = members(["m1"], { email: false });

    const report = await sweepOutbox();

    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(report.consumed).toBe(1);
  });

  it("stops sending at the wall-clock budget and re-pends instead of consuming", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    world.notices = [roleNotice()];
    world.roles = { r1: roleDoc() };
    world.recipients = { r1: ["m1"] };
    world.members = members(["m1"]);

    const report = await sweepOutbox({ sendBudgetMs: 0 });

    expect(report.unserved).toBeGreaterThan(0);
    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(writeClientDelete).not.toHaveBeenCalled();
    expect(report.consumed).toBe(0);
    expect(report.repended).toBe(1);
    // BOTH halves of the destroyed-mail gate, not just `lost`. Layer 2 raises
    // that alarm on every admin write, and it stays silent during ordinary
    // editing only because budget exhaustion moves neither of these. Asserting
    // one and not the other would let the premise half-break unnoticed.
    expect(report.lost).toBe(0);
    expect(report.failed).toBe(0);
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("unserved"));
    logSpy.mockRestore();
  });

  it("charges the budget for the send stage only, never for the read phase", async () => {
    // The defect this pins: the clock used to start before the due-notices
    // fetch, the per-notice recipient reads, the claim commits and
    // classification — so a slow read phase spent the whole budget, every email
    // was dropped, and stage 8 consumed the batch anyway. Permanently.
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    world.notices = [roleNotice()];
    world.roles = { r1: roleDoc() };
    world.recipients = { r1: ["m1"] };
    world.members = members(["m1"]);
    // Every read costs 3 s of wall clock — together, more than the send budget
    // below, so a budget that charged for reads would have nothing left.
    operationalFetch.mockImplementation(async (query: string, params: Doc = {}) => {
      reads.push({ query, params });
      vi.setSystemTime(new Date(Date.now() + 3_000));
      return routeRead(query, params);
    });

    // 20 s, not the 1 s this once used: stage 7 now admits a wave only if the
    // worst case (SEND_TIMEOUT_MS, 20 s) fits in what remains, so a budget under
    // that admits nothing at all and would prove the opposite of the point. The
    // read phase still costs more than this budget, which is what matters here.
    const report = await sweepOutbox({ sendBudgetMs: 20_000 });

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(report.emailed).toBe(1);
    expect(report.unserved).toBe(0);
    logSpy.mockRestore();
  });

  it("reads one subject once, however many notices share it", async () => {
    // Notices are one per (member, subject), so a batch is many notices over few
    // subjects. Unmemoized this was one round trip PER NOTICE for the same
    // document — the read phase, not the sends, is what pushed the 2026-08-06
    // backlog past the sweep deadline.
    world.notices = [
      roleNotice({ _id: "n1", memberId: "m1" }),
      roleNotice({ _id: "n2", memberId: "m2" }),
      roleNotice({ _id: "n3", memberId: "m3" }),
    ];
    world.roles = { r1: roleDoc() };
    world.recipients = { r1: ["m1", "m2", "m3"] };
    world.members = members(["m1", "m2", "m3"]);

    const report = await sweepOutbox();

    expect(report.claimed).toBe(3);
    const roleReads = reads.filter((r) => r.params.roleId === "r1" && r.query.includes("foh_team"));
    expect(roleReads).toHaveLength(1);
  });

  it("stops sending at the sweep's own deadline and re-pends so the next sweep can finish", async () => {
    // The 2026-08-06 stall, in one test. Not charging the read phase to the send
    // budget is correct for §1's inequality and fatal on its own: reads plus a
    // full send budget can reach the hosting route's maxDuration, the process is
    // killed before stage 8, the claims outlive it, the 5-minute lease re-offers
    // the SAME batch, and the next sweep dies in the same place — forever. The
    // second clock exists so the sweep gives up sending while it can still
    // discharge — and unserved recipients are re-pended, not destroyed.
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    world.notices = [roleNotice()];
    world.roles = { r1: roleDoc() };
    world.recipients = { r1: ["m1"] };
    world.members = members(["m1"]);
    // A read phase slow enough to pass the sweep deadline before stage 7 starts.
    // The send budget's own clock has not started, so only the sweep clock can
    // stop this — which is exactly the case that used to be unguarded.
    operationalFetch.mockImplementation(async (query: string, params: Doc = {}) => {
      reads.push({ query, params });
      vi.setSystemTime(new Date(Date.now() + 20_000));
      return routeRead(query, params);
    });

    const report = await sweepOutbox();

    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(report.unserved).toBe(1);
    expect(writeClientDelete).not.toHaveBeenCalled();
    expect(report.consumed).toBe(0);
    expect(report.repended).toBe(1);
    expect(report.lost).toBe(0);

    const stopped = logSpy.mock.calls
      .map(([line]) => JSON.parse(String(line)) as Record<string, unknown>)
      .find((entry) => entry.event === "notify_sweep_send_budget_exhausted");
    expect(stopped?.stoppedBy).toBe("sweep_deadline");
    logSpy.mockRestore();
  });

  it("claims in waves, so a large batch does not spend the budget taking ownership", async () => {
    // 2026-08-07: a 27-notice claim took 27.7 s of a 45 s sweep, stage 7 was
    // refused its first wave, and the batch was consumed with `emailed: 0` —
    // the sweep spent its life taking ownership of work it then had no time to
    // do. A monthly role publish is the large-batch case BY DESIGN, so this is
    // the normal path, not an edge one.
    const team = ids("m", 16);
    world.notices = team.map((m, i) => roleNotice({ _id: `n${i}`, memberId: m }));
    world.roles = { r1: roleDoc() };
    world.recipients = { r1: team };
    world.members = members(team);

    let inFlight = 0;
    let peakInFlight = 0;
    patchCommit.mockImplementation(async () => {
      inFlight++;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await Promise.resolve();
      inFlight--;
      return { _rev: "rev-claimed" };
    });

    const report = await sweepOutbox();

    expect(report.claimed).toBe(16);
    // Serially this peaks at 1, which is the defect.
    expect(peakInFlight).toBeGreaterThan(1);
    expect(peakInFlight).toBeLessThanOrEqual(8);
  });

  it("abandons a selection it ran out of time to serve, rather than claiming it", async () => {
    // Claiming is what commits a notice to deletion. A sweep that reaches the
    // deadline during SELECTION is already too slow to send, so claiming there
    // hands stage 4 work it cannot classify — and stage 8 deletes it regardless.
    // Unclaimed notices are simply still pending, so this path costs a delay and
    // cannot cost a notification.
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    world.notices = [roleNotice({ _id: "n1", memberId: "m1" }), roleNotice({ _id: "n2", memberId: "m2" })];
    world.roles = { r1: roleDoc() };
    world.recipients = { r1: ["m1", "m2"] };
    world.members = members(["m1", "m2"]);
    // The due-notices read alone blows the sweep deadline.
    operationalFetch.mockImplementation(async (query: string, params: Doc = {}) => {
      reads.push({ query, params });
      vi.setSystemTime(new Date(Date.now() + 46_000));
      return routeRead(query, params);
    });

    const report = await sweepOutbox();

    expect(report.claimed).toBe(0);
    expect(writeClientPatch).not.toHaveBeenCalled();
    expect(writeClientDelete).not.toHaveBeenCalled();
    // Nothing destroyed — everything is still waiting for the next sweep.
    expect(report.deferred).toBeGreaterThan(0);
    logSpy.mockRestore();
  });

  it("counts a tail it could not classify as unserved, and re-pends it", async () => {
    // An unclassified notice produces no line, never reaches stage 7's entries,
    // and must not be deleted — it is re-pended for the next sweep.
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const team = ids("m", 4);
    world.notices = team.map((m, i) => roleNotice({ _id: `n${i}`, memberId: m }));
    world.roles = { r1: roleDoc() };
    world.recipients = { r1: team };
    world.members = members(team);

    // Reads are fast enough to select and claim; classification then runs out of
    // clock on its very first notice.
    let classifyReads = 0;
    operationalFetch.mockImplementation(async (query: string, params: Doc = {}) => {
      reads.push({ query, params });
      if (query.includes("foh_team") && classifyReads++ === 0) {
        vi.setSystemTime(new Date(Date.now() + 46_000));
      }
      return routeRead(query, params);
    });

    const report = await sweepOutbox();

    expect(report.claimed).toBe(4);
    expect(report.consumed).toBe(0);
    expect(report.repended).toBe(4);
    expect(report.lost).toBe(0);
    expect(report.emailed).toBe(0);
    expect(report.emailed + report.unserved).toBe(report.claimed);
    logSpy.mockRestore();
  });

  it("refuses a wave that could not finish before the deadline", async () => {
    // Measured in production on 2026-08-07: `elapsedMs:57888` against a 45 s
    // reserve, then the platform killed the function and stage 8 never ran.
    // Asking "has the deadline passed?" admits a wave at 44 s that runs to 59 s.
    // The question has to be "does the WORST CASE still fit?" — and since every
    // send is bounded by SEND_TIMEOUT_MS, the worst case is knowable.
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    world.notices = [roleNotice()];
    world.roles = { r1: roleDoc() };
    world.recipients = { r1: ["m1"] };
    world.members = members(["m1"]);
    // Reads leave 4 s before the 45 s reserve — room by the old test, nowhere
    // near enough for a send that may take 20 s.
    let reads_ = 0;
    operationalFetch.mockImplementation(async (query: string, params: Doc = {}) => {
      reads.push({ query, params });
      if (reads_++ === 0) vi.setSystemTime(new Date(Date.now() + 41_000));
      return routeRead(query, params);
    });

    const report = await sweepOutbox();

    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(report.unserved).toBe(1);
    expect(report.consumed).toBe(0);
    expect(report.repended).toBe(1);
    expect(report.lost).toBe(0);
    const stopped = logSpy.mock.calls
      .map(([line]) => JSON.parse(String(line)) as Record<string, unknown>)
      .find((e) => e.event === "notify_sweep_send_budget_exhausted");
    expect(stopped?.stoppedBy).toBe("sweep_deadline");
    logSpy.mockRestore();
  });

  it("re-pends a setlist notice when the send budget stops early, instead of destroying it", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const team = ids("m", 5);
    world.notices = [
      setlistNotice({ before: { beforeSongs: [snapshotRow("song1")] }, knownRecipients: team }),
    ];
    world.roles = { r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }) };
    world.recipients = { r2: team };
    world.weekendSongs = { "saturdarSongs:2026-08-08": [storedSong("song1"), storedSong("song2", "D")] };
    world.titles = { song1: "Santo", song2: "Digno" };
    world.members = members(team);

    const report = await sweepOutbox({ sendBudgetMs: 0 });

    expect(report.emailed).toBe(0);
    expect(report.unserved).toBe(5);
    expect(report.consumed).toBe(0);
    expect(report.repended).toBe(1);
    expect(report.lost).toBe(0);
    expect(writeClientDelete).not.toHaveBeenCalled();
    logSpy.mockRestore();
  });

  it("skips recipients already attempted and emails the rest", async () => {
    const team = ids("m", 5);
    world.notices = [
      setlistNotice({
        knownRecipients: team,
        servedRecipients: ["m1", "m2", "m3"],
      }),
    ];
    world.roles = { r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }) };
    world.recipients = { r2: team };
    world.weekendSongs = { "saturdarSongs:2026-08-08": [storedSong("song1")] };
    world.titles = { song1: "Santo" };
    world.members = members(team);

    const report = await sweepOutbox();

    expect(report.emailed).toBe(2);
    expect(report.consumed).toBe(1);
    expect(report.repended).toBe(0);
    const to = sendEmailMock.mock.calls.map((c) => (c[0] as { to: string }).to).sort();
    expect(to).toEqual(["m4@example.com", "m5@example.com"]);
  });

  it("counts only remaining recipients for selection, so a second notice can be claimed", async () => {
    const sat = ids("m", 10);
    world.notices = [
      setlistNotice({
        _id: "outbox.setlist.sat",
        roleId: "r2",
        subjectKey: "r2",
        knownRecipients: sat,
        servedRecipients: sat.slice(0, 8),
      }),
      setlistNotice({
        _id: "outbox.setlist.sun",
        _rev: "rev-setlist-2",
        roleId: "r3",
        subjectKey: "r3",
        serviceDate: "2026-08-09",
        roleType: "sunday_role",
        knownRecipients: ["m11"],
      }),
    ];
    world.roles = {
      r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }),
      r3: roleDoc({ _id: "r3", _type: "sunday_role", week: "2026-08-09" }),
    };
    world.recipients = { r2: sat, r3: ["m11"] };
    world.weekendSongs = {
      "saturdarSongs:2026-08-08": [storedSong("song1")],
      "featuredSongs:2026-08-09": [storedSong("song1")],
    };
    world.titles = { song1: "Santo" };
    world.members = members([...sat, "m11"]);

    const report = await sweepOutbox({ emailLimit: 3 });

    expect(report.deferred).toBe(0);
    expect(report.claimed).toBe(2);
    expect(report.emailed).toBe(3);
    expect(report.consumed).toBe(2);
  });

  it("persists the union of prior served ids when a remaining tail is re-pended", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const team = ids("m", 5);
    world.notices = [
      setlistNotice({
        knownRecipients: team,
        servedRecipients: ["m1", "m2"],
      }),
    ];
    world.roles = { r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }) };
    world.recipients = { r2: team };
    world.weekendSongs = { "saturdarSongs:2026-08-08": [storedSong("song1")] };
    world.titles = { song1: "Santo" };
    world.members = members(team);

    const report = await sweepOutbox({ sendBudgetMs: 0 });

    expect(report.repended).toBe(1);
    expect(report.consumed).toBe(0);
    const repend = claimPatches.find((p) => p.set.status === "pending");
    expect(repend?.set.servedRecipients).toEqual(["m1", "m2"]);
    logSpy.mockRestore();
  });

  it("logs the observed send cost on completion, so ms_per_send stops being an assumption", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    world.notices = [roleNotice()];
    world.roles = { r1: roleDoc() };
    world.recipients = { r1: ["m1"] };
    world.members = members(["m1"]);
    // Each send costs 250 ms of wall clock.
    sendEmailMock.mockImplementation(async () => {
      vi.setSystemTime(new Date(Date.now() + 250));
      return { ok: true };
    });

    await sweepOutbox();

    const done = logSpy.mock.calls
      .map(([line]) => JSON.parse(String(line)) as Record<string, unknown>)
      .find((entry) => entry.event === "notify_sweep_done");
    expect(done).toBeDefined();
    expect(done?.emailed).toBe(1);
    expect(done?.sendMs).toBe(250);
    expect(done?.msPerSend).toBe(250);
    expect(typeof done?.elapsedMs).toBe("number");
    logSpy.mockRestore();
  });
});

describe("sweepOutbox — recipient scoping and read contract", () => {
  it("scopes setlist recipients to the notice's role type and published services", async () => {
    world.notices = [setlistNotice({ knownRecipients: ["m1"] })];
    world.roles = { r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }) };
    world.recipients = { r2: ["m1"] };
    world.weekendSongs = { "saturdarSongs:2026-08-08": [storedSong("song1")] };
    world.titles = { song1: "Santo" };
    world.members = members(["m1"]);

    await sweepOutbox();

    const recipientReads = readsMatching("array::unique");
    expect(recipientReads.length).toBeGreaterThan(0);
    for (const read of recipientReads) {
      // The member-facing-read invariant, at the query — not by relying on a
      // later drop rule to have caught it.
      expect(read.query).toContain("published != false");
      // All five member-referencing seats, via assignedMemberRefsQuery.
      for (const seat of ["Lead[]._ref", "BGVs[]._ref", "Chorus[]._ref", "instruments[].person._ref", "foh_team[].person._ref"]) {
        expect(read.query).toContain(seat);
      }
      expect(read.params).toMatchObject({ roleType: "saturday_role", roleId: "r2" });
    }
    // The Saturday setlist lives in `saturdarSongs`, never `featuredSongs`.
    const songReads = readsMatching("$setlistType");
    expect(songReads[0].params).toMatchObject({ setlistType: "saturdarSongs", week: "2026-08-08" });
  });

  it("emails admins about a lead-notes notice and drops an approved proposal", async () => {
    const leadNotes = (over: Doc = {}): Doc => ({
      ...roleNotice(),
      _id: "outbox.leadnotes.ccc",
      _rev: "rev-notes-1",
      kind: "leadNotes",
      subjectKey: "p1",
      memberId: null,
      roleId: null,
      roleType: null,
      proposalId: "p1",
      before: { beforeNotes: "", beforeMessageCount: 0 },
      knownRecipients: [],
      ...over,
    });
    world.notices = [leadNotes()];
    world.proposals = { p1: proposalDoc({ status: "pending", messages: [note("Ensayo 7pm")] }) };
    world.admins = ["a1", "a2"];
    world.members = members(["a1", "a2"]);

    let report = await sweepOutbox();
    expect(sendEmailMock).toHaveBeenCalledTimes(2);
    // The subject moved with the source: the thread carries admin replies and
    // the body can be several messages, so "Notas del líder" was wrong twice
    // over. This is the ONLY place the outbox subject is asserted.
    expect((sendEmailMock.mock.calls[0][0] as { subject: string }).subject).toContain(
      "Mensajes de la propuesta",
    );
    expect(report.consumed).toBe(1);

    // A proposal that is no longer reviewable drops.
    vi.clearAllMocks();
    claimPatches.length = 0;
    transactions.length = 0;
    patchCommit.mockImplementation(async (rec: RecordedPatch) => ({ _id: rec.id, _rev: `claimed-${rec.id}` }));
    txCommit.mockResolvedValue({ transactionId: "tx" });
    sendEmailMock.mockResolvedValue({ ok: true });
    operationalFetch.mockImplementation(async (query: string, params: Doc = {}) => {
      reads.push({ query, params });
      return routeRead(query, params);
    });
    world.proposals = { p1: proposalDoc({ status: "approved", messages: [note("Ensayo 7pm")] }) };

    report = await sweepOutbox();
    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(report.consumed).toBe(1);
  });

  it("emails the messages appended after the snapshot, and only the LEAD's", async () => {
    // The row the delivery turns on. The thread is MIXED — the normal shape of a
    // proposal that has been through one review cycle — and the notice was
    // queued when it held ONE lead note. What admins must receive is the two
    // lead notes appended since, and NOT the admin's own change request.
    //
    // `beforeMessageCount` counts LEAD notes, so 1, not 2. A queue side counting
    // the whole array would send `slice(2)` = the last message only; counting it
    // on a longer thread sends nothing at all. Both pass an assertion that only
    // checks the body is non-empty, which is why this asserts it EXACTLY.
    world.notices = [
      {
        ...roleNotice(),
        _id: "outbox.leadnotes.mixed",
        _rev: "rev-mixed-1",
        kind: "leadNotes",
        subjectKey: "p1",
        memberId: null,
        roleId: null,
        roleType: null,
        proposalId: "p1",
        before: { beforeNotes: "Bajé la tonalidad.", beforeMessageCount: 1 },
        knownRecipients: [],
      },
    ];
    world.proposals = {
      p1: proposalDoc({
        status: "changes_requested",
        lead_notes: "Bajé la tonalidad.",
        messages: [
          note("Bajé la tonalidad."),
          adminNote("¿Podemos cerrar con algo más lento?"),
          note("Listo, cambié la última."),
          note("Y subí el tono de Santo."),
        ],
      }),
    };
    world.admins = ["a1"];
    world.members = members(["a1"]);

    await sweepOutbox();

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const html = (sendEmailMock.mock.calls[0][0] as { html: string }).html;
    expect(html).toContain("Listo, cambié la última.");
    expect(html).toContain("Y subí el tono de Santo.");
    // The two that must NOT be there: the admin's own words, and a message the
    // snapshot already covered.
    expect(html).not.toContain("¿Podemos cerrar con algo más lento?");
    expect(html).not.toContain("Bajé la tonalidad.");
  });

  it("does not drop a first-message notice, whose count is 0", async () => {
    // `beforeMessageCount: 0` is legitimate and falsy. A truthiness check reads
    // it as "legacy shape" and routes it to `classifyLeadNotes`, which — with a
    // `beforeNotes` of "" against a real newest body — happens to send here too.
    // So this asserts the CONTENT, which the two paths disagree about the moment
    // more than one message has been appended.
    world.notices = [
      {
        ...roleNotice(),
        _id: "outbox.leadnotes.first",
        _rev: "rev-first-1",
        kind: "leadNotes",
        subjectKey: "p1",
        memberId: null,
        roleId: null,
        roleType: null,
        proposalId: "p1",
        before: { beforeNotes: "", beforeMessageCount: 0 },
        knownRecipients: [],
      },
    ];
    world.proposals = {
      p1: proposalDoc({ status: "pending", messages: [note("Primera."), note("Segunda.")] }),
    };
    world.admins = ["a1"];
    world.members = members(["a1"]);

    await sweepOutbox();

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const html = (sendEmailMock.mock.calls[0][0] as { html: string }).html;
    expect(html).toContain("Primera.");
    expect(html).toContain("Segunda.");
  });

  it("classifies a LEGACY notice against the thread, not the frozen field", async () => {
    // A notice minted by production's pre-cutover route: `beforeNotes`, no count.
    // `before` is written only by `createIfNotExists` on a deterministic id, so
    // it keeps this shape for its whole window while the new route queues onto
    // it — which is why classifying against the stored `lead_notes` is wrong
    // rather than merely old: that field is frozen once the mirror stops, so
    // every message appended after the release would be swallowed.
    //
    // TWO assertions, and the second is the one an obvious implementation gets
    // wrong. Dropping the notice instead sends nothing, contributes no pending
    // recipients, leaves `countLost` silent, and passes any "it did not crash"
    // check while a real message vanishes.
    world.notices = [
      {
        ...roleNotice(),
        _id: "outbox.leadnotes.legacy",
        _rev: "rev-legacy-1",
        kind: "leadNotes",
        subjectKey: "p1",
        memberId: null,
        roleId: null,
        roleType: null,
        proposalId: "p1",
        before: { beforeNotes: "Lo de siempre." },
        knownRecipients: [],
      },
    ];
    world.proposals = {
      p1: proposalDoc({
        status: "pending",
        // Frozen at the pre-release value: nothing writes it any more.
        lead_notes: "Lo de siempre.",
        messages: [note("Lo de siempre."), note("Cambio de último momento: empezamos con Santo.")],
      }),
    };
    world.admins = ["a1"];
    world.members = members(["a1"]);

    const report = await sweepOutbox();

    // (a) an email is sent at all
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    // (b) carrying the NEWEST message — the lead's most recent word, which is
    // exactly what the mirror used to hold — not the frozen field.
    const html = (sendEmailMock.mock.calls[0][0] as { html: string }).html;
    expect(html).toContain("Cambio de último momento: empezamos con Santo.");
    expect(report.consumed).toBe(1);
  });
});

/**
 * THE REAL NUMBER IS KNOWN, AND IT IS NOT THIS ONE — but check WHICH WAY before
 * reasoning from it, because the direction reversed on 2026-08-27 and the old
 * text here survived the change by two days.
 *
 * The guard below charges **per WAVE**, not per message:
 * `(waves - 1) * MEASURED_MS_PER_SEND`. On Gmail at `SEND_CONCURRENCY = 8`, a
 * wave measured **~2 605 ms** in production (14 recipients, 2 waves, 5 210 ms).
 * So 500 is now **optimistic by about 5x**, where it used to be conservative.
 *
 * The 14 413 ms this comment used to quote was the RETIRED cPanel sender
 * (ADR-0025), and the `NOTIFY_FLUSH_EMAIL_LIMIT = 2` it justified was raised to
 * 40 on the same day the sender changed.
 *
 * The good news the old text could not have: at the shipped defaults the
 * inequality now holds on the REAL number — `(5-1) x 2 605 = 10 420 < 20 000` —
 * which was never true under the old sender. §1's stop condition is no longer
 * crossed, so the fragmentation trade that justified a cap of 2 is gone.
 *
 * Read the guard for what it is: proof that the shipped DEFAULTS are internally
 * consistent, not evidence that sending is fast. The measurements live in
 * `docs/NOTIFICATIONS.md` -> "Send throughput on Gmail".
 *
 * Raising THIS constant to make the test green is still the one forbidden move.
 */
const MEASURED_MS_PER_SEND = 500;

describe("sweepOutbox — configuration", () => {
  it("defaults the recipient limit above the largest realistic single service", async () => {
    // 40, not 12: a Sunday on this ~30-member team routinely fills 12-20 seats,
    // so "taken alone" must stay exceptional.
    expect(EMAIL_LIMIT).toBe(40);
    expect(EMAIL_LIMIT).toBeGreaterThan(20);
    expect(SEND_BUDGET_MS).toBe(40_000);
  });

  it("satisfies the knob inequality at layer 1 and at the derated layer 2", async () => {
    // §10's release gate as a STANDING regression check. Asserting the two
    // constants' values (above) would pass against any pair of numbers someone
    // typed, including a pair that cannot fit — this asserts they fit.
    //
    // IN THE RUNTIME'S FORM, not the spec's. The spec writes
    // `ms_per_send × limit < budget`, which charges the per-send reserve to
    // nothing and ignores concurrency; the loop actually admits a WAVE of
    // `SEND_CONCURRENCY` while `elapsed + SEND_TIMEOUT_MS <= budget`, so what
    // must fit is the wave count against the SPENDABLE part of the budget. The
    // previous version of this row asserted `SEND_BUDGET_MS / LAYER_2_DERATE`,
    // an expression production stopped using on 2026-08-27 — it passed while
    // describing a machine that no longer existed.
    // The REAL constant, not this file's mock of it. Computing waves from the
    // mock is how a guard goes green describing a machine that does not exist:
    // the mock said 8 for three weeks while production shipped 1.
    const { SEND_CONCURRENCY: realConcurrency } =
      await vi.importActual<typeof import("@/app/utils/email")>("@/app/utils/email");
    expect(realConcurrency).toBe(SEND_CONCURRENCY);
    const waves = Math.ceil(EMAIL_LIMIT / realConcurrency);
    const spendable = SEND_BUDGET_MS - SEND_TIMEOUT_MS;
    // The first wave is admitted at elapsed 0; each further wave costs one send's
    // latency and must still leave the reserve.
    expect((waves - 1) * MEASURED_MS_PER_SEND).toBeLessThanOrEqual(spendable);

    // LAYER 2'S HALF IS ASSERTED IN `serviceMutationSideEffects.test.ts`, against
    // the options that module actually builds. Recomputing the derate here is how
    // the previous version of this row came to assert `SEND_BUDGET_MS / 2`, an
    // expression production stopped using on 2026-08-27 — it stayed green while
    // describing a machine that no longer existed.
  });
});

describe("sweepOutbox — stage 9, the flush pushes (N-P1 D11.4)", () => {
  const ROUTE = () => NOW.getTime() + 55_000;
  type StageInput = {
    routeDeadlineAt: number;
    consumed: { _id: string; actors?: string[] | null }[];
    pairsByNotice: Map<string, { recipientId: string; line: { kind: string } }[]>;
  };
  const stageInput = () => runFlushPushStageMock.mock.calls[0][0] as StageInput;

  function removedWorld(notifPrefs: Doc = {}) {
    // m1 held «BGV» and the role is gone: a `removed` line.
    world.notices = [roleNotice({ before: { beforeRoles: ["BGV"] }, actors: ["admin-1"] })];
    world.roles = {};
    world.members = members(["m1"], notifPrefs);
  }

  it("does not run without a route deadline (every existing caller of this suite)", async () => {
    removedWorld();
    await sweepOutbox();
    expect(runFlushPushStageMock).not.toHaveBeenCalled();
  });

  it("hands stage 9 the consumed notice, its actors and its classified lines, after the consume", async () => {
    removedWorld();
    const report = await sweepOutbox({ routeDeadlineAt: ROUTE() });
    expect(report.consumed).toBe(1);
    expect(runFlushPushStageMock).toHaveBeenCalledTimes(1);
    const input = stageInput();
    expect(input.routeDeadlineAt).toBe(ROUTE());
    expect(input.consumed.map((n) => n._id)).toEqual(["outbox.role.aaa"]);
    expect(input.consumed[0].actors).toEqual(["admin-1"]);
    expect(input.pairsByNotice.get("outbox.role.aaa")?.map((p) => [p.recipientId, p.line.kind])).toEqual([["m1", "removed"]]);
    // After stage 8: the delete was already committed when stage 9 ran.
    expect(writeClientDelete.mock.invocationCallOrder[0]).toBeLessThan(runFlushPushStageMock.mock.invocationCallOrder[0]);
  });

  it("ADR-0106: hands stage 9 a setlist's own line, live songs against the notice's first snapshot", async () => {
    world.roles = { r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }) };
    world.recipients = { r2: ["m1"] };
    world.weekendSongs = { "saturdarSongs:2026-08-08": [storedSong("song1")] };
    world.notices = [setlistNotice({ before: { beforeSongs: [snapshotRow("old")] }, knownRecipients: ["m1"] })];
    world.members = members(["m1"]);
    await sweepOutbox({ routeDeadlineAt: ROUTE() });
    const lines = (runFlushPushStageMock.mock.calls[0][0] as { setlistLines: Map<string, { kind: string; beforeSongs: { ref: string }[]; songs: { ref: string }[] }> }).setlistLines;
    const line = lines.get("outbox.setlist.bbb");
    expect(line?.kind).toBe("setlistChanged");
    expect(line?.beforeSongs.map((s) => s.ref)).toEqual(["old"]);
    expect(line?.songs.length).toBeGreaterThan(0);
  });

  /** One song, `s1` (catalogue key G), whose own key went from `from` to `to`. */
  function keyWorld(from: string, to: string, over: Doc = {}) {
    world.roles = { r2: roleDoc({ _id: "r2", _type: "saturday_role", week: "2026-08-08" }) };
    world.recipients = { r2: ["m1"] };
    world.songKeys = { s1: "G" };
    world.weekendSongs = { "saturdarSongs:2026-08-08": [{ ...storedSong("s1"), play_key: to }] };
    world.notices = [setlistNotice({ before: { beforeSongs: [{ ...snapshotRow("s1"), key: from }] }, knownRecipients: ["m1"], ...over })];
    world.members = members(["m1"]);
  }
  const stageLine = () =>
    (runFlushPushStageMock.mock.calls[0][0] as { setlistLines: Map<string, { beforeSongs: { key: string }[]; songs: { key: string }[] }> }).setlistLines.get("outbox.setlist.bbb");

  it("ADR-0106: a row with no key of its own counts in the song's key, as the app shows it", async () => {
    keyWorld("", "A");
    await sweepOutbox({ routeDeadlineAt: ROUTE() });
    expect(stageLine()?.beforeSongs[0].key).toBe("G");
    expect(stageLine()?.songs[0].key).toBe("A");
  });

  it("ADR-0106: writing down the key the app already showed changes nothing", async () => {
    keyWorld("", "G");
    const report = await sweepOutbox({ routeDeadlineAt: ROUTE() });
    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(report.consumed).toBe(1);
    expect(stageLine()).toBeUndefined();
  });

  it("ADR-0106: a setlist that could not be read waits for the next sweep, until a little past its deadline", async () => {
    const unread = async (query: string, params: Doc = {}) => {
      reads.push({ query, params });
      if (query.includes("$setlistType")) throw new Error("read failed");
      return routeRead(query, params);
    };
    keyWorld("G", "A", { deadline: "2026-08-01T17:50:00.000Z" });
    operationalFetch.mockImplementation(unread);
    const waits = await sweepOutbox({ routeDeadlineAt: ROUTE() });
    expect([waits.repended, waits.consumed]).toEqual([1, 0]);
    keyWorld("G", "A", { deadline: "2026-08-01T17:44:00.000Z" });
    const gone = await sweepOutbox({ routeDeadlineAt: ROUTE() });
    expect([gone.repended, gone.consumed]).toEqual([0, 1]);
  });

  it("projects the notice's actors in the due-notices read", async () => {
    removedWorld();
    await sweepOutbox({ routeDeadlineAt: ROUTE() });
    expect(readsMatching("notificationOutbox")[0].query).toMatch(/\bactors\b/);
  });

  it("still runs when every recipient has the email off («nothing grouped»), with the lines before that filter", async () => {
    removedWorld({ email: false });
    const report = await sweepOutbox({ routeDeadlineAt: ROUTE() });
    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(report.consumed).toBe(1);
    expect(stageInput().pairsByNotice.get("outbox.role.aaa")?.[0].line.kind).toBe("removed");
  });

  it("runs on the `catch` path after classification; a re-pended notice waits for its own flush", async () => {
    removedWorld();
    operationalFetch.mockImplementation(async (query: string, params: Doc = {}) => {
      reads.push({ query, params });
      if (query.includes("notifPrefs")) throw new Error("read failed");
      return routeRead(query, params);
    });
    const report = await sweepOutbox({ routeDeadlineAt: ROUTE() });
    // Its recipient was never attempted, so the notice is re-pended, not
    // consumed: stage 9 still runs, with nothing to push for it this sweep.
    expect(report.repended).toBe(1);
    expect(runFlushPushStageMock).toHaveBeenCalledTimes(1);
    expect(stageInput().consumed).toEqual([]);
    expect(stageInput().pairsByNotice.get("outbox.role.aaa")?.[0].line.kind).toBe("removed");
  });

  it("does not run when nothing was claimed", async () => {
    removedWorld();
    patchCommit.mockRejectedValue(new Error("conflict"));
    const report = await sweepOutbox({ routeDeadlineAt: ROUTE() });
    expect(report.claimed).toBe(0);
    expect(runFlushPushStageMock).not.toHaveBeenCalled();
  });

  it("leaves out a notice whose consume lost its revision (it re-classifies next sweep)", async () => {
    removedWorld();
    txCommit.mockRejectedValue(new Error("revision mismatch"));
    const report = await sweepOutbox({ routeDeadlineAt: ROUTE() });
    expect(report.consumed).toBe(0);
    expect(stageInput().consumed).toEqual([]);
  });

  it("leaves out a re-pended notice (its recipients were never attempted)", async () => {
    removedWorld();
    const report = await sweepOutbox({ routeDeadlineAt: ROUTE(), sendBudgetMs: 0 });
    expect(report.repended).toBe(1);
    expect(report.consumed).toBe(0);
    expect(stageInput().consumed).toEqual([]);
  });

  it("A5: the route deadline caps the sweep's own deadline, keeping stage 8's reserve", async () => {
    removedWorld();
    // Exactly the reserve left: the sweep's deadline is 0, so it abandons the
    // selection rather than claim work it has no time for.
    const late = await sweepOutbox({ routeDeadlineAt: NOW.getTime() + STAGE_8_RESERVE_MS });
    expect(late.claimed).toBe(0);
    expect(late.deferred).toBe(1);
    // A whole route ahead leaves today's 45 s untouched.
    const early = await sweepOutbox({ routeDeadlineAt: ROUTE() });
    expect(early.claimed).toBe(1);
  });
});
