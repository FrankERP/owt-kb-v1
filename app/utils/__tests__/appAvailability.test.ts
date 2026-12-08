// A-M5 spec D5: the projection of the native «Disponibilidad» answer — people as tokens, the exact
// replacements the apply door takes back, sealed waivers, notes by date, the phone's copy, and the
// overview (14 services from CDMX today, five seat kinds, marks, the live member scope).
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

import { memberToken } from "@/app/mcp/monthProposals/memberTokens";
import { appliedId, openWaive } from "@/app/appAuth/availabilitySeal";
import { dateRunParts } from "@/app/components/admin/adminRowCopy";
import { AVAILABILITY_TOKEN_ROOT, overviewWindow, projectAvailability, seatsOf } from "../appAvailability";
import { NONE_COPY_PHONE } from "../availabilityCopy";
import { appAvailabilityRoleQuery, appAvailabilityRolesQuery } from "../serviceReadQueries";
import {
  ALL_ROSTER, BLOCKED_PANEL, BREAK_M, BREAK_S, ID, KEY, OUTSIDER_ROWS, PANEL, R1, R2, R3, READ_AT, ROLES, TODAY, WORSHIP_ROSTER,
} from "./__fixtures__/availabilityWorld";

const tok = (id: string) => memberToken(KEY, AVAILABILITY_TOKEN_ROOT, id);
const worship = () => projectAvailability({ panel: PANEL, roster: WORSHIP_ROSTER, outsiders: OUTSIDER_ROWS, roles: ROLES, key: KEY, todayIso: TODAY, readAt: READ_AT });
const superAdmin = () => projectAvailability({ panel: PANEL, roster: ALL_ROSTER, outsiders: [], roles: ROLES, key: KEY, todayIso: TODAY, readAt: READ_AT });

describe("conflicts", () => {
  it("names people by token and echoes each option's exact replacements", () => {
    const { answer } = worship();
    const [anel] = answer.open;
    expect(anel.key).toEqual({ roleId: R1, date: "2026-12-12", person: tok(ID.anel) });
    expect(anel).toMatchObject({ roleRev: "role-rev-1", recordRev: "rec-rev-1", serviceKind: "saturday_role", published: true, service: "Sábado 12 dic", note: "Viaje" });
    expect(anel.options[0].replacements).toEqual([{ rowId: "lead", to: tok(ID.beto) }, { rowId: "bgv", to: tok(ID.caro) }]);
    expect(anel.options[0].seats).toEqual([
      { rowId: "lead", seat: "Lead", to: tok(ID.beto), movedFrom: "BGV" },
      { rowId: "bgv", seat: "BGV", to: tok(ID.caro) },
    ]);
    expect(anel.options[1].replacements).toEqual([{ rowId: "lead", to: tok(ID.dani) }]);
    expect(answer.people[tok(ID.anel)]).toEqual({ name: "Anel", photo: "https://cdn.sanity.io/images/p/d/anel.jpg?w=144&h=144&fit=crop&fm=jpg" });
    expect(answer.people[tok(ID.caro)]).toEqual({ name: "Caro", photo: "https://lh3.googleusercontent.com/caro" });
    expect(answer.counts).toEqual({ toResolve: 2, kept: 1 });
    expect(answer.readAt).toBe(READ_AT);
    expect(answer.blocked).toBeNull();
    expect(answer.blockedMessage).toBeUndefined();
  });

  it("a person outside the roster is named from the by-id read, with their note", () => {
    const { answer } = worship();
    const left = answer.open[1];
    expect(left.key.person).toBe(tok(ID.left));
    expect(left.note).toBe("Campamento");
    expect(answer.people[tok(ID.left)]).toEqual({ name: "Leo Ido", photo: null });
  });

  it("seals each fallback's break keys with the role and its revision, and shows only the lines", () => {
    const { answer } = worship();
    const left = answer.open[1];
    expect(left.none).toEqual({ reason: "no_candidate", message: NONE_COPY_PHONE.no_candidate, seats: [{ rowId: "coro", seat: "Coro" }] });
    expect(left.fallbacks).toHaveLength(1);
    const [f] = left.fallbacks!;
    expect(f.replacements).toEqual([{ rowId: "coro", to: tok(ID.caro) }]);
    expect(f.breaks).toEqual([{ line: "Caro cantaría dos veces el mismo fin." }, { line: "Caro pasa su tope del mes." }]);
    expect(openWaive(KEY, f.waive)).toEqual({ roleId: R1, rev: "role-rev-1", person: tok(ID.left), keys: [BREAK_S, BREAK_M] });
  });

  it("A11: drops an option naming someone the apply door could not reverse, and counts it", () => {
    expect(worship().dropped).toEqual({ outsiders: 1, oversize: 0 });
    // For a super-admin Kim is in the roster: the option stays.
    const sa = superAdmin();
    expect(sa.dropped.outsiders).toBe(0);
    expect(sa.answer.open[1].fallbacks).toHaveLength(2);
  });

  it("drops a fallback whose seal would exceed 12 KB", () => {
    const huge = structuredClone(PANEL);
    huge.open[1].fallbacks![0].breaks = Array.from({ length: 32 }, (_, i) => ({ key: `i:${"x".repeat(400)}|${i}`, line: `línea ${i}` }));
    const out = projectAvailability({ panel: huge, roster: WORSHIP_ROSTER, outsiders: OUTSIDER_ROWS, roles: ROLES, key: KEY, todayIso: TODAY, readAt: READ_AT });
    expect(out.dropped.oversize).toBe(1);
    expect(out.answer.open[1].fallbacks).toBeUndefined();
  });

  it("kept and applied rows: the record revision, the note; names only and an opaque id", () => {
    const { answer } = worship();
    expect(answer.kept).toEqual([
      { key: { roleId: R2, date: "2026-12-13", person: tok(ID.dani) }, recordRev: "rec-rev-2", serviceKind: "sunday_role", published: false, service: "Domingo 13 dic", note: "Boda" },
    ]);
    expect(answer.applied).toEqual([{
      id: appliedId(KEY, "availabilityConflict.rec-applied-XID"),
      service: "Domingo 6 dic",
      date: "2026-12-06",
      seats: [{ seat: "Bass", fromName: "Caro", toName: null }, { seat: "Lead", fromName: "Anel", toName: "Beto Ruiz" }],
    }]);
    expect(answer.applied[0].id).toMatch(/^[A-Za-z0-9_-]{16}$/);
  });

  it("blocked: the web's sentence, empty lists, and no mark reads as kept", () => {
    const { answer } = projectAvailability({ panel: BLOCKED_PANEL, roster: WORSHIP_ROSTER, outsiders: [], roles: ROLES, key: KEY, todayIso: TODAY, readAt: READ_AT });
    expect(answer.blocked).toBe("incoherent");
    expect(answer.blockedMessage).toBe("Algún mes tiene servicios duplicados o incompletos; revísalo en Servicios.");
    expect(answer.open).toEqual([]);
    expect(answer.kept).toEqual([]);
    expect(answer.counts).toEqual({ toResolve: 0, kept: 0 });
    expect(answer.overview.services.flatMap((s) => s.marked).every((m) => m.kept === false)).toBe(true);
    // The bare conflicts the phone shows when blocked: marked AND assigned.
    expect(answer.overview.services[0].marked).toEqual([{ person: tok(ID.anel), note: "Viaje", assigned: true, kept: false }]);
  });
});

describe("overview", () => {
  it("the next services from CDMX today, sorted, at most 14", () => {
    expect(overviewWindow(ROLES, TODAY).map((r) => r._id)).toEqual([R1, R2, R3]);
    const many = Array.from({ length: 20 }, (_, i) => ({ _id: `r-${i}`, _type: "sunday_role" as const, date: `2027-01-${String(20 - i).padStart(2, "0")}`, published: true }));
    const w = overviewWindow(many, TODAY);
    expect(w).toHaveLength(14);
    expect(w[0].date).toBe("2027-01-01");
  });

  it("five seat kinds with the panel's labels and a category", () => {
    expect(seatsOf(ROLES[0])).toEqual([
      { id: ID.anel, label: "Lead", category: "voz" },
      { id: ID.beto, label: "BGV", category: "voz" },
      { id: ID.left, label: "Coro", category: "voz" },
      { id: ID.caro, label: "Bass", category: "instrumento" },
      { id: ID.dani, label: "Audio", category: "foh" },
    ]);
  });

  it("services: assigned (roster only), marked with notes, kept, editable, labels", () => {
    const { answer } = worship();
    const [s1, s2, s3] = answer.overview.services;
    expect(s1).toMatchObject({ roleId: R1, date: "2026-12-12", kind: "saturday_role", service: "Sábado 12 dic", published: true, editable: true });
    expect(s1.assigned).toEqual([
      { person: tok(ID.anel), seats: [{ label: "Lead", category: "voz" }] },
      { person: tok(ID.beto), seats: [{ label: "BGV", category: "voz" }] },
      { person: tok(ID.caro), seats: [{ label: "Bass", category: "instrumento" }] },
      { person: tok(ID.dani), seats: [{ label: "Audio", category: "foh" }] },
    ]);
    // Leo is seated but outside a worship admin's roster: no row here, as on that admin's web matrix.
    expect(s1.marked).toEqual([{ person: tok(ID.anel), note: "Viaje", assigned: true, kept: false }]);
    expect(s2).toMatchObject({ published: false });
    expect(s2.marked).toEqual([{ person: tok(ID.dani), note: "Boda", assigned: true, kept: true }]);
    expect(s3.service).toBe("Sábado 19 dic · Noche de alabanza · 19:00");
    expect(s3.marked).toEqual([{ person: tok(ID.beto), note: null, assigned: false, kept: false }]);
  });

  it("A1: unassignedUnmarked counts active worship members, whatever the scope", () => {
    const expected = { [R1]: 0, [R2]: 1, [R3]: 2 };
    expect(worship().answer.overview.unassignedUnmarked).toEqual(expected);
    expect(superAdmin().answer.overview.unassignedUnmarked).toEqual(expected);
  });

  it("people: assigned in the window or marked ahead, by name, every upcoming day with its run", () => {
    const { answer } = worship();
    expect(answer.overview.people.map((p) => answer.people[p.person].name)).toEqual(["Anel", "Beto Ruiz", "Caro", "Dani Luna"]);
    const anel = answer.overview.people[0];
    expect(anel.marked).toEqual([{ date: "2026-12-12", note: "Viaje" }, { date: "2026-12-26", note: null }]);
    expect(anel.run).toEqual(dateRunParts(["2026-12-12", "2026-12-26"], 2026));
  });

  it("member scope by the live role: a super-admin sees every ministry's members", () => {
    const { answer } = superAdmin();
    expect(answer.overview.people.map((p) => answer.people[p.person].name)).toEqual(["Anel", "Beto Ruiz", "Caro", "Dani Luna", "Kim Joven", "Leo Ido"]);
    expect(answer.overview.services[0].assigned.map((a) => a.person)).toContain(tok(ID.left));
    expect(answer.overview.services[0].marked.map((m) => m.person)).toEqual([tok(ID.anel), tok(ID.left)]);
  });

  it("every token any field carries has a person entry", () => {
    for (const out of [worship(), superAdmin()]) {
      const json = JSON.stringify(out.answer);
      const tokens = new Set([...json.matchAll(/"(?:person|to)":"([A-Za-z0-9_-]{22})"/g)].map((m) => m[1]));
      expect(tokens.size).toBeGreaterThan(0);
      for (const t of tokens) expect(out.answer.people[t]).toBeDefined();
    }
  });
});

describe("queries", () => {
  it("the overview query names the five seat paths, a date floor and 14 rows", () => {
    const { query, params } = appAvailabilityRolesQuery(TODAY);
    for (const path of ["Lead[]._ref", "BGVs[]._ref", "Chorus[]._ref", "instruments[]{ instrument, \"person\": person._ref }", "foh_team[]{ role, \"person\": person._ref }"]) {
      expect(query).toContain(path);
    }
    expect(query).toContain("coalesce(week, date) >= $today");
    expect(query).toContain("[0...14]");
    expect(params).toEqual({ today: TODAY });
  });

  it("the role query reads the seated ids through assignedSeatsByRoleQuery's five paths", () => {
    const { query, params } = appAvailabilityRoleQuery(R1);
    for (const path of ["Lead[]._ref", "BGVs[]._ref", "Chorus[]._ref", "instruments[].person._ref", "foh_team[].person._ref"]) expect(query).toContain(path);
    expect(params).toEqual({ roleId: R1 });
  });
});
