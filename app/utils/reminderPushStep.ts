// The daily cron's ONE push step (N-P1 spec 2026-12-09, D10).
//
// «Sirves mañana» to the five seats of tomorrow's published services, and the
// Sunday «Te toca dirigir» pushes the leads' step handed back, and the Jóvenes
// reminders' pushes (N-N2: 14/7 days before a meeting, 7/2 before a class), run together AFTER
// every reminder email and the liveness alarm: a push is a convenience on top of
// the emails, so a hung FCM call can never take a reminder's or the alarm's time.
// The whole step — tomorrow's read included — is held to ONE bound,
// `min(8 s, 58 s − what the route has spent)`, and skipped (logged) under 2 s, so
// in the worst case it is skipped rather than killed at the route's 60 s.
// Never throws.

import { operationalClient } from "@/sanity/lib/operationalClient";

import { assignedMemberRefsQuery } from "./notifyTargets";
import { pushDate } from "./emailServiceLabel";
import { sendPush } from "./push";
import type { LeadReminderPushTarget } from "./leadSongReminder";
import { pushTargets, type PlannedPush } from "./jovenesPushTargets";
import type { PushPayload } from "./push";

export const REMINDER_PUSH_MAX_MS = 8_000;
export const REMINDER_PUSH_ROUTE_MS = 58_000;
export const REMINDER_PUSH_FLOOR_MS = 2_000;

/** The step's bound after the route spent `spentMs`, or null under the floor. */
export function reminderPushBound(spentMs: number): number | null {
  const ms = Math.min(REMINDER_PUSH_MAX_MS, REMINDER_PUSH_ROUTE_MS - spentMs);
  return ms < REMINDER_PUSH_FLOOR_MS ? null : ms;
}

const TOMORROW_FILTER =
  `_type in ["sunday_role","saturday_role","special_role"] && (week == $day || date == $day) && published != false`;

export interface ReminderPushReport {
  /** False: skipped, too little of the route left. */
  ran: boolean;
  /** «Sirves mañana» recipients offered (before each one's device and preference). */
  tomorrow: number;
  /** «Te toca dirigir» recipients offered. */
  leads: number;
  /** Jóvenes reminder pushes offered (N-N2). */
  jovenes?: number;
  /** An alarm's push was offered to the super-admins (2026-12-22). */
  alarm?: boolean;
  timedOut?: boolean;
  elapsedMs: number;
}

export async function runReminderPushStep(o: {
  day: string;
  leadPushTargets: readonly LeadReminderPushTarget[];
  /** The Jóvenes reminders' planned pushes (N-N2); absent = none. */
  jovenesPushes?: readonly PlannedPush[];
  /**
   * The alarms' pushes (the stale outbox's, 2026-12-22, and the failed reminders', 2026-12-23) and
   * their one audience read (`readAlarmPushRecipients`), or null/absent when neither crossed.
   * Passed in, not imported: `outboxLiveness` reaches the email module.
   */
  alarm?: { payloads: readonly PushPayload[]; readRecipients: () => Promise<string[]> } | null;
  routeStarted: number;
}): Promise<ReminderPushReport> {
  const started = Date.now();
  const leads = o.leadPushTargets.reduce((n, t) => n + t.memberIds.length, 0);
  const bound = reminderPushBound(started - o.routeStarted);
  if (bound === null) {
    console.error(JSON.stringify({ event: "reminder_push_skipped", spentMs: started - o.routeStarted }));
    if (o.alarm) console.error(JSON.stringify({ event: "notify_alarm_push_skipped", reason: "late" }));
    return { ran: false, tomorrow: 0, leads, jovenes: o.jovenesPushes?.length ?? 0, ...(o.alarm ? { alarm: false } : {}), elapsedMs: 0 };
  }
  let tomorrow = 0;
  const work = (async () => {
    const sends: Promise<unknown>[] = o.leadPushTargets.map((t) =>
      sendPush([...t.memberIds], "reminders", {
        title: t.title,
        body: "Revisa las canciones de tu próximo servicio.",
        path: t.path,
      }),
    );
    for (const t of pushTargets(o.jovenesPushes ?? [])) sends.push(sendPush(t.memberIds, t.category, t.payload));
    if (o.alarm) {
      const { payloads, readRecipients } = o.alarm;
      // Caught on its own chain: `allSettled` attaches only after tomorrow's read, so a fast rejection
      // here would otherwise be unhandled for that long.
      sends.push(
        readRecipients()
          .then((ids) => (ids.length ? Promise.allSettled(payloads.map((p) => sendPush(ids, "proposals", p))) : undefined))
          .catch((err) => {
            console.error(JSON.stringify({ event: "notify_alarm_push_failed" }), err instanceof Error ? err.message : "error");
          }),
      );
    }
    try {
      const assigned = (await operationalClient.fetch<string[] | null>(assignedMemberRefsQuery(TOMORROW_FILTER), { day: o.day })) ?? [];
      tomorrow = assigned.length;
      if (assigned.length) {
        sends.push(
          sendPush(assigned, "reminders", { title: "Recordatorio de servicio", body: `Sirves mañana, ${pushDate(o.day)}. ¡Prepárate!`, path: "/me" }),
        );
      }
    } catch (err) {
      console.error("[reminderPush] tomorrow's read failed:", err instanceof Error ? err.message : "error");
    }
    const results = await Promise.allSettled(sends);
    for (const r of results) if (r.status === "rejected") console.error("[reminderPush] push failed:", r.reason);
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), bound);
  });
  const first = await Promise.race([work.then(() => "done" as const), timeout]);
  if (timer) clearTimeout(timer);
  const timedOut = first === "timeout";
  if (timedOut) console.warn(`[reminderPush] passed its ${bound} ms bound`);
  return {
    ran: true,
    tomorrow,
    leads,
    jovenes: o.jovenesPushes?.length ?? 0,
    ...(o.alarm ? { alarm: true } : {}),
    ...(timedOut ? { timedOut } : {}),
    elapsedMs: Date.now() - started,
  };
}
