// POST /api/app/v1/admin/publication/[roleId]/publish — an admin publishes ONE service from the
// native app (A-W3 spec D3). The app's door to the SAME writer `/admin` → Servicios and the MCP
// `publish_service` call: `publishReady` (`app/utils/publishReadyCommit.ts`). The readiness
// recomputation, the revision-guarded transaction and who is notified are the writer's.
//
// The door builds the writer body itself and never forwards the client's object:
//   { rev }                         → { mode: "ready",    roles: [{ id, rev }] }
//   { rev, acknowledgedBlockers }   → { mode: "override", roles: [{ id, rev, acknowledgedBlockers }] }
// So `recover` and batches cannot be expressed from the app. The writer compares acknowledged
// blockers with its own fresh set (`blocker_set_changed`), and a resend after a landed publish is
// refused (`already_published`, `stale_revision`): it can never publish or notify twice.
//
// The app's checks are A-W2's: `requireAppSession` (a manager), not a content-editor, a malformed
// id 404 before any read, a fresh access read, the JSON read, a writer throw → 503, a refusal as
// `appRefusal`. Wrapped: the writer delivers mail in `after()`.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { refuseUnlessFreshAdmin } from "@/app/appAuth/freshAdmin";
import { isCanonicalDocumentId } from "@/app/utils/roleWriteRequest";
import { publishReady } from "@/app/utils/publishReadyCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { appRefusal } from "@/app/utils/appAdminProposals";
import { readJsonBody } from "@/app/utils/appServiceMessagesDoor";
import { appPublishBody } from "@/app/utils/appPublicationDoor";

export const dynamic = "force-dynamic";
// Publishing can fan out dozens of emails; give `after()` room to finish (as the web door does).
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
  const built = appPublishBody(roleId, body.raw);
  if (!built.ok) return jsonNoStore(built.body, 400);

  let result: { ok: boolean; status: number; body: unknown };
  try {
    result = await publishReady(built.body);
  } catch (err) {
    console.error("[app/v1/admin/publication] publish failed", err instanceof Error ? err.name : "unknown");
    return appUnavailableResponse();
  }
  if (result.ok) return jsonNoStore({ published: true });
  const answer = appRefusal(result);
  return jsonNoStore(answer.body, answer.status);
}
