// A-M3 «Editar mes» (spec 2026-12-05-native-edit-month-design.md D3, D5, D11): the doors' narrowings,
// the translation of each tool's answer for the iPhone, the Equidad projection, the register body, and
// the contract fixture `native/contract/month-edit-bodies.json` the XCTest decodes.
//
// The fixture is a GOLDEN of real outputs: `buildContract()` runs the real saved-month editor and the
// real delete tools over the editor suites' November world, through this module's translations, and
// the test asserts the committed file equals it. Regenerate after a deliberate wire change with
// `UPDATE_MONTH_CONTRACT=1 npx vitest run app/utils/__tests__/appMonthEdit.test.ts`, then update the
// XCTest if a shape moved.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import type { CallToolResult } from "@modelcontextprotocol/server";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

import { V3_STORED_EDITOR_LINES } from "@/app/components/admin/v3Copy";
import { figures, ledgerPerson, ledgerResponse, record, MEMBERS, config, restriction } from "@/app/components/admin/__tests__/v3Fixtures";
import { resolveMonthEligibility } from "@/app/utils/fairnessEligibility";
import { memberToken } from "@/app/mcp/monthProposals/memberTokens";
import { PRINCIPAL } from "@/app/mcp/tools/__tests__/monthToolFixtures";
import { MONTH, TOKEN_KEY, serviceWorld } from "@/app/mcp/tools/__tests__/serviceEditorFixtures";
import { deleteWorld } from "@/app/mcp/tools/__tests__/serviceDeleteFixtures";
import {
  APP_FAIRNESS_REGISTER_INPUT,
  APP_MONTH_DELETES_CHECK_INPUT,
  MONTH_HUMAN_REFUSAL_CODES,
  appCreateAnswer,
  appDeletesAnswer,
  appMonthEditAnswer,
  appRegisterAnswer,
  appSwapAnswer,
  createIssues,
  fairnessProjection,
  inPhoneRange,
  monthCheckIssues,
  registerBody,
  swapIssues,
} from "../appMonthEdit";

const { APP_MONTH_CHECK_INPUT, SAVE_SERVICE_EDITS_INPUT, checkServiceEditsAppResult, saveServiceEditsResult } = await import("@/app/mcp/tools/serviceEditor");
const { DELETE_SERVICES_INPUT, checkServiceDeletesResult, deleteServicesResult } = await import("@/app/mcp/tools/serviceDeletes");
const { CREATE_SERVICE_INPUT } = await import("@/app/mcp/tools/createService");
const { SWAP_ASSIGNMENT_INPUT } = await import("@/app/mcp/tools/swapAssignment");

const result = (structured: Record<string, unknown> | undefined, text = ""): CallToolResult => ({
  content: [{ type: "text", text }],
  ...(structured ? { structuredContent: structured } : {}),
});
const sc = (x: CallToolResult) => x.structuredContent as Record<string, unknown>;

/** Words that belong to the model's text, never to a phone screen (D10). */
const MODEL_WORDS = ["check_service_edits", "save_service_edits", "delete_services", "create_service", "swap_assignment", "get_integrity_queue", "llamada", "conector", "tarjeta", "chat", "freshrevs"];
const strings = (v: unknown): string[] =>
  typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.values(v).flatMap(strings) : [];
/** Member ids of the fixtures (`m-…`): never on the wire, only tokens. */
const MEMBER_ID = /^m-[a-z]+$/;

describe("the narrowings (D3)", () => {
  it("monthCheckIssues: one lookup at a time; an incoming service only with its one date edit", () => {
    expect(monthCheckIssues({ edits: [] })).toEqual([]);
    expect(monthCheckIssues({ edits: [], seat: {}, fill: {} })).toEqual(["modes"]);
    const date = { op: "header", service: "feb1", date: "2026-11-22" };
    expect(monthCheckIssues({ edits: [date], incoming: ["feb1"] })).toEqual([]);
    expect(monthCheckIssues({ edits: [date, date], incoming: ["feb1"] })).toEqual(["incoming"]);
    expect(monthCheckIssues({ edits: [{ op: "header", service: "feb1" }], incoming: ["feb1"] })).toEqual(["incoming"]);
    expect(monthCheckIssues({ edits: [{ ...date, service: "other" }], incoming: ["feb1"] })).toEqual(["incoming"]);
    expect(monthCheckIssues({ edits: [date], incoming: ["feb1"], targets: {} })).toEqual(["incoming"]);
  });

  it("inPhoneRange: this CDMX month to +3, across a year", () => {
    expect(inPhoneRange("2026-12", "2026-12-05")).toBe(true);
    expect(inPhoneRange("2027-03", "2026-12-05")).toBe(true);
    expect(inPhoneRange("2027-04", "2026-12-05")).toBe(false);
    expect(inPhoneRange("2026-11", "2026-12-05")).toBe(false);
  });

  it("createIssues: in range and today or later", () => {
    expect(createIssues("2026-12-05", "2026-12-05")).toEqual([]);
    expect(createIssues("2026-12-04", "2026-12-05")).toEqual(["date"]);
    expect(createIssues("2027-04-04", "2026-12-05")).toEqual(["date"]);
  });

  it("swapIssues: two stored dates, both of the month, neither past", () => {
    expect(swapIssues(["2026-12-06", "2026-12-13"], "2026-12", "2026-12-05")).toEqual([]);
    expect(swapIssues(["2026-12-06", null], "2026-12", "2026-12-05")).toEqual(["services"]);
    expect(swapIssues(["2026-12-06"], "2026-12", "2026-12-05")).toEqual(["services"]);
    expect(swapIssues(["2026-12-04", "2026-12-13"], "2026-12", "2026-12-05")).toEqual(["services"]);
    expect(swapIssues(["2026-12-06", "2027-01-03"], "2026-12", "2026-12-05")).toEqual(["services"]);
  });

  it("the door schemas: the deletes check takes no `services`; register takes a rev or null, nothing else", () => {
    expect(APP_MONTH_DELETES_CHECK_INPUT.safeParse({ month: MONTH, include: "all" }).success).toBe(true);
    expect(APP_MONTH_DELETES_CHECK_INPUT.safeParse({ month: MONTH, include: "all", services: ["x"] }).success).toBe(false);
    expect(APP_MONTH_DELETES_CHECK_INPUT.safeParse({ month: MONTH }).success).toBe(false);
    expect(APP_FAIRNESS_REGISTER_INPUT.safeParse({ month: MONTH, expectedRev: null }).success).toBe(true);
    expect(APP_FAIRNESS_REGISTER_INPUT.safeParse({ month: MONTH }).success).toBe(false);
    expect(APP_FAIRNESS_REGISTER_INPUT.safeParse({ month: MONTH, expectedRev: null, months: [] }).success).toBe(false);
  });
});

describe("the answers (D5)", () => {
  it("the editor's answer keeps a refusal's sentence only for the human codes, and never the model's lines", () => {
    const human = appMonthEditAnswer(result({ ok: true, refusal: { index: 0, code: "date_invalid", sentence: "Un domingo solo se puede pasar a otro domingo." } }), "check");
    expect(human.body.refusal).toEqual({ index: 0, code: "date_invalid", sentence: "Un domingo solo se puede pasar a otro domingo." });
    const other = appMonthEditAnswer(result({ ok: true, refusal: { code: "judge_disagreement", sentence: "El juez no coincide." } }), "check");
    expect(other.body.refusal).toEqual({ code: "judge_disagreement" });
    expect([...MONTH_HUMAN_REFUSAL_CODES].sort()).toEqual(["date_invalid", "hard_rule", "member_not_eligible", "row_exists", "same_category_double"]);
  });

  it("the month check keeps its per-service and fairness lines", () => {
    const out = appMonthEditAnswer(result({ ok: true, monthCheck: { checked: true, rules: ["r"], services: ["s"], fairness: ["f"], notes: ["n"] } }), "check");
    expect(out.body.monthCheck).toEqual({ checked: true, rules: ["r"], services: ["s"], fairness: ["f"] });
  });

  it("an editor throw is 503 on the check and «outcome unknown» on the save; unconfirmed notices are flagged", () => {
    expect(appMonthEditAnswer(result(undefined, "x"), "check")).toEqual({ status: 503, body: { error: "unavailable" } });
    expect(appMonthEditAnswer(result(undefined, "x"), "save")).toEqual({ status: 200, body: { refused: true, code: "outcome_unknown" } });
    const flagged = appMonthEditAnswer(result({ ok: true, services: [] }, V3_STORED_EDITOR_LINES.noticesUnknown), "save");
    expect(flagged.body.noticesUnconfirmed).toBe(true);
  });

  it("swap: the fresh revisions only; a refusal by code and service; else outcome_unknown", () => {
    const ok = appSwapAnswer(result({ ok: true, freshRevs: [{ serviceId: "a", rev: "r2" }, { serviceId: "b", changedAgainAfterSave: true, current: null }], services: [{ moved: {} }] }));
    expect(ok).toEqual({ status: 200, body: { ok: true, services: [{ service: "a", rev: "r2" }, { service: "b" }] } });
    expect(appSwapAnswer(result({ ok: true, freshRevs: null })).body).toEqual({ ok: true, services: [] });
    expect(appSwapAnswer(result({ refused: true, code: "stale_revision", detail: "x", serviceId: "a" })).body).toEqual({ refused: true, code: "stale_revision", detail: "x", service: "a" });
    expect(appSwapAnswer(result({ refused: true, code: "unknown_outcome" })).body).toEqual({ refused: true, code: "outcome_unknown" });
    expect(appSwapAnswer(result(undefined)).body).toEqual({ refused: true, code: "outcome_unknown" });
  });

  it("create: created or already with the service; unknown; a refusal by code", () => {
    expect(appCreateAnswer(result({ ok: true, status: "created", service: "s1" })).body).toEqual({ status: "created", service: "s1" });
    expect(appCreateAnswer(result({ ok: true, status: "already" })).body).toEqual({ status: "already" });
    expect(appCreateAnswer(result({ ok: false, status: "unknown", next: "repeat_same_call" })).body).toEqual({ refused: true, code: "outcome_unknown" });
    expect(appCreateAnswer(result({ refused: true, code: "ambiguous_target", detail: "exists" })).body).toEqual({ refused: true, code: "ambiguous_target", detail: "exists" });
  });

  it("deletes: the tool's structure without its lines; a throw is 503 on the check, unknown on the delete", () => {
    expect(appDeletesAnswer(result({ ok: true, deletes: [], lines: ["x"] }), "check").body).toEqual({ ok: true, deletes: [] });
    expect(appDeletesAnswer(result(undefined), "check").status).toBe(503);
    expect(appDeletesAnswer(result(undefined), "delete").body).toEqual({ refused: true, code: "outcome_unknown" });
  });

  it("register: the commit's outcome, its refusal's detail, the resolver's lines, or unknown (A9)", () => {
    for (const outcome of ["created", "replaced", "unchanged"]) {
      expect(appRegisterAnswer({ status: 200, body: { months: [{ month: MONTH, outcome, rev: "r" }] } }).body).toEqual({ status: outcome });
    }
    expect(appRegisterAnswer({ status: 409, body: { error: "conflict", details: { detail: "stale_revision" } } }).body).toEqual({ refused: true, code: "conflict", detail: "stale_revision" });
    expect(appRegisterAnswer({ status: 400, body: { error: "invalid_request" } }).body).toEqual({ refused: true, code: "invalid_request", detail: "invalid_request" });
    expect(appRegisterAnswer({ eligibility: ["l"] }).body).toEqual({ refused: "eligibility", lines: ["l"] });
    expect(appRegisterAnswer({ status: 500, body: {} }).body).toEqual({ refused: true, code: "outcome_unknown" });
    expect(appRegisterAnswer(null).body).toEqual({ refused: true, code: "outcome_unknown" });
  });
});

describe("the register body (D11)", () => {
  it("is the resolver's body over the server's reads, `source: \"manual\"`, with the expected rev", () => {
    const cfg = config({ sundayLeads: ["m-anel", "m-bruno"], saturdayLeads: ["m-carla"], support: ["m-dani"] });
    const built = registerBody({ month: MONTH, config: cfg, members: MEMBERS as never, expectedRev: "rev-1" });
    const resolved = resolveMonthEligibility({ month: MONTH, config: cfg, members: MEMBERS as never });
    expect(resolved.ok).toBe(true);
    if (!built.ok || !resolved.ok) return;
    expect(built.body).toEqual({ months: [{ ...resolved.body, source: "manual", expectedRev: "rev-1" }] });
  });

  it("answers the resolver's lines when the rules cannot be resolved", () => {
    const cfg = config({ restrictions: [restriction("x", "Nadie Existe", { excludedPatterns: ["Sun.Lead"] })] });
    const built = registerBody({ month: MONTH, config: cfg, members: MEMBERS as never, expectedRev: null });
    const resolved = resolveMonthEligibility({ month: MONTH, config: cfg, members: MEMBERS as never });
    expect(built.ok).toBe(resolved.ok);
    if (!built.ok) expect(built.lines.length).toBeGreaterThan(0);
  });
});

// ── The contract fixture ────────────────────────────────────────────────────

const LOOKUP_KEEP = ["ok", "refused", "code", "detail", "refusal", "candidates", "targets", "fill", "copy", "unconfirmed", "needsCard", "changes"];

async function buildContract() {
  const w = serviceWorld();
  const t = w.tok;
  const check = (body: Record<string, unknown>) =>
    checkServiceEditsAppResult({ month: MONTH, edits: [], ...body } as never, PRINCIPAL, w.deps, "app_check_month_edit", { month: true });
  const first = await check({ edits: [{ op: "header", service: "sat7", date: "2026-11-28" }] });
  const key = (sc(first).unconfirmed as Array<{ key: unknown }>)[0].key;
  // Every op: place, a forced place, move, exchange, clear, a new row and a place on it, a date move confirming its finding.
  const edits = [
    { op: "place", service: "sun15", row: "bgv", member: t("m-carla") },
    { op: "place", service: "sun15", row: "lead", member: t("m-anel"), force: true },
    { op: "move", from: { service: "sun1", row: "coro", member: t("m-dani") }, to: { service: "esp18", row: "coro" } },
    { op: "exchange", a: { service: "sun1", row: "lead", member: t("m-bruno") }, b: { service: "sun1", row: "bgv", member: t("m-carla") } },
    { op: "clear", service: "sun1", row: "instrumento:Bass", member: t("m-tomas") },
    { op: "row", kind: "instrument", label: "Violín" },
    { op: "place", service: "sun15", row: "instrumento:Violín", member: t("m-tomas") },
    { op: "header", service: "sat7", date: "2026-11-28", confirms: [key] },
  ];
  const violin = [edits[5], edits[6]];
  const lookups: Array<{ name: string; body: Record<string, unknown>; answer?: Record<string, unknown> }> = [
    { name: "seat", body: { month: MONTH, edits: [], seat: { service: "sun15", row: "bgv" } } },
    { name: "targets", body: { month: MONTH, edits: [], targets: { member: t("m-dani"), row: "coro" } } },
    { name: "fill", body: { month: MONTH, edits: [], fill: { services: ["esp18"] } } },
    { name: "copy", body: { month: MONTH, edits: violin, copy: { service: "sun15", row: "instrumento:Violín" } } },
    { name: "unconfirmed move", body: { month: MONTH, edits: [{ op: "header", service: "sat7", date: "2026-11-28" }] } },
    { name: "date refused", body: { month: MONTH, edits: [{ op: "header", service: "sun8", date: "2026-11-21" }] } },
  ];
  for (const l of lookups) {
    const body = appMonthEditAnswer(await check(l.body), "check").body;
    l.answer = Object.fromEntries(Object.entries(body).filter(([k]) => LOOKUP_KEEP.includes(k)));
  }
  const checkBody = { month: MONTH, edits };
  const checkAnswer = appMonthEditAnswer(await check({ edits }), "check").body;
  const saveBody = { month: MONTH, changes: checkAnswer.changes };
  const saveAnswer = appMonthEditAnswer(await saveServiceEditsResult(saveBody as never, PRINCIPAL, w.deps, "app_save_month_edit", { allowDateMove: true }), "save").body;

  // «Limpiar mes» over the saved world, with one draft.
  const d = deleteWorld(w);
  w.store.set("esp18", { ...w.store.get("esp18")!, published: false });
  const deletesCheckBody = { month: MONTH, include: "drafts" };
  const deletesCheckAnswer = appDeletesAnswer(await checkServiceDeletesResult(deletesCheckBody as never, PRINCIPAL, d.deps, "app_check_month_deletes"), "check").body;
  const deleteBody = { month: MONTH, deletes: deletesCheckAnswer.deletes, token: deletesCheckAnswer.token };
  const deleteAnswer = appDeletesAnswer(await deleteServicesResult(deleteBody as never, PRINCIPAL, d.deps, "app_delete_month_services"), "delete").body;

  const dl = (balance: number, seats: number, share: number) => figures(balance, seats, { share, balance });
  const ledger = ledgerResponse([MONTH], {
    people: [
      ledgerPerson("m-anel", "Anel", { tabs: { window: { DL: dl(-5, 1, 15) }, cumulative: { DL: dl(-5, 1, 15) } }, sang: 2 }),
      ledgerPerson("m-bruno", "Bruno", { tabs: { window: { DL: dl(5, 3, 25) }, cumulative: { DL: dl(5, 3, 25) } }, sang: 3 }),
      ledgerPerson("m-carla", "Carla"),
    ],
    horizon: [{ record: record(MONTH, []), storedServices: 4, recordBinds: true }],
  });
  const fairnessAnswer = fairnessProjection({
    month: MONTH, ledger, config: config({ sundayLeads: ["m-anel", "m-bruno"] }), members: MEMBERS as never,
    storedServices: [...w.store.values()], tokenOf: (id) => memberToken(TOKEN_KEY, `month|${MONTH}`, id),
  });

  return {
    _comment:
      "A-M3 spec D5/D6. The «Editar mes» doors under /api/app/v1/admin. A GOLDEN of real outputs: app/utils/__tests__/appMonthEdit.test.ts rebuilds it by running the saved-month editor and the delete tools over the editor suites' November 2026 world (tokens are that world's month tokens) and asserts this file equals it; the XCTest decodes it. `checkBody`/`checkAnswer`: every op and a date move with its confirm; `saveBody` is `checkAnswer.changes` byte for byte. `lookups[].answer` keeps only the lookup's own fields (the board is in `checkAnswer`). `createBody`, `swapBody`, `registerBody` are what the phone sends; their answers are pinned by the unit tests above.",
    month: MONTH,
    checkBody,
    checkAnswer,
    saveBody,
    saveAnswer,
    lookups,
    deletesCheckBody,
    deletesCheckAnswer,
    deleteBody,
    deleteAnswer,
    fairnessAnswer,
    createBody: { date: "2026-11-21", type: "special", name: "Bautizos", time: "17:00", worshipNight: false },
    createAnswer: { status: "created", service: "new-1" },
    swapBody: { month: MONTH, kind: "section", path: "BGVs", services: [{ serviceId: "sun8", rev: "sun8-r1" }, { serviceId: "sun15", rev: "sun15-r2" }] },
    swapAnswer: { ok: true, services: [{ service: "sun8", rev: "sun8-r2" }, { service: "sun15", rev: "sun15-r3" }] },
    registerBody: { month: MONTH, expectedRev: "rev-2026-11" },
    registerAnswer: { status: "replaced" },
    humanRefusalCodes: [...MONTH_HUMAN_REFUSAL_CODES].sort(),
  };
}

describe("the contract fixture native/contract/month-edit-bodies.json", () => {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../native/contract/month-edit-bodies.json");

  it("equals the real outputs (regenerate with UPDATE_MONTH_CONTRACT=1)", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const built = JSON.parse(JSON.stringify(await buildContract()));
    if (process.env.UPDATE_MONTH_CONTRACT === "1") writeFileSync(file, `${JSON.stringify(built, null, 2)}\n`);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(built);
  });

  const fixture = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown> & {
    checkBody: unknown; checkAnswer: Record<string, unknown>; saveBody: unknown; lookups: Array<{ name: string; body: unknown }>;
    deleteBody: unknown; createBody: unknown; swapBody: Record<string, unknown>; registerBody: unknown;
  };

  it("every body the phone sends passes its door's schema and narrowing", () => {
    for (const body of [fixture.checkBody, ...fixture.lookups.map((l) => l.body)]) {
      const parsed = APP_MONTH_CHECK_INPUT.safeParse(body);
      expect(parsed.success, JSON.stringify(body).slice(0, 80)).toBe(true);
      if (parsed.success) expect(monthCheckIssues(parsed.data)).toEqual([]);
    }
    expect(SAVE_SERVICE_EDITS_INPUT.safeParse(fixture.saveBody).success).toBe(true);
    expect(DELETE_SERVICES_INPUT.safeParse(fixture.deleteBody).success).toBe(true);
    expect(CREATE_SERVICE_INPUT.safeParse(fixture.createBody).success).toBe(true);
    const { month: _m, ...swap } = fixture.swapBody;
    expect(SWAP_ASSIGNMENT_INPUT.safeParse(swap).success).toBe(true);
    expect(APP_FAIRNESS_REGISTER_INPUT.safeParse(fixture.registerBody).success).toBe(true);
  });

  it("the save body is the check's changes as they came", () => {
    expect(fixture.saveBody).toEqual({ month: fixture.month, changes: fixture.checkAnswer.changes });
  });

  it("carries no member id and no model wording anywhere", () => {
    const all = strings(fixture).filter((s) => s !== fixture._comment);
    for (const s of all) expect(s, s).not.toMatch(MEMBER_ID);
    for (const s of all) for (const word of MODEL_WORDS) expect(s.toLowerCase(), s).not.toContain(word);
  });

  it("the Equidad projection: tokens in place of member ids, «Motivo» and the people out of the line", () => {
    const fair = fixture.fairnessAnswer as { tabs: Array<{ tab: string; rows: Array<Record<string, unknown>>; out: unknown[] }> };
    const dl = fair.tabs.find((x) => x.tab === "DL")!;
    expect(dl.rows.map((r) => r.name)).toEqual(["Bruno", "Anel"]);
    for (const r of dl.rows) {
      expect(r).not.toHaveProperty("memberId");
      expect(typeof r.token).toBe("string");
      expect(r).toHaveProperty("motivo");
    }
    expect(dl.out).toHaveLength(1);
  });
});
