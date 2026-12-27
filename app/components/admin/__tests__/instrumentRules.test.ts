// Instrument rules by weekend day (ADR-0103): what the filler does with them, the hard block a
// `never` is for everyone who seats people, the marker of a second empty seat, and the words.
import { describe, expect, it } from "vitest";

import { countsForFairnessDefault } from "@/app/utils/countsForFairness";
import { rankCandidates, type RankMember } from "../candidateRanking";
import { fillInstruments, renderableUnfilled } from "../instrumentFill";
import { instrumentRuleFor, instrumentRuleWarnings, instrumentSeatsFor } from "../instrumentRules";
import { buildRows, createColumnId, type GridCell, type GridColumn, type InstrumentRule, type SolverConfig } from "../plannerModel";
import { ruleFindings, ruleViolationsForColumn, unresolvedRuleNames } from "../ruleEnforcement";
import { instrumentSentence, sentenceText } from "../ruleCopy";
import { instrumentSeatDef } from "../seatModel";

const col = (date: string, type: GridColumn["type"]): GridColumn =>
  ({ columnId: createColumnId(type, date), date, type, countsForFairness: countsForFairnessDefault(type) });
// March 2026: four weekends.
const SATS = ["2026-03-07", "2026-03-14", "2026-03-21", "2026-03-28"].map((d) => col(d, "saturday_role"));
const SUNS = ["2026-03-08", "2026-03-15", "2026-03-22", "2026-03-29"].map((d) => col(d, "sunday_role"));
const COLS = [...SATS, ...SUNS];
const ROWS = buildRows();
const EG = "instrumento:EG";
const BASS = "instrumento:Bass";
const AG = "instrumento:AG";

const p = (id: string, name: string, instruments: string[], extra: Partial<RankMember> = {}): RankMember =>
  ({ _id: id, member_name: name, memberType: ["instrumento"], instruments, ...extra });
const rule = (over: Partial<InstrumentRule>): InstrumentRule =>
  ({ id: "in-1", instrument: "EG", day: "Sat", seats: 1, first: [], never: [], ...over });
const config = (...instrumentRules: InstrumentRule[]): SolverConfig =>
  ({ sundayLeads: [], saturdayLeads: [], support: [], restrictions: [], conflicts: [], presence: [], instrumentRules });
const cell = (columnId: string, rowId: string, ids: string[], origin: GridCell["origin"] = "manual"): GridCell =>
  ({ columnId, rowId, occupants: ids.map((memberId) => ({ memberId })), origin });
const run = (members: RankMember[], c?: SolverConfig, cells: GridCell[] = [], columns = COLS) =>
  fillInstruments({ columns, rows: ROWS, cells, members, savedWindow: [], config: c });
const seated = (cells: GridCell[], columnId: string, rowId: string) =>
  cells.find((x) => x.columnId === columnId && x.rowId === rowId)?.occupants.map((o) => o.memberId) ?? [];
const on = (cells: GridCell[], columns: GridColumn[], rowId: string) => columns.map((c) => seated(cells, c.columnId, rowId));
const openSeats = (unfilled: { columnId: string; rowId: string }[], columnId: string, rowId: string) =>
  unfilled.filter((u) => u.columnId === columnId && u.rowId === rowId).length;

const ANA = p("a", "Ana", ["EG", "AG"]);
const BRUNO = p("b", "Bruno", ["EG"]);
const CARLA = p("c", "Carla", ["EG"]);
const DIEGO = p("d", "Diego", ["Bass"]);
const ELSA = p("e", "Elsa", ["Bass"]);

describe("fillInstruments — two people, and who goes first", () => {
  const twoFirst = config(rule({ seats: 2, first: ["Ana", "Bruno"] }));

  it("seats both every Saturday, whatever they already hold, and one person on Sundays", () => {
    const out = run([ANA, BRUNO, CARLA], twoFirst);
    for (const ids of on(out.cells, SATS, EG)) expect([...ids].sort()).toEqual(["a", "b"]);
    for (const ids of on(out.cells, SUNS, EG)) expect(ids).toHaveLength(1);
    expect(out.unfilled.filter((u) => u.rowId === EG)).toEqual([]);
  });

  it("their Saturdays count: the Sundays go to the person with fewer", () => {
    const out = run([ANA, BRUNO, CARLA], twoFirst);
    expect(on(out.cells, SUNS, EG).slice(0, 2)).toEqual([["c"], ["c"]]);
  });

  it("lists them in the rule's order every week, whoever the balance seats first", () => {
    // Bruno never plays on Sundays, so from the second week on he has fewer seats than Ana.
    const sundays = rule({ id: "in-2", day: "Sun", never: ["Bruno"] });
    const of = (first: string[]) => on(run([ANA, BRUNO], config(rule({ seats: 2, first }), sundays)).cells, SATS, EG);
    expect(of(["Ana", "Bruno"])).toEqual(SATS.map(() => ["a", "b"]));
    expect(of(["Bruno", "Ana"])).toEqual(SATS.map(() => ["b", "a"]));
  });

  it("keeps the order of a cell a person started", () => {
    const out = run([ANA, BRUNO], twoFirst, [cell(SATS[0].columnId, EG, ["b"])]);
    expect(seated(out.cells, SATS[0].columnId, EG)).toEqual(["b", "a"]);
  });

  it("someone first on EG is not taken by the thinner AG row a moment before", () => {
    // Ana is the only AG player, so AG has the thinnest pool and used to be filled first.
    const out = run([ANA, BRUNO], twoFirst);
    expect([...seated(out.cells, SATS[0].columnId, EG)].sort()).toEqual(["a", "b"]);
    expect(seated(out.cells, SATS[0].columnId, AG)).toEqual([]);
    expect(openSeats(out.unfilled, SATS[0].columnId, AG)).toBe(1);
  });

  it("when one of them cannot, someone else takes the seat", () => {
    const out = run([ANA, { ...BRUNO, unavailableDates: [SATS[1].date] }, CARLA], twoFirst);
    expect([...seated(out.cells, SATS[1].columnId, EG)].sort()).toEqual(["a", "c"]);
  });

  it("when nobody else plays it, the seat stays empty and is reported once", () => {
    const out = run([ANA, { ...BRUNO, unavailableDates: [SATS[1].date] }], twoFirst);
    expect(seated(out.cells, SATS[1].columnId, EG)).toEqual(["a"]);
    expect(openSeats(out.unfilled, SATS[1].columnId, EG)).toBe(1);
  });

  it("with nobody at all, both seats are reported", () => {
    const away = { unavailableDates: [SATS[0].date] };
    const out = run([{ ...ANA, ...away }, { ...BRUNO, ...away }], twoFirst);
    expect(openSeats(out.unfilled, SATS[0].columnId, EG)).toBe(2);
  });

  it("two people first for ONE seat take turns", () => {
    const out = run([p("x", "Xime", ["EG"]), p("y", "Yago", ["EG"]), CARLA], config(rule({ first: ["Xime", "Yago"] })), [], SATS);
    expect(on(out.cells, SATS, EG)).toEqual([["x"], ["y"], ["x"], ["y"]]);
  });

  it("running it again on its own result changes nothing", () => {
    const once = run([ANA, BRUNO, CARLA, DIEGO], twoFirst);
    const twice = run([ANA, BRUNO, CARLA, DIEGO], twoFirst, once.cells);
    expect(on(twice.cells, COLS, EG)).toEqual(on(once.cells, COLS, EG));
    expect(twice.unfilled).toEqual(once.unfilled);
  });

  it("completes a seat a person started, and the next Auto keeps that person", () => {
    const start = [cell(SATS[0].columnId, EG, ["c"])];
    const once = run([ANA, BRUNO, CARLA], twoFirst, start);
    expect(seated(once.cells, SATS[0].columnId, EG)[0]).toBe("c");
    expect(seated(once.cells, SATS[0].columnId, EG)).toHaveLength(2);
    const twice = run([ANA, BRUNO, CARLA], twoFirst, once.cells);
    expect(seated(twice.cells, SATS[0].columnId, EG)).toContain("c");
  });

  it("no rule, an empty list and another day's rule all fill exactly as before", () => {
    const people = [ANA, BRUNO, CARLA, DIEGO, ELSA];
    const plain = run(people);
    expect(run(people, config())).toEqual(plain);
    expect(on(run(people, twoFirst, [], SUNS).cells, SUNS, EG)).toEqual(on(run(people, undefined, [], SUNS).cells, SUNS, EG));
  });

  it("a special never answers to a rule", () => {
    const special = col("2026-03-11", "special_role");
    const out = fillInstruments({ columns: [special], fillColumns: [special], rows: ROWS, cells: [], members: [ANA, BRUNO, CARLA], savedWindow: [], config: twoFirst });
    expect(seated(out.cells, special.columnId, EG)).toHaveLength(1);
  });
});

describe("an instrument bar («nunca»)", () => {
  const noBass = config(rule({ instrument: "Bass", never: ["Diego"] }));

  it("keeps the person off that instrument that day only", () => {
    const out = run([DIEGO, ELSA], noBass);
    expect(on(out.cells, SATS, BASS)).toEqual([["e"], ["e"], ["e"], ["e"]]);
    expect(on(out.cells, SUNS, BASS).flat()).toContain("d");
  });

  it("leaves the seat empty and reported when the barred person is the only player", () => {
    const out = run([DIEGO], noBass);
    for (const c of SATS) {
      expect(seated(out.cells, c.columnId, BASS)).toEqual([]);
      expect(openSeats(out.unfilled, c.columnId, BASS)).toBe(1);
    }
    expect(on(out.cells, SUNS, BASS)).toEqual([["d"], ["d"], ["d"], ["d"]]);
  });

  it("is a rule block for a manual pick too, by alias, and only on that seat and day", () => {
    const members = [{ ...DIEGO, alias: "Didi" }];
    const ask = (column: GridColumn, instrument: string) =>
      rankCandidates({
        seat: instrumentSeatDef(instrument), date: column.date, members, windowRoles: [], assigned: [], column,
        config: config(rule({ instrument: "Bass", never: ["Didi"] })),
      })[0].ruleBlockedReason;
    expect(ask(SATS[0], "Bass")).toBe("Regla: no toca Bass en sábado");
    expect(ask(SUNS[0], "Bass")).toBeNull();
    expect(ask(SATS[0], "EG")).toBeNull();
    expect(ask(col("2026-03-11", "special_role"), "Bass")).toBeNull();
  });

  it("flags someone already seated there, with an identity that names no one", () => {
    const assigned = [{ seatId: BASS, category: "instrumento" as const, memberId: "d" }];
    const findings = ruleFindings({ column: SATS[0], assigned, members: [DIEGO], config: noBass });
    expect(findings).toEqual([
      { kind: "instrument", ruleId: "instrument[0].never[0]", rowId: BASS, members: ["d"], sentence: "Regla: no toca Bass en sábado" },
    ]);
    const seen = ruleViolationsForColumn({ column: SATS[0], rows: ROWS, assigned, members: [DIEGO], config: noBass });
    expect([...seen.values()]).toEqual([{ reason: "Regla: no toca Bass en sábado", overridden: false }]);
  });

  it("reports a name that names nobody", () => {
    expect(unresolvedRuleNames(config(rule({ first: ["Nadie"], never: ["Diego"] })), [DIEGO])).toEqual(["Nadie"]);
  });
});

describe("the rule of a row", () => {
  it("answers a legacy spelling of the instrument, and nothing for a voice row", () => {
    const c = config(rule({ seats: 2 }));
    expect(instrumentRuleFor(c, SATS[0], "instrumento:eg")?.index).toBe(0);
    expect(instrumentSeatsFor(c, SATS[0], EG)).toBe(2);
    expect(instrumentSeatsFor(c, SUNS[0], EG)).toBe(1);
    expect(instrumentSeatsFor(c, SATS[0], "lead")).toBe(1);
    expect(instrumentSeatsFor(undefined, SATS[0], EG)).toBe(1);
  });
});

describe("renderableUnfilled with more than one seat", () => {
  const open = { columnId: SATS[0].columnId, rowId: EG };
  it("keeps showing the seat that is still missing", () => {
    expect(renderableUnfilled([open], [cell(open.columnId, EG, ["a"])], () => 2)).toEqual([open]);
    expect(renderableUnfilled([open, open], [cell(open.columnId, EG, ["a"])], () => 2)).toEqual([open]);
    expect(renderableUnfilled([open, open], [], () => 2)).toEqual([open, open]);
    expect(renderableUnfilled([open], [cell(open.columnId, EG, ["a", "b"])], () => 2)).toEqual([]);
  });
});

describe("words", () => {
  it("one line per rule, saying only what it changes", () => {
    const say = (r: Partial<InstrumentRule>) => sentenceText(instrumentSentence(rule(r)));
    expect(say({ seats: 2, first: ["Ana", "Bruno"] })).toBe("EG en sábado · 2 personas · primero Ana y Bruno");
    expect(say({ instrument: "Bass", never: ["Diego"] })).toBe("Bass en sábado · nunca Diego");
    expect(say({ instrument: "Keys", day: "Sun", first: ["Ana", "Iris"], never: ["Elsa", "Gus"] })).toBe("Keys en domingo · primero Ana e Iris · nunca Elsa o Gus");
    expect(say({})).toBe("EG en sábado · 1 persona");
  });

  it("warns about what the people cannot give, and says nothing when they can", () => {
    const people = [ANA, BRUNO, DIEGO];
    expect(instrumentRuleWarnings(rule({ seats: 2, first: ["Ana", "Bruno"] }), people)).toEqual([]);
    expect(instrumentRuleWarnings(rule({ first: ["Diego"] }), people)).toEqual([
      "Diego no tiene EG en sus instrumentos (Personas): Auto no puede ponerle ahí.",
    ]);
    expect(instrumentRuleWarnings(rule({ seats: 3 }), people)).toEqual([
      "Pide 3 personas y solo 2 personas lo tocan ese día: Auto dejará lugares vacíos y los marcará.",
    ]);
    expect(instrumentRuleWarnings(rule({ instrument: "Bass", never: ["Diego"] }), people)).toEqual([
      "Con esta regla, nadie más lo toca ese día: Auto dejará el lugar vacío y lo marcará.",
    ]);
  });
});
