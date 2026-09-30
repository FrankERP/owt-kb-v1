/** @vitest-environment jsdom */
// `PersonRestrictionForm` is BOTH the add form and the edit form, and
// `RuleBuilder.saveRestriction` commits an edit by id
// (`restrictions.map(x => x.id === r.id ? r : x)`). The form used to mint a
// fresh `uid()` on every save, so an edit matched no row and was DISCARDED —
// silently: no error, no toast, the card simply re-rendered unchanged, and
// `dirty` is content-based so the save bar still read "Guardado". Reported as
// "I add a cap to Mau and the rule never appears".
//
// EVERY edit test here must CHANGE something and then assert the change is on
// the card. A test that opens an editor and saves an untouched form proves
// nothing: `setEditingId(null)` runs whether or not the id matched, so the form
// closes either way and the rule count is 3 under both the bug and the fix. The
// first draft of this file made exactly that mistake on the presence rule while
// its header claimed all three kinds were pinned — a review caught it by
// reverting `ConflictForm` AND `PresenceForm` to `id: uid()` and watching only
// one test fail. The mutation check is this file's acceptance criterion:
// reverting ANY ONE of the three forms must fail at least one test here.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import MonthGenerator from "../MonthGenerator";
import { readyRules, type RulesHarness } from "./rulesHarness";
import { AdminProviders } from "./providersHarness";
import type { SolverConfig } from "../plannerModel";

afterEach(cleanup);

const members = [
  { _id: "m-mau",  member_name: "Mau",  memberType: ["voz", "sunday_lead"] },
  { _id: "m-anel",  member_name: "Anel",  memberType: ["voz", "sunday_lead"] },
  { _id: "m-beto", member_name: "Beto", memberType: ["voz", "support"] },
];

/** One rule of each kind, so an edit to any of them has a row to land on. */
const CONFIG: SolverConfig = {
  sundayLeads: [], saturdayLeads: [], support: [],
  restrictions: [
    {
      id: "r-mau", person: "Mau",
      excludedPatterns: ["Sat.*"],
      fairness: "exempt", fairnessSlack: 1,
      weekExclusions: [], caps: [],
    },
  ],
  conflicts: [{ id: "c-1", personA: "Mau", personB: "Anel", pattern: "*.Lead" }],
  presence:  [{ id: "p-1", persons: ["Mau", "Anel"], pattern: "Sun.BGV" }],
};

function renderGen(config: SolverConfig, rules: RulesHarness = readyRules(config)) {
  return render(
    <MonthGenerator
      members={members}
      existingRoles={[]}
      onClose={vi.fn()}
      onCreated={vi.fn()}
      rules={rules}
    />,
    { wrapper: AdminProviders },
  );
}

/** The pencil that swaps a card for its edit form. */
function openEditor(cardText: RegExp) {
  const card = screen.getAllByTitle("Editar")
    .map(b => b.closest("div.rounded-lg") as HTMLElement)
    .find(el => cardText.test(el.textContent ?? ""));
  if (!card) throw new Error(`no rule card matching ${cardText}`);
  fireEvent.click(within(card).getByTitle("Editar"));
}

const saveForm = () => fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));

describe("RuleBuilder — editing a rule keeps its id, so the edit survives", () => {
  it("adds a cap to an existing person restriction and the card shows it", () => {
    const { container } = renderGen(CONFIG);

    openEditor(/Mau/);
    fireEvent.click(screen.getByRole("button", { name: "+ Cap" }));
    saveForm();

    // The form closed AND the card carries the new cap chip. Only the second
    // half is load-bearing — the form closes under the bug too.
    expect(screen.queryByRole("button", { name: "Guardar cambios" })).toBeNull();
    expect(container.textContent).toContain("Sun.* <= 2");
  });

  it("keeps an edited person restriction's other fields", () => {
    const { container } = renderGen(CONFIG);

    openEditor(/Mau/);
    fireEvent.click(screen.getByRole("button", { name: "Dom BGV" }));
    saveForm();

    expect(container.textContent).toContain("!Sat.*");
    expect(container.textContent).toContain("!Sun.BGV");
    expect(container.textContent).toContain("exenta de carga total");
  });

  it("names the fairness modes in Spanish and says what «Exenta» does", () => {
    renderGen(CONFIG);

    openEditor(/Mau/);
    expect(screen.getByText("Equidad")).toBeTruthy();
    expect(screen.getByText("Exenta")).toBeTruthy();
    expect(screen.getByText("Holgura")).toBeTruthy();
    // Mau is exempt in CONFIG, so the explanation is already on screen — and it
    // must say he still counts for each role's fairness, which is what the
    // solver does with a bare `fairness_exempt`.
    expect(screen.getByText(/sigue contando para la equidad de cada rol/i)).toBeTruthy();
  });

  it("«Holgura» states its allowance, and a cleared allowance says it does nothing", () => {
    renderGen(CONFIG);

    openEditor(/Mau/);
    fireEvent.click(screen.getByText("Holgura"));
    const row = screen.getByText("Holgura").closest("div") as HTMLElement;
    const allowance = row.querySelector('input[type="number"]') as HTMLInputElement;

    fireEvent.change(allowance, { target: { value: "2" } });
    expect(screen.getByText(/puede alejarse hasta 2 servicios de la del resto/)).toBeTruthy();

    // `restrictionToDs` emits nothing for a slack of 0, so the sentence must not
    // promise a band of 0 — the person is simply «Normal» once saved.
    fireEvent.change(allowance, { target: { value: "" } });
    expect(screen.getByText(/con 0 no tiene efecto/i)).toBeTruthy();
    expect(screen.queryByText(/puede alejarse hasta 0/)).toBeNull();

    // Whole services only — the solver's DSL reads `fairness_slack \d+`.
    fireEvent.change(allowance, { target: { value: "2.5" } });
    expect(screen.getByText(/puede alejarse hasta 2 servicios de la del resto/)).toBeTruthy();
    fireEvent.change(allowance, { target: { value: "0.5" } });
    expect(allowance.value).toBe("0");
    expect(screen.getByText(/con 0 no tiene efecto/i)).toBeTruthy();
  });

  it("edits a conflict rule in place", () => {
    const { container } = renderGen(CONFIG);

    openEditor(/≠/);
    fireEvent.change(screen.getByDisplayValue("Lead (ambos) (*.Lead)"), { target: { value: "*.BGV" } });
    saveForm();

    // `*.BGV` appears ONLY on the conflict card — the presence rule is on
    // `Sun.BGV`, the restriction on `Sat.*` — so this cannot pass on the wrong
    // card.
    expect(container.textContent).toContain("*.BGV");
  });

  it("edits a presence rule in place", () => {
    const { container } = renderGen(CONFIG);

    // Must CHANGE something. What `canAdd` (>= 2 selected) forbids is REMOVING
    // a person from a two-person rule — adding one is not the only edit
    // available, the pattern select is ungated and would work equally well.
    openEditor(/≥1/);
    // Scoped to the form: `Beto` is also a checkbox in the `Soporte` member
    // pool higher up the panel, and a bare `getByRole` matches both.
    const form = screen.getByText("Al menos uno de (mín. 2)").closest("div.rounded-lg") as HTMLElement;
    fireEvent.click(within(form).getByRole("checkbox", { name: "Beto" }));
    saveForm();

    expect(container.textContent).toContain("Mau, Anel, Beto");
  });
});

describe("RuleBuilder — adding a rule mints a NEW id, independent of the rest", () => {
  // The branch the fix INTRODUCED (`initialValues?.id ?? uid()`) had no coverage
  // anywhere in the repo — no test added a rule at all. If the `??` fallback
  // ever broke, two restrictions would share an id, `solverConfigFields` would
  // write both under the same Sanity `_key`, and the whole rule-set save would
  // be rejected: one bad rule blocking "Guardar reglas" for every admin.
  const addAnelRule = () => {
    fireEvent.click(screen.getByRole("button", { name: "+ Persona" }));
    fireEvent.change(screen.getByDisplayValue("Mau"), { target: { value: "Anel" } });
    fireEvent.click(screen.getByRole("button", { name: "Sáb Lead" }));
    fireEvent.click(screen.getByRole("button", { name: "Agregar restricción" }));
  };

  // `solverConfigWriteRequest` rejects a rule set on BOTH shapes of a bad id —
  // `id:duplicate` AND `id:missing` (`solverConfigWriteRequest.ts:127,131`).
  // Card text can only ever catch the first, so this asserts on the save
  // payload: a fallback of `?? ""` renders identically and would slip through.
  it("appends a fourth rule under its own non-empty id", async () => {
    const rules = readyRules(CONFIG);
    const { container } = renderGen(CONFIG, rules);
    addAnelRule();

    expect(container.textContent).toMatch(/Reglas \(4\)/);
    expect(container.textContent).toContain("!Sat.Lead");

    fireEvent.click(screen.getByRole("button", { name: "Guardar reglas" }));

    await waitFor(() => expect(rules.save).toHaveBeenCalledTimes(1));
    const saved = rules.save.mock.calls[0][0] as SolverConfig;
    expect(saved.restrictions).toHaveLength(2);
    // The person too: a silently no-op'd select change would still render
    // `!Sat.Lead`, just on a second Mau row.
    expect(saved.restrictions[1].person).toBe("Anel");
    expect(saved.restrictions[1].id).toBeTruthy();
    expect(saved.restrictions[1].id).not.toBe("r-mau");
  });

  it("gives the added rule its own id — editing one card does not touch the other", () => {
    const { container } = renderGen(CONFIG);
    addAnelRule();

    // Now edit the ORIGINAL. A shared id would rewrite both rows.
    openEditor(/Mau/);
    fireEvent.click(screen.getByRole("button", { name: "+ Cap" }));
    saveForm();

    expect(container.textContent).toContain("Sun.* <= 2");
    expect(container.textContent).toContain("!Sat.Lead");   // Anel's, untouched
    expect(container.textContent).toMatch(/Reglas \(4\)/);
  });
});

describe("RuleBuilder — the preserved id is what reaches Sanity", () => {
  // Why id stability matters beyond the local `map`: `solverConfigFields` writes
  // `_key: r.id` at every level (`app/utils/solverConfigWriteRequest.ts` — "The
  // `_key` IS the `id`, not a second identifier"). The card-text assertions
  // above pin the symptom; this pins the property that crosses the wire.
  it("saves the edited restriction under its ORIGINAL id", async () => {
    const rules = readyRules(CONFIG);
    renderGen(CONFIG, rules);

    openEditor(/Mau/);
    fireEvent.click(screen.getByRole("button", { name: "+ Cap" }));
    saveForm();

    fireEvent.click(screen.getByRole("button", { name: "Guardar reglas" }));

    await waitFor(() => expect(rules.save).toHaveBeenCalledTimes(1));
    const saved = rules.save.mock.calls[0][0] as SolverConfig;
    expect(saved.restrictions).toHaveLength(1);
    expect(saved.restrictions[0].id).toBe("r-mau");
    expect(saved.restrictions[0].caps).toHaveLength(1);
  });
});
