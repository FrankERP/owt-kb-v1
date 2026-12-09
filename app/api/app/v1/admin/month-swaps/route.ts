// POST /api/app/v1/admin/month-swaps — the iPhone's «Intercambiar» (A-M3 D2, D7): a whole team between
// two dates, or one section between two services. NOT an editor edit, on purpose (D1): the chat's
// `swap_assignment` does it through `/admin`'s own swap writer (`swapRoles`), which asserts both
// revisions and both locks in ONE transaction (a partial swap is impossible), refuses the topology
// the web refuses, judges no rule, and queues each published service's notices.
//
// The body is `{ month, kind, path?, services: [{serviceId, rev}, {serviceId, rev}] }`: the door takes
// `month` off, parses the rest with the tool's own schema, and requires both STORED dates in `month`,
// today or later (D3). The revisions are the board the admin is looking at: a service changed since
// is refused `stale_revision`, never swapped blind. The phone never resends after a lost answer.
//
// Guard as the other month doors. Wrapped: the swap queues mail.

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, jsonNoStore } from "@/app/appAuth/responses";
import { SWAP_ASSIGNMENT_INPUT, swapAssignmentResult } from "@/app/mcp/tools/swapAssignment";
import { serviceTodayIso } from "@/app/components/admin/serviceReadiness";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { loadCanonicalRolesByIds } from "@/app/utils/roleWriteOps";
import { storedRoleDate } from "@/app/utils/roleWriteRequest";
import { APP_MONTH_SWAP_INPUT, appSwapAnswer, swapIssues } from "@/app/utils/appMonthEdit";
import { invalidBody, openMonthEditDoor } from "@/app/utils/appMonthEditDoor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();

  const opened = await openMonthEditDoor(request, auth.session, APP_MONTH_SWAP_INPUT);
  if (!opened.ok) return opened.response;
  const { month, ...rest } = opened.args as { month: string } & Record<string, unknown>;
  const parsed = SWAP_ASSIGNMENT_INPUT.safeParse(rest);
  if (!parsed.success) return invalidBody([...new Set(parsed.error.issues.map((i) => String(i.path[0] ?? "payload")))]);

  // D3: both services of this month and not past, by their STORED dates (swap admission has no past test).
  const ids = parsed.data.services.map((s) => s.serviceId);
  let dates: Array<string | null>;
  try {
    const rows = await loadCanonicalRolesByIds(ids);
    dates = ids.map((id) => {
      const row = rows.find((r) => r._id === id);
      return row ? storedRoleDate(row) : null;
    });
  } catch {
    return jsonNoStore({ error: "unavailable" }, 503);
  }
  const issues = swapIssues(dates, month, serviceTodayIso());
  if (issues.length) return invalidBody(issues);

  const result = await swapAssignmentResult(parsed.data, "app_swap_month_services", auth.session.sanityId);
  const answer = appSwapAnswer(result);
  return jsonNoStore(answer.body, answer.status);
}
