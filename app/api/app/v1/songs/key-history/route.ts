// GET /api/app/v1/songs/key-history?role=<serviceId>&ids=a,b,… — «Ver tonos» in the native app's proposal
// editor (ADR-0091 W1): `{ [songId]: SongKeyHistory }` for at most 50 canonical ids, else 400; 404 unless
// the caller leads that published service. The web editor's own answer, from the same helper.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { parsePreviousKeysIds } from "@/app/utils/appProposalEditor";
import { isCanonicalDocumentId } from "@/app/utils/roleWriteRequest";
import { songKeyHistoriesFor } from "@/app/utils/songKeyHistoryRead";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: { ministry: "worship", as: "member" } });
  if (!auth.ok) return auth.response;

  const params = new URL(request.url).searchParams;
  const ids = parsePreviousKeysIds(params.get("ids"));
  const role = params.get("role") ?? "";
  if (!ids || !isCanonicalDocumentId(role)) return jsonNoStore({ error: "invalid_request" }, 400);

  const today = new Date().toLocaleDateString("sv", { timeZone: "America/Mexico_City" });
  let byId: Awaited<ReturnType<typeof songKeyHistoriesFor>>;
  try {
    byId = await songKeyHistoriesFor(ids, role, auth.session.sanityId, today);
  } catch {
    return appUnavailableResponse();
  }
  return byId ? jsonNoStore(byId) : jsonNoStore({ error: "not_found" }, 404);
}
