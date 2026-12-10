// POST /api/app/v1/me/photo (multipart `photo`) — the person's own photo (N-PF1 D2/D5): `setOwnPhoto`
// (`memberPhotoCommit.ts`), the web's writer — 5 MB, JPEG/PNG/WebP/GIF by MIME AND magic bytes. The phone
// sends a square JPEG of at most 1024 px. Wrapped (D1).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { jsonNoStore } from "@/app/appAuth/responses";
import { setOwnPhoto } from "@/app/utils/memberPhotoCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const dynamic = "force-dynamic";

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "self" });
  if (!auth.ok) return auth.response;

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonNoStore({ error: "No file provided" }, 400);
  }
  const outcome = await setOwnPhoto(auth.session.sanityId, form.get("photo") as File | null);
  return jsonNoStore(outcome.body, outcome.status);
}
