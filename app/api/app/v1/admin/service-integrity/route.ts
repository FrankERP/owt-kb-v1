// GET /api/app/v1/admin/service-integrity — the iPhone's «Datos de servicios» (N-SV1, spec
// `docs/superpowers/specs/2026-12-10-native-services-extras-design.md` D8–D11): the queue /admin →
// Servicios builds, with the web's Spanish labels, every service's problems listed, and no missing
// member's id. Admins only (`freshAdminAccess`). Any failed read is 503, never «Todo en orden».

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { readAppServiceIntegrity } from "@/app/utils/appServiceIntegrityDoor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  return readAppServiceIntegrity(auth.session);
}
