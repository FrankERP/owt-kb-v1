// «Roles del mes» (2026-12-26): what the admin's month sheet reads.
import { describe, expect, it } from "vitest";
import { buildAppMonthRoles } from "../appMonthRoles";
import { monthRolesQuery } from "../serviceReadQueries";

describe("buildAppMonthRoles", () => {
  it("keeps every voice in stored order and the band in the planner's order", () => {
    const [service] = buildAppMonthRoles([
      {
        _id: "r1", _type: "sunday_role", date: "2099-01-04", published: false,
        leads: [{ name: "Luis" }, { name: "Anel" }],
        bgvs: [{ name: "Eva" }, null, { name: " " }],
        chorus: null,
        band: [{ seat: "AG", name: "Omar" }, { seat: "Sax", name: "Inés" }, { seat: "drums", name: "Ramón" }, { seat: "Bass", name: null }],
        booth: [{ seat: "Console", name: "Noé" }],
      },
    ]);
    expect(service).toEqual({
      id: "r1", kind: "sunday", date: "2099-01-04", time: null, title: "Domingo", published: false,
      leads: ["Luis", "Anel"], bgvs: ["Eva"], chorus: [],
      band: [{ seat: "Drums", name: "Ramón" }, { seat: "AG", name: "Omar" }, { seat: "Sax", name: "Inés" }],
      booth: [{ seat: "Console", name: "Noé" }],
    });
  });

  it("orders a month by day, then Saturday, Sunday and the specials by time", () => {
    const row = (_id: string, _type: string, date: string, time?: string) => ({ _id, _type, date, time, service_name: _id });
    expect(
      buildAppMonthRoles([
        row("tarde", "special_role", "2099-01-03", "20:00"),
        row("domingo", "sunday_role", "2099-01-04"),
        row("temprano", "special_role", "2099-01-03", "09:00"),
        row("sabado", "saturday_role", "2099-01-03"),
      ]).map((s) => s.id),
    ).toEqual(["sabado", "temprano", "tarde", "domingo"]);
  });

  it("a service with no `published` is published, and a row it cannot place is left out", () => {
    const services = buildAppMonthRoles([
      { _id: "r1", _type: "saturday_role", date: "2099-01-03" },
      { _id: "r2", _type: "saturday_role", date: null },
      { _type: "sunday_role", date: "2099-01-04" },
    ]);
    expect(services.map((s) => [s.id, s.published])).toEqual([["r1", true]]);
    expect(buildAppMonthRoles(null)).toEqual([]);
  });

  it("the query reads the month whether published or not, and projects no member id", () => {
    const { query, params } = monthRolesQuery("2099-01-01", "2099-01-31");
    expect(params).toEqual({ from: "2099-01-01", to: "2099-01-31" });
    expect(query).toContain('"published": coalesce(published, true)');
    expect(query).not.toMatch(/_ref|->\s*_id/);
  });
});
