// GET, PATCH and DELETE /api/app/v1/admin/songs/[songId] — the iPhone's song editor (N-S1 D4, D6, D7).
// The GET is the editor's read (the song, its revision, who uses it, whether this person may delete);
// the PATCH sends one whole-field op per changed field under `rev`, through `songSaveCommit.ts`; the
// DELETE (`?rev=`) is the web's own `deleteSong`, admin and super-admin only (checked on a fresh read
// in the door, as the web route checks the role).
//
// Each handler's first statement is its guard; all three are wrapped like the web song routes.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { deleteAppSong, readAppSongEditor, saveAppSongEdit } from "@/app/utils/appSongEditDoor";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ songId: string }> };

export const GET = withVerificationRunContext(getHandler);

async function getHandler(request: Request, { params }: Ctx): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  return readAppSongEditor(auth.session, params);
}

export const PATCH = withVerificationRunContext(patchHandler);

async function patchHandler(request: Request, { params }: Ctx): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  return saveAppSongEdit(request, auth.session, params);
}

export const DELETE = withVerificationRunContext(deleteHandler);

async function deleteHandler(request: Request, { params }: Ctx): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  return deleteAppSong(request, auth.session, params);
}
