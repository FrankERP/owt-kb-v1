// POST /api/app/v1/admin/month-deletes/delete — the iPhone's «Mantén para borrar N servicios» (A-M3
// D2, D7). The chat's `delete_services`: only the check's echoed list and token, never a past service,
// one role DELETE at a time through `/admin`'s own writer; a published service's team gets «ya no
// participas». A repeat of the same body is safe: what is gone answers «ya no existe».
//
// Guard as the other month doors. Wrapped: the delete mails.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, jsonNoStore } from "@/app/appAuth/responses";
import { DELETE_SERVICES_INPUT, deleteServicesResult } from "@/app/mcp/tools/serviceDeletes";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { appDeletesAnswer } from "@/app/utils/appMonthEdit";
import { openMonthEditDoor } from "@/app/utils/appMonthEditDoor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();

  const opened = await openMonthEditDoor(request, auth.session, DELETE_SERVICES_INPUT);
  if (!opened.ok) return opened.response;

  const result = await deleteServicesResult(opened.args, opened.principal, undefined, "app_delete_month_services");
  const answer = appDeletesAnswer(result, "delete");
  return jsonNoStore(answer.body, answer.status);
}
