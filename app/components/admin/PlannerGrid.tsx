"use client";

// The month grid: dates across, seats down. Every cell is editable and Auto
// fills the voice rows via the existing solver. This component renders what
// `plannerModel` (Task 2) computes and decides nothing: `MonthGenerator`
// (Task 4) owns `cells`/`counts` state, the Auto fetch, and threading
// `previous` across calls — this component is fully controlled.
//
// Seven things adversarial review found broken in the surface this replaces,
// each pinned by a test in the sibling `__tests__/PlannerGrid.test.tsx`:
//
//  1. Ranking is TWO `rankCandidates` calls, merged (D12) — one supplies order
//     and `load` from `[...savedWindow, ...inGridDrafts]`, the other supplies
//     `recent` from `savedWindow` alone. A single concatenated call would make
//     `recent`'s `slice(-4)` return the grid's own future weeks.
//  2. Every occupant renders as a named chip, on every row (ADR-0045). Rows
//     that carry a `target` tint the chips past it amber and say so in words;
//     they no longer hide them behind a `+N`, which named nobody and could not
//     be dragged. Never a `title` hover hint either — the iOS build is a web
//     wrap and `title` never fires on touch.
//  3. No cell ever refuses an occupant for reasons of count, and none ever
//     replaces one (D6) — replacement is what evicted a drummer in a shipped
//     bug, on 18 services running two drummers on one Drums seat. A manual pick
//     still refuses a same-category double.
//  4. A Saturday column has no Coro row at all — gated by `rowAppliesTo`, not
//     just solvability. (A special DOES have one — E18.)
//  5. Unchecking Domingos still enables Auto and renders no Sunday column.
//  6. (Retired.) An `unaddressableDates` prop drove a «Fuera del alcance de
//     Auto» badge; since ADR-0048 (T1) every in-month Saturday has a solver
//     week, so the prop, the badge and the confirm clause are gone.
//  7. Auto has a failure and pending contract (D15) — the component does not
//     own the fetch (`onAuto` does), but it owns rendering `autoState`
//     honestly: pending, error, and disabled-with-reason.
//
// ── The three-column workspace, and the trade it makes ──────────────────────
//
// Participaciones on the left, the grid in the middle, the candidate picker on
// the right. All three are IN FLOW: the rail used to be `position: fixed` in
// the page's empty gutter so it cost the grid nothing, and at 1512 logical (a
// 14" MacBook Pro) there is no gutter — the admin's own machine never showed
// it. Taking real width from the grid at every size, on every machine, is the
// deliberate trade that replaces it. The gutter placement is gone entirely —
// the component that owned it was retired with the Tablero, and the WebKit
// paint bug it worked around is recorded at the full-screen portal below, which
// is the last `position: fixed` thing here and inherits the same problem.
//
// The layout is FLEX, not a grid template, for one reason: the DOM order is
// centre → picker → participation (so a phone stacks grid, then candidates,
// then the chart, exactly as this surface stacked before), and `xl:order-*`
// puts them left-to-right only once there is room. Below `xl` (1280px) nothing
// is side by side and the layout is the stacked one that shipped.
//
// The widths at 1512, measured rather than budgeted — see
// `.brand-admin-frame` in `app/brand.css`, which the `planner-wide` marker on
// this component's root widens through `:has()`:
//   1512 viewport − 24 frame padding = 1488 usable
//   1488 − 56 (the collapsed section rail) − 32 (its gap) = 1400 workspace
//   300 (Participaciones) + 12 + 836 (grid) + 12 + 240 (picker) = 1400
// The picker's 240px is only spent while a cell is ACTIVE; with none open the
// grid gets it back and runs at 1076. (The bordered `.brand-admin-shell` this
// sum used to pay a border and 24px of padding to is gone — ADR-0035; what
// spends width now is `AdminRail`, which collapses to icons while this grid is
// open precisely so the sum still leaves the grid four figures.)
//
// **300 is a choice above a FLOOR** — `CHART_COLUMN_WIDTH` below, now the only
// place it is declared. It was 216 until the «Editar mes» redesign (2026-10-21):
// the participation count is the part of this surface the admin actually uses,
// and at 216 its names truncated and its detail line wrapped. The grid paid for
// it (920 → 836), which it absorbs by scrolling sideways like it already did.
// The floor under it is real: the column shipped at 190 for one release and the
// count column printed itself on top of the bar. `ParticipationSidebar`'s member
// row is a hard INLINE bar (220px now; it cannot shrink) + a 10px gap + a 24px
// count column, inside 12px of padding and a 1px border either side, plus the
// 2px right padding of the scroller the rows live in — 282px before the count
// starts overlapping the bar, and the `flex-1 min-w-0` name block shrinks around
// the bar rather than clipping it, so nothing overflows the box to give it away.
// That arithmetic was checked in Chromium at 1512 inside the real frame when
// the bar was 150 (floor 212: at 190 the bar's right edge was x=163 and the
// count started at x=151, a 12px overlap; at 216 it cleared by 14px).
// `participationAlongside.test.tsx` re-derives the floor from
// `ParticipationSidebar`'s own source, so widening the bar or the count column
// fails there instead of on the admin's screen.
//
// Two consequences that are features, not oversights:
//  • The grid SCROLLS horizontally rather than squeezing its columns — the date
//    track keeps its `minmax(150px, 1fr)` floor and the row-label column is
//    `position: sticky`, so the seat you are reading never leaves the screen.
//  • "Pantalla completa" exists because none of that fits a whole month at
//    once, and a screenshot of the whole month is a real need. It portals this
//    surface to `document.body`, drops both side panels, and switches the date
//    track to `minmax(0, 1fr)` so N columns divide the viewport instead of
//    overflowing it.

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

import {
  assignedForColumn,
  cellsToParticipantRoles,
  hasTarget,
  rowAppliesTo,
  type GridCell,
  type GridColumn,
  type GridRow,
  type SolverConfig,
  withUpdatedCell,
} from "./plannerModel";
import { judgePick, pickCandidates } from "./pickJudge";
import { ruleViolationsForColumn, violationKey, type SeatedViolation } from "./ruleEnforcement";
import {
  displayName,
  type RankedCandidate,
  type RankMember,
} from "./candidateRanking";
import {
  DEFAULT_INSTRUMENT_SEATS,
  fohSeatDef,
  instrumentSeatDef,
  normalizeSeatName,
  occupantDeclaresInstrument,
  occupantFitsSeat,
  clashingPairs,
  type SeatCategory,
} from "./seatModel";
import { renderableUnfilled } from "./instrumentFill";
import { instrumentSeatsFor } from "./instrumentRules";
import { pinSeatKey, type PinConflictKind } from "./pinModel";
import type { ParticipantRole } from "@/app/utils/computeParticipation";
import { WORSHIP_NIGHT_FORMAT } from "@/app/utils/serviceFormat";
import { serviceTodayIso, type TargetPreflight } from "./serviceReadiness";
import { FairnessEngineNote, FairnessSwitch } from "./FairnessSwitch";
import { effectiveColumnCounts, fairnessSwitchLabel, isFairnessColumnPast } from "./fairnessToggleModel";
import {
  CARD_DAY,
  CARD_STYLE,
  PREFLIGHT_COPY,
  SERVICE_LABEL,
  TONE_CLASS,
  describePreflightReason,
} from "./serviceCardModel";
import CueDialog from "../ui/CueDialog";
import Button from "@/app/components/ui/Button";
import { ExpandIcon } from "@/app/components/ui/icons";
import { SHEET_TITLE } from "@/app/utils/homeHero";
import { useMediaQuery } from "@/app/components/ui/useMediaQuery";
import SearchLine from "@/app/components/ui/SearchLine";
import { normalizeText } from "@/app/utils/normalizeText";
import Collapse from "@/app/components/ui/Collapse";
import Checkbox from "@/app/components/ui/Checkbox";
import DateField from "@/app/components/ui/DateField";
import Menu, { MenuHeader, MenuItem } from "@/app/components/ui/Menu";
import Switch from "@/app/components/ui/Switch";
import ElapsedTime, { WaitNote } from "./ElapsedTime";
import { useSeatFill } from "./useSeatFill";
import { CLEAR_WHAT_LABEL, type ClearScope, type ClearWhat } from "./clearCells";

// T4 of the drag-and-drop plan. `moveOccupant` composes the grid's single write
// helper, `withUpdatedCell` (now in `plannerModel.ts`, so the MCP proposal editor
// can replay a move on the server), twice rather than mutating cells itself.
import { moveOccupant, type MoveOccupantEndpoint, type MoveOccupantSource } from "./moveOccupant";
import type { SolverEngine } from "./solverEngine";
import {
  canTouchColumn,
  createMoveGate,
  type MoveGateInput,
  type MoveGateVerdict,
} from "./moveGate";

// `SolveDiagnostics` is not part of `plannerModel`'s exports (Task 2's scope
// was the wire translation, not presentation) — it is the narrow slice of
// `SolveResponse` this surface still owes the admin (fact 14, D15).
export interface SolveDiagnostics {
  fairness_relaxed?: boolean;
  sun_lead_fairness_relaxed?: boolean;
  sun_bgv_fairness_relaxed?: boolean;
  history_runs_used?: number;
  /**
   * Derived fairness history only (R14): the window months the solve read,
   * e.g. «ago · sep (sin servicios) · oct». Replaces «Historial usado: N»,
   * which is always 3 on a derived history (R4) and so says nothing.
   */
  history_months?: string;
  /**
   * No lexicographic objective ran (ADR-0038): the roster is legal but arbitrary —
   * history, lead rotation and the back-to-back penalty had no effect. Whether a
   * month overflows depends on the SIZE of its weighted history, not only on
   * having three months; the real October 2026 request (a full roster, three
   * derived months) skipped it on every run measured, so expect it routinely
   * until that is fixed. Without it the «Historial» line claims an influence
   * that did not happen.
   */
  objective_skipped?: boolean;
}

export interface AutoState {
  pending: boolean;
  error: string | null;
  /**
   * Non-blocking notes about the last Auto run, rendered IN ORDER and never replaced by a
   * later write in the same run (spec 2026-09-29 §2.3): Saturday floors left out, then the
   * trailing Saturday (delivery 2), then «Solo llenar vacíos» (duplicates, give-ups, caveat).
   */
  notices?: string[];
  disabledReason: string | null;
  /** Solver v3 C6 AD-6: «Reintentar» beside the error, only where a retry can heal it. v2 never sets it. */
  retry?: () => void;
}

/** A stored column's header edit: Fecha, Nombre, Hora and «Cuenta para equidad» (solver v3 C1 §6.4). */
export type StoredHeaderPatch = { date?: string; serviceName?: string; time?: string; countsForFairness?: boolean };

export interface PlannerGridProps {
  mode?: "create" | "stored";
  rows: GridRow[];
  columns: GridColumn[];
  cells: GridCell[];
  members: RankMember[];
  /** D12: `recent` comes from this alone. */
  savedWindow: ParticipantRole[];
  preflightFor: (c: GridColumn) => TargetPreflight | null;
  /**
   * E17: why this column will NOT be created, when the reason is not the
   * admin's own "Omitir" toggle — `"existing"` (a stored service already
   * occupies this exact target, name included for a special) or `"created"`
   * (this generator session already created it). `null` when it is creatable
   * as far as this channel knows.
   *
   * Neither reason is derivable here. `preflightFor` cannot see them (its
   * special branch is name-blind and reports `creatable` for a date that
   * already holds that same special), and `skipped` never contains them. Before
   * this prop the header lied twice on a special that already existed: the
   * checkbox rendered unchecked and the badge read "Se puede crear", while
   * `handleConfirm` quietly posted nothing.
   */
  createBlockFor: (c: GridColumn) => "existing" | "created" | null;
  /**
   * P3 of the drag gate — may an occupant be DROPPED into this column?
   *
   * **Required, and required in both modes on purpose.** It is forwarded
   * verbatim to `moveGate`'s `CreateModeGateInput.canReceive`, which is required
   * there for the same reason: P3 is the one precondition whose absence loses
   * data rather than merely permitting a bad edit — the removal lands on a
   * column that IS created and the add on one that is not, so the person
   * disappears from the month in one gesture, with no type error and no runtime
   * signal that the check was skipped.
   *
   * This component cannot compute it. The authority is `isDraftCreatable`
   * (`MonthGenerator.tsx`), which reads the session's `createdTargets` ref and
   * the A1/A2 preflight snapshot — neither derivable from `columns`/`cells`, and
   * neither reaching here through `skipped` (the admin's toggle alone) or
   * `createBlockFor` (which answers a different question, and only for the
   * header's copy). Stored mode never consults it: every stored column is a
   * document that already exists.
   */
  canReceive: (c: GridColumn) => boolean;
  /** By opaque column id. */
  skipped: Set<string>;
  unresolvedNames: string[];
  /** `mapUnfilledSeats` output, or (v3) the adapter's markers with their reason's copy (AD-5). */
  unfilled: { columnId: string; rowId: string; reason?: string }[];
  /** Solver v3 C6 NT-1: the run panel, in place of v2's diagnostics strip (NT-5). */
  v3Report?: ReactNode;
  /** Solver v3 C6 ST-9: replaces the v2 confirm sentence when «Solo llenar vacíos» is off. */
  autoConfirmText?: string;
  onCellsChange: (next: GridCell[]) => void;
  /** Add/remove instrument and FOH rows. */
  onRowsChange: (next: GridRow[]) => void;
  onToggleSkip: (columnId: string) => void;
  onStoredHeaderChange?: (columnId: string, patch: StoredHeaderPatch) => void;
  /**
   * «Cuenta para equidad» (solver v3 C1 §6.2, §6.4). Omitted ⇒ no switch and no
   * note — the theme-gallery fixture and every test that predates C1. `onChange` gets
   * the column id: in create mode `MonthGenerator` holds the value per column, in
   * stored mode it rides the header overlay. `createInFlight` disables the create
   * headers' switch while a create batch posts; a stored header gates on
   * `readOnly`/`mutationLocked` like Fecha, Nombre and Hora — never on the date-move
   * block. Either mode disables it on a past month (§6.0).
   */
  fairness?: { onChange: (columnId: string, next: boolean) => void; createInFlight: boolean };
  /** The server-resolved engine (C6 ENG-3); gates C1's note. Literal default for tests and the gallery only. */
  engine?: SolverEngine;
  storedDateBlockedReason?: string | null;
  /** Prevent every stored-grid mutation while another stored mutation is unresolved. */
  mutationLocked?: boolean;
  /** `MonthGenerator` owns the fetch; this component only asks for it. */
  onAuto: () => void;
  autoState: AutoState;
  diagnostics: SolveDiagnostics | null;
  /**
   * The admin's solver rules (E6). **Optional and, until Task 8, never passed** —
   * without it `rankCandidates` leaves `ruleBlockedReason` null for everyone and
   * this surface behaves exactly as it shipped.
   *
   * It may arrive with `conflicts`/`presence` `undefined` despite the type: see
   * `ruleEnforcement`'s `ruleLists`. Nothing here may iterate it directly.
   */
  config?: SolverConfig;
  /**
   * The month's FULL Sunday spine, positional and 1-based — `sundayDatesFull`,
   * never the admin's selection (E21). Week exclusions are the only rules that
   * need it; without it they are simply not evaluated.
   */
  sundayDates?: string[];
  sundayDatesForColumn?: (column: GridColumn) => string[];
  /**
   * The left column's contents — `ParticipationSidebar`, built and fed by
   * `MonthGenerator` (the counts are a function of ITS state, and nothing about
   * what is counted moved here).
   *
   * A `ReactNode` rather than the roles themselves, so this component owns the
   * three widths and none of the arithmetic. Omitted, the left column is not
   * rendered at all and the grid takes its 300px — which is what every
   * `PlannerGrid` unit test does.
   */
  participation?: ReactNode;
  /** Named on the full-screen bar, where the page's own month header is gone. */
  monthLabel?: string;
  /**
   * «Editar servicio» (stored mode): DRAW only this column. A display filter and nothing
   * more — every rule check, duplicate check and participation count still reads ALL of
   * `columns`/`cells`, because a monthly rule (`Sun.Lead == 2`) judged against one service
   * alone would wave through the very seat it exists to refuse. Omitted, or naming no
   * column, draws the whole month.
   */
  onlyColumnId?: string | null;
  /**
   * Solver v3 C6 HZ-5: one band per horizon month above the column headers, INSIDE the grid's own
   * horizontal scroller (ADR-0035), with a visible boundary at the second month's first column.
   * Columns arrive in date order, so each band's columns are contiguous. Omitted under v2.
   */
  monthBands?: ReadonlyArray<{ month: string; label: string; columnIds: readonly string[] }>;
  /**
   * «Solo llenar vacíos» (create mode, spec 2026-09-29 §3). Omitted ⇒ no switch. `MonthGenerator`
   * owns the state (E2: per run, never persisted); this renders it and words the confirm.
   */
  fillEmpty?: { enabled: boolean; onChange: (next: boolean) => void; emptyVoiceSeats: number };
  /** «Solo llenar vacíos»: conflicts of each seat that will be pinned, by `pinSeatKey` (spec §3.3). */
  pinConflicts?: ReadonlyMap<string, PinConflictKind[]>;
  /**
   * The member picked in Participaciones (a tap on a name): every chip of theirs gets an
   * outline, so "where is Gali this month?" is answered by looking, not by reading 40 cells.
   * Display only — nothing about picking, dragging or the rules reads it.
   */
  highlightMemberId?: string | null;
  /**
   * «Borrar» (create mode, E6). Omitted ⇒ no menus. Counts are LIVE — `MonthGenerator` computes
   * them from the current cells on every render. `disabled` is true while Auto is pending.
   */
  clear?: {
    countFor: (scope: ClearScope, what: ClearWhat) => number;
    onClear: (scope: ClearScope, what: ClearWhat) => void;
    disabled: boolean;
  };
}

const CLEAR_ITEMS: ClearWhat[] = ["voices", "instruments", "both"];

function ClearItems({ clear, scope }: { clear: NonNullable<PlannerGridProps["clear"]>; scope: ClearScope }) {
  return (
    <>
      {CLEAR_ITEMS.map((what) => {
        const n = clear.countFor(scope, what);
        return (
          <MenuItem key={what} disabled={clear.disabled || n === 0} onSelect={() => clear.onClear(scope, what)}>
            {`${CLEAR_WHAT_LABEL[what]} (${n})`}
          </MenuItem>
        );
      })}
    </>
  );
}

/**
 * The left column's width — the number the layout arithmetic in this file's
 * header is stated in, and a FLOOR derived from `ParticipationSidebar`'s widest
 * row rather than a design preference. See the header.
 *
 * Exported because `xl:w-[300px]` is a Tailwind literal that cannot be built
 * from a constant at runtime (the JIT only sees whole class names in the
 * source), so the constant and the rendered class can drift. The test that
 * re-derives the floor from `ParticipationSidebar` pins THIS number, and a
 * second test pins the rendered literal against it.
 *
 * **This is now the ONLY declaration of the chart's width.** A retired gutter
 * rail held a second copy, and the guard that kept the two equal went with it.
 * It once shipped at 190 and the count column printed itself on top of the bar
 * on every member row; the floor is derived from `ParticipationSidebar`'s widest
 * row — a 220px inline bar that cannot shrink, a 10px gap, a 24px count column,
 * 12px padding either side, a 1px border either side and the scroller's 2px
 * right padding, 282px in total (the same arithmetic a real browser confirmed to
 * the pixel at the old 150px bar). 300 leaves the name block room to breathe
 * above that. If either of the sidebar's two rows grows past this, the test
 * fails rather than someone's screen.
 */
export const CHART_COLUMN_WIDTH = 300;

/** The right column's width, spent only while a cell is active. */
export const PICKER_COLUMN_WIDTH = 240;

/** With a mouse on a wide window the month is read whole: shorter cells and chips. A finger keeps the 44 px cell. */
const DENSE_CELL = "[@media(min-width:1024px)_and_(pointer:fine)]:min-h-[34px] [@media(min-width:1024px)_and_(pointer:fine)]:py-1";
const DENSE_CHIP = "[@media(min-width:1024px)_and_(pointer:fine)]:py-0.5";

const cellKey = (columnId: string, rowId: string) => `${columnId}|${rowId}`;

/**
 * A service date as the admin reads it — "6 sep". Pinned to LOCAL NOON, never
 * `new Date(iso)`: a bare parse of a `YYYY-MM-DD` is UTC midnight and prints the
 * day before in America/Mexico_City.
 */
/** Below Tailwind's `xl` (1280px) — the width at which the candidates stop being a third column. */
const PICKER_SHEET_QUERY = "(max-width: 1279.98px)";

const shortDate = (iso: string) =>
  new Date(iso.slice(0, 10) + "T12:00:00").toLocaleDateString("es-MX", {
    day: "numeric",
    month: "short",
  });

/**
 * Controls whose own Escape means something, so the capture-phase listener does
 * not steal it. Text entry (revert / dismiss the completion popup) and a
 * `<select>` (close the dropdown) — never a checkbox, a radio or a button,
 * which have no Escape behaviour to lose.
 */
const NON_TEXT_INPUT_TYPES = new Set(["checkbox", "radio", "button", "submit", "reset", "image", "range", "color"]);

function ownsEscape(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag !== "INPUT") return false;
  return !NON_TEXT_INPUT_TYPES.has((target as HTMLInputElement).type);
}

/**
 * Everything inside the full-screen overlay a Tab can land on. Deliberately NOT
 * filtered by visibility: `offsetParent`/`getClientRects` are the only ways to
 * ask, both are meaningless in jsdom (which would leave the list empty and the
 * trap untested), and nothing in that surface is rendered-but-hidden.
 */
const FOCUSABLE_SELECTOR =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

// ── Drag and drop (T4) ───────────────────────────────────────────────────────
//
// DD7 (no swap by drag), DD8 (no touch drag) and DD9 (no edge auto-scroll) are
// recorded in ADR-0012 — read it before "fixing" any of the three.
//
// **HTML5 drag, not pointer events**, and that choice carries DD8 for free.
// `SetlistEditor.tsx:335-339` and `ProposalEditor.tsx:151-167` are both HTML5
// (`draggable` + `onDragStart`/`onDragOver`/`onDrop`/`onDragEnd`), so this is
// the idiom the repo already reads and reviews; and `dragstart` simply never
// fires from a touch, which is exactly the desktop-only scope DD8 asks for —
// with pointer events the touch case would have to be excluded by hand, and a
// half-lifted chip that fights the grid's horizontal scroll is precisely what
// DD8 rules out. T5's pick-then-place is what serves touch. The native drag also
// scrolls nothing on its own, so DD9 (no edge auto-scroll) costs nothing here.
//
// Nothing marks whole rows or columns as valid targets: validity is computed
// LAZILY, at the hovered cell and again at the drop. Marking every cell during a
// drag would be one `rankCandidates` call per cell — ~100 on a ten-column month
// — per `dragover`.

/** A non-blocking line under the grid: a refusal, or acceptance 11's note. */
interface DragNotice {
  tone: "refusal" | "note";
  message: string;
}

/**
 * A C4 move the admin has been asked about and has not yet answered.
 *
 * It deliberately holds NO `cells` snapshot. See `forcePendingMove` for what it
 * does instead and why.
 */
interface PendingMove {
  source: MoveOccupantSource;
  target: MoveOccupantEndpoint;
  /** The rule's own wording, as the gate reported it when the drop landed. */
  reason: string;
  memberName: string;
}

/**
 * A planned «Copiar a todo el mes». Held between the click and the
 * confirmation so the prompt can name what the write would cost — the copy
 * REPLACES the row in every target column, so anyone currently seated there
 * and not in the source is evicted.
 */
interface PendingCopy {
  rowId: string;
  rowLabel: string;
  sourceColumnId: string;
  sourceIds: string[];
  /** Column ids the copy would write. */
  targets: string[];
  /** Only the targets that would LOSE somebody, with their names. */
  evictions: { columnId: string; label: string; names: string[] }[];
}

/**
 * DD12 — an occupant MARKED as the source of a move, waiting for a target.
 *
 * The pick-then-place trigger (T5), and the reason it exists: `dragstart` never
 * fires from a touch and a 20px chip is not a 44px touch target, so without this
 * the whole iOS wrap — and every keyboard — would be locked out of a move.
 *
 * It is a SELECTION, not a half-applied edit: nothing is written while one is
 * held, and it holds no verdict either. The target is judged when the admin
 * activates one, by the same `judgeMove` the drag calls.
 */
interface PickedMove {
  source: MoveOccupantSource;
  memberName: string;
  /** Seat and date the pick was made from, for the banner. */
  fromLabel: string;
}

/** Everything a cell and its chips need to take part in a pick-then-place. */
interface CellPickHandlers {
  /** The occupant currently marked, or `null`. */
  source: MoveOccupantSource | null;
  /** Their name, for the "place here" wording — `null` when nothing is marked. */
  memberName: string | null;
  /** P1, mirroring `CellDragHandlers.enabled`. */
  enabled: boolean;
  onPickOccupant: (source: MoveOccupantSource) => void;
  onPlace: (target: MoveOccupantEndpoint) => void;
}

/** Everything a cell and its chips need to take part in a drag. */
interface CellDragHandlers {
  /** P1, the one precondition cheap enough to answer per render. */
  enabled: boolean;
  source: MoveOccupantSource | null;
  activeDropKey: string | null;
  onOccupantDragStart: (event: ReactDragEvent, source: MoveOccupantSource) => void;
  onOccupantDragEnd: () => void;
  onCellDragOver: (event: ReactDragEvent, target: MoveOccupantEndpoint) => void;
  onCellDragLeave: (target: MoveOccupantEndpoint) => void;
  onCellDrop: (event: ReactDragEvent, target: MoveOccupantEndpoint) => void;
}

/**
 * Same person, two seats they may not hold together (`seatsClash`), on the same
 * date: two rows of the SAME category, or a voice plus an instrument for someone
 * not marked «Canta y toca a la vez». `blockedReason` (`candidateRanking.ts`)
 * only refuses this at manual pick time — Auto is not a manual pick, so a
 * hand-assigned Lead the solver then places in BGV, or a drummer the solver puts
 * in Coro, needs re-checking after every run. Voz + instrumento for a marked
 * member (Frank, Mau) is legitimate and never flagged (ADR-0078).
 */
function categoryDuplicatesForColumn(
  cells: GridCell[],
  rows: GridRow[],
  columnId: string,
  singsAndPlays: ReadonlySet<string>,
): Map<string, string[]> {
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const byMember = new Map<string, { seatId: string; category: SeatCategory }[]>();
  for (const c of cells) {
    if (c.columnId !== columnId) continue;
    const row = rowById.get(c.rowId);
    if (!row) continue;
    for (const { memberId } of c.occupants) {
      const list = byMember.get(memberId) ?? [];
      list.push({ seatId: c.rowId, category: row.category });
      byMember.set(memberId, list);
    }
  }
  const out = new Map<string, string[]>();
  for (const [memberId, entries] of byMember) {
    // Every clashing PAIR, so a member doubled in two categories on one date
    // (Lead+BGV and Bass+Guitar) keeps both flags — the very thing this
    // function exists to catch — while a legitimate third seat stays clean.
    const flagged = new Set<string>();
    for (const [i, j] of clashingPairs(entries, singsAndPlays.has(memberId))) {
      flagged.add(entries[i].seatId);
      flagged.add(entries[j].seatId);
    }
    if (flagged.size > 0) out.set(memberId, [...flagged]);
  }
  return out;
}

export default function PlannerGrid(props: PlannerGridProps) {
  const {
    mode = "create",
    rows,
    columns,
    cells,
    members,
    savedWindow,
    preflightFor,
    createBlockFor,
    canReceive,
    skipped,
    unresolvedNames,
    unfilled,
    onCellsChange,
    onRowsChange,
    onToggleSkip,
    onStoredHeaderChange,
    storedDateBlockedReason,
    mutationLocked = false,
    onAuto,
    autoState,
    diagnostics,
    config,
    sundayDates,
    sundayDatesForColumn,
    participation,
    monthLabel,
    onlyColumnId,
    monthBands,
    v3Report,
    autoConfirmText,
    fillEmpty,
    pinConflicts,
    highlightMemberId = null,
    clear,
    fairness,
    engine = "v2",
  } = props;

  const [openCell, setOpenCell] = useState<{ rowId: string; columnId: string } | null>(null);
  // D-defect-3: candidate ORDER only, captured the moment a cell opens. Each
  // row's own live state (load, recent strip, `Ya asignado`, blocked reason,
  // selected) still comes from a fresh `rankFor` every render — only the
  // sequence the ids are rendered in is pinned. Without this, picking someone
  // changes their `load` (and can change `alreadyAssigned`), which changes
  // `rankCandidates`' sort key, so the row you just clicked — and everyone
  // around it — jumps to a different position under the cursor. Cleared on
  // close so reopening (even the same cell) recomputes the order fresh.
  const [openOrder, setOpenOrder] = useState<string[] | null>(null);
  const [confirmingAuto, setConfirmingAuto] = useState(false);
  const fillEmptyLabelId = useId();
  const [removeError, setRemoveError] = useState<{ rowId: string; message: string } | null>(null);
  const [fullScreen, setFullScreen] = useState(false);
  const [addRowOpen, setAddRowOpen] = useState(false);
  const addRowRegionId = useId();
  // ── Drag state (T4) ────────────────────────────────────────────────────────
  // The occupant currently being dragged, or `null`. Held in state rather than
  // in `dataTransfer` for the reason both shipped drags in this repo do
  // (`SetlistEditor.tsx:335-339`, `ProposalEditor.tsx:151-167`): `dataTransfer`
  // only yields its payload on `drop` in most engines, and `dragover` has to
  // decide whether the cell under the cursor is a drop zone at all.
  const [dragSource, setDragSource] = useState<MoveOccupantSource | null>(null);
  /** `cellKey` of the hovered cell that WOULD accept the drop. */
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);
  const [dragNotice, setDragNotice] = useState<DragNotice | null>(null);
  /** A C4 move waiting on the force/desist prompt. See `forcePendingMove`. */
  const [pendingMove, setPendingMove] = useState<PendingMove | null>(null);
  /** A planned «Copiar a todo el mes», awaiting confirmation. */
  const [pendingCopy, setPendingCopy] = useState<PendingCopy | null>(null);
  /** T5 — the occupant marked for a pick-then-place. See `PickedMove`. */
  const [pickedMove, setPickedMove] = useState<PickedMove | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  // Auto's answer fills the seats in place, in order.
  const gridRef = useRef<HTMLDivElement | null>(null);
  useSeatFill(gridRef, autoState.pending);
  /**
   * Below `xl` there is no third column for the candidates, and a list stacked under
   * the whole month is a scroll away from the seat that was tapped — so the picker is
   * a `CueDialog` sheet there (ADR-0070's Admin pass). `false` on the server and in
   * jsdom (`useMediaQuery`), so the column is what every existing test renders. Never
   * in full screen: that overlay inerts everything outside itself, and the column
   * already fits beside the fitted grid.
   */
  const narrowViewport = useMediaQuery(PICKER_SHEET_QUERY);
  const pickerAsSheet = narrowViewport && !fullScreen;
  /**
   * The seat's ACTION, captured when the picker opens, for the sheet's post-exit focus restore
   * (`restoreFocusRef`): `closePicker`'s own `.focus()` runs while the provider still holds the
   * page `inert`, so without this a sheet dismissed on a phone dropped focus at the page top.
   */
  const sheetOpenerRef = useRef<HTMLElement | null>(null);
  /** The sheet's search, keyed to the open cell so switching seats starts it empty (no effect, no flash). */
  const [pickerSearch, setPickerSearch] = useState<{ key: string; text: string }>({ key: "", text: "" });
  /**
   * The seat the sheet was LAST opened for — payload that outlives the close, so the sheet
   * stays mounted with `open={openCell !== null}` (the house pattern, `cueDialogMount.test.ts`)
   * and keeps its body through the exit animation instead of blanking when `openCell` clears.
   */
  const [sheetSeat, setSheetSeat] = useState<{ rowId: string; columnId: string } | null>(null);
  /** The last list the open picker drew — what the sheet shows while it animates out. */
  const sheetLast = useRef<{ candidates: RankedCandidate[]; stranded: string[] }>({ candidates: [], stranded: [] });

  // Finding 5: `removeError` was never cleared by anything except a
  // SUCCESSFUL `removeRow` call, so "Vacía la fila antes de eliminarla"
  // could outlive the condition that produced it — e.g. Auto or a manual
  // pick empties the row through some path other than `removeRow` itself,
  // and the stale refusal message keeps showing next to a row that is now
  // actually empty. Derived at render time from the current `cells` (the
  // only thing the message's truth depends on) rather than reset via an
  // effect — the row it names may no longer even exist in `rows`, and the
  // effect approach also trips `react-hooks/set-state-in-effect`.
  const activeRemoveError =
    removeError && cells.some((c) => c.rowId === removeError.rowId && c.occupants.length > 0)
      ? removeError
      : null;

  const membersById = useMemo(() => new Map(members.map((m) => [m._id, m])), [members]);
  const memberName = (id: string) => {
    const found = membersById.get(id);
    return found ? displayName(found) : id;
  };
  /**
   * Is this seated occupant still eligible for the seat they are sitting in?
   *
   * The same test `rankCandidates` applies when building the candidate list,
   * asked of someone already placed. The two can disagree, because a seat is
   * filled once and «Tipo» is edited later — and since ADR-0029, clearing Tipo
   * is how an admin takes someone off the roster. Nothing re-examines the months
   * already planned, so without this the person just stays seated, silently: the
   * exact gap that ADR left open when the retirement badge went away.
   *
   * Unknown ids are NOT flagged. A member document that no longer resolves is a
   * different problem with a different remedy, and reporting it here as a Tipo
   * mismatch would send the admin to edit a Tipo that does not exist.
   */
  const seatMismatch = (id: string, category: SeatCategory) => {
    const found = membersById.get(id);
    return !!found && !occupantFitsSeat(found, category);
  };

  /**
   * Seated on an instrument row whose label the occupant does not DECLARE
   * (spec §7). A second question beside `seatMismatch`, with its own line, so a
   * reader can tell a stale Tipo from a missing declaration. Custom rows
   * outside the vocabulary never warn: nobody can declare them, and a warning
   * naming a remedy the member form cannot perform is the ADR-0029 defect class.
   */
  const instrumentUndeclared = (id: string, row: GridRow) => {
    if (row.category !== "instrumento" || !DEFAULT_INSTRUMENT_SEATS.includes(row.label)) return false;
    const found = membersById.get(id);
    return !!found && !occupantDeclaresInstrument(found, row.label);
  };

  // D12: `inGridDrafts` — the whole grid's current occupancy, converted to the
  // shape `rankCandidates` consumes, so "assigned earlier in THIS grid" can be
  // read as load. Recomputed once per render, reused for every cell.
  const inGridRoles = useMemo(
    () => cellsToParticipantRoles(cells, columns, members),
    [cells, columns, members],
  );
  const unionRoles = useMemo(() => [...savedWindow, ...inGridRoles], [savedWindow, inGridRoles]);

  const columnById = useMemo(() => new Map(columns.map((c) => [c.columnId, c])), [columns]);
  // What is DRAWN. Everything that judges a seat keeps reading `columns` (see `onlyColumnId`).
  const shownColumns = useMemo(() => {
    if (!onlyColumnId) return columns;
    const only = columns.filter((c) => c.columnId === onlyColumnId);
    return only.length > 0 ? only : columns;
  }, [columns, onlyColumnId]);
  const singleColumn = shownColumns.length === 1 && shownColumns !== columns;

  const cellsByKey = useMemo(() => {
    const map = new Map<string, GridCell>();
    for (const c of cells) map.set(cellKey(c.columnId, c.rowId), c);
    return map;
  }, [cells]);

  // The render-time gate (§6.3): an instrument entry whose cell now has an
  // occupant (a human filled it after Auto) drops out of both the count and
  // the per-cell marker. Voice and special entries are per SLOT and pass
  // through untouched — computed once here so both readers agree by
  // construction rather than by two call sites staying in sync. An instrument rule may
  // ask for two people on a row, so the gate is told how many it takes (ADR-0103).
  const visibleUnfilled = useMemo(() => {
    const columnById = new Map(columns.map((c) => [c.columnId, c]));
    return renderableUnfilled(unfilled, cells, (columnId, rowId) => instrumentSeatsFor(config, columnById.get(columnId), rowId));
  }, [unfilled, cells, columns, config]);

  const unfilledReasonByKey = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of unfilled) if (u.reason && !m.has(cellKey(u.columnId, u.rowId))) m.set(cellKey(u.columnId, u.rowId), u.reason);
    return m;
  }, [unfilled]);

  const unfilledByKey = useMemo(() => {
    const set = new Set<string>();
    for (const u of visibleUnfilled) set.add(cellKey(u.columnId, u.rowId));
    return set;
  }, [visibleUnfilled]);

  /** Whether Auto will run the LOCAL filler at all (E5) — see the confirm copy. */
  const hasSpecialColumn = useMemo(
    () => columns.some((c) => c.type === "special_role"),
    [columns],
  );

  // Finding 4: `categoryDuplicatesForDate` scans every cell. Called once per
  // (row, column) pair — as it was via an inline prop callback — that's
  // ~rows×columns full scans per render. Computed once per distinct date
  // that actually holds a cell, keyed for O(1) lookup per (row, column) pair.
  const emptyDuplicates = useMemo(() => new Map<string, string[]>(), []);
  const duplicatesByColumnId = useMemo(() => {
    const map = new Map<string, Map<string, string[]>>();
    const columnIds = new Set(cells.map((c) => c.columnId));
    const singsAndPlays = new Set(members.filter((m) => m.singsAndPlays === true).map((m) => m._id));
    for (const columnId of columnIds) {
      map.set(columnId, categoryDuplicatesForColumn(cells, rows, columnId, singsAndPlays));
    }
    return map;
  }, [cells, rows, members]);

  /**
   * E13 — the rules re-checked against everyone ALREADY SEATED, every render,
   * per column. Not "after Auto": a re-check wired to the Auto handler would
   * miss a rule edited after the month was seated, and would miss a config that
   * changed while the grid was open. Computed from `cells` + `config`, so it is
   * a function of what is on screen and cannot fall out of date.
   *
   * `evaluate` alone cannot answer this — it exempts a cell's own occupants so
   * a violating pair can be un-seated (E6's trap). `ruleViolationsForColumn`
   * re-asks with the occupant's own seat removed.
   */
  const emptyViolations = useMemo(() => new Map<string, SeatedViolation>(), []);
  const violationsByColumnId = useMemo(() => {
    const map = new Map<string, Map<string, SeatedViolation>>();
    if (!config) return map;
    // P10's record, read straight off the cells — the only reader there is.
    // Keyed BY DATE as well as by `violationKey`: an override is a decision
    // about one seating on one day, and a map shared across the month would let
    // overriding Gali on the 12th silently sanction her on the 19th too. The
    // VALUE is the rule that was waived, so it cannot sanction a rule added or
    // edited since either — see `ruleViolationsForColumn`.
    const overriddenByColumnId = new Map<string, Map<string, string>>();
    for (const c of cells) {
      for (const id of c.overrides ?? []) {
        const reason = c.overrideReasons?.[id];
        if (reason === undefined) continue;
        const map = overriddenByColumnId.get(c.columnId) ?? new Map<string, string>();
        map.set(violationKey(c.rowId, id), reason);
        overriddenByColumnId.set(c.columnId, map);
      }
    }
    for (const column of columns) {
      const columnSundayDates = sundayDatesForColumn?.(column) ?? sundayDates;
      const found = ruleViolationsForColumn({
        column,
        rows,
        assigned: assignedForColumn(cells, rows, column.columnId),
        members,
        sundayDates: columnSundayDates,
        config,
        overridden: overriddenByColumnId.get(column.columnId),
      });
      if (found.size > 0) map.set(column.columnId, found);
    }
    return map;
  }, [cells, rows, columns, members, sundayDates, sundayDatesForColumn, config]);

  /** The picker's context for one cell — the grid's own inputs, for `pickJudge` (the one assembly). */
  function pickContext(row: GridRow, column: GridColumn) {
    return {
      cells,
      rows,
      column,
      row,
      members,
      windowRoles: unionRoles,
      recentRoles: savedWindow,
      sundayDates: sundayDatesForColumn?.(column) ?? sundayDates,
      config,
    };
  }

  function rankFor(row: GridRow, columnId: string): RankedCandidate[] {
    const column = columnById.get(columnId);
    if (!column) return [];
    return pickCandidates(pickContext(row, column));
  }

  /**
   * The refusal message survives until an edit could plausibly resolve it.
   * `activeRemoveError` already hides it once the row empties, but the state
   * itself lingered — so emptying the row and then re-seating someone made the
   * message reappear without the user touching Eliminar again.
   */
  function clearRemoveError() {
    if (removeError) setRemoveError(null);
  }

  /**
   * The same hazard `activeRemoveError` guards, for the drag's line: a refusal
   * like "Ya asignado en Lead" is true of one grid, and an edit through the
   * picker can make it false while it is still on screen. The drag's own events
   * already clear it (a new drag start, a hover that would be accepted), so this
   * only has to cover the paths that change `cells` some other way.
   */
  function clearDragNotice() {
    if (dragNotice) setDragNotice(null);
  }

  /**
   * Remove an occupant the picker cannot otherwise reach.
   *
   * Deliberately NOT a `toggleCandidate` variant: this only ever removes. A
   * toggle would offer to seat someone back into a seat their Tipo forbids,
   * which is the state this exists to get out of.
   */
  function removeStrandedOccupant(row: GridRow, columnId: string, memberId: string) {
    if (mutationLocked) return;
    clearRemoveError();
    clearDragNotice();
    const current =
      cellsByKey.get(cellKey(columnId, row.id))?.occupants.map((o) => o.memberId) ?? [];
    if (!current.includes(memberId)) return;
    onCellsChange(withUpdatedCell(cells, row.id, columnId, current.filter((id) => id !== memberId)));
  }

  /**
   * The manual pick, and both of its refusals.
   *
   * TWO predicates, read separately and never merged into one: `blockedReason`
   * is D6's same-category double, `ruleBlockedReason` is E6's hard solver rule.
   * They carry different copy and only one of them is overridable, so the
   * picker has to keep them apart.
   *
   * **`eligible` is deliberately NOT read here.** It is the FILLER's composite
   * (`candidateRanking.ts`) and folds in `available`, which for a human is a
   * documented `+10` sort penalty and never a block (fact 19). Reading it would
   * turn "marked this date unavailable" into a hard refusal on a shipped
   * surface — a change nobody asked for, dressed as rule enforcement.
   *
   * On REMOVING, neither predicate applies: a rule refuses adding, never
   * un-seating, or a violating pair the solver produced could not be undone.
   *
   * **Both refusals below are backstops, not the enforcement.** `CandidateRow`
   * blocks its own `onClick`/`onKeyDown`, so neither line is reachable through
   * the UI — verified by mutation: deleting BOTH of them together fails no
   * test, while neutering `CandidateRow`'s `blocked` fails six. They are kept
   * because this function is the single write path into a cell and the cost is
   * two lines; the line that must never be weakened is `CandidateRow`'s
   * `blocked`, which is also what renders `aria-disabled` and the red state.
   */
  function toggleCandidate(row: GridRow, columnId: string, memberId: string, candidates: RankedCandidate[]) {
    if (mutationLocked) return;
    clearRemoveError();
    clearDragNotice();
    const current =
      cellsByKey.get(cellKey(columnId, row.id))?.occupants.map((o) => o.memberId) ?? [];
    const column = columnById.get(columnId);
    if (!column) return;
    const verdict = judgePick(pickContext(row, column), memberId, candidates);
    if (verdict.kind === "seated") {
      onCellsChange(withUpdatedCell(cells, row.id, columnId, current.filter((id) => id !== memberId)));
      return;
    }
    // A same-category double (D6) and a hard rule (E6, see `overrideCandidate`) refuse; so does a
    // member the list does not carry (C3), which the picker never renders.
    if (verdict.kind !== "clean") return;
    onCellsChange(withUpdatedCell(cells, row.id, columnId, [...current, memberId]));
  }

  /**
   * P10 — seat a RULE-blocked member anyway, deliberately, and record it.
   *
   * A SECOND, separate interaction: the candidate row itself stays inert while
   * blocked (`CandidateRow` guards `onClick` and `onKeyDown` on `!blocked`), so
   * this cannot be reached by the mis-click that would otherwise seat exactly
   * the pair the admin wrote a rule to keep apart.
   *
   * Only ever a RULE block. D6's same-category double is not overridable — that
   * refusal is a shipped invariant on two surfaces, and a person in two voice
   * seats of one service is a data error, not a judgement call.
   *
   * The waived rule is recorded WITH the seating, from the same
   * `ruleBlockedReason` the admin just read on the row — an override sanctions
   * that rule and no other (see `ruleViolationsForColumn`).
   *
   * **The auto-filler has no path here.** `fillColumn` neither calls this nor
   * reads `overrides`; a person may make a deliberate exception, the automation
   * may not. That asymmetry is the requirement, not an implementation detail.
   */
  function overrideCandidate(row: GridRow, columnId: string, memberId: string, candidates: RankedCandidate[]) {
    if (mutationLocked) return;
    clearRemoveError();
    clearDragNotice();
    const column = columnById.get(columnId);
    if (!column) return;
    // Only a C4 verdict is overridable. A BACKSTOP, not the enforcement: `CandidateRow`
    // renders the button only for a rule-blocked candidate without a same-category
    // double (`overridable`, pinned by "offers NO override for a same-category
    // double"), and `judgePick` answers C2 before C4 and `seated` before either — the
    // self-exemption already clears a seated member's rule block. Kept because this is
    // a write path into a cell.
    const verdict = judgePick(pickContext(row, column), memberId, candidates);
    if (verdict.kind !== "prompt") return;
    const current =
      cellsByKey.get(cellKey(columnId, row.id))?.occupants.map((o) => o.memberId) ?? [];
    onCellsChange(withUpdatedCell(cells, row.id, columnId, [...current, memberId], verdict.addOverride));
  }

  // ── The drag, gated ────────────────────────────────────────────────────────

  /**
   * ONE gate instance for the lifetime of this component, so its verdict cache
   * survives the `dragover` storm. It drops the whole cache the moment any input
   * identity changes (`cells` above all), so no verdict can outlive the grid it
   * was computed from.
   */
  const gate = useMemo(() => createMoveGate(), []);

  /**
   * The gate call, assembled in ONE place. `mode` selects the discriminated
   * union member: create mode carries P3's `canReceive`, stored mode is typed to
   * forbid it, and this is the only spot where the choice is made.
   */
  function judgeMove(source: MoveOccupantSource, target: MoveOccupantEndpoint): MoveGateVerdict {
    const shared = {
      cells,
      rows,
      columns,
      members,
      source,
      target,
      mutationLocked,
      sundayDates,
      sundayDatesForColumn,
      config,
    };
    const input: MoveGateInput =
      mode === "create" ? { ...shared, mode: "create", canReceive } : { ...shared, mode: "stored" };
    return gate(input);
  }

  function clearDrag() {
    setDragSource(null);
    setDropTargetKey(null);
  }

  /**
   * Guards against a STALE `dragSource` outliving the drag that set it.
   *
   * The chip that started the drag carries `onDragEnd={drag.onOccupantDragEnd}`
   * (`clearDrag`), which is how a drag normally ends. But if that chip UNMOUNTS
   * mid-drag — Auto finishing, a re-render dropping the occupant, a picker edit
   * from another tab of the same session — React never fires `dragend` on a node
   * that is no longer there, and `dragSource` survives with nothing left to clear
   * it. The hazard is not a second internal drag: any later native drop anywhere
   * on the page, including an OS-level drag from Finder that never touched this
   * grid's `onDragStart` at all, then lands on `handleCellDrop` with a `source`
   * from a gesture that ended, gated as if it were live — the exact "person
   * vanishes from the month" shape this whole feature exists to prevent.
   *
   * `dragend` and `drop` both bubble to `window` for any native drag that
   * actually completes on THIS page, independently of which node started or
   * ended it, so a window-level listener catches what the chip's own handler
   * cannot. Registered only while a drag is in flight, and removed the moment
   * `dragSource` clears by any other path — `clearDrag` is idempotent, so a
   * legitimate in-grid drop that already cleared it costs nothing extra here.
   */
  useEffect(() => {
    if (!dragSource) return;
    const onExternalDragEnd = () => clearDrag();
    window.addEventListener("dragend", onExternalDragEnd);
    window.addEventListener("drop", onExternalDragEnd);
    return () => {
      window.removeEventListener("dragend", onExternalDragEnd);
      window.removeEventListener("drop", onExternalDragEnd);
    };
  }, [dragSource]);

  /**
   * P1 and P2 for the SOURCE, answered at drag start rather than per render.
   *
   * `canTouchColumn` runs `serializeStoredColumn` over the whole column, so
   * asking it for every chip on every render would be rows×columns serializer
   * passes for a drag that may never happen. Asking once, when a drag actually
   * starts, is the same answer for a fraction of the cost.
   *
   * A refused source is refused SILENTLY — `preventDefault` and nothing else.
   * Both causes already say so on screen: `mutationLocked` renders every cell
   * `cursor-not-allowed opacity-60`, and a stored column the serializer rejects
   * is `readOnly`, which prints "Solo lectura: revisa la integridad del
   * servicio." in its own header. A notice here would restate one of the gate's
   * own strings from a second copy.
   */
  function handleOccupantDragStart(event: ReactDragEvent, source: MoveOccupantSource) {
    const sourceColumn = columnById.get(source.columnId);
    if (mutationLocked || !sourceColumn || !canTouchColumn({ mode, column: sourceColumn, rows, cells })) {
      event.preventDefault();
      return;
    }
    // Guarded because jsdom has no `DataTransfer`, and because the payload is
    // not what carries the drag — `dragSource` is. Setting it anyway is what
    // makes the native drag image and cursor behave on a real desktop.
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", source.memberId);
    }
    setDragNotice(null);
    // One gesture at a time: a drag started while a pick is armed replaces it,
    // rather than leaving two sources marked and the admin guessing which the
    // next cell will move.
    setPickedMove(null);
    setDragSource(source);
  }

  // ── The same move, picked and placed (T5) ──────────────────────────────────

  /** A seat and a date in the grid's own words — "BGV — 6 sep". */
  function endpointLabel(endpoint: MoveOccupantEndpoint): string {
    const row = rows.find((r) => r.id === endpoint.rowId);
    const column = columnById.get(endpoint.columnId);
    if (!row || !column) return "";
    return `${row.label} — ${shortDate(column.date)}`;
  }

  /**
   * DD11/DD12 — mark an occupant as the SOURCE of a move, or un-mark them.
   *
   * Writes nothing and judges nothing: a source has no eligibility question
   * (that is a question about the target, and `moveGate` owns it), so this is
   * reachable from a chip AND from a seated member's picker row even when that
   * row is refused as a *candidate* — see `CandidateRow`'s anchor.
   *
   * At most ONE source is ever armed. Marking somebody else REPLACES the mark
   * rather than queueing a second one — two armed sources and one target cell
   * would be a coin toss over who moves — and a drag started mid-pick does the
   * same. The banner names whoever currently holds it.
   */
  function togglePickedMove(source: MoveOccupantSource) {
    // A BACKSTOP, and no test can kill this line alone: both anchors already
    // refuse while locked (the chip on `pick.enabled`, the picker row on
    // `disabled`), which is also what renders them inert. Kept because this is
    // the single entry point for arming a move and the cost is one line.
    if (mutationLocked) return;
    clearRemoveError();
    clearDragNotice();
    setPickedMove((prev) =>
      prev &&
      prev.source.memberId === source.memberId &&
      prev.source.rowId === source.rowId &&
      prev.source.columnId === source.columnId
        ? null
        : {
            source,
            memberName: memberName(source.memberId),
            fromLabel: endpointLabel(source),
          },
    );
  }

  /**
   * The place — the pick path's drop, and the same three outcomes.
   *
   * It runs `judgeMove` before anything is written, exactly as `handleCellDrop`
   * does, and hands a C4 to the same `pendingMove` prompt. A refusal about THIS
   * target leaves the pick armed so the next cell can be tried; a refusal about
   * the SOURCE (it is gone from the grid — Auto finished, another window edited)
   * disarms it, because there is no target that would make it true again.
   */
  function placePickedMove(target: MoveOccupantEndpoint) {
    const picked = pickedMove;
    if (!picked) return;
    const verdict = judgeMove(picked.source, target);
    if (verdict.kind === "not-permitted" || verdict.kind === "refused") {
      setDragNotice({ tone: "refusal", message: verdict.reason });
      if (verdict.kind === "not-permitted" ? verdict.code === "unresolved" : verdict.code === "unknown-member") {
        setPickedMove(null);
      }
      return;
    }
    setPickedMove(null);
    if (verdict.kind === "prompt") {
      setDragNotice(null);
      setPendingMove({ source: picked.source, target, reason: verdict.reason, memberName: picked.memberName });
      return;
    }
    applyMove(picked.source, target);
  }

  /**
   * The hovered cell, judged lazily.
   *
   * **`preventDefault` is the whole drop-zone contract in HTML5 drag**: without
   * it the browser refuses the drop and paints the "no-drop" cursor. So a cell
   * that fails P1–P3 or C1–C3 is left alone here and is genuinely not droppable
   * — the refusal is not merely reported after the fact.
   *
   * `dragover` fires continuously, so this only writes state when the answer
   * actually changes; between those writes nothing re-renders, so the gate's
   * cache keeps every repeat call free.
   */
  function handleCellDragOver(event: ReactDragEvent, target: MoveOccupantEndpoint) {
    if (!dragSource) return;
    const verdict = judgeMove(dragSource, target);
    if (verdict.kind === "not-permitted" || verdict.kind === "refused") {
      if (dropTargetKey !== null) setDropTargetKey(null);
      // C1/C2/C3 (and the preconditions) surface inline, in the gate's own
      // wording — the picker's wording, since the gate takes it from
      // `rankCandidates`. None of them offers a force (DD2).
      if (dragNotice?.message !== verdict.reason) {
        setDragNotice({ tone: "refusal", message: verdict.reason });
      }
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    const key = cellKey(target.columnId, target.rowId);
    if (dropTargetKey !== key) setDropTargetKey(key);
    if (dragNotice) setDragNotice(null);
  }

  function handleCellDragLeave(target: MoveOccupantEndpoint) {
    if (dropTargetKey === cellKey(target.columnId, target.rowId)) setDropTargetKey(null);
  }

  /**
   * The drop. The gate runs BEFORE anything is written, every time — a refused
   * or not-permitted drop changes no state at all, which is what keeps
   * `handleCellsChange` from marking the column touched (acceptance 8).
   *
   * Re-judged here rather than trusting `handleCellDragOver`'s verdict: the two
   * are cheap (same cache) and the drop is the one that writes.
   */
  function handleCellDrop(event: ReactDragEvent, target: MoveOccupantEndpoint) {
    event.preventDefault();
    const source = dragSource;
    clearDrag();
    if (!source) return;
    const verdict = judgeMove(source, target);
    if (verdict.kind === "not-permitted" || verdict.kind === "refused") {
      setDragNotice({ tone: "refusal", message: verdict.reason });
      return;
    }
    if (verdict.kind === "prompt") {
      setDragNotice(null);
      setPendingMove({ source, target, reason: verdict.reason, memberName: memberName(source.memberId) });
      return;
    }
    applyMove(source, target);
  }

  /**
   * DD1 — the move, in ONE `onCellsChange`, through T2's primitive. A forced C4
   * carries the gate's own `addOverride` in that same call, so the waiver is
   * written with the seating rather than after it.
   */
  function applyMove(
    source: MoveOccupantSource,
    target: MoveOccupantEndpoint,
    addOverride?: { memberId: string; reason: string },
  ) {
    clearRemoveError();
    onCellsChange(moveOccupant(cells, source, target, addOverride));
    setDragNotice(unavailabilityNoticeFor(source.memberId, target));
  }

  /**
   * Acceptance 11 — unavailability is NOT a gate, and it is not a fifth
   * constraint (see `moveGate`'s closing comment): the move has already been
   * applied by the time this runs. It is a SIGNAL, and the drag must not be a
   * weaker signal than the picker, which renders "No disp." on the same fact.
   *
   * Read through `rankFor` — the picker's own call — rather than off
   * `member.unavailableDates`. That field is read in exactly one place
   * (`candidateRanking.ts:199`), and a second reader here would be a second
   * definition of "available" that could drift from the badge it is supposed to
   * echo.
   */
  function unavailabilityNoticeFor(memberId: string, target: MoveOccupantEndpoint): DragNotice | null {
    const row = rows.find((r) => r.id === target.rowId);
    const column = columnById.get(target.columnId);
    if (!row || !column) return null;
    const candidate = rankFor(row, target.columnId).find((c) => c.id === memberId);
    if (!candidate || candidate.available) return null;
    return {
      tone: "note",
      message: `${candidate.name} no está disponible el ${shortDate(column.date)} — el movimiento se aplicó de todos modos.`,
    };
  }

  /**
   * C4, forced — and the answer to the prompt's asynchronous hazard.
   *
   * The move is RE-JUDGED against the live `cells` instead of being applied to a
   * snapshot taken when the prompt opened. A snapshot would be worse than stale:
   * `onCellsChange(moveOccupant(snapshot, …))` hands `MonthGenerator` a whole
   * `cells` array built from the grid as it was, silently reverting anything
   * that landed while the dialog was up (Auto finishing, a picker edit in
   * another window of the same session). Re-judging keeps the write on today's
   * array and costs one cached gate call.
   *
   * The override recorded is the RE-JUDGED verdict's, never the one shown when
   * the prompt opened: it is the rule actually in force at the moment of the
   * write, and `withUpdatedCell` scopes an override to the rule it names
   * (`ruleViolationsForColumn`). Recording a rule that no longer applies would
   * sanction nothing and silence nothing.
   *
   * The three other outcomes are all real: the conflict may have been resolved
   * (`clean` — move, with no waiver to record), or the target may have become
   * unreachable (`refused`/`not-permitted` — say so, write nothing).
   */
  function forcePendingMove() {
    const pending = pendingMove;
    setPendingMove(null);
    if (!pending) return;
    const verdict = judgeMove(pending.source, pending.target);
    if (verdict.kind === "prompt") {
      applyMove(pending.source, pending.target, verdict.addOverride);
      return;
    }
    if (verdict.kind === "clean") {
      applyMove(pending.source, pending.target);
      return;
    }
    setDragNotice({ tone: "refusal", message: verdict.reason });
  }

  /**
   * Desist. It writes NOTHING — no `onCellsChange`, no partial move, no touched
   * column — so `cells` is byte-identical to what it was before the drop
   * (acceptance 5).
   */
  function desistPendingMove() {
    setPendingMove(null);
  }

  const cellPick: CellPickHandlers = {
    source: pickedMove?.source ?? null,
    memberName: pickedMove?.memberName ?? null,
    enabled: !mutationLocked,
    onPickOccupant: togglePickedMove,
    onPlace: placePickedMove,
  };

  const cellDrag: CellDragHandlers = {
    enabled: !mutationLocked,
    source: dragSource,
    activeDropKey: dropTargetKey,
    onOccupantDragStart: handleOccupantDragStart,
    onOccupantDragEnd: clearDrag,
    onCellDragOver: handleCellDragOver,
    onCellDragLeave: handleCellDragLeave,
    onCellDrop: handleCellDrop,
  };

  /**
   * Opens the picker and freezes the candidate ORDER as of right now.
   *
   * With the picker a PERSISTENT right column rather than an in-place popover,
   * this is also "switch the picker to another cell": the panel does not close
   * and reopen, its contents are replaced and `openOrder` is re-captured for
   * the new cell. Clicking the cell that is already open is deliberately NOT a
   * toggle — the panel is a fixed region of the layout, and a stray second
   * click on the cell you are working in must not empty it.
   */
  function openPicker(row: GridRow, columnId: string) {
    setOpenOrder(rankFor(row, columnId).map((c) => c.id));
    setOpenCell({ rowId: row.id, columnId });
    setSheetSeat({ rowId: row.id, columnId });
    setPickerSearch({ key: "", text: "" });
    sheetOpenerRef.current = document.querySelector<HTMLElement>(
      `[data-row-id="${row.id}"][data-column-id="${columnId}"] [data-cell-action]`,
    );
  }

  /**
   * The picker does not cross surfaces. Leaving full screen on a narrow viewport would
   * otherwise mount the sheet already open — a modal popping up on the page the admin just
   * returned to, over the full-screen exit's own focus restore — so both exits (the «Salir»
   * button and Escape) go through here. In the handlers, not an effect on `fullScreen`: a
   * state write inside an effect is a cascading render the compiler lint flags, and the
   * exit is a user action with two call sites. A viewport that narrows UNDER an open column
   * (a rotation mid-pick) keeps the column until the next open — rare, and never modal.
   */
  const leaveFullScreen = useCallback(() => {
    setFullScreen(false);
    if (narrowViewport && openCell) {
      setOpenCell(null);
      setOpenOrder(null);
    }
  }, [narrowViewport, openCell]);

  /**
   * Closes the picker and hands focus BACK to the cell that opened it.
   *
   * The popover this replaces sat next to the button that summoned it, so
   * dismissing it left focus somewhere sensible on its own. A column on the far
   * side of the grid does not: without this, closing drops focus onto `<body>`
   * and a keyboard user restarts at the top of the page.
   *
   * The cell is found by its own data attributes rather than a stored element
   * reference — the reference would go stale across the re-render that a seat
   * change or a full-screen toggle causes, and the attributes are the same pair
   * that identifies the cell everywhere else in this file. Quoted attribute
   * values need no escaping for the ids in play (`instrumento:Bass`).
   */
  const closePicker = useCallback(() => {
    const target = openCell;
    setOpenCell(null);
    setOpenOrder(null);
    if (!target) return;
    const cell = document.querySelector<HTMLElement>(
      `[data-row-id="${target.rowId}"][data-column-id="${target.columnId}"]`,
    );
    // The cell's ACTION, not the cell box. The box used to be `role="button"`
    // and answered Enter itself; it is a `role="group"` now (T5 — it holds
    // focusable chips), so focusing it would land a keyboard user on something
    // inert and cost them the "close, look, reopen" loop. The button inside is
    // where that Enter went. Falls back to the box if there is no enabled action
    // — a locked grid — so focus never drops to `<body>`.
    (cell?.querySelector<HTMLElement>("[data-cell-action]:not([disabled])") ?? cell)?.focus();
  }, [openCell]);

  const openKey = openCell ? `${openCell.rowId}|${openCell.columnId}` : null;

  /**
   * Focus follows the picker, on open AND on every switch to another cell.
   *
   * Keyed on the cell, not on "the picker appeared": switching from Lead to BGV
   * keeps the same panel mounted, so nothing else would tell a screen-reader
   * user that the list under their cursor is now a different seat's. The panel
   * carries the seat and date in its `aria-label`, which is what lands when
   * focus does.
   */
  useEffect(() => {
    if (openKey) pickerRef.current?.focus();
  }, [openKey]);

  /**
   * Escape, in the CAPTURE phase, and only while there is something for it to
   * dismiss.
   *
   * `MonthGenerator` listens for Escape on `document` too, and its answer is to
   * close the whole generator (behind the discard guard). Both listeners sit on
   * the same node, so bubble-phase registration order would decide the winner —
   * and that order flips whenever either effect re-registers, which both do on
   * ordinary state changes. A capture-phase listener on `document` runs before
   * ANY bubble-phase listener on it, whatever the order they were added in, so
   * this is a priority rule rather than a race.
   *
   * `stopPropagation` is what makes it a priority rule: it keeps the keystroke
   * from reaching the generator's handler at all. It is deliberately scoped —
   * with no picker open and no full screen, this listener does not exist, and
   * Escape closes the generator exactly as it always did.
   *
   * Full screen outranks the picker when both are up: the picker is visible and
   * usable inside full screen, so the first Escape returns the admin to the page
   * they came from and the second closes the picker.
   *
   * **The C4 prompt outranks BOTH, and it is not a priority rule this listener
   * can win by stopping propagation.** `CueDialog` registers its own
   * capture-phase Escape listener on `document`, and two capture listeners on
   * the SAME node both run: `stopPropagation` below stops the event reaching
   * other nodes, not other listeners here — only `stopImmediatePropagation`
   * would do that, and using it would break `CueDialog`'s dismissal instead.
   * So the collision is resolved by yielding: while a prompt is open this
   * listener does nothing at all, and one Escape dismisses the prompt alone
   * rather than also exiting full screen and stranding a pending move.
   *
   * **A pending PICK (T5) is registered here for the same reason and outranks
   * the other two.** It is the most recent and most transient state on the
   * surface, and cancelling it is what Escape means while it is armed — exiting
   * full screen instead would leave a marked source with no visible banner. It
   * also gives this listener a third reason to exist: a pick can be armed from a
   * chip with no picker open and no full screen.
   */
  useEffect(() => {
    if (!openKey && !fullScreen && !pickedMove) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (pendingMove) return;
      // SCOPED to keystrokes that are not already spoken for. A capture-phase
      // listener on `document` sees Escape before the field it was typed into
      // does, so an unconditional one made Escape inside "Nuevo instrumento"
      // close the picker and yank focus across the grid to a cell — a keystroke
      // that means "undo what I am typing", answered by an unrelated dismissal.
      // Text entry and an open `<select>` keep their own Escape (the chart's
      // Voces/Instrumentos select is inside this surface), and because this
      // handler then does nothing at all, Escape in a field behaves exactly the
      // same whether or not the picker happens to be open — which is the point.
      // A checkbox (a column header's "Omitir") has no Escape behaviour of its
      // own and is deliberately NOT exempt.
      if (ownsEscape(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      if (pickedMove) {
        setPickedMove(null);
        return;
      }
      if (fullScreen) {
        leaveFullScreen();
        return;
      }
      closePicker();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [openKey, fullScreen, closePicker, leaveFullScreen, pendingMove, pickedMove]);

  /**
   * What `role="dialog" aria-modal="true"` promises, actually delivered.
   *
   * Declaring the attributes without any of this was the shipped defect:
   * entering full screen unmounted the button that had focus, so focus fell to
   * `<body>` and a keyboard user restarted at the top of the page; `aria-modal`
   * told assistive tech the page behind was hidden while it stayed fully
   * tabbable; and the page kept its own scroll, so a wheel past the overlay's
   * extent moved the page underneath and exiting landed somewhere else.
   *
   * Three things, one effect, because they share a lifetime:
   *  • **focus in, and back out.** Out by ATTRIBUTE, not by a stored element
   *    reference — leaving full screen rebuilds this subtree (see the portal
   *    note at the bottom of this file), so the button that opened it is a
   *    different DOM node by the time focus is restored. Same reason
   *    `closePicker` looks its cell up by `[data-row-id][data-date]`.
   *  • **body scroll lock**, restoring the caller's own inline value rather than
   *    assuming it was empty — `CueDialogProvider` does the identical dance, and
   *    a planner opened from inside a dialog would otherwise have that lock
   *    cleared on the way out.
   *  • **`inert` on every other body child**, which is what makes `aria-modal`
   *    true rather than merely claimed. The overlay is portalled to `body`, so
   *    its siblings ARE the page behind it. Restored exactly: an element that
   *    already carried `inert` (a closed `BottomNav` sheet, a lower `CueDialog`
   *    layer) is left alone rather than un-inerted on the way out.
   */
  useEffect(() => {
    if (!fullScreen) return;
    const overlay = overlayRef.current;
    overlay?.focus();

    const body = document.body;
    const priorOverflow = body.style.overflow;
    body.style.overflow = "hidden";

    const inerted: HTMLElement[] = [];
    for (const child of Array.from(body.children)) {
      if (!(child instanceof HTMLElement)) continue;
      if (overlay && (child === overlay || child.contains(overlay))) continue;
      // `CueDialogProvider`'s portal target is a body child too, and inerting it
      // would make every dialog raised FROM full screen unusable — the C4
      // force/desist prompt above all, which is reachable by a drag inside this
      // overlay. A dialog is a HIGHER layer than the surface that opened it, so
      // it is the one thing here that must stay live; `CueDialog` runs its own
      // focus trap and its own `inert` for the layers below it.
      if (child.hasAttribute("data-cue-dialog-root")) continue;
      // `ToastProvider`'s stack is a body child too, and a layer ABOVE every modal surface
      // (`z-[95]`, over `CueDialog`). A «Borrar» raised from a header menu in full screen, or just
      // before entering it, puts «Deshacer» there — inerted, it would show and never click.
      if (child.hasAttribute("data-toast-root")) continue;
      if (child.hasAttribute("inert")) continue;
      child.setAttribute("inert", "");
      inerted.push(child);
    }

    return () => {
      body.style.overflow = priorOverflow;
      for (const el of inerted) el.removeAttribute("inert");
      document.querySelector<HTMLElement>("[data-planner-fullscreen]")?.focus();
    };
  }, [fullScreen]);

  /**
   * The trap itself. `inert` already stops a pointer or a screen reader reaching
   * the page behind, but it is not honoured for sequential focus in every engine
   * this app ships to (the Capacitor WebView included), and Tab is the one input
   * that would otherwise walk straight out of a surface whose only exit control
   * is inside it.
   */
  const trapTab = useCallback((event: ReactKeyboardEvent) => {
    if (event.key !== "Tab") return;
    const root = overlayRef.current;
    if (!root) return;
    const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
    if (items.length === 0) {
      event.preventDefault();
      root.focus();
      return;
    }
    const active = document.activeElement;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey) {
      if (active === first || active === root || !root.contains(active)) {
        event.preventDefault();
        last.focus();
      }
      return;
    }
    if (active === last || !root.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }, []);

  function handleAutoClick() {
    if (autoState.disabledReason || autoState.pending) return;
    setConfirmingAuto(true);
  }

  function confirmAuto() {
    setConfirmingAuto(false);
    onAuto();
  }

  function removeRow(rowId: string) {
    if (mutationLocked) return;
    const held = cells.filter((c) => c.rowId === rowId && c.occupants.length > 0);
    if (held.length > 0) {
      // A row is the month's, not the service's: in «Editar servicio» it can be held only on a
      // date that is not on screen, so say which one instead of «vacía» an empty-looking row.
      const shownIds = new Set(shownColumns.map((c) => c.columnId));
      const hiddenDates = singleColumn && held.every((c) => !shownIds.has(c.columnId))
        ? [...new Set(held.map((c) => columnById.get(c.columnId)?.date).filter((d): d is string => !!d))].sort()
        : [];
      setRemoveError({
        rowId,
        message: hiddenDates.length > 0
          ? `Ocupada en otro servicio (${hiddenDates.map(shortDate).join(", ")}). Vacíala desde «Ver mes completo».`
          : "Vacía la fila antes de eliminarla.",
      });
      return;
    }
    setRemoveError(null);
    onRowsChange(rows.filter((r) => r.id !== rowId));
  }

  function addInstrumentRow(raw: string): string | null {
    if (mutationLocked) return "Espera a que termine la operación pendiente.";
    const name = normalizeSeatName(raw);
    if (!name) return null;
    if (rows.some((r) => r.category === "instrumento" && r.label.toLowerCase() === name.toLowerCase())) {
      return "Ya existe un puesto de instrumento con ese nombre.";
    }
    const def = instrumentSeatDef(name);
    onRowsChange([...rows, { id: def.id, label: def.label, category: def.category, target: 1 }]);
    return null;
  }

  function addFohRow(raw: string): string | null {
    if (mutationLocked) return "Espera a que termine la operación pendiente.";
    const name = normalizeSeatName(raw);
    if (!name) return null;
    if (rows.some((r) => r.category === "foh" && r.label.toLowerCase() === name.toLowerCase())) {
      return "Ya existe un rol de FOH con ese nombre.";
    }
    const def = fohSeatDef(name);
    onRowsChange([...rows, { id: def.id, label: def.label, category: def.category, target: 1 }]);
    return null;
  }

  /**
   * «Copiar a todo el mes» REPLACES this row in every other applicable column —
   * it does not merge. That is the feature, but it is also exactly the eviction
   * this file's own header records shipping once, on 18 services running two
   * drummers on one Drums seat. Since stored mode it reaches services already
   * saved in Sanity, and the next Guardar PATCHes every column it touched.
   *
   * So it plans first and writes only after the admin confirms, with the
   * eviction named. The column filter is `canTouchColumn`, not the `admission`
   * string test it used to run: the gate's P2 checks `serializeStoredColumn`,
   * which also catches `invalid_special_name`, `invalid_write_label`,
   * `missing_lead|bgv|coro` and `invalid_occupant` — and any touched column that
   * fails poisons Guardar for the whole month.
   */
  function planCopyAcrossColumns(row: GridRow, sourceColumnId: string): PendingCopy | null {
    const sourceColumn = columnById.get(sourceColumnId);
    if (!sourceColumn || !canTouchColumn({ mode, column: sourceColumn, rows, cells })) return null;
    const sourceIds =
      cellsByKey.get(cellKey(sourceColumnId, row.id))?.occupants.map((o) => o.memberId) ?? [];
    const targets: string[] = [];
    const evictions: { columnId: string; label: string; names: string[] }[] = [];
    for (const col of columns) {
      if (col.columnId === sourceColumnId) continue;
      if (!canTouchColumn({ mode, column: col, rows, cells })) continue;
      if (!rowAppliesTo(row, col)) continue;
      const current = cellsByKey.get(cellKey(col.columnId, row.id))?.occupants.map((o) => o.memberId) ?? [];
      targets.push(col.columnId);
      // Only somebody who is there now and would NOT be there after is evicted.
      const lost = current.filter((id) => !sourceIds.includes(id));
      if (lost.length > 0) {
        evictions.push({ columnId: col.columnId, label: shortDate(col.date), names: lost.map(memberName) });
      }
    }
    if (targets.length === 0) return null;
    return { rowId: row.id, rowLabel: row.label, sourceColumnId, sourceIds, targets, evictions };
  }

  function requestCopyAcrossColumns(row: GridRow, sourceColumnId: string) {
    if (mutationLocked) return;
    clearRemoveError();
    clearDragNotice();
    const sourceColumn = columnById.get(sourceColumnId);
    if (!sourceColumn || !canTouchColumn({ mode, column: sourceColumn, rows, cells })) {
      // The source itself cannot be written — saying "nowhere to copy to" would
      // point at the wrong end of the problem.
      setDragNotice({ tone: "refusal", message: "No se puede copiar desde este servicio: no se puede editar." });
      return;
    }
    const plan = planCopyAcrossColumns(row, sourceColumnId);
    if (!plan) {
      setDragNotice({ tone: "note", message: `No hay otro servicio al que copiar ${row.label}.` });
      return;
    }
    setPendingCopy(plan);
  }

  function confirmPendingCopy() {
    if (!pendingCopy) return;
    if (mutationLocked) {
      // A save started while the prompt was open. Every other refusal here says
      // so rather than leaving a dead button.
      setPendingCopy(null);
      setDragNotice({ tone: "refusal", message: "Hay un guardado en curso. No se copió nada." });
      return;
    }
    // Re-planned against live `cells` rather than replayed from the snapshot:
    // the same reason `forcePendingMove` re-judges instead of trusting what it
    // captured when the prompt opened.
    const row = rows.find((r) => r.id === pendingCopy.rowId);
    const fresh = row ? planCopyAcrossColumns(row, pendingCopy.sourceColumnId) : null;
    setPendingCopy(null);
    if (!row || !fresh) {
      setDragNotice({ tone: "refusal", message: "El mes cambió mientras confirmabas. No se copió nada." });
      return;
    }
    let next = cells;
    for (const columnId of fresh.targets) {
      next = withUpdatedCell(next, row.id, columnId, fresh.sourceIds);
    }
    onCellsChange(next);
  }

  const openRow = openCell ? rows.find((r) => r.id === openCell.rowId) ?? null : null;
  // Live data (load, recent, alreadyAssigned, blockedReason, selected all
  // stay current) — only the SEQUENCE is pinned to `openOrder`, captured once
  // by `openPicker` when the cell was opened. Ids `rankFor` returns that
  // aren't in `openOrder` (shouldn't happen — the candidate pool for a given
  // row/date doesn't change while it's open) sort after everything frozen,
  // stably, rather than disappearing.
  const openColumn = openCell ? columnById.get(openCell.columnId) ?? null : null;
  const liveCandidates = openCell && openRow ? rankFor(openRow, openCell.columnId) : [];
  const openCandidates = openOrder
    ? [...liveCandidates].sort((a, b) => {
        const ia = openOrder.indexOf(a.id);
        const ib = openOrder.indexOf(b.id);
        if (ia === -1 && ib === -1) return 0;
        if (ia === -1) return 1;
        if (ib === -1) return -1;
        return ia - ib;
      })
    : liveCandidates;

  /**
   * Occupants of the open cell that the candidate list does not contain.
   *
   * `rankCandidates` filters on «Tipo», so someone seated before their Tipo
   * changed has no row here. The other exits do not close the gap: the drag gate
   * judges the TARGET seat, so a mismatched member can be relocated but never
   * removed, and one with no Tipo at all has no legal target; row removal
   * refuses a non-empty row. These get a removal-only row, so the warning on the
   * cell names something the admin can actually do.
   *
   * Absence from the candidate list has TWO causes — a Tipo that no longer fits,
   * and an id that resolves to no member at all (the members read is scoped by
   * ministry for a non-super-admin). Both are stranded and both need the exit;
   * the row says which, because sending someone to edit a Tipo that does not
   * exist is its own dead end.
   */
  const strandedOccupants = openCell && openRow
    ? (cellsByKey.get(cellKey(openCell.columnId, openRow.id))?.occupants ?? [])
        .map((o) => o.memberId)
        .filter((id) => !openCandidates.some((c) => c.id === id))
    : [];

  // ── The three tracks, and the one number that differs between the modes ────
  //
  // The date track's floor is what decides "scroll" vs "squeeze". In the page
  // it stays at 150px: a column narrower than that wraps a two-word name onto
  // three lines, and the type on this surface was deliberately made BIGGER, not
  // smaller. In full screen the whole point is that the month fits, so the floor
  // goes to 0 and N columns divide whatever the viewport has. Threaded down to
  // the header and the cells as well, because each of those carries its own
  // `min-w-[150px]` — leaving those behind would make the fitted template a lie
  // and reintroduce the horizontal scroll full screen exists to remove.
  // One service alone gets a bounded column: stretched across the page, a seat chip is a
  // 900px-wide bar whose name sits a long way from its row label.
  const dateTrack = fullScreen ? "minmax(0, 1fr)" : singleColumn ? "minmax(150px, 26rem)" : "minmax(150px, 1fr)";
  // One service alone also narrows the label column (a phone is where «Editar servicio» is
  // mostly used): a 96px floor with a 9rem cap, the label wrapping past it, so the row's name
  // and its chips share a 390px screen instead of the label taking half of it.
  const labelTrack = fullScreen ? "minmax(140px, max-content)" : singleColumn ? "minmax(96px, 9rem)" : "minmax(176px, max-content)";
  const cellMinW = fullScreen ? "min-w-0" : "min-w-[150px]";
  const labelMinW = fullScreen ? "min-w-[140px]" : singleColumn ? "min-w-[96px]" : "min-w-[176px]";
  // The row-label column is `sticky` inside the horizontal scroller, so the seat
  // being read stays on screen while the month scrolls under it — losing track
  // of which row you are in is the failure mode a narrower grid actually has.
  // Sticky needs an OPAQUE background or the chips scroll through it; `#010b17`
  // is `--brand-blackout`, the same value `ParticipationSidebar` paints itself.
  const stickyLabel = "sticky left-0 z-10 bg-surface-base";

  const gridBlock = (
    // In the page the scroller wears the sticky column's own opaque background (and a rounded edge),
    // so the label column reads as part of one panel. Over the page's gradient alone, that column was
    // a dark slab with no frame around it. Full screen already sits on an opaque surface.
    <div
      data-planner-scroller=""
      className={fullScreen ? undefined : `overflow-x-auto border-y border-ink/[0.10] bg-surface-base${singleColumn ? " w-fit max-w-full" : ""}`}
    >
      <div
        className="grid"
        style={{ gridTemplateColumns: `${labelTrack} repeat(${shownColumns.length}, ${dateTrack})` }}
      >
        {monthBands && !singleColumn && (
          <>
            <div className={`${labelMinW} ${stickyLabel}`} />
            {monthBands.map((band, i) => band.columnIds.length > 0 && (
              <div
                key={band.month}
                data-month-band={band.month}
                style={{ gridColumn: `span ${band.columnIds.length}` }}
                className={`px-1 pb-1 pt-2 font-body text-sm font-semibold text-ink-muted ${i > 0 ? "border-l-2 border-accent/40" : ""}`}
              >
                {band.label}
              </div>
            ))}
          </>
        )}
        <div className={`${labelMinW} ${stickyLabel}`} />
        {shownColumns.map((column) => (
          <ColumnHeader
            guardado={mode === "create" && "admission" in column}
            key={column.columnId}
            column={column}
            preflight={preflightFor(column)}
            createBlock={createBlockFor(column)}
            skipped={skipped.has(column.columnId)}
            onToggleSkip={() => onToggleSkip(column.columnId)}
            stored={mode === "stored"}
            readOnly={mode === "stored" && "admission" in column && column.admission === "readOnly"}
            onStoredHeaderChange={onStoredHeaderChange}
            storedDateBlockedReason={storedDateBlockedReason}
            mutationLocked={mutationLocked}
            minWClass={cellMinW}
            clear={clear}
            fairness={fairness}
          />
        ))}

        {rows.map((row) => (
          <RowGroup
            key={row.id}
            row={row}
            columns={shownColumns}
            cellsByKey={cellsByKey}
            unfilledByKey={unfilledByKey}
            unfilledReasonByKey={unfilledReasonByKey}
            duplicatesByColumnId={(columnId) =>
              duplicatesByColumnId.get(columnId) ?? emptyDuplicates
            }
            violationsByColumnId={(columnId) =>
              violationsByColumnId.get(columnId) ?? emptyViolations
            }
            pinConflicts={pinConflicts}
            highlightMemberId={highlightMemberId}
            memberName={memberName}
            seatMismatch={seatMismatch}
            instrumentUndeclared={instrumentUndeclared}
            onOpen={(columnId) => {
              if (mutationLocked) return;
              const column = columnById.get(columnId);
              // C6 ST-3: in create mode a stored column («Guardado», v3) is never edited.
              if (column && "admission" in column && (mode === "create" || column.admission === "readOnly")) return;
              openPicker(row, columnId);
            }}
            onRemove={row.category !== "voz" ? () => removeRow(row.id) : undefined}
            manualTag={mode === "create"}
            mutationLocked={mutationLocked}
            removeError={activeRemoveError?.rowId === row.id ? activeRemoveError.message : null}
            // «Copiar a todo el mes» writes columns «Editar servicio» does not draw: a month tool.
            onCopy={
              row.category !== "voz" && !singleColumn
                ? (columnId) => requestCopyAcrossColumns(row, columnId)
                : undefined
            }
            activeColumnId={openCell?.rowId === row.id ? openCell.columnId : null}
            drag={cellDrag}
            pick={cellPick}
            minWClass={cellMinW}
            labelMinWClass={labelMinW}
            stickyLabelClass={stickyLabel}
          />
        ))}
      </div>
    </div>
  );

  // ── The centre column ──────────────────────────────────────────────────────
  // `min-w-0` is load-bearing on a flex child: without it the grid's intrinsic
  // width (every column at its floor) sets the flex basis and pushes the picker
  // off the screen instead of scrolling inside its own box.
  const centre = (
    <div className="min-w-0 flex-1 space-y-4 xl:order-2">
      {/* C1 §6.6: once per grid, never per column; above the grid, so it never moves a cell mid-drag. */}
      {fairness && <FairnessEngineNote engine={engine} />}
      {gridBlock}
      {/*
        The drag's only words: a refusal the gate produced (C1/C2/C3, or a
        precondition), or acceptance 11's non-blocking unavailability note after
        a move that DID land.

        BELOW the grid on purpose. A message above it would move every cell down
        the moment it appeared — mid-drag — and the browser answers a cell moving
        out from under the cursor with `dragleave`/`dragenter`, so the surface
        would fight the interaction it is describing. Rendered in `centre` rather
        than beside the Auto controls so it exists in full screen too, where
        those controls are gone.

        ONE wrapper for both lines, so an idle grid pays a single `space-y-4`
        gap for two permanently-mounted regions rather than two.
      */}
      <div className="space-y-2">
        {/*
          T5's pending pick, said out loud: WHO is marked and WHERE from, since
          the source cell may be scrolled off screen by the time the admin
          picks a target. Beside it, the way out that is not a
          key — full screen has no Escape on a phone, and DD8 routes the whole iOS
          wrap through this path.
        */}
        <div className="flex flex-wrap items-center gap-2">
          <p
            role="status"
            aria-live="polite"
            data-pick-banner
            data-pick-active={pickedMove ? "true" : undefined}
            className="font-body text-xs text-accent"
          >
            {/*
              The second sentence tracks what is actually possible. A pick can
              only be ARMED while unlocked, but a save can start under one — and
              "Elige la casilla de destino" would then be instructing the admin
              to do the one thing every cell is refusing. Escape still cancels
              either way, so that half of the sentence stands.
            */}
            {pickedMove
              ? `Marcado para mover: ${pickedMove.memberName} — desde ${pickedMove.fromLabel}. ${
                  mutationLocked
                    ? "Espera a que termine la operación pendiente, o pulsa Esc para cancelar."
                    : "Elige la casilla de destino, o pulsa Esc para cancelar."
                }`
              : ""}
          </p>
          {pickedMove && (
            <Button variant="secondary" size="lg"
              onClick={() => setPickedMove(null)}
            >
              Cancelar el movimiento
            </Button>
          )}
        </div>
        {/*
          MOUNTED WHETHER OR NOT IT HAS ANYTHING TO SAY. A `role="status"` region
          that appears with its text is announced unreliably — several screen
          readers only watch regions that existed when the update landed — so the
          region is permanent and only its content changes. The tone attribute
          still appears only with a message, so `[data-drag-notice="…"]` remains
          the honest "is there a notice" query.
        */}
        <p
          role="status"
          aria-live="polite"
          data-drag-notice={dragNotice?.tone}
          className={`font-body text-xs ${dragNotice?.tone === "refusal" ? "text-negative-fg" : "text-warning-strong"}`}
        >
          {dragNotice?.message ?? ""}
        </p>
      </div>
      {/* Behind one «+ Agregar fila»: two always-open text fields under every month read as a
          form to fill in, for a row added a few times a year. */}
      {!fullScreen && (
        <div className="space-y-2">
          <Button
            data-add-row-toggle=""
            variant="ghost"
            size="sm"
            aria-expanded={addRowOpen}
            aria-controls={addRowRegionId}
            onClick={() => setAddRowOpen((open) => !open)}
          >
            + Agregar fila
          </Button>
          <Collapse id={addRowRegionId} open={addRowOpen} className="flex flex-wrap gap-3">
            <AddRowForm placeholder="Nuevo instrumento" onAdd={addInstrumentRow} disabled={mutationLocked} />
            <AddRowForm placeholder="Nuevo rol FOH" onAdd={addFohRow} disabled={mutationLocked} />
          </Collapse>
        </div>
      )}
    </div>
  );

  // ── The right column — present only while a cell is ACTIVE ────────────────
  // Not "always mounted and empty": an idle 240px panel is 240px the grid does
  // not have for the ~90% of the time nobody is picking anybody. The template is
  // flex, so the centre column simply reclaims the width.
  // The sheet reads the seat it was last opened for (`sheetSeat`), which `openCell`
  // matches while it is open and outlives on the way out. For the exit frame it draws
  // the LAST list it showed — the frozen order and the stranded rows included — from a
  // ref written after every open render, never a fresh ranking (which would reorder
  // the rows and drop the stranded «Quitar» while the sheet slides away, and would
  // cost two `rankCandidates` passes per render on a desktop that never draws it).
  const sheetRow = sheetSeat ? rows.find((r) => r.id === sheetSeat.rowId) ?? null : null;
  const sheetColumn = sheetSeat ? columnById.get(sheetSeat.columnId) ?? null : null;
  const pickerKey = openCell ? `${openCell.rowId}|${openCell.columnId}` : "";
  const sheetSearch = pickerSearch.key === pickerKey ? pickerSearch.text : "";
  const sheetNeedle = normalizeText(sheetSearch.trim());
  const pickerOpen = openCell !== null && openRow !== null;
  const sheetBase = pickerOpen ? openCandidates : sheetLast.current.candidates;
  const sheetStranded = pickerOpen ? strandedOccupants : sheetLast.current.stranded;
  const sheetCandidates = sheetNeedle
    ? sheetBase.filter((c) => normalizeText(c.name).includes(sheetNeedle))
    : sheetBase;
  useEffect(() => {
    if (pickerOpen) sheetLast.current = { candidates: openCandidates, stranded: strandedOccupants };
  });

  // The list is one piece of markup for the column and the sheet: the rows, the stranded
  // occupants and the empty line do not know which surface holds them. The seat is an
  // argument rather than `openCell`, because the sheet draws its last seat while closing.
  const pickerList = (
    candidates: RankedCandidate[],
    stranded: string[],
    className: string,
    seat: { cell: { rowId: string; columnId: string }; row: GridRow },
  ) => {
    const { cell: openCell, row: openRow } = seat;
    return (
      <ul className={className}>
        {candidates.map((candidate) => (
          <CandidateRow
            key={candidate.id}
            candidate={candidate}
            selected={(
              cellsByKey
                .get(cellKey(openCell.columnId, openCell.rowId))
                ?.occupants.map((o) => o.memberId) ?? []
            ).includes(candidate.id)}
            mutationLocked={mutationLocked}
            picked={
              pickedMove?.source.memberId === candidate.id &&
              pickedMove.source.rowId === openCell.rowId &&
              pickedMove.source.columnId === openCell.columnId
            }
            onToggle={(id) => toggleCandidate(openRow, openCell.columnId, id, openCandidates)}
            onOverride={(id) =>
              overrideCandidate(openRow, openCell.columnId, id, openCandidates)
            }
            onPickSource={(id) =>
              togglePickedMove({ rowId: openCell.rowId, columnId: openCell.columnId, memberId: id })
            }
          />
        ))}
        {/* Seated here, but not in the candidate list — so there is no other
            way out: the drag gate judges the TARGET seat, so a mismatched
            member can only be relocated, and one with no Tipo at all has no
            legal target; row removal refuses a non-empty row. Without this the cell's own warning would name an
            action the surface does not offer, which is precisely what
            ADR-0029 records the retirement badge doing. Removal only: there
            is no toggle back, because putting them back is what their Tipo
            says they cannot do. */}
        {stranded.map((id) => (
          <li key={`stranded-${id}`} className="flex min-h-[54px] items-center justify-between gap-2 border-b border-ink/[0.10] py-2">
            <span className={`font-body text-[15px] font-semibold text-warning-strong ${CARD_STYLE.longText}`}>
              {memberName(id)}
              <span className="block font-body text-xs font-normal text-ink-muted/80">
                {membersById.has(id)
                  ? "Su Tipo ya no permite este puesto"
                  : "No se encontró a esta persona en el equipo"}
              </span>
            </span>
            <button
              type="button"
              disabled={mutationLocked}
              onClick={() => removeStrandedOccupant(openRow, openCell.columnId, id)}
              aria-label={`Quitar a ${memberName(id)} de ${openRow.label}`}
              className="min-h-[44px] shrink-0 rounded-full border border-warning-strong/40 px-3 font-body text-xs font-semibold text-warning-strong hover:bg-warning-strong/15 disabled:opacity-50"
            >
              Quitar
            </button>
          </li>
        ))}
        {candidates.length === 0 && stranded.length === 0 && (
          <li className="py-3 font-body text-sm text-ink-dim">
            {sheetNeedle && sheetBase.length > 0 ? "Nadie con ese nombre." : "Nadie elegible para este puesto."}
          </li>
        )}
      </ul>
    );
  };

  const pickerColumn =
    openCell && openRow && openColumn && !pickerAsSheet ? (
      <div
        ref={pickerRef}
        tabIndex={-1}
        role="region"
        aria-label={`Candidatos para ${openRow.label} — ${openColumn.date}`}
        data-candidate-picker
        className="self-start focus:outline-none xl:sticky xl:top-4 xl:order-3 xl:w-[240px] xl:shrink-0"
      >
        <div className="mb-2 flex items-start justify-between gap-2">
          <span className="min-w-0 space-y-1">
            <span className={`block ${SHEET_TITLE}`}>Candidatos</span>
            <span className="block font-body text-sm text-ink-dim">{openRow.label} · {openColumn.date}</span>
          </span>
          <Button variant="ghost" size="md"
            onClick={closePicker}
            className="-mr-2 shrink-0"
          >
            Cerrar
          </Button>
        </div>
        {pickerList(openCandidates, strandedOccupants, "max-h-[60vh] overflow-y-auto border-t border-ink/[0.10] pr-1", { cell: openCell, row: openRow })}
      </div>
    ) : null;

  // The same picker as a sheet. Mounted only while `pickerAsSheet` (a narrow REAL viewport —
  // `CueDialog` throws outside a `CueDialogProvider`, and jsdom never takes this branch) and
  // after a first open (`sheetSeat`), then kept mounted and driven by `open={…}` like every
  // house dialog, so it animates out with its body intact. It keeps the column's region, so
  // focus lands on the same `aria-label`, and every dismissal — Escape, the scrim, the grip,
  // «Listo» — is the one `closePicker`; the provider's post-exit restore then lands on the
  // seat's action through `restoreFocusRef` (the synchronous focus inside `closePicker` is
  // ignored while the page is still inert).
  const pickerSheet =
    pickerAsSheet && sheetSeat && sheetRow && sheetColumn ? (
      <CueDialog
        open={openCell !== null}
        mode="sheet"
        size="sm"
        title="Candidatos"
        label="Candidatos"
        onDismiss={closePicker}
        restoreFocusRef={sheetOpenerRef}
      >
        <div
          ref={pickerRef}
          tabIndex={-1}
          role="region"
          aria-label={`Candidatos para ${sheetRow.label} — ${sheetColumn.date}`}
          data-candidate-picker="sheet"
          className="space-y-4 px-5 pb-5 pt-4 focus:outline-none sm:px-6"
        >
          <p className="font-body text-sm text-ink-dim">
            {sheetRow.label} · {sheetColumn.date}
          </p>
          <SearchLine
            label="Buscar candidato"
            placeholder="Buscar…"
            value={sheetSearch}
            onChange={(text) => setPickerSearch({ key: pickerKey, text })}
          />
          {pickerList(sheetCandidates, sheetStranded, "max-h-[50svh] overflow-y-auto border-t border-ink/[0.10]", { cell: sheetSeat, row: sheetRow })}
          <p className="font-body text-[13px] leading-snug text-ink-dim">
            Toca un nombre para ponerlo o quitarlo. Las barras son sus últimos cuatro servicios.
          </p>
          <Button variant="primary" size="lg" onClick={closePicker} className="w-full">
            Listo
          </Button>
        </div>
      </CueDialog>
    ) : null;

  // ── The left column ────────────────────────────────────────────────────────
  // The data attributes are the ones the gutter rail carried, kept so the
  // panel stays findable by the same selector it always had — but the VALUE is
  // honest about what changed: `column`, never `gutter` or `inline`.
  //
  // `xl:w-[300px]` is `CHART_COLUMN_WIDTH`, above the content FLOOR of
  // `ParticipationSidebar`'s member row: below 282px the 24px count column is
  // drawn on top of the 220px inline bar it is supposed to sit beside. See this
  // file's header, and the guard in `participationAlongside.test.tsx` that
  // re-derives the floor from the sidebar's own source.
  //
  // STICKY here, on the flex item, and not on the sidebar's own `<aside>`: the
  // row is `xl:items-start`, so this column is exactly as tall as its contents
  // and an `<aside>` sticky inside it has nowhere to travel (which is what the
  // old `lg:sticky lg:top-4` on the aside quietly did — nothing). The top is the
  // admin rail's own sticky top, the same calc as `BOARD_STICKY` (the lg:h-16
  // navbar plus the impersonation banner), so the chart stays beside the rows
  // being edited while the page scrolls; the sidebar caps its own height against
  // the same offset.
  const participationColumn =
    participation && !fullScreen ? (
      <div
        data-participation-rail="panel"
        data-rail-placement="column"
        className="min-w-0 xl:order-1 xl:w-[300px] xl:shrink-0 xl:sticky xl:top-[calc(4rem+env(safe-area-inset-top)+var(--impersonation-offset))]"
      >
        {participation}
      </div>
    ) : null;

  // DOM order: grid, picker, chart. That is the order a phone stacks them in,
  // and it is the order this surface already stacked in (the picker sat under
  // the grid; the rail was mounted after the whole grid in `MonthGenerator`).
  // `xl:order-*` is the only thing that puts the chart on the left, and only
  // once there is width for it.
  const regions = (
    <div ref={gridRef} className="flex flex-col gap-3 xl:flex-row xl:items-start">
      {centre}
      {pickerColumn}
      {pickerSheet}
      {participationColumn}
    </div>
  );

  const surface = (
    <div
      className={
        fullScreen
          ? // The padding is FOUR safe-area maxima rather than `p-4`.
            // `viewportFit: "cover"` (`app/(client)/layout.tsx`) lets the page
            // run under the iOS status bar / Dynamic Island and the home
            // indicator, and `inset-0` is exactly the shape that lands under
            // them. The bar below holds the ONLY exit control — there is no
            // Escape key on a phone — so a plain `p-4` puts "Salir de pantalla
            // completa" under the Dynamic Island and the mode becomes a trap in
            // the Capacitor wrap. `CueDialog.tsx` already solves this; left and
            // right are included as well because this surface is full-bleed
            // horizontally and a landscape iPhone puts the notch on one of those
            // edges — the orientation a month grid is actually read in.
            //
            // Classes, not an inline `style`, for the same reason `Navbar.tsx`
            // writes `ps-[max(1.25rem,env(safe-area-inset-left))]`: it is this
            // repo's existing spelling, and an inline `max(…, env(…))` is a
            // value jsdom's CSS parser drops on the floor, so nothing could pin
            // it.
            "fixed inset-0 z-50 flex flex-col gap-3 overflow-auto bg-surface-base focus:outline-none pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]"
          : "planner-wide space-y-4"
      }
      {...(fullScreen
        ? {
            ref: overlayRef,
            tabIndex: -1,
            onKeyDown: trapTab,
            role: "dialog" as const,
            "aria-modal": true,
            "aria-label": "Cuadrícula del mes en pantalla completa",
          }
        : {})}
    >
      {fullScreen ? (
        <div className="flex items-center justify-between gap-3">
          <p className="font-body text-[15px] font-semibold text-ink">
            {monthLabel ?? "Cuadrícula del mes"}
          </p>
          <Button variant="secondary" size="lg"
            onClick={leaveFullScreen}
          >
            Salir de pantalla completa (Esc)
          </Button>
        </div>
      ) : (
        <>
      {/* ── Auto controls ─────────────────────────────────────────────────── */}
      <div className={`flex flex-wrap items-center gap-x-3 ${mode === "create" ? "gap-y-5 pb-2" : "gap-y-3"}`}>
        {mode === "create" && (
          <div className="relative">
            <Button variant="primary" size="lg"
              onClick={handleAutoClick}
              disabled={!!autoState.disabledReason || autoState.pending}
              aria-busy={autoState.pending || undefined}
              // The width of its longest label, so the row holds still when it starts and when it ends.
              className="min-w-[13.5rem]"
            >
              {autoState.pending ? <>Generando… <ElapsedTime /></> : "Auto-asignar con Solver"}
            </Button>
            {/* In the room the row keeps under itself, so the grid holds still when it comes and goes. */}
            <p role="status" className="absolute left-0 top-full whitespace-nowrap pt-0.5 font-body text-[13px] leading-snug text-ink-muted">
              {autoState.pending && <WaitNote />}
            </p>
          </div>
        )}
        {mode === "create" && fillEmpty && (
          <span className="inline-flex items-center gap-2">
            <Switch
              size="sm"
              checked={fillEmpty.enabled}
              onChange={fillEmpty.onChange}
              disabled={autoState.pending}
              aria-labelledby={fillEmptyLabelId}
            />
            <span id={fillEmptyLabelId} className="font-body text-[15px] text-ink-muted">
              Solo llenar vacíos
            </span>
          </span>
        )}
        {/* «Este servicio» is the open picker's column (plan deviation 3); each header has its own menu. */}
        {mode === "create" && clear && (
          <Menu
            label="Borrar"
            align="start"
            trigger={<Button variant="ghost" size="md" disabled={clear.disabled}>Borrar</Button>}
          >
            <MenuHeader><span className="font-label text-[10px] uppercase tracking-widest text-mono-500">Todo el mes</span></MenuHeader>
            <ClearItems clear={clear} scope={{ kind: "month" }} />
            {openCell && (
              <>
                <MenuHeader>
                  <span className="font-label text-[10px] uppercase tracking-widest text-mono-500">
                    Este servicio · {columnById.get(openCell.columnId)?.date ?? ""}
                  </span>
                </MenuHeader>
                <ClearItems clear={clear} scope={{ kind: "service", columnId: openCell.columnId }} />
              </>
            )}
          </Menu>
        )}
        {/*
          "Sometimes I need to take a screenshot of the whole month." Neither the
          page nor the three columns can show a ten-column month at 1512, and a
          bigger scroller would not answer the request — so this is a mode, not a
          zoom: both side panels go, the surface leaves the page, and the columns
          divide the viewport instead of overflowing it. One service alone already fits.
        */}
        {!singleColumn && (
        <Button variant="ghost" size="md"
          // The anchor focus comes back to on the way out. An attribute rather
          // than a ref because leaving full screen rebuilds this subtree, so
          // this is a different DOM node by then — see the effect above.
          data-planner-fullscreen
          onClick={() => setFullScreen(true)}
          className="ml-auto"
        >
          <ExpandIcon /> Pantalla completa
        </Button>
        )}
        {mode === "create" && autoState.disabledReason && (
          <p className="basis-full font-body text-sm text-warning-strong">{autoState.disabledReason}</p>
        )}
        {mode === "create" && autoState.error && <p className="basis-full font-body text-sm text-negative-fg">{autoState.error}</p>}
        {mode === "create" && autoState.error && autoState.retry && (
          <Button variant="secondary" size="sm" onClick={autoState.retry}>Reintentar</Button>
        )}
        {mode === "create" && (autoState.notices ?? []).length > 0 && (
          <div className="basis-full space-y-1" data-auto-notices="">
            {(autoState.notices ?? []).map((line, i) => (
              <p key={i} className="font-body text-sm text-warning-strong">{line}</p>
            ))}
          </div>
        )}
      </div>

      {mode === "create" && confirmingAuto && (
        <div className="space-y-3 rounded-xl bg-warning-fg/10 px-4 py-2.5">
          <p className="font-body text-[15px] leading-snug text-warning-soft">
            {fillEmpty?.enabled
              ? `${fillEmpty.emptyVoiceSeats === 1 ? "Solo se llenará 1 lugar de voz vacío" : `Solo se llenarán los ${fillEmpty.emptyVoiceSeats} lugares de voz vacíos`} (Lead, BGV, Coro); lo que ya está puesto se respeta y se envía al solver como fijo. Los instrumentos vacíos se completan sin mover a nadie; FOH no se toca.`
              : (autoConfirmText ?? "Esto reemplazará toda asignación de voz (Lead, BGV, Coro) que el solver pueda resolver en este mes. Las asignaciones manuales de instrumentos y FOH no se tocan.")}
          </p>
          {/* E5: a special never goes to the solver, so its fill is a DIFFERENT
              mechanism and has to be named as one — greedy, local, rules-first,
              and it only completes what is missing instead of replacing. Said
              here rather than on the button because this is where the admin is
              told what Auto is about to do. */}
          {hasSpecialColumn && (
            <p className="font-body text-sm leading-snug text-warning-soft">
              Los servicios especiales no pasan por el solver: se completan aquí mismo, solo Lead y
              BGV, respetando las reglas duras (nunca juntan a quienes una regla separa) y
              equilibrando la carga. Lo ya asignado a mano se conserva; si no queda nadie elegible,
              el lugar se deja vacío y se marca «Sin cubrir».
            </p>
          )}
          <div className="flex gap-2">
            <Button variant="primary" size="lg"
              onClick={confirmAuto}
            >
              Confirmar
            </Button>
            <Button variant="secondary" size="lg"
              onClick={() => setConfirmingAuto(false)}
            >
              Cancelar
            </Button>
          </div>
        </div>
      )}

      {diagnostics && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 font-body text-sm text-warning-strong">
          {diagnostics.objective_skipped && <span>Sin optimizar</span>}
          {diagnostics.fairness_relaxed && <span>Equidad relajada</span>}
          {diagnostics.sun_lead_fairness_relaxed && <span>Equidad de líderes de domingo relajada</span>}
          {diagnostics.sun_bgv_fairness_relaxed && <span>Equidad de BGV de domingo relajada</span>}
          {typeof diagnostics.history_months === "string" ? (
            <span>
              Historial: {diagnostics.history_months}
              {diagnostics.objective_skipped && " (no aplicado)"}
            </span>
          ) : typeof diagnostics.history_runs_used === "number" && (
            <span>
              Historial usado: {diagnostics.history_runs_used}
              {diagnostics.objective_skipped && " (no aplicado)"}
            </span>
          )}
        </div>
      )}
      {diagnostics?.objective_skipped && (
        <p className="font-body text-sm text-warning-strong">
          Este acomodo cumple las reglas, pero el solver no pudo optimizar la equidad: no tomó en
          cuenta la rotación de líderes ni que alguien repita el mismo rol en semanas seguidas.
          Revísalo antes de crear.
        </p>
      )}

      {mode === "create" && v3Report}

      {unresolvedNames.length > 0 && (
        <p className="font-body text-sm text-negative-fg">
          Nombres no reconocidos: {unresolvedNames.join(", ")}
        </p>
      )}

      {/* Today's honest short-staffing signal, alongside the degradation
          explainer — the solver degrades Coro -> BGV -> 2nd Lead, always
          keeping at least one Lead. */}
      {/* Create mode only: it explains how Auto trims a short month, and the stored editor has no Auto. */}
      {mode === "create" && (
        <p className="font-body text-sm text-ink-dim">
          El líder siempre se asigna; primero queda vacío el coro, luego BGV.
        </p>
      )}
      {visibleUnfilled.length > 0 && (
        <p className="font-body text-sm text-warning-strong">
          Lugares sin cubrir (faltó gente): {visibleUnfilled.length}
        </p>
      )}

      {/* The right column is empty space until a cell is picked, so say what
          fills it rather than leaving the admin to discover the interaction. */}
      {!openCell && (
        <p className="font-body text-sm text-ink-dim">
          Toca un lugar para ver sus candidatos; arrastra un nombre para moverlo de lugar.
        </p>
      )}
        </>
      )}

      {regions}

      {/*
        C4, and the ONLY constraint that gets a prompt (DD2). `CueDialog` rather
        than a hand-rolled panel: it is this repo's portalled dialog, with the
        focus trap, the layer stack and the safe-area padding already solved, and
        its portal is what keeps the prompt visible in full screen — where this
        surface is itself a `position: fixed` overlay and an in-flow dialog would
        be painted inside the box the admin is dragging in.

        Mounted conditionally (the `SetlistEditor.tsx:494` shape) rather than
        always-mounted-with-`open={false}`: `CueDialog` throws outside a
        `CueDialogProvider`, and this grid renders in unit tests that have no
        provider and never raise a prompt.
      */}
      {pendingMove && (
        <CueDialog
          open
          title="Forzar el movimiento"
          label="Forzar el movimiento"
          size="sm"
          onDismiss={desistPendingMove}
        >
          <div className="space-y-4 p-6">
            <p className="font-body text-sm text-ink-muted">
              Una regla no permite mover a {pendingMove.memberName} aquí:
            </p>
            <p data-prompt-reason className="font-body text-sm text-negative-fg">
              {pendingMove.reason}
            </p>
            <p className="font-body text-xs text-ink-muted/70">
              Si aplicas el movimiento de todos modos, la regla queda anulada solo para esta casilla
              y se marca ahí para que siga a la vista.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={forcePendingMove}
                className="min-h-[44px] flex-1 rounded-lg border border-warning-fg/40 px-3 font-body font-semibold leading-tight text-sm text-warning-strong hover:bg-warning-fg/10"
              >
                Mover de todos modos
              </button>
              <Button variant="secondary" size="lg"
                onClick={desistPendingMove}
                className="flex-1"
              >
                Desistir
              </Button>
            </div>
          </div>
        </CueDialog>
      )}

      {/* Mounted conditionally for the same reason as the move prompt above. */}
      {pendingCopy && (
        <CueDialog
          open
          title="Copiar a todo el mes"
          label="Copiar a todo el mes"
          size="sm"
          onDismiss={() => setPendingCopy(null)}
        >
          <div className="space-y-4 p-6">
            <p className="font-body text-sm text-ink-muted">
              {pendingCopy.sourceIds.length === 0
                ? `Se vaciará ${pendingCopy.rowLabel} en ${pendingCopy.targets.length} ${pendingCopy.targets.length === 1 ? "servicio" : "servicios"} más de este mes.`
                : `Se copiará ${pendingCopy.sourceIds.map(memberName).join(", ")} a ${pendingCopy.rowLabel} en ${pendingCopy.targets.length} ${pendingCopy.targets.length === 1 ? "servicio" : "servicios"} más de este mes.`}
            </p>
            {pendingCopy.evictions.length > 0 && (
              <div className="space-y-1">
                <p data-prompt-reason className="font-body text-sm text-negative-fg">
                  Esto reemplaza a quien ya está puesto, no lo agrega:
                </p>
                <ul className="space-y-0.5">
                  {pendingCopy.evictions.map((e) => (
                    <li key={e.columnId} className="font-body text-sm text-negative-fg">
                      {e.label}: sale {e.names.join(", ")}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="font-body text-xs text-ink-muted/70">
              {mode === "stored"
                ? "Son servicios ya guardados: el próximo Guardar los escribirá todos."
                : "Puedes seguir ajustando cada servicio antes de crear los borradores."}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={confirmPendingCopy}
                className="min-h-[44px] flex-1 rounded-lg border border-warning-fg/40 px-3 font-body font-semibold leading-tight text-sm text-warning-strong hover:bg-warning-fg/10"
              >
                Copiar de todos modos
              </button>
              <Button variant="secondary" size="lg"
                onClick={() => setPendingCopy(null)}
                className="flex-1"
              >
                Desistir
              </Button>
            </div>
          </div>
        </CueDialog>
      )}
    </div>
  );

  // Full screen leaves the page entirely, and the portal is not decoration.
  // ── The WebKit compositing failure, and why this portal is NOT removable ──
  //
  // The admin page used to wrap this in `.brand-admin-shell`, which carried
  // `position: relative` + `isolation: isolate` + `overflow: hidden` — and in
  // real Safari a `position: fixed` descendant of that trio lays out and
  // hit-tests correctly and paints NOTHING. That shell is gone (ADR-0035) and
  // the nearest scrolling ancestor is now the route's own `[data-route-main]`,
  // but the portal STAYS: the trap is any transformed/isolated/clipping
  // ancestor, and this subtree acquires new ones easily — `PullToRefresh`, a
  // route reveal, a future rail. `document.body` is outside all of them by
  // construction, which is the only durable guarantee available here.
  //
  // This paragraph used to live in `ParticipationRail.tsx`, which was retired
  // with the Tablero. It is reproduced here because it is the ONLY remaining
  // record of a bug a reader will otherwise "fix" away:
  //
  // Per spec a `position: fixed` element whose containing block is the viewport
  // is NOT clipped by an ancestor's `overflow: hidden` — `relative` does not
  // establish a containing block for it, only `transform`/`filter`/
  // `backdrop-filter`/`perspective`/`contain`/`container-type`/`will-change` do,
  // and an audit of the live chain found none of those on any ancestor. Chromium
  // paints correctly mounted in place, so a reader who checks the spec will
  // conclude this portal is pointless and remove it.
  //
  // In real Safari it is not pointless. The element measures its correct box,
  // reports `display: block` / `visibility: visible`, wins `elementFromPoint` at
  // its own centre, accepts a `background-color` — and paints nothing. That
  // fingerprint (correct layout, correct hit-testing, no paint) is a compositing
  // failure, not a layout one, and the only thing separating it from every other
  // painted element on the page is that ancestor chain. The portal takes it out
  // of the chain entirely. It reaches the Capacitor iOS wrap too, same engine.
  // The user confirmed the fix in real Safari; headless WebKit never reproduced
  // the bug, so do not "verify" it away.
  //
  // WHAT THIS COSTS, so it is not mistaken for a bug: switching between the two
  // branches swaps a host element for a portal, so React rebuilds the DOM
  // underneath. Everything that decides what is on screen survives — `cells`,
  // `rows`, `skipped` and the diagnostics live in `MonthGenerator`, and
  // `openCell`/`openOrder`/`fullScreen` live in THIS component, above the
  // subtree being rebuilt. What resets is transient DOM: the horizontal scroll
  // offset, an unsubmitted "Nuevo instrumento" name, and the chart's
  // Voces/Instrumentos choice (it is passed in as an element and is rebuilt with
  // the rest). No assignment can be lost this way.
  return fullScreen ? createPortal(surface, document.body) : surface;
}

// ── Column header ────────────────────────────────────────────────────────────

/**
 * Spanish reasons for the two states `createBlockFor` reports. Named per
 * column TYPE for `"existing"` because "ya existe un servicio especial con ese
 * nombre" is a different fact from "ya existe un servicio ese día": a second,
 * differently-named special on the same date IS creatable, and copy that said
 * otherwise would send the admin looking for a conflict that isn't there.
 */
const CREATE_BLOCK_COPY = {
  created: "Ya lo creaste en esta sesión.",
  existingSpecial: "Ya existe un servicio especial con este nombre en esta fecha.",
  existingWeekend: "Ya existe un servicio en esta fecha.",
} as const;

function ColumnHeader({
  column,
  preflight,
  createBlock,
  skipped,
  onToggleSkip,
  stored,
  readOnly,
  onStoredHeaderChange,
  storedDateBlockedReason,
  mutationLocked,
  minWClass,
  clear,
  fairness,
  guardado = false,
}: {
  /** C6 ST-1: a stored service shown read-only in the v3 create grid — date, type, name and «Guardado» only. */
  guardado?: boolean;
  column: GridColumn;
  preflight: TargetPreflight | null;
  createBlock: "existing" | "created" | null;
  skipped: boolean;
  onToggleSkip: () => void;
  stored: boolean;
  readOnly: boolean;
  onStoredHeaderChange?: (columnId: string, patch: StoredHeaderPatch) => void;
  storedDateBlockedReason?: string | null;
  mutationLocked: boolean;
  /** `min-w-[150px]` in the page, `min-w-0` in full screen — see `dateTrack`. */
  minWClass: string;
  /** «Borrar» for THIS service (create mode only). */
  clear?: PlannerGridProps["clear"];
  /** «Cuenta para equidad» (solver v3 C1); omitted ⇒ no switch. */
  fairness?: PlannerGridProps["fairness"];
}) {
  const date = new Date(column.date.slice(0, 10) + "T12:00:00");
  // §6.0 — evaluated on every render, against CDMX "today".
  const todayIso = serviceTodayIso();
  // Stored mode: Fecha / Nombre / Hora / «Cuenta para equidad» open behind the ✎, not on every
  // column at once (four controls × ten columns was the bulk of the screen). The values still
  // show, as the header's own text, so an edit made and folded away stays visible.
  const [editing, setEditing] = useState(false);
  const editRegionId = useId();
  const storedCounts = stored && fairness ? effectiveColumnCounts(column, todayIso) : true;
  const day = date.getDate();
  const month = date.toLocaleDateString("es-MX", { month: "short" });
  // The shared `Record<ServiceType, string>` — not a third hardcoded ternary.
  // The old one read "Sábado" on every special column. A worship night is a
  // special whose create-time `format` names it (spec §5).
  const typeLabel = column.format === WORSHIP_NIGHT_FORMAT ? "Noche de alabanza" : SERVICE_LABEL[column.type];
  const blockCopy =
    createBlock === "created"
      ? CREATE_BLOCK_COPY.created
      : createBlock === "existing"
        ? column.type === "special_role"
          ? CREATE_BLOCK_COPY.existingSpecial
          : CREATE_BLOCK_COPY.existingWeekend
        : null;

  if (guardado) {
    return (
      <div data-grid-column-id={column.columnId} className={`${minWClass} space-y-1 px-1 pb-2`}>
        <div className="flex items-baseline gap-1.5">
          <span className="font-display text-[30px] font-semibold leading-none text-ink">{day}</span>
          <span className="font-body text-[13px] text-ink-dim">{month}</span>
        </div>
        <span className="flex items-center gap-1.5 font-body text-sm font-semibold text-ink-muted">
          <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-[2px] ${CARD_DAY[column.type].mark}`} />
          {typeLabel}
        </span>
        {column.serviceName && (
          <span className={`block font-body text-[13px] text-ink-muted/80 ${CARD_STYLE.longText}`}>{column.serviceName}</span>
        )}
        <span data-guardado="" className="block font-body text-[13px] text-accent">
          Guardado
        </span>
      </div>
    );
  }
  return (
    <div data-grid-column-id={column.columnId} className={`${minWClass} space-y-1 px-1 ${skipped || blockCopy ? "opacity-40" : ""}`}>
      {/* Legibility pass: the header's date, month and service type were
          `text-sm`/`text-[10px]` — small enough on a real 10-column month that
          the admin had to lean in to tell one column from another. Bumped one
          step each. Deliberately scoped to THIS grid: the participation chart
          and the rest of the admin screens are unchanged. */}
      <div className="flex items-baseline gap-1.5">
        <span className="font-display text-[30px] font-semibold leading-none text-ink">{day}</span>
        <span className="font-body text-[13px] text-ink-dim">{month}</span>
      </div>
      {/* The service type as dot + word (the Servicios cards' tones), never a tracked label. */}
      <span className="flex items-center gap-1.5 font-body text-sm font-semibold text-ink-muted">
        <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-[2px] ${CARD_DAY[column.type].mark}`} />
        {typeLabel}
      </span>
      {/* E6/E18 — a special is identified by date AND name (`special_role:date:name`),
          and two differently-named specials can share a date. Without the name
          on screen the two columns are indistinguishable, and the header's own
          "ya existe un servicio especial con este nombre" copy points at a name
          the admin cannot see. Weekend columns carry no `serviceName` at all. */}
      {column.serviceName && (
        <span className={`block font-body text-[13px] text-ink-muted/80 ${CARD_STYLE.longText}`}>
          {column.serviceName}
          {stored && column.time ? ` · ${column.time}` : ""}
        </span>
      )}
      {stored && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="font-body text-[13px] text-ink-dim">
            {"published" in column && column.published ? "Publicado" : "Borrador"}
          </span>
          {!storedCounts && (
            <>
              <span aria-hidden="true" className="font-body text-[13px] text-ink-dim">·</span>
              <span data-counts-off="" className="font-body text-[13px] text-warning-strong">
                No cuenta para equidad
              </span>
            </>
          )}
          <Button
            variant="icon"
            aria-expanded={editing}
            aria-controls={editRegionId}
            aria-label={`Editar datos del servicio ${column.date}`}
            onClick={() => setEditing((open) => !open)}
            className="ml-auto"
          >
            ✎
          </Button>
        </div>
      )}
      {stored && readOnly && <p className="font-body text-xs text-warning-strong">Solo lectura: revisa la integridad del servicio.</p>}
      {stored && (
        <Collapse id={editRegionId} open={editing} className="space-y-1.5 pt-1">
          <DateField
            kind="date"
            size="sm"
            id={`col-date-${column.columnId}`}
            label="Fecha"
            value={column.date}
            disabled={readOnly || mutationLocked || !!storedDateBlockedReason}
            title={storedDateBlockedReason ?? undefined}
            onChange={(event) => onStoredHeaderChange?.(column.columnId, { date: event.target.value })}
          />
          {column.type === "special_role" && (
            <>
              <label className="block font-label text-[10px] uppercase tracking-widest text-mono-500">
                Nombre
                <input
                  value={column.serviceName ?? ""}
                  disabled={readOnly || mutationLocked}
                  onChange={(event) => onStoredHeaderChange?.(column.columnId, { serviceName: event.target.value })}
                  className="mt-1 w-full rounded border border-accent/15 bg-transparent px-1.5 py-1 font-body text-[16px] normal-case tracking-normal text-ink-muted sm:text-[13px]"
                />
              </label>
              <DateField
                kind="time"
                size="sm"
                id={`col-time-${column.columnId}`}
                label="Hora"
                value={column.time ?? ""}
                disabled={readOnly || mutationLocked}
                onChange={(event) => onStoredHeaderChange?.(column.columnId, { time: event.target.value })}
              />
            </>
          )}
          {fairness && (
            <FairnessSwitch
              checked={effectiveColumnCounts(column, todayIso)}
              onChange={(next) => fairness.onChange(column.columnId, next)}
              disabled={readOnly || mutationLocked}
              past={isFairnessColumnPast(column, todayIso)}
              ariaLabel={fairnessSwitchLabel(column)}
            />
          )}
        </Collapse>
      )}
      {/* A blocked column is skipped whatever the toggle says, so the checkbox
          shows it as skipped and refuses the toggle instead of offering an
          un-skip that changes nothing. */}
      {!stored && (
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <Checkbox
            className="font-body text-[13px] text-ink-dim"
            checked={skipped || blockCopy !== null}
            disabled={blockCopy !== null}
            onChange={onToggleSkip}
            aria-label={`Omitir ${column.date}`}
          >
            Omitir
          </Checkbox>
          {clear && (
            <Menu
              label={`Borrar en ${column.date}`}
              align="start"
              trigger={
                <Button variant="ghost" size="sm" disabled={clear.disabled} aria-label={`Borrar en ${column.date}`}>
                  Borrar
                </Button>
              }
            >
              <ClearItems clear={clear} scope={{ kind: "service", columnId: column.columnId }} />
            </Menu>
          )}
        </div>
      )}
      {/* C1 §6.2: not on a column blocked from creation — its value is stored and edited in stored mode. */}
      {!stored && fairness && blockCopy === null && (
        <FairnessSwitch
          checked={effectiveColumnCounts(column, todayIso)}
          onChange={(next) => fairness.onChange(column.columnId, next)}
          disabled={fairness.createInFlight}
          past={isFairnessColumnPast(column, todayIso)}
          ariaLabel={fairnessSwitchLabel(column)}
        />
      )}
      {!stored && blockCopy && (
        <p className={`font-body text-xs text-warning-strong ${CARD_STYLE.longText}`}>{blockCopy}</p>
      )}
      {/* Suppressed while blocked: the preflight's special branch is name-blind,
          so its badge would read "Se puede crear" right beside the reason this
          column will not be created. A genuinely blocked/unknown preflight
          still has something to say and is rendered below. */}
      {!stored && preflight && !(blockCopy && preflight.state === "creatable") && (
        <div>
          <span
            className={`inline-flex font-body text-[13px] ${TONE_CLASS[PREFLIGHT_COPY[preflight.state].tone]}`}
          >
            {PREFLIGHT_COPY[preflight.state].text}
          </span>
          {preflight.state !== "creatable" && preflight.reasons.length > 0 && (
            <p className={`font-body text-xs text-mono-400 ${CARD_STYLE.longText}`}>
              {preflight.reasons.map(describePreflightReason).join(" · ")}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ── Row + cells ───────────────────────────────────────────────────────────────

function RowGroup({
  row,
  columns,
  cellsByKey,
  unfilledByKey,
  unfilledReasonByKey,
  duplicatesByColumnId,
  violationsByColumnId,
  pinConflicts,
  highlightMemberId,
  memberName,
  seatMismatch,
  instrumentUndeclared,
  onOpen,
  onRemove,
  manualTag,
  removeError,
  onCopy,
  mutationLocked,
  activeColumnId,
  drag,
  pick,
  minWClass,
  labelMinWClass,
  stickyLabelClass,
}: {
  row: GridRow;
  columns: GridColumn[];
  cellsByKey: Map<string, GridCell>;
  unfilledByKey: Set<string>;
  unfilledReasonByKey?: ReadonlyMap<string, string>;
  duplicatesByColumnId: (columnId: string) => Map<string, string[]>;
  /** E13, by `violationKey(rowId, memberId)` — that service column only. */
  violationsByColumnId: (columnId: string) => Map<string, SeatedViolation>;
  /** «Solo llenar vacíos», by `pinSeatKey` — see the main component. */
  pinConflicts?: ReadonlyMap<string, PinConflictKind[]>;
  highlightMemberId: string | null;
  memberName: (id: string) => string;
  /** Seated but no longer carrying this seat's «Tipo» — see the main component. */
  seatMismatch: (memberId: string, category: SeatCategory) => boolean;
  /** Seated on an instrument row but does not DECLARE that instrument — see the main component. */
  instrumentUndeclared: (memberId: string, row: GridRow) => boolean;
  onOpen: (columnId: string) => void;
  onRemove?: () => void;
  /**
   * The «asignación manual» line under an instrument/FOH label. Create mode only: it tells the
   * admin Auto does not seat that row, and the stored editor has no Auto to contrast it with.
   */
  manualTag: boolean;
  removeError: string | null;
  onCopy?: (columnId: string) => void;
  mutationLocked: boolean;
  /**
   * The date of THIS row's cell that the picker column is currently showing,
   * or `null`. With the picker parked on the far side of the grid instead of
   * under the cell that opened it, the cell has to say so itself — otherwise
   * two clicks apart the admin has no way to tell which seat the list belongs
   * to.
   */
  activeColumnId: string | null;
  drag: CellDragHandlers;
  pick: CellPickHandlers;
  minWClass: string;
  labelMinWClass: string;
  stickyLabelClass: string;
}) {
  return (
    <>
      {/*
        D-defect-2: the label, "asignación manual" tag, and the word Eliminar
        used to share one line, and for long labels the three pieces spilled
        into the first grid cell. The tag has its own line and the remove
        control is a ✕ beside the label; the column track grows to fit the
        longest label instead of clipping (`minmax(176px, max-content)`
        above). Its accessible name is `Eliminar fila {label}`.
      */}
      <div className={`${labelMinWClass} ${stickyLabelClass} px-1 py-1`}>
        <div className="flex flex-col items-start gap-0.5">
          {/* Legibility pass — one step up from `text-xs`. The track is
              `minmax(176px, max-content)` and the label already wraps
              (`break-words`), so a wider word grows the track instead of
              spilling into the first cell (D-defect-2). «Eliminar» is a ✕ on the
              label's own line, in the quiet ink: six red words down a clean
              month read as six problems, and cost a line per row. Red here is
              only a conflict (2026-12-26). */}
          <span className="flex items-center gap-1">
            <span className="font-body text-[15px] font-semibold text-ink-muted break-words">
              {row.label}
            </span>
            {onRemove && (
              <Button
                variant="icon"
                onClick={onRemove}
                disabled={mutationLocked}
                aria-label={`Eliminar fila ${row.label}`}
                title="Eliminar fila"
                className="-my-2"
              >
                ✕
              </Button>
            )}
          </span>
          {manualTag && row.category !== "voz" && (
            <span className="font-body text-xs text-ink-dim">
              asignación manual
            </span>
          )}
        </div>
        {removeError && <p className="font-body text-xs text-negative-fg">{removeError}</p>}
      </div>
      {columns.map((column) => {
        if (!rowAppliesTo(row, column)) {
          return <div key={column.columnId} className={minWClass} />;
        }
        const cell = cellsByKey.get(cellKey(column.columnId, row.id));
        const memberIds = cell?.occupants.map((o) => o.memberId) ?? [];
        const duplicates = duplicatesByColumnId(column.columnId);
        const mismatched = memberIds.filter((id) => seatMismatch(id, row.category));
        const undeclared = memberIds.filter((id) => instrumentUndeclared(id, row));
        return (
          <GridCellView
            key={column.columnId}
            row={row}
            column={column}
            memberIds={memberIds}
            memberName={memberName}
            mismatched={mismatched}
            undeclared={undeclared}
            duplicates={duplicates}
            violations={violationsByColumnId(column.columnId)}
            pinConflicts={pinConflicts}
            highlightMemberId={highlightMemberId}
            unfilled={unfilledByKey.has(cellKey(column.columnId, row.id))}
            unfilledReason={unfilledReasonByKey?.get(cellKey(column.columnId, row.id)) ?? null}
            onOpen={() => onOpen(column.columnId)}
            onCopy={onCopy ? () => onCopy(column.columnId) : undefined}
            mutationLocked={mutationLocked}
            active={activeColumnId === column.columnId}
            drag={drag}
            pick={pick}
            minWClass={minWClass}
          />
        );
      })}
    </>
  );
}

/**
 * What the admin sees on the «Tipo» checkboxes, not the stored value — the rest
 * of the admin spells FOH that way. Keyed by `SeatCategory`, so a fourth seat
 * category fails to compile here rather than rendering a blank mid-sentence.
 */
const TYPE_LABEL: Record<SeatCategory, string> = {
  voz: "voz",
  instrumento: "instrumento",
  foh: "FOH",
};

const PIN_CONFLICT_ARIA: Record<PinConflictKind, string> = {
  unavailable: " (fijo: no disponible ese día)",
  outsidePool: " (fijo: fuera de los grupos del solver)",
  duplicate: " (repetido en este servicio: no se fija)",
};
const PIN_CONFLICT_LINE: Record<PinConflictKind, (seat: string) => string> = {
  unavailable: () => "marcó este día como no disponible — Auto lo respetará como fijo",
  outsidePool: (seat) => `no está en los grupos del solver para ${seat} — Auto lo respetará como fijo`,
  duplicate: () => "ya está en otro lugar de este servicio — no se fija aquí",
};

function GridCellView({
  row,
  column,
  memberIds,
  memberName,
  mismatched,
  undeclared,
  duplicates,
  violations,
  pinConflicts,
  highlightMemberId,
  unfilled,
  unfilledReason = null,
  onOpen,
  onCopy,
  mutationLocked,
  active,
  drag,
  pick,
  minWClass,
}: {
  row: GridRow;
  column: GridColumn;
  memberIds: string[];
  memberName: (id: string) => string;
  /** Occupants of THIS cell no longer carrying the seat's «Tipo». */
  mismatched: string[];
  /** Occupants of an instrument cell who do not declare its instrument. */
  undeclared: string[];
  duplicates: Map<string, string[]>;
  violations: Map<string, SeatedViolation>;
  /** «Solo llenar vacíos», by `pinSeatKey` — shown, never blocking (spec §3.3). */
  pinConflicts?: ReadonlyMap<string, PinConflictKind[]>;
  /** Participaciones' picked member — outlined, never otherwise treated differently. */
  highlightMemberId: string | null;
  unfilled: boolean;
  unfilledReason?: string | null;
  onOpen: () => void;
  onCopy?: () => void;
  mutationLocked: boolean;
  /** This cell is the one the picker column is showing. */
  active: boolean;
  drag: CellDragHandlers;
  pick: CellPickHandlers;
  minWClass: string;
}) {
  // Every occupant gets a chip — a name and a drag handle — on every row
  // (ADR-0045, which retired D7's cap-at-`target`-then-`+N`). A row that
  // CARRIES a target still warns when it is exceeded: the cell goes amber, says
  // so in words, and the chips past the target take the amber tint the `+N`
  // used to wear, so the admin can see WHICH seats are the extra ones. Rows
  // without one never warn — two people on one Drums seat is the normal case on
  // 18 of 27 services, and `target: 1` is not a real threshold there.
  //
  // Gated on `hasTarget`, NOT on `isSolvable`: the two agree on every weekend
  // column, but a special is deliberately unsolvable (E4/E5) while still being
  // a voice row with a real target. Reading `isSolvable` here would silently
  // drop the over-target warning on every special column.
  const target = hasTarget(row, column) ? row.target : null;
  const overflow = target != null && memberIds.length > target;
  const mismatchedSet = new Set(mismatched);
  const undeclaredSet = new Set(undeclared);

  // E13 + P10, split. A violation the admin overrode renders as a NAMED
  // exception; one they did not renders as a refusal still to be fixed. Both are
  // computed over every occupant.
  const ruleOf = (id: string) => violations.get(violationKey(row.id, id)) ?? null;
  const seatedRules = memberIds
    .map((id) => ({ id, v: ruleOf(id) }))
    .filter((x): x is { id: string; v: SeatedViolation } => x.v !== null);
  const flagged = seatedRules.filter((x) => !x.v.overridden);
  const overridden = seatedRules.filter((x) => x.v.overridden);

  const endpoint: MoveOccupantEndpoint = { rowId: row.id, columnId: column.columnId };
  const isDropTarget = drag.activeDropKey === cellKey(column.columnId, row.id);

  /**
   * The cell's own action, and the ONE place a pick takes it over (DD12).
   *
   * With a member marked, activating a cell PLACES them here — the shipped
   * "open the candidate picker" is suppressed for the duration, deliberately and
   * against tests that pinned it. Anything else would make the target ambiguous:
   * the admin has said which person is moving, so the next cell they activate is
   * a destination, not a list to browse.
   */
  const activate = () => {
    if (mutationLocked) return;
    if (pick.source) {
      pick.onPlace(endpoint);
      return;
    }
    onOpen();
  };

  return (
    <div
      // NOT `role="button"` any more, and that is what T5 needed.
      //
      // A cell holds interactive children — "Copiar a todo el mes" and a
      // focusable chip per occupant. `button` takes presentational
      // children, so all of those were being flattened away by assistive tech,
      // and a chip's Enter was swallowed by this element's own key handler
      // before it could ever mean "marcar para mover". A `group` labelled with
      // its seat and date describes what this box actually is: a named
      // container of controls. `aria-disabled` is supported there; the one
      // property `group` does NOT take is `aria-expanded`, which moved onto the
      // control that does the expanding — see the overlay button below.
      //
      // The cell's own activation moved to the transparent full-bleed button
      // below — a real `<button>`, so Enter and Space are the browser's, not a
      // hand-rolled imitation.
      role="group"
      aria-label={`${row.label} — ${column.date}`}
      // Focusable but NOT tabbable: `closePicker` hands focus back to this
      // element by attribute lookup, which needs `-1`, while the tab order
      // belongs to the controls inside.
      tabIndex={-1}
      aria-disabled={mutationLocked ? "true" : undefined}
      // KEPT as the pointer path: a click anywhere in the box that is not one of
      // the controls means the cell itself. The overlay button stops its own
      // click from arriving here twice.
      onClick={activate}
      // The whole cell is the drop target — cell granularity, never seat-slot
      // granularity. `onDragOver` is what decides whether this cell accepts the
      // drop at all (it `preventDefault`s only when the gate permits the move),
      // so a refused cell never reaches `onDrop`.
      onDragOver={(e) => drag.onCellDragOver(e, endpoint)}
      onDragLeave={() => drag.onCellDragLeave(endpoint)}
      onDrop={(e) => drag.onCellDrop(e, endpoint)}
      data-drop-target={isDropTarget ? "true" : undefined}
      data-row-id={row.id}
      data-date={column.date}
      data-column-id={column.columnId}
      data-active={active ? "true" : undefined}
      className={`relative min-h-[44px] ${minWClass} rounded-lg border px-2 py-1.5 ${DENSE_CELL} transition-colors ${
        overflow ? "border-warning-fg/40 bg-warning-fg/5" : "border-accent/15 hover:border-accent/40"
      } ${mutationLocked ? "cursor-not-allowed opacity-50" : "cursor-pointer"} ${active ? "ring-2 ring-accent ring-offset-2 ring-offset-surface-base" : ""} ${
        isDropTarget ? "border-accent bg-accent/10" : ""
      }`}
    >
      {/*
        The cell's activation, as a real button — invisible, full bleed, and
        BEHIND everything else. It changes nothing visually (the content sits on
        top of it, so a pointer still hits the chips first) and it is what
        puts the cell in the tab order with a name and a role instead of a bare
        focusable div.
      */}
      <button
        type="button"
        data-cell-action
        disabled={mutationLocked}
        onClick={(e) => {
          e.stopPropagation();
          activate();
        }}
        aria-label={
          pick.source && pick.memberName
            ? `Colocar a ${pick.memberName} en ${row.label} — ${column.date}`
            : `Candidatos para ${row.label} — ${column.date}`
        }
        // ON THE CONTROL THAT EXPANDS, not on the cell: `aria-expanded` is a
        // property of the thing you activate to reveal the picker, and `group`
        // does not support it at all in ARIA 1.2 (jsx-a11y says so out loud).
        // Still emitted ONLY where it says something — `aria-expanded={active}`
        // once printed "collapsed" on all ~60 cells of a ten-column month.
        aria-expanded={active ? true : undefined}
        className="press-none absolute inset-0 rounded-lg disabled:cursor-not-allowed"
      />
      {/*
        `relative` is load-bearing: the overlay above is positioned, so without
        it this static content would paint UNDER the button and nothing inside
        would be clickable.
      */}
      <div className="relative">
        <div className="flex flex-wrap gap-1">
          {memberIds.length === 0 && (
            <span className="font-body text-[13px] text-ink-dim">Sin asignar</span>
          )}
          {memberIds.map((id, index) => {
            // Finding 1: `duplicates` is keyed by member alone across the whole
            // date, so a member flagged for a same-category conflict (e.g.
            // Lead+BGV) must NOT also light up on an unrelated row (e.g. Bass)
            // just because they happen to appear in `duplicates` at all —
            // voz + instrumento for a member marked «Canta y toca a la vez» is
            // legitimate and must never be flagged (ADR-0078). Only flag when
            // THIS row's id is among the rows that hold the duplicate.
            const isDuplicate = duplicates.get(id)?.includes(row.id) ?? false;
            const tipoMismatch = mismatchedSet.has(id);
            const ruleBroken = ruleOf(id)?.overridden === false;
            // Past the target: one of the seats the amber warning below is about.
            const overTarget = target != null && index >= target;
            const dragging =
              drag.source?.memberId === id &&
              drag.source.rowId === row.id &&
              drag.source.columnId === column.columnId;
            const source: MoveOccupantSource = { rowId: row.id, columnId: column.columnId, memberId: id };
            const marked =
              pick.source?.memberId === id &&
              pick.source.rowId === row.id &&
              pick.source.columnId === column.columnId;
            const pickChip = () => {
              if (pick.enabled) pick.onPickOccupant(source);
            };
            // DD10 lets a member sit twice in one cell, and every occupant now
            // renders (ADR-0045), so the bare id is not a unique key — two
            // chips sharing one left a stale copy on screen after one left.
            // Counting earlier copies of the SAME id, not the index, keeps
            // every other member's chip on its own element when a copy leaves.
            const occurrence = memberIds.slice(0, index).filter((m) => m === id).length;
            const pinKinds = pinConflicts?.get(pinSeatKey({ columnId: column.columnId, rowId: row.id, memberId: id, occurrence })) ?? [];
            return (
              <span
                key={`${id}#${occurrence}`}
                // T4 — the drag SOURCE, and T5's pick source — for EVERY
                // occupant, the ones past `target` included (ADR-0045). DD11's
                // picker-row anchor stays as the touch route, not as the only
                // handle an over-target occupant has.
                //
                // A `role="button"` SPAN, not a `<button>`, and the difference is
                // the drag: this element carries `draggable` + `onDragStart`, and
                // native drag from a `<button>` is inconsistent across engines —
                // changing the tag would put T4's shipped interaction at risk to
                // buy nothing. The cell above is no longer `role="button"`, so
                // nothing flattens this one away, and its Enter/Space is handled
                // here rather than swallowed by an ancestor. Same idiom as
                // `CandidateRow`'s own row.
                role="button"
                tabIndex={pick.enabled ? 0 : -1}
                aria-disabled={pick.enabled ? undefined : "true"}
                // The NAME is the action, because the action is what a button's
                // name is for; the member is named inside it, and the ⚠ the sighted
                // chip carries is spelled out rather than dropped. It describes
                // the KEYBOARD activation, which is the one this role implies and
                // the one assistive tech performs.
                aria-label={`${marked ? "Cancelar el movimiento de" : "Marcar para mover a"} ${memberName(id)}${
                  isDuplicate || ruleBroken ? " (conflicto)" : ""
                }${tipoMismatch ? " (Tipo no permitido)" : ""}${pinKinds.map((k) => PIN_CONFLICT_ARIA[k]).join("")}${
                  undeclaredSet.has(id) ? " (instrumento no declarado)" : ""
                }${overTarget ? " (por encima del objetivo)" : ""}`}
                // NO `onClick`, deliberately (user ruling, 2026-08-06). A pointer
                // click on a name keeps doing exactly what it always has: it
                // falls through to the cell, which opens the picker — or places
                // a pick in progress, like any other part of the cell. Marking
                // from the chip is a KEYBOARD affordance only; a mouse marks
                // from the picker-row anchor or simply drags, and touch is the
                // picker row's job regardless (DD8 — this chip is ~20px).
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  e.stopPropagation();
                  pickChip();
                }}
                draggable={drag.enabled}
                onDragStart={(e) => {
                  // The cell is not draggable, so nothing competes for this event
                  // — stopped anyway so a future draggable ancestor cannot start a
                  // second drag from the same gesture.
                  e.stopPropagation();
                  drag.onOccupantDragStart(e, source);
                }}
                onDragEnd={drag.onOccupantDragEnd}
                data-occupant={id}
                data-over-target={overTarget ? "true" : undefined}
                data-picked={marked ? "true" : undefined}
                data-highlighted={highlightMemberId === id ? "true" : undefined}
                // Legibility pass — the member chip is the thing the admin
                // actually reads across the whole month, and `text-[10px]` was
                // the smallest type on the surface. One step up, to `text-xs`.
                //
                // Precedence: a conflict (red) outranks a Tipo mismatch, which
                // shares its tint with a pin conflict («Solo llenar vacíos»), which
                // outranks being past the target — the `+N`'s old amber border
                // and fill, so the extra seat reads as the warning it is. The
                // TEXT stays `text-ink-muted`: the `+N`'s `text-warning-strong`
                // is ~3.5:1 on that fill in the light theme, and the name is the
                // point (ADR-0045).
                className={`rounded-full border px-2.5 py-1 ${DENSE_CHIP} font-body text-sm font-semibold text-ink ${CARD_STYLE.longText} ${
                  isDuplicate || ruleBroken
                    ? "border-negative-strong/50 bg-negative-strong/10"
                    : tipoMismatch || pinKinds.length > 0
                      ? "border-warning-strong/50 bg-warning-strong/10"
                      : overTarget
                        ? "border-warning-fg/40 bg-warning-fg/10"
                        : "border-accent/25 bg-accent/10"
                } ${drag.enabled ? "cursor-grab" : "cursor-not-allowed"} ${dragging ? "opacity-30" : ""} ${
                  marked ? "ring-2 ring-accent" : ""
                } ${
                  // An OUTLINE, not the ring: the ring already means "marked to move", and
                  // a highlighted member who is also marked must still read as both.
                  highlightMemberId === id ? "outline outline-2 outline-offset-1 outline-accent" : ""
                }`}
              >
                {memberName(id)}
                {(isDuplicate || ruleBroken) && " ⚠"}
              </span>
            );
          })}
        </div>
        {/* Finding 6: the brief says a solvable cell over target "warns and
            still accepts" — an amber border alone carries no words, so make
            the warning legible as Spanish text, not just a color. */}
        {/* A short «3/2» on screen (the amber cell already says "something is off"); the
            whole sentence stays in the DOM for assistive tech and as the tooltip. Three
            uppercase lines of it, on every camp set, buried the names it was about. */}
        {overflow && (
          <p
            title="Por encima del objetivo — se acepta de todos modos"
            className="mt-1 font-body text-xs text-warning-strong"
          >
            <span aria-hidden="true">{memberIds.length}/{target} · sobre el objetivo</span>
            <span className="sr-only">Por encima del objetivo — se acepta de todos modos</span>
          </p>
        )}
        {/* E13 — a seated person a hard rule now refuses. Named in words, not just
            a red border: the admin has to know WHICH rule to go and look at, and
            the fix (open the cell, toggle them off) is only obvious once they do.
            `evaluate`'s self-exemption is what keeps that toggle-off possible. */}
        {flagged.map((x) => (
          <p key={x.id} className={`font-body text-xs text-negative-fg ${CARD_STYLE.longText}`}>
            ⚠ {memberName(x.id)}: {x.v.reason}
          </p>
        ))}
        {/* P10 — the persistent marker. An override is a deliberate exception, so
            E13 stops re-flagging it; this is what keeps it VISIBLE rather than
            silent, and it names the rule that was set aside. */}
        {overridden.map((x) => (
          <p key={x.id} className={`font-body text-xs text-warning-strong ${CARD_STYLE.longText}`}>
            Regla anulada — {memberName(x.id)}: {x.v.reason}
          </p>
        ))}
        {/* Seated, but «Tipo» no longer allows this seat. Since ADR-0029 clearing
            Tipo is how an admin takes someone off the roster, and nothing
            re-examines the months already planned — so without this the person
            simply stays here, silently. Named rather than tinted alone: the
            colour says something is wrong, the line says who and what to do. */}
        {mismatched.map((id) => (
          <p key={`tipo-${id}`} className={`font-body text-xs text-warning-strong ${CARD_STYLE.longText}`}>
            ⚠ {memberName(id)}: su Tipo ya no incluye {TYPE_LABEL[row.category]} — ábrelo para quitarlo
          </p>
        ))}
        {/* Seated, but does not DECLARE this instrument (spec §7). Its own line,
            separate from the Tipo one: two questions, two answers. */}
        {undeclared.map((id) => (
          <p key={`instr-${id}`} className={`font-body text-xs text-warning-strong ${CARD_STYLE.longText}`}>
            ⚠ {memberName(id)}: no declara {row.label} — revísalo en Personas (super admin)
          </p>
        ))}
        {/* «Solo llenar vacíos» (spec §3.3): what a seat about to be pinned contradicts. The pin
            wins, so this informs and never blocks (E3). */}
        {memberIds.flatMap((id, index) => {
          const occurrence = memberIds.slice(0, index).filter((x) => x === id).length;
          const kinds = pinConflicts?.get(pinSeatKey({ columnId: column.columnId, rowId: row.id, memberId: id, occurrence })) ?? [];
          return kinds.map((k) => (
            <p key={`pin-${id}-${occurrence}-${k}`} className={`font-body text-xs text-warning-strong ${CARD_STYLE.longText}`}>
              ⚠ {memberName(id)}: {PIN_CONFLICT_LINE[k](row.label)}
            </p>
          ));
        })}
        {unfilled && (
          <p className="font-body text-[13px] text-warning-strong">Sin cubrir</p>
        )}
        {unfilled && unfilledReason && (
          <p className={`font-body text-xs text-warning-strong ${CARD_STYLE.longText}`}>{unfilledReason}</p>
        )}
        {/* Only on the cell being edited: on every instrument cell it was 36 copies of the same
            words in one month, for an action taken a few times a year. */}
        {onCopy && active && memberIds.length > 0 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (!mutationLocked) onCopy();
            }}
            disabled={mutationLocked}
            className="mt-1 font-body text-xs font-semibold text-ink-muted/70 hover:text-ink-muted"
          >
            Copiar a todo el mes
          </button>
        )}
      </div>
    </div>
  );
}

// ── Candidate picker row ─────────────────────────────────────────────────────

function CandidateRow({
  candidate,
  selected,
  mutationLocked,
  picked,
  onToggle,
  onOverride,
  onPickSource,
}: {
  candidate: RankedCandidate;
  selected: boolean;
  mutationLocked: boolean;
  /** DD12 — this row's member is the one currently marked for moving. */
  picked: boolean;
  onToggle: (id: string) => void;
  /** P10 — seat this rule-blocked candidate anyway. */
  onOverride: (id: string) => void;
  /** DD11 — mark this SEATED member as the source of a move. */
  onPickSource: (id: string) => void;
}) {
  // TWO refusals, read as two predicates and never as `eligible` (which folds
  // in availability and belongs to the filler alone — see `toggleCandidate`).
  const blocked = mutationLocked || !!candidate.blockedReason || !!candidate.ruleBlockedReason;
  // Only a RULE block is overridable: a same-category double is a data error,
  // not a judgement call.
  //
  // `!selected` is a BACKSTOP, not the enforcement. A seated member is exempted
  // by `evaluate` itself (E6/P9's self-exemption in `ruleEnforcement.ts`), so
  // their `ruleBlockedReason` is already `null` and this expression is already
  // false — deleting `!selected` fails no test. What actually keeps a rule hard
  // is `blocked` below: neutering it fails six. `!selected` stays as a local
  // statement of intent, one term wide.
  const overridable = !!candidate.ruleBlockedReason && !candidate.blockedReason && !selected;
  return (
    <li
      role="button"
      tabIndex={blocked ? -1 : 0}
      aria-disabled={blocked ? "true" : undefined}
      title={mutationLocked ? "Espera a que termine la operación pendiente." : candidate.blockedReason ?? candidate.ruleBlockedReason ?? undefined}
      onClick={() => {
        if (!blocked) onToggle(candidate.id);
      }}
      onKeyDown={(e) => {
        // THE ROW ITSELF, never a control inside it. This row is `role="button"`
        // and holds two nested buttons; a keystroke aimed at one of them bubbles
        // here, and this handler `preventDefault`s the button's own activation
        // and runs the row's action instead. For a SEATED member that action is
        // the REMOVAL branch of `onToggle`, so Enter on "Marcar para mover"
        // un-seated the person it was meant to mark — a destructive keyboard
        // path on the anchor touch and keyboard users move people with. Guarded here
        // rather than with a `stopPropagation` on each button so the whole class
        // is closed, including "Asignar de todos modos" (safe today only because
        // it renders exclusively while `blocked` short-circuits this handler).
        if (e.target !== e.currentTarget) return;
        if (blocked) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onToggle(candidate.id);
        }
      }}
      className={`flex min-h-[54px] min-w-0 items-center gap-3 border-b border-ink/[0.10] py-2 transition-colors ${
        blocked
          ? "cursor-not-allowed opacity-50"
          : "cursor-pointer hover:bg-accent/[0.055]"
      }`}
      data-selected={selected ? "true" : undefined}
      // The seated state is the check at the left (aria-hidden) — this is what tells a reader.
      aria-pressed={selected}
    >
      {/* The pick is a check at the left, never a filled box: the row IS the control. */}
      <span aria-hidden="true" className="flex w-5 shrink-0 justify-center text-accent">
        {selected && (
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12l5 5 9-10" />
          </svg>
        )}
      </span>
      <div className="min-w-0 flex-1">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className={`font-body text-[15px] font-semibold ${selected ? "text-ink" : "text-ink-muted"} ${CARD_STYLE.longText}`}>{candidate.name}</span>
        <div className="flex shrink-0 items-center gap-2 font-body text-[13px]">
          {!candidate.available && (
            <span className="text-warning-strong">
              No disponible
            </span>
          )}
          {candidate.undeclared && (
            <span className="text-warning-strong">
              Sin declarar
            </span>
          )}
          {candidate.alreadyAssigned && (
            <span className="text-ink-dim">
              Ya asignado
            </span>
          )}
        </div>
      </div>
      <div className="mt-1 flex items-center gap-2">
        <div className="flex gap-0.5" aria-hidden="true">
          {candidate.recent.map((served, i) => (
            <span key={i} className={`h-1.5 w-3 rounded-sm ${served ? "bg-accent/70" : "bg-mono-700"}`} />
          ))}
        </div>
        {/*
          LABELLED, and never a bare number. `rankCandidates` reads this out of
          `computeParticipation` (`candidateRanking.ts`) — literally the counter
          the participation rail renders — but over a DIFFERENT set of services:
          `unionRoles` here (the ranking lookback plus every draft on this grid,
          including columns that will never be created), and the month's saved
          services plus only the CREATABLE drafts in the rail
          (`plannerParticipationRoles`). Since the rail sits in the gutter beside
          this picker, the same admin now reads two numbers for one person that
          legitimately disagree. The arithmetic is right on both sides — they
          answer different questions — so the fix is to stop the smaller one from
          posing as the other's total.
        */}
        <span
          className="font-body text-xs text-ink-dim"
          title="Carga que ordena esta lista: el historial reciente más todo lo asignado en esta cuadrícula. No es el total de Participaciones, que cuenta el mes y solo los servicios que se van a crear."
        >
          Carga para ordenar: {candidate.load}
        </span>
      </div>
      {candidate.blockedReason && (
        <p className="mt-1 font-body text-xs text-negative-fg">{candidate.blockedReason}</p>
      )}
      {candidate.ruleBlockedReason && (
        <p className="mt-1 font-body text-xs text-negative-fg">{candidate.ruleBlockedReason}</p>
      )}
      {/*
        P10 — the override, as a SEPARATE, secondary action.

        The row above stays inert while blocked, so this button is the only way
        to seat a rule-blocked person: two distinct interactions, and neither
        one is the mis-click that seats exactly the pair a rule exists to keep
        apart. `stopPropagation` is belt-and-braces (the row's own handler
        already returns early while blocked) — it keeps the button working if
        that guard is ever loosened, instead of firing both paths.

        Only a human reaches this. `fillColumn` has no path to it at all.
      */}
      {overridable && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (!mutationLocked) onOverride(candidate.id);
          }}
          disabled={mutationLocked}
          className="mt-1.5 min-h-[44px] w-full rounded-full border border-warning-fg/40 px-3 font-body text-xs font-semibold text-warning-strong hover:bg-warning-fg/10"
        >
          Asignar de todos modos
        </button>
      )}
      {/*
        DD11 — the source anchor: the touch and keyboard route to moving a
        seated member, since the ~20px chip is not a 44px touch target. (It was
        once also the ONLY handle an over-target occupant had, while the cell
        showed `slice(0, target)` behind a `+N` — ADR-0045 gave those a chip.)

        **Deliberately OUTSIDE the `blocked` guard above.** `blocked` answers
        "may this member be SEATED here", which is a question about the target
        and belongs to `moveGate`. A source has no eligibility question — and the
        occupant who most needs relocating is precisely the one `blocked` refuses:
        someone over the target who also holds a same-category double would
        otherwise have no touch anchor anywhere in this UI. `mutationLocked` is the one
        condition that does disable it, because nothing may be written at all
        while it holds.

        Rendered on `selected` — a member already seated in THIS cell. Not on a
        candidate row, which is the column-scoped "traer aquí" DD12 rejected for
        being unable to reach a cross-service move.

        `min-h-[44px] w-full` is DD8's touch floor: this anchor, not the ~20px
        chip, is what the iOS wrap taps.
      */}
      {selected && (
        <button
          type="button"
          data-pick-source={candidate.id}
          onClick={(e) => {
            e.stopPropagation();
            onPickSource(candidate.id);
          }}
          disabled={mutationLocked}
          className={`mt-1.5 min-h-[44px] w-full rounded-full border px-3 font-body text-xs font-semibold disabled:opacity-50 ${
            picked
              ? "border-accent bg-accent/10 text-accent"
              : "border-accent/25 text-ink-muted/70 hover:border-accent"
          }`}
        >
          {picked ? "Cancelar el movimiento" : "Marcar para mover"}
        </button>
      )}
      </div>
    </li>
  );
}

// ── Add row form ─────────────────────────────────────────────────────────────

function AddRowForm({
  placeholder,
  onAdd,
  disabled = false,
}: {
  placeholder: string;
  onAdd: (name: string) => string | null;
  disabled?: boolean;
}) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const rejected = onAdd(value);
        setError(rejected);
        if (!rejected) setValue("");
      }}
      className="flex flex-col gap-1"
    >
      <div className="flex gap-1.5">
        <input
          value={value}
          disabled={disabled}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError(null);
          }}
          placeholder={placeholder}
          className="min-h-[44px] flex-1 rounded-lg border border-accent/20 bg-transparent px-3 py-2 font-body text-xs focus:border-accent focus:outline-none"
        />
        <Button variant="secondary" size="md"
          type="submit"
          disabled={disabled}
          className="shrink-0"
        >
          Añadir
        </Button>
      </div>
      {error && <p className="font-body text-[11px] text-negative-fg">{error}</p>}
    </form>
  );
}
