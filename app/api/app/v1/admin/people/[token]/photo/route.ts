// POST /api/app/v1/admin/people/[token]/photo (multipart `photo`) — «Cambiar foto» (ADR-0091 N-PE1 D9): the
// type pin FIRST (404 before the body is read), then `setMemberPhoto` (5 MB, MIME + magic bytes, upload,
// patch, revalidation). Refusals in Spanish (A4). No step-up (D7). Fresh super-admin only (D1). Wrapped:
// this file imports `memberPhotoCommit`.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { jsonNoStore } from "@/app/appAuth/responses";
import { PHOTO_WORDS, freshSuperAdmin, personGone, resolvePersonToken, unknownOutcome } from "@/app/utils/appPeopleDoor";
import { appAvatarUrl } from "@/app/utils/appServices";
import { setMemberPhoto } from "@/app/utils/memberPhotoCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { storedRevisionOfType } from "@/app/utils/typePin";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "super-admin" });
  if (!auth.ok) return auth.response;
  const fresh = await freshSuperAdmin(auth.session);
  if (!fresh.ok) return fresh.response;
  const { token } = await params;
  const target = await resolvePersonToken(token);
  if (!target.ok) return target.response;
  if (!(await storedRevisionOfType(target.id, "teamMembers"))) return personGone();
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonNoStore(PHOTO_WORDS.no_file, PHOTO_WORDS.no_file.status);
  }
  const part = form.get("photo");
  let outcome: Awaited<ReturnType<typeof setMemberPhoto>>;
  try {
    outcome = await setMemberPhoto(target.id, part instanceof File ? part : null);
  } catch {
    console.error("[app-people] photo write failed");
    return unknownOutcome();
  }
  if (!outcome.ok) {
    const word = PHOTO_WORDS[outcome.code];
    return jsonNoStore({ error: word.error, code: outcome.code }, word.status);
  }
  return jsonNoStore({ photoUrl: appAvatarUrl(outcome.photoUrl) });
}
