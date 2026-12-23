// The guarded proposal writers (Service Readiness A2 §6) at the route level:
// the member save/resubmit path and every admin transition, including the atomic
// approval and its receipt.
//
// The Sanity clients are fully mocked — no network, no dataset. Reads are served
// by a tiny in-memory store dispatched off the bound GROQ, and every transaction
// is recorded as an operation list (and applied to the store on a successful
// commit), so each test asserts exactly what would have been committed — and that
// a rejected request commits NOTHING.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

const requireMinistryMemberMock = vi.fn();
const requireActiveManagerMock = vi.fn();
const operationalFetch = vi.fn();
const rawFetch = vi.fn();
const sendPushMock = vi.fn();
const notifyProposalSubmittedMock = vi.fn();
const revalidateServiceViewsMock = vi.fn();

vi.mock("@/app/utils/authGuards", () => ({
  requireMinistryMember: () => requireMinistryMemberMock(),
  requireActiveManager: () => requireActiveManagerMock(),
}));

vi.mock("@/sanity/lib/operationalClient", () => ({
  operationalClient: { fetch: (...a: unknown[]) => operationalFetch(...a) },
  rawIntegrityClient: { fetch: (...a: unknown[]) => rawFetch(...a) },
}));

vi.mock("@/sanity/lib/serverClient", () => ({
  serverClient: { fetch: vi.fn() },
  writeClient: { transaction: () => makeTransaction() },
}));

vi.mock("@/app/utils/push", () => ({ sendPush: (...a: unknown[]) => sendPushMock(...a) }));

// N-P1 D9.6: pushes run in awaited `after()` blocks. Capture them and run them
// right after each request (`patchAdmin`, `postLead`), as Next would.
const afterCallbacks: (() => unknown)[] = [];
vi.mock("next/server", async (importOriginal) => {
  const mod = await importOriginal<typeof import("next/server")>();
  return { ...mod, after: (fn: () => unknown) => void afterCallbacks.push(fn) };
});
async function flushAfter(): Promise<void> {
  for (let guard = 0; guard < 10 && afterCallbacks.length; guard++) {
    for (const cb of afterCallbacks.splice(0)) {
      try {
        await cb();
      } catch {
        // a block's own failure is the block's business, as in Next
      }
    }
  }
}
vi.mock("@/app/utils/proposalNotify", () => ({
  notifyProposalSubmitted: (...a: unknown[]) => notifyProposalSubmittedMock(...a),
}));
vi.mock("@/app/utils/revalidate", () => ({
  revalidateServiceViews: (...a: unknown[]) => revalidateServiceViewsMock(...a),
}));
// ADR-0087: the approval's post-commit copy into `serviceThread` has its own
// suite (`serviceMessageEditRoutes.test.ts`); here only WHEN it is called, with
// WHAT, and what the approval answers.
const adoptMock = vi.fn();
vi.mock("@/app/utils/serviceThreadCommit", () => ({
  adoptProposalPastorMessage: (...a: unknown[]) => adoptMock(...a),
}));

import { POST } from "@/app/api/me/proposals/route";
import { PATCH } from "@/app/api/admin/proposals/[id]/route";
import { planProposalReview, reviewProposal } from "@/app/utils/proposalReviewCommit";
import {
  approvalInputFingerprint,
  buildApprovalReceipt,
  buildTransitionRecord,
} from "@/app/utils/proposalWriteRequest";

// ── Transaction recorder ────────────────────────────────────────────────────

interface PatchOp {
  kind: "patch";
  id: string;
  rev: string | null;
  set: Record<string, unknown>;
  unset: string[];
  /** Appended array items, by field. The transition appends its own message. */
  appended: Record<string, unknown[]>;
  /** Chain calls IN ORDER — `setIfMissing` must precede `append`, and a mocked
   *  chain succeeds either way, so order is the only thing that proves it. */
  calls: string[];
}
type TxOp =
  | PatchOp
  | { kind: "create"; doc: Record<string, unknown> }
  | { kind: "delete"; id: string };

interface RecordedTx {
  ops: TxOp[];
  committed: boolean;
}

const transactions: RecordedTx[] = [];
const commitOutcomes: (Error | undefined)[] = [];

function conflictError(type = "documentRevisionIDDoesNotMatchError") {
  return Object.assign(new Error("conflict"), {
    statusCode: 409,
    details: { type: "mutationError", items: [{ error: { type } }] },
  });
}

function makeTransaction() {
  const record: RecordedTx = { ops: [], committed: false };
  transactions.push(record);
  const tx = {
    create(doc: Record<string, unknown>) {
      record.ops.push({ kind: "create", doc });
      return tx;
    },
    delete(id: string) {
      record.ops.push({ kind: "delete", id });
      return tx;
    },
    patch(id: string, fn: (p: unknown) => unknown) {
      const op: PatchOp = { kind: "patch", id, rev: null, set: {}, unset: [], appended: {}, calls: [] };
      const p = {
        ifRevisionId(rev: string) { op.calls.push("ifRevisionId"); op.rev = rev; return p; },
        set(values: Record<string, unknown>) { op.calls.push("set"); Object.assign(op.set, values); return p; },
        unset(fields: string[]) { op.calls.push("unset"); op.unset.push(...fields); return p; },
        setIfMissing(values: Record<string, unknown>) {
          op.calls.push("setIfMissing");
          for (const [k, v] of Object.entries(values)) if (!(k in op.set)) op.set[k] = v;
          return p;
        },
        append(field: string, items: unknown[]) {
          op.calls.push("append");
          (op.appended[field] ??= []).push(...items);
          return p;
        },
        inc() { return p; },
      };
      fn(p);
      record.ops.push(op);
      return tx;
    },
    async commit() {
      const outcome = commitOutcomes.shift();
      if (outcome) throw outcome;
      record.committed = true;
      applyToStore(record);
      return { transactionId: "t1" };
    },
  };
  return tx;
}

function committedTransactions() {
  return transactions.filter((t) => t.committed);
}

function patches(tx: RecordedTx): PatchOp[] {
  return tx.ops.filter((o): o is PatchOp => o.kind === "patch");
}

/**
 * A patch without the chain bookkeeping (`calls`, `appended`), for the
 * assertions that deep-equal the WHOLE op list.
 *
 * Those stay exhaustive on purpose — their value is "these operations and no
 * others" — so they are normalized rather than loosened to `toMatchObject`,
 * which would stop them noticing an operation nobody intended.
 */
function patchShapes(tx: RecordedTx) {
  return patches(tx).map(({ calls: _calls, appended: _appended, ...rest }) => rest);
}

function creates(tx: RecordedTx): Record<string, unknown>[] {
  return tx.ops
    .filter((o): o is { kind: "create"; doc: Record<string, unknown> } => o.kind === "create")
    .map((o) => o.doc);
}

function deletes(): string[] {
  return transactions.flatMap((t) =>
    t.ops.filter((o): o is { kind: "delete"; id: string } => o.kind === "delete").map((o) => o.id),
  );
}

// ── In-memory store ─────────────────────────────────────────────────────────

interface Store {
  roles: Record<string, unknown>[];
  proposals: Record<string, unknown>[];
  setlists: Record<string, unknown>[];
  locks: Record<string, unknown>[];
  rawRoleDrafts: Record<string, unknown>[];
  rawSetlistDrafts: Record<string, unknown>[];
  rawProposalDrafts: Record<string, unknown>[];
}

let store: Store;

function emptyStore(): Store {
  return {
    roles: [],
    proposals: [],
    setlists: [],
    locks: [],
    rawRoleDrafts: [],
    rawSetlistDrafts: [],
    rawProposalDrafts: [],
  };
}

function collectionFor(type: unknown): Record<string, unknown>[] {
  if (type === "roleTargetLock") return store.locks;
  if (type === "setlistProposal") return store.proposals;
  if (type === "featuredSongs" || type === "saturdarSongs") return store.setlists;
  return store.roles;
}

function allDocs() {
  return [...store.roles, ...store.proposals, ...store.setlists, ...store.locks];
}

function applyToStore(record: RecordedTx) {
  for (const op of record.ops) {
    if (op.kind === "create") {
      collectionFor(op.doc._type).push({ ...op.doc, _rev: `${String(op.doc._id)}-rev1` });
      continue;
    }
    if (op.kind === "delete") {
      for (const list of [store.roles, store.proposals, store.setlists, store.locks]) {
        const at = list.findIndex((d) => d._id === op.id);
        if (at >= 0) list.splice(at, 1);
      }
      continue;
    }
    const doc = allDocs().find((d) => d._id === op.id);
    if (!doc) continue;
    Object.assign(doc, op.set);
    for (const [field, items] of Object.entries(op.appended)) {
      const current = Array.isArray(doc[field]) ? (doc[field] as unknown[]) : [];
      doc[field] = [...current, ...items];
    }
    for (const field of op.unset) delete doc[field];
    doc._rev = `${String(doc._rev)}+`;
  }
}

function canonicalRead(query: string, params: Record<string, unknown>): unknown {
  if (query.includes("roleTargetLock")) {
    return store.locks.filter((l) => (params.ids as string[]).includes(l._id as string));
  }
  if (query.includes("setlistProposal")) {
    // THE THREAD READ-BACK, which must be matched BEFORE the generic
    // `_id == $id` branch below. `THREAD_AFTER_APPEND_QUERY` contains both
    // `setlistProposal` and `_id == $id`, so without this it fell into the array
    // branch and the route received `[{doc}]` — truthy, `.messages` undefined —
    // making `freshMessages` `[]` on every save in this suite — so a test
    // asserting `[]` would have passed with or without the code that produces it.
    // (A test asserting a NON-empty thread would have failed either way; only the
    // empty assertion was unfalsifiable.)
    //
    // `_id == $id` is part of the predicate because `THREAD_MESSAGES` is also
    // interpolated into the GET list query, which is keyed on the member instead.
    // Without it, a future GET test would silently get `null` where the route
    // expects an array. With it, that query falls to the dual-index branch and
    // throws on the absent `params.dates` as soon as the store holds a proposal
    // — `filter` never invokes its callback on an empty one — so the failure is
    // loud exactly when a GET test is meaningful. Not the
    // `unmocked canonical query` error an earlier version of this comment named:
    // that throw sits after the `setlistProposal` block returns.
    if (query.includes("author_name") && query.includes("_id == $id")) {
      const doc = store.proposals.find((p) => p._id === params.id);
      if (!doc) return null;
      const rows = Array.isArray(doc.messages) ? (doc.messages as Record<string, unknown>[]) : [];
      return {
        _id: doc._id,
        _rev: doc._rev,
        messages: rows.map((m) => ({ ...m, author_name: m.author ? "Anel" : null })),
      };
    }
    if (query.includes("_id == $id")) return store.proposals.filter((p) => p._id === params.id);
    // Both indexes at once: the role reference OR an affected date.
    return store.proposals.filter(
      (p) => p.service_ref === params.roleId || (params.dates as string[]).includes(p.service_date as string),
    );
  }
  if (query.includes("team_notes") && query.includes("_rev == $rev")) {
    // The check's pinned `team_notes` read (`peekLiveTeamNotes`): projected HERE, because the loaders'
    // shared projections do not carry the field and this fake would otherwise hand it out whole.
    const doc = [...store.roles, ...store.setlists].find((d) => d._id === params.id && d._rev === params.rev);
    return doc ? { notes: doc.team_notes ?? null } : null;
  }
  if (query.includes("$setlistType") && query.includes("week == $week")) {
    return store.setlists.filter((s) => s._type === params.setlistType && s.week === params.week);
  }
  if (query.includes("$roleType") && query.includes("week == $week")) {
    return store.roles.filter((r) => r._type === params.roleType && r.week === params.week);
  }
  if (query.includes("_id == $id")) return store.roles.filter((r) => r._id === params.id);
  if (query.includes("_id in $ids")) {
    return store.roles.filter((r) => (params.ids as string[]).includes(r._id as string));
  }
  throw new Error(`unmocked canonical query: ${query}`);
}

function rawRead(query: string, params: Record<string, unknown>): unknown[] {
  if (query.includes("setlistProposal")) {
    if (query.includes("$draftId")) {
      return store.rawProposalDrafts.filter((d) => d._id === params.draftId);
    }
    return store.rawProposalDrafts.filter(
      (d) => d.service_ref === params.roleId || (params.dates as string[]).includes(d.service_date as string),
    );
  }
  if (query.includes("$draftId")) return store.rawRoleDrafts.filter((d) => d._id === params.draftId);
  if (query.includes("$setlistType")) {
    return store.rawSetlistDrafts.filter(
      (d) => d._type === params.setlistType && d.week === params.week,
    );
  }
  if (query.includes("$roleType")) {
    return store.rawRoleDrafts.filter((d) => d._type === params.roleType && d.week === params.week);
  }
  throw new Error(`unmocked raw query: ${query}`);
}

// ── Fixtures ────────────────────────────────────────────────────────────────

const LEAD = { user: { sanityId: "mem-1", role: "member" } };
const ADMIN = { user: { role: "admin", sanityId: "admin-1" } };
const WEEK = "2026-08-09";
const PROPOSAL_ID = "setlistProposal.role-1";

function ref(key: string, id: string) {
  return { _key: key, _type: "reference", _ref: id };
}

function sundayRole(over: Record<string, unknown> = {}) {
  return {
    _id: "role-1",
    _rev: "role-rev-1",
    _type: "sunday_role",
    week: WEEK,
    published: true,
    Lead: [ref("a1", "mem-1")],
    BGVs: [],
    Chorus: [],
    instruments: [],
    foh_team: [],
    ...over,
  };
}

function specialRole(over: Record<string, unknown> = {}) {
  return {
    _id: "role-sp",
    _rev: "role-rev-sp",
    _type: "special_role",
    date: "2026-08-20",
    service_name: "Bautizos",
    published: true,
    Lead: [ref("c1", "mem-1")],
    BGVs: [],
    Chorus: [],
    instruments: [],
    foh_team: [],
    ...over,
  };
}

function lock(over: Record<string, unknown> = {}) {
  return {
    _id: `roleTarget.sunday_role.${WEEK}`,
    _rev: "lock-rev-1",
    _type: "roleTargetLock",
    targetKey: `sunday_role:${WEEK}`,
    state: "claimed",
    roleId: "role-1",
    roleType: "sunday_role",
    date: WEEK,
    claimNonce: "n1",
    generation: 1,
    ...over,
  };
}

/** A stored proposal in the canonical projection shape. */
function proposal(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    _id: PROPOSAL_ID,
    _rev: "prop-rev-1",
    _createdAt: "2026-07-01T00:00:00.000Z",
    _type: "setlistProposal",
    service_type: "sunday",
    service_ref: "role-1",
    service_date: WEEK,
    status: "pending",
    lead: "mem-1",
    contributors: [{ _key: "c1", person: "mem-1" }],
    lead_notes: "Solo para admins",
    // A pre-cutover change request, so the "left byte-unchanged" assertions
    // below have a real value to be unchanged FROM. An empty one would pass
    // whether the transition blanked the field or never touched it.
    admin_notes: "Nota admin previa",
    // The migrated twin of `lead_notes`, under the migration's deterministic
    // key. Child A's `--apply` minted one of these for EVERY document carrying
    // the field, so post-migration a proposal with `lead_notes` and an empty
    // thread does not exist — and the append predicate now reads the thread, so
    // a fixture without it would test a shape production does not have.
    messages: [
      {
        _key: "migleadnote01",
        _type: "proposal_message",
        author: { _ref: "mem-1" },
        author_role: "lead",
        kind: "lead_note",
        body: "Solo para admins",
        at: "2026-07-01T00:00:00.000Z",
      },
    ],
    team_notes: "Salmo 100:2",
    songs: [
      { _key: "p1", play_key: "D", song: { _type: "reference", _ref: "song-1" } },
      { _key: "p2", play_key: "G", medley_tag: "m", song: { _type: "reference", _ref: "song-2" } },
    ],
    ...over,
  };
}

function req(body: unknown): NextRequest {
  return { json: async () => body } as unknown as NextRequest;
}

function saveBody(over: Record<string, unknown> = {}) {
  return {
    roleId: "role-1",
    status: "draft",
    observed: { state: "none" },
    songs: [{ songId: "song-1", play_key: "G" }],
    leadNotes: "Solo para admins",
    teamNotes: "Salmo 100:2",
    ...over,
  };
}

async function patchAdmin(id: string, body: unknown) {
  const res = await PATCH(req(body), { params: Promise.resolve({ id }) });
  await flushAfter();
  return res;
}

/** The approval input fingerprint of a stored weekend proposal. */
function fingerprintOf(doc: Record<string, unknown>, setlistTargetKey = `featuredSongs:${WEEK}`) {
  return approvalInputFingerprint({
    serviceType: String(doc.service_type),
    serviceDate: String(doc.service_date),
    serviceRef: String(doc.service_ref),
    setlistTargetKey,
    songs: (doc.songs as { play_key?: string; medley_tag?: string; song: { _ref: string } }[]).map(
      (s) => ({ songId: s.song._ref, playKey: s.play_key ?? "", medleyTag: s.medley_tag ?? null }),
    ),
    teamNotes: String(doc.team_notes ?? ""),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  afterCallbacks.length = 0;
  adoptMock.mockResolvedValue("none");
  transactions.length = 0;
  commitOutcomes.length = 0;
  store = emptyStore();
  requireMinistryMemberMock.mockResolvedValue(LEAD);
  requireActiveManagerMock.mockResolvedValue(ADMIN);
  operationalFetch.mockImplementation(async (q: string, p: Record<string, unknown> = {}) =>
    canonicalRead(q, p),
  );
  rawFetch.mockImplementation(async (q: string, p: Record<string, unknown> = {}) => rawRead(q, p));
});

// ════════════════════════════════════════════════════════════════════════════
// POST /api/me/proposals — create / save / resubmit
// ════════════════════════════════════════════════════════════════════════════

describe("POST /api/me/proposals — authorization and prevalidation", () => {
  // The guard is `requireMinistryMember("worship")`: no session, a disabled
  // member and a kids-only member are all one `null` here, and all 403.
  it("403s without worship membership, before any read", async () => {
    requireMinistryMemberMock.mockResolvedValueOnce(null);
    expect((await POST(req(saveBody()))).status).toBe(403);
    expect(operationalFetch).not.toHaveBeenCalled();
  });

  it.each([
    ["no observed state", { observed: undefined }],
    ["an unknown status", { status: "approved" }],
    ["a missing roleId", { roleId: undefined }],
    ["a malformed song row", { songs: [{ play_key: "G" }] }],
  ])("rejects %s with 400 before any read or write", async (_label, over) => {
    const res = await POST(req(saveBody(over)));
    expect(res.status).toBe(400);
    expect(operationalFetch).not.toHaveBeenCalled();
    expect(transactions).toHaveLength(0);
  });

  it("403s a caller who is not a Lead, an unresolved role, and a draft service", async () => {
    // Unresolved
    expect((await POST(req(saveBody()))).status).toBe(403);
    // Not a Lead
    store.roles.push(sundayRole({ Lead: [ref("a1", "mem-9")] }));
    expect((await POST(req(saveBody()))).status).toBe(403);
    // Admin-only draft service
    store.roles = [sundayRole({ published: false })];
    expect((await POST(req(saveBody()))).status).toBe(403);
    expect(transactions).toHaveLength(0);
  });

  it("refuses a duplicate role group and a draft-overlaid role", async () => {
    store.roles.push(sundayRole(), sundayRole({ _id: "role-dup", _rev: "r2" }));
    expect((await POST(req(saveBody()))).status).toBe(409);
    store.roles = [sundayRole()];
    store.rawRoleDrafts.push({ _id: "drafts.role-1", _type: "sunday_role", week: WEEK });
    expect((await POST(req(saveBody()))).status).toBe(409);
    expect(transactions).toHaveLength(0);
  });
});

describe("POST /api/me/proposals — first create", () => {
  function seed() {
    store.roles.push(sundayRole());
    store.locks.push(lock());
  }

  it("creates at the deterministic id and heartbeats the lock in ONE transaction", async () => {
    seed();
    const res = await POST(req(saveBody()));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ _id: PROPOSAL_ID, status: "draft" });
    expect(committedTransactions()).toHaveLength(1);
    const tx = committedTransactions()[0];
    const created = creates(tx)[0];
    expect(created).toMatchObject({
      _id: PROPOSAL_ID,
      _type: "setlistProposal",
      // Target metadata derived from the AUTHORIZED canonical role.
      service_type: "sunday",
      service_date: WEEK,
      service_ref: { _type: "reference", _ref: "role-1" },
      status: "draft",
      team_notes: "Salmo 100:2",
    });
    // The mirror is GONE from the create. `toMatchObject` cannot see a surviving
    // field, so this needs the explicit form — the failure it catches is a
    // half-removed mirror, where the patch stops writing it and the create keeps
    // seeding a field nothing maintains.
    expect(created).not.toHaveProperty("lead_notes");
    expect(created.submitted_at).toBeUndefined();
    expect(patchShapes(tx)).toEqual([
      {
        kind: "patch",
        id: `roleTarget.sunday_role.${WEEK}`,
        rev: "lock-rev-1",
        set: { updatedAt: expect.any(String) },
        unset: [],
      },
    ]);
    expect(notifyProposalSubmittedMock).not.toHaveBeenCalled();
  });

  it("mints the FIRST message from the submission note, in the created document", async () => {
    // Untested until a review pointed it out: deleting `messages: [msg]` from the
    // create branch left the whole suite green, and because the migration is
    // one-shot that note would never become a message on any proposal created
    // afterwards. A create needs no `setIfMissing` — it is not a patch.
    seed();
    const res = await POST(req(saveBody({ leadNotes: "Mi primera nota" })));
    expect(res.status).toBe(200);
    const created = creates(committedTransactions()[0])[0];
    const messages = created.messages as Record<string, unknown>[];
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      _type: "proposal_message",
      kind: "lead_note",
      author_role: "lead",
      body: "Mi primera nota",
      author: { _ref: "mem-1", _type: "reference" },
    });
    expect(typeof messages[0]._key).toBe("string");
    // The message is now the ONLY record of that note — the mirror no longer
    // rides along on the create.
    expect(created).not.toHaveProperty("lead_notes");
  });

  it("RETURNS the new thread, so the first note is visible without a reload", async () => {
    // The editor swaps the "Notas privadas" textarea for the thread the moment it
    // has a `proposalId`, and its `messages` state was initialized from props
    // that predate this write. Without the thread in the response, a note the
    // lead just wrote renders "Aún no hay mensajes." until a hard reload.
    seed();
    const res = await POST(req(saveBody({ leadNotes: "Mi primera nota" })));
    const data = (await res.json()) as {
      messages: Array<{ body: string; author_name: string | null }> | null;
    };
    expect(data.messages).not.toBeNull();
    expect(data.messages).toHaveLength(1);
    expect(data.messages![0].body).toBe("Mi primera nota");
    // With the author name RESOLVED — a bare `_ref` would re-render the thread
    // unattributed on a feature whose whole point is an attributed conversation.
    expect(data.messages![0].author_name).toBe("Anel");
  });

  it("keeps a good revision when only the THREAD read fails", async () => {
    // Under `Promise.all` one rejection zeroed both, so a slow author-name join
    // discarded a perfectly good `_rev` and drove the editor into "Otro líder
    // actualizó esta propuesta compartida" — a banner that would be false, and
    // that contradicts what `messages: null` is for.
    seed();
    operationalFetch.mockImplementation(async (q: string, p: Record<string, unknown> = {}) => {
      if (q.includes("author_name")) throw new Error("author join timeout");
      return canonicalRead(q, p);
    });
    const res = await POST(req(saveBody({ leadNotes: "Mi primera nota" })));
    expect(res.status).toBe(200);
    const data = (await res.json()) as { _rev: string | null; messages: unknown };
    expect(data.messages).toBeNull();  // keep what you are rendering
    expect(data._rev).toBeTruthy();    // …and keep editing
  });

  // NOT an independence test — this one passes under the coupled `Promise.all`
  // version too, since both reads rejecting produced the same response there.
  // Its value is narrower and still real: a TOTAL read failure is still a 200
  // with the write committed. The test above is the one that discriminates.
  it("still answers 200 when BOTH post-commit reads fail", async () => {
    seed();
    const committedBefore = committedTransactions().length;
    // Fail only reads issued AFTER the commit. A blanket failure would kill the
    // role resolution instead and 403 before anything was written, testing
    // nothing about the post-commit path.
    operationalFetch.mockImplementation(async (q: string, p: Record<string, unknown> = {}) => {
      if (committedTransactions().length > committedBefore && q.includes("setlistProposal")) {
        throw new Error("content lake down");
      }
      return canonicalRead(q, p);
    });
    const res = await POST(req(saveBody({ leadNotes: "Mi primera nota" })));
    // The write committed. Reporting it as a failure invites a second save.
    expect(res.status).toBe(200);
    const data = (await res.json()) as { _rev: string | null };
    // `_rev: null` forces a reload rather than a save against an unguarded
    // observation — degraded, but fail-closed.
    expect(data._rev).toBeNull();
    expect(committedTransactions().length).toBeGreaterThan(committedBefore);
  });

  it("creates NO messages array when the submission carried no note", async () => {
    seed();
    const res = await POST(req(saveBody({ leadNotes: "" })));
    expect(res.status).toBe(200);
    const created = creates(committedTransactions()[0])[0];
    expect(created).not.toHaveProperty("messages");
    expect(created).not.toHaveProperty("lead_notes");
  });

  it("notifies admins and co-leads only when the save submits for review", async () => {
    seed();
    const res = await POST(req(saveBody({ status: "pending" })));
    expect(res.status).toBe(200);
    expect(creates(committedTransactions()[0])[0]).toMatchObject({
      status: "pending",
      submitted_at: expect.any(String),
      submitted_by: { _type: "reference", _ref: "mem-1" },
    });
    expect(notifyProposalSubmittedMock).toHaveBeenCalledWith({
      leadId: "mem-1",
      roleId: "role-1",
      proposalId: PROPOSAL_ID,
      serviceType: "sunday",
      serviceDate: WEEK,
    });
  });

  it("tells the co-lead who loses the deterministic-id race (nothing committed)", async () => {
    seed();
    commitOutcomes.push(conflictError("documentAlreadyExistsError"));
    const res = await POST(req(saveBody()));
    expect(res.status).toBe(409);
    expect((await res.json()).details).toMatchObject({ detail: "concurrent_creation" });
    expect(committedTransactions()).toHaveLength(0);
    expect(notifyProposalSubmittedMock).not.toHaveBeenCalled();
  });

  it("refuses an observed none when a proposal already exists", async () => {
    seed();
    store.proposals.push(proposal({ status: "draft" }));
    const res = await POST(req(saveBody()));
    expect(res.status).toBe(409);
    expect((await res.json()).details).toMatchObject({ detail: "concurrent_creation" });
    expect(transactions).toHaveLength(0);
  });

  it("asserts the special role's own revision instead of a weekend lock", async () => {
    store.roles.push(specialRole());
    const res = await POST(req(saveBody({ roleId: "role-sp" })));
    expect(res.status).toBe(200);
    const tx = committedTransactions()[0];
    expect(creates(tx)[0]).toMatchObject({
      _id: "setlistProposal.role-sp",
      service_type: "special",
      service_date: "2026-08-20",
    });
    expect(patchShapes(tx)).toEqual([
      {
        kind: "patch",
        id: "role-sp",
        rev: "role-rev-sp",
        set: { date: "2026-08-20" },
        unset: [],
      },
    ]);
  });
});

describe("POST /api/me/proposals — the lead's pastor's message (ADR-0087)", () => {
  it("a create carries it when sent, and omits it when empty or absent", async () => {
    store.roles.push(sundayRole());
    store.locks.push(lock());
    await POST(req(saveBody({ pastorMessage: "Efesios 2" })));
    expect(creates(committedTransactions()[0])[0]).toMatchObject({ pastor_message: "Efesios 2" });

    store = emptyStore();
    transactions.length = 0;
    store.roles.push(sundayRole());
    store.locks.push(lock());
    await POST(req(saveBody()));
    expect(creates(committedTransactions()[0])[0]).not.toHaveProperty("pastor_message");
  });

  it("a save sets it when sent (\"\" clears) and leaves it alone when the key is absent", async () => {
    const observed = { state: "single", id: PROPOSAL_ID, rev: "prop-rev-1" };
    const run = async (over: Record<string, unknown>) => {
      store = emptyStore();
      transactions.length = 0;
      store.roles.push(sundayRole());
      store.locks.push(lock());
      store.proposals.push(proposal({ status: "draft", pastor_message: "Guardado" }));
      expect((await POST(req(saveBody({ observed, ...over })))).status).toBe(200);
      return patches(committedTransactions()[0])[0].set;
    };
    expect(await run({ pastorMessage: "Nuevo" })).toMatchObject({ pastor_message: "Nuevo" });
    expect(await run({ pastorMessage: "" })).toMatchObject({ pastor_message: "" });
    expect(await run({})).not.toHaveProperty("pastor_message");
  });
});

describe("POST /api/me/proposals — save / resubmit an existing proposal", () => {
  function seed(over: Record<string, unknown> = {}) {
    store.roles.push(sundayRole());
    store.locks.push(lock());
    store.proposals.push(proposal({ status: "draft", ...over }));
  }

  it("patches under the observed revision, refreshing target metadata and merging contributors", async () => {
    seed({ contributors: [{ _key: "c1", person: "mem-9" }] });
    const res = await POST(
      req(
        saveBody({
          observed: { state: "single", id: PROPOSAL_ID, rev: "prop-rev-1" },
          status: "pending",
        }),
      ),
    );
    expect(res.status).toBe(200);
    const ops = patches(committedTransactions()[0]);
    expect(ops[0]).toMatchObject({ id: PROPOSAL_ID, rev: "prop-rev-1" });
    // `_type` is never sent: it is immutable per document id.
    expect(ops[0].set).not.toHaveProperty("_type");
    expect(ops[0].set).toMatchObject({
      status: "pending",
      service_type: "sunday",
      service_date: WEEK,
      team_notes: "Salmo 100:2",
      contributors: [
        { _type: "contributor", _key: "c1", person: { _type: "reference", _ref: "mem-9" } },
        { _type: "contributor", _key: expect.any(String), person: { _type: "reference", _ref: "mem-1" } },
      ],
    });
    // `lead_notes` is ABSENT: this body re-sends the note already stored, and §2
    // omits the field rather than writing the same value back. The editor's
    // `leadNotes` is a one-time initializer re-sent on every save, so an
    // unconditional write is what would mint duplicate bubbles.
    expect(ops[0].set).not.toHaveProperty("lead_notes");
    expect(ops[0].appended.messages).toBeUndefined();
    // The coordination token is heartbeated in the same transaction.
    expect(ops[1]).toMatchObject({ id: `roleTarget.sunday_role.${WEEK}`, rev: "lock-rev-1" });
  });

  // ── §2: the submission note becomes a message, under a two-part rule ──────

  it("appends ONLY when the note is non-empty AND changed, and mirrors nothing", async () => {
    seed();
    const res = await POST(
      req(
        saveBody({
          observed: { state: "single", id: PROPOSAL_ID, rev: "prop-rev-1" },
          leadNotes: "Una nota nueva",
        }),
      ),
    );
    expect(res.status).toBe(200);
    const op = patches(committedTransactions()[0])[0];
    const [msg] = op.appended.messages as Record<string, unknown>[];
    expect(msg).toMatchObject({ kind: "lead_note", author_role: "lead", body: "Una nota nueva" });
    // The patch appends and does NOT mirror. The stored value is left exactly as
    // it was — this delivery freezes the legacy fields, it does not blank them.
    expect(op.set).not.toHaveProperty("lead_notes");
    expect(store.proposals[0].lead_notes).toBe("Solo para admins");
    expect(op.calls.indexOf("setIfMissing")).toBeLessThan(op.calls.indexOf("append"));
  });

  it("appends NOTHING for an empty note, and does not blank the stored one", async () => {
    seed();
    const res = await POST(
      req(
        saveBody({
          observed: { state: "single", id: PROPOSAL_ID, rev: "prop-rev-1" },
          leadNotes: "",
        }),
      ),
    );
    expect(res.status).toBe(200);
    const op = patches(committedTransactions()[0])[0];
    expect(op.appended.messages).toBeUndefined();
    // The regression this accepts, named in criterion 5: a pre-deploy client
    // that deliberately CLEARS the textarea is ignored, and the notice that
    // fires today does not fire. The alternative — letting an empty payload
    // through — is what blanks a document whose messages[] is empty.
    expect(op.set).not.toHaveProperty("lead_notes");
    expect(store.proposals[0].lead_notes).toBe("Solo para admins");
  });

  it("treats a whitespace-only difference as no change", async () => {
    seed();
    await POST(
      req(
        saveBody({
          observed: { state: "single", id: PROPOSAL_ID, rev: "prop-rev-1" },
          leadNotes: "  Solo para admins  ",
        }),
      ),
    );
    const op = patches(committedTransactions()[0])[0];
    expect(op.appended.messages).toBeUndefined();
    expect(op.set).not.toHaveProperty("lead_notes");
  });


  it("refuses a stale observed revision with no mutation", async () => {
    seed();
    const res = await POST(
      req(saveBody({ observed: { state: "single", id: PROPOSAL_ID, rev: "prop-rev-OLD" } })),
    );
    expect(res.status).toBe(409);
    expect((await res.json()).details).toMatchObject({ detail: "revision_mismatch" });
    expect(transactions).toHaveLength(0);
  });

  it("refuses an observed id that is not the shared proposal", async () => {
    seed();
    const res = await POST(
      req(saveBody({ observed: { state: "single", id: "setlistProposal.other", rev: "prop-rev-1" } })),
    );
    expect(res.status).toBe(409);
    expect((await res.json()).details).toMatchObject({ detail: "identity_mismatch" });
    expect(transactions).toHaveLength(0);
  });

  it("never lets a member mutate an approved proposal", async () => {
    seed({ status: "approved" });
    const res = await POST(
      req(saveBody({ observed: { state: "single", id: PROPOSAL_ID, rev: "prop-rev-1" } })),
    );
    expect(res.status).toBe(409);
    expect((await res.json()).details).toMatchObject({ detail: "approved" });
    expect(transactions).toHaveLength(0);
  });

  it("refuses an ambiguous group instead of picking one (never an arbitrary [0])", async () => {
    seed();
    // A second valid proposal on the SAME weekend target key, via another role.
    store.roles.push(sundayRole({ _id: "role-2", _rev: "role-rev-2", week: WEEK }));
    store.proposals.push(
      proposal({ _id: "setlistProposal.role-2", _rev: "p2", service_ref: "role-2", status: "draft" }),
    );
    const res = await POST(
      req(saveBody({ observed: { state: "single", id: PROPOSAL_ID, rev: "prop-rev-1" } })),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "ambiguous_target" });
    expect(transactions).toHaveLength(0);
  });

  it("refuses a structurally invalid proposal for this service rather than shadowing it", async () => {
    store.roles.push(sundayRole());
    store.locks.push(lock());
    store.proposals.push(proposal({ _id: "legacy-proposal", status: "weird" }));
    const res = await POST(req(saveBody()));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: "integrity_conflict",
      details: { detail: "proposal_malformed" },
    });
    expect(transactions).toHaveLength(0);
  });

  it("refuses a raw draft proposal overlay for this service", async () => {
    store.roles.push(sundayRole());
    store.locks.push(lock());
    store.rawProposalDrafts.push({
      _id: `drafts.${PROPOSAL_ID}`,
      service_ref: "role-1",
      service_date: WEEK,
      service_type: "sunday",
    });
    const res = await POST(req(saveBody()));
    expect(res.status).toBe(409);
    expect((await res.json()).details).toMatchObject({ detail: "proposal_draft_conflict" });
    expect(transactions).toHaveLength(0);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// PATCH /api/admin/proposals/[id] — review transitions
// ════════════════════════════════════════════════════════════════════════════

describe("PATCH /api/admin/proposals/[id] — authorization and prevalidation", () => {
  it("denies a non-manager and a content-editor without reading anything", async () => {
    requireActiveManagerMock.mockResolvedValueOnce(null);
    expect((await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "r" })).status).toBe(403);
    requireActiveManagerMock.mockResolvedValueOnce({ user: { role: "content-editor" } });
    expect((await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "r" })).status).toBe(403);
    expect(operationalFetch).not.toHaveBeenCalled();
  });

  it.each([
    ["a missing reviewed revision", { action: "approve" }],
    ["an unknown action", { action: "delete", rev: "prop-rev-1" }],
  ])("rejects %s with 400 before any read", async (_label, body) => {
    const res = await patchAdmin(PROPOSAL_ID, body);
    expect(res.status).toBe(400);
    expect(operationalFetch).not.toHaveBeenCalled();
    expect(transactions).toHaveLength(0);
  });

  it("404s an unresolved proposal and refuses a draft-overlaid one", async () => {
    expect((await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "r" })).status).toBe(404);
    store.roles.push(sundayRole());
    store.proposals.push(proposal());
    store.rawProposalDrafts.push({ _id: `drafts.${PROPOSAL_ID}` });
    expect((await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "prop-rev-1" })).status).toBe(409);
    expect(transactions).toHaveLength(0);
  });
});

describe("PATCH /api/admin/proposals/[id] — approval", () => {
  function seed(over: Record<string, unknown> = {}) {
    store.roles.push(sundayRole());
    store.locks.push(lock());
    store.proposals.push(proposal(over));
  }

  it("writes the live setlist, marks approved and records a receipt in ONE transaction", async () => {
    seed();
    const res = await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "prop-rev-1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      status: "approved",
      setlistId: `featuredSongs.${WEEK}`,
    });
    expect(committedTransactions()).toHaveLength(1);
    const tx = committedTransactions()[0];

    // The proposal is claimed under the REVIEWED revision, with its receipt.
    const proposalOp = patches(tx).find((o) => o.id === PROPOSAL_ID)!;
    expect(proposalOp.rev).toBe("prop-rev-1");
    expect(proposalOp.set.status).toBe("approved");
    expect(proposalOp.set.approval_receipt).toMatchObject({
      fingerprint: fingerprintOf(proposal()),
      serviceRef: "role-1",
      setlistTargetKey: `featuredSongs:${WEEK}`,
      setlistId: `featuredSongs.${WEEK}`,
      songCount: 2,
      approvedAt: expect.any(String),
      approvedBy: "admin-1",
    });

    // The live setlist is created at the deterministic id, in the same transaction,
    // publishing ONLY the team message (never the private lead note).
    const created = creates(tx)[0];
    expect(created).toMatchObject({
      _id: `featuredSongs.${WEEK}`,
      _type: "featuredSongs",
      week: WEEK,
      team_notes: "Salmo 100:2",
    });
    expect(created).not.toHaveProperty("lead_notes");
    expect((created.songs as unknown[])).toHaveLength(2);

    // The weekend token is asserted too.
    expect(patches(tx).some((o) => o.id === `roleTarget.sunday_role.${WEEK}`)).toBe(true);

    expect(revalidateServiceViewsMock).toHaveBeenCalledOnce();
    expect(sendPushMock).toHaveBeenCalledWith(["mem-1"], "proposals", expect.objectContaining({ body: expect.stringMatching(/^La propuesta de setlist del \S+ \d+ \S+ fue aprobada\.$/) }));
  });

  it("copies the REVIEWED proposal's pastor's message after the commit and answers the outcome (ADR-0087)", async () => {
    seed({ pastor_message: "  Efesios 2  " });
    adoptMock.mockImplementation(async () => {
      // After the commit, never inside it.
      expect(committedTransactions()).toHaveLength(1);
      return "kept_existing";
    });
    const res = await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "prop-rev-1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, status: "approved", pastorMessage: "kept_existing" });
    expect(adoptMock).toHaveBeenCalledTimes(1);
    expect(adoptMock).toHaveBeenCalledWith("role-1", "  Efesios 2  ", "admin-1");
    // The approval transaction itself never touches a service thread.
    expect(JSON.stringify(committedTransactions()[0])).not.toContain("serviceThread");
  });

  it("a failed copy still answers 200: the approval stands", async () => {
    seed({ pastor_message: "Efesios 2" });
    adoptMock.mockResolvedValue("failed");
    const res = await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "prop-rev-1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "approved", pastorMessage: "failed" });
    expect(committedTransactions()).toHaveLength(1);
  });

  it("swallows a thrown review push without failing the committed approval (§7)", async () => {
    seed();
    sendPushMock.mockImplementation(() => {
      throw new Error("fcm down");
    });
    const res = await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "prop-rev-1" });
    expect(res.status).toBe(200);
    // The approval transaction stands and the caches were still refreshed.
    expect(committedTransactions()).toHaveLength(1);
    expect(revalidateServiceViewsMock).toHaveBeenCalledOnce();
  });

  it("patches an existing live setlist under its observed revision", async () => {
    seed();
    store.setlists.push({
      _id: "legacy-setlist",
      _rev: "set-rev-1",
      _type: "featuredSongs",
      week: WEEK,
      songs: [],
    });
    const res = await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "prop-rev-1" });
    expect(res.status).toBe(200);
    const tx = committedTransactions()[0];
    expect(creates(tx)).toHaveLength(0);
    const setlistOp = patches(tx).find((o) => o.id === "legacy-setlist")!;
    expect(setlistOp.rev).toBe("set-rev-1");
    expect(Object.keys(setlistOp.set).sort()).toEqual(["songs", "team_notes"]);
  });

  it("does NOT delete sibling proposals for the same service", async () => {
    seed();
    store.proposals.push(
      proposal({ _id: "setlistProposal.sibling", _rev: "p2", status: "draft", service_ref: "role-1" }),
    );
    // Two valid proposals on one target is an ambiguity, so use a sibling that is
    // reached only through the date index of ANOTHER service.
    store.proposals.pop();
    store.roles.push(specialRole({ date: WEEK, _id: "role-sp2", _rev: "rsp2" }));
    store.proposals.push(
      proposal({
        _id: "setlistProposal.role-sp2",
        _rev: "p3",
        status: "draft",
        service_type: "special",
        service_ref: "role-sp2",
        service_date: WEEK,
      }),
    );
    const res = await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "prop-rev-1" });
    expect(res.status).toBe(200);
    expect(deletes()).toEqual([]);
    expect(store.proposals.some((p) => p._id === "setlistProposal.role-sp2")).toBe(true);
  });

  it("treats a matching approved receipt as a no-write success (lost response)", async () => {
    const doc = proposal({ status: "approved" });
    doc.approval_receipt = buildApprovalReceipt({
      approval: {
        serviceType: "sunday",
        serviceDate: WEEK,
        serviceRef: "role-1",
        setlistTargetKey: `featuredSongs:${WEEK}`,
        songs: [
          { songId: "song-1", playKey: "D", medleyTag: null },
          { songId: "song-2", playKey: "G", medleyTag: "m" },
        ],
        teamNotes: "Salmo 100:2",
      },
      setlistId: `featuredSongs.${WEEK}`,
      now: "2026-07-24T10:00:00.000Z",
    })!;
    store.roles.push(sundayRole());
    store.locks.push(lock());
    store.proposals.push(doc);

    // The reviewed revision is necessarily stale after the first commit; the
    // receipt is the proof, so the replay still succeeds without writing.
    const res = await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "whatever-old-rev" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, status: "approved", idempotent: true });
    expect(transactions).toHaveLength(0);
    // A replay never copies the pastor's message (ADR-0087).
    expect(adoptMock).not.toHaveBeenCalled();
    expect(revalidateServiceViewsMock).not.toHaveBeenCalled();
    expect(sendPushMock).not.toHaveBeenCalled();
  });

  it("refuses an approved proposal with no verifiable receipt", async () => {
    seed({ status: "approved" });
    const res = await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "prop-rev-1" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: "legacy_approval_unverified",
      conflict: true,
    });
    expect(transactions).toHaveLength(0);
  });

  it("refuses an approved proposal whose content drifted from its receipt", async () => {
    const doc = proposal({ status: "approved" });
    doc.approval_receipt = buildApprovalReceipt({
      approval: {
        serviceType: "sunday",
        serviceDate: WEEK,
        serviceRef: "role-1",
        setlistTargetKey: `featuredSongs:${WEEK}`,
        songs: [{ songId: "song-1", playKey: "D", medleyTag: null }],
        teamNotes: "Salmo 100:2",
      },
      setlistId: `featuredSongs.${WEEK}`,
      now: "2026-07-24T10:00:00.000Z",
    })!;
    store.roles.push(sundayRole());
    store.locks.push(lock());
    store.proposals.push(doc);
    const res = await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "prop-rev-1" });
    expect(res.status).toBe(409);
    expect((await res.json()).details).toMatchObject({ detail: "approval_fingerprint_mismatch" });
    expect(transactions).toHaveLength(0);
  });

  it("refuses a revision the admin did not review, and a disallowed source state", async () => {
    seed();
    let res = await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "prop-rev-STALE" });
    expect(res.status).toBe(409);
    expect((await res.json()).details).toMatchObject({ observedRev: "prop-rev-STALE" });

    store = emptyStore();
    seed({ status: "draft" });
    res = await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "prop-rev-1" });
    expect(res.status).toBe(409);
    expect((await res.json()).details).toMatchObject({ detail: "source_status" });
    expect(transactions).toHaveLength(0);
  });

  it("refuses content that is not ready to publish", async () => {
    seed({ songs: [{ _key: "p1", song: { _type: "reference", _ref: "song-1" } }] });
    const res = await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "prop-rev-1" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: "integrity_conflict",
      details: { contentState: "incomplete" },
    });
    expect(transactions).toHaveLength(0);
  });

  it("refuses to publish when the service has an ambiguous proposal group", async () => {
    seed();
    // A second valid proposal on the SAME weekend target key (another role, same
    // date+type): which one is "the" shared proposal is no longer decidable.
    store.roles.push(sundayRole({ _id: "role-2", _rev: "role-rev-2" }));
    store.proposals.push(
      proposal({ _id: "setlistProposal.role-2", _rev: "p2", service_ref: "role-2", status: "draft" }),
    );
    const res = await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "prop-rev-1" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "ambiguous_target" });
    expect(transactions).toHaveLength(0);
  });

  it("refuses a duplicate live setlist target and a draft overlay of it", async () => {
    seed();
    store.setlists.push(
      { _id: "a", _rev: "1", _type: "featuredSongs", week: WEEK, songs: [] },
      { _id: "b", _rev: "2", _type: "featuredSongs", week: WEEK, songs: [] },
    );
    expect((await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "prop-rev-1" })).status).toBe(409);
    store.setlists = [];
    store.rawSetlistDrafts.push({ _id: "drafts.x", _type: "featuredSongs", week: WEEK });
    expect((await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "prop-rev-1" })).status).toBe(409);
    expect(transactions).toHaveLength(0);
  });

  it("rolls everything back when the transaction conflicts", async () => {
    seed();
    commitOutcomes.push(conflictError());
    const res = await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "prop-rev-1" });
    expect(res.status).toBe(409);
    expect(committedTransactions()).toHaveLength(0);
    expect(revalidateServiceViewsMock).not.toHaveBeenCalled();
    expect(sendPushMock).not.toHaveBeenCalled();
  });

  it("publishes a special service onto its own role document", async () => {
    store.roles.push(specialRole());
    store.proposals.push(
      proposal({
        _id: "setlistProposal.role-sp",
        service_type: "special",
        service_ref: "role-sp",
        service_date: "2026-08-20",
      }),
    );
    const res = await patchAdmin("setlistProposal.role-sp", { action: "approve", rev: "prop-rev-1" });
    expect(res.status).toBe(200);
    const tx = committedTransactions()[0];
    expect(creates(tx)).toHaveLength(0);
    const roleOp = patches(tx).find((o) => o.id === "role-sp")!;
    expect(roleOp.rev).toBe("role-rev-sp");
    expect(Object.keys(roleOp.set).sort()).toEqual(["songs", "team_notes"]);
    // A special service takes no weekend lock.
    expect(patches(tx).some((o) => o.id.startsWith("roleTarget."))).toBe(false);
  });

  describe("song leaders on a worship night", () => {
    const liveSong = (key: string, songId: string, leads: string[]) => ({
      _key: key, play_key: "D", song: { _type: "reference", _ref: songId },
      ...(leads.length ? { leads: leads.map((id, i) => ref(`${key}-${i}`, id)) } : {}),
    });
    const specialProposal = (songs: string[]) => proposal({
      _id: "setlistProposal.role-sp",
      service_type: "special",
      service_ref: "role-sp",
      service_date: "2026-08-20",
      songs: songs.map((id, i) => ({ _key: `p${i}`, play_key: "D", song: { _type: "reference", _ref: id } })),
    });
    const approvedSongs = () =>
      patches(committedTransactions()[0]).find((o) => o.id === "role-sp")!.set.songs as Record<string, unknown>[];
    const leadRefs = (s: Record<string, unknown>) => ((s.leads as { _ref: string }[] | undefined) ?? []).map((l) => l._ref);

    it("keeps leaders by song and drops those no longer in Lead", async () => {
      store.roles.push(specialRole({
        format: "worship_night",
        Lead: [ref("c1", "mem-1"), ref("c2", "mem-2")],
        songs: [liveSong("l1", "song-1", ["mem-1"]), liveSong("l2", "song-3", ["mem-2", "mem-7"])],
      }));
      store.proposals.push(specialProposal(["song-3", "song-1", "song-2"]));
      const res = await patchAdmin("setlistProposal.role-sp", { action: "approve", rev: "prop-rev-1" });
      expect(res.status).toBe(200);
      expect(approvedSongs().map(leadRefs)).toEqual([["mem-2"], ["mem-1"], []]);
      expect(approvedSongs().every((s) => typeof s._key === "string")).toBe(true);
    });

    it("an ordinary special's approval writes no leaders", async () => {
      store.roles.push(specialRole({ songs: [liveSong("l1", "song-1", ["mem-1"])] }));
      store.proposals.push(specialProposal(["song-1"]));
      const res = await patchAdmin("setlistProposal.role-sp", { action: "approve", rev: "prop-rev-1" });
      expect(res.status).toBe(200);
      expect(approvedSongs().map(leadRefs)).toEqual([[]]);
    });

    it("a lost-response retry stays a no-write success (fingerprint ignores leaders)", async () => {
      store.roles.push(specialRole({ format: "worship_night", Lead: [ref("c1", "mem-1")], songs: [liveSong("l1", "song-1", ["mem-1"])] }));
      store.proposals.push(specialProposal(["song-1"]));
      expect((await patchAdmin("setlistProposal.role-sp", { action: "approve", rev: "prop-rev-1" })).status).toBe(200);
      const writes = committedTransactions().length;
      const stored = store.proposals.find((p) => p._id === "setlistProposal.role-sp")!;
      const retry = await patchAdmin("setlistProposal.role-sp", { action: "approve", rev: String(stored._rev) });
      expect(retry.status).toBe(200);
      expect(await retry.json()).toMatchObject({ idempotent: true });
      expect(committedTransactions()).toHaveLength(writes);
    });
  });
});

describe("PATCH /api/admin/proposals/[id] — request_changes and reopen", () => {
  function seed(over: Record<string, unknown> = {}) {
    store.roles.push(sundayRole());
    store.locks.push(lock());
    store.proposals.push(proposal(over));
  }

  it("a transition never copies the pastor's message (ADR-0087)", async () => {
    seed({ pastor_message: "Efesios 2" });
    expect(
      (await patchAdmin(PROPOSAL_ID, { action: "request_changes", rev: "prop-rev-1", adminNotes: "Cambia" })).status,
    ).toBe(200);
    expect(adoptMock).not.toHaveBeenCalled();
  });

  it("records the transition fingerprint and heartbeats the token", async () => {
    seed();
    const res = await patchAdmin(PROPOSAL_ID, {
      action: "request_changes",
      rev: "prop-rev-1",
      adminNotes: "Cambia la última",
    });
    expect(res.status).toBe(200);
    const tx = committedTransactions()[0];
    const op = patches(tx).find((o) => o.id === PROPOSAL_ID)!;
    expect(op.rev).toBe("prop-rev-1");
    expect(op.set).toMatchObject({
      status: "changes_requested",
      last_transition: {
        action: "request_changes",
        toStatus: "changes_requested",
        fingerprint: expect.any(String),
        by: "admin-1",
      },
    });
    // The transition was the last writer of `admin_notes` and it stops here.
    // Explicit, because `toMatchObject` above would not notice it surviving —
    // and the failure mode is silent: a `reopen` with an empty note used to
    // BLANK the archive the rollback leans on.
    expect(op.set).not.toHaveProperty("admin_notes");
    expect(patches(tx).some((o) => o.id === `roleTarget.sunday_role.${WEEK}`)).toBe(true);
    expect(sendPushMock).toHaveBeenCalledWith(["mem-1"], "proposals", expect.anything());
  });

  it("replays an already-committed transition as an explicit no-write retry", async () => {
    const intent = {
      action: "request_changes" as const,
      proposalId: PROPOSAL_ID,
      toStatus: "changes_requested",
      adminNotes: "Cambia la última",
      targetIdentity: null,
    };
    seed({
      status: "changes_requested",
      last_transition: buildTransitionRecord({ intent, now: "2026-07-24T10:00:00.000Z" }),
    });
    const res = await patchAdmin(PROPOSAL_ID, {
      action: "request_changes",
      rev: "already-stale",
      adminNotes: "Cambia la última",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, status: "changes_requested", idempotent: true });
    expect(transactions).toHaveLength(0);
    expect(sendPushMock).not.toHaveBeenCalled();
  });

  it("commits a genuinely different transition on an already-changed proposal", async () => {
    const intent = {
      action: "request_changes" as const,
      proposalId: PROPOSAL_ID,
      toStatus: "changes_requested",
      adminNotes: "Cambia la última",
      targetIdentity: null,
    };
    seed({
      status: "changes_requested",
      last_transition: buildTransitionRecord({ intent, now: "2026-07-24T10:00:00.000Z" }),
    });
    const res = await patchAdmin(PROPOSAL_ID, {
      action: "request_changes",
      rev: "prop-rev-1",
      adminNotes: "Otra observación",
    });
    expect(res.status).toBe(200);
    expect(committedTransactions()).toHaveLength(1);
  });

  it("refuses a stale reviewed revision on a fingerprint mismatch", async () => {
    seed();
    const res = await patchAdmin(PROPOSAL_ID, {
      action: "request_changes",
      rev: "prop-rev-OLD",
      adminNotes: "Cambia la última",
    });
    expect(res.status).toBe(409);
    expect(transactions).toHaveLength(0);
  });

  // ── The transition's own thread message (Child A §4) ────────────────────

  it("pushes EXACTLY once on request_changes — not twice", async () => {
    // Child B added a push to the standalone admin message route. The transition
    // already had one (`notifyProposalReview(doc, REVIEW_PUSH[action])`), and the
    // failure this guards is adding a second call site rather than reusing it: a
    // lead would get "Cambios solicitados" and "Nuevo mensaje" for one decision.
    //
    // Counted on `sendPushMock`, the mechanism this suite already uses. A
    // wholesale mock of `serviceMutationSideEffects` would make this pass
    // vacuously AND vacate the existing negative push assertions elsewhere in
    // this file — retiring three guards on the delivery whose subject is push
    // fan-out.
    seed();
    const res = await patchAdmin(PROPOSAL_ID, {
      action: "request_changes",
      rev: "prop-rev-1",
      adminNotes: "Cambia la última",
    });
    expect(res.status).toBe(200);
    expect(sendPushMock).toHaveBeenCalledTimes(1);
    expect((sendPushMock.mock.calls[0][2] as { title: string }).title).toBe("Cambios solicitados");
  });

  it("appends the change-request note as a message, inside the SAME patch", async () => {
    seed();
    const res = await patchAdmin(PROPOSAL_ID, {
      action: "request_changes",
      rev: "prop-rev-1",
      adminNotes: "Cambia la última",
    });
    expect(res.status).toBe(200);

    const op = patches(committedTransactions()[0])[0];
    const [msg] = op.appended.messages as Record<string, unknown>[];
    expect(msg).toMatchObject({
      _type: "proposal_message",
      kind: "admin_change_request",
      author_role: "admin",
      body: "Cambia la última",
      author: { _ref: "admin-1", _type: "reference" },
    });
    // The message is the change request now. Nothing mirrors it into the legacy
    // archive, and the stored value is left byte-unchanged.
    expect(op.set).not.toHaveProperty("admin_notes");
    expect(store.proposals[0].admin_notes).toBe("Nota admin previa");
  });

  it("inherits ifRevisionId — UNLIKE the standalone message routes", async () => {
    seed();
    await patchAdmin(PROPOSAL_ID, {
      action: "request_changes",
      rev: "prop-rev-1",
      adminNotes: "Cambia la última",
    });
    const op = patches(committedTransactions()[0])[0];
    // The asymmetry is the point: this note is part of a reviewed decision, so it
    // must not land if the decision does not. A chat message asserts nothing.
    expect(op.rev).toBe("prop-rev-1");
    expect(op.calls.indexOf("setIfMissing")).toBeLessThan(op.calls.indexOf("append"));
  });

  it("a reopen with NO note appends nothing and still commits the status change", async () => {
    seed({ status: "approved" });
    const res = await patchAdmin(PROPOSAL_ID, { action: "reopen", rev: "prop-rev-1" });
    expect(res.status).toBe(200);
    const op = patches(committedTransactions()[0])[0];
    expect(op.appended.messages).toBeUndefined();
    expect(op.calls).not.toContain("append");
    // "Exempt from the cap" is NOT "always appends".
    expect(op.set).toMatchObject({ status: "changes_requested" });
  });

  it("appends even when the thread is FULL — a decision is never blocked", async () => {
    const full = Array.from({ length: 200 }, (_, i) => ({ _key: `k${i}`, kind: "lead_note", body: `m${i}` }));
    seed({ messages: full });
    const res = await patchAdmin(PROPOSAL_ID, {
      action: "request_changes",
      rev: "prop-rev-1",
      adminNotes: "Aun así hay que cambiarla",
    });
    expect(res.status).toBe(200);
    // The standalone routes refuse at 200; the transition is exempt, because a
    // committed `changes_requested` with no reason shown anywhere is worse than
    // a thread one message over its growth bound.
    expect((patches(committedTransactions()[0])[0].appended.messages as unknown[])).toHaveLength(1);
  });

  it("re-opens only an approved proposal", async () => {
    seed({ status: "approved" });
    const res = await patchAdmin(PROPOSAL_ID, { action: "reopen", rev: "prop-rev-1" });
    expect(res.status).toBe(200);
    expect(patches(committedTransactions()[0])[0].set).toMatchObject({
      status: "changes_requested",
      last_transition: { action: "reopen" },
    });

    store = emptyStore();
    seed({ status: "pending" });
    const denied = await patchAdmin(PROPOSAL_ID, { action: "reopen", rev: "prop-rev-1" });
    expect(denied.status).toBe(409);
    expect((await denied.json()).details).toMatchObject({ detail: "source_status" });
  });

  it("replays an already-committed reopen without writing", async () => {
    const intent = {
      action: "reopen" as const,
      proposalId: PROPOSAL_ID,
      toStatus: "changes_requested",
      adminNotes: "",
      targetIdentity: null,
    };
    seed({
      status: "changes_requested",
      last_transition: buildTransitionRecord({ intent, now: "2026-07-24T10:00:00.000Z" }),
    });
    const res = await patchAdmin(PROPOSAL_ID, { action: "reopen", rev: "stale" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ idempotent: true });
    expect(transactions).toHaveLength(0);
  });
});

describe("PATCH /api/admin/proposals/[id] — reconcile_target", () => {
  it("repairs drifted target metadata from the authorized canonical role", async () => {
    store.roles.push(sundayRole());
    store.locks.push(lock());
    // Stored date drifted away from the role's own week.
    store.proposals.push(proposal({ status: "draft", service_date: "2026-08-02" }));
    const res = await patchAdmin(PROPOSAL_ID, { action: "reconcile_target", rev: "prop-rev-1" });
    expect(res.status).toBe(200);
    const op = patches(committedTransactions()[0]).find((o) => o.id === PROPOSAL_ID)!;
    expect(op.rev).toBe("prop-rev-1");
    expect(op.set).toMatchObject({
      service_type: "sunday",
      service_date: WEEK,
      last_transition: { action: "reconcile_target", toStatus: "draft" },
    });
    // Status and review fields are untouched by a retarget.
    expect(op.set).not.toHaveProperty("status");
    expect(op.set).not.toHaveProperty("admin_notes");
    // And it appends NO message: metadata repair is not a decision, so it must
    // not put a bubble in the leads' conversation.
    expect(op.appended.messages).toBeUndefined();
    expect(op.calls).not.toContain("append");
  });

  it("never retargets approved history", async () => {
    store.roles.push(sundayRole());
    store.locks.push(lock());
    store.proposals.push(proposal({ status: "approved", service_date: "2026-08-02" }));
    const res = await patchAdmin(PROPOSAL_ID, { action: "reconcile_target", rev: "prop-rev-1" });
    expect(res.status).toBe(409);
    expect((await res.json()).details).toMatchObject({ detail: "source_status" });
    expect(transactions).toHaveLength(0);
  });

  it("refuses target drift on every other action instead of publishing it", async () => {
    store.roles.push(sundayRole());
    store.locks.push(lock());
    store.proposals.push(proposal({ service_date: "2026-08-02" }));
    const res = await patchAdmin(PROPOSAL_ID, { action: "approve", rev: "prop-rev-1" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "integrity_conflict" });
    expect(transactions).toHaveLength(0);
  });

  it("replays an already-reconciled target without writing", async () => {
    store.roles.push(sundayRole());
    store.locks.push(lock());
    const intent = {
      action: "reconcile_target" as const,
      proposalId: PROPOSAL_ID,
      toStatus: "draft",
      adminNotes: "",
      targetIdentity: `sunday:${WEEK}`,
    };
    store.proposals.push(
      proposal({
        status: "draft",
        last_transition: buildTransitionRecord({ intent, now: "2026-07-24T10:00:00.000Z" }),
      }),
    );
    const res = await patchAdmin(PROPOSAL_ID, { action: "reconcile_target", rev: "stale" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ idempotent: true });
    expect(transactions).toHaveLength(0);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// proposalReviewCommit — the route's writer outside the route (admin parity S1)
// ════════════════════════════════════════════════════════════════════════════

describe("proposalReviewCommit — the same writer the route calls, and its read-only peek", () => {
  /** What a call committed, without the random keys and clock values the two runs cannot share. */
  function committedShape() {
    return committedTransactions().map((tx) =>
      tx.ops.map((op) =>
        op.kind === "patch"
          ? { kind: op.kind, id: op.id, rev: op.rev, fields: Object.keys(op.set).sort(), appended: Object.keys(op.appended) }
          : op.kind === "create"
            ? { kind: op.kind, id: op.doc._id }
            : op,
      ),
    );
  }

  function reset() {
    transactions.length = 0;
    commitOutcomes.length = 0;
    store = emptyStore();
  }

  const scenarios: [string, () => void, Record<string, unknown>, string][] = [
    [
      "a weekend approval (create)",
      () => {
        store.roles.push(sundayRole());
        store.locks.push(lock());
        store.proposals.push(proposal());
      },
      { action: "approve", rev: "prop-rev-1" },
      PROPOSAL_ID,
    ],
    [
      "a special approval",
      () => {
        store.roles.push(specialRole());
        store.proposals.push(
          proposal({ _id: "setlistProposal.role-sp", service_type: "special", service_ref: "role-sp", service_date: "2026-08-20" }),
        );
      },
      { action: "approve", rev: "prop-rev-1" },
      "setlistProposal.role-sp",
    ],
    [
      "a change request with a note",
      () => {
        store.roles.push(sundayRole());
        store.locks.push(lock());
        store.proposals.push(proposal());
      },
      { action: "request_changes", rev: "prop-rev-1", adminNotes: "Cambia la última" },
      PROPOSAL_ID,
    ],
    [
      "a stale revision",
      () => {
        store.roles.push(sundayRole());
        store.locks.push(lock());
        store.proposals.push(proposal());
      },
      { action: "approve", rev: "prop-rev-STALE" },
      PROPOSAL_ID,
    ],
    [
      "a reopen of a pending proposal (wrong source status)",
      () => {
        store.roles.push(sundayRole());
        store.locks.push(lock());
        store.proposals.push(proposal());
      },
      { action: "reopen", rev: "prop-rev-1" },
      PROPOSAL_ID,
    ],
  ];

  it.each(scenarios)("answers %s byte for byte as the route does, and commits the same operations", async (_label, seed, body, id) => {
    seed();
    const res = await patchAdmin(id, body);
    const routeAnswer = { status: res.status, body: await res.json() };
    const routeOps = committedShape();

    reset();
    seed();
    const outcome = await reviewProposal(id, body, { reviewerId: "admin-1" });
    expect({ status: outcome.status, body: JSON.parse(JSON.stringify(outcome.body)) }).toEqual(routeAnswer);
    expect(committedShape()).toEqual(routeOps);
  });

  it("reports what an approval held, with no re-read: the songs written, the replaced list, the push audience", async () => {
    store.roles.push(sundayRole());
    store.locks.push(lock());
    store.proposals.push(proposal());
    const outcome = await reviewProposal(PROPOSAL_ID, { action: "approve", rev: "prop-rev-1" }, { reviewerId: "admin-1" });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.effects).toMatchObject({
      action: "approve",
      status: "approved",
      idempotent: false,
      roleId: "role-1",
      roleType: "sunday_role",
      serviceDate: WEEK,
      setlistId: `featuredSongs.${WEEK}`,
      replacedSongs: [],
      published: true,
      pushRecipients: ["mem-1"],
    });
    expect(outcome.effects.songs).toHaveLength(2);
  });

  it("peek judges by the same rules but never writes, and reports the revision instead of asserting it", async () => {
    store.roles.push(sundayRole());
    store.locks.push(lock());
    store.proposals.push(proposal());
    const peek = await planProposalReview(PROPOSAL_ID, { action: "approve", rev: null, adminNotes: "" }, "peek");
    expect(peek).toMatchObject({ ok: true, plan: { kind: "approve", docRev: "prop-rev-1", needsBootstrap: false, liveTeamNotes: "" } });
    // The write with a stale rev is refused; the peek never asserted one.
    const write = await planProposalReview(PROPOSAL_ID, { action: "approve", rev: "prop-rev-STALE", adminNotes: "" }, "write");
    expect(write).toMatchObject({ ok: false, status: 409, body: { error: "stale_revision" } });
    expect(transactions).toHaveLength(0);
  });

  it("peek reads the live team note pinned to the loaded revision, which the shared projections do not carry", async () => {
    // A special role IS its setlist; a weekend has its own document. Neither loader projects
    // `team_notes` (`ROLE_PROJECTION`, `SETLIST_PROJECTION`), so a value read off the loaded document
    // is always "" in production: the check must ask for it by id and revision.
    store.roles.push(specialRole({ team_notes: "Lean Salmo 23" }));
    store.proposals.push(
      proposal({ _id: "setlistProposal.role-sp", service_type: "special", service_ref: "role-sp", service_date: "2026-08-20", team_notes: "" }),
    );
    const special = await planProposalReview("setlistProposal.role-sp", { action: "approve", rev: null, adminNotes: "" }, "peek");
    expect(special).toMatchObject({ ok: true, plan: { kind: "approve", teamNotes: "", liveTeamNotes: "Lean Salmo 23" } });
    expect(operationalFetch).toHaveBeenCalledWith(expect.stringContaining("team_notes"), { id: "role-sp", rev: "role-rev-sp" });

    reset();
    store.roles.push(sundayRole());
    store.locks.push(lock());
    store.proposals.push(proposal({ team_notes: "" }));
    store.setlists.push({ _id: "legacy-setlist", _rev: "set-rev-1", _type: "featuredSongs", week: WEEK, songs: [], team_notes: "Traigan agua" });
    const weekend = await planProposalReview(PROPOSAL_ID, { action: "approve", rev: null, adminNotes: "" }, "peek");
    expect(weekend).toMatchObject({ ok: true, plan: { kind: "approve", liveTeamNotes: "Traigan agua" } });
    // The fake's setlist branch hands out whole documents, so the value alone would pass on a read off the
    // loaded record: pin the query itself, on the revision the transaction asserts.
    expect(operationalFetch).toHaveBeenCalledWith(expect.stringContaining("team_notes"), { id: "legacy-setlist", rev: "set-rev-1" });

    // The write path adds no read: it overwrites the note whatever it holds.
    operationalFetch.mockClear();
    const write = await planProposalReview(PROPOSAL_ID, { action: "approve", rev: "prop-rev-1", adminNotes: "" }, "write");
    expect(write).toMatchObject({ ok: true, plan: { kind: "approve", liveTeamNotes: null } });
    expect(operationalFetch.mock.calls.some(([q]) => String(q).includes("team_notes") && String(q).includes("_rev == $rev"))).toBe(false);
    expect(transactions).toHaveLength(0);
  });

  it("peek says it could not read the live team note when the setlist moved after the load", async () => {
    store.roles.push(sundayRole());
    store.locks.push(lock());
    store.proposals.push(proposal({ team_notes: "" }));
    store.setlists.push({ _id: "legacy-setlist", _rev: "set-rev-1", _type: "featuredSongs", week: WEEK, songs: [], team_notes: "x" });
    const real = operationalFetch.getMockImplementation()!;
    operationalFetch.mockImplementation(async (q: string, p: Record<string, unknown> = {}) =>
      String(q).includes("team_notes") && String(q).includes("_rev == $rev") ? null : real(q, p),
    );
    const peek = await planProposalReview(PROPOSAL_ID, { action: "approve", rev: null, adminNotes: "" }, "peek");
    expect(peek).toMatchObject({ ok: true, plan: { kind: "approve", liveTeamNotes: null } });
  });

  it("peek on a legacy weekend with no lock reports the bootstrap instead of committing it", async () => {
    store.roles.push(sundayRole());
    store.proposals.push(proposal());
    const peek = await planProposalReview(PROPOSAL_ID, { action: "approve", rev: null, adminNotes: "" }, "peek");
    expect(peek).toMatchObject({ ok: true, plan: { kind: "approve", needsBootstrap: true, lock: null } });
    const transition = await planProposalReview(
      PROPOSAL_ID,
      { action: "request_changes", rev: null, adminNotes: "Cambia" },
      "peek",
    );
    expect(transition).toMatchObject({ ok: true, plan: { kind: "transition", needsBootstrap: true } });
    expect(transactions).toHaveLength(0);
  });

  it("peek predicts a replay exactly, the note included", async () => {
    store.roles.push(sundayRole());
    store.locks.push(lock());
    store.proposals.push(proposal());
    const done = await reviewProposal(
      PROPOSAL_ID,
      { action: "request_changes", rev: "prop-rev-1", adminNotes: "Cambia la última" },
      { reviewerId: "admin-1" },
    );
    expect(done.ok).toBe(true);
    const before = transactions.length;
    const same = await planProposalReview(PROPOSAL_ID, { action: "request_changes", rev: null, adminNotes: "Cambia la última" }, "peek");
    expect(same).toMatchObject({ ok: true, plan: { kind: "replay" } });
    // Another note is a new request (changes_requested is a valid source), not a replay.
    const other = await planProposalReview(PROPOSAL_ID, { action: "request_changes", rev: null, adminNotes: "Otra nota" }, "peek");
    expect(other).toMatchObject({ ok: true, plan: { kind: "transition" } });
    expect(transactions).toHaveLength(before);
  });
});
