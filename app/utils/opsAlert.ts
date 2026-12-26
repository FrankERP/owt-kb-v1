// «Something of the app itself is broken» — the one way to tell the super-admins (ADR-0098, ADR-0099).
//
// Same audience, same two channels and same rules as the outbox alarms it borrows from
// (`outboxLiveness.ts`): an email to every super-admin, allowlist and `EMAIL_REDIRECT_TO` applied, no
// `notifPrefs` toggle, plus a push to the active ones from Production. Never throws: an alarm that
// breaks its caller is worse than none.
import "server-only";

import { appBaseUrl, escapeHtml } from "./assignmentEmail";
import { C, shell, td, tr } from "./emailShell";
import { ALARM_PUSH_MAX_MS, emailSuperAdmins, sendAlarmPush } from "./outboxLiveness";
import { withoutErrorCapture } from "./serverErrorMute";

export interface OpsAlert {
  /** Names the log lines of this alert. */
  event: string;
  subject: string;
  title: string;
  /** Plain text; each is escaped and becomes one paragraph. */
  paragraphs: readonly string[];
  /** The push's body; the title is shared. Null: no push (a repeat of one already pushed). */
  push: string | null;
}

export function buildOpsAlertEmail(a: Pick<OpsAlert, "subject" | "title" | "paragraphs">): { subject: string; html: string } {
  const body =
    tr(td(`<span style="font:700 15px system-ui,sans-serif;color:${C.ink}">${escapeHtml(a.title)}</span>`, { style: "padding:18px 24px 8px" })) +
    a.paragraphs
      .map((p) => tr(td(`<p style="margin:0;font:14px system-ui,sans-serif;color:${C.ink};overflow-wrap:anywhere">${escapeHtml(p)}</p>`, { style: "padding:0 24px 12px" })))
      .join("");
  return { subject: a.subject, html: shell(body, `${appBaseUrl()}/admin`) };
}

/** Email, then push (a push never runs before an email of the same moment). True when an email got out. */
export function alertSuperAdmins(a: OpsAlert): Promise<boolean> {
  return withoutErrorCapture(() => deliver(a));
}

async function deliver(a: OpsAlert): Promise<boolean> {
  let mailed = false;
  try {
    mailed = await emailSuperAdmins(buildOpsAlertEmail(a), a.event);
  } catch (err) {
    console.warn(JSON.stringify({ event: `${a.event}_alert_failed`, name: err instanceof Error ? err.name : "unknown" }));
  }
  if (a.push !== null) await sendAlarmPush({ title: a.title, body: a.push, path: "/admin" }, ALARM_PUSH_MAX_MS);
  return mailed;
}
