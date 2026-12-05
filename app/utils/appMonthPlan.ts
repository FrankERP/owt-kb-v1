// The native app's «Generar mes» answers (A-M1, spec `2026-12-04-native-generate-month-design.md` D4):
// `solve_month`'s and `apply_schedule`'s `CallToolResult` turned into the two doors' JSON. Pure.
//
// The tools' `text` is NEVER forwarded: it is written for a model and names tools and calls
// («llama apply_schedule», «vuelve a correr solve_month»; `V3_CONNECTOR_LINES`). The phone gets
// structured fields only, copied by name — never a spread of `structuredContent` — and words its own
// screens (D6). The lines it does receive are the browser's own (`runLine`, `stages`, `notices`,
// `reasons`, a preflight reason, a special's refusal) and a refused row's seat-clash sentences.
//
// Nothing here carries a member id, a role id or a rule key: the tools already answer people by
// name, services by label and date (key hygiene, `reports.ts`).

import type { CallToolResult } from "@modelcontextprotocol/server";

export interface AppMonthAnswer {
  status: number;
  body: Record<string, unknown>;
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const objs = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);

function seatList(v: unknown): Array<{ seat: string; person: string }> {
  return objs(v).flatMap((s) => {
    const seat = str(s.seat);
    const person = str(s.person);
    return seat !== undefined && person !== undefined ? [{ seat, person }] : [];
  });
}

/** Copies `code`, `detail`, `retry` and the named extras of a refusal, and nothing else. */
function refusal(sc: Obj, extras: readonly string[]): Obj {
  const out: Obj = { refused: true, code: str(sc.code) ?? "unknown" };
  if (typeof sc.detail === "string") out.detail = sc.detail;
  if (typeof sc.retry === "boolean") out.retry = sc.retry;
  for (const key of extras) {
    if (key === "reasons" && Array.isArray(sc.reasons)) out.reasons = strs(sc.reasons);
    if (key === "next" && typeof sc.next === "string") out.next = sc.next;
    // A-M2 D5: apply's «repeat these waivers», the same three strings, nothing else of the item.
    if (key === "expectedWaivers" && Array.isArray(sc.expectedWaivers)) out.expectedWaivers = waiverList(sc.expectedWaivers);
  }
  return out;
}

/** A waiver as `apply_schedule` compares it (Q1): `{ service, members, rule }`, copied by name. */
export function waiverList(v: unknown): Array<{ service: string; members: string[]; rule: string }> {
  return objs(v).map((w) => ({ service: str(w.service) ?? "", members: strs(w.members), rule: str(w.rule) ?? "" }));
}

export function solveServices(v: unknown): Obj[] {
  return objs(v).map((s) => ({
    // A-M2 D3: the proposal editor's name for the service (the draft's `localId`); absent on an
    // answer without it, so the phone shows no «Editar».
    ...(typeof s.id === "string" ? { id: s.id } : {}),
    service: str(s.service) ?? "",
    date: str(s.date) ?? "",
    type: str(s.type) ?? "",
    planned: s.planned === true,
    lead: strs(s.lead),
    bgv: strs(s.bgv),
    coro: strs(s.coro),
    instruments: seatList(s.instruments),
    foh: seatList(s.foh),
  }));
}

/** `solve_month` → `POST /api/app/v1/admin/month-plans` (D4). */
export function appMonthSolveAnswer(result: CallToolResult): AppMonthAnswer {
  const sc = result.structuredContent;
  // The tool threw: nothing reachable was stored (an orphan, if any, has a handle nobody holds).
  if (!isObj(sc)) return { status: 503, body: { error: "unavailable" } };
  if (sc.ok !== true) return { status: 200, body: refusal(sc, ["reasons"]) };

  const services = solveServices(sc.services);
  const proposal = str(sc.proposal) ?? null;
  const outcome = proposal ? "stored" : services.some((s) => s.planned === true) ? "store_failed" : "nothing_to_create";
  return {
    status: 200,
    body: {
      ok: true,
      outcome,
      proposal,
      expiresAt: proposal ? (str(sc.expiresAt) ?? null) : null,
      months: strs(sc.months),
      runLine: str(sc.runLine) ?? "",
      stages: strs(sc.stages),
      notices: strs(sc.notices),
      services,
      unfilled: objs(sc.unfilled).map((u) => ({ service: str(u.service) ?? "", seat: str(u.seat) ?? "" })),
      refusedSpecials: objs(sc.refusedSpecials).map((r) => ({ date: str(r.date) ?? "", name: str(r.name) ?? "", reason: str(r.reason) ?? "" })),
      leftOut: objs(sc.leftOut).map((l) => ({ service: str(l.service) ?? "", reasons: strs(l.reasons) })),
      unavailability: objs(sc.unavailability).map((u) => ({ name: str(u.name) ?? "", date: str(u.date) ?? "", service: str(u.service) ?? "" })),
      fairness: objs(sc.fairness).map((p) => ({
        name: str(p.name) ?? "",
        tabs: objs(p.tabs).map((t) => ({
          tab: str(t.tab) ?? "",
          enEstePlan: typeof t.enEstePlan === "number" ? t.enEstePlan : 0,
          queda: str(t.queda) ?? "",
        })),
      })),
    },
  };
}

const APPLY_STATUSES = new Set(["created", "already", "deleted", "modified", "refused", "unknown", "pending", "blocked", "not_planned"]);

/** `apply_schedule` → `POST /api/app/v1/admin/month-plans/apply` (D4). */
export function appMonthApplyAnswer(result: CallToolResult): AppMonthAnswer {
  const sc = result.structuredContent;
  // The tool threw: a repeat with the same proposal is safe in every phase (receipts), so the
  // phone treats it as a lost answer (D5).
  if (!isObj(sc)) return { status: 200, body: { refused: true, code: "outcome_unknown" } };
  if (sc.ok !== true) return { status: 200, body: refusal(sc, ["next", "expectedWaivers"]) };

  const body: Obj = {
    ok: true,
    complete: sc.complete === true,
    months: strs(sc.months),
    services: objs(sc.services).map((r) => {
      const status = str(r.status) ?? "unknown";
      const row: Obj = {
        month: str(r.month) ?? "",
        service: str(r.service) ?? "",
        date: str(r.date) ?? "",
        status: APPLY_STATUSES.has(status) ? status : "unknown",
      };
      // A refused row: its code, and a seat clash's sentences (names and seats only, ADR-0078).
      // Never `detail`: `serviceRefusalLine` is the chat's copy and can name tools («get_service»).
      if (status === "refused") {
        if (typeof r.code === "string") row.code = r.code;
        if (typeof r.clash === "string" && r.clash) row.clash = r.clash;
      }
      return row;
    }),
  };
  // Absent from phase 2's «nothing pending» answer; the phone decodes both as optional.
  if (typeof sc.recordsSaved === "boolean") body.recordsSaved = sc.recordsSaved;
  if (typeof sc.next === "string") body.next = sc.next;
  if (typeof sc.retry === "boolean") body.retry = sc.retry;
  return { status: 200, body };
}
