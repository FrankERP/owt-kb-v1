// Where a member's data lives, and how every GROQ read finds it
// (ADR-0095; docs/superpowers/plans/2026-12-16-member-private-data.md §3, §4 I1-I2, §5 R1 step 1).
//
// WHY: `teamMembers` documents have root ids, so the public dataset serves them to anyone
// without a token (aclMode public, Free plan). Every field a member has (name, email, role,
// availability, password hash, photo) moves to `memberPrivate.<member _id>`, whose dotted id
// only a tokened read can see. `teamMembers` stays as a bare stub because 55 schedules,
// proposals and notices hold strong references to it.
//
// WHY one helper instead of hand-written subqueries: during R1 some members are moved and
// some are not, so a read must pick the right document PER MEMBER. `priv(f)` picks by the
// existence of the profile, never per field (I2): `coalesce(profile.f, member.f)` would bring
// back a stale public value the moment someone clears it in the profile. Writing that select
// by hand in ~65 files is how one gets missed; the reader guard
// (`__tests__/memberPrivateGuards.test.ts`) fails on any member field read that does not
// go through `priv`, `memberFields` or `MEMBER_PHOTO`.
//
// Pure and import-free on purpose: the Sanity schemas import the names below, and so do the
// guards.

/** The profile's document type and id prefix. */
export const MEMBER_PRIVATE_TYPE = "memberPrivate";
export const MEMBER_PHOTO_TYPE = "memberPhoto";
export const MEMBER_PRIVATE_BACKUP_TYPE = "memberPrivateBackup";

export function memberPrivateId(memberId: string): string {
  return `${MEMBER_PRIVATE_TYPE}.${memberId}`;
}
export function memberPhotoId(memberId: string): string {
  return `${MEMBER_PHOTO_TYPE}.${memberId}`;
}
export function memberPrivateBackupId(memberId: string): string {
  return `${MEMBER_PRIVATE_BACKUP_TYPE}.${memberId}`;
}

/**
 * Every field of the `teamMembers` schema, in schema order. `memberPrivateGroq.test.ts`
 * checks this list equal to the built schema, so a new member field cannot be added without
 * the guards knowing it is a member field.
 */
export const MEMBER_FIELDS = [
  "member_name",
  "slug",
  "alias",
  "email",
  "role",
  "disabled",
  "ministries",
  "ministryRoles",
  "managesMinistries",
  "themePref",
  "deviceTokens",
  "notifPrefs",
  "memberType",
  "instruments",
  "singsAndPlays",
  "profilePhoto",
  "googlePhotoUrl",
  "lastSeen",
  "passwordHash",
  "unavailableDates",
  "unavailabilityNotes",
  "accountDeletedAt",
] as const;

export type MemberField = (typeof MEMBER_FIELDS)[number];

/** The one field the stub keeps (R1 sets it on create and on the copy). */
export const STUB_FIELD = "privateSince";

/** The profile of the member in scope. `^` is the member: valid at top level and after `->`. */
const LOOKUP = `*[_id == "${MEMBER_PRIVATE_TYPE}." + ^._id][0]`;
const MOVED = `defined(${LOOKUP}._id)`;

const PATH_RE = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;

function checkPath(path: string): string {
  if (!PATH_RE.test(path)) throw new Error(`priv(): not a plain field path: ${JSON.stringify(path)}`);
  return path;
}

/**
 * The id of the document that holds the member's data: the profile's dotted id when moved, the
 * member's own id otherwise. A transaction that pins a member write to the data revision
 * (`${priv("_rev")}`) must patch THIS document, read in the same projection, so the id and the
 * revision always come from one snapshot. Publish readiness re-sets the observed availability this
 * way (publishReadyTransaction.ts); patching the stub under the profile's revision would always
 * conflict, and patching the stub at all would put the value back in public.
 */
export const MEMBER_DATA_DOC_ID = `select(${MOVED} => ${LOOKUP}._id, _id)`;

/**
 * A member field (or a dotted path under one, such as `slug.current`), read from the
 * profile when the member is moved and from the member document otherwise. `_rev` gives
 * the member's DATA revision (I3): the profile's `_rev` when moved.
 */
export function priv(path: string): string {
  const p = checkPath(path);
  return `select(${MOVED} => ${LOOKUP}.${p}, ${p})`;
}

/** `"f": priv(f)` for each field, comma-joined: drops into a projection with the same shape. */
export function memberFields(fields: readonly string[]): string {
  return fields.map((f) => `"${checkPath(f)}": ${priv(f)}`).join(", ");
}

/**
 * The faster form (§5 R1 step 2): one subquery per member instead of one per field. Projects
 * `"_p": {fields}` from whichever document holds the data; callers read `row._p.f`. Not used
 * unless the R1 dev check shows `priv()` too slow.
 */
export function privObject(fields: readonly string[]): string {
  const list = fields.map(checkPath).join(", ");
  return `"_p": select(${MOVED} => ${LOOKUP}{${list}}, {${list}})`;
}

/**
 * The raw photo of a member: the profile's photo key and hash when moved, the public asset's
 * URL when not (R1 only), and the Google photo. Code turns a row into a URL with
 * `memberPhotoUrl(row)`; no GROQ ever projects a member photo URL itself.
 */
export const MEMBER_PHOTO =
  `"_photoKey": select(${MOVED} => ${LOOKUP}.photo.key, null), ` +
  `"_photoSha": select(${MOVED} => ${LOOKUP}.photo.sha256, null), ` +
  `"_photoAssetUrl": select(${MOVED} => null, profilePhoto.asset->url), ` +
  `"googlePhotoUrl": ${priv("googlePhotoUrl")}`;

/**
 * The same raw photo as a GROQ object, for a projection key that used to hold the photo URL:
 * `"photoUrl": ${MEMBER_PHOTO_VALUE}`. `resolveMemberPhotos()` (memberPhotoUrl.ts) replaces every
 * such object in a fetched result with the URL itself, so a consumer keeps its shape and adds one
 * call at the fetch site. The reader guard checks that every file using it calls the resolver.
 */
export const MEMBER_PHOTO_VALUE =
  `{"_photoValue": true, ` +
  `"_photoKey": select(${MOVED} => ${LOOKUP}.photo.key, null), ` +
  `"_photoSha": select(${MOVED} => ${LOOKUP}.photo.sha256, null), ` +
  `"_photoAssetUrl": select(${MOVED} => null, profilePhoto.asset->url), ` +
  `"_photoGoogle": ${priv("googlePhotoUrl")}}`;

/** The row shape `MEMBER_PHOTO` projects. */
export interface RawMemberPhoto {
  _photoKey?: string | null;
  _photoSha?: string | null;
  _photoAssetUrl?: string | null;
  googlePhotoUrl?: string | null;
}

/** A GROQ test of whether the member in scope is moved (for the migration route and tests). */
export const MEMBER_IS_MOVED = MOVED;
