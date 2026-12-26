"use client";

// How soon a service is, kept current by itself: «En 3 días», and on the day «Empieza en 1 h 25 min»,
// «En curso» (`serviceCountdown`). It is drawn, never announced: no live region, and a row or card that
// names itself with an `aria-label` keeps the day there («hoy») beside its clock, so the minute that
// passes never speaks over a screen reader.

import NumberRoll from "../ui/NumberRoll";
import { daysUntil, formatCountdown, serviceCountdown } from "@/app/utils/daysUntil";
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
