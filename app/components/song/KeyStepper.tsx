"use client";

// The key a chart is read in, and the two half steps: − B♭ +. The capo that plays it with open shapes
// reads under the key, where a guitarist looks for it. Once moved, the key itself is the way back (the
// iPhone's and Android's own gesture), so «Original» needs no button of its own: a small ↺ beside it says so.
// Back is the key the service plays the song in; opened outside of one, the key the chart is written in. The row keeps its size through all of it: a press that moved what is under the
// finger would send the next one somewhere else. What the song's own key was reads in the hero («orig. G»).

// `data-key-step` is what the keyboard's − and + press (`KeyboardShortcuts`).

import Button from "@/app/components/ui/Button";
import NumberRoll from "@/app/components/ui/NumberRoll";
import { UndoIcon } from "@/app/components/ui/icons";
import { formatKey } from "@/app/utils/formatKey";
import { sameKey } from "@/app/utils/transpose";

export default function KeyStepper({
  soundingKey,
  home,
  capo,
  onStep,
  onReset,
}: {
  soundingKey: string;
  /** Where ↺ goes back to, and whether it is a service's key. */
  home: { key: string; service: boolean };
  capo: { fret: number; shapeKey: string } | null;
  onStep: (by: 1 | -1) => void;
  onReset: () => void;
}) {
  const moved = !sameKey(soundingKey, home.key);
  const capoText = !capo ? null : capo.fret === 0 ? "sin capo" : `capo ${capo.fret} · ${formatKey(capo.shapeKey)}`;
  return (
    <div className="flex items-center gap-1">
      <Button variant="icon" size="lg" aria-label="Bajar medio tono" title="Bajar medio tono (−)" data-key-step="-1" onClick={() => onStep(-1)}>
        <Sign />
      </Button>
      <button
        type="button"
        data-key-readout=""
        disabled={!moved}
        onClick={onReset}
        aria-label={
          moved
            ? `Tono ${formatKey(soundingKey)}. Volver al ${home.service ? "tono del servicio" : "original"}, ${formatKey(home.key)}`
            : `Tono ${formatKey(soundingKey)}, el ${home.service ? "del servicio" : "original"}`
        }
        className="flex min-h-[44px] min-w-[5.5rem] select-none flex-col items-center justify-center rounded-xl px-2 text-key-fg transition-transform duration-fast ease-out-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        {/* The key as a block of its own rose, dark words on it («Bloque con luz»). */}
        <span className="relative rounded-lg bg-key-fill px-3 py-1.5 font-display text-xl font-semibold leading-none text-on-day">
          {/* Out of the flow, so the key does not step aside to make room for it. */}
          {moved && <UndoIcon size={13} className="absolute right-full top-1/2 mr-1.5 -translate-y-1/2 text-key-fg" />}
          <NumberRoll value={formatKey(soundingKey)} />
        </span>
        <span className="mt-1 whitespace-nowrap font-body text-xs leading-none text-ink-muted">{capoText}</span>
      </button>
      <Button variant="icon" size="lg" aria-label="Subir medio tono" title="Subir medio tono (+)" data-key-step="1" onClick={() => onStep(1)}>
        <Sign plus />
      </Button>
      <span className="sr-only" aria-live="polite">{moved ? `Tono ${formatKey(soundingKey)}` : ""}</span>
    </div>
  );
}

function Sign({ plus = false }: { plus?: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" aria-hidden>
      <line x1="1" y1="6" x2="11" y2="6" />
      {plus && <line x1="6" y1="1" x2="6" y2="11" />}
    </svg>
  );
}
