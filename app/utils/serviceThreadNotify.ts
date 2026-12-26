// Telling a service's leads that an admin wrote about it from the service card
// (ADR-0065) — typically what the pastor shared, which they want BEFORE choosing
// songs.
//
// Push AND email, unlike an admin message on a proposal (push only). Push alone
// reached almost nobody: few members have it on (2026-10-13), so a pastor's
// message would sit unread until a lead happened to open the page. The email goes
// only to the service's Lead seat — one or two people per message — so it does
// not threaten the Gmail account's ~500 recipients a day (ADR-0025). Each lead's
// `emailProposals` preference and the allowlist still apply, and Preview mail
// goes to `EMAIL_REDIRECT_TO` like every other app email.
//
// Best-effort and never throws: the message is already stored.

import { operationalClient } from "@/sanity/lib/operationalClient";
import { sendPush } from "./push";
import { servicePath } from "./serviceLink";
import { sendEmail } from "./email";
import { getAllowlist, isEmailAllowed, appBaseUrl, escapeHtml } from "./assignmentEmail";
import { wantsNotification } from "./notifyPrefs";
import { memberFields } from "./memberPrivateGroq";
import { C, td, tr, shell } from "./emailShell";
import { serviceLabel, type ServiceIdentity } from "./emailServiceLabel";
import { normalizeStoredSeats, seatAssignees } from "./roleWriteRequest";
import {
  attempt,
  attemptSync,
  cdmxToday,
  pushBlockBound,
  pushDate,
  runPushBlock,
} from "./serviceMutationSideEffects";
import { after } from "next/server";
import { SERVICE_THREAD_TYPE } from "./serviceThread";

/** The email, pure. `label` is `serviceLabel`'s plain text; everything is escaped here. */
export function buildServiceThreadEmail(o: {
  authorName: string;
  label: string;
  body: string;
  link: string;
  /** «Es el mensaje del pastor»: the admin relayed what the pastor sent. */
  pastor?: boolean;
}): { subject: string; html: string } {
  const author = escapeHtml(o.authorName || "Un admin");
  const label = escapeHtml(o.label);
  const subject = o.pastor
    ? `Mensaje del pastor para tu servicio — ${o.label}`
    : `Mensaje para tu servicio — ${o.label}`;
  const header = tr(td(
    `<span style="font:700 15px system-ui,sans-serif;color:${C.ink}">${o.pastor ? "Mensaje del pastor" : "Mensaje de los admins"}</span>`,
    { style: "padding:18px 24px 8px" },
  ));
  const intro = tr(td(
    o.pastor
      ? `<p style="margin:0;font:14px system-ui,sans-serif;color:${C.ink}"><strong style="color:${C.accent}">${author}</strong> compartió el mensaje del pastor para el servicio del <strong style="color:${C.ink}">${label}</strong>.</p>`
      : `<p style="margin:0;font:14px system-ui,sans-serif;color:${C.ink}"><strong style="color:${C.accent}">${author}</strong> escribió sobre el servicio del <strong style="color:${C.ink}">${label}</strong>.</p>`,
    { style: "padding:0 24px 14px" },
  ));
  const message = tr(td(
    `<p style="margin:0;white-space:pre-wrap;font:14px system-ui,sans-serif;color:${C.ink}">${escapeHtml(o.body)}</p>`,
    { style: "padding:0 24px 18px" },
  ));
  const cta = tr(td(
    `<a href="${o.link}" style="display:inline-block;background:${C.accent};color:${C.field};text-decoration:none;padding:10px 18px;border-radius:6px;font:700 13px system-ui,sans-serif">Ver la conversación →</a>`,
    { style: "padding:0 24px 20px" },
  ));
  // The footer's «Ajustar mis avisos» goes to `/me`, where the lead can turn this
  // mail off; the proposal page is only on the button.
  return { subject, html: shell(header + intro + message + cta, `${appBaseUrl()}/me`) };
}

/**
 * Push and email the service's leads, never the author. The caller passes the
 * Lead seat and the role identity read PRE-COMMIT, and skips this for an
 * unpublished service (its leads cannot open the page yet).
 */
export async function notifyLeadsAboutServiceMessage(o: {
  leadIds: string[];
  authorId: string | null;
  authorName: string;
  roleId: string;
  roleType: string;
  serviceDate: string;
  identity: ServiceIdentity;
  body: string;
  pastor?: boolean;
}): Promise<void> {
  const recipients = [...new Set(o.leadIds.filter((id) => id && id !== o.authorId))];
  if (!recipients.length) return;
  const path = `/me/propose/${encodeURIComponent(o.roleId)}`;
  // Date at local noon — never a bare `new Date(iso)`.
  const when = new Date(`${o.serviceDate.slice(0, 10)}T12:00:00`).toLocaleDateString("es-MX", {
    day: "numeric",
    month: "short",
  });

  // Each channel on its own: a push failure must not cost the email, and back.
  await Promise.allSettled([
    sendPush(recipients, "proposals", {
      title: o.pastor ? "Mensaje del pastor" : "Nuevo mensaje",
      body: o.pastor
        ? `Hay un mensaje del pastor para el servicio del ${when}.`
        : `Un admin escribió sobre el servicio del ${when}.`,
      path,
    }),
    emailLeads(recipients, o, path),
  ]).then((results) => {
    for (const r of results) {
      if (r.status === "rejected") console.error("[serviceThreadNotify] delivery failed:", r.reason);
    }
  });
}

async function emailLeads(
  leadIds: string[],
  o: { authorName: string; roleType: string; serviceDate: string; identity: ServiceIdentity; body: string; pastor?: boolean },
  path: string,
): Promise<void> {
  const members = await operationalClient.fetch<{ _id: string; email?: string; notifPrefs?: unknown; disabled?: boolean }[]>(
    // A deactivated person gets no thread email: its button opens an app they cannot enter (Fable review 2026-12-23).
    `*[_type == "teamMembers" && _id in $ids]{ _id, ${memberFields(["email", "notifPrefs", "disabled"])} }`,
    { ids: leadIds },
  );
  const allow = getAllowlist();
  const redirectTo = process.env.EMAIL_REDIRECT_TO?.trim();
  const { subject, html } = buildServiceThreadEmail({
    authorName: o.authorName,
    label: serviceLabel({ date: o.serviceDate, roleType: o.roleType, ...o.identity }),
    body: o.body,
    link: `${appBaseUrl()}${path}`,
    pastor: o.pastor,
  });
  // Serial, like every other app sender (ADR-0013).
  for (const m of members ?? []) {
    const email = m.email?.trim().toLowerCase();
    if (m.disabled === true) continue;
    if (!email || !isEmailAllowed(email, allow) || !wantsNotification(m.notifPrefs, "proposals")) continue;
    const to = redirectTo || email;
    const finalSubject = redirectTo ? `[→ ${email}] ${subject}` : subject;
    const res = await sendEmail({ to, subject: finalSubject, html });
    if (!res.ok) console.error(`[serviceThreadNotify] email send failed for ${m._id}:`, res.error);
  }
}

// ── «Mensaje del pastor» / «Mensaje para el equipo» → the service's team (N-P1 D11.2) ──
//
// When either message APPEARS (none → text) on a published, not-past service, one
// push to that service's participants (the five seats) minus the author; for the
// PASTOR kind also minus the leads, who keep their own push and email above (a team
// note notified nobody before, so its leads are in its audience). An edit or a clear
// sends nothing: a typo fix must not buzz the team. Category `assignments`.

export type TeamMessageKind = "pastor" | "team";

/** Who hears that a message appeared, from the canonical role's seats. Pure. */
export function teamMessageRecipients(role: unknown, kind: TeamMessageKind, excludeIds: readonly (string | null)[]): string[] {
  const seats = normalizeStoredSeats(role);
  const excluded = new Set(excludeIds.filter((id): id is string => !!id));
  if (kind === "pastor") for (const id of seats.leads) excluded.add(id);
  return seatAssignees(seats).filter((id) => !excluded.has(id));
}

/** The words of a team-message push, or of both at once (an approval that adopts both). */
export function teamMessagePayload(
  kinds: readonly TeamMessageKind[],
  roleId: string,
  serviceDate: string,
): { title: string; body: string; path: string } {
  const d = pushDate(serviceDate);
  const path = servicePath(roleId);
  const pastor = kinds.includes("pastor");
  const team = kinds.includes("team");
  if (pastor && team) {
    return { title: "Mensaje del pastor", body: `Hay un mensaje del pastor y otro para el equipo del servicio del ${d}.`, path };
  }
  if (pastor) return { title: "Mensaje del pastor", body: `Hay un mensaje del pastor para el servicio del ${d}.`, path };
  return { title: "Mensaje para el equipo", body: `Hay un mensaje para el equipo del servicio del ${d}.`, path };
}

/** A message on this service may push: published (absent = visible) and not past (CDMX). */
export function teamMessagePushAllowed(published: unknown, serviceDate: string, today: string = cdmxToday()): boolean {
  return published !== false && !!serviceDate && serviceDate >= today;
}

/**
 * Register the team push for a message that just APPEARED (the caller decided
 * that). Returns the recipients it registered for (`[]`: none). Never throws.
 */
export function notifyServiceTeamMessage(o: {
  role: unknown;
  roleId: string;
  serviceDate: string;
  published: unknown;
  kind: TeamMessageKind;
  authorId: string | null;
  committedAt: number;
}): string[] {
  let recipients: string[] = [];
  attemptSync("team message push register", () => {
    if (!teamMessagePushAllowed(o.published, o.serviceDate)) return;
    recipients = teamMessageRecipients(o.role, o.kind, [o.authorId]);
    if (!recipients.length) return;
    const to = [...recipients];
    const payload = teamMessagePayload([o.kind], o.roleId, o.serviceDate);
    after(() =>
      attempt("team message push", () =>
        runPushBlock("team message push", pushBlockBound(o.committedAt), [() => sendPush(to, "assignments", payload)]),
      ),
    );
  });
  return [...recipients];
}

// ── A message written while the service was a draft, announced at its publish (A13, closed 2026-12-21) ──
//
// A message that APPEARS on a draft pushes nobody (the team cannot see a draft), and the publish used to say only
// «Te asignaron…», so the message was never announced. Now each publish also pushes, per service that already
// carries a pastor message or a team note, the same «Mensaje del pastor» / «Mensaje para el equipo» push the
// message would have sent on a published service, to EVERY participant: the leads too, since the conversation
// tells them only on a published service (`notifyLeadsAboutServiceMessage`), so on a draft nobody was told. Both
// messages at once are ONE push. Push and aviso only (Frank 2026-12-21). One read, inside `after()`, bounded with
// the other pushes; never throws. An unpublish then a publish announces them again (as it announces the seats).

/** Each published service's team note and the body of its thread's pastor message. */
export const PUBLISHED_MESSAGES_QUERY =
  `*[_id in $ids]{ _id, "team": team_notes, "pastor": *[_type == "${SERVICE_THREAD_TYPE}" && _id == "${SERVICE_THREAD_TYPE}." + ^._id][0].pastor_message.body }`;

/** Which kinds a stored service carries, from its read row. Pure. */
export function storedMessageKinds(row: { pastor?: unknown; team?: unknown }): TeamMessageKind[] {
  const kinds: TeamMessageKind[] = [];
  if (typeof row.pastor === "string" && row.pastor.trim()) kinds.push("pastor");
  if (typeof row.team === "string" && row.team.trim()) kinds.push("team");
  return kinds;
}

/** The pushes a publish owes for messages already on its services. Pure. */
export function publishedMessagePushes(
  rows: ReadonlyArray<{ _id: string; date: string; role: unknown; pastor?: unknown; team?: unknown }>,
  today: string = cdmxToday(),
): { recipients: string[]; payload: { title: string; body: string; path: string } }[] {
  const out: { recipients: string[]; payload: { title: string; body: string; path: string } }[] = [];
  for (const row of rows) {
    if (!row.date || row.date.slice(0, 10) < today) continue;
    const kinds = storedMessageKinds(row);
    if (!kinds.length) continue;
    // The «team» audience: every participant, leads included (see above).
    const recipients = teamMessageRecipients(row.role, "team", []);
    if (recipients.length) out.push({ recipients, payload: teamMessagePayload(kinds, row._id, row.date.slice(0, 10)) });
  }
  return out;
}

/** Send the publish's message pushes, held to the route's bound. Called from the publish's own `after()`. */
export async function sendPublishedServiceMessages(
  services: ReadonlyArray<{ roleId: string; date: string; role: unknown }>,
  committedAt: number,
): Promise<void> {
  if (!services.length) return;
  const ids = services.map((s) => s.roleId);
  const rows = await operationalClient.fetch<{ _id: string; team?: unknown; pastor?: unknown }[] | null>(PUBLISHED_MESSAGES_QUERY, { ids });
  const byId = new Map((rows ?? []).map((r) => [r._id, r]));
  const pushes = publishedMessagePushes(services.map((s) => ({ _id: s.roleId, date: s.date, role: s.role, ...byId.get(s.roleId) })));
  await runPushBlock(
    "published message push",
    pushBlockBound(committedAt),
    pushes.map((p) => () => sendPush(p.recipients, "assignments", p.payload)),
  );
}
