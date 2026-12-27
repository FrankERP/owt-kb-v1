// Side-effect DESCRIPTORS (MCP P3 step 2, invariant I9).
//
// Each post-commit helper in `serviceMutationSideEffects.ts` now RETURNS a
// description of what it queued or started, so a caller that must report WHO a
// write notified reads the values the helper actually used — never a second
// derivation that could drift from them. These tests hold each descriptor
// against the mocked channel it describes: what `after()` registered, what the
// outbox transaction recorded, what `sendPush` / `sendAssignmentEmailsBatch`
// were handed. Nothing is delivered, and a descriptor never claims delivery:
// "queued" or "started" is the strongest word it supports.
//
// The mock block mirrors `serviceMutationSideEffects.test.ts` on purpose. Test
// files never import each other (ruling C6), and extracting a shared fixture
// would edit that suite, whose job here is to stay green as proof that the
// helpers' behaviour did not move.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const sendPushMock = vi.fn();
const sendAssignmentEmailsBatchMock = vi.fn();
const operationalFetch = vi.fn();
const sweepOutboxMock = vi.fn();
const afterCallbacks: (() => unknown)[] = [];
/** The `after` stand-in. Replaced once per test to prove the ordering rule. */
const afterMock = vi.fn((fn: () => unknown) => void afterCallbacks.push(fn));

vi.mock("@/sanity/lib/operationalClient", () => ({
  operationalClient: { fetch: (...a: unknown[]) => operationalFetch(...a) },
  rawIntegrityClient: { fetch: vi.fn() },
}));

/** One recorded `createIfNotExists` document per outbox upsert, per commit. */
const outboxTransactions: Record<string, unknown>[][] = [];
/** Every `set` of an upsert's patch. */
const outboxSets: Record<string, unknown>[] = [];

function makeOutboxTransaction() {
  const docs: Record<string, unknown>[] = [];
  outboxTransactions.push(docs);
  const tx = {
    createIfNotExists(doc: Record<string, unknown>) {
      docs.push(doc);
      return tx;
    },
    patch(_id: string, fn: (p: unknown) => unknown) {
      const p = { set: (fields: Record<string, unknown>) => (outboxSets.push(fields), p) };
      fn(p);
      return tx;
    },
    async commit() {
      return {};
    },
  };
  return tx;
}

vi.mock("@/sanity/lib/serverClient", () => ({
  serverClient: { fetch: vi.fn() },
  writeClient: { transaction: () => makeOutboxTransaction() },
}));
vi.mock("@/app/utils/push", () => ({ sendPush: (...a: unknown[]) => sendPushMock(...a) }));
vi.mock("@/app/utils/email", () => ({
  sendEmail: vi.fn(async () => ({ ok: true })),
  SEND_CONCURRENCY: 8,
  SEND_TIMEOUT_MS: 20_000,
}));
// PARTIAL: the batch send is spied, the seat vocabulary stays real.
vi.mock("@/app/utils/assignmentEmail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/utils/assignmentEmail")>()),
  sendAssignmentEmailsBatch: (...a: unknown[]) => sendAssignmentEmailsBatchMock(...a),
}));
vi.mock("@/app/utils/proposalNotify", () => ({ notifyProposalSubmitted: vi.fn() }));
vi.mock("@/app/utils/outboxSweep", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/utils/outboxSweep")>()),
  sweepOutbox: (...a: unknown[]) => sweepOutboxMock(...a),
}));
vi.mock("@/app/utils/revalidate", () => ({ revalidateServiceViews: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", async (importOriginal) => {
  const mod = await importOriginal<typeof import("next/server")>();
  return { ...mod, after: (fn: () => unknown) => afterMock(fn) };
});

import {
  notifyRoleAssignments,
  notifyRolePublished,
  planSetlistPush,
  queuePublishedSetlistNotices,
  queueRoleNotices,
  queueSetlistNotice,
  roleCreateNotice,
  roleUpdateNotice,
} from "@/app/utils/serviceMutationSideEffects";
import type { NormalizedSeats } from "@/app/utils/roleWriteRequest";

function seats(over: Partial<NormalizedSeats> = {}): NormalizedSeats {
  return { leads: [], bgvs: [], chorus: [], instruments: [], foh: [], ...over };
}

const ZERO_SWEEP = {
  claimed: 0, emailed: 0, consumed: 0, deferred: 0,
  unserved: 0, repended: 0, lost: 0, failed: 0, skipped: 0,
};

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  afterCallbacks.length = 0;
  outboxTransactions.length = 0;
  outboxSets.length = 0;
  operationalFetch.mockReset();
  afterMock.mockImplementation((fn: () => unknown) => void afterCallbacks.push(fn));
  sweepOutboxMock.mockResolvedValue(ZERO_SWEEP);
  // `attempt`/`attemptSync` log what they swallow; the swallow is under test,
  // the log line is not, so it is captured instead of printed.
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

/** Run every registered `after()` callback, draining anything they enqueue. */
async function flushAfter(): Promise<void> {
  for (let guard = 0; guard < 10 && afterCallbacks.length; guard++) {
    const batch = afterCallbacks.splice(0);
    for (const cb of batch) await cb();
  }
}

/** Make the NEXT `after()` registration throw, as a broken runtime would. */
function afterThrowsOnce() {
  afterMock.mockImplementationOnce(() => {
    throw new Error("after() unavailable");
  });
}

const upsertedDocs = () => outboxTransactions.flat();

// ── notifyRoleAssignments ───────────────────────────────────────────────────

/** The fixtures' services (August 2026) are upcoming: a past one pushes nothing (N-P1 D11.4). */
function upcomingAugust() {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-01T18:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}

describe("notifyRoleAssignments → { pushes }", () => {
  upcomingAugust();
  const created = roleCreateNotice({
    published: true,
    seats: seats({ leads: ["mem-1"], bgvs: ["mem-2"] }),
    type: "sunday_role",
    date: "2026-08-09",
  });
  const updated = roleUpdateNotice({
    published: true,
    beforeAssignees: [],
    after: seats({ chorus: ["mem-9"] }),
    type: "saturday_role",
    date: "2026-08-08",
  });

  it("describes exactly the pushes it scheduled: one per member per write (N-P1 D12)", async () => {
    const out = notifyRoleAssignments([
      created,
      null,
      { recipients: [], type: "sunday_role", date: "2026-08-01", body: {}, kind: "updated" },
      updated,
    ]);
    expect(out.pushes).toEqual([
      { memberId: "mem-1", kind: "created", dates: ["2026-08-09"] },
      { memberId: "mem-2", kind: "created", dates: ["2026-08-09"] },
      { memberId: "mem-9", kind: "updated", dates: ["2026-08-08"] },
    ]);

    await flushAfter();
    expect(sendPushMock.mock.calls).toEqual([
      [["mem-1", "mem-2"], "assignments", { title: "Nuevo servicio asignado", body: expect.stringMatching(/^Te asignaron el servicio del .+\.$/), path: "/me" }],
      [["mem-9"], "assignments", { title: "Servicio actualizado", body: expect.stringMatching(/^Te asignaron el servicio del .+\.$/), path: "/me" }],
    ]);
  });

  it("a member on several services of one write gets ONE push; a past service is left out", async () => {
    const out = notifyRoleAssignments([
      { recipients: ["mem-1"], type: "sunday_role", date: "2026-08-09", body: {}, kind: "updated" },
      { recipients: ["mem-1", "mem-2"], type: "saturday_role", date: "2026-08-15", body: {}, kind: "updated" },
      { recipients: ["mem-3"], type: "saturday_role", date: "2026-07-25", body: {}, kind: "updated" },
    ]);
    expect(out.pushes).toEqual([
      { memberId: "mem-1", kind: "updated", dates: ["2026-08-09", "2026-08-15"] },
      { memberId: "mem-2", kind: "updated", dates: ["2026-08-15"] },
    ]);
    await flushAfter();
    expect(sendPushMock).toHaveBeenCalledTimes(2);
    expect(sendPushMock.mock.calls[0]).toEqual([
      ["mem-1"],
      "assignments",
      { title: "Servicio actualizado", body: "Te asignaron 2 servicios.", path: "/me" },
    ]);
  });

  it("is empty — and registers nothing — when there is nobody to push", () => {
    expect(notifyRoleAssignments([])).toEqual({ pushes: [] });
    expect(notifyRoleAssignments([null, null])).toEqual({ pushes: [] });
    expect(
      notifyRoleAssignments([
        { recipients: [], type: "sunday_role", date: "2026-08-09", body: {}, kind: "updated" },
      ]),
    ).toEqual({ pushes: [] });
    expect(afterMock).not.toHaveBeenCalled();
  });

  it("is a snapshot: editing it cannot change who the deferred push reaches", async () => {
    const out = notifyRoleAssignments([created]);
    out.pushes[0].memberId = "intruder";
    out.pushes[1].dates.splice(0, 1, "2026-12-31");
    await flushAfter();
    expect(sendPushMock.mock.calls[0][0]).toEqual(["mem-1", "mem-2"]);
  });
});

// ── notifyRolePublished ─────────────────────────────────────────────────────

describe("notifyRolePublished → { pushes, emailBatch } | null", () => {
  upcomingAugust();
  const services = [
    { recipients: ["mem-1"], type: "sunday_role" as const, date: "2026-08-09", body: { leads: ["mem-1"] } },
    // An empty service is still pushed (to nobody) today; the descriptor says so
    // rather than hiding the call the helper actually makes.
    { recipients: [], type: "special_role" as const, date: "2026-08-10", body: {} },
    { recipients: ["mem-9"], type: "saturday_role" as const, date: "2026-08-08", body: { chorus: ["mem-9"] } },
  ];

  it("the email batch FIRST, then one push per member; emailBatch equals the batch argument (N-P1 D12)", async () => {
    const order: string[] = [];
    sendAssignmentEmailsBatchMock.mockImplementationOnce(async () => void order.push("email"));
    sendPushMock.mockImplementation(async () => void order.push("push"));
    const out = notifyRolePublished(services);
    expect(out).not.toBeNull();
    await flushAfter();

    expect(order[0]).toBe("email");
    expect(out!.pushes).toEqual([
      { memberId: "mem-1", kind: "created", dates: ["2026-08-09"] },
      { memberId: "mem-9", kind: "created", dates: ["2026-08-08"] },
    ]);
    expect(sendPushMock.mock.calls.map((c) => c[0])).toEqual([["mem-1"], ["mem-9"]]);
    expect(sendPushMock.mock.calls.map((c) => (c[2] as { title: string }).title)).toEqual([
      "Nuevo servicio asignado",
      "Nuevo servicio asignado",
    ]);

    expect(sendAssignmentEmailsBatchMock).toHaveBeenCalledTimes(1);
    expect(out!.emailBatch).toEqual(sendAssignmentEmailsBatchMock.mock.calls[0][0]);
    // The batch carries no recipient list: it derives its own at send time.
    expect(out!.emailBatch[0]).not.toHaveProperty("recipients");
  });

  it("carries a special's name and time to the email, and leaves a weekend entry's shape alone", async () => {
    const out = notifyRolePublished([
      { recipients: ["mem-1"], type: "special_role", date: "2026-10-03", body: { leads: ["mem-1"] }, serviceName: "CAMP - Set 2", serviceTime: "09:00" },
      { recipients: ["mem-9"], type: "saturday_role", date: "2026-10-03", body: { chorus: ["mem-9"] } },
    ]);
    await flushAfter();
    const sent = sendAssignmentEmailsBatchMock.mock.calls[0][0];
    expect(sent).toStrictEqual([
      { type: "special_role", date: "2026-10-03", body: { leads: ["mem-1"] }, serviceName: "CAMP - Set 2", serviceTime: "09:00" },
      { type: "saturday_role", date: "2026-10-03", body: { chorus: ["mem-9"] } },
    ]);
    expect(out!.emailBatch).toStrictEqual(sent);
  });

  it("hands the email only the keys it reads, whatever else a caller's object carries", async () => {
    const stray = { recipients: ["mem-1"], type: "sunday_role" as const, date: "2026-08-09", body: { leads: ["mem-1"] }, internal: "x" };
    const out = notifyRolePublished([stray]);
    await flushAfter();
    expect(sendAssignmentEmailsBatchMock.mock.calls[0][0]).toStrictEqual([
      { type: "sunday_role", date: "2026-08-09", body: { leads: ["mem-1"] } },
    ]);
    expect(out!.emailBatch[0]).not.toHaveProperty("internal");
  });

  it("is null — and registers nothing — for an empty batch", () => {
    expect(notifyRolePublished([])).toBeNull();
    expect(afterMock).not.toHaveBeenCalled();
  });

  it("is a snapshot: editing its pushes cannot change who the deferred push reaches", async () => {
    const out = notifyRolePublished(services);
    out!.pushes[0].memberId = "intruder";
    await flushAfter();
    expect(sendPushMock.mock.calls[0][0]).toEqual(["mem-1"]);
  });

  it("is a snapshot: editing an emailBatch body cannot change the deferred email", async () => {
    const full = () => ({
      leads: ["mem-lead"],
      bgvs: ["mem-bgv"],
      chorus: ["mem-chorus"],
      instruments: [{ instrument: "Bajo", personId: "mem-inst" }],
      foh: [{ role: "Sonido", personId: "mem-foh" }],
    });
    const out = notifyRolePublished([
      { recipients: ["mem-lead"], type: "sunday_role", date: "2026-08-09", body: full() },
    ]);
    const body = out!.emailBatch[0].body;
    body.leads!.splice(0, 1, "intruder");
    body.bgvs!.push("intruder");
    body.chorus!.length = 0;
    body.instruments![0].personId = "intruder";
    body.foh![0].personId = "intruder";

    await flushAfter();
    expect(sendAssignmentEmailsBatchMock.mock.calls[0][0]).toEqual([
      { type: "sunday_role", date: "2026-08-09", body: full() },
    ]);
  });
});

// ── queueRoleNotices ────────────────────────────────────────────────────────

describe("queueRoleNotices → { kind: 'role', roleId, memberIds } | null", () => {
  const base = {
    roleId: "role-1",
    roleType: "sunday_role" as const,
    serviceDate: "2026-08-09",
    published: true,
  };

  it("memberIds equal the memberIds of the upserts it queued", async () => {
    const out = queueRoleNotices({
      ...base,
      beforeSeats: seats({ leads: ["m1", "m2"] }),
      afterSeats: seats({ leads: ["m2"], foh: [{ role: "Sonido", personId: "m3" }] }),
    });
    expect(out).toEqual({ kind: "role", roleId: "role-1", memberIds: ["m1", "m2", "m3"] });

    await flushAfter();
    expect(upsertedDocs().map((d) => d.memberId)).toEqual(out!.memberIds);
    expect(upsertedDocs().every((d) => d.roleId === out!.roleId)).toBe(true);
  });

  it.each([
    ["a draft service", { published: false }],
    ["a missing date", { serviceDate: "" }],
  ])("is null — and registers nothing — for %s", (_label, over) => {
    const out = queueRoleNotices({
      ...base,
      ...over,
      beforeSeats: null,
      afterSeats: seats({ leads: ["m1"] }),
    });
    expect(out).toBeNull();
    expect(afterMock).not.toHaveBeenCalled();
  });

  it("is null — and registers nothing — when neither state names anybody", () => {
    expect(queueRoleNotices({ ...base, beforeSeats: null, afterSeats: seats() })).toBeNull();
    expect(afterMock).not.toHaveBeenCalled();
  });

  it("is null when registering the deferred upsert threw and was swallowed", () => {
    afterThrowsOnce();
    const out = queueRoleNotices({ ...base, beforeSeats: null, afterSeats: seats({ leads: ["m1"] }) });
    expect(out).toBeNull();
    expect(consoleError).toHaveBeenCalledTimes(1);
  });
});

// ── queueSetlistNotice ──────────────────────────────────────────────────────

describe("queueSetlistNotice → { kind: 'setlist', roleId, knownRecipients } | null", () => {
  const input = {
    roleId: "role-1",
    roleType: "sunday_role" as const,
    serviceDate: "2026-08-09",
    published: true,
    beforeSongs: [],
    hasSongs: true,
    knownRecipients: ["m1", "m2"],
  };

  it("N-P1 D9: sends the planned READY push in its after() block, before the sweep, to the planned audience", async () => {
    const order: string[] = [];
    sendPushMock.mockImplementation(async () => void order.push("push"));
    sweepOutboxMock.mockImplementation(async () => {
      order.push("sweep");
      return ZERO_SWEEP;
    });
    queueSetlistNotice({ ...input, push: { kind: "ready", recipients: ["m1", "m9"] }, committedAt: Date.now() });
    expect(sendPushMock).not.toHaveBeenCalled();
    await flushAfter();
    expect(sendPushMock).toHaveBeenCalledWith(["m1", "m9"], "setlist", {
      title: "Setlist de la semana",
      body: "Ya están las canciones del servicio del domingo 9 ago.",
      path: "/?service=role-1",
    });
    expect(order).toEqual(["push", "sweep"]);
  });

  it("ADR-0106: songs that changed never push at the save; the notice queues and the flush says it", async () => {
    queueSetlistNotice({
      ...input,
      beforeSongs: [{ _key: "a", song: { _ref: "song-1" } }],
      push: { kind: "changed", recipients: ["m1"] },
      committedAt: Date.now(),
    });
    await flushAfter();
    expect(sendPushMock).not.toHaveBeenCalled();
    expect(upsertedDocs()).toHaveLength(1);
  });

  it("N-N1 D2: the muted members get the same message SILENTLY, in the same block, before the sweep", async () => {
    const order: string[] = [];
    sendPushMock.mockImplementation(async (_ids: string[], _c: string, _p: unknown, options?: { silent?: true }) =>
      void order.push(options?.silent ? "silent" : "push"),
    );
    sweepOutboxMock.mockImplementation(async () => {
      order.push("sweep");
      return ZERO_SWEEP;
    });
    queueSetlistNotice({ ...input, push: { kind: "ready", recipients: ["m1"], muted: ["m5"] }, committedAt: Date.now() });
    await flushAfter();
    const payload = {
      title: "Setlist de la semana",
      body: "Ya están las canciones del servicio del domingo 9 ago.",
      path: "/?service=role-1",
    };
    expect(sendPushMock).toHaveBeenCalledTimes(2);
    expect(sendPushMock).toHaveBeenCalledWith(["m1"], "setlist", payload);
    expect(sendPushMock.mock.calls[0]).toHaveLength(3);
    expect(sendPushMock).toHaveBeenCalledWith(["m5"], "setlist", payload, { silent: true });
    expect(order.slice(-1)).toEqual(["sweep"]);
  });

  it("N-N1 D2: a write whose whole push audience is muted still registers its block and records the aviso", async () => {
    // No notice to upsert (no songs), so only the push plan keeps the block alive.
    const out = queueSetlistNotice({
      ...input,
      hasSongs: false,
      push: { kind: "ready", recipients: [], muted: ["m5"] },
      committedAt: Date.now(),
    });
    expect(out).toBeNull();
    expect(afterMock).toHaveBeenCalledTimes(1);
    await flushAfter();
    expect(sendPushMock).toHaveBeenCalledTimes(1);
    expect(sendPushMock).toHaveBeenCalledWith(["m5"], "setlist", expect.any(Object), { silent: true });
    expect(upsertedDocs()).toHaveLength(0);
  });

  it("ADR-0106: nor does the silent aviso leave with the save", async () => {
    queueSetlistNotice({
      ...input,
      beforeSongs: [{ _key: "a", song: { _ref: "song-1" } }],
      push: { kind: "changed", recipients: ["m1"], muted: ["m5"] },
      committedAt: Date.now(),
    });
    await flushAfter();
    expect(sendPushMock).not.toHaveBeenCalled();
  });

  it("ADR-0106: a write that sends «Setlist de la semana» marks its notice, one that changes songs takes the mark off, and any other leaves it", async () => {
    const marks = () => outboxSets.map((s) => s.songsAnnounced);
    queueSetlistNotice({ ...input, push: { kind: "ready", recipients: ["m1"] }, committedAt: Date.now(), pushMode: "caller" });
    queueSetlistNotice({ ...input, push: { kind: "changed", recipients: ["m1"] }, committedAt: Date.now() });
    queueSetlistNotice({ ...input, push: null, committedAt: Date.now() });
    await flushAfter();
    expect(marks()).toEqual([true, false, undefined]);
  });

  it("pushMode «caller»: the approval sends its own folded push, so this block sends none", async () => {
    queueSetlistNotice({ ...input, push: { kind: "ready", recipients: ["m1"] }, committedAt: Date.now(), pushMode: "caller" });
    await flushAfter();
    expect(sendPushMock).not.toHaveBeenCalled();
    expect(upsertedDocs()).toHaveLength(1);
  });

  it("knownRecipients equal the queued notice's knownRecipients", async () => {
    const out = queueSetlistNotice(input);
    expect(out).toEqual({ kind: "setlist", roleId: "role-1", knownRecipients: ["m1", "m2"] });

    await flushAfter();
    expect(upsertedDocs()).toHaveLength(1);
    expect(upsertedDocs()[0].roleId).toBe(out!.roleId);
    expect(upsertedDocs()[0].knownRecipients).toEqual(out!.knownRecipients);
  });

  it.each([
    ["a draft service", { published: false }],
    ["a missing role", { roleId: "" }],
    ["a missing date", { serviceDate: "" }],
    ["no songs", { hasSongs: false }],
  ])("is null — and registers nothing — for %s", (_label, over) => {
    expect(queueSetlistNotice({ ...input, ...over })).toBeNull();
    expect(afterMock).not.toHaveBeenCalled();
  });

  it("is null when registering the deferred upsert threw and was swallowed", () => {
    afterThrowsOnce();
    expect(queueSetlistNotice(input)).toBeNull();
    expect(consoleError).toHaveBeenCalledTimes(1);
  });

  it("is a snapshot: editing it cannot change the notice that gets committed", async () => {
    const out = queueSetlistNotice(input);
    out!.knownRecipients.push("intruder");
    await flushAfter();
    expect(upsertedDocs()[0].knownRecipients).toEqual(["m1", "m2"]);
  });
});

// ── queuePublishedSetlistNotices ────────────────────────────────────────────

describe("queuePublishedSetlistNotices → { kind: 'publishedSetlist', subjects } | null", () => {
  const withSongs = {
    roleId: "role-a",
    roleType: "special_role" as const,
    serviceDate: "2026-08-09",
    role: { songs: [{ song: { _ref: "song-1" }, play_key: "C" }] },
    knownRecipients: ["m1"],
  };
  const withoutSongs = {
    roleId: "role-b",
    roleType: "special_role" as const,
    serviceDate: "2026-08-10",
    role: { songs: [] },
    knownRecipients: ["m2", "m3"],
  };

  it("lists every subject it handed to the deferred block, songs resolved later", async () => {
    const out = queuePublishedSetlistNotices([withSongs, withoutSongs]);
    expect(out).toEqual({
      kind: "publishedSetlist",
      subjects: [
        { roleId: "role-a", knownRecipients: ["m1"] },
        { roleId: "role-b", knownRecipients: ["m2", "m3"] },
      ],
      setlistPush: null,
    });

    // Song presence is decided inside `after()`: only the subject with songs is
    // minted. That is why the report must say "if the service has songs".
    await flushAfter();
    expect(upsertedDocs().map((d) => [d.roleId, d.knownRecipients])).toEqual([["role-a", ["m1"]]]);
    const described = new Map(out!.subjects.map((s) => [s.roleId, s.knownRecipients]));
    for (const doc of upsertedDocs()) {
      expect(doc.knownRecipients).toEqual(described.get(String(doc.roleId)));
    }
  });

  it("N-P1 D9.3: offers the READY push to the audiences of the publish, sent after the sweep only for services with songs", async () => {
    const audiences = new Map([
      ["2026-08-09", ["m1", "m9"]],
      ["2026-08-10", ["m2"]],
    ]);
    const out = queuePublishedSetlistNotices([withSongs, withoutSongs], { audiences, committedAt: Date.now() });
    expect(out?.setlistPush).toEqual({ recipients: ["m1", "m9", "m2"], roleIds: ["role-a", "role-b"] });
    await flushAfter();
    // Only role-a has songs: one push, to its day's audience, tapping into that service.
    expect(sendPushMock).toHaveBeenCalledTimes(1);
    expect(sendPushMock).toHaveBeenCalledWith(["m1", "m9"], "setlist", {
      title: "Setlist de la semana",
      body: "Ya están las canciones del servicio del domingo 9 ago.",
      path: "/?service=role-a",
    });
  });

  it("N-N1 D2: the muted get the same READY message silently, in the same block; the offer still names the push only", async () => {
    const audiences = new Map([["2026-08-09", ["m1"]]]);
    const muted = new Map([["2026-08-09", ["m5"]]]);
    const out = queuePublishedSetlistNotices([withSongs], { audiences, muted, committedAt: Date.now() });
    expect(out?.setlistPush).toEqual({ recipients: ["m1"], roleIds: ["role-a"] });
    await flushAfter();
    const payload = {
      title: "Setlist de la semana",
      body: "Ya están las canciones del servicio del domingo 9 ago.",
      path: "/?service=role-a",
    };
    expect(sendPushMock).toHaveBeenCalledTimes(2);
    expect(sendPushMock).toHaveBeenCalledWith(["m1"], "setlist", payload);
    expect(sendPushMock).toHaveBeenCalledWith(["m5"], "setlist", payload, { silent: true });
  });

  it("N-N1 D2: a multi-day publish gives the muted the same «N servicios» message an `all` member gets", async () => {
    const alsoWithSongs = { ...withSongs, roleId: "role-c", serviceDate: "2026-08-10" };
    const audiences = new Map([
      ["2026-08-09", ["m1"]],
      ["2026-08-10", ["m1"]],
    ]);
    const muted = new Map([
      ["2026-08-09", ["m5"]],
      ["2026-08-10", ["m5"]],
    ]);
    queuePublishedSetlistNotices([withSongs, alsoWithSongs], { audiences, muted, committedAt: Date.now() });
    await flushAfter();
    expect(sendPushMock).toHaveBeenCalledTimes(2);
    const loud = sendPushMock.mock.calls.find((c) => c.length === 3);
    const quiet = sendPushMock.mock.calls.find((c) => c.length === 4);
    expect(loud?.[0]).toEqual(["m1"]);
    expect(quiet?.[0]).toEqual(["m5"]);
    expect(quiet?.[2]).toEqual(loud?.[2]);
    expect((loud?.[2] as { path: string }).path).toBe("/");
    expect(quiet?.[3]).toEqual({ silent: true });
  });

  it("is null — and registers nothing — for an empty batch", () => {
    expect(queuePublishedSetlistNotices([])).toBeNull();
    expect(afterMock).not.toHaveBeenCalled();
  });

  it("is null when registering the deferred block threw and was swallowed", () => {
    afterThrowsOnce();
    expect(queuePublishedSetlistNotices([withSongs])).toBeNull();
    expect(consoleError).toHaveBeenCalledTimes(1);
  });

  it("is a snapshot: editing it cannot change the notice that gets committed", async () => {
    const out = queuePublishedSetlistNotices([withSongs]);
    out!.subjects[0].knownRecipients.push("intruder");
    await flushAfter();
    expect(upsertedDocs()[0].knownRecipients).toEqual(["m1"]);
  });
});

// ── planSetlistPush (N-P1 D9) ───────────────────────────────────────────────

describe("planSetlistPush → Promise<{ kind, recipients } | null>", () => {
  const song = (ref: string) => ({ _key: ref, song: { _ref: ref }, play_key: "C" });
  const future = "2099-08-09";
  it("READY with the PUT audience, resolved now; nothing sent here", async () => {
    operationalFetch.mockResolvedValueOnce([{ _id: "mem-all" }, { _id: "mem-off", setlist: "off" }]).mockResolvedValueOnce([]);
    const out = await planSetlistPush({ published: true, serviceDate: future, beforeSongs: [], afterSongs: [song("a")] });
    // N-N1 D2: the `off` member is not pushed, but keeps the aviso through the silent list.
    expect(out).toEqual({ kind: "ready", recipients: ["mem-all"], muted: ["mem-off"] });
    expect(sendPushMock).not.toHaveBeenCalled();
  });

  it("null and no read when nothing is due (key-only change)", async () => {
    const out = await planSetlistPush({ published: true, serviceDate: future, beforeSongs: [song("a")], afterSongs: [song("a")] });
    expect(out).toBeNull();
    expect(operationalFetch).not.toHaveBeenCalled();
  });

  it("null when the audience read failed and was swallowed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    operationalFetch.mockRejectedValueOnce(new Error("network"));
    await expect(
      planSetlistPush({ published: true, serviceDate: future, beforeSongs: [song("a")], afterSongs: [song("b")] }),
    ).resolves.toBeNull();
  });
});
