import { NextRequest, NextResponse } from "next/server";
import { requireActiveSession } from "@/app/utils/authGuards";
import { setOwnPhoto } from "@/app/utils/memberPhotoCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

/**
 * POST /api/me/photo — the member's own photo (multipart `photo`). Everything after the session is
 * `setOwnPhoto` (`app/utils/memberPhotoCommit.ts`, N-PF1 D1: 5 MB, MIME and magic bytes), shared with
 * the native app's `POST /api/app/v1/me/photo`.
 */
export const POST = withVerificationRunContext(postHandler);

async function postHandler(req: NextRequest) {
  const session = await requireActiveSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const formData = await req.formData();
  const file = formData.get("photo") as File | null;
  const outcome = await setOwnPhoto(session.user.sanityId, file);
  return NextResponse.json(outcome.body, { status: outcome.status });
}
