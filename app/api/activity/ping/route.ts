import { after, NextResponse } from "next/server";
import { requireActiveSession } from "@/app/utils/authGuards";
import { recordWebActivityIfWorship } from "@/app/utils/memberActivityGate";
import { writeClient } from "@/sanity/lib/serverClient";

export async function POST() {
  const session = await requireActiveSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    await writeClient
      .patch(session.user.sanityId)
      .set({ lastSeen: new Date().toISOString() })
      .commit();
  } catch {
    // Non-fatal — don't break the user's session if tracking fails
  }

  // MA1 D3/D4: today's web day on the private activity record, worship members only, never an impersonated
  // session. After the response, so this route's answer is unchanged for everyone.
  after(() => recordWebActivityIfWorship(session));

  return NextResponse.json({ ok: true });
}
