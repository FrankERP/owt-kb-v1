// What the member's availability calendar draws under a day, shared by the web page
// (`app/(client)/me/disponibilidad/page.tsx`) and the native app's read (`myAvailabilityDoor.ts`), so the
// dots cannot drift between the two (spec 2026-12-08-native-my-availability A5).
//
// Server side only (the reader it calls is): the meeting read goes through the ONE ministry-event reader, in member mode (ADR-0081): the
// reader's own groups and the whole-ministry meetings, never another group's. Nothing here caches
// (`ministryEventCoverage.test.ts`).

import type { getMemberAccess } from "@/app/utils/memberAccess";
import { MinistryEventReadUnavailable, readMinistryEvents } from "@/app/utils/ministryEventReads";
import { serviceDayKey } from "@/app/utils/serviceReadSelect";
import type { Tone } from "@/app/utils/agenda";

/**
 * The days this reader has a Jóvenes meeting in the window: what `/jovenes/calendario` would list
 * for them, as dates only. No read token is «no dots», never a broken calendar: the page's job is
 * the member's own days. Any other failure propagates.
 */
export async function jovenesMeetingDays(
  access: Awaited<ReturnType<typeof getMemberAccess>>,
  me: string,
  from: string,
  to: string,
): Promise<string[]> {
  try {
    const events = await readMinistryEvents(access, { me, ministry: "jovenes", from, to, mode: "member" });
    return events.map((e) => e.date);
  } catch (e) {
    if (!(e instanceof MinistryEventReadUnavailable)) throw e;
    return [];
  }
}

/**
 * Service rows (`SERVICE_DATES_QUERY`) and meeting days → each day's tones, in the agenda's vocabulary.
 * Only well-formed calendar days count. One Jóvenes tone per day however many meetings it holds (the dot
 * says «there is something of Jóvenes that day»), last in the row as in the agenda, but never past the third
 * place: `DayDots` draws three, and a Saturday with a service and two specials would otherwise name the
 * meeting in the day's label while drawing no dot for it.
 */
export function serviceDayTones(
  serviceRows: unknown,
  meetingDays: readonly string[],
): Record<string, Tone[]> {
  const services: Record<string, Tone[]> = {};
  for (const row of Array.isArray(serviceRows) ? (serviceRows as Array<{ date?: unknown; tone: Tone } | null>) : []) {
    const day = serviceDayKey(row?.date);
    if (!day || !row) continue;
    (services[day] ??= []).push(row.tone);
  }
  for (const date of new Set(meetingDays)) {
    const day = serviceDayKey(date);
    if (!day) continue;
    const tones = (services[day] ??= []);
    tones.splice(Math.min(tones.length, 2), 0, "jovenes");
  }
  return services;
}
