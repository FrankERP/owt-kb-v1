// GET /api/app/v1/admin/year-summary — the iPhone's «El equipo en el año» (the web's `/admin/resumen`
// team summary). Admins and the super-admin on a fresh read, never a content-editor; 404 where the
// `yearInReviewTeam` rollout does not reach; 503 on a failed year read. No member's own year, no member or
// song id. Not wrapped: it can deliver nothing.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { readAppYearSummary } from "@/app/utils/appYearSummaryDoor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  return readAppYearSummary(auth.session);
}
