// GET /api/app/v1/admin/month-roles?month=YYYY-MM — the native app's «Roles del mes» (Frank 2026-12-26):
// every service of one month, published or not, with the names in each seat, so an admin reads a whole month
// without opening its services one by one. Without `month`, today's in CDMX.
//
// The admin read model's query (`monthRolesQuery` in `serviceReadQueries.ts`, the file
// `draftGatingCoverage.test.ts` exempts), shaped by `buildAppMonthRoles`: names, never a member id.
// Who may read it is the draft-services rule: an active manager who is not a content-editor, decided
// again on a fresh access read. This module sends nothing, so it is not wrapped.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { refuseUnlessFreshAdmin } from "@/app/appAuth/freshAdmin";
import { operationalClient } from "@/sanity/lib/operationalClient";
import { monthRolesQuery } from "@/app/utils/serviceReadQueries";
import { readCalendarMonth } from "@/app/utils/appCalendarMonth";
import { monthBounds } from "@/app/utils/scheduleMonths";
import { buildAppMonthRoles, type MonthRoleRow } from "@/app/utils/appMonthRoles";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();

  const asked = readCalendarMonth(request);
  if (!asked.ok) return asked.response;

  const refused = await refuseUnlessFreshAdmin(auth.session.sanityId);
  if (refused) return refused;

  const today = new Date().toLocaleDateString("sv", { timeZone: "America/Mexico_City" });
  const month = asked.month ?? today.slice(0, 7);
  const { from, to } = monthBounds(month);
  let rows: MonthRoleRow[] | null;
  try {
    const bound = monthRolesQuery(from, to);
    rows = await operationalClient.fetch<MonthRoleRow[] | null>(bound.query, bound.params);
  } catch {
    return appUnavailableResponse();
  }
  return jsonNoStore({ today, month, services: buildAppMonthRoles(rows, { viewerId: auth.session.sanityId, today }) });
}
