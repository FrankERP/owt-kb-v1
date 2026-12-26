"use client";

// How soon a service is, kept current by itself: «En 3 días», and on the day «Empieza en 1 h 25 min»,
// «En curso» (`serviceCountdown`). It is drawn, never announced: no live region, and a row or card that
// names itself with an `aria-label` keeps the day there («hoy») beside its clock, so the minute that
// passes never speaks over a screen reader.

import type { ReactNode } from "react";
import NumberRoll from "../ui/NumberRoll";
import { countdownLook, daysUntil, formatCountdown, serviceCountdown } from "@/app/utils/daysUntil";
import { COUNTDOWN_CHIP, COUNTDOWN_LOUD } from "@/app/utils/serviceToneStyle";
import { useMinute } from "@/app/utils/useMinute";

/** `date` empty: no label. */
export function useServiceCountdown(date?: string | null, time?: string | null): string {
  const now = useMinute();
  if (!date) return "";
  return now ? serviceCountdown(date, time, now) : formatCountdown(daysUntil(date));
}

/** `inline`: the end of a sentence («· empieza en 2 h»), lowercase. */
export default function ServiceCountdown({ date, time, inline = false }: { date: string; time?: string | null; inline?: boolean }) {
  const label = useServiceCountdown(date, time);
  return <NumberRoll value={inline ? label.charAt(0).toLowerCase() + label.slice(1) : label} />;
}

/** The countdown as a chip: quiet until the last hour, then in the accent, then green with a dot while it runs.
 *  The colour changes with the minute; nothing in it moves. `children`: what follows the words. */
export function CountdownChip({ date, time, children }: { date: string; time?: string | null; children?: ReactNode }) {
  const now = useMinute();
  const look = now && countdownLook(date, time, now);
  return (
    <span className={look ? COUNTDOWN_LOUD[look] : COUNTDOWN_CHIP}>
      {look === "running" && <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-positive-fg" />}
      <span>
        <ServiceCountdown date={date} time={time} />
        {children}
      </span>
    </span>
  );
}
