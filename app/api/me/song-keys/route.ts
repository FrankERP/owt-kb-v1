// GET /api/me/song-keys?role=<serviceId>&ids=a,b,… — «Ver tonos» in the web's proposal editor:
// `{ [songId]: SongKeyHistory }` for at most 50 songs, for a lead of that published service (404 otherwise).

import { NextRequest, NextResponse } from "next/server";
import { requireMinistryMember } from "@/app/utils/authGuards";
import { parsePreviousKeysIds } from "@/app/utils/appProposalEditor";
import { isCanonicalDocumentId } from "@/app/utils/roleWriteRequest";
import { songKeyHistoriesFor } from "@/app/utils/songKeyHistoryRead";

export async function GET(req: NextRequest) {
  const worship = await requireMinistryMember("worship");
  if (!worship) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const ids = parsePreviousKeysIds(req.nextUrl.searchParams.get("ids"));
  const role = req.nextUrl.searchParams.get("role") ?? "";
  if (!ids || !isCanonicalDocumentId(role)) return NextResponse.json({ error: "invalid_request" }, { status: 400 });

  const today = new Date().toLocaleDateString("sv", { timeZone: "America/Mexico_City" });
  const byId = await songKeyHistoriesFor(ids, role, worship.user.sanityId, today);
  return byId ? NextResponse.json(byId) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
