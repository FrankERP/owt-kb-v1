// The one blob download for an `.ics`: the member's whole upcoming list, which
// the server writes (`DownloadCalendarRow` on `/me`), and a single service,
// built here by `buildICS` (`DayCardDisclosure`'s long-press action). Browser-only — it touches `document` and `URL.createObjectURL` —
// so it is called from client event handlers, never during a render.

import { buildICS, type ICSEvent } from "./ics";

export function downloadICS(events: ICSEvent[], filename: string): void {
  saveICS(buildICS(events), filename);
}

/** An `.ics` already written (`GET /api/me/calendar.ics`) saved as a file. */
export function saveICS(ics: string, filename: string): void {
  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
