// GET + POST /api/app/v1/me/activity-notice — MA1 D8: the iPhone's one-time notice sheet on Inicio. Worship-only
// (D3). GET answers `{ show }` (false on any failure); POST stores the dismissal (503 when it did not save, so
// the sheet stays open). It sends nothing, so it is not wrapped in `withVerificationRunContext`.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { activityNoticeAnswer, dismissActivityNotice } from "@/app/utils/memberActivityDoor";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "worship", as: "member" } });
  if (!auth.ok) return auth.response;
  return activityNoticeAnswer(auth.session.sanityId);
}

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "worship", as: "member" } });
  if (!auth.ok) return auth.response;
  return dismissActivityNotice(auth.session.sanityId, "app");
}
