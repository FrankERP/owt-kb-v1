// GET /api/app/v1/me/notices — «Avisos» (N-N1 D6, spec
// `docs/superpowers/specs/2026-12-11-member-notices-design.md`): this deployment's avisos of the last 60
// days that list the caller, newest first, at most 50, each with its unread mark, and the unread count per
// ministry. Visibility is the recipient list alone (ADR-0093): no ministry filter. Recipients never leave
// the server. A failed read is 503, never an empty list. Wrapped (`memberNoticeCommit` is a `*Commit`).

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

  const read = await readNotices(auth.session.sanityId, { items: true });
  if (!read.ok) return appUnavailableResponse();
  return jsonNoStore({ items: read.items, unread: read.unread });
}
