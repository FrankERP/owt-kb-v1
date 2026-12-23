// The Spanish copy of the Control Room's hairline rows (ADR-0070, the Admin pass
// PR B): pure functions, so the wording is table-testable without a DOM.
//
// Dates arrive as Sanity `YYYY-MM-DD` and are rendered at LOCAL NOON — never a
// bare `new Date(iso)`, which lands the day before in America/Mexico_City.

import { plural } from "@/app/utils/plural";


const MONTH_LONG = new Intl.DateTimeFormat("es-MX", { month: "long" });
const MONTH_SHORT = new Intl.DateTimeFormat("es-MX", { month: "short" });

const atNoon = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`);

/** «1» + «nov»: the display-face day block of a Propuestas row. */
export function dayBlock(iso: string): { day: string; month: string } {
  const d = atNoon(iso);
  return { day: String(d.getDate()), month: MONTH_SHORT.format(d).replace(/\.$/, "") };
}

/** Joins «a, b y c» the way Spanish reads a short list. */
export function joinEs(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} y ${parts[parts.length - 1]}`;
}

/** One piece of a date run: a day number carries its `iso`, the joining text does not. */
export type DateRunPart = { text: string; iso?: string };

/**
 * «20, 21 y 22 de noviembre» — one run per month, months joined with «;» and
 * the year named only when it is not `currentYear`. Input order is kept
 * within a month; months follow their first appearance after the sort the
 * caller applied. Returned as parts so a caller can colour ONE day (a
 * conflicting date) without breaking the run's order.
 */
export function dateRunParts(isos: string[], currentYear: number): DateRunPart[] {
  const months = new Map<string, { days: { text: string; iso: string }[]; label: string }>();
  for (const iso of isos) {
    const d = atNoon(iso);
    const key = iso.slice(0, 7);
    const year = d.getFullYear();
    const label = year === currentYear ? MONTH_LONG.format(d) : `${MONTH_LONG.format(d)} de ${year}`;
    const entry = months.get(key) ?? { days: [], label };
    entry.days.push({ text: String(d.getDate()), iso });
    months.set(key, entry);
  }
  const parts: DateRunPart[] = [];
  [...months.values()].forEach((m, mi) => {
    if (mi > 0) parts.push({ text: "; " });
    m.days.forEach((day, i) => {
      if (i > 0) parts.push({ text: i === m.days.length - 1 ? " y " : ", " });
      parts.push({ text: day.text, iso: day.iso });
    });
    parts.push({ text: ` de ${m.label}` });
  });
  return parts;
}

/** `dateRunParts` as one string. */
export function formatDateRun(isos: string[], currentYear: number): string {
  return dateRunParts(isos, currentYear).map((p) => p.text).join("");
}

/**
 * A person's last entry on their row: «Nunca ha entrado», «Entró hoy», «Entró hace 3 días», then the date.
 * Calendar days, as «Actividad» counts them. `undefined` (the read did not answer for them) is `null`: a
 * failed read must never say someone never came.
 */
export function lastEntryWords(lastActive: string | null | undefined, now: Date = new Date()): string | null {
  if (lastActive === undefined) return null;
  const then = lastActive === null ? null : new Date(lastActive);
  if (!then || Number.isNaN(then.getTime())) return "Nunca ha entrado";
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(then)) / 86_400_000);
  if (days <= 0) return "Entró hoy";
  if (days === 1) return "Entró ayer";
  if (days <= 30) return `Entró hace ${days} días`;
  return `Entró el ${then.toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric" })}`;
}

/**
 * The WhatsApp message for someone just added: where to enter and with which address. It names both ways in
 * because the admin may give them a password later, and it never carries one.
 */
export function accessMessage(p: { name: string; email: string; url: string }): string {
  return [
    `Hola, ${p.name}. Ya tienes acceso a Backstage, la app del equipo de Oasis.`,
    "",
    `Entra aquí: ${p.url}`,
    `Toca «Continuar con Google» y usa la cuenta ${p.email} (tiene que ser ese correo).`,
    "Si no es una cuenta de Google, dime y te pongo una contraseña para entrar con ese correo.",
  ].join("\n");
}

/** The one Spanish word of a proposal's status on its row. */
export const PROPOSAL_STATUS_WORD: Record<"draft" | "pending" | "approved" | "changes_requested", string> = {
  draft: "Borrador",
  pending: "Pendiente",
  approved: "Aprobada",
  changes_requested: "Cambios solicitados",
};

/**
 * «con Hugo · 4 canciones»: the middle of the 14 px line under a proposal
 * row's title. The row renders «Propuesta de» + the lead's name and the status
 * word around it as their own nodes (a name is what an admin reads for).
 */
export function proposalSublineMiddle(p: { songCount: number; coContributors: string[] }): string {
  const parts: string[] = [];
  if (p.coContributors.length > 0) parts.push(`con ${joinEs(p.coContributors)}`);
  parts.push(plural(p.songCount, "canción", "canciones"));
  return parts.join(" · ");
}
