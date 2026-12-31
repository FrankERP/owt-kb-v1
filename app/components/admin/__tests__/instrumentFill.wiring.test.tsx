/** @vitest-environment jsdom */
// The instrument filler, WIRED — `instrumentFill.test.ts` proves the pure
// function; this file proves `applySpecialFill` actually calls it on every
// `handleAuto` exit and that the failure-exit `unfilled` filter drops its
// entries the same way it drops a special's, or a solver refusal (D15's
// normal failure) would re-append the same empty instrument seats every time
// Auto is pressed.
//
// Modelled on `localFill.wiring.test.tsx` — same header, `Gen`, hooks,
// fixtures and DOM helpers, copied verbatim.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import MonthGenerator from "../MonthGenerator";
import { readyRules } from "./rulesHarness";
import { AdminProviders } from "./providersHarness";
import type { SolverConfigController } from "../solverConfigSource";
import { stubFetchWithHistory } from "./derivedHistoryHarness";
import { DEFAULT_SOLVER_CONFIG } from "../solverConfigDefaults";

/**
 * `MonthGenerator` with the shared rule set supplied.
 *
 * The prop is REQUIRED on the component (an optional one defaulting to
 * `DEFAULT_SOLVER_CONFIG` is the "a failed read looks like the defaults"
 * collapse the cutover exists to prevent), so every render has to name a state.
 * `DEFAULT_RULES` is `ready` holding `DEFAULT_SOLVER_CONFIG` — production's
 * state, and byte-for-byte the rule set these tests exercised before the
 * cutover, when it was the component's own initial state. A stable module-level
 * object, so the load-sync effect fires once rather than on every render.
 */
const DEFAULT_RULES = readyRules();

function Gen({
  rules = DEFAULT_RULES,
  ...props
}: Omit<React.ComponentProps<typeof MonthGenerator>, "rules"> & {
  rules?: SolverConfigController;
}) {
  return (
    <AdminProviders>
      <MonthGenerator {...props} rules={rules} />
    </AdminProviders>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

beforeEach(() => {
  localStorage.clear();
});

// ─── Fixtures ────────────────────────────────────────────────────────────────

const m = (id: string, member_name: string, alias: string, memberType = ["voz"]) => ({
  _id: id,
  member_name,
  alias,
  memberType,
});

/** alias ≠ member_name for every member — the property the rules hang on. */
const LILI = m("lili", "Mirta Lilí Escobar", "Lilí");
const NAYE = m("naye", "Nizarindani Cruz Acosta", "Naye");
const ANEL = m("anel", "Anel Kenia Valdivia", "Anel", ["voz", "sunday_lead"]);
const BETO = m("beto", "Alberto Ruiz Cano", "Beto");

// ─── DOM helpers ─────────────────────────────────────────────────────────────

function setMonthYear(container: HTMLElement, month: number, year: number) {
  fireEvent.change(container.querySelector("select") as HTMLSelectElement, {
    target: { value: String(month) },
  });
  fireEvent.change(container.querySelector('input[type="number"]') as HTMLInputElement, {
    target: { value: String(year) },
  });
}

function deselectAll(container: HTMLElement, kind: "sunday" | "saturday") {
  const dates = Array.from(container.querySelectorAll(`[data-day-kind="${kind}"]`)).map((el) =>
    el.getAttribute("data-date"),
  );
  for (const date of dates) {
    const cell = container.querySelector(`[data-date="${date}"]`);
    if (cell?.getAttribute("data-selected") === "true") fireEvent.click(cell);
  }
}

/** Ticks a member in the "Líderes Domingo" pool, so `buildSolveRequest` passes. */
function selectSundayLead(container: HTMLElement, displayName: string) {
  const heading = Array.from(container.querySelectorAll("p")).find(
    (p) => p.textContent === "Líderes Domingo",
  )!;
  const pool = heading.closest("div")!.parentElement as HTMLElement;
  const label = within(pool).getByText(displayName).closest("label") as HTMLElement;
  fireEvent.click(within(label).getByRole("checkbox"));
}

function preview() {
  fireEvent.click(screen.getByRole("button", { name: /Previsualizar/ }));
}

/** Auto is behind a confirmation step. */
function runAuto() {
  fireEvent.click(screen.getByRole("button", { name: /Auto-asignar/ }));
  fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
}

const cellAt = (container: HTMLElement, rowId: string, date: string) =>
  container.querySelector(`[data-row-id="${rowId}"][data-date="${date}"]`) as HTMLElement;

interface RolesCall {
  date: string;
  body: Record<string, unknown>;
}

/** Stubs `fetch`: the solve endpoint answers `solve`, roles-create records. */
function stubFetch(solve: () => unknown) {
  const calls: RolesCall[] = [];
  const fetchMock = vi.fn(async (url: string, init: { body: string }) => {
    if (url === "/api/admin/solve") return solve();
    if (url === "/api/admin/roles") {
      const body = JSON.parse(init.body) as Record<string, unknown>;
      calls.push({ date: body.date as string, body });
      return { ok: true, status: 200, json: async () => ({}) };
    }
    throw new Error(`unexpected fetch to ${url}`);
  });
  // The derived history read is answered ahead of this mock (the display reads
  // it; Auto re-reads it only while `SOLVER_SENDS_HISTORY` is true — ADR-0046);
  // an unknown URL still throws, so the harness keeps the display's read quiet.
  stubFetchWithHistory(fetchMock);
  return { fetchMock, calls };
}

/** Declared players. Zoe is away every Sunday of March 2026, so Keys stays empty. */
const SUNDAYS = ["2026-03-01", "2026-03-08", "2026-03-15", "2026-03-22", "2026-03-29"];
const RODRI = { ...m("rodri", "Rogelio Lozano Paredes", "Rodri", ["instrumento"]), instruments: ["Drums"] };
const PACO = { ...m("paco", "Federico Iturbe", "Paco", ["instrumento"]), instruments: ["Drums"] };
const ZOE = { ...m("zoe", "Zoraida Ponce Lima", "Zoe", ["instrumento"]), instruments: ["Keys"], unavailableDates: SUNDAYS };

const refusal = () => ({
  ok: true,
  status: 200,
  json: async () => ({ ok: false, error: "El solver no encontró solución." }),
});

describe("Auto fills instrument seats on every exit", () => {
  function setup(solve: () => unknown, allRoles?: React.ComponentProps<typeof MonthGenerator>["allRoles"]) {
    const { fetchMock } = stubFetch(solve);
    const view = render(
      <Gen members={[ANEL, LILI, NAYE, BETO, RODRI, PACO, ZOE]} existingRoles={[]} allRoles={allRoles} onClose={vi.fn()} onCreated={vi.fn()} />,
    );
    setMonthYear(view.container, 3, 2026);
    deselectAll(view.container, "saturday");
    selectSundayLead(view.container, "Anel");
    preview();
    return { ...view, fetchMock };
  }

  it("seats the drummers alternating even when the solver refuses the month", async () => {
    const { container, fetchMock } = setup(refusal);
    runAuto();
    await waitFor(() => expect(cellAt(container, "instrumento:Drums", SUNDAYS[0]).textContent).toContain("Paco"));
    // The exit under test is the SOLVER's refusal (D15), not a history-read refusal.
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/admin/solve")).toBe(true);
    expect(screen.getByText(/El solver no encontró solución/)).toBeTruthy();
    expect(cellAt(container, "instrumento:Drums", SUNDAYS[1]).textContent).toContain("Rodri");
    expect(cellAt(container, "instrumento:Drums", SUNDAYS[2]).textContent).toContain("Paco");
  });

  it("reads the saved services: the odd Sunday goes to whoever has played less (ADR-0112)", async () => {
    // Five Sundays for two drummers. By name Paco would get three; he already played in February.
    const february = [{
      _type: "sunday_role" as const, date: "2026-02-15", leads: [], bgvs: [], chorus: [], foh: [],
      instruments: [{ person: { _id: "paco" } }],
    }];
    const drums = (container: HTMLElement) => SUNDAYS.map((d) => cellAt(container, "instrumento:Drums", d).textContent ?? "");
    const { container } = setup(refusal, february);
    runAuto();
    await waitFor(() => expect(drums(container).every((t) => /Paco|Rodri/.test(t))).toBe(true));
    expect(drums(container).filter((t) => t.includes("Rodri"))).toHaveLength(3);
  });

  it("reports the empty Keys seats once, and does not double-count them when Auto runs twice", async () => {
    const { container } = setup(refusal);
    runAuto();
    // Five Keys seats empty (Zoe away). The solver's own unfilled is absent on refusal.
    await waitFor(() => expect(screen.getByText("Lugares sin cubrir (faltó gente): 5")).toBeTruthy());
    expect(cellAt(container, "instrumento:Keys", SUNDAYS[0]).textContent).toContain("Sin cubrir");
    runAuto();
    await waitFor(() => expect(screen.getByText("Lugares sin cubrir (faltó gente): 5")).toBeTruthy());
  });

  it("does not mark a row nobody declares", async () => {
    const { container } = setup(refusal);
    runAuto();
    await waitFor(() => expect(screen.getByText("Lugares sin cubrir (faltó gente): 5")).toBeTruthy());
    expect(cellAt(container, "instrumento:Bass", SUNDAYS[0]).textContent).not.toContain("Sin cubrir");
  });
});

describe("Auto says why the solver refused, and which rule it did not apply", () => {
  function setup(solve: () => unknown, rules = DEFAULT_RULES) {
    const { fetchMock } = stubFetch(solve);
    const view = render(
      <Gen rules={rules} members={[ANEL, LILI, NAYE, BETO, RODRI, PACO, ZOE]} existingRoles={[]} onClose={vi.fn()} onCreated={vi.fn()} />,
    );
    setMonthYear(view.container, 3, 2026);
    deselectAll(view.container, "saturday");
    selectSundayLead(view.container, "Anel");
    preview();
    return { ...view, fetchMock };
  }

  it("shows the solver's own reason from the 422 body, not only the generic line", async () => {
    // The route answers a solver `ok: false` with a 422 (route.ts). The client used to
    // read a body only on a 2xx, so this reason never reached the admin.
    const { container } = setup(() => ({
      ok: false,
      status: 422,
      json: async () => ({ ok: false, error: "weekends_w_sat must use 1-based indexes 1..5." }),
    }));
    runAuto();
    await waitFor(() =>
      expect(screen.getByText("El solver no encontró solución. Motivo del solver: weekends_w_sat must use 1-based indexes 1..5.")).toBeTruthy(),
    );
    // Still the refusal exit: instruments fill, as on every exit.
    expect(cellAt(container, "instrumento:Drums", SUNDAYS[0]).textContent).toContain("Paco");
  });

  it("leaves a Saturday minimum out of a month with no Saturday for Auto, and says so", async () => {
    const rules = readyRules({
      ...DEFAULT_SOLVER_CONFIG,
      restrictions: [
        ...DEFAULT_SOLVER_CONFIG.restrictions,
        {
          id: "beto-sat", person: "Beto", excludedPatterns: [], fairness: "none", fairnessSlack: 0,
          weekExclusions: [],
          caps: [{ id: "c1", pattern: "Sat.*", op: "==", value: 1, relative: false, relOffset: 2 }],
        },
      ],
    });
    const { fetchMock } = setup(refusal, rules);
    runAuto();
    await waitFor(() =>
      expect(screen.getByText("Este mes no tiene sábados que Auto pueda cubrir, así que no se aplicó «Sat.* == 1» a Beto.")).toBeTruthy(),
    );
    const solveCall = fetchMock.mock.calls.find(([url]) => url === "/api/admin/solve");
    expect(solveCall).toBeTruthy();
    const body = JSON.parse((solveCall![1] as { body: string }).body) as { dsl_rules: string[]; weekends_with_saturday: number[] };
    expect(body.weekends_with_saturday).toEqual([]);
    expect(body.dsl_rules.join("\n")).not.toContain("Sat.* == 1");
  });
});
