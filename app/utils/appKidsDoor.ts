// The native app's Oasis Kids WRITES (ADR-0091 K; spec `docs/superpowers/specs/2026-12-10-native-kids-design.md` D4,
// D5, A3, A7, A9, A13): everything after the guards of `PUT /api/app/v1/kids/sundays/[date]`, `POST …/kids/pairs`,
// `PATCH …/kids/pairs/[pairId]` and `POST …/kids/people/[token]/availability`.
//
// The phone is the third client of the four Kids writers in `kidsCommit.ts` (after `/api/kids/*` and the MCP Kids
// tools). No writer changes. What this door adds, all BEFORE a writer is called:
// - a fresh access read (the Kids writers re-read nothing; M-D1's door does the same): inactive → 401, no longer a
//   Kids manager → 403;
// - D4a: the day must be a Sunday, and the Sunday must still be what the phone saw (`seen`), else 409 `changed` with
//   the fresh state — the web has no such check; the milliseconds between this read and the writer's commit are
//   named under the spec's «NOT protected»;
// - person tokens (`app-kids`) reversed over the fresh Kids roster; no member id ever leaves in an answer;
// - D4d: CHANGES by day applied to a fresh read (M-D1's D4 shape), with one re-apply on a lost race.
// Nobody is notified by any of these writes (the Kids writers send nothing).

import { appForbiddenResponse, appUnavailableResponse, jsonNoStore, inactiveAppResponse } from "@/app/appAuth/responses";
import type { AppSession } from "@/app/appAuth/requireAppSession";
import { memberTokens } from "@/app/mcp/monthProposals/memberTokens";
import { ACCOUNT_DELETED_CODE, ACCOUNT_DELETED_REFUSAL } from "@/app/utils/accountDeleted";
import { KIDS_TOKEN_ROOT, defaultKidsReadDeps, readKidsMemberIds } from "./appKidsRead";
import type { CommitOutcome } from "./commitOutcome";
import {
  KIDS_ERROR,
  KIDS_MEMBER_AVAILABILITY_QUERY,
  createKidsPair,
  patchKidsPair,
  saveKidsSunday,
  setKidsAvailability,
  type KidsMemberAvailability,
} from "./kidsCommit";
import { isKidsSunday, isRealKidsDate } from "./kidsMonthPlan";
import { PUBLISHED_PERSPECTIVE, readKidsSunday, type KidsMonthSchedule } from "./kidsScheduleReads";
import { KIDS_SEATS, type KidsRoom, type KidsSeat } from "./kidsTypes";
import { fetchMemberAccessFresh, type MemberAccess } from "./memberAccess";
import { isMinistryManager } from "./ministryAccess";
import { serverClient } from "@/sanity/lib/serverClient";

type Session = Pick<AppSession, "sanityId" | "access">;

/** The most day changes one absences save may carry (M-D1's bound). */
export const MAX_CHANGES = 800;

/**
 * The writers' refusals in the phone's words (A13). Keyed by `KIDS_ERROR`, so `tsc` flags a new refusal here and in
 * the MCP's `WRITER_COPY`; the two differ on purpose: that one speaks to a model and names tools.
 */
export const KIDS_WORDS: Record<(typeof KIDS_ERROR)[keyof typeof KIDS_ERROR], string> = {
  [KIDS_ERROR.invalidDate]: "La fecha no es válida.",
  [KIDS_ERROR.seatsNotObject]: "Los lugares del domingo no vinieron bien.",
  [KIDS_ERROR.publishedNotBoolean]: "No se pudo leer si el domingo está publicado.",
  [KIDS_ERROR.unknownSeat]: "Ese lugar no existe.",
  [KIDS_ERROR.invalidPairId]: "Una pareja no vino bien.",
  [KIDS_ERROR.pairTwoSeats]: "Una pareja no puede tener dos lugares el mismo domingo.",
  [KIDS_ERROR.unknownPair]: "Una de esas parejas ya no existe. Vuelve a cargar el mes.",
  [KIDS_ERROR.pairRetired]: "Una de esas parejas está retirada. Reactívala en Parejas o elige otra.",
  [KIDS_ERROR.wrongRoom]: "Una sala solo la cubre una pareja de esa sala (Enseñanza la puede cubrir cualquiera).",
  [KIDS_ERROR.nameRequired]: "La pareja necesita un nombre.",
  [KIDS_ERROR.invalidRoom]: "Elige la sala de la pareja.",
  [KIDS_ERROR.twoMemberIds]: "Una pareja son exactamente dos personas.",
  [KIDS_ERROR.sameMember]: "Una pareja necesita dos personas distintas.",
  [KIDS_ERROR.notKidsMembers]: "Las dos personas deben ser de Oasis Kids.",
  [KIDS_ERROR.notAPair]: "Esa pareja ya no existe.",
  [KIDS_ERROR.activeNotBoolean]: "No se pudo leer si la pareja está activa.",
  [KIDS_ERROR.nothingToUpdate]: "No hay cambios que guardar.",
  [KIDS_ERROR.notKidsMember]: "Esa persona ya no es de Oasis Kids.",
  [KIDS_ERROR.revRequired]: "Falta la versión de los días de esa persona.",
  [KIDS_ERROR.datesNotArray]: "Los días no vinieron bien.",
  [KIDS_ERROR.staleRevision]: "Los días de esa persona cambiaron mientras tanto. Intenta de nuevo.",
  // The phone sends no `seen` (this door checks it itself), so these two never reach it; listed for tsc.
  [KIDS_ERROR.seenNotObject]: "Los lugares del domingo no vinieron bien.",
  [KIDS_ERROR.sundayChanged]: "Ese domingo cambió mientras tanto. Vuelve a cargar el mes.",
  [KIDS_ERROR.sundayUnreadable]: "No se pudo revisar el domingo. Intenta de nuevo.",
};

export const NOT_SUNDAY_WORDS = "Kids solo se planea en domingo.";
export const DUPLICATE_WORDS = "Este domingo tiene dos registros; hay que arreglarlo en Studio.";
export const CHANGED_WORDS = "Este domingo cambió mientras lo editabas. Revisa y guarda otra vez.";
export const BAD_MEMBER_WORDS = "Elige dos personas distintas de Oasis Kids.";
export const BUSY_WORDS = "Alguien más está guardando estos días. Intenta de nuevo.";

// ── Deps (injectable for tests) ──────────────────────────────────────────────

export interface KidsDoorDeps {
  freshAccess: (memberId: string) => Promise<MemberAccess>;
  tokenKey: () => Uint8Array | null;
  kidsMemberIds: () => Promise<string[]>;
  readSunday: (date: string) => Promise<KidsMonthSchedule[]>;
  save: typeof saveKidsSunday;
  create: typeof createKidsPair;
  patch: typeof patchKidsPair;
  readAvailability: (memberId: string) => Promise<KidsMemberAvailability | null>;
  setAvailability: typeof setKidsAvailability;
}

export function defaultKidsDoorDeps(): KidsDoorDeps {
  return {
    freshAccess: (id) => fetchMemberAccessFresh(id),
    tokenKey: defaultKidsReadDeps().tokenKey,
    kidsMemberIds: readKidsMemberIds,
    readSunday: (date) => readKidsSunday(date),
    save: saveKidsSunday,
    create: createKidsPair,
    patch: patchKidsPair,
    readAvailability: (id) =>
      serverClient.fetch<KidsMemberAvailability | null>(KIDS_MEMBER_AVAILABILITY_QUERY, { id }, PUBLISHED_PERSPECTIVE),
    setAvailability: setKidsAvailability,
  };
}

// ── Answers ──────────────────────────────────────────────────────────────────

const refusal = (status: number, error: string, message?: string, extra: Record<string, unknown> = {}) =>
  jsonNoStore({ ok: false, error, ...(message ? { message } : {}), ...extra }, status);
const invalidBody = () => refusal(400, "invalid_body");
/** A throw at or after a writer call: it may have landed (D5 «unknown», J2's shape, A7). */
const unknown = () => refusal(503, "unknown");
const gone = (message?: string) => refusal(404, "gone", message);

/** A writer's refusal in the phone's terms. A 409 is the caller's to read; anything unexpected is `unknown`. */
function refusedBy(outcome: { status: number; body: unknown }): Response {
  const raw = (outcome.body ?? {}) as { error?: unknown; code?: unknown };
  const error = typeof raw.error === "string" ? raw.error : "";
  // AD1 D4: a deleted account's placeholder: the writer wrote nothing and never will; its own words.
  if (raw.code === ACCOUNT_DELETED_CODE) return refusal(409, ACCOUNT_DELETED_CODE, ACCOUNT_DELETED_REFUSAL);
  const words = (KIDS_WORDS as Record<string, string>)[error];
  if (outcome.status === 404) return gone(words);
  if (outcome.status === 400) return refusal(400, "invalid", words ?? "No se pudo guardar.");
  return unknown();
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return null;
  }
  return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
}

const onlyKeys = (o: Record<string, unknown>, allowed: readonly string[]) => Object.keys(o).every((k) => allowed.includes(k));

/** A fresh access read before the body is parsed (the guard's snapshot is up to 30 s old). Null = go on. */
async function gate(session: Session, deps: KidsDoorDeps): Promise<Response | null> {
  let fresh: MemberAccess;
  try {
    fresh = await deps.freshAccess(session.sanityId);
  } catch {
    return appUnavailableResponse();
  }
  if (!fresh.active) return inactiveAppResponse(fresh);
  if (!isMinistryManager(fresh, "kids")) return appForbiddenResponse();
  return null;
}

/** Person tokens over the fresh Kids roster, or the response to send (no key, or a failed read: 503). */
async function roster(deps: KidsDoorDeps): Promise<{ idOf: (t: string) => string | null } | Response> {
  const key = deps.tokenKey();
  if (!key) return appUnavailableResponse();
  let ids: string[];
  try {
    ids = await deps.kidsMemberIds();
  } catch {
    console.error("[app/v1/kids] roster read failed");
    return appUnavailableResponse();
  }
  return memberTokens(key, KIDS_TOKEN_ROOT, ids);
}

// ── D4a: one Sunday ──────────────────────────────────────────────────────────

// A pair made before ADR-0095 has a bare random id; a new one `kidsPair.<uuid>` (I7).
const PAIR_ID = /^(?:kidsPair\.)?[A-Za-z0-9_-]{1,200}$/;
type Seats = Partial<Record<KidsSeat, string>>;

/** `{seat: pairId|null}` with known seats only; the empty values dropped. Null when malformed. */
export function parseSeats(raw: unknown): Seats | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Seats = {};
  for (const [seat, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!(KIDS_SEATS as string[]).includes(seat)) return null;
    if (value === null) continue;
    if (typeof value !== "string" || !PAIR_ID.test(value)) return null;
    out[seat as KidsSeat] = value;
  }
  return out;
}

export function sameSeats(a: Seats, b: Seats): boolean {
  return KIDS_SEATS.every((seat) => (a[seat] ?? null) === (b[seat] ?? null));
}

export interface SundayBody {
  seats: Seats;
  published?: boolean;
  seen: { seats: Seats; published: boolean } | null;
}

export function parseSundayBody(o: Record<string, unknown>): SundayBody | null {
  if (!onlyKeys(o, ["seats", "published", "seen"]) || !Object.hasOwn(o, "seen")) return null;
  const seats = parseSeats(o.seats);
  if (!seats) return null;
  if (o.published !== undefined && typeof o.published !== "boolean") return null;
  let seen: SundayBody["seen"] = null;
  if (o.seen !== null) {
    if (!o.seen || typeof o.seen !== "object" || Array.isArray(o.seen)) return null;
    const s = o.seen as Record<string, unknown>;
    if (!onlyKeys(s, ["seats", "published"]) || typeof s.published !== "boolean") return null;
    const seenSeats = parseSeats(s.seats);
    if (!seenSeats) return null;
    seen = { seats: seenSeats, published: s.published };
  }
  return { seats, ...(o.published !== undefined ? { published: o.published as boolean } : {}), seen };
}

export async function saveSunday(
  session: Session,
  date: string,
  request: Request,
  deps: KidsDoorDeps = defaultKidsDoorDeps(),
): Promise<Response> {
  const denied = await gate(session, deps);
  if (denied) return denied;
  if (!isKidsSunday(date)) return refusal(400, "not_sunday", NOT_SUNDAY_WORDS);
  const raw = await readJson(request);
  const body = raw ? parseSundayBody(raw) : null;
  if (!body) return invalidBody();

  let rows: KidsMonthSchedule[];
  try {
    rows = await deps.readSunday(date);
  } catch {
    console.error("[app/v1/kids/sundays] read failed");
    return appUnavailableResponse();
  }
  if (rows.length > 1) return refusal(409, "duplicate", DUPLICATE_WORDS);
  const current = rows[0] ? { seats: rows[0].seats, published: rows[0].published === true } : null;
  const unchanged =
    current === null
      ? body.seen === null
      : body.seen !== null && body.seen.published === current.published && sameSeats(body.seen.seats, current.seats);
  if (!unchanged) return refusal(409, "changed", CHANGED_WORDS, { current });

  let outcome: CommitOutcome<{ seats: Seats; published?: boolean }>;
  try {
    outcome = await deps.save({ date, seats: body.seats, ...(body.published !== undefined ? { published: body.published } : {}) });
  } catch {
    console.error("[app/v1/kids/sundays] write failed");
    return unknown();
  }
  if (!outcome.ok) return refusedBy(outcome);
  // Without `published` the writer leaves the flag as stored; a new Sunday is born a draft.
  const published = outcome.effects.published ?? current?.published ?? false;
  return jsonNoStore({ ok: true, saved: { seats: outcome.effects.seats, published } });
}

// ── D4b / D4c: pairs ─────────────────────────────────────────────────────────

const ROOMS: readonly string[] = ["chiquitos", "medianos", "grandes"];

/** Two different tokens of the fresh roster → their ids; null otherwise. */
function memberIdsOf(raw: unknown, idOf: (t: string) => string | null): string[] | null {
  if (!Array.isArray(raw) || raw.length !== 2 || !raw.every((t) => typeof t === "string")) return null;
  const ids = (raw as string[]).map(idOf);
  if (ids.some((id) => id === null) || ids[0] === ids[1]) return null;
  return ids as string[];
}

export async function createPair(session: Session, request: Request, deps: KidsDoorDeps = defaultKidsDoorDeps()): Promise<Response> {
  const denied = await gate(session, deps);
  if (denied) return denied;
  const o = await readJson(request);
  if (!o || !onlyKeys(o, ["name", "room", "members"])) return invalidBody();
  if (typeof o.name !== "string" || o.name.length > 120 || typeof o.room !== "string" || !ROOMS.includes(o.room)) {
    return invalidBody();
  }
  const people = await roster(deps);
  if (people instanceof Response) return people;
  const memberIds = memberIdsOf(o.members, people.idOf);
  if (!memberIds) return refusal(400, "bad_member", BAD_MEMBER_WORDS);

  let outcome: Awaited<ReturnType<typeof createKidsPair>>;
  try {
    outcome = await deps.create({ name: o.name, room: o.room as KidsRoom, memberIds });
  } catch {
    console.error("[app/v1/kids/pairs] create failed");
    return unknown();
  }
  if (!outcome.ok) return refusedBy(outcome);
  // The id only: the writer's document carries member references.
  return jsonNoStore({ ok: true, id: outcome.effects.id }, 201);
}

export async function editPair(
  session: Session,
  pairId: string,
  request: Request,
  deps: KidsDoorDeps = defaultKidsDoorDeps(),
): Promise<Response> {
  const denied = await gate(session, deps);
  if (denied) return denied;
  // A draft's `drafts.<id>` (or any dotted id) is never a pair the phone was shown: refuse before any read.
  if (!PAIR_ID.test(pairId)) return gone(KIDS_WORDS[KIDS_ERROR.notAPair]);
  const o = await readJson(request);
  if (!o || !onlyKeys(o, ["name", "room", "members", "active"]) || Object.keys(o).length === 0) return invalidBody();
  const patch: Record<string, unknown> = {};
  if (o.name !== undefined) {
    if (typeof o.name !== "string" || o.name.length > 120) return invalidBody();
    patch.name = o.name;
  }
  if (o.room !== undefined) {
    if (typeof o.room !== "string" || !ROOMS.includes(o.room)) return invalidBody();
    patch.room = o.room;
  }
  if (o.active !== undefined) {
    if (typeof o.active !== "boolean") return invalidBody();
    patch.active = o.active;
  }
  if (o.members !== undefined) {
    const people = await roster(deps);
    if (people instanceof Response) return people;
    const memberIds = memberIdsOf(o.members, people.idOf);
    if (!memberIds) return refusal(400, "bad_member", BAD_MEMBER_WORDS);
    patch.memberIds = memberIds;
  }

  let outcome: Awaited<ReturnType<typeof patchKidsPair>>;
  try {
    outcome = await deps.patch(pairId, patch);
  } catch {
    console.error("[app/v1/kids/pairs] edit failed");
    return unknown();
  }
  if (!outcome.ok) return refusedBy(outcome);
  return jsonNoStore({ ok: true });
}

// ── D4d: a volunteer's absences ──────────────────────────────────────────────

export interface AwayChange {
  date: string;
  away: boolean;
}

export function parseChanges(o: Record<string, unknown>): AwayChange[] | null {
  if (!onlyKeys(o, ["changes"]) || !Array.isArray(o.changes)) return null;
  if (o.changes.length === 0 || o.changes.length > MAX_CHANGES) return null;
  const out: AwayChange[] = [];
  for (const c of o.changes) {
    if (!c || typeof c !== "object" || Array.isArray(c)) return null;
    const r = c as Record<string, unknown>;
    if (!onlyKeys(r, ["date", "away"]) || typeof r.date !== "string" || !isRealKidsDate(r.date) || typeof r.away !== "boolean") {
      return null;
    }
    out.push({ date: r.date, away: r.away });
  }
  return out;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const storedDays = (v: unknown): Set<string> =>
  new Set(Array.isArray(v) ? v.filter((d): d is string => typeof d === "string" && DAY.test(d)) : []);

/** Well-formed stored notes only (A3): the writer reads `n.date` on every entry, so a malformed one must not reach it. */
export function cleanNotes(v: unknown): { date: string; note: string }[] {
  if (!Array.isArray(v)) return [];
  return v.filter(
    (n): n is { date: string; note: string } =>
      !!n && typeof n === "object" && typeof (n as { date?: unknown }).date === "string" && typeof (n as { note?: unknown }).note === "string",
  ).map((n) => ({ date: n.date, note: n.note }));
}

export function applyAway(stored: Set<string>, changes: readonly AwayChange[]): Set<string> {
  const next = new Set(stored);
  for (const c of changes) {
    if (c.away) next.add(c.date);
    else next.delete(c.date);
  }
  return next;
}

const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((d) => b.has(d));
const sorted = (s: Set<string>) => [...s].sort();

export async function saveAbsences(
  session: Session,
  token: string,
  request: Request,
  deps: KidsDoorDeps = defaultKidsDoorDeps(),
): Promise<Response> {
  const denied = await gate(session, deps);
  if (denied) return denied;
  const o = await readJson(request);
  const changes = o ? parseChanges(o) : null;
  if (!changes) return invalidBody();
  const people = await roster(deps);
  if (people instanceof Response) return people;
  const memberId = people.idOf(token);
  if (!memberId) return gone(KIDS_WORDS[KIDS_ERROR.notKidsMember]);

  let current: KidsMemberAvailability | null;
  try {
    current = await deps.readAvailability(memberId);
  } catch {
    console.error("[app/v1/kids/people] availability read failed");
    return appUnavailableResponse();
  }
  if (!current) return gone(KIDS_WORDS[KIDS_ERROR.notKidsMember]);

  for (let attempt = 0; attempt < 2; attempt++) {
    const before = storedDays(current.unavailableDates);
    const next = applyAway(before, changes);
    // A repeat of a save that landed finds nothing to change and writes nothing.
    if (sameSet(before, next)) return jsonNoStore({ ok: true, away: sorted(before) });
    if (typeof current._rev !== "string" || !current._rev) return appUnavailableResponse();
    const notes = cleanNotes(current.unavailabilityNotes).filter((n) => next.has(n.date));
    let outcome: Awaited<ReturnType<typeof setKidsAvailability>>;
    try {
      outcome = await deps.setAvailability(memberId, { _rev: current._rev, unavailableDates: sorted(next), unavailabilityNotes: notes });
    } catch {
      console.error("[app/v1/kids/people] availability write failed");
      return unknown();
    }
    if (outcome.ok) return jsonNoStore({ ok: true, away: sorted(storedDays(outcome.effects.unavailableDates)) });
    // A deleted account's 409 is no lost race: never re-applied (AD1 D4).
    if (outcome.status !== 409 || (outcome.body as { code?: unknown } | undefined)?.code === ACCOUNT_DELETED_CODE) return refusedBy(outcome);
    // Another writer (the volunteer's own `/me` or M-D1, or another manager) between the read and the commit:
    // nothing of ours landed. Re-apply on the state the 409 carries, once.
    const fresh = outcome.body as { _rev?: unknown; unavailableDates?: unknown; unavailabilityNotes?: unknown };
    current = {
      _id: memberId,
      _rev: typeof fresh._rev === "string" ? fresh._rev : undefined,
      unavailableDates: Array.isArray(fresh.unavailableDates) ? (fresh.unavailableDates as string[]) : [],
      unavailabilityNotes: cleanNotes(fresh.unavailabilityNotes),
    };
  }
  return refusal(409, "busy", BUSY_WORDS);
}
