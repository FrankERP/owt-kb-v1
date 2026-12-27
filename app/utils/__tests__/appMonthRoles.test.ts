// «Roles del mes» (2026-12-26): what the admin's month sheet reads.
import { evaluate, parse } from "groq-js";
import { describe, expect, it } from "vitest";
import { buildAppMonthRoles } from "../appMonthRoles";
import { monthRolesQuery } from "../serviceReadQueries";

const reader = { viewerId: "m-luis", today: "2099-01-01" };
const plain = (name: string) => ({ name, mine: false, away: false });

describe("buildAppMonthRoles", () => {
  it("keeps every voice in stored order and the band in the planner's order", () => {
    const [service] = buildAppMonthRoles([
      {
        _id: "r1", _type: "sunday_role", date: "2099-01-04", published: false,
        leads: [{ _id: "m-luis", name: "Luis" }, { _id: "m-anel", name: "Anel", days: ["2099-01-04"] }],
        bgvs: [{ name: "Eva" }, null, { name: " " }],
        chorus: null,
        band: [{ seat: "AG", name: "Omar" }, { seat: "Sax", name: "Inés" }, { seat: "drums", name: "Ramón" }, { seat: "Bass", name: null }],
        booth: [{ seat: "Console", name: "Noé" }],
      },
    ], reader);
    expect(service).toEqual({
      id: "r1", kind: "sunday", date: "2099-01-04", time: null, title: "Domingo", published: false,
      leads: ["Luis", "Anel"], bgvs: ["Eva"], chorus: [],
      voices: {
        lead: [{ name: "Luis", mine: true, away: false }, { name: "Anel", mine: false, away: true }],
        bgv: [plain("Eva")],
        coro: [],
      },
      band: [{ seat: "Drums", ...plain("Ramón") }, { seat: "AG", ...plain("Omar") }, { seat: "Sax", ...plain("Inés") }],
      booth: [{ seat: "Console", ...plain("Noé") }],
    });
    expect(JSON.stringify(service)).not.toContain("m-");
  });

  it("orders a month by day, then Saturday, Sunday and the specials by time", () => {
    const row = (_id: string, _type: string, date: string, time?: string) => ({ _id, _type, date, time, service_name: _id });
    expect(
      buildAppMonthRoles([
        row("tarde", "special_role", "2099-01-03", "20:00"),
        row("domingo", "sunday_role", "2099-01-04"),
        row("temprano", "special_role", "2099-01-03", "09:00"),
        row("sabado", "saturday_role", "2099-01-03"),
      ], reader).map((s) => s.id),
    ).toEqual(["sabado", "temprano", "tarde", "domingo"]);
  });

  it("a service with no `published` is published, and a row it cannot place is left out", () => {
    const services = buildAppMonthRoles([
      { _id: "r1", _type: "saturday_role", date: "2099-01-03" },
      { _id: "r2", _type: "saturday_role", date: null },
      { _type: "sunday_role", date: "2099-01-04" },
    ], reader);
    expect(services.map((s) => [s.id, s.published])).toEqual([["r1", true]]);
    expect(buildAppMonthRoles(null, reader)).toEqual([]);
  });

  it("a marked day already past is not said", () => {
    const [service] = buildAppMonthRoles(
      [{ _id: "r1", _type: "sunday_role", date: "2099-01-04", leads: [{ _id: "m-anel", name: "Anel", days: ["2099-01-04"] }] }],
      { viewerId: null, today: "2099-01-05" },
    );
    expect(service.voices.lead).toEqual([plain("Anel")]);
  });

  it("the query reads the month whether published or not, and the rows answer names and marks, never an id", async () => {
    const { query, params } = monthRolesQuery("2099-01-01", "2099-01-31");
    expect(params).toEqual({ from: "2099-01-01", to: "2099-01-31" });
    const ref = (id: string) => ({ _type: "reference", _ref: id });
    const member = (id: string, alias: string, unavailableDates?: string[]) => [
      { _id: id, _type: "teamMembers" },
      { _id: `memberPrivate.${id}`, _type: "memberPrivate", member_name: `${alias} X`, alias, unavailableDates },
    ];
    const dataset = [
      ...member("m-luis", "Luis"),
      ...member("m-eva", "Eva", ["2099-01-04"]),
      {
        _id: "r1", _type: "sunday_role", week: "2099-01-04", published: false,
        Lead: [ref("m-luis"), ref("m-gone")], BGVs: [ref("m-eva")],
        instruments: [{ instrument: "bass", person: ref("m-eva") }, { instrument: "Keys" }],
        foh_team: [{ role: "Console", person: ref("m-luis") }],
      },
      { _id: "r2", _type: "saturday_role", week: "2099-01-10" },
      { _id: "r3", _type: "sunday_role", week: "2099-02-01" },
    ];
    const rows = await (await evaluate(parse(query, { params }), { dataset, params })).get();
    const services = buildAppMonthRoles(rows, reader);
    expect(services.map((s) => [s.id, s.published])).toEqual([["r1", false], ["r2", true]]);
    expect(services[0]).toMatchObject({
      leads: ["Luis"],
      voices: { lead: [{ name: "Luis", mine: true, away: false }], bgv: [{ name: "Eva", mine: false, away: true }], coro: [] },
      band: [{ seat: "Bass", name: "Eva", mine: false, away: true }],
      booth: [{ seat: "Console", name: "Luis", mine: true, away: false }],
    });
    expect(JSON.stringify(services)).not.toMatch(/m-luis|m-eva|days/);
  });
});
