// POST /api/app/v1/me/notices/read — mark avisos read (N-N1 D4/D6): exactly `{ ids: string[] }` (1–50; an
// id the caller is not a recipient of on this deployment is ignored) or exactly `{ all: true, through }`,
// `through` an ISO instant (the newest `createdAt` the phone showed, so an aviso recorded while the sheet
// was open stays unread). Anything else is a 400. Idempotent. Answers `{ unread: { worship, jovenes, kids } }`.
// A failed read or write (a second revision conflict included) is 503, and the phone rolls back. Wrapped
// (`memberNoticeCommit` is a `*Commit`).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { markNoticesRead, parseMarkRead } from "@/app/utils/memberNoticeCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const dynamic = "force-dynamic";

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "self" });
  if (!auth.ok) return auth.response;

  const raw = (await request.json().catch(() => null)) as unknown;
  const mark = parseMarkRead(raw);
  if (!mark) return jsonNoStore({ error: "Solicitud no válida." }, 400);

  const outcome = await markNoticesRead(auth.session.sanityId, mark);
  if (!outcome.ok) return appUnavailableResponse();
  return jsonNoStore({ unread: outcome.unread });
}
