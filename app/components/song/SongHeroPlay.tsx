"use client";

import Button from "@/app/components/ui/Button";
import PlayPauseGlyph from "@/app/components/ui/PlayPauseGlyph";
import { useSongAudio, type SongAudio } from "./useSongAudio";

/** Play, at the end of the hero's pills (`useSongAudio` says what it plays). */
export default function SongHeroPlay({ audio }: { audio: SongAudio }) {
  const sound = useSongAudio(audio);
  if (!sound) return null;
  return (
    <Button variant="roundCta" className="!h-12 !w-12" aria-label={`${sound.playing ? "Pausar" : "Reproducir"} ${sound.title}`} onClick={sound.toggle}>
      <PlayPauseGlyph playing={sound.playing} size={16} />
    </Button>
  );
}
