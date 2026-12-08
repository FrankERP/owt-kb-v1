// Slice R (ADR-0084): the chat's rule edits, applied by parts and judged the way the v3 solver will.
// Every row of the plan's §4, the person and pool filters (R5, R6, §9.2), the pool effects (R13), the
// eleven patterns (R12) and the deterministic ids (R8).
import { describe, expect, it } from "vitest";

import type { PersonRestriction, SolverConfig } from "@/app/components/admin/plannerModel";
import { RULE_PATTERNS } from "@/app/components/admin/ruleCopy";
import { rolesOfPatternV3 } from "@/app/components/admin/plannerModel";
import {
  RULE_DAYS,
  RULE_SEATS,
  addableRulePerson,
  applyRuleEdits,
  cardsNamingSamePerson,
  judgeRuleEdits,
  lineText,
  poolNameVerdict,
  wirePatternCode,
  type NewRuleId,
  type RuleEdit,
  type RuleRosterMember,
} from "../ruleEdits";

const m = (id: string, member_name: string, memberType: string[], extra: Partial<RuleRosterMember> = {}): RuleRosterMember => ({
  _id: id,
  member_name,
  memberType,
  ...extra,
});

const ROSTER: RuleRosterMember[] = [
  m("m-mau", "Marco Kuri", ["voz", "sunday_lead", "saturday_lead"], { alias: "Mau" }),
  m("m-gali", "Galatea Soto", ["voz", "support"], { alias: "Gali" }),
  m("m-pau", "Pilar Ríos", ["voz", "support"], { alias: "Pau" }),
  m("m-tito", "Anselmo Paz", ["voz", "support"], { alias: "Tito" }),
  m("m-sat", "Sara Lima", ["voz", "saturday_lead"]),
  m("m-drum", "Diego Bat", ["instrumento"]),
  m("m-notipo", "Prueba MCP", []),
  m("m-kids", "Karla Kids", ["voz", "support"], { ministries: ["kids"] }),
  m("m-vane", "Vanesa Ruiz", ["voz", "support"], { alias: "Vane" }),
  m("m-vane2", "Vane", ["voz", "support"]),
];

const base = (over: Partial<SolverConfig> = {}): SolverConfig => ({
  sundayLeads: ["m-mau"],
  saturdayLeads: [],
  support: ["m-gali", "m-pau", "m-tito"],
  restrictions: [],
  conflicts: [],
  presence: [],
  ...over,
});

const card = (person: string, over: Partial<PersonRestriction> = {}): PersonRestriction => ({
  id: `r-${person}`,
  person,
  excludedPatterns: [],
  fairness: "none",
  fairnessSlack: 1,
  weekExclusions: [],
  caps: [],
  ...over,
});

const ids: NewRuleId = (prefix, i, j) => `${prefix}-${i}-${j}`;
const SUN = { day: "domingo", seat: "todo" } as const;
const SUN_LEAD = { day: "domingo", seat: "líder" } as const;
const SAT_LEAD = { day: "sábado", seat: "líder" } as const;

function ok(config: SolverConfig, edits: RuleEdit[]) {
  const r = applyRuleEdits(config, edits, ROSTER, ids);
  if (!r.ok) throw new Error(r.message);
  // A-M4 D5a: every existing case also pins that the typed items word exactly the lines (the token binds them).
  expect(r.lines).toEqual(r.items.map(lineText));
  return r;
}
function refused(config: SolverConfig, edits: RuleEdit[]): string {
  const r = applyRuleEdits(config, edits, ROSTER, ids);
  if (r.ok) throw new Error("expected a refusal");
  return r.message;
}

describe("patterns (R12)", () => {
  it("maps the words to the solver's notation", () => {
    expect(wirePatternCode({ day: "domingo", seat: "líder" })).toBe("Sun.Lead");
    expect(wirePatternCode({ day: "ambos", seat: "líder o BGV" })).toBe("*.LeadBGV");
    expect(wirePatternCode({ day: "sábado", seat: "todo" })).toBe("Sat.*");
  });

  it("refuses every day × seat outside the panel's eleven, with a hint, and accepts the eleven", () => {
    for (const day of RULE_DAYS) {
      for (const seat of RULE_SEATS) {
        const code = wirePatternCode({ day, seat });
        const r = applyRuleEdits(base(), [{ op: "never", person: "Gali", pattern: { day, seat } }], ROSTER, ids);
        if ((RULE_PATTERNS as readonly string[]).includes(code)) {
          expect(r.ok, code).toBe(true);
          expect(rolesOfPatternV3(code).length, code).toBeGreaterThan(0);
        } else {
          expect(r.ok, code).toBe(false);
          expect(r.ok ? "" : r.message, code).toMatch(/no es una opción del panel/);
        }
      }
    }
  });

  it("the hint for «líder o BGV» on one day depends on the edit", () => {
    expect(refused(base(), [{ op: "never", person: "Gali", pattern: { day: "domingo", seat: "líder o BGV" } }])).toMatch(/envía dos/);
    expect(refused(base(), [{ op: "count", person: "Gali", pattern: { day: "domingo", seat: "líder o BGV" }, limit: "como máximo", value: 2 }])).toMatch(/elige «domingo, todo»/);
    expect(refused(base(), [{ op: "never", person: "Gali", pattern: { day: "sábado", seat: "coro" } }])).toMatch(/«domingo, coro»/);
    expect(refused(base(), [{ op: "never", person: "Gali", pattern: { day: "ambos", seat: "coro" } }])).toMatch(/«domingo, coro», o «sábado, todo»/);
  });

  it("a remove may name a stored oddity the panel no longer offers", () => {
    const r = ok(base({ restrictions: [card("Gali", { excludedPatterns: ["Sun.LeadBGV", "Sat.*"] })] }), [
      { op: "allowAgain", person: "Gali", pattern: { day: "domingo", seat: "líder o BGV" } },
    ]);
    expect(r.config.restrictions[0].excludedPatterns).toEqual(["Sat.*"]);
  });

  it("matches a legacy alias as its canonical pattern", () => {
    const r = ok(base({ restrictions: [card("Gali", { excludedPatterns: ["Lead.*"] })] }), [
      { op: "never", person: "Gali", pattern: { day: "ambos", seat: "líder" } },
    ]);
    expect(r.config.restrictions[0].excludedPatterns).toEqual(["Lead.*"]);
    expect(r.noops).toHaveLength(1);
  });
});

describe("people (R5, §9.2)", () => {
  it("resolves by name or alias and stores the display name", () => {
    const r = ok(base(), [{ op: "never", person: "galatea soto", pattern: SUN }]);
    expect(r.config.restrictions).toEqual([card("Gali", { id: "r-0-0", excludedPatterns: ["Sun.*"] })]);
    expect(r.lines).toEqual(["Nueva regla: «Gali: Nunca en domingo»"]);
  });

  it("refuses someone outside Alabanza as unresolved, with close names", () => {
    expect(refused(base(), [{ op: "never", person: "Karla Kids", pattern: SUN }])).toMatch(/no nombra a nadie de Alabanza/);
    expect(refused(base(), [{ op: "never", person: "Galy", pattern: SUN }])).toMatch(/¿Quisiste decir: .*Gali/);
  });

  it("refuses someone without voz (no Tipo included): that rule would stop Auto", () => {
    expect(refused(base(), [{ op: "never", person: "Diego Bat", pattern: SUN }])).toMatch(/no canta en Alabanza/);
    expect(refused(base(), [{ op: "count", person: "Prueba MCP", pattern: SUN, limit: "como máximo", value: 31 }])).toMatch(/no canta en Alabanza/);
  });

  it("refuses an ambiguous name, naming the people", () => {
    const roster = [...ROSTER, m("m-gali2", "Gali", ["voz", "support"])];
    const r = applyRuleEdits(base(), [{ op: "never", person: "Gali", pattern: SUN }], roster, ids);
    expect(r.ok ? "" : r.message).toMatch(/más de una persona/);
  });

  it("refuses a name whose stored alias would also name someone else", () => {
    expect(refused(base(), [{ op: "never", person: "Vanesa Ruiz", pattern: SUN }])).toMatch(/se guardaría como «Vane», que también nombra a Vane/);
  });

  it("a remove may name an orphaned rule's exact text", () => {
    const r = ok(base({ restrictions: [card("Ex Miembro", { excludedPatterns: ["Sat.*"] })] }), [{ op: "removePerson", person: "ex miembro" }]);
    expect(r.config.restrictions).toEqual([]);
    expect(r.lines).toEqual(["Se quita: «Ex Miembro: Nunca en sábado»"]);
  });

  it("refuses two cards for one member", () => {
    const config = base({ restrictions: [card("Gali"), { ...card("Galatea Soto"), id: "r-2" }] });
    expect(refused(config, [{ op: "never", person: "Gali", pattern: SUN }])).toMatch(/Dos reglas nombran a Gali/);
  });
});

describe("person edits (§4)", () => {
  const withGali = (over: Partial<PersonRestriction> = {}) => base({ restrictions: [card("Gali", over)] });

  it("never / allowAgain", () => {
    expect(ok(withGali(), [{ op: "never", person: "Gali", pattern: SAT_LEAD }]).lines).toEqual([
      "Regla: «Gali: sin cláusulas» → «Gali: No líder en sábado»",
    ]);
    expect(ok(withGali({ excludedPatterns: ["Sat.Lead"] }), [{ op: "allowAgain", person: "Gali", pattern: SAT_LEAD }]).config.restrictions[0].excludedPatterns).toEqual([]);
    expect(ok(withGali(), [{ op: "allowAgain", person: "Gali", pattern: SAT_LEAD }]).noops).toEqual(["Ya estaba así: Gali."]);
  });

  it("weekOff / weekOn, with ids from the edit's position", () => {
    const r = ok(base(), [{ op: "weekOff", person: "Gali", week: 3, pattern: { day: "ambos", seat: "todo" } }]);
    expect(r.config.restrictions[0]).toMatchObject({ id: "r-0-0", weekExclusions: [{ id: "we-0-1", week: 3, pattern: "*.*" }] });
    const off = ok(withGali({ weekExclusions: [{ id: "w1", week: 3, pattern: "*.*" }] }), [{ op: "weekOn", person: "Gali", week: 3, pattern: { day: "ambos", seat: "todo" } }]);
    expect(off.config.restrictions[0].weekExclusions).toEqual([]);
    expect(refused(base(), [{ op: "weekOff", person: "Gali", week: 6, pattern: SUN }])).toMatch(/de 1 a 5/);
  });

  it("count adds, replaces the one cap with that pattern and limit, and stores the panel's default for the unused field", () => {
    const added = ok(withGali(), [{ op: "count", person: "Gali", pattern: SUN, limit: "al menos", value: 3 }]);
    expect(added.config.restrictions[0].caps).toEqual([{ id: "cap-0-0", pattern: "Sun.*", op: ">=", value: 3, relative: false, relOffset: 2 }]);
    const rel = ok(withGali(), [{ op: "count", person: "Gali", pattern: SUN, limit: "como máximo", relative: { minus: 1 } }]);
    expect(rel.config.restrictions[0].caps[0]).toMatchObject({ value: 2, relative: true, relOffset: 1 });
    const replaced = ok(withGali({ caps: [{ id: "c1", pattern: "Sun.*", op: ">=", value: 2, relative: false, relOffset: 2 }] }), [
      { op: "count", person: "Gali", pattern: SUN, limit: "al menos", value: 3 },
    ]);
    expect(replaced.config.restrictions[0].caps).toEqual([{ id: "c1", pattern: "Sun.*", op: ">=", value: 3, relative: false, relOffset: 2 }]);
    expect(replaced.lines).toEqual(["Regla: «Gali: Domingos: al menos 2 al mes» → «Gali: Domingos: al menos 3 al mes»"]);
  });

  it("count refuses several matching caps, a fraction, and value with relative", () => {
    const two = withGali({ caps: [
      { id: "c1", pattern: "Sun.*", op: "<=", value: 2, relative: false, relOffset: 2 },
      { id: "c2", pattern: "Sun.*", op: "<=", value: 3, relative: false, relOffset: 2 },
    ] });
    expect(refused(two, [{ op: "count", person: "Gali", pattern: SUN, limit: "como máximo", value: 1 }])).toMatch(/varias reglas/);
    expect(refused(base(), [{ op: "count", person: "Gali", pattern: SUN, limit: "al menos", value: 2.5 }])).toMatch(/entero/);
    expect(refused(base(), [{ op: "count", person: "Gali", pattern: SUN, limit: "al menos", value: 2, relative: { minus: 1 } }])).toMatch(/no los dos/);
  });

  it("removeCount removes the one cap, refuses none", () => {
    const r = ok(withGali({ caps: [{ id: "c1", pattern: "Sun.*", op: ">=", value: 2, relative: false, relOffset: 2 }] }), [
      { op: "removeCount", person: "Gali", pattern: SUN, limit: "al menos" },
    ]);
    expect(r.config.restrictions[0].caps).toEqual([]);
    expect(r.notes.some((n) => /queda sin cláusulas/.test(n))).toBe(true);
    expect(refused(withGali(), [{ op: "removeCount", person: "Gali", pattern: SUN, limit: "al menos" }])).toMatch(/no tiene esa regla/);
  });

  it("cadence and balance", () => {
    const c = ok(base(), [{ op: "cadence", person: "Mau", alternate: true }]);
    expect(c.config.restrictions[0].sundayCadence).toBe("alternate");
    const off = ok(base({ restrictions: [card("Mau", { sundayCadence: "alternate" })] }), [{ op: "cadence", person: "Mau", alternate: false }]);
    expect(off.config.restrictions[0].sundayCadence).toBeUndefined();
    const ex = ok(withGali(), [{ op: "balance", person: "Gali", exempt: true }]);
    expect(ex.config.restrictions[0].fairness).toBe("exempt");
    expect(ex.notes.some((n) => /registro de equidad/.test(n))).toBe(true);
    const slack = ok(withGali({ fairness: "slack", fairnessSlack: 2 }), [{ op: "balance", person: "Gali", exempt: false }]);
    expect(slack.config.restrictions[0].fairness).toBe("none");
  });

  it("balance exempt:false is a change: a card whose person lost voz can still be un-exempted", () => {
    const r = ok(base({ restrictions: [card("Diego Bat", { fairness: "exempt" })] }), [{ op: "balance", person: "Diego Bat", exempt: false }]);
    expect(r.config.restrictions[0].fairness).toBe("none");
  });

  it("removePerson removes only that card; refuses a person without one", () => {
    const r = ok(base({ restrictions: [card("Gali"), card("Pau")] }), [{ op: "removePerson", person: "Gali" }]);
    expect(r.config.restrictions.map((x) => x.person)).toEqual(["Pau"]);
    expect(refused(base(), [{ op: "removePerson", person: "Gali" }])).toMatch(/no tiene reglas/);
  });

  it("«Mes por medio» outside Líder Domingo is a note, never a refusal", () => {
    const r = ok(base(), [{ op: "cadence", person: "Gali", alternate: true }]);
    expect(r.notes.some((n) => /no está en Líder Domingo/.test(n))).toBe(true);
  });
});

describe("pairs and groups (§4, §9.3)", () => {
  it("notTogether adds once (order-free), refuses one member twice", () => {
    const r = ok(base(), [{ op: "notTogether", a: "Pau", b: "Tito", pattern: SUN }]);
    expect(r.config.conflicts).toEqual([{ id: "c-0-0", personA: "Pau", personB: "Tito", pattern: "Sun.*" }]);
    expect(r.lines).toEqual(["Nueva regla: «Pau y Tito no coinciden en domingo»"]);
    const again = ok(r.config, [{ op: "notTogether", a: "Tito", b: "Pau", pattern: SUN }]);
    expect(again.config.conflicts).toHaveLength(1);
    expect(again.noops).toHaveLength(1);
    expect(refused(base(), [{ op: "notTogether", a: "Pau", b: "Pilar Ríos", pattern: SUN }])).toMatch(/misma persona/);
  });

  it("removeNotTogether removes the one pair; without a pattern, several are refused", () => {
    const config = base({ conflicts: [
      { id: "c1", personA: "Pau", personB: "Tito", pattern: "Sun.*" },
      { id: "c2", personA: "Tito", personB: "Pau", pattern: "Sat.*" },
    ] });
    expect(ok(config, [{ op: "removeNotTogether", a: "Pau", b: "Tito", pattern: SUN }]).config.conflicts.map((c) => c.id)).toEqual(["c2"]);
    expect(refused(config, [{ op: "removeNotTogether", a: "Pau", b: "Tito" }])).toMatch(/varias reglas/);
  });

  it("together adds a group of 2–12, never a duplicate; removeTogether matches set-equal persons", () => {
    const r = ok(base(), [{ op: "together", persons: ["Pau", "Tito"], pattern: { day: "domingo", seat: "BGV" } }]);
    expect(r.config.presence).toEqual([{ id: "p-0-0", persons: ["Pau", "Tito"], pattern: "Sun.BGV" }]);
    expect(ok(r.config, [{ op: "together", persons: ["Tito", "Pau"], pattern: { day: "domingo", seat: "BGV" } }]).config.presence).toHaveLength(1);
    expect(ok(r.config, [{ op: "removeTogether", persons: ["Tito", "Pau"] }]).config.presence).toEqual([]);
    expect(refused(base(), [{ op: "together", persons: ["Pau"], pattern: SUN }])).toMatch(/de 2 a 12/);
    expect(refused(base(), [{ op: "together", persons: ["Pau", "Pilar Ríos"], pattern: SUN }])).toMatch(/dos veces/);
  });

  it("removeTogether refuses a repeated person rather than matching a group it does not describe", () => {
    const stored = base({ presence: [{ id: "p1", persons: ["Pau", "Tito"], pattern: "Sun.*" }] });
    expect(refused(stored, [{ op: "removeTogether", persons: ["Pau", "Pau"] }])).toMatch(/dos veces/);
    expect(refused(stored, [{ op: "removeTogether", persons: ["Pau", "Pilar Ríos"] }])).toMatch(/dos veces/);
  });
});

describe("pools (R6, R13)", () => {
  it("Frank's example: removing Mau from Líder Sábado while he is in Líder Domingo changes nothing, and says so", () => {
    const r = ok(base({ saturdayLeads: ["m-mau"] }), [{ op: "pool", pool: "líder sábado", remove: ["Mau"] }]);
    expect(r.config.saturdayLeads).toEqual([]);
    expect(r.lines).toEqual([
      "Líder Sábado: − Mau (no cambia nada: sigue en Líder Domingo, que también dirige sábados. Para que no dirija sábados: «nunca líder sábado»)",
    ]);
  });

  it("removing from both lead pools says what he stops doing", () => {
    const r = ok(base({ saturdayLeads: ["m-mau"] }), [
      { op: "pool", pool: "líder sábado", remove: ["Mau"] },
      { op: "pool", pool: "líder domingo", remove: ["Mau"] },
    ]);
    expect(r.lines[0]).toBe(
      "Líder Sábado: − Mau (deja de poder: líder domingo, líder sábado, BGV domingo, BGV sábado, coro domingo, coro sábado)",
    );
  });

  it("adding someone in a lead pool to Soporte changes nothing", () => {
    const roster = ROSTER.map((x) => (x._id === "m-mau" ? { ...x, memberType: [...(x.memberType ?? []), "support"] } : x));
    const r = applyRuleEdits(base(), [{ op: "pool", pool: "soporte", add: ["Mau"] }], roster, ids);
    expect(r.ok && r.lines).toEqual(["Soporte: + Mau (no cambia nada: ya está en Líder Domingo, que también canta BGV y coro)"]);
  });

  it("an add says what the person starts doing", () => {
    const r = ok(base(), [{ op: "pool", pool: "líder sábado", add: ["Sara Lima"] }]);
    expect(r.lines).toEqual(["Líder Sábado: + Sara Lima (empieza a poder: líder sábado, BGV sábado, BGV domingo, coro domingo, coro sábado)".replace(
      "líder sábado, BGV sábado, BGV domingo, coro domingo, coro sábado", "líder sábado, BGV domingo, BGV sábado, coro domingo, coro sábado")]);
  });

  it("refuses an off-Tipo add; a stale off-Tipo tick can still be removed", () => {
    expect(refused(base(), [{ op: "pool", pool: "líder domingo", add: ["Gali"] }])).toMatch(/no tiene el Tipo de Líder Domingo/);
    const r = ok(base({ sundayLeads: ["m-mau", "m-gali"] }), [{ op: "pool", pool: "líder domingo", remove: ["Gali"] }]);
    expect(r.config.sundayLeads).toEqual(["m-mau"]);
  });

  it("a remove matches the pool's own members first (a roster member outside Alabanza included)", () => {
    const r = ok(base({ support: ["m-gali", "m-kids"] }), [{ op: "pool", pool: "soporte", remove: ["Karla Kids"] }]);
    expect(r.config.support).toEqual(["m-gali"]);
    expect(r.lines[0]).toMatch(/^Soporte: − Karla Kids/);
    expect(refused(base(), [{ op: "pool", pool: "soporte", remove: ["Karla Kids"] }])).toMatch(/no nombra a nadie de Alabanza/);
  });

  it("refuses adding and removing the same person in one pool edit", () => {
    expect(refused(base(), [{ op: "pool", pool: "soporte", add: ["Tito"], remove: ["Anselmo Paz"] }])).toMatch(/agregar y para quitar/);
  });

  it("«ya estaba así» for an add already there or a remove not there", () => {
    const r = ok(base(), [{ op: "pool", pool: "soporte", add: ["Gali"], remove: ["Sara Lima"] }]);
    expect(r.lines).toEqual([]);
    expect(r.noops).toEqual(["Ya estaba así: Gali ya está en Soporte.", "Ya estaba así: Sara Lima no está en Soporte."]);
  });
});

describe("R8 — the same edits on the same rules build the same document", () => {
  it("is a pure function of (stored, edits, ids)", () => {
    const edits: RuleEdit[] = [
      { op: "count", person: "Gali", pattern: SUN, limit: "al menos", value: 3 },
      { op: "notTogether", a: "Pau", b: "Tito", pattern: SUN },
    ];
    expect(ok(base(), edits).config).toEqual(ok(base(), edits).config);
    expect(applyRuleEdits(base(), [], ROSTER, ids)).toEqual({ ok: false, message: "No hay cambios que revisar." });
  });
});

describe("judgeRuleEdits (R9, R11)", () => {
  const MONTH = "2026-12";
  const judge = (stored: SolverConfig, edits: RuleEdit[]) => judgeRuleEdits(stored, ok(stored, edits).config, ROSTER, MONTH);
  const cap = (pattern: string, op: "<=" | ">=" | "==", value: number) => ({ id: `c-${pattern}${op}${value}`, pattern, op, value, relative: false, relOffset: 2 });

  it("refuses a minimum above a maximum the edit adds, including «exactamente» and a subset pattern", () => {
    const g = (caps: ReturnType<typeof cap>[]) => base({ restrictions: [card("Gali", { caps })] });
    expect(judge(g([cap("Sun.*", "<=", 2)]), [{ op: "count", person: "Gali", pattern: SUN, limit: "al menos", value: 3 }]).ok).toBe(false);
    expect(judge(g([cap("Sun.*", "==", 2)]), [{ op: "count", person: "Gali", pattern: SUN, limit: "al menos", value: 3 }]).ok).toBe(false);
    expect(judge(g([cap("Sun.*", "<=", 2)]), [{ op: "count", person: "Gali", pattern: SUN_LEAD, limit: "al menos", value: 3 }]).ok).toBe(false);
    expect(judge(g([cap("Sun.*", "<=", 4)]), [{ op: "count", person: "Gali", pattern: SUN_LEAD, limit: "al menos", value: 3 }]).ok).toBe(true);
  });

  it("a contradiction already stored is only noted, and an unrelated edit still goes through", () => {
    const stored = base({ restrictions: [card("Gali", { caps: [cap("Sun.*", "<=", 2), cap("Sun.*", ">=", 3)] })] });
    const v = judge(stored, [{ op: "never", person: "Pau", pattern: SUN }]);
    expect(v.ok).toBe(true);
    expect(v.ok && v.existing.some((e) => /no se pueden cumplir juntas/.test(e))).toBe(true);
  });

  it("refuses two «exactamente» for one role (the parser's overlap)", () => {
    const stored = base({ restrictions: [card("Gali", { caps: [cap("Sun.*", "==", 2)] })] });
    const v = judge(stored, [{ op: "count", person: "Gali", pattern: { day: "domingo", seat: "BGV" }, limit: "exactamente", value: 1 }]);
    expect(v).toMatchObject({ ok: false, message: expect.stringMatching(/dos números «exactamente»/) });
  });

  it("refuses «Mes por medio» plus an exact Sunday-lead count as a NEW solver problem", () => {
    const stored = base({ restrictions: [card("Mau", { caps: [cap("Sun.Lead", "==", 1)] })] });
    const v = judge(stored, [{ op: "cadence", person: "Mau", alternate: true }]);
    expect(v).toMatchObject({ ok: false, message: expect.stringMatching(/Auto dejaría de poder correr.*Mes por medio/) });
  });

  it("refuses a 21st presence group", () => {
    const presence = Array.from({ length: 20 }, (_, i) => ({ id: `g${i}`, persons: ["Pau", "Tito"], pattern: i % 2 ? "Sun.*" : "Sat.*" }));
    const stored = base({ presence });
    const v = judge(stored, [{ op: "together", persons: ["Gali", "Pau"], pattern: SUN }]);
    expect(v.ok).toBe(false);
  });

  it("a solver problem the stored rules already have is noted, not blocking", () => {
    const stored = base({ restrictions: [card("Nadie Existe", { excludedPatterns: ["Sat.*"] })] });
    const v = judge(stored, [{ op: "never", person: "Gali", pattern: SUN }]);
    expect(v.ok).toBe(true);
    expect(v.ok && v.existing.some((e) => /Nadie Existe/.test(e))).toBe(true);
  });
});

// A-M4 (native rules): typed line items and the verdicts the app's view runs.
describe("typed line items (A-M4 D5a)", () => {
  it("types each line and words it byte for byte as before", () => {
    const stored = base({
      restrictions: [card("Gali", { excludedPatterns: ["Sat.*"] }), card("Tito", { excludedPatterns: ["Sun.*"] })],
      conflicts: [{ id: "c-1", personA: "Gali", personB: "Tito", pattern: "*.Lead" }],
    });
    const r = ok(stored, [
      { op: "pool", pool: "soporte", add: ["Vanesa Ruiz"] },
      { op: "never", person: "Gali", pattern: SUN_LEAD },
      { op: "removePerson", person: "Tito" },
      { op: "never", person: "Pau", pattern: SUN },
      { op: "removeNotTogether", a: "Gali", b: "Tito", pattern: { day: "ambos", seat: "líder" } },
    ]);
    expect(r.items.map((i) => i.kind)).toEqual(["pool", "changed", "removed", "new", "removed"]);
    expect(r.items[0]).toMatchObject({ kind: "pool", list: "Soporte", sign: "+", person: "Vane" });
    expect(r.items[1]).toMatchObject({ kind: "changed", person: "Gali" });
    expect(r.lines[1]).toMatch(/^Regla: «Gali: .*» → «Gali: .*»$/);
    expect(r.lines[2]).toMatch(/^Se quita: «Tito: /);
    expect(r.lines[3]).toMatch(/^Nueva regla: «Pau: /);
  });
});

describe("addableRulePerson / poolNameVerdict / cardsNamingSamePerson (A-M4 D4)", () => {
  const byId = (id: string) => ROSTER.find((x) => x._id === id) as RuleRosterMember;

  it("answers the text an ADD would store, or why it is refused", () => {
    expect(addableRulePerson(byId("m-gali"), ROSTER)).toEqual({ ok: true, send: "Gali" });
    const drum = addableRulePerson(byId("m-drum"), ROSTER);
    expect(drum.ok).toBe(false);
    // «Vane» names Vanesa (alias) and the member called Vane: neither can be added by that text.
    expect(addableRulePerson(byId("m-vane2"), ROSTER).ok).toBe(false);
  });

  it("finds a pool text the pool op resolves to this member, or says why not", () => {
    expect(poolNameVerdict(byId("m-gali"), "support", base(), ROSTER)).toEqual({ ok: true, send: "Gali" });
    // Vanesa: her alias is shared, her full name is not.
    expect(poolNameVerdict(byId("m-vane"), "support", base(), ROSTER)).toEqual({ ok: true, send: "Vanesa Ruiz" });
    const shared = poolNameVerdict(byId("m-vane2"), "support", base(), ROSTER);
    expect(shared.ok).toBe(false);
  });

  it("the pool verdict's text really is what the pool op accepts", () => {
    const v = poolNameVerdict(byId("m-vane"), "support", base(), ROSTER);
    if (!v.ok) throw new Error(v.why);
    const r = ok(base(), [{ op: "pool", pool: "soporte", add: [v.send] }]);
    expect(r.config.support).toContain("m-vane");
  });

  it("counts the cards the server treats as one person's (alias and full name alike)", () => {
    const config = base({ restrictions: [card("Gali"), card("Galatea Soto", { id: "r-2" }), card("Tito")] });
    expect(cardsNamingSamePerson(config, "Gali", ROSTER).map((r) => r.id)).toEqual(["r-Gali", "r-2"]);
    expect(cardsNamingSamePerson(config, "Tito", ROSTER)).toHaveLength(1);
  });
});
