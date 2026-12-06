// The native app's «Editar mes» for a SAVED month (A-M3, spec
// `docs/superpowers/specs/2026-12-05-native-edit-month-design.md`): the door-side rules around the
// saved-month editor (`app/mcp/tools/serviceEditor.ts`) and the four writers the month's actions
// reach (create, swap, deletes, the fairness record). Pure: the doors parse, read and call; this
// module narrows the bodies (D3) and turns every answer into what the phone reads (D5).
//
// D5 — the answers. The editor's and the tools' text is written for a model (it names tools, «la
// tarjeta», «el chat»), so `lines` never reaches the phone, and a refusal keeps its sentence only
// when the phone shows it. A throw is a 503 on a read-only door and `outcome_unknown` on a writing
// one: the phone then repeats the same body (save, create, delete) or re-reads (swap, register).
//
// The fairness projection (D5, D11) keeps ADR-0091's «no member id on the wire»: every row of
// `tabRows` with its member id replaced by the month's member token, nothing else dropped.

import type { CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";

import { V3_STORED_EDITOR_LINES } from "@/app/components/admin/v3Copy";
import type { SolverConfig } from "@/app/components/admin/plannerModel";
import {
  TABS,
  cadenceLine,
  chipText,
  onScreenCountedSundays,
  resolverLines,
  tabRows,
  windowSpan,
  type PreviewRow,
} from "@/app/components/admin/fairnessPreviewModel";
import { ledgerDiagnosticsLines } from "@/app/components/admin/v3Equidad";
import { resolveMonthEligibility, type EligibilityMember, type EligibilityResult } from "@/app/utils/fairnessEligibility";
import { RECORD_LIMITS, monthIndex, shiftMonth, type FairnessLedgerResponse } from "@/app/utils/fairnessVocabulary";
import { phoneMonthCheckOf, phoneRefusalOf } from "@/app/utils/appTeamEdit";


const MONTH = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

/** D2: «Intercambiar»; the door takes `month` off and parses the rest with the tool's own schema. */
export const APP_MONTH_SWAP_INPUT = z.object({ month: MONTH }).passthrough();
/** D3: «Limpiar mes» deletes the month's set; `services` is not accepted, `include` is required. */
export const APP_MONTH_DELETES_CHECK_INPUT = z.object({ month: MONTH, include: z.enum(["drafts", "all"]) }).strict();
/** D11: the server builds the body; the phone sends only the month and the record revision it saw. */
export const APP_FAIRNESS_REGISTER_INPUT = z.object({ month: MONTH, expectedRev: z.string().min(1).max(64).nullable() }).strict();

/** The replay and judge refusals whose sentence the phone shows (D5): a person, a rule, a date, a row. */
export const MONTH_HUMAN_REFUSAL_CODES = new Set(["hard_rule", "same_category_double", "member_not_eligible", "date_invalid", "row_exists"]);

// ── D3: the narrowings ──────────────────────────────────────────────────────

/** Why a month check body is outside the door's scope (D3, D4l); empty when it is inside. */
export function monthCheckIssues(args: {
  edits: ReadonlyArray<{ op: string; service?: string; date?: string }>;
  seat?: unknown;
  targets?: unknown;
  fill?: unknown;
  copy?: unknown;
  incoming?: readonly string[];
}): string[] {
  const issues: string[] = [];
  if ([args.seat, args.targets, args.fill, args.copy].filter((x) => x !== undefined).length > 1) issues.push("modes");
  if (args.incoming?.length) {
    const [id] = args.incoming;
    const only = args.edits.length === 1 && args.edits[0].op === "header" && args.edits[0].service === id && args.edits[0].date !== undefined;
    if (!only || args.seat || args.targets || args.fill || args.copy) issues.push("incoming");
  }
  return issues;
}

/** The phone's range of months: the current CDMX month to +3. */
export function inPhoneRange(month: string, todayIso: string): boolean {
  const first = todayIso.slice(0, 7);
  return month >= first && month <= shiftMonth(first, 3);
}

/** D3: «Nuevo servicio» on a date of the phone's range, today or later. */
export function createIssues(date: string, todayIso: string): string[] {
  return inPhoneRange(date.slice(0, 7), todayIso) && date >= todayIso ? [] : ["date"];
}

/** D3: both services of the body's month, and neither past (the two STORED dates). */
export function swapIssues(dates: ReadonlyArray<string | null>, month: string, todayIso: string): string[] {
  if (dates.length !== 2 || dates.some((d) => d === null)) return ["services"];
  return (dates as string[]).every((d) => d.slice(0, 7) === month && d >= todayIso) ? [] : ["services"];
}

// ── D5: the answers ─────────────────────────────────────────────────────────

export interface MonthEditAnswer {
  status: number;
  body: Record<string, unknown>;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function textLines(result: CallToolResult): string[] {
  const content = Array.isArray(result.content) ? result.content : [];
  return content.flatMap((c) => (isRecord(c) && c.type === "text" && typeof c.text === "string" ? c.text.split("\n") : []));
}

const unknownOutcome: MonthEditAnswer = { status: 200, body: { refused: true, code: "outcome_unknown" } };

/** The editor's check or save, for the phone (D5): A-W4's rules without the one-service narrowing. */
export function appMonthEditAnswer(result: CallToolResult, kind: "check" | "save"): MonthEditAnswer {
  const content = result.structuredContent;
  if (!isRecord(content)) return kind === "check" ? { status: 503, body: { error: "unavailable" } } : unknownOutcome;
  const body: Record<string, unknown> = { ...content };
  delete body.lines;
  if ("refusal" in body) body.refusal = phoneRefusalOf(body.refusal, MONTH_HUMAN_REFUSAL_CODES);
  if ("monthCheck" in body) body.monthCheck = phoneMonthCheckOf(body.monthCheck, true);
  if (kind === "save" && textLines(result).includes(V3_STORED_EDITOR_LINES.noticesUnknown)) body.noticesUnconfirmed = true;
  return { status: 200, body };
}

/** «Intercambiar» (D5): the tool's fresh revisions on success; a refusal by code; anything else unknown. */
export function appSwapAnswer(result: CallToolResult): MonthEditAnswer {
  const c = result.structuredContent;
  if (!isRecord(c)) return unknownOutcome;
  if (c.ok === true) {
    const fresh = Array.isArray(c.freshRevs) ? c.freshRevs.filter(isRecord) : [];
    return {
      status: 200,
      body: { ok: true, services: fresh.map((f) => ({ service: f.serviceId, ...(typeof f.rev === "string" ? { rev: f.rev } : {}) })) },
    };
  }
  if (c.refused === true && typeof c.code === "string" && c.code !== "unknown_outcome") {
    return { status: 200, body: { refused: true, code: c.code, ...(typeof c.detail === "string" ? { detail: c.detail } : {}), ...(typeof c.serviceId === "string" ? { service: c.serviceId } : {}) } };
  }
  return unknownOutcome;
}

/** «Nuevo servicio» (D5). */
export function appCreateAnswer(result: CallToolResult): MonthEditAnswer {
  const c = result.structuredContent;
  if (!isRecord(c)) return unknownOutcome;
  if (c.ok === true && (c.status === "created" || c.status === "already")) {
    return { status: 200, body: { status: c.status, ...(typeof c.service === "string" ? { service: c.service } : {}) } };
  }
  if (c.status === "unknown") return unknownOutcome;
  if (c.refused === true && typeof c.code === "string") {
    return { status: 200, body: { refused: true, code: c.code, ...(typeof c.detail === "string" ? { detail: c.detail } : {}) } };
  }
  return unknownOutcome;
}

/** «Limpiar mes» (D5): the check's list as is (its `line`s are human), the delete's statuses. */
export function appDeletesAnswer(result: CallToolResult, kind: "check" | "delete"): MonthEditAnswer {
  const c = result.structuredContent;
  if (!isRecord(c)) return kind === "check" ? { status: 503, body: { error: "unavailable" } } : unknownOutcome;
  const body: Record<string, unknown> = { ...c };
  delete body.lines;
  return { status: 200, body };
}

/** «Registrar elegibilidad» (D5, A9): the commit's outcome, or the resolver's refusal lines. */
export function appRegisterAnswer(
  outcome: { status: number; body: unknown } | { eligibility: string[] } | null,
): MonthEditAnswer {
  if (outcome === null) return unknownOutcome;
  if ("eligibility" in outcome) return { status: 200, body: { refused: "eligibility", lines: outcome.eligibility } };
  const body = isRecord(outcome.body) ? outcome.body : {};
  if (outcome.status === 200) {
    const months = Array.isArray(body.months) ? body.months.filter(isRecord) : [];
    const status = months[0]?.outcome;
    return { status: 200, body: { status: typeof status === "string" ? status : "unchanged" } };
  }
  const details = isRecord(body.details) ? body.details : {};
  const detail = typeof details.detail === "string" ? details.detail : typeof body.error === "string" ? body.error : "invalid_request";
  if (outcome.status >= 500) return unknownOutcome;
  return { status: 200, body: { refused: true, code: typeof body.error === "string" ? body.error : "conflict", detail } };
}

// ── D5/D11: the fairness projection ──────────────────────────────────────────

export interface FairnessRowView extends Omit<PreviewRow, "memberId"> {
  token: string;
}

/**
 * The «Equidad» sheet's data (D5): every tab's rows and the people out of the line, as `tabRows`
 * builds them with no v3 plan (the stored editor has none), «Mes por medio»'s cadence line on Dom
 * Lead from the resolver over the SAVED rules and members, and the facts UI-6 decides «Registrar»
 * on. Members are the month's tokens; the sentences name people, never ids.
 */
export function fairnessProjection(input: {
  month: string;
  ledger: FairnessLedgerResponse;
  config: SolverConfig;
  members: ReadonlyArray<EligibilityMember & { unavailableDates?: string[] }>;
  storedServices: ReadonlyArray<{ _type: string; date: string; countsForFairness?: boolean }>;
  tokenOf: (memberId: string) => string;
}) {
  const { month, ledger, tokenOf } = input;
  const resolved: EligibilityResult = resolveMonthEligibility({ month, config: input.config, members: [...input.members] });
  const countedSundays = onScreenCountedSundays(month, input.storedServices);
  const unavailable = new Map(input.members.map((m) => [m._id, (m.unavailableDates ?? []).map((d) => d.slice(0, 10))]));
  const horizon = ledger.horizon.find((h) => h.month === month) ?? null;
  const registrable =
    ledger.engine === "v3" &&
    monthIndex(month) >= monthIndex(ledger.currentMonth) &&
    monthIndex(month) <= monthIndex(ledger.currentMonth) + RECORD_LIMITS.monthsAhead;
  const view = ({ memberId, ...rest }: PreviewRow): FairnessRowView => ({ token: tokenOf(memberId), ...rest });
  const tabs = TABS.map(({ key, label }) => {
    const extra = key === "DL"
      ? (person: Parameters<typeof cadenceLine>[0]["person"]) =>
          cadenceLine({ person, response: ledger, month, resolved, countedSundays, liveUnavailable: unavailable.get(person.memberId) ?? [] }) ?? ""
      : () => "";
    const { rows, out } = tabRows(ledger, key, extra);
    return { tab: key, label, rows: rows.map(view), out: out.map(view) };
  });
  return {
    month,
    engine: ledger.engine,
    environment: ledger.environment,
    registrable,
    recordBinds: horizon?.recordBinds ?? false,
    record: horizon?.record ? { rev: horizon.record.rev, recordedAt: horizon.record.recordedAt } : null,
    storedServices: horizon?.storedServices ?? 0,
    recordsSince: ledger.recordsSince,
    balanceStart: ledger.balanceStart,
    span: windowSpan(ledger.window),
    chips: ledger.window.map((w) => chipText(w, ledger.balanceStart)),
    diagnostics: ledger.engine === "v3" ? ledgerDiagnosticsLines(ledger.diagnostics) : [],
    tabs,
  };
}

/** D11: the body the web panel builds, built here from the server's own reads; or the resolver's lines. */
export function registerBody(input: {
  month: string;
  config: SolverConfig;
  members: EligibilityMember[];
  expectedRev: string | null;
}): { ok: true; body: { months: unknown[] } } | { ok: false; lines: string[] } {
  const resolved = resolveMonthEligibility({ month: input.month, config: input.config, members: input.members });
  if (!resolved.ok) return { ok: false, lines: resolverLines(input.month, resolved) };
  return { ok: true, body: { months: [{ ...resolved.body, source: "manual", expectedRev: input.expectedRev }] } };
}
