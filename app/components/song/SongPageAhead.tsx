// The head of a song's page before the song is there (ADR-0070, Canción; one row on a phone since 2.0): the cover beside
// the name, the pills, the menu and the first lines, so the page replaces it without a jump. The page coming in beside
// another one of its set already knows its name and its key (ADR-0112); one opened by a link knows nothing.
//
// NEUTRAL module (ADR-0028): `loading.tsx` renders it on the server.
import Skeleton from "@/app/components/ui/Skeleton";
import { formatKey } from "@/app/utils/formatKey";
import { splitSongTitle } from "@/app/utils/songTitle";

export default function SongPageAhead({ title, songKey }: { title?: string | null; songKey?: string | null }) {
  return (
    <>
      <div className="mx-auto grid max-w-7xl grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-4 px-6 pb-5 pt-5 md:gap-x-10 md:gap-y-6 md:pb-12 md:pt-12">
        <Skeleton className="h-[76px] w-[76px] md:row-span-2 md:h-[208px] md:w-[208px] md:self-end" rounded="lg" />
        <div className="min-w-0 md:self-end">
          {title ? (
            <p className="max-w-4xl text-balance break-words pr-14 font-display text-[1.75rem] font-semibold leading-[1.02] tracking-tight text-ink md:pr-0 md:text-[4.75rem] md:leading-[0.98]">
              {splitSongTitle(title).main}
            </p>
          ) : (
            <Skeleton className="h-7 w-3/4 max-w-xl md:h-16" />
          )}
          <Skeleton className="mt-2.5 h-4 w-40 md:mt-5 md:h-5" />
        </div>
        <div className="col-span-2 flex items-start gap-2.5 md:col-span-1 md:col-start-2 md:self-end">
          {songKey ? (
            <span className="inline-flex min-h-[48px] items-center rounded-2xl bg-key-fill px-[18px] font-display text-2xl font-semibold text-on-day">{formatKey(songKey)}</span>
          ) : (
            <Skeleton className="h-12 w-16" rounded="lg" />
          )}
          <Skeleton className="h-12 w-36" rounded="full" />
        </div>
      </div>
      <div className="mx-auto max-w-7xl px-6">
        <div className="flex h-11 items-center gap-8 border-b border-ink/[0.10]">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-4 w-16" />
        </div>
        <div className="space-y-4 pb-8 pt-8">
          {["w-3/4", "w-2/3", "w-4/5", "w-1/2", "w-3/4", "w-3/5"].map((width, i) => (
            <Skeleton key={i} className={`h-4 max-w-xl ${width}`} />
          ))}
        </div>
      </div>
    </>
  );
}
