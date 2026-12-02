// POST /api/app/v1/admin/team-edits/[roleId]/save — the iPhone's «Editar equipo» save (A-W4, spec
// `2026-12-02-native-team-edit-design.md` D1–D5, D8). The chat card's save: `saveServiceEditsResult`
// reads the month fresh, verifies the signed change set, re-judges it, requires a waiver for every
// rule it breaks, then writes through `/admin`'s own PATCH writer (`editRole`, notices inline). A
// repeat of the same body is safe: what landed reads «ya estaba» and is neither written nor
// notified again — which is how the phone settles a lost answer.
//
// Guard as the check door. Wrapped: the writer delivers mail (the push in `after()`).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, jsonNoStore } from "@/app/appAuth/responses";
import { SAVE_SERVICE_EDITS_INPUT, saveServiceEditsResult } from "@/app/mcp/tools/serviceEditor";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { appTeamEditAnswer, teamEditSaveIssues } from "@/app/utils/appTeamEdit";
import { openTeamEditDoor } from "@/app/utils/appTeamEditDoor";

export const dynamic = "force-dynamic";
// The editor stops starting writes at 30 s and gives up waiting at 45 s; `after()` needs the rest.
export const maxDuration = 60;

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request, { params }: { params: Promise<{ roleId: string }> }): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();

  const opened = await openTeamEditDoor(request, auth.session, params, SAVE_SERVICE_EDITS_INPUT, teamEditSaveIssues);
  if (!opened.ok) return opened.response;

  const result = await saveServiceEditsResult(opened.args, opened.principal, undefined, "app_save_team_edit");
  const answer = appTeamEditAnswer(result, opened.roleId, "save");
  return jsonNoStore(answer.body, answer.status);
}
