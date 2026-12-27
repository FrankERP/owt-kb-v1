// GET /api/app/v1/services/[roleId]/rehearsal?date=YYYY-MM-DD — «Ensayar el setlist» in the native
// apps (ADR-0091): the service's rehearsal mixes as one run, the whole band's and the caller's own
// instrument's, and its videos as YouTube playlists (`app/utils/appRehearsal.ts`). Read when the
// person asks to rehearse, never with the services: most never do.
//
// The service is read again here, by the list's own query over that one day: the same draft gating,
// the same setlist and the same seat, instead of trusting a list of songs from the phone. `date` only
// says which day to read; a service that is not on it is a 404.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { operationalClient } from "@/sanity/lib/operationalClient";
import {
  APP_REHEARSAL_PEAKS_QUERY,
  APP_REHEARSAL_QUERY,
  buildAppRehearsal,
  rehearsalPeakKeys,
  withRehearsalBars,
  type AppRehearsalPeaksRow,
  type AppRehearsalRow,
} from "@/app/utils/appRehearsal";
import { APP_SERVICES_QUERY, buildAppServices, type AppServicesRows } from "@/app/utils/appServices";
import { isCanonicalDocumentId } from "@/app/utils/roleWriteRequest";
import { serviceDayKey } from "@/app/utils/serviceReadSelect";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: Request, { params }: { params: Promise<{ roleId: string }> }): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "worship", as: "member" } });
  if (!auth.ok) return auth.response;

  const { roleId } = await params;
  const date = new URL(request.url).searchParams.get("date") ?? "";
  if (!isCanonicalDocumentId(roleId) || serviceDayKey(date) !== date) return jsonNoStore({ error: "invalid_request" }, 400);

  try {
    const day = await operationalClient.fetch<AppServicesRows>(APP_SERVICES_QUERY, { from: date, to: date });
    const service = buildAppServices(day ?? {}, auth.session.sanityId).find((s) => s.id === roleId);
    if (!service) return jsonNoStore({ error: "not_found" }, 404);

    const ids = [...new Set(service.songs.flatMap((s) => (s.id ? [s.id] : [])))];
    const rows = ids.length > 0 ? await operationalClient.fetch<AppRehearsalRow[]>(APP_REHEARSAL_QUERY, { ids }) : [];
    let rehearsal = buildAppRehearsal(service, rows);
    const keys = rehearsalPeakKeys(rehearsal);
    if (keys.length > 0) {
      // A drawing only: without it the player shows a plain line.
      const peaks = await operationalClient.fetch<AppRehearsalPeaksRow[]>(APP_REHEARSAL_PEAKS_QUERY, { ids, keys }).catch(() => []);
      rehearsal = withRehearsalBars(rehearsal, peaks);
    }
    return jsonNoStore({ rehearsal });
  } catch {
    return appUnavailableResponse();
  }
}
