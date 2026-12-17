// AD1 (spec D7): the rule cleanup that self-deletion runs on `solverConfig.rules`. Pure tests of
// `memberRuleCleanupPatch`, then the Auto proof: on a production-shaped id-mode config that names
// the person everywhere, the cleaned config passes `resolveMonthEligibility` and the uncleaned one
// is refused `no_tipo` (the placeholder keeps no Tipo), so the cleanup is what keeps Auto running.
import { describe, expect, it } from "vitest";

import type { SolverConfig } from "@/app/components/admin/plannerModel";
import { resolveMonthEligibility, type EligibilityMember } from "@/app/utils/fairnessEligibility";
import { memberRuleCleanupPatch, type StoredRulesForCleanup } from "@/app/utils/memberDelete";
import {
  rulePeopleToNames,
  solverConfigFields,
  type RulePeopleRosterMember,
} from "@/app/utils/solverConfigWriteRequest";

const VALE = "x8Kq2mZpL0aB9cD3eF4gH5";
const MAU = "3f1c9a52-7b6e-4d0a-9c2e-5a8b7d6e4f31";
const GABY = "Qw7Er8Ty9Ui0Op1As2Df3G";
const LUIS = "Jv1Lu2Is3Xy4Zz5Ww6Vv7U";

const restriction = (key: string, person: string) => ({
  _key: key,
  id: key,
  person,
  excludedPatterns: ["Sat.*"],
  fairness: "none",
  fairnessSlack: 1,
  weekExclusions: [],
  caps: [],
});
const conflict = (key: string, a: string, b: string) => ({ _key: key, id: key, personA: a, personB: b, pattern: "*.LeadBGV" });
const presence = (key: string, persons: string[]) => ({ _key: key, id: key, persons, pattern: "Sun.BGV" });

describe("memberRuleCleanupPatch: id mode", () => {
  const stored: StoredRulesForCleanup = {
    personTokens: "id",
    sundayLeads: [MAU, VALE],
    saturdayLeads: [VALE],
    support: [GABY],
    restrictions: [restriction("r1", VALE), restriction("r2", GABY)],
    conflicts: [conflict("c1", VALE, MAU), conflict("c2", MAU, VALE), conflict("c3", MAU, GABY)],
    presence: [presence("p1", [VALE, GABY]), presence("p2", [VALE, GABY, MAU]), presence("p3", [MAU, GABY])],
  };
  const match = { memberId: VALE, member_name: "Valeria Sandoval", alias: "Vale" };

  it("removes the id from every pool and keeps the others' order", () => {
    const out = memberRuleCleanupPatch(stored, match)!;
    expect(out.sundayLeads).toEqual([MAU]);
    expect(out.saturdayLeads).toEqual([]);
    expect(out).not.toHaveProperty("support"); // unchanged pool: not in the patch
  });

  it("drops her restriction and the conflicts naming her on either side", () => {
    const out = memberRuleCleanupPatch(stored, match)!;
    expect(out.restrictions).toEqual([restriction("r2", GABY)]);
    expect(out.conflicts).toEqual([conflict("c3", MAU, GABY)]);
  });

  it("drops a 2-person presence and trims a 3-person one to 2", () => {
    const out = memberRuleCleanupPatch(stored, match)!;
    expect(out.presence).toEqual([presence("p2", [GABY, MAU]), presence("p3", [MAU, GABY])]);
  });

  it("keeps untouched items byte-equal, `_key` included", () => {
    const out = memberRuleCleanupPatch(stored, match)!;
    const kept = [...out.restrictions!, ...out.conflicts!, out.presence![1]];
    const original = [
      (stored.restrictions as unknown[])[1],
      (stored.conflicts as unknown[])[2],
      (stored.presence as unknown[])[2],
    ];
    expect(JSON.stringify(kept)).toBe(JSON.stringify(original));
    // The trimmed presence keeps its own key and fields, only `persons` shrinks.
    expect(out.presence![0]).toMatchObject({ _key: "p2", id: "p2", pattern: "Sun.BGV" });
  });

  it("does not match her by name in id mode", () => {
    const byName: StoredRulesForCleanup = { personTokens: "id", restrictions: [restriction("r1", "Vale")] };
    expect(memberRuleCleanupPatch(byName, match)).toBeNull();
  });

  it("returns null when nothing names her", () => {
    const other: StoredRulesForCleanup = {
      personTokens: "id",
      sundayLeads: [MAU],
      restrictions: [restriction("r2", GABY)],
      conflicts: [conflict("c3", MAU, GABY)],
      presence: [presence("p3", [MAU, GABY])],
    };
    expect(memberRuleCleanupPatch(other, match)).toBeNull();
  });
});

describe("memberRuleCleanupPatch: names mode", () => {
  const match = { memberId: VALE, member_name: "Valeria Sandoval", alias: "Vale" };

  it("matches the name or the alias, case-insensitive and trimmed", () => {
    const stored: StoredRulesForCleanup = {
      sundayLeads: [VALE, MAU], // pools hold ids in either mode
      restrictions: [restriction("r1", "  valeria sandoval "), restriction("r2", "Gaby")],
      conflicts: [conflict("c1", "Mau", "VALE"), conflict("c2", "Mau", "Gaby")],
      presence: [presence("p1", ["vale", "Gaby", "Mau"]), presence("p2", ["Valeria Sandoval", "Gaby"])],
    };
    const out = memberRuleCleanupPatch(stored, match)!;
    expect(out.sundayLeads).toEqual([MAU]);
    expect(out.restrictions).toEqual([restriction("r2", "Gaby")]);
    expect(out.conflicts).toEqual([conflict("c2", "Mau", "Gaby")]);
    expect(out.presence).toEqual([presence("p1", ["Gaby", "Mau"])]);
  });

  it("leaves a different person who shares a word alone", () => {
    const stored: StoredRulesForCleanup = { restrictions: [restriction("r1", "Valeria"), restriction("r2", "Vale S")] };
    expect(memberRuleCleanupPatch(stored, match)).toBeNull();
  });

  it("matches only the name when there is no alias", () => {
    const stored: StoredRulesForCleanup = { restrictions: [restriction("r1", "Vale"), restriction("r2", "VALERIA SANDOVAL")] };
    const out = memberRuleCleanupPatch(stored, { memberId: VALE, member_name: "Valeria Sandoval", alias: null })!;
    expect(out.restrictions).toEqual([restriction("r1", "Vale")]);
  });
});

describe("Auto after a self-deletion (spec D7)", () => {
  const MONTH = "2027-02";
  // The placeholder D3 leaves: still worship, no Tipo, the fixed name, `accountDeletedAt` set.
  const placeholder = {
    _id: VALE,
    member_name: "Exmiembro",
    memberType: [] as string[],
    ministries: ["worship"],
    accountDeletedAt: "2026-12-15T10:00:00Z",
  };
  const living = [
    { _id: MAU, member_name: "Marco Kuri", alias: "Mau", memberType: ["voz", "lead"], ministries: ["worship"] },
    { _id: GABY, member_name: "Gabriela Soto", alias: "Gaby", memberType: ["voz"], ministries: ["worship"] },
    { _id: LUIS, member_name: "Luis Pérez", alias: "Luis", memberType: ["voz"], ministries: ["worship"] },
  ];
  const roster = [...living, placeholder];

  // Production shape: ids in every rule, `personTokens: "id"`, Sanity `_key`s on every item.
  const stored: Record<string, unknown> & StoredRulesForCleanup = {
    _id: "solverConfig.rules",
    _type: "solverConfig",
    _rev: "rev-1",
    personTokens: "id",
    sundayLeads: [MAU, VALE],
    saturdayLeads: [MAU],
    support: [GABY, VALE, LUIS],
    restrictions: [restriction("r1", VALE), restriction("r2", GABY)],
    conflicts: [conflict("c1", VALE, MAU)],
    presence: [presence("p1", [VALE, GABY]), presence("p2", [VALE, GABY, LUIS])],
  };

  const eligibility = (doc: Record<string, unknown>) => {
    const { config } = rulePeopleToNames(doc, roster as RulePeopleRosterMember[]);
    return resolveMonthEligibility({ month: MONTH, config, members: roster as EligibilityMember[] });
  };

  it("refuses the uncleaned config: the placeholder has no Tipo", () => {
    const result = eligibility(stored);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusals.some((r) => r.person === "Exmiembro" && r.reason === "no_tipo")).toBe(true);
  });

  it("answers ok on the cleaned config, with no presence_members issue", () => {
    const patch = memberRuleCleanupPatch(stored, { memberId: VALE, member_name: "Valeria Sandoval", alias: null });
    expect(patch).not.toBeNull();
    const cleaned = { ...stored, ...patch };
    const result = eligibility(cleaned);
    if (!result.ok) expect(result).toEqual({ ok: true }); // shows the issues when it fails
    expect(result.ok).toBe(true);
    // The trimmed presence survives with the two living members.
    expect((cleaned.presence as Array<{ persons: string[] }>).map((p) => p.persons)).toEqual([[GABY, LUIS]]);
  });

  it("a whole-config write of the cleaned rules round-trips the same fields", () => {
    const patch = memberRuleCleanupPatch(stored, { memberId: VALE, member_name: "Valeria Sandoval", alias: null })!;
    const cleaned = { ...stored, ...patch };
    const { config } = rulePeopleToNames(cleaned, roster as RulePeopleRosterMember[]);
    const asStored = solverConfigFields(config as SolverConfig);
    expect(asStored.sundayLeads).toEqual([MAU]);
    expect(asStored.support).toEqual([GABY, LUIS]);
  });
});
