import "server-only";

import bcrypt from "bcryptjs";
import { createHmac, timingSafeEqual } from "node:crypto";
import { serverClient, writeClient } from "@/sanity/lib/serverClient";
import { priv } from "@/app/utils/memberPrivateGroq";
import {
  PASSWORD_ATTEMPTS_TYPE,
  passwordAttemptsDocId,
  reserveAttempt,
  resetAttempts,
} from "@/app/utils/memberPasswordCommit";
import { APP_REVOKE_REASON, revokeAllAppGrants } from "@/app/appAuth/grantStore";
import { canonicalOrigin } from "@/app/mcp/oauth/origin";
import { RECENT_SIGN_IN_MS, signedInRecently } from "@/app/appAuth/recentSignIn";

/**
 * The web's account protections (Fable review 2026-12-23, finding 4). The native app already asked
 * for a recent sign-in before the two changes that hand over an account (the login email and the
 * password, `recentSignIn.ts`); the web asked for nothing, had no limit on wrong passwords at sign-in,
 * and a password change left every other browser and phone signed in.
 *
 * - {@link checkPasswordLimited}: the sign-in's compare goes through the same five-per-15-minutes
 *   counter as the change-password form (`passwordAttempts.<id>`), reserved BEFORE the compare.
 * - {@link proveIdentityForChange}: an email change or a first password needs the current password
 *   when one is stored, or a sign-in in the last ten minutes when none is (a Google-only member).
 * - {@link endOtherSessions}: a password change or reset stamps `sessionsValidAfter` (read by
 *   `getMemberAccess`; the `jwt` callback drops an older web session) and revokes the person's app
 *   grants, except the phone making the change.
 * - {@link sessionProof}: lets the browser that made the change keep its own session. The proof is
 *   handed only to the request that changed the password, so a copied cookie cannot use it.
 */

export const STEP_UP_ERROR = {
  passwordNeeded: "Escribe tu contraseña actual para cambiar el correo.",
  passwordWrong: "La contraseña actual es incorrecta.",
  reauth: "Por seguridad, vuelve a entrar para hacer este cambio.",
  tooMany: "Demasiados intentos. Espera unos minutos.",
  unavailable: "No se pudo verificar. Intenta de nuevo.",
  impersonating: "No puedes cambiar el correo ni la contraseña de alguien mientras ves la app como esa persona.",
} as const;

export type LimitedCheck = { ok: true } | { ok: false; reason: "wrong" | "too_many" | "unavailable" };

/** A password compare under the per-member counter. A success resets the count. */
export async function checkPasswordLimited(
  memberId: string,
  password: string,
  hash: string,
  now: () => Date = () => new Date(),
): Promise<LimitedCheck> {
  const reserved = await reserveAttempt(memberId, now);
  if (!reserved.ok && reserved.outcome.status !== 429 && process.env.NODE_ENV === "development") {
    // A local checkout without Sanity tokens cannot keep the counter; there, sign-in compares as it
    // always did instead of refusing every password. Production fails closed.
    return (await bcrypt.compare(password, hash)) ? { ok: true } : { ok: false, reason: "wrong" };
  }
  if (!reserved.ok) return { ok: false, reason: reserved.outcome.status === 429 ? "too_many" : "unavailable" };
  const valid = await bcrypt.compare(password, hash);
  if (!valid) return { ok: false, reason: "wrong" };
  await resetAttempts(memberId, reserved.rev);
  return { ok: true };
}

/** Pure: did this web session sign in within the step-up window? Missing means no. */
export function webSignedInRecently(signedInAt: number | undefined | null, now: Date = new Date()): boolean {
  if (typeof signedInAt !== "number" || !Number.isFinite(signedInAt)) return false;
  return signedInRecently(new Date(signedInAt).toISOString(), now).recent;
}

export type StepUpOutcome = { ok: true } | { ok: false; status: number; error: string; code: string };

/**
 * Proof of the person before an identity change on the web. With a stored hash, the current password
 * (counted). Without one, a recent sign-in. `currentPassword` is ignored when there is no hash.
 */
export async function proveIdentityForChange(
  memberId: string,
  input: { currentPassword?: unknown; signedInAt?: number | null; skipWhenPasswordStored?: boolean },
  now: () => Date = () => new Date(),
): Promise<StepUpOutcome> {
  let stored: { passwordHash?: string | null } | null;
  try {
    stored = await serverClient.fetch<{ passwordHash?: string | null } | null>(
      `*[_type == "teamMembers" && _id == $id][0] { "passwordHash": ${priv("passwordHash")} }`,
      { id: memberId },
    );
  } catch {
    return { ok: false, status: 503, error: STEP_UP_ERROR.unavailable, code: "unavailable" };
  }
  const hash = stored?.passwordHash;
  // The password change compares the current password itself, under the same counter: comparing
  // here too would count one attempt twice.
  if (hash && input.skipWhenPasswordStored) return { ok: true };
  if (hash) {
    const current = typeof input.currentPassword === "string" ? input.currentPassword : "";
    if (!current) return { ok: false, status: 400, error: STEP_UP_ERROR.passwordNeeded, code: "current_password_required" };
    const checked = await checkPasswordLimited(memberId, current, hash, now);
    if (checked.ok) return { ok: true };
    if (checked.reason === "too_many") return { ok: false, status: 429, error: STEP_UP_ERROR.tooMany, code: "too_many" };
    if (checked.reason === "unavailable") return { ok: false, status: 503, error: STEP_UP_ERROR.unavailable, code: "unavailable" };
    return { ok: false, status: 400, error: STEP_UP_ERROR.passwordWrong, code: "current_password_wrong" };
  }
  if (webSignedInRecently(input.signedInAt, now())) return { ok: true };
  return { ok: false, status: 403, error: STEP_UP_ERROR.reauth, code: "reauth_required" };
}

/**
 * After a password change or reset: every earlier session of this person ends. Best effort on each
 * half (the password is already changed; a failure is logged, not returned as a failed change).
 * Answers the stamp, for {@link sessionProof}, or null when it could not be written.
 */
export async function endOtherSessions(
  memberId: string,
  opts: { keepGrantId?: string; now?: Date; origin?: string } = {},
): Promise<string | null> {
  const now = opts.now ?? new Date();
  const validAfter = now.toISOString();
  let stamped: string | null = null;
  try {
    const _id = passwordAttemptsDocId(memberId);
    await writeClient.createIfNotExists({
      _id,
      _type: PASSWORD_ATTEMPTS_TYPE,
      member: { _type: "reference", _ref: memberId, _weak: true },
      count: 0,
      windowStart: validAfter,
    });
    // `count: 0` too: after a reset the person must be able to sign in with the new password at once,
    // not wait out a lockout the old password earned.
    await writeClient.patch(_id).set({ sessionsValidAfter: validAfter, count: 0 }).commit();
    stamped = validAfter;
  } catch (err) {
    console.error("[step-up] sessionsValidAfter write failed:", err instanceof Error ? err.message : err);
  }
  // The phone's own origin when a phone made the change, so a preview revokes its own grants.
  const origin = opts.origin ?? canonicalOrigin();
  if (origin) {
    const revoked = await revokeAllAppGrants(memberId, origin, APP_REVOKE_REASON.password, now, opts.keepGrantId);
    if (!revoked.ok) console.error("[step-up] app grant revoke after password change failed");
  }
  return stamped;
}

function proofSecret(): string | null {
  const s = process.env.NEXTAUTH_SECRET;
  return typeof s === "string" && s.length > 0 ? s : null;
}

/** HMAC over member + stamp; null without a secret (the browser then signs in again, never worse). */
export function sessionProof(memberId: string, validAfter: string): string | null {
  const secret = proofSecret();
  if (!secret) return null;
  return createHmac("sha256", secret).update(`session-proof:${memberId}:${validAfter}`).digest("base64url");
}

/** A proof is good for this long after the change: the browser renews right away or signs in again. */
export const SESSION_PROOF_WINDOW_MS = 10 * 60 * 1000;

export function verifySessionProof(
  memberId: string,
  validAfter: string | undefined,
  proof: unknown,
  nowMs: number = Date.now(),
): boolean {
  if (!validAfter || typeof proof !== "string" || proof === "") return false;
  const at = Date.parse(validAfter);
  if (!Number.isFinite(at) || nowMs - at > SESSION_PROOF_WINDOW_MS) return false;
  const expected = sessionProof(memberId, validAfter);
  if (!expected) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(proof);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Pure: a web session older than the stamp is over. */
export function sessionEndedByPasswordChange(signedInAt: number | undefined | null, validAfter: string | undefined): boolean {
  if (!validAfter) return false;
  const at = Date.parse(validAfter);
  if (!Number.isFinite(at)) return false;
  return (typeof signedInAt === "number" && Number.isFinite(signedInAt) ? signedInAt : 0) < at;
}

export { RECENT_SIGN_IN_MS };
