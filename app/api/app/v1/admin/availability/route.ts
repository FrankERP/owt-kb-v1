// GET /api/app/v1/admin/availability — the iPhone's «Disponibilidad» (A-M5 spec D1, D5): the web tab's
// panel read (`readConflictPanel`, ADR-0079) plus the matrix overview, in one answer with people as
// tokens and each fallback's waiver sealed. Reads only.
//
// Guard: an app session at `manager` level, never a content-editor (the web tab's rule), then one fresh
// access read in the door. Wrapped like the web route (ADR-0091 addendum: one uniform shape for the four).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse } from "@/app/appAuth/responses";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { getAvailability } from "@/app/utils/appAvailabilityDoor";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const GET = withVerificationRunContext(getHandler);

async function getHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();
  return getAvailability(auth.session);
}
