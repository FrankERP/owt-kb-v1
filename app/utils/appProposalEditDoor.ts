// The two «Editar la propuesta» doors' editor calls (A-M2, spec
// `docs/superpowers/specs/2026-12-05-native-edit-month-proposal-design.md` D2–D4). Each door's first
// statement stays its own `requireAppSession` (appAuthStatic.test.ts); after `openMonthPlanDoor` and
// the narrowing, the door hands the parsed body here.
//
// The check (D4): with edits, one editor call with NO edits first — the service as the proposal
// stores it, the base the change is measured against — then the request itself. Both store nothing.
// A candidate check (`seat`) and a check with no edits are one call and answer `changes: []` (A4).
//
// The save (D3): the editor's own save under a `saveId` derived from the body. A `superseded` answer
// is asked ONCE more with the same arguments: two overlapping sends of one body mint two children,
// the transaction's loser is told `superseded` by `saveRevision` (which knows only its own child),
// and only the second ask reaches the editor's lost-answer branch, which compares `saveId`. A
// replayed answer carries no board; one more no-edit check on the child completes it.

import { z } from "zod";

import type { MonthPrincipal } from "@/app/mcp/monthProposals/principal";
import { PROPOSAL_MAX_WAIVERS } from "@/app/mcp/monthProposals/proposalDocument";
import { KEY, TOKEN_EDIT, checkProposalEditsResult, saveProposalEditsResult, type EditorDeps } from "@/app/mcp/tools/proposalEditor";
import type { AppMonthAnswer } from "./appMonthPlan";
import {
  PROPOSAL_OUTCOME_UNKNOWN,
  baseCheckFailure,
  contentOf,
  editableService,
  firstEditRow,
  freshSaveAnswer,
  isRefused,
  isSuperseded,
  proposalCheckAnswer,
  proposalSaveId,
  replayedSaveAnswer,
  saveRefusalAnswer,
  type AppProposalCheckArgs,
  type AppProposalSaveArgs,
} from "./appProposalEdit";
import { TEAM_EDIT_MAX_EDITS } from "./appTeamEdit";

const HANDLE = z.string().max(64);
const SERVICE = z.string().max(64);
const ROW = z.string().max(80);
const EDITS = z.array(TOKEN_EDIT).max(TEAM_EDIT_MAX_EDITS);
const SEAT_DIFF = z.array(z.object({ row: ROW, member: z.string().max(32) }).strict()).max(TEAM_EDIT_MAX_EDITS);

/** `POST …/month-plans/edits/check`: `{ proposal, service, edits, seat? }` (D2). */
export const APP_PROPOSAL_CHECK_INPUT = z
  .object({ proposal: HANDLE, service: SERVICE, edits: EDITS, seat: z.object({ service: SERVICE, row: ROW }).strict().optional() })
  .strict();

/**
 * `POST …/month-plans/edits/save`: `{ proposal, service, changes }`, `changes` exactly as the check
 * answered it. The echoed `lines` and `diff` are accepted, bounded, and ignored (D2).
 */
export const APP_PROPOSAL_SAVE_INPUT = z
  .object({
    proposal: HANDLE,
    service: SERVICE,
    changes: z
      .array(
        z
          .object({
            service: SERVICE,
            // One line per row, every name entering and leaving it: a whole Coro replaced is long.
            lines: z.array(z.string().max(4000)).max(TEAM_EDIT_MAX_EDITS).optional(),
            diff: z.object({ added: SEAT_DIFF.optional(), removed: SEAT_DIFF.optional() }).strict().optional(),
            edits: EDITS,
            confirms: z.array(KEY).max(PROPOSAL_MAX_WAIVERS).optional(),
          })
          .strict(),
      )
      .max(4),
  })
  .strict();

/** The check door's answer (D3, D4). `deps` is for the tests; the door passes none. */
export async function runProposalCheck(args: AppProposalCheckArgs, principal: MonthPrincipal, deps?: EditorDeps): Promise<AppMonthAnswer> {
  const call = (body: Parameters<typeof checkProposalEditsResult>[0]) =>
    checkProposalEditsResult(body, principal, deps, "app_check_proposal_edits");

  if (args.seat || args.edits.length === 0) {
    const result = await call({ proposal: args.proposal, edits: args.edits, ...(args.seat ? { seat: args.seat } : {}) });
    return proposalCheckAnswer(result, args, null);
  }

  const row = firstEditRow(args.edits)!;
  const baseResult = await call({ proposal: args.proposal, edits: [], seat: { service: args.service, row } });
  const failed = baseCheckFailure(baseResult, args.service);
  if (failed) return failed;
  const base = editableService(contentOf(baseResult)!, args.service)!;

  const result = await call({ proposal: args.proposal, edits: args.edits });
  return proposalCheckAnswer(result, args, base);
}

/** The save door's answer (D3). `deps` is for the tests; the door passes none. */
export async function runProposalSave(args: AppProposalSaveArgs, principal: MonthPrincipal, deps?: EditorDeps): Promise<AppMonthAnswer> {
  const [change] = args.changes;
  const body = { proposal: args.proposal, edits: change.edits, confirms: change.confirms ?? [], saveId: proposalSaveId(args) };
  const save = () => saveProposalEditsResult(body, principal, deps, "app_save_proposal_edits");

  let result = await save();
  let sc = contentOf(result);
  // An overlapping resend of this very body may have won the transaction: ask once more.
  if (sc && isSuperseded(sc)) {
    result = await save();
    sc = contentOf(result);
  }
  if (!sc) return PROPOSAL_OUTCOME_UNKNOWN;
  if (isRefused(sc)) return saveRefusalAnswer(sc);
  if (sc.replayed !== true) return freshSaveAnswer(sc);

  const child = typeof sc.proposal === "string" ? sc.proposal : "";
  const completion = await checkProposalEditsResult(
    { proposal: child, edits: [], seat: { service: args.service, row: firstEditRow(change.edits)! } },
    principal,
    deps,
    "app_check_proposal_edits",
  );
  return replayedSaveAnswer(sc, completion);
}
