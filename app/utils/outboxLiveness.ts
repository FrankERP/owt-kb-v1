// app/utils/outboxLiveness.ts
//
// The liveness alarm (spec §3, "Liveness signal").
//
// WHY THIS EXISTS
// ---------------
// Layer 1 — the Cloud Scheduler job and the GitHub Actions schedule that curl
// `/api/cron/flush-notifications` every five minutes (the GitHub one starved by
// CI volume; see docs/NOTIFICATIONS.md, ADR-0032) — is a genuine single point of failure. Layer 2 (the
// opportunistic sweep inside a committed write) structurally cannot flush the
// terminal edit of a working session, and the terminal edit is what every notice
// eventually is. So every notice that ships depends on those two callers or,
// failing both, the daily Vercel cron: the honest worst case when the Scheduler
// job is paused or 401ing and the GitHub workflow is starved is up to 24 hours.
//
// GitHub also disables scheduled workflows after 60 days of repository
// inactivity, and this repo is public, so that rule applies here. Combined with a
// once-daily check, the detection window for that failure is up to 48 hours —
// named in §3 as a known operational property, not a surprise.
//
// TWO PROPERTIES THAT LOOK LIKE DETAILS AND ARE NOT:
//
//   · The query counts BOTH statuses. A notice stuck mid-fan-out sits in
//     `sending`, not `pending` — reporting only `pending` would blind the alarm
//     to precisely the failure that spams the team.
//
//   · It EMAILS, it does not only log. This repo has no log drain, no
//     error-reporting integration and no alerting, and Vercel Hobby provides
//     none, so a `console.error` in a daily cron has no consumer. §11 designates
//     this signal as the mitigation for layer 1 being a single point of failure;
//     if it never reaches a person, that risk is simply unmitigated.
//
// Six hours is far outside any legitimate window — the hard ceiling on a notice
// is one hour (`NOTIFY_MAX_WINDOW_MINUTES`) — so this fires only when layer 1 has
// genuinely stopped.
//
// PREFERENCES: this is an operational alarm about a broken pipeline, not a
// service notification, and no `notifPrefs` toggle covers it. Nothing here reads
// `notifPrefs` at all, so the "every preference decision goes through
// `wantsNotification`" rule holds by not making one. The allowlist and
// `EMAIL_REDIRECT_TO` still apply, exactly as they do on every other send.

import "server-only";

import { operationalClient } from "@/sanity/lib/operationalClient";
import { memberFields, priv } from "@/app/utils/memberPrivateGroq";

import { appBaseUrl, escapeHtml, getAllowlist, isEmailAllowed } from "./assignmentEmail";
import { sendEmail } from "./email";
import type { SweepReport } from "./outboxSweep";
import { C, shell, td, tr } from "./emailShell";
import { sendPush, type PushPayload } from "./push";
// A generic "positive number, or the fallback" env parser whose name records its
// first caller; reused here rather than re-implemented (it already rejects `""`,
// non-numeric and non-positive values, and has its own tests).
import { parseMinutesEnv as parsePositiveEnv } from "./outboxNotice";

/** §9: the oldest outbox age that means layer 1 has stopped. */
export const STALE_ALERT_HOURS = parsePositiveEnv(process.env.NOTIFY_STALE_ALERT_HOURS, 6);

/**
 * BOTH statuses, in one round trip. `count` is the whole backlog and `oldest` is
 * the head of it; the alarm names both, because "one stuck notice" and "forty"
 * are very different mornings.
 */
export const STALE_OUTBOX_QUERY = `{
  "count": count(*[_type == "notificationOutbox" && status in ["pending","sending"]]),
  "oldest": *[_type == "notificationOutbox" && status in ["pending","sending"]] | order(firstQueuedAt asc)[0].firstQueuedAt
}`;

/**
 * The alarm's audience. Admins are not paged for a broken pipeline; owners are.
 *
 * DISABLED super-admins are deliberately NOT excluded. A disabled member cannot
 * sign in, so the argument for dropping them is real — but the failure this
 * alarm now names out loud is reaching NOBODY, and every narrowing of the
 * audience makes that more likely. A revoked owner's mailbox still works and
 * they can still tell someone the mail has stopped, which is the entire ask.
 * Nothing here is sensitive: a count and an age.
 */
const SUPER_ADMIN_QUERY = `*[_type == "teamMembers" && ${priv("role")} == "super-admin"]{ _id, ${memberFields(["email"])} }`;

export interface OutboxLiveness {
  /** Notices in `pending` or `sending`, measured BEFORE this run's sweep. */
  count: number;
  /** Age of the oldest, in hours; `0` when the outbox is empty. */
  oldestHours: number;
  /**
   * Did it cross `NOTIFY_STALE_ALERT_HOURS` and actually reach a person? False
   * when the threshold was crossed but no super-admin could be mailed — the
   * email IS the mitigation, so "logged it and reached nobody" is not an alert.
   */
  alerted: boolean;
  /**
   * Did it cross `NOTIFY_STALE_ALERT_HOURS`, whatever the mailbox did? The daily
   * cron's push step buzzes the super-admins on this (see "The alarm's push").
   */
  crossed: boolean;
}

/**
 * Which sweep raised the alarm, as the Spanish sentence subject. A UNION, not a
 * free string: the phrase is load-bearing — the mail gives the reader one hour
 * to find the sends in the logs, so naming the wrong sweep spends that hour on
 * the wrong window — and a union makes a third layer's wording a compile-time
 * decision instead of a convention someone has to notice in a comment.
 */
export type DestroyedMailSource = "El barrido diario" | "Un barrido tras una edición";

export interface DestroyedMail {
  /**
   * Recipients this sweep discharged without delivering: `failed` + `lost` +
   * `skipped`. All three are consumed and never retried, so all three are mail
   * a person will not receive and will not be told about.
   */
  destroyed: number;
  /**
   * Did the alert actually reach a person? False in three different situations,
   * which this pair of fields does NOT fully distinguish — the log line does.
   * Nothing was destroyed (`destroyed` is 0); something was but stayed under the
   * mail threshold (see the thresholds note in `reportDestroyedMail`); or the
   * mail was sent and reached no super-admin. The last two both read
   * `destroyed > 0, alerted: false`, so do not branch on them here.
   */
  alerted: boolean;
  /** Did it cross the MAIL threshold (`failed >= 2` or `lost > 0`), whatever the mailbox did? */
  crossed: boolean;
}

interface SuperAdmin {
  _id: string;
  email?: string;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

function buildStaleEmail(o: { count: number; oldestHours: number }): { subject: string; html: string } {
  const link = `${appBaseUrl()}/admin`;
  const hours = escapeHtml(String(round1(o.oldestHours)));
  const count = escapeHtml(String(o.count));
  const subject = "Alerta: los correos de notificación no están saliendo";
  const body =
    tr(
      td(`<span style="font:700 15px system-ui,sans-serif;color:${C.ink}">La cola de notificaciones está atascada</span>`, {
        style: "padding:18px 24px 8px",
      }),
    ) +
    tr(
      td(
        `<p style="margin:0;font:14px system-ui,sans-serif;color:${C.ink}">Hay <strong style="color:${C.accent}">${count}</strong> aviso(s) sin enviar. El más antiguo lleva <strong style="color:${C.accent}">${hours} h</strong> esperando.</p>`,
        { style: "padding:0 24px 12px" },
      ),
    ) +
    tr(
      td(
        `<p style="margin:0;font:13px system-ui,sans-serif;color:${C.ink}">Nada se está enviando, así que lo más probable es que el job <em>flush-notification-outbox</em> de Cloud Scheduler esté pausado o sin el secreto correcto (<code>gcloud scheduler jobs describe flush-notification-outbox --project=eloquent-figure-421401 --location=us-central1 --format=&quot;value(state,status.code,lastAttemptTime)&quot;</code>), y que el workflow <em>Flush notification outbox</em> de GitHub Actions tampoco esté corriendo. Revisa ambos; el procedimiento está en docs/SECRETS.md.</p>`,
        { style: "padding:0 24px 18px" },
      ),
    ) +
    tr(
      td(
        `<a href="${link}" style="display:inline-block;background:${C.accent};color:${C.field};text-decoration:none;padding:10px 18px;border-radius:6px;font:700 13px system-ui,sans-serif">Abrir el panel →</a>`,
        { style: "padding:0 24px 20px" },
      ),
    );
  return { subject, html: shell(body, link) };
}

function buildDestroyedEmail(o: {
  failed: number;
  lost: number;
  skipped: number;
  source: DestroyedMailSource;
}): {
  subject: string;
  html: string;
} {
  const link = `${appBaseUrl()}/admin`;
  const subject = "Alerta: se descartaron correos de notificación sin enviar";
  // The three classes are NOT interchangeable and the mail names each one it
  // saw, because they send you to different places: `failed` was handed to the
  // mail server and refused, `skipped` never had a usable address to try, and
  // `lost` was discarded by the send budget before its turn came.
  const strong = (n: number) => `<strong style="color:${C.accent}">${escapeHtml(String(n))}</strong>`;
  const parts: string[] = [];
  if (o.failed) parts.push(`${strong(o.failed)} se intentaron y el servidor de correo no los aceptó`);
  if (o.skipped)
    parts.push(`${strong(o.skipped)} no tenían dirección utilizable o quedaron fuera de la lista permitida`);
  if (o.lost) parts.push(`${strong(o.lost)} se descartaron antes de intentarse`);
  const detail = `${parts.join("; ")}.`;
  // Only cite evidence that EXISTS for the classes this mail is about. The
  // events below carry a `memberId`; the `lost` class has none — the budget logs
  // counts, not recipients — so promising ids for it would send the reader
  // hunting a one-hour log window for lines that were never written.
  const idEvents = [
    o.failed && "<em>notify_sweep_send_failed</em>, <em>notify_sweep_render_failed</em>",
    o.skipped && "<em>notify_sweep_recipient_skipped</em>",
  ].filter(Boolean) as string[];
  // `failed` contributes TWO event names in one entry, so it is plural even
  // alone; `skipped` alone is a single name and needs the singular verb.
  const carries = o.failed || idEvents.length > 1 ? "llevan" : "lleva";
  const evidence = idEvents.length
    ? `<p style="margin:0;font:13px system-ui,sans-serif;color:${C.ink}">Para saber a quiénes: ${idEvents.join(" y ")} ${carries} el id del miembro. Búscalos en los logs de Vercel <strong>dentro de la hora siguiente</strong> a este correo — el plan Hobby no retiene más que eso.${o.lost ? " Los descartados por presupuesto no se pueden identificar: ese camino registra conteos, no destinatarios." : ""}</p>`
    : `<p style="margin:0;font:13px system-ui,sans-serif;color:${C.ink}">Los destinatarios individuales <strong>no se pueden identificar</strong>: el descarte por presupuesto registra conteos, no ids. Revisa qué servicio se publicó cerca de esta hora.</p>`;
  const body =
    tr(
      td(`<span style="font:700 15px system-ui,sans-serif;color:${C.ink}">Se perdieron avisos al enviar notificaciones</span>`, {
        style: "padding:18px 24px 8px",
      }),
    ) +
    tr(
      td(
        `<p style="margin:0;font:14px system-ui,sans-serif;color:${C.ink}">${escapeHtml(o.source)} descartó ${strong(o.failed + o.lost + o.skipped)} destinatario(s) sin entregarles nada: ${detail}</p>`,
        { style: "padding:0 24px 12px" },
      ),
    ) +
    tr(
      td(
        `<p style="margin:0;font:13px system-ui,sans-serif;color:${C.ink}">Esos avisos ya se consumieron y no se reintentan, así que las personas afectadas no se van a enterar por su cuenta. Si era un setlist o un cambio de rol, hay que avisarles a mano.</p>`,
        { style: "padding:0 24px 12px" },
      ),
    ) +
    tr(td(evidence, { style: "padding:0 24px 18px" })) +
    tr(
      td(
        `<a href="${link}" style="display:inline-block;background:${C.accent};color:${C.field};text-decoration:none;padding:10px 18px;border-radius:6px;font:700 13px system-ui,sans-serif">Abrir el panel →</a>`,
        { style: "padding:0 24px 20px" },
      ),
    );
  return { subject, html: shell(body, link) };
}

/**
 * Mail every reachable super-admin. Answers whether the alarm ACTUALLY landed in
 * a mailbox.
 *
 * Three ways it can reach nobody, and none of them used to say so: there is no
 * super-admin at all; every super-admin doc is missing an email; or a narrowed
 * `EMAIL_ALLOWLIST` — a supported configuration — excludes all of them. A fourth
 * counts too: the sends were attempted and every one failed. This repo has no
 * log drain and Hobby has no alerting, so the email is not one channel among
 * several, it is the whole mitigation; "logged and delivered to nobody" while
 * reporting success is the worst outcome available, so each case gets its own
 * `notify_outbox_stale_unreachable` reason and a `false` answer.
 */
export async function emailSuperAdmins(
  message: { subject: string; html: string },
  event: string,
): Promise<boolean> {
  const unreachable = (reason: string, extra: Record<string, unknown> = {}) => {
    console.error(JSON.stringify({ event: `${event}_unreachable`, reason, ...extra }));
    return false;
  };

  const admins = (await operationalClient.fetch<SuperAdmin[] | null>(SUPER_ADMIN_QUERY, {})) ?? [];
  if (!admins.length) return unreachable("no_super_admin");

  const allow = getAllowlist();
  const redirectTo = process.env.EMAIL_REDIRECT_TO?.trim();
  const { subject, html } = message;
  let noEmail = 0;
  let notAllowlisted = 0;
  let attempted = 0;
  let delivered = 0;
  for (const admin of admins) {
    const email = admin.email?.trim().toLowerCase();
    if (!email) {
      noEmail++;
      continue;
    }
    if (!isEmailAllowed(email, allow)) {
      notAllowlisted++;
      continue;
    }
    attempted++;
    const res = await sendEmail({
      to: redirectTo || email,
      subject: redirectTo ? `[→ ${email}] ${subject}` : subject,
      html,
    });
    if (res.ok) {
      delivered++;
      continue;
    }
    console.error(
      JSON.stringify({ event: `${event}_email_failed`, memberId: admin._id, error: res.error }),
    );
  }
  if (delivered) return true;
  const reason = attempted ? "all_sends_failed" : notAllowlisted ? "not_allowlisted" : "no_email_address";
  return unreachable(reason, { superAdmins: admins.length, attempted, noEmail, notAllowlisted });
}

/**
 * Measure the outbox and, past the threshold, say so loudly and to a person.
 *
 * Call it BEFORE the sweep in the same request. Measuring after looks tidier —
 * "report what is genuinely stuck" — and it is exactly wrong: the failure this
 * alarm exists to catch is layer 1 being dead, and in that state the day's
 * backlog is precisely what the daily cron's own sweep is about to claim, send
 * and DELETE. Measured afterwards it reads zero, the alarm returns idle, and a
 * pipeline delivering up to 24 h late is silent forever.
 *
 * Measuring first has no false-positive cost to trade against that: with layer 1
 * healthy the hard ceiling on a notice's age is one hour
 * (`NOTIFY_MAX_WINDOW_MINUTES`), so nothing legitimate is ever six hours old.
 *
 * The age is a difference of INSTANTS (`firstQueuedAt` is a full ISO datetime),
 * never calendar arithmetic — the local-noon rule in this repo governs
 * `YYYY-MM-DD` service dates, which this is not.
 *
 * Best-effort like every other delivery here: it never throws, so a daily cron
 * can never fail because its alarm could not read or send.
 */
export async function reportOutboxLiveness(now: Date = new Date()): Promise<OutboxLiveness> {
  const idle: OutboxLiveness = { count: 0, oldestHours: 0, alerted: false, crossed: false };
  // Kept outside the try: a crossed threshold whose EMAIL threw is the case the push matters most for,
  // and its push needs the real count and age.
  let crossed = false;
  let measured = { count: 0, oldestHours: 0 };
  try {
    const row = await operationalClient.fetch<{ count?: number; oldest?: string | null } | null>(
      STALE_OUTBOX_QUERY,
      {},
    );
    const count = typeof row?.count === "number" ? row.count : 0;
    const oldest = typeof row?.oldest === "string" ? row.oldest : null;
    if (!count || !oldest) return idle;

    const ms = now.getTime() - Date.parse(oldest);
    if (!Number.isFinite(ms)) return { count, oldestHours: 0, alerted: false, crossed: false };
    const oldestHours = ms / 3_600_000;
    if (oldestHours < STALE_ALERT_HOURS) return { count, oldestHours, alerted: false, crossed: false };

    crossed = true;
    measured = { count, oldestHours };
    // One loud structured line — and then the part that actually reaches a human.
    console.error(
      JSON.stringify({
        event: "notify_outbox_stale",
        count,
        oldestHours: round1(oldestHours),
        thresholdHours: STALE_ALERT_HOURS,
        oldest,
      }),
    );
    // `alerted` follows the MAILBOX, not the attempt: §11 designates this email
    // as the mitigation for layer 1's single point of failure, so a run that
    // reached nobody has not alerted, however loudly it logged.
    const reached = await emailSuperAdmins(buildStaleEmail({ count, oldestHours }), "notify_outbox_stale");
    return { count, oldestHours, alerted: reached, crossed: true };
  } catch (err) {
    console.error(JSON.stringify({ event: "notify_outbox_liveness_failed" }), err);
    return { ...idle, ...measured, crossed };
  }
}

/**
 * The SECOND alarm this file carries, and it answers a different question from
 * the first. `reportOutboxLiveness` asks "is mail still moving?" — a backlog that
 * stopped draining. This one asks "did mail just get destroyed?" — a sweep that
 * ran, worked, and discharged recipients nobody will ever hear from.
 *
 * It exists because layer 3 has no other reporter. Layer 1's GitHub caller
 * reads the report and goes red on `failed >= 2` or `lost > 0`; its Cloud
 * Scheduler caller reads nothing but the HTTP status. The daily Vercel cron calls the
 * same sweep and returns the same report to its scheduler, which reads nothing —
 * so a layer-3 sweep that destroyed every send has always looked exactly like one
 * that delivered everything.
 *
 * A log line does NOT close that gap, and this is measured rather than assumed:
 * on 2026-08-28 a published setlist was swept by layer 3 at 01:00Z, and whether
 * its seven emails were delivered could not be established afterwards — Hobby
 * retains about an hour of runtime logs and the API refuses older windows
 * outright. Delivery was confirmed by asking a member. Only something that leaves
 * the request counts, which is why this mails a person like its sibling does.
 *
 * It cannot cover the case where the transport itself is dead — the alert then
 * fails the same way the sends did, and says so via `alerted: false`. Two things
 * are worth being precise about, because both are easy to get backwards:
 *
 *   · Layer 1's GitHub caller DOES cover it. A dead transport produces
 *     `failed >= 2` on any sweep carrying two recipients, which is that
 *     workflow's red gate. Its Cloud Scheduler caller does not: the route
 *     answers 200 whatever the report says. So this case is unobserved when
 *     the GitHub workflow is starved or down — which a healthy Scheduler tick
 *     does nothing to change — and that is the compound failure layer 3
 *     exists for.
 *   · The backlog alarm may not. Whether a backlog forms turns on BATCH SIZE
 *     against one send wave, not on how the transport died: a batch that fits in
 *     `SEND_CONCURRENCY` (8) is consumed whole with nothing re-pended, so the
 *     seven-recipient publish this alarm was built for leaves no backlog and the
 *     6 h alarm never fires. Only a batch wider than one wave re-pends a tail.
 *
 * Best-effort like everything else here: it never throws, so the daily cron
 * cannot fail because its alarm could not send.
 */
export async function reportDestroyedMail(
  sweep: SweepReport | { error: string } | null | undefined,
  /** Which sweep this was — see `DestroyedMailSource`. Required, and typed. */
  source: DestroyedMailSource,
  /**
   * When the hosting route must be done with pushes (layer 2: the write's
   * `committedAt` + 50 s; the daily cron: its start + 55 s, the sweep's own route
   * deadline, so a late alarm push can make that day's account sweep and prune
   * skip, both retried the next day). Absent: no push.
   */
  options: { pushDeadlineAt?: number } = {},
): Promise<DestroyedMail> {
  let destroyed = 0;
  let crossed = false;
  try {
    // `in`, not a cast. The route's `sweep` is a union — a real report, or
    // `{error}` when the sweep threw — and an assertion would keep compiling
    // after a rename of `SweepReport.failed` while this alarm went permanently
    // silent. That is the exact silent-failure class this function exists to
    // remove, so it is not one to reintroduce in the function's own signature.
    if (!sweep || !("failed" in sweep)) return { destroyed: 0, alerted: false, crossed: false };
    const { failed, lost, skipped } = sweep;
    destroyed = failed + lost + skipped;
    // Guard the arithmetic, not just the types. A hand-built report or a JSON
    // round-trip with a missing counter would make this NaN, and `NaN <= 0` is
    // false — so the alarm would mail a super-admin the word "NaN".
    if (!Number.isFinite(destroyed) || destroyed <= 0) return { destroyed: 0, alerted: false, crossed: false };

    // ALL THREE are logged, because all three are mail nobody will receive.
    console.error(JSON.stringify({ event: "notify_sweep_destroyed", source, failed, lost, skipped }));

    // The EMAIL is gated more tightly than the log, on the thresholds layer 1
    // already reasoned about and wrote down (`flush-notifications.yml`): red at
    // `failed >= 2`, because going red on one recurs on every sweep carrying a
    // notice for that member; and `skipped` a warning only, because a narrowed
    // `EMAIL_ALLOWLIST` — or a member whose `teamMembers.email` is simply empty,
    // which the schema permits — is an expected state, not an incident.
    //
    // Mailing on those would put a chronic data condition on the one channel
    // this file calls the whole mitigation, and an alert that arrives during
    // ordinary weeks stops being read. Issue #20 reaches the same conclusion for
    // layer 2 independently. `skipped` still rides along in the body when the
    // mail goes out for another reason, so it is reported without triggering.
    if (failed < 2 && lost <= 0) return { destroyed, alerted: false, crossed: false };
    crossed = true;
    // `alerted` follows the MAILBOX, not the attempt — the same rule the stale
    // alarm uses, and for the same reason: the email is the whole mitigation.
    const reached = await emailSuperAdmins(
      buildDestroyedEmail({ failed, lost, skipped, source }),
      "notify_sweep_destroyed",
    );
    // The push goes AFTER the email of the same moment (CLAUDE.md), bounded to the route.
    if (options.pushDeadlineAt !== undefined) {
      await sendAlarmPush(destroyedAlarmPushPayload({ destroyed, source }), alarmPushBound(options.pushDeadlineAt));
    }
    return { destroyed, alerted: reached, crossed };
  } catch (err) {
    console.error(JSON.stringify({ event: "notify_sweep_destroyed_failed" }), err);
    // `destroyed` keeps what was actually counted. Zeroing it here would report
    // "nothing was destroyed" about a run that destroyed mail and then failed to
    // say so — the one answer that is worse than the failure itself.
    // A crossed threshold whose email threw still buzzes: the push is the second channel.
    if (crossed && options.pushDeadlineAt !== undefined) {
      await sendAlarmPush(destroyedAlarmPushPayload({ destroyed, source }), alarmPushBound(options.pushDeadlineAt));
    }
    return { destroyed, alerted: false, crossed };
  }
}

// ── The daily reminders' alarm (2026-12-23) ──────────────────────────────────
//
// The 19:00 reminders («Te toca dirigir», «Sirves mañana», the Jóvenes ones) reported
// their failures only in the cron's JSON and one hour of logs, which nobody reads: a
// Sunday with no mail looked exactly like one with nothing to send. They are never
// retried and carry no «already sent» marker (ADR-0080), so this only tells a person,
// in time to write to the team by hand. Same channel as the two alarms above.
//
// Silent on the ordinary days: a step that did not run (the leads', six days a week)
// or had nobody to write to reports no error, no `failed` and no `skipped`.
// «The cron did not run at all» is NOT covered: seeing that needs a record of the last
// run, and there is no document to keep one in.

/** One reminder step's answer, reduced to what the alarm asks about. */
export interface ReminderStep {
  /** As a person knows it: «Sirves mañana». */
  label: string;
  report: { failed?: number; skipped?: number; error?: string; classesError?: "failed" | "cut" };
}

/** What went wrong, one plain line per step that lost something. Pure. */
export function reminderFailureLines(steps: readonly ReminderStep[]): string[] {
  return steps.flatMap(({ label, report }) => {
    const parts: string[] = [];
    if (report.error) parts.push("falló antes de terminar, así que puede que nadie lo haya recibido");
    if (report.failed && report.failed > 0) {
      parts.push(report.failed === 1 ? "1 correo no salió" : `${report.failed} correos no salieron`);
    }
    if (report.skipped && report.skipped > 0) {
      parts.push(report.skipped === 1 ? "1 correo se quedó sin enviar por falta de tiempo" : `${report.skipped} correos se quedaron sin enviar por falta de tiempo`);
    }
    if (report.classesError) parts.push("los de las clases de los grupos no se pudieron revisar completos");
    return parts.length ? [`${label}: ${parts.join("; ")}.`] : [];
  });
}

function buildReminderFailureEmail(lines: readonly string[]): { subject: string; html: string } {
  const link = `${appBaseUrl()}/admin`;
  const p = (text: string, size = 14) =>
    `<p style="margin:0 0 8px;font:${size}px system-ui,sans-serif;color:${C.ink}">${escapeHtml(text)}</p>`;
  const body =
    tr(td(`<span style="font:700 15px system-ui,sans-serif;color:${C.ink}">Fallaron recordatorios de las 7 pm</span>`, { style: "padding:18px 24px 8px" })) +
    tr(td(lines.map((line) => p(line)).join(""), { style: "padding:0 24px 8px" })) +
    tr(td(p("Estos recordatorios no se vuelven a mandar solos: avísale tú al equipo. Los detalles están en los logs de Vercel durante la hora siguiente.", 13), { style: "padding:0 24px 20px" }));
  return { subject: "Alerta: fallaron recordatorios de hoy", html: shell(body, link) };
}

/** The reminders' alarm push, or null when nothing was lost. Pure. */
export function reminderAlarmPushPayload(lines: readonly string[]): PushPayload | null {
  if (!lines.length) return null;
  return {
    title: "Fallaron recordatorios",
    body: `${lines.length === 1 ? lines[0] : `${lines.length} recordatorios de las 7 pm fallaron.`} No se vuelven a mandar: avísale tú al equipo.`,
    path: "/admin",
  };
}

/** The alarm's email may hold the route this far, so the push step still has its room (58 s). */
export const REMINDER_ALARM_ROUTE_MS = 50_000;
/** Under this much room the email is skipped (logged); the push still goes. */
export const REMINDER_ALARM_FLOOR_MS = 3_000;

export interface ReminderAlarm {
  /** What failed, for the push step; empty = nothing. */
  lines: string[];
  /** Did the email reach a super-admin? */
  alerted: boolean;
  elapsedMs: number;
}

/**
 * Tell the super-admins that some of today's reminders did not go out. The EMAIL here, bounded by the
 * route; its push rides the cron's one push step, after it (CLAUDE.md). Never throws.
 */
export async function reportReminderFailures(
  steps: readonly ReminderStep[],
  opts: { routeStarted: number },
): Promise<ReminderAlarm> {
  const started = Date.now();
  let lines: string[] = [];
  let alerted = false;
  try {
    lines = reminderFailureLines(steps);
    if (!lines.length) return { lines, alerted, elapsedMs: 0 };
    console.error(JSON.stringify({ event: "daily_reminders_failed", lines }));
    const bound = opts.routeStarted + REMINDER_ALARM_ROUTE_MS - started;
    if (bound < REMINDER_ALARM_FLOOR_MS) {
      console.error(JSON.stringify({ event: "daily_reminders_failed_unreachable", reason: "late" }));
      return { lines, alerted, elapsedMs: 0 };
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), bound);
    });
    const send = emailSuperAdmins(buildReminderFailureEmail(lines), "daily_reminders_failed").catch((err) => {
      console.error(JSON.stringify({ event: "daily_reminders_alarm_failed" }), err);
      return false;
    });
    try {
      alerted = await Promise.race([send, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch (err) {
    console.error(JSON.stringify({ event: "daily_reminders_alarm_failed" }), err);
  }
  return { lines, alerted, elapsedMs: Date.now() - started };
}

// ── The alarm's push (2026-12-22) ────────────────────────────────────────────
//
// Until now both alarms were the last Alabanza moments that only sent an EMAIL
// (Frank 2026-12-22: the ones that only mail should push too). A push is the
// second channel for exactly the morning these alarms describe: mail is not
// moving, so an alarm that rides only on mail can be the one nobody reads.
//
// - **Who:** the ACTIVE super-admins (a disabled member has no live app session,
//   so `sendPush` would drop them anyway; the email keeps them, see above).
// - **Category `proposals`**, the one every admin-only push already rides
//   («Cambió el equipo», «Conflicto de disponibilidad», «Un lugar quedó libre»):
//   no new switch, so no app build is needed, and the person can still turn it
//   off as Frank asked of every push («completamente configurables»). It is also
//   kept as an aviso (`sendPush` records it), so the bell shows it even with the
//   switch off.
// - **After the email**, under `min(8 s, deadline − now)` and skipped under 2 s,
//   like every push (N-P1 D12). The stale alarm's push is planned into the daily
//   cron's ONE push step instead (D10, `runReminderPushStep`), because that alarm
//   runs BEFORE the sweep and a push there must not take the sweep's time.
// - Production only, like every push (`sendPush`); a preview deployment records
//   the aviso under its own origin and buzzes nothing.

/** The active super-admins: the alarm push's audience. */
export const ALARM_PUSH_QUERY = `*[_type == "teamMembers" && ${priv("role")} == "super-admin" && ${priv("disabled")} != true && !(string::startsWith(_id, "service-account-") || _id == "member-dev-verify")]._id`;

export const ALARM_PUSH_MAX_MS = 8_000;
export const ALARM_PUSH_FLOOR_MS = 2_000;

/** `min(8 s, deadlineAt − now)`, or null under 2 s. */
export function alarmPushBound(deadlineAt: number, now: number = Date.now()): number | null {
  const ms = Math.min(ALARM_PUSH_MAX_MS, deadlineAt - now);
  return ms < ALARM_PUSH_FLOOR_MS ? null : ms;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The stale alarm's push, or null when it did not cross. Pure. */
export function staleAlarmPushPayload(liveness: Pick<OutboxLiveness, "count" | "oldestHours" | "crossed">): PushPayload | null {
  if (!liveness.crossed) return null;
  return {
    title: "Los correos no están saliendo",
    body: `Hay ${plural(liveness.count, "aviso", "avisos")} sin enviar; el más antiguo lleva ${round1(liveness.oldestHours)} h esperando.`,
    path: "/admin",
  };
}

/** The destroyed-mail alarm's push. Pure. */
export function destroyedAlarmPushPayload(o: { destroyed: number; source: DestroyedMailSource }): PushPayload {
  return {
    title: "Se perdieron correos",
    body: `${o.source} no entregó ${plural(o.destroyed, "correo", "correos")} y no se van a reintentar. Revisa los logs de Vercel antes de una hora.`,
    path: "/admin",
  };
}

/** Read the active super-admins. Throws on a failed read (the callers guard it). */
export async function readAlarmPushRecipients(): Promise<string[]> {
  const rows = await operationalClient.fetch<string[] | null>(ALARM_PUSH_QUERY, {});
  return (rows ?? []).filter((id): id is string => typeof id === "string" && id.length > 0);
}

export interface AlarmPushDeps {
  readRecipients: () => Promise<string[]>;
  push: (memberIds: string[], payload: PushPayload) => Promise<unknown>;
}

const ALARM_PUSH_DEPS: AlarmPushDeps = {
  readRecipients: readAlarmPushRecipients,
  push: (ids, payload) => sendPush(ids, "proposals", payload),
};

/** Read the audience and push, the whole thing held to `bound`. Never throws. */
export async function sendAlarmPush(
  payload: PushPayload,
  bound: number | null,
  deps: AlarmPushDeps = ALARM_PUSH_DEPS,
): Promise<void> {
  if (bound === null) {
    console.warn(JSON.stringify({ event: "notify_alarm_push_skipped", reason: "late" }));
    return;
  }
  const work = (async () => {
    const ids = await deps.readRecipients();
    if (ids.length) await deps.push(ids, payload);
  })().catch((err) => {
    console.error(JSON.stringify({ event: "notify_alarm_push_failed" }), err instanceof Error ? err.message : "error");
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), bound);
  });
  try {
    if ((await Promise.race([work.then(() => "done" as const), timeout])) === "timeout") {
      console.warn(JSON.stringify({ event: "notify_alarm_push_timeout", boundMs: bound }));
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
}
