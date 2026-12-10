// The native app's «Planear Jóvenes» READS (ADR-0091 J2a; spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-planner-design.md` D1, D3, D3b): everything after the guards of
// `GET /api/app/v1/jovenes/planner`, `GET …/meetings/[token]` and `GET …/meetings/[token]/program`. Each makes ONE
// meetings read through the one reader (ADR-0081) in the mode of the web page it mirrors. Nothing is cached: this
// module imports the reader, so it may not (`ministryEventCoverage.test.ts`). It imports no writer.
//
// The days a pastor marked (ADR-0090 + the J2a addendum): this file and the planner page are the only ones that ask
// (`jovenesAwayCoverage.test.ts`, with J2b's `appJovenesClassesRead.ts`). This planner read asks ONLY for a Jóvenes
// admin (D1): its screens have no use for a leader's days, and the ADR rejects exposure without use. The classes read
// follows `awayVisibleTo` as the web page does (ADR-0090 J2b addendum, Frank 2026-12-10). D3 and D3b read the people bare.

import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import type { AppSession } from "@/app/appAuth/requireAppSession";
import { memberTokenKey, memberTokens } from "@/app/mcp/monthProposals/memberTokens";
import { operationalClient } from "@/sanity/lib/operationalClient";
import { buildJovenesBody } from "./appJovenesBody";
import { jovenesRolloutClosed } from "./appJovenesDoor";
import { JOVENES_TOKEN_ROOT, buildPlannerBody, buildProgramBody, opensProgram } from "./appJovenesPlannerBody";
import { readJovenesPeople, type JovenesPerson } from "./jovenesPeople";
import { meetingToken } from "./jovenesPartView";
import { monthRange, parseMonth } from "./jovenesPlannerModel";
import { readSaturdaySets } from "./jovenesWorshipSet";
import { isMinistryManager, ledGroupsIn, plansInMinistry } from "./ministryAccess";
import { MinistryEventReadUnavailable, readMinistryEvents, type MinistryEventView } from "./ministryEventReads";

const TZ = "America/Mexico_City";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The writer's «No puedes editar el programa de este evento.», copied so this module imports no writer (D3). */
export const PROGRAM_FORBIDDEN_WORDS = "No puedes editar el programa de este evento.";

type Session = Pick<AppSession, "sanityId" | "access">;

export type PlannerReadDeps = {
  today: () => string;
  events: (session: Session, from: string, to: string, mode: "editor" | "member") => Promise<MinistryEventView[]>;
  people: (session: Session, opts: { withAway: boolean; today: string }) => Promise<JovenesPerson[]>;
  memberIds: () => Promise<string[]>;
  sets: (dates: string[]) => ReturnType<typeof readSaturdaySets>;
  tokenKey: () => Uint8Array | null;
};

export function defaultPlannerReadDeps(): PlannerReadDeps {
  return {
    today: () => new Date().toLocaleDateString("sv", { timeZone: TZ }),
    events: (session, from, to, mode) => readMinistryEvents(session.access, { me: session.sanityId, ministry: "jovenes", from, to, mode }),
    // ADR-0090: `awayFor` is the access the guard read, and only for an admin (D1).
    people: (session, { withAway, today }) => (withAway ? readJovenesPeople({ awayFor: session.access, today }) : readJovenesPeople()),
    memberIds: readTeamMemberIds,
    sets: readSaturdaySets,
    tokenKey: () => {
      const loaded = memberTokenKey(process.env);
      return loaded.ok ? loaded.key : null;
    },
  };
}

/** Every published member id. Throws on a failed read (the token set must never be silently short). */
export async function readTeamMemberIds(): Promise<string[]> {
  const ids: unknown = await operationalClient.fetch(`*[_type == "teamMembers"]._id`);
  if (!Array.isArray(ids)) throw new Error("member ids shape");
  return ids.filter((id): id is string => typeof id === "string" && id !== "");
}

/** The mode of the web page a read mirrors: editor for a planner, member otherwise (D3, D3b). */
export const pageMode = (session: Session): "editor" | "member" => (plansInMinistry(session.access, "jovenes") ? "editor" : "member");

function readFailed(where: string, err: unknown): Response {
  // No read token (the dotted ids would read as «no meetings»), or a Sanity failure: never an empty answer.
  console.error(`[app/v1/jovenes/${where}] read failed`, err instanceof MinistryEventReadUnavailable ? "no_read_token" : err instanceof Error ? err.name : "unknown");
  return appUnavailableResponse();
}

const gone = () => jsonNoStore({ ok: false, error: "gone" }, 404);

// ── D1: the planner's month ──────────────────────────────────────────────────────────────────────────

export async function getPlanner(session: Session, url: URL, deps: PlannerReadDeps = defaultPlannerReadDeps()): Promise<Response> {
  const closed = jovenesRolloutClosed(session);
  if (closed) return closed;
  const key = deps.tokenKey();
  if (!key) return appUnavailableResponse();

  const today = deps.today();
  const month = parseMonth(url.searchParams.get("month"), today.slice(0, 7));
  const { from, to } = monthRange(month);
  const isManager = isMinistryManager(session.access, "jovenes");
  let events: MinistryEventView[];
  let people: JovenesPerson[];
  try {
    [events, people] = await Promise.all([
      deps.events(session, from, to, "editor"),
      deps.people(session, { withAway: isManager, today }),
    ]);
  } catch (err) {
    return readFailed("planner", err);
  }
  const tokens = memberTokens(key, JOVENES_TOKEN_ROOT, []);
  const body = buildPlannerBody(events, people, {
    month,
    today,
    viewer: { me: session.sanityId, isManager, led: ledGroupsIn(session.access, "jovenes") },
    tokenOf: tokens.tokenOf,
  });
  return jsonNoStore(body);
}

// ── D3b and D3: one meeting by token, in the page's mode ─────────────────────────────────────────────

/** The meeting with this token on this exact date as this reader reads it, `null` when none, or a response. */
async function oneMeeting(
  session: Session,
  token: string,
  date: string | null,
  deps: PlannerReadDeps,
  where: string,
): Promise<{ ok: true; event: MinistryEventView | null } | { ok: false; response: Response }> {
  if (!UUID.test(token) || !date || !ISO_DAY.test(date)) return { ok: true, event: null };
  try {
    const events = await deps.events(session, date, date, pageMode(session));
    return { ok: true, event: events.find((e) => meetingToken(e._id) === token) ?? null };
  } catch (err) {
    return { ok: false, response: readFailed(where, err) };
  }
}

/** D3b: J1's own body shape holding one meeting, drafts included for a planner (the web meeting page's mode). */
export async function getMeeting(session: Session, token: string, url: URL, deps: PlannerReadDeps = defaultPlannerReadDeps()): Promise<Response> {
  const closed = jovenesRolloutClosed(session);
  if (closed) return closed;
  const found = await oneMeeting(session, token, url.searchParams.get("date"), deps, "meeting");
  if (!found.ok) return found.response;
  if (!found.event) return gone();
  const e = found.event;
  // Alabanza's songs on a Saturday meeting (ADR-0089); a failed read answers no songs, never an error.
  const sets = await deps.sets(e.kind === "saturday" ? [e.date] : []);
  const body = buildJovenesBody([e], sets, {
    today: deps.today(),
    isManager: isMinistryManager(session.access, "jovenes"),
    plans: plansInMinistry(session.access, "jovenes"),
  });
  return jsonNoStore(body);
}

/** D3: the program editor's fresh read. People bare (never a day): the planner overlays its own by token. */
export async function getProgram(session: Session, token: string, url: URL, deps: PlannerReadDeps = defaultPlannerReadDeps()): Promise<Response> {
  const closed = jovenesRolloutClosed(session);
  if (closed) return closed;
  const key = deps.tokenKey();
  if (!key) return appUnavailableResponse();
  const found = await oneMeeting(session, token, url.searchParams.get("date"), deps, "program");
  if (!found.ok) return found.response;
  if (!found.event) return gone();
  const e = found.event;
  if (!opensProgram(e, isMinistryManager(session.access, "jovenes"))) {
    return jsonNoStore({ ok: false, error: "not_allowed", message: PROGRAM_FORBIDDEN_WORDS }, 403);
  }
  let people: JovenesPerson[];
  try {
    people = await deps.people(session, { withAway: false, today: deps.today() });
  } catch (err) {
    return readFailed("program", err);
  }
  return jsonNoStore(buildProgramBody(e, people, memberTokens(key, JOVENES_TOKEN_ROOT, []).tokenOf));
}
