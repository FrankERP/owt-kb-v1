// AD1 D4 (rules) and P9/P11: a deleted account's placeholder stays readable in the rules, but no save
// may keep or add a rule that names it, no picker offers it, and the solver history counts it for nobody.
import { describe, expect, it, vi } from "vitest";

import type { PersonRestriction, SolverConfig } from "@/app/components/admin/plannerModel";
import { saveFailure } from "@/app/components/admin/solverConfigSource";
import {
  ACCOUNT_DELETED_CODE,
  ACCOUNT_DELETED_REFUSAL,
  accountDeletedBody,
  isAccountDeleted,
  withoutDeletedAccounts,
} from "@/app/utils/accountDeleted";
import { rulesView } from "@/app/utils/appRules";
import { memberRuleCleanupPatch } from "@/app/utils/memberDelete";
import { addableRulePerson, poolNameVerdict, rulePickerRoster, type RuleRosterMember } from "@/app/utils/ruleEdits";
import { deriveSolverHistory, type SolverHistoryMember } from "@/app/utils/solverHistory";
import { losslessRules, prepareSolverConfigWrite, writeSolverConfig } from "@/app/utils/solverConfigWrite";
import {
  rulePeopleToIds,
  rulePeopleToNames,
  solverConfigFields,
  type RulePeopleRosterMember,
} from "@/app/utils/solverConfigWriteRequest";

const GONE = "x8Kq2mZpL0aB9cD3eF4gH5";
const MAU = "3f1c9a52-7b6e-4d0a-9c2e-5a8b7d6e4f31";
const GALI = "Qw7Er8Ty9Ui0Op1As2Df3G";
const DELETED_AT = "2026-12-15T10:00:00Z";

// The placeholder keeps a Tipo here on purpose: the pickers must leave it out because it is deleted,
// not merely because D3 emptied its Tipo.
const PLACEHOLDER = {
  _id: GONE,
  member_name: "Exmiembro",
  memberType: ["voz", "support", "sunday_lead"],
  ministries: ["worship"],
  accountDeletedAt: DELETED_AT,
};
const ROSTER = [
  { _id: MAU, member_name: "Marco Kuri", alias: "Mau", memberType: ["voz", "sunday_lead"], ministries: ["worship"] },
  { _id: GALI, member_name: "Galatea Soto", alias: "Gali", memberType: ["voz", "support"], ministries: ["worship"] },
  PLACEHOLDER,
];

const card = (id: string, person: string): PersonRestriction => ({
  id,
  person,
  excludedPatterns: ["Sat.*"],
  fairness: "none",
  fairnessSlack: 1,
  weekExclusions: [],
  caps: [],
});
const rules = (over: Partial<SolverConfig> = {}): SolverConfig => ({
  sundayLeads: [MAU],
  saturdayLeads: [],
  support: [GALI],
  restrictions: [],
  conflicts: [],
  presence: [],
  ...over,
});
const idDoc = (c: SolverConfig): Record<string, unknown> => ({
  _id: "solverConfig.rules",
  _type: "solverConfig",
  _rev: "rev-1",
  personTokens: "id",
  ...solverConfigFields(c),
});

describe("accountDeleted helpers", () => {
  it("reads a non-empty string `accountDeletedAt` as deleted, and nothing else", () => {
    expect(isAccountDeleted({ accountDeletedAt: DELETED_AT })).toBe(true);
    for (const row of [{}, { accountDeletedAt: "" }, { accountDeletedAt: null }, { accountDeletedAt: 1 }, null, "x"]) {
      expect(isAccountDeleted(row)).toBe(false);
    }
  });

  it("filters only the placeholders, keeping order", () => {
    expect(withoutDeletedAccounts(ROSTER).map((m) => m._id)).toEqual([MAU, GALI]);
  });

  it("answers the one sentence with a code that is not the iPhone's own-account code", () => {
    expect(ACCOUNT_DELETED_REFUSAL).toBe("Esta cuenta se borró a petición de la persona; crea una nueva si vuelve.");
    expect(ACCOUNT_DELETED_REFUSAL).not.toMatch(/—/);
    expect(accountDeletedBody()).toEqual({ error: ACCOUNT_DELETED_REFUSAL, code: ACCOUNT_DELETED_CODE });
    expect(ACCOUNT_DELETED_CODE).not.toBe("account_deleted");
  });
});

describe("the rules write refuses a rule naming a deleted account", () => {
  const roster = ROSTER as RulePeopleRosterMember[];

  it("id mode: a NEW rule naming the placeholder is refused person_gone at its path", () => {
    const stored = idDoc(rules());
    const out = rulePeopleToIds(rules({ restrictions: [card("r1", "Exmiembro")] }), stored, roster);
    expect(out).toEqual({ ok: false, refusal: { path: "restrictions[0].person", person: "Exmiembro", reason: "person_gone" } });
  });

  it("id mode: a KEPT rule (read back by its label) is refused too, on either side of a conflict", () => {
    const stored = idDoc(rules({ conflicts: [{ id: "c1", personA: MAU, personB: GONE, pattern: "*.LeadBGV" }] }));
    const { config } = rulePeopleToNames(stored, roster);
    expect(config.conflicts[0].personB).toBe("Exmiembro"); // the read still shows it
    const out = rulePeopleToIds(config, stored, roster);
    expect(out).toMatchObject({ ok: false, refusal: { reason: "person_gone", path: "conflicts[0].personB" } });
  });

  it("names mode: the placeholder's name, in any case, or its id, is refused", () => {
    const stored = { _id: "solverConfig", _rev: "rev-1", ...solverConfigFields(rules()) };
    for (const person of ["Exmiembro", "  exmiembro ", GONE]) {
      const out = rulePeopleToIds(rules({ presence: [{ id: "p1", persons: ["Mau", person], pattern: "Sun.BGV" }] }), stored, roster);
      expect(out).toMatchObject({ ok: false, refusal: { reason: "person_gone", person } });
    }
  });

  it("a rule naming only living people still saves, in both modes", () => {
    const c = rules({ restrictions: [card("r1", "Gali")] });
    expect(rulePeopleToIds(c, idDoc(rules()), roster)).toMatchObject({ ok: true });
    expect(rulePeopleToIds(c, { _id: "solverConfig", ...solverConfigFields(rules()) }, roster)).toMatchObject({ ok: true });
  });

  it("P11: a whole-document save that keeps a rule naming the deleted person is refused and writes nothing", async () => {
    const stored = idDoc(
      rules({
        restrictions: [card("r1", GONE), card("r2", GALI)],
        presence: [{ id: "p1", persons: [GONE, MAU, GALI], pattern: "Sun.BGV" }],
      }),
    );
    // The panel's save: the whole view it read, unchanged, sent back.
    const view = JSON.parse(JSON.stringify(rulePeopleToNames(stored, roster).config)) as SolverConfig;
    expect(prepareSolverConfigWrite({ config: view, stored, roster })).toMatchObject({
      ok: false,
      kind: "person",
      refusal: { reason: "person_gone", path: "restrictions[0].person" },
    });

    const calls: string[] = [];
    const chain = { ifRevisionId: () => chain, set: () => chain, unset: () => chain, commit: vi.fn(async () => ({})) };
    const client = { patch: (id: string) => (calls.push(id), chain) };
    const out = await writeSolverConfig(client as never, { config: view, stored, roster, rev: "rev-1", stamp: { updatedAt: "t" } });
    expect(out).toMatchObject({ ok: false, kind: "person" });
    expect(calls).toEqual([]);
    expect(chain.commit).not.toHaveBeenCalled();
  });

  it("the same save passes once the cleanup removed her", () => {
    const stored = idDoc(
      rules({
        sundayLeads: [MAU, GONE],
        restrictions: [card("r1", GONE), card("r2", GALI)],
        presence: [{ id: "p1", persons: [GONE, MAU, GALI], pattern: "Sun.BGV" }],
      }),
    );
    const cleaned = { ...stored, ...memberRuleCleanupPatch(stored, { memberId: GONE, member_name: "Vanesa Sandoval", alias: null }) };
    const view = rulePeopleToNames(cleaned, roster).config;
    expect(prepareSolverConfigWrite({ config: view, stored: cleaned, roster })).toMatchObject({ ok: true });
  });

  it("a stored rule naming the placeholder is not a lossy read: the chat and the app can still remove it", () => {
    const stored = idDoc(
      rules({
        support: [GALI, GONE],
        restrictions: [card("r1", GONE), card("r2", GALI)],
      }),
    );
    // The gate passes (the chat answered `lossy` and the phone went read-only before), and shows her label.
    const view = losslessRules(stored, roster);
    expect(view).not.toBeNull();
    expect(view!.restrictions.map((r) => r.person)).toEqual(["Exmiembro", "Gali"]);
    // An edit that removes her rule and her pool entry saves.
    const removed = { ...view!, support: ["Gali"], restrictions: view!.restrictions.slice(1) };
    expect(prepareSolverConfigWrite({ config: removed, stored, roster })).toMatchObject({ ok: true });
    // An edit that keeps her rule is still refused by the real write.
    const kept = { ...view!, support: ["Gali"] };
    expect(prepareSolverConfigWrite({ config: kept, stored, roster })).toMatchObject({ ok: false, refusal: { reason: "person_gone" } });
  });

  it("the panel names the refusal in its own words", () => {
    const body = { error: "invalid_request", details: { issues: ["restrictions[0].person:person_gone"], person: "Exmiembro" } };
    const out = saveFailure(400, body);
    expect(out.stale).toBe(false);
    expect(out.message).toContain("Exmiembro");
    expect(out.message).toContain("ya no está en el equipo");
    expect(out.message).not.toMatch(/—/);
  });
});

describe("the rule pickers leave placeholders out", () => {
  const roster = ROSTER as RuleRosterMember[];

  it("rulePickerRoster drops the placeholder only", () => {
    expect(rulePickerRoster(roster).map((m) => m._id)).toEqual([MAU, GALI]);
  });

  it("an ADD may not name the placeholder", () => {
    expect(addableRulePerson(PLACEHOLDER, roster)).toMatchObject({ ok: false });
    expect(addableRulePerson(roster[1], roster)).toMatchObject({ ok: true, send: "Gali" });
  });

  it("a pool ADD may not name the placeholder; a stale pool entry can still be removed", () => {
    expect(poolNameVerdict(PLACEHOLDER, "support", rules(), roster)).toMatchObject({ ok: false });
    expect(poolNameVerdict(PLACEHOLDER, "support", rules({ support: [GALI, GONE] }), roster)).toMatchObject({ ok: true });
  });

  it("the app's rules view offers it in no picker, yet a rule naming it still shows its name", () => {
    const view = rulesView({
      config: rules({ restrictions: [card("r1", "Exmiembro")] }),
      roster,
      back: new Map(),
      existing: [],
      key: new TextEncoder().encode("k".repeat(48)),
    });
    expect(view.voices.map((v) => v.name)).not.toContain("Exmiembro");
    expect(view.voices.map((v) => v.name)).toContain("Gali");
    for (const list of view.lists) expect(list.candidates.map((c) => c.name)).not.toContain("Exmiembro");
    expect(view.cards[0].member?.name).toBe("Exmiembro");
  });
});

describe("P9: solver history skips a deleted account's seats", () => {
  const ANEL = { _id: "m-anel", member_name: "Anel Prueba" };
  const BETO = { _id: "m-beto", member_name: "Beto Ensayo" };
  const ghost = (id: string): SolverHistoryMember => ({ _id: id, member_name: "Exmiembro", accountDeletedAt: DELETED_AT });
  let k = 0;
  const ref = (id: string) => ({ _key: `k${++k}`, _type: "reference", _ref: id });
  const row = (id: string, week: string, seats: { Lead?: string[]; BGVs?: string[]; Chorus?: string[] }) => ({
    _id: id,
    _rev: `rev-${id}`,
    _type: "sunday_role",
    published: false,
    week,
    date: null,
    service_name: null,
    time: null,
    format: null,
    creationReceiptId: null,
    creationFingerprint: null,
    Lead: (seats.Lead ?? []).map(ref),
    BGVs: (seats.BGVs ?? []).map(ref),
    Chorus: (seats.Chorus ?? []).map(ref),
    instruments: [],
    foh_team: [],
    songs: null,
  });
  const target = { year: 2026, month: 11 };
  const roles = [
    row("r1", "2026-09-06", { Lead: ["m-anel"], BGVs: ["m-gone-1", "m-beto"] }),
    row("r2", "2026-10-04", { Lead: ["m-gone-2"], Chorus: ["m-anel", "m-gone-1"] }),
  ];

  it("counts nobody for the placeholders and reports no repeated «Exmiembro»", () => {
    const { entries, diagnostics } = deriveSolverHistory({ target, roles, members: [ANEL, BETO, ghost("m-gone-1"), ghost("m-gone-2")] });
    for (const e of entries) expect(e.role_counts.Exmiembro).toBeUndefined();
    expect(diagnostics.duplicateNames).toEqual([]);
    expect(diagnostics.danglingSeats).toEqual([]);
    expect(diagnostics.unnamedMembers).toEqual([]);
  });

  it("leaves everyone else's history exactly as it was", () => {
    const without = deriveSolverHistory({ target, roles, members: [ANEL, BETO] });
    const withGhosts = deriveSolverHistory({ target, roles, members: [ANEL, BETO, ghost("m-gone-1"), ghost("m-gone-2")] });
    expect(withGhosts.entries).toEqual(without.entries);
    expect(withGhosts.entries[1].role_counts).toEqual({ "Anel Prueba": { "Sun.Lead": 1 }, "Beto Ensayo": { "Sun.BGV": 1 } });
  });
});
