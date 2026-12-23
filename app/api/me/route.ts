import { NextRequest, NextResponse } from "next/server";
import { requireActiveSession } from "@/app/utils/authGuards";
import { serverClient } from "@/sanity/lib/serverClient";
import { MEMBER_PHOTO_VALUE, memberFields, priv } from "@/app/utils/memberPrivateGroq";
import { resolveMemberPhotos } from "@/app/utils/memberPhotoUrl";
import { patchOwnProfile } from "@/app/utils/memberCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { proveIdentityForChange, STEP_UP_ERROR } from "@/app/utils/accountStepUp";
import { sendEmail } from "@/app/utils/email";
import { getAllowlist, isEmailAllowed } from "@/app/utils/assignmentEmail";
import { buildLoginEmailChangedEmail } from "@/app/utils/loginEmailChangedEmail";

export async function GET() {
  const session = await requireActiveSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Through priv() (ADR-0095).
  const member = resolveMemberPhotos(await serverClient.fetch(
    `*[_type == "teamMembers" && _id == $id][0] {
      _id, ${memberFields(["member_name", "alias", "email", "role", "memberType"])},
      "photoUrl": ${MEMBER_PHOTO_VALUE},
      "hasPassword": defined(${priv("passwordHash")}) && ${priv("passwordHash")} != "",
      // ADDITIVE. Do not narrow this projection to just themePref for the sake of
      // ThemeBootstrap's per-load cost: nothing in app/ GETs this route today, so
      // no test and no gate would catch the eight fields above going missing.
      // If the cost ever matters, add a separate narrow reader.
      "themePref": ${priv("themePref")}
    }`,
    { id: session.user.sanityId }
  ));

  return NextResponse.json(member);
}

export const PATCH = withVerificationRunContext(patchHandler);

/**
 * A member's own alias and email. Everything after the session check is `patchOwnProfile`
 * (`app/utils/memberCommit.ts`): the same checks as /admin's edit (D5 a repeated email, D12 a repeated
 * alias, D6 the member's solver rules follow a new alias), with refusals that never name anyone else.
 */
async function patchHandler(req: NextRequest) {
  const session = await requireActiveSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const memberId = session.user.sanityId;
  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;

  // The login email is one of the two changes that hand over an account (Fable review 2026-12-23).
  // Only a CHANGE asks for proof: the profile form always sends the email beside the alias.
  const wanted = typeof raw?.email === "string" ? raw.email.trim().toLowerCase() : "";
  let oldEmail = "";
  if (wanted) {
    const stored = await serverClient.fetch<{ email?: string | null } | null>(
      `*[_type == "teamMembers" && _id == $id][0] { "email": ${priv("email")} }`,
      { id: memberId },
    );
    oldEmail = (stored?.email ?? "").trim().toLowerCase();
    if (wanted !== oldEmail) {
      if (session.user.isImpersonating) {
        return NextResponse.json({ error: STEP_UP_ERROR.impersonating }, { status: 403 });
      }
      const proof = await proveIdentityForChange(memberId, {
        currentPassword: raw?.currentPassword,
        signedInAt: session.user.signedInAt,
      });
      if (!proof.ok) return NextResponse.json({ error: proof.error, code: proof.code }, { status: proof.status });
    }
  }

  // `currentPassword` is never part of the profile write.
  const { currentPassword: _omit, ...profile } = raw ?? {};
  const outcome = await patchOwnProfile(memberId, profile);

  if (outcome.ok && wanted && oldEmail && wanted !== oldEmail) {
    // The same gates as every other sender: the allowlist, and the redirect a preview sets (previews
    // read the production dataset, so an untested change there must never mail a real member).
    if (isEmailAllowed(oldEmail, getAllowlist())) {
      const notice = buildLoginEmailChangedEmail(wanted);
      const redirectTo = process.env.EMAIL_REDIRECT_TO?.trim();
      const sent = await sendEmail({
        to: redirectTo || oldEmail,
        subject: redirectTo ? `[→ ${oldEmail}] ${notice.subject}` : notice.subject,
        html: notice.html,
      });
      if (!sent.ok) console.error("[me] login-email-changed notice failed:", sent.error);
    }
  }
  return NextResponse.json(outcome.body, { status: outcome.status });
}
