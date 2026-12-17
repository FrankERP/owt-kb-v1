import "server-only";

// The one writer of member data (ADR-0095; plan 2026-12-16-member-private-data §4 I3, I4, I6).
//
// WHY one module: during R1 a member's data lives either on `teamMembers.<id>` (not moved yet)
// or on `memberPrivate.<id>` (moved). A writer that picks the wrong document either writes to a
// copy nobody reads (moved member, public stub) or puts private data back on the public stub.
// This module owns the location read and both guarded branches, so the choice is made once.
// The writer guard (`__tests__/memberPrivateGuards.test.ts`) fails on any other module that
// mutates member fields.
//
// WHY revisions are DATA revisions: after the move an edit no longer changes the stub's `_rev`, so
// a writer that guarded with the stub's `_rev` would never see a conflict. Readers project
// `"_dataRev": priv("_rev")` (the profile's `_rev` when moved), and the helper pins the patch to
// it on the document it picks. A revision read before the move belongs to the other document and
// fails, which is exactly the conflict the caller already handles.

import type { SanityClient, Transaction } from "@sanity/client";

import { serverClient, writeClient } from "@/sanity/lib/serverClient";
import { sanityConflictKind } from "./roleWriteRequest";
import {
  MEMBER_FIELDS,
  MEMBER_PHOTO_TYPE,
  MEMBER_PRIVATE_BACKUP_TYPE,
  MEMBER_PRIVATE_TYPE,
  STUB_FIELD,
  memberPhotoId,
  memberPrivateBackupId,
  memberPrivateId,
} from "./memberPrivateGroq";

export const MEMBER_TYPE = "teamMembers";

/** Where one member's data lives right now. */
export interface MemberLocation {
  memberId: string;
  /** True when `memberPrivate.<id>` exists (I1). */
  moved: boolean;
  /** The document a write goes to: the profile when moved, the member otherwise. */
  docId: string;
  /** That document's `_rev`: the member's data revision (I3). */
  dataRev: string;
}

/** A patch on one member, in member field names. `profilePhoto` and `photo` belong to the photo writer. */
export interface MemberOps {
  set?: Record<string, unknown>;
  setIfMissing?: Record<string, unknown>;
  unset?: readonly string[];
}

const FIELD_SET: ReadonlySet<string> = new Set(MEMBER_FIELDS);
const PHOTO_ONLY = new Set(["profilePhoto", "photo"]);

/** The member field a patch path writes (`notifPrefs.email` → `notifPrefs`; `ministryRoles[_key=="x"]` → `ministryRoles`). */
function rootField(path: string): string {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(path);
  return m ? m[1] : path;
}

export function assertMemberOps(ops: MemberOps, opts: { photo?: boolean } = {}): void {
  const paths = [...Object.keys(ops.set ?? {}), ...Object.keys(ops.setIfMissing ?? {}), ...(ops.unset ?? [])];
  for (const path of paths) {
    const root = rootField(path);
    if (PHOTO_ONLY.has(root)) {
      if (!opts.photo) throw new Error(`memberPrivateWrite: ${root} is written only by the photo writer`);
      continue;
    }
    if (!FIELD_SET.has(root)) throw new Error(`memberPrivateWrite: ${JSON.stringify(path)} is not a member field`);
  }
}

type Reader = Pick<SanityClient, "fetch">;

const LOCATE_QUERY = `*[_id in $ids]{_id, _type, _rev}`;

/** Where each member's data lives. A member whose `teamMembers` document is gone is absent from the map. */
export async function locateMembers(
  memberIds: readonly string[],
  client: Reader = serverClient,
): Promise<Map<string, MemberLocation>> {
  const ids = [...new Set(memberIds)];
  const lookup = ids.flatMap((id) => [id, memberPrivateId(id)]);
  const rows = await client.fetch<{ _id: string; _type: string; _rev: string }[]>(LOCATE_QUERY, { ids: lookup });
  const byId = new Map(rows.map((r) => [r._id, r]));
  const out = new Map<string, MemberLocation>();
  for (const id of ids) {
    const member = byId.get(id);
    if (!member || member._type !== MEMBER_TYPE) continue;
    const profile = byId.get(memberPrivateId(id));
    out.set(
      id,
      profile && profile._type === MEMBER_PRIVATE_TYPE
        ? { memberId: id, moved: true, docId: profile._id, dataRev: profile._rev }
        : { memberId: id, moved: false, docId: id, dataRev: member._rev },
    );
  }
  return out;
}

export async function locateMember(memberId: string, client: Reader = serverClient): Promise<MemberLocation | null> {
  return (await locateMembers([memberId], client)).get(memberId) ?? null;
}

/**
 * Add one member's patch to a caller's transaction, pinned to `expectedRev` (the caller's data
 * revision) on the document `loc` picks. Several members may be added to one transaction, each
 * under its own revision (`commitDisable` asserts every other enabled super-admin this way).
 */
export function addMemberPatch(
  tx: Transaction,
  loc: MemberLocation,
  expectedRev: string,
  ops: MemberOps,
  opts: { photo?: boolean } = {},
): Transaction {
  assertMemberOps(ops, opts);
  return tx.patch(loc.docId, (p) => {
    let chain = p.ifRevisionId(expectedRev);
    if (ops.setIfMissing && Object.keys(ops.setIfMissing).length) chain = chain.setIfMissing(ops.setIfMissing);
    if (ops.set && Object.keys(ops.set).length) chain = chain.set(ops.set);
    if (ops.unset && ops.unset.length) chain = chain.unset([...ops.unset]);
    return chain;
  });
}

/**
 * A committed member document in the shape callers have always returned: the member's own `_id`
 * and `_type`, the data revision as `_rev`, and the member fields, never `passwordHash`, never
 * the profile's dotted `_id` or its `memberId`.
 */
export type MemberDocView = Record<string, unknown> & { _id: string; _type: string; _rev: string };

export function memberDocView(memberId: string, doc: Record<string, unknown> | null | undefined): MemberDocView {
  const out: MemberDocView = { _id: memberId, _type: MEMBER_TYPE, _rev: String(doc?._rev ?? "") };
  if (!doc) return out;
  if (typeof doc._createdAt === "string") out._createdAt = doc._createdAt;
  if (typeof doc._updatedAt === "string") out._updatedAt = doc._updatedAt;
  for (const f of MEMBER_FIELDS) {
    if (f === "passwordHash") continue;
    if (f in doc) out[f] = doc[f];
  }
  return out;
}

export type GuardedCommit =
  | { ok: true; doc: MemberDocView; loc: MemberLocation }
  | { ok: false; reason: "conflict" | "not_found"; loc: MemberLocation | null };

/**
 * One member's patch under the caller's data revision. A Content Lake 409 (or a revision that
 * belongs to the other document) answers `conflict`; the caller re-reads and takes its existing
 * conflict path. Any other error propagates as itself.
 */
export async function commitMemberGuarded(
  memberId: string,
  expectedRev: string,
  ops: MemberOps,
  opts: { photo?: boolean; reader?: Reader; writer?: Pick<SanityClient, "transaction"> } = {},
): Promise<GuardedCommit> {
  const loc = await locateMember(memberId, opts.reader);
  if (!loc) return { ok: false, reason: "not_found", loc: null };
  const writer = opts.writer ?? writeClient;
  try {
    const res = await addMemberPatch(writer.transaction(), loc, expectedRev, ops, opts).commit({
      returnDocuments: true,
    });
    const doc = (res as unknown as Record<string, unknown>[])[0] ?? null;
    return { ok: true, doc: memberDocView(memberId, doc), loc };
  } catch (err) {
    if (!sanityConflictKind(err)) throw err;
    return { ok: false, reason: "conflict", loc };
  }
}

/** How many times an unguarded writer re-decides after a conflict (I3). */
export const UNGUARDED_ATTEMPTS = 3;

/**
 * A writer that had no guard before the move (theme, notification switches, the ping, password set
 * by an admin, the Google photo sync): it takes the revision from its own location read and
 * re-decides on a conflict, up to three times. `decide` sees the fresh location each time and may
 * return null to write nothing.
 */
export async function commitMemberUnguarded(
  memberId: string,
  decide: (loc: MemberLocation) => MemberOps | null | Promise<MemberOps | null>,
  opts: { photo?: boolean; reader?: Reader; writer?: Pick<SanityClient, "transaction"> } = {},
): Promise<GuardedCommit | { ok: true; doc: null; loc: MemberLocation; skipped: true }> {
  let last: GuardedCommit = { ok: false, reason: "not_found", loc: null };
  for (let attempt = 0; attempt < UNGUARDED_ATTEMPTS; attempt++) {
    const loc = await locateMember(memberId, opts.reader);
    if (!loc) return { ok: false, reason: "not_found", loc: null };
    const ops = await decide(loc);
    if (!ops) return { ok: true, doc: null, loc, skipped: true };
    const writer = opts.writer ?? writeClient;
    try {
      const res = await addMemberPatch(writer.transaction(), loc, loc.dataRev, ops, opts).commit({
        returnDocuments: true,
      });
      const doc = (res as unknown as Record<string, unknown>[])[0] ?? null;
      return { ok: true, doc: memberDocView(memberId, doc), loc };
    } catch (err) {
      if (!sanityConflictKind(err)) throw err;
      last = { ok: false, reason: "conflict", loc };
    }
  }
  return last;
}

// ── Create and delete (I6) ───────────────────────────────────────────────────

/** The fields a new member's stub carries: nothing but its identity and the move stamp. */
export function memberStub(memberId: string, now: string): { _id: string; _type: string; privateSince: string } {
  return { _id: memberId, _type: MEMBER_TYPE, [STUB_FIELD]: now } as { _id: string; _type: string; privateSince: string };
}

/** The profile of a new member: every field it is created with, under the dotted id. */
export function memberProfile(memberId: string, fields: Record<string, unknown>): Record<string, unknown> & { _id: string; _type: string } {
  const out: Record<string, unknown> & { _id: string; _type: string } = {
    _id: memberPrivateId(memberId),
    _type: MEMBER_PRIVATE_TYPE,
    memberId,
  };
  for (const [k, v] of Object.entries(fields)) {
    if (k.startsWith("_")) continue;
    if (k === STUB_FIELD) continue;
    if (!FIELD_SET.has(k) || PHOTO_ONLY.has(k)) throw new Error(`memberPrivateWrite: cannot create a member with ${k}`);
    out[k] = v;
  }
  return out;
}

/** Add a new member (stub + profile) to a transaction. `createIfNotExists` keeps a retried batch idempotent. */
export function addMemberCreate(
  tx: Transaction,
  memberId: string,
  fields: Record<string, unknown>,
  mode: "create" | "createIfNotExists",
  now: string = new Date().toISOString(),
): Transaction {
  const stub = memberStub(memberId, now);
  const profile = memberProfile(memberId, fields);
  return mode === "create" ? tx.create(stub).create(profile) : tx.createIfNotExists(stub).createIfNotExists(profile);
}

const ARCHIVED_BACKUPS_QUERY = `*[_type == "${MEMBER_PRIVATE_BACKUP_TYPE}" && string::startsWith(_id, $prefix)]._id`;

/** Every document that holds a member's data besides the stub: profile, photo, backup, archived backups. */
export async function memberDataDocIds(memberId: string, client: Reader = serverClient): Promise<string[]> {
  const archived = await client.fetch<string[]>(ARCHIVED_BACKUPS_QUERY, {
    prefix: `${memberPrivateBackupId(memberId)}.restored.`,
  });
  return [memberPrivateId(memberId), memberPhotoId(memberId), memberPrivateBackupId(memberId), ...(archived ?? [])];
}

/** Delete the member's data documents in the caller's transaction (deleting an absent id is a no-op). */
export function addMemberDataDelete(tx: Transaction, docIds: readonly string[]): Transaction {
  let out = tx;
  for (const id of docIds) out = out.delete(id);
  return out;
}

// ── The photo (I8) ───────────────────────────────────────────────────────────

/** A processed photo: the JPEG's bytes in base64, its sha256 and its fresh random URL key. */
export interface PreparedMemberPhoto {
  key: string;
  sha256: string;
  data: string;
  contentType: "image/jpeg";
}

export type MemberPhotoCommit =
  | { ok: true; key: string; sha256: string }
  | { ok: false; reason: "not_found" | "paused" | "conflict" };

/**
 * Store a member's photo: the bytes on `memberPhoto.<id>` and `photo: { key, sha256, updatedAt }` on the
 * profile, in ONE transaction, the profile pinned to its data revision (re-located and retried on a
 * conflict, up to three times). A member not moved yet is refused (`paused`, I8): their photo is still a
 * public asset until the copy, and copying one member on demand would move people before §7 step 2.
 */
export async function commitMemberPhoto(
  memberId: string,
  photo: PreparedMemberPhoto,
  opts: { now?: string; reader?: Reader; writer?: Pick<SanityClient, "transaction"> } = {},
): Promise<MemberPhotoCommit> {
  const updatedAt = opts.now ?? new Date().toISOString();
  const writer = opts.writer ?? writeClient;
  for (let attempt = 0; attempt < UNGUARDED_ATTEMPTS; attempt++) {
    const loc = await locateMember(memberId, opts.reader);
    if (!loc) return { ok: false, reason: "not_found" };
    if (!loc.moved) return { ok: false, reason: "paused" };
    const tx = writer.transaction().createOrReplace({
      _id: memberPhotoId(memberId),
      _type: MEMBER_PHOTO_TYPE,
      memberId,
      key: photo.key,
      contentType: photo.contentType,
      data: photo.data,
      sha256: photo.sha256,
      updatedAt,
    });
    try {
      await addMemberPatch(tx, loc, loc.dataRev, { set: { photo: { key: photo.key, sha256: photo.sha256, updatedAt } } }, { photo: true }).commit();
      return { ok: true, key: photo.key, sha256: photo.sha256 };
    } catch (err) {
      if (!sanityConflictKind(err)) throw err;
    }
  }
  return { ok: false, reason: "conflict" };
}

export type MemberPhotoRemoval =
  | { ok: true; removed: boolean }
  | { ok: false; reason: "not_found" | "paused" | "conflict" };

/**
 * Take a moved member's uploaded photo away: delete `memberPhoto.<id>` and unset `photo` on the profile,
 * in ONE transaction, the profile pinned to its data revision (re-located and retried on a conflict, up
 * to three times). A member with no `photo` on the profile writes nothing (`removed: false`).
 *
 * Its one caller today is the migration's `writecheck` (plan 2026-12-16-member-private-data §7 step 2),
 * which gives the photo-less «Verificador (bot)» a generated test photo to prove the pipeline and takes it
 * away at the end of the same call. Kept here, beside `commitMemberPhoto`, because this module is the one
 * runtime writer of `memberPhoto.` ids (I4).
 */
export async function removeMemberPhoto(
  memberId: string,
  opts: { reader?: Reader; writer?: Pick<SanityClient, "transaction"> } = {},
): Promise<MemberPhotoRemoval> {
  const writer = opts.writer ?? writeClient;
  const reader = opts.reader ?? serverClient;
  for (let attempt = 0; attempt < UNGUARDED_ATTEMPTS; attempt++) {
    const loc = await locateMember(memberId, reader);
    if (!loc) return { ok: false, reason: "not_found" };
    if (!loc.moved) return { ok: false, reason: "paused" };
    const hasPhoto = await reader.fetch<boolean>(`defined(*[_id == $id][0].photo)`, { id: loc.docId });
    if (!hasPhoto) return { ok: true, removed: false };
    const tx = writer.transaction().delete(memberPhotoId(memberId));
    try {
      await addMemberPatch(tx, loc, loc.dataRev, { unset: ["photo"] }, { photo: true }).commit();
      return { ok: true, removed: true };
    } catch (err) {
      if (!sanityConflictKind(err)) throw err;
    }
  }
  return { ok: false, reason: "conflict" };
}
