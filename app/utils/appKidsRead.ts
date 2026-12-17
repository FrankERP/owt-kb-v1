// The native app's Oasis Kids READS (ADR-0091 K; spec `docs/superpowers/specs/2026-12-10-native-kids-design.md` D1,
// D2, D3): everything after the guards of `GET /api/app/v1/kids` (every Kids member), `GET …/kids/planner` and
// `POST …/kids/generate` (Kids managers). Nothing here writes, and nothing here imports a `*Commit`.
//
// - D1 is `/kids`'s own query (`kidsMemberSundays.ts`), «Te toca» decided on the server; no id crosses.
// - D2's month rows come from `readKidsMonthSchedules` (ADR-0022's one draft-reading module); its history is the
//   planner page's FAIRNESS CLOCK clause (`published == true`, before the month); people cross as `app-kids` tokens
//   with their days but never their notes; pair ids cross (ordinary ids the web and the MCP already hand out).
// - D3 is `proposeKidsMonth` as is; its warnings name people by token (`null` for an id off the Kids roster, A8).

import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import type { AppSession } from "@/app/appAuth/requireAppSession";
import { memberTokenKey, memberTokens, type MemberTokens } from "@/app/mcp/monthProposals/memberTokens";
import { operationalClient } from "@/sanity/lib/operationalClient";
import { serverClient } from "@/sanity/lib/serverClient";
import { memberFields, priv } from "@/app/utils/memberPrivateGroq";
import { HISTORY_MONTHS } from "@/app/components/kids/kidsPlannerLabels";
import { KIDS_MEMBER_SUNDAYS_QUERY, KIDS_MEMBER_WINDOW_QUERY } from "./kidsMemberSundays";
import { proposeKidsMonth, readKidsSeed, sundaysOfMonth, type KidsMonthProposal } from "./kidsMonthPlan";
import { KIDS_MONTH_RE, PUBLISHED_PERSPECTIVE, readKidsMonthSchedules, type KidsMonthSchedule } from "./kidsScheduleReads";
import { KIDS_SEATS, KIDS_SEAT_LABELS, type KidsRoom, type KidsSeat } from "./kidsTypes";
import { isMinistryManager } from "./ministryAccess";
import { serviceDayKey } from "./serviceReadSelect";
import { withoutDeletedAccounts } from "./accountDeleted";

const TZ = "America/Mexico_City";
export const KIDS_TOKEN_ROOT = "app-kids";
/** The MCP's bounds for «Otra opción»'s fingerprints (the phone sends its last 50, A17). */
export const MAX_EXCLUDE = 50;
export const MAX_FINGERPRINT = 4000;

type Session = Pick<AppSession, "sanityId" | "access">;

// ── Reads (injectable for tests) ─────────────────────────────────────────────

interface SeatPairRow {
  _id?: string;
  name?: string | null;
  memberIds?: string[] | null;
}
export type MemberSundayRow = { date?: string; published?: boolean } & Partial<Record<KidsSeat, SeatPairRow | null>>;

export interface KidsPairRow {
  id: string;
  name?: string | null;
  room?: string | null;
  active: boolean;
  memberIds: string[];
}
export interface KidsPersonRow {
  _id: string;
  member_name?: string | null;
  alias?: string | null;
  accountDeletedAt?: string | null;
  unavailableDates?: unknown;
}
export interface HistoryRow {
  date: string;
  ensenanza?: string | null;
  chiquitos?: string | null;
  medianos?: string | null;
  grandes?: string | null;
}
export interface PlannerRows {
  pairs: KidsPairRow[];
  people: KidsPersonRow[];
  history: HistoryRow[];
}

export interface KidsReadDeps {
  today: () => string;
  tokenKey: () => Uint8Array | null;
  memberSundays: (today: string) => Promise<MemberSundayRow[]>;
  /** The Calendario's window (N-C1): every published Sunday from `from` through `to`. */
  memberWindow: (from: string, to: string) => Promise<MemberSundayRow[]>;
  month: (month: string) => Promise<KidsMonthSchedule[]>;
  plannerRows: (historyFrom: string, from: string) => Promise<PlannerRows>;
  propose: (month: string, seed: number, exclude: ReadonlySet<string>) => Promise<KidsMonthProposal>;
  /** Every published Kids member id: the token roster. Throws on a failed read. */
  kidsMemberIds: () => Promise<string[]>;
}

/**
 * The planner page's pairs, people and history in one round trip. The history clause is the page's FAIRNESS CLOCK
 * (`published == true`, strictly before the month; ADR-0022): a draft is a proposal, never a fact, and counting one
 * would penalise every pair named in it. `draftGatingCoverage.test.ts` pins this file with the page and the generator.
 */
export const KIDS_PLANNER_QUERY = `{
  "pairs": *[_type == "kidsPair"] | order(name asc) {
    "id": _id, name, room,
    "active": coalesce(active, true),
    "memberIds": coalesce(members[]._ref, [])
  },
  "history": *[_type == "kidsSchedule" && published == true && date >= $historyFrom && date < $from] | order(date asc) {
    date,
    "ensenanza": ensenanza._ref,
    "chiquitos": chiquitos._ref,
    "medianos": medianos._ref,
    "grandes": grandes._ref
  },
  "people": *[_type == "teamMembers" && "kids" in ${priv("ministries")}] | order(${priv("member_name")} asc) {
    _id, ${memberFields(["member_name", "alias", "accountDeletedAt"])},
    "unavailableDates": coalesce(${priv("unavailableDates")}, [])
  }
}`;

const KIDS_MEMBER_IDS_QUERY = `*[_type == "teamMembers" && "kids" in ${priv("ministries")}]._id`;

export async function readKidsMemberIds(): Promise<string[]> {
  const ids = await serverClient.fetch<unknown>(KIDS_MEMBER_IDS_QUERY, {}, PUBLISHED_PERSPECTIVE);
  if (!Array.isArray(ids)) throw new Error("kids member ids read failed");
  return ids.filter((id): id is string => typeof id === "string");
}

export function defaultKidsReadDeps(): KidsReadDeps {
  return {
    today: () => new Date().toLocaleDateString("sv", { timeZone: TZ }),
    tokenKey: () => {
      const loaded = memberTokenKey(process.env);
      return loaded.ok ? loaded.key : null;
    },
    // Member-facing: the published-perspective client, as `/kids`.
    memberSundays: (today) => operationalClient.fetch<MemberSundayRow[]>(KIDS_MEMBER_SUNDAYS_QUERY, { today }),
    memberWindow: (from, to) => operationalClient.fetch<MemberSundayRow[]>(KIDS_MEMBER_WINDOW_QUERY, { from, to }),
    month: (month) => readKidsMonthSchedules(month),
    plannerRows: (historyFrom, from) =>
      serverClient.fetch<PlannerRows>(KIDS_PLANNER_QUERY, { historyFrom, from }, PUBLISHED_PERSPECTIVE),
    propose: (month, seed, exclude) => proposeKidsMonth(month, seed, exclude),
    kidsMemberIds: readKidsMemberIds,
  };
}

// ── Wire shapes ──────────────────────────────────────────────────────────────

export interface WireMemberSeat {
  seat: KidsSeat;
  label: string;
  pair: string | null;
  mine: boolean;
}
export interface WireMemberSunday {
  date: string;
  mine: string[];
  seats: WireMemberSeat[];
}
export interface KidsMemberBody {
  today: string;
  canPlan: boolean;
  sundays: WireMemberSunday[];
}

export type WireSeats = Partial<Record<KidsSeat, string>>;
export interface WirePair {
  id: string;
  name: string;
  room: KidsRoom | null;
  active: boolean;
  /** The pair's rank in `localeCompare` order of ids: the web's tie-break, so the phone never re-implements a collation. */
  order: number;
  /** One slot per stored member reference: a token, or `null` for someone no longer in Kids (shown «—»). */
  members: (string | null)[];
}
export interface WirePerson {
  token: string;
  name: string;
  away: string[];
}
export interface KidsPlannerBody {
  month: string;
  today: string;
  sundays: string[];
  saved: { date: string; published: boolean; seats: WireSeats }[];
  history: { date: string; seats: WireSeats }[];
  pairs: WirePair[];
  people: WirePerson[];
}
export interface KidsProposalBody {
  proposal: { date: string; seats: WireSeats }[];
  warnings: { date: string; seat: KidsSeat; pairId: string; member: string | null }[];
  unfillable: { date: string; seat: KidsSeat }[];
  seed: number;
  fingerprint: string | null;
  exhausted: boolean;
}

const ROOMS: readonly string[] = ["chiquitos", "medianos", "grandes"];
const isRoom = (v: unknown): v is KidsRoom => typeof v === "string" && ROOMS.includes(v);
const isSeat = (v: unknown): v is KidsSeat => typeof v === "string" && (KIDS_SEATS as string[]).includes(v);

/** A Kids volunteer's name as the web shows it: alias, else the full name. */
export const personName = (p: Pick<KidsPersonRow, "alias" | "member_name">): string =>
  (typeof p.alias === "string" && p.alias.trim()) || (typeof p.member_name === "string" ? p.member_name.trim() : "") || "—";

function seatsOf(row: Partial<Record<KidsSeat, string | null | undefined>>): WireSeats {
  const seats: WireSeats = {};
  for (const seat of KIDS_SEATS) {
    const pairId = row[seat];
    if (typeof pairId === "string" && pairId) seats[seat] = pairId;
  }
  return seats;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const days = (v: unknown): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((d): d is string => typeof d === "string" && DAY.test(d)))].sort() : [];

/** The month `HISTORY_MONTHS` before `month`'s first day, by the page's noon-UTC arithmetic. */
export function historyFrom(month: string): string {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 - HISTORY_MONTHS, 1, 12))
    .toISOString()
    .slice(0, 10);
}

// ── D1: the member read ──────────────────────────────────────────────────────

export function memberBody(rows: readonly MemberSundayRow[], me: string, today: string, canPlan: boolean): KidsMemberBody {
  const sundays: WireMemberSunday[] = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const day = serviceDayKey(row?.date);
    if (!day) continue;
    const seats = KIDS_SEATS.map((seat): WireMemberSeat => {
      const pair = row[seat];
      const mine = Array.isArray(pair?.memberIds) && pair.memberIds.includes(me);
      const name = typeof pair?.name === "string" && pair.name.trim() ? pair.name.trim() : null;
      return { seat, label: KIDS_SEAT_LABELS[seat], pair: name, mine };
    });
    sundays.push({ date: day, mine: seats.filter((s) => s.mine).map((s) => s.label), seats });
  }
  return { today, canPlan, sundays };
}

export async function getKids(
  session: Session,
  deps: KidsReadDeps = defaultKidsReadDeps(),
  /** N-C1: the Calendario's window instead of the next 8 Sundays. */
  window: { from: string; to: string } | null = null,
): Promise<Response> {
  const today = deps.today();
  let rows: MemberSundayRow[];
  try {
    rows = await (window ? deps.memberWindow(window.from, window.to) : deps.memberSundays(today));
  } catch {
    console.error("[app/v1/kids] member read failed");
    return appUnavailableResponse();
  }
  return jsonNoStore(memberBody(rows, session.sanityId, today, isMinistryManager(session.access, "kids")));
}

// ── D2: the planner read ─────────────────────────────────────────────────────

export function plannerBody(input: {
  month: string;
  today: string;
  saved: readonly KidsMonthSchedule[];
  rows: PlannerRows;
  tokens: MemberTokens;
  roster: ReadonlySet<string>;
}): KidsPlannerBody {
  const { month, today, saved, rows, tokens, roster } = input;
  const sundays = sundaysOfMonth(month);
  const pairRows = Array.isArray(rows.pairs) ? rows.pairs.filter((p) => typeof p?.id === "string" && p.id) : [];
  const ranked = pairRows.map((p) => p.id).sort((a, b) => a.localeCompare(b));
  const pairs: WirePair[] = pairRows.map((p) => ({
    id: p.id,
    name: typeof p.name === "string" ? p.name : "",
    room: isRoom(p.room) ? p.room : null,
    active: p.active !== false,
    order: ranked.indexOf(p.id),
    members: (Array.isArray(p.memberIds) ? p.memberIds : []).map((id) =>
      typeof id === "string" && roster.has(id) ? tokens.tokenOf(id) : null,
    ),
  }));
  // AD1 D4: a deleted account's «Exmiembro» placeholder keeps its ministries; the people the phone picks
  // from leave it out (the token roster keeps it, so a pair still holding it shows its slot).
  const people: WirePerson[] = withoutDeletedAccounts(Array.isArray(rows.people) ? rows.people : [])
    .filter((p) => typeof p?._id === "string" && roster.has(p._id))
    .map((p) => ({ token: tokens.tokenOf(p._id), name: personName(p), away: days(p.unavailableDates) }));
  const from = `${month}-01`;
  const history = (Array.isArray(rows.history) ? rows.history : [])
    .filter((h) => typeof h?.date === "string" && DAY.test(h.date) && h.date < from)
    .map((h) => ({ date: h.date, seats: seatsOf(h) }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const wanted = new Set(sundays);
  // The web plans `sundaysOfMonth` only; a saved row of another day of the month (none is written by any writer
  // since the doors check the day) is not on the board.
  const byDate = new Map<string, KidsMonthSchedule>();
  for (const row of saved) if (wanted.has(row.date)) byDate.set(row.date, row);
  return {
    month,
    today,
    sundays,
    saved: [...byDate.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((row) => ({ date: row.date, published: row.published === true, seats: seatsOf(row.seats) })),
    history,
    pairs,
    people,
  };
}

export async function getKidsPlanner(session: Session, url: URL, deps: KidsReadDeps = defaultKidsReadDeps()): Promise<Response> {
  void session;
  const month = url.searchParams.get("month") ?? "";
  if (!KIDS_MONTH_RE.test(month)) return jsonNoStore({ ok: false, error: "invalid_month" }, 400);
  const key = deps.tokenKey();
  if (!key) return appUnavailableResponse();
  let saved: KidsMonthSchedule[];
  let rows: PlannerRows;
  try {
    [saved, rows] = await Promise.all([deps.month(month), deps.plannerRows(historyFrom(month), `${month}-01`)]);
  } catch {
    console.error("[app/v1/kids/planner] read failed");
    return appUnavailableResponse();
  }
  if (!rows || typeof rows !== "object") return appUnavailableResponse();
  const roster = new Set((Array.isArray(rows.people) ? rows.people : []).map((p) => p?._id).filter((id): id is string => typeof id === "string"));
  const tokens = memberTokens(key, KIDS_TOKEN_ROOT, roster);
  return jsonNoStore(plannerBody({ month, today: deps.today(), saved: saved ?? [], rows, tokens, roster }));
}

// ── D3: the proposal ─────────────────────────────────────────────────────────

export function proposalBody(plan: KidsMonthProposal, tokens: MemberTokens, roster: ReadonlySet<string>): KidsProposalBody {
  return {
    proposal: plan.proposal.map((s) => ({ date: s.date, seats: seatsOf(s.seats) })),
    warnings: plan.warnings
      .filter((w) => isSeat(w.seat))
      .map((w) => ({
        date: w.date,
        seat: w.seat,
        pairId: w.pairId,
        // Never a token minted for an id off the Kids roster (A8): the phone marks the pair's «—» slot instead.
        member: roster.has(w.memberId) ? tokens.tokenOf(w.memberId) : null,
      })),
    unfillable: plan.diagnostics.filter((d) => isSeat(d.seat)).map((d) => ({ date: d.date, seat: d.seat })),
    seed: plan.seed,
    fingerprint: plan.fingerprint,
    exhausted: plan.exhausted,
  };
}

/** The body `{ month, seed, exclude }`, read like the web route with the MCP's bounds; null when malformed. */
export function parseGenerate(raw: unknown): { month: string; seed: number; exclude: Set<string> } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  if (typeof body.month !== "string" || !KIDS_MONTH_RE.test(body.month)) return null;
  // An omitted seed is the fairest month; an explicit `null` is refused (`readKidsSeed`: the wire form of a NaN cursor).
  const seed = readKidsSeed(body.seed);
  if (seed === null) return null;
  const exclude = body.exclude ?? [];
  if (!Array.isArray(exclude) || exclude.length > MAX_EXCLUDE) return null;
  if (!exclude.every((f) => typeof f === "string" && f.length <= MAX_FINGERPRINT)) return null;
  return { month: body.month, seed, exclude: new Set(exclude as string[]) };
}

export async function generateKids(session: Session, request: Request, deps: KidsReadDeps = defaultKidsReadDeps()): Promise<Response> {
  void session;
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    raw = null;
  }
  const parsed = parseGenerate(raw);
  if (!parsed) return jsonNoStore({ ok: false, error: "invalid_body" }, 400);
  const key = deps.tokenKey();
  if (!key) return appUnavailableResponse();
  let plan: KidsMonthProposal;
  let ids: string[];
  try {
    [plan, ids] = await Promise.all([deps.propose(parsed.month, parsed.seed, parsed.exclude), deps.kidsMemberIds()]);
  } catch {
    console.error("[app/v1/kids/generate] read failed");
    return appUnavailableResponse();
  }
  const roster = new Set(ids);
  return jsonNoStore(proposalBody(plan, memberTokens(key, KIDS_TOKEN_ROOT, roster), roster));
}
