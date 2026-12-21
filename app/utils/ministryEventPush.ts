import "server-only";

// Jóvenes' pushes (N-N2, spec `docs/superpowers/specs/2026-12-11-member-notices-design.md` «Next slice»).
// Frank 2026-12-11: «Quiero que los avisos puedan ser push para todo, pero completamente configurables. Por
// default que estén encendidos». Until this module, every Jóvenes moment was an email only, so it never
// buzzed and never reached the iPhone's «Avisos» (an aviso is born where a push is sent, D1).
//
// Each moment that already sends an email now ALSO goes through `sendPush`, which keeps the aviso with
// `ministry: "jovenes"` (`categoryMinistry`) and filters the buzz by the person's own switch:
//   · «Te toca»              → `jovenesAssigned`
//   · «Cambió de fecha»      → `jovenesDates`
//   · a group's classes      → `jovenesClasses`
//   · the 14/7-day and class reminders → `jovenesReminders`
//   · the music request      → `jovenesMusic`
//
// THE AUDIENCE is the email's, minus what only an email needs. The email narrows to someone who, read now,
// is an active member of Jóvenes AND has an address inside the allowlist AND kept «Asignaciones» by email.
// A push keeps only the first test (`pushRecipient`): an email preference never silences a push or the
// reverse (the rule N-P1 set for Alabanza, `docs/NOTIFICATIONS.md`), and a person with no email address
// still has a phone. The music request goes to the same super-admins as its email, minus the email tests.
//
// Titles are the email subjects, built by the same builders (one wording; a subject is constants plus a date
// and a part's table label, never typed text). Bodies say where and when, or what to open.
//
// Every planner here is pure; `sendJovenesPushes` is the one sender, bounded, after the emails, and never
// throws (the emails already went; a hung FCM call must never cost the route its time).

import { accessFromDoc } from "./memberAccess";
import { groupsIn, isMinistryMember } from "./ministryAccess";
import {
  buildAssignedEmail,
  buildClassChangeEmail,
  buildClassReminderEmail,
  buildMusicEmail,
  buildPartReminderEmail,
  joinNames,
  meetingPath,
} from "./ministryEventEmail";
import type { EventNoticeEffects, NoticeMeeting } from "./ministryEventNotices";
import type { ClassChange, ClassNoticeEffects } from "./ministryLessonNotices";
import type { PersonRow } from "./ministryEventNotify";
import type { JovenesCategory } from "./pushPrefs";

import { pushTargets, type PlannedPush } from "./jovenesPushTargets";

export { pushTargets, type PlannedPush };

/** The longest a block of Jóvenes pushes may hold its caller (the route's `after()`, or the cron's push step). */
export const JOVENES_PUSH_MAX_MS = 8_000;

// Builders want these for the email's links; a push never shows them.
const NO_LINK = "";

const idOf = (p: PersonRow | undefined): string | null => (p && typeof p._id === "string" ? p._id : null);

/** Who may be pushed about their own place in Jóvenes: read now, active and a member of Jóvenes. Pure. */
export function pushRecipient(person: PersonRow | undefined): boolean {
  if (!person || typeof person._id !== "string") return false;
  const access = accessFromDoc(person);
  return access.active && isMinistryMember(access, "jovenes");
}

/** «Reunión general · 18:00 · llegada 17:45 · Oasis Tlalpan», as the email's line under the greeting. */
function meetingLine(m: Pick<NoticeMeeting, "title" | "time" | "arrival" | "place">): string {
  return [m.title, m.time, m.arrival ? `llegada ${m.arrival}` : null, m.place].filter(Boolean).join(" · ");
}

/** A write's pushes: «Te toca» / «Cambió de fecha» and the music request. Pure. */
export function planEventPushes(
  effects: EventNoticeEffects,
  people: readonly PersonRow[],
  musicAudience: readonly PersonRow[],
): PlannedPush[] {
  const byId = new Map(people.filter((p) => idOf(p)).map((p) => [p._id as string, p]));
  const path = meetingPath(effects.meeting.id);
  const where = meetingLine(effects.meeting);
  const out: PlannedPush[] = [];

  for (const a of effects.assigned) {
    if (a.memberId === effects.actorId) continue;
    const person = byId.get(a.memberId);
    if (!pushRecipient(person)) continue;
    const { subject } = buildAssignedEmail({
      name: "",
      meeting: effects.meeting,
      roles: a.roles.map((r) => ({ kind: r.kind, id: r.id, label: r.label, partnerNames: [] })),
      moved: a.moved === true,
      link: NO_LINK,
      settingsLink: NO_LINK,
    });
    out.push({
      memberId: a.memberId,
      category: a.moved === true ? "jovenesDates" : "jovenesAssigned",
      title: subject,
      body: where || "Abre la reunión para ver tu parte.",
      path,
    });
  }

  for (const m of effects.music) {
    const who = [
      ...m.members.map((id) => byId.get(id)).map((p) => (p && typeof p.name === "string" ? p.name.trim() : "")).filter(Boolean),
      ...m.names,
    ];
    const { subject } = buildMusicEmail({ meeting: effects.meeting, part: m.part, asks: m.asks, note: m.note, who, link: NO_LINK, settingsLink: NO_LINK });
    const body = who.length
      ? `${m.asks ? "Lo pide" : "Lo había pedido"} ${joinNames(who)}.`
      : "Abre la reunión para ver los detalles.";
    for (const person of musicAudience) {
      const id = idOf(person);
      if (!id || id === effects.actorId) continue;
      if (person.role !== "super-admin" || !accessFromDoc(person).active) continue;
      if (id.startsWith("service-account-") || id === "member-dev-verify") continue;
      out.push({ memberId: id, category: "jovenesMusic", title: subject, body, path });
    }
  }
  return out;
}

/** A class write's pushes: one per person, only for the classes of a group they are in, read now. Pure. */
export function planClassPushes(effects: ClassNoticeEffects, people: readonly PersonRow[]): PlannedPush[] {
  const byId = new Map(people.filter((p) => idOf(p)).map((p) => [p._id as string, p]));
  const out: PlannedPush[] = [];
  for (const n of effects.notices) {
    if (n.memberId === effects.actorId) continue;
    const person = byId.get(n.memberId);
    if (!pushRecipient(person)) continue;
    const groups = groupsIn(accessFromDoc(person as PersonRow), effects.ministry);
    const lineOf = (c: ClassChange) => (c.kind === "removed" ? c.was : c.now);
    const changes = n.changes.filter((c) => groups.includes(lineOf(c).group));
    if (changes.length === 0) continue;
    const open = changes.find((c) => c.kind !== "removed");
    const { subject } = buildClassChangeEmail({ name: "", group: lineOf(changes[0]).group, changes, link: NO_LINK, settingsLink: NO_LINK });
    out.push({
      memberId: n.memberId,
      category: "jovenesClasses",
      title: subject,
      body: open ? "Abre tu clase para ver el cambio." : "Abre el calendario de Jóvenes para ver tus clases.",
      path: open ? meetingPath(lineOf(open).id) : "/jovenes/calendario",
    });
  }
  return out;
}

/** The meeting reminder's push for one person, from the same input as its email. Pure. */
export function meetingReminderPush(o: Parameters<typeof buildPartReminderEmail>[0] & { memberId: string }): PlannedPush {
  const { subject } = buildPartReminderEmail({ ...o, name: "", link: NO_LINK, settingsLink: NO_LINK });
  return {
    memberId: o.memberId,
    category: "jovenesReminders",
    title: subject,
    body: o.fill.length ? "Abre la reunión para llenar lo que falta." : "Abre la reunión para asignar lo que falta.",
    path: meetingPath(o.meeting.id),
  };
}

/** The class reminder's push for one person, from the same input as its email. Pure. */
export function classReminderPush(o: Parameters<typeof buildClassReminderEmail>[0] & { memberId: string }): PlannedPush {
  const { subject } = buildClassReminderEmail({ ...o, name: "", link: NO_LINK, settingsLink: NO_LINK });
  const where = [o.line.time, o.line.place].filter(Boolean).join(" · ");
  return {
    memberId: o.memberId,
    category: "jovenesReminders",
    title: subject,
    body: where || "Abre tu clase para ver los detalles.",
    path: meetingPath(o.line.id),
  };
}

/**
 * Send planned pushes, all at once, held to `boundMs` (skipped, logged, under 2 s). Awaited after the emails
 * of the same moment. Never throws. `send` is `sendPush`, passed in so this module never pulls Firebase into
 * a pure test.
 */
export async function sendJovenesPushes(
  planned: readonly PlannedPush[],
  boundMs: number,
  send: (memberIds: string[], category: JovenesCategory, payload: { title: string; body: string; path: string }) => Promise<unknown>,
  label: string,
): Promise<void> {
  if (planned.length === 0) return;
  if (boundMs < 2_000) {
    console.warn(JSON.stringify({ event: "jovenes_push_skipped", label, planned: planned.length }));
    return;
  }
  const targets = pushTargets(planned);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), Math.min(boundMs, JOVENES_PUSH_MAX_MS));
  });
  const all = Promise.allSettled(targets.map((t) => Promise.resolve().then(() => send([...t.memberIds], t.category, t.payload))));
  try {
    const first = await Promise.race([all, timeout]);
    if (first === "timeout") console.warn(JSON.stringify({ event: "jovenes_push_timeout", label }));
    else {
      const failed = first.filter((r) => r.status === "rejected").length;
      console.log(JSON.stringify({ event: "jovenes_push", label, planned: planned.length, calls: targets.length, failed }));
    }
  } catch (err) {
    console.error(JSON.stringify({ event: "jovenes_push_failed", label }), err);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
