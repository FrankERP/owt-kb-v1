import "server-only";

// «Actividad»: who has come in, and when — the ONE read behind the web tab (`GET /api/admin/login-events`)
// and the iPhone's door (`GET /api/app/v1/admin/activity`) (N-A1, spec
// `docs/superpowers/specs/2026-12-10-native-activity-design.md` D2–D4).
//
// Three reads: the members with access (the worship scope unless `all`), every `loginEvent` (private dotted
// ids: the read token), and every app grant on this deployment's origin (`readAppGrantsForActivity`, the
// grant store's one reader: the write token). App USE counts as activity (D3): a grant's `lastRefreshAt`
// (else `createdAt`) is the member's «último uso de la app», and joins `lastActive`. A grant is never an
// access in the history: its sign-in already wrote a `loginEvent` (the app signs in through the web page).
//
// Fail closed (D2, A3): the read token is checked before ANY read; a missing token on either side, a null
// origin, a throwing read or a non-array answer throws `ActivityUnavailable`, never an empty list that would
// paint everyone «Sin actividad».

import { WORSHIP_MEMBER_GROQ_FILTER } from "@/app/ministries";
import { canonicalOrigin } from "@/app/mcp/oauth/origin";
import { readAppGrantsForActivity } from "@/app/appAuth/grantStore";
import { serverClient } from "@/sanity/lib/serverClient";

export class ActivityUnavailable extends Error {
  constructor(reason: string) {
    super(`activity unavailable: ${reason}`);
    this.name = "ActivityUnavailable";
  }
}

/** The latest accesses a row carries (the web's cap since the tab began). */
export const ACTIVITY_EVENTS_CAP = 20;

export interface ActivityEvent {
  _id: string;
  timestamp: string;
  provider: string;
}

/** One row, as the web panel reads it (D4: no email, no member ref on an event, no grant field). */
export interface ActivityRow {
  _id: string;
  member_name: string;
  alias?: string;
  photoUrl: string | null;
  lastSeen: string | null;
  lastLogin: string | null;
  lastAppUse: string | null;
  lastActive: string | null;
  loginCount: number;
  events: ActivityEvent[];
}

interface MemberRow {
  _id: string;
  member_name: string;
  alias?: string;
  lastSeen?: string | null;
  photoUrl?: string | null;
}

interface EventRow {
  _id: string;
  memberId: string;
  provider: string;
  timestamp: string;
}

export interface MemberActivityDeps {
  readToken: () => string | undefined;
  origin: () => string | null;
  members: (all: boolean) => Promise<unknown>;
  events: () => Promise<unknown>;
  grants: (origin: string) => Promise<{ ok: true; grants: { sub: string; lastRefreshAt: string | null; createdAt: string | null }[] } | { ok: false }>;
}

export const MEMBER_ACTIVITY_MEMBERS_QUERY =
  // The photo as the member list reads it; `disabled != true`: someone whose access was removed cannot come
  // in, so they are not an answer to «who has not come in». Published documents only: a Studio draft is not a
  // second person.
  `*[_type == "teamMembers" && !(_id in path("drafts.**")) && disabled != true && ${WORSHIP_MEMBER_GROQ_FILTER}] | order(member_name asc) { _id, member_name, alias, lastSeen, "photoUrl": coalesce(profilePhoto.asset->url, googlePhotoUrl) }`;

export const MEMBER_ACTIVITY_EVENTS_QUERY = `*[_type == "loginEvent"] | order(timestamp desc) {
  _id,
  "memberId": member._ref,
  provider,
  timestamp
}`;

export const defaultMemberActivityDeps: MemberActivityDeps = {
  readToken: () => process.env.SANITY_API_READ_TOKEN,
  origin: () => canonicalOrigin(),
  members: (all) => serverClient.fetch<unknown>(MEMBER_ACTIVITY_MEMBERS_QUERY, { all }),
  events: () => serverClient.fetch<unknown>(MEMBER_ACTIVITY_EVENTS_QUERY),
  grants: (origin) => readAppGrantsForActivity(origin),
};

/** A stored timestamp as milliseconds, or null when absent or unparseable (A1: never a NaN in a max or a sort). */
export function instant(value: unknown): number | null {
  if (typeof value !== "string" || value === "") return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** The newest of several stored timestamps, as stored, or null (A1). */
export function newest(...values: (string | null | undefined)[]): string | null {
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const v of values) {
    const ms = instant(v);
    if (ms !== null && ms > bestMs) {
      best = v as string;
      bestMs = ms;
    }
  }
  return best;
}

/** Pure: the rows from the three answers (D3, D4). */
export function buildActivityRows(
  members: MemberRow[],
  events: EventRow[],
  grants: { sub: string; at: string }[],
): ActivityRow[] {
  const byMember = new Map<string, EventRow[]>();
  for (const e of events) {
    if (!e || typeof e.memberId !== "string") continue;
    const list = byMember.get(e.memberId) ?? [];
    list.push(e);
    byMember.set(e.memberId, list);
  }
  const appUse = new Map<string, string>();
  for (const g of grants) {
    const best = newest(appUse.get(g.sub), g.at);
    if (best) appUse.set(g.sub, best);
  }

  const rows = members.map((m): ActivityRow => {
    // Newest first by instant (the query orders by the stored string; A1 does not trust it for the max).
    const memberEvents = [...(byMember.get(m._id) ?? [])].sort(
      (a, b) => (instant(b.timestamp) ?? -Infinity) - (instant(a.timestamp) ?? -Infinity),
    );
    const lastLogin = newest(...memberEvents.map((e) => e.timestamp));
    const lastSeen = instant(m.lastSeen) === null ? null : (m.lastSeen as string);
    const lastAppUse = appUse.get(m._id) ?? null;
    return {
      _id: m._id,
      member_name: m.member_name,
      ...(m.alias !== undefined ? { alias: m.alias } : {}),
      photoUrl: m.photoUrl ?? null,
      lastSeen,
      lastLogin,
      lastAppUse,
      lastActive: newest(lastSeen, lastLogin, lastAppUse),
      loginCount: memberEvents.length,
      events: memberEvents.slice(0, ACTIVITY_EVENTS_CAP).map((e) => ({ _id: e._id, timestamp: e.timestamp, provider: e.provider })),
    };
  });

  // Newest `lastActive` first, never-active last, then by name (the member read's order).
  return rows
    .map((row, index) => ({ row, index, at: instant(row.lastActive) }))
    .sort((a, b) => {
      if (a.at === null && b.at === null) return a.index - b.index;
      if (a.at === null) return 1;
      if (b.at === null) return -1;
      return b.at - a.at || a.index - b.index;
    })
    .map(({ row }) => row);
}

/** The read (D2). Throws `ActivityUnavailable` on any failure (fail closed). */
export async function readMemberActivity(
  { all }: { all: boolean },
  deps: MemberActivityDeps = defaultMemberActivityDeps,
): Promise<ActivityRow[]> {
  // A3: before ANY read. Login events have private dotted ids: an untokened read answers «none».
  if (!deps.readToken()) throw new ActivityUnavailable("SANITY_API_READ_TOKEN is not set");
  const origin = deps.origin();
  if (!origin) throw new ActivityUnavailable("no canonical origin");

  let members: unknown;
  let events: unknown;
  let grants: Awaited<ReturnType<MemberActivityDeps["grants"]>>;
  try {
    [members, events, grants] = await Promise.all([deps.members(all), deps.events(), deps.grants(origin)]);
  } catch (err) {
    throw new ActivityUnavailable(err instanceof Error ? err.message : "read failed");
  }
  if (!Array.isArray(members)) throw new ActivityUnavailable("members answer is not an array");
  if (!Array.isArray(events)) throw new ActivityUnavailable("events answer is not an array");
  if (!grants.ok) throw new ActivityUnavailable("app grants read failed");

  // A2: each grant is reduced to who and when at once; nothing else of it goes further.
  const uses: { sub: string; at: string }[] = [];
  for (const g of grants.grants) {
    const at = newest(g.lastRefreshAt) ?? newest(g.createdAt);
    if (at) uses.push({ sub: g.sub, at });
  }
  return buildActivityRows(members as MemberRow[], events as EventRow[], uses);
}
