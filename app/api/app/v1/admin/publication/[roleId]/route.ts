// GET /api/app/v1/admin/publication/[roleId] — what the iPhone shows before an admin publishes or
// unpublishes ONE service (A-W3 spec D2, `docs/superpowers/specs/2026-11-30-native-publish-design.md`):
// the service, its team by seat and setlist state, the publish verdict in Spanish, and the role
// `_rev` a write then asserts, all from ONE readiness snapshot (`buildAppPublication`).
//
// The verdict is the writer's own: the same loader (`loadServiceReadinessSources`), the same
// assembly (`assembleService`) and `publishRefusalFor`, the read adapter over `publishVerdict`.
// The phone also uses this read to learn what a lost write did (D5), instead of the web's
// `recover` mode; both are reads of the same sources.
//
// A failed `roles` source is 503, never 404 and never a state: with no roles read, every service
// would look missing. Any other failed source reaches the verdict as `source_unready` (publishing
// off), while unpublishing stays offered, as on the web.
//
// Who: an active manager who is not a content-editor, decided again on a fresh access read. This
// module sends nothing, so it is not wrapped; its own source must never name a delivery-capable
// module (the SR scan matches substrings of this file).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { refuseUnlessFreshAdmin } from "@/app/appAuth/freshAdmin";
import { isCanonicalDocumentId } from "@/app/utils/roleWriteRequest";
import { assembleService, loadServiceReadinessSources, type ServiceReadinessSources } from "@/app/utils/publishReadyBundle";
import { publishRefusalFor } from "@/app/mcp/reads/publishRefusal";
import { buildAppPublication } from "@/app/utils/appPublication";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: Request, { params }: { params: Promise<{ roleId: string }> }): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();

  const { roleId } = await params;
  if (!isCanonicalDocumentId(roleId)) return jsonNoStore({ error: "not_found" }, 404);

  const refused = await refuseUnlessFreshAdmin(auth.session.sanityId);
  if (refused) return refused;

  let sources: ServiceReadinessSources;
  try {
    sources = await loadServiceReadinessSources();
  } catch {
    return appUnavailableResponse();
  }
  if (sources.sources.roles !== "ready") return appUnavailableResponse();

  const assembled = assembleService(sources, roleId);
  if (!assembled) return jsonNoStore({ error: "not_found" }, 404);
  const answer = buildAppPublication(sources, roleId, assembled, publishRefusalFor(assembled));
  if (!answer) return jsonNoStore({ error: "not_found" }, 404);
  return jsonNoStore(answer);
}
