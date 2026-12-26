"use client";

// «Publicar» on a draft's own card: a meeting saved as a draft is one tap from being seen, without
// opening the form to find the switch. It asks first, because publishing is what sends the notices,
// and says who gets one; it ends in the same dialog, with what was published (`PublishResult`). The write is the editors' own PATCH with `published` alone, under the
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
import { publishAsk, publishedTold, savedWords, todayInMexico } from "./publishWords";
import PublishResult, { PUBLISH_LOST, type PublishOutcome } from "@/app/components/ui/PublishResult";

export default function PublishButton({ event, name }: { event: MinistryEventView; name: string }) {
  const router = useRouter();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  // Written when the dialog opens: «today» is read on the tap, never while the server renders.
  const [ask, setAsk] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PublishOutcome | null>(null);
  // No answer came: closing reads the list again, which says whether it was published.
  const [lost, setLost] = useState(false);
  const noun = event.lesson ? "Clase" : "Reunión";
  const heading = `${name} · ${dayTitle(event.date)}`;

  function close() {
    setOpen(false);
    if (result || lost) router.refresh();
  }

  async function publish() {
    if (busy) return;
    if (!event.rev) return setError("Recarga la página para publicarla.");
    setBusy(true);
    setError(null);
    setLost(false);
    try {
      const r = await sendEventWrite("PATCH", eventUrl(event.ministry, event._id), { _rev: event.rev, published: true });
      if (!r.ok && r.lost) {
        setLost(true);
        return setError(PUBLISH_LOST);
      }
      if (!r.ok && !r.stale) return setError(`No se publicó. ${r.message}`);
      if (r.ok) {
        // The board behind is refreshed on «Listo»: this button leaves with the draft it was on.
        setResult({ title: savedWords(noun, { published: true, before: event }), what: heading, told: publishedTold(event, todayInMexico()) });
        return;
      }
      setOpen(false);
      toast({ message: `${r.message} Revisa los cambios antes de publicarla.`, tone: "error" });
      router.refresh();
    } catch {
      setError(PUBLISH_LOST);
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
        onClick={() => { setError(null); setLost(false); setResult(null); setAsk(publishAsk(event, todayInMexico())); setOpen(true); }}
      >
        Publicar
      </Button>
      <CueDialog
        open={open}
        mode="modal"
        size="md"
        label={`Publicar ${noun.toLowerCase()}`}
        title={result ? "Publicado" : `Publicar ${noun.toLowerCase()}`}
        onDismiss={() => !busy && close()}
      >
        {result ? (
          <div className="px-5 pb-5 pt-3 sm:px-6"><PublishResult {...result} onClose={close} /></div>
        ) : (
        <div className="space-y-4 px-5 pb-5 pt-3 sm:px-6">
          <p className="font-body text-[17px] leading-snug text-ink">{heading}</p>
          <p className="font-body text-[15px] leading-snug text-ink-muted">{ask}</p>
          {error && <CueDialogStatus tone="error">{error}</CueDialogStatus>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="lg" onClick={close} disabled={busy}>Cancelar</Button>
            <Button variant="primary" size="lg" onClick={publish} busy={busy} busyLabel="Publicando…">Publicar</Button>
          </div>
        </div>
        )}
      </CueDialog>
    </>
  );
}
