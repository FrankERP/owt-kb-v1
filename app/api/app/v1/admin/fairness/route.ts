// GET /api/app/v1/admin/fairness?month=YYYY-MM — the iPhone's «Equidad · saldo acumulado» in «Editar
// mes» (A-M3 D2, D5). The web GET's own ledger call (horizon 1), projected for the phone: every tab's
// rows with their «Motivo», the people out of the line, the diagnostics and the facts «Registrar» is
// decided on — members as the month's tokens and names, NO member id (ADR-0091). Read-only.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, jsonNoStore } from "@/app/appAuth/responses";
import { freshAdminAccess } from "@/app/appAuth/freshAdmin";
import { isMonthString } from "@/app/utils/fairnessVocabulary";
import { monthFairnessView } from "@/app/utils/appMonthEditDoor";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();

  const month = new URL(request.url).searchParams.get("month");
  if (!isMonthString(month)) return jsonNoStore({ error: "invalid_request", conflict: false, details: { issues: ["month"] } }, 400);
  const fresh = await freshAdminAccess(auth.session.sanityId);
  if (!fresh.ok) return fresh.response;
  try {
    const view = await monthFairnessView(month, { sub: auth.session.sanityId, origin: auth.session.origin, allMembers: fresh.access.role === "super-admin" });
    return jsonNoStore(view, 200);
  } catch {
    console.error("[app-month-edit] fairness read failed");
    return jsonNoStore({ error: "unavailable" }, 503);
  }
}
