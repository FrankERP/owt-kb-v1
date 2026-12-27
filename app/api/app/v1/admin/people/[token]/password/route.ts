// POST /api/app/v1/admin/people/[token]/password `{ password }` — «Contraseña» (ADR-0091 N-PE1 D8): a
// string of at least 8 (A2, refused before anything else is read), a recent sign-in (D7), then
// `setMemberPasswordAsAdmin` (bcrypt 12, members only). The password is never logged or echoed. Fresh
// super-admin only (D1). Wrapped: this file imports `memberPasswordCommit`.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { requireRecentSignIn } from "@/app/appAuth/recentSignIn";
import { jsonNoStore } from "@/app/appAuth/responses";
import { PEOPLE_WORDS, freshSuperAdmin, personGone, resolvePersonToken, unknownOutcome } from "@/app/utils/appPeopleDoor";
import { LEAKED_PASSWORD_ERROR } from "@/app/utils/leakedPassword";
import { setMemberPasswordAsAdmin } from "@/app/utils/memberPasswordCommit";
import { endOtherSessions } from "@/app/utils/accountStepUp";
import { MemberDeletedError } from "@/app/utils/memberPrivateWrite";
import { accountDeletedBody } from "@/app/utils/accountDeleted";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "super-admin" });
  if (!auth.ok) return auth.response;
  const fresh = await freshSuperAdmin(auth.session);
  if (!fresh.ok) return fresh.response;
  const raw = (await request.json().catch(() => null)) as { password?: unknown } | null;
  const password = raw && typeof raw === "object" ? raw.password : undefined;
  if (typeof password !== "string" || password.length < 8) {
    return jsonNoStore({ error: PEOPLE_WORDS.passwordShort, code: "bad_request" }, 400);
  }
  const recent = await requireRecentSignIn(auth.session);
  if (!recent.ok) return recent.response;
  const { token } = await params;
  const target = await resolvePersonToken(token);
  if (!target.ok) return target.response;
  try {
    const outcome = await setMemberPasswordAsAdmin(target.id, password);
    if (!outcome.ok && outcome.code === "leaked") {
      return jsonNoStore({ error: LEAKED_PASSWORD_ERROR, code: "leaked_password" }, 400);
    }
    if (!outcome.ok) return personGone();
  } catch (err) {
    // AD1 D4: a deleted account's placeholder never gets a password back (it would sign in again). The
    // writer's own location read finds `deleted` and throws BEFORE its commit, so nothing was written.
    if (err instanceof MemberDeletedError) return jsonNoStore(accountDeletedBody(), 409);
    console.error("[app-people] password write failed");
    return unknownOutcome();
  }
  // As on the web: a reset ends every session of that person (Fable review 2026-12-23).
  await endOtherSessions(target.id);
  return jsonNoStore({ ok: true });
}
