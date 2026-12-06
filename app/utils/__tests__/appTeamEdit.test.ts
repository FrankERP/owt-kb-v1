// A-W4 «Editar equipo» (spec 2026-12-02-native-team-edit-design.md D4, D5, D10): the door's
// one-service narrowing and the translation of the server editor's answer for the iPhone.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { V3_STORED_EDITOR_LINES } from "@/app/components/admin/v3Copy";
import type { JudgeCode } from "@/app/mcp/monthProposals/storedJudge";
import type { ReplayCode } from "@/app/mcp/monthProposals/revise";
import { TEAM_EDIT_MAX_EDITS, appTeamEditAnswer, teamEditCheckIssues, teamEditSaveIssues } from "../appTeamEdit";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));
const { CHECK_SERVICE_EDITS_APP_INPUT, SAVE_SERVICE_EDITS_INPUT } = await import("@/app/mcp/tools/serviceEditor");

const ROLE = "sun-8";
const seat = (service: string) => ({ service, row: "bgv", member: "tok" });
const change = (over: Record<string, unknown> = {}) => ({
  service: ROLE,
  baseRev: "r1",
  target: { _type: "sunday_role" as const, date: "2099-01-04", countsForFairness: true, leads: [], bgvs: [], chorus: [], instruments: [], foh: [] },
  diff: { removed: [], added: [] },
  mac: "m",
  unit: [ROLE],
  lines: [],
  ...over,
});
const result = (structured: Record<string, unknown> | undefined, text = ""): CallToolResult => ({
  content: [{ type: "text", text }],
  ...(structured ? { structuredContent: structured } : {}),
});

/** Words that belong to the model's text, never to a phone screen (D10). */
const MODEL_WORDS = ["check_service_edits", "save_service_edits", "get_integrity_queue", "llamada", "conector", "tarjeta", "chat"];
const strings = (v: unknown): string[] =>
  typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.values(v).flatMap(strings) : [];

describe("teamEditCheckIssues (D4)", () => {
  it("lets place, clear and exchange inside the one service through", () => {
    const edits = [
      { op: "place" as const, service: ROLE, row: "bgv", member: "a", force: true },
      { op: "clear" as const, service: ROLE, row: "lead", member: "b" },
      { op: "exchange" as const, a: seat(ROLE), b: { ...seat(ROLE), row: "lead" } },
    ];
    expect(teamEditCheckIssues({ month: "2099-01", edits, seat: { service: ROLE, row: "bgv" } }, ROLE)).toEqual([]);
  });

  it("refuses a move, a header edit, another service, a foreign seat and too many edits", () => {
    expect(teamEditCheckIssues({ month: "2099-01", edits: [{ op: "move", from: seat(ROLE), to: { service: ROLE, row: "lead" } }] }, ROLE)).toEqual(["op"]);
    expect(teamEditCheckIssues({ month: "2099-01", edits: [{ op: "header", service: ROLE, countsForFairness: false }] }, ROLE)).toEqual(["op"]);
    expect(teamEditCheckIssues({ month: "2099-01", edits: [{ op: "place", service: "other", row: "bgv", member: "a" }] }, ROLE)).toEqual(["service"]);
    expect(teamEditCheckIssues({ month: "2099-01", edits: [{ op: "exchange", a: seat(ROLE), b: seat("other") }] }, ROLE)).toEqual(["service"]);
    expect(teamEditCheckIssues({ month: "2099-01", edits: [], seat: { service: "other", row: "bgv" } }, ROLE)).toEqual(["seat"]);
    const many = Array.from({ length: TEAM_EDIT_MAX_EDITS + 1 }, () => ({ op: "clear" as const, service: ROLE, row: "bgv", member: "a" }));
    expect(teamEditCheckIssues({ month: "2099-01", edits: many }, ROLE)).toEqual(["edits"]);
  });
});

describe("teamEditSaveIssues (D4)", () => {
  it("takes exactly one change of this service, saved alone", () => {
    expect(teamEditSaveIssues({ month: "2099-01", changes: [change()] }, ROLE)).toEqual([]);
    expect(teamEditSaveIssues({ month: "2099-01", changes: [change(), change()] }, ROLE)).toEqual(["changes"]);
    expect(teamEditSaveIssues({ month: "2099-01", changes: [change({ service: "other", unit: ["other"] })] }, ROLE)).toEqual(["service", "unit"]);
    expect(teamEditSaveIssues({ month: "2099-01", changes: [change({ unit: [ROLE, "other"] })] }, ROLE)).toEqual(["unit"]);
  });
});

describe("appTeamEditAnswer (D5, D10)", () => {
  const board = [
    { service: "sun-1", label: "domingo 1", seats: [] },
    { service: ROLE, label: "domingo 8", editable: true, seats: [{ row: "bgv", members: [{ token: "t", name: "Anel" }] }] },
  ];

  it("narrows the board and the warnings to the one service, and never forwards the model's lines", () => {
    const out = appTeamEditAnswer(
      result(
        {
          ok: true,
          board,
          lines: ["x"],
          warnings: [{ service: ROLE, sentence: "a" }, { service: "sun-1", sentence: "b" }],
          monthCheck: { checked: true, notes: ["n"], rules: ["r"], services: ["s"], fairness: ["f"] },
        },
        "Argumentos para save_service_edits (pásalos tal cual): {}",
      ),
      ROLE,
      "check",
    );
    expect(out.status).toBe(200);
    expect(out.body.board).toEqual([board[1]]);
    expect(out.body.warnings).toEqual([{ service: ROLE, sentence: "a" }]);
    expect(out.body.monthCheck).toEqual({ checked: true, rules: ["r"] });
    expect(out.body).not.toHaveProperty("lines");
  });

  it("answers 404 when the month's board has no such service, and passes a board-less answer through", () => {
    expect(appTeamEditAnswer(result({ ok: true, board: [board[0]] }), ROLE, "check")).toEqual({ status: 404, body: { error: "not_found" } });
    const refusal = { refused: true, code: "integrity_conflict", detail: "sources", retry: true };
    expect(appTeamEditAnswer(result(refusal, "Faltan fuentes"), ROLE, "check")).toEqual({ status: 200, body: refusal });
    const saved = { ok: true, month: "2099-01", services: [{ service: ROLE, status: "saved" }] };
    expect(appTeamEditAnswer(result(saved), ROLE, "save")).toEqual({ status: 200, body: saved });
  });

  it("keeps a refusal's sentence only for the planner's own reasons", () => {
    const prompt = { service: ROLE, row: "bgv", member: "tok", rules: [{ kind: "restriction", rule: "restriction[0]", sentence: "r" }] };
    const human = appTeamEditAnswer(result({ ok: true, board, refusal: { index: 0, code: "hard_rule", sentence: "Anel y Dani no juntos", prompt } }), ROLE, "check");
    // The prompt reaches the phone as its rule sentences only (no rule ids, kinds or seat).
    expect(human.body.refusal).toEqual({ index: 0, code: "hard_rule", sentence: "Anel y Dani no juntos", prompt: { rules: [{ sentence: "r" }] } });
    const model = appTeamEditAnswer(result({ ok: true, board, refusal: { code: "unknown_row", sentence: V3_STORED_EDITOR_LINES.judge.unknown_row } }), ROLE, "check");
    expect(model.body.refusal).toEqual({ code: "unknown_row" });
  });

  it("flags notices it could not confirm, by the copy constant itself", () => {
    const saved = { ok: true, services: [{ service: ROLE, status: "saved" }] };
    const text = [V3_STORED_EDITOR_LINES.savedHead, V3_STORED_EDITOR_LINES.noticesUnknown].join("\n");
    expect(appTeamEditAnswer(result(saved, text), ROLE, "save").body.noticesUnconfirmed).toBe(true);
    expect(appTeamEditAnswer(result(saved, V3_STORED_EDITOR_LINES.savedHead), ROLE, "save").body).not.toHaveProperty("noticesUnconfirmed");
  });

  it("turns an editor throw into 503 on the check and «outcome unknown» on the save", () => {
    expect(appTeamEditAnswer(result(undefined, "No se pudo revisar el mes"), ROLE, "check")).toEqual({ status: 503, body: { error: "unavailable" } });
    expect(appTeamEditAnswer(result(undefined, "No pude confirmar qué se guardó. Repite…"), ROLE, "save")).toEqual({ status: 200, body: { refused: true, code: "outcome_unknown" } });
  });

  it("puts no model wording on the wire for any answer kind", () => {
    const S = V3_STORED_EDITOR_LINES;
    const answers = [
      appTeamEditAnswer(result({ refused: true, code: "invalid_request", detail: "needs_card", lines: [S.needsCard] }, [S.waiverMissingHead, S.needsCard].join("\n")), ROLE, "save"),
      appTeamEditAnswer(result({ refused: true, code: "stale_revision", detail: "changed", services: [ROLE] }, S.changed(["domingo 8"])), ROLE, "save"),
      appTeamEditAnswer(result({ ok: false, services: [{ service: ROLE, status: "notSavedRecheck" }], next: "check_again" }, S.recheck), ROLE, "save"),
      appTeamEditAnswer(result({ ok: true, board, refusal: { code: "not_editable", sentence: S.judge.not_editable }, monthCheck: { checked: false, notes: [S.readOnlyMonth], rules: [] } }), ROLE, "check"),
    ];
    for (const a of answers) for (const s of strings(a.body)) for (const w of MODEL_WORDS) expect(s.toLowerCase(), s).not.toContain(w);
  });

  it("the copy the phone DOES show carries no model wording (D10, second guard)", () => {
    const S = V3_STORED_EDITOR_LINES;
    const shown = [S.forced("regla", "domingo 8 · BGV"), S.reforced("regla", "domingo 8 · BGV"), S.baseline("regla", "domingo 8 · BGV"), S.songLeadGone("Noche", "Anel")];
    for (const s of shown) for (const w of MODEL_WORDS) expect(s.toLowerCase(), s).not.toContain(w);
  });
});

/** Every code, typed against the unions: a code added to either one fails `tsc` here until listed. */
const REPLAY_CODES: Record<ReplayCode, true> = {
  unknown_service: true, column_not_created: true, unknown_row: true, row_not_on_column: true, already_in_cell: true,
  member_not_in_cell: true, member_not_eligible: true, same_category_double: true, same_seat: true, hard_rule: true,
  cell_limit: true, too_many_edits: true, judge_disagreement: true, server_error: true,
};
const JUDGE_CODES: Record<JudgeCode, true> = {
  not_editable: true, unknown_service: true, date_changed: true, type_changed: true, header_invalid: true, past_counts: true,
  unknown_row: true, already_in_cell: true, member_not_eligible: true, same_category_double: true, cell_limit: true,
  judge_disagreement: true, server_error: true, date_invalid: true, row_exists: true,
};

describe("the contract fixture native/contract/team-edit-bodies.json (D8, D10)", () => {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../native/contract/team-edit-bodies.json");
  const fixture = JSON.parse(readFileSync(file, "utf8")) as {
    service: string;
    checkBodies: Array<{ name: string; body: unknown }>;
    editorCheck: Record<string, unknown>;
    checkAnswer: Record<string, unknown>;
    saveBody: unknown;
    saveAnswer: Record<string, unknown>;
    replayCodes: string[];
    judgeCodes: string[];
  };

  it("every check body passes the editor's schema and the door's narrowing", () => {
    for (const c of fixture.checkBodies) {
      const parsed = CHECK_SERVICE_EDITS_APP_INPUT.safeParse(c.body);
      expect(parsed.success, c.name).toBe(true);
      if (parsed.success) expect(teamEditCheckIssues(parsed.data, fixture.service), c.name).toEqual([]);
    }
  });

  it("the door turns the editor's check into the answer the iPhone decodes", () => {
    const out = appTeamEditAnswer({ content: [{ type: "text", text: "" }], structuredContent: fixture.editorCheck }, fixture.service, "check");
    expect(out).toEqual({ status: 200, body: fixture.checkAnswer });
  });

  it("the save body is the answer's changes as they came, and the door takes it", () => {
    expect(fixture.saveBody).toEqual({ month: fixture.checkAnswer.month, changes: fixture.checkAnswer.changes });
    const parsed = SAVE_SERVICE_EDITS_INPUT.safeParse(fixture.saveBody);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(teamEditSaveIssues(parsed.data, fixture.service)).toEqual([]);
    const out = appTeamEditAnswer({ content: [{ type: "text", text: V3_STORED_EDITOR_LINES.savedHead }], structuredContent: fixture.saveAnswer }, fixture.service, "save");
    expect(out).toEqual({ status: 200, body: fixture.saveAnswer });
  });

  it("lists every refusal code the editor answers, for the iPhone's copy table", () => {
    expect([...fixture.replayCodes].sort()).toEqual(Object.keys(REPLAY_CODES).sort());
    expect([...fixture.judgeCodes].sort()).toEqual(Object.keys(JUDGE_CODES).sort());
  });
});
