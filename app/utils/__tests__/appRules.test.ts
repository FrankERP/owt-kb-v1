// A-M4 (spec 2026-12-08-native-rules-design.md D4): the rules view the iPhone draws and edits — names and
// opaque person keys, never an id; every sentence ruleCopy's; the server's own verdicts on who an op can name.
import { describe, expect, it } from "vitest";

import type { PersonRestriction, SolverConfig } from "@/app/components/admin/plannerModel";
import { EXCLUSION_PATTERN_ORDER, restrictionChips } from "@/app/components/admin/ruleCopy";
import { LOCKED_PATTERN, PATTERN_WIRE, personKey, personWho, rulesView, wirePatternOf } from "../appRules";
import { wirePatternCode, type RuleRosterMember } from "../ruleEdits";

const KEY = new TextEncoder().encode("k".repeat(48));
type Row = RuleRosterMember & { photoUrl?: string };
const m = (id: string, member_name: string, memberType: string[], extra: Partial<Row> = {}): Row => ({ _id: id, member_name, memberType, ...extra });

const ROSTER: Row[] = [
  m("m-mkz", "Marco Kuri", ["voz", "sunday_lead"], { alias: "Mkz", photoUrl: "https://cdn.sanity.io/images/p/d/mkz.jpg" }),
  m("m-gaby", "Gabriela Soto", ["voz", "support"], { alias: "Gaby" }),
  m("m-liu", "Liu Chen", ["voz", "support"]),
  m("m-drum", "Diego Bat", ["instrumento"]),
  m("m-vale", "Valeria Ruiz", ["voz", "support"], { alias: "Vale" }),
  m("m-vale2", "Vale", ["voz", "support"]),
];

const card = (person: string, over: Partial<PersonRestriction> = {}): PersonRestriction => ({
  id: `r-${person}`,
  person,
  excludedPatterns: [],
  fairness: "none",
  fairnessSlack: 1,
  weekExclusions: [],
  caps: [],
  ...over,
});
const config = (over: Partial<SolverConfig> = {}): SolverConfig => ({
  sundayLeads: ["m-mkz"],
  saturdayLeads: [],
  support: ["m-gaby"],
  restrictions: [],
  conflicts: [],
  presence: [],
  ...over,
});
const view = (c: SolverConfig, back: Map<string, string> = new Map(), existing: string[] = []) =>
  rulesView({ config: c, roster: ROSTER, back, existing, key: KEY });

describe("patterns", () => {
  it("maps each of the eleven codes back to its words, and nothing else", () => {
    expect([...PATTERN_WIRE.keys()].sort()).toEqual([...EXCLUSION_PATTERN_ORDER].sort());
    for (const [code, wire] of PATTERN_WIRE) expect(wirePatternCode(wire)).toBe(code);
    expect(wirePatternOf("Lead.*")).toEqual({ day: "ambos", seat: "líder" });
    expect(wirePatternOf("Sat.Choir")).toBeNull();
  });

  it("ships the vocabulary in the pill grid's order, with labels and codes", () => {
    const v = view(config()).vocabulary;
    expect(v.patterns.map((p) => p.code)).toEqual([...EXCLUSION_PATTERN_ORDER]);
    expect(v.patterns[0]).toMatchObject({ code: "Sat.*", day: "sábado", seat: "todo" });
    expect(v.limits.map((l) => l.limit)).toEqual(["como máximo", "al menos", "exactamente"]);
  });
});

describe("person keys", () => {
  it("follow the member: alias, full name and an id-mode label give one key", () => {
    const byAlias = personWho("Gaby", new Map(), ROSTER);
    expect(byAlias).toBe("id:m-gaby");
    expect(personWho("Gabriela Soto", new Map(), ROSTER)).toBe(byAlias);
    expect(personWho("persona que ya no está en Alabanza (2)", new Map([["persona que ya no está en alabanza (2)", "m-gone"]]), ROSTER)).toBe("id:m-gone");
  });

  it("fold an orphan as cardsOf does (trim + lower case, accents kept)", () => {
    expect(personWho("  José ", new Map(), ROSTER)).toBe("text:josé");
    expect(personWho("José", new Map(), ROSTER)).not.toBe(personWho("Jose", new Map(), ROSTER));
  });

  it("are opaque: never the id", () => {
    const k = personKey(KEY, "id:m-gaby");
    expect(k).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(k).not.toContain("m-gaby");
  });
});

describe("the view", () => {
  it("draws a card with the server's chips, its clauses in words and its key", () => {
    const c = card("Gaby", {
      excludedPatterns: ["Sat.*"],
      weekExclusions: [{ id: "w1", week: 3, pattern: "*.*" }],
      caps: [
        { id: "c1", pattern: "Sun.Lead", op: ">=", value: 1, relative: false, relOffset: 2 },
        { id: "c2", pattern: "Sun.*", op: "<=", value: 2, relative: true, relOffset: 1 },
      ],
      fairness: "exempt",
      sundayCadence: "alternate",
    });
    const v = view(config({ restrictions: [c] }));
    const out = v.cards[0]!;
    expect(out.chips).toEqual(restrictionChips(c));
    expect(out.clauses).toEqual({
      never: [{ day: "sábado", seat: "todo" }],
      weeks: [{ week: 3, pattern: { day: "ambos", seat: "todo" } }],
      counts: [
        { pattern: { day: "domingo", seat: "líder" }, limit: "al menos", value: 1 },
        { pattern: { day: "domingo", seat: "todo" }, limit: "como máximo", minus: 1 },
      ],
      cadence: true,
      exempt: true,
      slack: null,
    });
    expect(out).toMatchObject({ person: "Gaby", canAdd: true, locked: null, keyless: false, member: { name: "Gaby" } });
    expect(out.pkey).toBe(v.voices.find((x) => x.name === "Gaby")!.pkey);
  });

  it("keys a card stored by full name to the same voice its alias shows", () => {
    const v = view(config({ restrictions: [card("Gabriela Soto")] }));
    expect(v.cards[0]!.pkey).toBe(v.voices.find((x) => x.name === "Gaby")!.pkey);
    expect(v.voices.find((x) => x.name === "Gaby")!.card).toBe(true);
  });

  it("shows a «Holgura» as slack and an orphan without a face, unable to take adds", () => {
    const v = view(config({ restrictions: [card("Gaby", { fairness: "slack", fairnessSlack: 2 }), card("Nadie Más", { excludedPatterns: ["Sun.*"] })] }));
    expect(v.cards[0]!.clauses.slack).toBe(2);
    expect(v.cards[1]).toMatchObject({ member: null, canAdd: false });
    expect(v.cards[1]!.whyNot).toBeTruthy();
  });

  it("locks two cards of one person, a pattern outside the eleven, and the counts of a duplicate", () => {
    const v = view(
      config({
        restrictions: [
          card("Gaby"),
          card("Gabriela Soto", { id: "r-2" }),
          card("Mkz", { excludedPatterns: ["Sat.Choir"] }),
          card("Liu Chen", {
            caps: [
              { id: "a", pattern: "Sun.*", op: "<=", value: 2, relative: false, relOffset: 2 },
              { id: "b", pattern: "Sun.*", op: "<=", value: 3, relative: false, relOffset: 2 },
            ],
          }),
        ],
      }),
    );
    expect(v.cards[0]!.locked).toMatch(/^Dos reglas nombran a Gaby/);
    expect(v.cards[1]!.locked).toMatch(/^Dos reglas nombran a/);
    expect(v.cards[2]).toMatchObject({ locked: LOCKED_PATTERN, keyless: true });
    expect(v.cards[3]).toMatchObject({ locked: null, keyless: true });
    expect(v.cards[3]!.countsLocked).toBeTruthy();
  });

  it("keeps a week outside 1–5 off the clauses and makes the card keyless", () => {
    const v = view(
      config({
        restrictions: [
          card("Gaby", {
            weekExclusions: [
              { id: "w1", week: 7, pattern: "*.*" },
              { id: "w2", week: 2, pattern: "*.*" },
            ],
          }),
        ],
      }),
    );
    expect(v.cards[0]!.clauses.weeks).toEqual([{ week: 2, pattern: { day: "ambos", seat: "todo" } }]);
    expect(v.cards[0]!.keyless).toBe(true);
  });

  it("lists pools with faces, Tipo fit, a toggle verdict and the ids the roster lacks as a count", () => {
    const v = view(config({ support: ["m-gaby", "m-mkz", "m-gone"] }));
    const support = v.lists.find((l) => l.list === "soporte")!;
    expect(support.outside).toBe(1);
    expect(support.members.map((x) => [x.name, x.fits])).toEqual([
      ["Gaby", true],
      ["Mkz", false],
    ]);
    expect(support.candidates.map((x) => x.name)).toEqual(["Gaby", "Liu Chen", "Vale", "Vale"]);
    const shared = support.candidates.filter((x) => x.name === "Vale");
    expect(shared.map((x) => x.toggle === true)).toEqual(expect.arrayContaining([true, false]));
    expect(v.lists.find((l) => l.list === "líder domingo")!.members[0]!.photo).toContain("mkz.jpg");
    expect(v.warnings).toContainEqual({ kind: "tipo", text: "Mkz está en Soporte sin el Tipo que pide esa lista.", target: "list:soporte" });
  });

  it("offers as voices only worship members who sing, with the server's add verdict", () => {
    const v = view(config());
    expect(v.voices.map((x) => x.name)).not.toContain("Diego Bat");
    expect(v.voices.find((x) => x.name === "Gaby")).toMatchObject({ addable: true, send: "Gaby", card: false });
    expect(v.voices.filter((x) => x.name === "Vale").some((x) => !x.addable)).toBe(true);
  });

  it("draws pairs and groups with their sentence parts, keys and wire pattern", () => {
    const v = view(
      config({
        conflicts: [{ id: "c1", personA: "Gaby", personB: "Mkz", pattern: "*.Lead" }],
        presence: [{ id: "p1", persons: ["Gaby", "Liu Chen"], pattern: "Sun.BGV" }],
      }),
    );
    expect(v.pairs[0]).toMatchObject({ pattern: { day: "ambos", seat: "líder" }, locked: null, a: { send: "Gaby", name: "Gaby" } });
    expect(v.pairs[0]!.a.pkey).toBe(v.voices.find((x) => x.name === "Gaby")!.pkey);
    expect(v.groups[0]).toMatchObject({ pattern: { day: "domingo", seat: "BGV" } });
    expect(v.groups[0]!.sentence.length).toBeGreaterThan(0);
  });

  it("warns about «Mes por medio» outside Líder Domingo and carries the existing problems", () => {
    const v = view(config({ restrictions: [card("Liu Chen", { sundayCadence: "alternate" })] }), new Map(), ["Auto no puede correr: algo."]);
    expect(v.warnings.map((w) => w.kind)).toEqual(["cadenceOutside", "existing"]);
    expect(v.warnings[0]!.target).toBe("card:r-Liu Chen");
  });

  it("never puts a member id on the wire", () => {
    const v = view(
      config({
        support: ["m-gaby", "m-gone"],
        restrictions: [card("Gaby"), card("persona que ya no está en Alabanza")],
        conflicts: [{ id: "c1", personA: "Gaby", personB: "Mkz", pattern: "*.Lead" }],
      }),
      new Map([["persona que ya no está en alabanza", "m-gone"]]),
    );
    expect(JSON.stringify(v)).not.toMatch(/m-(gaby|mkz|liu|drum|vale|gone)/);
  });
});
