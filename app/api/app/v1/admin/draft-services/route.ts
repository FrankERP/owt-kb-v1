// GET /api/app/v1/admin/draft-services — the upcoming services that are still drafts (unpublished),
// for an admin on the native app (A-W2 amendment A11, Frank 2026-11-28 «No, también borradores ya»):
// the phone's «Servicios» list reads only published services, so this is how an admin reaches a
// draft's «Mensajes del servicio» (the service-threads doors already accept a draft's id).
//
// Same window as the services list (`appServicesWindow`, today in CDMX), the admin read model's query
// (`upcomingDraftRolesQuery` in `serviceReadQueries.ts`, the file `draftGatingCoverage.test.ts`
// exempts), shaped by `buildAppDraftServices`: ids, dates, titles and lead NAMES, never a member id.
// Who may read it is the service-threads rule: an active manager who is not a content-editor,
// decided again on a fresh access read. This module sends nothing, so it is not wrapped.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { refuseUnlessFreshAdmin } from "@/app/appAuth/freshAdmin";
import { operationalClient } from "@/sanity/lib/operationalClient";
import { upcomingDraftRolesQuery } from "@/app/utils/serviceReadQueries";
import { appServicesWindow } from "@/app/utils/appServices";
import { buildAppDraftServices, type DraftRoleRow } from "@/app/utils/appServiceMessages";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();

  const refused = await refuseUnlessFreshAdmin(auth.session.sanityId);
  if (refused) return refused;

  const today = new Date().toLocaleDateString("sv", { timeZone: "America/Mexico_City" });
  const { from, to } = appServicesWindow(today);
  let rows: DraftRoleRow[] | null;
  try {
    const bound = upcomingDraftRolesQuery(from, to);
    rows = await operationalClient.fetch<DraftRoleRow[] | null>(bound.query, bound.params);
  } catch {
    return appUnavailableResponse();
  }
  return jsonNoStore({ today, services: buildAppDraftServices(rows) });
}
