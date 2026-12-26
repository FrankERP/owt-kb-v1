// The admin's next step (2026-12-26, «Cada app en su lugar»): ONE sentence at the top of Servicios, with one
// button, so Admin opens on what is missing and not on a menu. The first that applies, in this order:
//
//   1. services of the next 14 days still in draft
//   2. setlist proposals waiting for a review
//   3. from the 15th on, a next month with no services at all
//   4. «Todo al día», with nothing to press
//
// It says only what the board has already read and proved: with a source missing it says nothing rather
// than «Todo al día». The apps compute the same from their own reads.
//
// NEUTRAL (ADR-0028), pure: `today` comes in, in Mexico City's calendar.
import { addDays } from "./agenda";
import { addMonths, MONTH_NAMES_ES } from "./scheduleMonths";

/** A draft further away than this is still being worked on. */
export const DRAFT_HORIZON_DAYS = 14;
/** The day of the month from which an empty next month is worth saying. */
export const PLAN_FROM_DAY = 15;

export type AdminNextStep =
  | { kind: "publish"; text: string; action: string; month: string }
  | { kind: "proposals"; text: string; action: string }
  | { kind: "plan"; text: string; action: string; month: string }
  | { kind: "done"; text: string };

export interface AdminNextStepFacts {
  today: string;
  /** Every stored service, drafts included; null while unread or when the read failed. */
  services: ReadonlyArray<{ date: string; published?: boolean | null }> | null;
  /** Proposals an admin has to answer; null while unknown. */
  pendingProposals: number | null;
}

const monthName = (ym: string) => MONTH_NAMES_ES[Number(ym.slice(5, 7)) - 1] ?? ym;

export function adminNextStep({ today, services, pendingProposals }: AdminNextStepFacts): AdminNextStep | null {
  if (!services) return null;
  const until = addDays(today, DRAFT_HORIZON_DAYS);
  const drafts = services
    .filter((s) => s.published === false)
    .map((s) => s.date.slice(0, 10))
    .filter((d) => d >= today && d <= until)
    .sort();
  if (drafts.length) {
    const month = drafts[0].slice(0, 7);
    const n = drafts.length;
    const of = drafts.every((d) => d.startsWith(month)) ? ` de ${monthName(month).toLowerCase()}` : "";
    return {
      kind: "publish",
      text: n === 1 ? `Falta por publicar 1 servicio${of}` : `Faltan por publicar ${n} servicios${of}`,
      action: `Ver ${monthName(month).toLowerCase()}`,
      month,
    };
  }
  if (pendingProposals === null) return null;
  if (pendingProposals > 0) {
    return {
      kind: "proposals",
      text: pendingProposals === 1 ? "1 propuesta espera tu revisión" : `${pendingProposals} propuestas esperan tu revisión`,
      action: "Revisar",
    };
  }
  const next = addMonths(today.slice(0, 7), 1);
  if (Number(today.slice(8, 10)) >= PLAN_FROM_DAY && !services.some((s) => s.date.startsWith(next))) {
    return { kind: "plan", text: `${monthName(next)} todavía no tiene servicios`, action: `Planear ${monthName(next).toLowerCase()}`, month: next };
  }
  return { kind: "done", text: "Todo al día" };
}
