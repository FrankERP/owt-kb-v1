import "server-only";

import { loadAppGrant } from "@/app/appAuth/grantStore";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import type { AppSession } from "@/app/appAuth/requireAppSession";

/**
 * N-PF1 D3 — a recent sign-in for the two identity changes (the login email and the password).
 *
 * A phone grant is a 90-day bearer that refreshes silently, so on the phone those two changes need
 * the grant to have been CREATED (a real, visible sign-in: a code exchange, never a refresh) in the
 * last {@link RECENT_SIGN_IN_MS}. The grant is read FRESH, never from the token's claims; a grant
 * with no `createdAt` reads as not recent.
 *
 * This is not a «reduced-power session» (ADR-0091): every grant keeps the same power, and a fresh
 * sign-in is an ordinary grant. It is a step-up that asks for proof of the person before two changes
 * that hand over the account.
 *
 * `requireRecentSignIn` refuses (403 `reauth_required`); `recentSignInState` only reports, for
 * `GET /api/app/v1/me/settings`. A static test (`recentSignInCoverage.test.ts`) refuses any
 * `/api/app/v1` route, or `app*Door.ts` module it imports, that reaches an email or password writer
 * without calling one of the two.
 */

export const RECENT_SIGN_IN_MS = 10 * 60 * 1000;

export const REAUTH_REQUIRED = {
  error: "Por seguridad, vuelve a entrar para hacer este cambio.",
  code: "reauth_required",
} as const;

export type RecentSignIn =
  | { ok: true; recent: boolean; until: string | null }
  | { ok: false; response: Response };

/** Whether `createdAt` (an ISO time or null) is within the window at `now`. Pure. */
export function signedInRecently(createdAt: string | null, now: Date): { recent: boolean; until: string | null } {
  if (!createdAt) return { recent: false, until: null };
  const at = Date.parse(createdAt);
  if (!Number.isFinite(at) || at > now.getTime() + 60_000) return { recent: false, until: null };
  const until = at + RECENT_SIGN_IN_MS;
  return until > now.getTime() ? { recent: true, until: new Date(until).toISOString() } : { recent: false, until: null };
}

/** Reports whether the calling grant signed in recently. A failed grant read is a 503, never «recent». */
export async function recentSignInState(session: AppSession, now: Date = new Date()): Promise<RecentSignIn> {
  const loaded = await loadAppGrant(session.grantId, { fresh: true });
  if (!loaded.ok) {
    // `requireAppSession` just read this grant; anything but a live one now is a race or an outage.
    return { ok: false, response: appUnavailableResponse() };
  }
  return { ok: true, ...signedInRecently(loaded.grant.createdAt, now) };
}

/** Refuses with 403 `reauth_required` unless the calling grant signed in recently. */
export async function requireRecentSignIn(
  session: AppSession,
  now: Date = new Date(),
): Promise<{ ok: true } | { ok: false; response: Response }> {
  const state = await recentSignInState(session, now);
  if (!state.ok) return state;
  if (!state.recent) return { ok: false, response: jsonNoStore({ ...REAUTH_REQUIRED }, 403) };
  return { ok: true };
}
