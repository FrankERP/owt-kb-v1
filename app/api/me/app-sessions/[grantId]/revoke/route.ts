import { NextResponse } from "next/server";
import { requireActiveSession } from "@/app/utils/authGuards";
import { canonicalOrigin } from "@/app/mcp/oauth/origin";
import { REVOKE_UNAVAILABLE, revokeOwnGrant } from "@/app/appAuth/appGrantRevoke";

// «Cerrar sesión en ese dispositivo» in «Apps conectadas» (ADR-0091, spec D9).
//
// The person closes ONE of their own native-app sessions; refused while a super-admin impersonates
// (the list would be the target's). Everything after the session and the origin is `revokeOwnGrant`
// (`app/appAuth/appGrantRevoke.ts`, N-PF1 D1): mine-and-this-deployment's or the same 404, read fresh.
// Shared with the native app's `POST /api/app/v1/me/app-sessions/[grantId]/revoke`.

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ grantId: string }> },
) {
  const session = await requireActiveSession();
  const sanityId = session?.user?.sanityId;
  if (!session || !sanityId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.user.isImpersonating) {
    return NextResponse.json({ error: "Termina la suplantación para cerrar sesiones." }, { status: 403 });
  }
  const origin = canonicalOrigin();
  if (!origin) return NextResponse.json(REVOKE_UNAVAILABLE, { status: 503 });

  const { grantId } = await params;
  const outcome = await revokeOwnGrant(sanityId, origin, grantId);
  return NextResponse.json(outcome.body, { status: outcome.status });
}
