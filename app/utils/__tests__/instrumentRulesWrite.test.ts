// Instrument rules (ADR-0103) through everything that stores or rewrites them: the parser and the
// document, names ↔ member ids, a rename, an account deletion, and the chat's and phones' edits.
import { describe, expect, it } from "vitest";

import type { InstrumentRule, SolverConfig } from "@/app/components/admin/plannerModel";
import { memberRuleCleanupPatch } from "../memberDelete";
import { planRuleRename } from "../memberRuleRename";
import { applyRuleEdits, judgeRuleEdits, type NewRuleId, type RuleEdit, type RuleRosterMember } from "../ruleEdits";
import { losslessRules } from "../solverConfigWrite";
import { parseSolverConfigWrite, rulePeopleToIds, rulePeopleToNames, solverConfigFields, solverConfigFromDocument } from "../solverConfigWriteRequest";

const m = (id: string, member_name: string, memberType: string[], instruments: string[] = [], extra: Partial<RuleRosterMember> = {}): RuleRosterMember =>
  ({ _id: id, member_name, memberType, instruments, ...extra });
const ROSTER = [
  m("id-ana", "Ana Solís", ["instrumento"], ["EG", "AG"], { alias: "Ana" }),
  m("id-bruno", "Bruno Gil", ["instrumento"], ["EG"]),
  m("id-carla", "Carla Rey", ["instrumento"], ["Bass"]),
  m("id-voz", "Vera Luz", ["voz"]),
];
const base: SolverConfig = { sundayLeads: [], saturdayLeads: [], support: [], restrictions: [], conflicts: [], presence: [] };
const EG2: InstrumentRule = { id: "in-1", instrument: "EG", day: "Sat", seats: 2, first: ["Ana", "Bruno Gil"], never: [] };
const BASS: InstrumentRule = { id: "in-2", instrument: "Bass", day: "Sat", seats: 1, first: [], never: ["Carla Rey"] };
const withRules = (...instrumentRules: InstrumentRule[]): SolverConfig => ({ ...base, instrumentRules });
const issuesOf = (rules: unknown) => {
  const r = parseSolverConfigWrite({ instrumentRules: rules });
  return r.ok ? [] : r.issues;
};

describe("the document", () => {
  it("a rule set without them writes and reads the same bytes as before", () => {
    const parsed = parseSolverConfigWrite(base);
    expect(parsed.ok && "instrumentRules" in parsed.value.fields).toBe(false);
    expect("instrumentRules" in solverConfigFromDocument(solverConfigFields(base))).toBe(false);
  });

  it("round-trips, with a `_key` per item", () => {
    const fields = solverConfigFields(withRules(EG2, BASS));
    expect((fields.instrumentRules as Array<{ _key: string; id: string }>).map((r) => [r._key, r.id])).toEqual([["in-1", "in-1"], ["in-2", "in-2"]]);
    expect(solverConfigFromDocument(fields)).toEqual(withRules(EG2, BASS));
  });

  it("removing the last one writes an empty list, not silence", () => {
    expect(solverConfigFields(withRules()).instrumentRules).toEqual([]);
  });

  it("refuses what the panel cannot produce", () => {
    expect(issuesOf([{ ...EG2, instrument: "Console" }])).toEqual(["instrumentRules[0].instrument"]);
    expect(issuesOf([{ ...EG2, day: "*" }])).toEqual(["instrumentRules[0].day"]);
    expect(issuesOf([{ ...EG2, seats: 0 }])).toEqual(["instrumentRules[0].seats"]);
    expect(issuesOf([EG2, { ...EG2, id: "in-9" }])).toEqual(["instrumentRules[1]:duplicate_instrument_day"]);
    expect(issuesOf([{ ...EG2, never: ["ANA"] }])).toEqual(["instrumentRules[0]:first_and_never"]);
    expect(issuesOf([EG2, { ...EG2, id: "in-9", day: "Sun" }])).toEqual([]);
  });
});

describe("people", () => {
  const stored = (c: SolverConfig) => ({ _id: "solverConfig.rules", _rev: "r1", ...solverConfigFields(c), personTokens: "id" });

  it("are member ids in storage and names everywhere else, losslessly", () => {
    const keyed = rulePeopleToIds(withRules(EG2, BASS), { personTokens: "id" }, ROSTER);
    expect(keyed.ok && keyed.config.instrumentRules!.map((r) => [r.first, r.never])).toEqual([[["id-ana", "id-bruno"], []], [[], ["id-carla"]]]);
    if (!keyed.ok) return;
    const doc = stored(keyed.config);
    expect(rulePeopleToNames(doc, ROSTER).config).toEqual(withRules(EG2, BASS));
    expect(losslessRules(doc, ROSTER)).toEqual(withRules(EG2, BASS));
  });

  it("a name that is nobody refuses the save, with its place", () => {
    const keyed = rulePeopleToIds(withRules({ ...EG2, first: ["Otra Persona"] }), { personTokens: "id" }, ROSTER);
    expect(keyed).toMatchObject({ ok: false, refusal: { path: "instrumentRules[0].first[0]" } });
  });

  it("a rename moves the name in both lists (names mode)", () => {
    const plan = planRuleRename({
      rulesDoc: { _id: "solverConfig", ...solverConfigFields(withRules(EG2, { ...BASS, never: ["Carla Rey", "Ana"] })) },
      roster: ROSTER, selfId: "id-ana",
      before: { member_name: "Ana Solís", alias: "Ana" }, after: { member_name: "Ana Solís", alias: "Anita" },
    });
    expect(plan.ok && plan.sets).toEqual({
      'instrumentRules[_key=="in-1"].first': ["Anita", "Bruno Gil"],
      'instrumentRules[_key=="in-2"].never': ["Carla Rey", "Anita"],
    });
  });

  it("a deleted account leaves both lists, and a rule left with nothing to say goes", () => {
    const doc = stored(withRules({ ...EG2, first: ["id-ana", "id-bruno"] }, { ...BASS, never: ["id-ana"] }));
    const out = memberRuleCleanupPatch(doc, { memberId: "id-ana", member_name: "Ana Solís", alias: "Ana" });
    expect((out!.instrumentRules as InstrumentRule[]).map((r) => [r.id, r.first])).toEqual([["in-1", ["id-bruno"]]]);
    expect(memberRuleCleanupPatch(doc, { memberId: "id-voz", member_name: "Vera Luz", alias: null })).toBeNull();
  });
});

describe("edits from the chat and the phones", () => {
  const ids: NewRuleId = (prefix, i, j) => `${prefix}-${i}-${j}`;
  const apply = (c: SolverConfig, ...edits: RuleEdit[]) => applyRuleEdits(c, edits, ROSTER, ids);
  const ok = (c: SolverConfig, ...edits: RuleEdit[]) => {
    const r = apply(c, ...edits);
    if (!r.ok) throw new Error(r.message);
    expect(judgeRuleEdits(c, r.config, ROSTER, "2026-04").ok).toBe(true);
    return r;
  };
  const said = (c: SolverConfig, ...edits: RuleEdit[]) => {
    const r = apply(c, ...edits);
    return r.ok ? "" : r.message;
  };
  const EG_SAT = { instrument: "EG", day: "sábado" } as const;

  it("builds one card from its parts and says it as one new rule", () => {
    const r = ok(
      base,
      { op: "instrumentSeats", ...EG_SAT, seats: 2 },
      { op: "instrumentFirst", person: "Ana", ...EG_SAT, on: true },
      { op: "instrumentFirst", person: "Bruno Gil", ...EG_SAT, on: true },
      { op: "instrumentNever", person: "Carla Rey", instrument: "Bass", day: "sábado", on: true },
    );
    expect(r.lines).toEqual([
      "Nueva regla: «EG en sábado · 2 personas · primero Ana y Bruno Gil»",
      "Nueva regla: «Bass en sábado · nunca Carla Rey»",
    ]);
    expect(r.config.instrumentRules).toHaveLength(2);
    expect(r.notes).toEqual(["Bass en sábado: Con esta regla, nadie más lo toca ese día: Auto dejará el lugar vacío y lo marcará."]);
  });

  it("changes a card in place, before → after, and leaves the others alone", () => {
    const r = ok(withRules(EG2, BASS), { op: "instrumentFirst", person: "Ana", ...EG_SAT, on: false });
    expect(r.lines).toEqual(["Regla: «EG en sábado · 2 personas · primero Ana y Bruno Gil» → «EG en sábado · 2 personas · primero Bruno Gil»"]);
    expect(r.config.instrumentRules![1]).toEqual(BASS);
  });

  it("a card that says nothing any more is removed", () => {
    const r = ok(withRules(BASS), { op: "instrumentNever", person: "Carla Rey", instrument: "Bass", day: "sábado", on: false });
    expect(r.lines).toEqual(["Se quita: «Bass en sábado · nunca Carla Rey»"]);
    expect(r.config.instrumentRules).toEqual([]);
  });

  it("what is already so is a no-op, and touches nothing", () => {
    const r = ok(base, { op: "instrumentSeats", ...EG_SAT, seats: 1 });
    expect(r.lines).toEqual([]);
    expect(r.noops).toEqual(["Ya estaba así: EG en sábado."]);
    expect(r.config).toEqual(base);
  });

  it("refuses with a reason, in Spanish", () => {
    expect(said(base, { op: "instrumentFirst", person: "Vera Luz", ...EG_SAT, on: true })).toBe(
      "Vera Luz no toca en Alabanza (su Tipo no incluye Instrumento). Cámbialo en Personas.",
    );
    expect(said(base, { op: "instrumentFirst", person: "Carla Rey", ...EG_SAT, on: true })).toBe("Carla Rey no tiene EG en sus instrumentos; agrégalo en Personas.");
    expect(said(withRules(EG2), { op: "instrumentNever", person: "Ana", ...EG_SAT, on: true })).toBe("Ana va primero en EG en sábado: quita eso antes.");
    expect(said(base, { op: "instrumentSeats", ...EG_SAT, seats: 9 })).toBe("Un instrumento lleva de 1 a 4 personas.");
    expect(said(base, { op: "instrumentSeats", instrument: "Console", day: "sábado", seats: 2 })).toContain("no es un instrumento de la lista");
  });
});
