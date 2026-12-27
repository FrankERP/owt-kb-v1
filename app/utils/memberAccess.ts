import { serverClient } from "@/sanity/lib/serverClient";
import { memberFields } from "@/app/utils/memberPrivateGroq";
import {
  normalizeMinistries,
  normalizeMinistryRoles,
  isMinistryId,
  type MinistryId,
  type MinistryRole,
} from "@/app/ministries";

const TTL_MS = 30_000;

/** What every permission decision reads about a member. */
export type MemberAccess = {
  active: boolean;
  /**
   * AD1: the person deleted their own account (`accountDeletedAt` on the profile). Always inactive
   * too; the app answers `account_deleted` instead of `account_disabled` (`inactiveAppResponse`).
   * Optional so hand-built snapshots in tests keep compiling; `accessFromDoc` always sets it.
   */
  deleted?: boolean;
  role: string | null;
  ministries: MinistryId[];
  managesMinistries: MinistryId[];
  ministryRoles: MinistryRole[];
  /**
   * The instant a password change or reset ended every earlier session of this person (Fable review
   * 2026-12-23). A web session that signed in before it is dropped by the `jwt` callback. Absent
   * when the password never changed since this shipped; set only then, so snapshots compare equal.
   */
  sessionsValidAfter?: string;
};
type Entry = MemberAccess & { expires: number };
const cache = new Map<string, Entry>();

/** The stored fields `accessFromDoc` reads — and the projection that fetches them. */
export type MemberAccessDoc = {
  _id: string;
  disabled?: boolean;
  accountDeletedAt?: string | null;
  role?: string | null;
  ministries?: unknown;
  managesMinistries?: unknown;
  ministryRoles?: unknown;
  sessionsValidAfter?: unknown;
};
// Through priv() (ADR-0095): a moved member's access lives in its hidden profile, and a raw read
// of the stub would find no `disabled` and no `ministries` — an active worship member.
// `sessionsValidAfter` is not a member field: it sits on the private `passwordAttempts.<id>` document
// the password limiter already keeps (and account deletion already removes), so no member schema change.
// Exported for the calendar feed's one combined read (`/api/calendar/…`), which runs it through `accessFromDoc` too.
export const MEMBER_ACCESS_PROJECTION = `{ _id, ${memberFields(["disabled", "accountDeletedAt", "role", "ministries", "managesMinistries", "ministryRoles"])}, "sessionsValidAfter": *[_id == "passwordAttempts." + ^._id][0].sessionsValidAfter }`;

/**
 * THE normalization from a stored member to its access snapshot — pure, so the
 * ministry-guard equivalence test runs raw documents through the very code the
 * guards read (a forgotten projection or an un-normalized `ministries` would
 * show up there, not in production).
 *
 * A missing/deleted member gets NO ministries: `active:false` already blocks
 * both guards, and [] is the shape that stays safe if that ever changes. An
 * existing member goes through the SHARED normalizer — the same function the
 * admin form seeds from, so storage and UI can never disagree about what absent
 * means. `ministryRoles` is read against the NORMALIZED ministries: a level in a
 * ministry the person is not in grants nothing (ADR-0075).
 */
export function accessFromDoc(doc: MemberAccessDoc | null): MemberAccess {
  // AD1 P4: a deleted account is inactive on its own, not only because `disabled` stays true.
  const deleted = !!doc && typeof doc.accountDeletedAt === "string" && doc.accountDeletedAt !== "";
  const active = !!doc && doc.disabled !== true && !deleted;
  const role = doc?.role ?? null;
  const ministries = doc ? normalizeMinistries(doc.ministries) : [];
  const managesMinistries = doc && Array.isArray(doc.managesMinistries)
    ? doc.managesMinistries.filter(isMinistryId)
    : [];
  const ministryRoles = doc ? normalizeMinistryRoles(doc.ministryRoles, ministries) : [];
  const sessionsValidAfter = typeof doc?.sessionsValidAfter === "string" && Number.isFinite(Date.parse(doc.sessionsValidAfter))
    ? doc.sessionsValidAfter
    : undefined;
  return { active, deleted, role, ministries, managesMinistries, ministryRoles, ...(sessionsValidAfter ? { sessionsValidAfter } : {}) };
}

/** For tests only. */
export function __clearMemberAccessCache() { cache.clear(); }

/**
 * Drop one member's cached snapshot on THIS instance (AD1 D3 step B): the delete route's own
 * `requireAppSession` has just cached the person as active. Other instances wait out the TTL.
 */
export function forgetMemberAccess(sanityId: string): void {
  cache.delete(sanityId);
}

/**
 * Live member-access snapshot, backed by a 30s TTL cache: whether the member is
 * still allowed in (doc exists and disabled !== true) AND their current role.
 * Reads via serverClient (useCdn:false) so neither field is ever CDN-stale.
 *
 * Returning the role here lets the auth layer refresh a stale JWT role promptly
 * (within the TTL) instead of trusting a role baked in at sign-in for 7 days.
 *
 * It also carries the member's ministry membership and management, so the
 * ministry guards read them live from the same snapshot rather than from a JWT.
 */
export async function getMemberAccess(
  sanityId: string | undefined | null,
): Promise<MemberAccess> {
  if (!sanityId) return accessFromDoc(null);
  const now = Date.now();
  const hit = cache.get(sanityId);
  if (hit && hit.expires > now) {
    const { expires: _expires, ...access } = hit;
    return access;
  }

  const doc = await serverClient.fetch<MemberAccessDoc | null>(
    `*[_type == "teamMembers" && _id == $id][0]${MEMBER_ACCESS_PROJECTION}`,
    { id: sanityId },
  );
  const access = accessFromDoc(doc);
  cache.set(sanityId, { ...access, expires: now + TTL_MS });
  return access;
}

/**
 * The same snapshot with NO cache (ADR-0081 W1): a writer that must see a demotion or a group
 * change on the very next request reads this, never `getMemberAccess`. Same projection, same
 * normalization, so the two reads cannot drift. Neither reads nor fills the 30 s cache.
 */
export async function fetchMemberAccessFresh(sanityId: string | undefined | null): Promise<MemberAccess> {
  if (!sanityId) return accessFromDoc(null);
  const doc = await serverClient.fetch<MemberAccessDoc | null>(
    `*[_type == "teamMembers" && _id == $id][0]${MEMBER_ACCESS_PROJECTION}`,
    { id: sanityId },
  );
  return accessFromDoc(doc);
}

/**
 * Live "is this member still allowed in" check, backed by the same 30s TTL cache
 * as getMemberAccess. A member is active iff their teamMembers doc exists and
 * disabled !== true.
 */
export async function isMemberActive(sanityId: string | undefined | null): Promise<boolean> {
  return (await getMemberAccess(sanityId)).active;
}
