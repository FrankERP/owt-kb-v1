// POST /api/app/v1/admin/month-edits/save — the iPhone's «Guardar N servicios» (A-M3 D2, D6). The
// saved-month editor's save: `saveServiceEditsResult` reads the month fresh, verifies every signed
// change set, re-judges it, requires a waiver for every rule it breaks, then writes one service at a
// time through `/admin`'s own PATCH writer (`editRole`, notices inline). `allowDateMove` (D4b) lets a
// SIGNED target carry a new date, which `editRole` moves (lock, identity, dependencies); a change
// naming a service of another month is grafted from the fresh read (D4l). A repeat of the same body is
// safe: what landed reads «ya estaba».
//
// Guard as the check door. Wrapped: the writer delivers mail.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, jsonNoStore } from "@/app/appAuth/responses";
import { SAVE_SERVICE_EDITS_INPUT, saveServiceEditsResult } from "@/app/mcp/tools/serviceEditor";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { appMonthEditAnswer } from "@/app/utils/appMonthEdit";
import { openMonthEditDoor } from "@/app/utils/appMonthEditDoor";

export const dynamic = "force-dynamic";
// The editor stops starting writes at 30 s and gives up waiting at 45 s; `after()` needs the rest.
export const maxDuration = 60;

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();

  const opened = await openMonthEditDoor(request, auth.session, SAVE_SERVICE_EDITS_INPUT);
  if (!opened.ok) return opened.response;

  const result = await saveServiceEditsResult(opened.args, opened.principal, undefined, "app_save_month_edit", { allowDateMove: true });
  const answer = appMonthEditAnswer(result, "save");
  return jsonNoStore(answer.body, answer.status);
}
