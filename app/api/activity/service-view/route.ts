// POST /api/activity/service-view {roleId} — MA1 D4: a worship member opened a service on the web (the hero
// `DayCard` or the first open of a `DayCardDisclosure`). Worship-only (D3): any other member gets 403 and no
// write, and the client treats that as «nothing to do». An impersonated session records nothing. A written,
// unchanged or ignored view answers the same 204, so the answer never says whether an id is a published role.
// Its own route, not a body on the ping: the ping patches the public member document and would collide with the
// availability commit's revision check (spec D4).

import { NextResponse } from "next/server";

import { requireActiveSession, requireMinistryMember } from "@/app/utils/authGuards";
import { recordWebActivityIfWorship } from "@/app/utils/memberActivityGate";
import { noContent, parseWebServiceViewBody } from "@/app/utils/memberActivityDoor";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!(await requireActiveSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const session = await requireMinistryMember("worship");
  if (!session) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const roleId = await parseWebServiceViewBody(request);
  if (roleId === null) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  await recordWebActivityIfWorship(session, { opened: roleId });
  return noContent();
}
