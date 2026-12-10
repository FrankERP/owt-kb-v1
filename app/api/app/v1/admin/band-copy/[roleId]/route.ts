// GET /api/app/v1/admin/band-copy/[roleId] — the iPhone's «Copiar la banda» list (N-SV1, spec
// `docs/superpowers/specs/2026-12-10-native-services-extras-design.md` D2): this service and every other
// copyable service from five weeks back to +95 days, drafts included, with their bands as names and
// states (never a member id). Admins only (`freshAdminAccess`).
//
// The read writes nothing, but its module also holds the copy (it imports `copyInstrumentsCommit`, a
// delivery-capable writer), so the handler is wrapped like A-W5's GET; its first statement is the guard.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { readAppBandCopy } from "@/app/utils/appBandCopyDoor";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const GET = withVerificationRunContext(getHandler);

async function getHandler(request: Request, { params }: { params: Promise<{ roleId: string }> }): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  return readAppBandCopy(auth.session, params);
}
