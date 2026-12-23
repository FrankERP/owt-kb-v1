import "server-only";

// The reminders of a Jóvenes meeting, two weeks and one week ahead (ADR-0089, addendum of
// 2026-11-17). Frank: «mandar correos de recordatorio 2 semanas antes y una semana antes de cada
// reunión de jóvenes para que vayan llenando las cosas que tienen asignadas».
//
// The daily Vercel cron — `/api/cron/service-reminders`, 01:00 UTC = 19:00 CDMX — is the only
// caller. Each day it reads the meetings dated EXACTLY 14 and 7 days ahead and writes to:
//   · whoever answers for a part that still lacks something (`partGaps`, the same rule the cards
//     use for «pendiente»): one email per person per meeting, naming only what is missing;
//   · whoever coordinates a Saturday meeting (the `encargado` seat) when Oración or a dinámica
//     still has nobody — the encargado is who assigns those, through the program.
// A part that is filled, a free program line and the `apoyo` seat owe nothing and hear nothing.
//
// THE AUDIENCE only narrows, as in `ministryEventNotify.ts`: the meetings are the ones EVERY
// member of Jóvenes reads (`readAnnouncedMeetings`: published and for the whole ministry — the
// same meetings «Te toca» announces), the people are member ids those meetings name, and each
// passes `assignedAddress` read NOW (active member of Jóvenes, an email, the allowlist,
// «Asignaciones» on). Never a group, never the ministry, never a typed name.
//
// Why the daily cron and an exact day, with no «already sent» marker: ADR-0080's reasons, said
// again in the addendum. A day the cron misses is a reminder nobody gets.
//
// A GROUP'S CLASSES (addendum of 2026-11-25) are reminded too, a week and two days ahead, to
// whoever gives them. A class is one group's, so the no-person read above can never return one —
// and is not widened to: each person's classes are read through `readMinistryEvents` with THAT
// person's own access, so a reminder can only name a class its recipient already reads.
//
// N-N2: every reminder this step emails is ALSO planned as a push (`ministryEventPush.ts`, category
// `jovenesReminders`) for whoever passes `pushRecipient` (an active member of Jóvenes, read now — no email
// test: an email preference never silences a push). The pushes are only PLANNED here and handed back through
// `opts.pushes`; the cron's ONE push step sends them after every email and the liveness alarm (D10).
//
// `readAnnouncedMeetings` is this module's alone: `ministryEventCoverage.test.ts` fails on any
// other importer, because that read takes no reader and a page calling it would serve meetings
// to someone who is not in Jóvenes.

import { operationalClient } from "@/sanity/lib/operationalClient";
import { priv } from "@/app/utils/memberPrivateGroq";
import { appBaseUrl, getAllowlist } from "./assignmentEmail";
import { SEND_CONCURRENCY, SEND_TIMEOUT_MS, sendEmail } from "./email";
import { partGaps, type PartGap } from "./jovenesPartView";
import { accessFromDoc } from "./memberAccess";
import { buildClassReminderEmail, buildPartReminderEmail, meetingPath } from "./ministryEventEmail";
import { NOTICE_PEOPLE_QUERY, NOTICE_PERSON_PROJECTION, assignedAddress, nameOf, type PersonRow, type PlannedEmail } from "./ministryEventNotify";
import { readAnnouncedMeetings, readMinistryEvents, type MinistryEventView } from "./ministryEventReads";
import { TRACK_LABEL, singleGroup } from "./ministryLesson";
import type { ClassLine } from "./ministryLessonNotices";
import { MEETING_PARTS, PLATICA_SEAT, hasFixedProgram, type PartId } from "./ministryParts";
import { classReminderPush, meetingReminderPush, pushRecipient, type PlannedPush } from "./ministryEventPush";

export const TIMEZONE = "America/Mexico_City";

/** How many days ahead a meeting is reminded about: two weeks and one week. */
export const REMINDER_DAYS = [14, 7] as const;
export type ReminderDays = (typeof REMINDER_DAYS)[number];

/** The seat that coordinates a meeting and assigns Oración and the dinámicas (W3a). */
const COORDINATOR_SEAT = "encargado";

/**
 * No wave of sends may END past this many milliseconds of the route (what the route spent before
 * this step, plus the step's own time, plus one send timeout): the liveness alarm runs next and
 * its email to a person may need a send timeout of its own inside the route's 60 s. What the
 * deadline leaves unsent is logged, never retried. No Sanity read here has a timeout of its
 * own, like the leads' step's (ADR-0080); the class reads (one for the people, then one per
 * person, six at a time) start only after every meeting reminder went out, and stop between rounds
 * once a send would no longer fit.
 */
export const REMINDER_STEP_DEADLINE_MS = 35_000;

/** Adds whole days to a `YYYY-MM-DD` calendar date (UTC arithmetic: no DST drift). */
function addDays(iso: string, days: number): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The meeting dates today's run covers (a CDMX calendar day in, exact days out), or none. */
export function reminderDates(todayCdmx: string): Array<{ date: string; days: ReminderDays }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(todayCdmx)) return [];
  return REMINDER_DAYS.map((days) => ({ date: addDays(todayCdmx, days), days }));
}

/** How many days ahead a class is reminded about: a week, and two days (a Sunday class's Friday). */
export const CLASS_REMINDER_DAYS = [7, 2] as const;
export type ClassReminderDays = (typeof CLASS_REMINDER_DAYS)[number];

/** The class dates today's run covers (a CDMX calendar day in, exact days out), or none. */
export function classReminderDates(todayCdmx: string): Array<{ date: string; days: ClassReminderDays }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(todayCdmx)) return [];
  return CLASS_REMINDER_DAYS.map((days) => ({ date: addDays(todayCdmx, days), days }));
}

/**
 * Who might give a class: everyone in Jóvenes, read with what `assignedAddress` and the member
 * read need. Each is then read through their OWN access; nobody here is written to unless one of
 * their own classes falls on a reminded day.
 */
export const JOVENES_PEOPLE_QUERY =
  `*[_type == "teamMembers" && !(_id in path("drafts.**")) && ${priv("disabled")} != true && "jovenes" in ${priv("ministries")}]` +
  NOTICE_PERSON_PROJECTION;

/** Does any published class fall on the reminded days? Asked only when the clock cut the classes' step. */
export const CLASSES_DUE_QUERY =
  `count(*[_type == "ministryEvent" && _id in path("ministryEvent.*") && ministry == "jovenes" && published == true && defined(lesson) && lesson.track != "sin_clase" && date in $dates])`;

/**
 * A cut with no class on those days lost nobody a reminder, so it must not raise the reminders' alarm on a
 * merely slow evening. An unanswered question counts as a loss: better one alarm too many. Never throws.
 */
async function anyClassDue(todayCdmx: string): Promise<boolean> {
  try {
    const n = await operationalClient.fetch<number | null>(CLASSES_DUE_QUERY, { dates: classReminderDates(todayCdmx).map((d) => d.date) });
    return n !== 0;
  } catch {
    return true;
  }
}

/** How many people's classes are read at once: the read is small and the step shares the route's clock. */
const CLASS_READ_CONCURRENCY = 6;

/**
 * The classes `me` gives on the reminded days, from `me`'s own member read — pure. A class: a valid
 * lesson on a one-group meeting (the reader already applied L0), not «No hubo clase», published,
 * on an exact reminded day, and one of its seats is `me`'s.
 */
export function classesToRemind(
  events: readonly MinistryEventView[],
  me: string,
  daysOf: ReadonlyMap<string, ClassReminderDays>,
): Array<{ line: ClassLine; notes: string | null; days: ClassReminderDays; partnerNames: string[] }> {
  const out: Array<{ line: ClassLine; notes: string | null; days: ClassReminderDays; partnerNames: string[] }> = [];
  for (const e of events) {
    const days = daysOf.get(e.date);
    const group = singleGroup(e.audience);
    if (!days || !group || !e.lesson || e.lesson.track === "sin_clase" || !e.published) continue;
    if (!e.seats.some((s) => s.memberId === me)) continue;
    out.push({
      line: {
        id: e._id,
        group,
        series: e.lesson.series,
        label: e.title?.trim() || TRACK_LABEL[e.lesson.track],
        date: e.date,
        time: e.time,
        place: e.place,
      },
      notes: e.notes,
      days,
      partnerNames: [...new Set(e.seats.filter((s) => s.memberId !== me && s.name).map((s) => s.name as string))],
    });
  }
  return out;
}

/** Pure half of the class reminders: one email per person per class, given each person's own read. */
export function planClassReminderEmails(
  reads: ReadonlyArray<{ person: PersonRow; events: readonly MinistryEventView[] }>,
  daysOf: ReadonlyMap<string, ClassReminderDays>,
  env: { baseUrl: string; allow: string[] },
): PlannedEmail[] {
  const settingsLink = `${env.baseUrl}/me/ajustes`;
  const out: PlannedEmail[] = [];
  for (const { person, events } of reads) {
    const email = assignedAddress(person, "jovenes", env.allow);
    if (!email || typeof person._id !== "string") continue;
    for (const c of classesToRemind(events, person._id, daysOf)) {
      const { subject, html } = buildClassReminderEmail({
        name: nameOf(person) ?? "",
        line: c.line,
        notes: c.notes,
        days: c.days,
        partnerNames: c.partnerNames,
        link: `${env.baseUrl}${meetingPath(c.line.id)}`,
        settingsLink,
      });
      out.push({ memberId: person._id, email, subject, html });
    }
  }
  return out;
}

/** Pure half of the class reminders' pushes (N-N2): one per person per class, to whoever passes `pushRecipient`. */
export function planClassReminderPushes(
  reads: ReadonlyArray<{ person: PersonRow; events: readonly MinistryEventView[] }>,
  daysOf: ReadonlyMap<string, ClassReminderDays>,
): PlannedPush[] {
  const out: PlannedPush[] = [];
  for (const { person, events } of reads) {
    if (!pushRecipient(person) || typeof person._id !== "string") continue;
    for (const c of classesToRemind(events, person._id, daysOf)) {
      out.push(
        classReminderPush({
          memberId: person._id,
          name: "",
          line: c.line,
          notes: c.notes,
          days: c.days,
          partnerNames: c.partnerNames,
          link: "",
          settingsLink: "",
        }),
      );
    }
  }
  return out;
}

/**
 * Today's class reminders: the people, each one's own read of the reminded days, the plan.
 * `stillTime` is asked before every round of reads: when it says no, the reads stop and only the
 * people already read are planned (the rest is logged, `ministry_class_reminder_cut`).
 */
async function planTodaysClassReminders(
  todayCdmx: string,
  env: { baseUrl: string; allow: string[] },
  stillTime: () => boolean,
): Promise<{ emails: PlannedEmail[]; pushes: PlannedPush[]; cut?: boolean }> {
  const dates = classReminderDates(todayCdmx);
  if (dates.length === 0) return { emails: [], pushes: [] };
  const daysOf = new Map(dates.map((d) => [d.date, d.days]));
  const sorted = dates.map((d) => d.date).sort();
  const rows = await operationalClient.fetch<PersonRow[] | null>(JOVENES_PEOPLE_QUERY);
  // Only people who could be written to or pushed are read at all (`pushRecipient` is the wider test:
  // `assignedAddress` asks it too, plus an address and the email switch).
  // Whoever an email reaches is read first: the reads stop at the deadline, and an email reminder must
  // never lose its slot to a push-only one.
  const people = (rows ?? [])
    .filter((p) => p && typeof p._id === "string" && pushRecipient(p))
    .map((p) => ({ p, mail: assignedAddress(p, "jovenes", env.allow) !== null }))
    .sort((a, b) => Number(b.mail) - Number(a.mail))
    .map(({ p }) => p);
  const reads: Array<{ person: PersonRow; events: MinistryEventView[] }> = [];
  let cut = false;
  for (let i = 0; i < people.length; i += CLASS_READ_CONCURRENCY) {
    if (!stillTime()) {
      cut = true;
      console.error(JSON.stringify({ event: "ministry_class_reminder_cut", unread: people.length - i }));
      break;
    }
    const batch = people.slice(i, i + CLASS_READ_CONCURRENCY);
    const events = await Promise.all(
      batch.map((p) =>
        readMinistryEvents(accessFromDoc(p), { me: p._id, ministry: "jovenes", from: sorted[0], to: sorted[sorted.length - 1], mode: "member" }),
      ),
    );
    batch.forEach((person, j) => reads.push({ person, events: events[j] }));
  }
  const emails = planClassReminderEmails(reads, daysOf, env);
  // A push is a convenience on top of the email: a fault planning it never costs the emails.
  let pushes: PlannedPush[] = [];
  try {
    pushes = planClassReminderPushes(reads, daysOf);
  } catch (err) {
    console.error(JSON.stringify({ event: "jovenes_push_plan_failed", step: "classes" }), err);
  }
  return { emails, pushes, cut };
}

/** One person's reminder about one meeting: what of theirs lacks something, and what lacks a person. */
export type MeetingReminder = {
  memberId: string;
  /** Their parts that still lack something. `partners`: the other members on it; `partnerNames`: typed names. */
  fill: Array<{ part: PartId; gaps: PartGap[]; partners: string[]; partnerNames: string[] }>;
  /** The parts with nobody, for who coordinates the meeting. */
  assign: PartId[];
};

type Meeting = Pick<MinistryEventView, "audience" | "published" | "kind" | "seats" | "program">;

/**
 * Who a meeting reminds, and of what — pure. Nobody when the meeting is not announced (the read
 * never returns such a meeting; said again here because this is the audience). In the order the
 * meeting runs its parts.
 */
export function meetingReminders(e: Meeting): MeetingReminder[] {
  if (!e.published || e.audience?.kind !== "ministry") return [];
  const out = new Map<string, MeetingReminder>();
  const of = (memberId: string): MeetingReminder => {
    const known = out.get(memberId);
    if (known) return known;
    const fresh: MeetingReminder = { memberId, fill: [], assign: [] };
    out.set(memberId, fresh);
    return fresh;
  };
  const unassigned: PartId[] = [];

  for (const spec of MEETING_PARTS) {
    // The writer stores at most one line per part; the first is the one every reader takes.
    const line = e.program.find((l) => l.part === spec.id) ?? null;
    const seats = spec.id === "platica" ? e.seats.filter((s) => s.role === PLATICA_SEAT) : [];
    const members = [
      ...new Set(
        (spec.id === "platica" ? seats.map((s) => s.memberId) : [line?.memberId ?? null, line?.second?.memberId ?? null]).filter(
          (m): m is string => !!m,
        ),
      ),
    ];
    // A guest typed by name shares too, but has no account: named beside the others, never written to.
    const typed = seats.filter((s) => !s.memberId && s.name).map((s) => s.name as string);
    if (members.length === 0) {
      // Plática's people are seats, which the encargado does not write: not theirs to assign.
      if (spec.id !== "platica" && hasFixedProgram(e)) unassigned.push(spec.id);
      continue;
    }
    const gaps = partGaps({ id: spec.id, note: line?.note ?? null, music: spec.music ? (line?.music ?? null) : null });
    if (gaps.length === 0) continue;
    for (const memberId of members) {
      of(memberId).fill.push({ part: spec.id, gaps, partners: members.filter((m) => m !== memberId), partnerNames: typed });
    }
  }

  if (unassigned.length > 0) {
    for (const seat of e.seats) {
      if (seat.role === COORDINATOR_SEAT && seat.memberId) of(seat.memberId).assign = [...unassigned];
    }
  }
  return [...out.values()];
}

/** Every member id a set of reminders names: who is written to and who their email mentions. */
function idsOf(reminders: readonly MeetingReminder[]): string[] {
  return [...new Set(reminders.flatMap((r) => [r.memberId, ...r.fill.flatMap((f) => f.partners)]))];
}

/**
 * Pure half: the emails the day's meetings become, given the people read (the answer of
 * `NOTICE_PEOPLE_QUERY` for the ids the reminders name).
 */
export function planReminderEmails(
  meetings: ReadonlyArray<{ meeting: MinistryEventView; days: ReminderDays }>,
  people: readonly PersonRow[],
  env: { baseUrl: string; allow: string[] },
): PlannedEmail[] {
  const byId = new Map(people.filter((p) => p && typeof p._id === "string").map((p) => [p._id, p]));
  const settingsLink = `${env.baseUrl}/me/ajustes`;
  const out: PlannedEmail[] = [];
  for (const { meeting, days } of meetings) {
    const link = `${env.baseUrl}${meetingPath(meeting._id)}`;
    for (const r of meetingReminders(meeting)) {
      const person = byId.get(r.memberId);
      const email = assignedAddress(person, "jovenes", env.allow);
      if (!person || !email) continue;
      const { subject, html } = buildPartReminderEmail({
        name: nameOf(person) ?? "",
        meeting: {
          id: meeting._id,
          date: meeting.date,
          time: meeting.time,
          arrival: meeting.arrival,
          place: meeting.place,
          title: meeting.title,
          kind: meeting.kind,
        },
        days,
        fill: r.fill.map((f) => ({
          part: f.part,
          gaps: f.gaps,
          partnerNames: [...f.partners.map((id) => nameOf(byId.get(id))).filter((n): n is string => n !== null), ...f.partnerNames],
        })),
        assign: r.assign,
        link,
        settingsLink,
      });
      out.push({ memberId: r.memberId, email, subject, html });
    }
  }
  return out;
}

/** Pure half of the meeting reminders' pushes (N-N2): the same reminders, to whoever passes `pushRecipient`. */
export function planReminderPushes(
  meetings: ReadonlyArray<{ meeting: MinistryEventView; days: ReminderDays }>,
  people: readonly PersonRow[],
): PlannedPush[] {
  const byId = new Map(people.filter((p) => p && typeof p._id === "string").map((p) => [p._id, p]));
  const out: PlannedPush[] = [];
  for (const { meeting, days } of meetings) {
    for (const r of meetingReminders(meeting)) {
      if (!pushRecipient(byId.get(r.memberId))) continue;
      out.push(
        meetingReminderPush({
          memberId: r.memberId,
          name: "",
          meeting: {
            id: meeting._id,
            date: meeting.date,
            time: meeting.time,
            arrival: meeting.arrival,
            place: meeting.place,
            title: meeting.title,
            kind: meeting.kind,
          },
          days,
          fill: r.fill.map((f) => ({ part: f.part, gaps: f.gaps, partnerNames: [] })),
          assign: r.assign,
          link: "",
          settingsLink: "",
        }),
      );
    }
  }
  return out;
}

export interface MeetingReminderReport {
  ran: boolean;
  meetings?: number;
  planned?: number;
  emailed?: number;
  failed?: number;
  /** Of `planned`, the reminders before a group's class (the addendum of 2026-11-25). */
  classes?: number;
  /** Planned but never started: the step ran out of the route's time. */
  skipped?: number;
  elapsedMs?: number;
  error?: string;
  /** The classes were not (all) read: `failed` = the read threw, `cut` = no time left. The cron's alarm reads it. */
  classesError?: "failed" | "cut";
}

/**
 * The route's one call, every day. Never throws: the daily cron's sweep and alarms must run
 * whatever happens here. `spentMs`: what the route already spent before this step, so the last
 * wave it starts ends by `REMINDER_STEP_DEADLINE_MS` of the route.
 */
export async function sendMinistryEventReminders(
  now: Date = new Date(),
  opts: { spentMs?: number; pushes?: PlannedPush[] } = {},
): Promise<MeetingReminderReport> {
  const started = Date.now();
  const spent = Math.max(0, opts.spentMs ?? 0);
  try {
    const dates = reminderDates(now.toLocaleDateString("sv", { timeZone: TIMEZONE }));
    const daysOf = new Map(dates.map((d) => [d.date, d.days]));
    const rows = await readAnnouncedMeetings("jovenes", dates.map((d) => d.date));
    const meetings = rows.flatMap((meeting) => {
      const days = daysOf.get(meeting.date);
      return days ? [{ meeting, days }] : [];
    });
    const ids = idsOf(meetings.flatMap((m) => meetingReminders(m.meeting)));
    const people = ids.length ? await operationalClient.fetch<PersonRow[] | null>(NOTICE_PEOPLE_QUERY, { ids }) : [];
    const env = { baseUrl: appBaseUrl(), allow: getAllowlist() };
    const meetingEmails = planReminderEmails(meetings, people ?? [], env);
    // Planned now, sent by the cron's push step after every email (never logged: they carry member ids).
    // In a try of its own: a fault planning a push never costs the day's reminder emails.
    try {
      opts.pushes?.push(...planReminderPushes(meetings, people ?? []));
    } catch (err) {
      console.error(JSON.stringify({ event: "jovenes_push_plan_failed", step: "meetings" }), err);
    }
    // Preview mail goes to one address (docs/SECRETS.md), like every other app email.
    const redirectTo = process.env.EMAIL_REDIRECT_TO?.trim();
    // One more send timeout must still fit before the deadline, or nothing new starts.
    const stillTime = () => spent + (Date.now() - started) + SEND_TIMEOUT_MS <= REMINDER_STEP_DEADLINE_MS;
    const planned: PlannedEmail[] = [];
    const results: PromiseSettledResult<{ ok: boolean; error?: string }>[] = [];
    // In waves as wide as the transport's pool, so no send starts its timeout queued behind
    // another; and no wave starts once one more timeout would outlast the route.
    const sendAll = async (emails: readonly PlannedEmail[]) => {
      planned.push(...emails);
      for (let i = 0; i < emails.length; i += SEND_CONCURRENCY) {
        if (!stillTime()) break;
        const wave = emails.slice(i, i + SEND_CONCURRENCY).map((p) =>
          sendEmail({
            to: redirectTo || p.email,
            subject: redirectTo ? `[→ ${p.email}] ${p.subject}` : p.subject,
            html: p.html,
          }),
        );
        results.push(...(await Promise.allSettled(wave)));
      }
    };
    // Meetings first, read and SENT before any class is read: they were the step's whole job before
    // classes joined it, so slow class reads can never cost them (results stay aligned with
    // `planned` because nothing of a later group is sent while an earlier one has unsent emails).
    await sendAll(meetingEmails);
    // The classes in a try of their own: a failed read there never costs a meeting's reminders.
    let classEmails: PlannedEmail[] = [];
    let classesError: MeetingReminderReport["classesError"];
    const todayCdmx = now.toLocaleDateString("sv", { timeZone: TIMEZONE });
    if (results.length === meetingEmails.length && stillTime()) {
      try {
        const classes = await planTodaysClassReminders(todayCdmx, env, stillTime);
        classEmails = classes.emails;
        opts.pushes?.push(...classes.pushes);
        if (classes.cut && (await anyClassDue(todayCdmx))) classesError = "cut";
      } catch (err) {
        console.error(JSON.stringify({ event: "ministry_class_reminder_failed" }), err);
        classesError = "failed";
      }
      await sendAll(classEmails);
    } else {
      console.error(JSON.stringify({ event: "ministry_class_reminder_cut", unread: "all" }));
      if (await anyClassDue(todayCdmx)) classesError = "cut";
    }
    let emailed = 0;
    results.forEach((r, i) => {
      if (r.status === "fulfilled" && r.value.ok) emailed++;
      else {
        const reason = r.status === "fulfilled" ? r.value.error : String(r.reason);
        console.error(JSON.stringify({ event: "ministry_reminder_send_failed", member: planned[i].memberId, reason }));
      }
    });
    const skipped = planned.length - results.length;
    if (skipped > 0) console.error(JSON.stringify({ event: "ministry_reminder_skipped", skipped }));
    const report: MeetingReminderReport = {
      ran: true,
      meetings: meetings.length,
      planned: planned.length,
      classes: classEmails.length,
      emailed,
      failed: results.length - emailed,
      skipped,
      ...(classesError ? { classesError } : {}),
      elapsedMs: Date.now() - started,
    };
    console.log(JSON.stringify({ event: "ministry_reminder_run", dates: dates.map((d) => d.date), ...report }));
    return report;
  } catch (err) {
    console.error(JSON.stringify({ event: "ministry_reminder_failed" }), err);
    return { ran: true, error: "ministry_reminder_failed", elapsedMs: Date.now() - started };
  }
}
