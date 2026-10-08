// app/components/admin/__tests__/v3Fixtures.ts
//
// Shared by the solver-v3 planner suites — NOT a test file (no `.test.` in the name). Fictitious
// people only (the repository is public). `NAME_SHAPED` has keys of production's SEED SHAPE
// (`d-<name>-<name>`, C6 spec §3) built from those fictitious names, for the key-hygiene tests:
// none of its keys may ever reach a request, a rendered line, a log or KH-3's table.
import type { PersonRestriction, RestrictionCap, SolverConfig } from "../plannerModel";

export const ANEL = { _id: "m-anel", member_name: "Anel Ruiz", alias: "Anel", memberType: ["voz", "sunday_lead"] };
export const BRUNO = { _id: "m-bruno", member_name: "Bruno Dueñas", alias: "Bruno", memberType: ["voz", "sunday_lead"] };
export const CARLA = { _id: "m-carla", member_name: "Carla Soto", alias: "Carla", memberType: ["voz", "saturday_lead"] };
export const DANI = { _id: "m-dani", member_name: "Dani Velasco", alias: "Dani", memberType: ["voz", "support"] };
export const MEMBERS = [ANEL, BRUNO, CARLA, DANI];

export const cap = (
  id: string, pattern: string, op: RestrictionCap["op"], value: number, extra: Partial<RestrictionCap> = {},
): RestrictionCap => ({ id, pattern, op, value, relative: false, relOffset: 0, ...extra });

export const restriction = (id: string, person: string, extra: Partial<PersonRestriction> = {}): PersonRestriction => ({
  id, person, excludedPatterns: [], fairness: "none", fairnessSlack: 0, weekExclusions: [], caps: [], ...extra,
});

export const config = (extra: Partial<SolverConfig> = {}): SolverConfig => ({
  sundayLeads: [], saturdayLeads: [], support: [], restrictions: [], conflicts: [], presence: [], ...extra,
});

/** `restrictions[1].caps[2]`, `conflicts[0]` and `presence[0]` are all name-shaped. */
export const NAME_SHAPED: SolverConfig = config({
  sundayLeads: ["m-anel", "m-bruno"],
  saturdayLeads: ["m-carla"],
  support: ["m-dani"],
  restrictions: [
    restriction("d-anel", "Anel", { caps: [cap("d-anel-sun-lead", "Sun.Lead", "<=", 2)] }),
    restriction("d-bruno", "Bruno", {
      caps: [cap("d-bruno-a", "Sun.BGV", "<=", 3), cap("d-bruno-b", "Sat.BGV", ">=", 0), cap("d-bruno-dani", "Sun.Lead", "<=", 1)],
    }),
  ],
  conflicts: [{ id: "d-anel-bruno", personA: "Anel", personB: "Bruno", pattern: "*.*" }],
  presence: [{ id: "d-carla-dani", persons: ["Carla", "Dani"], pattern: "Sun.BGV" }],
});
export const NAME_SHAPED_KEYS = [
  "d-anel", "d-anel-sun-lead", "d-bruno", "d-bruno-a", "d-bruno-b", "d-bruno-dani", "d-anel-bruno", "d-carla-dani",
];
