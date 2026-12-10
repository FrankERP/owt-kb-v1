// The native app's «Mensajes del servicio» doors (A-W2; the A-W1 doors inline the same three
// checks): after `requireAppSession(request, { needs: "manager" })`
// and its content-editor check, ONE fresh access read decides again, because the token's level is
// up to 30 seconds old. Not active → 401 `account_disabled`; no longer a manager, or now a
// content-editor → 403; a failed read → 503. Never a write after any of them.

import { fetchMemberAccessFresh, type MemberAccess } from "@/app/utils/memberAccess";
import { meetsNeeds } from "./levels";
import { appForbiddenResponse, appUnauthorizedResponse, appUnavailableResponse } from "./responses";

/**
 * The same decision, keeping the fresh access for a door that binds something to the LIVE role
 * (A-W4 D3: whether the team editor reads every ministry's members). Never the token's level.
 */
export async function freshAdminAccess(
  memberId: string,
): Promise<{ ok: true; access: MemberAccess } | { ok: false; response: Response }> {
  let fresh: MemberAccess;
  try {
    fresh = await fetchMemberAccessFresh(memberId);
  } catch {
    return { ok: false, response: appUnavailableResponse() };
  }
  if (!fresh.active) return { ok: false, response: appUnauthorizedResponse("account_disabled") };
  if (!meetsNeeds(fresh, "manager") || fresh.role === "content-editor") return { ok: false, response: appForbiddenResponse() };
  return { ok: true, access: fresh };
}

/** Null when the caller is still an admin or super-admin; otherwise the response to send. */
export async function refuseUnlessFreshAdmin(memberId: string): Promise<Response | null> {
  const fresh = await freshAdminAccess(memberId);
  return fresh.ok ? null : fresh.response;
}

/**
 * The song doors' fresh read (N-S1 D2): active and still a manager (super-admin, admin or
 * content-editor), on the LIVE access. Not active → 401 `account_disabled`; not a manager → 403; a
 * failed read → 503. Never a write after any of them.
 */
export async function freshManagerAccess(
  memberId: string,
): Promise<{ ok: true; access: MemberAccess } | { ok: false; response: Response }> {
  let fresh: MemberAccess;
  try {
    fresh = await fetchMemberAccessFresh(memberId);
  } catch {
    return { ok: false, response: appUnavailableResponse() };
  }
  if (!fresh.active) return { ok: false, response: appUnauthorizedResponse("account_disabled") };
  if (!meetsNeeds(fresh, "manager")) return { ok: false, response: appForbiddenResponse() };
  return { ok: true, access: fresh };
}
