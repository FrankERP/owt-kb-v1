"use client";

// «Publicar» on a draft's own card: a meeting saved as a draft is one tap from being seen, without
// opening the form to find the switch. It asks first, because publishing is what sends the notices,
// and says who gets one. The write is the editors' own PATCH with `published` alone, under the
// revision the card shows; the server decides again who may.
import { useState } from "react";
import { useRouter } from "next/navigation";
import Button from "@/app/components/ui/Button";
import CueDialog from "@/app/components/ui/CueDialog";
import CueDialogStatus from "@/app/components/ui/CueDialogStatus";
import { useToast } from "@/app/components/ui/Toast";
import type { MinistryEventView } from "@/app/utils/ministryEventReads";
import { dayTitle } from "@/app/utils/agenda";
import { eventUrl, sendEventWrite } from "./eventWrite";
import { publishAsk, savedWords, todayInMexico } from "./publishWords";

export default function PublishButton({ event, name }: { event: MinistryEventView; name: string }) {
  const router = useRouter();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  // Written when the dialog opens: «today» is read on the tap, never while the server renders.
  const [ask, setAsk] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noun = event.lesson ? "Clase" : "Reunión";

  async function publish() {
    if (busy) return;
    if (!event.rev) return setError("Recarga la página para publicarla.");
    setBusy(true);
    setError(null);
    try {
      const r = await sendEventWrite("PATCH", eventUrl(event.ministry, event._id), { _rev: event.rev, published: true });
      if (!r.ok && !r.stale) return setError(r.message);
      setOpen(false);
      if (r.ok) toast({ message: savedWords(noun, { published: true, before: event }), tone: "ok" });
      else toast({ message: `${r.message} Revisa los cambios antes de publicarla.`, tone: "error" });
      router.refresh();
    } catch {
      setError("No se pudo publicar. Intenta de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        variant="primary"
        size="sm"
        aria-label={`Publicar ${name}, ${dayTitle(event.date)}`}
        onClick={() => { setError(null); setAsk(publishAsk(event, todayInMexico())); setOpen(true); }}
      >
        Publicar
      </Button>
      <CueDialog
        open={open}
        mode="modal"
        size="md"
        label={`Publicar ${noun.toLowerCase()}`}
        title={`Publicar ${noun.toLowerCase()}`}
        onDismiss={() => !busy && setOpen(false)}
      >
        <div className="space-y-4 px-5 pb-5 pt-3 sm:px-6">
          <p className="font-body text-[17px] leading-snug text-ink">{name} · {dayTitle(event.date)}</p>
          <p className="font-body text-[15px] leading-snug text-ink-muted">{ask}</p>
          {error && <CueDialogStatus tone="error">{error}</CueDialogStatus>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="lg" onClick={() => setOpen(false)} disabled={busy}>Cancelar</Button>
            <Button variant="primary" size="lg" onClick={publish} busy={busy} busyLabel="Publicando…">Publicar</Button>
          </div>
        </div>
      </CueDialog>
    </>
  );
}
