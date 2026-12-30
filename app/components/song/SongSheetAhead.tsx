"use client";

// A song's sheet before the song is there, when the set it is in already knows its key (ADR-0112): the page coming in
// beside another one, and what is shown until it loads. The sheet's own geometry, so nothing jumps when it does.

import Skeleton from "@/app/components/ui/Skeleton";
import { formatKey } from "@/app/utils/formatKey";

export default function SongSheetAhead({ songKey }: { songKey: string | null }) {
  return (
    <>
      <div className="flex flex-col gap-4 px-5 pt-3">
        <div className="flex items-center gap-3.5">
          <Skeleton className="h-[76px] w-[76px] shrink-0" rounded="lg" />
          <Skeleton className="h-4 w-32" />
        </div>
        <div className="flex items-center gap-2.5">
          {songKey ? (
            <span className="inline-flex min-h-[48px] items-center rounded-full border border-ink/[0.28] px-[18px] font-display text-2xl font-semibold leading-[46px] text-key-fg">{formatKey(songKey)}</span>
          ) : (
            <Skeleton className="h-12 w-14" rounded="full" />
          )}
          <Skeleton className="h-12 w-36" rounded="full" />
        </div>
      </div>
      <div className="mt-2 flex h-[45px] items-center gap-8 border-b border-ink/[0.10] px-5">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-4 w-16" />
      </div>
      <div className="space-y-4 px-5 pt-9">
        {["w-3/4", "w-2/3", "w-4/5", "w-1/2", "w-3/4", "w-3/5"].map((width, i) => (
          <Skeleton key={i} className={`h-4 ${width}`} />
        ))}
      </div>
    </>
  );
}
