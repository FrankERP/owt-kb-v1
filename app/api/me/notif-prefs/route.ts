import { NextRequest, NextResponse } from "next/server";
import { requireActiveSession } from "@/app/utils/authGuards";
import { setOwnNotifPrefs } from "@/app/utils/notifPrefsCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

/**
 * PATCH /api/me/notif-prefs — the member's own preferences. Everything after the session is
 * `setOwnNotifPrefs` (`app/utils/notifPrefsCommit.ts`, N-PF1 D1), shared with the native app's
 * `POST /api/app/v1/me/email-prefs`. Body fields: the legacy `email`, the per-category push opt-outs
 * (`assignments`, `proposals`, `reminders`, `setlist`) and the five per-type EMAIL opt-outs
 * (`emailAssigned`, `emailRemoved`, `emailRoleChanged`, `emailSetlist`, `emailProposals`).
 * Wrapped because a `*Commit` import makes it delivery-capable by the scan's rule; it sends nothing.
 */
export const PATCH = withVerificationRunContext(patchHandler);

async function patchHandler(req: NextRequest) {
  const session = await requireActiveSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const outcome = await setOwnNotifPrefs(session.user.sanityId, await req.json());
  return NextResponse.json(outcome.body, { status: outcome.status });
}
