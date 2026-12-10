// The native app's «Jóvenes» read (ADR-0091 J1; spec `docs/superpowers/specs/2026-12-10-native-jovenes-design.md`
// D1): everything after `GET /api/app/v1/jovenes`'s guard. ONE read through the one reader (ADR-0081) in MEMBER
// mode for everyone — Inicio's and the Calendario's rule — over Inicio's window (21 days back, a year ahead), or,
// with `?month=` (N-C1), the Calendario tab's three-month window of any month. No draft, no other group's meeting, ever. Nothing is cached: this module
// imports the reader, so it may not (`ministryEventCoverage.test.ts`).

import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import type { AppSession } from "@/app/appAuth/requireAppSession";
import { addDaysIso } from "./jovenesEventView";
import { HOME_LOOKBACK_DAYS, JOVENES_HORIZON_DAYS } from "./jovenesHomeModel";
import { isMinistryManager, plansInMinistry } from "./ministryAccess";
import { MinistryEventReadUnavailable, readMinistryEvents, type MinistryEventView } from "./ministryEventReads";
import { readSaturdaySets } from "./jovenesWorshipSet";
import { rolloutAllows } from "./rollout";
import { buildJovenesBody } from "./appJovenesBody";

/** The rollout holds on the server, before any read (the pages' `notFound()`, D1 step 1). */
export function jovenesRolloutClosed(session: Pick<AppSession, "access">): Response | null {
  return rolloutAllows("jovenesEvents", session.access) ? null : jsonNoStore({ error: "not_found" }, 404);
}

export async function getJovenes(
  session: Pick<AppSession, "sanityId" | "access">,
  /** N-C1: the Calendario's window (`?month=`); absent, Inicio's. The body's `home` then describes that window only. */
  window: { from: string; to: string } | null = null,
): Promise<Response> {
  const closed = jovenesRolloutClosed(session);
  if (closed) return closed;

  const today = new Date().toLocaleDateString("sv", { timeZone: "America/Mexico_City" });
  let events: MinistryEventView[];
  try {
    events = await readMinistryEvents(session.access, {
      me: session.sanityId,
      ministry: "jovenes",
      from: window?.from ?? addDaysIso(today, -HOME_LOOKBACK_DAYS),
      to: window?.to ?? addDaysIso(today, JOVENES_HORIZON_DAYS),
      mode: "member",
    });
  } catch (err) {
    // No read token (the dotted ids would read as «no meetings»), or a Sanity failure: never an empty list.
    console.error("[app/v1/jovenes] read failed", err instanceof MinistryEventReadUnavailable ? "no_read_token" : err instanceof Error ? err.name : "unknown");
    return appUnavailableResponse();
  }
  // Alabanza's songs on the Saturday meetings (ADR-0089); a failed read answers no songs, never an error.
  const sets = await readSaturdaySets(events.filter((e) => e.kind === "saturday").map((e) => e.date));
  const body = buildJovenesBody(events, sets, {
    today,
    isManager: isMinistryManager(session.access, "jovenes"),
    plans: plansInMinistry(session.access, "jovenes"),
  });
  return jsonNoStore(body);
}
