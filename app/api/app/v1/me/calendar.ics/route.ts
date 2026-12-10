// GET /api/app/v1/me/calendar.ics — «Descargar mis servicios» (N-PF1 D6): the person's OWN services as
// an .ics, built by the calendar feed's own pieces with scope "mine" (`feedWindow`,
// `calendarFeedQuery("mine")`, `buildFeedEvents`, `buildICS`) — the same code the `?solo=mios`
// subscription runs, here after the app guard instead of the URL's HMAC. Worship only. `no-store`,
// never the feed route's CDN header (A9): this answer is bearer-authenticated. Wrapped (D1).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { canonicalOrigin } from "@/app/mcp/oauth/origin";
import { buildFeedEvents, calendarFeedQuery, feedCalendarName, feedWindow } from "@/app/utils/calendarFeed";
import { buildICS } from "@/app/utils/ics";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { operationalClient } from "@/sanity/lib/operationalClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const GET = withVerificationRunContext(getHandler);

async function getHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "self" });
  if (!auth.ok) return auth.response;
  const { session } = auth;
  if (!session.access.ministries.includes("worship")) {
    return jsonNoStore({ error: "El calendario por ahora es solo para el equipo de alabanza." }, 403);
  }

  const { from, to } = feedWindow();
  let data: Parameters<typeof buildFeedEvents>[0];
  try {
    data = await operationalClient.fetch<Parameters<typeof buildFeedEvents>[0]>(calendarFeedQuery("mine"), {
      from,
      to,
      id: session.sanityId,
    });
  } catch {
    return appUnavailableResponse();
  }
  const ics = buildICS(buildFeedEvents(data, canonicalOrigin() ?? ""), feedCalendarName("mine"), {
    // The feed's UID domain, never renamed: an event downloaded here and the same event from the
    // subscription are one event to a calendar app.
    uidDomain: "owt-backstage",
    refreshMinutes: 180,
  });
  return new Response(ics, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="mis-servicios.ics"',
      "Cache-Control": "no-store",
    },
  });
}
