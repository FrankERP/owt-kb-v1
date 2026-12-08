// POST /api/app/v1/admin/rules/check — the iPhone's «Revisando…» after each change (A-M4 D3, D5, D6d):
// the chat's `checkRuleEdits` on a fresh read, nothing written. Answers the typed lines, the notes, the
// problems the rules already had, the rules as they would read (`after`) and the save's token.
//
// Guard as the GET. Wrapped like the web rules route (ADR-0043).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse } from "@/app/appAuth/responses";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { checkRules } from "@/app/utils/appRulesDoor";

export const dynamic = "force-dynamic";

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();
  return checkRules(auth.session, request);
}
