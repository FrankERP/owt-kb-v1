// POST /api/app/v1/admin/publication/[roleId]/unpublish — an admin hides ONE published service
// from the native app (A-W3 spec D4). The app's door to the SAME writer `/admin` → Servicios and
// the MCP `unpublish_service` call: `unpublishRoles` (`app/utils/roleUnpublishCommit.ts`). The
// target checks, the revision-guarded write and «notifies nobody» are the writer's; an
// already-draft service is its silent success, which is the state the admin asked for.
//
// The door builds `{ roles: [{ id, rev }] }` itself (never `recover`, never a batch). The app's
// checks are A-W2's. Wrapped because the module it calls is delivery-capable by name, as the web
// route is; this writer sends nothing.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { refuseUnlessFreshAdmin } from "@/app/appAuth/freshAdmin";
import { isCanonicalDocumentId } from "@/app/utils/roleWriteRequest";
import { unpublishRoles } from "@/app/utils/roleUnpublishCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { appRefusal } from "@/app/utils/appAdminProposals";
import { readJsonBody } from "@/app/utils/appServiceMessagesDoor";
import { appUnpublishBody } from "@/app/utils/appPublicationDoor";

export const dynamic = "force-dynamic";
// Parity with the web door (an unpublish notifies nobody and runs no sweep).
export const maxDuration = 60;

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request, { params }: { params: Promise<{ roleId: string }> }): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();

  const { roleId } = await params;
  if (!isCanonicalDocumentId(roleId)) return jsonNoStore({ error: "not_found" }, 404);

  const refused = await refuseUnlessFreshAdmin(auth.session.sanityId);
  if (refused) return refused;

  const body = await readJsonBody(request);
  if ("response" in body) return body.response;
  const built = appUnpublishBody(roleId, body.raw);
  if (!built.ok) return jsonNoStore(built.body, 400);

  let result: { ok: boolean; status: number; body: unknown };
  try {
    result = await unpublishRoles(built.body);
  } catch (err) {
    console.error("[app/v1/admin/publication] unpublish failed", err instanceof Error ? err.name : "unknown");
    return appUnavailableResponse();
  }
  if (result.ok) return jsonNoStore({ unpublished: true });
  const answer = appRefusal(result);
  return jsonNoStore(answer.body, answer.status);
}
