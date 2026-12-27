// POST /api/app/v1/me/calendar-feed — «Crear un enlace nuevo» (N-PF1 D6): every earlier URL of the
// person's calendar feed stops working; the answer carries the new ones, in the same shape as
// `/settings`' `calendar`. Through `rotateOwnFeed` (`calendarFeedCommit.ts`), the web's writer. `no-store`: the URLs are secrets. Wrapped (D1).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { jsonNoStore } from "@/app/appAuth/responses";
import { rotateOwnFeed } from "@/app/utils/calendarFeedCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const dynamic = "force-dynamic";

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "self" });
  if (!auth.ok) return auth.response;

  const outcome = await rotateOwnFeed(auth.session.sanityId);
  if (outcome.status !== 200) return jsonNoStore(outcome.body, outcome.status);
  return jsonNoStore({
    kind: "ready",
    urls: outcome.body.urls,
    intro: outcome.body.intro,
    preview: process.env.VERCEL_ENV === "preview",
  });
}
