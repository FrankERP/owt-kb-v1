// ADR-0092 (C1 §4.2): the consented migration of rule people from names to member ids, and its
// `--to-names` rollback, over fixtures and a fake client. Fictitious people only (public repository).
import { describe, expect, it, vi } from "vitest";

import { parseRekeyArgs, planRekey, runRekey, type RekeyDeps } from "../lib/rekeySolverRulePeople";
import { solverConfigFields, type RulePeopleRosterMember } from "@/app/utils/solverConfigWriteRequest";
import type { SolverConfig } from "@/app/components/admin/plannerModel";

const ID = { anel: "An4Ru1zQ8mL2pT6vW0yX3b", bruno: "0b7c6d5e-4f3a-4b2c-9d1e-8f7a6b5c4d3e", kim: "Ki9Mk1Ds2Ff3Gg4Hh5Jj6K", twin: "Tw1Nn2Ii3Nn4Tt5Ww6Ii7N" };
const ROSTER: RulePeopleRosterMember[] = [
  { _id: ID.anel, member_name: "Anel Ruiz", alias: "Anel", ministries: ["worship"] },
  { _id: ID.bruno, member_name: "Bruno Dueñas", alias: "Bruno" },
  { _id: ID.kim, member_name: "Kim Kids", alias: "Kim", ministries: ["kids"] },
];

const cap = (id: string) => ({ id, pattern: "Sun.Lead", op: "==" as const, value: 1, relative: false, relOffset: 0 });
function config(r: string[], c: Array<[string, string]> = [], p: string[][] = []): SolverConfig {
  return {
    sundayLeads: [ID.anel],
    saturdayLeads: [],
    support: [],
    restrictions: r.map((person, i) => ({ id: `r${i}`, person, excludedPatterns: ["Sat.*"], fairness: "none", fairnessSlack: 1, weekExclusions: [], caps: [] })),
    conflicts: c.map(([a, b], i) => ({ id: `c${i}`, personA: a, personB: b, pattern: "*.*" })),
    presence: p.map((persons, i) => ({ id: `p${i}`, persons, pattern: "Sun.BGV" })),
  };
}
const doc = (c: SolverConfig, ids = false): Record<string, unknown> => ({ _id: "solverConfig", _type: "solverConfig", _rev: "rev-1", ...solverConfigFields(c), ...(ids ? { personTokens: "id" } : {}) });
const NAMES = doc(config(["Anel", "bruno dueñas"], [["Anel", "Bruno"]], [["Anel", "Bruno"]]));
const noIds = (lines: string[]) => expect(lines.join("\n")).not.toMatch(new RegExp(Object.values(ID).join("|")));

describe("planRekey — names → ids", () => {
  it("a clean conversion: names only in the output, the four checks pass, a fingerprint", () => {
    const plan = planRekey(NAMES, ROSTER, "id");
    expect(plan.kind).toBe("ready");
    expect(plan.lines).toContain("«Anel» → Anel Ruiz (Anel)");
    expect(plan.lines).toContain("«bruno dueñas» → Bruno Dueñas (Bruno)");
    expect(plan.lines).toContain("Se leerá distinto: «bruno dueñas» → «Bruno» (misma persona).");
    expect(plan.lines.some((l) => /^fingerprint: [0-9a-f]{64}$/.test(l))).toBe(true);
    noIds(plan.lines);
  });

  it("an id document has nothing to convert", () => {
    expect(planRekey(doc(config([ID.anel]), true), ROSTER, "id").kind).toBe("nothing");
  });

  it("a text that names nobody, or two people, blocks the migration", () => {
    const plan = planRekey(doc(config(["Anel", "Nadie"])), ROSTER, "id");
    expect(plan.kind).toBe("refused");
    expect(plan.lines).toContain("UNRESOLVED: «Nadie»");
    const twin = [...ROSTER, { _id: ID.twin, member_name: "Anel Ruiz", alias: "Anel", ministries: ["worship"] }];
    expect(planRekey(NAMES, twin, "id").lines).toContain("AMBIGUOUS: «Anel» (coincide con 2 personas)");
  });

  it("a change outside the person fields (a value the reader would coerce) is refused by check 1", () => {
    const coerced = { ...NAMES, restrictions: [{ ...(NAMES.restrictions as Array<Record<string, unknown>>)[0], fairness: "mystery" }] };
    const plan = planRekey(coerced, ROSTER, "id");
    expect(plan.kind).toBe("refused");
    expect(plan.lines.some((l) => l.startsWith("CHECK FAILED 1"))).toBe(true);
  });

  it("two spellings of one member that would collapse are refused (an exact overlap, a shorter presence list)", () => {
    const c = config(["Anel", "anel ruiz"]);
    c.restrictions[0].caps = [cap("k0")];
    c.restrictions[1].caps = [cap("k1")];
    expect(planRekey(doc(c), ROSTER, "id")).toMatchObject({ kind: "refused" });
    const plan = planRekey(doc(config(["Anel"], [], [["Anel", "Anel Ruiz", "Bruno"]])), ROSTER, "id");
    expect(plan.kind).toBe("refused");
    expect(plan.lines.some((l) => l.startsWith("CHECK FAILED 4"))).toBe(true);
  });

  it("flags a label someone outside Alabanza also answers to", () => {
    const roster = [...ROSTER, { _id: "kids-anel", member_name: "Anel", ministries: ["kids"] }];
    expect(planRekey(NAMES, roster, "id").lines).toContain("Ojo: «Anel» también es el nombre de alguien fuera de Alabanza.");
  });
});

describe("planRekey — ids → names (--to-names)", () => {
  it("writes every id as its label: a gone, an outside-Alabanza and a repeated person never come back as an id", () => {
    const twin = { _id: ID.twin, member_name: "Bruno Dueñas", alias: "Bruno", ministries: ["worship"] };
    const ids = doc(config([ID.anel, "Gone00000000000000000001"], [[ID.bruno, ID.kim]], [[ID.anel, ID.twin]]), true);
    const plan = planRekey(ids, [...ROSTER, twin], "names");
    expect(plan.kind).toBe("ready");
    expect(plan.lines).toEqual(expect.arrayContaining([
      "«Anel»",
      "«persona que ya no está en Alabanza»",
      "«Bruno (persona repetida)»",
      "«Kim (fuera de Alabanza)»",
      "«Bruno (persona repetida) (2)»",
    ]));
    noIds(plan.lines);
  });

  it("a names document has nothing to convert back", () => {
    expect(planRekey(NAMES, ROSTER, "names").kind).toBe("nothing");
  });
});

function fakeDeps(stored: Record<string, unknown> | ((q: string) => Promise<unknown>), roster = ROSTER) {
  const out: string[] = [];
  const err: string[] = [];
  const sets: Array<Record<string, unknown>> = [];
  const unsets: unknown[] = [];
  const backups: string[] = [];
  const patched: string[] = [];
  const revs: string[] = [];
  const chain = {
    ifRevisionId: (r: string) => (revs.push(r), chain),
    set: (v: Record<string, unknown>) => (sets.push(v), chain),
    unset: (v: unknown) => (unsets.push(v), chain),
    commit: vi.fn(async () => ({})),
  };
  const deps: RekeyDeps = {
    client: {
      fetch: vi.fn(async (q: string) => (q.includes("teamMembers") ? roster : typeof stored === "function" ? stored(q) : stored)),
      patch: (id: string) => (patched.push(id), chain),
    } as never,
    target: "proj · test",
    now: () => new Date("2026-11-24T18:00:00.000Z"),
    backup: (name, text) => (backups.push(text), `/tmp/${name}`),
    out: (l) => out.push(l),
    err: (l) => err.push(l),
  };
  return { deps, out, err, sets, unsets, backups, patched, revs };
}

describe("runRekey", () => {
  it("the dry run writes nothing; --apply with its fingerprint snapshots, then writes ids and the marker", async () => {
    const dry = fakeDeps(NAMES);
    expect(await runRekey([], dry.deps)).toBe(0);
    expect(dry.sets).toEqual([]);
    const fp = dry.out.find((l) => l.startsWith("fingerprint: "))!.slice(13);

    const run = fakeDeps(NAMES);
    expect(await runRekey(["--apply", "--fingerprint", fp], run.deps)).toBe(0);
    expect(run.backups).toHaveLength(1);
    expect(JSON.parse(run.backups[0])).toEqual(NAMES);
    expect(run.sets[0].personTokens).toBe("id");
    expect((run.sets[0].restrictions as Array<{ person: string }>).map((r) => r.person)).toEqual([ID.anel, ID.bruno]);
    expect(run.unsets).toEqual([]);
    noIds([...run.out, ...run.err]);

    // The re-run: nothing to convert.
    const written = { ...NAMES, ...run.sets[0] };
    const again = fakeDeps(written);
    expect(await runRekey([], again.deps)).toBe(0);
    expect(again.out).toContain("Las reglas ya guardan a las personas por id: 0 por convertir.");
  });

  // ADR-0095: the rules may live under `solverConfig.rules` or the legacy id; the pick runs as real GROQ here.
  it("reads the dotted document when both exist, and writes to the id it read, under its revision", async () => {
    const { parse, evaluate } = await import("groq-js");
    const lakeOf = (docs: Array<Record<string, unknown>>) => async (q: string) =>
      (await evaluate(parse(q), { dataset: structuredClone(docs) })).get();
    const cases: Array<[Array<Record<string, unknown>>, string, string]> = [
      [[{ ...NAMES, _id: "solverConfig", _rev: "rev-l" }], "solverConfig", "rev-l"],
      [[{ ...NAMES, _id: "solverConfig.rules", _rev: "rev-d" }], "solverConfig.rules", "rev-d"],
      [[{ ...NAMES, _id: "solverConfig", _rev: "rev-l" }, { ...NAMES, _id: "solverConfig.rules", _rev: "rev-d" }], "solverConfig.rules", "rev-d"],
    ];
    for (const [docs, id, rev] of cases) {
      const dry = fakeDeps(lakeOf(docs));
      expect(await runRekey([], dry.deps)).toBe(0);
      const fp = dry.out.find((l) => l.startsWith("fingerprint: "))!.slice(13);
      const run = fakeDeps(lakeOf(docs));
      expect(await runRekey(["--apply", "--fingerprint", fp], run.deps)).toBe(0);
      expect(run.patched).toEqual([id]);
      expect(run.revs).toEqual([rev]);
    }
  });

  it("refuses an apply whose fingerprint does not match, writing nothing", async () => {
    const run = fakeDeps(NAMES);
    expect(await runRekey(["--apply", "--fingerprint", "0".repeat(64)], run.deps)).toBe(1);
    expect(run.sets).toEqual([]);
    expect(run.backups).toEqual([]);
  });

  it("--to-names --apply writes names and unsets the marker", async () => {
    const ids = doc(config([ID.anel]), true);
    const dry = fakeDeps(ids);
    await runRekey(["--to-names"], dry.deps);
    const fp = dry.out.find((l) => l.startsWith("fingerprint: "))!.slice(13);
    const run = fakeDeps(ids);
    expect(await runRekey(["--to-names", "--apply", "--fingerprint", fp], run.deps)).toBe(0);
    expect((run.sets[0].restrictions as Array<{ person: string }>)[0].person).toBe("Anel");
    expect(run.sets[0].personTokens).toBeUndefined();
    expect(run.unsets).toEqual([["personTokens"]]);
  });

  it("parses its arguments strictly", () => {
    expect(parseRekeyArgs([])).toEqual({ direction: "id", apply: false, fingerprint: null });
    expect(parseRekeyArgs(["--apply"])).toBeNull();
    expect(parseRekeyArgs(["--fingerprint", "a".repeat(64)])).toBeNull();
    expect(parseRekeyArgs(["--apply", "--fingerprint", "xyz"])).toBeNull();
    expect(parseRekeyArgs(["--to-names", "--apply", "--fingerprint", "a".repeat(64)])).toEqual({ direction: "names", apply: true, fingerprint: "a".repeat(64) });
    expect(parseRekeyArgs(["--force"])).toBeNull();
  });
});
