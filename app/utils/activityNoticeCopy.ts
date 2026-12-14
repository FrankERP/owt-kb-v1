// MA2 D5: the Spanish words of «Avisos» in the web «Actividad» (the iPhone's twin is `ActivityCopy` in
// `native/ios`, same words). Pure: no React, no fetch. Times in America/Mexico_City, whatever the admin's browser.

export const NOTICE_KIND_LABEL: Record<string, string> = {
  assignments: "Asignaciones",
  setlist: "Setlist",
  proposals: "Propuestas",
  reminders: "Recordatorios",
};

export const NOTICES_FAILED = "No se pudieron leer los avisos.";
export const HISTORY_MISSES_NOTICES = "El historial no incluye las lecturas de avisos.";
export const NOTICES_NO_APP = "No usa la app. Los avisos solo se leen en el iPhone.";

export interface NoticeItemCopyInput {
  createdAt: string;
  read: boolean;
  readAt: string | null;
  readBy: "tap" | "mark" | null;
}

const CDMX = "America/Mexico_City";

/** «14 dic, 10:02», in CDMX. */
export function noticeStamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("es-MX", {
    timeZone: CDMX,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("day")} ${get("month").replace(".", "")}, ${get("hour")}:${get("minute")}`;
}

/** «N de M leídos (últimos 60 días)». */
export function noticeCountLine(read: number, total: number): string {
  return `${read} de ${total} ${total === 1 ? "leído" : "leídos"} (últimos 60 días)`;
}

export const noticeArrivedLine = (n: NoticeItemCopyInput) => `Llegó el ${noticeStamp(n.createdAt)}`;

/** «Leído el …» for a tap, «Marcado como leído el …» for a mark, «Leído (sin hora)», «Sin leer». */
export function noticeReadLine(n: NoticeItemCopyInput): string {
  if (!n.read) return "Sin leer";
  if (n.readAt && n.readBy === "tap") return `Leído el ${noticeStamp(n.readAt)}`;
  if (n.readAt && n.readBy === "mark") return `Marcado como leído el ${noticeStamp(n.readAt)}`;
  return "Leído (sin hora)";
}
