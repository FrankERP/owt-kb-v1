// POST /api/app/v1/admin/team-edits/[roleId]/check — the iPhone's «Editar equipo» check (A-W4, spec
// `2026-12-02-native-team-edit-design.md` D1–D5). The chat card's server editor judges it:
// `checkServiceEditsAppResult` replays the edit list on the stored month through the planner's gates,
// judges the service's target as a diff, signs the change set and mints a waiver for each forced
// rule. Read-only: it writes and sends nothing. With `seat`, it lists that seat's candidates.
//
// Guard as the A-W3 doors: `requireAppSession` (a manager), not a content-editor, a malformed id 404
// before any read, a fresh access read (which also binds the member-read scope, D3), the JSON read,
// the editor's own schema, the one-service narrowing (D4). The answer is `appTeamEditAnswer`'s (D5).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, jsonNoStore } from "@/app/appAuth/responses";
import { CHECK_SERVICE_EDITS_APP_INPUT, checkServiceEditsAppResult } from "@/app/mcp/tools/serviceEditor";
import { appTeamEditAnswer, teamEditCheckIssues } from "@/app/utils/appTeamEdit";
import { openTeamEditDoor } from "@/app/utils/appTeamEditDoor";

export const dynamic = "force-dynamic";
// A month check reads the fairness ledger and judges the whole month.
export const maxDuration = 60;

export async function POST(request: Request, { params }: { params: Promise<{ roleId: string }> }): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();

  const opened = await openTeamEditDoor(request, auth.session, params, CHECK_SERVICE_EDITS_APP_INPUT, teamEditCheckIssues);
  if (!opened.ok) return opened.response;

  const result = await checkServiceEditsAppResult(opened.args, opened.principal, undefined, "app_check_team_edit");
  const answer = appTeamEditAnswer(result, opened.roleId, "check");
  return jsonNoStore(answer.body, answer.status);
}
