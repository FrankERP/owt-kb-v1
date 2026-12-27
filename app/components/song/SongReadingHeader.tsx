"use client";

// The head of a song's words: what the section is, what a player uses every time (the caller's
// `children`: «Atril») and «Aa», which opens the rest: the letter size, whether the chords show, and what a
// few use now and then (`folded`: the autoscroll; Frank, 2026-12-26: «puede ser una opción secundaria»).
// None of it deserves a row of its own above the first chord.

import { useId, useState } from "react";
import Button from "@/app/components/ui/Button";
import Collapse from "@/app/components/ui/Collapse";
import Switch from "@/app/components/ui/Switch";
import { saveSongChords } from "@/app/utils/songReading";
import { useSongChords } from "@/app/utils/useSongReading";
import SongTextSize from "./SongTextSize";

export default function SongReadingHeader({
  title,
  chords,
  named = "",
  folded,
  children,
}: {
  title: React.ReactNode;
  /** Classes that hide the title where a menu of sections right above already says it. */
  named?: string;
  /** Inside «Aa», under the letter size. */
  folded?: React.ReactNode;
  /** The song has a chart whose chords can be hidden. */
  chords: boolean;
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const showChords = useSongChords();
  return (
    <div className="mb-3">
      <div className="flex min-h-[44px] items-center gap-x-3">
        <div className={`flex items-center gap-3 ${named}`}>{title}</div>
        <span aria-hidden="true" className={`h-px flex-1 bg-ink/[0.10] ${named}`} />
        {children}
        <div className="ml-auto flex items-center">
          <Button
            variant="icon"
            size="lg"
            aria-label="Tamaño de letra y acordes"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen((v) => !v)}
          >
            <span aria-hidden className="font-body text-base font-semibold leading-none">Aa</span>
          </Button>
        </div>
      </div>
      <Collapse open={open} id={id}>
        <div className="mt-1 rounded-xl border border-ink/[0.10] bg-surface-card px-4 py-1.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SongTextSize />
            {chords && (
              <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5">
                <span className="select-none font-body text-[15px] text-ink-muted">Acordes</span>
                <Switch size="sm" aria-label="Mostrar acordes" checked={showChords} onChange={saveSongChords} />
              </label>
            )}
          </div>
          {folded}
        </div>
      </Collapse>
    </div>
  );
}
