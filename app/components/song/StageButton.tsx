"use client";

// «Atril»: this song on the whole screen, in large letters, with the rest of its set behind it when it
// was opened from one.

import Button from "@/app/components/ui/Button";
import { ExpandIcon } from "@/app/components/ui/icons";
import { useStage } from "@/app/context/StageContext";
import { placeInRun, type SetRunSong } from "@/app/utils/stage";

export default function StageButton({ song }: { song: SetRunSong }) {
  const { run, openStage } = useStage();
  return (
    <Button
      variant="pill"
      size="lg"
      onClick={() => {
        const at = placeInRun(run, song);
        if (run && at >= 0) openStage(run, at);
        else openStage({ songs: [song] });
      }}
    >
      <ExpandIcon size={14} />
      Atril
    </Button>
  );
}
