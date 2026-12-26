"use client";

// «Sigue: Casa de luz · G» at the end of a song opened from a set. On Sunday there is one right answer
// to «what now», and it used to take three taps: close, find the place in the list, open.

import Link from "next/link";
import { ChevronRightIcon } from "@/app/components/ui/icons";
import { useStage } from "@/app/context/StageContext";
import { formatKey } from "@/app/utils/formatKey";
import { songPageHref } from "@/app/utils/songOpening";
import { splitSongTitle } from "@/app/utils/songTitle";
import { nextInRun, placeInRun, type PlacedSong, type SetRunSong } from "@/app/utils/stage";

const ROW =
  "group flex min-h-[60px] w-full items-center gap-3 rounded-2xl border border-accent/30 bg-accent/10 px-4 py-2.5 text-left transition-[background-color,transform] duration-fast ease-out-brand hover:bg-accent/[0.16] active:scale-[0.99] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60";

export default function NextInSet({
  song,
  onPick,
}: {
  song: PlacedSong;
  /** Opens the next song in place (the sheet); without it the row is a link to its page. */
  onPick?: (next: SetRunSong, at: number) => void;
}) {
  const { run } = useStage();
  const next = nextInRun(run, song);
  if (!next) return null;
  const at = placeInRun(run, song) + 1;
  const body = (
    <>
      <span className="min-w-0 flex-1 truncate font-body text-[17px] font-semibold text-ink">
        <span className="font-normal text-ink-muted">Sigue: </span>
        {splitSongTitle(next.title).main}
      </span>
      {next.key && <span className="shrink-0 font-display text-lg font-semibold text-key-fg">{formatKey(next.key)}</span>}
      <ChevronRightIcon size={16} className="shrink-0 text-accent" />
    </>
  );
  if (onPick) return <button type="button" className={ROW} onClick={() => onPick(next, at)}>{body}</button>;
  if (!next.slug) return null;
  return <Link href={songPageHref(next.slug, next.key, at)} className={ROW}>{body}</Link>;
}
