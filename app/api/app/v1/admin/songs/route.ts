// POST /api/app/v1/admin/songs — the iPhone's «Nueva canción» (N-S1, spec
// `docs/superpowers/specs/2026-12-10-native-songs-design.md` D6): `{createKey, edits}`, the id derived
// from the member and the key (a repeated tap lands on the same song), written through
// `songSaveCommit.ts` like the web and the chat. Managers incl. content-editor (the web's ContentPanel).
//
// Wrapped like the web song routes (ADR-0043); the first statement of the handler is its guard.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { createAppSong } from "@/app/utils/appSongEditDoor";

export const dynamic = "force-dynamic";

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  return createAppSong(request, auth.session);
}
