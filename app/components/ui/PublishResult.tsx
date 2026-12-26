"use client";

// How a publish ends, the same for Alabanza, Kids and Jóvenes («Los momentos» G): the dialog that asked
// stays and says what was published and who is told. Drawn only after the server confirmed; a lost
// answer never reaches here (each host keeps its own «no se pudo confirmar»). No confetti: it writes to
// volunteers, and what the person needs is to be sure.
//
// The button they pressed is gone, so the focus lands on «Listo», which is described by the result:
// that is what a screen reader says.

import { useId } from "react";
import Button from "./Button";
import { BellIcon, CheckIcon } from "./icons";

export type PublishOutcome = {
  /** «Servicio publicado», «Domingo publicado», «Reunión publicada», «Clase publicada»; several: «3 servicios publicados». */
  title: string;
  /** Its day, with its name first when the day alone does not name it. Absent for several. */
  what?: string;
  /** How many people are told; null when the app does not know, or when somebody it cannot count is told too. */
  told: number | null;
};

/** No answer came back from a publish: it may have landed, so nobody says it did not. */
export const PUBLISH_LOST = "No se pudo confirmar si quedó publicado. Recarga y revisa.";

/** The three apps' words for who is told, or null: nothing is said then, never a guess. */
export function toldLine(told: number | null): string | null {
  if (told === null) return null;
  if (told === 0) return "No se avisa a nadie";
  return told === 1 ? "Se avisa a 1 persona" : `Se avisa a ${told} personas`;
}

export default function PublishResult({ title, what, told, onClose }: PublishOutcome & { onClose: () => void }) {
  const id = useId();
  const line = toldLine(told);
  return (
    <div data-publish-result="" className="space-y-6 text-center">
      <div id={id} className="flex flex-col items-center gap-2">
        <span aria-hidden="true" className="mb-1 flex h-14 w-14 animate-scale-in items-center justify-center rounded-full bg-positive-fg/[0.14] text-positive-strong">
          <CheckIcon size={28} />
        </span>
        <p className="font-display text-2xl font-semibold leading-tight text-ink">{title}</p>
        {what && <p className="font-body text-[17px] leading-snug text-ink">{what}</p>}
        {line && (
          <p className="mt-1 flex items-center justify-center gap-1.5 font-body text-[16px] font-semibold leading-snug text-ink">
            <BellIcon size={16} className="shrink-0" />
            {line}
          </p>
        )}
        {/* A count is of people assigned, never of people reached. */}
        {told !== null && told > 0 && (
          <p className="font-body text-[13px] leading-snug text-ink-dim">Según los avisos que tenga prendidos cada quien.</p>
        )}
      </div>
      <Button autoFocus variant="primary" size="lg" className="w-full" aria-describedby={id} onClick={onClose}>
        Listo
      </Button>
    </div>
  );
}
