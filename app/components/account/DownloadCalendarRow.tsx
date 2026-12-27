"use client";

// The «Tu cuenta» row that downloads the member's upcoming services as one
// `.ics` (the one-shot export, not the subscription — that is Ajustes ›
// Calendario). It replaced `AddToCalendarButton`, the secondary button that
// floated above the hero card (design pass C, 2026-10-22): the download is an
// account action, so it lives with the others. Client, because it needs the
// click; the row body is `AccountList`'s, so it matches its link neighbours.
//
// The file comes from `GET /api/me/calendar.ics`, the subscription's own events
// (2026-12-26). It used to be built here from the worship rows this page had
// read, so it could never carry Oasis Kids or Jóvenes; the page still does not
// read those, which is why the row says no number.

import { useState } from "react";
import { ACCOUNT_ROW_CLASS, AccountRowBody } from "./AccountList";
import { CalendarAddIcon, DownloadIcon } from "@/app/components/ui/icons";
import { useToast } from "@/app/components/ui/Toast";
import { saveICS } from "@/app/utils/icsDownload";

export default function DownloadCalendarRow() {
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();

  async function download() {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/me/calendar.ics");
      const ics = res.ok ? await res.text() : "";
      // An expired session is redirected to the sign-in page, which answers 200.
      if (!ics.startsWith("BEGIN:VCALENDAR")) throw new Error(`HTTP ${res.status}`);
      if (!ics.includes("BEGIN:VEVENT")) {
        toast({ message: "Por ahora no tienes servicios próximos.", tone: "ok" });
        return;
      }
      saveICS(ics, "mis-servicios.ics");
    } catch {
      toast({ message: "No se pudo descargar. Intenta de nuevo.", tone: "error" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <li>
      {/* A raw `<button>`, deliberately, and the one place a list row is one:
          this is a LIST ROW that happens to act, not a button — the house
          `Button` is an inline, padded, centred control, and a list of four
          rows with one of them styled as a pill would read as a mistake. Its
          hover and focus physics are the list's, shared byte for byte with the
          link rows through `ACCOUNT_ROW_CLASS`, so the two cannot drift. */}
      <button type="button" className={ACCOUNT_ROW_CLASS} aria-busy={busy} onClick={download}>
        <AccountRowBody
          icon={<CalendarAddIcon size={17} />}
          title="Descargar mis servicios"
          status={busy ? "Descargando…" : "Archivo .ics, una sola vez"}
          trailing={<DownloadIcon size={18} className="shrink-0 text-ink-dim" />}
        />
      </button>
    </li>
  );
}
