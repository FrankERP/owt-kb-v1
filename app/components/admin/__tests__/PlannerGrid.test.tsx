/** @vitest-environment jsdom */
// `PlannerGrid` renders the month grid `plannerModel` (Task 2) computes and
// decides nothing itself. Every test here exists because a specific, verified
// failure was found in nine rounds of adversarial review of the plan this
// implements (docs/superpowers/plans/2026-07-29-planner-grid.md) — see the
// numbered list in `task-3-brief.md` and the file header comment in
// `PlannerGrid.tsx`.
import { fireEvent, render, cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import PlannerGrid, { type PlannerGridProps, type SolveDiagnostics } from "../PlannerGrid";
import { CueDialogProvider } from "../../ui/CueDialogProvider";
import {
  buildColumns,
  buildRows,
  type GridCell,
  type GridColumn,
  type GridRow,
  type SolverConfig,
} from "../plannerModel";
import type { RankMember } from "../candidateRanking";
import { ruleContextForTarget } from "../serviceRuleContext";
import type { TargetPreflight } from "../serviceReadiness";
import type { ParticipantRole } from "@/app/utils/computeParticipation";

type InputGridCell = GridCell | {
  date: string;
  rowId: string;
  memberIds: string[];
  origin: GridCell["origin"];
  overrides?: string[];
  overrideReasons?: Record<string, string>;
};

type PlannerGridTestOverrides = Omit<Partial<PlannerGridProps>, "cells"> & {
  cells?: InputGridCell[];
};

afterEach(() => cleanup());

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const ROWS: GridRow[] = buildRows();

const SUNDAY_ONLY: GridColumn[] = buildColumns({
  sundayDates: ["2026-08-09"],
  activeSatDates: [],
});

const WEEKEND: GridColumn[] = buildColumns({
  sundayDates: ["2026-08-09"],
  activeSatDates: ["2026-08-08"],
});

// 2026-08-12 is a Wednesday — a weekday special (E2), no weekend column on it.
const SPECIAL_ONLY: GridColumn[] = buildColumns({
  sundayDates: [],
  activeSatDates: [],
  specials: [{ date: "2026-08-12", name: "Vigilia" }],
});

const members: RankMember[] = [
  { _id: "m1", member_name: "Frank", memberType: ["voz"] },
  { _id: "m2", member_name: "Gali", memberType: ["voz"] },
  { _id: "m3", member_name: "Lia", memberType: ["voz"] },
  { _id: "m4", member_name: "Mau", memberType: ["voz"] },
  { _id: "d1", member_name: "Seba", memberType: ["instrumento"] },
  { _id: "d2", member_name: "Tito", memberType: ["instrumento"] },
  { _id: "d3", member_name: "Fredy", memberType: ["instrumento"] },
  { _id: "f1", member_name: "Rene", memberType: ["foh"] },
];

function baseProps(overrides: PlannerGridTestOverrides = {}): PlannerGridProps {
  const columns = overrides.columns ?? SUNDAY_ONLY;
  const cells = (overrides.cells ?? []).map((cell): GridCell => {
    if ("columnId" in cell) return cell;
    const column = columns.find((candidate) => candidate.date === cell.date);
    if (!column) throw new Error(`no test column for ${cell.date}`);
    return {
      columnId: column.columnId,
      rowId: cell.rowId,
      occupants: cell.memberIds.map((memberId) => ({ memberId })),
      origin: cell.origin,
      overrides: cell.overrides,
      overrideReasons: cell.overrideReasons,
    };
  });
  return {
    rows: ROWS,
    members,
    savedWindow: [],
    preflightFor: () => null,
    createBlockFor: () => null,
    // P3 is required in create mode, so every fixture has to say something. The
    // permissive answer is the default; the P3 case overrides it with a
    // create-blocked column built from the real `cellsToDrafts` authority.
    canReceive: () => true,
    skipped: new Set(),
    unresolvedNames: [],
    unfilled: [],
    onCellsChange: vi.fn(),
    onRowsChange: vi.fn(),
    onToggleSkip: vi.fn(),
    onAuto: vi.fn(),
    autoState: { pending: false, error: null, disabledReason: null },
    diagnostics: null,
    ...overrides,
    columns,
    cells,
  };
}

/** The interactive cell root for an exact (rowId, date) pair. */
function cellFor(container: HTMLElement, rowId: string, date: string): HTMLElement {
  const el = container.querySelector(`[data-row-id="${rowId}"][data-date="${date}"]`);
  if (!el) throw new Error(`cell not found for rowId=${rowId} date=${date}`);
  return el as HTMLElement;
}

function cellForColumn(container: HTMLElement, rowId: string, columnId: string): HTMLElement {
  const el = container.querySelector(`[data-row-id="${rowId}"][data-column-id="${columnId}"]`);
  if (!el) throw new Error(`cell not found for rowId=${rowId} columnId=${columnId}`);
  return el as HTMLElement;
}

/**
 * The candidate picker's <li> for a given name. Once a member is seated
 * anywhere, their name also renders as an occupant chip inside a grid cell,
 * so a bare `getByText` is ambiguous — this always resolves to the roster
 * row (the only occurrence that is an `<li>`).
 */
function candidateLi(name: string): HTMLLIElement {
  const li = screen
    .getAllByText(name)
    .map((el) => el.closest("li"))
    .find((el): el is HTMLLIElement => el !== null);
  if (!li) throw new Error(`candidate <li> not found for ${name}`);
  return li;
}

describe("PlannerGrid — shape", () => {
  it("isolates same-date columns by columnId", () => {
    const columns: GridColumn[] = [
      { columnId: "role-a", date: "2026-08-12", type: "special_role", serviceName: "Vigilia", countsForFairness: false },
      { columnId: "role-b", date: "2026-08-12", type: "special_role", serviceName: "Retiro", countsForFairness: false },
    ];
    const cells: GridCell[] = [
      { columnId: "role-a", rowId: "lead", occupants: [{ memberId: "m1" }], origin: "manual" },
      { columnId: "role-b", rowId: "lead", occupants: [{ memberId: "m2" }], origin: "manual" },
    ];
    const onCellsChange = vi.fn();
    const { container } = render(<PlannerGrid {...baseProps({ columns, cells, onCellsChange })} />);
    expect(within(cellForColumn(container, "lead", "role-a")).getByText("Frank")).toBeTruthy();
    expect(within(cellForColumn(container, "lead", "role-b")).getByText("Gali")).toBeTruthy();

    fireEvent.click(cellForColumn(container, "lead", "role-b"));
    fireEvent.click(candidateLi("Lia"));
    const next = onCellsChange.mock.calls[0][0] as GridCell[];
    expect(next.find((cell) => cell.columnId === "role-a")?.occupants.map((o) => o.memberId)).toEqual(["m1"]);
    expect(next.find((cell) => cell.columnId === "role-b")?.occupants.map((o) => o.memberId)).toEqual(["m2", "m3"]);
  });

  it("renders rows from props and columns from props", () => {
    render(<PlannerGrid {...baseProps()} />);
    expect(screen.getByText("Lead")).toBeTruthy();
    expect(screen.getByText("BGV")).toBeTruthy();
    expect(screen.getByText("Coro")).toBeTruthy();
    expect(screen.getByText("Drums")).toBeTruthy();
    expect(screen.getByText("9")).toBeTruthy(); // the day-of-month for 2026-08-09
  });

  it("the grid scroller carries overflow-x-auto and every column carries a min-w class", () => {
    const { container } = render(<PlannerGrid {...baseProps({ columns: WEEKEND })} />);
    const scroller = container.querySelector(".overflow-x-auto");
    expect(scroller).toBeTruthy();
    const minWEls = container.querySelectorAll('[class*="min-w-\\["]');
    expect(minWEls.length).toBeGreaterThan(0);
  });

  it("has no scroll region nested inside another (checked on BOTH axes — this scroller is overflow-x-auto, not overflow-y-auto)", () => {
    const cells: InputGridCell[] = [{ date: "2026-08-09", rowId: "lead", memberIds: ["m1"], origin: "manual" }];
    const { container } = render(<PlannerGrid {...baseProps({ cells })} />);
    // Open the candidate picker too, so an overflow-y-auto scroller (the
    // roster list) exists simultaneously — otherwise this test would pass
    // vacuously with only the grid's overflow-x-auto scroller present.
    fireEvent.click(cellFor(container, "lead", "2026-08-09"));
    const scrollers = Array.from(container.querySelectorAll(".overflow-x-auto, .overflow-y-auto"));
    expect(scrollers.length).toBeGreaterThan(1);
    for (const outer of scrollers) {
      for (const inner of scrollers) {
        if (outer !== inner) expect(outer.contains(inner)).toBe(false);
      }
    }
  });

  it("a Saturday column still renders the Coro row label, and both column headers render", () => {
    render(<PlannerGrid {...baseProps({ columns: WEEKEND })} />);
    expect(screen.getByText("Coro")).toBeTruthy();
    expect(screen.getByText("Domingo")).toBeTruthy();
    expect(screen.getByText("Sábado")).toBeTruthy();
  });

  it("a Saturday column renders no interactive Coro cell (D11 — rowAppliesTo, not just isSolvable)", () => {
    const { container } = render(<PlannerGrid {...baseProps({ columns: WEEKEND })} />);
    expect(container.querySelector('[data-row-id="coro"][data-date="2026-08-08"]')).toBeNull();
    expect(container.querySelector('[data-row-id="coro"][data-date="2026-08-09"]')).toBeTruthy();
  });

  it("a special column header reads 'Especial', never 'Sábado' — the old ternary labelled every non-Sunday column Sábado", () => {
    render(<PlannerGrid {...baseProps({ columns: SPECIAL_ONLY })} />);
    expect(screen.getByText("Especial")).toBeTruthy();
    expect(screen.queryByText("Sábado")).toBeNull();
    expect(screen.queryByText("Domingo")).toBeNull();
  });
});

describe("PlannerGrid — Domingos unchecked (D9)", () => {
  // An EMPTY Sunday selection, which is how `MonthGenerator` says this now
  // that `includeSundays` is gone (Task 5 fix pass, Finding 4). The Sunday
  // 2026-08-09 still exists for the solve — but only in `sundayDatesFull`,
  // which never reaches `buildColumns` and so is not this file's business;
  // the assertions below (no Sunday column, Auto still enabled) are unchanged.
  const satOnly = buildColumns({ sundayDates: [], activeSatDates: ["2026-08-08"] });

  it("Auto is ENABLED, produces Saturday cells, and renders no Sunday column", () => {
    const cells: InputGridCell[] = [{ date: "2026-08-08", rowId: "lead", memberIds: ["m1"], origin: "auto" }];
    const { container } = render(<PlannerGrid {...baseProps({ columns: satOnly, cells })} />);
    expect(screen.queryByText("Domingo")).toBeNull();
    expect(screen.getByText("Sábado")).toBeTruthy();
    expect(container.querySelector('[data-row-id="lead"][data-date="2026-08-09"]')).toBeNull();
    expect(container.querySelector('[data-row-id="lead"][data-date="2026-08-08"]')).toBeTruthy();
    const autoButton = screen.getByRole("button", { name: /auto-asignar/i }) as HTMLButtonElement;
    expect(autoButton.disabled).toBe(false);
  });
});

describe("PlannerGrid — cell density (D7, amended by ADR-0045)", () => {
  it("a normally-staffed Sunday (L2/B3/C3) shows every name, none of them flagged", () => {
    // Eight DISTINCT people, matching the solver's own invariant that nobody
    // holds two voice slots on one service (fact 4) — the fixture would be
    // self-contradictory (and would trip the duplicate-surfacing flag,
    // testing the wrong thing) if any of Lead/BGV/Coro overlapped here.
    const cells: InputGridCell[] = [
      { date: "2026-08-09", rowId: "lead", memberIds: ["v1", "v2"], origin: "auto" },
      { date: "2026-08-09", rowId: "bgv", memberIds: ["v3", "v4", "v5"], origin: "auto" },
      { date: "2026-08-09", rowId: "coro", memberIds: ["v6", "v7", "v8"], origin: "auto" },
    ];
    const { container } = render(<PlannerGrid {...baseProps({ cells })} />);
    expect(screen.queryByText(/^\+\d/)).toBeNull();
    expect(container.querySelector("[data-over-target]")).toBeNull();
    expect(screen.queryByText(/por encima del objetivo/i)).toBeNull();
    for (const id of ["v1", "v2", "v3", "v4", "v5", "v6", "v7", "v8"]) {
      expect(screen.getByText(id)).toBeTruthy(); // falls back to the bare id (not in `members`)
    }
  });

  it("above target, EVERY occupant is a named, draggable chip — no +N — and the extra one is marked (ADR-0045)", () => {
    // The shipped `+N` named nobody and had no drag handle: the admin could see
    // that Lead held one too many, but not who, and could not drag them out.
    const cells: InputGridCell[] = [
      { date: "2026-08-09", rowId: "lead", memberIds: ["m1", "m2", "m3"], origin: "auto" }, // target 2
    ];
    const { container } = render(<PlannerGrid {...baseProps({ cells })} />);
    const cellRoot = cellFor(container, "lead", "2026-08-09");
    expect(within(cellRoot).queryByText(/^\+\d/)).toBeNull();
    expect(within(cellRoot).queryByRole("button", { name: /ver \d+ más/i })).toBeNull();

    const chips = [...cellRoot.querySelectorAll<HTMLElement>("[data-occupant]")];
    expect(chips.map((c) => c.textContent)).toEqual(["Frank", "Gali", "Lia"]);
    for (const chip of chips) expect(chip.getAttribute("draggable")).toBe("true");

    // Only the seat PAST the target wears the over-target mark, in the tint and
    // in the accessible name — the amber cell alone says "one too many", this
    // says which.
    expect(chips.map((c) => c.getAttribute("data-over-target"))).toEqual([null, null, "true"]);
    expect(chips[2].className).toContain("bg-warning-fg/10");
    expect(chips[0].className).not.toContain("bg-warning-fg/10");
    // The name stays legible: the chip's text is ink (ADR-0070's Admin pass), the tint is the only warning.
    expect(chips[2].className).toContain("text-ink");
    expect(chips[2].className).not.toContain("text-warning-strong");
    expect(chips[2].getAttribute("aria-label")).toMatch(/Lia.*\(por encima del objetivo\)/);
    expect(chips[0].getAttribute("aria-label")).not.toMatch(/objetivo/);

    // Still never a `title` hover hint — the iOS build is a web wrap.
    expect(cellRoot.getAttribute("title")).toBeNull();
    for (const chip of chips) expect(chip.getAttribute("title")).toBeNull();
  });

  it("a SPECIAL column keeps the over-target warning — the P5 outcome `hasTarget` exists to protect", () => {
    // `isSolvable` is false for every row on a special (E4/E5). Gating the
    // warning on it — as this component once did — would silently drop the
    // amber over-target treatment on every special column.
    const cells: InputGridCell[] = [
      { date: "2026-08-12", rowId: "lead", memberIds: ["m1", "m2", "m3"], origin: "manual" }, // target 2
    ];
    const { container } = render(<PlannerGrid {...baseProps({ columns: SPECIAL_ONLY, cells })} />);
    const cellRoot = cellFor(container, "lead", "2026-08-12");
    expect(within(cellRoot).getByText(/por encima del objetivo/i)).toBeTruthy();
    expect(cellRoot.querySelectorAll("[data-occupant]")).toHaveLength(3);
    expect(cellRoot.querySelector('[data-occupant="m3"]')!.getAttribute("data-over-target")).toBe("true");
  });

  it("a special column renders an interactive Coro cell, unlike a Saturday (E18)", () => {
    const { container } = render(<PlannerGrid {...baseProps({ columns: SPECIAL_ONLY })} />);
    expect(container.querySelector('[data-row-id="coro"][data-date="2026-08-12"]')).not.toBeNull();
  });

  it("on a non-solvable row (Drums), TWO occupants render both names and no +N", () => {
    const cells: InputGridCell[] = [
      { date: "2026-08-09", rowId: "instrumento:Drums", memberIds: ["d1", "d2"], origin: "manual" },
    ];
    const { container } = render(<PlannerGrid {...baseProps({ cells })} />);
    const cellRoot = cellFor(container, "instrumento:Drums", "2026-08-09");
    expect(within(cellRoot).getByText("Seba")).toBeTruthy();
    expect(within(cellRoot).getByText("Tito")).toBeTruthy();
    expect(within(cellRoot).queryByText(/^\+\d/)).toBeNull();
    // `target: 1` is not a real threshold on an instrument row: nobody is "extra".
    expect(cellRoot.querySelector("[data-over-target]")).toBeNull();
    expect(within(cellRoot).queryByText(/por encima del objetivo/i)).toBeNull();
  });

  it("above target, a solvable cell still accepts a new occupant (D6) — no cell ever replaces", () => {
    const cells: InputGridCell[] = [
      { date: "2026-08-09", rowId: "lead", memberIds: ["m1", "m2", "m3"], origin: "auto" },
    ];
    const onCellsChange = vi.fn();
    const { container, unmount } = render(<PlannerGrid {...baseProps({ cells, onCellsChange })} />);
    fireEvent.click(
      within(cellFor(container, "lead", "2026-08-09")).getByRole("button", { name: /Candidatos para Lead/ }),
    );
    fireEvent.click(screen.getByText("Mau"));
    expect(onCellsChange).toHaveBeenCalledTimes(1);
    const next: GridCell[] = onCellsChange.mock.calls[0][0];
    const lead = next.find((c) => c.rowId === "lead" && c.columnId === SUNDAY_ONLY[0].columnId)!;
    expect(lead.occupants.map((o) => o.memberId).sort()).toEqual(["m1", "m2", "m3", "m4"].sort());

    // Extended (T1, acceptance 3): the SAME invariant from the OTHER side of
    // the threshold — a cell exactly AT target (2/2, nothing flagged yet, opened
    // by a plain click on the cell) must still ADD rather
    // than replace, and crossing into over-target for the FIRST time must
    // still render the existing amber "por encima del objetivo" treatment —
    // not a fresh code path that could silently skip it.
    unmount();
    const atTargetCells: InputGridCell[] = [
      { date: "2026-08-09", rowId: "lead", memberIds: ["m1", "m2"], origin: "auto" },
    ];
    const onCellsChangeAtTarget = vi.fn();
    const { container: atTargetContainer, unmount: unmountAtTarget } = render(
      <PlannerGrid {...baseProps({ cells: atTargetCells, onCellsChange: onCellsChangeAtTarget })} />,
    );
    expect(within(cellFor(atTargetContainer, "lead", "2026-08-09")).queryByText(/^\+\d/)).toBeNull();
    fireEvent.click(cellFor(atTargetContainer, "lead", "2026-08-09"));
    fireEvent.click(screen.getByText("Lia"));
    expect(onCellsChangeAtTarget).toHaveBeenCalledTimes(1);
    const atTargetNext: GridCell[] = onCellsChangeAtTarget.mock.calls[0][0];
    const leadAtTarget = atTargetNext.find((c) => c.rowId === "lead" && c.columnId === SUNDAY_ONLY[0].columnId)!;
    expect(leadAtTarget.occupants.map((o) => o.memberId).sort()).toEqual(["m1", "m2", "m3"].sort());
    unmountAtTarget();
    render(<PlannerGrid {...baseProps({ cells: atTargetNext })} />);
    expect(screen.getByText(/por encima del objetivo/i)).toBeTruthy();
  });

  it("an over-target solvable cell carries a Spanish text warning, not just a border color (Finding 6)", () => {
    const cells: InputGridCell[] = [
      { date: "2026-08-09", rowId: "lead", memberIds: ["m1", "m2", "m3"], origin: "auto" }, // target 2, +1
    ];
    const { container } = render(<PlannerGrid {...baseProps({ cells })} />);
    const cellRoot = cellFor(container, "lead", "2026-08-09");
    expect(within(cellRoot).getByText(/por encima del objetivo/i)).toBeTruthy();
  });

  it("a non-solvable Drums cell with two occupants never replaces a third addition", () => {
    const cells: InputGridCell[] = [
      { date: "2026-08-09", rowId: "instrumento:Drums", memberIds: ["d1", "d2"], origin: "manual" },
    ];
    const onCellsChange = vi.fn();
    const { container } = render(<PlannerGrid {...baseProps({ cells, onCellsChange })} />);
    fireEvent.click(cellFor(container, "instrumento:Drums", "2026-08-09"));
    fireEvent.click(screen.getByText("Fredy"));
    // Extended (T1): a replace-not-add regression could still leak a SECOND
    // `onCellsChange` call (an add followed by a corrective replace) and this
    // would read `calls[0][0]` as if nothing were wrong — pin the call count too.
    expect(onCellsChange).toHaveBeenCalledTimes(1);
    const next: GridCell[] = onCellsChange.mock.calls[0][0];
    const drums = next.find((c) => c.rowId === "instrumento:Drums")!;
    expect(drums.occupants.map((o) => o.memberId).sort()).toEqual(["d1", "d2", "d3"].sort());
  });
});

describe("PlannerGrid — ranking (D12)", () => {
  it("clicking a cell opens the ranked list, with `assigned` built from that date's whole column", () => {
    const cells: InputGridCell[] = [{ date: "2026-08-09", rowId: "lead", memberIds: ["m1"], origin: "manual" }];
    const { container } = render(<PlannerGrid {...baseProps({ cells })} />);
    fireEvent.click(cellFor(container, "bgv", "2026-08-09"));
    // Frank (m1) already holds a voz seat (Lead) on this date -> blocked in BGV.
    const frankRow = candidateLi("Frank");
    expect(frankRow.getAttribute("aria-disabled")).toBe("true");
  });

  it("a member who served recently sorts BELOW one who did not (fails if the saved window were empty)", () => {
    // The tie-break below load is `a.name.localeCompare(b.name, "es")`
    // (candidateRanking.ts:156). With every load at 0, alphabetical order
    // and load-driven order are indistinguishable UNLESS the recently-served
    // member is chosen to be alphabetically FIRST — "Anel" here has history,
    // "Zoe" does not, so a load-blind implementation (tie -> alphabetical)
    // would wrongly sort Anel before Zoe, and this assertion would catch it.
    const localMembers: RankMember[] = [
      { _id: "anel", member_name: "Anel", memberType: ["voz"] },
      { _id: "zoe", member_name: "Zoe", memberType: ["voz"] },
    ];
    const savedWindow: ParticipantRole[] = [
      {
        _type: "sunday_role",
        date: "2026-07-19",
        leads: [{ _id: "anel", member_name: "Anel" }],
        bgvs: [],
        chorus: [],
        instruments: [],
        foh: [],
      },
    ];
    const { container } = render(<PlannerGrid {...baseProps({ members: localMembers, savedWindow })} />);
    fireEvent.click(cellFor(container, "lead", "2026-08-09"));
    const items = screen.getAllByRole("button").filter((el) => el.tagName === "LI");
    const names = items.map((el) => el.textContent ?? "");
    const anelIdx = names.findIndex((n) => n.includes("Anel"));
    const zoeIdx = names.findIndex((n) => n.includes("Zoe"));
    expect(zoeIdx).toBeGreaterThanOrEqual(0);
    expect(anelIdx).toBeGreaterThan(zoeIdx);
  });

  it("a member assigned earlier in THIS grid sorts BELOW one who was not (fails if D12's union were dropped)", () => {
    // Same alphabetical-tie-break trap as above: "Anel" is assigned earlier
    // in the grid (real load, from `inGridDrafts`) and is alphabetically
    // FIRST, "Zoe" has none. If D12's union were dropped (order sourced
    // from `savedWindow` alone, ignoring the grid's own occupancy), both
    // would read load 0, tie, and the alphabetical fallback would wrongly
    // put Anel first — this assertion requires the in-grid load to win.
    const localMembers: RankMember[] = [
      { _id: "anel", member_name: "Anel", memberType: ["voz"] },
      { _id: "zoe", member_name: "Zoe", memberType: ["voz"] },
    ];
    const columns = buildColumns({ sundayDates: ["2026-08-02", "2026-08-09"], activeSatDates: [] });
    const cells: InputGridCell[] = [{ date: "2026-08-02", rowId: "lead", memberIds: ["anel"], origin: "auto" }];
    const { container } = render(<PlannerGrid {...baseProps({ columns, cells, members: localMembers })} />);
    fireEvent.click(cellFor(container, "lead", "2026-08-09"));
    const items = screen.getAllByRole("button").filter((el) => el.tagName === "LI");
    const names = items.map((el) => el.textContent ?? "");
    const anelIdx = names.findIndex((n) => n.includes("Anel"));
    const zoeIdx = names.findIndex((n) => n.includes("Zoe"));
    expect(zoeIdx).toBeGreaterThanOrEqual(0);
    expect(anelIdx).toBeGreaterThan(zoeIdx);
  });

  it("the `recent` strip still shows history for a member who served historically but appears nowhere in the grid", () => {
    // A single-Sunday column set lets even a wrongly-concatenated
    // (savedWindow + inGridDrafts) call leave the historical week inside
    // `slice(-4)` by accident (only 2 distinct weeks total, and 2 <= 4).
    // Four grid columns push every historical week out of a genuinely
    // concatenated window, so only a `recent` that is sourced from
    // `savedWindow` ALONE (D12) keeps showing Lia's history here.
    const columns = buildColumns({
      sundayDates: ["2026-08-02", "2026-08-09", "2026-08-16", "2026-08-23"],
      activeSatDates: [],
    });
    const savedWindow: ParticipantRole[] = [
      {
        _type: "sunday_role",
        date: "2026-07-05",
        leads: [],
        bgvs: [],
        chorus: [{ _id: "m3", member_name: "Lia" }],
        instruments: [],
        foh: [],
      },
    ];
    const { container } = render(<PlannerGrid {...baseProps({ columns, savedWindow })} />);
    fireEvent.click(cellFor(container, "coro", "2026-08-23"));
    const liaRow = candidateLi("Lia");
    const servedMarks = liaRow.querySelectorAll('span[class*="bg-accent/70"]');
    expect(servedMarks.length).toBeGreaterThan(0);
  });
});

describe("PlannerGrid — candidate order frozen while the picker is open", () => {
  // Picking a candidate changes THEIR `load` (they now occupy a seat in this
  // grid) which, unfrozen, changes `rankCandidates`' sort key and reshuffles
  // the whole list under the cursor — the bug report was "elements on the
  // list change places depending on if you choose them or not". Three equal
  // (load 0) candidates, alphabetical to start, and picking the ALPHABETICALLY
  // FIRST one is the case that actually moves under the unfrozen sort (load
  // ascending, then name) — picking the last one wouldn't visibly reorder.
  const localMembers: RankMember[] = [
    { _id: "anel", member_name: "Anel", memberType: ["voz"] },
    { _id: "ben", member_name: "Ben", memberType: ["voz"] },
    { _id: "cat", member_name: "Cat", memberType: ["voz"] },
  ];

  // Order of KNOWN candidate names only — `li.textContent` also carries the
  // live `load` number and the `Ya asignado` badge, both of which are
  // expected to change live; only the SEQUENCE of names must not.
  function names(): string[] {
    return screen
      .getAllByRole("button")
      .filter((el) => el.tagName === "LI")
      .map((el) => (el.textContent ?? "").trim())
      .map((text) => ["Anel", "Ben", "Cat"].find((n) => text.includes(n)) ?? text);
  }

  it("keeps the rendered order stable after a pick, while the picked row's own state (selected) still updates live", () => {
    let cells: GridCell[] = [];
    const onCellsChange = vi.fn((next: GridCell[]) => {
      cells = next;
    });
    const { container, rerender } = render(
      <PlannerGrid {...baseProps({ members: localMembers, cells, onCellsChange })} />,
    );
    fireEvent.click(cellFor(container, "lead", "2026-08-09"));

    const before = names();
    expect(before.length).toBe(3);
    expect(before[0]).toContain("Anel"); // alphabetical tie-break, all load 0

    fireEvent.click(candidateLi("Anel"));
    expect(onCellsChange).toHaveBeenCalledTimes(1);
    rerender(<PlannerGrid {...baseProps({ members: localMembers, cells, onCellsChange })} />);

    const after = names();
    // Order is UNCHANGED: without the fix, Anel's load goes 0 -> 1 and she
    // sorts back below Ben/Cat, reordering the list under the cursor.
    expect(after).toEqual(before);
    // Anel's OWN row state still updates live — she now reads as selected.
    const anelRow = candidateLi("Anel");
    expect(anelRow.getAttribute("data-selected")).toBe("true");
  });

  it("reopening the picker (a fresh cell) recomputes the order from scratch", () => {
    let cells: GridCell[] = [];
    const onCellsChange = vi.fn((next: GridCell[]) => {
      cells = next;
    });
    const { container, rerender } = render(
      <PlannerGrid {...baseProps({ members: localMembers, cells, onCellsChange })} />,
    );
    fireEvent.click(cellFor(container, "lead", "2026-08-09"));
    fireEvent.click(candidateLi("Anel"));
    rerender(<PlannerGrid {...baseProps({ members: localMembers, cells, onCellsChange })} />);
    fireEvent.click(screen.getByRole("button", { name: /cerrar/i }));

    fireEvent.click(cellFor(container, "bgv", "2026-08-09"));
    // Fresh order for the NEW cell: Anel now carries real load from Lead, so a
    // freshly-opened BGV picker (not the frozen Lead-picker order) sorts her
    // below Ben/Cat.
    const reopened = names();
    const anelIdx = reopened.findIndex((n) => n.includes("Anel"));
    const benIdx = reopened.findIndex((n) => n.includes("Ben"));
    expect(anelIdx).toBeGreaterThan(benIdx);
  });
});

describe("PlannerGrid — manual pick blocking (D6)", () => {
  it("REFUSES a same-category double — a data error, never a judgement call", () => {
    const cells: InputGridCell[] = [{ date: "2026-08-09", rowId: "lead", memberIds: ["m1"], origin: "manual" }];
    const onCellsChange = vi.fn();
    const { container } = render(<PlannerGrid {...baseProps({ cells, onCellsChange })} />);
    fireEvent.click(cellFor(container, "bgv", "2026-08-09"));
    const frankRow = candidateLi("Frank");
    expect(frankRow.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(frankRow);
    expect(onCellsChange).not.toHaveBeenCalled();
  });

  it("does NOT block cross-category double duty (voz + instrumento) for a member marked «Canta y toca a la vez»", () => {
    const cells: InputGridCell[] = [{ date: "2026-08-09", rowId: "lead", memberIds: ["m1"], origin: "manual" }];
    const membersWithBoth: RankMember[] = [
      { _id: "m1", member_name: "Frank", memberType: ["voz", "instrumento"], singsAndPlays: true },
      ...members.slice(1),
    ];
    const onCellsChange = vi.fn();
    const { container } = render(
      <PlannerGrid {...baseProps({ cells, members: membersWithBoth, onCellsChange })} />,
    );
    fireEvent.click(cellFor(container, "instrumento:Bass", "2026-08-09"));
    const frankRow = candidateLi("Frank");
    expect(frankRow.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(frankRow);
    expect(onCellsChange).toHaveBeenCalledTimes(1);
  });
});

describe("PlannerGrid — voz + instrumento without «Canta y toca a la vez» (ADR-0078)", () => {
  const tito: RankMember[] = [
    // Not "Tito": the base fixture already has a drummer by that name (d2).
    { _id: "m1", member_name: "Anselmo", memberType: ["voz", "instrumento"], instruments: ["Drums"] },
    ...members.slice(1),
  ];

  it("REFUSES the instrument pick for an unmarked member already in Coro", () => {
    const cells: InputGridCell[] = [{ date: "2026-08-09", rowId: "coro", memberIds: ["m1"], origin: "auto" }];
    const onCellsChange = vi.fn();
    const { container } = render(<PlannerGrid {...baseProps({ cells, members: tito, onCellsChange })} />);
    fireEvent.click(cellFor(container, "instrumento:Drums", "2026-08-09"));
    const row = candidateLi("Anselmo");
    expect(row.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(row);
    expect(onCellsChange).not.toHaveBeenCalled();
  });

  it("flags Coro + Drums on BOTH cells (the 2026-11-29 roster)", () => {
    const cells: InputGridCell[] = [
      { date: "2026-08-09", rowId: "coro", memberIds: ["m1"], origin: "auto" },
      { date: "2026-08-09", rowId: "instrumento:Drums", memberIds: ["m1"], origin: "auto" },
    ];
    const { container } = render(<PlannerGrid {...baseProps({ cells, members: tito })} />);
    expect(within(cellFor(container, "coro", "2026-08-09")).getByText(/⚠/)).toBeTruthy();
    expect(within(cellFor(container, "instrumento:Drums", "2026-08-09")).getByText(/⚠/)).toBeTruthy();
  });
});

describe("PlannerGrid — duplicate surfacing after Auto (fact 27)", () => {
  it("surfaces a same-category duplicate against BOTH cells", () => {
    const cells: InputGridCell[] = [
      { date: "2026-08-09", rowId: "lead", memberIds: ["m1"], origin: "auto" },
      { date: "2026-08-09", rowId: "bgv", memberIds: ["m1"], origin: "auto" },
    ];
    const { container } = render(<PlannerGrid {...baseProps({ cells })} />);
    const leadCell = cellFor(container, "lead", "2026-08-09");
    const bgvCell = cellFor(container, "bgv", "2026-08-09");
    expect(within(leadCell).getByText(/⚠/)).toBeTruthy();
    expect(within(bgvCell).getByText(/⚠/)).toBeTruthy();
  });

  it("does NOT flag cross-category double duty (voz + instrumento) for a marked member", () => {
    // The fixture has to BE double duty for the name to be true: a `voz`-only
    // member on a Bass seat is a Tipo mismatch, which the grid now warns about
    // separately — in amber, so a red-only assertion would pass while showing
    // the very thing the test says is legitimate.
    const dualDuty = [
      { _id: "m1", member_name: "Frank", memberType: ["voz", "instrumento"], instruments: ["Bass"], singsAndPlays: true },
    ];
    const cells: InputGridCell[] = [
      { date: "2026-08-09", rowId: "lead", memberIds: ["m1"], origin: "auto" },
      { date: "2026-08-09", rowId: "instrumento:Bass", memberIds: ["m1"], origin: "manual" },
    ];
    const { container } = render(<PlannerGrid {...baseProps({ cells, members: dualDuty })} />);
    expect(container.querySelectorAll(".border-negative-strong\\/50").length).toBe(0);
    expect(container.querySelectorAll(".border-warning-strong\\/50").length).toBe(0);
  });

  it("flags a same-category duplicate on its own two rows WITHOUT bleeding onto a legitimate cross-category cell for the same member (Finding 1)", () => {
    // m1 is hand-assigned to Lead; Auto also placed them in BGV — a real
    // same-category (voz) duplicate. m1 ALSO holds a Bass seat the same
    // date — legitimate voz+instrumento double duty (D4) that must never
    // be flagged. `duplicates` is keyed by member alone across the whole
    // date, so checking `duplicates.has(id)` without also checking that
    // THIS row participates would incorrectly paint the Bass chip red too.
    const cells: InputGridCell[] = [
      { date: "2026-08-09", rowId: "lead", memberIds: ["m1"], origin: "manual" },
      { date: "2026-08-09", rowId: "bgv", memberIds: ["m1"], origin: "auto" },
      { date: "2026-08-09", rowId: "instrumento:Bass", memberIds: ["m1"], origin: "manual" },
    ];
    // m1 really does double duty here, so their Tipo has to say so: the grid
    // now warns about an occupant seated where their Tipo no longer allows,
    // and a `voz`-only fixture on a Bass seat is that warning, not this test's
    // subject. `instruments: ["Bass"]` keeps them out of the newer declared-
    // instrument warning (spec §7) too, so the Bass cell's `⚠` count stays
    // this test's own subject rather than either.
    const dualDuty = [
      { _id: "m1", member_name: "Frank", memberType: ["voz", "instrumento"], instruments: ["Bass"], singsAndPlays: true },
    ];
    const { container } = render(<PlannerGrid {...baseProps({ cells, members: dualDuty })} />);
    const leadCell = cellFor(container, "lead", "2026-08-09");
    const bgvCell = cellFor(container, "bgv", "2026-08-09");
    const bassCell = cellFor(container, "instrumento:Bass", "2026-08-09");
    expect(within(leadCell).getByText(/⚠/)).toBeTruthy();
    expect(within(bgvCell).getByText(/⚠/)).toBeTruthy();
    expect(within(bassCell).queryByText(/⚠/)).toBeNull();
    expect(bassCell.querySelectorAll(".border-negative-strong\\/50").length).toBe(0);
  });

  it("flags duplicates in BOTH categories when a member is doubled in each", () => {
    // `categoryDuplicatesForDate` groups by category and must ACCUMULATE across
    // them. Assigning instead of appending keeps only the last category's rows,
    // so the voz duplicate silently stops being flagged — the very thing the
    // function exists to catch.
    const cells: InputGridCell[] = [
      // ONE member doubled in BOTH categories — that is what makes an
      // overwrite lose a flag. Two different members would never collide.
      { date: "2026-08-09", rowId: "lead", memberIds: ["m1"], origin: "manual" },
      { date: "2026-08-09", rowId: "bgv", memberIds: ["m1"], origin: "auto" },
      { date: "2026-08-09", rowId: "instrumento:Bass", memberIds: ["m1"], origin: "manual" },
      { date: "2026-08-09", rowId: "instrumento:Keys", memberIds: ["m1"], origin: "manual" },
    ];
    // m1 really does double duty here, so their Tipo has to say so: the grid
    // now warns about an occupant seated where their Tipo no longer allows,
    // and a `voz`-only fixture on a Bass seat is that warning, not this test's
    // subject. `instruments: ["Bass", "Keys"]` keeps the newer declared-
    // instrument warning (spec §7) from adding a second `⚠` on those two cells.
    const dualDuty = [
      { _id: "m1", member_name: "Frank", memberType: ["voz", "instrumento"], instruments: ["Bass", "Keys"] },
    ];
    const { container } = render(<PlannerGrid {...baseProps({ cells, members: dualDuty })} />);
    for (const rowId of ["lead", "bgv", "instrumento:Bass", "instrumento:Keys"]) {
      expect(
        within(cellFor(container, rowId, "2026-08-09")).getByText(/⚠/),
        rowId,
      ).toBeTruthy();
    }
  });

  it("clears the row-removal refusal once a cell is edited again", () => {
    const cells: InputGridCell[] = [
      { date: "2026-08-09", rowId: "instrumento:Bass", memberIds: ["d1"], origin: "manual" },
    ];
    const { container, queryByText } = render(<PlannerGrid {...baseProps({ cells })} />);
    fireEvent.click(screen.getByRole("button", { name: /Eliminar fila Bass/i }));
    expect(queryByText(/Vacía la fila/)).toBeTruthy();
    // Target the Bass cell and toggle its occupant off: an edit resolves the
    // refusal, so the message must not linger. "Seba" also renders as a chip in
    // the cell, so scope the click to the candidate picker.
    fireEvent.click(cellFor(container, "instrumento:Bass", "2026-08-09"));
    const picker = container.querySelector(".overflow-y-auto") as HTMLElement;
    fireEvent.click(within(picker).getByText("Seba"));
    expect(queryByText(/Vacía la fila/)).toBeFalsy();
  });

  it("flags a duplicate sitting PAST the target on its own chip (Finding 2, ADR-0045)", () => {
    // Lead's target is 2. Three occupants means the third (m1) is the extra
    // one. m1 is ALSO in BGV the same date, a real same-category duplicate —
    // the over-target state is exactly where one hides. It once sat behind a
    // bare "+1"; now it has a chip, and the conflict outranks the amber tint.
    const cells: InputGridCell[] = [
      { date: "2026-08-09", rowId: "lead", memberIds: ["m2", "m3", "m1"], origin: "auto" },
      { date: "2026-08-09", rowId: "bgv", memberIds: ["m1"], origin: "auto" },
    ];
    const { container } = render(<PlannerGrid {...baseProps({ cells })} />);
    const leadCell = cellFor(container, "lead", "2026-08-09");
    const chip = leadCell.querySelector('[data-occupant="m1"]') as HTMLElement;
    expect(chip.getAttribute("data-over-target")).toBe("true");
    expect(chip.textContent).toBe("Frank ⚠");
    expect(chip.className).toContain("border-negative-strong/50");
    expect(chip.className).not.toContain("bg-warning-fg/10");
  });

  it("renders a member seated twice across the target as two chips, and reconciles when one copy leaves", () => {
    // DD10 allows the same member twice in one cell (Studio or legacy data).
    // Keyed by the bare id, the two chips collided, and React kept a stale
    // chip on screen after the first copy was removed.
    const twice: InputGridCell[] = [
      { date: "2026-08-09", rowId: "lead", memberIds: ["m1", "m2", "m1"], origin: "auto" },
    ];
    const { container, rerender } = render(<PlannerGrid {...baseProps({ cells: twice })} />);
    const names = () =>
      [...cellFor(container, "lead", "2026-08-09").querySelectorAll("[data-occupant]")].map((c) =>
        c.textContent?.replace(" ⚠", ""),
      );
    expect(names()).toEqual(["Frank", "Gali", "Frank"]);

    const once: InputGridCell[] = [
      { date: "2026-08-09", rowId: "lead", memberIds: ["m2", "m1"], origin: "auto" },
    ];
    rerender(<PlannerGrid {...baseProps({ cells: once })} />);
    expect(names()).toEqual(["Gali", "Frank"]);
  });
});

describe("PlannerGrid — Auto contract (D15)", () => {
  it("disables Auto with a visible reason when gateBlocked", () => {
    render(
      <PlannerGrid
        {...baseProps({ autoState: { pending: false, error: null, disabledReason: "Datos incompletos." } })}
      />,
    );
    const btn = screen.getByRole("button", { name: /auto-asignar/i }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(screen.getByText("Datos incompletos.")).toBeTruthy();
  });

  it("shows the pending state while in flight and disables Auto", () => {
    render(<PlannerGrid {...baseProps({ autoState: { pending: true, error: null, disabledReason: null } })} />);
    expect(screen.getByText(/generando/i)).toBeTruthy();
    const btn = screen.getByRole("button", { name: /generando/i }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });

  it("renders a solver ok:false reason and leaves the grid untouched", () => {
    const cells: InputGridCell[] = [{ date: "2026-08-09", rowId: "lead", memberIds: ["m1"], origin: "manual" }];
    const { rerender } = render(
      <PlannerGrid {...baseProps({ cells, autoState: { pending: false, error: null, disabledReason: null } })} />,
    );
    rerender(
      <PlannerGrid
        {...baseProps({
          cells,
          autoState: { pending: false, error: "Mes con poco personal.", disabledReason: null },
        })}
      />,
    );
    expect(screen.getByText("Mes con poco personal.")).toBeTruthy();
    // The grid itself is unchanged — still shows Frank in Lead (controlled by `cells`).
    expect(screen.getByText("Frank")).toBeTruthy();
  });

  it("renders a connection-error message the same way", () => {
    render(
      <PlannerGrid
        {...baseProps({
          autoState: { pending: false, error: "No se pudo conectar con el solver.", disabledReason: null },
        })}
      />,
    );
    expect(screen.getByText("No se pudo conectar con el solver.")).toBeTruthy();
  });
});

describe("PlannerGrid — Auto confirms first (D2)", () => {
  it("shows a confirmation naming the replace scope before calling onAuto, and only calls onAuto on confirm", () => {
    const onAuto = vi.fn();
    render(<PlannerGrid {...baseProps({ onAuto })} />);
    fireEvent.click(screen.getByRole("button", { name: /auto-asignar/i }));
    expect(onAuto).not.toHaveBeenCalled();
    expect(screen.getByText(/reemplazar/i)).toBeTruthy();
    // ADR-0048 (T1) removed the «N sábado(s) fuera del alcance» clause with the prop that fed it.
    expect(screen.queryByText(/fuera del alcance/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^confirmar$/i }));
    expect(onAuto).toHaveBeenCalledTimes(1);
  });

  it("cancelling the confirmation never calls onAuto", () => {
    const onAuto = vi.fn();
    render(<PlannerGrid {...baseProps({ onAuto })} />);
    fireEvent.click(screen.getByRole("button", { name: /auto-asignar/i }));
    fireEvent.click(screen.getByRole("button", { name: /^cancelar$/i }));
    expect(onAuto).not.toHaveBeenCalled();
    expect(screen.queryByText(/reemplazar/i)).toBeNull();
  });
});

describe("PlannerGrid — instrument/FOH manual label (D5)", () => {
  it("instrument and FOH rows carry a persistent 'asignación manual' label", () => {
    render(<PlannerGrid {...baseProps()} />);
    const labels = screen.getAllByText(/asignación manual/i);
    // 5 instrument rows + 1 FOH row = 6, from buildRows()'s defaults.
    expect(labels.length).toBe(6);
  });

  it("voice rows carry no such label", () => {
    render(<PlannerGrid {...baseProps()} />);
    const leadRowLabelContainer = screen.getByText("Lead").parentElement as HTMLElement;
    expect(within(leadRowLabelContainer).queryByText(/asignación manual/i)).toBeNull();
  });
});

describe("PlannerGrid — «Editar mes» keeps row chrome to what is actionable", () => {
  it("drops the «asignación manual» line in stored mode and keeps one ✕ per instrument/FOH row", () => {
    render(<PlannerGrid {...baseProps({ mode: "stored" })} />);
    expect(screen.queryByText(/asignación manual/i)).toBeNull();
    // 5 instrument rows + 1 FOH row, each with its own named delete beside its label.
    expect(screen.getAllByRole("button", { name: /^Eliminar fila / })).toHaveLength(6);
  });

  it.each(["create", "stored"] as const)("a clean month shows no red (%s): the ✕ is quiet, and red means a conflict", (mode) => {
    const { container } = render(<PlannerGrid {...baseProps({ mode })} />);
    expect(screen.getAllByRole("button", { name: /^Eliminar fila / })).toHaveLength(6);
    expect(container.querySelectorAll('[class*="negative"]')).toHaveLength(0);
  });

  it("folds both add-row forms under «+ Agregar fila»", () => {
    render(<PlannerGrid {...baseProps()} />);
    const toggle = screen.getByRole("button", { name: "+ Agregar fila" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    // `Collapse` keeps a closed fold mounted but inert: out of reach, not out of the tree.
    expect(screen.getByPlaceholderText("Nuevo instrumento").closest("[inert]")).not.toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByPlaceholderText("Nuevo instrumento").closest("[inert]")).toBeNull();
  });
});

describe("PlannerGrid — a member picked in Participaciones", () => {
  it("outlines that member's chips and no one else's", () => {
    const columns = buildColumns({ sundayDates: ["2026-08-02", "2026-08-09"], activeSatDates: [] });
    const cells: InputGridCell[] = [
      { date: "2026-08-02", rowId: "instrumento:Drums", memberIds: ["d1"], origin: "manual" },
      { date: "2026-08-09", rowId: "instrumento:Drums", memberIds: ["d1"], origin: "manual" },
      { date: "2026-08-09", rowId: "instrumento:Bass", memberIds: ["d2"], origin: "manual" },
    ];
    const { container, rerender } = render(<PlannerGrid {...baseProps({ columns, cells })} />);
    expect(container.querySelector("[data-highlighted]")).toBeNull();
    rerender(<PlannerGrid {...baseProps({ columns, cells, highlightMemberId: "d1" })} />);
    const lit = [...container.querySelectorAll('[data-highlighted="true"]')];
    expect(lit.map((el) => el.getAttribute("data-occupant"))).toEqual(["d1", "d1"]);
  });
});

describe("PlannerGrid — preflight markers, and no unaddressable one", () => {
  it("shows each date column's TargetPreflight state and reasons", () => {
    const preflight: TargetPreflight = {
      targetKey: "sunday_role:2026-08-09",
      state: "blocked",
      reasons: ["role_single"],
      ids: [],
      blockedBy: [],
    };
    render(<PlannerGrid {...baseProps({ preflightFor: () => preflight })} />);
    expect(screen.getByText("Bloqueado")).toBeTruthy();
  });

  // ADR-0048 (T1): every in-month Saturday has a solver week, so the badge (and its prop) is gone.
  it("renders no 'fuera del alcance de Auto' marker on any column", () => {
    render(<PlannerGrid {...baseProps({ columns: WEEKEND })} />);
    expect(screen.queryByText(/fuera del alcance de auto/i)).toBeNull();
  });
});

describe("PlannerGrid — unresolvedNames and unfilled surfacing", () => {
  it("surfaces unresolvedNames", () => {
    render(<PlannerGrid {...baseProps({ unresolvedNames: ["Nombre Fantasma"] })} />);
    expect(screen.getByText(/nombre fantasma/i)).toBeTruthy();
  });

  it("surfaces mapUnfilledSeats output against the specific row and date", () => {
    const { container } = render(<PlannerGrid {...baseProps({ unfilled: [{ columnId: SUNDAY_ONLY[0].columnId, rowId: "coro" }] })} />);
    const coroCell = cellFor(container, "coro", "2026-08-09");
    expect(within(coroCell).getByText(/sin cubrir/i)).toBeTruthy();
  });

  it("keeps the degradation explainer alongside the short-staffing signal", () => {
    render(<PlannerGrid {...baseProps({ unfilled: [{ columnId: SUNDAY_ONLY[0].columnId, rowId: "coro" }] })} />);
    expect(screen.getByText(/el líder siempre se asigna/i)).toBeTruthy();
    expect(screen.getByText(/lugares sin cubrir/i)).toBeTruthy();
  });
});

describe("PlannerGrid — diagnostics", () => {
  it("surfaces fairness_relaxed, sun_lead/bgv fairness, and history_runs_used", () => {
    const diagnostics: SolveDiagnostics = {
      fairness_relaxed: true,
      sun_lead_fairness_relaxed: true,
      sun_bgv_fairness_relaxed: true,
      history_runs_used: 2,
    };
    render(<PlannerGrid {...baseProps({ diagnostics })} />);
    expect(screen.getByText(/equidad relajada/i)).toBeTruthy();
    expect(screen.getByText(/líderes de domingo relajada/i)).toBeTruthy();
    expect(screen.getByText(/bgv de domingo relajada/i)).toBeTruthy();
    expect(screen.getByText(/historial usado: 2/i)).toBeTruthy();
  });

  it("says «Sin optimizar» and marks the history as not applied when the objective was skipped", () => {
    const diagnostics: SolveDiagnostics = {
      sun_lead_fairness_relaxed: true,
      history_months: "jul · ago · sep",
      objective_skipped: true,
    };
    render(<PlannerGrid {...baseProps({ diagnostics })} />);
    expect(screen.getByText("Sin optimizar")).toBeTruthy();
    expect(screen.getByText("Historial: jul · ago · sep (no aplicado)")).toBeTruthy();
    expect(screen.getByText(/no pudo optimizar la equidad/i)).toBeTruthy();
  });

  it("says nothing about optimisation when the objective ran", () => {
    const diagnostics: SolveDiagnostics = { history_months: "jul · ago · sep", objective_skipped: false };
    render(<PlannerGrid {...baseProps({ diagnostics })} />);
    expect(screen.queryByText("Sin optimizar")).toBeNull();
    expect(screen.getByText("Historial: jul · ago · sep")).toBeTruthy();
    expect(screen.queryByText(/no pudo optimizar la equidad/i)).toBeNull();
  });
});

describe("PlannerGrid — per-column skip control (D18)", () => {
  it("calls onToggleSkip(columnId) and reflects the skipped set", () => {
    const onToggleSkip = vi.fn();
    const { rerender } = render(<PlannerGrid {...baseProps({ onToggleSkip })} />);
    const checkbox = screen.getByLabelText("Omitir 2026-08-09") as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    fireEvent.click(checkbox);
    expect(onToggleSkip).toHaveBeenCalledWith(SUNDAY_ONLY[0].columnId);

    rerender(<PlannerGrid {...baseProps({ onToggleSkip, skipped: new Set([SUNDAY_ONLY[0].columnId]) })} />);
    const checkbox2 = screen.getByLabelText("Omitir 2026-08-09") as HTMLInputElement;
    expect(checkbox2.checked).toBe(true);
  });
});

describe("PlannerGrid — row management", () => {
  it("exposes the stored mutation lock on cells, headers, candidates, and row controls", () => {
    const onCellsChange = vi.fn();
    const onRowsChange = vi.fn();
    const onStoredHeaderChange = vi.fn();
    const cells: InputGridCell[] = [
      { date: "2026-08-09", rowId: "lead", memberIds: ["m1"], origin: "manual" },
    ];
    const { container, rerender } = render(
      <PlannerGrid
        {...baseProps({ mode: "stored", cells, onCellsChange, onRowsChange, onStoredHeaderChange })}
      />,
    );
    fireEvent.click(cellFor(container, "lead", "2026-08-09"));
    expect(candidateLi("Gali").getAttribute("aria-disabled")).toBeNull();

    rerender(
      <PlannerGrid
        {...baseProps({ mode: "stored", cells, onCellsChange, onRowsChange, onStoredHeaderChange, mutationLocked: true })}
      />,
    );

    const leadCell = cellFor(container, "lead", "2026-08-09");
    expect(leadCell.getAttribute("aria-disabled")).toBe("true");
    expect(candidateLi("Gali").getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(candidateLi("Gali"));
    expect(onCellsChange).not.toHaveBeenCalled();
    expect((screen.getByDisplayValue("2026-08-09") as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: /eliminar fila drums/i }) as HTMLButtonElement).disabled).toBe(true);
    // The add-row forms fold under «+ Agregar fila»; locked or not, the fold itself opens.
    fireEvent.click(screen.getByRole("button", { name: "+ Agregar fila" }));
    expect((screen.getByPlaceholderText("Nuevo instrumento") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getAllByRole("button", { name: "Añadir" }).every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
    expect(onRowsChange).not.toHaveBeenCalled();
    expect(onStoredHeaderChange).not.toHaveBeenCalled();
  });

  it("a stored special column edits its time through onStoredHeaderChange", () => {
    const onStoredHeaderChange = vi.fn();
    render(
      <PlannerGrid
        {...baseProps({
          mode: "stored",
          columns: [{ columnId: "special-1", date: "2026-10-03", type: "special_role", serviceName: "Campamento · Alabanza", time: "09:00", countsForFairness: false }],
          cells: [],
          onStoredHeaderChange,
        })}
      />,
    );
    const hora = screen.getByLabelText("Hora") as HTMLInputElement;
    expect(hora.type).toBe("time");
    expect(hora.value).toBe("09:00");
    fireEvent.change(hora, { target: { value: "12:30" } });
    expect(onStoredHeaderChange).toHaveBeenCalledWith("special-1", { time: "12:30" });
  });

  it("the stored mutation lock reaches the special column's «Hora» too", () => {
    render(
      <PlannerGrid
        {...baseProps({
          mode: "stored",
          columns: [{ columnId: "special-1", date: "2026-10-03", type: "special_role", serviceName: "Campamento · Alabanza", time: "09:00", countsForFairness: false }],
          cells: [],
          mutationLocked: true,
        })}
      />,
    );
    // Same assertion shape as the «Fecha» lock above: the control is `disabled`,
    // which is what stops a real browser from ever raising the change. jsdom's
    // `fireEvent.change` dispatches straight at the node and ignores `disabled`,
    // so asserting on the handler here would prove nothing about the browser.
    expect((screen.getByLabelText("Hora") as HTMLInputElement).disabled).toBe(true);
  });

  it("adds an instrument row via onRowsChange", () => {
    const onRowsChange = vi.fn();
    render(<PlannerGrid {...baseProps({ onRowsChange })} />);
    const input = screen.getByPlaceholderText("Nuevo instrumento") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Trombone" } });
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    expect(onRowsChange).toHaveBeenCalledTimes(1);
    const next: GridRow[] = onRowsChange.mock.calls[0][0];
    expect(next.some((r) => r.label === "Trombone")).toBe(true);
  });

  it("rejects a new instrument row name that only differs by case", () => {
    render(<PlannerGrid {...baseProps()} />);
    const input = screen.getByPlaceholderText("Nuevo instrumento") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "drums" } }); // "Drums" already exists
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    expect(screen.getByText(/ya existe/i)).toBeTruthy();
  });

  it("refuses to remove a row that holds occupants, with a reason", () => {
    const cells: InputGridCell[] = [
      { date: "2026-08-09", rowId: "instrumento:Drums", memberIds: ["d1"], origin: "manual" },
    ];
    const onRowsChange = vi.fn();
    render(<PlannerGrid {...baseProps({ cells, onRowsChange })} />);
    fireEvent.click(screen.getByRole("button", { name: /eliminar fila drums/i }));
    expect(onRowsChange).not.toHaveBeenCalled();
    expect(screen.getByText(/vacía la fila/i)).toBeTruthy();
  });

  it("removes an empty row", () => {
    const onRowsChange = vi.fn();
    render(<PlannerGrid {...baseProps({ onRowsChange })} />); // Drums has no cells
    fireEvent.click(screen.getByRole("button", { name: /eliminar fila drums/i }));
    expect(onRowsChange).toHaveBeenCalledTimes(1);
    const next: GridRow[] = onRowsChange.mock.calls[0][0];
    expect(next.some((r) => r.id === "instrumento:Drums")).toBe(false);
  });

  it("voice rows offer no remove control", () => {
    render(<PlannerGrid {...baseProps()} />);
    expect(screen.queryByRole("button", { name: /eliminar fila lead/i })).toBeNull();
  });

  it("clears the remove-row error once `cells` changes make the row empty (Finding 5)", () => {
    // Nothing in the old code ever cleared `removeError` except a
    // successful `removeRow` call — so once the refusal fires, it outlives
    // whatever condition caused it if the row is emptied by some OTHER
    // path (Auto, a manual pick clearing the last occupant, `cells` simply
    // changing under a controlled re-render).
    const cells: InputGridCell[] = [
      { date: "2026-08-09", rowId: "instrumento:Drums", memberIds: ["d1"], origin: "manual" },
    ];
    const { rerender } = render(<PlannerGrid {...baseProps({ cells })} />);
    fireEvent.click(screen.getByRole("button", { name: /eliminar fila drums/i }));
    expect(screen.getByText(/vacía la fila/i)).toBeTruthy();

    rerender(<PlannerGrid {...baseProps({ cells: [] })} />);
    expect(screen.queryByText(/vacía la fila/i)).toBeNull();
  });
});

describe("PlannerGrid — copy across dates (fact 26, grid-only)", () => {
  // «Copiar a todo el mes» REPLACES the row in every other column rather than
  // merging into it, and since stored mode it reaches services already saved in
  // Sanity. It used to write on the single click with no prompt — the same
  // eviction this component's header records shipping once, across 18 services.
  // So the click now plans, and only the confirmation writes.
  const COPY_BUTTON = /copiar a todo el mes/i;

  function renderWithDialog(props: PlannerGridProps) {
    return render(
      <CueDialogProvider>
        <PlannerGrid {...props} />
      </CueDialogProvider>,
    );
  }

  it("copies an instrument row's occupants to every other date once confirmed", () => {
    const columns = buildColumns({ sundayDates: ["2026-08-02", "2026-08-09"], activeSatDates: [] });
    const cells: InputGridCell[] = [
      { date: "2026-08-02", rowId: "instrumento:Drums", memberIds: ["d1", "d2"], origin: "manual" },
    ];
    const onCellsChange = vi.fn();
    const { container } = renderWithDialog(baseProps({ columns, cells, onCellsChange }));
    const sourceCell = cellFor(container, "instrumento:Drums", "2026-08-02");
    // Offered on the ACTIVE cell only — one button, where the admin is working, not on every filled cell.
    expect(within(sourceCell).queryByRole("button", { name: COPY_BUTTON })).toBeNull();
    fireEvent.click(sourceCell);
    fireEvent.click(within(sourceCell).getByRole("button", { name: COPY_BUTTON }));

    // The click alone must not write.
    expect(onCellsChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Copiar de todos modos"));
    expect(onCellsChange).toHaveBeenCalledTimes(1);
    const next: GridCell[] = onCellsChange.mock.calls[0][0];
    const copied = next.find(
      (c) => c.rowId === "instrumento:Drums" && c.columnId === columns[1].columnId,
    );
    expect(copied?.occupants.map((o) => o.memberId).sort()).toEqual(["d1", "d2"]);
  });

  it("writes nothing when the admin desists", () => {
    const columns = buildColumns({ sundayDates: ["2026-08-02", "2026-08-09"], activeSatDates: [] });
    const cells: InputGridCell[] = [
      { date: "2026-08-02", rowId: "instrumento:Drums", memberIds: ["d1"], origin: "manual" },
    ];
    const onCellsChange = vi.fn();
    const { container } = renderWithDialog(baseProps({ columns, cells, onCellsChange }));
    fireEvent.click(cellFor(container, "instrumento:Drums", "2026-08-02"));
    fireEvent.click(
      within(cellFor(container, "instrumento:Drums", "2026-08-02")).getByRole("button", { name: COPY_BUTTON }),
    );
    fireEvent.click(screen.getByText("Desistir"));
    expect(onCellsChange).not.toHaveBeenCalled();
  });

  it("names who the copy would evict, because it replaces rather than adds", () => {
    // The whole point of the prompt: d2 is seated on the 9th and is not in the
    // source, so the copy removes them. That was silent before.
    const columns = buildColumns({ sundayDates: ["2026-08-02", "2026-08-09"], activeSatDates: [] });
    const cells: InputGridCell[] = [
      { date: "2026-08-02", rowId: "instrumento:Drums", memberIds: ["d1"], origin: "manual" },
      { date: "2026-08-09", rowId: "instrumento:Drums", memberIds: ["d2"], origin: "manual" },
    ];
    const { container } = renderWithDialog(baseProps({ columns, cells }));
    fireEvent.click(cellFor(container, "instrumento:Drums", "2026-08-02"));
    fireEvent.click(
      within(cellFor(container, "instrumento:Drums", "2026-08-02")).getByRole("button", { name: COPY_BUTTON }),
    );
    const prompt = screen.getByText(/reemplaza a quien ya está puesto/i);
    expect(prompt).not.toBeNull();
    // Named as a person on a date, not as an id: "9 ago: sale Tito".
    const eviction = screen.getByText(/sale/i).textContent ?? "";
    expect(eviction).toMatch(/9 ago/);
    expect(eviction).toMatch(/Tito/);
  });
});

// ─── The seat-level «Tipo» warning ───────────────────────────────────────────
//
// Since ADR-0029, clearing someone's Tipo is how an admin takes them off the
// roster — and nothing re-examines the months already planned, so the person
// simply stays seated where they are. Retirement's ↷ badge used to say so; it
// went away with the mechanism, and the ADR recorded this as the gap it left.
//
// This warning is strictly better than the badge it replaces: it also catches a
// member whose Tipo merely CHANGED (a vocalist who stopped playing bass), which
// retirement could never express.

describe("PlannerGrid — an occupant whose Tipo no longer fits the seat", () => {
  const seated = (rowId: string): InputGridCell[] => [
    { date: "2026-08-09", rowId, memberIds: ["m1"], origin: "manual" },
  ];

  it("names the member and the Tipo the seat needs", () => {
    // Frank is `voz` only, sitting on Bass.
    const { container } = render(
      <PlannerGrid {...baseProps({ cells: seated("instrumento:Bass") })} />,
    );
    const cell = cellFor(container, "instrumento:Bass", "2026-08-09");
    const note = within(cell).getByText(/su Tipo ya no incluye/);
    expect(note.textContent).toMatch(/Frank/);
    expect(note.textContent).toMatch(/instrumento/);
  });

  it("says nothing when the Tipo still fits", () => {
    const { container } = render(<PlannerGrid {...baseProps({ cells: seated("lead") })} />);
    const cell = cellFor(container, "lead", "2026-08-09");
    expect(within(cell).queryByText(/su Tipo ya no incluye/)).toBeNull();
  });

  it("warns when the Tipo is empty — the state clearing it produces", () => {
    const cleared = [{ _id: "m1", member_name: "Frank", memberType: [] }];
    const { container } = render(
      <PlannerGrid {...baseProps({ cells: seated("lead"), members: cleared })} />,
    );
    expect(within(cellFor(container, "lead", "2026-08-09")).getByText(/su Tipo ya no incluye/)).toBeTruthy();
  });

  it("says nothing about an id that resolves to no member", () => {
    // A missing document is a different problem with a different remedy;
    // reporting it as a Tipo mismatch sends the admin to edit a Tipo that does
    // not exist.
    const ghost: InputGridCell[] = [
      { date: "2026-08-09", rowId: "lead", memberIds: ["nobody"], origin: "manual" },
    ];
    const { container } = render(<PlannerGrid {...baseProps({ cells: ghost })} />);
    expect(within(cellFor(container, "lead", "2026-08-09")).queryByText(/su Tipo ya no incluye/)).toBeNull();
  });

  it("offers a way OUT of the seat, which is what the warning tells them to do", () => {
    // The picker filters on Tipo, so a flagged occupant has no candidate row;
    // the drag gate judges the TARGET seat, so they could be relocated but not
    // removed; and row removal refuses a non-empty row. Without this the warning would name an action the surface
    // does not offer, which is exactly what ADR-0029 records the retirement
    // badge doing.
    const onCellsChange = vi.fn();
    const { container } = render(
      <PlannerGrid {...baseProps({ cells: seated("instrumento:Bass"), onCellsChange })} />,
    );
    fireEvent.click(cellFor(container, "instrumento:Bass", "2026-08-09"));

    fireEvent.click(screen.getByRole("button", { name: /Quitar a Frank de Bass/ }));
    expect(onCellsChange).toHaveBeenCalledTimes(1);
    const next: GridCell[] = onCellsChange.mock.calls[0][0];
    const cell = next.find((c) => c.rowId === "instrumento:Bass");
    expect(cell?.occupants.map((o) => o.memberId) ?? []).toEqual([]);
  });

  it("offers removal only — never a toggle back into a seat their Tipo forbids", () => {
    const { container } = render(
      <PlannerGrid {...baseProps({ cells: seated("instrumento:Bass") })} />,
    );
    fireEvent.click(cellFor(container, "instrumento:Bass", "2026-08-09"));
    const row = screen.getByRole("button", { name: /Quitar a Frank de Bass/ }).closest("li");
    expect(row?.textContent).toMatch(/Su Tipo ya no permite este puesto/);
    // One control on that row, and it removes.
    expect(row?.querySelectorAll("button").length).toBe(1);
  });

  it("leaves an eligible occupant out of the stranded list", () => {
    const { container } = render(<PlannerGrid {...baseProps({ cells: seated("lead") })} />);
    fireEvent.click(cellFor(container, "lead", "2026-08-09"));
    expect(screen.queryByRole("button", { name: /Quitar a Frank/ })).toBeNull();
  });

  it("spells FOH the way the rest of the admin does, not as a raw value", () => {
    // `f1` is a `foh` member; `m1` is `voz` only, so seating them on Console is
    // a mismatch and the note has to name the Tipo that seat needs.
    const { container } = render(
      <PlannerGrid {...baseProps({ cells: seated("foh:Console") })} />,
    );
    const note = within(cellFor(container, "foh:Console", "2026-08-09")).getByText(/su Tipo ya no incluye/);
    expect(note.textContent).toMatch(/FOH/);
    expect(note.textContent).not.toMatch(/incluye foh/);
  });

  it("says the person is missing, not that their Tipo is wrong, for an unresolved id", () => {
    // Absence from the candidate list has two causes; the members read is
    // scoped by ministry for a non-super-admin. Sending someone to edit a Tipo
    // that does not exist is its own dead end.
    const ghost: InputGridCell[] = [
      { date: "2026-08-09", rowId: "lead", memberIds: ["nobody"], origin: "manual" },
    ];
    const { container } = render(<PlannerGrid {...baseProps({ cells: ghost })} />);
    fireEvent.click(cellFor(container, "lead", "2026-08-09"));
    const row = screen.getByRole("button", { name: /Quitar a nobody/ }).closest("li");
    expect(row?.textContent).toMatch(/No se encontró a esta persona/);
    expect(row?.textContent).not.toMatch(/Su Tipo/);
  });

  it("tells assistive tech, not only the eye", () => {
    const { container } = render(
      <PlannerGrid {...baseProps({ cells: seated("instrumento:Bass") })} />,
    );
    const chip = cellFor(container, "instrumento:Bass", "2026-08-09").querySelector('[data-occupant="m1"]');
    expect(chip?.getAttribute("aria-label")).toMatch(/Tipo no permitido/);
  });

  it("keeps the conflict tint when a cell is BOTH a duplicate and a Tipo mismatch", () => {
    // Red outranks amber: a duplicate is the more urgent of the two, and the
    // named line below the cell still reports the Tipo separately.
    const both: InputGridCell[] = [
      { date: "2026-08-09", rowId: "instrumento:Bass", memberIds: ["m1"], origin: "manual" },
      { date: "2026-08-09", rowId: "instrumento:Keys", memberIds: ["m1"], origin: "manual" },
    ];
    const { container } = render(<PlannerGrid {...baseProps({ cells: both })} />);
    const cell = cellFor(container, "instrumento:Bass", "2026-08-09");
    expect(cell.querySelectorAll(".border-negative-strong\\/50").length).toBeGreaterThan(0);
    expect(within(cell).getByText(/su Tipo ya no incluye/)).toBeTruthy();
  });
});

// ─── E6 / E13 / P10: the rules on the grid ───────────────────────────────────
//
// Until Task 8 no `config` reached this component, so `ruleEnforcement` enforced
// nothing in production however well it was unit-tested. Everything below is the
// wiring, and the two-interaction shape of the override.
//
// SPECIAL_ONLY is a Wednesday special: nothing else in this codebase enforces a
// rule there — a special never reaches the solver — so it is the surface the
// user's requirement actually lands on.

const SPECIAL_DATE = "2026-08-12";

/** `Frank !with Gali on *.Lead`, and nothing else, so one rule is under test. */
const CONFLICT_CONFIG: SolverConfig = {
  sundayLeads: [],
  saturdayLeads: [],
  support: [],
  restrictions: [],
  conflicts: [{ id: "c1", personA: "Frank", personB: "Gali", pattern: "*.Lead" }],
  presence: [],
};

const FRANK_ON_LEAD: InputGridCell[] = [
  { date: SPECIAL_DATE, rowId: "lead", memberIds: ["m1"], origin: "manual" },
];

const specialProps = (over: PlannerGridTestOverrides = {}) =>
  baseProps({ columns: SPECIAL_ONLY, config: CONFLICT_CONFIG, ...over });

/** The picker's secondary override action, if the open picker offers one. */
const overrideButtons = () => screen.queryAllByRole("button", { name: "Asignar de todos modos" });

describe("PlannerGrid — a special column identifies itself (E18)", () => {
  it("renders the special's NAME alongside the Especial label", () => {
    render(<PlannerGrid {...baseProps({ columns: SPECIAL_ONLY })} />);
    expect(screen.getByText("Especial")).toBeTruthy();
    // Two specials can share a date, and the header's own "ya existe un servicio
    // especial con este nombre" copy points at a name the admin cannot see
    // without this.
    expect(screen.getByText("Vigilia")).toBeTruthy();
  });
});

describe("PlannerGrid — E6 hard blocks on a manual pick", () => {
  it("refuses a rule-blocked candidate on ADDING, inert and with the rule named", () => {
    const onCellsChange = vi.fn();
    const { container } = render(<PlannerGrid {...specialProps({ cells: FRANK_ON_LEAD, onCellsChange })} />);
    fireEvent.click(cellFor(container, "lead", SPECIAL_DATE));
    const gali = candidateLi("Gali");
    // Inert: no pointer target, no keyboard target, and the reason on screen.
    expect(gali.getAttribute("aria-disabled")).toBe("true");
    expect(gali.getAttribute("tabindex")).toBe("-1");
    expect(within(gali).getByText("Regla: no puede coincidir con Frank")).toBeTruthy();
    fireEvent.click(gali);
    fireEvent.keyDown(gali, { key: "Enter" });
    fireEvent.keyDown(gali, { key: " " });
    expect(onCellsChange).not.toHaveBeenCalled();
  });

  it("passes the config through — the same pick is free when no rules are supplied", () => {
    // The mutation this catches is the whole task: drop the `config` prop and
    // every test above still passes on a component that enforces nothing.
    const onCellsChange = vi.fn();
    const { container } = render(
      <PlannerGrid {...baseProps({ columns: SPECIAL_ONLY, cells: FRANK_ON_LEAD, onCellsChange })} />,
    );
    fireEvent.click(cellFor(container, "lead", SPECIAL_DATE));
    const gali = candidateLi("Gali");
    expect(gali.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(gali);
    expect(onCellsChange).toHaveBeenCalledTimes(1);
  });

  it("blocks on ADDING only — the cell's own occupant stays selectable (E6's trap)", () => {
    const onCellsChange = vi.fn();
    const { container } = render(<PlannerGrid {...specialProps({ cells: FRANK_ON_LEAD, onCellsChange })} />);
    fireEvent.click(cellFor(container, "lead", SPECIAL_DATE));
    const frank = candidateLi("Frank");
    expect(frank.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(frank);
    expect(onCellsChange.mock.calls[0][0].find((c: GridCell) => c.rowId === "lead").occupants).toEqual([]);
  });

  it("threads `sundayDates`, so a WEEK exclusion reaches the weekend grid", () => {
    // 2026-08-09 is the second Sunday of August 2026 (spine below), and the rule
    // bars Gali from week 2. Without the spine `weekForColumn` cannot answer and
    // week exclusions are simply not evaluated — so this fails if the prop goes.
    const weekConfig: SolverConfig = {
      ...CONFLICT_CONFIG,
      conflicts: [],
      restrictions: [
        {
          id: "r1",
          person: "Gali",
          excludedPatterns: [],
          fairness: "none",
          fairnessSlack: 0,
          weekExclusions: [{ id: "w", week: 2, pattern: "*.*" }],
          caps: [],
        },
      ],
    };
    const spine = ["2026-08-02", "2026-08-09", "2026-08-16", "2026-08-23", "2026-08-30"];
    const { container, unmount } = render(
      <PlannerGrid {...baseProps({ config: weekConfig, sundayDates: spine })} />,
    );
    fireEvent.click(cellFor(container, "lead", "2026-08-09"));
    expect(candidateLi("Gali").getAttribute("aria-disabled")).toBe("true");
    unmount();

    const bare = render(<PlannerGrid {...baseProps({ config: weekConfig })} />);
    fireEvent.click(cellFor(bare.container, "lead", "2026-08-09"));
    expect(candidateLi("Gali").getAttribute("aria-disabled")).toBeNull();
  });

  it("does NOT read `eligible` — an unavailable member is a penalty, never a block (fact 19)", () => {
    // `eligible` is the FILLER's composite and folds in availability. Wiring the
    // picker to it would turn "marked this date unavailable" into a hard refusal
    // on a shipped surface, dressed up as rule enforcement.
    const away: RankMember[] = members.map((mm) =>
      mm._id === "m2" ? { ...mm, unavailableDates: [SPECIAL_DATE] } : mm,
    );
    const onCellsChange = vi.fn();
    const { container } = render(
      <PlannerGrid {...specialProps({ members: away, cells: [], onCellsChange })} />,
    );
    fireEvent.click(cellFor(container, "lead", SPECIAL_DATE));
    const gali = candidateLi("Gali");
    expect(within(gali).getByText("No disponible")).toBeTruthy();
    expect(gali.getAttribute("aria-disabled")).toBeNull();
    expect(overrideButtons()).toHaveLength(0);
    fireEvent.click(gali);
    expect(onCellsChange).toHaveBeenCalledTimes(1);
  });
});

describe("PlannerGrid — the trailing Saturday's week exclusions (T1)", () => {
  // Sat 31 Oct 2026 is October's trailing Saturday: solver week 5 (4 Sundays +
  // 1). The grid judges its rules over the spine `sundayDatesForColumn` hands
  // it — in production `ruleContextForTarget`, wired exactly as below
  // (`MonthGenerator.tsx`). It used to hand over NOVEMBER's spine (the Sunday
  // after the 31st is 1 Nov), so `weekForColumn` answered week 1: a week-1
  // exclusion blocked and a week-5 one did not, the opposite of the solver.
  const OCT = ["2026-10-04", "2026-10-11", "2026-10-18", "2026-10-25"];
  const columns = buildColumns({ sundayDates: OCT, activeSatDates: ["2026-10-31"] });
  const sundayDatesForColumn = (column: GridColumn) =>
    ruleContextForTarget(column.type, column.date)?.sundayDates ?? [];
  const excludedIn = (week: number): SolverConfig => ({
    sundayLeads: [], saturdayLeads: [], support: [], conflicts: [], presence: [],
    restrictions: [{
      id: "r1", person: "Gali", excludedPatterns: [], fairness: "none", fairnessSlack: 0,
      weekExclusions: [{ id: "w", week, pattern: "Sat.*" }], caps: [],
    }],
  });

  it("a week-5 exclusion blocks Gali on the 31st's Lead, and a week-1 exclusion does not", () => {
    const week5 = render(
      <PlannerGrid {...baseProps({ columns, sundayDates: OCT, sundayDatesForColumn, config: excludedIn(5) })} />,
    );
    fireEvent.click(cellFor(week5.container, "lead", "2026-10-31"));
    const blocked = candidateLi("Gali");
    expect(blocked.getAttribute("aria-disabled")).toBe("true");
    expect(within(blocked).getByText("Regla: excluido en la semana 5 (Sat.*)")).toBeTruthy();
    week5.unmount();

    const week1 = render(
      <PlannerGrid {...baseProps({ columns, sundayDates: OCT, sundayDatesForColumn, config: excludedIn(1) })} />,
    );
    fireEvent.click(cellFor(week1.container, "lead", "2026-10-31"));
    expect(candidateLi("Gali").getAttribute("aria-disabled")).toBeNull();
  });

  it("the seated-rule re-check flags a week-5 exclusion on the 31st, and not a week-1 one", () => {
    // `violationsByColumnId` — the check that runs over every seated occupant,
    // after a fill as after a hand placement — reads the same per-column spine.
    const seated = [{ date: "2026-10-31", rowId: "lead", memberIds: ["m2"], origin: "manual" as const }];
    const week5 = render(
      <PlannerGrid {...baseProps({ columns, cells: seated, sundayDates: OCT, sundayDatesForColumn, config: excludedIn(5) })} />,
    );
    expect(
      within(cellFor(week5.container, "lead", "2026-10-31")).getByText(/Gali: Regla: excluido en la semana 5 \(Sat\.\*\)/),
    ).toBeTruthy();
    week5.unmount();

    const week1 = render(
      <PlannerGrid {...baseProps({ columns, cells: seated, sundayDates: OCT, sundayDatesForColumn, config: excludedIn(1) })} />,
    );
    expect(within(cellFor(week1.container, "lead", "2026-10-31")).queryByText(/excluido en la semana/)).toBeNull();
  });
});

describe("PlannerGrid — P10, the override takes a second, deliberate action", () => {
  it("seats the blocked member and records them, only via 'Asignar de todos modos'", () => {
    const onCellsChange = vi.fn();
    const { container } = render(<PlannerGrid {...specialProps({ cells: FRANK_ON_LEAD, onCellsChange })} />);
    fireEvent.click(cellFor(container, "lead", SPECIAL_DATE));

    // The primary row first: it must do nothing at all.
    fireEvent.click(candidateLi("Gali"));
    expect(onCellsChange).not.toHaveBeenCalled();

    // Exactly one candidate offers the override — the rule-blocked one.
    const buttons = overrideButtons();
    expect(buttons).toHaveLength(1);
    expect(within(candidateLi("Gali")).getByRole("button", { name: "Asignar de todos modos" })).toBeTruthy();

    fireEvent.click(buttons[0]);
    expect(onCellsChange).toHaveBeenCalledTimes(1);
    const cell = onCellsChange.mock.calls[0][0].find((c: GridCell) => c.rowId === "lead");
    expect(cell.occupants.map((o: { memberId: string }) => o.memberId)).toEqual(["m1", "m2"]);
    expect(cell.overrides).toEqual(["m2"]);
    // And WHICH rule was waived, recorded with the seating: an override that
    // only knows "Gali, here" is inherited by every rule written afterwards.
    expect(cell.overrideReasons).toEqual({ m2: "Regla: no puede coincidir con Frank" });
  });

  it("offers NO override for a same-category double — D6 is not a judgement call", () => {
    // Frank holds Lead; the BGV picker refuses him as a double. That refusal is
    // a data error on two shipped surfaces, not something to wave through.
    //
    // The config must ALSO rule-block him here, or this test passes for the
    // wrong reason: with `Frank !with Gali on *.Lead` alone his
    // `ruleBlockedReason` on BGV is null, `overridable` is already false on its
    // FIRST term, and the `!candidate.blockedReason` term it exists to pin can
    // be deleted with every test still green. `Frank !in *.BGV` is what makes
    // him carry both refusals at once.
    const bothRefusals: SolverConfig = {
      ...CONFLICT_CONFIG,
      restrictions: [
        {
          id: "r-frank-bgv",
          person: "Frank",
          excludedPatterns: ["*.BGV"],
          fairness: "none",
          fairnessSlack: 0,
          weekExclusions: [],
          caps: [],
        },
      ],
    };
    const { container } = render(
      <PlannerGrid {...specialProps({ cells: FRANK_ON_LEAD, config: bothRefusals })} />,
    );
    fireEvent.click(cellFor(container, "bgv", SPECIAL_DATE));
    const frank = candidateLi("Frank");
    expect(frank.getAttribute("aria-disabled")).toBe("true");
    // Both refusals really are live on this row: the double wins the wording
    // (`title`), and the rule is named in the row's own text.
    expect(frank.getAttribute("title")).toMatch(/Lead/);
    expect(within(frank).getByText(/Regla: excluido de \*\.BGV/)).toBeTruthy();
    expect(overrideButtons()).toHaveLength(0);
  });

  /** Gali seated past `Frank !with Gali on *.Lead`, the waived rule recorded. */
  const OVERRIDDEN_PAIR: InputGridCell[] = [
    {
      date: SPECIAL_DATE,
      rowId: "lead",
      memberIds: ["m1", "m2"],
      origin: "manual",
      overrides: ["m2"],
      overrideReasons: { m2: "Regla: no puede coincidir con Frank" },
    },
  ];

  it("renders a persistent 'regla anulada' marker naming the rule, and does NOT re-flag (E13)", () => {
    const cells = OVERRIDDEN_PAIR;
    const { container } = render(<PlannerGrid {...specialProps({ cells })} />);
    const cell = cellFor(container, "lead", SPECIAL_DATE);
    expect(within(cell).getByText(/Regla anulada — Gali: Regla: no puede coincidir con Frank/)).toBeTruthy();
    // Neither party is flagged: one override covers the seating from both ends.
    expect(within(cell).queryByText(/⚠/)).toBeNull();
  });

  it("clears the record when the member is removed", () => {
    const cells = OVERRIDDEN_PAIR;
    const onCellsChange = vi.fn();
    const { container } = render(<PlannerGrid {...specialProps({ cells, onCellsChange })} />);
    fireEvent.click(cellFor(container, "lead", SPECIAL_DATE));
    fireEvent.click(candidateLi("Gali"));
    const next = onCellsChange.mock.calls[0][0].find((c: GridCell) => c.rowId === "lead");
    expect(next.occupants.map((o: { memberId: string }) => o.memberId)).toEqual(["m1"]);
    // A stale entry would silence E13 if the same person were ever re-seated.
    expect(next.overrides).toEqual([]);
    expect(next.overrideReasons).toEqual({});
  });

  it("prunes overrides and reasons PER MEMBER, in the SAME call as the write — a survivor's exception is untouched", () => {
    // Two INDEPENDENTLY overridden members on one cell. The single-override
    // fixture above (`OVERRIDDEN_PAIR`) cannot tell "prune the id that left"
    // apart from "wipe overrides whenever the cell changes" — both produce
    // `overrides: []`. A second, surviving override is the only way to prove
    // `withUpdatedCell` keeps `prior.filter(id => seated.has(id))` selective,
    // per `PlannerGrid.tsx:286-298`.
    const twoOverrides: InputGridCell[] = [
      {
        date: SPECIAL_DATE,
        rowId: "lead",
        memberIds: ["m1", "m2", "m3"],
        origin: "manual",
        overrides: ["m2", "m3"],
        overrideReasons: {
          m2: "Regla: no puede coincidir con Frank",
          m3: "Regla: excluido de *.Lead",
        },
      },
    ];
    const onCellsChange = vi.fn();
    const { container } = render(<PlannerGrid {...specialProps({ cells: twoOverrides, onCellsChange })} />);
    fireEvent.click(cellFor(container, "lead", SPECIAL_DATE));
    fireEvent.click(candidateLi("Gali"));
    // The single-call contract: ONE `onCellsChange` carries both the occupant
    // write AND the override prune — never a write followed by a separate
    // reconciliation pass that could observe the two out of sync.
    expect(onCellsChange).toHaveBeenCalledTimes(1);
    const next = onCellsChange.mock.calls[0][0].find((c: GridCell) => c.rowId === "lead");
    expect(next.occupants.map((o: { memberId: string }) => o.memberId)).toEqual(["m1", "m3"]);
    // Gali's exception leaves with her seat...
    expect(next.overrides).toEqual(["m3"]);
    // ...but Lia's survives, reason text untouched — a wholesale wipe would
    // fail this exactly as it would fail the single-override case above.
    expect(next.overrideReasons).toEqual({ m3: "Regla: excluido de *.Lead" });
  });

  it("flags a rule ADDED AFTER the override fresh, instead of pre-sanctioning it", () => {
    // The walked failure: the admin overrides Gali onto Lead past
    // `Frank !with Gali`; a week later they add `Gali !in *.Lead`. Scoped to
    // (date, row, member), the override covers the new rule too and the cell
    // reads "Regla anulada — Gali: Regla: excluido de *.Lead" — an exception the
    // admin never made, presented as one they did. Nothing re-runs Auto and no
    // cell changes here; only the config does.
    const withNewRule: SolverConfig = {
      ...CONFLICT_CONFIG,
      restrictions: [
        {
          id: "r-gali-lead",
          person: "Gali",
          excludedPatterns: ["*.Lead"],
          fairness: "none",
          fairnessSlack: 0,
          weekExclusions: [],
          caps: [],
        },
      ],
    };
    const { container, rerender } = render(<PlannerGrid {...specialProps({ cells: OVERRIDDEN_PAIR })} />);
    expect(
      within(cellFor(container, "lead", SPECIAL_DATE)).getByText(/Regla anulada — Gali/),
    ).toBeTruthy();

    rerender(<PlannerGrid {...specialProps({ cells: OVERRIDDEN_PAIR, config: withNewRule })} />);
    const cell = cellFor(container, "lead", SPECIAL_DATE);
    expect(within(cell).getByText(/⚠ Gali: Regla: excluido de \*\.Lead/)).toBeTruthy();
    expect(within(cell).queryByText(/Regla anulada/)).toBeNull();
  });
});

describe("PlannerGrid — E13 re-checks what is already seated", () => {
  /** The shape `applySolveResponse` writes: seated by the solver, not by hand. */
  const SOLVER_PAIR: InputGridCell[] = [
    { date: SPECIAL_DATE, rowId: "lead", memberIds: ["m1", "m2"], origin: "auto" },
  ];

  it("flags a violating pair the SOLVER produced, naming the rule for both", () => {
    const { container } = render(<PlannerGrid {...specialProps({ cells: SOLVER_PAIR })} />);
    const cell = cellFor(container, "lead", SPECIAL_DATE);
    expect(within(cell).getByText(/⚠ Frank: Regla: no puede coincidir con Gali/)).toBeTruthy();
    expect(within(cell).getByText(/⚠ Gali: Regla: no puede coincidir con Frank/)).toBeTruthy();
  });

  it("lets the flagged pair still be UN-SEATED — the trap the self-exemption exists for", () => {
    // `CandidateRow` guards onClick and onKeyDown on `!blocked`, so if the rules
    // refused a cell's own occupants the admin's only escape from a solver-made
    // violation would be discarding the month.
    const onCellsChange = vi.fn();
    const { container } = render(<PlannerGrid {...specialProps({ cells: SOLVER_PAIR, onCellsChange })} />);
    fireEvent.click(cellFor(container, "lead", SPECIAL_DATE));
    const gali = candidateLi("Gali");
    expect(gali.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(gali);
    expect(
      onCellsChange.mock.calls[0][0]
        .find((c: GridCell) => c.rowId === "lead")
        .occupants.map((o: { memberId: string }) => o.memberId),
    ).toEqual(["m1"]);
  });

  it("flags a violation created by EDITING the rules after the month was seated", () => {
    // Same cells throughout — only the config arrives. Nothing re-runs Auto.
    const { container, rerender } = render(
      <PlannerGrid {...baseProps({ columns: SPECIAL_ONLY, cells: SOLVER_PAIR })} />,
    );
    expect(within(cellFor(container, "lead", SPECIAL_DATE)).queryByText(/⚠/)).toBeNull();
    rerender(<PlannerGrid {...specialProps({ cells: SOLVER_PAIR })} />);
    expect(within(cellFor(container, "lead", SPECIAL_DATE)).getByText(/⚠ Gali/)).toBeTruthy();
  });

  it("flags a violation sitting PAST the target on its own chip, like a duplicate", () => {
    const cells: InputGridCell[] = [
      { date: SPECIAL_DATE, rowId: "lead", memberIds: ["m3", "m1", "m2"], origin: "auto" },
    ];
    const { container } = render(<PlannerGrid {...specialProps({ cells })} />);
    const cell = cellFor(container, "lead", SPECIAL_DATE);
    // Lead's target is 2, so Gali is the extra one — and she has a chip.
    const chip = cell.querySelector('[data-occupant="m2"]') as HTMLElement;
    expect(chip.getAttribute("data-over-target")).toBe("true");
    expect(chip.textContent).toContain("⚠");
  });

  it("does not flag an unrelated pairing", () => {
    const cells: InputGridCell[] = [
      { date: SPECIAL_DATE, rowId: "lead", memberIds: ["m1", "m3"], origin: "auto" },
    ];
    const { container } = render(<PlannerGrid {...specialProps({ cells })} />);
    expect(within(cellFor(container, "lead", SPECIAL_DATE)).queryByText(/⚠/)).toBeNull();
  });
});

describe("PlannerGrid — a config persisted before `conflicts`/`presence` existed", () => {
  // `MonthGenerator` hydrates `owt_solver_config_v3` checking only that
  // `sundayLeads` and `restrictions` are arrays. A value written before those
  // two fields were added sets state with them `undefined` — and it is sitting
  // in an admin's browser right now. Passing it to `rankCandidates` reads it
  // DURING RENDER, so an unguarded iteration is a white screen on the planner.
  //
  // These tests cover the GRID's render path only. The generator's own config
  // step crashes FIRST and harder on the same value — `MemberPool` and
  // `RuleBuilder` iterate the raw config on their first render — and nothing in
  // `ruleEnforcement` is on that path. `MonthGenerator`'s hydration normaliser
  // is the sole guard there; see the comment at its `STORAGE_KEY` read.
  const LEGACY = {
    sundayLeads: [],
    saturdayLeads: [],
    support: [],
    restrictions: [
      {
        id: "r1",
        person: "Gali",
        excludedPatterns: ["*.Lead"],
        fairness: "none",
        fairnessSlack: 0,
        weekExclusions: [],
        caps: [],
      },
    ],
  } as unknown as PlannerGridProps["config"];

  it("renders the grid and the picker, and still enforces the rules it does carry", () => {
    const { container } = render(
      <PlannerGrid {...baseProps({ columns: SPECIAL_ONLY, config: LEGACY })} />,
    );
    expect(screen.getByText("Lead")).toBeTruthy();
    fireEvent.click(cellFor(container, "lead", SPECIAL_DATE));
    expect(candidateLi("Gali").getAttribute("aria-disabled")).toBe("true");
    expect(candidateLi("Frank").getAttribute("aria-disabled")).toBeNull();
  });
});

describe("declared instruments on the planner (spec §7, §6.3)", () => {
  const KEYS_ROW = "instrumento:Keys";
  const FIRST_COLUMN_ID = SUNDAY_ONLY[0].columnId;
  const keysPlayer: RankMember = {
    _id: "k1",
    member_name: "Zoe Keys",
    memberType: ["instrumento"],
    instruments: ["Keys"],
  };
  const drummer: RankMember = {
    _id: "d1",
    member_name: "Anel Drums",
    memberType: ["instrumento"],
    instruments: ["Drums"],
  };

  it("labels an undeclared candidate «Sin declarar» in its own element and sorts it after declared ones", () => {
    const { container } = render(
      <PlannerGrid {...baseProps({ members: [drummer, keysPlayer] })} />,
    );
    // Open the Keys picker on the first column.
    fireEvent.click(container.querySelector(`[data-row-id="${KEYS_ROW}"]`)!);
    const picker = container.querySelector("[data-candidate-picker]") as HTMLElement;
    const rows = within(picker).getAllByRole("button", { name: /Keys|Drums/ });
    expect(rows[0].textContent).toContain("Zoe Keys");
    const anel = rows.find((r) => r.textContent?.includes("Anel Drums"))!;
    expect(within(anel).getByText("Sin declarar")).toBeTruthy();
    expect(within(anel).getByText("Anel Drums")).toBeTruthy(); // name is its own text node
  });

  it("warns on an instrument cell whose occupant does not declare the instrument, naming it", () => {
    const { container } = render(
      <PlannerGrid
        {...baseProps({
          members: [drummer],
          cells: [{ columnId: FIRST_COLUMN_ID, rowId: KEYS_ROW, occupants: [{ memberId: "d1" }], origin: "manual" }],
        })}
      />,
    );
    const cell = container.querySelector(`[data-row-id="${KEYS_ROW}"]`)!;
    expect(cell.textContent).toContain("Anel Drums: no declara Keys — revísalo en Personas (super admin)");
    expect(cell.textContent).not.toContain("su Tipo ya no incluye");
  });

  it("does not warn on a custom instrument row outside the vocabulary", () => {
    const { container } = render(
      <PlannerGrid
        {...baseProps({
          members: [drummer],
          rows: [...buildRows(), { id: "instrumento:Piano", label: "Piano", category: "instrumento", target: 1 }],
          cells: [{ columnId: FIRST_COLUMN_ID, rowId: "instrumento:Piano", occupants: [{ memberId: "d1" }], origin: "manual" }],
        })}
      />,
    );
    expect(container.querySelector(`[data-row-id="instrumento:Piano"]`)!.textContent).not.toContain("no declara");
  });

  it("drops an instrument «Sin cubrir» once a human fills the cell, and keeps a partial Coro's two", () => {
    const unfilled = [
      { columnId: FIRST_COLUMN_ID, rowId: KEYS_ROW },
      { columnId: FIRST_COLUMN_ID, rowId: "coro" },
      { columnId: FIRST_COLUMN_ID, rowId: "coro" },
    ];
    const { container, rerender } = render(
      <PlannerGrid {...baseProps({ members: [keysPlayer], unfilled })} />,
    );
    expect(screen.getByText("Lugares sin cubrir (faltó gente): 3")).toBeTruthy();
    rerender(
      <PlannerGrid
        {...baseProps({
          members: [keysPlayer],
          unfilled,
          cells: [
            { columnId: FIRST_COLUMN_ID, rowId: KEYS_ROW, occupants: [{ memberId: "k1" }], origin: "manual" },
            { columnId: FIRST_COLUMN_ID, rowId: "coro", occupants: [{ memberId: "k1" }], origin: "manual" },
          ],
        })}
      />,
    );
    expect(screen.getByText("Lugares sin cubrir (faltó gente): 2")).toBeTruthy();
    expect(container.querySelector(`[data-row-id="${KEYS_ROW}"]`)!.textContent).not.toContain("Sin cubrir");
    expect(container.querySelector(`[data-row-id="coro"]`)!.textContent).toContain("Sin cubrir");
  });
});

describe("«Solo llenar vacíos» — the confirm copy", () => {
  it("says what Auto will do with the switch on, and today's copy with it off", () => {
    const { rerender } = render(<PlannerGrid {...baseProps({ fillEmpty: { enabled: false, onChange: vi.fn(), emptyVoiceSeats: 7 } })} />);
    fireEvent.click(screen.getByRole("button", { name: /Auto-asignar/ }));
    expect(screen.getByText(/Esto reemplazará toda asignación de voz/)).toBeTruthy();
    rerender(<PlannerGrid {...baseProps({ fillEmpty: { enabled: true, onChange: vi.fn(), emptyVoiceSeats: 7 } })} />);
    expect(screen.getByText(/Solo se llenarán los 7 lugares de voz vacíos/)).toBeTruthy();
    expect(screen.getByText(/Los instrumentos vacíos se completan sin mover a nadie; FOH no se toca/)).toBeTruthy();
    expect(screen.queryByText(/Esto reemplazará toda asignación de voz/)).toBeNull();
  });

  it("says «Solo se llenará 1 lugar de voz vacío» at one seat — singular verb, no article (R11)", () => {
    render(<PlannerGrid {...baseProps({ fillEmpty: { enabled: true, onChange: vi.fn(), emptyVoiceSeats: 1 } })} />);
    fireEvent.click(screen.getByRole("button", { name: /Auto-asignar/ }));
    expect(screen.getByText(
      /^Solo se llenará 1 lugar de voz vacío \(Lead, BGV, Coro\); lo que ya está puesto se respeta y se envía al solver como fijo\. Los instrumentos vacíos se completan sin mover a nadie; FOH no se toca\./,
    )).toBeTruthy();
    expect(screen.queryByText(/llenarán|los 1/)).toBeNull();
  });

  it("disables the switch while Auto is pending", () => {
    render(<PlannerGrid {...baseProps({
      autoState: { pending: true, error: null, disabledReason: null },
      fillEmpty: { enabled: false, onChange: vi.fn(), emptyVoiceSeats: 0 },
    })} />);
    expect((screen.getByRole("switch", { name: "Solo llenar vacíos" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("«Borrar» menus", () => {
  const clear = (over: Partial<{ disabled: boolean }> = {}) => ({
    countFor: (scope: { kind: string }, what: string) => (scope.kind === "month" ? 10 : 2) + (what === "both" ? 1 : 0),
    onClear: vi.fn(),
    disabled: false,
    ...over,
  });

  it("offers the month's three items with live counts from the toolbar", () => {
    const c = clear();
    render(<PlannerGrid {...baseProps({ clear: c })} />);
    fireEvent.click(screen.getByRole("button", { name: "Borrar" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Voces e instrumentos (11)" }));
    expect(c.onClear).toHaveBeenCalledWith({ kind: "month" }, "both");
  });

  it("puts a service-scoped menu in each column header", () => {
    const c = clear();
    const props = baseProps({ clear: c });
    render(<PlannerGrid {...props} />);
    const column = props.columns[0];
    fireEvent.click(screen.getByRole("button", { name: `Borrar en ${column.date}` }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Instrumentos (2)" }));
    expect(c.onClear).toHaveBeenCalledWith({ kind: "service", columnId: column.columnId }, "instruments");
  });

  it("disables every «Borrar» while Auto is pending", () => {
    render(<PlannerGrid {...baseProps({ clear: clear({ disabled: true }) })} />);
    for (const b of screen.getAllByRole("button", { name: /^Borrar/ })) expect((b as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("PlannerGrid — «Editar servicio» draws one column, judges the month", () => {
  const AUGUST = buildColumns({ sundayDates: ["2026-08-02", "2026-08-09"], activeSatDates: [] });
  const SPINE = ["2026-08-02", "2026-08-09", "2026-08-16", "2026-08-23", "2026-08-30"];
  const [first, second] = AUGUST;

  it("renders only `onlyColumnId`'s cells and header, and drops «Pantalla completa»", () => {
    const { container } = render(
      <PlannerGrid {...baseProps({ mode: "stored", columns: AUGUST, onlyColumnId: second.columnId })} />,
    );
    expect(container.querySelector(`[data-row-id="lead"][data-date="${second.date}"]`)).toBeTruthy();
    expect(container.querySelector(`[data-row-id="lead"][data-date="${first.date}"]`)).toBeNull();
    expect(screen.queryByRole("button", { name: /Pantalla completa/ })).toBeNull();
  });

  it("an id that names no column draws the whole month", () => {
    const { container } = render(
      <PlannerGrid {...baseProps({ mode: "stored", columns: AUGUST, onlyColumnId: "gone" })} />,
    );
    expect(container.querySelector(`[data-row-id="lead"][data-date="${first.date}"]`)).toBeTruthy();
    expect(container.querySelector(`[data-row-id="lead"][data-date="${second.date}"]`)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Pantalla completa/ })).toBeTruthy();
  });

  it("offers no «Copiar a todo el mes»: it would rewrite services that are not on screen", () => {
    const cells: InputGridCell[] = [{ date: second.date, rowId: "instrumento:Drums", memberIds: ["d1"], origin: "manual" }];
    const single = render(
      <PlannerGrid {...baseProps({ mode: "stored", columns: AUGUST, cells, onlyColumnId: second.columnId })} />,
    );
    // The copy is offered on the active cell, so both halves activate the same one first.
    fireEvent.click(cellFor(single.container, "instrumento:Drums", second.date));
    expect(single.queryByText("Copiar a todo el mes")).toBeNull();
    single.unmount();
    const month = render(<PlannerGrid {...baseProps({ mode: "stored", columns: AUGUST, cells })} />);
    fireEvent.click(cellFor(month.container, "instrumento:Drums", second.date));
    expect(month.queryByText("Copiar a todo el mes")).toBeTruthy();
  });

  it("a row held only on a hidden date is refused with THAT date, not «vacía la fila»", () => {
    const cells: InputGridCell[] = [{ date: first.date, rowId: "instrumento:Drums", memberIds: ["d1"], origin: "manual" }];
    const onRowsChange = vi.fn();
    render(
      <PlannerGrid {...baseProps({ mode: "stored", columns: AUGUST, cells, onRowsChange, onlyColumnId: second.columnId })} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Eliminar fila Drums" }));
    expect(onRowsChange).not.toHaveBeenCalled();
    expect(screen.getByText(/Ocupada en otro servicio \(2 ago\)/)).toBeTruthy();
    expect(screen.queryByText(/Vacía la fila/)).toBeNull();
  });

  it("a seat in the HIDDEN column still weighs on the picker's order", () => {
    // Same alphabetical trap as the D12 ranking tests: Anel leads the 2nd and sorts first by
    // name, Zoe has served nothing. If the hidden column stopped feeding the in-grid load,
    // both would read 0 and Anel would wrongly come first on the 9th.
    const localMembers: RankMember[] = [
      { _id: "anel", member_name: "Anel", memberType: ["voz"] },
      { _id: "zoe", member_name: "Zoe", memberType: ["voz"] },
    ];
    const cells: InputGridCell[] = [{ date: first.date, rowId: "lead", memberIds: ["anel"], origin: "manual" }];
    const { container } = render(
      <PlannerGrid {...baseProps({
        mode: "stored", columns: AUGUST, cells, members: localMembers, sundayDates: SPINE, onlyColumnId: second.columnId,
      })} />,
    );
    fireEvent.click(cellFor(container, "lead", second.date));
    const names = screen.getAllByRole("button").filter((el) => el.tagName === "LI").map((el) => el.textContent ?? "");
    const anelIdx = names.findIndex((n) => n.includes("Anel"));
    const zoeIdx = names.findIndex((n) => n.includes("Zoe"));
    expect(zoeIdx).toBeGreaterThanOrEqual(0);
    expect(anelIdx).toBeGreaterThan(zoeIdx);
  });
});

// ─── The candidates sheet (ADR-0070's Admin pass) ─────────────────────────────
// Below `xl` the picker is a `CueDialog` sheet, not a column under the month. jsdom
// answers every media query `false`, so every suite above renders the column; this
// block is the one that says the screen is narrow, and it says so explicitly — the
// `selectPopover.test.tsx` shape.
describe("the candidates picker as a sheet below xl", () => {
  const NARROW = "(max-width: 1279.98px)";
  const original = Object.getOwnPropertyDescriptor(window, "matchMedia");

  function mockWidth(narrow: boolean) {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: query === NARROW ? narrow : false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }

  afterEach(() => {
    cleanup();
    if (original) Object.defineProperty(window, "matchMedia", original);
    // @ts-expect-error — back to the un-stubbed jsdom shape every other suite renders in.
    else delete window.matchMedia;
  });

  function renderNarrow(props: PlannerGridProps) {
    return render(
      <CueDialogProvider>
        <PlannerGrid {...props} />
      </CueDialogProvider>,
    );
  }

  it("opens as a sheet, searches by name without accents, toggles a seat and closes on «Listo»", async () => {
    mockWidth(true);
    const onCellsChange = vi.fn();
    const { container } = renderNarrow(baseProps({ onCellsChange }));
    fireEvent.click(
      within(cellFor(container, "lead", "2026-08-09")).getByRole("button", { name: /Candidatos para Lead/ }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Candidatos" });
    // The region the column carried — same name, so focus and the wiring tests read the same label.
    expect(within(dialog).getByRole("region", { name: /Candidatos para Lead/ })).toBeTruthy();
    // No column beside the grid while the sheet is up.
    expect(container.querySelector("[data-candidate-picker]")).toBeNull();

    const search = within(dialog).getByLabelText("Buscar candidato") as HTMLInputElement;
    fireEvent.change(search, { target: { value: "MAU" } });
    expect(within(dialog).getByText("Mau")).toBeTruthy();
    expect(within(dialog).queryByText("Gali")).toBeNull();
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(within(dialog).getByText("Nadie con ese nombre.")).toBeTruthy();
    fireEvent.change(search, { target: { value: "" } });

    fireEvent.click(within(dialog).getByText("Mau"));
    expect(onCellsChange).toHaveBeenCalledTimes(1);

    fireEvent.click(within(dialog).getByRole("button", { name: "Listo" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Candidatos" })).toBeNull());
  });

  it("stays a column at xl and above", () => {
    mockWidth(false);
    const { container } = renderNarrow(baseProps());
    fireEvent.click(
      within(cellFor(container, "lead", "2026-08-09")).getByRole("button", { name: /Candidatos para Lead/ }),
    );
    expect(screen.queryByRole("dialog", { name: "Candidatos" })).toBeNull();
    expect(container.querySelector("[data-candidate-picker]")).toBeTruthy();
    expect(screen.getByRole("region", { name: /Candidatos para Lead/ })).toBeTruthy();
  });
});
