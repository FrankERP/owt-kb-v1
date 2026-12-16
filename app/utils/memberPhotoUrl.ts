// A member photo's URL (ADR-0095; plan 2026-12-16-member-private-data §5 R1 step 6).
//
// WHY a signed URL and not a Sanity asset: an asset URL on cdn.sanity.io is public forever and
// the asset document names the file. A moved member's photo lives in `memberPhoto.<id>`
// (dotted, tokened reads only), and the app serves it at `/api/member-photo/<key>`.
//
// WHY a random key and not the member id: ADR-0091 keeps member ids off the native wire. The
// writer mints a fresh key for every photo, so an old URL stops working when the photo changes.
//
// WHY a signature on top of the random key: the key alone would be a bearer secret that never
// expires once a URL is copied. The signature carries an expiry, at the end of the next fixed
// 7-day bucket from the Unix epoch, so a URL stays the same for a week (browsers and apps cache
// it) and always has at least 7 days left, longer than any ISR page (3600 s).
//
// WHY its own secret: rotating it must not sign everyone out, and rotating NEXTAUTH_SECRET must
// not break photos (docs/SECRETS.md). Without the secret, uploaded photos fall back to the
// Google photo and then initials; the route answers 503.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { canonicalOrigin } from "../mcp/oauth/origin";
import type { RawMemberPhoto } from "./memberPrivateGroq";

export const MIN_PHOTO_SECRET_BYTES = 32;
export const PHOTO_BUCKET_SECONDS = 7 * 24 * 3600;
export const PHOTO_ROUTE_PATH = "/api/member-photo";

/** 22 base64url characters: what `randomBytes(16).toString("base64url")` gives. */
export const PHOTO_KEY_RE = /^[A-Za-z0-9_-]{22}$/;
export const PHOTO_V_RE = /^[0-9a-f]{12}$/;
export const PHOTO_SIG_RE = /^[A-Za-z0-9_-]{43}$/;
export const PHOTO_EXPIRY_RE = /^[1-9][0-9]{0,11}$/;

export type PhotoEnv = Readonly<Record<string, string | undefined>>;

/** The derived signing key, or null when the secret is missing or short. */
export function photoSigningKey(env: PhotoEnv = process.env): Buffer | null {
  const secret = env.MEMBER_PHOTO_URL_SECRET;
  if (!secret || Buffer.byteLength(secret, "utf8") < MIN_PHOTO_SECRET_BYTES) return null;
  return createHmac("sha256", secret).update("photo-url-key").digest();
}

/** The first 12 hex characters of the photo's sha256: the URL's version tag. */
export function photoVersion(sha256: string): string {
  return sha256.slice(0, 12).toLowerCase();
}

/** The end of the NEXT fixed 7-day bucket, in Unix seconds. */
export function photoExpiry(nowMs: number = Date.now()): number {
  const now = Math.floor(nowMs / 1000);
  return (Math.floor(now / PHOTO_BUCKET_SECONDS) + 2) * PHOTO_BUCKET_SECONDS;
}

export function signPhoto(key: Buffer, photoKey: string, v: string, e: number): string {
  return createHmac("sha256", key).update(`${photoKey}|${v}|${e}`).digest("base64url");
}

/** Signed, absolute URL of an uploaded photo, or null without the secret or origin. */
export function signedPhotoUrl(
  photoKey: string,
  sha256: string,
  env: PhotoEnv = process.env,
  nowMs: number = Date.now(),
): string | null {
  const key = photoSigningKey(env);
  const origin = canonicalOrigin(env);
  if (!key || !origin || !PHOTO_KEY_RE.test(photoKey) || !/^[0-9a-f]{64}$/i.test(sha256)) return null;
  const v = photoVersion(sha256);
  const e = photoExpiry(nowMs);
  const s = signPhoto(key, photoKey, v, e);
  return `${origin}${PHOTO_ROUTE_PATH}/${photoKey}?v=${v}&e=${e}&s=${s}`;
}

export type PhotoCheck = { ok: true; v: string } | { ok: false };

/** The route's check, before any read: shape, signature (constant time), then expiry. */
export function verifyPhotoRequest(
  photoKey: string,
  params: URLSearchParams,
  env: PhotoEnv = process.env,
  nowMs: number = Date.now(),
): PhotoCheck {
  const key = photoSigningKey(env);
  if (!key) return { ok: false };
  const v = params.get("v") ?? "";
  const e = params.get("e") ?? "";
  const s = params.get("s") ?? "";
  if (!PHOTO_KEY_RE.test(photoKey) || !PHOTO_V_RE.test(v) || !PHOTO_EXPIRY_RE.test(e) || !PHOTO_SIG_RE.test(s)) {
    return { ok: false };
  }
  const expected = Buffer.from(signPhoto(key, photoKey, v, Number(e)), "utf8");
  const given = Buffer.from(s, "utf8");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false };
  if (Number(e) * 1000 <= nowMs) return { ok: false };
  return { ok: true, v };
}

/**
 * The photo URL of a member row projected with `MEMBER_PHOTO`, in this order: the signed URL
 * of an uploaded photo, the public asset URL of a not-moved member (R1 only), the Google photo,
 * then null (initials). Needs no member id, so native rows carry none.
 */
export function memberPhotoUrl(row: RawMemberPhoto | null | undefined, env: PhotoEnv = process.env): string | null {
  if (!row) return null;
  if (row._photoSha && row._photoKey) {
    const signed = signedPhotoUrl(row._photoKey, row._photoSha, env);
    if (signed) return signed;
  }
  if (row._photoAssetUrl) return row._photoAssetUrl;
  return row.googlePhotoUrl || null;
}

/** The stable path of the signed-in member's own avatar (session-gated, never expires). */
export const ME_AVATAR_PATH = "/api/me/avatar";

/**
 * The picture a session carries (plan §5 R1 step 6). A session lives 7 days and NextAuth copies
 * the picture into it once, so it must not be a signed URL that expires: a member with an uploaded
 * photo (moved or not) gets the stable `/api/me/avatar`, anyone else the Google photo or nothing.
 */
export function sessionPicture(row: RawMemberPhoto | null | undefined): string | null {
  if (!row) return null;
  if ((row._photoSha && row._photoKey) || row._photoAssetUrl) return ME_AVATAR_PATH;
  return row.googlePhotoUrl || null;
}

/**
 * A picture that a session made before R1 may hold: the public asset URL, which `purge` removes.
 * The `jwt` callback swaps it for `/api/me/avatar`.
 */
export function isLegacyAssetPicture(picture: unknown): boolean {
  if (typeof picture !== "string") return false;
  try {
    return new URL(picture).hostname === "cdn.sanity.io";
  } catch {
    return false;
  }
}

/** Strip the raw photo keys from a row and add `photoUrl`, keeping every other field. */
export function withPhotoUrl<T extends RawMemberPhoto>(
  row: T,
  env: PhotoEnv = process.env,
): Omit<T, "_photoKey" | "_photoSha" | "_photoAssetUrl"> & { photoUrl: string | null } {
  const { _photoKey, _photoSha, _photoAssetUrl, ...rest } = row;
  void _photoKey;
  void _photoSha;
  void _photoAssetUrl;
  return { ...rest, photoUrl: memberPhotoUrl(row, env) };
}

/** True for the object `MEMBER_PHOTO_VALUE` projects. */
function isPhotoValue(v: unknown): v is RawMemberPhoto & { _photoValue: true; _photoGoogle?: string | null } {
  return !!v && typeof v === "object" && (v as { _photoValue?: unknown })._photoValue === true;
}

/**
 * Replace every `MEMBER_PHOTO_VALUE` object in a fetched result (at any depth) with its URL, or null.
 * Typed as the identity: callers type the fetch with the final shape and resolve at once.
 */
export function resolveMemberPhotos<T>(data: T, env: PhotoEnv = process.env): T {
  const walk = (v: unknown): unknown => {
    if (isPhotoValue(v)) {
      return memberPhotoUrl({ _photoKey: v._photoKey, _photoSha: v._photoSha, _photoAssetUrl: v._photoAssetUrl, googlePhotoUrl: v._photoGoogle }, env);
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = walk(x);
      return out;
    }
    return v;
  };
  return walk(data) as T;
}

/** sha256 hex of bytes (the photo writer and the route agree on this). */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
