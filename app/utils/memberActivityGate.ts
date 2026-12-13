import "server-only";

// MA1 D3: who gets recorded. Only worship members (super-admins count, `isMinistryMember`), never an impersonated
// session, and only the session's own member. The existing ministry-neutral routes (the ping, both availability
// routes) call these AFTER their own work, so their guards and answers stay as they were; the new worship-only
// routes refuse non-members themselves and still come through here for the same checks.

import type { Session } from "next-auth";

import { getMemberAccess } from "@/app/utils/memberAccess";
import { isMinistryMember } from "@/app/utils/ministryAccess";
import { recordMemberActivity, type RecordOutcome } from "@/app/utils/memberActivityCommit";
import type { ActivityEvent } from "@/app/utils/memberActivityModel";

type Access = Parameters<typeof isMinistryMember>[0];

/** A web session's event: skipped when impersonating or not a worship member. Never throws. */
export async function recordWebActivityIfWorship(session: Session, event: ActivityEvent = {}): Promise<RecordOutcome | "skipped"> {
  try {
    if (session.user?.isImpersonating) return "skipped";
    const memberId = session.user?.sanityId;
    if (!memberId) return "skipped";
    if (!isMinistryMember(await getMemberAccess(memberId), "worship")) return "skipped";
    return await recordMemberActivity(memberId, { ...event, surface: "web" });
  } catch {
    return "failed";
  }
}

/** An app session's event, on the access the session already read. Never throws. */
export async function recordAppActivityIfWorship(
  memberId: string,
  access: Access,
  event: ActivityEvent = {},
): Promise<RecordOutcome | "skipped"> {
  try {
    if (!memberId || !isMinistryMember(access, "worship")) return "skipped";
    return await recordMemberActivity(memberId, { ...event, surface: "app" });
  } catch {
    return "failed";
  }
}
