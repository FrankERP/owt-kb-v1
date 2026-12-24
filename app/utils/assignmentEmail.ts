// app/utils/assignmentEmail.ts
import { serverClient } from "@/sanity/lib/serverClient";
import { sendEmail } from "./email";
import { wantsNotification } from "./notifyPrefs";
import { memberFields } from "./memberPrivateGroq";
import { C, td, tr, shell } from "./emailShell";
import { serviceLabel, type ServiceIdentity } from "./emailServiceLabel";
import { compareServiceTime } from "./serviceTime";

/**
 * Who an assignment email goes to: the seated members' names, email and switches, through priv()
 * (ADR-0095). One constant for both senders below, exported for the migration's `selfcheck` (plan
 * 2026-12-16-member-private-data §7), which checks this notification read still resolves a moved
 * member's email.
 */
export const ASSIGNMENT_MEMBERS_QUERY = `*[_type == "teamMembers" && _id in $ids]{ _id, ${memberFields(["member_name", "alias", "email", "notifPrefs"])} }`;

export type ServiceType = "sunday_role" | "saturday_role" | "special_role";
export interface ServiceBody {
  leads?: string[]; bgvs?: string[]; chorus?: string[];
  instruments?: { instrument: string; personId: string }[];
  foh?: { role: string; personId: string }[];
}

// Weekend services only: a special names itself through `serviceLabel`.
const SERVICE_LABEL: Record<Exclude<ServiceType, "special_role">, string> = {
  sunday_role: "Domingo", saturday_role: "Sábado",
};

/** One service in a publish email: what it is, when, and — for a special — which one. */
export type EmailService = { type: ServiceType; date: string } & ServiceIdentity;

/** What a Lead still owes a service that was published too late for the Sunday reminder (`lateLeadAsks`). */
export interface LeadAsk {
  line: string;
  cta: string;
  /** The propose page of that service. */
  link: string;
}

/** The ask as its own block under the assignment; `when` names the service when the email lists several. */
function leadAskRow(ask: LeadAsk, when?: string): string {
  return tr(td(
    `<p style="margin:0 0 10px;font:14px system-ui,sans-serif;color:${C.ink}">${when ? `<strong style="color:${C.accent}">${escapeHtml(when)}</strong>: ` : ""}${escapeHtml(ask.line)}</p>` +
    `<a href="${ask.link}" style="display:inline-block;background:${C.accent};color:${C.field};text-decoration:none;padding:10px 18px;border-radius:6px;font:700 13px system-ui,sans-serif">${escapeHtml(ask.cta)}</a>`,
    { bg: C.surface, style: "padding:14px 24px" },
  ));
}

// Plain text; escape before it reaches HTML. A weekend service keeps the label it
// always had («Sábado 3 oct»). A special names itself the way the outbox email
// does («Sábado 3 oct · CAMP - Set 2 · 09:00»): «Servicio especial 3 oct» four
// times over is what a camp's four Saturday sets used to look like.
function whenLabel(s: EmailService): string {
  if (s.type === "special_role") return serviceLabel({ date: s.date, roleType: s.type, serviceName: s.serviceName, serviceTime: s.serviceTime });
  const dateFmt = new Date(s.date + "T12:00:00").toLocaleDateString("es-MX", { day: "numeric", month: "short" });
  return `${SERVICE_LABEL[s.type]} ${dateFmt}`;
}

export function getAllowlist(): string[] {
  // Default is the whole team ("*"): the Resend test-mode era that needed a
  // Frank-only gate is over (SMTP is live — Gmail, dev.raccoon.labs@gmail.com). Set
  // EMAIL_ALLOWLIST to a comma-separated list to narrow delivery again.
  return (process.env.EMAIL_ALLOWLIST ?? "*")
    .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

// Whether a recipient may be emailed. `EMAIL_ALLOWLIST="*"` opens it to every
// member with a valid email (whole team); otherwise only listed addresses.
// Default (env unset) is the whole team; per-member opt-out still applies.
export function isEmailAllowed(email: string | undefined, allow: string[] = getAllowlist()): boolean {
  if (!email) return false;
  return allow.includes("*") || allow.includes(email);
}

// NOTE: there is no `wantsEmail` here any more. It resolved the legacy
// `notifPrefs.email` field alone and lost its last caller when `proposalNotify`
// moved to `wantsNotification`. `wantsNotification` (app/utils/notifyPrefs.ts) is
// the ONE preference resolver every sender goes through; a second, weaker one
// sitting next to it is how "nothing reads `notifPrefs` fields directly" quietly
// stops being true.

export function assigneesOf(b: ServiceBody): string[] {
  return [
    ...(b.leads ?? []), ...(b.bgvs ?? []), ...(b.chorus ?? []),
    ...(b.instruments ?? []).map((i) => i.personId),
    ...(b.foh ?? []).map((f) => f.personId),
  ].filter(Boolean);
}

export function rolesForMember(id: string, b: ServiceBody): string[] {
  const roles: string[] = [];
  if ((b.leads ?? []).includes(id)) roles.push("Líder");
  if ((b.bgvs ?? []).includes(id)) roles.push("BGV");
  if ((b.chorus ?? []).includes(id)) roles.push("Coro");
  for (const i of b.instruments ?? []) if (i.personId === id) roles.push(i.instrument);
  for (const f of b.foh ?? []) if (f.personId === id) roles.push(f.role);
  return roles;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
}

// Absolute base URL for email links (emails can't use relative paths).
// Priority: an explicit non-localhost NEXTAUTH_URL, else Vercel's auto-set
// VERCEL_PROJECT_PRODUCTION_URL (host only — prepend https), else the raw
// NEXTAUTH_URL (covers localhost in dev), else "" (relative, last resort).
// This app uses Auth.js URL auto-detection, so NEXTAUTH_URL may be unset in
// production — VERCEL_PROJECT_PRODUCTION_URL is always present on Vercel.
export function appBaseUrl(): string {
  const explicit = process.env.NEXTAUTH_URL?.trim();
  if (explicit && !explicit.includes("localhost")) return explicit.replace(/\/$/, "");
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercel) return `https://${vercel.replace(/^https?:\/\//, "").replace(/\/$/, "")}`;
  return (explicit ?? "").replace(/\/$/, "");
}

/** Air between the ask's block and the email's own button. */
const spacer = tr(td("&nbsp;", { style: "padding:0;font:10px system-ui,sans-serif;line-height:18px" }));

export function buildAssignmentEmail(o: { name: string; roles: string[]; leadAsk?: LeadAsk } & EmailService): { subject: string; html: string } {
  const when = whenLabel(o);
  const rolesText = escapeHtml(o.roles.length ? o.roles.join(", ") : "el equipo");
  const name = escapeHtml(o.name || "equipo");
  const link = `${appBaseUrl()}/me`;
  const subject = `Asignación — ${when}`;
  const body =
    tr(td(
      `<p style="margin:0 0 4px;font:14px system-ui,sans-serif;color:${C.ink}">Hola ${name},</p>` +
      `<p style="margin:0;font:14px system-ui,sans-serif;color:${C.ink}">Sirves como <strong style="color:${C.accent}">${rolesText}</strong> el <strong style="color:${C.ink}">${escapeHtml(when)}</strong>.</p>`,
      { style: "padding:0 24px 18px" },
    )) +
    (o.leadAsk ? leadAskRow(o.leadAsk) + spacer : "") +
    tr(td(
      `<a href="${link}" style="display:inline-block;background:${C.accent};color:${C.field};text-decoration:none;padding:10px 18px;border-radius:6px;font:700 13px system-ui,sans-serif">Ver servicio →</a>`,
      { style: "padding:0 24px 20px" },
    ));
  const html = shell(body, link);
  return { subject, html };
}

// One email summarizing several services for a single member. A 1-item list
// falls back to the normal single-service template, so members assigned to just
// one of the published services get the familiar email.
export function buildBatchAssignmentEmail(o: { name: string; items: ({ roles: string[]; leadAsk?: LeadAsk } & EmailService)[] }): { subject: string; html: string } {
  if (o.items.length === 1) {
    const it = o.items[0];
    return buildAssignmentEmail({ ...it, name: o.name });
  }
  const name = escapeHtml(o.name || "equipo");
  const link = `${appBaseUrl()}/me`;
  const n = o.items.length;
  const asks = o.items.filter((it) => it.leadAsk);
  const subject = `Nuevas asignaciones — ${n} servicios`;
  const headCell = (text: string) => td(
    `<span style="font:700 10px system-ui,sans-serif;text-transform:uppercase;letter-spacing:.08em;color:${C.muted}">${text}</span>`,
    { bg: C.surface, style: `padding:8px 8px;border-bottom:1px solid ${C.field}` },
  );
  const rows = o.items.map((it) => {
    const rolesText = escapeHtml(it.roles.length ? it.roles.join(", ") : "el equipo");
    return tr(
      td(`<span style="color:${C.ink};font:13px system-ui,sans-serif">${escapeHtml(whenLabel(it))}</span>`, { style: "padding:8px 8px" }) +
      td(`<strong style="color:${C.accent};font:13px system-ui,sans-serif">${rolesText}</strong>`, { style: "padding:8px 8px" }),
    );
  }).join("");
  const table = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.surface}" style="background:${C.surface};border-collapse:collapse">${tr(headCell("Fecha") + headCell("Tu rol"))}${rows}</table>`;
  const body =
    tr(td(
      `<p style="margin:0 0 4px;font:14px system-ui,sans-serif;color:${C.ink}">Hola ${name},</p>` +
      `<p style="margin:0;font:14px system-ui,sans-serif;color:${C.ink}">Tienes <strong style="color:${C.accent}">${n}</strong> nuevas asignaciones:</p>`,
      { style: "padding:0 24px 12px" },
    )) +
    tr(td(table, { style: "padding:0 24px 20px" })) +
    asks.map((it) => leadAskRow(it.leadAsk!, whenLabel(it))).join("") +
    (asks.length ? spacer : "") +
    tr(td(
      `<a href="${link}" style="display:inline-block;background:${C.accent};color:${C.field};text-decoration:none;padding:10px 18px;border-radius:6px;font:700 13px system-ui,sans-serif">Ver mis servicios →</a>`,
      { style: "padding:0 24px 20px" },
    ));
  const html = shell(body, link);
  return { subject, html };
}

// Batched send: collapses N services into ONE email per member (vs one email
// per service). Used when publishing several services at once. Same allowlist
// gating and EMAIL_REDIRECT_TO override as the single-service path.
export async function sendAssignmentEmailsBatch(
  services: ({ body: ServiceBody; leadAsk?: LeadAsk } & EmailService)[],
): Promise<void> {
  try {
    const byMember = new Map<string, ({ roles: string[]; leadAsk?: LeadAsk } & EmailService)[]>();
    for (const { body, leadAsk, ...svc } of services) {
      for (const id of new Set(assigneesOf(body))) {
        const roles = rolesForMember(id, body);
        if (!roles.length) continue;
        const arr = byMember.get(id) ?? [];
        // Only the Leads choose the songs; everyone else gets the email as it was.
        arr.push({ ...svc, roles, ...(leadAsk && (body.leads ?? []).includes(id) ? { leadAsk } : {}) });
        byMember.set(id, arr);
      }
    }
    const ids = [...byMember.keys()];
    if (!ids.length) return;
    const allow = getAllowlist();
    const members = await serverClient.fetch<{ _id: string; member_name?: string; alias?: string; email?: string; notifPrefs?: unknown }[]>(
      ASSIGNMENT_MEMBERS_QUERY,
      { ids },
    );
    const redirectTo = process.env.EMAIL_REDIRECT_TO?.trim();
    for (const m of members) {
      const email = m.email?.trim().toLowerCase();
      if (!email || !isEmailAllowed(email, allow) || !wantsNotification(m.notifPrefs, "assigned")) continue;
      // Same-day specials in clock order, so a camp's sets read Set 1 → Set 4.
      const items = (byMember.get(m._id) ?? []).slice()
        .sort((a, b) => a.date.localeCompare(b.date) || compareServiceTime(a.serviceTime, b.serviceTime));
      if (!items.length) continue;
      const { subject, html } = buildBatchAssignmentEmail({ name: m.alias || m.member_name || "", items });
      const to = redirectTo || email;
      const finalSubject = redirectTo ? `[→ ${email}] ${subject}` : subject;
      const res = await sendEmail({ to, subject: finalSubject, html });
      if (!res.ok) console.error(`[assignmentEmail] batch send failed for ${m._id}:`, res.error);
    }
  } catch (err) {
    console.error("[assignmentEmail] sendAssignmentEmailsBatch failed:", err);
  }
}

/**
 * Single-service send. NO PRODUCTION CALLER since the notification outbox
 * absorbed the immediate assignment email (spec §7): `notifyRoleAssignments`
 * lost this leg, and publishing uses the batched path above. It is kept as the
 * single-service transport the A3 delivery-firewall contract tests exercise
 * (`deliveryFirewallTransports.test.ts`), and as the shape a future
 * single-service send would reuse rather than reinvent.
 */
export async function sendAssignmentEmails(
  memberIds: string[],
  service: { body: ServiceBody } & EmailService,
): Promise<void> {
  try {
    const ids = [...new Set(memberIds)].filter(Boolean);
    if (!ids.length) return;
    const allow = getAllowlist();
    const members = await serverClient.fetch<{ _id: string; member_name?: string; alias?: string; email?: string; notifPrefs?: unknown }[]>(
      ASSIGNMENT_MEMBERS_QUERY,
      { ids },
    );
    // Optional test override: when set, deliver every email to this address
    // instead of the real member (e.g. Resend test mode can only send to the
    // account's own inbox). The allowlist still gates WHICH members generate an
    // email; only the delivery target is rerouted. The original recipient is
    // shown in the subject so it's clear who the message was meant for.
    const redirectTo = process.env.EMAIL_REDIRECT_TO?.trim();
    for (const m of members) {
      const email = m.email?.trim().toLowerCase();
      if (!email || !isEmailAllowed(email, allow) || !wantsNotification(m.notifPrefs, "assigned")) continue;
      const roles = rolesForMember(m._id, service.body);
      const { subject, html } = buildAssignmentEmail({ ...service, name: m.alias || m.member_name || "", roles });
      const to = redirectTo || email;
      const finalSubject = redirectTo ? `[→ ${email}] ${subject}` : subject;
      const res = await sendEmail({ to, subject: finalSubject, html });
      if (!res.ok) console.error(`[assignmentEmail] send failed for ${m._id}:`, res.error);
    }
  } catch (err) {
    console.error("[assignmentEmail] sendAssignmentEmails failed:", err);
  }
}
