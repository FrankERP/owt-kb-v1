import "server-only";

import bcrypt from "bcryptjs";
import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { serverClient, writeClient } from "@/sanity/lib/serverClient";
import { hasReadToken } from "@/app/utils/calendarFeedToken";
import { checkPasswordLimited, type LimitedCheck } from "@/app/utils/accountStepUp";
import { isBusy, isConflict, nextReservation, passwordAttemptsDocId, pause, reserveOn } from "@/app/utils/memberPasswordCommit";

/**
 * How many sign-ins one network may get wrong (ADR-0108). The other limit, five per member, is
 * `checkPasswordLimited` (`accountStepUp.ts`); alone it let one computer try five passwords on every
 * account, and any number on emails nobody has.
 *
 * - {@link checkSignIn}: the one door, called by `authorize` (`auth.ts`).
 * - {@link reserveNetwork}: a place for this attempt before its compare, given back by `settle`. Only a
 *   wrong answer keeps its weight, so a team signing in from one wifi never spends the limit.
 * - An email nobody has costs, answers and locks exactly like a real one ({@link checkUnknownAccount}).
 *
 * Nothing about the visitor is stored: the address only picks one of {@link NETWORK_BUCKETS} counters, and
 * the counters are a fixed set of documents, reused for ever. One document per address would let anyone fill
 * the dataset. The only writer of the `signInAttempts` type. Never logs an address or an email.
 */

const SIGN_IN_ATTEMPTS_TYPE = "signInAttempts";
/** Dotted, so private: only a token reads it (the dataset is public, ADR-0095). */
const SIGN_IN_ATTEMPTS_ID_PREFIX = "signInAttempts.";
export const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;
/** Six people would have to use up their own five tries in the same window. */
export const MAX_FAILED = 30;
/** A wrong answer weighs 2, one being compared weighs 1. */
export const BUDGET = 2 * MAX_FAILED;
export const NETWORK_BUCKETS = 256;
export const SHADOW_BUCKETS = 128;
/** Sanity takes 25 writes a second from one server: a crowd arriving in one second waits its turn, not «try again». */
const TRIES = 10;
const BUSY_WAIT_MS = 300;
const CONFLICT_WAIT_MS = 40;

type HeaderBag = Record<string, unknown> | undefined;

/**
 * The visitor's network, or null without a usable address. Vercel writes both headers itself, over anything
 * the visitor sent. IPv6 is cut to its /64: one home or one phone owns all of it.
 */
export function networkOf(headers: HeaderBag): string | null {
  const raw = headers?.["x-vercel-forwarded-for"] ?? headers?.["x-real-ip"];
  if (typeof raw !== "string") return null;
  const ip = raw.split(",").pop()!.trim();
  const family = isIP(ip);
  if (family === 4) return ip;
  if (family !== 6 || ip.includes("%")) return null;
  // The URL parser writes every spelling of an IPv6 address the same way.
  const [head, tail] = new URL(`http://[${ip}]/`).hostname.slice(1, -1).split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  if (groups.slice(0, 5).every((g) => g === "0") && groups[5] === "ffff") {
    const [hi, lo] = [parseInt(groups[6], 16), parseInt(groups[7], 16)];
    return [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
}

/** Which of `n` counters a value falls on. Keyed, so nobody outside can aim at someone else's. */
function bucketOf(purpose: string, value: string, n: number): number | null {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) return null;
  return createHmac("sha256", secret).update(`${purpose}:${value}`).digest().readUInt32BE(0) % n;
}

interface NetworkCounter {
  _rev?: string;
  window?: unknown;
  failed?: unknown;
  pending?: unknown;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const weight = (c: NetworkCounter): number => BUDGET - 2 * num(c.failed) - num(c.pending);

export type NetworkPlace =
  | { ok: true; settle: (wrong: boolean) => Promise<void> }
  | { ok: false; reason: "too_many" | "unavailable" };

const FREE_PLACE: NetworkPlace = { ok: true, settle: async () => {} };

/**
 * A place for one attempt, taken BEFORE its password is compared: however many arrive at once, a window
 * never compares more than {@link BUDGET}, and nothing after {@link MAX_FAILED} wrong ones. The caller MUST
 * settle it, whatever happens.
 */
export async function reserveNetwork(headers: HeaderBag, now: () => Date = () => new Date()): Promise<NetworkPlace> {
  const network = networkOf(headers);
  if (!network) {
    // Off Vercel there is no address. On it, a missing one means the header changed: the account limit still
    // holds, and one shared «no address» counter would lock out the whole team.
    if (process.env.VERCEL) console.error("[sign-in] no usable client address: the limit per network is off");
    return FREE_PLACE;
  }
  const window = windowAt(now());
  const _id = networkCounterId(network, window);
  // An untokened read of a dotted id answers «no record» with no error.
  const reserved: NetworkPlace = _id && hasReadToken() ? await takePlace(_id, window) : { ok: false, reason: "unavailable" };
  // A local checkout without Sanity tokens cannot count; there, sign-in works as it always did.
  if (!reserved.ok && reserved.reason === "unavailable" && process.env.NODE_ENV === "development") return FREE_PLACE;
  return reserved;
}

const windowAt = (at: Date): number => Math.floor(at.getTime() / SIGN_IN_WINDOW_MS);

/**
 * The window is part of the draw: two networks that share a counter part ways in the next one. Even and odd
 * windows live apart, so a counter starts over a whole window after its own ended and a late `settle` cannot
 * touch another window's numbers.
 */
function networkCounterId(network: string, window: number): string | null {
  const bucket = bucketOf("sign-in-network", `${window}:${network}`, NETWORK_BUCKETS);
  return bucket === null ? null : `${SIGN_IN_ATTEMPTS_ID_PREFIX}net-${bucket}-${window % 2}`;
}

async function takePlace(_id: string, window: number): Promise<NetworkPlace> {
  const settle = (wrong: boolean) => settleNetwork(_id, wrong);

  for (let attempt = 0; attempt < TRIES; attempt++) {
    try {
      const stored = await serverClient.fetch<NetworkCounter | null>(`*[_id == $id][0] { _rev, window, failed, pending }`, { id: _id });
      if (!stored) {
        await writeClient.create({ _id, _type: SIGN_IN_ATTEMPTS_TYPE, window, failed: 0, pending: 1 });
        return { ok: true, settle };
      }
      if (stored.window !== window) {
        await writeClient.patch(_id).ifRevisionId(stored._rev!).set({ window, failed: 0, pending: 1 }).commit();
        return { ok: true, settle };
      }
      if (num(stored.failed) >= MAX_FAILED) return { ok: false, reason: "too_many" };
      if (weight(stored) < 1) return { ok: false, reason: "unavailable" };
      // No revision: a crowd must not lose races against itself. The answer says where this one landed.
      const written = (await writeClient.patch(_id).inc({ pending: 1 }).commit()) as unknown as NetworkCounter;
      if (weight(written) >= 0) return { ok: true, settle };
      await settle(false);
      return { ok: false, reason: num(written.failed) >= MAX_FAILED ? "too_many" : "unavailable" };
    } catch (err) {
      if (isBusy(err)) await pause(BUSY_WAIT_MS * (attempt + 1));
      else if (isConflict(err)) await pause(CONFLICT_WAIT_MS);
      else return { ok: false, reason: "unavailable" };
    }
  }
  return { ok: false, reason: "unavailable" };
}

/**
 * Give the place back, keeping the weight of a wrong answer. Never lowers `failed` for a right one: whoever
 * holds one real account must not be able to clear the count. Sent again only when Sanity said it wrote
 * nothing; a lost one weighs 1 until the window ends. Never throws.
 */
async function settleNetwork(_id: string, wrong: boolean): Promise<void> {
  for (let attempt = 0; attempt < TRIES; attempt++) {
    try {
      await writeClient.patch(_id).inc(wrong ? { pending: -1, failed: 1 } : { pending: -1 }).commit();
      return;
    } catch (err) {
      if (!isBusy(err) && !isConflict(err)) break;
      await pause(BUSY_WAIT_MS * (attempt + 1));
    }
  }
  console.warn("[sign-in] network counter not settled");
}

/** bcrypt, cost 12 like every member's, of a random value that was thrown away: it matches nothing. */
const NOBODYS_HASH = "$2b$12$Pz1INBAldyXhqHveUpQpgOWPzFNWQ3lOHsG7a1yXARlTw7K97uAtW";

/** The shared counter an email nobody has falls on; null without the secret. */
function shadowCounterId(email: string): string | null {
  const bucket = bucketOf("sign-in-account", email.trim().toLowerCase(), SHADOW_BUCKETS);
  return bucket === null ? null : `${SIGN_IN_ATTEMPTS_ID_PREFIX}none-${bucket}`;
}

/**
 * The compare for an email with no account, or an account with no password. The same five tries, the same
 * reads and writes and the same bcrypt work as a real one, on one of {@link SHADOW_BUCKETS} shared counters:
 * neither the answer nor its time says who has an account. Never a success.
 */
async function checkUnknownAccount(email: string, password: string, now: () => Date): Promise<Exclude<LimitedCheck, { ok: true }>> {
  const _id = shadowCounterId(email);
  const reserved = _id === null ? null : await reserveOn({ _id, seed: { _type: SIGN_IN_ATTEMPTS_TYPE } }, now);
  if (!reserved?.ok && process.env.NODE_ENV !== "development") {
    return { ok: false, reason: reserved?.outcome.status === 429 ? "too_many" : "unavailable" };
  }
  await bcrypt.compare(password, NOBODYS_HASH);
  return { ok: false, reason: "wrong" };
}

/** Read only, one read. A failed one says neither; the reservations decide. */
async function limitUsedUp(
  accountCounter: string | null,
  headers: HeaderBag,
  at: Date,
): Promise<"too_many_network" | "too_many" | "unavailable" | null> {
  const network = networkOf(headers);
  if (!accountCounter || !hasReadToken()) return null;
  try {
    const seen = await serverClient.fetch<{
      network: NetworkCounter | null;
      account: { count: unknown; windowStart: unknown } | null;
    }>(
      `{ "network": *[_id == $network][0] { window, failed, pending }, "account": *[_id == $account][0] { count, windowStart } }`,
      { network: (network && networkCounterId(network, windowAt(at))) ?? "", account: accountCounter },
    );
    if (seen.network?.window === windowAt(at)) {
      if (num(seen.network.failed) >= MAX_FAILED) return "too_many_network";
      if (weight(seen.network) < 1) return "unavailable";
    }
    return nextReservation(seen.account, at).ok ? null : "too_many";
  } catch {
    return null;
  }
}

export type SignInCheck = { ok: true } | { ok: false; reason: "wrong" | "too_many" | "too_many_network" | "unavailable" };

/**
 * One password sign-in under both limits. `account` is null for an email nobody has, or one with no password.
 *
 * Both limits are READ first, and one already used up answers without writing anything: otherwise whoever insists
 * on a locked account would write to the dataset on every try, for free, and fill the network's places. The
 * network goes before the account: one that is used up, or has no place free right now, must hear the same about every email, or it could
 * ask for free which ones lock, and only a real one keeps a lock of its own.
 */
export async function checkSignIn(
  account: { _id: string; passwordHash: string } | null,
  given: { email: string; password: string; headers: HeaderBag },
  now: () => Date = () => new Date(),
): Promise<SignInCheck> {
  const usedUp = await limitUsedUp(account ? passwordAttemptsDocId(account._id) : shadowCounterId(given.email), given.headers, now());
  if (usedUp) return { ok: false, reason: usedUp };

  const place = await reserveNetwork(given.headers, now);
  if (!place.ok) return { ok: false, reason: place.reason === "too_many" ? "too_many_network" : "unavailable" };
  let wrong = false;
  try {
    const checked = account
      ? await checkPasswordLimited(account._id, given.password, account.passwordHash, now)
      : await checkUnknownAccount(given.email, given.password, now);
    // Only a compare that failed counts against the network: a refusal compared nothing.
    wrong = !checked.ok && checked.reason === "wrong";
    return checked;
  } finally {
    await place.settle(wrong);
  }
}
