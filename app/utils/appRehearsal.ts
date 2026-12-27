// «Ensayar el setlist» in the native apps (ADR-0091): one service's rehearsal mixes as ONE run, in
// setlist order, and its videos as YouTube playlists. The web's `PracticePlaylistButton` builds the
// same two things in the browser; here the server builds them, so Swift and Kotlin never repeat the
// rules of which mix a song plays (`rehearsalQueue.ts`) or which video it shows (`practiceVideo.ts`).
//
// NEUTRAL module (no client, no I/O): the route reads and hands the rows over. No audio address
// travels: a track names its mix (`slug` + `key`), and the app asks
// `/api/app/v1/songs/[slug]/mixes/[key]` when it is about to play it (Frank, 2026-12-24).

import { normalizeSeatName } from "@/app/components/admin/seatModel";
import { HIDDEN_MIX_AUDIO_KEYS } from "./mixAudioPrivate";
import { practicePlaylist, type PracticeSong } from "./practiceVideo";
import { pickRehearsalRun } from "./rehearsalQueue";
import { FAMILY_LABEL, mixesForKey, mixLabel, SEAT_TO_FAMILY } from "./rehearsalMixes";
import { splitSongTitle } from "./songTitle";
import { mixBars, mixPeaks, playableMixes, type AppSongDetailRow } from "./appSongs";
import type { AppService, AppSong } from "./appServices";

/** The set's songs: what they can play and what they can show. No envelope: a song has forty mixes and a run plays one. */
export const APP_REHEARSAL_QUERY = `*[_type == "post" && _id in $ids]{
    _id, musicalReferenceUrl, lyricsVideoUrl, referenceLinks[]{ url }, tutorials2[]{ url },
    rehearsalMixes[]{ _key, kind, track, family, tone, "hasAudio": defined(audioFile.asset) },
    "hiddenAudioKeys": ${HIDDEN_MIX_AUDIO_KEYS}
  }`;

/** The envelopes of the mixes a run chose, once it has chosen them. */
export const APP_REHEARSAL_PEAKS_QUERY = `*[_type == "post" && _id in $ids]{
    "mixes": rehearsalMixes[_key in $keys]{ _key, peaks }
  }`;

export type AppRehearsalRow = PracticeSong & { _id: string } & Pick<AppSongDetailRow, "rehearsalMixes" | "hiddenAudioKeys">;
export type AppRehearsalPeaksRow = { mixes?: Array<{ _key?: string | null; peaks?: unknown } | null> | null } | null;

// ─── The wire shape (the apps decode exactly this) ──────────────────────────────

export type AppRehearsalTrack = {
  slug: string;
  /** Names the mix to the audio route. Not an address. */
  key: string;
  title: string;
  /** «Banda completa», or the track's name. */
  label: string;
  artist: string | null;
  cover: string | null;
  /** The key it sounds in; null when the stored row names none. */
  tone: string | null;
  /** The service's key, only when no mix sounds in it and the nearest stands in. */
  wanted: string | null;
  bars: number[];
};
/** `skipped`: the songs with no mix, by title, for the app to name. */
export type AppRehearsalRun = { tracks: AppRehearsalTrack[]; skipped: string[] };
export type AppRehearsalList = { url: string; count: number };
export type AppRehearsal = {
  /** How many songs the set has. */
  songs: number;
  full: AppRehearsalRun;
  /** The caller's own instrument «al frente», when they serve on one that has mixes of its own. */
  mine: (AppRehearsalRun & { label: string }) | null;
  /** YouTube: the videos with the words, and the musical references. Null when no song has one. */
  letras: AppRehearsalList | null;
  musica: AppRehearsalList | null;
};

/** The caller's instrument in this service, by the web card's rule: their first seat that has a mix family. */
export function rehearsalFamily(service: Pick<AppService, "mySeats">): string | null {
  for (const seat of service.mySeats) {
    const name = normalizeSeatName(seat);
    if (Object.hasOwn(SEAT_TO_FAMILY, name)) return SEAT_TO_FAMILY[name];
  }
  return null;
}

type Playable = ReturnType<typeof playableMixes>[number];
type RunSong = { _id: string; play_key: string | null; key: string | null; song: AppSong & { slug: string } };

export function buildAppRehearsal(service: Pick<AppService, "mySeats" | "songs">, rows: Array<AppRehearsalRow | null> | null | undefined): AppRehearsal {
  const byId = new Map((Array.isArray(rows) ? rows : []).flatMap((r) => (r?._id ? [[r._id, r] as const] : [])));
  const mixes: Record<string, Playable[]> = {};
  // A song with no slug can't be asked for: it has no mix, and is named with the rest.
  for (const s of service.songs) if (s.id && s.slug && byId.has(s.id)) mixes[s.id] = playableMixes(byId.get(s.id)!);

  const songs: RunSong[] = service.songs.map((song) => ({
    _id: song.id ?? "",
    play_key: song.key,
    key: song.songKey,
    song: { ...song, slug: song.slug ?? "" },
  }));
  const run = (family: string | null): AppRehearsalRun => {
    const { picked, skipped } = pickRehearsalRun(songs, mixes, family);
    return {
      tracks: picked.map(({ song: { song, play_key, key }, mix }) => {
        const want = play_key || key;
        return {
          slug: song.slug,
          key: mix._key,
          title: splitSongTitle(song.title).main,
          label: mixLabel(mix),
          artist: song.author,
          cover: song.coverLarge ?? song.cover,
          tone: mix.tone === "" ? null : mix.tone,
          wanted: want && !mixesForKey(mixes[song.id!], want).exact ? want : null,
          bars: [],
        };
      }),
      skipped: skipped.map((s) => splitSongTitle(s.song.title).main),
    };
  };

  const family = rehearsalFamily(service);
  const ids = service.songs.flatMap((s) => (s.id ? [s.id] : []));
  const videos = [...byId.values()];
  return {
    songs: service.songs.length,
    full: run(null),
    mine: family ? { label: FAMILY_LABEL[family], ...run(family) } : null,
    letras: practicePlaylist(videos, ids, "letras"),
    musica: practicePlaylist(videos, ids, "musica"),
  };
}

/** The mixes whose envelope is worth reading: an instrument's own. The whole band has none (`docs/REHEARSAL_MIXES.md`). */
export function rehearsalPeakKeys(rehearsal: AppRehearsal): string[] {
  return [...new Set((rehearsal.mine?.tracks ?? []).map((t) => t.key))];
}

export function withRehearsalBars(rehearsal: AppRehearsal, rows: AppRehearsalPeaksRow[] | null | undefined): AppRehearsal {
  if (!rehearsal.mine) return rehearsal;
  const bars = new Map<string, number[]>();
  for (const row of rows ?? []) for (const m of row?.mixes ?? []) if (m?._key) bars.set(m._key, mixBars(mixPeaks(m.peaks)));
  return { ...rehearsal, mine: { ...rehearsal.mine, tracks: rehearsal.mine.tracks.map((t) => ({ ...t, bars: bars.get(t.key) ?? [] })) } };
}
