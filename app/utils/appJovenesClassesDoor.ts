// The native app's «Clases del grupo» WRITES (ADR-0091 J2b; spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-classes-design.md` D4, D5, A1–A15): everything after the guards of
// `POST /api/app/v1/jovenes/classes`, `PATCH …/classes/[token]`, `POST …/classes/[token]/done`,
// `POST …/classes/book`, `POST …/classes/[token]/shift` and `POST …/classes/[token]/swap`. A class's delete is J2a's
// `DELETE …/meetings/[token]` (D4g).
//
// «The door builds the body», as J2a's: the phone sends the web's FORM with person tokens; this door reverses them
// (over every member id ∪ the stored class's people), runs the web's own checks (`classProblem`, `bookProblem`) and
// body builders (`classBody`, `bookRows`) and calls the SAME writers the web's routes call (`ministryEventCommit.ts`),
// which decide everything again on fresh access under the stored revision. Every door that names a stored class reads
// it first as this reader reads it on the date the phone showed, and refuses a group this person does not plan before
// any write (D4). The answer never carries an id. Class notices go back to the ROUTE, sent in `after()` (ADR-0089).

import { jsonNoStore } from "@/app/appAuth/responses";
import type { AppSession } from "@/app/appAuth/requireAppSession";
import { writeMessage } from "@/app/components/jovenes/eventWrite";
import {
  NOT_PLANNABLE_WORDS,
  classGroup,
  parseBookForm,
  parseClassForm,
  pickGroup,
} from "./appJovenesClassesBody";
import { jovenesRolloutClosed } from "./appJovenesDoor";
import { isParseError } from "./appJovenesPlannerBody";
import {
  ISO_DAY,
  UUID,
  answer,
  callWriter,
  defaultPlannerDoorDeps,
  exactKeys,
  invalidBody,
  invalidMember,
  readJson,
  refusal,
  reverser,
  stale,
  storedPeople,
  storedRow,
  translate,
  unknown,
  viewerOf,
  type DoorAnswer,
  type PlannerDoorDeps,
} from "./appJovenesPlannerDoor";
import type { CommitOutcome } from "./commitOutcome";
import { bookProblem, bookRows, classBody, classProblem, responsable, type ClassView } from "./jovenesClassesModel";
import { EVENT_ERROR, eventIdOf, shiftMinistryLesson, swapMinistryLessons, type EventEffects } from "./ministryEventCommit";

type Session = Pick<AppSession, "sanityId" | "access">;

export type ClassesDoorDeps = PlannerDoorDeps & {
  shift: typeof shiftMinistryLesson;
  swap: typeof swapMinistryLessons;
  /** The clock the book's deadline reads (D4d). */
  now: () => number;
};

export function defaultClassesDoorDeps(): ClassesDoorDeps {
  return { ...defaultPlannerDoorDeps(), shift: shiftMinistryLesson, swap: swapMinistryLessons, now: () => Date.now() };
}

/** D4d: rows per «Nuevo libro» request. */
export const BOOK_CHUNK = 10;
/** D4d: the route's 60 s minus a 10 s margin. */
export const BOOK_BUDGET_MS = 50_000;

const notPlannable = () => refusal(403, "not_allowed", NOT_PLANNABLE_WORDS);

/**
 * D4: the classes door's answers — J2a's table, except that «Recorrer»'s two own 409s keep their names and words, so
 * the phone can stay on the preview for a held later class (D5).
 */
export function classesTranslate(outcome: CommitOutcome<EventEffects>): DoorAnswer {
  if (!outcome.ok && outcome.status === 409) {
    const error = typeof outcome.body.error === "string" ? outcome.body.error : null;
    if (error === EVENT_ERROR.shiftDone) return refusal(409, "shift_done", EVENT_ERROR.shiftDone);
    if (error === EVENT_ERROR.shiftChanged) return refusal(409, "shift_changed", EVENT_ERROR.shiftChanged);
  }
  return translate(outcome);
}

/**
 * A stored class as THIS reader reads it on `seenDate`, checked: a class (one group, a lesson) of a group this person
 * plans. Or the answer to send — before any write.
 */
async function storedClass(
  session: Session,
  token: string,
  seenDate: unknown,
  deps: ClassesDoorDeps,
): Promise<{ ok: true; row: ClassView; group: string } | { ok: false; answer: DoorAnswer }> {
  if (!UUID.test(token)) return { ok: false, answer: refusal(404, "gone") };
  const stored = await storedRow(session, token, seenDate, deps);
  if (!stored.ok) return stored;
  const group = classGroup(stored.row);
  if (!group) return { ok: false, answer: invalidBody() };
  if (pickGroup(group, viewerOf(session)) !== group) return { ok: false, answer: notPlannable() };
  return { ok: true, row: stored.row as ClassView, group };
}

const nonEmpty = (x: unknown): x is string => typeof x === "string" && x !== "";

// ── a. POST /classes ─────────────────────────────────────────────────────────────────────────────────

export async function createClass(session: Session, request: Request, deps: ClassesDoorDeps = defaultClassesDoorDeps()): Promise<DoorAnswer> {
  const closed = jovenesRolloutClosed(session);
  if (closed) return answer(closed);
  const raw = await readJson(request);
  if (!raw || !exactKeys(raw, ["token", "form"]) || typeof raw.token !== "string" || !UUID.test(raw.token)) return invalidBody();
  const rev = await reverser(deps, []);
  if (!rev.ok) return rev.answer;
  const form = parseClassForm(raw.form, rev.idOf);
  if (isParseError(form)) return form.error === "invalid_member" ? invalidMember() : invalidBody();
  if (pickGroup(form.group, viewerOf(session)) !== form.group) return notPlannable();
  const problem = classProblem(form);
  if (problem) return refusal(400, "invalid_form", problem);
  const token = raw.token;
  return callWriter("classes", () => deps.create(session.sanityId, "jovenes", { ...classBody(form), token }), classesTranslate);
}

// ── b. PATCH /classes/[token] ────────────────────────────────────────────────────────────────────────

export async function updateClass(session: Session, token: string, request: Request, deps: ClassesDoorDeps = defaultClassesDoorDeps()): Promise<DoorAnswer> {
  const closed = jovenesRolloutClosed(session);
  if (closed) return answer(closed);
  const raw = await readJson(request);
  if (!raw || !exactKeys(raw, ["rev", "seenDate", "form"]) || !nonEmpty(raw.rev)) return invalidBody();
  const stored = await storedClass(session, token, raw.seenDate, deps);
  if (!stored.ok) return stored.answer;
  // J2a A1: a class that changed reads as «cambió» before anything else is judged.
  if (stored.row.rev !== raw.rev) return stale();
  const rev = await reverser(deps, storedPeople(stored.row));
  if (!rev.ok) return rev.answer;
  const form = parseClassForm(raw.form, rev.idOf);
  if (isParseError(form)) return form.error === "invalid_member" ? invalidMember() : invalidBody();
  // A class never moves between groups (the web's sheet has no group field).
  if (form.group !== stored.group) return invalidBody();
  const problem = classProblem(form);
  if (problem) return refusal(400, "invalid_form", problem);
  const body = classBody(form, responsable(stored.row)?._key ?? null);
  const at = raw.rev;
  return callWriter("classes", () => deps.update(session.sanityId, "jovenes", token, { ...body, _rev: at }), classesTranslate);
}

// ── c. POST /classes/[token]/done ────────────────────────────────────────────────────────────────────

export async function setClassDone(session: Session, token: string, request: Request, deps: ClassesDoorDeps = defaultClassesDoorDeps()): Promise<DoorAnswer> {
  const closed = jovenesRolloutClosed(session);
  if (closed) return answer(closed);
  const raw = await readJson(request);
  if (!raw || !exactKeys(raw, ["rev", "seenDate", "done"]) || !nonEmpty(raw.rev) || typeof raw.done !== "boolean") return invalidBody();
  const stored = await storedClass(session, token, raw.seenDate, deps);
  if (!stored.ok) return stored.answer;
  // The web has no «Hecho» box on a «No hubo clase» row.
  if (stored.row.lesson.track === "sin_clase") return invalidBody();
  if (stored.row.rev !== raw.rev) return stale();
  // The STORED lesson with `done` replaced: the web's `toggleDone` body. The phone never sends a lesson.
  const { series, track } = stored.row.lesson;
  const lesson = { series, track, done: raw.done };
  const at = raw.rev;
  return callWriter("classes", () => deps.update(session.sanityId, "jovenes", token, { _rev: at, lesson }), classesTranslate);
}

// ── d. POST /classes/book ────────────────────────────────────────────────────────────────────────────

export async function createBook(session: Session, request: Request, deps: ClassesDoorDeps = defaultClassesDoorDeps()): Promise<DoorAnswer> {
  const started = deps.now();
  const closed = jovenesRolloutClosed(session);
  if (closed) return answer(closed);
  const raw = await readJson(request);
  if (!raw || !exactKeys(raw, ["form", "tokens", "from"]) || !Array.isArray(raw.tokens)) return invalidBody();
  const rev = await reverser(deps, []);
  if (!rev.ok) return rev.answer;
  const form = parseBookForm(raw.form, rev.idOf);
  if (isParseError(form)) return form.error === "invalid_member" ? invalidMember() : invalidBody();
  if (pickGroup(form.group, viewerOf(session)) !== form.group) return notPlannable();
  const problem = bookProblem(form);
  if (problem) return refusal(400, "invalid_form", problem);
  const rows = bookRows(form);
  const tokens = raw.tokens;
  const from = raw.from;
  if (
    tokens.length !== rows.length ||
    !tokens.every((t): t is string => typeof t === "string" && UUID.test(t)) ||
    new Set(tokens).size !== tokens.length ||
    typeof from !== "number" ||
    !Number.isInteger(from) ||
    from < 0 ||
    from >= rows.length
  ) {
    return invalidBody();
  }

  const end = Math.min(from + BOOK_CHUNK, rows.length);
  let i = from;
  for (; i < end; i++) {
    // A3: the chunk's first row always runs, so every `ok` answer moves `created` forward. A write already sent
    // completes or throws; the deadline only stops BEFORE a row.
    if (i > from && deps.now() - started > BOOK_BUDGET_MS) break;
    const body = { ...classBody(rows[i]), token: tokens[i], announce: false };
    let outcome: CommitOutcome<EventEffects>;
    try {
      outcome = await deps.create(session.sanityId, "jovenes", body);
    } catch (err) {
      console.error("[app/v1/jovenes/classes/book] write failed", err instanceof Error ? err.name : "unknown");
      return unknown();
    }
    // A row an earlier, lost answer already wrote: done (the web's own rule).
    if (!outcome.ok && outcome.status === 409 && outcome.body.error === EVENT_ERROR.alreadyCreated) continue;
    if (!outcome.ok) return stopAt(outcome, i);
  }
  // `announce: false`: a whole book announces nothing class by class (the reminders tell each holder).
  return answer(jsonNoStore({ ok: true, created: i }));
}

/** A writer refusal that stopped the book at row `i`: the classes door's answer with `created` beside it. */
async function stopAt(outcome: CommitOutcome<EventEffects>, i: number): Promise<DoorAnswer> {
  const translated = classesTranslate(outcome);
  const status = translated.response.status;
  // 401 (the account was disabled) is the sign-out path; it carries no `created`.
  if (status === 401) return translated;
  const body = (await translated.response.json()) as Record<string, unknown>;
  const message = typeof body.message === "string" ? body.message : writeMessage(status, outcome.body);
  return answer(jsonNoStore({ ...body, ok: false, created: i, message }, status));
}

// ── e. POST /classes/[token]/shift ───────────────────────────────────────────────────────────────────

export async function shiftClass(session: Session, token: string, request: Request, deps: ClassesDoorDeps = defaultClassesDoorDeps()): Promise<DoorAnswer> {
  const closed = jovenesRolloutClosed(session);
  if (closed) return answer(closed);
  const raw = await readJson(request);
  if (!raw || !exactKeys(raw, ["rev", "seenDate", "marker", "moves"]) || !nonEmpty(raw.rev)) return invalidBody();
  const marker = raw.marker;
  const moves = raw.moves;
  if (
    typeof marker !== "string" ||
    !UUID.test(marker) ||
    !Array.isArray(moves) ||
    moves.length < 1 ||
    moves.length > 120 ||
    !moves.every((t): t is string => typeof t === "string" && UUID.test(t)) ||
    new Set(moves).size !== moves.length
  ) {
    return invalidBody();
  }
  const stored = await storedClass(session, token, raw.seenDate, deps);
  if (!stored.ok) return stored.answer;
  if (stored.row.rev !== raw.rev) return stale();
  // The writer's handshake (L3) decides whether these are still the roster's later classes.
  const body = { _rev: raw.rev, token: marker, ids: moves.map((t) => eventIdOf(t)) };
  return callWriter("classes/shift", () => deps.shift(session.sanityId, "jovenes", token, body), classesTranslate);
}

// ── f. POST /classes/[token]/swap ────────────────────────────────────────────────────────────────────

export async function swapClasses(session: Session, token: string, request: Request, deps: ClassesDoorDeps = defaultClassesDoorDeps()): Promise<DoorAnswer> {
  const closed = jovenesRolloutClosed(session);
  if (closed) return answer(closed);
  const raw = await readJson(request);
  if (!raw || !exactKeys(raw, ["rev", "seenDate", "with"]) || !nonEmpty(raw.rev)) return invalidBody();
  const other = raw.with;
  if (
    typeof other !== "object" ||
    other === null ||
    Array.isArray(other) ||
    !exactKeys(other as Record<string, unknown>, ["token", "rev", "seenDate"])
  ) {
    return invalidBody();
  }
  const b = other as Record<string, unknown>;
  if (typeof b.token !== "string" || !UUID.test(b.token) || !nonEmpty(b.rev) || typeof b.seenDate !== "string" || !ISO_DAY.test(b.seenDate)) {
    return invalidBody();
  }
  const first = await storedClass(session, token, raw.seenDate, deps);
  if (!first.ok) return first.answer;
  const second = await storedClass(session, b.token, b.seenDate, deps);
  if (!second.ok) return second.answer;
  if (first.row.rev !== raw.rev || second.row.rev !== b.rev) return stale();
  const body = { _rev: raw.rev, with: { token: b.token, _rev: b.rev } };
  return callWriter("classes/swap", () => deps.swap(session.sanityId, "jovenes", token, body), classesTranslate);
}
