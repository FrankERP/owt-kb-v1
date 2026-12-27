import { NextRequest, NextResponse } from "next/server";
import { requireActiveManager } from "@/app/utils/authGuards";
import { LEAKED_PASSWORD_ERROR } from "@/app/utils/leakedPassword";
import { setMemberPasswordAsAdmin } from "@/app/utils/memberPasswordCommit";
import { endOtherSessions } from "@/app/utils/accountStepUp";
import { MemberDeletedError } from "@/app/utils/memberPrivateWrite";
import { accountDeletedBody } from "@/app/utils/accountDeleted";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

// The write is `setMemberPasswordAsAdmin` (`memberPasswordCommit.ts`, N-PE1 D8), shared with the native
// app's Personas door; this route's answers are unchanged. Wrapped because it now imports a `*Commit`.
export const POST = withVerificationRunContext(postHandler);

async function postHandler(req: NextRequest) {
  const session = await requireActiveManager();
  if (!session) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  // Restricted to super-admin only
  if (session.user.role !== "super-admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json();
  const { sanityMemberId, password } = body as { sanityMemberId?: string; password?: string };

  if (!sanityMemberId || !password || password.length < 8) {
    return NextResponse.json({ error: "sanityMemberId and password (min 8 chars) required" }, { status: 400 });
  }

  // W9 (ADR-0081): a password goes on a member only; any other id answers 404 (inside the writer).
  let outcome: Awaited<ReturnType<typeof setMemberPasswordAsAdmin>>;
  try {
    outcome = await setMemberPasswordAsAdmin(sanityMemberId, password);
  } catch (err) {
    // AD1 D4: a password typed onto a deleted account's placeholder would make it sign-in-able again. The
    // writer's own location read finds `deleted` and throws BEFORE its commit, so nothing was written.
    if (err instanceof MemberDeletedError) return NextResponse.json(accountDeletedBody(), { status: 409 });
    throw err;
  }
  if (!outcome.ok && outcome.code === "leaked") {
    return NextResponse.json({ error: LEAKED_PASSWORD_ERROR, code: "leaked_password" }, { status: 400 });
  }
  if (!outcome.ok) {
    return NextResponse.json({ error: "Miembro no encontrado." }, { status: 404 });
  }

  // A reset is usually because the password leaked or was forgotten: every session of that person
  // signs in again with the new one (Fable review 2026-12-23).
  await endOtherSessions(sanityMemberId);
  return NextResponse.json({ ok: true });
}
