import "server-only";

// The ONE runtime deleter of `loginEvent` documents. The sign-in audit holds the person's email and a
// STRONG reference to their member document, so it goes with the account and never before (erasing it
// while the account lives would let a session wipe its own audit). Two callers:
//   · the account self-deletion (AD1 spec `docs/superpowers/specs/2026-12-15-account-deletion-design.md`
//     D3 step C.1) runs `deleteMemberLoginEvents` once the account is dead;
//   · «Eliminar miembro» (`deleteMember` in `memberCommit.ts`) reads the ids with `memberLoginEventIds` and
//     queues them with `addMemberLoginEventsDelete` in the SAME transaction that deletes the member: before
//     that, one sign-in was enough for Sanity to refuse the delete as «historial». In one transaction a
//     delete refused by real history (a service, a proposal) leaves the audit whole.
//
// `createLoginEvent` (`srVerificationLoginEvent.ts`, called by `auth.ts`) stays the only creator.
// The other deletes of the type are operator tooling (the Studio's delete-only action, the
// Service Readiness verification reset by run-owned `_id`), not runtime code.
//
// Nothing here logs an id, a name or an email.

import { writeClient } from "@/sanity/lib/serverClient";

const LOGIN_EVENT_TYPE = "loginEvent";

/** The slice of a Sanity client the delete uses. `writeClient` satisfies it. */
export interface LoginEventDeleteTransaction {
  delete(id: string): LoginEventDeleteTransaction;
  commit(): Promise<unknown>;
}
export interface LoginEventDeleteClient {
  fetch(query: string, params: Record<string, unknown>): Promise<unknown>;
  transaction(): LoginEventDeleteTransaction;
}

export interface LoginEventDeleteDeps {
  client?: LoginEventDeleteClient;
  /** True when the client carries its token. Default: `SANITY_WRITE_TOKEN` is set. */
  hasWriteToken?: () => boolean;
}

function writeTokenSet(): boolean {
  return (process.env.SANITY_WRITE_TOKEN ?? "") !== "";
}

/** A fixed message: a Sanity error's own text may carry an id. */
function failure(step: "read" | "delete", err: unknown): Error {
  const status = err && typeof err === "object" ? (err as { statusCode?: unknown }).statusCode : undefined;
  return new Error(`[loginEvent] member ${step} failed${typeof status === "number" ? ` status=${status}` : ""}`);
}

// The raw default perspective (apiVersion 2024-07-23) also lists a draft, if one was ever made.
const MEMBER_EVENTS_QUERY = `*[_type == $type && member._ref == $member]._id`;

/**
 * The ids of every `loginEvent` of this member, read fresh. Throws (never answers an empty list) on a bad
 * id, an untokened client (refused BEFORE the read: an untokened read answers «nothing» with no error), a
 * failed read or a read that is not a list.
 */
export async function memberLoginEventIds(memberId: string, deps: LoginEventDeleteDeps = {}): Promise<string[]> {
  if (typeof memberId !== "string" || memberId === "") throw new Error("[loginEvent] member delete needs a member id");
  const hasToken = deps.hasWriteToken ?? writeTokenSet;
  if (!hasToken()) throw new Error("[loginEvent] member delete refused: SANITY_WRITE_TOKEN is not set");
  const c = deps.client ?? (writeClient as unknown as LoginEventDeleteClient);

  let raw: unknown;
  try {
    raw = await c.fetch(MEMBER_EVENTS_QUERY, { type: LOGIN_EVENT_TYPE, member: memberId });
  } catch (err) {
    throw failure("read", err);
  }
  if (!Array.isArray(raw)) throw new Error("[loginEvent] member read answered no list");
  return [...new Set(raw.filter((id): id is string => typeof id === "string" && id !== ""))];
}

/**
 * Queue the deletes in the caller's transaction, by explicit id. Call it BEFORE queueing the member's own
 * delete: the referring documents go first, so the member is no longer referenced when its turn comes.
 */
export function addMemberLoginEventsDelete<T extends { delete(id: string): T }>(tx: T, ids: readonly string[]): T {
  let out = tx;
  for (const id of ids) out = out.delete(id);
  return out;
}

/**
 * AD1 D3 C.1: delete every `loginEvent` of this member. Reads the ids fresh and deletes them by
 * explicit id in ONE transaction, so a re-run finds nothing, commits nothing and answers 0.
 * Throws (never returns false) when {@link memberLoginEventIds} does, or on a failed commit.
 * Returns how many documents it deleted.
 */
export async function deleteMemberLoginEvents(memberId: string, deps: LoginEventDeleteDeps = {}): Promise<number> {
  const ids = await memberLoginEventIds(memberId, deps);
  if (ids.length === 0) return 0;
  const c = deps.client ?? (writeClient as unknown as LoginEventDeleteClient);
  try {
    await addMemberLoginEventsDelete(c.transaction(), ids).commit();
  } catch (err) {
    throw failure("delete", err);
  }
  return ids.length;
}
