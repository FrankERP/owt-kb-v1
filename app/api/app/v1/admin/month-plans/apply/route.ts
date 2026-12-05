// POST /api/app/v1/admin/month-plans/apply — the iPhone's «Crear borradores» (A-M1, spec
// `2026-12-04-native-generate-month-design.md` D2, D4, D5). The chat's `apply_schedule` does it:
// `applyScheduleResult` re-reads everything, writes the horizon's eligibility records, then creates
// each planned service as a DRAFT through `createRole`, recognising by receipt whatever an earlier
// call created. A repeat with the same proposal is always safe.
//
// Not wrapped in `withVerificationRunContext`, on purpose: drafts send nothing (`published: false`
// in `applySchedule.ts`, pinned by `monthPlanDoors.test.ts`) and the records write sends nothing. A
// later slice that publishes through this door must wrap it.
//
// The body is `{ proposal, waivers? }` — the handle in the body, never the path, so it stays out of
// request logs. `waivers` (A-M2 D5) is what the phone's save of a forced seat answered, forwarded
// exactly: the tool compares it with the version's own before any write. The answer is
// `appMonthApplyAnswer`'s: structured fields only, never the tool's text (D4).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, jsonNoStore } from "@/app/appAuth/responses";
import { APPLY_SCHEDULE_INPUT, applyScheduleResult } from "@/app/mcp/tools/applySchedule";
import { appMonthApplyAnswer } from "@/app/utils/appMonthPlan";
import { openMonthPlanDoor } from "@/app/utils/appMonthPlanDoor";

export const dynamic = "force-dynamic";
// The tool starts no create after 40 s and stops sweeping at 45 s.
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();

  // The tool's own strict schema: `{ proposal, waivers? }`, the waivers its own `WAIVER_ITEM`s.
  const opened = await openMonthPlanDoor(request, auth.session, APPLY_SCHEDULE_INPUT);
  if (!opened.ok) return opened.response;

  const { proposal, waivers } = opened.args;
  const result = await applyScheduleResult({ proposal, ...(waivers ? { waivers } : {}) }, opened.principal, undefined, "app_apply_month");
  const answer = appMonthApplyAnswer(result);
  return jsonNoStore(answer.body, answer.status);
}
