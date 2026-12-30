// app/components/admin/instrumentFill.ts
//
// The greedy filler for INSTRUMENT seats on weekend columns (spec
// 2026-09-09-member-instruments-auto-fill-design.md §6). Sibling of
// `localFill.ts`, and like it NOT the solver — never describe it as one in the
// UI. CP-SAT knows five voice roles and nothing else (D5); instruments were
// manual until this module.
//
// What it guarantees (§6.2, amended by ADR-0112): inside each calendar month, per
// MEMBER, first the total and then the Saturdays and Sundays are shared out. It
// works in two steps: seats are filled one service at a time by whoever holds the
// fewest this month (`orderForFill`), and then the month as a whole is evened out
// by trading this run's own seats (`balanceMonth`), because one service at a time
// cannot see the days still to come. The three months before only decide who
// gets the odd seat. When every player of an instrument declares only that
// instrument, the total IS the per-instrument "difference ≤ 1" Frank asked for; a
// two-instrument member is balanced as a person, and their count on any ONE
// instrument may lag — confirmed as the intended reading.
//
// The two traps the review found, and where each is closed:
//  1. Eligibility is NEVER re-implemented here. The pool is `rankCandidates`
//     re-run per placement against `working`, filtered on `eligible` and
//     `!undeclared`. That single call is what enforces Tipo, availability, and
//     the seat-clash rule (a member already on another `instrumento:` row of
//     this column, or in one of its voice seats unless marked «Canta y toca a
//     la vez», is `blockedReason` — `seatsClash`, exactly the C2 refusal the
//     picker and `moveGate` apply to a human). Round 1 of the review caught a
//     version that forked this and seated one person on Keys and Drums the
//     same day; the voice half closes Iker on Coro and Drums (ADR-0078).
//  2. Vacate happens ONCE, before any counting. A previous Auto's `origin:
//     "auto"` instrument cells are emptied in one pass over the whole grid, so
//     `working` never holds a pick this run has not made. Round 2 caught a
//     version that vacated inside the column loop: stale picks in later columns
//     counted as seats held while earlier columns were filled, and the same
//     inputs produced two different rosters.
//
// INSTRUMENT RULES (ADR-0103). A weekend row may carry a rule: how many people it
// takes, who goes first, who never plays it there. With none, this does what it
// did before rules existed. Each part lands in one place:
//  - `never` is not read for the pick at all: `rankCandidates` already refuses it
//    (`ruleBlockedReason`, through `evaluate`), so Auto, the picker, the drag gate
//    and the chat cannot disagree.
//  - `first` runs as its own pass BEFORE the thinnest-pool order. Someone who
//    declares two instruments would otherwise be taken by the thinner row a moment
//    before the row that asked for them.
//    In the month's trades it is the first mark, above any balance.
//  - `seats` is the row's target. A seat nobody can take stays empty and is
//    reported, one entry per seat; the filler never relaxes a rule to fill it.

import type { ParticipantRole } from "@/app/utils/computeParticipation";
import { rankCandidates, type RankedCandidate, type RankMember } from "./candidateRanking";
import { withAutoCell } from "./localFill";
import {
  assignedForColumn,
  cellsToParticipantRoles,
  rowAppliesTo,
  seatDefForRow,
  type GridCell,
  type GridColumn,
  type GridRow,
  type SavedRole,
  type SolverConfig,
} from "./plannerModel";
import { balanceMonth, gridTurns, savedTurns, turnCounts, turnsInMonth, type PlacedSeat } from "./instrumentBalance";
import { instrumentRuleFor, instrumentSeatsFor, ruleMemberIds } from "./instrumentRules";
import { instrumentSeatDef, isKnownInstrument } from "./seatModel";

export const INSTRUMENT_ROW_PREFIX = "instrumento:";

export function isInstrumentRowId(rowId: string): boolean {
  return rowId.startsWith(INSTRUMENT_ROW_PREFIX);
}

export interface FillInstrumentsInput {
  /** The whole grid, every column type. Only weekend columns are filled unless `fillColumns` names others. */
  columns: GridColumn[];
  /**
   * GROUP FILL (`groupFill.ts`). When present, fill EXACTLY these columns, in
   * this order — specials included — and vacate nothing: a stored-mode group
   * fill must never undo a pick it did not make. Absent ⇒ today's behaviour:
   * weekend columns by date, their previous auto instrument cells vacated first.
   */
  fillColumns?: GridColumn[];
  rows: GridRow[];
  /** Post-solve, post-special-fill cells. */
  cells: GridCell[];
  members: RankMember[];
  /** `rankCandidates` needs it; the ORDER below ignores it (`history` is what the balance reads). */
  savedWindow: ParticipantRole[];
  /**
   * Services already saved (`instrumentHistoryFor`): the months before the planned ones, and any
   * service of those months that is not on this grid. Weekend fills only (ADR-0112). Absent = none.
   */
  history?: SavedRole[];
  /** `rankCandidates` needs it for rule blocks; `instrumentRules` sets seats and who goes first. */
  config?: SolverConfig;
}

export interface FillInstrumentsResult {
  /** The whole grid, merged — every cell this did not touch survives by reference. */
  cells: GridCell[];
  /** ONE ENTRY PER SEAT left empty on a row that HAS declarers. */
  unfilled: { columnId: string; rowId: string }[];
}

type Seat = { columnId: string; rowId: string };

const isWeekend = (c: GridColumn) => c.type === "sunday_role" || c.type === "saturday_role";

/**
 * Step 0 — every auto instrument cell on a weekend column, emptied, in one
 * pass. If the same member is re-picked into this seat later this run, the
 * fresh `GridOccupant` carries no `itemKey` even though the vacated one did —
 * dropping it is knowingly inert today: no writer reads `itemKey` off an
 * instrument occupant, and `serializeStoredColumn` rebuilds the stored array
 * from `memberId` + the row's label, not from a carried-over key.
 */
function vacateAutoInstrumentCells(cells: GridCell[], weekendIds: Set<string>): GridCell[] {
  return cells.map((c) =>
    weekendIds.has(c.columnId) && isInstrumentRowId(c.rowId) && c.origin === "auto"
      ? { ...c, occupants: [], origin: "empty" as const }
      : c,
  );
}

/** Instrument seats held per member over the whole grid, all instrument rows, every column. */
export function seatCounts(cells: GridCell[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of cells) {
    if (!isInstrumentRowId(c.rowId)) continue;
    for (const o of c.occupants) out.set(o.memberId, (out.get(o.memberId) ?? 0) + 1);
  }
  return out;
}

/** Members holding ANY instrument row on the given column. */
export function instrumentalistsOn(cells: GridCell[], columnId: string): Set<string> {
  const out = new Set<string>();
  for (const c of cells) {
    if (c.columnId !== columnId || !isInstrumentRowId(c.rowId)) continue;
    for (const o of c.occupants) out.add(o.memberId);
  }
  return out;
}

/**
 * The rows `fillInstruments` may touch (see its comment): a known instrument whose row id is the id
 * its own label derives. Exported so the availability proposals (ADR-0079) order exactly these rows
 * as the filler does, and no other.
 */
export function isFillableInstrumentRow(r: GridRow): boolean {
  return isInstrumentRowId(r.id) && isKnownInstrument(r.label) && instrumentSeatDef(r.label).id === r.id;
}

/** A weekend column: the only columns `fillInstruments` fills. */
export const isInstrumentFillColumn = (c: GridColumn) => isWeekend(c);

export function fillInstruments(input: FillInstrumentsInput): FillInstrumentsResult {
  const { columns, rows, members, savedWindow, history = [], config } = input;
  const unfilled: Seat[] = [];

  const weekend = columns.filter(isWeekend).sort((a, b) => a.date.localeCompare(b.date));
  const targets = input.fillColumns ?? weekend;
  let working = input.fillColumns
    ? input.cells
    : vacateAutoInstrumentCells(input.cells, new Set(weekend.map((c) => c.columnId)));

  // Rows the filler may touch: instrument rows inside the member vocabulary
  // AND whose id agrees with the id `seatDefForRow` would derive from the
  // row's own label. Stored-mode rows keep their case as written on the role
  // document (`normalizeLabel`, not `normalizeSeatName`), so a legacy-spelled
  // row like `{ id: "instrumento:keys", label: "keys" }` passes
  // `isKnownInstrument` (case-insensitive) but collides on id with the
  // canonical `instrumento:Keys` row — `seatDefForRow` maps BOTH to the same
  // seat, so filling the legacy row would double-seat one instrument under a
  // non-canonical label. Requiring `instrumentSeatDef(row.label).id ===
  // row.id` is what `seatDefForRow(row).id === row.id` must hold for
  // everything the filler touches; a legacy-spelled row then stays manual,
  // with no marker, exactly like a zero-declarer row.
  const instrumentRows = rows.filter(isFillableInstrumentRow);

  // The month's balance is for weekends: a group of specials rotates inside the group alone.
  const byMonth = targets.every(isWeekend);
  const saved = byMonth ? savedTurns(history, columns) : [];
  const turnsOf = (cells: GridCell[]) => [...saved, ...gridTurns(cells, columns)];
  /** This month's own picks, in placement order. */
  let placed: (PlacedSeat & { position: number })[] = [];

  /**
   * Seat one more person on the row, ranked against `working` — the state as of THIS placement —
   * and never someone already in the cell (`rankCandidates` exempts the seat's own occupants so a
   * human can toggle them off). `only` narrows the pool to a rule's `first`. False = nobody can.
   */
  const placeOne = (column: GridColumn, row: GridRow, previousColumnId: string | null, only?: ReadonlySet<string>): boolean => {
    const existing = working.find((c) => c.columnId === column.columnId && c.rowId === row.id);
    const seated = (existing?.occupants ?? []).map((o) => o.memberId);
    const windowRoles = [...savedWindow, ...cellsToParticipantRoles(working, columns, members)];
    const assigned = assignedForColumn(working, rows, column.columnId);
    const pool = rankCandidates({
      seat: seatDefForRow(row), date: column.date, members, windowRoles, assigned, column, config,
    }).filter((c) => c.eligible && !c.undeclared && !seated.includes(c.id) && (!only || only.has(c.id)));
    if (pool.length === 0) return false;
    const playedPrevious = previousColumnId ? instrumentalistsOn(working, previousColumnId) : new Set<string>();
    const month = turnsInMonth(turnsOf(working), column.date.slice(0, 7));
    const pick = (
      byMonth
        ? orderForFill(pool, turnCounts(month), playedPrevious, turnCounts(month, column.type))
        : orderForFill(pool, seatCounts(working), playedPrevious)
    )[0];
    placed.push({ column, rowId: row.id, memberId: pick.id, position: seated.length });
    working = withAutoCell(working, column.columnId, row.id, [...seated, pick.id]);
    // A cell a human started stays theirs: `vacateAutoInstrumentCells` empties whole cells, so
    // marking a topped-up one "auto" would drop the human's pick on the next Auto.
    if (existing && existing.occupants.length > 0 && existing.origin !== "auto") {
      working = working.map((c) =>
        c.columnId === column.columnId && c.rowId === row.id ? { ...c, origin: existing.origin } : c,
      );
    }
    return true;
  };

  /** `cells` with this month's own picks replaced, seat by seat, by `seats` (same order as `placed`). */
  const withSeats = (seats: readonly PlacedSeat[]): GridCell[] =>
    working.map((c) => {
      const mine = placed.flatMap((p, i) =>
        p.column.columnId === c.columnId && p.rowId === c.rowId && p.memberId !== seats[i].memberId ? [i] : [],
      );
      if (mine.length === 0) return c;
      const occupants = [...c.occupants];
      for (const i of mine) occupants[placed[i].position] = { memberId: seats[i].memberId };
      return { ...c, occupants };
    });

  const firstCache = new Map<string, Set<string>>();
  /** Whoever a rule puts first on this row that day; empty without one. */
  const firstOn = (column: GridColumn, rowId: string): Set<string> => {
    const key = `${column.type}|${rowId}`;
    let first = firstCache.get(key);
    if (!first) firstCache.set(key, (first = ruleMemberIds(instrumentRuleFor(config, column, rowId)?.rule.first ?? [], members)));
    return first;
  };

  /** Even out the month just filled, by trading this run's picks (ADR-0112). */
  const settleMonth = (month: string) => {
    const mine = new Set(placed.map((p) => `${p.column.columnId}|${p.rowId}|${p.memberId}`));
    const others = working.map((c) => ({
      ...c, occupants: c.occupants.filter((o) => !mine.has(`${c.columnId}|${c.rowId}|${o.memberId}`)),
    }));
    const rowById = new Map(instrumentRows.map((r) => [r.id, r]));
    // `asking` is judged as if not seated yet: the gate exempts whoever already holds the seat, so
    // that a person can be kept or toggled off, and would wave a barred player through.
    const verdicts = (cells: GridCell[], column: GridColumn, row: GridRow, asking?: string) =>
      rankCandidates({
        seat: seatDefForRow(row), date: column.date, members, windowRoles: [],
        assigned: assignedForColumn(cells, rows, column.columnId).filter((a) => a.seatId !== row.id || a.memberId !== asking),
        column, config,
      });
    const players = new Map(
      [...new Set(placed.map((p) => p.rowId))].map((rowId) => {
        const { column } = placed.find((p) => p.rowId === rowId)!;
        return [rowId, verdicts([], column, rowById.get(rowId)!).filter((c) => !c.undeclared).map((c) => c.id)];
      }),
    );
    const seats = balanceMonth({
      month,
      seats: placed.map(({ column, rowId, memberId }) => ({ column, rowId, memberId })),
      fixed: turnsOf(others),
      playersOf: (rowId) => players.get(rowId) ?? [],
      passesOverFirst: (column, rowId, memberId) => {
        const first = firstOn(column, rowId);
        return first.size > 0 && !first.has(memberId);
      },
      canTake: (next, i, memberId) => {
        const { column, rowId } = placed[i];
        const cells = withSeats(next);
        const here = cells.find((c) => c.columnId === column.columnId && c.rowId === rowId)?.occupants ?? [];
        if (here.filter((o) => o.memberId === memberId).length !== 1) return false;
        return verdicts(cells, column, rowById.get(rowId)!, memberId).some((c) => c.id === memberId && c.eligible && !c.undeclared);
      },
    });
    working = withSeats(seats);
    placed = placed.map((p, i) => ({ ...p, memberId: seats[i].memberId }));
  };
  const seatedOn = (column: GridColumn, row: GridRow) =>
    working.find((c) => c.columnId === column.columnId && c.rowId === row.id)?.occupants.length ?? 0;

  /** Fill every open seat of one column; the ones nobody can take come back. */
  const fillColumn = (column: GridColumn, previousColumnId: string | null): Seat[] => {
    const open: Seat[] = [];
    // Declarer count per row, through `rankCandidates` (never a direct read of
    // `instruments`): Tipo filter applied, `undeclared` computed. Rows with
    // zero declarers are skipped; the rest go thinnest pool first, then `rows`
    // order, so equal pools resolve deterministically. Someone a rule bars from
    // the row does not thicken its pool, but still counts as a declarer: a row
    // whose every player is barred is an empty seat to report, not a row nobody plays.
    const candidateRows = instrumentRows
      .filter((row) => rowAppliesTo(row, column))
      .map((row, index) => {
        const declarers = rankCandidates({
          seat: seatDefForRow(row), date: column.date, members, windowRoles: [], assigned: [],
        }).filter((c) => !c.undeclared);
        const rule = instrumentRuleFor(config, column, row.id)?.rule;
        const barred = ruleMemberIds(rule?.never ?? [], members);
        return {
          row,
          index,
          declarers: declarers.length,
          players: declarers.filter((c) => !barred.has(c.id)).length,
          first: firstOn(column, row.id),
          seats: instrumentSeatsFor(config, column, row.id),
        };
      })
      .filter((x) => x.declarers > 0)
      .sort((a, b) => a.players - b.players || a.index - b.index);

    // Pass 1: whoever a rule puts first, before any thinner row can take them.
    for (const { row, first, seats } of candidateRows) {
      if (first.size === 0) continue;
      while (seatedOn(column, row) < seats && placeOne(column, row, previousColumnId, first));
    }
    // Pass 2: every seat still open, by balance.
    for (const { row, seats } of candidateRows) {
      while (seatedOn(column, row) < seats) {
        if (placeOne(column, row, previousColumnId)) continue;
        for (let left = seats - seatedOn(column, row); left > 0; left--) {
          open.push({ columnId: column.columnId, rowId: row.id });
        }
        break;
      }
    }
    return open;
  };

  const months = byMonth ? [...new Set(targets.map((c) => c.date.slice(0, 7)))] : [null];
  let last: string | null = null;
  for (const month of months) {
    const mine = month === null ? targets : targets.filter((c) => c.date.slice(0, 7) === month);
    placed = [];
    // A trade can free somebody who plays two instruments on a service whose other seat had stayed
    // empty for want of them. So the month is filled and evened out until nothing new is seated:
    // every extra round fills at least one seat, and trades never empty one.
    for (;;) {
      const before = placed.length;
      const open: Seat[] = [];
      let previous = last;
      for (const column of mine) {
        open.push(...fillColumn(column, previous));
        previous = column.columnId;
      }
      if (month === null || placed.length === before) {
        unfilled.push(...open);
        break;
      }
      settleMonth(month);
    }
    last = mine[mine.length - 1]?.columnId ?? last;
  }

  return { cells: working, unfilled };
}

/**
 * The filler's ordering key (§6.2 step 3, ADR-0112): fewest instrument seats this month
 * (per member, all rows), then fewest on this day of the weekend (`dayCounts`: Saturdays
 * for a Saturday; absent for a special), then did NOT play on the immediately previous weekend
 * column (the alternation), then `RankedCandidate.name` — `displayName`, i.e.
 * alias when set, else `member_name` — in Spanish collation (the name the
 * picker shows; a deliberate choice over raw `member_name`). Decorated with the
 * incoming index so ties are broken explicitly, never by trusting the engine's
 * sort.
 */
export function orderForFill(
  pool: RankedCandidate[],
  counts: Map<string, number>,
  playedPrevious: Set<string>,
  dayCounts: Map<string, number> = new Map(),
): RankedCandidate[] {
  return pool
    .map((c, i) => ({ c, i, count: counts.get(c.id) ?? 0, day: dayCounts.get(c.id) ?? 0, prev: playedPrevious.has(c.id) ? 1 : 0 }))
    .sort((a, b) => a.count - b.count || a.day - b.day || a.prev - b.prev || a.c.name.localeCompare(b.c.name, "es") || a.i - b.i)
    .map((x) => x.c);
}

/**
 * The render-time gate (§6.3), SCOPED to instrument rows: an instrument entry
 * whose seat a human filled after Auto is dropped. `seatsOf` is how many people
 * the row takes there (an instrument rule may ask for two, ADR-0103), so a row
 * with one of its two seats taken still shows the one missing.
 * Voice and special entries are one per missing SLOT — a Coro with one of three
 * seated has two entries and a non-empty cell — so they pass through untouched.
 * The `unfilled` STATE and its merge rules are not modified; only what renders.
 */
export function renderableUnfilled(
  unfilled: Seat[],
  cells: GridCell[],
  seatsOf: (columnId: string, rowId: string) => number = () => 1,
): Seat[] {
  const key = (x: Seat) => `${x.columnId}|${x.rowId}`;
  const occupied = new Map(
    cells.filter((c) => isInstrumentRowId(c.rowId) && c.occupants.length > 0).map((c) => [key(c), c.occupants.length]),
  );
  const shown = new Map<string, number>();
  return unfilled.filter((u) => {
    if (!isInstrumentRowId(u.rowId)) return true;
    const taken = occupied.get(key(u)) ?? 0;
    if (taken === 0) return true;
    const already = shown.get(key(u)) ?? 0;
    if (already >= seatsOf(u.columnId, u.rowId) - taken) return false;
    shown.set(key(u), already + 1);
    return true;
  });
}
