import "server-only";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import sharp from "sharp";
import { revalidateServiceViews } from "@/app/utils/revalidate";
import { sha256Hex, signedPhotoUrl } from "@/app/utils/memberPhotoUrl";
import { commitMemberPhoto, locateMember, type PreparedMemberPhoto } from "@/app/utils/memberPrivateWrite";

/**
 * A member's own profile photo — moved verbatim out of `POST /api/me/photo` (N-PF1 D1); called by
 * that route and by the native app's `POST /api/app/v1/me/photo`. The caller authenticates, parses
 * the multipart body and passes the `photo` part (or null) with the member id from its own session.
 *
 * The admin's writer of `profilePhoto` lives here too: {@link setMemberPhoto} (N-PE1 D9), with its own
 * refusals; `setOwnPhoto` is untouched by it. Sends nothing; listed in `DELIVERY_CAPABLE_IMPORTS` only because every
 * `*Commit` is.
 */

export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

/** The client-reported types a photo or a song cover may claim (the bytes are checked separately). */
export function isAllowedImageType(type: string): boolean {
  return ALLOWED_MIME.has(type);
}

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

/** The longest side of a stored photo, in px: an avatar never draws larger. */
export const PHOTO_MAX_SIDE = 512;

/** The refusal of a not-moved member's upload during R1 (ADR-0095 I8). Promises no time. */
export const PHOTO_PAUSED_MESSAGE = "El cambio de foto está en pausa por mantenimiento.";

/**
 * The stored form of an uploaded photo (ADR-0095 §3): a JPEG of at most 512 px on its long side,
 * quality 80, turned upright by its EXIF orientation, with no metadata (sharp drops it unless asked
 * to keep it, so no location or camera data is stored). A fresh random URL key every time, so an old
 * photo URL stops working when the photo changes.
 */
export async function prepareMemberPhoto(input: Buffer): Promise<PreparedMemberPhoto> {
  const jpeg = await sharp(input, { failOn: "error" })
    .rotate()
    .resize(PHOTO_MAX_SIDE, PHOTO_MAX_SIDE, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 80 })
    .toBuffer();
  return { key: randomBytes(16).toString("base64url"), sha256: sha256Hex(jpeg), data: jpeg.toString("base64"), contentType: "image/jpeg" };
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

  let prepared: PreparedMemberPhoto;
  try {
    prepared = await prepareMemberPhoto(buffer);
  } catch {
    return { status: 415, body: { error: "El archivo no es una imagen válida." } };
  }
  const res = await commitMemberPhoto(memberId, prepared);
  if (!res.ok) {
    if (res.reason === "not_found") return { status: 404, body: { error: "Not found" } };
    if (res.reason === "paused") return { status: 409, body: { error: PHOTO_PAUSED_MESSAGE, code: "photo_paused" } };
    return { status: 409, body: { error: "Tu cuenta cambió mientras guardabas. Intenta de nuevo." } };
  }

  // Avatar surfaces on ISR schedule/home/me views.
  revalidateServiceViews();
  revalidatePath("/me");

  return { status: 200, body: { photoUrl: signedPhotoUrl(res.key, res.sha256) } };
}

/** `member_deleted`: AD1 D4, the person deleted their own account; the placeholder never gets a photo back. */
export type MemberPhotoRefusal = "no_file" | "too_large" | "bad_type" | "bad_content" | "paused" | "gone" | "changed" | "member_deleted";

/**
 * A super-admin sets ANOTHER member's photo (N-PE1 D9) — the body of `POST /api/admin/members/[id]/photo`
 * after its type pin, moved here; called by that route and by the native app's
 * `POST /api/app/v1/admin/people/[token]/photo`. Both callers pin the id to a member FIRST
 * (`storedRevisionOfType`, 404 before the body is read: `typePinnedWriters.test.ts`). It answers refusal
 * CODES: the web route maps them to its English answers byte for byte, the app door to Spanish words.
 * Unlike the old route it revalidates the views that draw an avatar (CLAUDE.md «Cache»), the one
 * deliberate change.
 */
export async function setMemberPhoto(
  memberId: string,
  file: File | null,
): Promise<{ ok: true; photoUrl: string | null } | { ok: false; code: MemberPhotoRefusal }> {
  // AD1 D4: refused before anything is read or uploaded. `commitMemberPhoto` also refuses a deleted
  // location (as not found); this check is what gives the admin the words.
  if ((await locateMember(memberId))?.deleted) return { ok: false, code: "member_deleted" };
  if (!file) return { ok: false, code: "no_file" };
  // Size check before reading into memory.
  if (file.size > PHOTO_MAX_BYTES) return { ok: false, code: "too_large" };
  // MIME type whitelist (client-reported).
  if (!ALLOWED_MIME.has(file.type)) return { ok: false, code: "bad_type" };

  const buffer = Buffer.from(await file.arrayBuffer());
  // Secondary size check after reading (in case file.size was spoofed).
  if (buffer.length > PHOTO_MAX_BYTES) return { ok: false, code: "too_large" };
  // Magic-byte validation — reject files that lie about their type.
  if (!hasImageMagicBytes(buffer)) return { ok: false, code: "bad_content" };

  let prepared: PreparedMemberPhoto;
  try {
    prepared = await prepareMemberPhoto(buffer);
  } catch {
    return { ok: false, code: "bad_content" };
  }
  const res = await commitMemberPhoto(memberId, prepared);
  if (!res.ok) return { ok: false, code: res.reason === "not_found" ? "gone" : res.reason === "paused" ? "paused" : "changed" };

  revalidateServiceViews();
  revalidatePath("/me");
  return { ok: true, photoUrl: signedPhotoUrl(res.key, res.sha256) };
}
