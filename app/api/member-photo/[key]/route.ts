import { NextRequest } from "next/server";

import { serverClient } from "@/sanity/lib/serverClient";
import { photoSigningKey, photoVersion, sha256Hex, verifyPhotoRequest } from "@/app/utils/memberPhotoUrl";

/**
 * GET /api/member-photo/<key>?v=&e=&s= — an uploaded member photo, served from the dotted
 * `memberPhoto.<id>` document (plan 2026-12-16-member-private-data §5 R1 step 6).
 *
 * PUBLIC: the iPhone and Android apps load photos with no cookie, so the path is excluded from the
 * `proxy.ts` matcher (like the calendar feed, ADR-0057) and this handler is its own gate. The order
 * is the contract:
 *
 *   secret configured → shapes + signature (constant time, NO I/O) → expiry → one tokened read
 *   → `v` matches the stored sha256 → the bytes.
 *
 * A caller without a valid signature costs one HMAC and zero Sanity requests (the dataset is on the
 * Free plan and shared with production). Every refusal after the configuration check is the same 404
 * with no detail, so the route never says whether a key exists.
 *
 * WHY not `next/image`: the optimizer would fetch this URL server-side and cache the result under
 * its own key, outliving the signature's expiry; the web renders it `unoptimized`.
 */
export const dynamic = "force-dynamic";

const plain = (body: string, status: number) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
const NOT_FOUND = () => plain("Not found", 404);

type StoredPhoto = { data?: unknown; sha256?: unknown; contentType?: unknown } | null;

export async function GET(req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  if (!photoSigningKey()) return plain("Unavailable", 503);

  const { key } = await params;
  const now = Date.now();
  const check = verifyPhotoRequest(key, req.nextUrl.searchParams, process.env, now);
  if (!check.ok) return NOT_FOUND();

  let stored: StoredPhoto;
  try {
    stored = await serverClient.fetch<StoredPhoto>(
      `*[_type == "memberPhoto" && key == $key][0]{ data, sha256, contentType }`,
      { key },
      { cache: "no-store" },
    );
  } catch {
    return plain("Unavailable", 503);
  }
  if (!stored || typeof stored.data !== "string" || typeof stored.sha256 !== "string") return NOT_FOUND();
  if (photoVersion(stored.sha256) !== check.v) return NOT_FOUND();

  const bytes = Buffer.from(stored.data, "base64");
  // The stored hash is the writer's word; recompute it so a damaged document never serves.
  if (sha256Hex(bytes) !== stored.sha256.toLowerCase()) return NOT_FOUND();

  const e = Number(req.nextUrl.searchParams.get("e"));
  const maxAge = Math.max(0, Math.floor(e - now / 1000));
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      "Content-Type": "image/jpeg",
      "Content-Length": String(bytes.length),
      "Cache-Control": `private, max-age=${maxAge}`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
