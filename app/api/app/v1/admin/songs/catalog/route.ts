// GET /api/app/v1/admin/songs/catalog — what the iPhone's song editor offers (N-S1 D7): the authors,
// the tags and the ids of the songs with no lyric, read fresh. Managers incl. content-editor.
//
// Wrapped like the other song doors; the first statement of the handler is its guard.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { readAppSongCatalog } from "@/app/utils/appSongEditDoor";

export const dynamic = "force-dynamic";

export const GET = withVerificationRunContext(getHandler);

async function getHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  return readAppSongCatalog(auth.session);
}
