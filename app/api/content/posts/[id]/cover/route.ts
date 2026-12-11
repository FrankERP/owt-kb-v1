import { NextRequest, NextResponse } from "next/server";
import { requireActiveManager } from "@/app/utils/authGuards";
import { SONG_ERROR } from "@/app/utils/songSaveCommit";
import { setSongCover, SONG_COVER_ERROR } from "@/app/utils/songCoverCommit";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { storedRevisionOfType } from "@/app/utils/typePin";

// POST /api/content/posts/[id]/cover (multipart `cover`) — the album cover from the admin's song form,
// sent after the song itself is saved. The same managers who edit a song (content-editor included).
// Wrapped because it imports a `*Commit` (`srVerificationRunContext.test.ts` scans by import); a cover
// sends nothing.
export const POST = withVerificationRunContext(postHandler);

async function postHandler(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireActiveManager())) {
    return NextResponse.json({ error: SONG_ERROR.forbidden }, { status: 403 });
  }
  const { id } = await params;
  // W9 (ADR-0081): only a song; any other id answers 404 before anything is uploaded.
  if (!(await storedRevisionOfType(id, "post"))) {
    return NextResponse.json({ error: "Canción no encontrada." }, { status: 404 });
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    const refusal = SONG_COVER_ERROR.no_file;
    return NextResponse.json({ error: refusal.error }, { status: refusal.status });
  }
  const outcome = await setSongCover(id, form.get("cover") as File | null);
  if (!outcome.ok) {
    const refusal = SONG_COVER_ERROR[outcome.code];
    return NextResponse.json({ error: refusal.error }, { status: refusal.status });
  }
  return NextResponse.json({ coverUrl: outcome.coverUrl });
}
