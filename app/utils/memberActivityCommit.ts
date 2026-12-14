import "server-only";

// MA1 (spec `docs/superpowers/specs/2026-12-13-member-activity-detail-design.md` D2): the ONE writer of
// `memberActivity` documents. `memberActivity.<sha256hex(memberId)>` is dotted, so private (the dataset is
// public); the member always comes from the caller's session, never from a body (D3).
//
//   record — read the record (write-token client), check an opened role through `operationalClient`
//            (published, worship role types), compute the next field set with the PURE model, and write it:
//            `create` when there is none, `patch(...).ifRevisionId(_rev).set(...)` otherwise. One Content Lake
//            409 is re-read and re-applied; a second, or any other error, is `failed`. NEVER throws.
//   delete — the member delete's best-effort cleanup (D9).
//
// Nothing here logs a member id, a role id or a document id: only the outcome kind.
//
// MA2 (spec `docs/superpowers/specs/2026-12-13-member-activity-avisos-design.md` D2, D4): every event carries this
// deployment's origin key (`noticeTrackingSince`, the marks' origin), and the notices read door records the
// avisos opened and each «Marcar todo» through the same path (`recordAppActivityIfWorship`).

import { writeClient } from "@/sanity/lib/serverClient";
import { operationalClient } from "@/sanity/lib/operationalClient";
import { ROLE_TYPES } from "@/app/utils/serviceReadModel";
import { sanityConflictKind } from "@/app/utils/roleWriteRequest";
import { canonicalOrigin } from "@/app/mcp/oauth/origin";
import { originKey, type OriginKey } from "@/app/utils/noticeOriginKey";
import {
  MEMBER_ACTIVITY_TYPE,
  ROLE_ID_RE,
  memberActivityId,
  nextMemberActivity,
  noticeShownFor,
  readActivityFields,
  storedNoticeVersion,
  type ActivityInput,
} from "@/app/utils/memberActivityModel";

export type RecordOutcome = "written" | "unchanged" | "ignored" | "unavailable" | "failed";

/** The slice of a Sanity client the writer uses. `writeClient` satisfies it. */
export interface ActivityStore {
  fetch(query: string, params: Record<string, unknown>): Promise<unknown>;
  create(doc: Record<string, unknown> & { _id: string; _type: string }): Promise<unknown>;
  patch(id: string): { ifRevisionId(rev: string): { set(attrs: Record<string, unknown>): { commit(): Promise<unknown> } } };
  delete(id: string): Promise<unknown>;
}

/** The role check's client. `operationalClient` satisfies it. */
export interface RoleReader {
  fetch(query: string, params: Record<string, unknown>): Promise<unknown>;
}

export interface ActivityDeps {
  store?: ActivityStore;
  roles?: RoleReader;
  now?: () => Date;
  hasWriteToken?: () => boolean;
  /** MA2 D2: this deployment's origin key (null: no notice tracking, no mark). */
  origin?: () => OriginKey | null;
}

function defaultStore(): ActivityStore {
  return writeClient as unknown as ActivityStore;
}

function defaultRoles(): RoleReader {
  return operationalClient as unknown as RoleReader;
}

function writeTokenSet(): boolean {
  return (process.env.SANITY_WRITE_TOKEN ?? "") !== "";
}

const ROLE_CHECK = `*[_id == $role && _type in $types && published != false][0]._id`;

function logOutcome(outcome: RecordOutcome): RecordOutcome {
  if (outcome === "failed" || outcome === "unavailable") console.warn(`[memberActivity] ${outcome}`);
  return outcome;
}

/** D2: record one event for the session's member. Best-effort, never throws. */
export async function recordMemberActivity(
  memberId: string,
  input: ActivityInput,
  deps: ActivityDeps = {},
): Promise<RecordOutcome> {
  const store = deps.store ?? defaultStore();
  const roles = deps.roles ?? defaultRoles();
  const now = deps.now ?? (() => new Date());
  const hasToken = deps.hasWriteToken ?? writeTokenSet;
  const origin = deps.origin ?? (() => originKey(canonicalOrigin()));
  if (typeof memberId !== "string" || memberId === "") return "ignored";
  if (!hasToken()) return logOutcome("unavailable");
  const withOrigin: ActivityInput = { ...input, origin: origin() };

  if (input.opened !== undefined) {
    if (typeof input.opened !== "string" || !ROLE_ID_RE.test(input.opened)) return "ignored";
    try {
      const found = await roles.fetch(ROLE_CHECK, { role: input.opened, types: [...ROLE_TYPES] });
      if (found !== input.opened) return "ignored";
    } catch {
      return logOutcome("failed");
    }
  }

  const id = memberActivityId(memberId);
  for (let attempt = 0; attempt < 2; attempt++) {
    let prev: (Record<string, unknown> & { _rev?: unknown }) | null;
    try {
      const raw = await store.fetch(`*[_id == $id][0]`, { id });
      prev = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
    } catch {
      return logOutcome("failed");
    }
    const next = nextMemberActivity(memberId, prev, withOrigin, now().toISOString());
    if (next === null) return "unchanged";
    try {
      if (prev === null) {
        await store.create({ _id: id, _type: MEMBER_ACTIVITY_TYPE, ...next });
      } else {
        const rev = typeof prev._rev === "string" ? prev._rev : "";
        await store.patch(id).ifRevisionId(rev).set({ ...next }).commit();
      }
      return "written";
    } catch (error) {
      if (attempt === 0 && sanityConflictKind(error) !== null) continue;
      return logOutcome("failed");
    }
  }
  return logOutcome("failed");
}

/** D9: the member delete's cleanup. Best-effort: false on any failure, never throws. */
export async function deleteMemberActivity(memberId: string, deps: ActivityDeps = {}): Promise<boolean> {
  const store = deps.store ?? defaultStore();
  const hasToken = deps.hasWriteToken ?? writeTokenSet;
  if (typeof memberId !== "string" || memberId === "" || !hasToken()) return false;
  try {
    await store.delete(memberActivityId(memberId));
    return true;
  } catch {
    console.warn("[memberActivity] delete failed");
    return false;
  }
}

/**
 * D8: should the member see the one-time notice? Reads the record with the write-token client, token checked
 * FIRST (an untokened read of a dotted id answers «nothing», which would nag forever while the dismissal can
 * never save). A missing token or any failure answers false: never nag on an error.
 * MA2 D4: `version` is the words the client shows (1: an older client, shown only to someone who dismissed
 * nothing; 2: shown to anyone who has not dismissed version 2).
 */
export async function readActivityNoticeShown(memberId: string, version: 1 | 2 = 1, deps: ActivityDeps = {}): Promise<boolean> {
  const store = deps.store ?? defaultStore();
  const hasToken = deps.hasWriteToken ?? writeTokenSet;
  if (typeof memberId !== "string" || memberId === "" || !hasToken()) return false;
  try {
    const raw = await store.fetch(`*[_id == $id][0]{ noticeSeenAt, noticeSeenVersion }`, { id: memberActivityId(memberId) });
    return noticeShownFor(storedNoticeVersion(readActivityFields(memberId, raw)), version);
  } catch {
    return false;
  }
}
