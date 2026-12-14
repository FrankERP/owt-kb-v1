// The team summary's «La app» card (spec `docs/superpowers/specs/2026-12-14-year-in-review-design.md`):
// three numbers folded from the rows «Actividad» already reads (`readMemberActivity`, worship scope).
// PURE and type-only on the read, so it adds no reader of the private records: it only adds up what
// the same admins already see person by person.

import type { ActivityRow } from "./memberActivityRead";

export interface TeamAppFacts {
  members: number;
  /** People whose last visit (web or app) fell in the current CDMX month. */
  activeThisMonth: number;
  /** Avisos of the people with the app on this deployment (null when nobody has it). */
  avisos: { total: number; read: number } | null;
  /** Median time from an aviso to its tap, in minutes (null with fewer than three taps). */
  medianReadMinutes: number | null;
}

function cdmxMonth(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("sv", { timeZone: "America/Mexico_City" }).slice(0, 7);
}

export function teamAppFacts(rows: ActivityRow[], today: string): TeamAppFacts {
  const month = today.slice(0, 7);
  let activeThisMonth = 0;
  let total = 0;
  let read = 0;
  let anyApp = false;
  const waits: number[] = [];
  for (const row of rows) {
    if (row.lastActive && cdmxMonth(row.lastActive) === month) activeThisMonth++;
    const n = row.notices;
    if (n && n.app) {
      anyApp = true;
      total += n.total;
      read += n.read;
      for (const item of n.items) {
        if (item.readBy !== "tap" || !item.readAt) continue;
        const ms = Date.parse(item.readAt) - Date.parse(item.createdAt);
        if (Number.isFinite(ms) && ms >= 0) waits.push(ms);
      }
    }
  }
  waits.sort((a, b) => a - b);
  let median: number | null = null;
  if (waits.length >= 3) {
    const mid = Math.floor(waits.length / 2);
    const ms = waits.length % 2 ? waits[mid] : (waits[mid - 1] + waits[mid]) / 2;
    median = Math.round(ms / 60000);
  }
  return {
    members: rows.length,
    activeThisMonth,
    avisos: anyApp ? { total, read } : null,
    medianReadMinutes: median,
  };
}

/** «12 min», «3 h», «2 días» — the median wait in plain words. */
export function waitWords(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.round(hours / 24)} días`;
}
