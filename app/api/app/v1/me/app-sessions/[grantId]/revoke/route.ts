// POST /api/app/v1/me/app-sessions/[grantId]/revoke — «Cerrar sesión ahí» in «Dispositivos conectados»
// (N-PF1 D8): close ONE of the person's OTHER native sessions, through `revokeOwnGrant`
// (`appGrantRevoke.ts`), the web's: mine-and-this-deployment's or the same 404, read fresh. The calling
// session's own grant is refused (400 `use_sign_out`): it ends only through «Cerrar sesión», which also
// ends the push registration (N-P1 D7). Not a `*Commit` import; wrapped anyway, like every app door here.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { jsonNoStore } from "@/app/appAuth/responses";
import { revokeOwnGrant } from "@/app/appAuth/appGrantRevoke";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const dynamic = "force-dynamic";

export const POST = withVerificationRunContext(postHandler);

async function postHandler(
  request: Request,
  { params }: { params: Promise<{ grantId: string }> },
): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "self" });
  if (!auth.ok) return auth.response;
  const { session } = auth;

  const { grantId } = await params;
  if (grantId === session.grantId) {
    return jsonNoStore({ error: "Para salir de este iPhone usa «Cerrar sesión».", code: "use_sign_out" }, 400);
  }
  const outcome = await revokeOwnGrant(session.sanityId, session.origin, grantId);
  return jsonNoStore(outcome.body, outcome.status);
}
