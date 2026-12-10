// PATCH /api/app/v1/admin/people/[token]/access `{ disabled }` — «Deshabilitar / Habilitar acceso»
// (ADR-0091 N-PE1 D10): a recent sign-in first (D7: enabling restores sign-in, disabling removes it), then
// `setMemberDisabled` (never yourself, never the last enabled super-admin). The answer is the person re-read
// and projected (the writer answers the stored document). Fresh super-admin only (D1). Wrapped: this file
// imports `memberCommit`.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { requireRecentSignIn } from "@/app/appAuth/recentSignIn";
import { jsonNoStore } from "@/app/appAuth/responses";
import { badRequest, freshSuperAdmin, resolvePersonToken, rereadPerson, unknownOutcome, writerRefusal } from "@/app/utils/appPeopleDoor";
import { setMemberDisabled } from "@/app/utils/memberCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const PATCH = withVerificationRunContext(patchHandler);

async function patchHandler(request: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "super-admin" });
  if (!auth.ok) return auth.response;
  const fresh = await freshSuperAdmin(auth.session);
  if (!fresh.ok) return fresh.response;
  const raw = (await request.json().catch(() => null)) as { disabled?: unknown } | null;
  if (!raw || typeof raw !== "object" || typeof raw.disabled !== "boolean" || Object.keys(raw).length !== 1) return badRequest();
  const recent = await requireRecentSignIn(auth.session);
  if (!recent.ok) return recent.response;
  const { token } = await params;
  const target = await resolvePersonToken(token);
  if (!target.ok) return target.response;
  let outcome: Awaited<ReturnType<typeof setMemberDisabled>>;
  try {
    outcome = await setMemberDisabled(target.id, raw.disabled, { operatorIds: new Set([auth.session.sanityId]) });
  } catch {
    // A12: an enable can lose to a concurrent `lastSeen` write (web parity); the phone re-reads.
    console.error("[app-people] access write failed");
    return unknownOutcome();
  }
  if (!outcome.ok) return writerRefusal(outcome.status, outcome.body as Record<string, unknown>);
  const person = await rereadPerson(target.id, auth.session.sanityId);
  return jsonNoStore({ person });
}
