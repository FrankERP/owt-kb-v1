import { NextRequest, NextResponse } from "next/server";
import { tomorrowDateStr } from "@/app/utils/notifyTargets";
import { runReminderPushStep } from "@/app/utils/reminderPushStep";
import {
  readAlarmPushRecipients,
  reminderAlarmPushPayload,
  reportDestroyedMail,
  reportOutboxLiveness,
  reportReminderFailures,
  staleAlarmPushPayload,
} from "@/app/utils/outboxLiveness";
import { sweepOutbox } from "@/app/utils/outboxSweep";
import { withVerificationRunContext } from "@/app/utils/srVerificationRunContext";
import { sendLeadSongReminders, sweepOptionsAfterReminders } from "@/app/utils/leadSongReminder";
import { sendMinistryEventReminders } from "@/app/utils/ministryEventReminder";
import type { PlannedPush } from "@/app/utils/ministryEventPush";
import { sendServiceEveReminders } from "@/app/utils/serviceEveReminder";
import { NOTICE_KEEP_MS, pruneNotices } from "@/app/utils/memberNoticeCommit";
import { sweepDeletedAccounts } from "@/app/utils/memberSelfDeleteCommit";

// The daily cron is the outbox's last-resort flush trigger (§3, Task 11); one
// sweep can fan out dozens of emails, so give it room to finish.
export const maxDuration = 60;

// A3 §3: outbound-delivery evidence emitted anywhere under this handler — including
// its post-commit `after()` fan-out — carries the in-flight verification run's markers.
// An unmarked ordinary request establishes nothing and behaves exactly as before.
export const GET = withVerificationRunContext(getHandler);

async function getHandler(req: NextRequest) {
  // FAIL CLOSED explicitly, matching /api/cron/flush-notifications. This route is
  // now reachable without a session (the middleware matcher excludes /api/cron/*),
  // so this check is the ONLY thing in front of it.
  //
  // The previous form was `presented !== process.env.CRON_SECRET`, which reads as
  // a fail-open risk with the secret unset (`undefined !== undefined` → false →
  // run). It was not actually exploitable: `presented` is `null` or a string and
  // never `undefined`, so an unset secret still refused everyone. But that safety
  // rested on a null-vs-undefined accident, one `?? undefined` refactor away from
  // becoming a public endpoint. Behaviour is unchanged — 403 either way.
  const configured = process.env.CRON_SECRET;
  const presented =
    // Header only (Fable review 2026-12-23): a `?secret=` lands in access logs, and every caller
    // (Vercel Cron, the GitHub workflows) already sends the bearer header.
    req.headers.get("authorization")?.replace("Bearer ", "");
  if (!configured || presented !== configured) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // The clock the Jóvenes reminders are held to: everything this route spends before them (the
  // leads' step, the eve emails) is time their last wave cannot have.
  const routeStarted = Date.now();
  const day = tomorrowDateStr("America/Mexico_City");

  // Sundays only (CDMX): «Te toca dirigir» to the leads of next week's services
  // that have no songs yet (ADR-0080). A no-op returning `{ ran: false }` on every
  // other day, and it never throws. BEFORE the sweep so a busy sweep can never
  // starve a reminder that has no second chance this week; the sweep is lossless
  // and is derated below by what this spent. EMAIL only: its pushes come back
  // beside the report and go out in the push step below (N-P1 D10).
  const lead = await sendLeadSongReminders();
  const leadReminders = lead.report;

  // Every day: «Sirves mañana» by EMAIL to the same people the push step names (the five seats
  // of tomorrow's published services), one email per person (ADR-0080, addendum of 2026-11-19).
  // The push alone reached nobody: 0 members have it on. BEFORE the Jóvenes reminders because
  // tomorrow is the nearest deadline; told what the route spent, it never throws, and the sweep
  // below is derated by what it spent.
  const eveReminders = await sendServiceEveReminders(day, { spentMs: Date.now() - routeStarted });

  // Every day: the Jóvenes meetings dated exactly 14 and 7 days ahead remind whoever still owes
  // something on a part of theirs (ADR-0089, addendum). It never throws either, and it is told
  // what the ROUTE has spent so far, so the last wave it starts ends with room left for the
  // liveness alarm's own email. BEFORE the sweep for the same reason as the leads': a reminder
  // has no second chance, the sweep is lossless.
  // N-N2: the same reminders as pushes, only PLANNED there and sent by the push step below.
  const jovenesPushes: PlannedPush[] = [];
  const meetingReminders = await sendMinistryEventReminders(new Date(), { spentMs: Date.now() - routeStarted, pushes: jovenesPushes });

  // The liveness alarm, BEFORE this request's sweep — and the order is the whole
  // point of the alarm, not a detail. The failure it exists to catch is layer 1
  // being dead: notices then queue all day, every one passes its one-hour
  // `NOTIFY_MAX_WINDOW_MINUTES` ceiling, and this daily cron's own sweep claims,
  // sends and DELETES them. Measured afterwards the outbox reads empty, the alarm
  // returns idle, and a pipeline delivering everything up to 24 h late looks
  // perfectly healthy forever — precisely the state §3 says must not be silent.
  //
  // Measuring first costs nothing: with layer 1 healthy the hard ceiling on a
  // notice's age is one hour, so nothing legitimately reaches the six-hour
  // threshold and there is no false positive to trade away.
  //
  // Past NOTIFY_STALE_ALERT_HOURS it logs one structured error AND emails the
  // super-admins — layer 1 is a single point of failure and a `console.error`
  // here has no consumer (§3).
  const liveness = await reportOutboxLiveness();

  // The reminders' own alarm (2026-12-23): a step that failed, or left emails unsent, used to say so
  // only in this route's JSON, which nobody reads. AFTER the liveness alarm, whose failure is the wider
  // one, and before the push step, which carries its push.
  const reminderAlarm = await reportReminderFailures(
    [
      { label: "«Te toca dirigir»", report: leadReminders },
      { label: "«Sirves mañana»", report: eveReminders },
      { label: "Recordatorios de Jóvenes", report: meetingReminders },
    ],
    { routeStarted },
  );

  // N-P1 D10: the ONE push step — «Sirves mañana» and the leads' «Te toca dirigir» —
  // AFTER every reminder email and the alarm, under `min(8 s, 58 s − spent)`,
  // skipped under 2 s. A push is a convenience on top of the emails: a hung FCM
  // call can no longer take an email's or the alarm's time. Never throws.
  // Since 2026-12-22 the stale alarm's push rides this step too (after its email, never before the sweep).
  const alarmPayloads = [staleAlarmPushPayload(liveness), reminderAlarmPushPayload(reminderAlarm.lines)].filter((p) => p !== null);
  const push = await runReminderPushStep({
    day,
    leadPushTargets: lead.pushTargets,
    jovenesPushes,
    alarm: alarmPayloads.length ? { payloads: alarmPayloads, readRecipients: readAlarmPushRecipients } : null,
    routeStarted,
  });
  const remindersMs =
    (leadReminders.elapsedMs ?? 0) + (eveReminders.elapsedMs ?? 0) + (meetingReminders.elapsedMs ?? 0) + reminderAlarm.elapsedMs + push.elapsedMs;

  // LAYER 3 of the three flush triggers (spec §3) — the last resort. The same
  // exported sweep layers 1 and 2 call, at the full budget: nothing can sit
  // pending for more than a day even if both other triggers are broken.
  //
  // WRAPPED, unlike layer 1's route. Parts of the sweep run outside its own
  // try — the due-notices fetch and `resolveRecipients` — so a GROQ or transport
  // error there propagates. Unwrapped it would 500 this route, and the run that
  // 500s is exactly the run where the pipeline is broken in the way the alarm
  // reports. The alarm already ran above, and this keeps that true under any
  // future reordering: ordering and error handling are independent properties.
  //
  // The asymmetry with `/api/cron/flush-notifications` is deliberate: there a
  // throw SHOULD 500, because `curl --fail` turns it into a red Actions run,
  // which is that layer's only signal. Here the caller is Vercel's scheduler and
  // nobody reads the status code.
  let sweep: Awaited<ReturnType<typeof sweepOutbox>> | { error: string };
  const sweepOptions = sweepOptionsAfterReminders(remindersMs);
  if (sweepOptions === null) {
    // The reminders (the leads', the Jóvenes meetings', or both) left too little of the route
    // for stage 7 to admit a send; layer 1 drains the outbox within five minutes (ADR-0080).
    // The `reason` and the `error` below keep their first names: logs and docs are read by them.
    console.error(JSON.stringify({
      event: "notify_daily_sweep_skipped",
      reason: "lead_reminders_slow",
      elapsedMs: remindersMs,
      leadMs: leadReminders.elapsedMs ?? 0,
      pushMs: push.elapsedMs,
      eveMs: eveReminders.elapsedMs ?? 0,
      meetingMs: meetingReminders.elapsedMs ?? 0,
    }));
    sweep = { error: "sweep_skipped_after_lead_reminders" };
  } else {
    try {
      // N-P1 D11.4: the route's deadline (start + 55 s) for stage 9 and A5's cap.
      sweep = await sweepOutbox({ ...sweepOptions, routeDeadlineAt: routeStarted + 55_000 });
    } catch (err) {
      console.error(JSON.stringify({ event: "notify_daily_sweep_failed" }), err);
      sweep = { error: "sweep_failed" };
    }
  }

  // AFTER the sweep, and that order is the opposite of the liveness alarm's on
  // purpose: this one reports what THIS sweep just destroyed, so it has nothing
  // to measure until the sweep has run. It is the only reporter layer 3 has —
  // the JSON below goes to Vercel's scheduler, which reads none of it.
  // Its push (2026-12-22) follows its email, held to the route's 55 s like stage 9.
  const destroyed = await reportDestroyedMail(sweep, "El barrido diario", { pushDeadlineAt: routeStarted + 55_000 });

  // AD1 (D3, P6): the deleted accounts' cleanup, just before the prune, under the same 50 s / 55 s bounds.
  await sweepDeletedAccountsBounded(routeStarted);

  // N-N1 D7: the avisos past 400 days (NOTICE_KEEP_DAYS, MA2), as the VERY LAST step, so it never takes time the sweep's
  // admission counted. Only under 50 s, bounded to the route's 55 s; never changes the answer.
  await pruneOldNotices(routeStarted);

  return NextResponse.json({ day, push, leadReminders, eveReminders, meetingReminders, reminderAlarm, sweep, liveness, destroyed });
}

/** D7: prune `memberNotice` older than the retention window, or skip when the route is late. Never throws. */
async function pruneOldNotices(routeStarted: number): Promise<void> {
  try {
    if (Date.now() - routeStarted >= 50_000) {
      console.warn("[notice] prune skipped reason=late");
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bound = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), Math.max(0, routeStarted + 55_000 - Date.now()));
    });
    try {
      // `pruneNotices` never throws; a rejection is still caught here, so the cron answers as before.
      const work = pruneNotices(new Date(Date.now() - NOTICE_KEEP_MS)).catch(() => {
        console.warn("[notice] prune failed reason=error");
        return null;
      });
      if ((await Promise.race([work, bound])) === "timeout") console.warn("[notice] prune failed reason=timeout");
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch {
    console.warn("[notice] prune failed reason=error");
  }
}

/** AD1: redo the deleted accounts' step C (last 7 days) and any leftover photo or backup. Never throws. */
async function sweepDeletedAccountsBounded(routeStarted: number): Promise<void> {
  try {
    if (Date.now() - routeStarted >= 50_000) {
      console.warn("[account-deletion] sweep skipped reason=late");
      return;
    }
    const deadlineAt = routeStarted + 55_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bound = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), Math.max(0, deadlineAt - Date.now()));
    });
    try {
      const work = sweepDeletedAccounts({ deadlineAt }).catch(() => {
        console.warn("[account-deletion] sweep failed reason=error");
        return null;
      });
      if ((await Promise.race([work, bound])) === "timeout") console.warn("[account-deletion] sweep failed reason=timeout");
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch {
    console.warn("[account-deletion] sweep failed reason=error");
  }
}
