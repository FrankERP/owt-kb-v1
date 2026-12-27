// The shape of a planned Jóvenes push and its grouping into `sendPush` calls (N-N2). Pure and import-free, so
// the cron's push step (`reminderPushStep.ts`) can take them without pulling the email builders or Sanity.

import type { JovenesCategory } from "./pushPrefs";

export type PlannedPush = { memberId: string; category: JovenesCategory; title: string; body: string; path: string; detail?: string };

/** The pushes the reminders' step hands to the cron's push step: the same shape the leads' step uses. Pure. */
export type JovenesPushTarget = { memberIds: string[]; category: JovenesCategory; payload: { title: string; body: string; path: string; detail?: string } };

/** Planned pushes as `sendPush` calls: one per distinct payload, every person who gets it in one call. Pure. */
export function pushTargets(planned: readonly PlannedPush[]): JovenesPushTarget[] {
  const out = new Map<string, JovenesPushTarget>();
  for (const p of planned) {
    const key = JSON.stringify([p.category, p.title, p.body, p.path, p.detail ?? ""]);
    const known = out.get(key);
    if (known) {
      if (!known.memberIds.includes(p.memberId)) known.memberIds.push(p.memberId);
    } else {
      out.set(key, { memberIds: [p.memberId], category: p.category, payload: { title: p.title, body: p.body, path: p.path, ...(p.detail ? { detail: p.detail } : {}) } });
    }
  }
  return [...out.values()];
}

