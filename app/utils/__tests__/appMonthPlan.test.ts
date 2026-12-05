// The native app's «Generar mes» answers (A-M1 D4, D6): structured fields copied by name, the tools'
// model text never forwarded, no id anywhere, and the browser lines the phone does show free of the
// chat's words.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { weekendDatesOfMonth } from "@/app/components/admin/v3Horizon";
import { appMonthApplyAnswer, appMonthSolveAnswer } from "../appMonthPlan";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CONTRACT = JSON.parse(readFileSync(path.join(REPO_ROOT, "native/contract/month-plan-bodies.json"), "utf8")) as Record<string, unknown>;
const CHAT_WORDS = ["solve_month", "apply_schedule", "revise_proposal", "save_proposal_edits", "get_service", "list_services", "llama", "conector", "tarjeta", "chat"];
/** Keys whose values are codes the phone maps, never strings it shows. */
const CODE_KEYS = new Set(["next", "code", "detail", "status", "type", "outcome", "proposal", "expiresAt"]);
/** Every string the phone may SHOW: the answer without its code keys. */
const shown = (answer: unknown) => JSON.stringify(answer, (key, value: unknown) => (CODE_KEYS.has(key) ? undefined : value));
const text = (t: string) => [{ type: "text" as const, text: t }];
const MODEL_TEXT = "Propuesta x. Para crear estos servicios como borradores, llama apply_schedule; o vuelve a correr solve_month.";

const SERVICE = {
  service: "Domingo 4 de enero",
  planned: true,
  seats: { Lead: ["Anel"], BGV: ["Beto"], Coro: [], instrumentos: ["Bajo: Carla"], FOH: ["Consola: Dani"] },
  date: "2099-01-04",
  type: "sunday_role",
  lead: ["Anel"],
  bgv: ["Beto"],
  coro: [],
  instruments: [{ seat: "Bajo", person: "Carla" }],
  foh: [{ seat: "Consola", person: "Dani" }],
};
const REPORT = {
  ok: true,
  proposal: "0123456789abcdefghjkmnpqrs",
  expiresAt: "2099-01-08T00:00:00.000Z",
  stored: true,
  months: ["2099-01"],
  runLine: "Plan óptimo en 3 etapas.",
  stages: ["Etapa 1: probado"],
  notices: [],
  services: [SERVICE, { ...SERVICE, service: "Sábado 10 de enero", date: "2099-01-10", type: "saturday_role", planned: false }],
  unfilled: [{ service: "Domingo 4 de enero", seat: "Coro" }],
  refusedSpecials: [{ date: "2099-01-07", name: "Bautizos", reason: "Ya hay un servicio ese día." }],
  leftOut: [{ service: "Domingo 11 de enero", reasons: ["Ya existe un servicio guardado para este destino."] }],
  unavailability: [{ name: "Anel", date: "2099-01-11", service: "Domingo" }],
  fairness: [{ name: "Anel", tabs: [{ tab: "Lead", enEstePlan: 2, queda: "a la par" }] }],
};

describe("the solve answer", () => {
  it("a stored proposal: every field by name, the outcome derived, and no text", () => {
    const a = appMonthSolveAnswer({ content: text(MODEL_TEXT), structuredContent: REPORT });
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ ok: true, outcome: "stored", proposal: REPORT.proposal, expiresAt: REPORT.expiresAt, months: ["2099-01"] });
    const services = a.body.services as Array<Record<string, unknown>>;
    expect(services[0]).toEqual({
      service: "Domingo 4 de enero", date: "2099-01-04", type: "sunday_role", planned: true,
      lead: ["Anel"], bgv: ["Beto"], coro: [], instruments: [{ seat: "Bajo", person: "Carla" }], foh: [{ seat: "Consola", person: "Dani" }],
    });
    expect(a.body).not.toHaveProperty("stored");
    expect(a.body.fairness).toEqual(REPORT.fairness);
    expect(a.body.unfilled).toEqual(REPORT.unfilled);
  });

  it("nothing to create versus a failed store", () => {
    const none = appMonthSolveAnswer({ content: text(MODEL_TEXT), structuredContent: { ...REPORT, proposal: null, expiresAt: null, stored: false, services: [{ ...SERVICE, planned: false }] } });
    expect(none.body).toMatchObject({ outcome: "nothing_to_create", proposal: null, expiresAt: null });
    const failed = appMonthSolveAnswer({ content: text(MODEL_TEXT), structuredContent: { ...REPORT, proposal: null, expiresAt: null, stored: false } });
    expect(failed.body).toMatchObject({ outcome: "store_failed", proposal: null });
  });

  it("a refusal copies code, detail, retry and reasons only", () => {
    const a = appMonthSolveAnswer({
      isError: true,
      content: text("x. No se guardó ninguna propuesta."),
      structuredContent: { refused: true, code: "solve_failed", retry: true, reasons: ["No encontró un plan dentro de su límite."], extra: "id-1" },
    });
    expect(a).toEqual({ status: 200, body: { refused: true, code: "solve_failed", retry: true, reasons: ["No encontró un plan dentro de su límite."] } });
    const invalid = appMonthSolveAnswer({ isError: true, content: text("x"), structuredContent: { refused: true, code: "invalid_request", detail: "no_columns" } });
    expect(invalid.body).toEqual({ refused: true, code: "invalid_request", detail: "no_columns" });
  });

  it("a throw is 503", () => {
    expect(appMonthSolveAnswer({ isError: true, content: text("No se pudo completar solve_month") })).toEqual({ status: 503, body: { error: "unavailable" } });
  });
});

describe("the apply answer", () => {
  const ROWS = [
    { month: "2099-01", service: "Domingo 4 de enero", date: "2099-01-04", status: "created" },
    { month: "2099-01", service: "Sábado 10 de enero", date: "2099-01-10", status: "refused", detail: "El servicio cambió desde que lo leíste; vuelve a leer con get_service.", code: "stale_revision" },
    { month: "2099-01", service: "Sábado 17 de enero", date: "2099-01-17", status: "refused", detail: "Beto no puede tener BGV y Bajo.", code: "invalid_request", clash: "Beto no puede tener BGV y Bajo." },
    { month: "2099-01", service: "Domingo 11 de enero", date: "2099-01-11", status: "pending", detail: "nunca" },
  ];

  it("copies the rows — a refused row's code and clash, never its detail — and drops the edit fields", () => {
    const a = appMonthApplyAnswer({
      content: text(MODEL_TEXT),
      structuredContent: { ok: true, complete: false, months: ["2099-01"], revision: 2, checked: false, supersededBy: "y", recordsSaved: true, services: ROWS, next: "apply_schedule", retry: true, stateSaved: false },
    });
    expect(a).toEqual({
      status: 200,
      body: {
        ok: true, complete: false, months: ["2099-01"], recordsSaved: true, next: "apply_schedule", retry: true,
        services: [
          ROWS[0],
          { month: "2099-01", service: "Sábado 10 de enero", date: "2099-01-10", status: "refused", code: "stale_revision" },
          { month: "2099-01", service: "Sábado 17 de enero", date: "2099-01-17", status: "refused", code: "invalid_request", clash: "Beto no puede tener BGV y Bajo." },
          { month: "2099-01", service: "Domingo 11 de enero", date: "2099-01-11", status: "pending" },
        ],
      },
    });
  });

  it("phase 2's answer has no recordsSaved and no retry", () => {
    const a = appMonthApplyAnswer({ content: text(MODEL_TEXT), structuredContent: { ok: true, complete: true, months: ["2099-01"], revision: 1, services: [ROWS[0]] } });
    expect(a.body).toEqual({ ok: true, complete: true, months: ["2099-01"], services: [ROWS[0]] });
  });

  it("a model-facing detail never survives, whatever the row (D4)", () => {
    const a = appMonthApplyAnswer({ content: text(""), structuredContent: { ok: true, complete: false, months: [], services: ROWS } });
    expect(shown(a.body)).not.toContain("get_service");
    expect(JSON.stringify(a.body)).not.toContain("detail");
  });

  it("an unknown status reads unknown (a repeat is safe)", () => {
    const a = appMonthApplyAnswer({ content: text(""), structuredContent: { ok: true, complete: false, months: [], services: [{ ...ROWS[0], status: "nuevo" }] } });
    expect((a.body.services as Array<{ status: string }>)[0].status).toBe("unknown");
  });

  it("a refusal copies code, detail, retry, next and the expected waivers' three strings only (A-M2 D5)", () => {
    const a = appMonthApplyAnswer({
      isError: true,
      content: text("Vuelve a correr solve_month."),
      structuredContent: {
        refused: true, code: "invalid_request", detail: "waivers", next: "apply_schedule",
        expectedWaivers: [{ service: "x", members: ["a"], rule: "r", key: "secret" }],
      },
    });
    expect(a.body).toEqual({
      refused: true, code: "invalid_request", detail: "waivers", next: "apply_schedule",
      expectedWaivers: [{ service: "x", members: ["a"], rule: "r" }],
    });
  });

  it("a throw is a lost outcome", () => {
    expect(appMonthApplyAnswer({ isError: true, content: text("No pude confirmar qué escribió esta llamada.") })).toEqual({
      status: 200,
      body: { refused: true, code: "outcome_unknown" },
    });
  });
});

describe("the contract fixture", () => {
  it("its weekend dates are the planner's own (`weekendDatesOfMonth`), which the phone's form must match", () => {
    const weekends = CONTRACT.weekends as Record<string, { sundays: string[]; saturdays: string[] }>;
    expect(Object.keys(weekends)).toHaveLength(24);
    for (const [month, dates] of Object.entries(weekends)) expect(dates, month).toEqual(weekendDatesOfMonth(month));
  });

  const tool = CONTRACT.tool as Record<string, Record<string, unknown>>;
  const door = CONTRACT.door as Record<string, Record<string, unknown>>;

  it("its door answers are exactly the translation of its tool answers", () => {
    for (const [key, sc] of Object.entries(tool)) {
      const translate = key.startsWith("solve") ? appMonthSolveAnswer : appMonthApplyAnswer;
      expect(translate({ content: text(MODEL_TEXT), structuredContent: sc }).body, key).toEqual(door[key]);
    }
  });
});

describe("D6: the phone never reads the chat's words", () => {
  it("no door answer of the contract fixture carries one", () => {
    const all = shown(CONTRACT.door).toLowerCase();
    for (const word of CHAT_WORDS) expect(all).not.toContain(word);
    // No tool name of any spelling: snake_case never reaches a shown string.
    expect(all).not.toMatch(/\b[a-z]+_[a-z_]+\b/);
  });

  it("the browser lines the phone shows are free of them at the source", () => {
    // `v3Copy.ts` above the connector's twins: the browser's lines (runLine, stages, notices, reasons, preflight).
    const copy = readFileSync(path.join(REPO_ROOT, "app/components/admin/v3Copy.ts"), "utf8");
    const cut = copy.indexOf("// ─── MCP P4: the connector's twins");
    expect(cut).toBeGreaterThan(0);
    const browser = copy.slice(0, cut).toLowerCase();
    for (const word of CHAT_WORDS) expect(browser, word).not.toContain(word);
  });
});
