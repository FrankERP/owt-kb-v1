"use client";

// «Compartir mi año»: the phone's own share sheet with a line of text, or the clipboard where the
// browser has no share sheet. Text only, no link: `/me/resumen` shows the viewer's own year, so a
// link would show each friend their own (or nothing). A cancelled share sheet is not an error.

import Button from "@/app/components/ui/Button";
import { useTransientValue } from "@/app/utils/useTransientValue";

export default function ShareYearButton({ text }: { text: string }) {
  const [note, show] = useTransientValue<string | null>(null, 2500);

  async function share() {
    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        await navigator.share({ text });
        return;
      }
      await navigator.clipboard.writeText(text);
      show("Copiado");
    } catch (err) {
      // The person closed the share sheet: nothing to say.
      if (err instanceof DOMException && err.name === "AbortError") return;
      show("No se pudo compartir");
    }
  }

  return (
    <div className="flex items-center gap-3">
      <Button variant="primary" onClick={share}>
        Compartir mi año
      </Button>
      <span role="status" aria-live="polite" className="font-body text-sm text-ink-muted">
        {note}
      </span>
    </div>
  );
}
