import "server-only";

import bcrypt from "bcryptjs";
import { serverClient, writeClient } from "@/sanity/lib/serverClient";
import { hasReadToken } from "@/app/utils/calendarFeedToken";
import { checkLeakedPassword, LEAKED_PASSWORD_ERROR } from "@/app/utils/leakedPassword";
import { priv } from "@/app/utils/memberPrivateGroq";
import { commitMemberGuarded, commitMemberUnguarded } from "@/app/utils/memberPrivateWrite";

/**
 * A member's OWN password (N-PF1 D1 + D4) — moved out of `POST /api/me/password`; called by that route
 * and by the native app's `POST /api/app/v1/me/password` (which also requires a recent sign-in, D3,
 * before it calls this). The caller authenticates and passes the member id from its own session.
 *
 * The other writer of `passwordHash` lives here too: {@link setMemberPasswordAsAdmin}, the super-admin's
 * (`/api/admin/set-password` and the native app's Personas door, N-PE1 D8), outside this counter.
 *
 * What it adds to the old route (the web's answers otherwise byte-identical):
 * - D4: wrong `current` answers are limited to {@link MAX_ATTEMPTS} per {@link WINDOW_MS} per member,
 *   with a counter on the private `passwordAttempts.<memberId>` document. The attempt is RESERVED
 *   BEFORE the compare — a plain `create` for the first (never `createIfNotExists`, which never
 *   conflicts), `ifRevisionId` after — so a burst of parallel guesses yields at most five compares.
 *   Fails closed: no read token, a failed read or three lost reservation races answer 503 and compare
 *   nothing. A success resets the count to 0 under the reservation's revision; the limiter never deletes
 *   the document (only {@link deletePasswordAttempts} does, once the account is deleted, AD1).
 *   A request with a stored hash but no `current` answers 400 before reserving (A7).
 * - The hash write is pinned to the member revision the compare used; on a conflict the member is
 *   re-read and `current` RE-COMPARED against the re-read hash (no second reservation); a second
 *   conflict answers 409.
 *
 * - ADR-0109: a new password found in a known leak is refused (400), asked before anything is reserved.
 *
 * Sends nothing; listed in `DELIVERY_CAPABLE_IMPORTS` only because every `*Commit` is.
 */

export const MAX_ATTEMPTS = 5;
export const WINDOW_MS = 15 * 60 * 1000;
const RESERVE_TRIES = 3;
const BUSY_TRIES = 5;
/** Sanity takes 25 writes a second from one server address: a whole team signing in at once can pass it. */
const BUSY_WAIT_MS = 200;
export const PASSWORD_ATTEMPTS_TYPE = "passwordAttempts";

export function passwordAttemptsDocId(memberId: string): string {
  return `${PASSWORD_ATTEMPTS_TYPE}.${memberId}`;
}

export const PASSWORD_ERROR = {
  tooShort: "La nueva contraseña debe tener al menos 8 caracteres.",
  currentRequired: "Se requiere la contraseña actual.",
  currentWrong: "La contraseña actual es incorrecta.",
  tooMany: "Demasiados intentos. Espera unos minutos.",
  unavailable: "No se pudo cambiar la contraseña. Intenta de nuevo.",
  changed: "Tu cuenta cambió mientras guardabas. Intenta de nuevo.",
  notFound: "Miembro no encontrado.",
  leaked: LEAKED_PASSWORD_ERROR,
} as const;

export interface PasswordOutcome {
  status: number;
  body: Record<string, unknown>;
}

interface StoredMember {
  _rev: string;
  passwordHash: string | null;
}

interface StoredCounter {
  _rev: string;
  count: unknown;
  windowStart: unknown;
}

const refuse = (status: number, error: string): PasswordOutcome => ({ status, body: { error } });

export function isConflict(err: unknown): boolean {
  const e = err as { statusCode?: unknown; response?: { statusCode?: unknown } } | null;
  return e?.statusCode === 409 || e?.response?.statusCode === 409;
}

/** «Too many requests»: nothing was written, so the same write may be sent again after a pause. */
export function isBusy(err: unknown): boolean {
  const e = err as { statusCode?: unknown; response?: { statusCode?: unknown } } | null;
  return e?.statusCode === 429 || e?.response?.statusCode === 429;
}

/** A pause with jitter, so a crowd that was refused together does not come back together. */
export const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms * (0.5 + Math.random())));

async function readMember(memberId: string): Promise<StoredMember | null> {
  return serverClient.fetch<StoredMember | null>(
    // The DATA revision and the hash, wherever they live (ADR-0095).
    `*[_type == "teamMembers" && _id == $id][0] { "_rev": ${priv("_rev")}, "passwordHash": ${priv("passwordHash")} }`,
    { id: memberId },
  );
}

/** The window's state for a stored counter: what the next reservation writes, or a refusal. */
export function nextReservation(
  stored: { count: unknown; windowStart: unknown } | null,
  now: Date,
): { ok: true; count: number; windowStart: string } | { ok: false } {
  const nowIso = now.toISOString();
  if (!stored) return { ok: true, count: 1, windowStart: nowIso };
  const start = typeof stored.windowStart === "string" ? Date.parse(stored.windowStart) : NaN;
  const count = typeof stored.count === "number" && Number.isFinite(stored.count) ? stored.count : 0;
  // An expired, missing or unreadable window starts a new one (the count says nothing about now).
  if (!Number.isFinite(start) || now.getTime() - start >= WINDOW_MS || start > now.getTime()) {
    return { ok: true, count: 1, windowStart: nowIso };
  }
  if (count >= MAX_ATTEMPTS) return { ok: false };
  return { ok: true, count: count + 1, windowStart: new Date(start).toISOString() };
}

type Reserved = { ok: true; rev: string } | { ok: false; outcome: PasswordOutcome };

/** The document a counter lives on, and what its first write carries beside the count. */
export interface CounterTarget {
  _id: string;
  seed: { _type: string } & Record<string, unknown>;
}

const memberCounter = (memberId: string): CounterTarget => ({
  _id: passwordAttemptsDocId(memberId),
  seed: { _type: PASSWORD_ATTEMPTS_TYPE, member: { _type: "reference", _ref: memberId, _weak: true } },
});

/** D4 step 1–3: one committed reservation, or the refusal that stops the compare. */
export async function reserveAttempt(memberId: string, now: () => Date): Promise<Reserved> {
  return reserveOn(memberCounter(memberId), now);
}

/**
 * The one implementation of «five per window, reserved before the compare»: a member's counter, and the
 * shadow counter of an email nobody has (`signInLimit.ts`), which must behave exactly the same.
 */
export async function reserveOn(target: CounterTarget, now: () => Date): Promise<Reserved> {
  // An untokened read of a dotted id answers «no record» with no error: the limit would never fire.
  if (!hasReadToken()) return { ok: false, outcome: refuse(503, PASSWORD_ERROR.unavailable) };
  const { _id, seed } = target;
  let busy = 0;
  for (let attempt = 0; attempt < RESERVE_TRIES; attempt++) {
    let stored: StoredCounter | null;
    try {
      stored = await serverClient.fetch<StoredCounter | null>(
        `*[_id == $id][0] { _rev, count, windowStart }`,
        { id: _id },
      );
    } catch {
      return { ok: false, outcome: refuse(503, PASSWORD_ERROR.unavailable) };
    }
    const next = nextReservation(stored, now());
    if (!next.ok) return { ok: false, outcome: refuse(429, PASSWORD_ERROR.tooMany) };
    try {
      const written = stored
        ? await writeClient
            .patch(_id)
            .ifRevisionId(stored._rev)
            .set({ count: next.count, windowStart: next.windowStart })
            .commit()
        : await writeClient.create({ _id, ...seed, count: next.count, windowStart: next.windowStart });
      return { ok: true, rev: (written as { _rev: string })._rev };
    } catch (err) {
      // A lost race (a revision conflict, or «already exists» for the first create): read again.
      if (isConflict(err)) continue;
      // Not a lost race: it does not use up one of the three.
      if (isBusy(err) && busy < BUSY_TRIES) {
        busy += 1;
        attempt -= 1;
        await pause(BUSY_WAIT_MS * busy);
        continue;
      }
      return { ok: false, outcome: refuse(503, PASSWORD_ERROR.unavailable) };
    }
  }
  return { ok: false, outcome: refuse(503, PASSWORD_ERROR.unavailable) };
}

/** Read only: has this counter already used up its window? A failed read says no; the reservation decides. */
export async function isLockedOn(_id: string, now: () => Date): Promise<boolean> {
  if (!hasReadToken()) return false;
  try {
    const stored = await serverClient.fetch<StoredCounter | null>(`*[_id == $id][0] { _rev, count, windowStart }`, { id: _id });
    return !nextReservation(stored, now()).ok;
  } catch {
    return false;
  }
}

/** After a committed change: the count back to 0, under the reservation's revision. Never fails the change. */
export async function resetAttempts(memberId: string, rev: string): Promise<void> {
  try {
    await writeClient.patch(passwordAttemptsDocId(memberId)).ifRevisionId(rev).set({ count: 0 }).commit();
  } catch {
    // A conflict means another attempt reserved meanwhile: it keeps its count. Anything else expires
    // with the window.
    console.warn("[password] attempt counter reset skipped");
  }
}

export async function setOwnPassword(
  memberId: string,
  raw: unknown,
  opts: { now?: () => Date } = {},
): Promise<PasswordOutcome> {
  const now = opts.now ?? (() => new Date());
  const { currentPassword, newPassword } = (raw && typeof raw === "object" ? raw : {}) as {
    currentPassword?: unknown;
    newPassword?: unknown;
  };

  if (typeof newPassword !== "string" || newPassword.length < 8) {
    return refuse(400, PASSWORD_ERROR.tooShort);
  }
  // Before the reservation: a refused NEW password must not spend one of the five tries at the current one.
  if ((await checkLeakedPassword(newPassword)) === "leaked") return refuse(400, PASSWORD_ERROR.leaked);
  const current = typeof currentPassword === "string" ? currentPassword : "";

  let reservation: { rev: string } | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const member = await readMember(memberId);
    if (!member) return refuse(404, PASSWORD_ERROR.notFound);

    if (member.passwordHash) {
      // A7: nothing to compare yet, so nothing is reserved.
      if (!current) return refuse(400, PASSWORD_ERROR.currentRequired);
      if (!reservation) {
        const reserved = await reserveAttempt(memberId, now);
        if (!reserved.ok) return reserved.outcome;
        reservation = { rev: reserved.rev };
      }
      const valid = await bcrypt.compare(current, member.passwordHash);
      if (!valid) return refuse(400, PASSWORD_ERROR.currentWrong);
    }

    const hash = await bcrypt.hash(newPassword, 12);
    const res = await commitMemberGuarded(memberId, member._rev, { set: { passwordHash: hash } });
    if (!res.ok) {
      if (res.reason === "not_found") return refuse(404, PASSWORD_ERROR.notFound);
      // The member moved since the read (an activity ping, a concurrent change): re-read and
      // re-compare against what is stored NOW, once.
      if (attempt === 0) continue;
      return refuse(409, PASSWORD_ERROR.changed);
    }

    if (reservation) await resetAttempts(memberId, reservation.rev);
    return { status: 200, body: { ok: true } };
  }
  return refuse(409, PASSWORD_ERROR.changed);
}

/**
 * A super-admin sets ANOTHER member's password (N-PE1 D8) — moved verbatim out of
 * `POST /api/admin/set-password`; called by that route and by the native app's
 * `POST /api/app/v1/admin/people/[token]/password` (which requires a recent sign-in first, D7).
 * The callers authorize and check the shape (a string of at least 8); no attempt counter: there is no
 * compare to guess against. A password found in a known leak is refused here, for both doors (`leaked`,
 * ADR-0109). W9 (ADR-0081): a password goes on a member only; any other id is `not_found`.
 */
export async function setMemberPasswordAsAdmin(
  memberId: string,
  password: string,
): Promise<{ ok: true } | { ok: false; code: "not_found" | "leaked" }> {
  if ((await checkLeakedPassword(password)) === "leaked") return { ok: false, code: "leaked" };
  const hash = await bcrypt.hash(password, 12);
  // A member only (W9): the helper answers not_found for any id that is not a `teamMembers`.
  const res = await commitMemberUnguarded(memberId, () => ({ set: { passwordHash: hash } }));
  if (!res.ok && res.reason === "not_found") return { ok: false, code: "not_found" };
  if (!res.ok) throw new Error("password write kept conflicting");
  return { ok: true };
}

// ── Account self-deletion (AD1 D3 C.1, C.3) ─────────────────────────────────

/** The slice of a Sanity client {@link deletePasswordAttempts} uses. `writeClient` satisfies it. */
export interface AttemptsDeleteTransaction {
  delete(id: string): AttemptsDeleteTransaction;
  commit(): Promise<unknown>;
}
export interface AttemptsDeleteClient {
  fetch(query: string, params: Record<string, unknown>): Promise<unknown>;
  transaction(): AttemptsDeleteTransaction;
}

export interface AttemptsDeleteDeps {
  client?: AttemptsDeleteClient;
  /** True when the client carries its token. Default: `SANITY_WRITE_TOKEN` is set. */
  hasWriteToken?: () => boolean;
}

// By id, and by the weak `member` reference. The raw default perspective lists a draft too.
const ATTEMPTS_QUERY = `*[_type == $type && (_id == $docId || member._ref == $member)]._id`;

/** A fixed message: a Sanity error's own text may carry an id. */
function attemptsDeleteFailure(step: "read" | "delete", err: unknown): Error {
  const status = err && typeof err === "object" ? (err as { statusCode?: unknown }).statusCode : undefined;
  return new Error(`[password] attempt counter ${step} failed${typeof status === "number" ? ` status=${status}` : ""}`);
}

/**
 * AD1 D3 C.1 (re-run in C.3, P3): delete the member's attempt counter, `passwordAttempts.<memberId>`,
 * the one delete of the type (the limiter itself never deletes it). Only after the account is dead:
 * deleting it earlier would reset the limiter. Reads the ids fresh and deletes them by explicit id in
 * ONE transaction: a re-run finds nothing, commits nothing and answers 0. Throws on a bad id, an
 * untokened client (refused BEFORE the read), a read that is not a list, or a failed read or commit.
 * Returns how many documents it deleted. Called only by `app/utils/memberSelfDeleteCommit.ts`.
 */
export async function deletePasswordAttempts(memberId: string, deps: AttemptsDeleteDeps = {}): Promise<number> {
  if (typeof memberId !== "string" || memberId === "") throw new Error("[password] attempt counter delete needs a member id");
  const hasToken = deps.hasWriteToken ?? (() => (process.env.SANITY_WRITE_TOKEN ?? "") !== "");
  if (!hasToken()) throw new Error("[password] attempt counter delete refused: SANITY_WRITE_TOKEN is not set");
  const c = deps.client ?? (writeClient as unknown as AttemptsDeleteClient);

  let raw: unknown;
  try {
    raw = await c.fetch(ATTEMPTS_QUERY, {
      type: PASSWORD_ATTEMPTS_TYPE,
      docId: passwordAttemptsDocId(memberId),
      member: memberId,
    });
  } catch (err) {
    throw attemptsDeleteFailure("read", err);
  }
  if (!Array.isArray(raw)) throw new Error("[password] attempt counter read answered no list");
  const ids = [...new Set(raw.filter((id): id is string => typeof id === "string" && id !== ""))];
  if (ids.length === 0) return 0;

  let tx = c.transaction();
  for (const id of ids) tx = tx.delete(id);
  try {
    await tx.commit();
  } catch (err) {
    throw attemptsDeleteFailure("delete", err);
  }
  return ids.length;
}
