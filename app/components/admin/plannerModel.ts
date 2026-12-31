// app/components/admin/plannerModel.ts
//
// The month-grid's shape (rows, columns, cells) and both translations to and
// from the solver's wire format. Pure — no React, no network, no
// `Date.now()`-dependent behaviour. `PlannerGrid` (Task 3) renders what this
// returns and decides nothing; `MonthGenerator` (Task 4) owns the fetch, the
// `cells` state, and threading `previous` across calls.
//
// ONE deliberate exception to "pure": `buildColumns` logs a `console.warn` when
// it drops a duplicate-date column. Reaching that line is already a bug (E3),
// and a silent structural dedupe is exactly the kind of correction that hides
// the defect it corrects. Nothing reads the warning; it is not a return value.
//
// Six things adversarial review found broken in the code this replaces —
// every test in the sibling `__tests__/plannerModel.test.ts` exists because
// one of these was verified, not guessed:
//
//  1. Saturday↔week is ADJACENCY on Sundays, never position (fact 10).
//  2. The positional Saturday fallback is GONE (D16) — a Saturday is never
//     assigned a week by index. The one Saturday with no Sunday after it in
//     the month, the trailing Saturday, is week `weeks + 1` by DEFINITION
//     (`trailingSaturday`, ADR-0048 T1), not by position.
//  3. The rendered column set is an EXPLICIT input (D9) — never inferred from
//     `sundayDates`, so unchecking Domingos can never leak a Sunday draft.
//  4. Every cell is multi-occupant (D3) — voice, instrument and FOH alike.
//  5. Fairness history is derived from the services actually CREATED, never
//     from the solver's raw response (2026-07-30 fix) — `applySolveResponse`
//     used to carry a filtered `counts` field for this (D19's now-removed
//     `total_counts`-recompute-on-filter fix), but that persisted a proposal
//     nobody had committed to, and a hand-edit after Auto never changed what
//     got recorded. `historyEntryFromDrafts` below replaces it, fed only
//     `result.createdLocalIds` from `MonthGenerator`'s create batch.
//  6. Availability rules only ever name POOL members (fact 15) — a DSL-named
//     non-pool member is schedulable while unavailable, by design, not bug.

import type { SolveRequest, SolveResponse } from "@/app/api/admin/solve/route";
import { parseUnfilledSeat } from "@/app/utils/unfilledSeats";
import type { ParticipantRole } from "@/app/utils/computeParticipation";
import type { AssignedSeat, RankMember } from "./candidateRanking";
import {
  DEFAULT_FOH_SEATS,
  DEFAULT_INSTRUMENT_SEATS,
  VOICE_SEATS,
  fohSeatDef,
  instrumentSeatDef,
  type SeatCategory,
  type SeatDef,
} from "./seatModel";
import { newCreationRequestId } from "@/app/utils/monthDraftCreate";
import { normalizeLabel, normalizeServiceName } from "@/app/utils/normalizeLabel";
import { displayMemberName, rulePersonNamesMember } from "@/app/utils/memberRuleNames";
import { WORSHIP_NIGHT_FORMAT, type ServiceFormat } from "@/app/utils/serviceFormat";
import { countsForFairnessDefault } from "@/app/utils/countsForFairness";
import { canonicalRoles, type RoleKey } from "@/app/utils/fairnessVocabulary";

// ─── Grid shape ───────────────────────────────────────────────────────────────

export type CellOrigin = "manual" | "auto" | "empty";

export interface GridOccupant {
  memberId: string;
  /** Stored-role array item identity. Create-preview occupants do not have one. */
  itemKey?: string;
}

/**
 * Rebuild an occupant list from member ids without detaching stored item keys
 * from occupants that remain seated. Repeated member ids consume repeated
 * prior occupants in order; newly added occupants have no stored key.
 */
export function reconcileOccupants(
  previous: readonly GridOccupant[],
  memberIds: readonly string[],
): GridOccupant[] {
  const unused = [...previous];
  return memberIds.map((memberId) => {
    const index = unused.findIndex((occupant) => occupant.memberId === memberId);
    if (index === -1) return { memberId };
    return unused.splice(index, 1)[0];
  });
}

export interface GridCell {
  columnId: string;
  rowId: string;
  occupants: GridOccupant[];
  origin: CellOrigin;
  /**
   * P10 — member ids a HUMAN deliberately seated here despite a hard rule
   * refusing them, one entry per explicit "Asignar de todos modos".
   *
   * **Recorded on the cell, not in component state**, for the same reason
   * `origin` is: the cell is the thing that survives a re-render, a step
   * round-trip and a re-solve, and an override that evaporated on re-render
   * would silently become a violation again. Nothing downstream has to learn
   * about it — `cellsToDrafts` reads `columnId`/`rowId`/`occupants` only, so this
   * costs the create path nothing, exactly as `origin` already proves.
   *
   * Read by `PlannerGrid` alone, for two things: suppressing E13's post-fill
   * re-flag for this member, and rendering the persistent "regla anulada"
   * marker that keeps the exception visible instead of silent. Removing the
   * member from `occupants` clears their entry.
   *
   * **The auto-filler never writes this** (`localFill.ts` neither sets nor
   * reads it) — that asymmetry IS the requirement: a person may make a
   * deliberate exception, the automation may not.
   */
  overrides?: string[];
  /**
   * P10 — which RULE each entry in `overrides` waived: member id → the exact
   * reason `evaluate` gave at the moment the admin clicked "Asignar de todos
   * modos".
   *
   * Without it an override is scoped to (date, row, member) and silently
   * pre-sanctions rules the admin never saw: waive `Frank !with Gali`, add
   * `Gali !in *.Lead` a week later, and the cell reports an exception nobody
   * made. `ruleViolationsForColumn` compares this against the rule firing NOW,
   * so a different one flags fresh.
   *
   * A sibling field rather than a richer `overrides` on purpose: every existing
   * reader wants the plain id list, and `localFill`'s pass-through and
   * `cellsToDrafts`' indifference both stay literally unchanged. `withUpdatedCell`
   * is the single writer and keeps the two in lockstep — an id here with no
   * reason waives nothing, which fails CLOSED (the violation shows in red).
   */
  overrideReasons?: Record<string, string>;
}

// `withUpdatedCell` lives here, not in `PlannerGrid.tsx`, so a server module can call it: the
// MCP proposal editor replays a hand edit through the very helper the grid writes with (plan
// T2.3 (1)), and a value exported from a `"use client"` module is a client reference on the server
// (ADR-0028). `PlannerGrid` and `moveOccupant` import it from here.
/**
 * Writes `memberIds` into one cell, and keeps `overrides` (P10) honest:
 * an id no longer seated cannot stay overridden, so removing a member clears
 * their entry — the alternative is a stale exception that would silence E13's
 * re-flag if the same person were ever seated here again.
 *
 * `addOverride` is the ONLY way an entry is created, and it is reachable from
 * exactly one place: the picker's secondary "Asignar de todos modos" action.
 * It carries the RULE that was waived, not just the person: the two fields are
 * written and pruned together here, so `overrideReasons` can never outlive the
 * seating it describes. See `GridCell.overrideReasons`.
 */
export function withUpdatedCell(
  cells: GridCell[],
  rowId: string,
  columnId: string,
  memberIds: string[],
  addOverride?: { memberId: string; reason: string },
): GridCell[] {
  const idx = cells.findIndex((c) => c.columnId === columnId && c.rowId === rowId);
  const seated = new Set(memberIds);
  const prior = idx === -1 ? [] : (cells[idx].overrides ?? []);
  const priorReasons = idx === -1 ? {} : (cells[idx].overrideReasons ?? {});
  const kept = prior.filter((id) => seated.has(id));
  const add =
    addOverride && seated.has(addOverride.memberId) && !kept.includes(addOverride.memberId)
      ? addOverride
      : null;
  const overrides = add ? [...kept, add.memberId] : kept;
  const overrideReasons: Record<string, string> = {};
  for (const id of overrides) {
    const reason = id === add?.memberId ? add.reason : priorReasons[id];
    if (reason !== undefined) overrideReasons[id] = reason;
  }
  if (idx === -1) {
    return [
      ...cells,
      {
        columnId,
        rowId,
        occupants: reconcileOccupants([], memberIds),
        origin: "manual" as const,
        overrides,
        overrideReasons,
      },
    ];
  }
  const next = [...cells];
  next[idx] = {
    ...next[idx],
    occupants: reconcileOccupants(next[idx].occupants, memberIds),
    origin: "manual",
    overrides,
    overrideReasons,
  };
  return next;
}

export interface GridRow {
  id: string;
  label: string;
  category: SeatCategory;
  /** Auto's fill goal (D6) — advisory only, never a limit and never enforced. */
  target: number | null;
}

export type ColumnType = "sunday_role" | "saturday_role" | "special_role";

export interface GridColumn {
  columnId: string;
  date: string;
  type: ColumnType;
  /**
   * SPECIALS ONLY — the `service_name` a `special_role` document is identified
   * by, alongside its date (`roleCreationReceipt`'s
   * `special_role:${date}:${name}`). Never set on a weekend column: a weekend
   * role stores no `service_name` and a stray one would not change its
   * fingerprint anyway.
   *
   * It is deliberately NOT part of draft IDENTITY (E19) — see `cellsToDrafts`,
   * where it feeds the collision key and nothing else.
   */
  serviceName?: string;
  /**
   * SPECIALS ONLY — the set's "HH:mm" (`app/utils/serviceTime.ts`). Display and
   * order only: NOT identity (E19 — a special's identity is `date + name`), not
   * part of any collision key, and never set on a weekend column.
   */
  time?: string;
  /** SPECIALS ONLY — "worship_night" for a «Noche de alabanza». Never identity. */
  format?: ServiceFormat;
  /**
   * «Cuenta para equidad» (solver v3 C1 §6.1) — the column's value. `buildColumns`
   * returns the RAW one: the type default or a special's composer choice, with no
   * past-month rule (§6.0) and no header edit applied. The EFFECTIVE value — after
   * the past-month rule — is guaranteed only on the columns MonthGenerator hands the
   * grid: create columns pass through `applyCreateCountsEdits` (the admin's header
   * edit over the raw value), and stored columns come from `translateStoredRole` (the
   * GET row's value) plus the header overlay and `effectiveStoredCounts`. Inert under
   * v2: nothing in this module computes with it — `buildSolveRequest` takes no columns.
   */
  countsForFairness: boolean;
}

/** Fail closed when a caller supplies ambiguous or detached grid identity. */
export function assertGridIdentity(columns: GridColumn[], cells: GridCell[] = []): void {
  const ids = new Set<string>();
  for (const column of columns) {
    if (!column.columnId.trim()) throw new Error("Grid column is missing columnId");
    if (ids.has(column.columnId)) {
      throw new Error(`Duplicate grid columnId: ${column.columnId}`);
    }
    ids.add(column.columnId);
  }
  for (const cell of cells) {
    if (!ids.has(cell.columnId)) {
      throw new Error(`Grid cell references unknown columnId: ${cell.columnId}`);
    }
  }
}

// ─── Draft cards (the create-path shape `MonthGenerator` already posts) ──────

export type ServiceType = ColumnType;

export interface DraftInstrumentSlot {
  id: string;
  instrument: string;
  personId: string;
}

export interface DraftFohSlot {
  id: string;
  role: string;
  personId: string;
}

export interface DraftCard {
  localId: string;
  /** Opaque per-draft creation idempotency key — see `monthDraftCreate.ts`. */
  creationRequestId: string;
  _type: ServiceType;
  date: string;
  /** Specials only — carried through to the POST body as `service_name`. */
  service_name?: string;
  /**
   * **"This column once matched a Sanity document", NOT "this name exists".**
   * `cellsToDrafts` computes it as `isExisting || previous.exists`, so it
   * SURVIVES a rename: rename a special that collided and `isExisting` goes
   * back to false while this stays true. It exists to keep a draft's
   * created/occupied state across a re-render and a partial-batch retry (a
   * confirmed create sets it), which is exactly why it must never be read as
   * "there is a document with this name" — see `isExisting` below, and
   * `MonthGenerator`'s `createdTargets`.
   */
  exists: boolean;
  /**
   * **"A Sanity document occupies this exact target RIGHT NOW"** — the raw
   * collision-key hit against `existingRoles`, name-bearing for a special, with
   * no memory of previous calls folded in. The reason channel E17 needs: it is
   * the difference between "skipped because a stored service already occupies
   * this date" and "skipped because the admin ticked Omitir", which
   * `skippedDates` alone cannot tell apart (`PlannerGrid`'s `ColumnHeader`
   * rendered the checkbox UNCHECKED for the former and the badge still said
   * "Se puede crear").
   */
  isExisting: boolean;
  skipped: boolean;
  /** Its column's effective «Cuenta para equidad»; `draftCreateBody` sends it (C1 §6.1). */
  countsForFairness: boolean;
  leads: string[];
  bgvs: string[];
  chorus: string[];
  instruments: DraftInstrumentSlot[];
  foh: DraftFohSlot[];
}

export interface ExistingRoleRef {
  _type: string;
  date: string;
  /**
   * Present on `special_role` documents only. Without it, ONE special stored on
   * a date would mark EVERY special column on that date `skipped: true` (E17) —
   * never posted, and silently, since the "Omitir" checkbox renders
   * `skippedDates` alone.
   */
  service_name?: string;
}

// ─── Solver config + fairness history (mirrors `MonthGenerator`'s local types
// so this module stays importable without a component dependency; Task 4
// switches `MonthGenerator` to import these instead of redeclaring them) ─────

export interface WeekExclusion {
  id: string;
  week: number;
  pattern: string;
}

export interface RestrictionCap {
  id: string;
  pattern: string;
  op: "<=" | ">=" | "==";
  value: number;
  relative: boolean;
  relOffset: number;
}

export interface PersonRestriction {
  id: string;
  person: string;
  excludedPatterns: string[];
  fairness: "none" | "exempt" | "slack";
  fairnessSlack: number;
  weekExclusions: WeekExclusion[];
  caps: RestrictionCap[];
  /**
   * «Domingo: Mes por medio» (solver v3 C3). Present ONLY for «Mes por medio»;
   * absent means «Normal», and «Normal» is never stored. Inert under v2: see
   * `v2View`. The setting only — the cadence STATE is never stored (C2).
   */
  sundayCadence?: "alternate";
}

export interface ConflictRule {
  id: string;
  personA: string;
  personB: string;
  pattern: string;
}

/**
 * The config v2 sees (solver v3 C3 §6.4; parent A8, A34): `sundayCadence` removed
 * from every restriction, and every restriction removed that CARRIED it and,
 * without it, has no clause — no excluded pattern, no week exclusion, no cap and
 * `fairness === "none"` — exactly what the pre-C3 form could not have produced. A
 * restriction that never carried the cadence is never removed, clause-less or not
 * (a «Holgura 0» one stays, as today).
 *
 * Applied where v2 reads restriction PERSONS rather than clauses — `solverPools`
 * (both its callers: `buildSolveRequest` and the pin board) and the first-match
 * `isExcludedFromLead` — so a cadence-only card never injects its person into
 * `support`, never makes a member with no Tipo refuse the month, and never
 * shadows another card. `cadenceV2Inert.test.ts` asserts every v2 answer equal
 * for `C` and `v2View(C)`.
 */
export function v2View<C extends Pick<SolverConfig, "restrictions">>(config: C): C {
  return {
    ...config,
    restrictions: config.restrictions.flatMap((r) => {
      if (r.sundayCadence === undefined) return [r];
      const { sundayCadence: _cadence, ...rest } = r;
      void _cadence;
      const clauseless =
        rest.excludedPatterns.length === 0 &&
        rest.weekExclusions.length === 0 &&
        rest.caps.length === 0 &&
        rest.fairness === "none";
      return clauseless ? [] : [rest];
    }),
  };
}

export interface PresenceRule {
  id: string;
  persons: string[];
  pattern: string;
}

/** The weekend days an instrument rule may name (ADR-0103). A special answers to none. */
export const INSTRUMENT_RULE_DAYS = ["Sun", "Sat"] as const;
export type InstrumentRuleDay = (typeof INSTRUMENT_RULE_DAYS)[number];

/**
 * What Auto does with ONE instrument on ONE weekend day (ADR-0103). At most one per
 * (instrument, day). Read by the instrument filler (`instrumentFill.ts`) and, for `never`,
 * by the hard-rule gate (`ruleEnforcement.ts`); neither solver ever sees it, because
 * neither knows an instrument exists.
 */
export interface InstrumentRule {
  id: string;
  /** One of `DEFAULT_INSTRUMENT_SEATS`, canonical spelling. */
  instrument: string;
  day: InstrumentRuleDay;
  /** How many people Auto seats. 1 is what it does with no rule. */
  seats: number;
  /** People who go before anyone else, whatever they already hold this month. A group, not an order. */
  first: string[];
  /** People who do not play this instrument this day: a hard block, for Auto and for a manual pick. */
  never: string[];
}

export interface SolverConfig {
  sundayLeads: string[];
  saturdayLeads: string[];
  support: string[];
  restrictions: PersonRestriction[];
  conflicts: ConflictRule[];
  presence: PresenceRule[];
  /** Absent until the first one is saved, so a document without them keeps its bytes (ADR-0103). */
  instrumentRules?: InstrumentRule[];
}

export interface SolverHistoryEntry {
  key: string; // "YYYY-M"
  year: number;
  month: number;
  total_counts: Record<string, number>;
  role_counts: Record<string, Record<string, number>>;
}

// ─── Row/column shape ─────────────────────────────────────────────────────────

const VOICE_TARGETS: Record<string, number> = { lead: 2, bgv: 3, coro: 3 };

/**
 * Seeded for an uncreated month. Defaults give 3 voice + 5 instrument + 1 FOH
 * = 9 rows, matching `DEFAULT_INSTRUMENT_SEATS`/`DEFAULT_FOH_SEATS`.
 */
export function buildRows(input: { instrumentSeats?: string[]; fohSeats?: string[] } = {}): GridRow[] {
  const instrumentSeats = input.instrumentSeats ?? DEFAULT_INSTRUMENT_SEATS;
  const fohSeats = input.fohSeats ?? DEFAULT_FOH_SEATS;

  const voice: GridRow[] = VOICE_SEATS.map((s) => ({
    id: s.id,
    label: s.label,
    category: s.category,
    target: VOICE_TARGETS[s.id] ?? null,
  }));
  const instruments: GridRow[] = instrumentSeats.map((name) => {
    const def = instrumentSeatDef(name);
    return { id: def.id, label: def.label, category: def.category, target: 1 };
  });
  const foh: GridRow[] = fohSeats.map((name) => {
    const def = fohSeatDef(name);
    return { id: def.id, label: def.label, category: def.category, target: 1 };
  });
  return [...voice, ...instruments, ...foh];
}

/**
 * Row ids a column type does NOT show, keyed by column type.
 *
 * **A Saturday service has no Coro.** That is the domain rule, confirmed by the
 * team and matched by the data: 0 of 8 stored `saturday_role` documents carry a
 * `Chorus`, against 19 of 19 Sundays. Earlier drafts rendered a Coro row on
 * Saturday columns as merely non-solvable, on the theory that it preserved a
 * capability the old UI offered — but that capability was an artifact of
 * `ServiceForm` showing one Coro picker for every service type, not something
 * the team ever used. Offering it invites an assignment that should not exist.
 *
 * **A special DOES have a Coro** (E18): specials are created with Coro,
 * instruments and FOH, and `saturday_role` is the only type that drops it.
 *
 * A `Record<ColumnType, …>` rather than a chain of `===`: a fourth column type
 * is then a `tsc` error here instead of silently inheriting "shows everything".
 */
const HIDDEN_ROW_IDS: Record<ColumnType, readonly string[]> = {
  sunday_role: [],
  saturday_role: ["coro"],
  special_role: [],
};

/**
 * Whether a column type shows a given row id at all. The ONE authority — both
 * `rowAppliesTo` (what the grid renders) and `cellsToDrafts` (what the write
 * commits) go through it, so E18's standing requirement that the two agree is
 * structural rather than two conditions someone has to keep in step.
 * `cellsToDrafts` receives no `rows`, which is why this takes a bare row id.
 */
export function columnShowsRowId(type: ColumnType, rowId: string): boolean {
  return !HIDDEN_ROW_IDS[type].includes(rowId);
}

/** Whether a row exists at all on a given column. */
export function rowAppliesTo(row: GridRow, column: Pick<GridColumn, "type">): boolean {
  return columnShowsRowId(column.type, row.id);
}

/**
 * Whether **Auto** (the CP-SAT solve) fills this cell. A row that does not apply
 * is never solvable; beyond that, the solver covers Lead and BGV on both
 * WEEKEND service types and Coro on Sundays only, and instrument and FOH rows
 * are never solved by CP-SAT (D5); instrument rows are filled locally by
 * `instrumentFill.ts`, FOH stays manual.
 *
 * **Specials are never solvable** (E4/E5): they are never sent to the solver, so
 * nothing in a response can name one. `weekForColumn` returning `null` for a
 * special is the real defense on the response side — this exclusion is belt and
 * braces, and it is stated rather than left implied, because the pre-widening
 * version had no column-type test at all and would have answered `true`.
 */
export function isSolvable(row: GridRow, column: Pick<GridColumn, "type">): boolean {
  if (column.type === "special_role") return false;
  if (!rowAppliesTo(row, column)) return false;
  if (row.category !== "voz") return false;
  return row.id === "lead" || row.id === "bgv" || row.id === "coro";
}

/**
 * Whether this cell has a `target` to warn about — the amber over-target
 * treatment (`PlannerGrid.tsx`'s `GridCellView`: the cell's border, its «Por
 * encima del objetivo» line, and the tint on the chips past the target).
 *
 * Separated from `isSolvable`, whose name hid this second, unrelated consumer.
 * They agree exactly on weekend columns — a voice row carrying a `target` is
 * precisely a solvable one there — and diverge on a special, which must keep
 * the warning while being unsolvable. Overloading `isSolvable` for both would
 * have silently dropped it on every special column. (It gated D7's cap and
 * `+N` too, until ADR-0045 put every occupant on a chip.)
 */
export function hasTarget(row: GridRow, column: Pick<GridColumn, "type" | "format">): boolean {
  if (!rowAppliesTo(row, column)) return false;
  // A worship night's Lead holds every song leader of the block, so it has no
  // target and no over-target warning. `fillColumn` skips rows without a target, which is how
  // the group fill leaves Lead to the admin (spec 2026-09-22 worship-night §5).
  if (row.id === "lead" && column.format === WORSHIP_NIGHT_FORMAT) return false;
  if (row.category !== "voz") return false;
  return row.target != null;
}

/**
 * The EXPLICIT column set of D9/E21. `sundayDates` here is the admin's
 * SELECTION, never the month's Sunday spine: exactly one Sunday column per
 * date passed, and none for any date withheld. The solve keeps running on the
 * FULL spine, which `MonthGenerator` holds separately as `sundayDatesFull` —
 * so "no Sundays at all" is an EMPTY `sundayDates` here while
 * `buildSolveRequest` still receives every one of them.
 *
 * There is deliberately NO `includeSundays` flag. It existed for the retired
 * Domingos checkbox, outlived it as a test-only option with a permissive
 * `true` default, and offered a second way to say what `sundayDates` already
 * says — precisely the shape `mapUnfilledSeats` refuses below ("required, not
 * optional-with-a-permissive-default"). A future caller reaching for it would
 * be reaching past the selection it was supposed to thread through.
 */
export function buildColumns(input: {
  sundayDates: string[];
  activeSatDates: string[];
  /**
   * Weekday specials (E2), each with the `service_name` it will be created under and
   * the composer's «Cuenta para equidad» choice — the column's initial value (C1 §6.3).
   */
  specials?: { date: string; name: string; countsForFairness?: boolean }[];
}): GridColumn[] {
  const { sundayDates, activeSatDates, specials = [] } = input;

  // E3: AT MOST ONE COLUMN PER DATE, of any kind — enforced here rather than
  // trusted to the UI (work item 13). The grid is keyed by date alone in every
  // site of fact 10, so two columns on one date would share ONE roster,
  // `cellsToDrafts` would emit two drafts built from the same cells, and
  // `PlannerGrid` would render duplicate React keys in three places.
  //
  // Precedence is WEEKEND-WINS: a weekend column is the one the solver can
  // fill, so dropping it in favour of a special would cost strictly more.
  // Reaching this line is already a bug (the UI refuses the overlap with a
  // stated reason), so the drop is LOGGED, never silent.
  const cols: GridColumn[] = [];
  const claimed = new Map<string, ColumnType>();
  const push = (col: GridColumn) => {
    const held = claimed.get(col.date);
    if (held) {
      console.warn(
        `buildColumns: dropped a ${col.type} column on ${col.date} — that date already has a ${held} column (E3: one column per date).`,
      );
      return;
    }
    claimed.set(col.date, col.type);
    cols.push(col);
  };

  // C1 §6.1: every column enters at its type default; a special at the composer's choice.
  for (const d of sundayDates) {
    push({ columnId: createColumnId("sunday_role", d), date: d, type: "sunday_role", countsForFairness: countsForFairnessDefault("sunday_role") });
  }
  for (const d of activeSatDates) {
    push({ columnId: createColumnId("saturday_role", d), date: d, type: "saturday_role", countsForFairness: countsForFairnessDefault("saturday_role") });
  }
  for (const s of specials) {
    push({
      columnId: createColumnId("special_role", s.date),
      date: s.date,
      type: "special_role",
      serviceName: s.name,
      countsForFairness: s.countsForFairness ?? countsForFairnessDefault("special_role"),
    });
  }

  return cols.sort((a, b) => a.date.localeCompare(b.date));
}

/** `rankCandidates` needs a `SeatDef` and filters on `memberType` (fact 24). */
export function seatDefForRow(row: GridRow): SeatDef {
  if (row.category === "voz") {
    const found = VOICE_SEATS.find((s) => s.id === row.id);
    if (found) return found;
  }
  if (row.category === "instrumento") return instrumentSeatDef(row.label);
  if (row.category === "foh") return fohSeatDef(row.label);
  throw new Error(`seatDefForRow: unrecognised row ${row.id}`);
}

/**
 * The window is the calendar month (D8), so `weeks` is always 4 or 5. The
 * solver's own 3–6 guard can never fire through this path; this is a
 * defensive assert, not a state the UI needs to explain.
 */
export function solvableWindow(sundayDates: string[]): { weeks: number; solvable: boolean } {
  const weeks = sundayDates.length;
  return { weeks, solvable: weeks >= 3 && weeks <= 6 };
}

// ─── Saturday↔week mapping — adjacency, never position (fact 10, D16) ────────

function addDays(iso: string, days: number): string {
  const d = new Date(iso.slice(0, 10) + "T12:00:00");
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function subtractDay(iso: string): string {
  return addDays(iso, -1);
}

/**
 * The trailing Saturday (T1, ADR-0048): the last Sunday of `sundayDates` + 6
 * days, when that date is still in the same calendar month — Sat 31 Oct 2026,
 * whose Sunday is 1 Nov. `null` when it falls in the next month (Nov 2026: 29 +
 * 6 is 5 Dec) and for an empty spine. It is staffed as solver week `weeks + 1`,
 * and this is the ONLY definition: `saturdayForWeek`, `weekForColumn` and
 * `weekendWeekIndexes` resolve it through here, so a column, a seat, an
 * unfilled marker and a pin cannot disagree about its week.
 *
 * `sundayDates` is the FULL month spine (`sundayDatesFull`), in order.
 */
export function trailingSaturday(sundayDates: string[]): string | null {
  const last = sundayDates[sundayDates.length - 1];
  if (!last) return null;
  const sat = addDays(last, 6);
  return sat.slice(0, 7) === last.slice(0, 7) ? sat : null;
}

/**
 * 1-based week indexes whose Saturday (the day before that week's Sunday) is
 * in `activeSatDates`, then `weeks + 1` when the trailing Saturday is. No
 * positional fallback (D16): any other Saturday not adjacent to a Sunday in
 * `sundayDates` contributes no index, however many Saturdays are selected.
 *
 * This is the CANDIDATE list. `buildSolveRequest` decides whether `weeks + 1`
 * is actually sent (T5).
 */
export function weekendWeekIndexes(sundayDates: string[], activeSatDates: string[]): number[] {
  const active = new Set(activeSatDates);
  const out: number[] = [];
  sundayDates.forEach((sunDate, i) => {
    if (active.has(subtractDay(sunDate))) out.push(i + 1);
  });
  const trailing = trailingSaturday(sundayDates);
  if (trailing && active.has(trailing)) out.push(sundayDates.length + 1);
  return out;
}

/**
 * The Saturday adjacent to week `n`'s Sunday — regardless of selection — and
 * for `n === weeks + 1` the trailing Saturday (`null` in a month without one).
 * Returns `null` for any other out-of-range `n` rather than throwing:
 * `mapUnfilledSeats` calls this with a solver-supplied week number, so it must
 * degrade instead of crashing if that is ever not one the request sent.
 */
export function saturdayForWeek(n: number, sundayDates: string[]): string | null {
  if (n === sundayDates.length + 1) return trailingSaturday(sundayDates);
  const sunDate = sundayDates[n - 1];
  return sunDate ? subtractDay(sunDate) : null;
}

// ─── Request construction ─────────────────────────────────────────────────────

export type NameResolution = { resolved: string } | { unresolved: string };

/**
 * A rule's person text -> the canonical `member_name`, matching **alias OR
 * `member_name`** — the reason `memberIdToName` must never be used for rule
 * matching (E11, fact 12). Every seeded rule name is an alias whose
 * `member_name` differs, so an id->`member_name` resolver would match nobody.
 *
 * **Resolve-or-report, not a bare string** (E11). It used to return the raw
 * input on a miss, which is exactly what made a miss invisible: a caller
 * comparing the result against `member_name` matched nobody and never learned.
 * `ruleEnforcement.unresolvedRuleNames` is the surfacing half of this shape.
 *
 * `resolvedNameOrRaw` below keeps the old fallback for the two callers that
 * genuinely want it — see there.
 */
export function resolveToMemberName(name: string, members: RankMember[]): NameResolution {
  const lo = name.toLowerCase().trim();
  const m = members.find(
    (mm) => mm.member_name.toLowerCase().trim() === lo || mm.alias?.trim().toLowerCase() === lo,
  );
  return m ? { resolved: m.member_name } : { unresolved: name };
}

/**
 * The canonical name, or the RAW input when nothing matches.
 *
 * The solve REQUEST wants this, not a report: `buildSolveRequest` injects every
 * DSL-named person absent from all pools into `support`, and an unmatched name
 * must go in under the same spelling `allRulesToDs` writes into `dsl_rules` —
 * omitting it is a documented 422. So the two paths deliberately share this one
 * fallback and can never disagree about an unknown DSL person. Pinned in
 * `plannerModel.test.ts` ("a rule naming a member absent from `members` …").
 * Also the spelling `pinViolations.ts` maps solver sources back through — the request wrote them with it.
 */
export function resolvedNameOrRaw(name: string, members: RankMember[]): string {
  const r = resolveToMemberName(name, members);
  return "resolved" in r ? r.resolved : r.unresolved;
}

/**
 * Canonical id -> NAME resolution: the solver identifies people by name, never
 * id (`gcf/owt_solver_v2.py:454`, `:280`). Falls back to the raw id when no
 * member matches. `buildSolveRequest` (pools) and `historyEntryFromDrafts`
 * (fairness history) both resolve through this ONE function so a pool name
 * and a history-entry name can never disagree about what the same id means.
 */
export function memberIdToName(id: string, members: RankMember[]): string {
  return members.find((m) => m._id === id)?.member_name ?? id;
}

/** Patterns whose every role is a Saturday role (`expand_pattern` in the solver). */
const SATURDAY_ONLY_PATTERNS = new Set(["Sat.*", "Sat.Lead", "Sat.BGV"]);

type SolverRole = "Sun.Lead" | "Sat.Lead" | "Sun.BGV" | "Sat.BGV" | "Sun.Choir";

/** The solver's `ROLE_ORDER` (`gcf/owt_solver_v2.py`); `rolesOfPattern` answers in this order. */
const ROLE_ORDER: readonly SolverRole[] = ["Sun.Lead", "Sat.Lead", "Sun.BGV", "Sat.BGV", "Sun.Choir"];

/**
 * The solver's `LEGACY_PATTERN_ALIASES`. A `Map`, so `"constructor"` is not an alias. Exported
 * only for `patternRolesSync.test.ts`, which compares it with the solver's table both ways.
 */
export const LEGACY_PATTERN_ALIASES: ReadonlyMap<string, string> = new Map([
  ["Lead.*", "*.Lead"],
  ["BGV.*", "*.BGV"],
  ["Choir.*", "*.Choir"],
  ["LeadBGV.*", "*.LeadBGV"],
]);

/**
 * The solver roles a rule pattern covers: `expand_pattern` in `gcf/owt_solver_v2.py`,
 * legacy aliases included, restated because `app/` cannot call the solver (ruling Q3 of
 * plan 2026-09-30-planner-trailing-saturday). T3 and T5 read it to decide whether a `!in`
 * rule or a week exclusion keeps someone off a Saturday seat. `[]` for a pattern the solver
 * refuses, never a guess.
 *
 * Not `ruleEnforcement.parsePattern`: that one maps a pattern to grid ROWS and a column's
 * service half, and `ruleEnforcement` imports this module. `patternRolesSync.test.ts` reads
 * the solver file and fails when the two drift.
 */
export function rolesOfPattern(pattern: string): SolverRole[] {
  const p = LEGACY_PATTERN_ALIASES.get(pattern) ?? pattern;
  if (p === "*.*") return [...ROLE_ORDER];
  if (p === "Sun.*") return ["Sun.Lead", "Sun.BGV", "Sun.Choir"];
  if (p === "Sat.*") return ["Sat.Lead", "Sat.BGV"];
  if (p === "*.LeadBGV") return ["Sun.Lead", "Sat.Lead", "Sun.BGV", "Sat.BGV"];
  if (p.startsWith("*.")) {
    const matches = ROLE_ORDER.filter((r) => r.endsWith(`.${p.slice(2)}`));
    if (matches.length > 0) return matches;
  }
  const role = ROLE_ORDER.find((r) => r === p);
  return role ? [role] : [];
}

/**
 * THE v3 six-key pattern expansion (solver v3 C2 RES-2, IF2-16). Restricted to v2's five
 * keys it is exactly `rolesOfPattern` — which stays the ONE v2 map, untouched — and it adds
 * `Sat.Choir` exactly when the pattern covers chorus on Saturday: `Sat.*`, `*.Choir`, `*.*`,
 * `Sat.Choir`, and their legacy aliases. `[]` for anything else, never a guess; canonical
 * role order (IF2-1). The record's exclusions, exact rules and presence roles, and every v3
 * rule C6 sends, are expanded through this one function. `patternRolesV3Sync.test.ts`
 * holds the relation to `rolesOfPattern` for every saveable pattern and alias.
 */
export function rolesOfPatternV3(pattern: string): RoleKey[] {
  const p = LEGACY_PATTERN_ALIASES.get(pattern) ?? pattern;
  const satChoir = p === "Sat.*" || p === "*.Choir" || p === "*.*" || p === "Sat.Choir";
  return canonicalRoles([...rolesOfPattern(pattern), ...(satChoir ? (["Sat.Choir"] as const) : [])]);
}

/** A cap as the solver's DSL spells it, e.g. `Sat.* == 1` or `Sat.BGV >= {weeks-2}`. */
export function capText(cap: RestrictionCap): string {
  const val = cap.relative ? `{weeks-${cap.relOffset}}` : String(cap.value);
  return `${cap.pattern} ${cap.op} ${val}`;
}

/**
 * The same cap as the rules card shows it (`MonthGenerator`'s cap chip), e.g. `Sat.* == 1` or
 * `Sat.BGV >= sem−2` — what the admin reads in a notice has to match what they can find.
 */
export function capLabel(cap: RestrictionCap): string {
  const val = cap.relative ? `sem−${cap.relOffset}` : String(cap.value);
  return `${cap.pattern} ${cap.op} ${val}`;
}

/** A cap's value as the solver resolves it: `max(0, weeks - offset)` for a relative cap. */
export function resolvedCapValue(cap: RestrictionCap, weeks: number): number {
  return cap.relative ? Math.max(0, weeks - cap.relOffset) : cap.value;
}

/**
 * Whether a cap asks for AT LEAST ONE Saturday seat: a pattern made only of Saturday
 * roles, with `==` or `>=` and a value of 1 or more. A relative value resolves the way
 * the solver's `resolve_dsl_templates` does, `max(0, weeks - offset)`.
 *
 * In a month with no Saturday Auto can staff, such a cap is unsatisfiable by
 * construction — the solver builds no Saturday seats, so the person's Saturday count
 * is fixed at 0 — and one of them made the WHOLE month infeasible, Sundays included.
 * That is how October 2026 came back «El solver no encontró solución.» with three
 * `Sat.* == 1` rules saved: its only Saturday SERVICE was the 31st, the eve of 1 Nov,
 * so the admin deselected 3/10/17/24 and left Auto no Saturday (Frank, 2026-09-29: in
 * such a month the Saturday minimum is simply not applied).
 */
export function isSaturdayFloor(cap: RestrictionCap, weeks: number): boolean {
  if (!SATURDAY_ONLY_PATTERNS.has(cap.pattern) || cap.op === "<=") return false;
  return resolvedCapValue(cap, weeks) >= 1;
}

/**
 * Why `buildSolveRequest` left a Saturday minimum out (T3/T4):
 * - `noSaturday`: the request sends no Saturday at all (PR #116's month-level rule);
 * - `unreachable`: more Saturdays than this person can take among those sent;
 * - `combined`: reachable, but not the person's first reachable Saturday minimum in the rules
 *   card's order. Only one per person is judged (rulings Q16, Q18), so this is a limit of the
 *   planner, never a verdict about the seats;
 * - `capacity`: the minimums that remained cannot all be given a seat.
 */
export type OmitReason = "noSaturday" | "unreachable" | "combined" | "capacity";

/** A cap `buildSolveRequest` left out of the request, for the admin to be told. */
export interface OmittedCap {
  person: string;
  cap: string;
  reason: OmitReason;
}

/** The key `buildSolveRequest` files a cap's omission under: its restriction's index, then its own. */
const capKey = (restrictionIndex: number, capIndex: number) => `${restrictionIndex}:${capIndex}`;

function restrictionToDs(r: PersonRestriction): string | null {
  if (!r.person) return null;
  const clauses: string[] = [];
  for (const pat of r.excludedPatterns) clauses.push(`!in ${pat}`);
  for (const we of r.weekExclusions) clauses.push(`!in week ${we.week} ${we.pattern}`);
  for (const cap of r.caps) clauses.push(capText(cap));
  if (r.fairness === "exempt") clauses.push("fairness_exempt");
  if (r.fairness === "slack" && r.fairnessSlack > 0) clauses.push(`fairness_slack ${r.fairnessSlack}`);
  if (clauses.length === 0) return null;
  return `${r.person} ${clauses.join(" & ")}`;
}

/**
 * `omit` is keyed by `capKey` (restriction index, cap index), never by the cap object: two
 * rules may share one cap object, and only one of them may be the person left out.
 *
 * `withheldWeek` is the trailing Saturday's week when the request withheld it (T5, or Auto's
 * retry under ruling Q19), else `null`. Its week
 * exclusions bind no seat, and the solver refuses a rule naming a week the request does not
 * have — refusing the whole month, Sundays included. So they are not sent. Only that week, only
 * then: a week-5 exclusion in a month with no trailing Saturday (or with it deselected) is
 * still sent, and the solver still names it in its refusal (fix round 1, ruling Q9).
 */
function allRulesToDs(
  config: SolverConfig,
  members: RankMember[],
  omit: ReadonlyMap<string, OmitReason> = new Map(),
  omitted: OmittedCap[] = [],
  withheldWeek: number | null = null,
): string[] {
  const res = (name: string) => resolvedNameOrRaw(name, members);
  const out: string[] = [];
  config.restrictions.forEach((r, ri) => {
    const kept = r.caps.filter((cap, ci) => {
      const reason = omit.get(capKey(ri, ci));
      if (!reason) return true;
      // Reported under the name the rules panel shows (the rule's own text), since
      // that is where the admin would go to look at it.
      if (r.person) omitted.push({ person: r.person, cap: capLabel(cap), reason });
      return false;
    });
    const weekExclusions = withheldWeek === null ? r.weekExclusions : r.weekExclusions.filter((we) => we.week !== withheldWeek);
    const resolved: PersonRestriction = { ...r, caps: kept, weekExclusions, person: res(r.person) };
    const ds = restrictionToDs(resolved);
    if (ds) out.push(ds);
  });
  for (const r of config.conflicts) out.push(`${res(r.personA)} !with ${res(r.personB)} on ${r.pattern}`);
  for (const r of config.presence)
    out.push(`any_of(${r.persons.map(res).join(",")}) on ${r.pattern} each_week`);
  return out;
}

/**
 * D14's exclusion: a month's Auto run must not be fed its own previous
 * result. Retained entries are sorted oldest-first by `(year, month)` before
 * slicing, so "newest last, weight 10" (fact 9) is a property of this
 * function's output, not a convention the caller has to already uphold in
 * how it stores/passes `entries`.
 */
export function historyForRequest(
  entries: SolverHistoryEntry[],
  year: number,
  month: number,
): SolverHistoryEntry[] {
  const key = `${year}-${month}`;
  return entries
    .filter((h) => h.key !== key)
    .sort((a, b) => a.year - b.year || a.month - b.month)
    .slice(-3);
}

/**
 * Builds the literal typed `SolveRequest` (fact 7: a `weekends_with_saturday`
 * rename is now a `tsc` error, not a silent empty month). Applies
 * `historyForRequest` internally (D14) — a caller cannot forget it.
 */
/** The three solver pools, by the `memberType` subtype each one requires. */
export type PoolSubtype = "sunday_lead" | "saturday_lead" | "support";

export const POOL_SUBTYPE: Record<"sundayLeads" | "saturdayLeads" | "support", PoolSubtype> = {
  sundayLeads: "sunday_lead",
  saturdayLeads: "saturday_lead",
  support: "support",
};

/**
 * Is this member still eligible for a pool? The ONE predicate: `poolTipoMismatch`
 * reports its failures, `buildSolveRequest` drops them, and the planner's
 * lead-history panel filters on it. A consumer restating the rule instead is how
 * these drift apart — which is what ADR-0029 was written about, and what already
 * cost the Saturday lead column a member it should have listed.
 *
 * Two spellings of one rule: by pool FIELD for the config-shaped callers, by
 * SUBTYPE for `buildSolveRequest`, which already works in subtypes.
 */
export function memberFitsPoolSubtype(
  member: { memberType?: string[] } | undefined,
  subtype: PoolSubtype,
): boolean {
  const t = member?.memberType ?? [];
  return t.includes("voz") && t.includes(subtype);
}

export function memberFitsPool(
  member: { memberType?: string[] } | undefined,
  field: "sundayLeads" | "saturdayLeads" | "support",
): boolean {
  return memberFitsPoolSubtype(member, POOL_SUBTYPE[field]);
}

/**
 * Does a member's CURRENT Tipo fit one of the six v3 role keys (solver v3 C2 WR-5, RES-1)?
 * `Sun.Lead`: `voz` + `sunday_lead`; `Sat.Lead`: `voz` + `sunday_lead` or `saturday_lead`;
 * every BGV and Choir key: `voz` + any of the three subtypes. Built on
 * `memberFitsPoolSubtype`, the ONE pool predicate — the eligibility resolver and the
 * record writer's `tipo_mismatch` check read this same function, so they cannot disagree.
 */
export function memberFitsRoleKey(member: { memberType?: string[] } | undefined, key: RoleKey): boolean {
  const fits = (subtype: PoolSubtype) => memberFitsPoolSubtype(member, subtype);
  if (key === "Sun.Lead") return fits("sunday_lead");
  if (key === "Sat.Lead") return fits("sunday_lead") || fits("saturday_lead");
  return fits("sunday_lead") || fits("saturday_lead") || fits("support");
}

/**
 * Stored pool ids whose member no longer carries the Tipo that pool requires —
 * including a member with no Tipo at all, which is how someone is made
 * unschedulable (ADR-0029). `buildSolveRequest` drops all of these from the
 * pools; it refuses outright only when a rule still names one who has NO Tipo at
 * all — a subtype mismatch is injected into `support` instead, keeping its
 * availability exclusions. Either way the checkbox list is built from Tipo and
 * cannot render them, which is what this is for.
 */
export function poolTipoMismatch(
  config: Pick<SolverConfig, "sundayLeads" | "saturdayLeads" | "support">,
  members: Array<{ _id: string; member_name: string; alias?: string; memberType?: string[] }>,
): Array<{ _id: string; member_name: string; alias?: string; field: "sundayLeads" | "saturdayLeads" | "support" }> {
  const out: Array<{ _id: string; member_name: string; alias?: string; field: "sundayLeads" | "saturdayLeads" | "support" }> = [];
  for (const field of ["sundayLeads", "saturdayLeads", "support"] as const) {
    for (const id of config[field]) {
      const m = members.find((x) => x._id === id);
      if (!m) continue; // a deleted member is a different problem; nothing to offer
      if (memberFitsPool(m, field)) continue;
      out.push({ _id: m._id, member_name: m.member_name, alias: m.alias, field });
    }
  }
  return out;
}

/** The pool names a solve request sends, and who else it names. See `buildSolveRequest`. */
export interface SolverPools {
  sundayLeadNames: string[];
  saturdayLeadNames: string[];
  supportNames: string[];
  /** DSL-named people absent from every pool, appended to `support`. */
  extraSupport: string[];
  /** Every member id the request names, in the order availability rules are emitted. */
  requestMemberIds: Set<string>;
  /** Rule persons with NO Tipo at all — `buildSolveRequest` refuses when non-empty. */
  dslBlockedByTipo: string[];
}

export function solverPools(input: SolverConfig, members: RankMember[]): SolverPools {
  // C3 §6.4: v2 reads every restriction's PERSON below, so a «Mes por medio»
  // card with no clause would inject an unpooled member into `support` and
  // make a member with no Tipo refuse the month. v2 sees `v2View`, here, so
  // both callers — `buildSolveRequest` and the pin board — get one answer.
  const config = v2View(input);
  const idToName = (id: string) => memberIdToName(id, members);

  // The stored pools are ids, ticked at some point in the past; "Tipo" is the
  // live eligibility axis (ADR-0029). Re-filter here or the two disagree: an
  // admin who clears someone's Tipo to stop them being scheduled would find
  // them GONE from the pool checkboxes — which are built from Tipo — and so
  // impossible to untick, while their id sat in the document and their name
  // still reached the solver. `poolTipoMismatch` surfaces the same ids in the
  // panel so the stale tick can be cleaned up rather than merely neutralised.
  const eligibleForPool = (id: string, subtype: PoolSubtype) =>
    memberFitsPoolSubtype(members.find((x) => x._id === id), subtype);
  const inPool = (ids: string[], subtype: PoolSubtype) =>
    ids.filter((id) => eligibleForPool(id, subtype));

  // Deduplicate pools: sunday_leads takes priority, then saturday_leads, then
  // support. The solver requires mutual exclusivity (fact 5).
  const sundayLeadNames = inPool(config.sundayLeads, "sunday_lead").map(idToName);
  const sundaySet = new Set(sundayLeadNames);
  const saturdayLeadNames = inPool(config.saturdayLeads, "saturday_lead").map(idToName).filter((n) => !sundaySet.has(n));
  const satSet = new Set([...sundayLeadNames, ...saturdayLeadNames]);
  const supportNames = inPool(config.support, "support").map(idToName).filter((n) => !satSet.has(n));
  const poolNames = new Set([...sundayLeadNames, ...saturdayLeadNames, ...supportNames]);

  // Every DSL-named person absent from all pools is injected into `support`,
  // so every DSL-named person appears in exactly one pool — omitting this is
  // a 422 in production (the solver validates all DSL persons against known
  // people).
  const extraSupport: string[] = [];
  const allDslPersons = [
    ...config.restrictions.map((r) => r.person),
    ...config.conflicts.flatMap((r) => [r.personA, r.personB]),
    ...config.presence.flatMap((r) => r.persons),
  ];

  // …which quietly UNDID the Tipo filter above, and cost the member their
  // availability into the bargain. Dropping someone from a pool for having no
  // Tipo, while a rule still names them, put them straight back into `support`
  // — where the solver seats BGV and Coro — and `requestMemberIds` below, built
  // from the FILTERED ids alone as it then was, generated none of their week
  // exclusions. Worse than before the filter existed. It now unions
  // `injectedMemberIds`, closing that half for everyone the request names.
  //
  // Removing the name instead is not available: the solver 422s on a DSL clause
  // naming someone in no pool. So the caller refuses (`dslBlockedByTipo`), naming
  // the person, and the generator's "en un pool sin el Tipo que ese pool pide"
  // banner offers the one-click cleanup. NO Tipo at all is the deliberate "not
  // schedulable" signal (ADR-0029); a member who merely lacks a POOL subtype —
  // `voz` alone, say — is still injected, since nobody has said they cannot
  // serve, and `injectedMemberIds` below keeps their availability exclusions
  // with them.
  const dslBlockedByTipo: string[] = [];
  /** Ids of real members whose NAME reaches the request via `extraSupport`. */
  const injectedMemberIds = new Set<string>();
  for (const name of allDslPersons) {
    const r = resolveToMemberName(name, members);
    const resolved = "resolved" in r ? r.resolved : r.unresolved;
    if (poolNames.has(resolved)) continue;
    // Only a name that RESOLVED to a real member can be judged on Tipo; an
    // unknown raw name keeps its documented injection.
    const named = "resolved" in r ? members.find((x) => x.member_name === r.resolved) : undefined;
    if (named && (named.memberType ?? []).length === 0) {
      // Named by alias where they have one: the rules list shows the rule's own
      // text and the mismatch banner shows the alias, so `member_name` would
      // name someone the admin cannot find on screen.
      const shown = displayMemberName(named);
      if (!dslBlockedByTipo.includes(shown)) dslBlockedByTipo.push(shown);
      continue;
    }
    if (!extraSupport.includes(resolved)) extraSupport.push(resolved);
    if (named) injectedMemberIds.add(named._id);
  }

  const requestMemberIds = new Set([
    ...inPool(config.sundayLeads, "sunday_lead"),
    ...inPool(config.saturdayLeads, "saturday_lead"),
    ...inPool(config.support, "support"),
    ...injectedMemberIds,
  ]);

  return { sundayLeadNames, saturdayLeadNames, supportNames, extraSupport, requestMemberIds, dslBlockedByTipo };
}

// ─── The trailing Saturday and Saturday minimums (T3–T5, ADR-0048) ──────────

type SaturdayRole = "Sat.Lead" | "Sat.BGV";
const isSaturdayRole = (role: SolverRole): role is SaturdayRole => role === "Sat.Lead" || role === "Sat.BGV";

/** The solver's default seats per Saturday (`build_slots`): 2 Lead + 3 BGV, no Choir. */
const SATURDAY_SEATS = { lead: 2, bgv: 3 } as const;

/**
 * T5's verdict on the trailing Saturday. `sent: false` means the request left week `weeks + 1`
 * out: `noLead` when no lead could take it (T5), `infeasible` when the solver refused the month
 * with it and Auto is solving it again without it (`withholdTrailing`, ruling Q19).
 */
export interface TrailingVerdict {
  date: string;
  sent: boolean;
  reason?: "noLead" | "infeasible";
}

/** Can `name` (a canonical `member_name`) take `role` on Saturday week `week`, dated `date`? */
type SaturdayAccess = (name: string, week: number, date: string, role: SaturdayRole) => boolean;

/**
 * The ONE eligibility check T5 and T3 share, so they cannot disagree about who can take a
 * Saturday. A person cannot when they are unavailable that day, when a `!in` pattern or a
 * week exclusion for that week covers the role — over EVERY rule that names them, resolved
 * the way the request resolves them (`resolvedNameOrRaw`) — or, for a Lead seat, when they
 * are in no lead pool (the solver's `Sat.Lead` pool is Sunday ∪ Saturday leads).
 *
 * Advisory: the solver stays the authority, and its refusal still reaches the admin.
 */
function saturdayAccess(config: SolverConfig, members: RankMember[], leadNames: ReadonlySet<string>): SaturdayAccess {
  return (name, week, date, role) => {
    if (role === "Sat.Lead" && !leadNames.has(name)) return false;
    if (members.find((m) => m.member_name === name)?.unavailableDates?.includes(date)) return false;
    return !config.restrictions.some(
      (r) =>
        !!r.person &&
        resolvedNameOrRaw(r.person, members) === name &&
        (r.excludedPatterns.some((p) => rolesOfPattern(p).includes(role)) ||
          r.weekExclusions.some((we) => we.week === week && rolesOfPattern(we.pattern).includes(role))),
    );
  };
}

/**
 * The ONE lead-pool member who can lead each Saturday in `saturdayWeeks` (`canTake`), or `null`
 * where none or several can. The solver's `mandatory_lead` wants a Lead on every Saturday, so that
 * member WILL lead it. T5 and the seat model both read this, so they agree on who that is.
 */
function loneLeadsOf(
  saturdayWeeks: readonly number[],
  sundayDates: string[],
  leadNames: readonly string[],
  canTake: SaturdayAccess,
): Array<string | null> {
  return saturdayWeeks.map((w) => {
    const date = saturdayForWeek(w, sundayDates);
    const able = date === null ? [] : leadNames.filter((n) => canTake(n, w, date, "Sat.Lead"));
    return able.length === 1 ? able[0] : null;
  });
}

/**
 * T5: the trailing Saturday is sent only if some Sunday or Saturday lead can lead it.
 * `null` when the month has none or it is not selected.
 *
 * A lead `canTake` allows can still have no Saturday left (ruling Q17). A maximum on a pattern
 * that covers `Sat.Lead` (`==` or `<=`, its value resolved as the solver resolves it) is used up
 * when it is at most the number of OTHER sent Saturdays on which they are the only possible lead
 * (`loneLeadsOf`): `mandatory_lead` puts them on each of those, so leading the 31st as well would
 * break the maximum, and the solver would refuse the whole month, Sundays included. That was
 * October 2026 with Frank away on the 24th and the 31st and Ange's `Sat.* == 1`: main sent the
 * 24th alone and solved. A zero maximum bars them outright. Only the trailing Saturday is judged
 * this way, so a month without one is unchanged.
 *
 * A pre-filter, not a guarantee: it does not count the Sunday seats a `*.Lead`, `Lead.*` or `*.*`
 * maximum also covers, nor several leads sharing too few Saturdays, nor `sat_anchor`. A refusal
 * it misses is caught by Auto's retry without the 31st (`withholdTrailing`, ruling Q19).
 */
function trailingVerdict(input: {
  config: SolverConfig;
  members: RankMember[];
  sundayDates: string[];
  candidates: number[];
  leadNames: string[];
  canTake: SaturdayAccess;
}): TrailingVerdict | null {
  const { config, members, sundayDates, candidates, leadNames, canTake } = input;
  const date = trailingSaturday(sundayDates);
  const weeks = sundayDates.length;
  const week = weeks + 1;
  if (!date || !candidates.includes(week)) return null;
  const lone = loneLeadsOf(candidates.filter((w) => w !== week), sundayDates, leadNames, canTake);
  const noSaturdayLeft = (name: string) => {
    const forced = lone.filter((n) => n === name).length;
    return config.restrictions.some(
      (r) =>
        !!r.person &&
        resolvedNameOrRaw(r.person, members) === name &&
        r.caps.some(
          (cap) =>
            (cap.op === "==" || cap.op === "<=") &&
            rolesOfPattern(cap.pattern).includes("Sat.Lead") &&
            resolvedCapValue(cap, weeks) <= forced,
        ),
    );
  };
  return leadNames.some((name) => canTake(name, week, date, "Sat.Lead") && !noSaturdayLeft(name))
    ? { date, sent: true }
    : { date, sent: false, reason: "noLead" };
}

/** A Saturday minimum as T3/T4 judge it: whose, which pattern, and its resolved value. */
interface SaturdayFloor {
  key: string;
  /** The rule's own text — what the notice and the tie-break use. */
  person: string;
  /** The canonical `member_name` — what `canTake` and the history use. */
  name: string;
  pattern: string;
  value: number;
}

/**
 * Max flow by BFS augmenting paths (Edmonds–Karp). Arcs are stored in pairs — forward at an
 * even index, its residual at the next odd one — so `e ^ 1` is the partner and `to[e ^ 1]`
 * the tail. The graphs `floorsFitSeats` builds are tiny (≤ ~30 people, ≤ 5 Saturdays).
 */
function maxFlow(nodeCount: number, arcs: ReadonlyArray<readonly [number, number, number]>, source: number, sink: number): number {
  const head: number[] = new Array(nodeCount).fill(-1);
  const to: number[] = [];
  const cap: number[] = [];
  const next: number[] = [];
  const link = (u: number, v: number, c: number) => {
    to.push(v); cap.push(c); next.push(head[u]); head[u] = to.length - 1;
  };
  for (const [u, v, c] of arcs) {
    link(u, v, c);
    link(v, u, 0);
  }
  let flow = 0;
  for (;;) {
    const via: number[] = new Array(nodeCount).fill(-1);
    const seen: boolean[] = new Array(nodeCount).fill(false);
    seen[source] = true;
    const queue = [source];
    for (let q = 0; q < queue.length && !seen[sink]; q++) {
      for (let e = head[queue[q]]; e !== -1; e = next[e]) {
        if (cap[e] > 0 && !seen[to[e]]) {
          seen[to[e]] = true;
          via[to[e]] = e;
          queue.push(to[e]);
        }
      }
    }
    if (!seen[sink]) return flow;
    let push = Infinity;
    for (let v = sink; v !== source; v = to[via[v] ^ 1]) push = Math.min(push, cap[via[v]]);
    for (let v = sink; v !== source; v = to[via[v] ^ 1]) {
      cap[via[v]] -= push;
      cap[via[v] ^ 1] += push;
    }
    flow += push;
  }
}

/**
 * T4's seat model (ruling Q10): can every floor in `floors` be given a REAL Saturday seat?
 * The solver's seats, not a pooled count: each sent Saturday holds 2 Lead + 3 BGV seats and one
 * seat per person; a `Sat.Lead` unit takes only a Lead seat, `Sat.BGV` only a BGV seat,
 * `Sat.*` either, and only where `canTake` says that person can take that role that week. A
 * floor of value v needs v DISTINCT sent Saturdays. Solved as a max flow — source → person
 * (their demand) → (person, Saturday) (1) → (Saturday, Lead 2 | BGV 3) → sink — and it fits
 * iff every unit of demand flows. A flow IS a seat assignment, so a set this accepts is never
 * seat-infeasible.
 *
 * **One floor per person, always** (ruling Q16). Each floor is one person node, so the arc of 1
 * into each (person, Saturday) node is the solver's one-seat-per-person-per-Saturday only while no
 * person has two floors here. `saturdayFloorOmissions` guarantees it: every reachable floor
 * after a person's first reachable one is `combined` before this runs. Never hand this two
 * floors of one person — they would be two nodes, and could seat that person twice on one
 * Saturday. For one floor per person the flow is exact (re-verify at `097d994d`: an independent
 * re-implementation matched it on 25,500 scenarios; real-solver restorations found no false
 * `capacity` in 2,529 and no false `unreachable` in 4,442).
 *
 * `loneLeads[i]` is the ONE lead-pool member who can lead sent Saturday `i`, or `null` when
 * there are none or several (`loneLeadsOf`). The solver's `mandatory_lead` rule wants at least
 * one Lead on every Saturday, and a person holds one seat per Saturday, so that member cannot take
 * a BGV seat there: their node for that Saturday gets the Lead seat only. That removes only what
 * the solver already forbids — no set it could seat is refused.
 *
 * Outside the model (the solver stays the authority):
 * - `mandatory_lead` when two or more leads could lead a Saturday, but floors push them all onto BGV;
 * - `sat_anchor`, the dedicated Saturday lead the solver wants on every Saturday that has one
 *   available — no Lead seat is held back for them;
 * - maximums: the upper side of an `==` minimum, or a `<=` (zero included), combined with
 *   `mandatory_lead`. Only T5 reads them, for the trailing Saturday alone and only in part
 *   (ruling Q17);
 * - rows grown by pins.
 * In a month that sent the trailing Saturday, a refusal any of these cause is retried without it
 * (ruling Q19), so it costs one extra solve, not the month.
 */
function floorsFitSeats(
  floors: readonly SaturdayFloor[],
  sentWeeks: readonly number[],
  sundayDates: string[],
  canTake: SaturdayAccess,
  loneLeads: ReadonlyArray<string | null>,
): boolean {
  const source = 0;
  const sink = 1;
  const seatNode = (i: number, role: SaturdayRole) => 2 + 2 * i + (role === "Sat.Lead" ? 0 : 1);
  let nodes = 2 + 2 * sentWeeks.length;
  const arcs: Array<[number, number, number]> = [];
  sentWeeks.forEach((_, i) => {
    arcs.push([seatNode(i, "Sat.Lead"), sink, SATURDAY_SEATS.lead], [seatNode(i, "Sat.BGV"), sink, SATURDAY_SEATS.bgv]);
  });
  let demand = 0;
  for (const f of floors) {
    const personNode = nodes++;
    const classes = rolesOfPattern(f.pattern).filter(isSaturdayRole);
    arcs.push([source, personNode, f.value]);
    demand += f.value;
    sentWeeks.forEach((w, i) => {
      const date = saturdayForWeek(w, sundayDates);
      const roles = date === null ? [] : classes.filter(
        (role) => canTake(f.name, w, date, role) && (loneLeads[i] !== f.name || role === "Sat.Lead"),
      );
      if (roles.length === 0) return;
      const weekNode = nodes++;
      arcs.push([personNode, weekNode, 1]);
      for (const role of roles) arcs.push([weekNode, seatNode(i, role), 1]);
    });
  }
  return maxFlow(nodes, arcs, source, sink) === demand;
}

/**
 * T3/T4: which Saturday minimums (`isSaturdayFloor`) the request leaves out, and why, keyed
 * by `capKey`. Maximums are never touched. Each floor takes the first reason that applies, in
 * the order the notices show them:
 *
 * 1. No Saturday sent: every floor is `noSaturday` (PR #116's month-level rule).
 * 2. A floor above the Saturdays its person can reach among those sent is `unreachable`. This is
 *    judged for every floor, a person's first or not, so the admin is told the stronger reason.
 * 3. ONE floor per person goes on to the seats (rulings Q16, Q18): the first of their REACHABLE
 *    Saturday floors in the rules card's order (config order: the rule, then its caps), over
 *    every rule that names them (`resolvedNameOrRaw`). Every other reachable one is `combined`,
 *    before any seat is counted. A person whose first floor is `unreachable` still keeps the next
 *    one that is not. Merging a person's floors into one demand was tried three times (rulings
 *    Q10, Q14), and each version kept or dropped a floor the solver disagreed with.
 * 4. If what is left cannot all be seated (`floorsFitSeats`), the floors are taken in ascending
 *    order of the person's Saturdays in the request's own history (`historyForRequest`), ties by
 *    the rule's name, then config order. Each is kept iff the kept set plus it can still all be
 *    seated, and the rest are `capacity`. Under ADR-0046 that history is `[]`, so the order is by
 *    name (ruling Q2) — which is why no notice claims a history reason.
 */
function saturdayFloorOmissions(input: {
  config: SolverConfig;
  members: RankMember[];
  sundayDates: string[];
  sentWeeks: number[];
  canTake: SaturdayAccess;
  /** The Sunday ∪ Saturday lead pools, as the request names them. */
  leadNames: readonly string[];
  historyEntries: SolverHistoryEntry[];
  year: number;
  month: number;
}): Map<string, OmitReason> {
  const { config, members, sundayDates, sentWeeks, canTake } = input;
  const weeks = sundayDates.length;
  const omit = new Map<string, OmitReason>();
  const floors: SaturdayFloor[] = [];
  config.restrictions.forEach((r, ri) => {
    if (!r.person) return; // no line is written for it anyway
    r.caps.forEach((cap, ci) => {
      if (!isSaturdayFloor(cap, weeks)) return;
      floors.push({
        key: capKey(ri, ci),
        person: r.person,
        name: resolvedNameOrRaw(r.person, members),
        pattern: cap.pattern,
        value: resolvedCapValue(cap, weeks),
      });
    });
  });

  if (sentWeeks.length === 0) {
    for (const f of floors) omit.set(f.key, "noSaturday");
    return omit;
  }

  const reachable = floors.filter((f) => {
    const roles = rolesOfPattern(f.pattern).filter(isSaturdayRole);
    const count = sentWeeks.filter((w) => {
      const date = saturdayForWeek(w, sundayDates);
      return date !== null && roles.some((role) => canTake(f.name, w, date, role));
    }).length;
    if (f.value <= count) return true;
    omit.set(f.key, "unreachable");
    return false;
  });

  // Rulings Q16/Q18: the person's first Saturday floor that T3 let through.
  const firstFloor = new Map<string, string>();
  for (const f of reachable) if (!firstFloor.has(f.name)) firstFloor.set(f.name, f.key);
  const judged = reachable.filter((f) => {
    if (firstFloor.get(f.name) === f.key) return true;
    omit.set(f.key, "combined");
    return false;
  });

  const loneLeads = loneLeadsOf(sentWeeks, sundayDates, input.leadNames, canTake);
  const fit = (set: readonly SaturdayFloor[]) => floorsFitSeats(set, sentWeeks, sundayDates, canTake, loneLeads);
  if (fit(judged)) return omit;

  const history = historyForRequest(input.historyEntries, input.year, input.month);
  const saturdaysServed = (name: string) =>
    history.reduce((n, h) => n + (h.role_counts[name]?.["Sat.Lead"] ?? 0) + (h.role_counts[name]?.["Sat.BGV"] ?? 0), 0);
  const ordered = [...judged].sort(
    (a, b) => saturdaysServed(a.name) - saturdaysServed(b.name) || a.person.localeCompare(b.person, "es"),
  );
  // Every floor kept is checked with the whole kept set, so the final set is always seatable.
  const kept: SaturdayFloor[] = [];
  for (const f of ordered) {
    if (fit([...kept, f])) kept.push(f);
    else omit.set(f.key, "capacity");
  }
  return omit;
}

export function buildSolveRequest(input: {
  config: SolverConfig;
  members: RankMember[];
  sundayDates: string[];
  activeSatDates: string[];
  historyEntries: SolverHistoryEntry[];
  year: number;
  month: number;
  /**
   * The retry (ruling Q19): the solver refused this month with the trailing Saturday in it, so
   * withhold it as `infeasible`. It goes through T5's own withhold path, so the week's exclusions
   * are dropped (Q9), its availability rule is not emitted and the floors are judged on the
   * Saturdays left. Ignored, byte for byte, when the request would not send the trailing Saturday
   * anyway (none, deselected, or T5's `noLead`).
   */
  withholdTrailing?: boolean;
}):
  | {
      ok: true;
      request: SolveRequest;
      /**
       * Saturday minimums left out, each with its reason (T3/T4, `OmitReason`). The caller
       * shows them (`omittedCapsNotices`), so a rule that stopped applying is never silent.
       */
      omittedCaps: OmittedCap[];
      /** T5's verdict on the trailing Saturday; `null` when the month has none or it is not selected. */
      trailing: TrailingVerdict | null;
    }
  | { ok: false; reason: string } {
  const { config, members, sundayDates, activeSatDates, historyEntries, year, month } = input;

  const weeks = sundayDates.length;

  const { sundayLeadNames, saturdayLeadNames, supportNames, extraSupport, requestMemberIds, dslBlockedByTipo } =
    solverPools(config, members);
  if (dslBlockedByTipo.length > 0) {
    return {
      ok: false,
      reason:
        `${dslBlockedByTipo.join(", ")} no tiene «Tipo», así que no puede servir, pero todavía hay reglas del solver que lo nombran. `
        + "Borra esas reglas (o devuélvele un Tipo) antes de generar el mes.",
    };
  }

  // T5: the trailing Saturday (`weeks + 1`) is a candidate; it is sent only if a lead can
  // take it and still has a Saturday left under their maximums — and, on Auto's retry, not at
  // all (`withholdTrailing`, ruling Q19). Every other selected Saturday is sent as it always was.
  const leadNames = [...sundayLeadNames, ...saturdayLeadNames];
  const canTake = saturdayAccess(config, members, new Set(leadNames));
  const candidates = weekendWeekIndexes(sundayDates, activeSatDates);
  const verdict = trailingVerdict({ config, members, sundayDates, candidates, leadNames, canTake });
  const trailing: TrailingVerdict | null = verdict?.sent && input.withholdTrailing
    ? { date: verdict.date, sent: false, reason: "infeasible" }
    : verdict;
  const weekendsWithSaturday = trailing?.sent === false ? candidates.filter((w) => w !== weeks + 1) : candidates;

  // T3/T4: a Saturday MINIMUM nobody could meet sinks the whole month, Sundays included
  // (October 2026 before T1). So each is judged per person against the Saturdays actually
  // sent, then against their seats, and left out — with its reason — when it cannot be
  // met. With no Saturday sent at all that is every one of them, as before. Maximums stay:
  // they hold trivially.
  const omittedCaps: OmittedCap[] = [];
  const omit = saturdayFloorOmissions({
    config, members, sundayDates, sentWeeks: weekendsWithSaturday, canTake, leadNames, historyEntries, year, month,
  });

  // Auto-generate week-exclusion DSL rules from member unavailableDates. The
  // rules loop `requestMemberIds` (fact 15): a member the request never names is
  // schedulable while unavailable — that is a documented consequence, not a bug
  // to "fix" here.
  //
  // `solverPools` unions `injectedMemberIds` into that set, and must: the Tipo filter
  // can drop a member from a pool while a rule still names them, which puts
  // their name into `extraSupport` — so the request DOES name them, and the
  // solver can seat them BGV or Coro. Looping the filtered pool ids alone
  // dropped exactly those people's exclusions, which is worse than not
  // filtering at all: seated anyway, availability ignored. Anyone the request
  // names carries their exclusions.
  const availabilityRules: string[] = [];
  for (const memberId of requestMemberIds) {
    const m = members.find((x) => x._id === memberId);
    if (!m?.unavailableDates?.length) continue;
    const unavailable = new Set(m.unavailableDates);
    sundayDates.forEach((sunDate, i) => {
      const weekNum = i + 1;
      if (unavailable.has(sunDate)) availabilityRules.push(`${m.member_name} !in week ${weekNum} Sun.*`);
      const prevDay = subtractDay(sunDate);
      if (unavailable.has(prevDay)) availabilityRules.push(`${m.member_name} !in week ${weekNum} Sat.*`);
    });
    // The trailing Saturday, only when it is sent. Nothing is derived from the next
    // month's Sunday: that is next month's week 1.
    if (trailing?.sent && unavailable.has(trailing.date)) {
      availabilityRules.push(`${m.member_name} !in week ${weeks + 1} Sat.*`);
    }
  }

  const request: SolveRequest = {
    weeks,
    weekends_with_saturday: weekendsWithSaturday,
    sunday_leads: sundayLeadNames,
    saturday_leads: saturdayLeadNames,
    support: [...supportNames, ...extraSupport],
    dsl_rules: [
      ...allRulesToDs(config, members, omit, omittedCaps, trailing?.sent === false ? weeks + 1 : null),
      ...availabilityRules,
    ],
    history: historyForRequest(historyEntries, year, month).map((h) => ({
      total_counts: h.total_counts,
      role_counts: h.role_counts,
    })),
  };

  if (!request.sunday_leads.length) {
    return { ok: false, reason: "Debes seleccionar al menos un líder de domingo." };
  }

  return { ok: true, request, omittedCaps, trailing };
}

/** What Auto says when the solver refuses and gives no reason of its own. */
export const SOLVER_REFUSAL = "El solver no encontró solución.";

/**
 * The refusal line under Auto. The route answers a solver `ok: false` with a 422 whose
 * body carries the solver's own reason; before this the client parsed a body only on a
 * 2xx, so every refusal — an impossible rule, a pinned-seat error, a bad request —
 * read as the same generic sentence and the reason was lost.
 */
export function solverRefusalMessage(error: string | null | undefined): string {
  const detail = error?.trim();
  if (!detail || detail === SOLVER_REFUSAL) return SOLVER_REFUSAL;
  return `${SOLVER_REFUSAL} Motivo del solver: ${detail}`;
}

function joinEs(items: string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}`;
}

const SHORT_MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** `2026-10-04` → `4 oct`. String arithmetic on the ISO date — no `Date`, no Intl. */
export function dayLabel(iso: string): string {
  return `${Number(iso.slice(8, 10))} ${SHORT_MONTHS[Number(iso.slice(5, 7)) - 1]}`;
}

/** `«Sat.* == 1» a Ange y Tavo y «Sat.Lead >= 1» a Vane` — people grouped under each rule. */
function capsByRule(omitted: OmittedCap[]): string {
  const byCap = new Map<string, string[]>();
  for (const o of omitted) {
    const people = byCap.get(o.cap) ?? [];
    if (!people.includes(o.person)) people.push(o.person);
    byCap.set(o.cap, people);
  }
  return joinEs([...byCap].map(([cap, people]) => `«${cap}» a ${joinEs(people)}`));
}

/** The order the notices are shown in, whatever order the caps were left out in. */
const OMIT_REASON_ORDER: readonly OmitReason[] = ["noSaturday", "unreachable", "combined", "capacity"];

const OMIT_NOTICE: Record<OmitReason, (rules: string) => string> = {
  noSaturday: (rules) => `Este mes no tiene sábados que Auto pueda cubrir, así que no se aplicó ${rules}.`,
  // Number-neutral (ruling Q6): true whether the person reaches no Saturday or too few.
  unreachable: (rules) =>
    `No se aplicó ${rules}: los sábados que Auto llena este mes no alcanzan para cumplirlo (por disponibilidad, exclusiones o rol).`,
  // One minimum per person is judged (ruling Q16): this names that limit, never a shortage of seats.
  combined: (rules) => `No se aplicó ${rules}: Auto no combina dos mínimos de sábado de la misma persona.`,
  capacity: (rules) =>
    `No caben todos los mínimos de sábado en los lugares de sábado de este mes, así que no se aplicó ${rules}.`,
};

/**
 * The notices for caps `buildSolveRequest` left out: one line per reason, in the order
 * `noSaturday`, `unreachable`, `combined`, `capacity`, people grouped under each rule as the
 * rules card names it. Empty when nothing was left out.
 */
export function omittedCapsNotices(omitted: OmittedCap[]): string[] {
  return OMIT_REASON_ORDER.flatMap((reason) => {
    const group = omitted.filter((o) => o.reason === reason);
    return group.length > 0 ? [OMIT_NOTICE[reason](capsByRule(group))] : [];
  });
}

/**
 * The notice for a trailing Saturday the request did not send; `null` when it was sent. For
 * `noLead`, «sin sábados libres en su regla» is a lead whose Saturday maximum the other Saturdays
 * already use up (ruling Q17). `infeasible` is Auto's retry (ruling Q19), in Spanish only: the
 * solver's English reason already ends with its own «deselect it» advice, so quoting it read twice
 * (ruling Q20).
 */
export function trailingNotice(t: TrailingVerdict): string | null {
  if (t.sent) return null;
  if (t.reason === "infeasible") {
    return `El sábado ${dayLabel(t.date)} no se mandó al solver: con él, el mes no tenía solución. Llénalo a mano.`;
  }
  return `El sábado ${dayLabel(t.date)} no se mandó al solver: ningún líder puede dirigirlo (no disponibles, excluidos o sin sábados libres en su regla). Llénalo a mano.`;
}

// ─── Response mapping ─────────────────────────────────────────────────────────

const ROLE_FIELD: Record<string, "Lead" | "BGV" | "Choir"> = { lead: "Lead", bgv: "BGV", coro: "Choir" };

/**
 * The 1-based solver week a column belongs to, or `null` for a column the
 * solver has no concept of. A Saturday is the week of the Sunday after it; the
 * trailing Saturday (`trailingSaturday`, T1) is week `weeks + 1`.
 *
 * **A special is ALWAYS `null`** (E4). Without this it would fall into the
 * Saturday branch below and — for a weekday special dated the day before a
 * selected Sunday — resolve to a real week, so `applySolveResponse` would write
 * that Saturday's roster into it. E4 governs what the REQUEST contains; nothing
 * governed the response mapping until this line.
 *
 * Exported so it can be pinned directly rather than only through
 * `applySolveResponse`'s observable output.
 */
export function weekForColumn(
  column: Pick<GridColumn, "type" | "date">,
  sundayDates: string[],
): number | null {
  if (column.type === "special_role") return null;
  if (column.type === "sunday_role") {
    const i = sundayDates.indexOf(column.date);
    return i === -1 ? null : i + 1;
  }
  for (let i = 0; i < sundayDates.length; i++) {
    if (subtractDay(sundayDates[i]) === column.date) return i + 1;
  }
  if (column.date === trailingSaturday(sundayDates)) return sundayDates.length + 1;
  return null;
}

export interface AppliedSolveResult {
  cells: GridCell[];
  unresolvedNames: string[];
}

/**
 * Takes the current grid and the column set; returns the MERGED grid. Only
 * `solvable` (row, column) pairs are written, and only on columns present in
 * `columns` — everything else (every instrument/FOH cell, every non-solvable
 * voice cell) survives byte-for-byte from `previousCells`.
 */
export function applySolveResponse(input: {
  response: SolveResponse;
  previousCells: GridCell[];
  columns: GridColumn[];
  rows: GridRow[];
  sundayDates: string[];
  /**
   * Accepted but intentionally UNUSED here: the caller already built
   * `columns` by calling `buildColumns({ sundayDates, activeSatDates, ... })`
   * before this runs, so `columns` already encodes the selection and
   * re-filtering against `activeSatDates` a second time would be redundant.
   * Kept for signature symmetry with `buildSolveRequest`/`mapUnfilledSeats`
   * (both of which DO need it directly) — don't "wire it in" as a second
   * filter without first checking whether `columns` already covers the case.
   */
  activeSatDates: string[];
  members: RankMember[];
  /**
   * «Solo llenar vacíos» (spec 2026-09-29 §3.2): the cells that sent at least one pin, by
   * `${columnId}|${rowId}` (`CollectedPins.pinnedCellKeys`). Such a cell keeps its `origin`,
   * `overrides` and `overrideReasons`, pruned to the occupants that came back. Absent ⇒
   * every solvable cell is rewritten as `origin: "auto"`, exactly as before pins existed.
   */
  pinnedCellKeys?: ReadonlySet<string>;
}): AppliedSolveResult {
  const { response, previousCells, columns, rows, sundayDates, members, pinnedCellKeys } = input;
  assertGridIdentity(columns, previousCells);

  const nameToId = (name: string): string | null => {
    const lo = name.toLowerCase().trim();
    const m = members.find(
      (mm) => mm.member_name.toLowerCase().trim() === lo || mm.alias?.trim().toLowerCase() === lo,
    );
    return m?._id ?? null;
  };

  const byKey = new Map<string, GridCell>();
  for (const c of previousCells) byKey.set(`${c.columnId}|${c.rowId}`, c);

  const unresolved = new Set<string>();
  const schedule = response.schedule ?? {};

  for (const column of columns) {
    // `weekForColumn` returns null for a special (E4), so a special column is
    // skipped here before anything can be read for it — the ternary below never
    // sees one, and `isSolvable` refuses every one of its rows besides.
    const week = weekForColumn(column, sundayDates);
    if (week == null) continue;
    const weekData = schedule[String(week)];
    if (!weekData) continue;
    const serviceData = column.type === "sunday_role" ? weekData.Sunday : weekData.Saturday;
    if (!serviceData) continue;

    for (const row of rows) {
      if (!isSolvable(row, column)) continue;
      const field = ROLE_FIELD[row.id];
      if (!field) continue;
      const names = (serviceData as Record<string, string[] | undefined>)[field];
      if (!names) continue;

      const ids: string[] = [];
      for (const name of names) {
        const id = nameToId(name);
        if (id) ids.push(id);
        else unresolved.add(name);
      }
      const key = `${column.columnId}|${row.id}`;
      const next: GridCell = {
        columnId: column.columnId,
        rowId: row.id,
        occupants: ids.map((memberId) => ({ memberId })),
        origin: "auto",
      };
      const prev = byKey.get(key);
      if (prev && pinnedCellKeys?.has(key)) {
        next.origin = prev.origin;
        const back = new Set(ids);
        const overrides = (prev.overrides ?? []).filter((id) => back.has(id));
        if (overrides.length > 0) {
          next.overrides = overrides;
          const reasons: Record<string, string> = {};
          for (const id of overrides) {
            const reason = prev.overrideReasons?.[id];
            if (reason !== undefined) reasons[id] = reason;
          }
          if (Object.keys(reasons).length > 0) next.overrideReasons = reasons;
        }
      }
      byKey.set(key, next);
    }
  }

  return { cells: Array.from(byKey.values()), unresolvedNames: Array.from(unresolved) };
}

/** Places each solver `unfilled_seats` string on a row and a date. */
const ROLE_TO_ROW_ID: Record<string, string> = { Lead: "lead", BGV: "bgv", Choir: "coro" };

/**
 * `sundayDates` is the FULL month spine — it is what resolves the solver's
 * positional week number (E21) and must never be narrowed to the selection.
 * `selectedSundays` then filters the RESULT: the Sunday branch used to resolve
 * unconditionally while the Saturday branch already filtered against
 * `activeSatDates`, so once Sundays became individually deselectable an
 * unfilled marker for a week the admin removed would render on a column that no
 * longer exists — or, since a deselected Sunday may carry a weekday special
 * instead, on a `special_role` column the solver was never asked about.
 *
 * Required, not optional-with-a-permissive-default: every caller has to state
 * which Sundays it actually rendered, and passing `sundayDates` twice is the
 * explicit way to say "all of them".
 */
export function mapUnfilledSeats(
  seats: string[],
  sundayDates: string[],
  activeSatDates: string[],
  selectedSundays: string[],
): { columnId: string; rowId: string }[] {
  const activeSat = new Set(activeSatDates);
  const selectedSun = new Set(selectedSundays);
  const out: { columnId: string; rowId: string }[] = [];
  for (const seat of seats) {
    const parsed = parseUnfilledSeat(seat);
    if (!parsed) continue;
    const rowId = ROLE_TO_ROW_ID[parsed.role];
    let date: string | null = null;
    if (parsed.service === "Sunday") {
      const sunDate = sundayDates[parsed.week - 1] ?? null;
      date = sunDate && selectedSun.has(sunDate) ? sunDate : null;
    } else {
      const satDate = saturdayForWeek(parsed.week, sundayDates);
      date = satDate && activeSat.has(satDate) ? satDate : null;
    }
    if (date) {
      const type = parsed.service === "Sunday" ? "sunday_role" : "saturday_role";
      out.push({ columnId: createColumnId(type, date), rowId });
    }
  }
  return out;
}

// ─── Cells ↔ drafts ───────────────────────────────────────────────────────────

const uid = () => Math.random().toString(36).slice(2, 9);

const INSTRUMENT_PREFIX = "instrumento:";
const FOH_PREFIX = "foh:";

/**
 * TWO KEYS, NOT ONE (E19). The single `${_type}__${date}` string used to serve
 * both jobs, so the obvious fix for one breaks the other.
 *
 * **Identity** — `type__date`, and NEVER name-bearing. It feeds `prevByKey`,
 * and through it `localId`, `creationRequestId` and `exists`. If identity
 * carried the name, editing a special's name after a successful confirm would
 * miss `prevByKey`, re-mint both ids, reset `exists` to `false` — and
 * `handleConfirm` would post a SECOND `special_role` on the same date. The
 * server would accept it (occupancy is filtered by normalized `service_name`,
 * so the new name finds no occupant and no 409 fires), orphaning the first
 * document in silence, and the draft would also fall out of
 * `createdThisSession`, losing its seats from the fairness-history union.
 *
 * E3 keeps two columns off one date, so `type__date` stays unique across the
 * rendered column set.
 *
 * EXPORTED because `MonthGenerator`'s session-local created-set is keyed by the
 * very same string (P2), and a second hand-rolled `${type}__${date}` there
 * could drift from this one without anything failing — the set would simply
 * stop matching and start letting duplicates through, silently. One definition,
 * two readers.
 */
export function draftTargetKey(type: string, date: string): string {
  return `${type}__${date}`;
}

/** Stable identity for a create-preview column. */
export function createColumnId(type: ColumnType, date: string): string {
  return `create:${draftTargetKey(type, date)}`;
}

/**
 * **Collision** — what a Sanity document on this target would occupy. For a
 * special that is `type__date__name`, matching the server's own identity
 * `special_role:${date}:${name}` (`roleCreationReceipt`) and its occupancy
 * filter (`roleWriteOps`). Weekend types keep the bare `type__date`: they store
 * no `service_name` at all.
 *
 * The name is normalized through the SHARED `normalizeServiceName` — NFC + trim
 * + collapse internal whitespace, and nothing else. **No `.toLowerCase()`, no
 * accent folding**: case and accents are meaningful to the server, so folding
 * them here would make the client claim a collision the server does not see,
 * and (worse, in the other direction) the two definitions would drift.
 *
 * E3 does NOT make this redundant: the collision arrives from Sanity via
 * `existingRoles`, not from two columns in the grid — a special may already be
 * stored on that date from any earlier session.
 */
function collisionKey(type: string, date: string, serviceName?: string): string {
  return type === "special_role"
    ? `${type}__${date}__${normalizeServiceName(serviceName)}`
    : draftTargetKey(type, date);
}

/**
 * One draft per column REGARDLESS of occupancy (an omitted column would have
 * no `localId`, so `preflights.get` would miss). `skippedDates` (D18) is the
 * single explicit channel for a user-toggled skip; a date already `exists`
 * (in `existingRoles`) is ALSO skipped.
 *
 * **The skip is still correct, but not for the reason it was written.** It used
 * to defer to a separate editor. That editor is gone, and the skip survives
 * because THIS FUNCTION IS THE CREATE PATH ONLY: every call site in
 * `MonthGenerator` is guarded against `storedMode`, which is the grid's own
 * editor for already-saved services and reaches Sanity through
 * `/api/admin/roles/swap` and the stored-save reconciliation instead. Emitting a
 * draft for a date that already exists would make the create path POST over a
 * live service. Do not "fix" this into an upsert without moving the stored path
 * with it.
 *
 * `localId`/`creationRequestId`/`exists` are looked up in `previous` by
 * `(type, date)`: pass the prior call's drafts to preserve them across an
 * ordinary re-render, or `[]` for a genuinely new Auto run so every column
 * mints fresh ids (fact 19).
 */
export function cellsToDrafts(
  cells: GridCell[],
  columns: GridColumn[],
  skippedColumnIds: Set<string>,
  previous: DraftCard[],
  existingRoles: ExistingRoleRef[],
): DraftCard[] {
  assertGridIdentity(columns, cells);
  const existing = new Set(
    existingRoles.map((r) => collisionKey(r._type, r.date, r.service_name)),
  );
  const prevByKey = new Map(previous.map((d) => [draftTargetKey(d._type, d.date), d]));

  const cellsByColumnId = new Map<string, GridCell[]>();
  for (const c of cells) {
    const list = cellsByColumnId.get(c.columnId);
    if (list) list.push(c);
    else cellsByColumnId.set(c.columnId, [c]);
  }

  const out: DraftCard[] = [];
  for (const column of columns) {
    const prevDraft = prevByKey.get(draftTargetKey(column.type, column.date));
    const localId = prevDraft?.localId ?? uid();
    const creationRequestId = prevDraft?.creationRequestId ?? newCreationRequestId();
    const isExisting = existing.has(collisionKey(column.type, column.date, column.serviceName));
    const skipped = skippedColumnIds.has(column.columnId) || isExisting;
    // THE TWO ARE NOT THE SAME QUESTION, and only `isExisting` answers the one
    // its name asks. `exists` folds in `previous`, so a special that collided,
    // was created, and was then RENAMED keeps `exists: true` with
    // `isExisting: false`. Anything that means "a document with this name is
    // there" must read `isExisting`; anything that means "don't lose what this
    // draft already achieved" must read `exists`.
    const exists = isExisting || prevDraft?.exists === true;

    const columnCells = cellsByColumnId.get(column.columnId) ?? [];
    const idsFor = (rowId: string) =>
      columnCells.find((c) => c.rowId === rowId)?.occupants.map((o) => o.memberId) ?? [];

    const leads = idsFor("lead");
    const bgvs = idsFor("bgv");
    // E18: `chorus` is written when and only when the grid SHOWED a Coro row —
    // derived from the same `columnShowsRowId` the render goes through, never
    // re-stated as a second condition that could drift out of step. A Saturday
    // therefore writes an empty chorus whatever the grid holds: `cellsByDate` is
    // keyed by date alone, so a stale cell can survive a column-type switch, and
    // a row the grid never showed must never reach Sanity.
    const chorus = columnShowsRowId(column.type, "coro") ? idsFor("coro") : [];

    const instruments: DraftInstrumentSlot[] = [];
    const foh: DraftFohSlot[] = [];
    for (const c of columnCells) {
      if (c.rowId.startsWith(INSTRUMENT_PREFIX)) {
        const label = c.rowId.slice(INSTRUMENT_PREFIX.length);
        c.occupants.forEach(({ memberId: personId }, idx) =>
          instruments.push({ id: `${c.rowId}#${idx}`, instrument: label, personId }),
        );
      } else if (c.rowId.startsWith(FOH_PREFIX)) {
        const label = c.rowId.slice(FOH_PREFIX.length);
        c.occupants.forEach(({ memberId: personId }, idx) =>
          foh.push({ id: `${c.rowId}#${idx}`, role: label, personId }),
        );
      }
    }

    out.push({
      localId,
      creationRequestId,
      _type: column.type,
      date: column.date,
      ...(column.serviceName !== undefined ? { service_name: column.serviceName } : {}),
      exists,
      isExisting,
      skipped,
      countsForFairness: column.countsForFairness,
      leads,
      bgvs,
      chorus,
      instruments,
      foh,
    });
  }

  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * The inverse of `cellsToDrafts` over `buildRows()`: a stored month proposal holds DRAFTS, and the
 * MCP proposal editor replays hand edits on the grid's own cells (plan T2.3 (3)). One column per
 * draft, with the id `buildColumns` gives it, and one cell per non-empty seat row in the draft's
 * order, so `cellsToDrafts(draftsToCells(d).cells, …, d)` gives back `d`'s seats exactly.
 *
 * `null` when a draft cannot be represented on `rows` — a seat label with no row, a Coro on a
 * Saturday, two drafts on one date — rather than a board that would silently drop a seat when
 * written back (E18).
 */
export function draftsToCells(
  drafts: readonly DraftCard[],
  rows: readonly GridRow[],
): { columns: GridColumn[]; cells: GridCell[] } | null {
  const rowIds = new Set(rows.map((r) => r.id));
  const columns: GridColumn[] = [];
  const cells: GridCell[] = [];
  const dates = new Set<string>();
  for (const d of drafts) {
    if (dates.has(d.date)) return null;
    dates.add(d.date);
    const columnId = createColumnId(d._type, d.date);
    columns.push({
      columnId,
      date: d.date,
      type: d._type,
      ...(d.service_name !== undefined ? { serviceName: d.service_name } : {}),
      countsForFairness: d.countsForFairness,
    });
    const byRow = new Map<string, string[]>();
    const seat = (rowId: string, memberId: string) => {
      const list = byRow.get(rowId);
      if (list) list.push(memberId);
      else byRow.set(rowId, [memberId]);
    };
    d.leads.forEach((id) => seat("lead", id));
    d.bgvs.forEach((id) => seat("bgv", id));
    d.chorus.forEach((id) => seat("coro", id));
    d.instruments.forEach((s) => seat(`${INSTRUMENT_PREFIX}${s.instrument}`, s.personId));
    d.foh.forEach((s) => seat(`${FOH_PREFIX}${s.role}`, s.personId));
    for (const [rowId, memberIds] of byRow) {
      if (!rowIds.has(rowId) || !columnShowsRowId(d._type, rowId)) return null;
      cells.push({ columnId, rowId, occupants: memberIds.map((memberId) => ({ memberId })), origin: "auto" });
    }
  }
  columns.sort((a, b) => a.date.localeCompare(b.date));
  return { columns, cells };
}

/**
 * A `special_role` draft whose `service_name` normalizes to empty — the exact
 * payload `canonicalizeCreatePayload` files issue `"service_name"` for
 * (`roleCreationReceipt.ts`), which the create route answers with
 * `400 invalid_request`. `handleConfirm` refuses the whole confirm on one of
 * these rather than sending it and reporting an anonymous failure afterwards.
 *
 * Normalized with the SERVER's own `normalizeLabel` — NFC + trim + collapse —
 * not a bare `.trim()`: the two must agree on what "empty" means, or the client
 * refuses a name the server would have taken (or, worse, waves through one it
 * rejects). A weekend draft is never nameless by this definition; it stores no
 * `service_name` at all.
 */
export function namelessSpecial(draft: Pick<DraftCard, "_type" | "service_name">): boolean {
  return draft._type === "special_role" && normalizeLabel(draft.service_name) === null;
}

// ─── Fairness history from CREATED drafts ────────────────────────────────────

/**
 * The role-key vocabulary the solver understands
 * (`gcf/owt_solver_v2.py:34`, `:547-561`). There is no `Sat.Choir` — a
 * Saturday draft's `chorus` is ignored rather than inventing a key the solver
 * would not recognise (`cellsToDrafts` already zeroes it on write, but this
 * stays defensive rather than assuming that always holds upstream).
 *
 * **`special_role` is all-null, and that is E9/E20's mechanism, not a
 * placeholder.** The `Record` forces an ENTRY for every column type; it cannot
 * force an EXCLUSION, and the cheapest type-satisfying entry would have been a
 * pair of real solver keys — which would write `Sun.Lead`/`Sat.Lead` counts for
 * specials into the persisted `owt_solver_history_v2`, and `buildSolveRequest`
 * would then feed them to CP-SAT every following month. Exactly what E10 warns
 * against. So the value type is `string | null` on ALL THREE fields and
 * `historyEntryFromDrafts` guards all three bumps: a special contributes
 * nothing, by construction rather than by a caller remembering to filter.
 */
const HISTORY_ROLE_KEYS: Record<
  ServiceType,
  { leads: string | null; bgvs: string | null; chorus: string | null }
> = {
  sunday_role: { leads: "Sun.Lead", bgvs: "Sun.BGV", chorus: "Sun.Choir" },
  saturday_role: { leads: "Sat.Lead", bgvs: "Sat.BGV", chorus: null },
  special_role: { leads: null, bgvs: null, chorus: null },
};

/**
 * Derives a fairness-history entry from the services actually CREATED — never
 * from what the solver merely proposed. That was the defect: `handleAuto`
 * used to persist history the instant a solve returned, so closing the panel
 * without creating anything still penalised people next month for services
 * that never existed, and a hand-edit after Auto (or a month assigned by hand
 * with no Auto run at all) never showed up in fairness history either way.
 *
 * `createdDrafts` MUST already be filtered to whatever the caller considers
 * "happened" — a skipped column or a draft that failed to create must never
 * reach here. This function deliberately does NOT filter its input itself
 * (`plannerModel.test.ts` pins that a skipped draft passed in is still
 * counted): the caller — `MonthGenerator.handleConfirm` — is the one that
 * knows which drafts this batch just created, which were already `exists`
 * from an earlier confirm this session or from before it, and which merely
 * failed or were skipped, so it owns the filtering. Keeping that decision out
 * of this function keeps it a pure projection of "seats in, counts out",
 * trivially testable with hand-built `DraftCard`s, and free to be fed any
 * caller-chosen subset — including the UNION `handleConfirm` now passes to
 * self-correct a retried partial batch — without a defensive guard here
 * second-guessing that choice.
 * Returns `null` for an empty `createdDrafts` (the abandoned-run case): no
 * entry is written, rather than an entry with empty counts.
 *
 * Only voice seats count (`leads`/`bgvs`/`chorus`) — those are the only roles
 * the solver balances; instrument/FOH slots and `special_role` services have no
 * solver concept and contribute nothing. `special_role` IS representable as a
 * `DraftCard` now (`ServiceType` has a third member); what keeps it out of the
 * history is its all-null `HISTORY_ROLE_KEYS` entry plus the guard on each of
 * the three bumps below — see E20.
 *
 * People are keyed by NAME, not id (`gcf/owt_solver_v2.py:454`, `:280`), via
 * `memberIdToName` — the same resolution `buildSolveRequest` uses for pools,
 * so a pool name and a history-entry name can never disagree about the same id.
 *
 * `total_counts` is the per-person sum of that same person's `role_counts` —
 * the solver reads `total_counts` as a separate scalar offset, so it must
 * stay derived from, never independent of, the roles actually counted (the
 * same rule D19 established for `applySolveResponse`, now applied here).
 */
export function historyEntryFromDrafts(
  createdDrafts: DraftCard[],
  members: RankMember[],
  year: number,
  month: number,
): SolverHistoryEntry | null {
  if (createdDrafts.length === 0) return null;

  const role_counts: Record<string, Record<string, number>> = {};
  const bump = (id: string, key: string) => {
    const name = memberIdToName(id, members);
    const forName = role_counts[name] ?? (role_counts[name] = {});
    forName[key] = (forName[key] ?? 0) + 1;
  };

  for (const draft of createdDrafts) {
    const keys = HISTORY_ROLE_KEYS[draft._type];
    if (keys.leads) for (const id of draft.leads) bump(id, keys.leads);
    if (keys.bgvs) for (const id of draft.bgvs) bump(id, keys.bgvs);
    if (keys.chorus) for (const id of draft.chorus) bump(id, keys.chorus);
  }

  const total_counts: Record<string, number> = {};
  for (const [name, counts] of Object.entries(role_counts)) {
    total_counts[name] = Object.values(counts).reduce((sum, n) => sum + n, 0);
  }

  return { key: `${year}-${month}`, year, month, total_counts, role_counts };
}

// ─── Cells → AssignedSeat (who is already on this column) ────────────────────

/**
 * Everyone seated on `columnId`, in the `AssignedSeat` shape `rankCandidates` and
 * `ruleEnforcement.evaluate` both consume. **`seatId` IS the row id** — the same
 * convention `cellsToDrafts` reads above, and the one `evaluate`'s
 * self-exemption (`a.seatId === row.id`) and its conflict scan
 * (`parsed.rows.includes(x.seatId)`) are written against.
 *
 * Module-private inside `PlannerGrid` until Task 7. It moved here because the
 * filler (`localFill.ts`) is pure and must not import from a React component
 * module, and because re-deriving the `seatId === rowId` convention in a second
 * place is exactly how two implementations drift — `cellsToDrafts` and this
 * function share it, so they live together.
 *
 * A cell whose `rowId` is not in `rows` contributes nothing: without its row we
 * cannot know its category, and a guessed one would make the same-category
 * double-duty block either fire or stay silent at random.
 */
export function assignedForColumn(cells: GridCell[], rows: GridRow[], columnId: string): AssignedSeat[] {
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const out: AssignedSeat[] = [];
  for (const c of cells) {
    if (c.columnId !== columnId) continue;
    const row = rowById.get(c.rowId);
    if (!row) continue;
    for (const { memberId } of c.occupants) {
      out.push({ seatId: c.rowId, category: row.category, memberId });
    }
  }
  return out;
}

// ─── Cells ↔ ParticipantRole (D12's ranking union) ───────────────────────────

/** The bare member shape `ParticipantRole`'s seats carry (`computeParticipation.ts:2-10`). */
interface RolePerson {
  _id: string;
  member_name?: string;
  alias?: string;
}

/**
 * Converts `GridCell.occupants` into the `ParticipantRole` shape
 * `rankCandidates` consumes (member objects) — D12's union needs both `PlannerGrid`
 * calls of `rankCandidates` fed `[...savedWindow, ...cellsToParticipantRoles(...)]`,
 * and hand-rolling this conversion in the component would duplicate the row-id
 * convention (`instrumento:`/`foh:` prefixes, one row per seat) that
 * `cellsToDrafts` already owns above. One `ParticipantRole` per column,
 * regardless of occupancy, mirroring `cellsToDrafts`'s column-per-draft
 * contract — an omitted column here would silently under-count that date's
 * load for every OTHER date's ranking.
 *
 * An id absent from `members` (a solver-resolved name that never matched a
 * canonical member, or simply stale data) still round-trips as a bare `_id`
 * rather than being dropped — `computeParticipation` keys strictly by `_id`,
 * so dropping it would undercount that person's load without any signal.
 */
export function cellsToParticipantRoles(
  cells: GridCell[],
  columns: GridColumn[],
  members: RankMember[],
): ParticipantRole[] {
  assertGridIdentity(columns);
  const byId = new Map(members.map((mm) => [mm._id, mm]));
  const toPerson = (id: string): RolePerson => {
    const found = byId.get(id);
    return found ? { _id: found._id, member_name: found.member_name, alias: found.alias } : { _id: id };
  };

  const cellsByColumnId = new Map<string, GridCell[]>();
  for (const c of cells) {
    const list = cellsByColumnId.get(c.columnId);
    if (list) list.push(c);
    else cellsByColumnId.set(c.columnId, [c]);
  }

  return columns.map((column) => {
    const columnCells = cellsByColumnId.get(column.columnId) ?? [];
    const idsFor = (rowId: string) =>
      columnCells.find((c) => c.rowId === rowId)?.occupants.map((o) => o.memberId) ?? [];

    const instruments: { person: RolePerson }[] = [];
    const foh: { person: RolePerson }[] = [];
    for (const c of columnCells) {
      if (c.rowId.startsWith(INSTRUMENT_PREFIX)) {
        c.occupants.forEach(({ memberId }) => instruments.push({ person: toPerson(memberId) }));
      } else if (c.rowId.startsWith(FOH_PREFIX)) {
        c.occupants.forEach(({ memberId }) => foh.push({ person: toPerson(memberId) }));
      }
    }

    return {
      _type: column.type,
      date: column.date,
      leads: idsFor("lead").map(toPerson),
      bgvs: idsFor("bgv").map(toPerson),
      // Aligned with `cellsToDrafts` through the same `columnShowsRowId`. This
      // is a LIVE behaviour change for SATURDAY too, not only for specials: this
      // call used to pass `idsFor("coro")` unguarded for every column type, so a
      // stale Saturday `coro` cell — one that survived a column-type switch —
      // counted toward in-grid `load` in the candidate ranking while the write
      // path zeroed it and it never reached Sanity. Ranking against a seat that
      // will never exist is the bug this closes.
      //
      // The number/strip drift for a special (E12) is closed in
      // `computeParticipation`, not here: `_type` is forwarded above, and a
      // special's leads/bgvs/chorus now land in one `especial` bucket that
      // counts toward `total`/`load`, matching the week `serviceWeekKey`
      // already gave it for the `recent` strip.
      chorus: (columnShowsRowId(column.type, "coro") ? idsFor("coro") : []).map(toPerson),
      instruments,
      foh,
    };
  });
}

/**
 * A saved role as the participation panel needs it: a `ParticipantRole` plus the
 * one field of a special's IDENTITY that `ParticipantRole` does not carry
 * (`computeParticipation.ts:2-10`).
 *
 * Optional, so every existing `ParticipantRole` fixture and every weekend role
 * still satisfies it, and so a caller that genuinely has no name (a test, a
 * weekend) is not forced to invent one. `ServiceRole` — what `ServicesPanel`
 * actually holds and hands down — already declares `service_name?: string`, so
 * the real path gains the field with no new plumbing.
 */
export type SavedRole = ParticipantRole & {
  service_name?: string;
  /** «Cuenta para equidad»; read it through `countsForFairness(row)`, never directly. */
  countsForFairness?: boolean;
};

/**
 * What the participation panel beside the grid counts: everything already SAVED
 * plus every draft currently on screen, as one `ParticipantRole[]` for
 * `computeParticipation`.
 *
 * **Why the merge, and not one side or the other.** `savedWindow` alone is the
 * number the sidebar has always shown, and beside a grid it is actively
 * misleading: it reports a member at 5 while the admin is in the act of making
 * them 7. The drafts alone answer "is this month fair" but forget that the same
 * person led three times last month. Fairness is the sum, so this is the sum.
 *
 * **`creatableColumns` is only the columns that will actually be created** —
 * `drafts.filter(isCreatable)` in `MonthGenerator`, never the columns on
 * screen. That is load-bearing, not tidiness. Both fillers deliberately seat
 * people into columns that will never reach Sanity: `applySolveResponse` writes
 * the solver's roster into every weekend column with a week (there is no
 * `isExisting`/`skipped` test in its loop), and `applySpecialFill` says so
 * outright in its own comment — "every `special_role` column, `skippedDates`
 * and `isExisting` included — deliberately". Counting those seats would report
 * invented people as serving.
 *
 * It also closes the worse half of that: a mid-month service that ALREADY
 * exists gets a column, Auto fills it with invented seats, and — if this
 * counted them — the invention would displace the real roster this function
 * now pulls out of `allRoles`. `applySpecialFill`'s own justification for
 * tolerating the fabrication was that the real assignments were unavailable to
 * the grid; for this panel they are available, so the truth wins.
 *
 * **The de-duplication.** A creatable column and a saved role can still name
 * the same service if the exists-check is stale (no `preflight`, so
 * `isCreatable` falls back to `!d.exists`). Where the column holds people the
 * draft wins — it is what the admin is looking at and about to create. Where
 * it is empty the saved role is kept: an empty column makes no claim about who
 * serves, and dropping the role would report an already-saved team as serving
 * zero times.
 *
 * **Matched on `_type` + `date` + `service_name`, all three.** The name is not
 * decoration: the server's identity for a special IS
 * `special_role:${date}:${normalizeLabel(name)}` (`roleCreationReceipt.ts`), so
 * "Vigilia" and "Retiro" on one date are two services and the grid can
 * legitimately plan the second while the first is already stored. Keyed on
 * `_type|date` alone the stored one was dropped by the planned one and its
 * whole roster vanished — a person who really served reading as absent, on the
 * chart built to answer "is this fair". `SavedRole` widens `ParticipantRole`
 * with the name for exactly this; the real caller already has the field on the
 * `ServiceRole` documents it holds.
 *
 * `normalizeServiceName` and never `.toLowerCase()` — case and accents are
 * meaningful and the server compares the same way (`normalizeLabel.ts`). A
 * weekend role stores no name and a weekend column is never given one, so both
 * sides key to `""` there and weekend behaviour is untouched.
 */
export function plannerParticipationRoles({
  saved,
  creatableColumns,
  cells,
  members,
}: {
  saved: SavedRole[];
  /** ONLY the columns that will be created. See above — this is not a filter for neatness. */
  creatableColumns: GridColumn[];
  cells: GridCell[];
  members: RankMember[];
}): ParticipantRole[] {
  const occupied = new Set(cells.filter((c) => c.occupants.length > 0).map((c) => c.columnId));
  const serviceKey = (type: ColumnType, date: string, name: unknown) =>
    `${type}|${date.slice(0, 10)}|${normalizeServiceName(name)}`;
  const planned = new Set(
    creatableColumns
      .filter((c) => occupied.has(c.columnId))
      .map((c) => serviceKey(c.type, c.date, c.serviceName)),
  );
  const kept = saved.filter((r) => !planned.has(serviceKey(r._type, r.date, r.service_name)));
  return [...kept, ...cellsToParticipantRoles(cells, creatableColumns, members)];
}
