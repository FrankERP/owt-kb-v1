// D6 and D12: a person's name and the rules that name them by text (slice M, §7.1).

import { describe, expect, it } from "vitest";

import { nameTakenBy, namesChanged, orphanRuleWarnings, planRuleRename, type RosterRow } from "../memberRuleRename";

function restriction(key: string, person: string, extra: Record<string, unknown> = {}) {
  return { _type: "solverRestriction", _key: key, id: key, person, excludedPatterns: ["Sat.*"], fairness: "none", fairnessSlack: 1, weekExclusions: [], caps: [], ...extra };
}

const roster: RosterRow[] = [
  { _id: "vane", member_name: "Valentina Sandoval", alias: "Vane" },
  { _id: "pau", member_name: "Paula Ríos", alias: "Pau" },
  { _id: "tito", member_name: "Anselmo", alias: "Tito" },
];

function rules(extra: Record<string, unknown> = {}) {
  return {
    _id: "solverConfig",
    _rev: "rules-1",
    sundayLeads: ["vane"],
    restrictions: [restriction("r1", "Vane"), restriction("r2", "Pau")],
    conflicts: [{ _type: "solverConflict", _key: "c1", id: "c1", personA: "Pau", personB: "Vane", pattern: "Sun.*" }],
    presence: [{ _type: "solverPresence", _key: "p1", id: "p1", persons: ["Tito", "Vane"], pattern: "Sun.BGV" }],
    ...extra,
  };
}

const vane = { member_name: "Valentina Sandoval", alias: "Vane" };

describe("planRuleRename (D6)", () => {
  it("renames exactly the person paths that would stop matching, in the raw document", () => {
    const plan = planRuleRename({ rulesDoc: rules(), roster, selfId: "vane", before: vane, after: { ...vane, alias: "Vanesa" } });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.sets).toEqual({
      'restrictions[_key=="r1"].person': "Vanesa",
      'conflicts[_key=="c1"].personB': "Vanesa",
      'presence[_key=="p1"].persons': ["Tito", "Vanesa"],
    });
    expect(plan.renamed).toBe(3);
    expect(plan.lines[0]).toMatch(/^Regla: «Vane: .*» → «Vanesa: /);
  });

  it("a text that still names the person (their unchanged name) is left alone", () => {
    const doc = rules({ restrictions: [restriction("r1", "Valentina Sandoval")], conflicts: [], presence: [] });
    const plan = planRuleRename({ rulesDoc: doc, roster, selfId: "vane", before: vane, after: { ...vane, alias: "Vanesa" } });
    expect(plan.ok && plan.renamed).toBe(0);
  });

  it("an unknown fairness, an unknown cadence and an extra field never enter the patch", () => {
    const doc = rules({ restrictions: [restriction("r1", "Vane", { fairness: "future", sundayCadence: "weird", extra: 1 })], conflicts: [], presence: [] });
    const plan = planRuleRename({ rulesDoc: doc, roster, selfId: "vane", before: vane, after: { ...vane, alias: "Vanesa" } });
    expect(plan.ok).toBe(true);
    if (plan.ok) expect(plan.sets).toEqual({ 'restrictions[_key=="r1"].person': "Vanesa" });
  });

  it("a text that also names another member is left and reported", () => {
    const withTwin: RosterRow[] = [...roster, { _id: "vane2", member_name: "Vane" }];
    const plan = planRuleRename({ rulesDoc: rules(), roster: withTwin, selfId: "vane", before: vane, after: { ...vane, alias: "Vanesa" } });
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.renamed).toBe(0);
      expect(plan.ambiguous).toEqual(["Vane"]);
    }
  });

  it("refuses a keyless item, and a raw value written differently from how it reads", () => {
    const keyless = rules({ restrictions: [{ ...restriction("r1", "Vane"), _key: undefined }], conflicts: [], presence: [] });
    const a = planRuleRename({ rulesDoc: keyless, roster, selfId: "vane", before: vane, after: { ...vane, alias: "Vanesa" } });
    expect(!a.ok && a.reason).toBe("keyless");
    const spaced = rules({ restrictions: [restriction("r1", " Vane ")], conflicts: [], presence: [] });
    const b = planRuleRename({ rulesDoc: spaced, roster, selfId: "vane", before: vane, after: { ...vane, alias: "Vanesa" } });
    expect(!b.ok && b.reason).toBe("raw_mismatch");
  });

  it("writes the reader's own normalization of the new display name (§7.1)", () => {
    const plan = planRuleRename({ rulesDoc: rules(), roster, selfId: "vane", before: vane, after: { ...vane, alias: " Vanesa " } });
    expect(plan.ok && plan.sets['restrictions[_key=="r1"].person']).toBe("Vanesa");
  });

  it("refuses a rename that raises a NEW parse issue (two exact caps converging), not a pre-existing one", () => {
    const cap = (id: string) => ({ _type: "solverCap", _key: id, id, pattern: "Sun.Lead", op: "==", value: 1, relative: false, relOffset: 0 });
    const doc = rules({
      restrictions: [restriction("r1", "Vane", { caps: [cap("k1")] }), restriction("r2", "Valentina Sandoval", { caps: [cap("k2")] })],
      conflicts: [],
      presence: [],
    });
    // Renaming the alias to the name makes «Vane» become «Valentina Sandoval»: two exact caps on one person.
    const plan = planRuleRename({ rulesDoc: doc, roster, selfId: "vane", before: vane, after: { member_name: "Valentina Sandoval", alias: "" } });
    expect(!plan.ok && plan.reason).toBe("new_issue");
  });

  it("a NEW overlap is refused even when the stored rules already carry an unrelated item issue", () => {
    const cap = (id: string) => ({ _type: "solverCap", _key: id, id, pattern: "Sun.Lead", op: "==", value: 1, relative: false, relOffset: 0 });
    const doc = rules({
      restrictions: [
        restriction("r1", "Vane", { caps: [cap("k1")] }),
        restriction("r2", "Valentina Sandoval", { caps: [cap("k2")] }),
        restriction("r3", "Pau", { weekExclusions: [{ _type: "solverWeekExclusion", _key: "w1", id: "w1", week: 1.5, pattern: "Sun.*" }] }),
      ],
      conflicts: [],
      presence: [],
    });
    const plan = planRuleRename({ rulesDoc: doc, roster, selfId: "vane", before: vane, after: { member_name: "Valentina Sandoval", alias: "" } });
    expect(!plan.ok && plan.reason).toBe("new_issue");
  });

  it("no rules document, or no name change → nothing to write", () => {
    expect(planRuleRename({ rulesDoc: null, roster, selfId: "vane", before: vane, after: { ...vane, alias: "X" } })).toMatchObject({ ok: true, renamed: 0 });
    expect(planRuleRename({ rulesDoc: rules(), roster, selfId: "vane", before: vane, after: { ...vane, alias: "VANE" } })).toMatchObject({ ok: true, renamed: 0 });
  });
});

describe("D12 helpers", () => {
  it("namesChanged compares as the rule matcher: trimmed, case-insensitive", () => {
    expect(namesChanged(vane, { ...vane, alias: " vane " })).toBe(false);
    expect(namesChanged(vane, { ...vane, alias: "Vanesa" })).toBe(true);
  });

  it("nameTakenBy finds another member's name or alias, never the person's own", () => {
    expect(nameTakenBy(roster, "vane", ["pau"])?.other._id).toBe("pau");
    expect(nameTakenBy(roster, "vane", ["Valentina Sandoval"])).toBeNull();
    expect(nameTakenBy(roster, null, ["Anselmo "])?.other._id).toBe("tito");
  });

  it("orphanRuleWarnings reports a rule text that names nobody and would name the new person", () => {
    const doc = rules({ restrictions: [restriction("r9", "Gali")], conflicts: [], presence: [] });
    const names = roster.map((r) => ({ member_name: String(r.member_name), alias: r.alias as string }));
    expect(orphanRuleWarnings(doc, names, [{ member_name: "Galatea", alias: "Gali" }])).toEqual([
      "Ojo: la regla «Gali: Nunca en sábado» hoy no nombra a nadie y empezaría a aplicarle.",
    ]);
    expect(orphanRuleWarnings(doc, names, [{ member_name: "Galatea" }])).toEqual([]);
  });
});

describe("id mode (ADR-0092)", () => {
  const ids = () => rules({ personTokens: "id", restrictions: [restriction("r1", "vane"), restriction("r2", "Gali")] });

  it("planRuleRename plans no set and no line: a rule keyed by id cannot be detached", () => {
    expect(planRuleRename({ rulesDoc: ids(), roster, selfId: "vane", before: vane, after: { ...vane, alias: "Vanesa" } })).toEqual({
      ok: true,
      sets: {},
      lines: [],
      ambiguous: [],
      renamed: 0,
    });
  });

  it("orphanRuleWarnings warns about nothing: a rule keyed by id cannot be inherited", () => {
    expect(orphanRuleWarnings(ids(), roster.map((r) => ({ member_name: String(r.member_name), alias: r.alias as string })), [{ member_name: "Galatea", alias: "Gali" }])).toEqual([]);
  });
});
