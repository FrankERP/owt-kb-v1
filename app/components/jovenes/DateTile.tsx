// A meeting's date as a calendar leaf: the weekday on a SOLID head in the audience's colour
// («Bloque con luz», 2.0: the head is the leaf's one block of colour, so no card needs a rail), the day
// number in the display face, the month under it (ADR-0086). It is what lets eight meetings read
// as eight DAYS at a glance instead of eight lines of text, and it is the same object on `/jovenes`
// and in Planear Jóvenes. The full date is there for a screen reader; the three parts are drawn.
// On a meeting card the HEADING carries the date instead (`decorative`), so a list of «Sábado de
// Jóvenes» headings can be told apart by heading navigation.
//
// NEUTRAL — no hooks — so either side of the boundary can render it.
import { DOW_SHORT, dayTitle } from "../../utils/agenda";
import type { AudienceTone } from "../../utils/jovenesGroupStyle";

const MONTH_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

const SIZE = {
  md: { box: "w-[58px]", band: "py-[3px] text-[10px]", day: "pt-1.5 text-[28px]", month: "pb-1.5 pt-0.5 text-[10px]" },
  // The featured card's leaf: `md` on a phone (the title beside it needs the width), larger from `md`.
  lg: {
    box: "w-[58px] md:w-[72px]",
    band: "py-[3px] text-[10px] md:py-1 md:text-[11px]",
    day: "pt-1.5 text-[28px] md:pt-2 md:text-[38px]",
    month: "pb-1.5 pt-0.5 text-[10px] md:pb-2 md:pt-1 md:text-[11px]",
  },
} as const;

export default function DateTile({
  date,
  tone,
  size = "md",
  empty = false,
  decorative = false,
  className = "",
}: {
  /** `YYYY-MM-DD`; read at UTC noon, so the day never slips. */
  date: string;
  tone: AudienceTone;
  size?: keyof typeof SIZE;
  /** A day with no meeting yet (the planner's free Saturday): an outline, no colour. */
  empty?: boolean;
  /** The heading beside it already says the date (a meeting card): hidden from a screen reader. */
  decorative?: boolean;
  className?: string;
}) {
  const d = new Date(`${date}T12:00:00Z`);
  const s = SIZE[size];
  return (
    <time
      dateTime={date}
      aria-hidden={decorative ? "true" : undefined}
      className={`flex shrink-0 flex-col self-start overflow-hidden rounded-xl border text-center ${s.box} ${
        empty ? "border-dashed border-ink/20" : "border-ink/[0.12] bg-surface-base/60"
      } ${className}`}
    >
      {!decorative && <span className="sr-only">{dayTitle(date)}</span>}
      <span aria-hidden="true" className={`font-label uppercase tracking-[0.16em] ${s.band} ${empty ? "text-ink-dim" : `font-semibold ${tone.band ?? `${tone.solid} text-surface-base`}`}`}>
        {DOW_SHORT[d.getUTCDay()]}
      </span>
      <span aria-hidden="true" className={`font-display font-semibold leading-none tabular-nums ${s.day} ${empty ? "text-ink-dim" : "text-ink"}`}>
        {d.getUTCDate()}
      </span>
      <span aria-hidden="true" className={`font-label uppercase tracking-[0.16em] text-ink-dim ${s.month}`}>{MONTH_SHORT[d.getUTCMonth()]}</span>
    </time>
  );
}
