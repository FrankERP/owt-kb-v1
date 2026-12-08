// POST /api/app/v1/admin/availability/sweep — «Revisar ahora» on the iPhone (A-M5 spec D8): the whole
// sweep on demand (`sweepAvailabilityConflicts`), acting only on Production with the kill switch off, as
// the web route. Its 50 s window starts right after the session guard.
//
// Guard as the GET. Wrapped because the sweep can send the admins' email (ADR-0091 addendum).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse } from "@/app/appAuth/responses";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { sweepAvailability } from "@/app/utils/appAvailabilityDoor";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  const startedAt = Date.now();
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();
  return sweepAvailability(auth.session, startedAt);
}
