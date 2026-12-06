// POST /api/app/v1/admin/month-deletes/check — the iPhone's «Limpiar mes…» list (A-M3 D2, D7). The
// chat's `check_service_deletes` answers which of the month's services would be deleted (drafts, or
// all with `include: "all"`), with one human line each, the ones kept and why, and the token the
// delete door requires. Read-only. `services` is not accepted (D3): the phone deletes the month's set.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, jsonNoStore } from "@/app/appAuth/responses";
import { checkServiceDeletesResult } from "@/app/mcp/tools/serviceDeletes";
import { APP_MONTH_DELETES_CHECK_INPUT, appDeletesAnswer } from "@/app/utils/appMonthEdit";
import { openMonthEditDoor } from "@/app/utils/appMonthEditDoor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();

  const opened = await openMonthEditDoor(request, auth.session, APP_MONTH_DELETES_CHECK_INPUT);
  if (!opened.ok) return opened.response;

  const result = await checkServiceDeletesResult(opened.args, opened.principal, undefined, "app_check_month_deletes");
  const answer = appDeletesAnswer(result, "check");
  return jsonNoStore(answer.body, answer.status);
}
