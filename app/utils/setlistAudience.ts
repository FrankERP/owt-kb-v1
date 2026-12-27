// Who hears about a service's songs (N-P1 D9, N-N1 D2). Its own module since ADR-0106, because two senders read it: the
// writers (songs that appear, `serviceMutationSideEffects.ts`) and the flush (songs that change, `outboxFlushPush.ts`),
// which the first one imports through the sweep.
import "server-only";

import { operationalClient } from "@/sanity/lib/operationalClient";
import {
  SETLIST_PUSH_ASSIGNED_QUERY,
  SETLIST_PUSH_PREFS_QUERY,
  SETLIST_PUSH_WORSHIP_QUERY,
  setlistRecipientIds,
  type SetlistPref,
} from "./notifyTargets";

/**
 * The setlist push audience per service day, exactly the audience the manual PUT
 * always pushed to: every worship member whose `setlist` preference is `all`, plus
 * that day's PUBLISHED assignees on `assigned` (resolved by id, without the
 * audience filter: someone rostered on a service is entitled to hear of it).
 * Batched: one read per audience part, whatever the number of days (D9.3).
 *
 * MINISTRY-SCOPED: a Kids-only member is not in `WORSHIP_AUDIENCE_GROQ_FILTER`, and
 * the filter has no super-admin arm (seeing someone is not a reason to notify them).
 */
export async function setlistPushAudiences(dates: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const [day, lists] of await setlistAudiences(dates)) out.set(day, lists.push);
  return out;
}

/**
 * N-N1 D2: per service day, the setlist push audience (`push`, exactly
 * {@link setlistPushAudiences}) and the members whose setlist push is `"off"`
 * (`muted`), placed as if their pref were `"all"`: in every day's audience. The
 * muted get the same aviso through a silent `sendPush`. The two never overlap.
 * The same three reads as before.
 */
export async function setlistAudiences(dates: string[]): Promise<Map<string, { push: string[]; muted: string[] }>> {
  const days = [...new Set(dates.filter(Boolean))];
  const out = new Map<string, { push: string[]; muted: string[] }>();
  if (!days.length) return out;
  const members = await operationalClient.fetch<{ _id: string; setlist?: SetlistPref }[]>(SETLIST_PUSH_WORSHIP_QUERY);
  const roles = await operationalClient.fetch<{ date?: string; members?: string[] }[]>(
    SETLIST_PUSH_ASSIGNED_QUERY,
    { days },
  );
  const assignedByDay = new Map<string, Set<string>>();
  for (const row of roles ?? []) {
    if (!row?.date) continue;
    const set = assignedByDay.get(row.date) ?? new Set<string>();
    for (const id of row.members ?? []) if (typeof id === "string") set.add(id);
    assignedByDay.set(row.date, set);
  }
  const allAssigned = [...new Set([...assignedByDay.values()].flatMap((s) => [...s]))];
  const assignedMembers = allAssigned.length
    ? await operationalClient.fetch<{ _id: string; setlist?: SetlistPref }[]>(
        SETLIST_PUSH_PREFS_QUERY,
        { assigned: allAssigned },
      )
    : [];
  const audience = [
    ...new Map([...(members ?? []), ...(assignedMembers ?? [])].map((m) => [m._id, m])).values(),
  ];
  // Placed where an "all" member is: in every day's list (D2).
  const muted = audience.filter((m) => m.setlist === "off").map((m) => m._id);
  for (const day of days) {
    const push = setlistRecipientIds(audience, [...(assignedByDay.get(day) ?? [])]);
    const pushSet = new Set(push);
    out.set(day, { push, muted: muted.filter((id) => !pushSet.has(id)) });
  }
  return out;
}

/** One day's setlist push audience ({@link setlistPushAudiences}). */
export async function setlistPushAudience(date: string): Promise<string[]> {
  return (await setlistPushAudiences([date])).get(date) ?? [];
}
