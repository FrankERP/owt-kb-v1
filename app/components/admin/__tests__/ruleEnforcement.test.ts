// app/components/admin/__tests__/ruleEnforcement.test.ts
//
// The rules, in isolation. Every fixture here is PRODUCTION-SHAPED in the one
// respect that decides whether this feature works at all: **`alias` is never
// equal to `member_name`.** Rules name people by alias ("Frank", "Lilí"); the
// grid identifies them by id and the solver by `member_name`. A fixture where
// the two happened to coincide would pass against a resolver that matches
// nothing — which is exactly the bug (E11, fact 12) that would otherwise have
// shipped the whole feature doing nothing, silently, with a green suite.
//
// The calendar is MARCH 2026 on purpose: 5 Sundays, and the month begins on a
// Sunday, so the Saturdays and the weekday special sit where a naive
// `Math.ceil(day / 7)` week number DISAGREES with the real Sunday spine.
import { describe, expect, it } from "vitest";

import { instrumentSeatDef, VOICE_SEATS } from "../seatModel";
import { rankCandidates, type AssignedSeat, type RankMember } from "../candidateRanking";
import { resolveToMemberName, type ColumnType, type SolverConfig } from "../plannerModel";
import {
  evaluate,
  parsePattern,
  patternMatches,
  ruleViolationsForColumn,
  unresolvedRuleNames,
  violationKey,
  type RuleRow,
} from "../ruleEnforcement";
import type { ParticipantRole } from "@/app/utils/computeParticipation";

const LEAD = VOICE_SEATS[0];
const BGV = VOICE_SEATS[1];
const CORO = VOICE_SEATS[2];
const BASS = instrumentSeatDef("Bass");

// ─── Members: alias ≠ member_name for every single one ───────────────────────

const m = (
  id: string,
  member_name: string,
  alias: string,
  memberType: string[] = ["voz"],
  unavailableDates: string[] = [],
): RankMember => ({ _id: id, member_name, alias, memberType, unavailableDates });

const MEMBERS: RankMember[] = [
  m("frank", "Francisco Rocha Ramírez", "Frank", ["voz", "instrumento"]),
  m("mau", "Marcos Zamudio Ley", "Mau", ["voz", "instrumento"]),
  m("gali", "Galatea Solís Hidalgo", "Gali"),
  m("lili", "Mirta Lilí Escobar", "Lilí"),
  m("naye", "Nizarindani Cruz Acosta", "Naye"),
  m("hans", "Hans Andrés Prado", "Hans"),
  m("jaime", "Jaqueline Ortega Mena", "Jaime"),
  m("lia", "Liliana Uribe Cano", "Lia"),
  m("marisela", "Mariana Del Valle Ruiz", "Marisela"),
];

const member = (id: string): RankMember => {
  const found = MEMBERS.find((x) => x._id === id);
  if (!found) throw new Error(`no fixture member ${id}`);
  return found;
};

// ─── The month spine ─────────────────────────────────────────────────────────

/** March 2026 begins on a Sunday and holds five of them. */
const SUNDAYS = ["2026-03-01", "2026-03-08", "2026-03-15", "2026-03-22", "2026-03-29"];

type RuleColumn = { date: string; type: ColumnType; serviceName?: string };
const sun = (date: string): RuleColumn => ({ date, type: "sunday_role" });
const sat = (date: string): RuleColumn => ({ date, type: "saturday_role" });
const special = (date: string, name = "Vigilia"): RuleColumn => ({
  date,
  type: "special_role",
  serviceName: name,
});

const SUN_W2 = sun("2026-03-08");
const SUN_W3 = sun("2026-03-15");
/** Week 3's Saturday. `Math.ceil(14 / 7)` = 2, the real week is 3. */
const SAT_W3 = sat("2026-03-14");
/** A Wednesday. `Math.ceil(18 / 7)` = 3, and a special has NO week at all. */
const SPECIAL_WED = special("2026-03-18");

// ─── Rules, mirroring MonthGenerator.tsx's DEFAULT_SOLVER_CONFIG ─────────────

const emptyConfig: SolverConfig = {
  sundayLeads: [],
  saturdayLeads: [],
  support: [],
  restrictions: [],
  conflicts: [],
  presence: [],
};

const restriction = (over: Partial<SolverConfig["restrictions"][number]>) => ({
  id: "r",
  person: "",
  excludedPatterns: [],
  fairness: "none" as const,
  fairnessSlack: 1,
  weekExclusions: [],
  caps: [],
  ...over,
});

/** The six seeded restrictions and five seeded conflicts (`MonthGenerator.tsx:124-166`). */
const SEEDED: SolverConfig = {
  ...emptyConfig,
  restrictions: [
    restriction({ id: "d-frank", person: "Frank", excludedPatterns: ["Sat.*", "Sun.BGV", "Sun.Choir"], fairness: "exempt" }),
    restriction({ id: "d-mau", person: "Mau", excludedPatterns: ["Sat.*", "Sun.BGV", "Sun.Choir"], fairness: "exempt" }),
    restriction({ id: "d-gali", person: "Gali", excludedPatterns: ["Sat.*", "Sun.Choir"], fairness: "slack" }),
    restriction({ id: "d-lili-week", person: "Lilí", weekExclusions: [{ id: "w", week: 3, pattern: "*.*" }] }),
    restriction({ id: "d-lia-week", person: "Lia", weekExclusions: [{ id: "w", week: 3, pattern: "*.*" }] }),
    restriction({ id: "d-marisela-week", person: "Marisela", weekExclusions: [{ id: "w", week: 1, pattern: "*.*" }] }),
  ],
  conflicts: [
    { id: "d-lili-naye", personA: "Lilí", personB: "Naye", pattern: "*.LeadBGV" },
    { id: "d-hans-lili", personA: "Hans", personB: "Lilí", pattern: "*.Lead" },
    { id: "d-naye-hans", personA: "Naye", personB: "Hans", pattern: "*.Lead" },
    { id: "d-jaime-hans-bgv", personA: "Jaime", personB: "Hans", pattern: "*.BGV" },
    { id: "d-jaime-hans-lead", personA: "Jaime", personB: "Hans", pattern: "*.Lead" },
  ],
  presence: [{ id: "d-hans-jaime", persons: ["Hans", "Jaime"], pattern: "Sun.BGV" }],
};

const seat = (seatId: string, memberId: string): AssignedSeat => ({
  seatId,
  category: seatId.startsWith("instrumento") ? "instrumento" : "voz",
  memberId,
});

const check = (over: {
  member: RankMember;
  row?: { id: string };
  column?: RuleColumn;
  sundayDates?: string[];
  assigned?: AssignedSeat[];
  config?: SolverConfig;
}) =>
  evaluate({
    member: over.member,
    row: over.row ?? LEAD,
    column: over.column,
    sundayDates: over.sundayDates ?? SUNDAYS,
    assigned: over.assigned ?? [],
    members: MEMBERS,
    config: over.config ?? SEEDED,
  });

// ─── The fixture's own precondition ──────────────────────────────────────────

describe("the fixture", () => {
  it("gives every member an alias DIFFERENT from their member_name — a fixture where they matched would prove nothing", () => {
    for (const mm of MEMBERS) {
      expect(mm.alias).toBeTruthy();
      expect(mm.alias).not.toBe(mm.member_name);
    }
    // And every seeded rule names people by the alias, never by member_name.
    const named = [
      ...SEEDED.restrictions.map((r) => r.person),
      ...SEEDED.conflicts.flatMap((c) => [c.personA, c.personB]),
    ];
    for (const n of named) {
      expect(MEMBERS.some((mm) => mm.alias === n)).toBe(true);
      expect(MEMBERS.some((mm) => mm.member_name === n)).toBe(false);
    }
  });
});

// ─── E11: resolve-or-report ──────────────────────────────────────────────────

describe("resolveToMemberName", () => {
  it("resolves an ALIAS to the canonical member_name — the whole feature hangs on this", () => {
    expect(resolveToMemberName("Frank", MEMBERS)).toEqual({ resolved: "Francisco Rocha Ramírez" });
    expect(resolveToMemberName("Lilí", MEMBERS)).toEqual({ resolved: "Mirta Lilí Escobar" });
  });

  it("resolves a member_name too, and is case/whitespace insensitive", () => {
    expect(resolveToMemberName("  mirta lilí escobar ", MEMBERS)).toEqual({
      resolved: "Mirta Lilí Escobar",
    });
  });

  it("REPORTS a miss instead of echoing the input back as if it had matched", () => {
    expect(resolveToMemberName("Fantasma", MEMBERS)).toEqual({ unresolved: "Fantasma" });
  });
});

describe("unresolvedRuleNames", () => {
  it("reports a name matching nobody, from any rule kind, deduplicated and as written", () => {
    const config: SolverConfig = {
      ...emptyConfig,
      restrictions: [restriction({ person: "Fantasma" })],
      conflicts: [{ id: "c", personA: "Frank", personB: "Fantasma" , pattern: "*.Lead" }],
      presence: [{ id: "p", persons: ["Otro Ausente"], pattern: "Sun.BGV" }],
    };
    expect(unresolvedRuleNames(config, MEMBERS)).toEqual(["Fantasma", "Otro Ausente"]);
  });

  it("reports BOTH sides of a conflict when conflicts are the ONLY rules in the config", () => {
    // Conflicts are the rule kind the user actually asked for ("exclude two
    // people from being together") and the one kind no other surface detects:
    // on a special no solve runs, so `applySolveResponse`'s accidental
    // name-miss report never happens. A config carrying conflicts alone — no
    // restriction, no presence — is the only shape that proves this loop runs.
    const config: SolverConfig = {
      ...emptyConfig,
      conflicts: [
        { id: "c1", personA: "Fantasma", personB: "Frank", pattern: "*.Lead" },
        { id: "c2", personA: "Lilí", personB: "Otro Ausente", pattern: "*.BGV" },
        { id: "c3", personA: "Fantasma", personB: "Otro Ausente", pattern: "*.*" },
      ],
    };
    // personA and personB both reach the report, deduplicated, as written.
    expect(unresolvedRuleNames(config, MEMBERS)).toEqual(["Fantasma", "Otro Ausente"]);
  });

  it("reports nothing for the seeded config against this member list", () => {
    expect(unresolvedRuleNames(SEEDED, MEMBERS)).toEqual([]);
  });

  it("would report EVERY seeded name if the resolver only knew member_name (the shipped-doing-nothing bug)", () => {
    const aliasless = MEMBERS.map(({ alias: _alias, ...rest }) => rest);
    const reported = unresolvedRuleNames(SEEDED, aliasless);
    expect(reported.length).toBeGreaterThan(0);
    // EVERY name, not merely one: the six restriction persons AND the three
    // people named only by a conflict. Asserting the exact list is what makes
    // "every" true — `length > 0` is satisfied by the restrictions alone, and
    // would stay green with the conflicts unread.
    expect(reported).toEqual([
      "Frank",
      "Mau",
      "Gali",
      "Lilí",
      "Lia",
      "Marisela",
      "Naye",
      "Hans",
      "Jaime",
    ]);
    expect(reported).toHaveLength(9);
    // Naye, Hans and Jaime are named by NO restriction — they exist in this
    // report only because the conflicts (and, for Hans/Jaime, presence) loops
    // ran. Named explicitly so the reason the count is 9 cannot rot silently.
    for (const conflictOnly of ["Naye", "Hans", "Jaime"]) {
      expect(SEEDED.restrictions.some((r) => r.person === conflictOnly)).toBe(false);
      expect(reported).toContain(conflictOnly);
    }
  });

  it("returns [] with no config, and ignores a blank person", () => {
    expect(unresolvedRuleNames(undefined, MEMBERS)).toEqual([]);
    expect(unresolvedRuleNames({ ...emptyConfig, restrictions: [restriction({ person: "  " })] }, MEMBERS)).toEqual([]);
  });
});

// ─── Patterns ────────────────────────────────────────────────────────────────

describe("patterns", () => {
  it("maps the role half onto grid row ids, LeadBGV covering two (E16)", () => {
    expect(parsePattern("*.Lead")).toEqual({ service: "*", rows: ["lead"] });
    expect(parsePattern("Sun.Choir")).toEqual({ service: "Sun", rows: ["coro"] });
    expect(parsePattern("*.LeadBGV")).toEqual({ service: "*", rows: ["lead", "bgv"] });
    expect(parsePattern("*.*")?.rows).toEqual(["lead", "bgv", "coro"]);
    expect(parsePattern("Lead.*")).toEqual({ service: "*", rows: ["lead"] }); // solver's legacy alias
    expect(parsePattern("nonsense")).toBeNull();
  });

  it("`*.*` reaches VOICE rows only — never an instrument or FOH row", () => {
    expect(patternMatches("*.*", SUN_W3, LEAD)).toBe(true);
    expect(patternMatches("*.*", SUN_W3, CORO)).toBe(true);
    expect(patternMatches("*.*", SUN_W3, BASS)).toBe(false);
  });

  it("matches the service half against the column type, and a special answers ONLY to `*` (E15)", () => {
    expect(patternMatches("Sat.*", SAT_W3, LEAD)).toBe(true);
    expect(patternMatches("Sat.*", SUN_W3, LEAD)).toBe(false);
    expect(patternMatches("Sat.*", SPECIAL_WED, LEAD)).toBe(false);
    expect(patternMatches("*.Lead", SPECIAL_WED, LEAD)).toBe(true);
  });

  it("matches nothing without a column — the service half is half the pattern", () => {
    expect(patternMatches("*.*", undefined, LEAD)).toBe(false);
  });
});

// ─── E14: pairwise conflicts, the user's actual requirement ──────────────────

describe("conflicts", () => {
  it("a `*`-scoped conflict FIRES on a special — nothing else enforces rules there", () => {
    // Naye is seated in Lead of the special; Lilí is offered BGV. `*.LeadBGV`
    // binds both rows of the same column.
    const v = check({
      member: member("lili"),
      row: BGV,
      column: SPECIAL_WED,
      assigned: [seat("lead", "naye")],
    });
    expect(v.blocked).toBe(true);
    expect(v.blocked && v.reason).toContain("Naye");
  });

  it("is symmetric — the rule names Lilí first, and Naye is refused just the same", () => {
    const v = check({
      member: member("naye"),
      row: LEAD,
      column: SPECIAL_WED,
      assigned: [seat("bgv", "lili")],
    });
    expect(v.blocked).toBe(true);
    expect(v.blocked && v.reason).toContain("Lilí");
  });

  it("scopes by the PATTERN, not by the column: `*.Lead` binds the Lead row alone", () => {
    // Hans/Lilí is `*.Lead`. Hans in Lead, Lilí offered Lead → refused.
    expect(
      check({ member: member("lili"), row: LEAD, column: SPECIAL_WED, assigned: [seat("lead", "hans")] }).blocked,
    ).toBe(true);
    // Same pair, Lilí offered BGV → allowed; only `*.LeadBGV`/`*.*` cross rows.
    // Naye is deliberately absent from `assigned` here so the LeadBGV rule
    // cannot be what produces the answer.
    expect(
      check({ member: member("lili"), row: BGV, column: SPECIAL_WED, assigned: [seat("lead", "hans")] }).blocked,
    ).toBe(false);
  });

  it("does not fire when the other person is not seated on this column", () => {
    expect(check({ member: member("lili"), row: BGV, column: SPECIAL_WED, assigned: [] }).blocked).toBe(false);
  });

  it("scopes the OCCUPANT's row by the pattern too, not just the candidate's", () => {
    // Hans/Lilí is `*.Lead`, which binds the `lead` row and nothing else. Both
    // SIDES of a conflict live inside that scope: a rule about who sings Lead
    // says nothing about who plays bass or stands in the Coro. Hans parked in a
    // row the pattern does not bind must therefore leave Lilí's Lead free.
    //
    // Widening the occupant side is invisible from the candidate side alone —
    // every other case here varies only the row Lilí is offered — and it would
    // hard-refuse her from Lead, with no override, because Hans happens to be on
    // an instrument.
    expect(
      check({
        member: member("lili"),
        row: LEAD,
        column: SPECIAL_WED,
        assigned: [seat("instrumento:Bass", "hans")],
      }).blocked,
    ).toBe(false);
    expect(
      check({
        member: member("lili"),
        row: LEAD,
        column: SPECIAL_WED,
        assigned: [seat("coro", "hans")],
      }).blocked,
    ).toBe(false);
    // The control: the SAME rule, the same candidate, Hans moved into the one
    // row `*.Lead` does bind — so the two above are scope, not a dead rule.
    expect(
      check({
        member: member("lili"),
        row: LEAD,
        column: SPECIAL_WED,
        assigned: [seat("lead", "hans")],
      }).blocked,
    ).toBe(true);
  });

  it("a self-naming conflict binds NOBODY — both sides resolving to one person is degenerate", () => {
    // An admin can write the same person twice without noticing, because the two
    // sides need not be spelled the same: "Hans" is the alias, "Hans Andrés
    // Prado" the member_name, and both resolve to one member. The solver's
    // `sum(lt) + sum(rt) <= 1` would count that member's variable twice and
    // refuse a single legal seat; this must not either.
    const config: SolverConfig = {
      ...emptyConfig,
      conflicts: [{ id: "c", personA: "Hans", personB: "Hans Andrés Prado", pattern: "*.LeadBGV" }],
    };
    // Hans seated in BGV, offered Lead: `*.LeadBGV` binds both rows, so without
    // the self-exemption he would be refused for coinciding with himself.
    expect(
      check({
        member: member("hans"),
        row: LEAD,
        column: SPECIAL_WED,
        assigned: [seat("bgv", "hans")],
        config,
      }).blocked,
    ).toBe(false);
    // The control: the same rule with a genuinely different second person does
    // fire, so the case above is the self-naming guard and not an inert config.
    const real: SolverConfig = {
      ...emptyConfig,
      conflicts: [{ id: "c", personA: "Hans", personB: "Jaime", pattern: "*.LeadBGV" }],
    };
    expect(
      check({
        member: member("hans"),
        row: LEAD,
        column: SPECIAL_WED,
        assigned: [seat("bgv", "jaime")],
        config: real,
      }).blocked,
    ).toBe(true);
  });

  it("fires on Sunday and Saturday columns too — `*.` covers every service", () => {
    expect(
      check({ member: member("jaime"), row: BGV, column: SUN_W2, assigned: [seat("bgv", "hans")] }).blocked,
    ).toBe(true);
    expect(
      check({ member: member("jaime"), row: LEAD, column: SAT_W3, assigned: [seat("lead", "hans")] }).blocked,
    ).toBe(true);
  });

  it("never binds an instrument row, even for `*.*`", () => {
    const config: SolverConfig = {
      ...emptyConfig,
      conflicts: [{ id: "c", personA: "Frank", personB: "Mau", pattern: "*.*" }],
    };
    const v = check({
      member: member("frank"),
      row: BASS,
      column: SPECIAL_WED,
      assigned: [seat("instrumento:Bass", "mau")],
      config,
    });
    expect(v.blocked).toBe(false);
  });
});

// ─── E15: person exclusions ──────────────────────────────────────────────────

describe("person exclusions", () => {
  it("a `Sat.*` exclusion does NOT fire on a special (E15) — the service half must match", () => {
    expect(check({ member: member("frank"), row: LEAD, column: SPECIAL_WED }).blocked).toBe(false);
  });

  it("...but that same `Sat.*` exclusion DOES fire on a Saturday column", () => {
    const v = check({ member: member("frank"), row: LEAD, column: SAT_W3 });
    expect(v.blocked).toBe(true);
    expect(v.blocked && v.reason).toContain("Sat.*");
  });

  it("scopes the role half too: Frank is excluded from Sun.BGV but not from Sun.Lead", () => {
    expect(check({ member: member("frank"), row: BGV, column: SUN_W3 }).blocked).toBe(true);
    expect(check({ member: member("frank"), row: LEAD, column: SUN_W3 }).blocked).toBe(false);
  });

  it("no SEEDED exclusion fires on a special — the stated consequence of E15", () => {
    for (const mm of MEMBERS) {
      for (const row of [LEAD, BGV, CORO]) {
        const config: SolverConfig = { ...SEEDED, conflicts: [] }; // exclusions only
        expect(check({ member: mm, row, column: SPECIAL_WED, config }).blocked).toBe(false);
      }
    }
  });
});

// ─── E7/E21: week exclusions ─────────────────────────────────────────────────

describe("week exclusions", () => {
  it("does NOT fire on a special, even one whose day-of-month LOOKS like the excluded week", () => {
    // 2026-03-18: `Math.ceil(18 / 7)` = 3, and Lilí is excluded from week 3.
    // A special has no week at all (E7), so this must not fire.
    expect(check({ member: member("lili"), row: LEAD, column: SPECIAL_WED }).blocked).toBe(false);
  });

  it("DOES fire on the third Sunday of a 5-Sunday month, and not on the second", () => {
    const w3 = check({ member: member("lili"), row: LEAD, column: SUN_W3 });
    expect(w3.blocked).toBe(true);
    expect(w3.blocked && w3.reason).toContain("semana 3");
    expect(check({ member: member("lili"), row: LEAD, column: SUN_W2 }).blocked).toBe(false);
  });

  it("DOES fire on week 3's SATURDAY, where `Math.ceil(day / 7)` says 2", () => {
    // 2026-03-14 is the Saturday adjacent to 2026-03-15, the third Sunday.
    // A day-of-month week number gets this wrong; the Sunday spine gets it right.
    expect(check({ member: member("lili"), row: LEAD, column: SAT_W3 }).blocked).toBe(true);
    // And week 2's Saturday (the 7th, `ceil` = 1, real week 2) must stay clear
    // for Lilí and blocked for nobody but a week-2 rule.
    expect(check({ member: member("lili"), row: LEAD, column: sat("2026-03-07") }).blocked).toBe(false);
  });

  it("uses the SPINE's numbering: Marisela's week-1 rule lands on the first Sunday", () => {
    expect(check({ member: member("marisela"), row: BGV, column: sun("2026-03-01") }).blocked).toBe(true);
    expect(check({ member: member("marisela"), row: BGV, column: SUN_W3 }).blocked).toBe(false);
  });

  it("is not evaluated at all without a Sunday spine — conflicts and exclusions still are", () => {
    expect(
      evaluate({
        member: member("lili"),
        row: LEAD,
        column: SUN_W3,
        assigned: [],
        members: MEMBERS,
        config: SEEDED,
      }).blocked,
    ).toBe(false);
    // Same call, same missing spine, but a conflict is still enforced.
    expect(
      evaluate({
        member: member("lili"),
        row: LEAD,
        column: SUN_W3,
        assigned: [seat("lead", "hans")],
        members: MEMBERS,
        config: SEEDED,
      }).blocked,
    ).toBe(true);
  });

  it("`*.*` week exclusions never touch instrument or FOH rows on the weekend grid", () => {
    expect(check({ member: member("lili"), row: BASS, column: SUN_W3 }).blocked).toBe(false);
  });
});

// ─── E6/P9: the self-exemption ───────────────────────────────────────────────

describe("the occupant of the cell being edited", () => {
  it("is NEVER blocked, so a violating pair the solver produced can still be un-seated", () => {
    // Naye in Lead and Lilí in BGV of the same column violates `*.LeadBGV`.
    const assigned = [seat("lead", "naye"), seat("bgv", "lili")];
    // Lilí, offered the BGV cell she already occupies: allowed, so the picker's
    // `!blocked` guards on onClick/onKeyDown let the admin toggle her off.
    expect(check({ member: member("lili"), row: BGV, column: SPECIAL_WED, assigned }).blocked).toBe(false);
    // The same Lilí offered a DIFFERENT cell is still refused — the exemption
    // is per-cell, not a general amnesty.
    expect(check({ member: member("lili"), row: LEAD, column: SPECIAL_WED, assigned }).blocked).toBe(true);
  });

  it("exempts even a person their own week exclusion bars", () => {
    expect(
      check({ member: member("lili"), row: LEAD, column: SUN_W3, assigned: [seat("lead", "lili")] }).blocked,
    ).toBe(false);
  });
});

// ─── No config ───────────────────────────────────────────────────────────────

describe("no rules", () => {
  it("blocks nothing when no config is supplied", () => {
    expect(
      evaluate({
        member: member("frank"),
        row: LEAD,
        column: SAT_W3,
        sundayDates: SUNDAYS,
        assigned: [],
        members: MEMBERS,
      }).blocked,
    ).toBe(false);
  });
});

// ─── The rankCandidates boundary ─────────────────────────────────────────────

const role = (over: Partial<ParticipantRole> = {}): ParticipantRole => ({
  _type: "sunday_role",
  date: "2026-03-01",
  leads: [],
  bgvs: [],
  chorus: [],
  instruments: [],
  foh: [],
  ...over,
});

describe("rankCandidates with rules", () => {
  const base = {
    seat: BGV,
    date: SPECIAL_WED.date,
    members: MEMBERS,
    windowRoles: [] as ParticipantRole[],
    assigned: [seat("lead", "naye")],
  };

  it("reports the rule refusal in `ruleBlockedReason`, a field DISTINCT from `blockedReason`", () => {
    const lili = rankCandidates({ ...base, column: SPECIAL_WED, sundayDates: SUNDAYS, config: SEEDED })
      .find((c) => c.id === "lili");
    expect(lili?.ruleBlockedReason).toContain("Naye");
    // The double-duty block is a different refusal and stays untouched.
    expect(lili?.blockedReason).toBeNull();
    expect(lili?.eligible).toBe(false);
  });

  it("leaves both fields clean for everyone the rules do not name", () => {
    const gali = rankCandidates({ ...base, column: SPECIAL_WED, sundayDates: SUNDAYS, config: SEEDED })
      .find((c) => c.id === "gali");
    expect(gali?.ruleBlockedReason).toBeNull();
    expect(gali?.eligible).toBe(true);
  });

  it("changes NOTHING without a config — SeatBoard's shipped behaviour is untouched", () => {
    const lili = rankCandidates(base).find((c) => c.id === "lili");
    expect(lili?.ruleBlockedReason).toBeNull();
    expect(lili?.eligible).toBe(true);
  });

  it("does NOT move a rule-blocked candidate in the sort (P7b) — it is refused, not buried", () => {
    const windowRoles = [
      // Gali has served; Lilí has not, so Lilí sorts first on load.
      role({ bgvs: [{ _id: "gali", member_name: "Galatea Solís Hidalgo" }] }),
    ];
    const ranked = rankCandidates({
      ...base,
      windowRoles,
      column: SPECIAL_WED,
      sundayDates: SUNDAYS,
      config: SEEDED,
    });
    const lili = ranked.findIndex((c) => c.id === "lili");
    const gali = ranked.findIndex((c) => c.id === "gali");
    expect(ranked[lili].ruleBlockedReason).not.toBeNull();
    expect(lili).toBeLessThan(gali);
  });

  it("threads `sundayDates` through, so a WEEK exclusion reaches the weekend grid", () => {
    // Every other case in this block edits a Wednesday special, where
    // `weekForColumn` is `null` and the spine is never consulted — so none of
    // them can tell whether `rankCandidates` forwards `sundayDates` at all.
    // `rankCandidates` is the boundary the picker consumes, and losing the
    // spine here would turn the seeded week exclusions into nothing, silently.
    const weekend = {
      ...base,
      seat: LEAD,
      date: SUN_W3.date,
      assigned: [] as AssignedSeat[],
      column: SUN_W3,
      config: SEEDED,
    };
    const lili = rankCandidates({ ...weekend, sundayDates: SUNDAYS }).find((c) => c.id === "lili");
    expect(lili?.ruleBlockedReason).toContain("semana 3");
    expect(lili?.eligible).toBe(false);
    // The control (E7/E21): no spine, no week, so the SAME call blocks nobody —
    // which is what a dropped passthrough would look like everywhere.
    const noSpine = rankCandidates(weekend).find((c) => c.id === "lili");
    expect(noSpine?.ruleBlockedReason).toBeNull();
    expect(noSpine?.eligible).toBe(true);
  });

  it("`eligible` folds in the DOUBLE-DUTY block as well — the term nothing else here reads", () => {
    // Naye already holds Lead of this service while BGV is being ranked, so she
    // carries a real `blockedReason` and no rule reason at all. Task 7's filler
    // consumes `eligible`; without this term it would seat one person in two
    // voice seats of the same service.
    const naye = rankCandidates(base).find((c) => c.id === "naye");
    expect(naye?.blockedReason).toBe("Ya asignado en Lead");
    expect(naye?.ruleBlockedReason).toBeNull();
    expect(naye?.available).toBe(true);
    expect(naye?.eligible).toBe(false);
  });

  it("`eligible` also folds in availability, which `blockedReason` never does (P8)", () => {
    const away: RankMember[] = MEMBERS.map((mm) =>
      mm._id === "gali" ? { ...mm, unavailableDates: [SPECIAL_WED.date] } : mm,
    );
    const gali = rankCandidates({ ...base, members: away, column: SPECIAL_WED, config: SEEDED })
      .find((c) => c.id === "gali");
    expect(gali?.available).toBe(false);
    expect(gali?.blockedReason).toBeNull();
    expect(gali?.ruleBlockedReason).toBeNull();
    expect(gali?.eligible).toBe(false);
  });
});

// ─── E13: the post-fill re-check ─────────────────────────────────────────────
//
// `evaluate` answers "may I ADD this person?" and exempts a cell's own
// occupants so a violating pair can be un-seated (E6's trap). Everything below
// is about the OTHER question — "is what is already seated legal?" — which the
// exemption makes `evaluate` structurally unable to answer.

const ROWS: RuleRow[] = [{ id: "lead" }, { id: "bgv" }, { id: "coro" }, { id: "instrumento:Bass" }];

const violations = (over: {
  column?: RuleColumn;
  assigned: AssignedSeat[];
  config?: SolverConfig;
  /** `violationKey` → the exact reason that override waived (P10). */
  overridden?: Map<string, string>;
  sundayDates?: string[];
}) =>
  ruleViolationsForColumn({
    column: over.column ?? SPECIAL_WED,
    rows: ROWS,
    assigned: over.assigned,
    members: MEMBERS,
    sundayDates: over.sundayDates ?? SUNDAYS,
    config: over.config ?? SEEDED,
    overridden: over.overridden,
  });

describe("ruleViolationsForColumn", () => {
  it("flags a forbidden pair the SOLVER seated — BOTH parties, each naming the rule", () => {
    // Nothing here was picked by hand: this is a committed column, exactly the
    // shape `applySolveResponse` writes. `evaluate` alone reports both as fine.
    const assigned = [seat("lead", "naye"), seat("bgv", "lili")];
    const found = violations({ assigned });
    expect(found.get(violationKey("lead", "naye"))?.reason).toContain("Lilí");
    expect(found.get(violationKey("bgv", "lili"))?.reason).toContain("Naye");
    expect([...found.values()].every((v) => v.overridden === false)).toBe(true);
    // The mutation this guards: drop the "remove this occupant's own seat" step
    // and `evaluate`'s self-exemption answers "fine" for both, forever.
    for (const s of assigned) {
      expect(
        evaluate({
          member: member(s.memberId),
          row: { id: s.seatId },
          column: SPECIAL_WED,
          sundayDates: SUNDAYS,
          assigned,
          members: MEMBERS,
          config: SEEDED,
        }).blocked,
      ).toBe(false);
    }
  });

  it("flags a WEEK exclusion the solver seated, on the spine's numbering", () => {
    expect(
      violations({ column: SUN_W3, assigned: [seat("lead", "lili")] }).get(violationKey("lead", "lili"))
        ?.reason,
    ).toContain("semana 3");
    expect(violations({ column: SUN_W2, assigned: [seat("lead", "lili")] }).size).toBe(0);
  });

  it("flags nobody a rule does not name, and nothing at all without a config", () => {
    expect(violations({ assigned: [seat("lead", "frank"), seat("bgv", "gali")] }).size).toBe(0);
    expect(
      ruleViolationsForColumn({
        column: SPECIAL_WED,
        rows: ROWS,
        assigned: [seat("lead", "naye"), seat("bgv", "lili")],
        members: MEMBERS,
      }).size,
    ).toBe(0);
  });

  it("an OVERRIDDEN seat is reported as sanctioned, and stops flagging its partner too (P10)", () => {
    const assigned = [seat("lead", "naye"), seat("bgv", "lili")];
    const found = violations({
      assigned,
      overridden: new Map([[violationKey("bgv", "lili"), "Regla: no puede coincidir con Naye"]]),
    });
    // Lilí keeps her entry — the reason is what the persistent marker names —
    // but marked sanctioned, so nothing renders it as a live violation.
    expect(found.get(violationKey("bgv", "lili"))).toEqual({
      reason: "Regla: no puede coincidir con Naye",
      overridden: true,
    });
    // And Naye is clean: one override covers the seating from BOTH ends. Drop
    // the `sanctionFree` pool and the exception re-appears through its partner,
    // in red, beside a marker saying it was allowed.
    expect(found.has(violationKey("lead", "naye"))).toBe(false);
  });

  it("an override on ONE row does not sanction the same person on another", () => {
    // Lilí overridden in BGV; she is separately week-3 excluded from Lead.
    const found = violations({
      column: SUN_W3,
      assigned: [seat("bgv", "lili"), seat("lead", "lili")],
      overridden: new Map([[violationKey("bgv", "lili"), "Regla: excluido en la semana 3 (*.*)"]]),
    });
    expect(found.get(violationKey("bgv", "lili"))?.overridden).toBe(true);
    expect(found.get(violationKey("lead", "lili"))?.overridden).toBe(false);
  });

  // ─── An override waives ONE RULE, not a person ─────────────────────────────
  //
  // Keyed by (row, member) alone, an override is inherited by every rule written
  // afterwards: the admin waives `Lilí !with Naye`, adds `Lilí !in *.BGV` a
  // week later, and the cell reports "Regla anulada — Lilí: Regla: excluido de
  // *.BGV" — an exception nobody made, presented as one they did. E13's own
  // promise is that a rule edited after seating flags what is already there;
  // that promise held for every seated member EXCEPT an overridden one.

  const WAIVED_CONFLICT = "Regla: no puede coincidir con Naye";

  /** `SEEDED` plus a fresh exclusion that also catches Lilí in BGV. */
  const SEEDED_PLUS_BGV_BAN: SolverConfig = {
    ...SEEDED,
    restrictions: [
      ...SEEDED.restrictions,
      restriction({ id: "new-lili-bgv", person: "Lilí", excludedPatterns: ["*.BGV"] }),
    ],
  };

  it("flags a DIFFERENT rule fresh instead of inheriting the sanction", () => {
    const assigned = [seat("lead", "naye"), seat("bgv", "lili")];
    const overridden = new Map([[violationKey("bgv", "lili"), WAIVED_CONFLICT]]);

    // Before the new rule: the waived conflict, and nothing else, is sanctioned.
    expect(violations({ assigned, overridden }).get(violationKey("bgv", "lili"))).toEqual({
      reason: WAIVED_CONFLICT,
      overridden: true,
    });

    // The admin now writes `Lilí !in *.BGV`. Same seating, same override.
    const after = violations({ assigned, overridden, config: SEEDED_PLUS_BGV_BAN });
    expect(after.get(violationKey("bgv", "lili"))).toEqual({
      reason: "Regla: excluido de *.BGV",
      overridden: false,
    });
    // And the stale sanction stops covering the seating from the other end too:
    // Naye is an ordinary occupant again, so the pair she is half of re-flags.
    expect(after.get(violationKey("lead", "naye"))?.overridden).toBe(false);
  });

  it("does not hide a new rule behind a waived one that sorts ahead of it", () => {
    // The reverse order: the EXCLUSION was waived, and the conflict arrives
    // afterwards. `evaluate` reports exclusions before conflicts, so a check that
    // compared only the first reason would answer "the waived one" forever.
    const assigned = [seat("lead", "naye"), seat("bgv", "lili")];
    const found = violations({
      assigned,
      config: SEEDED_PLUS_BGV_BAN,
      overridden: new Map([[violationKey("bgv", "lili"), "Regla: excluido de *.BGV"]]),
    });
    expect(found.get(violationKey("bgv", "lili"))).toEqual({
      reason: WAIVED_CONFLICT,
      overridden: false,
    });
  });

  it("keeps sanctioning when the rule that fires is still the one that was waived", () => {
    // The control for both tests above: nothing changed, so nothing re-flags.
    // Without it, "scoped to the rule" could be satisfied by never sanctioning.
    const found = violations({
      assigned: [seat("lead", "naye"), seat("bgv", "lili")],
      overridden: new Map([[violationKey("bgv", "lili"), WAIVED_CONFLICT]]),
    });
    expect(found.get(violationKey("bgv", "lili"))?.overridden).toBe(true);
    expect(found.has(violationKey("lead", "naye"))).toBe(false);
  });

  it("sanctions nothing when the override records no rule at all", () => {
    // Fails CLOSED: an entry with a reason no rule produces waives nothing, so
    // the violation shows in red rather than as an exception nobody can trace.
    const found = violations({
      assigned: [seat("lead", "naye"), seat("bgv", "lili")],
      overridden: new Map([[violationKey("bgv", "lili"), ""]]),
    });
    expect(found.get(violationKey("bgv", "lili"))?.overridden).toBe(false);
  });

  it("ignores a seat whose row or member it cannot resolve", () => {
    expect(violations({ assigned: [seat("ghost-row", "lili"), seat("lead", "ghost-member")] }).size).toBe(0);
  });
});

// ─── A config persisted before `conflicts`/`presence` existed ────────────────
//
// `MonthGenerator` hydrates `owt_solver_config_v3` from `localStorage` checking
// only that `sundayLeads` and `restrictions` are arrays, so a value written
// before those two fields were added arrives with them `undefined` while the
// `SolverConfig` type asserts otherwise. The config reaches `rankCandidates`
// during RENDER, where an unguarded `for (const c of config.conflicts)` is a
// white screen on the planner — from a value already sitting in an admin's
// browser.
//
// What is pinned below is THIS module's own iteration and nothing more. The
// generator's config step reads the raw config on its own first render
// (`MemberPool`, `RuleBuilder`) and never comes through here, so `ruleLists` is
// not a backstop for it: `MonthGenerator`'s hydration normaliser is the only
// guard that screen has.

const LEGACY_CONFIG = {
  sundayLeads: [],
  saturdayLeads: [],
  support: [],
  restrictions: [restriction({ id: "d-frank", person: "Frank", excludedPatterns: ["Sun.BGV"] })],
} as unknown as SolverConfig;

describe("a legacy config missing `conflicts` and `presence`", () => {
  it("evaluates without throwing, and still enforces the rules it DOES carry", () => {
    expect(check({ member: member("frank"), row: BGV, column: SUN_W2, config: LEGACY_CONFIG }).blocked).toBe(
      true,
    );
    expect(check({ member: member("gali"), row: BGV, column: SUN_W2, config: LEGACY_CONFIG }).blocked).toBe(
      false,
    );
  });

  it("reports unresolved names without throwing", () => {
    expect(unresolvedRuleNames(LEGACY_CONFIG, MEMBERS)).toEqual([]);
    expect(
      unresolvedRuleNames(
        { ...LEGACY_CONFIG, restrictions: [restriction({ person: "Nadie" })] } as SolverConfig,
        MEMBERS,
      ),
    ).toEqual(["Nadie"]);
  });

  it("re-checks seated occupants without throwing", () => {
    expect(violations({ assigned: [seat("lead", "naye")], config: LEGACY_CONFIG }).size).toBe(0);
  });

  it("ranks candidates without throwing — the render-path white screen", () => {
    const ranked = rankCandidates({
      seat: BGV,
      date: SUN_W2.date,
      members: MEMBERS,
      windowRoles: [],
      assigned: [],
      column: SUN_W2,
      sundayDates: SUNDAYS,
      config: LEGACY_CONFIG,
    });
    expect(ranked.find((c) => c.id === "frank")?.ruleBlockedReason).toContain("Sun.BGV");
  });
});
