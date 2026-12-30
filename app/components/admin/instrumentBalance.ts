// app/components/admin/instrumentBalance.ts
//
// What "fair" means for the people who play (ADR-0112), and the pass that gets a month there.
// `instrumentFill.ts` seats people one service at a time; this module looks at the whole month
// it produced and trades seats between people of the same row while the month gets fairer.
//
// The order matters, and each line only decides between plans that tie on every line above it:
//   1. everyone plays the same number of times in the month (D2, confirmed 2026-09-09);
//   2. nobody plays Saturday and Sunday of one weekend when it can be avoided;
//   3. within the month, each person's Saturdays and Sundays are shared out too;
//   4. the odd seat goes to whoever has played less over the three months before;
//   5. the odd Saturday or Sunday goes to whoever has had fewer of that day;
//   6. nobody plays two services in a row when it can be avoided.
// The months before (4, 5) only break ties. Someone new, or back after two months away, does not
// get every service until they catch up: every month is fair on its own first.
//
// It never decides who MAY sit somewhere: every trade is asked of the caller's `canTake`, which is
// `rankCandidates` (absences, rules, seat clashes). Pure: no React, no I/O, no randomness.

import type { ParticipantRole } from "@/app/utils/computeParticipation";
import { serviceWeekKey } from "@/app/utils/computeParticipation";
import { shiftMonth } from "@/app/utils/fairnessVocabulary";
import { normalizeServiceName } from "@/app/utils/normalizeLabel";
import type { GridCell, GridColumn, SavedRole } from "./plannerModel";

type ServiceKind = ParticipantRole["_type"];

/** One person on one instrument on one service. */
export interface Turn {
  memberId: string;
  date: string;
  type: ServiceKind;
}

/**
 * How many whole months before the one being filled break its ties: the same three the voices'
 * window reads (`historyWindow`). Whole months, because a window counted in days cuts one in
 * half, and whoever played in the lost half looks like they are owed a turn.
 */
export const HISTORY_MONTHS = 3;

const INSTRUMENT_ROW_PREFIX = "instrumento:";
const serviceKey = (type: ServiceKind, date: string, name: unknown) =>
  `${type}|${date.slice(0, 10)}|${normalizeServiceName(name)}`;
const monthOf = (t: { date: string }) => t.date.slice(0, 7);

/** The turns on the grid: every instrument seat of every column. */
export function gridTurns(cells: readonly GridCell[], columns: readonly GridColumn[]): Turn[] {
  const byId = new Map(columns.map((c) => [c.columnId, c]));
  const out: Turn[] = [];
  for (const cell of cells) {
    const column = byId.get(cell.columnId);
    if (!column || !cell.rowId.startsWith(INSTRUMENT_ROW_PREFIX)) continue;
    for (const o of cell.occupants) out.push({ memberId: o.memberId, date: column.date, type: column.type });
  }
  return out;
}

/** The turns already saved, minus any service the grid is planning itself (the grid's copy wins). */
export function savedTurns(history: readonly SavedRole[], columns: readonly GridColumn[]): Turn[] {
  const onGrid = new Set(columns.map((c) => serviceKey(c.type, c.date, c.serviceName)));
  const out: Turn[] = [];
  for (const role of history) {
    if (onGrid.has(serviceKey(role._type, role.date, role.service_name))) continue;
    for (const seat of role.instruments ?? []) {
      if (seat.person) out.push({ memberId: seat.person._id, date: role.date.slice(0, 10), type: role._type });
    }
  }
  return out;
}

/** How many turns each person has among `turns`, optionally only on one kind of service. */
export function turnCounts(turns: readonly Turn[], type?: ServiceKind): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of turns) {
    if (type && t.type !== type) continue;
    out.set(t.memberId, (out.get(t.memberId) ?? 0) + 1);
  }
  return out;
}

export const turnsInMonth = (turns: readonly Turn[], month: string) => turns.filter((t) => monthOf(t) === month);

/** Sum of squares: for a fixed number of seats, the smallest one is the most even share. */
const spread = (counts: Map<string, number>) => {
  let sum = 0;
  for (const n of counts.values()) sum += n * n;
  return sum;
};
const daySpread = (turns: readonly Turn[]) =>
  spread(turnCounts(turns, "saturday_role")) + spread(turnCounts(turns, "sunday_role"));

/** People who hold both days of one weekend, once per weekend. */
function weekendDoubles(turns: readonly Turn[]): number {
  const days = new Map<string, Set<ServiceKind>>();
  for (const t of turns) {
    if (t.type === "special_role") continue;
    const key = `${t.memberId}|${serviceWeekKey({ _type: t.type, date: t.date } as ParticipantRole)}`;
    const set = days.get(key);
    if (set) set.add(t.type);
    else days.set(key, new Set([t.type]));
  }
  let out = 0;
  for (const set of days.values()) if (set.size > 1) out++;
  return out;
}

/** People who play a weekend service and the very next one, once per pair. */
function backToBack(turns: readonly Turn[]): number {
  const byDate = new Map<string, Set<string>>();
  for (const t of turns) {
    if (t.type === "special_role") continue;
    const set = byDate.get(t.date);
    if (set) set.add(t.memberId);
    else byDate.set(t.date, new Set([t.memberId]));
  }
  const dates = [...byDate.keys()].sort();
  let out = 0;
  for (let i = 1; i < dates.length; i++) {
    const previous = byDate.get(dates[i - 1])!;
    for (const id of byDate.get(dates[i])!) if (previous.has(id)) out++;
  }
  return out;
}

/** The month's marks, best first; compared left to right, lower is fairer. */
export function monthScore(turns: readonly Turn[], month: string): number[] {
  const since = shiftMonth(month, -HISTORY_MONTHS);
  const upTo = turns.filter((t) => monthOf(t) >= since && monthOf(t) <= month);
  const now = turnsInMonth(upTo, month);
  return [
    spread(turnCounts(now)),
    weekendDoubles(upTo),
    daySpread(now),
    spread(turnCounts(upTo)),
    daySpread(upTo),
    backToBack(upTo),
  ];
}

const better = (a: readonly number[], b: readonly number[]) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
};

/** A seat this run filled, so one it may change. */
export interface PlacedSeat {
  column: GridColumn;
  rowId: string;
  memberId: string;
}

/**
 * Trade the month's own seats while that makes it fairer: give one seat to somebody else, or
 * exchange two people of one row. The best change goes first; ties go to the first one found, so
 * the same month always gives the same plan. Every accepted change lowers the score, so it ends.
 *
 * `fixed` = every other turn that counts (hand-made seats, saved services). `canTake` judges a
 * person on a seat with `seats` as the run's seats, the leaving person already out of them.
 */
export function balanceMonth(input: {
  month: string;
  seats: readonly PlacedSeat[];
  fixed: readonly Turn[];
  /** Everyone who could be asked for the row, in a stable order. */
  playersOf: (rowId: string) => readonly string[];
  canTake: (seats: readonly PlacedSeat[], index: number, memberId: string) => boolean;
}): PlacedSeat[] {
  const { month, fixed, playersOf, canTake } = input;
  let seats = [...input.seats];
  const score = (list: readonly PlacedSeat[]) =>
    monthScore([...fixed, ...list.map((s) => ({ memberId: s.memberId, date: s.column.date, type: s.column.type }))], month);
  const put = (list: readonly PlacedSeat[], i: number, memberId: string) =>
    list.map((s, k) => (k === i ? { ...s, memberId } : s));

  for (let current = score(seats); ; ) {
    let best: { seats: PlacedSeat[]; score: number[] } | null = null;
    const consider = (next: PlacedSeat[], changed: number[]) => {
      const nextScore = score(next);
      if (!better(nextScore, best?.score ?? current)) return;
      if (changed.every((i) => canTake(next, i, next[i].memberId))) best = { seats: next, score: nextScore };
    };
    for (let i = 0; i < seats.length; i++) {
      for (const id of playersOf(seats[i].rowId)) {
        if (id !== seats[i].memberId) consider(put(seats, i, id), [i]);
      }
      for (let j = i + 1; j < seats.length; j++) {
        if (seats[j].rowId !== seats[i].rowId || seats[j].memberId === seats[i].memberId) continue;
        if (seats[j].column.columnId === seats[i].column.columnId) continue;
        consider(put(put(seats, i, seats[j].memberId), j, seats[i].memberId), [i, j]);
      }
    }
    if (!best) return seats;
    ({ seats, score: current } = best as { seats: PlacedSeat[]; score: number[] });
  }
}
