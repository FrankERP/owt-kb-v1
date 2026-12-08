// POST /api/app/v1/admin/availability/keep — «Mantener así» (`kept: true`) and «Deshacer» (`kept: false`)
// on the iPhone (A-M5 spec D7): the door checks the role is still the one the phone saw (day, type, the
// person on it), then `setConflictKept` — the web's own writer of the private conflict records.
//
// Guard as the GET. Wrapped like its siblings (ADR-0091 addendum).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse } from "@/app/appAuth/responses";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { keepAvailability } from "@/app/utils/appAvailabilityDoor";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();
  return keepAvailability(auth.session, request);
}
