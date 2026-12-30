"use client";

// «‹ 2 de 5 ›» (ADR-0113): it says that there are songs at the sides, and its arrows are the way for whoever does not
// swipe. It stands still while the pages pass, so it lives outside them.

import { ChevronLeftIcon, ChevronRightIcon } from "@/app/components/ui/icons";
import { spokenKey } from "@/app/utils/formatKey";
import { splitSongTitle } from "@/app/utils/songTitle";
import type { TurnSide } from "@/app/utils/songTurn";
import type { BesideSong, SetSteps } from "@/app/utils/stage";

/** How a change of song is said: «Casa de luz, canción 3 de 5», the iPhone's words. */
export const saidStep = (next: BesideSong, total: number): string =>
  `${splitSongTitle(next.song.title).main}, canción ${next.at + 1} de ${total}`;

function arrowLabel(side: TurnSide, next: BesideSong | null): string {
  if (!next) return side > 0 ? "Es la última canción" : "Es la primera canción";
  const key = spokenKey(next.song.key);
  return `${side > 0 ? "Canción siguiente" : "Canción anterior"}: ${splitSongTitle(next.song.title).main}${key && `, tono ${key}`}`;
}

export default function SetStepper({ steps, onStep, className = "" }: {
  steps: SetSteps | null;
  onStep: (side: TurnSide) => void;
  className?: string;
}) {
  if (!steps) return null;
  const arrow = (side: TurnSide) => {
    const next = side > 0 ? steps.after : steps.before;
    const Icon = side > 0 ? ChevronRightIcon : ChevronLeftIcon;
    return (
      // `aria-disabled`, not `disabled`: the arrow that took someone to the last song keeps the focus there.
      <button
        type="button"
        data-step={side}
        aria-disabled={next ? undefined : true}
        aria-label={arrowLabel(side, next)}
        onClick={() => { if (next) onStep(side); }}
        className={`flex h-11 w-11 items-center justify-center rounded-full text-ink transition-colors duration-fast ease-out-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 ${next ? "hover:text-accent" : "cursor-default"}`}
      >
        <Icon size={16} className={next ? "" : "opacity-30"} />
      </button>
    );
  };
  return (
    // Drawn 36 px tall and touched at 44.
    <div className={`relative flex w-max shrink-0 items-center before:absolute before:inset-x-0 before:inset-y-1 before:rounded-full before:border before:border-ink/[0.14] before:bg-ink/[0.06] before:content-[''] [&>*]:relative ${className}`}>
      {arrow(-1)}
      <span className="-mx-1.5 whitespace-nowrap font-body text-[13px] font-semibold tabular-nums text-ink">
        <span aria-hidden="true">{steps.index + 1} de {steps.total}</span>
        <span className="sr-only">Canción {steps.index + 1} de {steps.total}</span>
      </span>
      {arrow(1)}
    </div>
  );
}
