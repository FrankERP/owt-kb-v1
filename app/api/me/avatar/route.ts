import { NextResponse } from "next/server";

import { serverClient } from "@/sanity/lib/serverClient";
import { requireActiveSession } from "@/app/utils/authGuards";
import { MEMBER_PHOTO, memberPhotoId, type RawMemberPhoto } from "@/app/utils/memberPrivateGroq";
import { sha256Hex } from "@/app/utils/memberPhotoUrl";

/**
 * GET /api/me/avatar — the signed-in member's own photo, at a path that never expires
 * (plan 2026-12-16-member-private-data §5 R1 step 6).
 *
 * WHY a stable path and not the signed URL: NextAuth copies the picture into the session once at
 * sign-in and the session rolls for 7 days, longer than a signed URL is guaranteed to live. The
 * navbar points here instead and this handler reads the photo fresh on every load.
 *
 * Answers, all with `Cache-Control: private, no-store` (a new upload shows on the next page load):
 *  - a moved member with an uploaded photo: the bytes from `memberPhoto.<id>`;
 *  - a member not moved yet whose photo is still the public asset: a 302 to that asset (R2 removes
 *    this branch, since after the move no member has one);
 *  - anyone else: 404, and the navbar falls back to initials.
 * Gated twice: by `proxy.ts` (not in its exclusions) and by `requireActiveSession` here.
 */
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };
const notFound = () => new NextResponse(null, { status: 404, headers: NO_STORE });

export async function GET() {
  const session = await requireActiveSession();
  const id = session?.user?.sanityId;
  if (!id) return new NextResponse(null, { status: 401, headers: NO_STORE });

  const row = await serverClient.fetch<RawMemberPhoto | null>(
    `*[_type == "teamMembers" && _id == $id][0]{ ${MEMBER_PHOTO} }`,
    { id },
    { cache: "no-store" },
  );
  if (!row) return notFound();

  if (row._photoKey && row._photoSha) {
    const photo = await serverClient.fetch<{ data?: unknown; sha256?: unknown } | null>(
      `*[_id == $pid && _type == "memberPhoto"][0]{ data, sha256 }`,
      { pid: memberPhotoId(id) },
      { cache: "no-store" },
    );
    if (!photo || typeof photo.data !== "string" || photo.sha256 !== row._photoSha) return notFound();
    const bytes = Buffer.from(photo.data, "base64");
    if (sha256Hex(bytes) !== row._photoSha.toLowerCase()) return notFound();
    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: { ...NO_STORE, "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff" },
    });
  }

  if (row._photoAssetUrl && isSanityCdn(row._photoAssetUrl)) {
    return new NextResponse(null, { status: 302, headers: { ...NO_STORE, Location: row._photoAssetUrl } });
  }
  return notFound();
}

function isSanityCdn(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "cdn.sanity.io";
  } catch {
    return false;
  }
}
