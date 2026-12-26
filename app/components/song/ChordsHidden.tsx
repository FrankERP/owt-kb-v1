"use client";

// «Acordes ocultos · Mostrar», where the key row stands while the chords are off. They are switched off in
// «Aa», behind a button, and remembered on the device: a guitarist who met a chart without chords next week
// had nothing on screen saying there were any.

import { saveSongChords } from "@/app/utils/songReading";

export default function ChordsHidden() {
  return (
    <p className="flex min-h-[44px] items-center font-body text-[15px] text-ink-muted">
      Acordes ocultos ·
      <button
        type="button"
        aria-label="Mostrar acordes"
        onClick={() => saveSongChords(true)}
        className="-my-1 min-h-[44px] rounded-lg px-1.5 font-semibold text-accent transition-colors hover:text-accent/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        Mostrar
      </button>
    </p>
  );
}
