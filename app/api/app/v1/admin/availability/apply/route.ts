// POST /api/app/v1/admin/availability/apply — «Aplicar», «Aplicar esta» and «Aplicar de todos modos» on
// the iPhone (A-M5 spec D6): the option the read gave, echoed, turned back into member ids (and the sealed
// waiver opened) by the door, then `applyAvailabilityFix` — the web's own writer, which re-judges on a
// fresh read and saves through `/admin`'s `editRole` (team notices «deferred», as the web).
//
// Guard as the GET. Wrapped because the write can queue mail (ADR-0091 addendum).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse } from "@/app/appAuth/responses";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { applyAvailability } from "@/app/utils/appAvailabilityDoor";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();
  return applyAvailability(auth.session, request);
}
