// A-M4 (spec 2026-12-08-native-rules-design.md, Tests): the contract fixture
// `native/contract/rules-bodies.json` the XCTest decodes.
//
// The fixture pins the phone's op derivation (D6c) from both sides. `draft` is a per-clause intent map
// over `view` (a real `rulesView` of the world below); `checkBody.edits` is what the phone must derive
// from it, WRITTEN BY HAND here in D6c's order (removals, one pool op per list, additions; inside a kind,
// sorted by key) — the XCTest derives the same list from `draft` and `view` and compares. This side
// proves the hand-written list is a body the door takes (`CHECK_RULE_EDITS_INPUT`) and one the server
// applies (`applyRuleEdits` on the world, whose lines become the golden's `lines`). The sample answers
// are the doors' own translations of that real result.
//
// Regenerate after a deliberate change with
// `UPDATE_RULES_CONTRACT=1 npx vitest run app/utils/__tests__/appRulesContract.test.ts`.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

import type { PersonRestriction, SolverConfig } from "@/app/components/admin/plannerModel";
import { CHECK_RULE_EDITS_INPUT, SAVE_RULE_EDITS_INPUT, cleanRuleEdits } from "@/app/mcp/tools/rules";
import { changedCheckBody, personKey, refusalAnswer, rulesView, saveBody, unchangedCheckBody } from "../appRules";
import { applyRuleEdits, type RuleEdit, type RuleRosterMember } from "../ruleEdits";

const KEY = new TextEncoder().encode("contract-key-".repeat(4));
type Row = RuleRosterMember & { photoUrl?: string };
const m = (id: string, member_name: string, memberType: string[], extra: Partial<Row> = {}): Row => ({ _id: id, member_name, memberType, ...extra });

const ROSTER: Row[] = [
  m("m-mau", "Marco Kuri", ["voz", "sunday_lead"], { alias: "Mau", photoUrl: "https://cdn.sanity.io/images/p/d/mau.jpg" }),
  m("m-gali", "Galatea Soto", ["voz", "support"], { alias: "Gali" }),
  m("m-lia", "Lia Chen", ["voz", "support"]),
  m("m-iker", "Iker Ruiz", ["voz", "saturday_lead"]),
  m("m-anel", "Anel Paz", ["voz", "support"]),
  m("m-drum", "Diego Bat", ["instrumento"], { instruments: ["Drums"] }),
];

const card = (id: string, person: string, over: Partial<PersonRestriction> = {}): PersonRestriction => ({
  id,
  person,
  excludedPatterns: [],
  fairness: "none",
  fairnessSlack: 1,
  weekExclusions: [],
  caps: [],
  ...over,
});

const BASE: SolverConfig = {
  sundayLeads: ["m-mau"],
  saturdayLeads: [],
  support: ["m-gali", "m-lia"],
  restrictions: [
    card("r-gali", "Gali", {
      excludedPatterns: ["Sat.*"],
      weekExclusions: [{ id: "w-1", week: 3, pattern: "*.*" }],
      caps: [
        { id: "cap-1", pattern: "Sun.Lead", op: ">=", value: 1, relative: false, relOffset: 2 },
        { id: "cap-2", pattern: "Sat.Lead", op: "<=", value: 1, relative: false, relOffset: 2 },
      ],
    }),
    card("r-lia", "Lia Chen", { excludedPatterns: ["Sun.Choir"] }),
    card("r-mau", "Mau", { excludedPatterns: ["Sat.*"], fairness: "slack", fairnessSlack: 2, sundayCadence: "alternate" }),
  ],
  conflicts: [{ id: "c-1", personA: "Gali", personB: "Mau", pattern: "*.Lead" }],
  presence: [{ id: "p-1", persons: ["Gali", "Lia Chen"], pattern: "Sun.BGV" }],
  // ADR-0103: drawn by the phone, never edited there; one player for two seats, so it also carries a warning.
  instrumentRules: [{ id: "in-1", instrument: "Drums", day: "Sat", seats: 2, first: ["Diego Bat"], never: [] }],
};

const key = (id: string) => personKey(KEY, `id:${id}`);
const P = {
  satAll: { day: "sábado", seat: "todo" },
  allAll: { day: "ambos", seat: "todo" },
  sunAll: { day: "domingo", seat: "todo" },
  sunLead: { day: "domingo", seat: "líder" },
  sunBGV: { day: "domingo", seat: "BGV" },
  sunChoir: { day: "domingo", seat: "coro" },
  satLead: { day: "sábado", seat: "líder" },
  anyLead: { day: "ambos", seat: "líder" },
  anyBGV: { day: "ambos", seat: "BGV" },
} as const;

/** The pkeys sorted as the phone sorts them (ASCII order; base64url has no other characters). */
const sorted = (...ids: string[]) => ids.map((id) => ({ id, k: key(id) })).sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));

function buildContract() {
  const view = rulesView({ config: BASE, roster: ROSTER, back: new Map(), existing: [], key: KEY });
  const nameOf: Record<string, string> = { "m-mau": "Mau", "m-gali": "Gali", "m-lia": "Lia Chen", "m-iker": "Iker Ruiz", "m-anel": "Anel Paz" };
  const pair = sorted("m-anel", "m-iker");
  const group = sorted("m-anel", "m-gali", "m-iker");

  // The draft: one key per clause the admin touched, and the value they want.
  const draft = [
    // A key equal to its base (Mau already in Líder Domingo): derives nothing.
    { key: { kind: "pool", list: "líder domingo", pkey: key("m-mau") }, value: { on: true } },
    { key: { kind: "pool", list: "líder sábado", pkey: key("m-iker") }, value: { on: true } },
    { key: { kind: "pool", list: "soporte", pkey: key("m-anel") }, value: { on: true } },
    { key: { kind: "pool", list: "soporte", pkey: key("m-lia") }, value: { on: false } },
    { key: { kind: "never", pkey: key("m-gali"), pattern: P.satAll }, value: { on: false } },
    { key: { kind: "never", pkey: key("m-gali"), pattern: P.sunLead }, value: { on: true } },
    { key: { kind: "week", pkey: key("m-gali"), week: 3, pattern: P.allAll }, value: { on: false } },
    { key: { kind: "week", pkey: key("m-gali"), week: 2, pattern: P.sunBGV }, value: { on: true } },
    { key: { kind: "count", pkey: key("m-gali"), pattern: P.sunLead, limit: "al menos" }, value: { value: 2 } },
    { key: { kind: "count", pkey: key("m-gali"), pattern: P.sunAll, limit: "como máximo" }, value: { minus: 1 } },
    { key: { kind: "count", pkey: key("m-gali"), pattern: P.satLead, limit: "como máximo" }, value: { none: true } },
    // Lia's only clause off: the card would be empty, so ONE removePerson replaces the clause op.
    { key: { kind: "never", pkey: key("m-lia"), pattern: P.sunChoir }, value: { on: false } },
    { key: { kind: "cadence", pkey: key("m-mau") }, value: { on: false } },
    { key: { kind: "balance", pkey: key("m-mau") }, value: { balance: "none" } },
    { key: { kind: "cadence", pkey: key("m-anel") }, value: { on: true } },
    { key: { kind: "balance", pkey: key("m-anel") }, value: { balance: "exempt" } },
    { key: { kind: "pair", pkeys: sorted("m-gali", "m-mau").map((x) => x.k), pattern: P.anyLead }, value: { on: false } },
    { key: { kind: "pair", pkeys: pair.map((x) => x.k), pattern: P.sunBGV }, value: { on: true } },
    { key: { kind: "group", pkeys: sorted("m-gali", "m-lia").map((x) => x.k), pattern: P.sunBGV }, value: { on: false } },
    { key: { kind: "group", pkeys: group.map((x) => x.k), pattern: P.anyBGV }, value: { on: true } },
    // Diego does not sing: an ADD for him derives no op and is listed as blocked.
    { key: { kind: "never", pkey: key("m-drum"), pattern: P.satAll }, value: { on: true } },
  ];

  const byKey = <T extends { k: string }>(xs: T[]) => [...xs].sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
  const cadence = byKey([
    { k: key("m-anel"), op: { op: "cadence", person: "Anel Paz", alternate: true } },
    { k: key("m-mau"), op: { op: "cadence", person: "Mau", alternate: false } },
  ]).map((x) => x.op);
  const balance = byKey([
    { k: key("m-anel"), op: { op: "balance", person: "Anel Paz", exempt: true } },
    { k: key("m-mau"), op: { op: "balance", person: "Mau", exempt: false } },
  ]).map((x) => x.op);

  // D6c's order, by hand. Inside `count`, Gali's two keys sort by pattern place (Sun.* before Sun.Lead).
  const edits = [
    { op: "removeNotTogether", a: "Gali", b: "Mau", pattern: P.anyLead },
    { op: "removeTogether", persons: ["Gali", "Lia Chen"], pattern: P.sunBGV },
    { op: "allowAgain", person: "Gali", pattern: P.satAll },
    { op: "weekOn", person: "Gali", week: 3, pattern: P.allAll },
    { op: "removeCount", person: "Gali", pattern: P.satLead, limit: "como máximo" },
    { op: "removePerson", person: "Lia Chen" },
    { op: "pool", pool: "líder sábado", add: ["Iker Ruiz"] },
    { op: "pool", pool: "soporte", add: ["Anel Paz"], remove: ["Lia Chen"] },
    { op: "never", person: "Gali", pattern: P.sunLead },
    { op: "weekOff", person: "Gali", week: 2, pattern: P.sunBGV },
    { op: "count", person: "Gali", pattern: P.sunAll, limit: "como máximo", relative: { minus: 1 } },
    { op: "count", person: "Gali", pattern: P.sunLead, limit: "al menos", value: 2 },
    ...cadence,
    ...balance,
    { op: "notTogether", a: nameOf[pair[0]!.id], b: nameOf[pair[1]!.id], pattern: P.sunBGV },
    { op: "together", persons: group.map((x) => nameOf[x.id]), pattern: P.anyBGV },
  ];

  const parsed = CHECK_RULE_EDITS_INPUT.parse({ edits });
  const clean = cleanRuleEdits(parsed.edits as RuleEdit[]);
  let n = 0;
  const applied = applyRuleEdits(BASE, clean, ROSTER, (prefix) => `${prefix}-new-${++n}`);
  if (!applied.ok) throw new Error(`the golden's edits are refused: ${applied.message}`);
  const after = rulesView({ config: applied.config, roster: ROSTER, back: new Map(), existing: [], key: KEY });
  const checkAnswer = changedCheckBody(
    { rev: "rev-2", items: applied.items, noops: applied.noops, notes: applied.notes, existing: ["Auto no puede correr: ejemplo de un problema que ya estaba."] },
    "1765000000.sample-token",
    after,
  );

  return {
    _comment:
      "A-M4 spec D4–D6. The «Reglas del planeador» doors under /api/app/v1/admin/rules. `readAnswer` is a real GET body over app/utils/__tests__/appRulesContract.test.ts's world; `draft` is a per-clause intent map over its view (`blocked` lists the keys it cannot send); `checkBody` is the op list the phone must derive from them, written by hand in D6c's order and proven by that test to parse and to apply (`lines`). The answers are the doors' own translations of the real result. Regenerate with UPDATE_RULES_CONTRACT=1.",
    readAnswer: { present: true, editable: true, rev: "rev-1", view },
    readAbsent: { present: false },
    draft,
    blocked: [key("m-drum")],
    checkBody: { edits },
    lines: applied.lines,
    checkAnswer,
    unchangedAnswer: unchangedCheckBody({ rev: "rev-1", noops: ["Iker Ruiz ya estaba en la lista líder sábado."], notes: [], existing: [] }),
    refusalAnswer: refusalAnswer({ status: 422, code: "edit", message: "Diego Bat no canta en Alabanza." }).body,
    saveBody: SAVE_RULE_EDITS_INPUT.parse({ edits, token: "1765000000.sample-token" }),
    saveAnswer: saveBody({ unchanged: false, items: applied.items }),
    saveUnchanged: saveBody({ unchanged: true, items: [] }),
    expiredAnswer: refusalAnswer({ status: 409, code: "expired", message: "La revisión venció: revísalos otra vez." }).body,
  };
}

describe("the contract fixture native/contract/rules-bodies.json", () => {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../native/contract/rules-bodies.json");

  it("equals the real outputs (regenerate with UPDATE_RULES_CONTRACT=1)", () => {
    const built = JSON.parse(JSON.stringify(buildContract()));
    if (process.env.UPDATE_RULES_CONTRACT === "1") writeFileSync(file, `${JSON.stringify(built, null, 2)}\n`);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(built);
  });

  it("covers every key kind and every op the phone can send", () => {
    const built = buildContract();
    expect(new Set(built.draft.map((d) => d.key.kind))).toEqual(new Set(["pool", "never", "week", "count", "cadence", "balance", "pair", "group"]));
    expect(new Set(built.checkBody.edits.map((e) => e.op))).toEqual(
      new Set([
        "pool", "never", "allowAgain", "weekOff", "weekOn", "count", "removeCount", "cadence", "balance",
        "removePerson", "notTogether", "removeNotTogether", "together", "removeTogether",
      ]),
    );
    expect(built.lines.length).toBeGreaterThan(0);
    expect(JSON.stringify(built)).not.toMatch(/m-(mau|gali|lia|iker|anel|drum)/);
  });
});
