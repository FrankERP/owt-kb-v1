// POST /api/app/v1/me/delete-account `{ "confirm": "delete-account" }`: the person deletes their own
// account (AD1, spec 2026-12-15-account-deletion-design.md D2). The session guard first, then a sign-in
// in the last 10 minutes (`requireRecentSignIn`, 403 `reauth_required`), then the body. The person deleted
// is always `session.sanityId` (app sessions never impersonate). `deleteOwnAccount` commits steps A and
// B; step C runs in `after()`, so a slow cleanup never turns a committed deletion into a timeout, and its
// failures do not change the 200 (the daily sweep redoes them).

import { after } from "next/server";

import { requireAppSession } from "@/app/appAuth/requireAppSession";
import { jsonNoStore } from "@/app/appAuth/responses";
import { requireRecentSignIn } from "@/app/appAuth/recentSignIn";
import { deleteOwnAccount, finishAccountDeletion } from "@/app/utils/memberSelfDeleteCommit";
import { notifyAdminsOfDeletedSeats } from "@/app/utils/deletedSeatsNotify";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";

export const dynamic = "force-dynamic";
// Step C waits 31 s (past the access cache's TTL) before its second sweep; the budget keeps it alive.
export const maxDuration = 60;

export const POST = withVerificationRunContext(postHandler);

async function postHandler(request: Request): Promise<Response> {
  const auth = await requireAppSession(request, { needs: "self" });
  if (!auth.ok) return auth.response;
  const { session } = auth;

  const recent = await requireRecentSignIn(session);
  if (!recent.ok) return recent.response;

  const raw = (await request.json().catch(() => null)) as { confirm?: unknown } | null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.confirm !== "delete-account") {
    return jsonNoStore({ error: "Cuerpo inválido." }, 400);
  }

  const outcome = await deleteOwnAccount(session.sanityId);
  if (outcome.status === 200) {
    const { match } = outcome;
    // Beside the cleanup, never before it: the admins hear which upcoming seats are now «Exmiembro» (two
    // short reads and one push, bounded by the push's own 10 s), while the cleanup's second sweep waits.
    after(() => Promise.all([finishAccountDeletion(match), notifyAdminsOfDeletedSeats(match.memberId)]));
    return jsonNoStore(outcome.body, 200);
  }
  const headers = outcome.status === 503 ? { "Retry-After": "30" } : undefined;
  return jsonNoStore(outcome.body, outcome.status, headers);
}
