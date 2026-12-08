// The native app's «Mi disponibilidad» doors (M-D1, spec
// `docs/superpowers/specs/2026-12-08-native-my-availability-design.md`): `GET` and `POST
// /api/app/v1/me/availability`. Everything after each route's guard (`requireAppSession(request, { needs:
// "self" })`) lives here; the route schedules the post-commit trigger from the delta `saveMyAvailability`
// returns (A6).
//
// D1 — the phone is the SECOND client of the member's own-days writer (`memberAvailabilityCommit.ts`), the
//   one the web PATCH calls. Same validation, same `ifRevisionId` commit, same delta for the trigger.
// D2 — who: any active member, on their OWN document only (`session.sanityId`; no id is accepted from the
//   client). The POST re-reads access FRESH before the body is parsed, so a member disabled seconds ago
//   cannot write or fire the trigger.
// D4 — the body is CHANGES, not arrays: each change is a day's END STATE, applied to a fresh read's
//   normalized set (dates) and map (date → note). A repeat finds nothing to change and writes nothing, so
//   a lost answer can be repeated safely; a concurrent write of OTHER days is kept by construction; no
//   revision crosses the wire. One conflict between the read and the commit → re-apply on the conflict's
//   re-read, once; a second → 409 `busy`. A throw at or after the commit → 500 `unknown` (it may have
//   landed: the phone repeats the same body, D5).
//
// Nothing here logs a date, a note, a name or an id (D11).

import "server-only";

import { z } from "zod";

import type { AppSession } from "@/app/appAuth/requireAppSession";
import { appUnauthorizedResponse, appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { fetchMemberAccessFresh, type MemberAccess } from "@/app/utils/memberAccess";
import { isMinistryMember, levelIn } from "@/app/utils/ministryAccess";
import { rolloutAllows } from "@/app/utils/rollout";
import { readJsonBody } from "@/app/utils/appServiceMessagesDoor";
import { operationalClient } from "@/sanity/lib/operationalClient";
import { addDays, type Tone } from "@/app/utils/agenda";
import { SERVICE_DATES_QUERY, horizon } from "@/app/(client)/me/queries";
import { jovenesMeetingDays, serviceDayTones } from "@/app/utils/availabilityCalendar";
import {
  availabilityDelta,
  commitOwnAvailability,
  normalizeOwnAvailability,
  readOwnAvailability,
  type AvailabilityNote,
  type OwnAvailability,
} from "@/app/utils/memberAvailabilityCommit";

/** The most changes one save may carry (a year of days twice over). */
export const MAX_CHANGES = 800;
/** A reason's longest length, in UTF-16 units AFTER trimming (JavaScript's `length`). */
export const MAX_NOTE = 2000;
/** The busy refusal's sentence (D4). */
export const BUSY_COPY = "Alguien más está guardando tus días. Intenta de nuevo.";

export interface MyAvailabilityDoorDeps {
  read: (memberId: string) => Promise<OwnAvailability | null>;
  commit: typeof commitOwnAvailability;
  freshAccess: (memberId: string) => Promise<MemberAccess>;
  services: (today: string, limit: string) => Promise<unknown>;
  meetings: (access: MemberAccess, me: string, from: string, to: string) => Promise<string[]>;
  /** CDMX today and today + 365 (the web page's `horizon()`, A12). */
  horizon: () => { today: string; limit: string };
  now: () => number;
  log: (line: string) => void;
}

export function defaultMyAvailabilityDoorDeps(): MyAvailabilityDoorDeps {
  return {
    read: (id) => readOwnAvailability(id),
    commit: (input) => commitOwnAvailability(input),
    freshAccess: (id) => fetchMemberAccessFresh(id),
    // Protected role types go through the canonical operational client (`published != false`), as the page.
    services: (today, limit) => operationalClient.fetch(SERVICE_DATES_QUERY, { today, limit }),
    meetings: (access, me, from, to) => jovenesMeetingDays(access, me, from, to),
    horizon: () => horizon(),
    now: () => Date.now(),
    log: (line) => console.info(line),
  };
}

/** `today` plus N calendar days (the spec's `addCdmxDays`): `today` is already the CDMX date. */
export function addCdmxDays(today: string, n: number): string {
  return addDays(today, n);
}

// ── The model (D4) ───────────────────────────────────────────────────────────

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A set of marked days and their reasons: well-formed, deduplicated, a note only for a marked day. */
export interface DaysModel {
  dates: Set<string>;
  notes: Map<string, string>;
}

/** The fresh read, normalized: strings only (A11), then the web's validation, then a set and a map. */
export function modelOf(read: OwnAvailability): DaysModel {
  const raw = Array.isArray(read.unavailableDates) ? read.unavailableDates.filter((d): d is string => typeof d === "string") : [];
  const notes = Array.isArray(read.unavailabilityNotes) ? read.unavailabilityNotes : [];
  const normal = normalizeOwnAvailability(raw, notes);
  return {
    dates: new Set(normal.dates),
    notes: new Map(normal.notes.map((n) => [n.date, n.note])),
  };
}

/** The raw stored dates the trigger's delta starts from (strings only: a non-string is never a day). */
function rawDates(read: OwnAvailability): string[] {
  return Array.isArray(read.unavailableDates) ? read.unavailableDates.filter((d): d is string => typeof d === "string") : [];
}

export function sameModel(a: DaysModel, b: DaysModel): boolean {
  if (a.dates.size !== b.dates.size || a.notes.size !== b.notes.size) return false;
  for (const d of a.dates) if (!b.dates.has(d)) return false;
  for (const [d, n] of a.notes) if (b.notes.get(d) !== n) return false;
  return true;
}

export interface DayChange {
  date: string;
  marked: boolean;
  note?: string;
}

/** Each change is a day's end state (D4). A mark with `note` absent keeps a stored reason. */
export function applyChanges(model: DaysModel, changes: readonly DayChange[]): DaysModel {
  const dates = new Set(model.dates);
  const notes = new Map(model.notes);
  for (const c of changes) {
    if (!c.marked) {
      dates.delete(c.date);
      notes.delete(c.date);
      continue;
    }
    dates.add(c.date);
    if (c.note === undefined) continue;
    const t = c.note.trim();
    if (t) notes.set(c.date, t);
    else notes.delete(c.date);
  }
  return { dates, notes };
}

/** The arrays a write sets: the dates sorted ascending, the notes sorted by date, `_key = date`. */
export function writeArrays(model: DaysModel): { dates: string[]; notes: AvailabilityNote[] } {
  const dates = [...model.dates].sort();
  const notes = [...model.notes.keys()]
    .filter((d) => model.dates.has(d))
    .sort()
    .map((d) => ({ _key: d, date: d, note: model.notes.get(d)! }));
  return { dates, notes };
}

export function daysOf(model: DaysModel): Array<{ date: string; note: string | null }> {
  return [...model.dates].sort().map((date) => ({ date, note: model.notes.get(date) ?? null }));
}

// ── The body (D4) ────────────────────────────────────────────────────────────

/** A real calendar day (2026-02-30 is not). */
export function isRealDay(iso: string): boolean {
  if (!DAY.test(iso)) return false;
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

const CHANGE = z
  .object({ date: z.string().regex(DAY), marked: z.boolean(), note: z.string().optional() })
  .strict()
  .superRefine((c, ctx) => {
    if (c.note !== undefined && !c.marked) ctx.addIssue({ code: "custom", message: "note_without_mark" });
    if (c.marked && !isRealDay(c.date)) ctx.addIssue({ code: "custom", message: "not_a_day" });
    if (c.note !== undefined && c.note.trim().length > MAX_NOTE) ctx.addIssue({ code: "custom", message: "note_too_long" });
  });

export const SAVE_BODY = z
  .object({ changes: z.array(CHANGE).min(1).max(MAX_CHANGES) })
  .strict()
  .superRefine((b, ctx) => {
    const seen = new Set<string>();
    for (const c of b.changes) {
      if (seen.has(c.date)) {
        ctx.addIssue({ code: "custom", message: "duplicate_date" });
        return;
      }
      seen.add(c.date);
    }
  });

// ── Answers ──────────────────────────────────────────────────────────────────

const invalid = () => jsonNoStore({ error: "invalid_request" }, 400);
const busy = () => jsonNoStore({ ok: false, code: "busy", message: BUSY_COPY }, 409);
const unknown = () => jsonNoStore({ error: "unknown" }, 500);

const elapsed = (deps: MyAvailabilityDoorDeps, started: number) => Math.max(0, deps.now() - started);

function upcomingOf(days: ReadonlyArray<{ date: string }>, today: string): number {
  return days.filter((d) => d.date >= today).length;
}

// ── GET (D3) ─────────────────────────────────────────────────────────────────

export async function getMyAvailability(session: AppSession, deps: MyAvailabilityDoorDeps = defaultMyAvailabilityDoorDeps()): Promise<Response> {
  const started = deps.now();
  const done = (res: Response) => {
    deps.log(`[app-my-availability] door=get ms=${elapsed(deps, started)} status=${res.status}`);
    return res;
  };
  const me = session.sanityId;
  const access = session.access;
  const { today, limit } = deps.horizon();
  // The page's two conditions (E4): the rollout and Jóvenes membership. They decide dots and copy, never access.
  const inJovenes = rolloutAllows("jovenesEvents", access) && isMinistryMember(access, "jovenes");
  const [memberRead, servicesRead, meetingsRead] = await Promise.allSettled([
    deps.read(me),
    deps.services(today, limit),
    inJovenes ? deps.meetings(access, me, today, limit) : Promise.resolve([] as string[]),
  ]);
  if (memberRead.status === "rejected" || servicesRead.status === "rejected" || meetingsRead.status === "rejected") {
    console.error("[app-my-availability] read failed");
    return done(appUnavailableResponse());
  }
  const member = memberRead.value;
  if (!member) return done(appUnavailableResponse());
  const tones = serviceDayTones(servicesRead.value, meetingsRead.value);
  const services: Array<{ date: string; tones: Tone[] }> = Object.keys(tones)
    .sort()
    .map((date) => ({ date, tones: tones[date] }));
  const days = daysOf(modelOf(member));
  return done(
    jsonNoStore(
      {
        readAt: new Date(deps.now()).toISOString(),
        today,
        until: limit,
        days,
        services,
        rehearsal: isMinistryMember(access, "worship"),
        jovenesNotice: inJovenes && levelIn(access, "jovenes") !== null,
        upcoming: upcomingOf(days, today),
      },
      200,
    ),
  );
}

// ── POST (D4) ────────────────────────────────────────────────────────────────

export interface SaveOutcome {
  response: Response;
  /** The trigger's delta when a write landed (A6); `null` when nothing was written. */
  delta: { added: string[]; removed: string[] } | null;
}

export async function saveMyAvailability(
  session: AppSession,
  request: Request,
  deps: MyAvailabilityDoorDeps = defaultMyAvailabilityDoorDeps(),
): Promise<SaveOutcome> {
  const started = deps.now();
  const done = (response: Response, delta: SaveOutcome["delta"] = null): SaveOutcome => {
    deps.log(`[app-my-availability] door=post ms=${elapsed(deps, started)} status=${response.status}`);
    return { response, delta };
  };
  const me = session.sanityId;

  // D2: a fresh access read before the body is parsed (the guard's access is up to 30 s old).
  let fresh: MemberAccess;
  try {
    fresh = await deps.freshAccess(me);
  } catch {
    return done(appUnavailableResponse());
  }
  if (!fresh.active) return done(appUnauthorizedResponse("account_disabled"));

  const read = await readJsonBody(request);
  if ("response" in read) return done(invalid());
  const parsed = SAVE_BODY.safeParse(read.raw);
  if (!parsed.success) return done(invalid());

  const { today } = deps.horizon();
  const limit = addCdmxDays(today, 366);
  const droppedPast: string[] = [];
  const droppedOutside: string[] = [];
  const kept: DayChange[] = [];
  for (const c of parsed.data.changes) {
    if (c.date < today) droppedPast.push(c.date);
    else if (c.marked && c.date > limit) droppedOutside.push(c.date);
    else kept.push(c);
  }
  droppedPast.sort();
  droppedOutside.sort();

  const answer = (model: DaysModel) => {
    const days = daysOf(model);
    return jsonNoStore({ ok: true, days, upcoming: upcomingOf(days, today), droppedPast, droppedOutside }, 200);
  };

  let current: OwnAvailability | null;
  try {
    current = await deps.read(me);
  } catch {
    return done(appUnavailableResponse());
  }
  if (!current) return done(appUnavailableResponse());

  for (let attempt = 0; attempt < 2; attempt++) {
    const before = modelOf(current);
    const next = applyChanges(before, kept);
    // A repeat of a request that landed finds nothing to change: no write, no trigger.
    if (sameModel(before, next)) return done(answer(before));
    if (typeof current._rev !== "string" || !current._rev) return done(appUnavailableResponse());
    const { dates, notes } = writeArrays(next);
    let result: Awaited<ReturnType<MyAvailabilityDoorDeps["commit"]>>;
    try {
      result = await deps.commit({ memberId: me, rev: current._rev, dates, notes });
    } catch {
      // At or after the commit: it may have landed. The phone repeats the same body (idempotent).
      console.error("[app-my-availability] commit failed");
      return done(unknown());
    }
    if (result.ok) return done(answer(next), availabilityDelta(rawDates(current), dates));
    // Another writer between the read and the commit: nothing of ours landed. Re-apply on its state, once.
    if (!result.conflict) return done(appUnavailableResponse());
    current = result.conflict;
  }
  return done(busy());
}
