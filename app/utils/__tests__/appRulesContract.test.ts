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
  m("m-mkz", "Marco Kuri", ["voz", "sunday_lead"], { alias: "Mkz", photoUrl: "https://cdn.sanity.io/images/p/d/mkz.jpg" }),
  m("m-gaby", "Gabriela Soto", ["voz", "support"], { alias: "Gaby" }),
  m("m-liu", "Liu Chen", ["voz", "support"]),
  m("m-tony", "Tony Ruiz", ["voz", "saturday_lead"]),
  m("m-ana", "Ana Paz", ["voz", "support"]),
  m("m-drum", "Diego Bat", ["instrumento"]),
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
  sundayLeads: ["m-mkz"],
  saturdayLeads: [],
  support: ["m-gaby", "m-liu"],
  restrictions: [
    card("r-gaby", "Gaby", {
      excludedPatterns: ["Sat.*"],
      weekExclusions: [{ id: "w-1", week: 3, pattern: "*.*" }],
      caps: [
        { id: "cap-1", pattern: "Sun.Lead", op: ">=", value: 1, relative: false, relOffset: 2 },
        { id: "cap-2", pattern: "Sat.Lead", op: "<=", value: 1, relative: false, relOffset: 2 },
      ],
    }),
    card("r-liu", "Liu Chen", { excludedPatterns: ["Sun.Choir"] }),
    card("r-mkz", "Mkz", { excludedPatterns: ["Sat.*"], fairness: "slack", fairnessSlack: 2, sundayCadence: "alternate" }),
  ],
  conflicts: [{ id: "c-1", personA: "Gaby", personB: "Mkz", pattern: "*.Lead" }],
  presence: [{ id: "p-1", persons: ["Gaby", "Liu Chen"], pattern: "Sun.BGV" }],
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
  const nameOf: Record<string, string> = { "m-mkz": "Mkz", "m-gaby": "Gaby", "m-liu": "Liu Chen", "m-tony": "Tony Ruiz", "m-ana": "Ana Paz" };
  const pair = sorted("m-ana", "m-tony");
  const group = sorted("m-ana", "m-gaby", "m-tony");

  // The draft: one key per clause the admin touched, and the value they want.
  const draft = [
    // A key equal to its base (Mkz already in Líder Domingo): derives nothing.
    { key: { kind: "pool", list: "líder domingo", pkey: key("m-mkz") }, value: { on: true } },
    { key: { kind: "pool", list: "líder sábado", pkey: key("m-tony") }, value: { on: true } },
    { key: { kind: "pool", list: "soporte", pkey: key("m-ana") }, value: { on: true } },
    { key: { kind: "pool", list: "soporte", pkey: key("m-liu") }, value: { on: false } },
    { key: { kind: "never", pkey: key("m-gaby"), pattern: P.satAll }, value: { on: false } },
    { key: { kind: "never", pkey: key("m-gaby"), pattern: P.sunLead }, value: { on: true } },
    { key: { kind: "week", pkey: key("m-gaby"), week: 3, pattern: P.allAll }, value: { on: false } },
    { key: { kind: "week", pkey: key("m-gaby"), week: 2, pattern: P.sunBGV }, value: { on: true } },
    { key: { kind: "count", pkey: key("m-gaby"), pattern: P.sunLead, limit: "al menos" }, value: { value: 2 } },
    { key: { kind: "count", pkey: key("m-gaby"), pattern: P.sunAll, limit: "como máximo" }, value: { minus: 1 } },
    { key: { kind: "count", pkey: key("m-gaby"), pattern: P.satLead, limit: "como máximo" }, value: { none: true } },
    // Liu's only clause off: the card would be empty, so ONE removePerson replaces the clause op.
    { key: { kind: "never", pkey: key("m-liu"), pattern: P.sunChoir }, value: { on: false } },
    { key: { kind: "cadence", pkey: key("m-mkz") }, value: { on: false } },
    { key: { kind: "balance", pkey: key("m-mkz") }, value: { balance: "none" } },
    { key: { kind: "cadence", pkey: key("m-ana") }, value: { on: true } },
    { key: { kind: "balance", pkey: key("m-ana") }, value: { balance: "exempt" } },
    { key: { kind: "pair", pkeys: sorted("m-gaby", "m-mkz").map((x) => x.k), pattern: P.anyLead }, value: { on: false } },
    { key: { kind: "pair", pkeys: pair.map((x) => x.k), pattern: P.sunBGV }, value: { on: true } },
    { key: { kind: "group", pkeys: sorted("m-gaby", "m-liu").map((x) => x.k), pattern: P.sunBGV }, value: { on: false } },
    { key: { kind: "group", pkeys: group.map((x) => x.k), pattern: P.anyBGV }, value: { on: true } },
    // Diego does not sing: an ADD for him derives no op and is listed as blocked.
    { key: { kind: "never", pkey: key("m-drum"), pattern: P.satAll }, value: { on: true } },
  ];

  const byKey = <T extends { k: string }>(xs: T[]) => [...xs].sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
  const cadence = byKey([
    { k: key("m-ana"), op: { op: "cadence", person: "Ana Paz", alternate: true } },
    { k: key("m-mkz"), op: { op: "cadence", person: "Mkz", alternate: false } },
  ]).map((x) => x.op);
  const balance = byKey([
    { k: key("m-ana"), op: { op: "balance", person: "Ana Paz", exempt: true } },
    { k: key("m-mkz"), op: { op: "balance", person: "Mkz", exempt: false } },
  ]).map((x) => x.op);

  // D6c's order, by hand. Inside `count`, Gaby's two keys sort by pattern place (Sun.* before Sun.Lead).
  const edits = [
    { op: "removeNotTogether", a: "Gaby", b: "Mkz", pattern: P.anyLead },
    { op: "removeTogether", persons: ["Gaby", "Liu Chen"], pattern: P.sunBGV },
    { op: "allowAgain", person: "Gaby", pattern: P.satAll },
    { op: "weekOn", person: "Gaby", week: 3, pattern: P.allAll },
    { op: "removeCount", person: "Gaby", pattern: P.satLead, limit: "como máximo" },
    { op: "removePerson", person: "Liu Chen" },
    { op: "pool", pool: "líder sábado", add: ["Tony Ruiz"] },
    { op: "pool", pool: "soporte", add: ["Ana Paz"], remove: ["Liu Chen"] },
    { op: "never", person: "Gaby", pattern: P.sunLead },
    { op: "weekOff", person: "Gaby", week: 2, pattern: P.sunBGV },
    { op: "count", person: "Gaby", pattern: P.sunAll, limit: "como máximo", relative: { minus: 1 } },
    { op: "count", person: "Gaby", pattern: P.sunLead, limit: "al menos", value: 2 },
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
    unchangedAnswer: unchangedCheckBody({ rev: "rev-1", noops: ["Tony Ruiz ya estaba en la lista líder sábado."], notes: [], existing: [] }),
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
    expect(JSON.stringify(built)).not.toMatch(/m-(mkz|gaby|liu|tony|ana|drum)/);
  });
});
