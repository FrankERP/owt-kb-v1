// The native app's «Editar la propuesta» (A-M2, spec
// `docs/superpowers/specs/2026-12-05-native-edit-month-proposal-design.md`): the door-side rules
// around the chat card's proposal editor (`app/mcp/tools/proposalEditor.ts`), which judges and saves.
// Pure: the two doors (`appProposalEditDoor.ts`) parse, call the editor, then call these.
//
// D2 — the narrowing. The phone edits ONE planned service of the proposal: place, clear and
//   exchange inside it, at most 40 edits. A move, another service or a second change is refused at
//   the door, before the editor reads anything. The editor still judges everything it judges for
//   the card.
// D3 — the answers, in A-W4's wire (`TeamCheckAnswer`), which the phone already decodes. The
//   editor's text is written for a model, so it never reaches the phone; neither do lineage ids,
//   `successor`, member ids or rule keys. The check's `changes` are built HERE, by comparing the
//   service in the answer's board with the same service in the proposal as saved (D4).

import { createHash } from "node:crypto";

import type { CallToolResult } from "@modelcontextprotocol/server";
import { V3_STORED_EDITOR_LINES } from "@/app/components/admin/v3Copy";
import type { CheckProposalEditsArgs, SaveProposalEditsArgs } from "@/app/mcp/tools/proposalEditor";
import { TEAM_EDIT_MAX_EDITS, phoneMonthCheck, phoneRefusal } from "./appTeamEdit";
import { waiverList, type AppMonthAnswer } from "./appMonthPlan";

export type ProposalTokenEdit = CheckProposalEditsArgs["edits"][number];
export type ProposalConfirmKey = NonNullable<SaveProposalEditsArgs["confirms"]>[number];

export interface AppProposalCheckArgs {
  proposal: string;
  service: string;
  edits: ProposalTokenEdit[];
  seat?: { service: string; row: string };
}

export interface AppProposalChange {
  service: string;
  edits: ProposalTokenEdit[];
  confirms?: ProposalConfirmKey[];
  lines?: string[];
  diff?: unknown;
}

export interface AppProposalSaveArgs {
  proposal: string;
  service: string;
  changes: AppProposalChange[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const objs = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);

// ── D2: the narrowing ────────────────────────────────────────────────────────

/** Why an edit list is outside one service's scope; empty when it is inside. */
export function proposalEditIssues(edits: readonly ProposalTokenEdit[], service: string): string[] {
  const issues = new Set<string>();
  if (edits.length > TEAM_EDIT_MAX_EDITS) issues.add("edits");
  for (const e of edits) {
    switch (e.op) {
      case "place":
      case "clear":
        if (e.service !== service) issues.add("service");
        break;
      case "exchange":
        if (e.a.service !== service || e.b.service !== service) issues.add("service");
        break;
      case "move":
        issues.add("op");
        break;
    }
  }
  return [...issues];
}

export function proposalCheckIssues(args: AppProposalCheckArgs): string[] {
  const issues = proposalEditIssues(args.edits, args.service);
  if (args.seat && args.seat.service !== args.service) issues.push("seat");
  return issues;
}

/** The save body: exactly one change, for `service`, its edits narrowed as the check's (D3). */
export function proposalSaveIssues(args: AppProposalSaveArgs): string[] {
  if (args.changes.length !== 1) return ["changes"];
  const [change] = args.changes;
  if (change.service !== args.service) return ["service"];
  if (change.edits.length === 0) return ["edits"];
  return proposalEditIssues(change.edits, args.service);
}

/** The same body always carries the same `saveId`, so «Guardar de nuevo» finds a lost first save (D3). */
export function proposalSaveId(args: AppProposalSaveArgs): string {
  const [change] = args.changes;
  const digest = createHash("sha256")
    .update(JSON.stringify([args.proposal, args.service, change.edits, change.confirms ?? []]))
    .digest("hex");
  return `app-${digest.slice(0, 40)}`;
}

/** The row the base check names (D4) and the replay completion names (A3): the first edit's. */
export function firstEditRow(edits: readonly ProposalTokenEdit[]): string | null {
  const first = edits[0];
  if (!first) return null;
  if (first.op === "exchange") return first.a.row;
  if (first.op === "move") return first.from.row;
  return first.row;
}

// ── The board ────────────────────────────────────────────────────────────────

interface MemberView {
  token: string;
  name: string;
  unavailable: boolean;
}
interface SeatView {
  row: string;
  label: string;
  target: number | null;
  members: MemberView[];
}
export interface ProposalServiceView {
  service: string;
  label: string;
  date: string;
  type: string;
  editable: boolean;
  seats: SeatView[];
}

function seatViews(v: unknown): SeatView[] {
  return objs(v).map((s) => ({
    row: str(s.row) ?? "",
    label: str(s.label) ?? "",
    target: typeof s.target === "number" ? s.target : null,
    members: objs(s.members).map((m) => ({ token: str(m.token) ?? "", name: str(m.name) ?? "", unavailable: m.unavailable === true })),
  }));
}

/** Every service of an editor answer's `board`, copied by name. */
export function boardServices(content: Obj): ProposalServiceView[] {
  return objs(content.board).map((s) => ({
    service: str(s.service) ?? "",
    label: str(s.label) ?? "",
    date: str(s.date) ?? "",
    type: str(s.type) ?? "",
    editable: s.editable === true,
    seats: seatViews(s.seats),
  }));
}

/** The one service the phone edits, when it is in the board AND editable (D3: else 404). */
export function editableService(content: Obj, service: string): ProposalServiceView | null {
  const found = boardServices(content).find((s) => s.service === service);
  return found && found.editable ? found : null;
}

// ── D3: changes and warnings ─────────────────────────────────────────────────

export interface ProposalChange {
  service: string;
  lines: string[];
  diff: { added: Array<{ row: string; member: string }>; removed: Array<{ row: string; member: string }> };
  edits: ProposalTokenEdit[];
  confirms: ProposalConfirmKey[];
}

/**
 * The check's one change: who enters and leaves each row, base (the proposal as saved) against the
 * answer's board. `[]` when nothing differs — no edits, or edits that cancel out (place then clear):
 * A-W4's «no change», so «Guardar» stays off and no revision is spent (D3, D4).
 */
export function proposalChanges(input: {
  base: ProposalServiceView;
  after: ProposalServiceView;
  edits: ProposalTokenEdit[];
  confirms: ProposalConfirmKey[];
}): ProposalChange[] {
  const { base, after } = input;
  const added: Array<{ row: string; member: string }> = [];
  const removed: Array<{ row: string; member: string }> = [];
  const lines: string[] = [];
  const rows = [...new Set([...after.seats.map((s) => s.row), ...base.seats.map((s) => s.row)])];
  for (const row of rows) {
    const was = base.seats.find((s) => s.row === row)?.members ?? [];
    const now = after.seats.find((s) => s.row === row)?.members ?? [];
    const wasTokens = new Set(was.map((m) => m.token));
    const nowTokens = new Set(now.map((m) => m.token));
    const enters = now.filter((m) => !wasTokens.has(m.token));
    const leaves = was.filter((m) => !nowTokens.has(m.token));
    if (!enters.length && !leaves.length) continue;
    for (const m of enters) added.push({ row, member: m.token });
    for (const m of leaves) removed.push({ row, member: m.token });
    const label = after.seats.find((s) => s.row === row)?.label ?? base.seats.find((s) => s.row === row)?.label ?? row;
    lines.push(V3_STORED_EDITOR_LINES.seatChange(after.label, label, enters.map((m) => m.name), leaves.map((m) => m.name)));
  }
  if (!added.length && !removed.length) return [];
  return [{ service: after.service, lines, diff: { added, removed }, edits: input.edits, confirms: input.confirms }];
}

/** `rules.diff`'s keys as the editor gave them: what the save confirms (ADR-0062 A5). */
export function confirmKeys(content: Obj): ProposalConfirmKey[] {
  const rules = isObj(content.rules) ? content.rules : {};
  return objs(rules.diff).map((f) => ({
    kind: f.kind as ProposalConfirmKey["kind"],
    rule: str(f.rule) ?? "",
    service: str(f.service) ?? "",
    row: typeof f.row === "string" ? f.row : null,
    members: Array.isArray(f.members) ? f.members.filter((m): m is string => typeof m === "string") : [],
  }));
}

/**
 * The strip under the board: every finding the save would confirm (`rules.diff`) and every one the
 * edit made appear (`rules.appeared`), wherever they are, plus the solver's own findings on this
 * service — each as «where: sentence» (D3).
 */
export function proposalWarnings(content: Obj, service: string): Array<{ service: string; sentence: string; confirm?: true }> {
  const rules = isObj(content.rules) ? content.rules : {};
  const line = (f: Obj) => ({ service: str(f.service) ?? "", sentence: `${str(f.where) ?? ""}: ${str(f.sentence) ?? ""}` });
  return [
    // `confirm`: what the save confirms, so «Guardar» lists exactly these (A2).
    ...objs(rules.diff).map((f) => ({ ...line(f), confirm: true as const })),
    ...objs(rules.appeared).map(line),
    ...objs(rules.solver).filter((f) => f.service === service).map(line),
  ];
}

// ── D3: refusals ─────────────────────────────────────────────────────────────

/** `{ refused, code, detail?, retry? }` — never `successor`, `next` or the editor's lines. */
export function proposalRefusalBody(sc: Obj): Obj {
  const out: Obj = { refused: true, code: str(sc.code) ?? "unknown" };
  if (typeof sc.detail === "string") out.detail = sc.detail;
  if (typeof sc.retry === "boolean") out.retry = sc.retry;
  return out;
}

const UNAVAILABLE: AppMonthAnswer = { status: 503, body: { error: "unavailable" } };
const OUTCOME_UNKNOWN: AppMonthAnswer = { status: 200, body: { refused: true, code: "outcome_unknown" } };
const NOT_FOUND: AppMonthAnswer = { status: 404, body: { error: "not_found" } };

/** A result the editor answered (a throw is returned with no `structuredContent`). */
export function contentOf(result: CallToolResult): Obj | null {
  return isObj(result.structuredContent) ? result.structuredContent : null;
}

export const isRefused = (sc: Obj) => sc.ok !== true;
export const isSuperseded = (sc: Obj) => isRefused(sc) && sc.code === "stale_revision" && sc.detail === "superseded";

/**
 * The check door's answer. `base` is the service as the proposal stores it (D4), or null for a call
 * with no `changes` to build (no edits, or a candidate check, A4).
 */
export function proposalCheckAnswer(result: CallToolResult, args: AppProposalCheckArgs, base: ProposalServiceView | null): AppMonthAnswer {
  const sc = contentOf(result);
  if (!sc) return UNAVAILABLE;
  if (isRefused(sc)) return { status: 200, body: proposalRefusalBody(sc) };
  const service = editableService(sc, args.service);
  if (!service) return NOT_FOUND;
  const body: Obj = {
    ok: true,
    board: objs(sc.board).filter((s) => s.service === args.service),
    changes: base ? proposalChanges({ base, after: service, edits: args.edits, confirms: confirmKeys(sc) }) : [],
    warnings: proposalWarnings(sc, args.service),
  };
  if (Array.isArray(sc.candidates)) body.candidates = sc.candidates;
  if ("refusal" in sc) body.refusal = phoneRefusal(sc.refusal);
  if ("monthCheck" in sc) body.monthCheck = phoneMonthCheck(sc.monthCheck);
  return { status: 200, body };
}

/** A refused base check (D4): its refusal, a throw, or a service the phone may not edit. */
export function baseCheckFailure(result: CallToolResult, service: string): AppMonthAnswer | null {
  const sc = contentOf(result);
  if (!sc) return UNAVAILABLE;
  if (isRefused(sc)) return { status: 200, body: proposalRefusalBody(sc) };
  return editableService(sc, service) ? null : NOT_FOUND;
}

// ── D3: the save ─────────────────────────────────────────────────────────────

/** The saved board in the solve's shape plus `id`: one entry per service, people by name (D3). */
export function savedServices(content: Obj): Obj[] {
  return boardServices(content).map((s) => {
    const names = (row: string) => s.seats.find((x) => x.row === row)?.members.map((m) => m.name) ?? [];
    const bySeat = (prefix: string) =>
      s.seats.filter((x) => x.row.startsWith(prefix)).flatMap((x) => x.members.map((m) => ({ seat: x.label, person: m.name })));
    return {
      id: s.service,
      service: s.label,
      date: s.date,
      type: s.type,
      planned: s.editable,
      lead: names("lead"),
      bgv: names("bgv"),
      coro: names("coro"),
      instruments: bySeat("instrumento:"),
      foh: bySeat("foh:"),
    };
  });
}

/** A replay completion's waivers: `rules.waivers` mapped as `waiverItems` maps them (D3). */
export function waiversFromRules(content: Obj): Array<{ service: string; members: string[]; rule: string }> {
  const rules = isObj(content.rules) ? content.rules : {};
  return objs(rules.waivers).map((w) => ({
    service: str(w.where) ?? "",
    members: Array.isArray(w.names) ? w.names.filter((n): n is string => typeof n === "string") : [],
    rule: str(w.sentence) ?? "",
  }));
}

/** The editor's refusal of a save, for the phone: `needs_confirmation` / `stale_check` keep their sentences. */
export function saveRefusalAnswer(sc: Obj): AppMonthAnswer {
  if (sc.code === "server_error" && sc.detail === "unknown") return OUTCOME_UNKNOWN;
  const body = proposalRefusalBody(sc);
  if (sc.detail === "needs_confirmation" || sc.detail === "stale_check") {
    body.diff = objs(sc.diff).map((f) => ({ sentence: str(f.sentence) ?? "" }));
  }
  return { status: 200, body };
}

/** A fresh save's answer (the editor answered its board and waivers). */
export function freshSaveAnswer(sc: Obj): AppMonthAnswer {
  return {
    status: 200,
    body: {
      ok: true,
      proposal: str(sc.proposal) ?? "",
      revision: typeof sc.revision === "number" ? sc.revision : 0,
      expiresAt: str(sc.expiresAt) ?? "",
      checked: sc.checked === true,
      services: savedServices(sc),
      waivers: waiverList(sc.waivers),
    },
  };
}

/**
 * A replayed save completed by a no-edit check on the child (D3): the child's board and waivers.
 * A child that was itself superseded, started or expired answers that refusal; anything else
 * unreadable is `outcome_unknown`, and the phone sends the same body again.
 */
export function replayedSaveAnswer(saved: Obj, completion: CallToolResult): AppMonthAnswer {
  const sc = contentOf(completion);
  if (!sc) return OUTCOME_UNKNOWN;
  if (isRefused(sc)) {
    return sc.code === "stale_revision" || sc.code === "not_found" ? { status: 200, body: proposalRefusalBody(sc) } : OUTCOME_UNKNOWN;
  }
  return {
    status: 200,
    body: {
      ok: true,
      proposal: str(saved.proposal) ?? "",
      revision: typeof saved.revision === "number" ? saved.revision : 0,
      expiresAt: str(saved.expiresAt) ?? "",
      checked: saved.checked === true,
      services: savedServices(sc),
      waivers: waiversFromRules(sc),
    },
  };
}

export { OUTCOME_UNKNOWN as PROPOSAL_OUTCOME_UNKNOWN };
