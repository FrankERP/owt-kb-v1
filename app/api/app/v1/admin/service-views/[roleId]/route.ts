// GET /api/app/v1/admin/service-views/[roleId] — «Quién ya lo vio» on the iPhone (MA1 D6): the people on the
// service's five seats, by name and seat, each with the instant they last opened it (or null). Keys are
// 16-hex digests, never member ids. Admins only, on a fresh read (`freshAdminAccess`). 404 for an id that is
// not a service; 503 on a missing read token or any failed read. Not wrapped: it can deliver nothing.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { freshAdminAccess } from "@/app/appAuth/freshAdmin";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { readServiceViewPeople } from "@/app/utils/serviceViewsRead";

export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ roleId: string }> }): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  const fresh = await freshAdminAccess(auth.session.sanityId);
  if (!fresh.ok) return fresh.response;
  const { roleId } = await ctx.params;
  let people;
  try {
    people = await readServiceViewPeople(roleId);
  } catch {
    return appUnavailableResponse();
  }
  if (!people) return jsonNoStore({ error: "not_found" }, 404);
  return jsonNoStore({ people }, 200);
}
