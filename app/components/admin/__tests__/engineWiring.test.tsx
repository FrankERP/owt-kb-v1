/** @vitest-environment jsdom */
// Solver v3 C6 CTL-1 — the surfaces C6 gates on its server-resolved prop: C1's note
// «Cuenta para equidad: aplica con el nuevo solver…», shown only under v2. C3's card-chip note
// (`CADENCE_V2_NOTE`), which CTL-1 also gated, went at the cutover (C7, ADR-0056): the
// «CTL-1 card chip» tests below now assert it is absent under both engines. Not gated (C3 owns
// it, under both engines): the «Holgura» chip and its note (`ruleCopy`).
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import MonthGenerator from "../MonthGenerator";
import MonthCalendar from "../MonthCalendar";
import { FairnessEngineNote } from "../FairnessSwitch";
import { FAIRNESS_ENGINE_NOTE } from "../fairnessToggleModel";
import type { PersonRestriction, SolverConfig } from "../plannerModel";
import { AdminProviders } from "./providersHarness";
import { readyRules } from "./rulesHarness";
import { SLACK_STALE_NOTE } from "../ruleCopy";

/** C3's v2-only chip note, removed at the cutover (ADR-0056). Only its absence is asserted. */
const REMOVED_CADENCE_V2_NOTE = "aplica con el nuevo solver";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-08-03T18:00:00.000Z"));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const members = [
  { _id: "m-anel", member_name: "Anel Ruiz", alias: "Anel", memberType: ["voz", "sunday_lead"] },
  { _id: "m-bruno", member_name: "Bruno Dueñas", alias: "Bruno", memberType: ["voz", "support"] },
];
const CADENCE_AND_SLACK: PersonRestriction = {
  id: "r-anel", person: "Anel", excludedPatterns: [], fairness: "slack", fairnessSlack: 2,
  weekExclusions: [], caps: [], sundayCadence: "alternate",
};
const config: SolverConfig = {
  sundayLeads: [], saturdayLeads: [], support: [], restrictions: [CADENCE_AND_SLACK], conflicts: [], presence: [],
};

function renderGenerator(engine: "v2" | "v3") {
  return render(
    <MonthGenerator
      engine={engine}
      members={members}
      existingRoles={[]}
      onClose={vi.fn()}
      onCreated={vi.fn()}
      rules={readyRules(config)}
    />,
    { wrapper: AdminProviders },
  );
}
const card = () =>
  screen.getAllByTitle("Editar").map((b) => b.closest("[data-rule-card]") as HTMLElement)
    .find((e) => /Anel/.test(e.textContent ?? ""))!;

describe("C1's note follows the engine prop", () => {
  it("renders under v2 and nothing under v3", () => {
    const v2 = render(<FairnessEngineNote engine="v2" />);
    expect(v2.container.textContent).toBe(FAIRNESS_ENGINE_NOTE);
    cleanup();
    const v3 = render(<FairnessEngineNote engine="v3" />);
    expect(v3.container.textContent).toBe("");
  });

  it("the special composer shows it under v2 only", () => {
    for (const engine of ["v2", "v3"] as const) {
      const { container } = render(
        <MonthCalendar
          engine={engine}
          year={2026} month={8} selectedSundays={[]} selectedSaturdays={[]} specials={[]} existingRoles={[]}
          onToggleWeekend={vi.fn()} onAddSpecial={vi.fn()} onRemoveSpecial={vi.fn()}
        />,
      );
      fireEvent.click(container.querySelector('[data-date="2026-08-12"]')!);
      expect(screen.queryByText(FAIRNESS_ENGINE_NOTE) !== null).toBe(engine === "v2");
      cleanup();
    }
  });
});

describe("CTL-1 card chip: C3's v2-only note is gone under both engines (C7, ADR-0056)", () => {
  it.each(["v2", "v3"] as const)("%s: the chip stays and no note follows it", (engine) => {
    renderGenerator(engine);
    const chip = within(card()).getByText("Mes por medio");
    expect(chip.nextElementSibling?.textContent).not.toBe(REMOVED_CADENCE_V2_NOTE);
    expect(within(card()).queryByText(REMOVED_CADENCE_V2_NOTE)).toBeNull();
  });

  it("the «Holgura» chip and its note are the same under both engines (not gated)", () => {
    for (const engine of ["v2", "v3"] as const) {
      renderGenerator(engine);
      expect(within(card()).getByText("Holgura 2")).toBeTruthy();
      expect(within(card()).getByText(SLACK_STALE_NOTE)).toBeTruthy();
      cleanup();
    }
  });
});
