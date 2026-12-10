import { NextRequest, NextResponse } from "next/server";
import { requireActiveSession } from "@/app/utils/authGuards";
import { setOwnPassword } from "@/app/utils/memberPasswordCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

/**
 * POST /api/me/password `{ currentPassword?, newPassword }` — the member sets or changes their own
 * password. Everything after the session is `setOwnPassword` (`app/utils/memberPasswordCommit.ts`,
 * N-PF1 D1/D4): 8+ characters, the current password when one is stored, five wrong answers per
 * 15 minutes (429), a pinned hash write (409 after a second conflict). Shared with the native app's
 * `POST /api/app/v1/me/password`, which also requires a recent sign-in.
 */
export const POST = withVerificationRunContext(postHandler);

async function postHandler(req: NextRequest) {
  const session = await requireActiveSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const outcome = await setOwnPassword(session.user.sanityId, await req.json());
  return NextResponse.json(outcome.body, { status: outcome.status });
}
