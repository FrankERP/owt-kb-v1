// Solver v3 C3 §6.5, §6.7, §7 items 4–5 — the exactly-one name resolver, the
// cadence members, and the «Mes por medio fuera de Líderes Domingo» predicate
// (T9, T10).
//
// The roster is the UNFILTERED worship roster: no `voz`, pool or Tipo filter
// (any of them can hide a true namesake), but the resolver drops every member
// whose ministries exclude worship ITSELF — the planner's `members` is
// worship-only for a worship admin and everyone for a super-admin (E25), and one
// config must resolve the same for both.
import { describe, expect, it } from "vitest";

import * as sundayCadenceModule from "../sundayCadence";
import {
  CADENCE_OUTSIDE_HEADING,
  CADENCE_OUTSIDE_SENTENCE,
  SLACK_V3_NOTE,
  cadenceMembers,
  cadenceOutsideSundayPool,
  resolveRulePersonId,
  type RosterMember,
} from "../sundayCadence";
import { rulePersonNamesMember } from "../memberRuleNames";
import type { PersonRestriction, SolverConfig } from "@/app/components/admin/plannerModel";

const member = (_id: string, member_name: string, extra: Partial<RosterMember> = {}): RosterMember => ({
  _id, member_name, memberType: ["voz", "sunday_lead"], ...extra,
});
const ANEL = member("m-anel", "Anel Ruiz", { alias: "Anel" });
const BRUNO = member("m-bruno", "Bruno Dueñas", { alias: "Bruno" });
const CARLA = member("m-carla", "Carla Soto");
const WORSHIP = [ANEL, BRUNO, CARLA];
const KIDS_ANEL = member("m-kids-anel", "Anel Peralta", { alias: "Anel", ministries: ["kids"] });
const KIDS_ONLY = member("m-kids-dora", "Dora León", { ministries: ["kids"] });

const rule = (id: string, person: string, patch: Partial<PersonRestriction> = {}): PersonRestriction => ({
  id, person, excludedPatterns: [], fairness: "none", fairnessSlack: 1, weekExclusions: [], caps: [], ...patch,
});
const cadence = (id: string, person: string) => rule(id, person, { sundayCadence: "alternate" });
const config = (restrictions: PersonRestriction[], sundayLeads: string[] = []): Pick<SolverConfig, "restrictions" | "sundayLeads"> => ({
  restrictions, sundayLeads,
});

describe("resolveRulePersonId — exactly one (C3 T9)", () => {
  it("one match ⇒ its id; by member_name or by alias", () => {
    expect(resolveRulePersonId("Anel", WORSHIP)).toEqual({ ok: true, id: "m-anel" });
    expect(resolveRulePersonId("Carla Soto", WORSHIP)).toEqual({ ok: true, id: "m-carla" });
  });

  it("no match ⇒ `unresolved`, with no matches", () => {
    expect(resolveRulePersonId("Zoe", WORSHIP)).toEqual({ ok: false, reason: "unresolved", matches: [] });
  });

  it("a member_name equal to another's alias ⇒ `ambiguous` with both ids, sorted", () => {
    const roster = [...WORSHIP, member("m-anel2", "Anel")];
    expect(resolveRulePersonId("Anel", roster)).toEqual({ ok: false, reason: "ambiguous", matches: ["m-anel", "m-anel2"] });
  });

  it("two equal aliases ⇒ `ambiguous`", () => {
    const roster = [...WORSHIP, member("m-bruno2", "Bruno Gil", { alias: "Bruno" })];
    expect(resolveRulePersonId("bruno", roster)).toEqual({ ok: false, reason: "ambiguous", matches: ["m-bruno", "m-bruno2"] });
  });

  it("case and trim behave exactly as `rulePersonNamesMember`", () => {
    for (const text of ["anel", "  ANEL ", "Anel Ruiz", " anel ruiz", "An a", ""]) {
      const expected = WORSHIP.filter((m) => rulePersonNamesMember(text, m)).map((m) => m._id);
      const got = resolveRulePersonId(text, WORSHIP);
      expect(got.ok ? [got.id] : got.matches, JSON.stringify(text)).toEqual(expected);
    }
  });

  it("applies NO `voz`, pool or Tipo filter: a namesake without Tipo still makes the name ambiguous", () => {
    const roster = [...WORSHIP, member("m-anel3", "Anel Galván", { alias: "Anel", memberType: [] })];
    expect(resolveRulePersonId("Anel", roster)).toMatchObject({ ok: false, reason: "ambiguous" });
  });
});

describe("the worship filter is applied inside (C3 T9, E25)", () => {
  it("a worship member plus a kids-only namesake ⇒ the worship id, not `ambiguous`", () => {
    expect(resolveRulePersonId("Anel", [...WORSHIP, KIDS_ANEL])).toEqual({ ok: true, id: "m-anel" });
  });

  it("a name matching only a kids-only member ⇒ `unresolved`", () => {
    expect(resolveRulePersonId("Dora León", [...WORSHIP, KIDS_ONLY])).toEqual({ ok: false, reason: "unresolved", matches: [] });
  });

  it("`ministries` absent, `[]` and `[\"worship\",\"kids\"]` are all worship", () => {
    for (const ministries of [undefined, [], ["worship", "kids"]]) {
      expect(resolveRulePersonId("Anel", [member("m-anel", "Anel Ruiz", { alias: "Anel", ministries })]))
        .toEqual({ ok: true, id: "m-anel" });
    }
  });

  it("one config gives one answer for a worship admin's roster and a super-admin's", () => {
    const c = config([cadence("r-1", "Anel"), cadence("r-2", "Dora León"), cadence("r-3", "Bruno")]);
    const worshipAdmin = WORSHIP;
    const superAdmin = [...WORSHIP, KIDS_ANEL, KIDS_ONLY];
    expect(cadenceMembers(c, superAdmin)).toEqual(cadenceMembers(c, worshipAdmin));
    expect(cadenceOutsideSundayPool(c, superAdmin)).toEqual(cadenceOutsideSundayPool(c, worshipAdmin));
    expect(resolveRulePersonId("Anel", superAdmin)).toEqual(resolveRulePersonId("Anel", worshipAdmin));
  });
});

describe("cadenceMembers (C3 T9)", () => {
  it("is the union over every «Mes por medio» restriction, each id once, sorted", () => {
    const c = config([
      cadence("r-1", "Carla Soto"),
      cadence("r-2", "Anel"),
      cadence("r-3", "anel ruiz"), // another spelling of Anel
      rule("r-4", "Bruno"), // «Normal»: not a cadence member
    ]);
    expect(cadenceMembers(c, WORSHIP)).toEqual({ ids: ["m-anel", "m-carla"], refusals: [] });
  });

  it("names every refused person text once, never guessing", () => {
    const roster = [...WORSHIP, member("m-bruno2", "Bruno Gil", { alias: "Bruno" })];
    const c = config([cadence("r-1", "Zoe"), cadence("r-2", "Bruno"), cadence("r-3", "Zoe"), cadence("r-4", "Anel")]);
    expect(cadenceMembers(c, roster)).toEqual({
      ids: ["m-anel"],
      refusals: [
        { person: "Zoe", reason: "unresolved", matches: [] },
        { person: "Bruno", reason: "ambiguous", matches: ["m-bruno", "m-bruno2"] },
      ],
    });
  });
});

describe("cadenceOutsideSundayPool (C3 T10)", () => {
  const NO_VOZ = member("m-eva", "Eva Luna", { memberType: ["sunday_lead"] });
  const SUPPORT = member("m-feli", "Felicia Gil", { alias: "Feli", memberType: ["voz", "support"] });
  const NO_TIPO = member("m-gina", "Gina Ortiz", { memberType: [] });
  const NO_TIPO_FIELD: RosterMember = { _id: "m-hans", member_name: "Hans Vela" };
  const ROSTER = [...WORSHIP, NO_VOZ, SUPPORT, NO_TIPO, NO_TIPO_FIELD];

  it("`not_ticked`: fits the Sunday pool by Tipo but is not in «Líderes Domingo»", () => {
    expect(cadenceOutsideSundayPool(config([cadence("r", "Anel")], ["m-carla"]), ROSTER)).toEqual([
      { id: "m-anel", name: "Anel", reason: "not_ticked" },
    ]);
  });

  it("ticked with a fitting Tipo ⇒ absent", () => {
    expect(cadenceOutsideSundayPool(config([cadence("r", "Anel")], ["m-anel"]), ROSTER)).toEqual([]);
  });

  it("`no_sunday_lead_tipo`: a Tipo without «Líder Domingo», ticked or not", () => {
    for (const ticks of [[], ["m-feli"]]) {
      expect(cadenceOutsideSundayPool(config([cadence("r", "Feli")], ticks), ROSTER)).toEqual([
        { id: "m-feli", name: "Feli", reason: "no_sunday_lead_tipo" },
      ]);
    }
  });

  it("«Líder Domingo» without «Voz», even ticked ⇒ `no_sunday_lead_tipo`", () => {
    expect(cadenceOutsideSundayPool(config([cadence("r", "Eva Luna")], ["m-eva"]), ROSTER)).toEqual([
      { id: "m-eva", name: "Eva Luna", reason: "no_sunday_lead_tipo" },
    ]);
  });

  it("a member with no Tipo — `[]` or absent — is never listed, ticked or not (C2 refuses her build)", () => {
    for (const ticks of [[], ["m-gina", "m-hans"]]) {
      expect(cadenceOutsideSundayPool(config([cadence("r-1", "Gina Ortiz"), cadence("r-2", "Hans Vela")], ticks), ROSTER)).toEqual([]);
    }
  });

  it("refused names are not listed (they have their own surfaces)", () => {
    const roster = [...ROSTER, member("m-anel2", "Anel")];
    expect(cadenceOutsideSundayPool(config([cadence("r-1", "Anel"), cadence("r-2", "Zoe")]), roster)).toEqual([]);
  });

  it("a name matching only a kids-only member is absent", () => {
    expect(cadenceOutsideSundayPool(config([cadence("r", "Dora León")]), [...ROSTER, KIDS_ONLY])).toEqual([]);
  });

  it("lists in id order", () => {
    const got = cadenceOutsideSundayPool(config([cadence("r-1", "Feli"), cadence("r-2", "Carla Soto"), cadence("r-3", "Anel")]), ROSTER);
    expect(got.map((x) => x.id)).toEqual(["m-anel", "m-carla", "m-feli"]);
  });
});

describe("the copy (C3 §7 item 5)", () => {
  it("no longer exports C3's v2-only chip note: it went at the cutover (ADR-0054)", () => {
    expect(sundayCadenceModule).not.toHaveProperty("CADENCE_V2_NOTE");
  });

  it("has one wording", () => {
    expect(SLACK_V3_NOTE).toBe("no aplica con el nuevo solver");
    expect(CADENCE_OUTSIDE_HEADING).toBe("Mes por medio fuera de Líderes Domingo");
    expect(CADENCE_OUTSIDE_SENTENCE.not_ticked("Anel")).toBe(
      "Anel no está en Líderes Domingo: este mes no dirige domingo ni sábado de compensación.",
    );
    expect(CADENCE_OUTSIDE_SENTENCE.no_sunday_lead_tipo("Feli")).toBe(
      "Feli no tiene «Voz» y «Líder Domingo» a la vez en su Tipo: este mes no dirige domingo ni sábado de compensación.",
    );
  });
});
