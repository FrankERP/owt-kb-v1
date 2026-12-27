import "server-only";

import { operationalClient } from "@/sanity/lib/operationalClient";
import { canonicalOrigin } from "@/app/mcp/oauth/origin";
import { buildICS, type ICSEvent } from "./ics";
import { buildFeedEvents, calendarFeedQuery, type FeedData, type FeedScope } from "./calendarFeed";
import {
  KIDS_FEED_QUERY,
  feedCalendarName,
  feedMinistries,
  jovenesFeedEvents,
  kidsFeedEvents,
  type FeedAccess,
  type KidsFeedRow,
} from "./calendarFeedMinistries";
import { readMinistryEvents } from "./ministryEventReads";

/**
 * THE calendar file of one person: the subscription and both downloads answer what this builds, so the
 * same service never differs by which button exported it (spec 2026-12-26 M3).
 *
 * Reads only the ministries `feedMinistries` gives the person, at once, and THROWS when any read fails.
 * The callers answer 503 on purpose: a calendar app keeps its last copy on an error, while a 200 without
 * a ministry would delete that ministry's events from the phone and bring them back hours later.
 *
 * Jóvenes goes through its ONE reader, always in `member` mode, whoever asks: published meetings of the
 * whole ministry or of the person's own groups, decided in GROQ (ADR-0081). A leader's or an admin's
 * drafts live in the planner and never leave the app.
 *
 * One person's result. The subscription is the only place it is cached, at the edge, under that
 * person's own signed URL (ADR-0057); nothing else may cache it.
 */
export async function readFeedEvents(
  access: FeedAccess,
  memberId: string,
  scope: FeedScope,
  window: { from: string; to: string },
): Promise<ICSEvent[]> {
  const ministries = feedMinistries(access);
  const origin = canonicalOrigin() ?? "";
  const today = new Date().toLocaleDateString("sv", { timeZone: "America/Mexico_City" });
  const params = { from: window.from, to: window.to, id: memberId };
  const [worship, kids, jovenes] = await Promise.all([
    ministries.includes("worship") ? operationalClient.fetch<FeedData>(calendarFeedQuery(scope), params) : null,
    ministries.includes("kids") ? operationalClient.fetch<KidsFeedRow[]>(KIDS_FEED_QUERY, params) : null,
    ministries.includes("jovenes")
      ? readMinistryEvents(access, { me: memberId, ministry: "jovenes", from: window.from, to: window.to, mode: "member" })
      : null,
  ]);
  return [
    ...buildFeedEvents(worship, origin),
    ...kidsFeedEvents(kids, scope, origin),
    ...jovenesFeedEvents(jovenes ?? [], scope, origin, today),
  ].sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? "").localeCompare(b.time ?? ""));
}

/** `readFeedEvents` as the `.ics` text, named for the person's ministries. */
export async function readFeedICS(
  access: FeedAccess,
  memberId: string,
  scope: FeedScope,
  window: { from: string; to: string },
  uidDomain: string,
): Promise<string> {
  const events = await readFeedEvents(access, memberId, scope, window);
  return buildICS(events, feedCalendarName(scope, feedMinistries(access)), { uidDomain, refreshMinutes: 180 });
}
