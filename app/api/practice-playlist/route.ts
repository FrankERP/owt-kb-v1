import { NextRequest, NextResponse } from "next/server";
import { requireMinistryMember } from "@/app/utils/authGuards";
import { client } from "@/sanity/lib/client";
import { practicePlaylist } from "@/app/utils/practiceVideo";

// Builds an ad-hoc YouTube playlist URL from a setlist's song videos, so members
// can practice the whole set in one tap. Uses YouTube's no-auth watch_videos URL.

export async function POST(req: NextRequest) {
  // Worship membership: this reads the worship song catalog by id.
  const worship = await requireMinistryMember("worship");
  if (!worship) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { ids, mode } = (await req.json()) as { ids?: string[]; mode?: "musica" | "letras" };
  const pickMode: "musica" | "letras" = mode === "letras" ? "letras" : "musica";
  if (!Array.isArray(ids) || ids.length === 0) {
    return NextResponse.json({ url: null, count: 0 });
  }

  const songs = await client.fetch<
    { _id: string; musicalReferenceUrl?: string; lyricsVideoUrl?: string; referenceLinks?: { url: string }[]; tutorials2?: { url: string }[] }[]
  >(
    `*[_type == "post" && _id in $ids]{ _id, musicalReferenceUrl, lyricsVideoUrl, referenceLinks[]{url}, tutorials2[]{url} }`,
    { ids }
  );

  // One video per song, in setlist order: "musica" -> musical reference, "letras" -> lyrics video
  // (falling back to the musical reference), each falling back to legacy referenceLinks/tutorials2.
  return NextResponse.json(practicePlaylist(songs, ids, pickMode) ?? { url: null, count: 0 });
}
