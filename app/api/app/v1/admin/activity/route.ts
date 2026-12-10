// GET /api/app/v1/admin/activity — the iPhone's «Actividad» (N-A1, spec
// `docs/superpowers/specs/2026-12-10-native-activity-design.md` D2): who has come in and when, the web tab's
// rows with no member id, email, grant id or event id. Admins only (`freshAdminAccess`). Any failed read,
// a missing Sanity token or a null canonical origin is 503, never an empty list. Not wrapped: it can
// deliver nothing.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { readAppActivity } from "@/app/utils/appActivityDoor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  return readAppActivity(auth.session);
}
