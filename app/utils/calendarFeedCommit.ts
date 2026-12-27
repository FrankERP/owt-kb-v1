import "server-only";

import { getMemberAccess } from "@/app/utils/memberAccess";
import { canonicalOrigin } from "@/app/mcp/oauth/origin";
import { writeClient } from "@/sanity/lib/serverClient";
import { feedIntro, feedMinistries } from "@/app/utils/calendarFeedMinistries";
import {
  calendarFeedDocId,
  feedSecret,
  feedUrls,
  hasReadToken,
  parseStoredGeneration,
} from "@/app/utils/calendarFeedToken";

/**
 * «Generar un enlace nuevo» — the member revokes every earlier URL of their calendar feed and
 * receives the new ones (ADR-0057 spec D2). Moved verbatim out of `POST /api/me/calendar-feed`
 * (N-PF1 D1); called by that route and by the native app's `POST /api/app/v1/me/calendar-feed`.
 * The caller authenticates, refuses impersonation, and passes the member id from its own session.
 *
 * The counter moves by `createIfNotExists` + `inc` in ONE transaction. `inc` is applied atomically
 * by Content Lake, so two concurrent rotations both advance it and neither earlier URL survives.
 * The URLs returned are signed with the generation the transaction itself returned.
 *
 * No `revalidate*`: the counter is per-member credential state that no ISR page renders. Sends
 * nothing; listed in `DELIVERY_CAPABLE_IMPORTS` only because every `*Commit` is.
 */

export interface FeedRotateOutcome {
  status: number;
  body: Record<string, unknown>;
}

export async function rotateOwnFeed(memberId: string): Promise<FeedRotateOutcome> {
  const access = await getMemberAccess(memberId);
  const ministries = feedMinistries(access);
  if (ministries.length === 0) {
    return { status: 403, body: { error: "No calendar feed for this member" } };
  }

  const secret = feedSecret();
  const origin = canonicalOrigin();
  if (!secret || !hasReadToken() || !origin) {
    return { status: 503, body: { error: "Calendar feed unavailable" } };
  }

  const _id = calendarFeedDocId(memberId);
  let committed: unknown;
  try {
    committed = await writeClient
      .transaction()
      .createIfNotExists({
        _id,
        _type: "calendarFeed",
        member: { _type: "reference", _ref: memberId, _weak: true },
        generation: 0,
      })
      .patch(_id, (p) => p.inc({ generation: 1 }).set({ rotatedAt: new Date().toISOString() }))
      .commit({ returnDocuments: true });
  } catch {
    return { status: 503, body: { error: "Calendar feed unavailable" } };
  }

  // The generation this transaction produced, from its own result — not a follow-up read, which
  // could lag behind a concurrent rotation and hand back a URL that is already revoked.
  const docs = (Array.isArray(committed) ? committed : []) as Array<{ _id?: string; generation?: unknown }>;
  // Max, not first: the result may list the document once per mutation (the create's 0, then the
  // patch's increment).
  const generation = Math.max(0, ...docs.filter((d) => d?._id === _id).map((d) => parseStoredGeneration(d.generation) ?? 0));
  if (generation < 1) {
    return { status: 503, body: { error: "Calendar feed unavailable" } };
  }
  return { status: 200, body: { urls: feedUrls(origin, memberId, generation, secret), intro: feedIntro(ministries) } };
}

// ── Account self-deletion (AD1 D3 C.1, C.3) ─────────────────────────────────

/** The slice of a Sanity client {@link deleteOwnFeed} uses. `writeClient` satisfies it. */
export interface FeedDeleteTransaction {
  delete(id: string): FeedDeleteTransaction;
  commit(): Promise<unknown>;
}
export interface FeedDeleteClient {
  fetch(query: string, params: Record<string, unknown>): Promise<unknown>;
  transaction(): FeedDeleteTransaction;
}

export interface FeedDeleteDeps {
  client?: FeedDeleteClient;
  /** True when the client carries its token. Default: `SANITY_WRITE_TOKEN` is set. */
  hasWriteToken?: () => boolean;
}

// By id, and by the weak `member` reference in case a copy ever sat elsewhere. The raw default
// perspective (apiVersion 2024-07-23) lists a draft too.
const OWN_FEED_QUERY = `*[_type == "calendarFeed" && (_id == $docId || member._ref == $member)]._id`;

/** A fixed message: a Sanity error's own text may carry an id. */
function feedDeleteFailure(step: "read" | "delete", err: unknown): Error {
  const status = err && typeof err === "object" ? (err as { statusCode?: unknown }).statusCode : undefined;
  return new Error(`[calendarFeed] member ${step} failed${typeof status === "number" ? ` status=${status}` : ""}`);
}

/**
 * AD1 D3 C.1 (re-run in C.3, P3): delete the member's feed counter, `calendarFeed.<memberId>`. Reads
 * the ids fresh and deletes them by explicit id in ONE transaction: a re-run finds nothing, commits
 * nothing and answers 0. Throws on a bad id, an untokened client (refused BEFORE the read: an untokened
 * read of the dotted id answers «nothing» with no error), a read that is not a list, or a failed read or
 * commit. Returns how many documents it deleted. Called only by `app/utils/memberSelfDeleteCommit.ts`.
 */
export async function deleteOwnFeed(memberId: string, deps: FeedDeleteDeps = {}): Promise<number> {
  if (typeof memberId !== "string" || memberId === "") throw new Error("[calendarFeed] member delete needs a member id");
  const hasToken = deps.hasWriteToken ?? (() => (process.env.SANITY_WRITE_TOKEN ?? "") !== "");
  if (!hasToken()) throw new Error("[calendarFeed] member delete refused: SANITY_WRITE_TOKEN is not set");
  const c = deps.client ?? (writeClient as unknown as FeedDeleteClient);

  let raw: unknown;
  try {
    raw = await c.fetch(OWN_FEED_QUERY, { docId: calendarFeedDocId(memberId), member: memberId });
  } catch (err) {
    throw feedDeleteFailure("read", err);
  }
  if (!Array.isArray(raw)) throw new Error("[calendarFeed] member read answered no list");
  const ids = [...new Set(raw.filter((id): id is string => typeof id === "string" && id !== ""))];
  if (ids.length === 0) return 0;

  let tx = c.transaction();
  for (const id of ids) tx = tx.delete(id);
  try {
    await tx.commit();
  } catch (err) {
    throw feedDeleteFailure("delete", err);
  }
  return ids.length;
}
