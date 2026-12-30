// The month's balance for the people who play (ADR-0112): the total first, then the Saturdays and
// Sundays, with the months before only breaking ties, and nothing a rule, an absence or a person
// decided ever traded away.
import { describe, expect, it } from "vitest";

import { countsForFairnessDefault } from "@/app/utils/countsForFairness";
import type { RankMember, RankedCandidate } from "../candidateRanking";
import { balanceMonth, gridTurns, monthScore } from "../instrumentBalance";
import { fillInstruments, orderForFill } from "../instrumentFill";
import { buildRows, createColumnId, type GridCell, type GridColumn, type InstrumentRule, type SavedRole, type SolverConfig } from "../plannerModel";
import { weekendDatesOfMonth } from "../v3Horizon";

const col = (date: string, type: GridColumn["type"]): GridColumn =>
  ({ columnId: createColumnId(type, date), date, type, countsForFairness: countsForFairnessDefault(type) });
const byDate = (a: GridColumn, b: GridColumn) => a.date.localeCompare(b.date);
/** A month's Sundays, and the Saturdays named (all of them by default). */
const monthOf = (month: string, saturdays = weekendDatesOfMonth(month).saturdays): GridColumn[] =>
  [...weekendDatesOfMonth(month).sundays.map((d) => col(d, "sunday_role")), ...saturdays.map((d) => col(d, "saturday_role"))].sort(byDate);

const ROWS = buildRows();
const KEYS = "instrumento:Keys";
const DRUMS = "instrumento:Drums";
const EG = "instrumento:EG";
const p = (id: string, instruments: string[], extra: Partial<RankMember> = {}): RankMember =>
  ({ _id: id, member_name: id, memberType: ["instrumento"], instruments, ...extra });
const ANA = p("ana", ["Keys"]);
const BRUNO = p("bruno", ["Keys"]);
const CARLA = p("carla", ["Keys"]);

const played = (date: string, type: SavedRole["_type"], ...ids: string[]): SavedRole =>
  ({ _type: type, date, leads: [], bgvs: [], chorus: [], foh: [], instruments: ids.map((_id) => ({ person: { _id } })) });
const cell = (columnId: string, rowId: string, ids: string[], origin: GridCell["origin"] = "manual"): GridCell =>
  ({ columnId, rowId, occupants: ids.map((memberId) => ({ memberId })), origin });
const config = (...instrumentRules: InstrumentRule[]): SolverConfig =>
  ({ sundayLeads: [], saturdayLeads: [], support: [], restrictions: [], conflicts: [], presence: [], instrumentRules });

const fill = (columns: GridColumn[], members: RankMember[], over: Partial<Parameters<typeof fillInstruments>[0]> = {}) =>
  fillInstruments({ columns, rows: ROWS, cells: [], members, savedWindow: [], ...over });
/** `[total, Saturdays, Sundays]` of a person on the given columns. */
const tally = (cells: GridCell[], columns: GridColumn[], id: string) => {
  const mine = gridTurns(cells, columns).filter((t) => t.memberId === id);
  return [mine.length, mine.filter((t) => t.type === "saturday_role").length, mine.filter((t) => t.type === "sunday_role").length];
};
const seated = (cells: GridCell[], column: GridColumn, rowId: string) =>
  cells.find((c) => c.columnId === column.columnId && c.rowId === rowId)?.occupants.map((o) => o.memberId) ?? [];
const gap = (values: number[]) => Math.max(...values) - Math.min(...values);

// March 2027: four Saturdays and four Sundays. January 2027: five Sundays.
const MARCH = monthOf("2027-03");

describe("the month is fair by day, not only in total", () => {
  it("two people on one instrument get two Saturdays and two Sundays each", () => {
    // Before: strict turns over Saturday, Sunday, Saturday… left one with every Saturday.
    const out = fill(MARCH, [p("dani", ["Drums"]), p("elsa", ["Drums"])]);
    expect(tally(out.cells, MARCH, "dani")).toEqual([4, 2, 2]);
    expect(tally(out.cells, MARCH, "elsa")).toEqual([4, 2, 2]);
  });

  it("and neither plays both days of one weekend", () => {
    const out = fill(MARCH, [p("dani", ["Drums"]), p("elsa", ["Drums"])]);
    for (let i = 0; i < MARCH.length; i += 2) {
      expect(seated(out.cells, MARCH[i], DRUMS)).not.toEqual(seated(out.cells, MARCH[i + 1], DRUMS));
    }
  });

  it("a month with only two Saturdays gives them to two people", () => {
    const january = monthOf("2027-01", ["2027-01-16", "2027-01-23"]);
    const out = fill(january, [ANA, BRUNO, CARLA]);
    const all = ["ana", "bruno", "carla"].map((id) => tally(out.cells, january, id));
    for (const k of [0, 1, 2]) expect(gap(all.map((t) => t[k]))).toBeLessThanOrEqual(1);
  });

  it("the total still comes first: an absence is made up for on whatever day is left", () => {
    const sundays = MARCH.filter((c) => c.type === "sunday_role").map((c) => c.date);
    const out = fill(MARCH, [p("dani", ["Drums"], { unavailableDates: sundays }), p("elsa", ["Drums"])]);
    expect(tally(out.cells, MARCH, "dani")).toEqual([4, 4, 0]);
    expect(tally(out.cells, MARCH, "elsa")).toEqual([4, 0, 4]);
  });

  it("two planned months are each fair on their own", () => {
    const april = monthOf("2027-04");
    const out = fill([...MARCH, ...april], [ANA, BRUNO, CARLA]);
    for (const month of [MARCH, april]) {
      const all = ["ana", "bruno", "carla"].map((id) => tally(out.cells, month, id));
      for (const k of [0, 1, 2]) expect(gap(all.map((t) => t[k]))).toBeLessThanOrEqual(1);
    }
  });

  it("someone who plays two instruments is balanced as one person and never holds both at once", () => {
    const people = [p("xime", ["Keys", "Drums"]), p("yago", ["Drums"]), p("zoe", ["Keys"]), p("wendy", ["Keys"])];
    const out = fill(MARCH, people);
    for (const c of MARCH) expect(seated(out.cells, c, KEYS)).not.toEqual(seated(out.cells, c, DRUMS));
    expect(gap(people.map((m) => tally(out.cells, MARCH, m._id)[0]))).toBeLessThanOrEqual(1);
  });
});

describe("the months before break ties and nothing else", () => {
  it("the odd Saturday does not go to whoever has just had them all", () => {
    const history = ["2027-01-16", "2027-01-23", "2027-02-06", "2027-02-20"].map((d) => played(d, "saturday_role", "ana"))
      .concat(["2027-01-10", "2027-01-17", "2027-02-07", "2027-02-14"].map((d) => played(d, "sunday_role", "bruno")))
      .concat(["2027-01-24", "2027-01-31", "2027-02-21", "2027-02-28"].map((d) => played(d, "sunday_role", "carla")));
    const out = fill(MARCH, [ANA, BRUNO, CARLA], { history });
    expect(tally(out.cells, MARCH, "ana")[1]).toBe(1);
    // Without them, the names decide, and Ana is the one with two.
    expect(tally(fill(MARCH, [ANA, BRUNO, CARLA]).cells, MARCH, "ana")[1]).toBe(2);
  });

  it("the odd seat goes to whoever has played less", () => {
    const history = [played("2027-02-07", "sunday_role", "ana"), played("2027-02-14", "sunday_role", "bruno"), played("2027-02-21", "sunday_role", "ana")];
    const totals = (h: SavedRole[]) => ["ana", "bruno", "carla"].map((id) => tally(fill(MARCH, [ANA, BRUNO, CARLA], { history: h }).cells, MARCH, id)[0]);
    expect(totals(history)).toEqual([2, 3, 3]);
  });

  it("someone new is not given every service to catch up", () => {
    const history = Array.from({ length: 4 }, (_, i) => played(`2027-02-${String(7 * (i + 1)).padStart(2, "0")}`, "sunday_role", "ana", "bruno"));
    const out = fill(MARCH, [ANA, BRUNO, CARLA], { history });
    expect(tally(out.cells, MARCH, "carla")[0]).toBe(3);
  });

  it("a service already saved in the same month is a turn of that month", () => {
    const [first, ...rest] = MARCH;
    const out = fill(rest, [ANA, BRUNO], { history: [played(first.date, "saturday_role", "ana")] });
    expect(tally(out.cells, rest, "ana")).toEqual([3, 1, 2]);
    expect(tally(out.cells, rest, "bruno")).toEqual([4, 2, 2]);
  });

  it("a saved copy of a service on the grid is not counted twice", () => {
    const stale = MARCH.map((c) => played(c.date, c.type, "ana"));
    expect(fill(MARCH, [ANA, BRUNO], { history: stale })).toEqual(fill(MARCH, [ANA, BRUNO]));
  });

  it("a saved special is a turn only when it counts for fairness", () => {
    const camp = (countsForFairness?: boolean): SavedRole[] =>
      ["2027-03-15", "2027-03-16", "2027-03-17", "2027-03-18"].map((d, i) =>
        ({ ...played(d, "special_role", "ana"), service_name: `Campamento ${i}`, countsForFairness }));
    const mine = (history: SavedRole[]) => tally(fill(MARCH, [ANA, BRUNO, CARLA], { history }).cells, MARCH, "ana")[0];
    expect(mine(camp())).toBe(mine([]));
    expect(mine(camp(false))).toBe(mine([]));
    expect(mine(camp(true))).toBe(0);
  });

  it("the last Saturday looks at the Sunday after it, in the next month", () => {
    // 31 July 2027 is a Saturday; its Sunday is already saved with Carla.
    const july = monthOf("2027-07");
    const out = fill(july, [ANA, BRUNO, CARLA], { history: [played("2027-08-01", "sunday_role", "carla")] });
    expect(seated(out.cells, july[july.length - 1], KEYS)).not.toEqual(["carla"]);
    expect(seated(fill(july, [ANA, BRUNO, CARLA]).cells, july[july.length - 1], KEYS)).toEqual(["carla"]);
  });

  it("more than three months back no longer counts", () => {
    const old = ["2026-10-04", "2026-11-01", "2026-11-29"].map((d) => played(d, "sunday_role", "ana"));
    expect(fill(MARCH, [ANA, BRUNO, CARLA], { history: old })).toEqual(fill(MARCH, [ANA, BRUNO, CARLA]));
  });
});

describe("what a trade may never touch", () => {
  it("a seat a person filled", () => {
    const mine = MARCH.filter((c) => c.type === "saturday_role").slice(0, 3).map((c) => cell(c.columnId, KEYS, ["ana"]));
    const out = fill(MARCH, [ANA, BRUNO], { cells: mine });
    for (const c of mine) expect(out.cells).toContain(c);
    expect(tally(out.cells, MARCH, "ana")).toEqual([4, 3, 1]);
  });

  it("whoever a person put in a shared seat, beside the one Auto added", () => {
    const two = config({ id: "in-1", instrument: "Keys", day: "Sat", seats: 2, first: [], never: [] });
    const saturday = MARCH[0];
    const out = fill(MARCH, [ANA, BRUNO, CARLA], { config: two, cells: [cell(saturday.columnId, KEYS, ["ana"])] });
    expect(seated(out.cells, saturday, KEYS)[0]).toBe("ana");
    expect(new Set(seated(out.cells, saturday, KEYS)).size).toBe(2);
  });

  it("a rule: who never plays that day, and who goes first (ADR-0103)", () => {
    const players = [p("fer", ["EG"]), p("gil", ["EG"]), p("hana", ["EG"])];
    const rules = config(
      { id: "in-1", instrument: "EG", day: "Sat", seats: 2, first: ["fer", "gil"], never: [] },
      { id: "in-2", instrument: "EG", day: "Sun", seats: 1, first: [], never: ["gil"] },
    );
    const out = fill(MARCH, players, { config: rules });
    for (const c of MARCH) {
      const who = seated(out.cells, c, EG);
      if (c.type === "saturday_role") expect([...who].sort()).toEqual(["fer", "gil"]);
      else expect(who).not.toContain("gil");
    }
    expect(tally(out.cells, MARCH, "hana")).toEqual([4, 0, 4]);
  });

  it("whoever is first on an instrument, once a trade frees them (ADR-0103)", () => {
    const sundays = MARCH.filter((c) => c.type === "sunday_role");
    const people = [p("ana", ["Keys", "Drums"]), p("bruno", ["Keys"], { unavailableDates: [sundays[1].date] }), p("carla", ["Drums"])];
    const rules = config(
      { id: "in-1", instrument: "Keys", day: "Sun", seats: 1, first: ["ana", "bruno"], never: [] },
      { id: "in-2", instrument: "Drums", day: "Sun", seats: 1, first: ["ana"], never: [] },
    );
    const out = fill(sundays, people, { config: rules });
    for (const c of sundays) {
      const plays = [seated(out.cells, c, KEYS)[0], seated(out.cells, c, DRUMS)[0]];
      // Ana is free every Sunday: either she has the drums, or she is on the keys.
      expect(plays).toContain("ana");
    }
  });

  it("a seat somebody could take: a trade that frees them does not leave it empty", () => {
    const sundays = MARCH.filter((c) => c.type === "sunday_role");
    const people = [
      p("ana", ["Keys", "Drums"]),
      p("bruno", ["Keys"], { unavailableDates: [sundays[1].date] }),
      p("carla", ["Drums"], { unavailableDates: [sundays[0].date] }),
    ];
    const out = fill(sundays, people);
    expect(out.unfilled.filter((u) => u.columnId === sundays[0].columnId)).toEqual([]);
    expect([seated(out.cells, sundays[0], KEYS), seated(out.cells, sundays[0], DRUMS)]).toEqual([["bruno"], ["ana"]]);
  });

  it("an absence or a voice on the same service, whatever the month looks like", () => {
    // A fixed sequence, so a failure names a case that can be run again.
    let seed = 7;
    const chance = (odds: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) < odds;
    for (let k = 0; k < 60; k++) {
      const columns = MARCH.filter((c) => c.type === "sunday_role" || chance(0.6));
      const members = ["ana", "bruno", "carla", "dani"].slice(0, 2 + (k % 3)).map((id) =>
        p(id, chance(0.3) ? ["Keys", "Drums"] : ["Keys"], {
          memberType: ["instrumento", "voz"], unavailableDates: columns.filter(() => chance(0.25)).map((c) => c.date),
        }));
      const voices = columns.map((c) => cell(c.columnId, "coro", members.filter(() => chance(0.15)).map((m) => m._id), "auto"));
      const out = fill(columns, members, { cells: voices });
      // Every seat reported empty is empty, once, and nobody free could take it.
      const open = out.unfilled.map((u) => `${u.columnId}|${u.rowId}`);
      expect(new Set(open).size).toBe(open.length);
      for (const c of columns) for (const row of [KEYS, DRUMS]) {
        const declared = members.filter((m) => m.instruments!.includes(row.slice("instrumento:".length)));
        const isOpen = declared.length > 0 && seated(out.cells, c, row).length === 0;
        expect(open.includes(`${c.columnId}|${row}`)).toBe(isOpen);
        if (!isOpen) continue;
        const busy = [KEYS, DRUMS, "coro"].flatMap((x) => seated(out.cells, c, x));
        expect(declared.filter((m) => !m.unavailableDates!.includes(c.date) && !busy.includes(m._id))).toEqual([]);
      }
      for (const c of columns) {
        const sings = seated(out.cells, c, "coro");
        const plays = [...seated(out.cells, c, KEYS), ...seated(out.cells, c, DRUMS)];
        expect(new Set(plays).size).toBe(plays.length);
        for (const id of plays) {
          expect(sings).not.toContain(id);
          expect(members.find((m) => m._id === id)!.unavailableDates).not.toContain(c.date);
        }
        expect(seated(out.cells, c, "coro")).toEqual(voices.find((v) => v.columnId === c.columnId)!.occupants.map((o) => o.memberId));
      }
      // Pressing Auto again on its own result changes nothing.
      const again = fill(columns, members, { cells: out.cells });
      for (const c of columns) for (const row of [KEYS, DRUMS]) expect(seated(again.cells, c, row)).toEqual(seated(out.cells, c, row));
    }
  });
});

describe("the marks and the one-seat order", () => {
  const turnOn = (column: GridColumn, memberId: string) => ({ memberId, date: column.date, type: column.type });

  it("exchanges two people when giving away one seat would break the total", () => {
    // Ana holds every Saturday and Bruno every Sunday: no single seat can move without 5 and 3.
    const seats = MARCH.map((column) => ({ column, rowId: KEYS, memberId: column.type === "saturday_role" ? "ana" : "bruno" }));
    const out = balanceMonth({
      month: "2027-03", seats, fixed: [], playersOf: () => ["ana", "bruno"], passesOverFirst: () => false, canTake: () => true,
    });
    const turns = out.map((s) => turnOn(s.column, s.memberId));
    expect(monthScore(turns, "2027-03").slice(0, 3)).toEqual([32, 0, 16]);
  });

  it("keeps the marks right while it trades", () => {
    const seats = MARCH.map((column, i) => ({ column, rowId: KEYS, memberId: ["ana", "bruno", "carla"][(i * i) % 3] }));
    const asked: number[][] = [];
    const month = "2027-03";
    const out = balanceMonth({
      month, seats, fixed: [], playersOf: () => ["ana", "bruno", "carla"], passesOverFirst: () => false,
      canTake: (next) => (asked.push(monthScore(next.map((s) => turnOn(s.column, s.memberId)), month)), true),
    });
    const start = monthScore(seats.map((s) => turnOn(s.column, s.memberId)), month);
    const end = monthScore(out.map((s) => turnOn(s.column, s.memberId)), month);
    const lower = (a: number[], b: number[]) => { const i = a.findIndex((x, k) => x !== b[k]); return i >= 0 && a[i] < b[i]; };
    // Only plans better than the one in hand are ever put to the gate, counted from scratch here.
    for (const marks of asked) expect(lower(marks, start)).toBe(true);
    expect(asked).toContainEqual(end);
  });

  it("scores total, weekend doubles, days, then the months before, then turns in a row", () => {
    const turn = (memberId: string, date: string, type: SavedRole["_type"]) => ({ memberId, date, type });
    const turns = [
      turn("ana", "2027-02-27", "saturday_role"),
      turn("ana", "2027-03-06", "saturday_role"), turn("ana", "2027-03-07", "sunday_role"),
      turn("bruno", "2027-03-14", "sunday_role"),
    ];
    expect(monthScore(turns, "2027-03")).toEqual([4 + 1, 1, 1 + 1 + 1, 9 + 1, 4 + 1 + 1, 2]);
  });

  it("orders one seat by the month, then by the day, then by who did not just play", () => {
    const pool = ["ana", "bruno", "carla"].map((id) => ({ id, name: id }) as RankedCandidate);
    const count = (o: Record<string, number>) => new Map(Object.entries(o));
    const ids = (list: RankedCandidate[]) => list.map((c) => c.id);
    expect(ids(orderForFill(pool, count({ ana: 2, bruno: 1, carla: 1 }), new Set(), count({ bruno: 1 })))).toEqual(["carla", "bruno", "ana"]);
    expect(ids(orderForFill(pool, count({}), new Set(["ana"])))).toEqual(["bruno", "carla", "ana"]);
  });
});
