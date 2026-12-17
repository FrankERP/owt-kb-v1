// AD1 D7: the account self-deletion's orchestrator, with fake reads, a recording transaction and fake owners.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: {}, writeClient: {} }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: {} }));
vi.mock("@/app/utils/memberCommit", () => ({ deleteMember: vi.fn() }));
vi.mock("@/app/utils/adminChatServer", () => ({ deleteMemberChatUsage: vi.fn() }));
vi.mock("@/app/utils/appPushDeviceCommit", () => ({ forgetMemberDevices: vi.fn() }));
vi.mock("@/app/utils/calendarFeedCommit", () => ({ deleteOwnFeed: vi.fn() }));
vi.mock("@/app/utils/fairnessMonthWriteRequest", () => ({ scrubFairnessName: vi.fn(), countFairnessMonthsListing: vi.fn() }));
vi.mock("@/app/utils/loginEventCommit", () => ({ deleteMemberLoginEvents: vi.fn() }));
vi.mock("@/app/utils/memberActivityCommit", () => ({ deleteMemberActivity: vi.fn() }));
vi.mock("@/app/utils/memberNoticeCommit", () => ({ deleteMemberNoticeState: vi.fn() }));
vi.mock("@/app/utils/memberPasswordCommit", () => ({ deletePasswordAttempts: vi.fn() }));
vi.mock("@/app/utils/memberAccess", () => ({ forgetMemberAccess: vi.fn() }));
vi.mock("@/app/utils/revalidate", () => ({ revalidateServiceViews: vi.fn() }));

import {
  ACCESS_TTL_WAIT_MS,
  ACCOUNT_DELETION_ACTOR,
  deleteOwnAccount,
  finishAccountDeletion,
  SWEEP_HARD_DELETE_AGE_MS,
  sweepDeletedAccounts,
  type SelfDeleteDeps,
} from "@/app/utils/memberSelfDeleteCommit";
import { ACCOUNT_DELETED_NAME } from "@/app/utils/memberPrivateWrite";
import type { MemberLocation, ProfileForDeletion } from "@/app/utils/memberPrivateWrite";

const ID = "m1";
const NOW = new Date("2026-12-17T12:00:00.000Z");

type Op =
  | { kind: "patch"; id: string; ifRev?: string; set?: Record<string, unknown>; unset?: string[] }
  | { kind: "delete"; id: string };

/** A transaction that records its operations and commits through `commitImpl`. */
function makeTx(log: Op[][], commitImpl: () => Promise<unknown>) {
  const ops: Op[] = [];
  const tx = {
    patch(id: string, fn: (p: unknown) => unknown) {
      const op: Op = { kind: "patch", id };
      const p = {
        ifRevisionId(rev: string) {
          op.ifRev = rev;
          return p;
        },
        set(v: Record<string, unknown>) {
          op.set = v;
          return p;
        },
        unset(v: string[]) {
          op.unset = v;
          return p;
        },
      };
      fn(p);
      ops.push(op);
      return tx;
    },
    delete(id: string) {
      ops.push({ kind: "delete", id });
      return tx;
    },
    async commit() {
      await commitImpl();
      log.push(ops);
      return {};
    },
  };
  return tx;
}

const conflict = () => Object.assign(new Error("conflict"), { statusCode: 409, details: { type: "mutationError", items: [{ error: { type: "documentRevisionIDDoesNotMatchError" } }] } });

const loc: MemberLocation = { memberId: ID, moved: true, docId: `memberPrivate.${ID}` } as MemberLocation;

function profile(over: Partial<ProfileForDeletion> = {}): ProfileForDeletion {
  return {
    docId: `memberPrivate.${ID}`,
    rev: "prof-rev-1",
    role: "member",
    memberName: "Anel",
    alias: "Anita",
    storedKeys: ["_id", "_type", "_rev", "memberId", "member_name", "email", "passwordHash", "ministries", "legacyNote"],
    accountDeletedAt: null,
    dirty: false,
    photoExists: false,
    stubSealed: true,
    ...over,
  };
}

const rulesNaming = (rev = "rules-rev-1") => ({
  _id: "solverConfig.rules",
  _rev: rev,
  personTokens: "id",
  sundayLeads: [ID, "m2"],
  saturdayLeads: ["m2"],
  support: [],
  restrictions: [{ _key: "r1", person: ID }, { _key: "r2", person: "m2" }],
  conflicts: [],
  presence: [],
});

const rulesClean = () => ({ ...rulesNaming(), sundayLeads: ["m2"], restrictions: [{ _key: "r2", person: "m2" }] });

interface Harness {
  deps: SelfDeleteDeps;
  committed: Op[][];
  calls: string[];
  commitQueue: Array<() => Promise<unknown>>;
  rulesPatches: Array<{ id: string; rev: string; set: Record<string, unknown> }>;
}

function harness(over: Partial<SelfDeleteDeps> = {}): Harness {
  const committed: Op[][] = [];
  const calls: string[] = [];
  const commitQueue: Array<() => Promise<unknown>> = [];
  const rulesPatches: Harness["rulesPatches"] = [];
  const owner = (name: string) => async (id: string) => {
    calls.push(`${name}:${id}`);
    return 0;
  };
  const deps: SelfDeleteDeps = {
    locate: async () => loc,
    readProfile: async () => profile(),
    readRules: async () => rulesNaming(),
    transaction: () => makeTx(committed, () => (commitQueue.shift() ?? (async () => ({})))()) as never,
    patchRules: async (id, rev, set) => {
      rulesPatches.push({ id, rev, set });
      calls.push("patchRules");
    },
    forgetAccess: (id) => calls.push(`forgetAccess:${id}`),
    erasures: ["fairness", "chatUsage", "loginEvents", "feed", "passwordAttempts", "activity", "devices", "noticeState", "backups"].map(
      (n) => [n, owner(n)] as const,
    ),
    resweep: ["activity", "devices", "noticeState", "feed", "passwordAttempts"].map((n) => [n, owner(`re_${n}`)] as const),
    countFairness: async (id) => {
      calls.push(`count:${id}`);
      return 0;
    },
    deleteMember: async (id) => {
      calls.push(`deleteMember:${id}`);
      return { status: 200 };
    },
    deleteBackups: owner("backups"),
    listRecent: async () => [],
    listLeftovers: async () => [],
    revalidate: () => calls.push("revalidate"),
    sleep: async (ms) => {
      calls.push(`sleep:${ms}`);
    },
    now: () => NOW,
    ...over,
  };
  return { deps, committed, calls, commitQueue, rulesPatches };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("deleteOwnAccount (steps A and B)", () => {
  it("refuses a super-admin before any write", async () => {
    const h = harness({ readProfile: async () => profile({ role: "super-admin" }) });
    const out = await deleteOwnAccount(ID, h.deps);
    expect(out.status).toBe(403);
    expect(out.body).toMatchObject({ code: "super_admin" });
    expect(h.committed).toEqual([]);
    expect(h.calls).toEqual([]);
  });

  it("answers 503 with nothing written for a member that is not moved, or not found", async () => {
    for (const located of [null, { ...loc, moved: false }]) {
      const h = harness({ locate: async () => located as MemberLocation | null });
      const out = await deleteOwnAccount(ID, h.deps);
      expect(out.status).toBe(503);
      expect(h.committed).toEqual([]);
    }
  });

  it("answers 503 with nothing written when a read fails", async () => {
    const h = harness({ readRules: async () => Promise.reject(new Error("down")) });
    expect((await deleteOwnAccount(ID, h.deps)).status).toBe(503);
    expect(h.committed).toEqual([]);
  });

  it("commits ONE transaction: the rules patch, the profile patch pinned to its revision, the photo delete; no owner runs", async () => {
    const h = harness();
    const out = await deleteOwnAccount(ID, h.deps);
    expect(out.status).toBe(200);
    expect(h.committed).toHaveLength(1);
    const [rules, prof, photo] = h.committed[0]!;
    expect(rules).toMatchObject({ kind: "patch", id: "solverConfig.rules", ifRev: "rules-rev-1" });
    expect((rules as { set: Record<string, unknown> }).set).toEqual({
      sundayLeads: ["m2"],
      restrictions: [{ _key: "r2", person: "m2" }],
      updatedAt: NOW.toISOString(),
      updatedBy: ACCOUNT_DELETION_ACTOR,
    });
    expect(prof).toMatchObject({ kind: "patch", id: `memberPrivate.${ID}`, ifRev: "prof-rev-1" });
    const set = (prof as { set: Record<string, unknown> }).set;
    expect(set).toMatchObject({ member_name: ACCOUNT_DELETED_NAME, disabled: true, accountDeletedAt: NOW.toISOString(), memberType: [], role: "member" });
    const unset = (prof as { unset: string[] }).unset;
    expect(unset).toEqual(expect.arrayContaining(["email", "passwordHash", "alias", "legacyNote"]));
    expect(unset).not.toContain("ministries");
    expect(unset).not.toContain("memberId");
    expect(photo).toEqual({ kind: "delete", id: `memberPhoto.${ID}` });
    // The stub is never written.
    expect(h.committed.flat().some((op) => op.id === ID)).toBe(false);
    // No erasure before (or in) the commit; only the access cache is forgotten after it.
    expect(h.calls).toEqual([`forgetAccess:${ID}`]);
    expect(out.status === 200 && out.match).toEqual({ memberId: ID, member_name: "Anel", alias: "Anita", committedAt: NOW.getTime() });
  });

  it("answers 503 with nothing written while the public stub is not sealed (a migration window)", async () => {
    const h = harness({ readProfile: async () => profile({ stubSealed: false }) });
    expect((await deleteOwnAccount(ID, h.deps)).status).toBe(503);
    expect(h.committed).toEqual([]);
    expect(h.calls).toEqual([]);
  });

  it("leaves the rules out of the transaction when no rule names the person", async () => {
    const h = harness({ readRules: async () => rulesClean() });
    expect((await deleteOwnAccount(ID, h.deps)).status).toBe(200);
    expect(h.committed[0]!.map((op) => op.id)).toEqual([`memberPrivate.${ID}`, `memberPhoto.${ID}`]);
  });

  it("re-reads and retries once on a conflict, re-checking the role", async () => {
    let reads = 0;
    const h = harness({
      readProfile: async () => {
        reads++;
        return profile({ rev: `prof-rev-${reads}` });
      },
    });
    h.commitQueue.push(async () => Promise.reject(conflict()));
    const out = await deleteOwnAccount(ID, h.deps);
    expect(out.status).toBe(200);
    expect(reads).toBe(2);
    expect(h.committed).toHaveLength(1);
    expect(h.committed[0]![1]).toMatchObject({ ifRev: "prof-rev-2" });
  });

  it("answers 409 changed after a second conflict, with nothing written", async () => {
    const h = harness();
    h.commitQueue.push(async () => Promise.reject(conflict()), async () => Promise.reject(conflict()));
    const out = await deleteOwnAccount(ID, h.deps);
    expect(out).toMatchObject({ status: 409, body: { code: "changed" } });
    expect(h.committed).toEqual([]);
    expect(h.calls).toEqual([]);
  });

  it("answers 503 on a non-conflict commit failure, with nothing written and no retry", async () => {
    let reads = 0;
    const h = harness({ readProfile: async () => (reads++, profile()) });
    h.commitQueue.push(async () => Promise.reject(Object.assign(new Error("boom"), { statusCode: 500 })));
    const out = await deleteOwnAccount(ID, h.deps);
    expect(out).toMatchObject({ status: 503, body: { code: "unavailable" } });
    expect(reads).toBe(1);
    expect(h.committed).toEqual([]);
  });

  it("re-applying to a placeholder keeps its first accountDeletedAt", async () => {
    const h = harness({ readProfile: async () => profile({ accountDeletedAt: "2026-12-10T00:00:00.000Z" }) });
    await deleteOwnAccount(ID, h.deps);
    expect((h.committed[0]!.find((op) => op.id === `memberPrivate.${ID}`) as { set: Record<string, unknown> }).set.accountDeletedAt).toBe(
      "2026-12-10T00:00:00.000Z",
    );
  });
});

describe("finishAccountDeletion (step C)", () => {
  const match = { memberId: ID, member_name: "Anel", alias: "Anita" };

  it("re-checks the rules, erases in order, waits, sweeps again, hard-deletes when nothing lists the person, revalidates", async () => {
    const h = harness();
    await finishAccountDeletion(match, h.deps);
    expect(h.calls).toEqual([
      "patchRules",
      `fairness:${ID}`,
      `chatUsage:${ID}`,
      `loginEvents:${ID}`,
      `feed:${ID}`,
      `passwordAttempts:${ID}`,
      `activity:${ID}`,
      `devices:${ID}`,
      `noticeState:${ID}`,
      `backups:${ID}`,
      `sleep:${ACCESS_TTL_WAIT_MS}`,
      `re_activity:${ID}`,
      `re_devices:${ID}`,
      `re_noticeState:${ID}`,
      `re_feed:${ID}`,
      `re_passwordAttempts:${ID}`,
      `count:${ID}`,
      `deleteMember:${ID}`,
      "revalidate",
    ]);
    expect(h.rulesPatches[0]).toMatchObject({ id: "solverConfig.rules", rev: "rules-rev-1" });
  });

  it("waits only what is left of the access cache's TTL since the commit", async () => {
    const h = harness();
    await finishAccountDeletion({ ...match, committedAt: NOW.getTime() - 12_000 }, h.deps);
    expect(h.calls).toContain(`sleep:${ACCESS_TTL_WAIT_MS - 12_000}`);
    const late = harness();
    await finishAccountDeletion({ ...match, committedAt: NOW.getTime() - 40_000 }, late.deps);
    expect(late.calls).toContain("sleep:0");
  });

  it("logs a hard delete that happened even when the pool cleanup after it failed", async () => {
    const warn = vi.mocked(console.warn);
    warn.mockClear();
    const h = harness({ deleteMember: async () => ({ status: 409, body: { error: "member_deleted_pool_cleanup_failed", deleted: true } }) });
    await finishAccountDeletion(match, h.deps);
    expect(warn.mock.calls.some(([line]) => String(line).includes("account_deletion_hard_deleted"))).toBe(true);
  });

  it("C.0 writes nothing when no rule names the person", async () => {
    const h = harness({ readRules: async () => rulesClean() });
    await finishAccountDeletion(match, h.deps);
    expect(h.rulesPatches).toEqual([]);
  });

  it("a failed step is isolated, the rest still run, and the hard delete is skipped (P5)", async () => {
    const h = harness();
    h.deps.erasures = h.deps.erasures.map(([n, f]) =>
      n === "loginEvents" ? ([n, async () => Promise.reject(new Error("x"))] as const) : ([n, f] as const),
    );
    await expect(finishAccountDeletion(match, h.deps)).resolves.toBeUndefined();
    expect(h.calls).toContain(`backups:${ID}`);
    expect(h.calls).toContain(`re_activity:${ID}`);
    expect(h.calls.some((c) => c.startsWith("count:") || c.startsWith("deleteMember:"))).toBe(false);
    expect(h.calls.at(-1)).toBe("revalidate");
  });

  it("keeps the placeholder when a fairness record lists the person, or the count fails", async () => {
    for (const countFairness of [async () => 2, async () => Promise.reject(new Error("down"))]) {
      const h = harness({ countFairness });
      await finishAccountDeletion(match, h.deps);
      expect(h.calls.some((c) => c.startsWith("deleteMember:"))).toBe(false);
    }
  });

  it("a referenced member's 409 and a throwing hard delete are both silent", async () => {
    for (const deleteMember of [async () => ({ status: 409 }), async () => Promise.reject(new Error("x"))]) {
      const h = harness({ deleteMember });
      await expect(finishAccountDeletion(match, h.deps)).resolves.toBeUndefined();
      expect(h.calls.at(-1)).toBe("revalidate");
    }
  });
});

describe("sweepDeletedAccounts (the daily sweep)", () => {
  it("does nothing when there is no recent deletion and no leftover", async () => {
    const h = harness();
    const out = await sweepDeletedAccounts({ deadlineAt: Date.now() + 60_000 }, h.deps);
    expect(out).toEqual({ looked: 0, reapplied: 0, leftovers: 0, stopped: false });
    expect(h.calls).toEqual([]);
    expect(h.committed).toEqual([]);
  });

  it("looks back seven days and runs the rules cleanup and the erasures for each id", async () => {
    let since = "";
    const h = harness({
      listRecent: async (s) => ((since = s), [ID]),
      readProfile: async () => profile({ accountDeletedAt: "2026-12-16T00:00:00.000Z" }),
    });
    const out = await sweepDeletedAccounts({ deadlineAt: Date.now() + 60_000 }, h.deps);
    expect(since).toBe("2026-12-10T12:00:00.000Z");
    expect(out.looked).toBe(1);
    expect(h.calls[0]).toBe("patchRules");
    expect(h.calls).toContain(`backups:${ID}`);
    // A clean placeholder is not rewritten.
    expect(h.committed).toEqual([]);
    expect(out.reapplied).toBe(0);
  });

  it("re-applies the profile patch when the placeholder is dirty, keeping its first accountDeletedAt", async () => {
    const h = harness({
      listRecent: async () => [ID],
      readRules: async () => rulesClean(),
      readProfile: async () => profile({ accountDeletedAt: "2026-12-16T00:00:00.000Z", dirty: true, photoExists: true }),
    });
    const out = await sweepDeletedAccounts({ deadlineAt: Date.now() + 60_000 }, h.deps);
    expect(out.reapplied).toBe(1);
    expect(h.committed).toHaveLength(1);
    const prof = h.committed[0]!.find((op) => op.kind === "patch") as { ifRev: string; set: Record<string, unknown> };
    expect(prof.ifRev).toBe("prof-rev-1");
    expect(prof.set.accountDeletedAt).toBe("2026-12-16T00:00:00.000Z");
    expect(h.committed[0]).toContainEqual({ kind: "delete", id: `memberPhoto.${ID}` });
  });

  it("a conflict on the re-apply leaves it for the next day", async () => {
    const h = harness({
      listRecent: async () => [ID],
      readProfile: async () => profile({ accountDeletedAt: "2026-12-16T00:00:00.000Z", dirty: true }),
    });
    h.commitQueue.push(async () => Promise.reject(conflict()));
    const out = await sweepDeletedAccounts({ deadlineAt: Date.now() + 60_000 }, h.deps);
    expect(out.reapplied).toBe(0);
  });

  it("deletes the backups and the photo of an older deleted account (P6)", async () => {
    const h = harness({
      listLeftovers: async () => ["m9"],
      locate: async (id) => ({ ...loc, memberId: id, docId: `memberPrivate.${id}` }) as MemberLocation,
      readProfile: async () => profile({ docId: "memberPrivate.m9", accountDeletedAt: "2026-01-01T00:00:00.000Z", dirty: true, photoExists: true }),
    });
    const out = await sweepDeletedAccounts({ deadlineAt: Date.now() + 60_000 }, h.deps);
    expect(out.leftovers).toBe(1);
    expect(h.calls).toEqual(["backups:m9"]);
    expect(h.committed[0]).toContainEqual({ kind: "delete", id: "memberPhoto.m9" });
  });

  it("still sweeps the recent deletions when the leftovers listing fails", async () => {
    const h = harness({ listRecent: async () => [ID], listLeftovers: async () => Promise.reject(new Error("down")) });
    const out = await sweepDeletedAccounts({ deadlineAt: Date.now() + 60_000 }, h.deps);
    expect(out.looked).toBe(1);
    expect(h.calls).toContain(`fairness:${ID}`);
  });

  it("handles the leftovers before the recent deletions, so a long recent list cannot starve them", async () => {
    const h = harness({
      listRecent: async () => [ID],
      listLeftovers: async () => ["m9"],
      locate: async (id) => ({ ...loc, memberId: id, docId: `memberPrivate.${id}` }) as MemberLocation,
    });
    await sweepDeletedAccounts({ deadlineAt: Date.now() + 60_000 }, h.deps);
    expect(h.calls.indexOf("backups:m9")).toBeLessThan(h.calls.indexOf(`fairness:${ID}`));
  });

  it("tries the hard delete a day after the deletion once every erasure succeeded, never sooner", async () => {
    const dayOld = new Date(NOW.getTime() - SWEEP_HARD_DELETE_AGE_MS).toISOString();
    const h = harness({ listRecent: async () => [ID], readProfile: async () => profile({ accountDeletedAt: dayOld }) });
    await sweepDeletedAccounts({ deadlineAt: Date.now() + 60_000 }, h.deps);
    expect(h.calls).toContain(`deleteMember:${ID}`);

    const fresh = harness({ listRecent: async () => [ID], readProfile: async () => profile({ accountDeletedAt: NOW.toISOString() }) });
    await sweepDeletedAccounts({ deadlineAt: Date.now() + 60_000 }, fresh.deps);
    expect(fresh.calls).not.toContain(`deleteMember:${ID}`);

    const failing = harness({
      listRecent: async () => [ID],
      readProfile: async () => profile({ accountDeletedAt: dayOld }),
      erasures: [["loginEvents", async () => Promise.reject(new Error("down"))]],
    });
    await sweepDeletedAccounts({ deadlineAt: Date.now() + 60_000 }, failing.deps);
    expect(failing.calls).not.toContain(`deleteMember:${ID}`);
  });

  it("stops at its deadline", async () => {
    const h = harness({ listRecent: async () => [ID, "m2"] });
    const out = await sweepDeletedAccounts({ deadlineAt: Date.now() - 1 }, h.deps);
    expect(out).toMatchObject({ looked: 0, stopped: true });
    expect(h.calls).toEqual([]);
  });
});
