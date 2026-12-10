// GET /api/admin/login-events — the «Actividad» tab: who has come in, and when. Admins and super-admins
// (not content-editors). The read is `readMemberActivity` (`app/utils/memberActivityRead.ts`, N-A1), shared
// with the iPhone's `GET /api/app/v1/admin/activity`: members (worship scope, everyone for a super-admin),
// sign-in events and app use.
//
// Fail closed: login events have private (dotted) ids and app grants are read with the write token, so a
// missing SANITY_API_READ_TOKEN or SANITY_WRITE_TOKEN, a null canonical origin (an unknown VERCEL_ENV), or a
// failed read answers 500 `activity_unavailable` — never an empty list that would show every member as never
// having come in (the fairnessLedgerRead.ts precedent).

import { NextResponse } from "next/server";
import { requireActiveManager } from "@/app/utils/authGuards";
import { ActivityUnavailable, readMemberActivity } from "@/app/utils/memberActivityRead";

export async function GET() {
  const session = await requireActiveManager();
  if (!session) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  // Restricted to admin and super-admin (not content-editor)
  if (session.user.role === "content-editor") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    return NextResponse.json(await readMemberActivity({ all: session.user.role === "super-admin" }));
  } catch (err) {
    const reason = err instanceof ActivityUnavailable ? err.message : "unexpected failure";
    console.error(`[login-events] ${reason}: refusing to answer`);
    return NextResponse.json({ error: "activity_unavailable" }, { status: 500 });
  }
}
