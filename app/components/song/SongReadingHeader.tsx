"use client";

// The head of a song's words: what the section is, what a player uses every time (the caller's
// `children`: autoscroll) and «Aa», which opens what a member sets once and forgets: the letter size
// and whether the chords show. Both are remembered on the device, so they do not deserve a row each
// above the first chord.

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
  children,
}: {
  title: React.ReactNode;
  /** The song has a chart whose chords can be hidden. */
  chords: boolean;
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const showChords = useSongChords();
  return (
    <div className="mb-3">
      {/* Wraps before it overflows: a title, «Aa», «Atril» and «Autoscroll» do not fit a 320 px phone in one line. */}
      <div className="flex min-h-[44px] flex-wrap items-center gap-x-3 gap-y-1">
        <div className="flex items-center gap-3">{title}</div>
        <span aria-hidden="true" className="h-px flex-1 bg-ink/[0.10]" />
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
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
          {children}
        </div>
      </div>
      <Collapse open={open} id={id}>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ink/[0.10] bg-surface-card px-4 py-1.5">
          <SongTextSize />
          {chords && (
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5">
              <span className="select-none font-body text-[15px] text-ink-muted">Acordes</span>
              <Switch size="sm" aria-label="Mostrar acordes" checked={showChords} onChange={saveSongChords} />
            </label>
          )}
        </div>
      </Collapse>
    </div>
  );
}
