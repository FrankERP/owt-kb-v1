import "server-only";

import { writeClient } from "@/sanity/lib/serverClient";
import { revalidateServiceViews, revalidateSongViews } from "@/app/utils/revalidate";
import { hasImageMagicBytes, isAllowedImageType, PHOTO_MAX_BYTES } from "@/app/utils/memberPhotoCommit";

/**
 * A song's album cover (`post.albumArt`, ADR-0088) from the admin's song form: «Nueva canción» and
 * «Editar canción» send the picked image to `POST /api/content/posts/[id]/cover` AFTER the song itself
 * is saved. Before this, the form had no cover field and a song made in /admin had none until someone
 * uploaded one in the Studio (2026-12-10: Venid Fieles Todos and Ángeles Cantando Están).
 *
 * Its own route and its own writer, not a field of `songSaveCommit`'s JSON payload: that payload is
 * shared by the web form, the iPhone and the chat (`create_song`/`save_song_edits`), and a file is
 * multipart. Uploading first and passing an asset id would leave an orphan asset whenever the song
 * save is refused. The checks are the member photo's (5 MB, JPEG/PNG/WebP/GIF by type AND magic bytes).
 *
 * The caller pins the id to a song first (`storedRevisionOfType(id, "post")`, W9). The patch `set`s
 * the one field, so a concurrent edit of the song's other fields is untouched, and no revision pin is
 * needed. Sends nothing; listed in `DELIVERY_CAPABLE_IMPORTS` only because every `*Commit` is.
 */

export type SongCoverRefusal = "no_file" | "too_large" | "bad_type" | "bad_content";

export const SONG_COVER_ERROR: Record<SongCoverRefusal, { status: number; error: string }> = {
  no_file: { status: 400, error: "No se recibió ninguna imagen." },
  too_large: { status: 413, error: "La portada no puede superar 5 MB." },
  bad_type: { status: 415, error: "La portada debe ser JPEG, PNG, WebP o GIF." },
  bad_content: { status: 415, error: "El archivo no es una imagen válida." },
};

export async function setSongCover(
  songId: string,
  file: File | null,
): Promise<{ ok: true; coverUrl: string } | { ok: false; code: SongCoverRefusal }> {
  if (!file || typeof file === "string") return { ok: false, code: "no_file" };
  // The client's claims first, before anything is read into memory.
  if (file.size > PHOTO_MAX_BYTES) return { ok: false, code: "too_large" };
  if (!isAllowedImageType(file.type)) return { ok: false, code: "bad_type" };

  const buffer = Buffer.from(await file.arrayBuffer());
  // The bytes are the truth: a spoofed size or type is caught here.
  if (buffer.length > PHOTO_MAX_BYTES) return { ok: false, code: "too_large" };
  if (!hasImageMagicBytes(buffer)) return { ok: false, code: "bad_content" };

  const asset = await writeClient.assets.upload("image", buffer, {
    filename: file.name,
    contentType: file.type,
  });

  await writeClient
    .patch(songId)
    .set({ albumArt: { _type: "image", asset: { _type: "reference", _ref: asset._id } } })
    .commit();

  // The cover is drawn on the library and the song page, and on every setlist row that holds the song.
  revalidateSongViews();
  revalidateServiceViews();
  return { ok: true, coverUrl: asset.url };
}

/**
 * The automatic cover (`songCoverLookup.ts`): bytes the server downloaded, stored only when the song
 * still has no cover. Someone may have picked one by hand while the lookup ran (the admin form uploads
 * right after the create), and a cover chosen by a person always wins: the read just before the
 * upload skips the work, and `setIfMissing` keeps a cover that landed after that read.
 */
export async function setSongCoverIfMissing(
  songId: string,
  buffer: Buffer,
  filename: string,
  contentType: string,
): Promise<"set" | "has_cover" | "failed"> {
  if (buffer.length > PHOTO_MAX_BYTES || !hasImageMagicBytes(buffer) || !isAllowedImageType(contentType)) return "failed";
  const now = await writeClient.fetch<{ hasCover: boolean } | null>(
    `*[_id == $id && _type == "post"][0]{ "hasCover": defined(albumArt.asset) }`,
    { id: songId },
  );
  if (!now) return "failed";
  if (now.hasCover) return "has_cover";

  const asset = await writeClient.assets.upload("image", buffer, { filename, contentType });
  await writeClient
    .patch(songId)
    .setIfMissing({ albumArt: { _type: "image", asset: { _type: "reference", _ref: asset._id } } })
    .commit();

  revalidateSongViews();
  revalidateServiceViews();
  return "set";
}
