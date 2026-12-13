// POST /api/app/v1/me/activity — MA1 D4: the iPhone records today's app day (`{}`, on foreground, once per CDMX
// day) and an opened service (`{ opened: roleId }`, on a service page's appear). Worship-only (D3): any other
// member gets 403 and the app treats that as «nothing to do». The member is the session's; the surface is
// "app". It sends nothing, so it is not wrapped in `withVerificationRunContext`.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appRecordActivity } from "@/app/utils/memberActivityDoor";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "worship", as: "member" } });
  if (!auth.ok) return auth.response;
  return appRecordActivity(auth.session, request);
}
