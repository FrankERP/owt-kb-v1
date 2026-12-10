// The admin song form's cover upload (ADR-0088): the client half of
// `POST /api/content/posts/[id]/cover` (`songCoverCommit.ts`). The form saves the song first and then
// sends the picked image, so a refused cover never blocks the song itself.
//
// NEUTRAL — no React.

/** The writer's limit (`PHOTO_MAX_BYTES`), checked here too so a big file is refused before it is sent. */
export const COVER_MAX_BYTES = 5 * 1024 * 1024;
/** The types the writer takes; also the file picker's `accept`. */
export const COVER_ACCEPT = "image/jpeg,image/png,image/webp,image/gif";

/** Why a picked file cannot be a cover, in the form's words; null when it can be sent. */
export function coverFileProblem(file: Pick<File, "size" | "type">): string | null {
  if (!COVER_ACCEPT.split(",").includes(file.type)) return "La portada debe ser JPEG, PNG, WebP o GIF.";
  if (file.size > COVER_MAX_BYTES) return "La portada no puede superar 5 MB.";
  return null;
}

/** Sends the cover of a saved song. Null when it was stored; otherwise the reason, in Spanish. */
export async function uploadSongCover(songId: string, file: File): Promise<string | null> {
  const body = new FormData();
  body.append("cover", file);
  try {
    const res = await fetch(`/api/content/posts/${encodeURIComponent(songId)}/cover`, { method: "POST", body });
    if (res.ok) return null;
    const data = (await res.json().catch(() => null)) as { error?: unknown } | null;
    return typeof data?.error === "string" ? data.error : "No se pudo guardar la portada.";
  } catch {
    return "No se pudo guardar la portada.";
  }
}
