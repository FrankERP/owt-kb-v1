export type PracticeSong = {
  musicalReferenceUrl?: string | null;
  lyricsVideoUrl?: string | null;
  referenceLinks?: Array<{ url?: string | null } | null> | null;
  tutorials2?: Array<{ url?: string | null } | null> | null;
};

export function pickPracticeVideoUrl(song: PracticeSong, mode: "musica" | "letras"): string | null {
  const legacy = [...(song.referenceLinks ?? []), ...(song.tutorials2 ?? [])].map((l) => l?.url);
  const musical = song.musicalReferenceUrl ?? legacy[0] ?? null;
  if (mode === "letras") return song.lyricsVideoUrl ?? musical;
  return musical;
}

// Extract the 11-char YouTube video id from any common URL form. Handles the
// path-based forms (youtu.be/ID, /embed/ID, /shorts/ID) and the query form
// (watch?v=ID) even when `v` isn't the first query param (e.g. ?si=…&v=ID).
export function extractYouTubeId(url?: string | null): string | null {
  if (!url) return null;
  const path = url.match(/(?:youtu\.be\/|\/embed\/|\/shorts\/|\/live\/)([A-Za-z0-9_-]{11})/);
  if (path) return path[1];
  const query = url.match(/[?&]v=([A-Za-z0-9_-]{11})/);
  return query ? query[1] : null;
}

/**
 * A set's videos as one YouTube playlist, in setlist order: YouTube's own no-account `watch_videos`
 * address. One video per song, once each (two songs of a medley may share theirs); null when no song
 * has one. The web's `/api/practice-playlist` and the native apps' rehearsal door both answer this.
 */
export function practicePlaylist(
  songs: Array<PracticeSong & { _id: string }>,
  ids: string[],
  mode: "musica" | "letras",
): { url: string; count: number } | null {
  const byId = new Map(songs.map((s) => [s._id, s]));
  const videoIds: string[] = [];
  for (const id of ids) {
    const song = byId.get(id);
    const video = song ? extractYouTubeId(pickPracticeVideoUrl(song, mode)) : null;
    if (video && !videoIds.includes(video)) videoIds.push(video);
  }
  if (videoIds.length === 0) return null;
  return { url: `https://www.youtube.com/watch_videos?video_ids=${videoIds.slice(0, 50).join(",")}`, count: videoIds.length };
}
