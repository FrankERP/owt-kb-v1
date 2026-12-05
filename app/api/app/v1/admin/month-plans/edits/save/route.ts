// POST /api/app/v1/admin/month-plans/edits/save — the iPhone's «Guardar» of an edit to the month
// proposal (A-M2, spec `2026-12-05-native-edit-month-proposal-design.md` D2–D3). The chat card's
// proposal editor saves it: `saveProposalEditsResult` replays the edit list, refuses any rule finding
// the body does not confirm, and stores the result as a NEW version of the proposal in one
// transaction with the base's `supersededBy`. It writes only that private record: no service, no
// fairness record, no mail. «Crear borradores» then applies the new version.
//
// Guard as A-M1's doors (`openMonthPlanDoor`), then the narrowing (`proposalSaveIssues`, D2): one
// change, for `service`, its edits inside that service. The `saveId` is derived from the body, so
// the same body sent again finds what a lost first attempt stored (`runProposalSave`, D3).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, jsonNoStore } from "@/app/appAuth/responses";
import { openMonthPlanDoor } from "@/app/utils/appMonthPlanDoor";
import { proposalSaveIssues } from "@/app/utils/appProposalEdit";
import { APP_PROPOSAL_SAVE_INPUT, runProposalSave } from "@/app/utils/appProposalEditDoor";

export const dynamic = "force-dynamic";
// A save, at most a second ask, and a replay's completion (D3).
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();

  const opened = await openMonthPlanDoor(request, auth.session, APP_PROPOSAL_SAVE_INPUT);
  if (!opened.ok) return opened.response;
  const issues = proposalSaveIssues(opened.args);
  if (issues.length) return jsonNoStore({ error: "invalid_request", conflict: false, details: { issues } }, 400);

  const answer = await runProposalSave(opened.args, opened.principal);
  return jsonNoStore(answer.body, answer.status);
}
