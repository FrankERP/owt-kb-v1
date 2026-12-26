// The service countdown, in one neutral module: `daysUntil` used to live in
// the hero that is now `MeHeader.tsx` ("use client"), and R1 gave it three
// consumers — the hero, `DayCard`'s header pill and the collapsed disclosure.
// Neutral, no hooks, so a Server Component may call it too.

import { isServiceTime } from "./serviceTime";

// Whole days from `now` to the service date. Both anchors are pinned to LOCAL
// noon so the difference is a clean integer — comparing local midnight against
// the target's noon left a permanent +0.5 that Math.round pushed up, reporting
// a same-day service as "tomorrow". "Today" is pinned to America/Mexico_City
// rather than the runtime's local date, because the card is now server-rendered
// on `/` and Vercel's runtime clock is UTC — reading `now.getFullYear()` etc.
// there reports the team's evening service as still a day away.
export function daysUntil(dateStr: string, now: Date = new Date()): number {
  const [y, m, d] = now
    .toLocaleDateString("sv", { timeZone: "America/Mexico_City" })
    .split("-")
    .map(Number);
  const todayNoon = new Date(y, m - 1, d, 12, 0, 0, 0);
  const target = new Date(dateStr.slice(0, 10) + "T12:00:00");
  return Math.round((target.getTime() - todayNoon.getTime()) / 86400_000);
}

// The countdown label. Negative days read as "Hace N días" rather than the
// nonsense "En -1 días" the hero's inline branch produced — every surface that
// shows this filters to upcoming services, so it is a floor, not a feature.
export function formatCountdown(days: number): string {
  if (days === 0) return "Hoy";
  if (days === 1) return "Mañana";
  if (days < 0) return `Hace ${-days} día${days === -1 ? "" : "s"}`;
  return `En ${days} días`;
}

/** How long a service reads as «En curso» once it starts. */
const RUNNING_MIN = 120;

/** Minutes since midnight in America/Mexico_City. */
function minutesToday(now: Date): number {
  const [h, m] = now
    .toLocaleTimeString("en-GB", { timeZone: "America/Mexico_City", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .split(":")
    .map(Number);
  return h * 60 + m;
}

/** Minutes to a service's start on its own day, negative once it began; `null` any other day or with no usable
 *  time. Compared as minutes of the CDMX day and never joined to the date in a `Date` (ADR-0011). */
function minutesLeft(dateStr: string, time: string | null | undefined, now: Date): number | null {
  if (daysUntil(dateStr, now) !== 0 || !isServiceTime(time)) return null;
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m - minutesToday(now);
}

// `formatCountdown`, and on the day itself how long is left («Los momentos» A): «Empieza en 2 h» ·
// «Empieza en 1 h 25 min» · «Empieza en 40 min» · «En curso» for two hours, then «Hoy» again. A
// service with no usable time stays at «Hoy».
export function serviceCountdown(dateStr: string, time?: string | null, now: Date = new Date()): string {
  const left = minutesLeft(dateStr, time, now);
  if (left === null) return formatCountdown(daysUntil(dateStr, now));
  if (left >= 120) return `Empieza en ${Math.floor(left / 60)} h`;
  if (left >= 60) return left === 60 ? "Empieza en 1 h" : `Empieza en 1 h ${left - 60} min`;
  if (left >= 1) return `Empieza en ${left} min`;
  return left > -RUNNING_MIN ? "En curso" : formatCountdown(0);
}

/** The two moments the countdown's chip speaks up: under an hour to go, and while it runs. */
export function countdownLook(dateStr: string, time?: string | null, now: Date = new Date()): "soon" | "running" | null {
  const left = minutesLeft(dateStr, time, now);
  if (left === null || left >= 60 || left <= -RUNNING_MIN) return null;
  return left >= 1 ? "soon" : "running";
}
