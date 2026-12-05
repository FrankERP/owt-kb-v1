// POST /api/app/v1/admin/fairness/register — the iPhone's «Registrar elegibilidad de {mes}» (A-M3 D11).
// The body is `{ month, expectedRev }` only: the door builds the record ON THE SERVER, as the web panel
// does in the browser — `resolveMonthEligibility` over fresh reads of the SAVED rules (`readRules`)
// and the members — and calls the web route's own writer, `commitFairnessMonths` (engine gate,
// validation, `executeFairnessMonthWrites`; a byte-identical replay answers `unchanged`, a stale
// `expectedRev` is refused). `recordedBy` is the principal's member id. The phone never builds the
// body: the resolver needs the full roster with ids and unavailable dates (ADR-0091).
//
// Guard as the other month doors. Wrapped: its commit module is a delivery-capable import (it sends
// nothing).

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { appForbiddenResponse, jsonNoStore } from "@/app/appAuth/responses";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { APP_FAIRNESS_REGISTER_INPUT, appRegisterAnswer } from "@/app/utils/appMonthEdit";
import { openMonthEditDoor, registerMonth } from "@/app/utils/appMonthEditDoor";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "manager" });
  if (!auth.ok) return auth.response;
  if (auth.session.access.role === "content-editor") return appForbiddenResponse();

  const opened = await openMonthEditDoor(request, auth.session, APP_FAIRNESS_REGISTER_INPUT);
  if (!opened.ok) return opened.response;

  let outcome: Awaited<ReturnType<typeof registerMonth>>;
  try {
    outcome = await registerMonth(opened.args.month, opened.args.expectedRev, opened.principal);
  } catch {
    // A read failed before the commit: nothing was written.
    return jsonNoStore({ error: "unavailable" }, 503);
  }
  const answer = appRegisterAnswer(outcome);
  return jsonNoStore(answer.body, answer.status);
}
