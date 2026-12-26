// The ONE address of a service (2026-12-26, «Cada app en su lugar»): the path its push already
// carries (`push.ts`), so one address opens the web and the apps. Copied from a card, opened in a
// new tab from the calendar, or tapped in a notification, it is the same string.
//
//   Alabanza   /?service=<role document id>      the web sends it on to the calendar, that service open
//   Oasis Kids /kids?d=<YYYY-MM-DD>              a Sunday is named by its day; a build that does not read
//                                                `d` opens Kids, as it always did
//   Jóvenes    /jovenes/reunion/<token>          the meeting's own page (`meetingPath`)
//
// A link gives nobody anything: every one of those pages reads with the reader's own access, and a
// service that is not published answers the same as one that does not exist.
//
// NEUTRAL (ADR-0028): the pages, the pushes and the cards all read it.
import type { ActiveDay } from "../components/CalendarView";
import { meetingPath } from "./jovenesPartView";
import { serviceDayKey } from "./serviceReadSelect";

/** A worship service's address, by its role document's id. */
export function servicePath(roleId: string): string {
  return `/?service=${encodeURIComponent(roleId)}`;
}

/** One Oasis Kids Sunday's address. */
export function kidsSundayPath(day: string): string {
  return `/kids?d=${day}`;
}

/** The web's calendar with a day open, and one of its services when `id` names it. */
export function calendarDayPath(day: string, id?: string | null): string {
  return `/schedule?d=${day}${id ? `&s=${encodeURIComponent(id)}` : ""}`;
}

/** The address of whatever the calendar shows on a day. A past meeting whose page no longer opens
 *  (`partLinks: false`) and a service with no id fall back to the day itself. */
export function entryPath(e: Pick<ActiveDay, "date" | "serviceId" | "roleId" | "kids" | "jovenes">): string {
  const day = serviceDayKey(e.date) ?? "";
  if (e.kids) return kidsSundayPath(day);
  if (e.jovenes) return e.jovenes.partLinks === false ? calendarDayPath(day) : meetingPath(e.jovenes.id);
  const id = e.serviceId || e.roleId;
  return id ? servicePath(id) : calendarDayPath(day);
}

/** `?service=` / `&s=` as a published document's id, or null: never a draft or a version, never two values. */
export function parseServiceParam(raw: unknown): string | null {
  if (typeof raw !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(raw)) return null;
  return /^(drafts|versions)\./.test(raw) ? null : raw;
}

/** A press meant for this page: the primary button with no key that asks for a new tab or window. */
export function isPlainPress(e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}
