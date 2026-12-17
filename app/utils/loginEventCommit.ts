import "server-only";

// The ONE runtime deleter of `loginEvent` documents (account self-deletion, AD1 spec
// `docs/superpowers/specs/2026-12-15-account-deletion-design.md` D3 step C.1). The sign-in audit holds
// the person's email and a STRONG reference to their member document, so it goes once the account
// is dead (never before: erasing it while the account lives would let a session wipe its own audit).
//
// `createLoginEvent` (`srVerificationLoginEvent.ts`, called by `auth.ts`) stays the only creator.
// The other deletes of the type are operator tooling (the Studio's delete-only action, the
// Service Readiness verification reset by run-owned `_id`), not runtime code.
//
// Called only by `app/utils/memberSelfDeleteCommit.ts`. Nothing here logs an id, a name or an email.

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
 * AD1 D3 C.1: delete every `loginEvent` of this member. Reads the ids fresh and deletes them by
 * explicit id in ONE transaction, so a re-run finds nothing, commits nothing and answers 0.
 * Throws (never returns false) on a bad id, an untokened client (refused BEFORE the read: an untokened
 * read answers «nothing» with no error), a read that is not a list, or a failed read or commit.
 * Returns how many documents it deleted.
 */
export async function deleteMemberLoginEvents(memberId: string, deps: LoginEventDeleteDeps = {}): Promise<number> {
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
  const ids = [...new Set(raw.filter((id): id is string => typeof id === "string" && id !== ""))];
  if (ids.length === 0) return 0;

  let tx = c.transaction();
  for (const id of ids) tx = tx.delete(id);
  try {
    await tx.commit();
  } catch (err) {
    throw failure("delete", err);
  }
  return ids.length;
}
