// GET /api/app/v1/admin/rules — the iPhone's «Reglas del planeador» (A-M4 D3, D4): the planner rules and
// pools as the phone draws and edits them (names and opaque person keys, never an id), read through the
// same lossless gate the check applies to. Read-only.
//
// Guard first (the app's session, manager), content-editor 403, then the door's fresh access read.
// Wrapped like the web rules route (ADR-0043: every route that reaches a `*Commit` module).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse } from "@/app/appAuth/responses";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { getRules } from "@/app/utils/appRulesDoor";

export const dynamic = "force-dynamic";

export const GET = withVerificationRunContext(getHandler);

async function getHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();
  return getRules(auth.session);
}
