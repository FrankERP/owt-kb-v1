import "server-only";

// Native push devices — the ONE writer of `appPushDevice` documents (N-P1, spec
// `docs/superpowers/specs/2026-12-09-native-push-design.md` D2/D3, A3).
//
// A device is `appPushDevice.<sha256hex(token)>`: the id IS the token, so one
// token is one document and a phone can never be registered under two people at
// once. Dotted id → private (the dataset is public). Member, grant and origin come
// from the app session, never from a body.
//
//   register   — one transaction: createOrReplace this token's device (a token
//                someone else registered is CLAIMED: whoever signed in on that app
//                install last owns it), delete every other device of the same grant
//                (a refreshed FCM token replaces the old one), and delete this
//                member's devices OF THIS ORIGIN beyond the 10 newest.
//   unregister — deletes the device only if the caller owns it, pinned to the
//                `_rev` just read (a claim in between fails the transaction:
//                answered as success, nothing deleted).
//   prune      — the send path's deletes, each pinned to the `_rev` read at send
//                time (A3): a re-registration in between keeps its device.
//   read       — `readPushDevices`, with the write-token client, FAIL CLOSED: an
//                untokened read of a dotted id answers «nothing» with no error.
//   forget     — `forgetMemberDevices`, every device of a member, by explicit id, when
//                the member deletes their own account (AD1; caller: memberSelfDeleteCommit.ts).
//
// Nothing here logs a token, a member id or a device id.

import { createHash } from "node:crypto";

import { writeClient } from "@/sanity/lib/serverClient";
import { APP_PUSH_DEVICE_ID_PREFIX, APP_PUSH_DEVICE_TYPE } from "@/app/appAuth/documentTypes";
import { sanityConflictKind } from "@/app/utils/roleWriteRequest";

/** FCM/APNs registration tokens: opaque, URL-safe (the legacy web route's rule). */
export const PUSH_TOKEN_RE = /^[A-Za-z0-9_:.-]{1,4096}$/;

/** The phones that register a token. The iPhone sends none (it predates Android), so none reads as `ios`. */
export const PUSH_PLATFORMS = ["ios", "android"] as const;
export type PushPlatform = (typeof PUSH_PLATFORMS)[number];

/** A member keeps at most this many devices per origin (D3.3). */
export const MAX_DEVICES_PER_MEMBER = 10;

export interface PushDevice {
  _id: string;
  _rev: string;
  member: string;
  grantId: string;
  origin: string;
  token: string;
  updatedAt: string | null;
}

/** The slice of a Sanity client this module uses. `writeClient` satisfies it. */
export interface DeviceTransaction {
  createOrReplace(doc: Record<string, unknown> & { _id: string; _type: string }): DeviceTransaction;
  delete(id: string): DeviceTransaction;
  patch(id: string, ops: (p: DevicePatch) => DevicePatch): DeviceTransaction;
  commit(): Promise<unknown>;
}
export interface DevicePatch {
  ifRevisionId(rev: string): DevicePatch;
  set(attrs: Record<string, unknown>): DevicePatch;
}
export interface DeviceClient {
  fetch(query: string, params: Record<string, unknown>): Promise<unknown>;
  transaction(): DeviceTransaction;
}

function client(): DeviceClient {
  return writeClient as unknown as DeviceClient;
}

function hasWriteToken(): boolean {
  return (process.env.SANITY_WRITE_TOKEN ?? "") !== "";
}

export function pushDeviceId(token: string): string {
  return APP_PUSH_DEVICE_ID_PREFIX + createHash("sha256").update(token, "utf8").digest("hex");
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

/** A stored device, or null when malformed (never sent to, never pruned by the send path). */
export function parsePushDevice(raw: unknown): PushDevice | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Record<string, unknown>;
  const _id = str(d._id);
  const _rev = str(d._rev);
  const member = str(d.member);
  const grantId = str(d.grantId);
  const origin = str(d.origin);
  const token = str(d.token);
  if (!_id || !_rev || !member || !grantId || !origin || !token) return null;
  if (!_id.startsWith(APP_PUSH_DEVICE_ID_PREFIX) || _id !== pushDeviceId(token)) return null;
  return { _id, _rev, member, grantId, origin, token, updatedAt: typeof d.updatedAt === "string" ? d.updatedAt : null };
}

const DEVICE_PROJECTION = "{ _id, _rev, member, grantId, origin, token, updatedAt }";

export type DeviceWriteResult = { ok: true } | { ok: false; cause: unknown };

/** D3.1: register (or claim) this token for this member and grant, in one transaction. */
export async function registerPushDevice(
  input: { memberId: string; grantId: string; origin: string; token: string; platform?: PushPlatform; now?: Date },
  c: DeviceClient = client(),
): Promise<DeviceWriteResult> {
  if (!hasWriteToken()) return { ok: false, cause: new Error("SANITY_WRITE_TOKEN is not set") };
  if (!PUSH_TOKEN_RE.test(input.token)) return { ok: false, cause: new Error("bad token") };
  const id = pushDeviceId(input.token);
  const at = (input.now ?? new Date()).toISOString();
  try {
    const raw = await c.fetch(
      `*[_type == $type && (_id == $id || grantId == $grantId || member == $member)]{ _id, member, grantId, origin, createdAt, updatedAt }`,
      { type: APP_PUSH_DEVICE_TYPE, id, grantId: input.grantId, member: input.memberId },
    );
    const rows = (Array.isArray(raw) ? raw : []) as {
      _id?: unknown;
      member?: unknown;
      grantId?: unknown;
      origin?: unknown;
      createdAt?: unknown;
      updatedAt?: unknown;
    }[];
    const existing = rows.find((r) => r._id === id);
    // Keep the first registration time only when the token stays with the same member.
    const createdAt = existing && existing.member === input.memberId && typeof existing.createdAt === "string" ? existing.createdAt : at;
    const doomed = new Set<string>();
    for (const r of rows) {
      if (typeof r._id !== "string" || r._id === id) continue;
      if (r.grantId === input.grantId) doomed.add(r._id);
    }
    const mine = rows
      .filter(
        (r): r is typeof r & { _id: string } =>
          typeof r._id === "string" && r._id !== id && !doomed.has(r._id) && r.member === input.memberId && r.origin === input.origin,
      )
      .sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")));
    for (const r of mine.slice(MAX_DEVICES_PER_MEMBER - 1)) doomed.add(r._id);

    let tx = c.transaction().createOrReplace({
      _id: id,
      _type: APP_PUSH_DEVICE_TYPE,
      member: input.memberId,
      grantId: input.grantId,
      origin: input.origin,
      platform: input.platform ?? "ios",
      token: input.token,
      createdAt,
      updatedAt: at,
    });
    for (const d of doomed) tx = tx.delete(d);
    await tx.commit();
    return { ok: true };
  } catch (cause) {
    return { ok: false, cause };
  }
}

/**
 * D3: delete this token's device only if the caller owns it. A missing device, or one
 * claimed by someone else between the read and the commit, is success with nothing deleted.
 */
export async function unregisterPushDevice(
  input: { memberId: string; token: string; now?: Date },
  c: DeviceClient = client(),
): Promise<DeviceWriteResult> {
  if (!hasWriteToken()) return { ok: false, cause: new Error("SANITY_WRITE_TOKEN is not set") };
  if (!PUSH_TOKEN_RE.test(input.token)) return { ok: false, cause: new Error("bad token") };
  const id = pushDeviceId(input.token);
  try {
    const raw = (await c.fetch(`*[_id == $id][0]{ _id, _rev, member }`, { id })) as {
      _rev?: unknown;
      member?: unknown;
    } | null;
    if (!raw || raw.member !== input.memberId || typeof raw._rev !== "string") return { ok: true };
    return await pinnedDelete(c, id, raw._rev, (input.now ?? new Date()).toISOString());
  } catch (cause) {
    return { ok: false, cause };
  }
}

/** A patch under `ifRevisionId` (a real operation) then the delete: one transaction. A lost race is success. */
async function pinnedDelete(c: DeviceClient, id: string, rev: string, at: string): Promise<DeviceWriteResult> {
  try {
    await c
      .transaction()
      .patch(id, (p) => p.ifRevisionId(rev).set({ updatedAt: at }))
      .delete(id)
      .commit();
    return { ok: true };
  } catch (cause) {
    if (isRevisionConflict(cause)) return { ok: true };
    return { ok: false, cause };
  }
}

/** Any 409 mutation conflict: the revision moved (a claim, a re-registration) or the document is gone. */
function isRevisionConflict(err: unknown): boolean {
  return sanityConflictKind(err) !== null;
}

/** D5.6 / D5.3 / A3: the send path's deletes, each pinned to the `_rev` read at send time. Best effort. */
export async function prunePushDevices(
  devices: { _id: string; _rev: string }[],
  c: DeviceClient = client(),
): Promise<number> {
  if (!hasWriteToken()) return 0;
  const at = new Date().toISOString();
  let pruned = 0;
  for (const d of devices) {
    if (!d._id.startsWith(APP_PUSH_DEVICE_ID_PREFIX)) continue;
    const r = await pinnedDelete(c, d._id, d._rev, at);
    if (r.ok) pruned++;
  }
  return pruned;
}

export type PushDeviceRead = { ok: true; devices: PushDevice[] } | { ok: false };

/** D5.1: the devices of these members. Fails closed (no token, or a throw). */
export async function readPushDevices(memberIds: string[], c: DeviceClient = client()): Promise<PushDeviceRead> {
  if (!hasWriteToken()) return { ok: false };
  if (memberIds.length === 0) return { ok: true, devices: [] };
  try {
    const raw = await c.fetch(`*[_type == $type && member in $members]${DEVICE_PROJECTION}`, {
      type: APP_PUSH_DEVICE_TYPE,
      members: memberIds,
    });
    if (!Array.isArray(raw)) return { ok: false };
    const devices: PushDevice[] = [];
    for (const row of raw) {
      const d = parsePushDevice(row);
      if (d) devices.push(d);
    }
    return { ok: true, devices };
  } catch {
    return { ok: false };
  }
}

// ── Account self-deletion (AD1 D3 C.1, C.3) ─────────────────────────────────

/** The slice of a Sanity client {@link forgetMemberDevices} uses. `writeClient` satisfies it. */
export interface DeviceDeleteTransaction {
  delete(id: string): DeviceDeleteTransaction;
  commit(): Promise<unknown>;
}
export interface DeviceDeleteClient {
  fetch(query: string, params: Record<string, unknown>): Promise<unknown>;
  transaction(): DeviceDeleteTransaction;
}

export interface DeviceDeleteDeps {
  client?: DeviceDeleteClient;
  /** True when the client carries its token. Default: `SANITY_WRITE_TOKEN` is set. */
  hasWriteToken?: () => boolean;
}

/** A fixed message: a Sanity error's own text may carry an id. */
function deviceDeleteFailure(step: "read" | "delete", err: unknown): Error {
  const status = err && typeof err === "object" ? (err as { statusCode?: unknown }).statusCode : undefined;
  return new Error(`[pushDevice] member ${step} failed${typeof status === "number" ? ` status=${status}` : ""}`);
}

/**
 * AD1 D3 C.1 (re-run in C.3, after the access cache's TTL, because a phone may re-register): delete
 * every device of this member, on every origin (`member` is a plain string id here). Reads the ids
 * fresh and deletes them by explicit id in ONE transaction, not pinned to a revision: if another person
 * claims one of those tokens in the moment between the read and the commit, their device goes too, and
 * the app registers it again on its next launch; a pin would instead fail the whole erasure. A re-run finds nothing, commits nothing and answers 0. Throws on a bad id, an
 * untokened client (refused BEFORE the read: an untokened read answers «nothing» with no error), a read
 * that is not a list, or a failed read or commit. Returns how many devices it deleted. Called only by
 * `app/utils/memberSelfDeleteCommit.ts`.
 */
export async function forgetMemberDevices(memberId: string, deps: DeviceDeleteDeps = {}): Promise<number> {
  if (typeof memberId !== "string" || memberId === "") throw new Error("[pushDevice] member delete needs a member id");
  const hasToken = deps.hasWriteToken ?? hasWriteToken;
  if (!hasToken()) throw new Error("[pushDevice] member delete refused: SANITY_WRITE_TOKEN is not set");
  const c = deps.client ?? (writeClient as unknown as DeviceDeleteClient);

  let raw: unknown;
  try {
    raw = await c.fetch(`*[_type == $type && member == $member]._id`, { type: APP_PUSH_DEVICE_TYPE, member: memberId });
  } catch (err) {
    throw deviceDeleteFailure("read", err);
  }
  if (!Array.isArray(raw)) throw new Error("[pushDevice] member read answered no list");
  const ids = [
    ...new Set(raw.filter((id): id is string => typeof id === "string" && id.startsWith(APP_PUSH_DEVICE_ID_PREFIX))),
  ];
  if (ids.length === 0) return 0;

  let tx = c.transaction();
  for (const id of ids) tx = tx.delete(id);
  try {
    await tx.commit();
  } catch (err) {
    throw deviceDeleteFailure("delete", err);
  }
  return ids.length;
}
