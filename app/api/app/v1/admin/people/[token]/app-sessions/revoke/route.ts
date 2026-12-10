// POST /api/app/v1/admin/people/[token]/app-sessions/revoke — «Cerrar sesiones de la app» (ADR-0091 N-PE1
// D11): every live app grant of that person on THIS origin, in one transaction (`revokeAllAppGrants`). Not
// the caller's own (it would sign out the device asking, mid-answer: Perfil does that). No step-up (D7).
// Fresh super-admin only (D1). Not wrapped: nothing here can deliver.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { APP_REVOKE_REASON, revokeAllAppGrants } from "@/app/appAuth/grantStore";
import { jsonNoStore } from "@/app/appAuth/responses";
import { canonicalOrigin } from "@/app/mcp/oauth/origin";
import { PEOPLE_WORDS, freshSuperAdmin, resolvePersonToken } from "@/app/utils/appPeopleDoor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "super-admin" });
  if (!auth.ok) return auth.response;
  const fresh = await freshSuperAdmin(auth.session);
  if (!fresh.ok) return fresh.response;
  const origin = canonicalOrigin();
  if (!origin) return jsonNoStore({ error: PEOPLE_WORDS.revokeFailed, code: "unavailable" }, 503);
  const { token } = await params;
  const target = await resolvePersonToken(token);
  if (!target.ok) return target.response;
  if (target.id === auth.session.sanityId) return jsonNoStore({ error: PEOPLE_WORDS.selfSessions, code: "self" }, 409);
  const outcome = await revokeAllAppGrants(target.id, origin, APP_REVOKE_REASON.admin);
  if (!outcome.ok) {
    console.error("[app-people] revoke failed");
    return jsonNoStore({ error: PEOPLE_WORDS.revokeFailed, code: "unavailable" }, 503);
  }
  return jsonNoStore({ ok: true, revoked: outcome.revoked });
}
