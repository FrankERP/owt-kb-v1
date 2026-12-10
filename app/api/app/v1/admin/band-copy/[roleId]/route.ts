// GET /api/app/v1/admin/band-copy/[roleId] — the iPhone's «Copiar la banda» list (N-SV1, spec
// `docs/superpowers/specs/2026-12-10-native-services-extras-design.md` D2): this service and every other
// copyable service from five weeks back to +95 days, drafts included, with their bands as names and
// states (never a member id). Admins only (`freshAdminAccess`).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { readAppBandCopy } from "@/app/utils/appBandCopyDoor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request, { params }: { params: Promise<{ roleId: string }> }): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  return readAppBandCopy(auth.session, params);
}
