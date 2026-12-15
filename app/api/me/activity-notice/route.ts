// GET + POST /api/me/activity-notice — MA1 D8: the one-time notice «Tu actividad en Backstage» on `/`, removed
// from the page on 2026-12-15 (Frank). Worship-only (D3): a non-member gets 403. GET now always answers
// `{ show: false }` (the version is still checked, so a malformed call stays a 400); POST stores the dismissal and answers 503 when it did not save, so the card
// stays open. An impersonated session neither reads as the target nor dismisses for them: GET answers
// `{ show: false }` and POST changes nothing. MA2 D4: `?version=2` / `{ "version": 2 }` say the client shows the
// new words (no version = the first words); any other value is a 400.

import { NextResponse } from "next/server";

import { requireActiveSession, requireMinistryMember } from "@/app/utils/authGuards";
import {
  activityNoticeAnswer,
  badNoticeRequest,
  dismissActivityNotice,
  parseNoticeDismissBody,
  parseNoticeVersionQuery,
} from "@/app/utils/memberActivityDoor";

export const dynamic = "force-dynamic";

async function guard() {
  if (!(await requireActiveSession())) return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const session = await requireMinistryMember("worship");
  if (!session) return { response: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
  return { session };
}

export async function GET(request: Request) {
  const g = await guard();
  if (!g.session) return g.response;
  if (g.session.user.isImpersonating) return NextResponse.json({ show: false }, { headers: { "Cache-Control": "no-store" } });
  const version = parseNoticeVersionQuery(request);
  if (version === null) return badNoticeRequest();
  return activityNoticeAnswer();
}

export async function POST(request: Request) {
  const g = await guard();
  if (!g.session) return g.response;
  if (g.session.user.isImpersonating) return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  const version = await parseNoticeDismissBody(request);
  if (version === null) return badNoticeRequest();
  return dismissActivityNotice(g.session.user.sanityId, "web", version);
}
