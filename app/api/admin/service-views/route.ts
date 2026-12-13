// GET /api/admin/service-views?ids=<comma list, ≤ 40> — «Visto por servicio» on the web (MA1 D6): for each
// service, which of the people seated on it opened it, and when. Admins and super-admins (not
// content-editors). Fail closed: a missing read token or a failed read is 500 `activity_unavailable`, never an
// empty answer that would show nobody as having seen a service. The read is `readServiceViews`.

import { NextResponse } from "next/server";
import { requireActiveManager } from "@/app/utils/authGuards";
import { parseServiceViewIds, readServiceViews, ServiceViewsUnavailable } from "@/app/utils/serviceViewsRead";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await requireActiveManager();
  if (!session || session.user.role === "content-editor") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const ids = parseServiceViewIds(new URL(request.url).searchParams.get("ids"));
  if (!ids) return NextResponse.json({ error: "invalid_ids" }, { status: 400 });
  try {
    return NextResponse.json(await readServiceViews(ids), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const reason = err instanceof ServiceViewsUnavailable ? err.message : "unexpected failure";
    console.error(`[service-views] ${reason}: refusing to answer`);
    return NextResponse.json({ error: "activity_unavailable" }, { status: 500 });
  }
}
