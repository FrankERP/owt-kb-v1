import { NextRequest, NextResponse } from "next/server";
import { requireActiveSession } from "@/app/utils/authGuards";
import { setOwnPassword } from "@/app/utils/memberPasswordCommit";
import { endOtherSessions, proveIdentityForChange, sessionProof, STEP_UP_ERROR } from "@/app/utils/accountStepUp";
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

  // A super-admin viewing the app as someone must not change that person's login (Fable review
  // 2026-12-23); the admin chat and both OAuth doors already refuse while impersonating.
  if (session.user.isImpersonating) {
    return NextResponse.json({ error: STEP_UP_ERROR.impersonating }, { status: 403 });
  }
  const memberId = session.user.sanityId;
  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;

  // A FIRST password (no hash stored, a Google-only member) has no current password to ask for, so
  // it needs a sign-in in the last ten minutes, as on the phone. With a hash, `setOwnPassword` asks
  // for the current one under its own counter, so the step-up does nothing more.
  const proof = await proveIdentityForChange(memberId, { signedInAt: session.user.signedInAt, skipWhenPasswordStored: true });
  if (!proof.ok) {
    return NextResponse.json({ error: proof.error, code: proof.code }, { status: proof.status });
  }

  const outcome = await setOwnPassword(memberId, raw);
  if (outcome.status !== 200) return NextResponse.json(outcome.body, { status: outcome.status });

  // Every other browser and phone signs in again; this browser renews with the proof.
  const validAfter = await endOtherSessions(memberId);
  const handedProof = validAfter ? sessionProof(memberId, validAfter) : null;
  return NextResponse.json({ ...outcome.body, ...(handedProof ? { sessionProof: handedProof } : {}) }, { status: 200 });
}
