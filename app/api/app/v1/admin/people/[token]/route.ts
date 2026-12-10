// PATCH  /api/app/v1/admin/people/[token] — «Editar» (ADR-0091 N-PE1 D5): only the fields changed on the
//        phone, in the writer's keys, through `patchMember`. A body carrying an access field (email, role,
//        ministries, ministryRoles, managesMinistries) needs a recent sign-in first (D7). The caller cannot
//        take super-admin away from themselves here (A5).
// DELETE /api/app/v1/admin/people/[token] — «Eliminar» (D12): a recent sign-in first (D7, unconditional,
//        proven per method by the door's tests), then `deleteMember`. The token is reversed over the roster
//        UNION the pools' ids, so «Reintentar» after a failed cleanup reaches a person already deleted.
// Fresh super-admin only (D1). Both handlers wrapped: this file imports `memberCommit`.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { requireRecentSignIn } from "@/app/appAuth/recentSignIn";
import { jsonNoStore } from "@/app/appAuth/responses";
import {
  PEOPLE_WORDS,
  carriesAccess,
  freshSuperAdmin,
  resolvePersonToken,
  rereadPerson,
  translatePeopleBody,
  unknownOutcome,
  writerRefusal,
} from "@/app/utils/appPeopleDoor";
import { deleteMember, deletedMemberPoolIds, patchMember } from "@/app/utils/memberCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Params = { params: Promise<{ token: string }> };

export const PATCH = withVerificationRunContext(patchHandler);
export const DELETE = withVerificationRunContext(deleteHandler);

async function patchHandler(request: Request, { params }: Params): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "super-admin" });
  if (!auth.ok) return auth.response;
  const fresh = await freshSuperAdmin(auth.session);
  if (!fresh.ok) return fresh.response;
  const parsed = translatePeopleBody(await request.json().catch(() => null));
  if (!parsed.ok) return parsed.response;
  const { body } = parsed;
  if (Object.keys(body).length === 0) return jsonNoStore({ error: PEOPLE_WORDS.noChanges, code: "no_changes" }, 400);
  // D7: judged on the translated body, by presence, before the target is read.
  if (carriesAccess(body)) {
    const recent = await requireRecentSignIn(auth.session);
    if (!recent.ok) return recent.response;
  }
  const { token } = await params;
  const target = await resolvePersonToken(token);
  if (!target.ok) return target.response;
  if (target.id === auth.session.sanityId && "role" in body && body.role !== "super-admin") {
    return jsonNoStore({ error: PEOPLE_WORDS.selfRole, code: "self" }, 409);
  }
  let outcome: Awaited<ReturnType<typeof patchMember>>;
  try {
    outcome = await patchMember(target.id, body, auth.session.sanityId);
  } catch {
    console.error("[app-people] patch failed");
    return unknownOutcome();
  }
  if (!outcome.ok) return writerRefusal(outcome.status, outcome.body as Record<string, unknown>);
  const person = await rereadPerson(target.id, auth.session.sanityId);
  return jsonNoStore({ person, ruleLines: outcome.effects.ruleLines, ruleNotes: outcome.effects.notes });
}

async function deleteHandler(request: Request, { params }: Params): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "super-admin" });
  if (!auth.ok) return auth.response;
  const fresh = await freshSuperAdmin(auth.session);
  if (!fresh.ok) return fresh.response;
  // D7: delete always steps up.
  const recent = await requireRecentSignIn(auth.session);
  if (!recent.ok) return recent.response;
  const { token } = await params;
  const target = await resolvePersonToken(token, deletedMemberPoolIds);
  if (!target.ok) return target.response;
  if (target.id === auth.session.sanityId) return jsonNoStore({ error: PEOPLE_WORDS.selfDelete, code: "self" }, 409);
  let outcome: Awaited<ReturnType<typeof deleteMember>>;
  try {
    outcome = await deleteMember(target.id);
  } catch {
    console.error("[app-people] delete failed");
    return unknownOutcome();
  }
  const b = outcome.body;
  if (outcome.status === 200) return jsonNoStore({ ok: true });
  if (b.offerRetire === true) {
    return jsonNoStore({ error: String(b.message ?? ""), code: "has_references", offerRetire: true }, 409);
  }
  if (b.deleted === true) {
    return jsonNoStore({ error: String(b.message ?? ""), code: "cleanup_failed", deleted: true }, 409);
  }
  return writerRefusal(outcome.status, b);
}
