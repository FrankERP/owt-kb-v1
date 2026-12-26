"use client";

// The one thing «play» means on a song's page, for the hero and for the bar that takes over from it: the
// rehearsal mix this member would pick (their instrument, else the full band) in the key that sounds, or
// the song's first audio track when it has no mixes. The words come first on the page, so the sound has to
// be one tap away without scrolling past them.

import { usePlayer, type AudioTrack } from "@/app/context/PlayerContext";
import { mixesForKey, mixLabel, preselectMix } from "@/app/utils/rehearsalMixes";
import type { RehearsalMix } from "@/app/utils/interface";
import { useTransposeOptional } from "./TransposeProvider";

export interface SongAudio {
  songId: string;
  songTitle: string;
  songSlug: string;
  mixes: RehearsalMix[];
  preselect: string[];
  /** The first plain audio track that has a file. */
  track: AudioTrack | null;
}

export function useSongAudio(audio: SongAudio | null): { title: string; playing: boolean; toggle: () => void } | null {
  const { player, playTrack, togglePlay } = usePlayer();
  const soundingKey = useTransposeOptional()?.soundingKey ?? null;
  if (!audio) return null;

  // Something of THIS song is loaded, whatever row it came from: the button is its pause.
  if (player.track?.songSlug === audio.songSlug) {
    return { title: player.track.title, playing: player.isPlaying, toggle: togglePlay };
  }
  const shown = mixesForKey(audio.mixes, soundingKey).mixes;
  const mix = preselectMix(shown, audio.preselect) ?? shown.find((m) => m.kind === "full") ?? shown[0];
  const track: AudioTrack | null = mix
    ? {
        url: `/api/audio/${encodeURIComponent(audio.songId)}/${encodeURIComponent(mix._key)}`,
        title: mixLabel(mix),
        tone: mix.tone,
        songTitle: audio.songTitle,
        songSlug: audio.songSlug,
      }
    : audio.track;
  return track && { title: track.title, playing: false, toggle: () => playTrack(track) };
}
