// The native app's «Editar la propuesta» door rules (A-M2, spec
// `2026-12-05-native-edit-month-proposal-design.md` D2–D3): the narrowing, the derived `saveId`, the
// check's `changes` and `warnings`, and the save's answer in the solve's shape; and the contract
// fixture the iPhone decodes (`native/contract/proposal-edit-bodies.json`).
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

import {
  editableService,
  firstEditRow,
  freshSaveAnswer,
  proposalCheckAnswer,
  proposalRefusalBody,
  proposalChanges,
  proposalCheckIssues,
  proposalSaveId,
  proposalSaveIssues,
  proposalWarnings,
  replayedSaveAnswer,
  saveRefusalAnswer,
  savedServices,
  waiversFromRules,
  type ProposalServiceView,
} from "../appProposalEdit";
import { solveServices } from "../appMonthPlan";
import { APP_PROPOSAL_CHECK_INPUT, APP_PROPOSAL_SAVE_INPUT } from "../appProposalEditDoor";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CONTRACT = JSON.parse(readFileSync(path.join(REPO_ROOT, "native/contract/proposal-edit-bodies.json"), "utf8"));

const SVC = "draft-1";
const place = (row: string, member: string) => ({ op: "place" as const, service: SVC, row, member });

const service = (seats: Record<string, string[]>): ProposalServiceView => ({
  service: SVC, label: "Domingo 10 de enero", date: "2099-01-10", type: "sunday_role", editable: true,
  seats: Object.entries(seats).map(([row, members]) => ({
    row,
    label: row.startsWith("instrumento:") || row.startsWith("foh:") ? row.split(":")[1] : row.toUpperCase(),
    target: null,
    members: members.map((t) => ({ token: t, name: t[0].toUpperCase() + t.slice(1), unavailable: false })),
  })),
});

describe("the narrowing (D2)", () => {
  it("one service, place/clear/exchange only, at most 40", () => {
    expect(proposalCheckIssues({ proposal: "p", service: SVC, edits: [place("bgv", "anel")] })).toEqual([]);
    expect(proposalCheckIssues({ proposal: "p", service: SVC, edits: [{ ...place("bgv", "anel"), service: "x" }] })).toEqual(["service"]);
    expect(proposalCheckIssues({ proposal: "p", service: SVC, edits: Array.from({ length: 41 }, () => place("bgv", "anel")) })).toContain("edits");
    expect(proposalCheckIssues({ proposal: "p", service: SVC, edits: [], seat: { service: "x", row: "bgv" } })).toEqual(["seat"]);
  });

  it("the save: exactly one change for the service, with edits narrowed as the check's", () => {
    const ok = { proposal: "p", service: SVC, changes: [{ service: SVC, edits: [place("bgv", "anel")] }] };
    expect(proposalSaveIssues(ok)).toEqual([]);
    expect(proposalSaveIssues({ ...ok, changes: [] })).toEqual(["changes"]);
    expect(proposalSaveIssues({ ...ok, changes: [{ service: SVC, edits: [] }] })).toEqual(["edits"]);
    expect(proposalSaveIssues({ ...ok, changes: [{ service: SVC, edits: [{ ...place("bgv", "anel"), service: "x" }] }] })).toEqual(["service"]);
  });
});

describe("the saveId (D3)", () => {
  it("is the same for the same body and differs for any change", () => {
    const body = { proposal: "p", service: SVC, changes: [{ service: SVC, edits: [place("bgv", "anel")], confirms: [] }] };
    const id = proposalSaveId(body);
    expect(id).toMatch(/^app-[0-9a-f]{40}$/);
    expect(proposalSaveId(structuredClone(body))).toBe(id);
    expect(proposalSaveId({ ...body, changes: [{ ...body.changes[0], edits: [place("bgv", "toño")] }] })).not.toBe(id);
    expect(proposalSaveId({ ...body, proposal: "q" })).not.toBe(id);
  });

  it("the first edit's row names the base and the completion's seat", () => {
    expect(firstEditRow([place("coro", "anel")])).toBe("coro");
    expect(firstEditRow([{ op: "exchange", a: { service: SVC, row: "bgv", member: "a" }, b: { service: SVC, row: "coro", member: "b" } }])).toBe("bgv");
    expect(firstEditRow([])).toBeNull();
  });
});

describe("the check's change (D3, D4)", () => {
  it("names who enters and leaves each row, with the stored editor's own line", () => {
    const [change] = proposalChanges({ base: service({ bgv: ["toño"], lead: ["anel"] }), after: service({ bgv: ["sara"], lead: ["anel"] }), edits: [], confirms: [] });
    expect(change.diff).toEqual({ added: [{ row: "bgv", member: "sara" }], removed: [{ row: "bgv", member: "toño" }] });
    expect(change.lines).toEqual(["Domingo 10 de enero · BGV: entra Sara; sale Toño"]);
  });

  it("is empty when the seats are as saved (A-W4's «no change»)", () => {
    expect(proposalChanges({ base: service({ bgv: ["anel"] }), after: service({ bgv: ["anel"] }), edits: [place("bgv", "anel")], confirms: [] })).toEqual([]);
  });

  it("warnings: every diff and appeared finding, the solver's only for this service", () => {
    const f = (service: string, sentence: string) => ({ service, where: `w-${service}`, sentence });
    const w = proposalWarnings({ rules: { diff: [f("other", "d")], appeared: [f("other", "a")], solver: [f(SVC, "s1"), f("other", "s2")] } }, SVC);
    expect(w).toEqual([
      { service: "other", sentence: "w-other: d", confirm: true },
      { service: "other", sentence: "w-other: a" },
      { service: SVC, sentence: `w-${SVC}: s1` },
    ]);
  });
});

describe("the save's answer (D3)", () => {
  it("services in the solve's shape plus id: voices by row, instruments and booth by seat label", () => {
    const board = [service({ lead: ["anel"], bgv: ["sara", "luli"], coro: [], "instrumento:Keys": ["mau"], "foh:Console": ["dani"] })];
    const [s] = savedServices({ board });
    expect(s).toEqual({
      id: SVC, service: "Domingo 10 de enero", date: "2099-01-10", type: "sunday_role", planned: true,
      lead: ["Anel"], bgv: ["Sara", "Luli"], coro: [], instruments: [{ seat: "Keys", person: "Mau" }], foh: [{ seat: "Console", person: "Dani" }],
    });
    // The phone decodes it as a solve service: the same fields, the same order of keys aside.
    expect(solveServices([s])[0]).toEqual(s);
  });

  it("a replay's waivers are rules.waivers as waiverItems maps them; a refused completion is the phone's .gone only for stale/not_found", () => {
    expect(waiversFromRules({ rules: { waivers: [{ where: "domingo 8 nov · Lead", names: ["Anel"], sentence: "Regla", members: ["tok"] }] } })).toEqual([
      { service: "domingo 8 nov · Lead", members: ["Anel"], rule: "Regla" },
    ]);
    const saved = { ok: true, replayed: true, proposal: "child", revision: 2, expiresAt: "x", checked: true };
    const completion = (sc: Record<string, unknown>) => ({ content: [], structuredContent: sc });
    expect(replayedSaveAnswer(saved, completion({ refused: true, code: "stale_revision", detail: "superseded", successor: "z" })).body).toEqual({
      refused: true, code: "stale_revision", detail: "superseded",
    });
    expect(replayedSaveAnswer(saved, completion({ refused: true, code: "read_failed", retry: true })).body).toEqual({ refused: true, code: "outcome_unknown" });
    expect(replayedSaveAnswer(saved, { content: [] }).body).toEqual({ refused: true, code: "outcome_unknown" });
  });

  it("an unknown store outcome is outcome_unknown; a refusal never carries successor or next", () => {
    expect(saveRefusalAnswer({ refused: true, code: "server_error", detail: "unknown", retry: true }).body).toEqual({ refused: true, code: "outcome_unknown" });
    expect(saveRefusalAnswer({ refused: true, code: "stale_revision", detail: "superseded", successor: "z", next: "solve_month" }).body).toEqual({
      refused: true, code: "stale_revision", detail: "superseded",
    });
  });
});

describe("the contract fixture (native/contract/proposal-edit-bodies.json)", () => {
  const f = CONTRACT;
  const result = (sc: unknown) => ({ content: [], structuredContent: sc as Record<string, unknown> });

  it("every body the phone sends passes the door's schema and narrowing", () => {
    for (const { name, body } of f.checkBodies) {
      const parsed = APP_PROPOSAL_CHECK_INPUT.safeParse(body);
      expect(parsed.success, name).toBe(true);
      expect(proposalCheckIssues(parsed.data!), name).toEqual([]);
    }
    const save = APP_PROPOSAL_SAVE_INPUT.safeParse(f.saveBody);
    expect(save.success).toBe(true);
    expect(proposalSaveIssues(save.data!)).toEqual([]);
    expect(f.saveBody).toEqual({ proposal: f.proposal, service: f.service, changes: f.checkAnswer.changes });
  });

  it("a check's change for a whole row replaced (40 long names) still passes the save's schema", () => {
    const tokens = Array.from({ length: 20 }, (_, i) => `tok${i}`);
    const view = (who: string[]): ProposalServiceView => {
      const v = service({ coro: who });
      v.seats[0].members = v.seats[0].members.map((m) => ({ ...m, name: `${m.token} Apellido Largo De Ejemplo` }));
      return v;
    };
    const [change] = proposalChanges({ base: view(tokens), after: view(tokens.map((t) => `n${t}`)), edits: [place("coro", "anel")], confirms: [] });
    expect(change.lines[0].length).toBeGreaterThan(300);
    const body = { proposal: "p", service: SVC, changes: [change] };
    expect(APP_PROPOSAL_SAVE_INPUT.safeParse(body).success).toBe(true);
  });

  it("its door answers are exactly the doors' translation of its editor answers", () => {
    const base = editableService(f.editorBase, f.service)!;
    expect(proposalCheckAnswer(result(f.editorCheck), f.checkArgs, base).body).toEqual(f.checkAnswer);
    expect(proposalCheckAnswer(result(f.editorUnforced), f.checkArgs, base).body).toEqual(f.promptAnswer);
    expect(freshSaveAnswer(f.editorSave).body).toEqual(f.saveAnswer);
    for (const x of f.saveRefusals) expect(saveRefusalAnswer(x.editor).body, JSON.stringify(x.editor)).toEqual(x.door);
    for (const x of f.checkRefusals) expect(proposalRefusalBody(x.editor), JSON.stringify(x.editor)).toEqual(x.door);
  });

  it("no answer carries lineage, rule keys or the editor's lines", () => {
    const shown = JSON.stringify([f.checkAnswer, f.promptAnswer, f.saveAnswer, f.saveRefusals.map((x: { door: unknown }) => x.door)]);
    for (const word of ["successor", "supersededBy", "\"lines\":[\"Un servicio", "\"next\""]) expect(shown).not.toContain(word);
    // The confirms are the editor's keys (an ordinal, never a rule key), carried back opaque.
    expect(f.checkAnswer.changes[0].confirms[0].rule).toMatch(/^restriction\[\d+\]/);
  });
});
