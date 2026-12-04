// POST /api/app/v1/admin/month-plans — the iPhone's «Generar mes» (A-M1, spec
// `2026-12-04-native-generate-month-design.md` D1–D4). The chat's `solve_month` plans it:
// `solveMonthResult` runs the same solver v3 the web's «Generar mes» runs (`planV3Month`) and stores
// the result as a private proposal bound to this admin, expiring in 7 days. It creates no service,
// writes no record and sends nothing.
//
// Guard as the A-W4 doors: `requireAppSession` (a manager), not a content-editor, a fresh access read
// (which binds the member-read scope, D3), the JSON read, the tool's own schema. The answer is
// `appMonthSolveAnswer`'s: structured fields only, never the tool's text (D4).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, jsonNoStore } from "@/app/appAuth/responses";
import { SOLVE_MONTH_INPUT, solveMonthResult } from "@/app/mcp/tools/solveMonth";
import { appMonthSolveAnswer } from "@/app/utils/appMonthPlan";
import { openMonthPlanDoor } from "@/app/utils/appMonthPlanDoor";

export const dynamic = "force-dynamic";
// The solve's own budget ends at 52 s (`MCP_SOFT_DEADLINE_MS`), as on the MCP route.
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();

  const opened = await openMonthPlanDoor(request, auth.session, SOLVE_MONTH_INPUT);
  if (!opened.ok) return opened.response;

  const result = await solveMonthResult(opened.args, opened.principal, undefined, "app_solve_month");
  const answer = appMonthSolveAnswer(result);
  return jsonNoStore(answer.body, answer.status);
}
