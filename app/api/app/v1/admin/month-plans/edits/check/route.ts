// POST /api/app/v1/admin/month-plans/edits/check — the iPhone's «Editar» on a planned service of the
// month proposal, before anything is created (A-M2, spec
// `2026-12-05-native-edit-month-proposal-design.md` D2–D4). The chat card's proposal editor judges
// it: `checkProposalEditsResult` replays the edit list from the stored proposal through the planner's
// gates, against current members and the proposal's bound rules. Read-only: it stores and sends
// nothing. With `seat`, it lists that seat's candidates.
//
// Guard as A-M1's doors: `requireAppSession` (a manager), not a content-editor, a fresh access read
// (which binds the principal from the LIVE role), the JSON read, a strict schema, then the
// one-service narrowing (`proposalCheckIssues`, D2). The handle is in the body, never the path, so
// it stays out of request logs. The answer is A-W4's wire (`appProposalEdit.ts`, D3).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, jsonNoStore } from "@/app/appAuth/responses";
import { openMonthPlanDoor } from "@/app/utils/appMonthPlanDoor";
import { proposalCheckIssues } from "@/app/utils/appProposalEdit";
import { APP_PROPOSAL_CHECK_INPUT, runProposalCheck } from "@/app/utils/appProposalEditDoor";

export const dynamic = "force-dynamic";
// Two editor calls, the second with the month check (D4).
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();

  const opened = await openMonthPlanDoor(request, auth.session, APP_PROPOSAL_CHECK_INPUT);
  if (!opened.ok) return opened.response;
  const issues = proposalCheckIssues(opened.args);
  if (issues.length) return jsonNoStore({ error: "invalid_request", conflict: false, details: { issues } }, 400);

  const answer = await runProposalCheck(opened.args, opened.principal);
  return jsonNoStore(answer.body, answer.status);
}
