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
import { CheckIcon } from "./icons";

export type PublishOutcome = {
  /** «Servicio publicado», «3 servicios publicados». */
  title: string;
  /** The one that was: «Domingo · dom 4 abr». Absent for several. */
  what?: string;
  /** Who is told, in the words the dialog used before the press; null when the app does not know. */
  detail: string | null;
};

export default function PublishResult({ title, what, detail, onClose }: PublishOutcome & { onClose: () => void }) {
  const id = useId();
  return (
    <div data-publish-result="" className="space-y-6 text-center">
      <div id={id} className="flex flex-col items-center gap-2">
        <span aria-hidden="true" className="mb-1 flex h-14 w-14 animate-pop items-center justify-center rounded-full bg-positive-fg/15 text-positive-strong">
          <CheckIcon size={28} />
        </span>
        <p className="font-display text-2xl font-semibold leading-tight text-ink">{title}</p>
        {what && <p className="font-body text-[17px] leading-snug text-ink">{what}</p>}
        {detail && <p className="font-body text-[15px] leading-snug text-ink-muted">{detail}</p>}
      </div>
      <Button autoFocus variant="primary" size="lg" className="w-full" aria-describedby={id} onClick={onClose}>
        Listo
      </Button>
    </div>
  );
}
