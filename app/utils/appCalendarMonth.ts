// The native app's Calendario (N-C1, Frank 2026-12-10: «¿por qué no tenemos una sección de calendario?»): the
// `?month=YYYY-MM` that three read doors accept — `GET /api/app/v1/services`, `/kids` and `/jovenes` — so the
// phone can browse any month as the web's `/schedule?m=` does. The same rule and the same window as the page:
// `parseMonthParam` (01–12, years 2000–2100) and `windowBounds(month, WINDOW_MONTHS)` (the month's first day
// through the last day of the third month). Absent, each door answers as it always did. Present and malformed,
// 400 before any read: a phone bug, never a silent «no services».

import { jsonNoStore } from "@/app/appAuth/responses";
import { parseMonthParam, WINDOW_MONTHS, windowBounds } from "./scheduleMonths";

export type CalendarMonthQuery =
  | { ok: true; month: null }
  | { ok: true; month: string; from: string; to: string }
  | { ok: false; response: Response };

export function readCalendarMonth(request: Request): CalendarMonthQuery {
  const raw = new URL(request.url).searchParams.get("month");
  if (raw === null) return { ok: true, month: null };
  const month = parseMonthParam(raw);
  if (!month) return { ok: false, response: jsonNoStore({ error: "invalid_request", details: { issues: ["month"] } }, 400) };
  return { ok: true, month, ...windowBounds(month, WINDOW_MONTHS) };
}
