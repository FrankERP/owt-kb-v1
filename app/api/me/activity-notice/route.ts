// GET + POST /api/me/activity-notice — MA1 D8: the one-time notice «Tu actividad en Backstage» on `/`.
// Worship-only (D3): a non-member gets 403 and the client shows nothing. GET answers `{ show }` (false on any
// failure: never nag on an error); POST stores the dismissal and answers 503 when it did not save, so the card
// stays open. An impersonated session neither reads as the target nor dismisses for them: GET answers
// `{ show: false }` and POST changes nothing.

import { NextResponse } from "next/server";

import { requireActiveSession, requireMinistryMember } from "@/app/utils/authGuards";
import { activityNoticeAnswer, dismissActivityNotice } from "@/app/utils/memberActivityDoor";

export const dynamic = "force-dynamic";

async function guard() {
  if (!(await requireActiveSession())) return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const session = await requireMinistryMember("worship");
  if (!session) return { response: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
  return { session };
}

export async function GET() {
  const g = await guard();
  if (!g.session) return g.response;
  if (g.session.user.isImpersonating) return NextResponse.json({ show: false }, { headers: { "Cache-Control": "no-store" } });
  return activityNoticeAnswer(g.session.user.sanityId);
}

export async function POST() {
  const g = await guard();
  if (!g.session) return g.response;
  if (g.session.user.isImpersonating) return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  return dismissActivityNotice(g.session.user.sanityId, "web");
}
