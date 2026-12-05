// The native app's «Editar la propuesta» (A-M2, spec `2026-12-05-native-edit-month-proposal-design.md`)
// end to end on the proposal editor's simulated world (`editorToolFixtures.ts`): the REAL editor, the
// REAL store contract and the REAL `apply_schedule`, with nothing mocked between the doors' editor
// calls (`runProposalCheck` / `runProposalSave`) and the editor. What the phone sees, start to end:
// check → forced seat → save → create with the save's waivers creates exactly the edited version.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

import { applyScheduleResult } from "../applySchedule";
import { checkProposalEditsResult } from "../proposalEditor";
import { HANDLE, PRINCIPAL } from "./monthToolFixtures";
import { editorWorld, type EditorWorld } from "./editorToolFixtures";
import { runProposalCheck, runProposalSave } from "@/app/utils/appProposalEditDoor";
import { appMonthApplyAnswer, waiverList } from "@/app/utils/appMonthPlan";
import { waiverItems } from "../../monthProposals/editorView";
import { proposalBoard } from "../../monthProposals/editorBoard";

type Obj = Record<string, unknown>;

beforeEach(() => {
  for (const level of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const NOV8 = "2026-11-08";
/** Anel onto Nov 8's Lead breaks her `!in Sun.Lead`: the phone's «¿Asignar de todos modos?». */
const anelLead = (w: EditorWorld, force?: boolean) =>
  ({ op: "place" as const, service: w.sid(NOV8), row: "lead", member: w.tok("m-anel"), ...(force ? { force: true } : {}) });

async function checked(w: EditorWorld, edits: ReturnType<typeof anelLead>[], proposal = HANDLE) {
  const out = await runProposalCheck({ proposal, service: w.sid(NOV8), edits }, PRINCIPAL, w.deps);
  expect(out.status).toBe(200);
  return out.body as Obj;
}

/** The phone's save: the check's `changes`, sent back as they came. */
async function saved(w: EditorWorld, changes: unknown, proposal = HANDLE) {
  const out = await runProposalSave({ proposal, service: w.sid(NOV8), changes: changes as never }, PRINCIPAL, w.deps);
  expect(out.status).toBe(200);
  return out.body as Obj;
}

describe("the check door on the real editor", () => {
  it("no edits: the one service, no changes, no lineage or text", async () => {
    const w = await editorWorld();
    const body = await checked(w, []);
    expect(body.changes).toEqual([]);
    expect((body.board as Obj[]).map((s) => s.service)).toEqual([w.sid(NOV8)]);
    const text = JSON.stringify(body);
    for (const word of ["proposal", "revision", "lines", "successor", "m-anel", "check_proposal_edits"]) expect(text).not.toContain(word);
  });

  it("an unforced rule break: the refusal with its rule sentence (for «¿Asignar de todos modos?»), nothing to save", async () => {
    const w = await editorWorld();
    const body = await checked(w, [anelLead(w)]);
    expect(body.refusal).toMatchObject({ code: "hard_rule", prompt: { rules: [{ sentence: expect.any(String) }] } });
    expect(JSON.stringify((body.refusal as Obj).prompt)).not.toContain("restriction");
  });

  it("forced: one change (Anel enters Lead), its confirms the diff's keys, the warning on the strip", async () => {
    const w = await editorWorld();
    const body = await checked(w, [anelLead(w, true)]);
    const [change] = body.changes as Array<Obj & { diff: Obj; confirms: Obj[] }>;
    expect(change.diff).toEqual({ added: [{ row: "lead", member: w.tok("m-anel") }], removed: [] });
    expect(change.lines).toEqual([expect.stringMatching(/Lead: entra Anel/)]);
    expect(change.confirms).toEqual([expect.objectContaining({ kind: "exclusion", service: w.sid(NOV8), row: "lead", members: [w.tok("m-anel")] })]);
    expect((body.warnings as Obj[]).some((x) => String(x.sentence).includes("Regla: excluido de Sun.Lead"))).toBe(true);
  });

  it("edits that cancel out answer no change, so nothing can be saved", async () => {
    const w = await editorWorld();
    const dani = { op: "place" as const, service: w.sid(NOV8), row: "bgv", member: w.tok("m-dani") };
    const body = await checked(w, [dani, { ...dani, op: "clear" }] as never);
    expect(body.changes).toEqual([]);
  });
});

describe("save then create, end to end", () => {
  it("the forced save answers the edited board and its waivers; apply refuses without them and creates the edited version with them", async () => {
    const w = await editorWorld();
    const check = await checked(w, [anelLead(w, true)]);
    const body = await saved(w, check.changes);
    expect(body).toMatchObject({ ok: true, revision: 2, checked: true });
    const child = body.proposal as string;
    const nov8 = (body.services as Obj[]).find((s) => s.id === w.sid(NOV8))!;
    expect(nov8).toMatchObject({ planned: true, lead: ["Anel"] });
    const waivers = body.waivers as Array<{ service: string; members: string[]; rule: string }>;
    expect(waivers).toEqual([{ service: "domingo 8 nov · Lead", members: ["Anel"], rule: "Regla: excluido de Sun.Lead" }]);

    // Without the waivers: refused before any write, with the list the phone re-confirms.
    const missing = appMonthApplyAnswer(await applyScheduleResult({ proposal: child }, PRINCIPAL, w.applyDeps));
    expect(missing.body).toMatchObject({ refused: true, code: "invalid_request", detail: "waivers", expectedWaivers: waivers });
    expect(w.applyDeps.createRole).not.toHaveBeenCalled();

    const ok = appMonthApplyAnswer(await applyScheduleResult({ proposal: child, waivers }, PRINCIPAL, w.applyDeps));
    expect(ok.body).toMatchObject({ ok: true, complete: true });
    const created = w.applyDeps.createRole.mock.calls.map((c) => c[0] as Obj);
    const nov8Body = created.find((b) => b.date === NOV8)!;
    expect(nov8Body.leads).toEqual(["m-anel"]);
  });

  it("the same body again (a lost answer) answers the SAME child, completed with its board and waivers", async () => {
    const w = await editorWorld();
    const check = await checked(w, [anelLead(w, true)]);
    const first = await saved(w, check.changes);
    const again = await saved(w, check.changes);
    expect(again).toEqual(first);
    expect(w.store.size).toBe(2);
  });

  it("an overlapping resend that lost the transaction is asked once more and answers the winner's child", async () => {
    const w = await editorWorld();
    const check = await checked(w, [anelLead(w, true)]);
    let winner: Obj | null = null;
    const real = w.deps.saveRevision.getMockImplementation() as (...a: unknown[]) => Promise<unknown>;
    w.deps.saveRevision.mockImplementationOnce(async (...a: unknown[]) => {
      // The first send's commit: the overlapping twin (same body, other child handle) wins it.
      winner = await saved(w, check.changes);
      return real(...a);
    });
    const loser = await saved(w, check.changes);
    expect(winner).not.toBeNull();
    expect(loser).toEqual(winner);
    expect(w.store.size).toBe(2);
  });

  it("a version edited elsewhere: «superseded», after one more ask", async () => {
    const w = await editorWorld();
    const check = await checked(w, [anelLead(w, true)]);
    const other = { op: "place" as const, service: w.sid(NOV8), row: "bgv", member: w.tok("m-dani") };
    const otherCheck = await checked(w, [other] as never);
    await saved(w, otherCheck.changes);
    const saves = w.deps.saveRevision.mock.calls.length;
    const body = await saved(w, check.changes);
    expect(body).toEqual({ refused: true, code: "stale_revision", detail: "superseded" });
    expect(w.deps.saveRevision.mock.calls.length).toBe(saves);
  });

  it("confirms that no longer match the board: refused (stale_check) with the sentences only", async () => {
    const w = await editorWorld();
    const check = await checked(w, [anelLead(w, true)]);
    const changes = (check.changes as Obj[]).map((c) => ({ ...c, confirms: [] }));
    const body = await saved(w, changes);
    expect(body).toMatchObject({ refused: true, code: "invalid_request", detail: "stale_check", diff: [{ sentence: "Regla: excluido de Sun.Lead" }] });
  });

  it("a replay completion's waivers equal what apply expects (waiverItems over the same board)", async () => {
    const w = await editorWorld();
    const check = await checked(w, [anelLead(w, true)]);
    const first = await saved(w, check.changes);
    const child = w.store.get(first.proposal as string)!;
    const board = proposalBoard(child.payload.drafts)!;
    const nameOf = (id: string) => ({ "m-anel": "Anel" })[id] ?? id;
    const expected = waiverItems(board, child.payload.v === 2 ? child.payload.waivers : [], nameOf);
    const again = await saved(w, check.changes);
    expect(waiverList(again.waivers)).toEqual(expected);
    // And the completion is a no-edit check on the child: nothing stored, the same answer as a fresh save.
    const direct = await checkProposalEditsResult({ proposal: first.proposal as string, edits: [] }, PRINCIPAL, w.deps);
    expect(direct.isError).toBeFalsy();
  });
});
