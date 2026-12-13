"use client";

// MA1 D8: the one-time notice on `/` that tells a worship member what their admins can see.
// It asks the server whether to show (`{ show }`; false on any failure, so an error never
// nags) and stays open until the dismissal is SAVED — a failed «Entendido» keeps the card
// and says so, because a notice that vanished without being stored would come back next visit.

import { useEffect, useState } from "react";
import Button from "./ui/Button";

export default function ActivityNotice() {
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/me/activity-notice", { cache: "no-store" });
        if (!res.ok) return;
        const body = (await res.json()) as { show?: unknown };
        if (alive && body.show === true) setShow(true);
      } catch {
        // No notice on an error: the next visit asks again.
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  async function dismiss() {
    setSaving(true);
    setFailed(false);
    try {
      const res = await fetch("/api/me/activity-notice", { method: "POST" });
      if (!res.ok) {
        setFailed(true);
        return;
      }
      setShow(false);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  if (!show) return null;
  return (
    <section
      aria-labelledby="activity-notice-title"
      className="mb-6 rounded-2xl border border-ink/[0.08] bg-ink/[0.03] px-4 py-4"
    >
      <h3 id="activity-notice-title" className="font-display text-lg font-semibold text-ink">
        Tu actividad en Backstage
      </h3>
      <p className="mt-1 font-body text-[15px] leading-snug text-ink-muted">
        Para organizar mejor los servicios, los admins de tu ministerio pueden ver cuándo entras, qué servicios abres y
        cuándo cambias tu disponibilidad.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button variant="secondary" size="sm" onClick={dismiss} busy={saving}>
          Entendido
        </Button>
        {failed && (
          <p role="alert" className="font-body text-sm text-negative-fg">
            No se pudo guardar, intenta otra vez
          </p>
        )}
      </div>
    </section>
  );
}
