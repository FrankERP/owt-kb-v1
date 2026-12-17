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

const VANE = "x8Kq2mZpL0aB9cD3eF4gH5";
const MAU = "3f1c9a52-7b6e-4d0a-9c2e-5a8b7d6e4f31";
const GALI = "Qw7Er8Ty9Ui0Op1As2Df3G";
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
    sundayLeads: [MAU, VANE],
    saturdayLeads: [VANE],
    support: [GALI],
    restrictions: [restriction("r1", VANE), restriction("r2", GALI)],
    conflicts: [conflict("c1", VANE, MAU), conflict("c2", MAU, VANE), conflict("c3", MAU, GALI)],
    presence: [presence("p1", [VANE, GALI]), presence("p2", [VANE, GALI, MAU]), presence("p3", [MAU, GALI])],
  };
  const match = { memberId: VANE, member_name: "Vanesa Sandoval", alias: "Vane" };

  it("removes the id from every pool and keeps the others' order", () => {
    const out = memberRuleCleanupPatch(stored, match)!;
    expect(out.sundayLeads).toEqual([MAU]);
    expect(out.saturdayLeads).toEqual([]);
    expect(out).not.toHaveProperty("support"); // unchanged pool: not in the patch
  });

  it("drops her restriction and the conflicts naming her on either side", () => {
    const out = memberRuleCleanupPatch(stored, match)!;
    expect(out.restrictions).toEqual([restriction("r2", GALI)]);
    expect(out.conflicts).toEqual([conflict("c3", MAU, GALI)]);
  });

  it("drops a 2-person presence and trims a 3-person one to 2", () => {
    const out = memberRuleCleanupPatch(stored, match)!;
    expect(out.presence).toEqual([presence("p2", [GALI, MAU]), presence("p3", [MAU, GALI])]);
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
    const byName: StoredRulesForCleanup = { personTokens: "id", restrictions: [restriction("r1", "Vane")] };
    expect(memberRuleCleanupPatch(byName, match)).toBeNull();
  });

  it("returns null when nothing names her", () => {
    const other: StoredRulesForCleanup = {
      personTokens: "id",
      sundayLeads: [MAU],
      restrictions: [restriction("r2", GALI)],
      conflicts: [conflict("c3", MAU, GALI)],
      presence: [presence("p3", [MAU, GALI])],
    };
    expect(memberRuleCleanupPatch(other, match)).toBeNull();
  });
});

describe("memberRuleCleanupPatch: names mode", () => {
  const match = { memberId: VANE, member_name: "Vanesa Sandoval", alias: "Vane" };

  it("matches the name or the alias, case-insensitive and trimmed", () => {
    const stored: StoredRulesForCleanup = {
      sundayLeads: [VANE, MAU], // pools hold ids in either mode
      restrictions: [restriction("r1", "  vanesa sandoval "), restriction("r2", "Gali")],
      conflicts: [conflict("c1", "Mau", "VANE"), conflict("c2", "Mau", "Gali")],
      presence: [presence("p1", ["vane", "Gali", "Mau"]), presence("p2", ["Vanesa Sandoval", "Gali"])],
    };
    const out = memberRuleCleanupPatch(stored, match)!;
    expect(out.sundayLeads).toEqual([MAU]);
    expect(out.restrictions).toEqual([restriction("r2", "Gali")]);
    expect(out.conflicts).toEqual([conflict("c2", "Mau", "Gali")]);
    expect(out.presence).toEqual([presence("p1", ["Gali", "Mau"])]);
  });

  it("leaves a different person who shares a word alone", () => {
    const stored: StoredRulesForCleanup = { restrictions: [restriction("r1", "Vanesa"), restriction("r2", "Vane S")] };
    expect(memberRuleCleanupPatch(stored, match)).toBeNull();
  });

  it("matches only the name when there is no alias", () => {
    const stored: StoredRulesForCleanup = { restrictions: [restriction("r1", "Vane"), restriction("r2", "VANESA SANDOVAL")] };
    const out = memberRuleCleanupPatch(stored, { memberId: VANE, member_name: "Vanesa Sandoval", alias: null })!;
    expect(out.restrictions).toEqual([restriction("r1", "Vane")]);
  });
});

describe("Auto after a self-deletion (spec D7)", () => {
  const MONTH = "2027-02";
  // The placeholder D3 leaves: still worship, no Tipo, the fixed name, `accountDeletedAt` set.
  const placeholder = {
    _id: VANE,
    member_name: "Exmiembro",
    memberType: [] as string[],
    ministries: ["worship"],
    accountDeletedAt: "2026-12-15T10:00:00Z",
  };
  const living = [
    { _id: MAU, member_name: "Marco Kuri", alias: "Mau", memberType: ["voz", "lead"], ministries: ["worship"] },
    { _id: GALI, member_name: "Galatea Soto", alias: "Gali", memberType: ["voz"], ministries: ["worship"] },
    { _id: LUIS, member_name: "Luis Peralta", alias: "Luis", memberType: ["voz"], ministries: ["worship"] },
  ];
  const roster = [...living, placeholder];

  // Production shape: ids in every rule, `personTokens: "id"`, Sanity `_key`s on every item.
  const stored: Record<string, unknown> & StoredRulesForCleanup = {
    _id: "solverConfig.rules",
    _type: "solverConfig",
    _rev: "rev-1",
    personTokens: "id",
    sundayLeads: [MAU, VANE],
    saturdayLeads: [MAU],
    support: [GALI, VANE, LUIS],
    restrictions: [restriction("r1", VANE), restriction("r2", GALI)],
    conflicts: [conflict("c1", VANE, MAU)],
    presence: [presence("p1", [VANE, GALI]), presence("p2", [VANE, GALI, LUIS])],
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
    const patch = memberRuleCleanupPatch(stored, { memberId: VANE, member_name: "Vanesa Sandoval", alias: null });
    expect(patch).not.toBeNull();
    const cleaned = { ...stored, ...patch };
    const result = eligibility(cleaned);
    if (!result.ok) expect(result).toEqual({ ok: true }); // shows the issues when it fails
    expect(result.ok).toBe(true);
    // The trimmed presence survives with the two living members.
    expect((cleaned.presence as Array<{ persons: string[] }>).map((p) => p.persons)).toEqual([[GALI, LUIS]]);
  });

  it("a whole-config write of the cleaned rules round-trips the same fields", () => {
    const patch = memberRuleCleanupPatch(stored, { memberId: VANE, member_name: "Vanesa Sandoval", alias: null })!;
    const cleaned = { ...stored, ...patch };
    const { config } = rulePeopleToNames(cleaned, roster as RulePeopleRosterMember[]);
    const asStored = solverConfigFields(config as SolverConfig);
    expect(asStored.sundayLeads).toEqual([MAU]);
    expect(asStored.support).toEqual([GALI, LUIS]);
  });
});
