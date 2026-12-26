"use client";

// «Atril», the way into it: one button, the same on a song's page, on its sheet and over a service's setlist.

import Button from "@/app/components/ui/Button";
import { ExpandIcon } from "@/app/components/ui/icons";
import { useStage } from "@/app/context/StageContext";
import { placeInRun, type PlacedSong, type SetRun, type SetRunSong } from "@/app/utils/stage";

function Pill({ onOpen }: { onOpen: (opener: HTMLElement) => void }) {
  return (
    <Button variant="pill" size="lg" className="shrink-0 !text-[15px]" onClick={(e) => onOpen(e.currentTarget)}>
      <ExpandIcon size={14} />
      Atril
    </Button>
  );
}

/** This song on the whole screen, with the rest of its set behind it when it was opened from one. */
export default function StageButton({ song }: { song: SetRunSong & Pick<PlacedSong, "at"> }) {
  const { run, openStage } = useStage();
  return (
    <Pill
      onOpen={(opener) => {
        const at = placeInRun(run, song);
        if (run && at >= 0) openStage(run, at, opener);
        else openStage({ songs: [{ id: song.id, slug: song.slug, title: song.title, key: song.key }] }, 0, opener);
      }}
    />
  );
}

/** A whole set, from its first song. */
export function StageSetButton({ run }: { run: SetRun }) {
  const { rememberRun, openStage } = useStage();
  return <Pill onOpen={(opener) => { rememberRun(run); openStage(run, 0, opener); }} />;
}
