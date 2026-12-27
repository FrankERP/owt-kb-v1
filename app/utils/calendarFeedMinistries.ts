// The member calendar feed's other two ministries, and the one rule for who gets which
// (docs/superpowers/specs/2026-12-26-calendar-feed-ministries-design.md, ADR-0057's addendum).
//
// NEUTRAL and pure, like `calendarFeed.ts` (worship's half): no client, no secret, no I/O. The reads
// live in `calendarFeedRead.ts`. This file decides what a Kids Sunday and a Jóvenes meeting SAY once
// they leave the app — a subscribed calendar is copied to Google's and Apple's servers, to lock
// screens and to calendars shared at home — so what is left out here is left out on purpose (M4).

import { MINISTRIES, type MinistryId } from "@/app/ministries";
import type { ICSEvent } from "./ics";
import type { MemberAccess } from "./memberAccess";
import type { MinistryEventView } from "./ministryEventReads";
import { mySeats } from "./agenda";
import type { FeedScope } from "./calendarFeed";
import { WEEKEND_SERVICE_TIME } from "./calendarFeed";
import { JOVENES_DAY_LABEL, jovenesDayEntry, kidsActiveDay, type KidsCalendarRow } from "./calendarMinistry";
import { audienceLabel, eventName, seatRoleLabel } from "./jovenesEventView";
import { joinNames, meetingPageOpens, meetingPath } from "./jovenesPartView";
import { isMinistryMember } from "./ministryAccess";
import { rolloutAllows } from "./rollout";
import { indexUniqueByKey } from "./serviceReadSelect";
import { isServiceTime } from "./serviceTime";
import { kidsSundayPath } from "./serviceLink";
import { KIDS_SEATS } from "./kidsTypes";

/** What an access snapshot must carry to decide a feed. */
export type FeedAccess = Pick<MemberAccess, "active" | "role" | "ministries" | "managesMinistries" | "ministryRoles">;

/**
 * THE answer to «which ministries does this person's calendar carry» (M1): the in-app Calendario's own
 * rule (`/schedule`), so a calendar outside the app never shows a ministry the app does not. Every door of
 * the feed asks it — the subscription, both downloads, the rotation and the panel — and an empty answer
 * is a refusal in each.
 *
 * Worship keeps the feed's first rule, membership and nothing else: a super-admin outside Alabanza
 * does not start receiving its services here. Managing Kids is not membership (ADR-0075).
 */
export function feedMinistries(access: FeedAccess): MinistryId[] {
  if (access.active !== true) return [];
  const out: MinistryId[] = [];
  if (access.ministries.includes("worship")) out.push("worship");
  if (isMinistryMember(access, "kids")) out.push("kids");
  if (rolloutAllows("jovenesEvents", access) && isMinistryMember(access, "jovenes")) out.push("jovenes");
  return out;
}

const CALENDAR_NAME: Record<MinistryId, string> = {
  worship: "Oasis Worship",
  kids: MINISTRIES.kids.name,
  jovenes: MINISTRIES.jovenes.name,
};

/** The calendar's name in the subscribing app: the ministry's own when it carries one (a worship-only
 *  member's never changed), the app's when it carries several. */
export function feedCalendarName(scope: FeedScope, ministries: readonly MinistryId[]): string {
  const name = ministries.length === 1 ? CALENDAR_NAME[ministries[0]] : "Oasis Backstage";
  return scope === "mine" ? `${name} · mis servicios` : name;
}

const INTRO: Record<MinistryId, string> = {
  worship: "los servicios de Alabanza con canciones, tonos y equipo",
  kids: "los domingos de Oasis Kids con sus parejas",
  jovenes: "las reuniones de Jóvenes con hora, lugar y equipo",
};

/** The panel's first sentence, naming only the reader's ministries. Worded here ONCE and sent to the
 *  native apps as `intro`, so the three never say different things of the same link (M7). */
export function feedIntro(ministries: readonly MinistryId[]): string {
  return `Suscríbete y en el calendario de tu teléfono aparecen ${joinNames(ministries.map((m) => INTRO[m]))}. Se actualiza solo; donde te toca servir lleva una ⭐.`;
}

// ── Oasis Kids ───────────────────────────────────────────────────────────────

/**
 * A member's Kids Sundays over the window. `published == true` (ADR-0022). A seat gives its pair's NAME
 * and whether the reader is in it, decided by member id here: no member ids and nothing else of the pair
 * reach the caller. `coalesce` because an empty seat dereferences to null and `$id in null` is null.
 */
const KIDS_SEAT = (seat: string) => `"${seat}": ${seat}->{ name, "mine": coalesce($id in members[]._ref, false) }`;
export const KIDS_FEED_QUERY = `*[_type == "kidsSchedule" && published == true && date >= $from && date <= $to] | order(date asc) {
    _id, date, ${KIDS_SEATS.map(KIDS_SEAT).join(", ")}
  }`;

export type KidsFeedRow = KidsCalendarRow & { _id?: string };

/**
 * One event per published Kids Sunday with somebody in it, at the hour the Calendario gives it
 * (`serviceClock`: it runs during the Sunday service). Two documents for one date answer none, as there.
 */
export function kidsFeedEvents(rows: readonly KidsFeedRow[] | null | undefined, scope: FeedScope, origin: string): ICSEvent[] {
  const days = indexUniqueByKey(Array.isArray(rows) ? [...rows] : [], (r) => kidsActiveDay(r)?.date ?? null);
  const events: ICSEvent[] = [];
  days.forEach((row, date) => {
    const seats = kidsActiveDay(row)?.kids?.seats ?? [];
    const filled = seats.filter((s) => s.pair);
    if (!row._id || filled.length === 0) return; // paints nothing: the worship half's rule
    const mine = seats.filter((s) => s.mine).map((s) => s.label);
    if (scope === "mine" && mine.length === 0) return;
    const url = origin ? `${origin}${kidsSundayPath(date)}` : undefined;
    events.push({
      uid: row._id,
      date,
      time: WEEKEND_SERVICE_TIME.sunday,
      title: mine.length ? `⭐ ${CALENDAR_NAME.kids} · ${mine.join(" · ")}` : CALENDAR_NAME.kids,
      description: [
        ...(mine.length ? [`Tu lugar: ${mine.join(" · ")}`, ""] : []),
        "Equipo",
        ...filled.map((s) => `${s.label}: ${s.pair}`),
        ...(url ? ["", `Abrir en la app: ${url}`] : []),
      ].join("\n"),
      url,
    });
  });
  return events;
}

// ── Jóvenes ──────────────────────────────────────────────────────────────────

/** The word for a program line of the reader's that is no fixed part. Its own label is free text and may
 *  name a youth («Testimonio de …»), and this lands in a title on a lock screen. */
const FREE_LINE_WORD = "Programa";
/** A seat filled with a typed name: free text about someone with no account here (it may be a minor). */
const TYPED_SEAT_WORD = "ver en la app";

/** The reader's places in a meeting, in the cards' order: seats, then parts, then any other line. The
 *  cards' own entry decides «mine», by member id (`jovenesDayEntry`, `mySeats`). */
function myPlaces(e: MinistryEventView): string[] {
  const entry = jovenesDayEntry(e);
  const program = entry.program.map((step) => (step.part ? step : { ...step, label: FREE_LINE_WORD }));
  return mySeats({ jovenes: { ...entry, program } }, "");
}

/** «Encargado: Anel, Luis», one line per role, in the seats' stored order. Members only, by name. */
function seatLines(e: MinistryEventView): string[] {
  const byRole = new Map<string, string[]>();
  for (const s of e.seats) {
    const who = s.memberId ? s.name?.trim() : s.name ? TYPED_SEAT_WORD : null;
    if (!who) continue;
    const role = seatRoleLabel(s.role);
    const list = byRole.get(role) ?? [];
    if (!list.includes(who)) list.push(who);
    byRole.set(role, list);
  }
  return [...byRole].map(([role, who]) => `${role}: ${who.join(", ")}`);
}

/**
 * One event per meeting. `events` came from `readMinistryEvents` in MEMBER mode with the reader's own
 * access, so every one is published and theirs to read (ADR-0081); nothing here decides access.
 *
 * What never leaves the app: the meeting's notes, what a responsable wrote (topic, game), «Jóvenes que
 * apoyan» (those are the youths), music, and the program's other lines. A class that was not held
 * (`sin_clase`) is no event: nobody meets.
 */
export function jovenesFeedEvents(events: readonly MinistryEventView[], scope: FeedScope, origin: string, today: string): ICSEvent[] {
  const out: ICSEvent[] = [];
  for (const e of events) {
    if (e.lesson?.track === "sin_clase") continue;
    const mine = myPlaces(e);
    if (scope === "mine" && mine.length === 0) continue;
    const team = seatLines(e);
    const path = meetingPageOpens(e.date, today) ? meetingPath(e._id) : "/jovenes";
    const url = origin ? `${origin}${path}` : undefined;
    const name = eventName(e);
    out.push({
      uid: e._id,
      date: e.date,
      time: isServiceTime(e.time) ? e.time : undefined,
      title: `${mine.length ? "⭐ " : ""}${[...(name ? [name] : []), ...mine, JOVENES_DAY_LABEL].join(" · ")}`,
      location: e.place ?? undefined,
      description: [
        ...(mine.length ? [`Tu lugar: ${mine.join(" · ")}`, ""] : []),
        `Para: ${audienceLabel(e.audience)}`,
        ...(e.arrival ? [`Llegada: ${e.arrival}`] : []),
        ...(team.length ? ["", "Equipo", ...team] : []),
        ...(url ? ["", `Programa y detalles: ${url}`] : []),
      ].join("\n"),
      url,
    });
  }
  return out;
}
