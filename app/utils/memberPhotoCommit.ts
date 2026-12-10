import "server-only";

import { revalidatePath } from "next/cache";
import { writeClient } from "@/sanity/lib/serverClient";
import { revalidateServiceViews } from "@/app/utils/revalidate";

/**
 * A member's own profile photo — moved verbatim out of `POST /api/me/photo` (N-PF1 D1); called by
 * that route and by the native app's `POST /api/app/v1/me/photo`. The caller authenticates, parses
 * the multipart body and passes the `photo` part (or null) with the member id from its own session.
 *
 * Not the only writer of `profilePhoto`: the admin's `/api/admin/members/[id]/photo` writes it too,
 * and is untouched here. Sends nothing; listed in `DELIVERY_CAPABLE_IMPORTS` only because every
 * `*Commit` is.
 */

export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

export function hasImageMagicBytes(buf: Buffer): boolean {
  if (buf.length < 4) return false;
  const [b0, b1, b2, b3] = [buf[0], buf[1], buf[2], buf[3]];
  const isJpeg = b0 === 0xff && b1 === 0xd8 && b2 === 0xff;
  const isPng  = b0 === 0x89 && b1 === 0x50 && b2 === 0x4e && b3 === 0x47;
  const isGif  = b0 === 0x47 && b1 === 0x49 && b2 === 0x46 && b3 === 0x38;
  const isWebp = buf.length >= 12 &&
    b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50;
  return isJpeg || isPng || isGif || isWebp;
}

export interface PhotoOutcome {
  status: number;
  body: Record<string, unknown>;
}

export async function setOwnPhoto(memberId: string, file: File | null): Promise<PhotoOutcome> {
  if (!file) return { status: 400, body: { error: "No file provided" } };
  if (file.size > PHOTO_MAX_BYTES) {
    return { status: 413, body: { error: "La imagen no puede superar 5 MB." } };
  }
  if (!ALLOWED_MIME.has(file.type)) {
    return { status: 415, body: { error: "Solo se permiten JPEG, PNG, WebP y GIF." } };
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  // `file.size` is the client's claim; the bytes are the truth.
  if (buffer.length > PHOTO_MAX_BYTES) {
    return { status: 413, body: { error: "La imagen no puede superar 5 MB." } };
  }
  // The MIME type is the client's claim too; the magic bytes are checked.
  if (!hasImageMagicBytes(buffer)) {
    return { status: 415, body: { error: "El archivo no es una imagen válida." } };
  }

  const asset = await writeClient.assets.upload("image", buffer, {
    filename: file.name,
    contentType: file.type,
  });

  await writeClient
    .patch(memberId)
    .set({ profilePhoto: { _type: "image", asset: { _type: "reference", _ref: asset._id } } })
    .commit();

  // Avatar surfaces on ISR schedule/home/me views.
  revalidateServiceViews();
  revalidatePath("/me");

  return { status: 200, body: { photoUrl: asset.url } };
}
