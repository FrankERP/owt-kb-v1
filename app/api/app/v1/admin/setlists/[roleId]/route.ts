// GET and PUT /api/app/v1/admin/setlists/[roleId] — the iPhone's «Editar setlist» (A-W5, spec
// `docs/superpowers/specs/2026-12-03-native-setlist-edit-design.md` D2–D7). The GET is `/admin`'s
// setlist editor read for the ONE service the id names, gated by the web editor's own
// `canEditSetlistResponse`; the PUT builds the web editor's body and saves through `/admin`'s own
// writer (`saveSetlist`), with its push and its debounced «El setlist cambió» notice.
//
// Each handler's first statement is its guard. Both are wrapped, as the web route wraps its GET too:
// the save delivers (the push, and the outbox upsert in `after()`).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse } from "@/app/appAuth/responses";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { readAppSetlistEditor, saveAppSetlistEdit } from "@/app/utils/appSetlistEditDoor";

export const dynamic = "force-dynamic";
// As the web route: the post-commit `after()` fan-out queues the notice past the response.
export const maxDuration = 60;

export const GET = withVerificationRunContext(getHandler);

async function getHandler(request: Request, { params }: { params: Promise<{ roleId: string }> }): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();
  return readAppSetlistEditor(auth.session, params);
}

export const PUT = withVerificationRunContext(putHandler);

async function putHandler(request: Request, { params }: { params: Promise<{ roleId: string }> }): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();
  return saveAppSetlistEdit(request, auth.session, params);
}
