// GET /api/app/v1/me/calendar.ics — «Descargar mis servicios» (N-PF1 D6): the person's OWN places in every
// ministry they are in, as an .ics. `readFeedICS` with scope "mine" — the same file the `?solo=mios`
// subscription answers, here after the app guard instead of the URL's HMAC. `no-store`, never the feed
// route's CDN header (A9): this answer is bearer-authenticated. Wrapped (D1).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { feedWindow } from "@/app/utils/calendarFeed";
import { feedMinistries } from "@/app/utils/calendarFeedMinistries";
import { readFeedICS } from "@/app/utils/calendarFeedRead";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const GET = withVerificationRunContext(getHandler);

async function getHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "self" });
  if (!auth.ok) return auth.response;
  const { session } = auth;
  if (feedMinistries(session.access).length === 0) {
    return jsonNoStore({ error: "El calendario no está disponible para tu cuenta." }, 403);
  }

  let ics: string;
  try {
    // The feed's UID domain, never renamed: an event downloaded here and the same event from the
    // subscription are one event to a calendar app.
    ics = await readFeedICS(session.access, session.sanityId, "mine", feedWindow(), "owt-backstage");
  } catch {
    return appUnavailableResponse();
  }
  return new Response(ics, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="mis-servicios.ics"',
      "Cache-Control": "no-store",
    },
  });
}
