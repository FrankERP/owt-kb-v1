import "server-only";

import { after } from "next/server";
import { serverClient } from "@/sanity/lib/serverClient";
import { normalizeText } from "@/app/utils/normalizeText";
import { currentVerificationRun } from "@/app/utils/srVerificationRunContext";
import { setSongCoverIfMissing } from "@/app/utils/songCoverCommit";
import { COVER_MAX_BYTES } from "@/app/utils/songCoverUpload";

/**
 * Finds a new song's album cover by itself (Frank, 2026-12-10: «Quiero que cada que se agregue una
 * canción se busque su imagen automáticamente»). `createSong` schedules it after every create, so the
 * three doors that make a song (/admin's «Nueva canción», the iPhone, the chat's `create_song`) all get
 * it, and none of them waits for it: it runs in `after()`, past the response.
 *
 * MultiTracks comes first (Frank, 2026-12-11: «MultiTracks primero»), because the covers loaded by hand
 * came from there (ADR-0088). It has no public API, so the lookup reads its song search page
 * (`/songs/?s=`), the same list a visitor sees, and takes the album id from each row's picture. That
 * page can change without notice; when it does, the rows stop parsing and Deezer's public search
 * (`api.deezer.com/search`, no key) answers instead. A song stays without a cover when neither
 * matches, and anyone can set or replace one in /admin › Canciones or the Studio.
 *
 * A match must be the same song by the same artist, not just the first hit: the title as stored
 * («Venid Fieles Todos (Oh Come All Ye Faithful)») is searched by its Spanish part first, so the
 * Spanish release wins when there is one, then by the English part. Every failure (no artist, no
 * match, the network, a bad image) ends quietly with no cover; the song itself is already saved.
 */

const SEARCH_URL = "https://api.deezer.com/search";
const MT_SEARCH_URL = "https://www.multitracks.com/songs/";
const MT_IMAGE_HOST = "multitracks.blob.core.windows.net";
/** The largest album picture MultiTracks serves, then the size its song pages share. */
const MT_IMAGE_SIZES = [568, 520] as const;
const TIMEOUT_MS = 8000;
/** The whole lookup stops here, well inside the slowest door's 60 s. */
const TOTAL_MS = 40_000;
/** At most this many searches per source and song. */
const MAX_MT_SEARCHES = 2;
const MAX_SEARCHES = 3;
/** A search page past this size is not a search page. */
const MT_PAGE_MAX_BYTES = 2 * 1024 * 1024;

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
 * Whether a found track is this song by one of its artists: the same title once a «(Live)» or
 * «- En Vivo» is cut from both, and an artist that names one of the song's artists.
 */
export function sameSong(gotTitle: unknown, gotArtist: unknown, title: string, artists: readonly string[]): boolean {
  const want = foldForMatch(baseTitle(title));
  const wantArtists = artists.map(foldForMatch).filter(Boolean);
  if (!want || !wantArtists.length) return false;
  const got = typeof gotTitle === "string" ? foldForMatch(baseTitle(gotTitle)) : "";
  const by = typeof gotArtist === "string" ? foldForMatch(gotArtist) : "";
  if (!got || !by || got !== want) return false;
  // Whole words: «Hillsong Worship» meets «Hillsong Worship & Brooke Ligertwood», but «Tú» never meets «Tú Eres Rey».
  return wantArtists.some((a) => ` ${by} `.includes(` ${a} `) || ` ${a} `.includes(` ${by} `));
}

/** The cover of the first Deezer track that is this song. */
export function pickCover(tracks: readonly DeezerTrack[], title: string, artists: readonly string[]): string | null {
  for (const t of tracks) {
    if (!sameSong(t.title, t.artist?.name, title, artists)) continue;
    const cover = [t.album?.cover_xl, t.album?.cover_big].find(isDeezerImageUrl);
    if (cover) return cover;
  }
  return null;
}

export interface MultitracksRow {
  title: string;
  artist: string;
  albumId: string;
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", hellip: "…",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú", ntilde: "ñ", uuml: "ü",
  Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", Ntilde: "Ñ", Uuml: "Ü",
};

/** The few HTML entities a song row can carry; anything else is left as written. */
export function decodeHtml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e] ?? ENTITIES[e.toLowerCase()] ?? m;
  });
}

/**
 * The rows of a MultiTracks song search page: each row's title, artist and the album id in its
 * picture's address (`…/images/albums/40/2796.jpg`). A row missing any of the three is skipped.
 */
export function parseMultitracksRows(html: string): MultitracksRow[] {
  const rows: MultitracksRow[] = [];
  for (const block of html.split(/<li\s+class="song-list--item(?=[\s"])/).slice(1)) {
    const albumId = /multitracks\.blob\.core\.windows\.net\/public\/images\/albums\/\d+\/(\d+)\.jpg/.exec(block)?.[1];
    const title = /class="song-list--item--title"[^>]*>([^<]*)</.exec(block)?.[1];
    const artist = /class="song-list--item--artist"[^>]*>([^<]*)</.exec(block)?.[1];
    if (!albumId || !title || !artist) continue;
    rows.push({ title: decodeHtml(title).trim(), artist: decodeHtml(artist).trim(), albumId });
  }
  return rows;
}

/** The addresses of a MultiTracks album's picture, largest first. Only digits make an album id. */
export function multitracksImageUrls(albumId: string): string[] {
  if (!/^\d{1,9}$/.test(albumId)) return [];
  return MT_IMAGE_SIZES.map((size) => `https://${MT_IMAGE_HOST}/public/images/albums/${size}/${albumId}.jpg`);
}

/** The first row that is this song by one of its artists. */
export function pickMultitracksAlbum(rows: readonly MultitracksRow[], title: string, artists: readonly string[]): string | null {
  return rows.find((r) => sameSong(r.title, r.artist, title, artists))?.albumId ?? null;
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

/** A deadline shared by every request of one lookup. */
function timer(totalMs: number) {
  const end = Date.now() + totalMs;
  return {
    left: () => end - Date.now(),
    signal: () => AbortSignal.timeout(Math.max(1, Math.min(TIMEOUT_MS, end - Date.now()))),
  };
}
type Timer = ReturnType<typeof timer>;

/**
 * The searches to try, in order: every title with the first artist, then with the next one, so the
 * Spanish and the English title are both tried before the caps run out on a song with many artists.
 */
export function searchPairs(titles: readonly string[], artists: readonly string[]): [title: string, artist: string][] {
  return artists.flatMap((artist) => titles.map((title): [string, string] => [title, artist]));
}

/** A response body read up to `max` bytes; null (and the rest dropped) past that. */
export async function readCapped(res: Response, max: number): Promise<Uint8Array | null> {
  if (Number(res.headers.get("content-length") ?? 0) > max) {
    await res.body?.cancel().catch(() => {});
    return null;
  }
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

async function skip(res: Response): Promise<void> {
  await res.body?.cancel().catch(() => {});
}

/** A source's picture addresses for the song, best first; [] when it has no match. */
type Source = (f: typeof fetch, t: Timer, titles: readonly string[], artists: readonly string[], onError: (err: unknown) => void) => Promise<string[]>;

const multitracks: Source = async (f, t, titles, artists, onError) => {
  for (const [title, artist] of searchPairs(titles, artists).slice(0, MAX_MT_SEARCHES)) {
    if (t.left() <= 0) return [];
    try {
      const res = await f(`${MT_SEARCH_URL}?${new URLSearchParams({ s: `${title} ${artist}`, order: "pop" })}`, {
        signal: t.signal(),
        headers: { accept: "text/html" },
      });
      // A redirect is followed, but only a page that ends on MultiTracks itself is read.
      const landed = res.url ? new URL(res.url).hostname : "www.multitracks.com";
      if (!res.ok || landed !== "www.multitracks.com") {
        await skip(res);
        continue;
      }
      const page = await readCapped(res, MT_PAGE_MAX_BYTES);
      if (!page) continue;
      const albumId = pickMultitracksAlbum(parseMultitracksRows(new TextDecoder().decode(page)), title, artists);
      if (albumId) return multitracksImageUrls(albumId);
    } catch (err) {
      onError(err);
    }
  }
  return [];
};

const deezer: Source = async (f, t, titles, artists, onError) => {
  for (const [title, artist] of searchPairs(titles, artists).slice(0, MAX_SEARCHES)) {
    if (t.left() <= 0) return [];
    try {
      const q = `artist:"${artist.replace(/"/g, "")}" track:"${title.replace(/"/g, "")}"`;
      const res = await f(`${SEARCH_URL}?${new URLSearchParams({ q, limit: "10" })}`, { signal: t.signal() });
      if (!res.ok) {
        await skip(res);
        continue;
      }
      const body = (await res.json()) as { data?: unknown };
      const url = pickCover(Array.isArray(body.data) ? (body.data as DeezerTrack[]) : [], title, artists);
      if (url) return [url];
    } catch (err) {
      onError(err);
    }
  }
  return [];
};

/** Only these hosts' pictures are ever downloaded. */
function isAllowedImageUrl(url: string): boolean {
  if (isDeezerImageUrl(url)) return true;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === MT_IMAGE_HOST;
  } catch {
    return false;
  }
}

/**
 * The picture's type from its first bytes, since a storage host may label a JPEG
 * `application/octet-stream`; the header only when the bytes say nothing.
 */
export function sniffImageType(bytes: Uint8Array, header: string | null): string {
  const b = bytes;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return (header ?? "image/jpeg").split(";")[0].trim().toLowerCase();
}

/** The picture, or null when it is missing, too big or from anywhere else. */
async function download(f: typeof fetch, t: Timer, url: string): Promise<{ buffer: Buffer; type: string } | null> {
  if (!isAllowedImageUrl(url) || t.left() <= 0) return null;
  // No redirects: the host check above is the only place the image may come from.
  const img = await f(url, { signal: t.signal(), redirect: "error" });
  if (!img.ok) {
    await skip(img);
    return null;
  }
  const bytes = await readCapped(img, COVER_MAX_BYTES);
  if (!bytes) return null;
  return { buffer: Buffer.from(bytes), type: sniffImageType(bytes, img.headers.get("content-type")) };
}

export type CoverLookupResult = "set" | "has_cover" | "no_song" | "no_artist" | "no_match" | "failed";

/**
 * Looks up and stores the cover of song `id`, unless it already has one: MultiTracks first, then
 * Deezer. A source that errors or whose picture won't download hands over to the next. Never throws.
 */
export async function findSongCover(id: string, deps: CoverLookupDeps = defaultDeps(), totalMs = TOTAL_MS): Promise<CoverLookupResult> {
  try {
    const song = await deps.readSong(id);
    if (!song?.title) return "no_song";
    if (song.hasCover) return "has_cover";
    const artists = [...new Set(song.artists.map((a) => a?.trim()).filter((a): a is string => !!a))];
    if (!artists.length) return "no_artist";

    const t = timer(totalMs);
    const titles = titleCandidates(song.title);
    let failed = false;
    for (const [name, source] of [["multitracks", multitracks], ["deezer", deezer]] as const) {
      const urls = await source(deps.fetch, t, titles, artists, (err) => {
        failed = true;
        console.warn(`[song-cover-lookup] ${name} search failed`, id, err instanceof Error ? err.message : err);
      });
      for (const url of urls) {
        let img: Awaited<ReturnType<typeof download>> = null;
        try {
          img = await download(deps.fetch, t, url);
        } catch (err) {
          console.warn(`[song-cover-lookup] ${name} image failed`, id, err instanceof Error ? err.message : err);
        }
        if (img) {
          // A picture the store refuses (not an image after all) hands over to the next one.
          const stored = await deps.store(id, img.buffer, "cover.jpg", img.type);
          if (stored !== "failed") return stored;
        }
        failed = true;
      }
    }
    return failed ? "failed" : "no_match";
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
