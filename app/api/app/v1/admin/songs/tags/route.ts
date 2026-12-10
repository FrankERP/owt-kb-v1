// POST /api/app/v1/admin/songs/tags — «Nuevo tema» from the iPhone's tag picker (N-S1 D8): the web's
// own `ensureTag` (`songSaveCommit.ts`), so both answer the same row for the same name.
//
// Wrapped like the web tags route; the first statement of the handler is its guard.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { createAppTag } from "@/app/utils/appSongEditDoor";

export const dynamic = "force-dynamic";

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  return createAppTag(request, auth.session);
}
