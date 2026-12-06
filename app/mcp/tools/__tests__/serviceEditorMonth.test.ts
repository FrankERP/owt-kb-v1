// A-M3 «Editar mes» (spec `2026-12-05-native-edit-month-design.md`, D4a–D4l): the saved-month editor
// in MONTH MODE, as only the native app's month doors reach it — date moves, new rows, confirms,
// the lookups (targets, fill, copy), participation and seat findings, incoming services — and the
// guarantee that every other caller (the chat, its card, the A-W4 team door) still refuses all of it.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

import type { CallToolResult } from "@modelcontextprotocol/server";
import { PRINCIPAL } from "./monthToolFixtures";
import { MONTH, NOVEMBER, serviceWorld, storedRow, type ServiceWorld } from "./serviceEditorFixtures";
import {
  APP_MONTH_CHECK_INPUT,
  CHECK_SERVICE_EDITS_APP_INPUT,
  checkServiceEditsAppResult,
  saveServiceEditsResult,
  type AppMonthCheckArgs,
  type SaveServiceEditsArgs,
} from "../serviceEditor";

type Changes = SaveServiceEditsArgs["changes"];
const sc = (out: CallToolResult) => out.structuredContent as Record<string, unknown>;
const changesOf = (out: CallToolResult) => sc(out).changes as Changes;
const refusalOf = (out: CallToolResult) => sc(out).refusal as { code: string; sentence: string; service?: string };

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const monthCheck = (w: ServiceWorld, body: Partial<AppMonthCheckArgs>) =>
  checkServiceEditsAppResult({ month: MONTH, edits: [], ...body } as AppMonthCheckArgs, PRINCIPAL, w.deps, "app_check_month_edit", { month: true });
const cardCheck = (w: ServiceWorld, body: Partial<AppMonthCheckArgs>) =>
  checkServiceEditsAppResult({ month: MONTH, edits: [], ...body } as AppMonthCheckArgs, PRINCIPAL, w.deps);
const monthSave = (w: ServiceWorld, changes: Changes) =>
  saveServiceEditsResult({ month: MONTH, changes }, PRINCIPAL, w.deps, "app_save_month_edit", { allowDateMove: true });

describe("only the month door asks for month-only things (D4j)", () => {
  it("the card's and the team door's schema take no date, confirm or row; the month schema does", () => {
    const moved = { month: MONTH, edits: [{ op: "header", service: "sun15", date: "2026-11-22" }] };
    expect(CHECK_SERVICE_EDITS_APP_INPUT.safeParse(moved).success).toBe(false);
    expect(CHECK_SERVICE_EDITS_APP_INPUT.safeParse({ month: MONTH, edits: [{ op: "row", kind: "instrument", label: "Violín" }] }).success).toBe(false);
    expect(APP_MONTH_CHECK_INPUT.safeParse(moved).success).toBe(true);
    expect(APP_MONTH_CHECK_INPUT.safeParse({ month: MONTH, edits: [], targets: { member: "x".repeat(22), row: "coro" } }).success).toBe(true);
  });

  it.each([
    ["a date", { edits: [{ op: "header", service: "sun15", date: "2026-11-22" }] }],
    ["confirms", { edits: [{ op: "header", service: "sun15", confirms: [] }] }],
    ["a new row", { edits: [{ op: "row", kind: "instrument", label: "Violín" }] }],
    ["targets", { targets: { member: "x", row: "coro" } }],
    ["fill", { fill: { services: ["esp18"] } }],
    ["copy", { copy: { service: "sun1", row: "instrumento:Bass" } }],
    ["incoming", { incoming: ["dec6"] }],
  ])("a body with %s through the card's door is refused before any read", async (_, body) => {
    const w = serviceWorld();
    const out = await cardCheck(w, body as Partial<AppMonthCheckArgs>);
    expect(sc(out)).toMatchObject({ refused: true, detail: "month_only" });
    expect(w.deps.reads).not.toHaveBeenCalled();
  });

  it("two lookups at once are refused", async () => {
    const w = serviceWorld();
    const out = await monthCheck(w, { seat: { service: "sun15", row: "bgv" }, copy: { service: "sun1", row: "instrumento:Bass" } });
    expect(sc(out)).toMatchObject({ refused: true, detail: "modes" });
  });

  it("the chat's save never moves a date, even one the month door signed", async () => {
    const w = serviceWorld();
    const changes = changesOf(await monthCheck(w, { edits: [{ op: "header", service: "sun15", date: "2026-11-22" }] }));
    const out = await saveServiceEditsResult({ month: MONTH, changes }, PRINCIPAL, w.deps);
    expect(sc(out)).toMatchObject({ refused: true, detail: "target" });
    expect(w.deps.editRole).not.toHaveBeenCalled();
  });
});

describe("a date move (D4b)", () => {
  it("the change carries the new date, its date line first, the real seat diff (empty) and the month's extras", async () => {
    const w = serviceWorld();
    const out = await monthCheck(w, { edits: [{ op: "header", service: "sun15", date: "2026-11-22" }] });
    const [change] = changesOf(out);
    expect(change.target.date).toBe("2026-11-22");
    expect(change.diff).toEqual({ removed: [], added: [] });
    expect(change.lines[0]).toBe("domingo 15 nov: la fecha cambia del 15 nov al 22 nov");
    expect(sc(out)).toMatchObject({ coherent: true, untranslated: 0 });
    expect(sc(out).participation).toBeDefined();
    expect(sc(out).seatFindings).toBeDefined();
    const board = sc(out).board as Array<{ service: string; date: string; dateLocked: boolean; published: boolean; rev: string }>;
    expect(board.find((s) => s.service === "sun15")).toMatchObject({ date: "2026-11-22", dateLocked: false, published: true, rev: "sun15-r1" });
  });

  it("saves through the month door: the stored row moves, once", async () => {
    const w = serviceWorld();
    const changes = changesOf(await monthCheck(w, { edits: [{ op: "header", service: "sun15", date: "2026-11-22" }] }));
    const out = await monthSave(w, changes);
    expect(out.isError).toBeFalsy();
    expect(w.store.get("sun15")!.date).toBe("2026-11-22");
    expect(w.deps.editRole).toHaveBeenCalledTimes(1);
    // The same call again: «ya estaba».
    const again = await monthSave(w, changes);
    expect(sc(again)).toMatchObject({ ok: true, services: [{ service: "sun15", status: "already" }] });
  });

  it("a move judges every occupant at the new date: a rule there needs a confirm, and the confirm makes it savable", async () => {
    const w = serviceWorld();
    // Carla may not lead a Saturday of week 5; at 7 Nov she was fine.
    const first = await monthCheck(w, { edits: [{ op: "header", service: "sat7", date: "2026-11-28" }] });
    const open = sc(first).unconfirmed as Array<{ service: string; key: Record<string, unknown>; sentence: string }>;
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ service: "sat7", sentence: "Regla: excluido en la semana 5 (Sat.Lead)" });
    expect(sc(first).needsCard).toBe(true);
    // Without the confirm the save refuses: no waiver for the finding.
    expect(sc(await monthSave(w, changesOf(first)))).toMatchObject({ refused: true, detail: "needs_card" });

    const confirmed = await monthCheck(w, { edits: [{ op: "header", service: "sat7", date: "2026-11-28", confirms: [open[0].key] } as never] });
    expect(sc(confirmed).unconfirmed).toBeUndefined();
    const saved = await monthSave(w, changesOf(confirmed));
    expect(saved.isError).toBeFalsy();
    expect(w.store.get("sat7")!.date).toBe("2026-11-28");
  });

  it("a confirm naming another service's finding confirms nothing", async () => {
    const w = serviceWorld();
    const first = await monthCheck(w, { edits: [{ op: "header", service: "sat7", date: "2026-11-28" }] });
    const [open] = sc(first).unconfirmed as Array<{ key: Record<string, unknown> }>;
    const out = await monthCheck(w, {
      edits: [
        { op: "header", service: "sat7", date: "2026-11-28" },
        { op: "header", service: "sun15", confirms: [open.key] },
      ] as never,
    });
    expect(sc(out).unconfirmed).toHaveLength(1);
  });

  it.each([
    ["to another weekday", "sun15", "2026-11-21", "Un domingo solo se puede pasar a otro domingo."],
    ["to another month", "sun15", "2026-12-06", null],
    ["onto a date another Sunday holds", "sun15", "2026-11-08", "Esa fecha ya la tiene domingo 8 nov. Si también lo vas a mover, guarda ese cambio primero."],
  ])("refuses a move %s with date_invalid", async (_, service, date, sentence) => {
    const w = serviceWorld();
    const out = await monthCheck(w, { edits: [{ op: "header", service, date }] });
    expect(refusalOf(out).code).toBe("date_invalid");
    if (sentence) expect(refusalOf(out).sentence).toBe(sentence);
    expect(changesOf(out)).toEqual([]);
  });

  it("refuses moving a service that already passed", async () => {
    const w = serviceWorld();
    w.deps.todayIso = () => "2026-11-10";
    const out = await monthCheck(w, { edits: [{ op: "header", service: "sun8", date: "2026-11-22" }] });
    expect(refusalOf(out).code).toBe("date_invalid");
  });

  it("a service something depends on is date-locked on the board, and its move refused", async () => {
    const w = serviceWorld();
    w.facts.current = { canonicalSetlists: [], rawSetlistDrafts: [], canonicalProposals: [], rawProposalDrafts: [], referencesByRole: { sun15: [{ _id: "doc-1", _type: "mystery" }] } };
    const view = await monthCheck(w, {});
    const board = sc(view).board as Array<{ service: string; dateLocked: boolean }>;
    expect(board.find((s) => s.service === "sun15")!.dateLocked).toBe(true);
    expect(board.find((s) => s.service === "sun8")!.dateLocked).toBe(false);
    const out = await monthCheck(w, { edits: [{ op: "header", service: "sun15", date: "2026-11-22" }] });
    expect(refusalOf(out)).toMatchObject({ code: "date_invalid", sentence: "Tiene setlist o propuesta; no se le puede cambiar la fecha." });
  });

  it("a failed dependency read locks every date (fail closed)", async () => {
    const w = serviceWorld();
    w.facts.current = () => {
      throw new Error("down");
    };
    const out = await monthCheck(w, { edits: [{ op: "header", service: "sun15", date: "2026-11-22" }] });
    expect(refusalOf(out).code).toBe("date_invalid");
    // The rest of the editor keeps working.
    const place = await monthCheck(w, { edits: [{ op: "place", service: "sun15", row: "bgv", member: w.tok("m-carla") }] });
    expect(changesOf(place)).toHaveLength(1);
  });

  it("the save re-reads the dependencies: one that appeared after the check refuses the move, nothing written", async () => {
    const w = serviceWorld();
    const changes = changesOf(await monthCheck(w, { edits: [{ op: "header", service: "sun15", date: "2026-11-22" }] }));
    w.facts.current = { canonicalSetlists: [], rawSetlistDrafts: [], canonicalProposals: [], rawProposalDrafts: [], referencesByRole: { sun15: [{ _id: "doc-1", _type: "mystery" }] } };
    expect(sc(await monthSave(w, changes))).toMatchObject({ refused: true, detail: "date_invalid" });
    w.facts.current = () => {
      throw new Error("down");
    };
    expect(sc(await monthSave(w, changes))).toMatchObject({ refused: true, code: "integrity_conflict" });
    expect(w.deps.editRole).not.toHaveBeenCalled();
  });
});

describe("a new row (D4a)", () => {
  it("adds an instrument row the whole month can use; the save writes it", async () => {
    const w = serviceWorld();
    const out = await monthCheck(w, {
      edits: [
        { op: "row", kind: "instrument", label: "Violín" },
        { op: "place", service: "sun15", row: "instrumento:Violín", member: w.tok("m-tomas") },
      ],
    });
    const [change] = changesOf(out);
    expect(change.diff.added).toEqual([{ row: "instrumento:Violín", member: w.tok("m-tomas") }]);
    expect(change.lines).toEqual(["domingo 15 nov · Violín: entra Tomás"]);
    const saved = await monthSave(w, changesOf(out));
    expect(saved.isError).toBeFalsy();
    expect(w.store.get("sun15")!.instruments.map((i) => [i.instrument, i.person._id])).toEqual([["Violín", "m-tomas"]]);
  });

  it("refuses a row the month already has, whatever its case", async () => {
    const w = serviceWorld();
    const out = await monthCheck(w, { edits: [{ op: "row", kind: "instrument", label: "bass" }] });
    expect(refusalOf(out)).toMatchObject({ code: "row_exists", sentence: "Ese lugar ya existe en este mes." });
  });
});

describe("the lookups (D4c, D4d)", () => {
  it("targets lists every editable seat of the row with the person's forecast, and skips the month check", async () => {
    const w = serviceWorld();
    const out = await monthCheck(w, { targets: { member: w.tok("m-dani"), row: "coro" } });
    const targets = sc(out).targets as Array<{ service: string; occupants: string[]; rule: string | null }>;
    expect(targets.map((t) => t.service)).toEqual(["sun1", "sun8", "sun15", "esp18"]);
    expect(targets[0].occupants).toEqual([w.tok("m-dani")]);
    expect(targets.find((t) => t.service === "sun8")!.rule).toBe("Regla: no puede coincidir con Anel");
    expect(sc(out).monthCheck).toBeUndefined();
    expect(sc(out).participation).toBeUndefined();
  });

  it("targets refuses a token that is not a worship member", async () => {
    const w = serviceWorld();
    const out = await monthCheck(w, { targets: { member: "not-a-token-at-all-xx", row: "coro" } });
    expect(sc(out)).toMatchObject({ refused: true, detail: "targets" });
  });

  it("fill answers edits for the phone to append, and the gaps it could not fill; it writes nothing", async () => {
    const w = serviceWorld();
    const out = await monthCheck(w, { fill: { services: ["esp18"] } });
    const fill = sc(out).fill as { edits: Array<{ op: string; service: string; row: string; member: string }>; unfilled: unknown[] };
    expect(fill.edits.length).toBeGreaterThan(0);
    expect(fill.edits.every((e) => e.op === "place" && e.service === "esp18")).toBe(true);
    expect(changesOf(out)).toEqual([]);
    // The answered edits check like any other step.
    const step = await monthCheck(w, { edits: fill.edits as never });
    expect(changesOf(step).map((c) => c.service)).toEqual(["esp18"]);
    expect(w.deps.editRole).not.toHaveBeenCalled();
  });

  it("copy answers one row's edits for every other service of the month", async () => {
    const w = serviceWorld();
    const out = await monthCheck(w, { copy: { service: "sun1", row: "instrumento:Bass" } });
    const copy = sc(out).copy as { edits: Array<{ service: string; member: string }>; skipped: unknown[] };
    expect(copy.edits.map((e) => e.service)).toEqual(["sat7", "sun8", "sun15", "esp18"]);
    expect(new Set(copy.edits.map((e) => e.member))).toEqual(new Set([w.tok("m-tomas")]));
  });
});

describe("the month's extras on a board check (D4e–D4g)", () => {
  it("participation counts the replayed board; members only as tokens", async () => {
    const w = serviceWorld();
    const out = await monthCheck(w, { edits: [{ op: "place", service: "sun15", row: "bgv", member: w.tok("m-carla") }] });
    const p = sc(out).participation as { people: Array<{ token: string; name: string; sunBGV: number }>; pool: unknown[] };
    expect(p.people.find((x) => x.name === "Carla")).toMatchObject({ token: w.tok("m-carla"), sunBGV: 2 });
    expect(JSON.stringify(sc(out))).not.toMatch(/"m-[a-z]+"/);
  });

  it("seatFindings marks the stored findings the admin already waived", async () => {
    const w = serviceWorld();
    const out = await monthCheck(w, {});
    const findings = sc(out).seatFindings as Array<{ service: string; row: string; waived: boolean }>;
    expect(findings).toContainEqual(expect.objectContaining({ service: "sun8", row: "lead", waived: true }));
  });
});

describe("a service from another month (D4l)", () => {
  const withDecember = () => serviceWorld({ rows: [...NOVEMBER(), storedRow("sun6d", "sunday_role", "2026-12-06", { leads: ["m-carla"] })] });

  it("grafts it when its one edit is a date into this month, and saves the move", async () => {
    const w = withDecember();
    const out = await monthCheck(w, { incoming: ["sun6d"], edits: [{ op: "header", service: "sun6d", date: "2026-11-22" }] });
    const [change] = changesOf(out);
    expect(change).toMatchObject({ service: "sun6d", target: { date: "2026-11-22" } });
    const board = sc(out).board as Array<{ service: string; incoming?: boolean }>;
    expect(board.find((s) => s.service === "sun6d")).toMatchObject({ incoming: true });
    const saved = await monthSave(w, changesOf(out));
    expect(saved.isError).toBeFalsy();
    expect(w.store.get("sun6d")!.date).toBe("2026-11-22");
  });

  it.each([
    ["no edit for it", []],
    ["a seat edit instead of a date", [{ op: "clear", service: "sun6d", row: "lead", member: "x" }]],
    ["a second edit", [{ op: "header", service: "sun6d", date: "2026-11-22" }, { op: "header", service: "sun15", date: "2026-11-29" }]],
  ])("refuses an incoming service with %s", async (_, edits) => {
    const w = withDecember();
    const out = await monthCheck(w, { incoming: ["sun6d"], edits: edits as never });
    expect(sc(out)).toMatchObject({ refused: true, detail: "incoming" });
  });

  it("refuses an incoming service of this same month, a past one, or one beyond the window", async () => {
    const w = withDecember();
    expect(sc(await monthCheck(w, { incoming: ["sun15"], edits: [{ op: "header", service: "sun15", date: "2026-11-22" }] }))).toMatchObject({ detail: "incoming" });
    const far = serviceWorld({ rows: [...NOVEMBER(), storedRow("sun7m", "sunday_role", "2027-03-07")] });
    expect(sc(await monthCheck(far, { incoming: ["sun7m"], edits: [{ op: "header", service: "sun7m", date: "2026-11-22" }] }))).toMatchObject({ detail: "incoming" });
  });

  it("the save refuses an incoming service that is not moved into the month", async () => {
    const w = withDecember();
    const changes = changesOf(await monthCheck(w, { incoming: ["sun6d"], edits: [{ op: "header", service: "sun6d", date: "2026-11-22" }] }));
    const out = await saveServiceEditsResult({ month: MONTH, changes }, PRINCIPAL, w.deps, "save_service_edits_app");
    expect(sc(out)).toMatchObject({ refused: true });
    expect(w.deps.editRole).not.toHaveBeenCalled();
  });
});
