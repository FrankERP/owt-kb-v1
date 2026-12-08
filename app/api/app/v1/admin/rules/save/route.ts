// POST /api/app/v1/admin/rules/save — the iPhone's «Guardar reglas» (A-M4 D3, D5, D6e): the chat's
// `saveRuleEdits` — a fresh re-plan, the token checked against `{rev, edits, lines}`, then ONE write of
// the rules document under `ifRevisionId`. Notifies nobody. A throw past the token is `unknown` (500):
// the phone rereads to learn whether it landed.
//
// Guard as the GET. Wrapped like the web rules route (ADR-0043).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse } from "@/app/appAuth/responses";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { saveRules } from "@/app/utils/appRulesDoor";

export const dynamic = "force-dynamic";

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();
  return saveRules(auth.session, request);
}
