// app/components/admin/instrumentBalance.ts
//
// What "fair" means for the people who play (ADR-0112), and the pass that gets a month there.
// `instrumentFill.ts` seats people one service at a time; this module looks at the whole month
// it produced and trades seats between people of the same row while the month gets fairer.
//
// The order matters, and each line only decides between plans that tie on every line above it:
//   1. whoever an instrument rule puts first has the seat (ADR-0103);
//   2. everyone plays the same number of times in the month (D2, confirmed 2026-09-09);
//   3. nobody plays Saturday and Sunday of one weekend when it can be avoided;
//   4. within the month, each person's Saturdays and Sundays are shared out too;
//   5. the odd seat goes to whoever has played less over the three months before;
//   6. the odd Saturday or Sunday goes to whoever has had fewer of that day;
//   7. nobody plays two services in a row when it can be avoided.
// The months before (5, 6) only break ties. Someone new, or back after two months away, does not
// get every service until they catch up: every month is fair on its own first.
//
// It never decides who MAY sit somewhere: every trade is asked of the caller's `canTake`, which is
// `rankCandidates` (absences, rules, seat clashes). Pure: no React, no I/O, no randomness.

import type { ParticipantRole } from "@/app/utils/computeParticipation";
import { countsForFairness } from "@/app/utils/countsForFairness";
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

/**
 * A weekend service is always a turn. A special is one only when it counts for fairness, as in the
 * voices' ledger: six sessions of a camp must not cost somebody the whole month of Sundays.
 */
const isTurn = (type: ServiceKind, counts: boolean) => type !== "special_role" || counts;

/** The turns on the grid: every instrument seat of every column that counts. */
export function gridTurns(cells: readonly GridCell[], columns: readonly GridColumn[]): Turn[] {
  const byId = new Map(columns.map((c) => [c.columnId, c]));
  const out: Turn[] = [];
  for (const cell of cells) {
    const column = byId.get(cell.columnId);
    if (!column || !isTurn(column.type, column.countsForFairness) || !cell.rowId.startsWith(INSTRUMENT_ROW_PREFIX)) continue;
    for (const o of cell.occupants) out.push({ memberId: o.memberId, date: column.date, type: column.type });
  }
  return out;
}

/** The turns already saved, minus any service the grid is planning itself (the grid's copy wins). */
export function savedTurns(history: readonly SavedRole[], columns: readonly GridColumn[]): Turn[] {
  const onGrid = new Set(columns.map((c) => serviceKey(c.type, c.date, c.serviceName)));
  const out: Turn[] = [];
  for (const role of history) {
    if (!isTurn(role._type, countsForFairness(role)) || onGrid.has(serviceKey(role._type, role.date, role.service_name))) continue;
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

/** Two services further apart than this, one weekend with nothing between them, are not «in a row». */
const IN_A_ROW_DAYS = 14;
const daysApart = (a: string, b: string) =>
  Math.round(Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000);

const isWeekendDay = (type: ServiceKind) => type !== "special_role";

/**
 * A month's marks, kept up to date one turn at a time. Trying a trade is then a few sums instead
 * of a recount of three months of services, which is what a board with many players needs.
 *
 * Totals and days are sums of squares: for a fixed number of seats, the smallest one is the most
 * even share. The two marks about neighbours (both days of a weekend, two services in a row) read
 * every date they are given, also after the month: a Saturday 31st has its Sunday in the next one.
 */
class MonthMarks {
  /** Per person: [month, month Sat, month Sun, with the months before, ... Sat, ... Sun]. */
  private counts = new Map<string, number[]>();
  private sums = [0, 0, 0, 0, 0, 0];
  private seated = new Map<string, Map<string, number>>();
  /** Per weekend date, the services beside it and whether they share its weekend. */
  private beside = new Map<string, { date: string; sameWeekend: boolean }[]>();
  private doubles = 0;
  private inARow = 0;
  private since: string;

  /** `dates` = every weekend date that will ever be added; a trade never changes them. */
  constructor(private month: string, dates: Iterable<string>) {
    const sorted = [...new Set(dates)].sort();
    sorted.forEach((date, i) => {
      const near = [sorted[i - 1], sorted[i + 1]].filter((d) => d !== undefined && daysApart(date, d) <= IN_A_ROW_DAYS);
      this.beside.set(date, near.map((d) => ({ date: d, sameWeekend: daysApart(date, d) === 1 })));
    });
    this.since = shiftMonth(month, -HISTORY_MONTHS);
  }

  add(turn: Turn, by: 1 | -1 = 1): void {
    const at = monthOf(turn);
    if (at >= this.since && at <= this.month) {
      const day = turn.type === "saturday_role" ? 1 : turn.type === "sunday_role" ? 2 : 0;
      this.bump(turn.memberId, 3, by);
      if (day) this.bump(turn.memberId, 3 + day, by);
      if (at === this.month) {
        this.bump(turn.memberId, 0, by);
        if (day) this.bump(turn.memberId, day, by);
      }
    }
    if (isWeekendDay(turn.type)) this.sit(turn, by);
  }

  private bump(id: string, k: number, by: 1 | -1) {
    let mine = this.counts.get(id);
    if (!mine) this.counts.set(id, (mine = [0, 0, 0, 0, 0, 0]));
    this.sums[k] += 2 * by * mine[k] + 1;
    mine[k] += by;
  }

  private sit({ memberId, date }: Turn, by: 1 | -1) {
    let here = this.seated.get(date);
    if (!here) this.seated.set(date, (here = new Map()));
    const before = here.get(memberId) ?? 0;
    here.set(memberId, before + by);
    // Two instruments on one service are one presence.
    if ((before > 0) === (before + by > 0)) return;
    for (const near of this.beside.get(date) ?? []) {
      if ((this.seated.get(near.date)?.get(memberId) ?? 0) === 0) continue;
      this.inARow += by;
      if (near.sameWeekend) this.doubles += by;
    }
  }

  /** Best first; compared left to right, lower is fairer. */
  marks(): number[] {
    const [total, sat, sun, allTotal, allSat, allSun] = this.sums;
    return [total, this.doubles, sat + sun, allTotal, allSat + allSun, this.inARow];
  }
}

const weekendDates = (turns: readonly Turn[]) => turns.filter((t) => isWeekendDay(t.type)).map((t) => t.date);

/** A month's marks for a list of turns. */
export function monthScore(turns: readonly Turn[], month: string): number[] {
  const marks = new MonthMarks(month, weekendDates(turns));
  for (const t of turns) marks.add(t);
  return marks.marks();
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
 * the same month always gives the same plan. Every accepted change lowers the marks, so it ends.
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
  /** Does a rule put somebody else first on this seat? */
  passesOverFirst: (column: GridColumn, rowId: string, memberId: string) => boolean;
  canTake: (seats: readonly PlacedSeat[], index: number, memberId: string) => boolean;
}): PlacedSeat[] {
  const { month, fixed, playersOf, passesOverFirst, canTake } = input;
  let seats = [...input.seats];
  const turnOf = (s: PlacedSeat, memberId = s.memberId): Turn => ({ memberId, date: s.column.date, type: s.column.type });
  const marks = new MonthMarks(month, weekendDates([...fixed, ...seats.map((s) => turnOf(s))]));
  for (const t of fixed) marks.add(t);
  for (const s of seats) marks.add(turnOf(s));
  const over = (s: PlacedSeat, memberId = s.memberId) => (passesOverFirst(s.column, s.rowId, memberId) ? 1 : 0);
  let passedOver = seats.reduce((n, s) => n + over(s), 0);

  type Change = { index: number; memberId: string };
  /** Make a change (`1`) or take it back (`-1`); the marks follow. */
  const make = (change: readonly Change[], way: 1 | -1) => {
    for (const { index, memberId } of change) {
      marks.add(turnOf(seats[index]), way === 1 ? -1 : 1);
      marks.add(turnOf(seats[index], memberId), way);
      passedOver += way * (over(seats[index], memberId) - over(seats[index]));
    }
  };
  const score = () => [passedOver, ...marks.marks()];
  const after = (change: readonly Change[]) => {
    const next = [...seats];
    for (const { index, memberId } of change) next[index] = { ...next[index], memberId };
    return next;
  };

  for (;;) {
    let best: Change[] | null = null;
    let bestScore = score();
    const consider = (change: Change[]) => {
      make(change, 1);
      const got = score();
      make(change, -1);
      if (!better(got, bestScore)) return;
      const next = after(change);
      if (change.every((c) => canTake(next, c.index, c.memberId))) [best, bestScore] = [change, got];
    };
    for (let i = 0; i < seats.length; i++) {
      for (const id of playersOf(seats[i].rowId)) {
        if (id !== seats[i].memberId) consider([{ index: i, memberId: id }]);
      }
      for (let j = i + 1; j < seats.length; j++) {
        if (seats[j].rowId !== seats[i].rowId || seats[j].memberId === seats[i].memberId) continue;
        if (seats[j].column.columnId === seats[i].column.columnId) continue;
        consider([{ index: i, memberId: seats[j].memberId }, { index: j, memberId: seats[i].memberId }]);
      }
    }
    if (!best) return seats;
    make(best, 1);
    seats = after(best);
  }
}
