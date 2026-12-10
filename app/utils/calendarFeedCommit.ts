import "server-only";

import { getMemberAccess } from "@/app/utils/memberAccess";
import { canonicalOrigin } from "@/app/mcp/oauth/origin";
import { writeClient } from "@/sanity/lib/serverClient";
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
  if (!access.ministries.includes("worship")) {
    return { status: 403, body: { error: "Calendar feed is for worship members" } };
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
  return { status: 200, body: { urls: feedUrls(origin, memberId, generation, secret) } };
}
