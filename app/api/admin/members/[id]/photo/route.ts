import { NextRequest, NextResponse } from "next/server";
import { requireActiveManager } from "@/app/utils/authGuards";
import { setMemberPhoto, type MemberPhotoRefusal } from "@/app/utils/memberPhotoCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { ACCOUNT_DELETED_REFUSAL } from "@/app/utils/accountDeleted";
import { storedRevisionOfType } from "@/app/utils/typePin";

// The write after the type pin is `setMemberPhoto` (`memberPhotoCommit.ts`, N-PE1 D9), shared with the native
// app's Personas door; this route keeps its English answers byte for byte. Wrapped because it now imports a
// `*Commit` (`srVerificationRunContext.test.ts` scans by import); a photo sends nothing.
const REFUSAL: Record<MemberPhotoRefusal, { status: number; error: string }> = {
  no_file: { status: 400, error: "No file provided" },
  too_large: { status: 413, error: "File exceeds 5 MB limit" },
  bad_type: { status: 415, error: "Only JPEG, PNG, WebP, and GIF are allowed" },
  bad_content: { status: 415, error: "File content does not match an image format" },
  paused: { status: 409, error: "El cambio de foto está en pausa por mantenimiento." },
  gone: { status: 404, error: "Miembro no encontrado." },
  changed: { status: 409, error: "Alguien más cambió a esta persona. Intenta de nuevo." },
  member_deleted: { status: 409, error: ACCOUNT_DELETED_REFUSAL },
};

export const POST = withVerificationRunContext(postHandler);

async function postHandler(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await requireActiveManager();
  if (!session) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  // POST is super-admin only
  if (session.user.role !== "super-admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  // W9 (ADR-0081): only a member's photo; any other id answers 404 before anything is uploaded.
  if (!(await storedRevisionOfType(id, "teamMembers"))) {
    return NextResponse.json({ error: "Miembro no encontrado." }, { status: 404 });
  }
  const formData = await req.formData();
  const outcome = await setMemberPhoto(id, formData.get("photo") as File | null);
  if (!outcome.ok) {
    const refusal = REFUSAL[outcome.code];
    return NextResponse.json({ error: refusal.error }, { status: refusal.status });
  }
  return NextResponse.json({ photoUrl: outcome.photoUrl });
}
