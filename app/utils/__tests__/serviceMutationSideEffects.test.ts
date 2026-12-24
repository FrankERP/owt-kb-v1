// Post-commit side effects for the protected service writers (A2 §7).
//
// Every delivery channel is mocked: recipients are asserted, nothing is sent.
// The two questions this file answers are "WHO hears about a committed change?"
// (derived from committed server state, never a client list) and "does a failed
// delivery stay swallowed?" (best-effort at-most-once, never a rollback).
//
// Since the notification-outbox design (spec §2/§7) a third question joins them:
// "WHAT is queued for the debounced email?" — one notice per member in the UNION
// of before- and after-assignees, each carrying that member's own seat labels.
// The `writeClient` transaction is recorded rather than executed, so the outbox
// upsert is asserted as a value.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// operationalClient is `import "server-only"` guarded; neutralize the marker so
// the module loads under vitest's node environment.
vi.mock("server-only", () => ({}));

const sendPushMock = vi.fn();
const sendAssignmentEmailsMock = vi.fn();
const sendAssignmentEmailsBatchMock = vi.fn();
const notifyProposalSubmittedMock = vi.fn();
const revalidateServiceViewsMock = vi.fn();
const revalidatePathMock = vi.fn();
const operationalFetch = vi.fn();
const sweepOutboxMock = vi.fn();
const sendEmailMock = vi.fn();
const afterCallbacks: (() => unknown)[] = [];

vi.mock("@/sanity/lib/operationalClient", () => ({
  operationalClient: { fetch: (...a: unknown[]) => operationalFetch(...a) },
  rawIntegrityClient: { fetch: vi.fn() },
}));

/* ── Outbox transaction recorder ────────────────────────────────────────────
 *
 * The upsert must be its OWN transaction on `writeClient` — never the business
 * transaction — so it is recorded per commit and asserted as a value.
 */

interface RecordedUpsert {
  createIfNotExists: Record<string, unknown>;
  patchSet: Record<string, unknown>;
  /** N-P1 D11.4: the `actors` ops, in call order (`setIfMissing`, then `append`). */
  patchOps?: unknown[][];
}

const outboxTransactions: RecordedUpsert[][] = [];
/** Set to make the next `commit()` reject, proving the failure stays swallowed. */
let outboxCommitError: Error | null = null;
/**
 * Ordered record of the two things a queueing `after()` block does — the outbox
 * commit and layer 2's opportunistic sweep (§3) — so their ORDER is assertable
 * rather than assumed.
 */
const eventLog: string[] = [];

function makeOutboxTransaction() {
  const ops: RecordedUpsert[] = [];
  outboxTransactions.push(ops);
  const byId = new Map<string, RecordedUpsert>();
  const tx = {
    createIfNotExists(doc: Record<string, unknown>) {
      const row: RecordedUpsert = { createIfNotExists: doc, patchSet: {} };
      byId.set(String(doc._id), row);
      ops.push(row);
      return tx;
    },
    patch(id: string, fn: (p: unknown) => unknown) {
      const row = byId.get(id);
      const p = {
        set(values: Record<string, unknown>) {
          if (row) Object.assign(row.patchSet, values);
          return p;
        },
        setIfMissing(values: Record<string, unknown>) {
          if (row) (row.patchOps ??= []).push(["setIfMissing", values]);
          return p;
        },
        append(selector: string, items: unknown[]) {
          if (row) (row.patchOps ??= []).push(["append", selector, items]);
          return p;
        },
      };
      fn(p);
      return tx;
    },
    async commit() {
      eventLog.push("upsert commit");
      if (outboxCommitError) throw outboxCommitError;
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
// assignmentEmail.ts also imports ./email, which imports the "server-only"
// package guard — unresolvable outside a Next.js server build.
vi.mock("@/app/utils/email", () => ({
  sendEmail: (...a: unknown[]) => sendEmailMock(...a),
  SEND_CONCURRENCY: 8,
  SEND_TIMEOUT_MS: 20_000,
}));
// PARTIAL on purpose: the two send paths are spied, but `rolesForMember` is the
// REAL seat-label vocabulary. Stubbing it would let the "each member's OWN seat
// labels" assertion pass against a label set the emails never use.
vi.mock("@/app/utils/assignmentEmail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/utils/assignmentEmail")>()),
  sendAssignmentEmails: (...a: unknown[]) => sendAssignmentEmailsMock(...a),
  sendAssignmentEmailsBatch: (...a: unknown[]) => sendAssignmentEmailsBatchMock(...a),
}));
vi.mock("@/app/utils/proposalNotify", () => ({
  notifyProposalSubmitted: (...a: unknown[]) => notifyProposalSubmittedMock(...a),
}));
// PARTIAL on purpose (spec §3, layer 2): the sweep itself is spied so nothing is
// sent, but `EMAIL_LIMIT`/`SEND_BUDGET_MS` stay the REAL exported defaults — the
// derating assertion below divides those rather than restating two numbers.
vi.mock("@/app/utils/outboxSweep", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/utils/outboxSweep")>()),
  sweepOutbox: (...a: unknown[]) => sweepOutboxMock(...a),
}));
vi.mock("@/app/utils/revalidate", () => ({
  revalidateServiceViews: (...a: unknown[]) => revalidateServiceViewsMock(...a),
}));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePathMock(...a) }));
vi.mock("next/server", async (importOriginal) => {
  const mod = await importOriginal<typeof import("next/server")>();
  return { ...mod, after: (fn: () => unknown) => void afterCallbacks.push(fn) };
});

import {
  notifyProposalPending,
  notifyProposalReview,
  proposalScreenPath,
  derateClock,
  isNoticeNeutralEdit,
  opportunisticSweepOptions,
  notifyRoleAssignments,
  notifyRolePublished,
  setlistAudiences,
  setlistPushAudience,
  setlistPushAudiences,
  setlistPushKind,
  publishSetlistPushes,
  pushBlockBound,
  proposalReviewRecipients,
  PUBLISH_WINDOWS,
  queueLeadNotesNotice,
  queuePublishedSetlistNotices,
  queueRoleNotices,
  queueSetlistNotice,
  revalidateProposalApproval,
  revalidateRoleMutation,
  revalidateRolePublication,
  revalidateSetlistSave,
  roleCreateNotice,
  roleUpdateNotice,
} from "@/app/utils/serviceMutationSideEffects";
import { DEBOUNCE_MS, isDue, outboxId, type NoticeLifecycle } from "@/app/utils/outboxNotice";
import { SEND_CONCURRENCY, SEND_TIMEOUT_MS } from "@/app/utils/email";
import { EMAIL_LIMIT, SEND_BUDGET_MS, SWEEP_DEADLINE_MS } from "@/app/utils/outboxSweep";
import type { NormalizedSeats } from "@/app/utils/roleWriteRequest";

function seats(over: Partial<NormalizedSeats> = {}): NormalizedSeats {
  return {
    leads: [],
    bgvs: [],
    chorus: [],
    instruments: [],
    foh: [],
    ...over,
  };
}

/** One member in each of the five seat paths. */
const ALL_FIVE = seats({
  leads: ["mem-lead"],
  bgvs: ["mem-bgv"],
  chorus: ["mem-chorus"],
  instruments: [{ instrument: "Bajo", personId: "mem-inst" }],
  foh: [{ role: "Sonido", personId: "mem-foh" }],
});

beforeEach(() => {
  vi.clearAllMocks();
  afterCallbacks.length = 0;
  outboxTransactions.length = 0;
  outboxCommitError = null;
  eventLog.length = 0;
  operationalFetch.mockReset();
  sendEmailMock.mockReset();
  sendEmailMock.mockResolvedValue({ ok: true });
  sweepOutboxMock.mockImplementation(async () => {
    eventLog.push("sweep");
    return { claimed: 0, emailed: 0, consumed: 0, deferred: 0, unserved: 0, repended: 0, lost: 0, failed: 0, skipped: 0 };
  });
});

/** Run every registered `after()` callback, draining anything they enqueue. */
async function flushAfter(): Promise<void> {
  for (let guard = 0; guard < 10 && afterCallbacks.length; guard++) {
    const batch = afterCallbacks.splice(0);
    for (const cb of batch) await cb();
  }
}

// ── Who hears about a role change ───────────────────────────────────────────

describe("roleCreateNotice", () => {
  it("a published create names every initial assignee across all five seat paths", () => {
    const notice = roleCreateNotice({
      published: true,
      seats: ALL_FIVE,
      type: "sunday_role",
      date: "2026-08-09",
    });
    expect(notice?.recipients).toEqual([
      "mem-lead",
      "mem-bgv",
      "mem-chorus",
      "mem-inst",
      "mem-foh",
    ]);
    expect(notice?.kind).toBe("created");
    expect(notice?.body).toEqual({
      leads: ["mem-lead"],
      bgvs: ["mem-bgv"],
      chorus: ["mem-chorus"],
      instruments: [{ instrument: "Bajo", personId: "mem-inst" }],
      foh: [{ role: "Sonido", personId: "mem-foh" }],
    });
  });

  it("a draft create is silent", () => {
    expect(
      roleCreateNotice({ published: false, seats: ALL_FIVE, type: "sunday_role", date: "2026-08-09" }),
    ).toBeNull();
  });

  it("a published create with no assignees is silent", () => {
    expect(
      roleCreateNotice({ published: true, seats: seats(), type: "special_role", date: "2026-08-09" }),
    ).toBeNull();
  });
});

describe("roleUpdateNotice", () => {
  const before = ["mem-1"];
  const afterSeats = seats({ leads: ["mem-1", "mem-2"], bgvs: ["mem-3"] });

  it("names ONLY the newly added assignees of the destination role", () => {
    const notice = roleUpdateNotice({
      published: true,
      beforeAssignees: before,
      after: afterSeats,
      type: "sunday_role",
      date: "2026-08-09",
    });
    expect(notice?.recipients).toEqual(["mem-2", "mem-3"]);
    expect(notice?.kind).toBe("updated");
  });

  it("treats a missing published field as grandfathered published", () => {
    const notice = roleUpdateNotice({
      published: undefined,
      beforeAssignees: before,
      after: afterSeats,
      type: "sunday_role",
      date: "2026-08-09",
    });
    expect(notice?.recipients).toEqual(["mem-2", "mem-3"]);
  });

  it("a draft edit is silent", () => {
    expect(
      roleUpdateNotice({
        published: false,
        beforeAssignees: before,
        after: afterSeats,
        type: "sunday_role",
        date: "2026-08-09",
      }),
    ).toBeNull();
  });

  it("no newly added assignee is silent (a removal or a no-op)", () => {
    expect(
      roleUpdateNotice({
        published: true,
        beforeAssignees: ["mem-1", "mem-2", "mem-3"],
        after: seats({ leads: ["mem-1"] }),
        type: "sunday_role",
        date: "2026-08-09",
      }),
    ).toBeNull();
  });
});

// ── Fan-out ─────────────────────────────────────────────────────────────────

describe("notifyRoleAssignments", () => {
  // N-P1 D12: pushes go only for services from today on, so the August
  // fixtures need an August "today".
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-01T18:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const noticeA = roleCreateNotice({
    published: true,
    seats: seats({ leads: ["mem-1"] }),
    type: "sunday_role",
    date: "2026-08-09",
  });
  const noticeB = roleUpdateNotice({
    published: true,
    beforeAssignees: [],
    after: seats({ chorus: ["mem-9"] }),
    type: "saturday_role",
    date: "2026-08-08",
  });

  it("registers ONE deferred attempt for the whole batch, pushing per role", async () => {
    notifyRoleAssignments([noticeA, noticeB]);
    expect(afterCallbacks).toHaveLength(1);
    expect(sendPushMock).not.toHaveBeenCalled();

    await afterCallbacks[0]();
    expect(sendPushMock).toHaveBeenCalledTimes(2);
    expect(sendPushMock.mock.calls[0]).toEqual([
      ["mem-1"],
      "assignments",
      { title: "Nuevo servicio asignado", body: "Te asignaron el servicio del domingo 9 ago.", path: "/me" },
    ]);
    expect(sendPushMock.mock.calls[1]).toEqual([
      ["mem-9"],
      "assignments",
      { title: "Servicio actualizado", body: "Te asignaron el servicio del sábado 8 ago.", path: "/me" },
    ]);
  });

  it("no longer sends an immediate assignment email — the outbox absorbed it (§7)", async () => {
    notifyRoleAssignments([noticeA, noticeB]);
    await flushAfter();
    // Keeping it would produce "te asignaron" now and "tu rol cambió" fifteen
    // minutes later for one edit.
    expect(sendAssignmentEmailsMock).not.toHaveBeenCalled();
    // The push leg is unchanged: members still get an immediate in-app signal.
    expect(sendPushMock).toHaveBeenCalledTimes(2);
  });

  it("stays entirely silent for no notices, nulls, or empty recipients", () => {
    notifyRoleAssignments([]);
    notifyRoleAssignments([null, null]);
    notifyRoleAssignments([
      { recipients: [], type: "sunday_role", date: "2026-08-09", body: {}, kind: "updated" },
    ]);
    expect(afterCallbacks).toHaveLength(0);
  });

  it("swallows a failing delivery and still attempts the rest", async () => {
    sendPushMock.mockRejectedValueOnce(new Error("fcm down"));
    notifyRoleAssignments([noticeA, noticeB]);
    await expect(afterCallbacks[0]()).resolves.toBeUndefined();
    // The failed push did not abort the batch.
    expect(sendPushMock).toHaveBeenCalledTimes(2);
  });
});

// ── Outbox queueing (spec §2) ───────────────────────────────────────────────

describe("queueRoleNotices", () => {
  const ROLE_ID = "role-1";
  const base = {
    roleId: ROLE_ID,
    roleType: "sunday_role" as const,
    serviceDate: "2026-08-09",
    published: true,
  };

  const leadsOf = (...ids: string[]) => seats({ leads: ids });
  const bgvsOf = (...ids: string[]) => seats({ bgvs: ids });

  const upserted = () => outboxTransactions.flat();
  const upsertedIds = () => upserted().map((u) => String(u.createIfNotExists._id));
  const upsertFor = (memberId: string) => {
    const id = outboxId("role", `${memberId}__${ROLE_ID}`);
    return upserted().find((u) => u.createIfNotExists._id === id)!;
  };

  it("queues one notice per member in the UNION of before and after", async () => {
    // Removals must be covered, which `addedAssignees` never was: it diffed
    // member ids, so being dropped from a service said nothing at all.
    queueRoleNotices({
      ...base,
      beforeSeats: leadsOf("m1", "m2"),
      afterSeats: leadsOf("m2", "m3"),
    });
    await flushAfter();
    expect(upsertedIds()).toHaveLength(3);
    expect(upsertedIds().sort()).toEqual(
      ["m1", "m2", "m3"].map((m) => outboxId("role", `${m}__${ROLE_ID}`)).sort(),
    );
    // …and the dropped member is genuinely one of them.
    expect(upsertFor("m1")).toBeTruthy();
  });

  it("N-P1 D11.4: appends the write's actor to every notice's `actors`", async () => {
    queueRoleNotices({ ...base, beforeSeats: leadsOf("m1"), afterSeats: leadsOf("m2"), actorId: "admin-1" });
    await flushAfter();
    for (const m of ["m1", "m2"]) {
      expect(upsertFor(m).patchOps).toEqual([
        ["setIfMissing", { actors: [] }],
        ["append", "actors", ["admin-1"]],
      ]);
      // Never on the create alone: the patch is what reaches an existing notice too.
      expect(upsertFor(m).createIfNotExists.actors).toBeUndefined();
    }
  });

  it("N-P1 D11.4: a write with no actor (a script) touches no `actors`", async () => {
    queueRoleNotices({ ...base, beforeSeats: leadsOf("m1"), afterSeats: leadsOf("m1", "m2") });
    await flushAfter();
    expect(upsertFor("m2").patchOps).toBeUndefined();
  });

  it("N-P1 D11.4: layer 2's route deadline is the commit + 50 s, not the after() block's start", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-08-01T18:00:00Z"));
      const committedAt = Date.now();
      queueRoleNotices({ ...base, beforeSeats: leadsOf("m1"), afterSeats: leadsOf("m2") });
      vi.setSystemTime(new Date("2026-08-01T18:00:07Z"));
      await flushAfter();
      expect(sweepOutboxMock).toHaveBeenCalledWith(expect.objectContaining({ routeDeadlineAt: committedAt + 50_000 }));
    } finally {
      vi.useRealTimers();
    }
  });

  it("snapshots each member's OWN seat labels, taken from the BEFORE state", async () => {
    queueRoleNotices({ ...base, beforeSeats: leadsOf("m1"), afterSeats: bgvsOf("m1") });
    await flushAfter();
    expect(upsertFor("m1").createIfNotExists.before).toEqual({ beforeRoles: ["Líder"] });
    // That is what lets a member who was never introduced to a service stay
    // silent when it is deleted: an absent member's own labels are empty.
    expect(upsertFor("m1").createIfNotExists.knownRecipients).toEqual(["m1"]);
  });

  it("records the identity a deleted role can no longer answer for", async () => {
    queueRoleNotices({ ...base, beforeSeats: leadsOf("m1"), afterSeats: leadsOf("m1") });
    await flushAfter();
    const doc = upsertFor("m1").createIfNotExists;
    expect(doc).toMatchObject({
      _type: "notificationOutbox",
      kind: "role",
      subjectKey: `m1__${ROLE_ID}`,
      memberId: "m1",
      roleId: ROLE_ID,
      proposalId: null,
      serviceDate: "2026-08-09",
      roleType: "sunday_role",
      status: "pending",
      claimedAt: null,
    });
    // The patch only slides the debounce and re-pends; `before` and `deadline`
    // survive a whole burst of edits.
    expect(Object.keys(upsertFor("m1").patchSet).sort()).toEqual(["notifyAfter", "servedRecipients", "status"]);
  });

  it("queues nothing for a draft service", async () => {
    queueRoleNotices({ ...base, published: false, beforeSeats: null, afterSeats: leadsOf("m1") });
    await flushAfter();
    expect(upsertedIds()).toHaveLength(0);
    expect(afterCallbacks).toHaveLength(0);
  });

  it("treats a missing published field as grandfathered published", async () => {
    queueRoleNotices({ ...base, published: undefined, beforeSeats: null, afterSeats: leadsOf("m1") });
    await flushAfter();
    expect(upsertedIds()).toHaveLength(1);
  });

  it("queues per CURRENT assignee on a delete, with their pre-delete labels", async () => {
    queueRoleNotices({ ...base, deleted: true, beforeSeats: leadsOf("m1"), afterSeats: null });
    await flushAfter();
    expect(upsertFor("m1").createIfNotExists.before).toEqual({ beforeRoles: ["Líder"] });
  });

  it("stays silent when neither state names anybody", async () => {
    queueRoleNotices({ ...base, beforeSeats: null, afterSeats: seats() });
    await flushAfter();
    expect(afterCallbacks).toHaveLength(0);
    expect(upsertedIds()).toHaveLength(0);
  });

  it("commits in its OWN transaction and swallows a failed outbox write", async () => {
    // A failed outbox op must never abort a committed content write, so the
    // upsert is never part of the business transaction and never rethrows.
    outboxCommitError = new Error("sanity down");
    queueRoleNotices({ ...base, beforeSeats: null, afterSeats: leadsOf("m1") });
    expect(afterCallbacks).toHaveLength(1);
    await expect(afterCallbacks[0]()).resolves.toBeUndefined();
    expect(outboxTransactions).toHaveLength(1);
  });
});

describe("notifyRolePublished", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-01T18:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const services = [
    { recipients: ["mem-1"], type: "sunday_role" as const, date: "2026-08-09", body: { leads: ["mem-1"] } },
    { recipients: ["mem-9"], type: "saturday_role" as const, date: "2026-08-08", body: { chorus: ["mem-9"] } },
  ];

  it("pushes to every current assignee per service and sends ONE consolidated email batch", async () => {
    notifyRolePublished(services);
    expect(afterCallbacks).toHaveLength(1);
    await afterCallbacks[0]();
    expect(sendPushMock).toHaveBeenCalledTimes(2);
    expect(sendPushMock.mock.calls[1][0]).toEqual(["mem-9"]);
    expect(sendAssignmentEmailsBatchMock).toHaveBeenCalledTimes(1);
    expect(sendAssignmentEmailsBatchMock.mock.calls[0][0]).toEqual([
      { type: "sunday_role", date: "2026-08-09", body: { leads: ["mem-1"] } },
      { type: "saturday_role", date: "2026-08-08", body: { chorus: ["mem-9"] } },
    ]);
  });

  it("an unpublish or an empty transition batch is silent", () => {
    notifyRolePublished([]);
    expect(afterCallbacks).toHaveLength(0);
  });

  it("swallows a failing batch email", async () => {
    sendAssignmentEmailsBatchMock.mockRejectedValueOnce(new Error("smtp down"));
    notifyRolePublished(services);
    await expect(afterCallbacks[0]()).resolves.toBeUndefined();
  });
});

// ── Setlist audience ────────────────────────────────────────────────────────

describe("setlistPushAudience (N-P1 D9: the PUT's audience, batched by day)", () => {
  it("uses the setlistRecipientIds audience derived from committed server state", async () => {
    operationalFetch
      .mockResolvedValueOnce([
        { _id: "mem-all" },
        { _id: "mem-assigned", setlist: "assigned" },
        { _id: "mem-elsewhere", setlist: "assigned" },
        { _id: "mem-off", setlist: "off" },
      ])
      .mockResolvedValueOnce([{ _id: "r1", date: "2026-08-09", members: ["mem-assigned"] }])
      .mockResolvedValueOnce([{ _id: "mem-assigned", setlist: "assigned" }]);
    await expect(setlistPushAudience("2026-08-09")).resolves.toEqual(["mem-all", "mem-assigned"]);
    // The assigned-member read covers all five seat paths, bound by day, published only.
    const assignedQuery = String(operationalFetch.mock.calls[1][0]);
    for (const path of ["Lead[]._ref", "BGVs[]._ref", "Chorus[]._ref", "instruments[].person._ref", "foh_team[].person._ref"]) {
      expect(assignedQuery).toContain(path);
    }
    expect(assignedQuery).toContain("published != false");
    expect(operationalFetch.mock.calls[1][1]).toEqual({ days: ["2026-08-09"] });
  });

  it("still includes a member the broadcast query missed but who is assigned that day", async () => {
    operationalFetch
      .mockResolvedValueOnce([{ _id: "mem-all" }])
      .mockResolvedValueOnce([{ _id: "r1", date: "2026-08-09", members: ["mem-retired-assigned", "mem-off-assigned"] }])
      .mockResolvedValueOnce([
        { _id: "mem-retired-assigned", setlist: "assigned" },
        { _id: "mem-off-assigned", setlist: "off" },
      ]);
    await expect(setlistPushAudience("2026-08-09")).resolves.toEqual(["mem-all", "mem-retired-assigned"]);
    const idRead = String(operationalFetch.mock.calls[2][0]);
    expect(idRead).toContain("_id in $assigned");
  });

  it("makes no id-resolution read when nobody is assigned", async () => {
    operationalFetch.mockResolvedValueOnce([{ _id: "mem-all" }]).mockResolvedValueOnce([]);
    await expect(setlistPushAudience("2026-08-09")).resolves.toEqual(["mem-all"]);
    expect(operationalFetch).toHaveBeenCalledTimes(2);
  });

  it("several days: one read per audience part, an assignee only on their own day", async () => {
    operationalFetch
      .mockResolvedValueOnce([{ _id: "mem-all" }])
      .mockResolvedValueOnce([
        { _id: "r1", date: "2026-08-08", members: ["sat"] },
        { _id: "r2", date: "2026-08-09", members: ["sun"] },
      ])
      .mockResolvedValueOnce([
        { _id: "sat", setlist: "assigned" },
        { _id: "sun", setlist: "assigned" },
      ]);
    const out = await setlistPushAudiences(["2026-08-08", "2026-08-09", "2026-08-08"]);
    expect(operationalFetch).toHaveBeenCalledTimes(3);
    expect(out.get("2026-08-08")).toEqual(["mem-all", "sat"]);
    expect(out.get("2026-08-09")).toEqual(["mem-all", "sun"]);
  });
});

describe("setlistAudiences (N-N1 D2: the push list and the muted list, from the same reads)", () => {
  it("push is exactly the push audience; muted is every `off` member, in every day's list, never overlapping", async () => {
    operationalFetch
      .mockResolvedValueOnce([
        { _id: "mem-all" },
        { _id: "mem-off", setlist: "off" },
        { _id: "mem-assigned", setlist: "assigned" },
      ])
      .mockResolvedValueOnce([
        { _id: "r1", date: "2026-08-08", members: ["mem-assigned"] },
        { _id: "r2", date: "2026-08-09", members: ["mem-off-seated"] },
      ])
      .mockResolvedValueOnce([
        { _id: "mem-assigned", setlist: "assigned" },
        { _id: "mem-off-seated", setlist: "off" },
      ]);
    const out = await setlistAudiences(["2026-08-08", "2026-08-09"]);
    // The same three reads as the push audience alone.
    expect(operationalFetch).toHaveBeenCalledTimes(3);
    expect(out.get("2026-08-08")).toEqual({ push: ["mem-all", "mem-assigned"], muted: ["mem-off", "mem-off-seated"] });
    expect(out.get("2026-08-09")).toEqual({ push: ["mem-all"], muted: ["mem-off", "mem-off-seated"] });
  });

  it("the legacy `assigned` keeps its meaning for the aviso too: off its seated days it is in neither list", async () => {
    operationalFetch
      .mockResolvedValueOnce([{ _id: "mem-assigned", setlist: "assigned" }])
      .mockResolvedValueOnce([]);
    const out = await setlistAudiences(["2026-08-09"]);
    expect(out.get("2026-08-09")).toEqual({ push: [], muted: [] });
  });

  it("the thin wrappers keep answering the push list only", async () => {
    operationalFetch.mockResolvedValueOnce([{ _id: "mem-all" }, { _id: "mem-off", setlist: "off" }]).mockResolvedValueOnce([]);
    await expect(setlistPushAudience("2026-08-09")).resolves.toEqual(["mem-all"]);
  });
});

describe("setlistPushKind (N-P1 D9.1)", () => {
  const song = (ref: string, key = "C") => ({ _key: ref, song: { _ref: ref }, play_key: key });
  const base = { published: true, serviceDate: "2026-12-13", today: "2026-12-09" };
  it("READY on no songs → songs", () => {
    expect(setlistPushKind({ ...base, beforeSongs: [], afterSongs: [song("a")] })).toBe("ready");
    expect(setlistPushKind({ ...base, beforeSongs: null, afterSongs: [song("a")] })).toBe("ready");
  });
  it("CHANGED on a song-set or song-order change", () => {
    expect(setlistPushKind({ ...base, beforeSongs: [song("a")], afterSongs: [song("b")] })).toBe("changed");
    expect(setlistPushKind({ ...base, beforeSongs: [song("a"), song("b")], afterSongs: [song("b"), song("a")] })).toBe("changed");
  });
  it("nothing for a key-only change, a cleared setlist, a draft or a past service", () => {
    expect(setlistPushKind({ ...base, beforeSongs: [song("a")], afterSongs: [song("a", "D")] })).toBeNull();
    expect(setlistPushKind({ ...base, beforeSongs: [song("a")], afterSongs: [] })).toBeNull();
    expect(setlistPushKind({ ...base, published: false, beforeSongs: [], afterSongs: [song("a")] })).toBeNull();
    expect(setlistPushKind({ ...base, serviceDate: "2026-12-08", beforeSongs: [], afterSongs: [song("a")] })).toBeNull();
  });
  it("today counts as not past", () => {
    expect(setlistPushKind({ ...base, serviceDate: "2026-12-09", beforeSongs: [], afterSongs: [song("a")] })).toBe("ready");
  });
});

describe("publishSetlistPushes (N-P1 D9.3)", () => {
  it("one push per member per write: one service → that service, several → «N servicios»", () => {
    const groups = publishSetlistPushes(
      [
        { roleId: "r1", serviceDate: "2026-12-12" },
        { roleId: "r2", serviceDate: "2026-12-13" },
      ],
      new Map([
        ["2026-12-12", ["a", "both"]],
        ["2026-12-13", ["b", "both"]],
      ]),
    );
    const byBody = Object.fromEntries(groups.map((g) => [`${g.payload.body}|${g.payload.path}`, g.recipients.sort()]));
    expect(byBody).toEqual({
      "Ya están las canciones del servicio del sábado 12 dic.|/?service=r1": ["a"],
      "Ya están las canciones del servicio del domingo 13 dic.|/?service=r2": ["b"],
      "Ya están las canciones de 2 servicios.|/": ["both"],
    });
  });
});

describe("pushBlockBound (D9.1/D12)", () => {
  it("min(8 s, 50 s − elapsed), null under 2 s", () => {
    expect(pushBlockBound(0, 1_000)).toBe(8_000);
    expect(pushBlockBound(0, 45_000)).toBe(5_000);
    expect(pushBlockBound(0, 48_500)).toBeNull();
  });
});

describe("setlist notice serviceDate guard", () => {
  // A notice with no usable date could never render a correct subject line, and
  // at flush `isPast("", today)` (a lexicographic YYYY-MM-DD comparison) has no
  // defined reading for `""`. The mint boundary must refuse it outright rather
  // than lean on that comparison's incidental behavior.
  const upserted = () => outboxTransactions.flat();

  it("queueSetlistNotice mints nothing when serviceDate is empty", async () => {
    queueSetlistNotice({
      roleId: "role-1",
      roleType: "sunday_role",
      serviceDate: "",
      published: true,
      beforeSongs: [],
      hasSongs: true,
      knownRecipients: [],
    });
    await flushAfter();
    expect(afterCallbacks).toHaveLength(0);
    expect(upserted()).toHaveLength(0);
  });

  it("queueSetlistNotice mints nothing when serviceDate is missing", async () => {
    queueSetlistNotice({
      roleId: "role-1",
      roleType: "sunday_role",
      serviceDate: undefined as unknown as string,
      published: true,
      beforeSongs: [],
      hasSongs: true,
      knownRecipients: [],
    });
    await flushAfter();
    expect(afterCallbacks).toHaveLength(0);
    expect(upserted()).toHaveLength(0);
  });

  it("queueSetlistNotice mints a notice once serviceDate is a real date (control)", async () => {
    queueSetlistNotice({
      roleId: "role-1",
      roleType: "sunday_role",
      serviceDate: "2026-08-09",
      published: true,
      beforeSongs: [],
      hasSongs: true,
      knownRecipients: [],
    });
    await flushAfter();
    expect(upserted()).toHaveLength(1);
  });

  it("queuePublishedSetlistNotices mints nothing for a subject with an empty serviceDate", async () => {
    queuePublishedSetlistNotices([
      {
        roleId: "role-2",
        roleType: "special_role",
        serviceDate: "",
        role: { songs: [{ song: { _ref: "song-1" }, play_key: "C" }] },
        knownRecipients: [],
      },
    ]);
    await flushAfter();
    expect(upserted()).toHaveLength(0);
  });

  it("queuePublishedSetlistNotices mints nothing for a subject with a missing serviceDate", async () => {
    queuePublishedSetlistNotices([
      {
        roleId: "role-2",
        roleType: "special_role",
        serviceDate: undefined as unknown as string,
        role: { songs: [{ song: { _ref: "song-1" }, play_key: "C" }] },
        knownRecipients: [],
      },
    ]);
    await flushAfter();
    expect(upserted()).toHaveLength(0);
  });

  it("queuePublishedSetlistNotices still mints for the other subjects in the same batch", async () => {
    queuePublishedSetlistNotices([
      {
        roleId: "role-2",
        roleType: "special_role",
        serviceDate: "",
        role: { songs: [{ song: { _ref: "song-1" }, play_key: "C" }] },
        knownRecipients: [],
      },
      {
        roleId: "role-3",
        roleType: "special_role",
        serviceDate: "2026-08-09",
        role: { songs: [{ song: { _ref: "song-1" }, play_key: "C" }] },
        knownRecipients: [],
      },
    ]);
    await flushAfter();
    expect(upserted()).toHaveLength(1);
    expect(upserted()[0].createIfNotExists._id).toBe(outboxId("setlist", "role-3"));
  });
});

/* ── The publish notice is NOT debounced (ADR-0037) ──────────────────────────
 *
 * The requirement these guard: a published setlist reaches the team within five
 * minutes of the click, and in practice within seconds. Before this, publishing
 * queued the notice with the ordinary 5-minute debounce, so the earliest it
 * could go out was 5 minutes plus however long until the next Cloud Scheduler
 * tick — 5 to 10 minutes, and up to the 60-minute ceiling if anyone kept
 * editing inside the window.
 *
 * These assert on `isDue` — the sweep's OWN predicate — rather than on a raw
 * timestamp, so they keep testing the thing that decides whether an email is
 * sent even if the window arithmetic is refactored underneath them.
 */
describe("the publish transition sends immediately, not on the debounce", () => {
  const publishSubject = {
    roleId: "role-pub",
    roleType: "special_role" as const,
    serviceDate: "2026-08-09",
    role: { songs: [{ song: { _ref: "song-1" }, play_key: "C" } ] },
    knownRecipients: [],
  };

  const upserted = () => outboxTransactions.flat();

  /** The lifecycle the sweep would read back for the notice just committed. */
  function lifecycleOf(row: RecordedUpsert): NoticeLifecycle {
    const created = row.createIfNotExists;
    return {
      status: "pending",
      notifyAfter: String(row.patchSet.notifyAfter ?? created.notifyAfter),
      deadline: String(created.deadline),
      claimedAt: null,
    };
  }

  /* The clock is sampled AFTER the flush, never before it.
   *
   * The queueing code takes its own `new Date()` inside the `after()` block, so
   * a timestamp taken before the flush is <= the notice's `notifyAfter` and
   * these assertions would hold only when both calls land in the same
   * millisecond. That first version passed 15/15 runs idle and failed under
   * parallel load — a flaky guard on a protected branch, which invites someone
   * to weaken the very assertion this change exists for.
   *
   * Sampling after is also the more faithful model: the real sweep reads its
   * `now` strictly after the commit it is sweeping. */
  it("is DUE the moment it is committed, so layer 2 sends it in the same request", async () => {
    queuePublishedSetlistNotices([publishSubject]);
    await flushAfter();
    const sweptAt = new Date();

    const [row] = upserted();
    expect(row).toBeDefined();
    // The assertion the whole change exists for. With the 5-minute debounce this
    // is false for another five minutes, layer 2's sweep skips the notice, and
    // the team waits for a Scheduler tick on top of that.
    expect(
      isDue(lifecycleOf(row), sweptAt),
      "a published setlist was not due at commit — the team waits for a Scheduler tick",
    ).toBe(true);
  });

  it("writes the same immediate window on BOTH halves of the upsert", async () => {
    // `createIfNotExists` covers the first publish; `patchSet` covers a
    // republish, where the document already exists and only the patch applies.
    queuePublishedSetlistNotices([publishSubject]);
    await flushAfter();
    const sweptAt = new Date();

    const [row] = upserted();
    expect(Date.parse(String(row.createIfNotExists.notifyAfter))).toBeLessThanOrEqual(
      sweptAt.getTime(),
    );
    expect(Date.parse(String(row.patchSet.notifyAfter))).toBeLessThanOrEqual(sweptAt.getTime());
  });

  it("orders the sweep after the commit, so the due notice is actually swept", async () => {
    // Composed with the two above, this is the end-to-end property: the notice
    // is due, and the sweep that could send it runs after it exists. Either half
    // alone would let a publish sit in the outbox.
    queuePublishedSetlistNotices([publishSubject]);
    await flushAfter();
    expect(eventLog).toEqual(["upsert commit", "sweep"]);
    expect(sweepOutboxMock).toHaveBeenCalledTimes(1);
  });

  it("pins the override itself — no debounce, and the ceiling left alone", () => {
    expect(PUBLISH_WINDOWS.debounceMs).toBe(0);
    expect(PUBLISH_WINDOWS.maxWindowMs).toBeUndefined();
  });

  /* The scope guards. Setting `debounceMs: 0` inside `buildUpsert`, or passing
   * `PUBLISH_WINDOWS` at a sibling call site, would satisfy every assertion
   * above while silently un-debouncing notices that must keep their window.
   *
   * Sampling the clock BEFORE the flush is correct HERE and not above: the code
   * under test takes its `now` at or after `committedAt`, so a debounced
   * `notifyAfter` is `>= committedAt + DEBOUNCE_MS` whatever the drift. The
   * inequality only tightens as the clock advances. */
  it("does NOT widen to ordinary setlist edits, which still debounce", async () => {
    const committedAt = new Date();
    queueSetlistNotice({
      roleId: "role-edit",
      roleType: "sunday_role",
      serviceDate: "2026-08-09",
      published: true,
      beforeSongs: [],
      hasSongs: true,
      knownRecipients: [],
    });
    await flushAfter();

    const [row] = upserted();
    expect(isDue(lifecycleOf(row), committedAt)).toBe(false);
    expect(Date.parse(String(row.createIfNotExists.notifyAfter))).toBeGreaterThanOrEqual(
      committedAt.getTime() + DEBOUNCE_MS,
    );
  });

  it("does NOT widen to role notices either", async () => {
    // The sibling call site nothing else in the repo asserts on: the role
    // notice's own patch is checked for its KEYS elsewhere, never for
    // `notifyAfter`'s value, so `PUBLISH_WINDOWS` applied here would have shipped
    // green.
    const committedAt = new Date();
    queueRoleNotices({
      roleId: "role-seats",
      roleType: "sunday_role",
      serviceDate: "2026-08-09",
      published: true,
      beforeSeats: seats({ leads: ["m1"] }),
      afterSeats: seats({ leads: ["m1", "m2"] }),
    });
    await flushAfter();

    const rows = upserted();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(isDue(lifecycleOf(row), committedAt)).toBe(false);
      expect(Date.parse(String(row.createIfNotExists.notifyAfter))).toBeGreaterThanOrEqual(
        committedAt.getTime() + DEBOUNCE_MS,
      );
    }
  });
});

// ── Layer 2: the opportunistic sweep (spec §3) ──────────────────────────────

describe("layer 2's destroyed-mail alarm", () => {
  const roleInput = {
    roleId: "role-alarm",
    roleType: "sunday_role" as const,
    serviceDate: "2026-08-09",
    published: true,
    beforeSeats: seats({ leads: ["m1"] }),
    afterSeats: seats({ leads: ["m1", "m2"] }),
  };

  /** A super-admin the alarm can actually reach. */
  function reachableSuperAdmin() {
    operationalFetch.mockImplementation(async (query: string) =>
      typeof query === "string" && query.includes("super-admin")
        ? [{ _id: "sa-1", email: "boss@example.org" }]
        : [],
    );
  }
  const alarmSends = () =>
    sendEmailMock.mock.calls.filter((c) => /descartaron/.test(String(c[0]?.subject)));

  // Restored: no other test in this file mutates env, and leaving it set would
  // silently pre-empt a future one that needs a narrowed allowlist.
  const priorAllowlist = process.env.EMAIL_ALLOWLIST;
  afterEach(() => {
    if (priorAllowlist === undefined) delete process.env.EMAIL_ALLOWLIST;
    else process.env.EMAIL_ALLOWLIST = priorAllowlist;
  });

  it("mails a super-admin when the sweep destroyed mail", async () => {
    reachableSuperAdmin();
    process.env.EMAIL_ALLOWLIST = "*";
    sweepOutboxMock.mockResolvedValue({
      claimed: 1, emailed: 0, consumed: 1, deferred: 0,
      unserved: 0, repended: 0, lost: 0, failed: 2, skipped: 0,
    });
    queueRoleNotices(roleInput);
    await flushAfter();
    expect(alarmSends()).toHaveLength(1);
    expect(alarmSends()[0][0].to).toBe("boss@example.org");
  });

  // Half of the pin for this change, and it is worth being exact about WHICH
  // half: `sweepOutbox` is mocked in this file, so what follows asserts the GATE
  // — given `failed: 0, lost: 0`, layer 2 sends nothing. It does NOT prove that
  // budget exhaustion actually produces those zeroes.
  //
  // That other half — the premise issue #20 got wrong — is pinned where the real
  // sweep runs: `outboxSweep.test.ts`, "stops sending at the wall-clock budget
  // and re-pends instead of consuming", which asserts `lost` AND `failed` are 0
  // with `sendBudgetMs: 0`. Both are needed; neither alone is the claim.
  it("stays silent when the sweep merely ran out of budget", async () => {
    reachableSuperAdmin();
    process.env.EMAIL_ALLOWLIST = "*";
    sweepOutboxMock.mockResolvedValue({
      claimed: 3, emailed: 2, consumed: 1, deferred: 2,
      unserved: 9, repended: 2, lost: 0, failed: 0, skipped: 0,
    });
    queueRoleNotices(roleInput);
    await flushAfter();
    expect(alarmSends()).toHaveLength(0);
  });

  // The commit already succeeded by the time the sweep runs, so nothing here may
  // turn a committed content write into a 500.
  it("does not throw when the sweep itself failed", async () => {
    reachableSuperAdmin();
    sweepOutboxMock.mockRejectedValue(new Error("sweep exploded"));
    queueRoleNotices(roleInput);
    await expect(flushAfter()).resolves.toBeUndefined();
    expect(alarmSends()).toHaveLength(0);
  });
});

describe("the opportunistic sweep", () => {
  const roleInput = {
    roleId: "role-1",
    roleType: "sunday_role" as const,
    serviceDate: "2026-08-09",
    published: true,
    beforeSeats: seats({ leads: ["m1"] }),
    afterSeats: seats({ leads: ["m2"] }),
  };

  const setlistInput = {
    roleId: "role-1",
    roleType: "sunday_role" as const,
    serviceDate: "2026-08-09",
    published: true,
    beforeSongs: [],
    hasSongs: true,
    knownRecipients: [],
  };

  const leadNotesInput = {
    proposalId: "prop-1",
    serviceDate: "2026-08-09",
    previousStatus: "pending",
    beforeNotes: "antes",
    beforeMessageCount: 1,
  };

  it("every committed write that queues a notice also sweeps due notices", async () => {
    queueRoleNotices(roleInput);
    await flushAfter();
    expect(sweepOutboxMock).toHaveBeenCalledTimes(1);
  });

  it("derates the recipient limit by half, and the SPENDABLE send time by half", async () => {
    // Halving only the limit would let a layer-2 sweep spend a FULL send budget
    // after the write route already consumed part of its `maxDuration`.
    //
    // But halving the budget AS A WHOLE did not derate layer 2, it disabled it.
    // The send loop admits while `elapsed + SEND_TIMEOUT_MS <= sendBudgetMs`, and
    // that reserve is the worst case of ONE send, so it cannot shrink with the
    // budget. At `SEND_BUDGET_MS / 2` = 20 s the check read
    // `elapsed + 20 000 > 20 000` — false only at zero — so layer 2 sent exactly
    // one email per sweep at ANY latency while its `emailLimit` said 20.
    //
    // Only the part above the reserve is spendable, so that is what is halved.
    queueRoleNotices(roleInput);
    await flushAfter();
    expect(sweepOutboxMock).toHaveBeenCalledWith({
      emailLimit: EMAIL_LIMIT / 2,
      sendBudgetMs: SEND_TIMEOUT_MS + (SEND_BUDGET_MS - SEND_TIMEOUT_MS) / 2,
      // The WHOLE-SWEEP clock is derated too, and it has to be: it runs from the
      // top of the SWEEP, not of the invocation, so it never bounded the write
      // route's own elapsed time. Handing the send stage 10 s more without this
      // would widen exactly what the derate exists to contain.
      sweepDeadlineMs: SEND_TIMEOUT_MS + (SWEEP_DEADLINE_MS - SEND_TIMEOUT_MS) / 2,
      // N-P1 D11.4: layer 2's route deadline, from the write's commit (A5).
      routeDeadlineAt: expect.any(Number),
    });
  });

  it("leaves layer 2 room for more than one send — the property the derate is FOR", async () => {
    // The assertion above pins the formula; this one pins what the formula buys,
    // and it is what the previous shape silently lost. Expressed as sends
    // admitted rather than milliseconds, so it fails if a future retune restores
    // a budget that cannot outlive its own reserve.
    queueRoleNotices(roleInput);
    await flushAfter();
    const { sendBudgetMs } = sweepOutboxMock.mock.calls[0][0] as { sendBudgetMs: number };
    // The reserve read here comes from THIS FILE'S mock of `email`. It mirrors the
    // real constant, and it has to: the production code computes the budget from
    // the real one, so a mock that drifts would make this row agree with itself
    // and with nothing else. The same mock's SEND_CONCURRENCY: 8 agrees with the
    // real constant as of 2026-08-27; it did NOT for three weeks, and that drift
    // is what made this file's send arithmetic get read wrong twice in one day.
    const admitted = (msPerSend: number) =>
      Math.floor((sendBudgetMs - SEND_TIMEOUT_MS) / msPerSend) + 1;

    // At the ~1.2 s measured on Gmail (docs/NOTIFICATIONS.md), layer 2 serves a
    // real batch instead of a single recipient.
    expect(admitted(1_200)).toBeGreaterThan(1);
    // At the 14.4 s of the retired server it collapses back to one, which is the
    // conservative behaviour the original halving intended.
    expect(admitted(14_413)).toBe(1);
    // And it never exceeds layer 1, which is the whole point of derating.
    expect(sendBudgetMs).toBeLessThan(SEND_BUDGET_MS);
  });

  it("halves the SPENDABLE part of a clock, and never exceeds the clock itself", () => {
    // The arithmetic on its own, at the configurations no shipped config reaches.
    // Extracted precisely because `opportunisticSweepOptions` reads its inputs at
    // module scope, so the interesting cases are unreachable through it.
    const RESERVE = SEND_TIMEOUT_MS; // 20 s — one send's worst case

    // Default: half the spendable 20 s, so 30 s.
    expect(derateClock(40_000)).toBe(30_000);
    // Exactly at the reserve: nothing to halve, equal to the full clock.
    expect(derateClock(RESERVE)).toBe(RESERVE);
    // BELOW the reserve: the clamp is what stops layer 2 getting 20 s against
    // layer 1's 15 s. Without `Math.min` this returns 20 000.
    expect(derateClock(15_000)).toBe(15_000);
    // Large values stay well under.
    expect(derateClock(10_000_000)).toBeLessThan(10_000_000);

    // The invariant, at every configuration rather than at the default only.
    for (const full of [0, 1, 15_000, 20_000, 20_001, 40_000, 45_000, 10_000_000]) {
      expect(derateClock(full)).toBeLessThanOrEqual(full);
    }
  });

  it("layer 2's derated knobs still satisfy the send-budget gate", async () => {
    // The layer-2 half of §10's release gate. It lives here, against the options
    // this module actually builds, because the version that lived in
    // `outboxSweep.test.ts` recomputed the derate itself and so went on asserting
    // `SEND_BUDGET_MS / 2` after production stopped using it — green, describing
    // a machine that no longer existed.
    //
    // 500 ms is `MEASURED_MS_PER_SEND`'s value and is deliberately NOT the real
    // number (see that file); the point is that the SHIPPED DEFAULTS are mutually
    // consistent, and raising it to keep this green is the one forbidden move.
    const MEASURED_MS_PER_SEND = 500;
    const { emailLimit, sendBudgetMs, sweepDeadlineMs } = opportunisticSweepOptions();
    // The REAL constant, not this file's mock — see the twin row in
    // outboxSweep.test.ts for why that distinction is the whole point.
    const { SEND_CONCURRENCY: realConcurrency } =
      await vi.importActual<typeof import("@/app/utils/email")>("@/app/utils/email");
    expect(realConcurrency).toBe(SEND_CONCURRENCY);
    const waves = Math.ceil(emailLimit / realConcurrency);
    expect((waves - 1) * MEASURED_MS_PER_SEND).toBeLessThanOrEqual(
      sendBudgetMs - SEND_TIMEOUT_MS,
    );
    // Layer 2 never outspends layer 1, on EITHER clock — the invariant the
    // derate exists for, and the one a misconfigured budget could invert.
    expect(sendBudgetMs).toBeLessThanOrEqual(SEND_BUDGET_MS);
    expect(sweepDeadlineMs).toBeLessThanOrEqual(SWEEP_DEADLINE_MS);
  });

  it("sweeps from the setlist, publish and lead-notes writers too", async () => {
    queueSetlistNotice(setlistInput);
    await flushAfter();
    queuePublishedSetlistNotices([
      {
        roleId: "role-2",
        roleType: "special_role",
        serviceDate: "2026-08-09",
        role: { songs: [{ song: { _ref: "song-1" }, play_key: "C" }] },
        knownRecipients: [],
      },
    ]);
    await flushAfter();
    queueLeadNotesNotice(leadNotesInput);
    await flushAfter();
    expect(sweepOutboxMock).toHaveBeenCalledTimes(3);
  });

  // The OUTBOX HALF of Child B's email-XOR-push invariant. The push half lives
  // in `proposalMessageRoutes.test.ts`, which mocks this helper and so cannot
  // see the gate below; composed, the two pin "one signal per message".
  //
  // This gate is the reason the route's push may fire on `approved` without
  // double-notifying: the helper declines on every status that is not already in
  // front of admins. Until now only the POSITIVE case was covered.
  for (const previousStatus of ["approved", "draft", null] as const) {
    it(`queues no leadNotes notice when the proposal was ${previousStatus ?? "new"}`, async () => {
      queueLeadNotesNotice({ ...leadNotesInput, previousStatus });
      await flushAfter();
      expect(sweepOutboxMock).not.toHaveBeenCalled();
    });
  }

  it("runs AFTER the outbox upsert commits, never before it", async () => {
    queueRoleNotices(roleInput);
    await flushAfter();
    expect(eventLog).toEqual(["upsert commit", "sweep"]);
  });

  it("a failing sweep stays swallowed — a committed write never fails on it", async () => {
    sweepOutboxMock.mockRejectedValueOnce(new Error("sweep exploded"));
    queueRoleNotices(roleInput);
    await expect(flushAfter()).resolves.toBeUndefined();
  });

  it("a failing outbox commit does not skip the sweep", async () => {
    outboxCommitError = new Error("transport down");
    queueRoleNotices(roleInput);
    await flushAfter();
    expect(sweepOutboxMock).toHaveBeenCalledTimes(1);
  });

  it("a write that queues nothing does not sweep", async () => {
    queueRoleNotices({ ...roleInput, published: false });
    await flushAfter();
    expect(sweepOutboxMock).not.toHaveBeenCalled();
  });
});

// ── Proposals ───────────────────────────────────────────────────────────────

describe("notifyProposalPending", () => {
  it("delegates to the existing admin/co-lead + allowlist-aware email fan-out", async () => {
    await notifyProposalPending({
      leadId: "mem-1",
      roleId: "role-1",
      proposalId: "setlistProposal.role-1",
      serviceType: "sunday",
      serviceDate: "2026-08-09",
    });
    expect(notifyProposalSubmittedMock).toHaveBeenCalledWith({
      leadId: "mem-1",
      roleId: "role-1",
      proposalId: "setlistProposal.role-1",
      serviceType: "sunday",
      serviceDate: "2026-08-09",
    });
  });

  it("swallows a failure", async () => {
    notifyProposalSubmittedMock.mockRejectedValueOnce(new Error("boom"));
    await expect(
      notifyProposalPending({
        leadId: "mem-1",
        roleId: "role-1",
        proposalId: "setlistProposal.role-1",
        serviceType: "special",
        serviceDate: "2026-08-09",
      }),
    ).resolves.toBeUndefined();
  });
});

describe("proposal review recipients", () => {
  const doc = {
    lead: "mem-1",
    contributors: [
      { _key: "a", person: "mem-1" },
      { _key: "b", person: { _ref: "mem-2" } },
      { _key: "c" },
      null,
    ],
  };

  it("is the creator plus every contributor, deduped", () => {
    expect(proposalReviewRecipients(doc)).toEqual(["mem-1", "mem-2"]);
  });

  it("pushes the review outcome to exactly those recipients, in its own awaited after() block (N-P1 D9.6)", async () => {
    await notifyProposalReview(doc, { title: "Propuesta aprobada", body: "ok" });
    expect(sendPushMock).not.toHaveBeenCalled();
    expect(afterCallbacks).toHaveLength(1);
    await flushAfter();
    expect(sendPushMock).toHaveBeenCalledWith(["mem-1", "mem-2"], "proposals", {
      title: "Propuesta aprobada",
      body: "ok",
      path: "/me",
    });
  });

  it("inline: the caller is already inside after(), so the send is awaited directly", async () => {
    await notifyProposalReview(
      doc,
      { title: "Mensaje", body: "b", path: "/me/propose/role-1" },
      ["mem-2"],
      { inline: true },
    );
    expect(afterCallbacks).toHaveLength(0);
    expect(sendPushMock).toHaveBeenCalledWith(["mem-1"], "proposals", {
      title: "Mensaje",
      body: "b",
      path: "/me/propose/role-1",
    });
  });

  it("proposalScreenPath: the Lead's proposal screen of the target service, else /me", () => {
    expect(proposalScreenPath({ service_ref: { _ref: "role-1" } })).toBe("/me/propose/role-1");
    expect(proposalScreenPath({ service_ref: "role 2" })).toBe("/me/propose/role%202");
    expect(proposalScreenPath({})).toBe("/me");
  });

  it("is silent with no resolvable recipient, and swallows a push failure", async () => {
    await notifyProposalReview({}, { title: "t", body: "b" });
    await flushAfter();
    expect(sendPushMock).not.toHaveBeenCalled();
    sendPushMock.mockImplementationOnce(() => {
      throw new Error("fcm down");
    });
    await expect(notifyProposalReview(doc, { title: "t", body: "b" })).resolves.toBeUndefined();
    await expect(flushAfter()).resolves.toBeUndefined();
    // An async rejection is swallowed too, never an unhandled rejection.
    sendPushMock.mockRejectedValueOnce(new Error("fcm down"));
    await expect(notifyProposalReview(doc, { title: "t", body: "b" }, [], { inline: true })).resolves.toBeUndefined();
    await new Promise((r) => setTimeout(r, 0));
  });
});

// ── Cache revalidation, once per affected batch ─────────────────────────────

describe("revalidation", () => {
  it("a role create/edit/delete/swap/copy batch refreshes service + member views once", () => {
    revalidateRoleMutation();
    expect(revalidateServiceViewsMock).toHaveBeenCalledTimes(1);
    expect(revalidatePathMock).toHaveBeenCalledTimes(1);
    expect(revalidatePathMock).toHaveBeenCalledWith("/me");
  });

  it("a publish/unpublish batch refreshes the member-facing views once", () => {
    revalidateRolePublication();
    expect(revalidatePathMock.mock.calls.map((c) => c[0])).toEqual(["/", "/schedule", "/me"]);
  });

  it("a setlist save and an approval refresh the service views", () => {
    revalidateSetlistSave();
    revalidateProposalApproval();
    expect(revalidateServiceViewsMock).toHaveBeenCalledTimes(2);
  });
});

describe("isNoticeNeutralEdit — the toggle-only PATCH (solver v3 C1 §5.4.4)", () => {
  const seats = (over: Partial<NormalizedSeats> = {}): NormalizedSeats => ({
    leads: ["m-anel"],
    bgvs: ["m-beto"],
    chorus: [],
    instruments: [{ instrument: "Bajo", personId: "m-caro" }],
    foh: [],
    ...over,
  });
  const weekend = {
    carriesCountsForFairness: true,
    roleType: "sunday_role" as const,
    storedDate: "2026-11-01",
    requestedDate: "2026-11-01",
    storedServiceName: undefined,
    requestedServiceName: null,
    storedTime: undefined,
    requestedTime: null,
    before: seats(),
    after: seats(),
  };
  const special = {
    ...weekend,
    roleType: "special_role" as const,
    storedServiceName: "Vigilia",
    requestedServiceName: "Vigilia",
    storedTime: "19:00",
    requestedTime: "19:00",
  };

  it("is true when the request carries the field and nothing reportable changed", () => {
    expect(isNoticeNeutralEdit(weekend)).toBe(true);
    expect(isNoticeNeutralEdit(special)).toBe(true);
  });

  it("is false for every request WITHOUT the field, a pure no-op included (C1-D2)", () => {
    expect(isNoticeNeutralEdit({ ...weekend, carriesCountsForFairness: false })).toBe(false);
  });

  it("is false on a date move", () => {
    expect(isNoticeNeutralEdit({ ...weekend, requestedDate: "2026-11-08" })).toBe(false);
  });

  it("ignores a pure reorder: every member keeps the same set of labels", () => {
    expect(isNoticeNeutralEdit({
      ...weekend,
      before: seats({ leads: ["m-anel", "m-dani"] }),
      after: seats({ leads: ["m-dani", "m-anel"] }),
    })).toBe(true);
  });

  it.each([
    ["a member moved between seats", seats({ leads: [], bgvs: ["m-beto", "m-anel"] })],
    ["a member added", seats({ chorus: ["m-dani"] })],
    ["a member removed", seats({ bgvs: [] })],
    ["an instrument relabelled for the same person", seats({ instruments: [{ instrument: "Guitarra", personId: "m-caro" }] })],
  ])("is false when %s", (_label, after) => {
    expect(isNoticeNeutralEdit({ ...weekend, after })).toBe(false);
  });

  it("for a special, is false on a rename or a retime, and true across whitespace-only name noise", () => {
    expect(isNoticeNeutralEdit({ ...special, requestedServiceName: "Vigilia de oración" })).toBe(false);
    expect(isNoticeNeutralEdit({ ...special, requestedTime: "20:00" })).toBe(false);
    expect(isNoticeNeutralEdit({ ...special, requestedTime: null })).toBe(false);
    expect(isNoticeNeutralEdit({ ...special, storedServiceName: "  Vigilia " })).toBe(true);
  });

  it("ignores name and time on a weekend role, which stores neither", () => {
    expect(isNoticeNeutralEdit({ ...weekend, storedServiceName: "stray", storedTime: "09:00" })).toBe(true);
  });
});
