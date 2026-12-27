// «Ensayar el setlist» with the rehearsal mixes (2026-10-22): the set's songs, in
// setlist order, as ONE queue for the app's player. Pure and neutral (no "use
// client", no client imports) so it is testable without a DOM and any surface
// may call it (ADR-0028).
//
// Per song the KEY is the set's (`play_key`, else the song's own key), resolved
// the way the song page resolves its dial: `mixesForKey` — the mixes in that key,
// or the NEAREST key's when that one was never rendered. The TRACK is either the
// full band or the member's instrument «al frente» (an UP mix), chosen ONCE for
// the whole set; a song with no mix for that instrument plays its full band
// rather than dropping out of the run. A song with no mixes at all is skipped —
// a gap in the run is better than a YouTube tab opening mid-rehearsal — and named
// in `skipped` so the member is told.
import type { RehearsalMix } from "@/app/utils/interface";
import { groupMixes, mixLabel, mixesForKey } from "@/app/utils/rehearsalMixes";

/** What the queue route sends per mix: no peaks, no envelope, no URL. */
export type QueueMix = Pick<RehearsalMix, "_key" | "kind" | "tone" | "family" | "track">;

export interface QueueSong {
  _id: string;
  title: string;
  slug?: { current?: string } | null;
  play_key?: string | null;
  key?: string | null;
}

/** Structurally `PlayerContext`'s `AudioTrack` — redeclared, not imported, so this
 *  module never reaches into a "use client" file. */
export interface QueueTrack {
  url: string;
  title: string;
  tone?: string;
  songTitle: string;
  songSlug: string;
}

/** The route every mix plays through (never cdn.sanity.io — decision D2). */
export function mixUrl(songId: string, mixKey: string): string {
  return `/api/audio/${encodeURIComponent(songId)}/${encodeURIComponent(mixKey)}`;
}

/**
 * `family` null = the full band. Otherwise an abletonnl family (`SEAT_TO_FAMILY`):
 * that family's first track in the chosen key, else the full band, else whatever
 * the key has first.
 */
export function pickQueueMix<M extends QueueMix>(mixes: M[], key: string | null | undefined, family: string | null): M | null {
  if (mixes.length === 0) return null;
  const inKey = mixesForKey(mixes, key).mixes;
  if (family) {
    const group = groupMixes(inKey).find((g) => g.family === family);
    if (group) return group.mixes[0];
  }
  return inKey.find((m) => m.kind === "full") ?? inKey[0] ?? null;
}

/**
 * The run itself: each song of the set with the mix it plays, in setlist order, and the songs
 * nothing was rendered for. The ONE rule behind the web's queue and the native apps' run
 * (`appRehearsal.ts`), which only differ in what they need to know of each track.
 */
export function pickRehearsalRun<S extends Pick<QueueSong, "_id" | "play_key" | "key">, M extends QueueMix>(
  songs: S[],
  mixesBySong: Record<string, M[] | undefined>,
  family: string | null,
): { picked: { song: S; mix: M; position: number }[]; skipped: S[] } {
  const picked: { song: S; mix: M; position: number }[] = [];
  const skipped: S[] = [];
  songs.forEach((song, position) => {
    const mix = pickQueueMix(mixesBySong[song._id] ?? [], song.play_key || song.key, family);
    if (mix) picked.push({ song, mix, position });
    else skipped.push(song);
  });
  return { picked, skipped };
}

export function buildRehearsalQueue(
  songs: QueueSong[],
  mixesBySong: Record<string, QueueMix[] | undefined>,
  family: string | null,
): { tracks: QueueTrack[]; skipped: string[] } {
  const { picked, skipped } = pickRehearsalRun(songs, mixesBySong, family);
  return {
    tracks: picked.map(({ song, mix }) => ({
      url: mixUrl(song._id, mix._key),
      title: mixLabel(mix),
      tone: mix.tone,
      songTitle: song.title,
      songSlug: song.slug?.current ?? "",
    })),
    skipped: skipped.map((song) => song.title),
  };
}
