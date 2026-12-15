// GET + POST /api/app/v1/me/activity-notice — MA1 D8: the iPhone's one-time notice sheet on Inicio, removed on
// 2026-12-15 (Frank). Worship-only (D3). GET now always answers `{ show: false }`, so builds already installed
// stop showing the sheet; POST stores the dismissal (503 when it did not save, so
// the sheet stays open). It sends nothing, so it is not wrapped in `withVerificationRunContext`. MA2 D4:
// `?version=2` / `{ "version": 2 }` say the build shows the new words; the shipped build sends no query and `{}`
// (version 1); any other value is a 400.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import {
  activityNoticeAnswer,
  badNoticeRequest,
  dismissActivityNotice,
  parseNoticeDismissBody,
  parseNoticeVersionQuery,
} from "@/app/utils/memberActivityDoor";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "worship", as: "member" } });
  if (!auth.ok) return auth.response;
  const version = parseNoticeVersionQuery(request);
  if (version === null) return badNoticeRequest();
  return activityNoticeAnswer();
}

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "worship", as: "member" } });
  if (!auth.ok) return auth.response;
  const version = await parseNoticeDismissBody(request);
  if (version === null) return badNoticeRequest();
  return dismissActivityNotice(auth.session.sanityId, "app", version);
}
