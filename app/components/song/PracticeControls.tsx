"use client";

// How a part is learned: slower, and again. Under the mix that is loaded, and only there.
//
// - The speed keeps the pitch (the browser's own `preservesPitch`), so a part is slowed in its key.
// - «Repetir una parte» is two taps on the music itself: one where it starts, one where it ends. No
//   handles to drag: on a phone the part is found by ear, and the seek control under the finger already
//   goes back to where it begins.

import Button from "@/app/components/ui/Button";
import { CloseIcon } from "@/app/components/ui/icons";
import { nextRate, usePlayer } from "@/app/context/PlayerContext";
import { formatClock } from "@/app/utils/formatClock";

export default function PracticeControls() {
  const { rate, setRate, loop, markLoop, clearLoop } = usePlayer();
  const label = !loop
    ? "Repetir una parte"
    : loop.b === null
      ? `Inicio ${formatClock(loop.a)} · marca el final`
      : `Repite ${formatClock(loop.a)} a ${formatClock(loop.b)}`;
  return (
    <div className="flex flex-wrap items-center gap-2 pt-1.5">
      <Button
        variant="pill"
        size="lg"
        active={rate !== 1}
        onClick={() => setRate(nextRate(rate))}
        aria-label={`Velocidad ${rate}×. Cambiar`}
      >
        <span className="min-w-[2.75rem] tabular-nums">{rate}×</span>
      </Button>
      <Button variant="pill" size="lg" active={!!loop} onClick={loop?.b != null ? clearLoop : markLoop}>
        {label}
        {loop?.b != null && <><CloseIcon size={12} /><span className="sr-only">, quitar</span></>}
      </Button>
      {loop?.b === null && (
        <Button variant="ghost" size="lg" onClick={clearLoop}>Cancelar</Button>
      )}
    </div>
  );
}
