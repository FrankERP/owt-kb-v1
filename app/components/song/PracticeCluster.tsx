"use client";

// What the hero was carrying, once the hero is gone (R4, ruling 1): the title,
// the SOUNDING key, the tempo and one play control. It rides the song page's own
// sticky section bar rather than the navbar, because the navbar centre is already
// spoken for — the song title on phones, the nav links at `lg`.
//
// The key comes from `useTransposeOptional()`, so it is the same seat the hero
// dial and `ChordChart` write: the bar can never show a key the chart disagrees
// with. Rendered outside a provider (nothing does today) it simply drops the key.

import Button from "@/app/components/ui/Button";
import NumberRoll from "@/app/components/ui/NumberRoll";
import PlayPauseGlyph from "@/app/components/ui/PlayPauseGlyph";
import { useTransposeOptional } from "./TransposeProvider";
import { useSongAudio, type SongAudio } from "./useSongAudio";
import { formatKey } from "@/app/utils/formatKey";

export interface PracticeInfo {
  title: string;
  bpm: number | null;
  /** What the play control plays (`useSongAudio`), or null when the song has no sound. */
  audio: SongAudio | null;
}

export default function PracticeCluster({ title, bpm, audio }: PracticeInfo) {
  const sound = useSongAudio(audio);
  const soundingKey = useTransposeOptional()?.soundingKey ?? null;

  return (
    <>
      <span className="hidden lg:block max-w-[24ch] truncate font-display text-sm text-ink">{title}</span>

      {soundingKey && (
        <span className="brand-key-dial h-8 min-w-[2rem] px-2 font-display text-xs">
          <NumberRoll value={formatKey(soundingKey)} />
        </span>
      )}

      {bpm && (
        <span className="font-label text-[10px] uppercase tracking-widest text-ink-dim">{bpm} BPM</span>
      )}

      {sound && (
        <Button
          variant="icon"
          size="lg"
          aria-label={`${sound.playing ? "Pausar" : "Reproducir"} ${sound.title}`}
          onClick={sound.toggle}
        >
          <PlayPauseGlyph playing={sound.playing} />
        </Button>
      )}
    </>
  );
}
