// app/components/DayDots.tsx
// The calendar's one colour device (ADR-0067): a day that carries a service shows a
// 5 px dot per service in the agenda's tone vocabulary (`TONE_RAIL`), under the
// number, on a NEUTRAL cell — never a tinted fill. The strip and the month grid
// both render this row, so the two views can never disagree about what a colour
// means, and a Sunday that also hosts a special shows two dots instead of a
// "several services" corner mark the legend had to explain.
//
// `mine` adds a fourth dot in the app's one green (the «millones» pass, 2026-10-24):
// the day the signed-in member serves used to paint its NUMBER positive, which made
// «tú» look like a second kind of day; as a dot it sits in the same row as the day's
// other facts, and the legend can name it («Te toca»).
// NEUTRAL module — no hooks — so a Server Component could render it.
import { TONE_RAIL, type Tone } from "../utils/agenda";

/** The mark's SHAPE says what the colour says («Bloque con luz», 2.0: nothing by colour alone):
 *  round for a worship service, square for another ministry's day. */
export const DOT_SHAPE: Record<Tone, string> = {
  sat: "rounded-full",
  sun: "rounded-full",
  special: "rounded-full",
  kids: "rounded-[1px]",
  jovenes: "rounded-[1px]",
};
/** «Te toca»: a short bar, in the one green. */
export const MINE_MARK = "h-[4px] w-[9px] rounded-full";

/** Past this many services the row stops growing — three same-day sets is the realistic ceiling. */
const MAX_DOTS = 3;

export default function DayDots({ tones, mine = false }: { tones: Tone[]; mine?: boolean }) {
  if (tones.length === 0 && !mine) return null;
  return (
    <span aria-hidden className="flex h-[5px] items-center justify-center gap-[3px]" data-testid="day-dots">
      {tones.slice(0, MAX_DOTS).map((tone, i) => (
        <span key={i} className={`h-[5px] w-[5px] ${DOT_SHAPE[tone]} ${TONE_RAIL[tone]}`} />
      ))}
      {mine && <span className={`${MINE_MARK} bg-positive-fg`} data-mine="" />}
    </span>
  );
}

/** The day-number circle the strip and the grid share, so a day looks the same in both
 *  (the «millones» pass): the number in the display face, no card around it; the dots
 *  sit UNDER the circle, outside it, so a fill never recolours them. */
export const DAY_CELL_BASE =
  "brand-hit relative flex items-center justify-center rounded-full font-display font-semibold leading-none tabular-nums transition-[color,background-color,box-shadow,transform] duration-fast ease-out-brand";
/** A day with a service: ink, pressable. */
export const DAY_CELL_LIT = "text-ink cursor-pointer hover:text-accent";
/** A day with a service the fetch already passed (a browsed month): still pressable, quieter. */
export const DAY_CELL_LIT_PAST = "text-ink-muted cursor-pointer hover:text-accent";
/** A day with nothing on it: just the number, not an affordance. */
export const DAY_CELL_EMPTY = "text-mono-400 cursor-default";
/** Today: a thin inset ink ring, whatever the day carries. */
export const DAY_CELL_TODAY = "ring-1 ring-inset ring-ink/70";
/** Today while SELECTED: the ring takes the fill's own ink. */
export const DAY_CELL_TODAY_ON_FILL = "ring-1 ring-inset ring-on-brand/70";
/** The grid's selected day: the brand fill. */
export const DAY_CELL_SELECTED = "border border-brand-edge bg-brand text-on-brand cursor-pointer";
