import "server-only";

import { after } from "next/server";
import { serverClient } from "@/sanity/lib/serverClient";
import { normalizeText } from "@/app/utils/normalizeText";
import { currentVerificationRun } from "@/app/utils/srVerificationRunContext";
import { setSongCoverIfMissing } from "@/app/utils/songCoverCommit";
import { PHOTO_MAX_BYTES } from "@/app/utils/memberPhotoCommit";

/**
 * Finds a new song's album cover by itself (Frank, 2026-12-10: «Quiero que cada que se agregue una
 * canción se busque su imagen automáticamente»). `createSong` schedules it after every create, so the
 * three doors that make a song (/admin's «Nueva canción», the iPhone, the chat's `create_song`) all get
 * it, and none of them waits for it: it runs in `after()`, past the response.
 *
 * The source is Deezer's public search (`api.deezer.com/search`, no key). MultiTracks, the source
 * Frank prefers for the covers loaded by hand (ADR-0088), has no public API; reading its pages from
 * the server would break whenever the site changes. A song stays without a cover when nothing matches,
 * and anyone can set or replace one in /admin › Canciones or the Studio.
 *
 * A match must be the same song by the same artist, not just the first hit: the title as stored
 * («Venid Fieles Todos (Oh Come All Ye Faithful)») is searched by its Spanish part first, so the
 * Spanish release wins when there is one, then by the English part. Every failure (no artist, no
 * match, the network, a bad image) ends quietly with no cover; the song itself is already saved.
 */

const SEARCH_URL = "https://api.deezer.com/search";
const TIMEOUT_MS = 8000;
/** At most this many searches per song, so the lookup ends well inside the slowest door's 60 s. */
const MAX_SEARCHES = 4;

export interface DeezerTrack {
  title?: unknown;
  artist?: { name?: unknown } | null;
  album?: { title?: unknown; cover_xl?: unknown; cover_big?: unknown } | null;
}

/** «A Ti Me Rindo (I Surrender)» → ["A Ti Me Rindo", "I Surrender"]; a plain title → [title]. */
export function titleCandidates(title: string): string[] {
  const t = title.trim();
  const m = /^(.+?)\s*\((.+)\)\s*$/.exec(t);
  const parts = m ? [m[1], m[2]] : [t];
  return [...new Set(parts.map((p) => p.trim()).filter(Boolean))];
}

/** Accents, case and punctuation folded, so «En Espíritu y En Verdad» meets «En Espiritu Y En Verdad». */
export function foldForMatch(s: string): string {
  return normalizeText(s).replace(/[^a-z0-9]+/g, " ").trim();
}

/** Deezer's image hosts, the only places the server will download a cover from. */
export function isDeezerImageUrl(url: unknown): url is string {
  if (typeof url !== "string") return false;
  try {
    const u = new URL(url);
    // `/cover//` is Deezer's blank placeholder for an album with no picture.
    return (
      u.protocol === "https:" &&
      (u.hostname === "dzcdn.net" || u.hostname.endsWith(".dzcdn.net")) &&
      !u.pathname.includes("/cover//")
    );
  } catch {
    return false;
  }
}

/** A title without what a release adds after it: «Tú (En Vivo)», «Tú [Live]», «Tú - En Vivo» → «Tú». */
export function baseTitle(title: string): string {
  return title.split(/\s*[([]|\s+-\s+/)[0].trim();
}

/**
 * The first track that is this song by one of its artists: the same title once a «(Live)» or
 * «- En Vivo» is cut from both, and an artist that names one of the song's artists.
 */
export function pickCover(tracks: readonly DeezerTrack[], title: string, artists: readonly string[]): string | null {
  const want = foldForMatch(baseTitle(title));
  const wantArtists = artists.map(foldForMatch).filter(Boolean);
  if (!want || !wantArtists.length) return null;
  for (const t of tracks) {
    const got = typeof t.title === "string" ? foldForMatch(baseTitle(t.title)) : "";
    const by = typeof t.artist?.name === "string" ? foldForMatch(t.artist.name) : "";
    if (!got || !by) continue;
    if (got !== want) continue;
    // Whole words: «Hillsong Worship» meets «Hillsong Worship & Brooke Ligertwood», but «Tú» never meets «Tú Eres Rey».
    if (!wantArtists.some((a) => ` ${by} `.includes(` ${a} `) || ` ${a} `.includes(` ${by} `))) continue;
    const cover = [t.album?.cover_xl, t.album?.cover_big].find(isDeezerImageUrl);
    if (cover) return cover;
  }
  return null;
}

export interface CoverLookupDeps {
  fetch: typeof fetch;
  readSong: (id: string) => Promise<{ title: string | null; artists: string[]; hasCover: boolean } | null>;
  store: typeof setSongCoverIfMissing;
}

const defaultDeps = (): CoverLookupDeps => ({
  fetch: (...a) => fetch(...a),
  readSong: (id) =>
    serverClient.fetch(
      // `author` is the linked artists' names joined by commas; it is read only for a song with no linked artist.
      `*[_id == $id && _type == "post"][0]{ title, "artists": select(count(authors[defined(@->name)]) > 0 => authors[defined(@->name)]->name, defined(author) => [author], []), "hasCover": defined(albumArt.asset) }`,
      { id },
    ),
  store: setSongCoverIfMissing,
});

async function search(f: typeof fetch, title: string, artist: string): Promise<DeezerTrack[]> {
  const q = `artist:"${artist.replace(/"/g, "")}" track:"${title.replace(/"/g, "")}"`;
  const res = await f(`${SEARCH_URL}?${new URLSearchParams({ q, limit: "10" })}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) return [];
  const body = (await res.json()) as { data?: unknown };
  return Array.isArray(body.data) ? (body.data as DeezerTrack[]) : [];
}

export type CoverLookupResult = "set" | "has_cover" | "no_song" | "no_artist" | "no_match" | "failed";

/** Looks up and stores the cover of song `id`, unless it already has one. Never throws. */
export async function findSongCover(id: string, deps: CoverLookupDeps = defaultDeps()): Promise<CoverLookupResult> {
  try {
    const song = await deps.readSong(id);
    if (!song?.title) return "no_song";
    if (song.hasCover) return "has_cover";
    const artists = [...new Set(song.artists.map((a) => a?.trim()).filter((a): a is string => !!a))];
    if (!artists.length) return "no_artist";

    let url: string | null = null;
    let searches = 0;
    outer: for (const title of titleCandidates(song.title)) {
      for (const artist of artists) {
        if (searches++ >= MAX_SEARCHES) break outer;
        url = pickCover(await search(deps.fetch, title, artist), title, artists);
        if (url) break outer;
      }
    }
    if (!url) return "no_match";

    // No redirects: the host check above is the only place the image may come from.
    const img = await deps.fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" });
    if (!img.ok) return "failed";
    if (Number(img.headers.get("content-length") ?? 0) > PHOTO_MAX_BYTES) return "failed";
    const buffer = Buffer.from(await img.arrayBuffer());
    const type = (img.headers.get("content-type") ?? "image/jpeg").split(";")[0].trim().toLowerCase();
    return await deps.store(id, buffer, "cover.jpg", type);
  } catch (err) {
    console.warn("[song-cover-lookup] failed", id, err instanceof Error ? err.message : err);
    return "failed";
  }
}

/**
 * Runs `findSongCover` after the response. Skipped inside a verification run (it would reach an
 * outside service and upload an image for a test song) and outside a request (scripts, tests),
 * where `after()` throws.
 */
export function scheduleSongCoverLookup(id: string): void {
  if (currentVerificationRun()) return;
  try {
    after(() => findSongCover(id).then(() => undefined));
  } catch {
    // No request scope: nothing to schedule on.
  }
}
