import "server-only";

// AD1: a member deletes their own account from the app (spec 2026-12-15-account-deletion-design.md, D3).
//
// The only module that DECIDES an account deletion. It writes no member field and no private record
// itself: the placeholder patch, the photo delete and the backup delete belong to `memberPrivateWrite.ts`
// (the one writer of member data, ADR-0095), and each private record is erased by a function of the
// module that already owns it, so every single-writer guard keeps its meaning.
//
// WHY this order: NOTHING is erased while the account is still live. Erasing first would let anyone with
// a recent session reset the password limiter, the admin chat's spend cap and the sign-in audit as often
// as they like (make step B fail on purpose, never finish). So step A only reads, step B is one
// transaction that both detaches the person from the rules and kills the account, and the erasures run
// after it (step C, in the route's `after()`), redone by the daily sweep when one fails.
//
// Callers: `deleteOwnAccount` and `finishAccountDeletion` only from `POST /api/app/v1/me/delete-account`;
// `sweepDeletedAccounts` only from the daily cron (`serviceCommitCallers.test.ts`).

import { createHash } from "node:crypto";

import { revalidatePath } from "next/cache";

import { operationalClient } from "@/sanity/lib/operationalClient";
import { serverClient, writeClient } from "@/sanity/lib/serverClient";
import { deleteMemberChatUsage } from "./adminChatServer";
import { forgetMemberDevices } from "./appPushDeviceCommit";
import { deleteOwnFeed } from "./calendarFeedCommit";
import { countFairnessMonthsListing, scrubFairnessName } from "./fairnessMonthWriteRequest";
import { deleteMemberLoginEvents } from "./loginEventCommit";
import { forgetMemberAccess } from "./memberAccess";
import { deleteMemberActivity } from "./memberActivityCommit";
import { deleteMember } from "./memberCommit";
import { memberRuleCleanupPatch, type RulePersonMatch, type StoredRulesForCleanup } from "./memberDelete";
import { deleteMemberNoticeState } from "./memberNoticeCommit";
import { deletePasswordAttempts } from "./memberPasswordCommit";
import {
  addAccountDeletion,
  deleteMemberBackups,
  listAccountDeletionLeftovers,
  listRecentAccountDeletions,
  locateMember,
  readProfileForDeletion,
  type MemberLocation,
  type ProfileForDeletion,
} from "./memberPrivateWrite";
import { revalidateServiceViews } from "./revalidate";
import { sanityConflictKind } from "./roleWriteRequest";
import { solverConfigDocId, solverConfigPickGroq } from "./solverConfigWriteRequest";

/** The stamp the rules patch leaves in `updatedBy` (no person: the person is gone). */
export const ACCOUNT_DELETION_ACTOR = "account-deletion";

/** C.3: past the access cache's 30 s TTL on every instance (`memberAccess.ts`). */
export const ACCESS_TTL_WAIT_MS = 31_000;

/** The sweep looks only this far back: no session outlives it (D3, the daily sweep). */
export const SWEEP_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export const DELETE_ACCOUNT_TEXT = {
  superAdmin: "Una cuenta de super-admin no se borra desde la app. Pide a otro super-admin que te quite ese rol primero.",
  changed: "Tu cuenta cambió mientras la borrábamos. Intenta de nuevo.",
  unavailable: "No pudimos borrar tu cuenta en este momento. Intenta de nuevo en unos minutos.",
} as const;

/** Who was deleted, for step C, and when step B committed (the access cache's wait counts from it). */
export type DeletionMatch = RulePersonMatch & { committedAt?: number };

/** A sweep tries the hard delete only for an account deleted at least this long ago (step C had its chance). */
export const SWEEP_HARD_DELETE_AGE_MS = 24 * 60 * 60 * 1000;

export type DeleteAccountOutcome =
  | { status: 200; body: { ok: true }; match: DeletionMatch }
  | { status: 403; body: { error: string; code: "super_admin" } }
  | { status: 409; body: { error: string; code: "changed" } }
  | { status: 503; body: { error: string; code: "unavailable" } };

const RULES_QUERY = solverConfigPickGroq(
  "{ _id, _rev, personTokens, sundayLeads, saturdayLeads, support, restrictions, conflicts, presence, instrumentRules }",
);

type StoredRules = StoredRulesForCleanup & { _id?: string; _rev?: string };

type Owner = (memberId: string) => Promise<unknown>;

/** Everything the orchestrator touches, injectable for the tests. The defaults are the real modules. */
export interface SelfDeleteDeps {
  locate: (memberId: string) => Promise<MemberLocation | null>;
  readProfile: (loc: MemberLocation) => Promise<ProfileForDeletion | null>;
  readRules: () => Promise<StoredRules | null>;
  transaction: () => ReturnType<typeof writeClient.transaction>;
  patchRules: (id: string, rev: string, set: Record<string, unknown>) => Promise<unknown>;
  forgetAccess: (memberId: string) => void;
  /** C.1, in this order. Each throws on failure (`deleteMemberActivity`'s `false` is turned into a throw). */
  erasures: ReadonlyArray<readonly [string, Owner]>;
  /** C.3, after the wait: what a request in flight or a door trusting its cache can re-create. */
  resweep: ReadonlyArray<readonly [string, Owner]>;
  countFairness: (memberId: string) => Promise<number>;
  deleteMember: (memberId: string) => Promise<{ status: number; body?: Record<string, unknown> }>;
  deleteBackups: Owner;
  listRecent: (since: string) => Promise<string[]>;
  listLeftovers: () => Promise<string[]>;
  revalidate: () => void;
  sleep: (ms: number) => Promise<void>;
  now: () => Date;
}

async function activityOrThrow(memberId: string): Promise<void> {
  if (!(await deleteMemberActivity(memberId))) throw new Error("activity delete failed");
}

export function defaultSelfDeleteDeps(): SelfDeleteDeps {
  const fairness = { clients: { read: operationalClient, write: writeClient } };
  const owners = {
    fairness: (id: string) => scrubFairnessName(id, fairness),
    chatUsage: (id: string) => deleteMemberChatUsage(id),
    loginEvents: (id: string) => deleteMemberLoginEvents(id),
    feed: (id: string) => deleteOwnFeed(id),
    passwordAttempts: (id: string) => deletePasswordAttempts(id),
    activity: activityOrThrow,
    devices: (id: string) => forgetMemberDevices(id),
    noticeState: (id: string) => deleteMemberNoticeState(id),
    backups: (id: string) => deleteMemberBackups(id),
  };
  return {
    locate: (id) => locateMember(id),
    readProfile: (loc) => readProfileForDeletion(loc),
    readRules: () => serverClient.fetch<StoredRules | null>(RULES_QUERY, {}),
    transaction: () => writeClient.transaction(),
    patchRules: (id, rev, set) => writeClient.patch(id).ifRevisionId(rev).set(set).commit(),
    forgetAccess: forgetMemberAccess,
    erasures: [
      ["fairness", owners.fairness],
      ["chatUsage", owners.chatUsage],
      ["loginEvents", owners.loginEvents],
      ["feed", owners.feed],
      ["passwordAttempts", owners.passwordAttempts],
      ["activity", owners.activity],
      ["devices", owners.devices],
      ["noticeState", owners.noticeState],
      ["backups", owners.backups],
    ],
    resweep: [
      // A stale cached access on another instance can still write these for up to 30 s after C.1.
      ["chatUsage", owners.chatUsage],
      ["activity", owners.activity],
      ["devices", owners.devices],
      ["noticeState", owners.noticeState],
      ["feed", owners.feed],
      ["passwordAttempts", owners.passwordAttempts],
    ],
    countFairness: (id) => countFairnessMonthsListing(id, { clients: { read: operationalClient } }),
    deleteMember: (id) => deleteMember(id),
    deleteBackups: owners.backups,
    listRecent: (since) => listRecentAccountDeletions(since),
    listLeftovers: () => listAccountDeletionLeftovers(),
    revalidate: () => {
      revalidateServiceViews();
      revalidatePath("/me");
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => new Date(),
  };
}

/** Logs name a person only by a short hash of the id, never a name or email. */
function tag(memberId: string): string {
  return createHash("sha256").update(memberId).digest("hex").slice(0, 10);
}

function log(event: string, memberId: string, extra: Record<string, unknown> = {}): void {
  console.warn(JSON.stringify({ event: `account_deletion_${event}`, member: tag(memberId), ...extra }));
}

function rulesPatchFor(rules: StoredRules | null, match: RulePersonMatch, now: Date) {
  if (!rules || typeof rules._rev !== "string") return null;
  const cleanup = memberRuleCleanupPatch(rules, match);
  if (!cleanup) return null;
  return {
    id: solverConfigDocId(rules),
    rev: rules._rev,
    set: { ...cleanup, updatedAt: now.toISOString(), updatedBy: ACCOUNT_DELETION_ACTOR } as Record<string, unknown>,
  };
}

const unavailable = (): DeleteAccountOutcome => ({
  status: 503,
  body: { error: DELETE_ACCOUNT_TEXT.unavailable, code: "unavailable" },
});

/**
 * Steps A and B (D3): read, then ONE transaction that detaches the person from the rules (only when a
 * rule names them), turns the profile into the placeholder and deletes the photo. Nothing is erased
 * here. On 200 the caller runs `finishAccountDeletion` (step C) after the response, with `match`.
 */
export async function deleteOwnAccount(
  memberId: string,
  deps: SelfDeleteDeps = defaultSelfDeleteDeps(),
): Promise<DeleteAccountOutcome> {
  for (let attempt = 0; attempt < 2; attempt++) {
    // Step A: pinned reads. Any read failure answers 503 with nothing written.
    let loc: MemberLocation | null;
    let profile: ProfileForDeletion | null;
    let rules: StoredRules | null;
    try {
      loc = await deps.locate(memberId);
      // Not found cannot happen from a live session; a member not moved is refused (D2): fail closed.
      if (!loc || !loc.moved) return unavailable();
      profile = await deps.readProfile(loc);
      if (!profile || profile.rev === "") return unavailable();
      if (profile.role === "super-admin") {
        return { status: 403, body: { error: DELETE_ACCOUNT_TEXT.superAdmin, code: "super_admin" } };
      }
      // A migration window (stub copied, not sealed): the stub still shows the real fields and step C would
      // delete the backup `seal` needs. Nothing is written; the person tries again once it is sealed.
      if (!profile.stubSealed) {
        log("unsealed", memberId);
        return unavailable();
      }
      rules = await deps.readRules();
    } catch {
      log("read_failed", memberId);
      return unavailable();
    }

    const now = deps.now();
    const match: RulePersonMatch = { memberId, member_name: profile.memberName, alias: profile.alias };
    // A placeholder already deleted keeps its first `accountDeletedAt` (the route answers the same 200).
    const deletedAt = profile.accountDeletedAt ?? now.toISOString();

    // Step B: one transaction. The rules patch MUST land with the profile patch: the profile patch empties
    // `memberType`, and from then on a rule naming the person refuses every Auto with `no_tipo` (E12).
    try {
      let tx = deps.transaction();
      const rulesPatch = rulesPatchFor(rules, match, now);
      if (rulesPatch) {
        tx = tx.patch(rulesPatch.id, (p) => p.ifRevisionId(rulesPatch.rev).set(rulesPatch.set));
      }
      tx = addAccountDeletion(tx, loc, profile.rev, deletedAt, profile.storedKeys);
      await tx.commit();
    } catch (err) {
      if (sanityConflictKind(err)) {
        // The person's own `lastSeen` ping is the likely cause: re-read once (role re-checked), then give up.
        if (attempt === 0) continue;
        log("conflict", memberId);
        return { status: 409, body: { error: DELETE_ACCOUNT_TEXT.changed, code: "changed" } };
      }
      log("commit_failed", memberId);
      return unavailable();
    }

    // The route's own `requireAppSession` just cached the person as active on this instance.
    deps.forgetAccess(memberId);
    log("committed", memberId);
    return { status: 200, body: { ok: true }, match: { ...match, committedAt: deps.now().getTime() } };
  }
  return { status: 409, body: { error: DELETE_ACCOUNT_TEXT.changed, code: "changed" } };
}

/** C.0 (and the sweep): re-run the rules cleanup alone, on a fresh read, under its own revision. */
async function recheckRules(match: RulePersonMatch, deps: SelfDeleteDeps): Promise<void> {
  const patch = rulesPatchFor(await deps.readRules(), match, deps.now());
  if (patch) await deps.patchRules(patch.id, patch.rev, patch.set);
}

/** Run each step isolated; a failure is logged (hash only) and the rest still run. True when all succeeded. */
async function runIsolated(
  memberId: string,
  steps: ReadonlyArray<readonly [string, () => Promise<unknown>]>,
): Promise<boolean> {
  let allOk = true;
  for (const [name, step] of steps) {
    try {
      await step();
    } catch {
      allOk = false;
      log("step_failed", memberId, { step: name });
    }
  }
  return allOk;
}

/**
 * Step C (D3), after the response: never throws. C.0 rules re-check; C.1 erasures; C.3 the second sweep
 * after the access cache's TTL; C.4 the hard delete, only when every C.1 and C.3 step succeeded (P5) and
 * no fairness record lists the person; C.5 revalidation. What fails is redone by the daily sweep.
 */
export async function finishAccountDeletion(
  match: DeletionMatch,
  deps: SelfDeleteDeps = defaultSelfDeleteDeps(),
): Promise<void> {
  const id = match.memberId;
  try {
    const erased = await runIsolated(id, [
      ["rules", () => recheckRules(match, deps)],
      ...deps.erasures.map(([name, owner]) => [name, () => owner(id)] as const),
    ]);
    // The wait counts from the commit, not from the end of C.1: the function shares the request's 60 s.
    const waited = match.committedAt === undefined ? 0 : deps.now().getTime() - match.committedAt;
    await deps.sleep(Math.max(0, ACCESS_TTL_WAIT_MS - waited));
    const resweeped = await runIsolated(
      id,
      deps.resweep.map(([name, owner]) => [`resweep_${name}`, () => owner(id)] as const),
    );

    if (erased && resweeped) await tryHardDelete(id, deps);
  } catch {
    log("finish_failed", id);
  }
  try {
    deps.revalidate();
  } catch {
    log("revalidate_failed", id);
  }
}

/**
 * C.4: the hard delete, only when no fairness record lists the person (a weak reference: deleting would
 * seat a missing id in that month's Auto; kept, the placeholder shows «Exmiembro»). Never throws.
 */
async function tryHardDelete(id: string, deps: SelfDeleteDeps): Promise<void> {
  let listed: number | null = null;
  try {
    listed = await deps.countFairness(id);
  } catch {
    log("count_failed", id);
  }
  if (listed !== 0) return;
  try {
    const res = await deps.deleteMember(id);
    // 409 `member_has_references` is the expected outcome for anyone who has served: silent. A 409 with
    // `deleted: true` is a delete that happened with a pool cleanup that did not.
    if (res.status === 200 || res.body?.deleted === true) log("hard_deleted", id, { status: res.status });
  } catch {
    log("hard_delete_failed", id);
  }
}

export interface SweepResult {
  looked: number;
  reapplied: number;
  leftovers: number;
  stopped: boolean;
}

/**
 * The daily sweep (D3, P6), called by the daily cron before the notice prune. For each placeholder of
 * the last 7 days: the rules cleanup, the C.1 erasures, and the profile patch re-applied when a field
 * came back or the photo exists, and (a day after the deletion, once every erasure succeeded) the hard delete
 * step C could not reach. Any deleted account of any age that still has a photo or a backup goes first.
 * Stops at `deadlineAt`. Throws only when the recent listing fails (the cron catches it).
 */
export async function sweepDeletedAccounts(
  opts: { deadlineAt: number },
  deps: SelfDeleteDeps = defaultSelfDeleteDeps(),
): Promise<SweepResult> {
  const result: SweepResult = { looked: 0, reapplied: 0, leftovers: 0, stopped: false };
  const since = new Date(deps.now().getTime() - SWEEP_WINDOW_MS).toISOString();
  const recent = await deps.listRecent(since);
  let leftovers: string[] = [];
  try {
    leftovers = (await deps.listLeftovers()).filter((id) => !recent.includes(id));
  } catch {
    // The recent deletions still get their sweep today.
    console.warn(JSON.stringify({ event: "account_deletion_leftovers_list_failed" }));
  }
  const late = () => Date.now() >= opts.deadlineAt;

  // Leftovers first: they are rare, and a long recent list must not starve them (P6).
  for (const id of leftovers) {
    if (late()) {
      result.stopped = true;
      return result;
    }
    result.leftovers++;
    // Backups hold the name, email and password hash: they must not outlive seven failed sweeps.
    log("leftover", id);
    await runIsolated(id, [["backups", () => deps.deleteBackups(id)]]);
    await reapplyIfDirty(id, deps);
  }

  for (const id of recent) {
    if (late()) {
      result.stopped = true;
      return result;
    }
    result.looked++;
    // The names are gone from the placeholder; production rules name people by id (E5), so the id is
    // enough. A names-mode document is cleaned only at commit time and in C.0 (ADR-0092 addendum).
    const match: RulePersonMatch = { memberId: id, member_name: null, alias: null };
    const erased = await runIsolated(id, [
      ["rules", () => recheckRules(match, deps)],
      ...deps.erasures.map(([name, owner]) => [name, () => owner(id)] as const),
    ]);
    const state = await reapplyIfDirty(id, deps);
    if (state.reapplied) result.reapplied++;
    // Step C's own hard delete can be cut short (60 s) or skipped by one failed step (P5); a day later,
    // with every erasure done again, the sweep tries it once a day.
    const age = state.deletedAt ? deps.now().getTime() - Date.parse(state.deletedAt) : NaN;
    if (erased && !state.reapplied && age >= SWEEP_HARD_DELETE_AGE_MS) await tryHardDelete(id, deps);
  }
  return result;
}

/**
 * Re-apply the placeholder patch (and the photo delete) when the profile is not clean; a conflict waits a
 * day. Also answers when the account was deleted, for the sweep's hard delete.
 */
async function reapplyIfDirty(
  memberId: string,
  deps: SelfDeleteDeps,
): Promise<{ reapplied: boolean; deletedAt: string | null }> {
  let deletedAt: string | null = null;
  try {
    const loc = await deps.locate(memberId);
    if (!loc || !loc.moved) return { reapplied: false, deletedAt };
    const profile = await deps.readProfile(loc);
    deletedAt = profile?.accountDeletedAt ?? null;
    if (!profile || !profile.accountDeletedAt || !profile.dirty || profile.rev === "") return { reapplied: false, deletedAt };
    await addAccountDeletion(deps.transaction(), loc, profile.rev, profile.accountDeletedAt, profile.storedKeys).commit();
    log("reapplied", memberId);
    return { reapplied: true, deletedAt };
  } catch {
    log("reapply_failed", memberId);
    return { reapplied: false, deletedAt: null };
  }
}
