// POST /api/app/v1/admin/month-edits/check — the iPhone's «Editar mes» check over a SAVED month (A-M3,
// spec `2026-12-05-native-edit-month-design.md` D1–D5). The saved-month editor judges it:
// `checkServiceEditsAppResult` with the month option (D4j) replays the WHOLE edit list on the stored
// month through the planner's gates, judges every changed service as a diff, signs each change set and
// mints a waiver for each forced rule or confirmed finding. Read-only: it writes and sends nothing.
// With `seat`, `targets`, `fill` or `copy` (one at a time) it answers that lookup instead.
//
// Guard as A-W4's doors: `requireAppSession` (a manager), not a content-editor, a fresh access read
// (which binds the member-read scope), the JSON read, the month door's own schema, the narrowing (D3).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, jsonNoStore } from "@/app/appAuth/responses";
import { APP_MONTH_CHECK_INPUT, checkServiceEditsAppResult } from "@/app/mcp/tools/serviceEditor";
import { appMonthEditAnswer, monthCheckIssues } from "@/app/utils/appMonthEdit";
import { openMonthEditDoor } from "@/app/utils/appMonthEditDoor";

export const dynamic = "force-dynamic";
// A month check reads the fairness ledger and judges the whole month.
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();

  const opened = await openMonthEditDoor(request, auth.session, APP_MONTH_CHECK_INPUT, monthCheckIssues);
  if (!opened.ok) return opened.response;

  const result = await checkServiceEditsAppResult(opened.args, opened.principal, undefined, "app_check_month_edit", { month: true });
  const answer = appMonthEditAnswer(result, "check");
  return jsonNoStore(answer.body, answer.status);
}
