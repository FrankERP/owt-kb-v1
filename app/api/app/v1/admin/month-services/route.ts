// POST /api/app/v1/admin/month-services — the iPhone's «+ Nuevo servicio» in «Editar mes» (A-M3 D2,
// D7). The chat's `create_service` does it: `createServiceResult` creates an EMPTY, UNPUBLISHED service
// through `/admin`'s own create writer (`createRole`), idempotent by a receipt of the payload, so a
// repeat of the same body answers «ya estaba». The door accepts only the phone's range (D3): this CDMX
// month to +3, not before today.
//
// Guard as the other month doors. Wrapped: the create commit is a delivery-capable import.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, jsonNoStore } from "@/app/appAuth/responses";
import { CREATE_SERVICE_INPUT, createServiceResult } from "@/app/mcp/tools/createService";
import { serviceTodayIso } from "@/app/components/admin/serviceReadiness";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { appCreateAnswer, createIssues } from "@/app/utils/appMonthEdit";
import { openMonthEditDoor } from "@/app/utils/appMonthEditDoor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();

  const opened = await openMonthEditDoor(request, auth.session, CREATE_SERVICE_INPUT, (args) => createIssues(args.date, serviceTodayIso()));
  if (!opened.ok) return opened.response;

  const result = await createServiceResult(opened.args, opened.principal, undefined, "app_create_service");
  const answer = appCreateAnswer(result);
  return jsonNoStore(answer.body, answer.status);
}
