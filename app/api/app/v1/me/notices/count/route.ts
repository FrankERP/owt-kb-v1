// GET /api/app/v1/me/notices/count — the bell's badge (N-N1 D6): `{ unread: { worship, jovenes, kids } }`,
// the list's `unread` object, from the same query projecting ids and dates only. Asked on launch, on
// returning to the foreground, after a push (and once more ~3 s later) and on pull-to-refresh. A failed
// read is 503, never zeros. Wrapped (`memberNoticeCommit` is a `*Commit`).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { readNotices } from "@/app/utils/memberNoticeCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const GET = withVerificationRunContext(getHandler);

async function getHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "self" });
  if (!auth.ok) return auth.response;

  const read = await readNotices(auth.session.sanityId);
  if (!read.ok) return appUnavailableResponse();
  return jsonNoStore({ unread: read.unread });
}
