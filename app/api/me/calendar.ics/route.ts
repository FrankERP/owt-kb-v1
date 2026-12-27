import { NextResponse } from "next/server";

import { requireActiveSession } from "@/app/utils/authGuards";
import { feedWindow } from "@/app/utils/calendarFeed";
import { feedMinistries } from "@/app/utils/calendarFeedMinistries";
import { readFeedICS } from "@/app/utils/calendarFeedRead";
import { getMemberAccess } from "@/app/utils/memberAccess";

/**
 * GET /api/me/calendar.ics — `/me`'s «Descargar mis servicios»: the member's OWN places from today on, in
 * every ministry they are in, as one file. The subscription's own events (`readFeedICS`, scope "mine"), here
 * behind the session instead of the URL's signature, and never cached.
 *
 * While impersonating it answers for the member the page shows, like the page itself: this is their
 * schedule, not the private link `/api/me/calendar-feed` refuses to hand over.
 *
 * The UID domain is `owt`, the one the web's download has always used (the subscription's is another on
 * purpose), so importing the file again updates the earlier import instead of doubling it.
 */
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET() {
  const session = await requireActiveSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  const { sanityId } = session.user;
  const access = await getMemberAccess(sanityId);
  if (feedMinistries(access).length === 0) {
    return NextResponse.json({ error: "No calendar for this member" }, { status: 403, headers: NO_STORE });
  }

  const { to } = feedWindow();
  const from = new Date().toLocaleDateString("sv", { timeZone: "America/Mexico_City" });
  let ics: string;
  try {
    ics = await readFeedICS(access, sanityId, "mine", { from, to }, "owt");
  } catch {
    return NextResponse.json({ error: "Calendar unavailable" }, { status: 503, headers: NO_STORE });
  }
  return new Response(ics, {
    status: 200,
    headers: {
      ...NO_STORE,
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="mis-servicios.ics"',
    },
  });
}
