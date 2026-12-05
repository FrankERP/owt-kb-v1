// The native app's «Editar equipo» (A-W4, spec `docs/superpowers/specs/2026-12-02-native-team-edit-design.md`):
// the door-side rules around the chat card's server editor (`app/mcp/tools/serviceEditor.ts`), which
// judges and saves. Pure: the two doors parse with the editor's own zod schemas, then call these.
//
// D4 — the narrowing. The phone edits ONE service: place, clear and exchange inside it. A move, a
//   header edit, another service, a second change or a unit other than `[roleId]` is refused at the
//   door, before the editor reads anything. The editor still judges everything it judges for the chat.
// D5 / D10 — the answer. The editor's text is written for a model (it names tools, «la tarjeta», «el
//   chat»), so `lines` never reaches the phone, and neither does a sentence the phone does not show.
//   The board and the warnings are narrowed to the one service. A save whose text says the notices
//   could not be confirmed carries `noticesUnconfirmed` (compared with the copy constant itself).
//   An editor throw is a 503 on the check, and `outcome_unknown` on the save: the phone repeats
//   the same body, which the editor recognises as «ya estaba» for whatever landed.

import type { CallToolResult } from "@modelcontextprotocol/server";
import { V3_STORED_EDITOR_LINES } from "@/app/components/admin/v3Copy";
import type { CheckServiceEditsAppArgs, SaveServiceEditsArgs } from "@/app/mcp/tools/serviceEditor";

/** At most this many edits in one check: one service has about fifteen seats (D4). */
export const TEAM_EDIT_MAX_EDITS = 40;

/** The replay refusals whose sentence is the planner's own reason about a person or a rule (D10). */
const HUMAN_REFUSAL_CODES = new Set(["hard_rule", "same_category_double", "member_not_eligible"]);

/** Why a check body is outside the phone's one-service scope; empty when it is inside. */
export function teamEditCheckIssues(args: CheckServiceEditsAppArgs, roleId: string): string[] {
  const issues = new Set<string>();
  // A-M3 D4i: a header date/confirms, a row, or a month-only lookup never reaches this door (its
  // schema refuses them); refused here too, as a second line.
  const extra = args as Record<string, unknown>;
  if (["targets", "fill", "copy", "incoming"].some((k) => extra[k] !== undefined)) issues.add("op");
  if (args.edits.length > TEAM_EDIT_MAX_EDITS) issues.add("edits");
  for (const e of args.edits) {
    switch (e.op) {
      case "place":
      case "clear":
        if (e.service !== roleId) issues.add("service");
        break;
      case "exchange":
        if (e.a.service !== roleId || e.b.service !== roleId) issues.add("service");
        break;
      case "move":
      case "header":
        issues.add("op");
        break;
      default:
        // A-M3 D4i: an op this door never offered (a future one) is refused until it opts in.
        issues.add("op");
        break;
    }
  }
  if (args.seat && args.seat.service !== roleId) issues.add("seat");
  return [...issues];
}

/** Why a save body is outside the phone's one-service scope; empty when it is inside. */
export function teamEditSaveIssues(args: SaveServiceEditsArgs, roleId: string): string[] {
  if (args.changes.length !== 1) return ["changes"];
  const [change] = args.changes;
  const issues: string[] = [];
  if (change.service !== roleId) issues.push("service");
  if (change.unit.length !== 1 || change.unit[0] !== roleId) issues.push("unit");
  return issues;
}

export interface TeamEditAnswer {
  status: number;
  body: Record<string, unknown>;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function textLines(result: CallToolResult): string[] {
  const content = Array.isArray(result.content) ? result.content : [];
  return content.flatMap((c) => (isRecord(c) && c.type === "text" && typeof c.text === "string" ? c.text.split("\n") : []));
}

/** A prompt keeps only its rule sentences: the rule ids and kinds are the card's, never the phone's. */
function phonePrompt(prompt: unknown): unknown {
  if (!isRecord(prompt) || !Array.isArray(prompt.rules)) return prompt;
  return { rules: prompt.rules.filter(isRecord).map((r) => ({ sentence: r.sentence })) };
}

/** A refusal keeps its sentence only when the phone shows it (D10); its prompt's rule sentences stay. */
export function phoneRefusalOf(refusal: unknown, human: ReadonlySet<string>): unknown {
  if (!isRecord(refusal)) return refusal;
  const rest = { ...refusal };
  if ("prompt" in rest) rest.prompt = phonePrompt(rest.prompt);
  if (!(typeof refusal.code === "string" && human.has(refusal.code))) delete rest.sentence;
  return rest;
}

export const phoneRefusal = (refusal: unknown): unknown => phoneRefusalOf(refusal, HUMAN_REFUSAL_CODES);

/**
 * Only what the phone shows of the month check: whether it ran, and the rules the month breaks; the
 * month door (A-M3 D5) also keeps the per-service and fairness lines, which name no tool.
 */
export function phoneMonthCheckOf(check: unknown, month: boolean): unknown {
  if (!isRecord(check)) return check;
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  return {
    checked: check.checked === true,
    rules: list(check.rules),
    ...(month ? { services: list(check.services), fairness: list(check.fairness) } : {}),
  };
}

export const phoneMonthCheck = (check: unknown): unknown => phoneMonthCheckOf(check, false);

/** The door's answer for one editor result (D5). */
export function appTeamEditAnswer(result: CallToolResult, roleId: string, kind: "check" | "save"): TeamEditAnswer {
  const content = result.structuredContent;
  if (!isRecord(content)) {
    return kind === "check"
      ? { status: 503, body: { error: "unavailable" } }
      : { status: 200, body: { refused: true, code: "outcome_unknown" } };
  }
  const body: Record<string, unknown> = { ...content };
  delete body.lines;
  if (Array.isArray(body.board)) {
    const mine = body.board.filter((s) => isRecord(s) && s.service === roleId);
    if (!mine.length) return { status: 404, body: { error: "not_found" } };
    body.board = mine;
  }
  if (Array.isArray(body.warnings)) body.warnings = body.warnings.filter((w) => isRecord(w) && w.service === roleId);
  if ("refusal" in body) body.refusal = phoneRefusal(body.refusal);
  if ("monthCheck" in body) body.monthCheck = phoneMonthCheck(body.monthCheck);
  if (kind === "save" && textLines(result).includes(V3_STORED_EDITOR_LINES.noticesUnknown)) body.noticesUnconfirmed = true;
  return { status: 200, body };
}
