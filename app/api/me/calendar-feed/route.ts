import { NextResponse } from "next/server";

import { requireActiveSession } from "@/app/utils/authGuards";
import { rotateOwnFeed } from "@/app/utils/calendarFeedCommit";

/**
 * POST /api/me/calendar-feed — «Generar un enlace nuevo»: the member revokes every earlier URL of
 * their calendar feed and receives the new ones (spec D2, ADR-0057).
 *
 * Self-write only (the id comes from the session) and refused while impersonating, like
 * `PATCH /api/me/theme`: a super-admin must never reset — or be handed — a member's private link.
 *
 * The counter moves by `createIfNotExists` + `inc` in ONE transaction. `inc` is applied atomically
 * by Content Lake, so two concurrent rotations both advance it and neither earlier URL survives.
 * The URLs this response returns are signed with the generation the transaction itself returned.
 *
 * Everything after the session checks is `rotateOwnFeed` (`app/utils/calendarFeedCommit.ts`, N-PF1
 * D1), shared with the native app. The handler stays REQUESTLESS on purpose: the SR-verification scan
 * accepts a requestless handler unwrapped, and this route's tests call `POST()` with no request.
 *
 * No `revalidate*`: the counter is per-member credential state that no ISR page renders
 * (`/me/ajustes` is dynamic and reads it fresh).
 */
export async function POST() {
  const session = await requireActiveSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (session.user.isImpersonating) {
    return NextResponse.json({ error: "No calendar link changes while impersonating" }, { status: 403 });
  }

  const outcome = await rotateOwnFeed(session.user.sanityId);
  return NextResponse.json(outcome.body, { status: outcome.status });
}
