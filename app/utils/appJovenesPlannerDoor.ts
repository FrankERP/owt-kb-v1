// The native app's «Planear Jóvenes» WRITES (ADR-0091 J2a; spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-planner-design.md` D4, D5, A1–A12): everything after the guards of
// `POST /api/app/v1/jovenes/meetings`, `PATCH|DELETE …/meetings/[token]` and `PATCH …/meetings/[token]/program`.
//
// «The door builds the body» (D4): the phone sends the web's FORM with person tokens; this door turns the tokens back
// into member ids, runs the web's own problem check and the web's own body builder (`saturdayBody`,
// `groupEventBody`, `programBody` in `jovenesPlannerModel.ts`), and hands the result to the SAME writer the web's
// routes call (`ministryEventCommit.ts`), which decides everything again on fresh access under the stored revision.
// The answer never carries an id. The notices the writer returns go back to the ROUTE, which sends them in
// `after()` as the web's routes do (ADR-0089).

import { appUnavailableResponse, jsonNoStore, inactiveAppResponse } from "@/app/appAuth/responses";
import type { AppSession } from "@/app/appAuth/requireAppSession";
import { writeMessage } from "@/app/components/jovenes/eventWrite";
import { memberTokens } from "@/app/mcp/monthProposals/memberTokens";
import { jovenesRolloutClosed } from "./appJovenesDoor";
import { JOVENES_TOKEN_ROOT, isParseError, parseGroupForm, parseLines, parseSaturdayForm } from "./appJovenesPlannerBody";
import { defaultPlannerReadDeps, pageMode, type PlannerReadDeps } from "./appJovenesPlannerRead";
import type { CommitOutcome } from "./commitOutcome";
import { meetingToken } from "./jovenesPartView";
import { PROGRAM_MAX_LINES, groupEventBody, groupEventProblem, programBody, programSave, saturdayBody, saturdayProblem } from "./jovenesPlannerModel";
import { ledGroupsIn, isMinistryManager } from "./ministryAccess";
import {
  EVENT_ERROR,
  createMinistryEvent,
  deleteMinistryEvent,
  updateMinistryEvent,
  updateMinistryEventProgram,
  type EventEffects,
} from "./ministryEventCommit";
import type { MinistryEventView } from "./ministryEventReads";
import { FIXED_STEPS } from "./programOrder";

type Session = Pick<AppSession, "sanityId" | "access">;

/** What a route sends: the response, and the notices to hand to `after()` (captured before the response). */
export type DoorAnswer = { response: Response; effects: Pick<EventEffects, "notices" | "classNotices"> | null };

export type PlannerDoorDeps = PlannerReadDeps & {
  create: typeof createMinistryEvent;
  update: typeof updateMinistryEvent;
  remove: typeof deleteMinistryEvent;
  program: typeof updateMinistryEventProgram;
};

export function defaultPlannerDoorDeps(): PlannerDoorDeps {
  return {
    ...defaultPlannerReadDeps(),
    create: createMinistryEvent,
    update: updateMinistryEvent,
    remove: deleteMinistryEvent,
    program: updateMinistryEventProgram,
  };
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export const answer = (response: Response, effects: DoorAnswer["effects"] = null): DoorAnswer => ({ response, effects });
export const refusal = (status: number, error: string, message?: string) =>
  answer(jsonNoStore({ ok: false, error, ...(message ? { message } : {}) }, status));
export const invalidBody = () => refusal(400, "invalid_body", writeMessage(400, { error: "invalid_body" }));
export const invalidMember = () => refusal(400, "invalid_member", writeMessage(400, { error: "invalid_member" }));
export const stale = () => refusal(409, "stale");
/** A throw inside the writer: the write may or may not have landed (D5 «unknown»). */
export const unknown = () => refusal(503, "unknown");

export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return null;
  }
  return typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
}

export const exactKeys = (o: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));

/** Every person a stored meeting names (seats and both slots of each line). */
export function storedPeople(e: MinistryEventView): string[] {
  const ids = [...e.seats.map((s) => s.memberId), ...e.program.flatMap((l) => [l.memberId, l.second?.memberId ?? null, ...(l.others ?? []).map((o) => o.memberId)])];
  return ids.filter((id): id is string => !!id);
}

/** D5: the writer's outcome in the app's terms. Never an id. */
export function translate(outcome: CommitOutcome<EventEffects>): DoorAnswer {
  if (outcome.ok) {
    return answer(jsonNoStore({ ok: true, rev: outcome.effects.rev }), {
      notices: outcome.effects.notices,
      classNotices: outcome.effects.classNotices,
    });
  }
  const error = typeof outcome.body.error === "string" ? outcome.body.error : null;
  switch (outcome.status) {
    case 404:
      return refusal(404, "gone");
    case 409:
      return error === EVENT_ERROR.alreadyCreated ? refusal(409, "already_created") : stale();
    case 403:
      if (error === EVENT_ERROR.inactive || error === EVENT_ERROR.deleted) return answer(inactiveAppResponse({ deleted: error === EVENT_ERROR.deleted }));
      return refusal(403, "not_allowed", writeMessage(403, outcome.body));
    case 400:
      return refusal(400, error && !error.includes(" ") ? error : "invalid", writeMessage(400, outcome.body));
    default:
      return unknown();
  }
}

export async function callWriter(
  where: string,
  run: () => Promise<CommitOutcome<EventEffects>>,
  answerOf: (outcome: CommitOutcome<EventEffects>) => DoorAnswer = translate,
): Promise<DoorAnswer> {
  try {
    return answerOf(await run());
  } catch (err) {
    console.error(`[app/v1/jovenes/${where}] write failed`, err instanceof Error ? err.name : "unknown");
    return unknown();
  }
}

/** A reverser over every member id plus `extra` (the stored meeting's people, D4 step 2), or the response to send. */
export async function reverser(deps: PlannerDoorDeps, extra: readonly string[]): Promise<{ ok: true; idOf: (t: string) => string | null } | { ok: false; answer: DoorAnswer }> {
  const key = deps.tokenKey();
  if (!key) return { ok: false, answer: answer(appUnavailableResponse()) };
  let ids: string[];
  try {
    ids = await deps.memberIds();
  } catch {
    console.error("[app/v1/jovenes/planner] member ids read failed");
    return { ok: false, answer: answer(appUnavailableResponse()) };
  }
  const tokens = memberTokens(key, JOVENES_TOKEN_ROOT, [...ids, ...extra]);
  return { ok: true, idOf: tokens.idOf };
}

/** The stored meeting as THIS reader reads it on the date the phone saw (D4 step 2), or the answer to send. */
export async function storedRow(
  session: Session,
  token: string,
  seenDate: unknown,
  deps: PlannerDoorDeps,
): Promise<{ ok: true; row: MinistryEventView } | { ok: false; answer: DoorAnswer }> {
  if (typeof seenDate !== "string" || !ISO_DAY.test(seenDate)) return { ok: false, answer: invalidBody() };
  let events: MinistryEventView[];
  try {
    events = await deps.events(session, seenDate, seenDate, pageMode(session));
  } catch (err) {
    console.error("[app/v1/jovenes/planner] stored read failed", err instanceof Error ? err.name : "unknown");
    return { ok: false, answer: answer(appUnavailableResponse()) };
  }
  const row = events.find((e) => meetingToken(e._id) === token);
  // Moved to another day, deleted, or no longer readable: the meeting changed under the phone.
  return row ? { ok: true, row } : { ok: false, answer: stale() };
}

export const viewerOf = (session: Session) => ({
  me: session.sanityId,
  isManager: isMinistryManager(session.access, "jovenes"),
  led: ledGroupsIn(session.access, "jovenes"),
});

/** The web's form → the writer's body, or the answer to send (D4 steps 1 and 3). */
function bodyOf(kind: unknown, form: unknown, idOf: (t: string) => string | null, session: Session): { ok: true; body: Record<string, unknown> } | { ok: false; answer: DoorAnswer } {
  if (kind === "saturday") {
    const parsed = parseSaturdayForm(form, idOf);
    if (isParseError(parsed)) return { ok: false, answer: parsed.error === "invalid_member" ? invalidMember() : invalidBody() };
    const problem = saturdayProblem(parsed);
    if (problem) return { ok: false, answer: refusal(400, "invalid_form", problem) };
    return { ok: true, body: saturdayBody(parsed) };
  }
  if (kind === "group") {
    const parsed = parseGroupForm(form);
    if (isParseError(parsed)) return { ok: false, answer: invalidBody() };
    const problem = groupEventProblem(parsed, viewerOf(session));
    if (problem) return { ok: false, answer: refusal(400, "invalid_form", problem) };
    return { ok: true, body: groupEventBody(parsed) };
  }
  return { ok: false, answer: invalidBody() };
}

// ── POST /meetings ───────────────────────────────────────────────────────────────────────────────────

export async function createMeeting(session: Session, request: Request, deps: PlannerDoorDeps = defaultPlannerDoorDeps()): Promise<DoorAnswer> {
  const closed = jovenesRolloutClosed(session);
  if (closed) return answer(closed);
  const raw = await readJson(request);
  if (!raw || !exactKeys(raw, ["token", "kind", "form"]) || typeof raw.token !== "string" || !UUID.test(raw.token)) return invalidBody();
  const rev = await reverser(deps, []);
  if (!rev.ok) return rev.answer;
  const built = bodyOf(raw.kind, raw.form, rev.idOf, session);
  if (!built.ok) return built.answer;
  return callWriter("meetings", () => deps.create(session.sanityId, "jovenes", { ...built.body, token: raw.token }));
}

// ── PATCH /meetings/[token] ──────────────────────────────────────────────────────────────────────────

export async function updateMeeting(session: Session, token: string, request: Request, deps: PlannerDoorDeps = defaultPlannerDoorDeps()): Promise<DoorAnswer> {
  const closed = jovenesRolloutClosed(session);
  if (closed) return answer(closed);
  if (!UUID.test(token)) return refusal(404, "gone");
  const raw = await readJson(request);
  if (!raw || !exactKeys(raw, ["rev", "seenDate", "kind", "form"]) || typeof raw.rev !== "string" || !raw.rev) return invalidBody();
  const stored = await storedRow(session, token, raw.seenDate, deps);
  if (!stored.ok) return stored.answer;
  const row = stored.row;
  // A1: a meeting that changed reads as «cambió» before anything else is judged.
  if (row.rev !== raw.rev) return stale();
  // D4 step 2: the form must fit the meeting, and a class is J2b's (the writer would unset its lesson on a widened
  // audience — the reason the web's `groupEvents` hides classes from this editor).
  const wide = row.audience?.kind === "ministry";
  if (row.lesson || (raw.kind === "saturday") !== wide || (raw.kind !== "saturday" && raw.kind !== "group")) return invalidBody();
  const rev = await reverser(deps, storedPeople(row));
  if (!rev.ok) return rev.answer;
  const built = bodyOf(raw.kind, raw.form, rev.idOf, session);
  if (!built.ok) return built.answer;
  return callWriter("meetings", () => deps.update(session.sanityId, "jovenes", token, { ...built.body, _rev: raw.rev }));
}

// ── DELETE /meetings/[token] ─────────────────────────────────────────────────────────────────────────

export async function deleteMeeting(session: Session, token: string, request: Request, deps: PlannerDoorDeps = defaultPlannerDoorDeps()): Promise<DoorAnswer> {
  const closed = jovenesRolloutClosed(session);
  if (closed) return answer(closed);
  if (!UUID.test(token)) return refusal(404, "gone");
  const raw = await readJson(request);
  if (!raw || !exactKeys(raw, ["rev"]) || typeof raw.rev !== "string" || !raw.rev) return invalidBody();
  return callWriter("meetings", () => deps.remove(session.sanityId, "jovenes", token, { _rev: raw.rev }));
}

// ── PATCH /meetings/[token]/program ──────────────────────────────────────────────────────────────────

/** A belt against a huge list: the fixed steps and the writer's cap on lines. */
const MAX_STEPS = FIXED_STEPS.length + PROGRAM_MAX_LINES;

export async function saveProgram(session: Session, token: string, request: Request, deps: PlannerDoorDeps = defaultPlannerDoorDeps()): Promise<DoorAnswer> {
  const closed = jovenesRolloutClosed(session);
  if (closed) return answer(closed);
  if (!UUID.test(token)) return refusal(404, "gone");
  const raw = await readJson(request);
  // `order` only from an app that shows it (ADR-0104); its refs name places of `lines`, and the writer judges them.
  const ordered = !!raw && Object.hasOwn(raw, "order");
  if (!raw || !exactKeys(raw, ["rev", "seenDate", "lines", ...(ordered ? ["order"] : [])]) || typeof raw.rev !== "string" || !raw.rev) return invalidBody();
  const stored = await storedRow(session, token, raw.seenDate, deps);
  if (!stored.ok) return stored.answer;
  if (stored.row.rev !== raw.rev) return stale();
  const rev = await reverser(deps, storedPeople(stored.row));
  if (!rev.ok) return rev.answer;
  const lines = parseLines(raw.lines, rev.idOf);
  if (isParseError(lines)) return lines.error === "invalid_member" ? invalidMember() : invalidBody();
  if (ordered && !(Array.isArray(raw.order) && raw.order.length <= MAX_STEPS && raw.order.every((r) => typeof r === "string"))) return invalidBody();
  const body = ordered ? programSave(lines, raw.order as string[]) : { program: programBody(lines) };
  return callWriter("program", () => deps.program(session.sanityId, "jovenes", token, { _rev: raw.rev, ...body }));
}
