// The native app's «Clases del grupo» READS (ADR-0091 J2b; spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-classes-design.md` D1, D2, D3): everything after the guards of
// `GET /api/app/v1/jovenes/classes` and `GET …/classes/[token]/shift`. Each makes ONE meetings read through the one
// reader (ADR-0081) in EDITOR mode over the web page's class window (a year back, no upper bound, so «Recorrer»'s list
// is the server's own set). Nothing is cached: this module imports the reader, so it may not
// (`ministryEventCoverage.test.ts`). It imports no writer.
//
// The days a pastor marked (ADR-0090 + the J2b addendum): this read names `awayFor` itself, so the coverage scan sees
// it. The people read decides who receives days by `awayVisibleTo` — an admin everyone, a leader the members of a
// group they LEAD — the web page's own audience for this same section (D2). The date crosses, never the note.

import { randomUUID } from "node:crypto";

import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import type { AppSession } from "@/app/appAuth/requireAppSession";
import { writeMessage } from "@/app/components/jovenes/eventWrite";
import { memberTokenKey, memberTokens } from "@/app/mcp/monthProposals/memberTokens";
import { NOT_PLANNABLE_WORDS, JOVENES_TOKEN_ROOT, buildClassesBody, buildShiftPreview, classGroup, pickGroup } from "./appJovenesClassesBody";
import { jovenesRolloutClosed } from "./appJovenesDoor";
import type { ClassView } from "./jovenesClassesModel";
import { readJovenesPeople, type JovenesPerson } from "./jovenesPeople";
import { meetingToken } from "./jovenesPartView";
import { shiftMonth } from "./jovenesPlannerModel";
import { isMinistryManager, ledGroupsIn } from "./ministryAccess";
import { MinistryEventReadUnavailable, readMinistryEvents, type MinistryEventView } from "./ministryEventReads";

const TZ = "America/Mexico_City";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** The web's words for `invalid_shift` (a held or «No hubo clase» anchor), from its neutral answer module. */
const NOT_SHIFTABLE_WORDS = writeMessage(400, { error: "invalid_shift" });

type Session = Pick<AppSession, "sanityId" | "access">;

export type ClassesReadDeps = {
  today: () => string;
  events: (session: Session, from: string, to: string) => Promise<MinistryEventView[]>;
  people: (session: Session, today: string) => Promise<JovenesPerson[]>;
  tokenKey: () => Uint8Array | null;
  marker: () => string;
};

export function defaultClassesReadDeps(): ClassesReadDeps {
  return {
    today: () => new Date().toLocaleDateString("sv", { timeZone: TZ }),
    events: (session, from, to) => readMinistryEvents(session.access, { me: session.sanityId, ministry: "jovenes", from, to, mode: "editor" }),
    // ADR-0090 (J2b addendum): `awayFor` is the access the guard read; `awayVisibleTo` inside the read narrows a
    // leader to the members of the groups they lead.
    people: (session, today) => readJovenesPeople({ awayFor: session.access, today }),
    tokenKey: () => {
      const loaded = memberTokenKey(process.env);
      return loaded.ok ? loaded.key : null;
    },
    marker: () => randomUUID(),
  };
}

/** D1: the web page's class window, anchored on today's month (A10): a year back, no upper bound. */
export function classesWindow(today: string): { from: string; to: string } {
  return { from: `${shiftMonth(today.slice(0, 7), -12)}-01`, to: "9999-12-31" };
}

const viewerOf = (session: Session) => ({
  me: session.sanityId,
  isManager: isMinistryManager(session.access, "jovenes"),
  led: ledGroupsIn(session.access, "jovenes"),
});

function readFailed(where: string, err: unknown): Response {
  // No read token (the dotted ids would read as «no classes»), or a Sanity failure: never an empty answer.
  console.error(`[app/v1/jovenes/${where}] read failed`, err instanceof MinistryEventReadUnavailable ? "no_read_token" : err instanceof Error ? err.name : "unknown");
  return appUnavailableResponse();
}

const notPlannable = () => jsonNoStore({ ok: false, error: "not_allowed", message: NOT_PLANNABLE_WORDS }, 403);

// ── D1 ───────────────────────────────────────────────────────────────────────────────────────────────

export async function getClasses(session: Session, url: URL, deps: ClassesReadDeps = defaultClassesReadDeps()): Promise<Response> {
  const closed = jovenesRolloutClosed(session);
  if (closed) return closed;
  const viewer = viewerOf(session);
  const group = pickGroup(url.searchParams.get("group"), viewer);
  if (!group) return notPlannable();
  const key = deps.tokenKey();
  if (!key) return appUnavailableResponse();
  const today = deps.today();
  const { from, to } = classesWindow(today);
  let events: MinistryEventView[];
  let people: JovenesPerson[];
  try {
    [events, people] = await Promise.all([deps.events(session, from, to), deps.people(session, today)]);
  } catch (err) {
    return readFailed("classes", err);
  }
  const tokens = memberTokens(key, JOVENES_TOKEN_ROOT, []);
  return jsonNoStore(buildClassesBody(events, people, { today, group, viewer, tokenOf: tokens.tokenOf }));
}

// ── D3 ───────────────────────────────────────────────────────────────────────────────────────────────

export async function getShiftPreview(session: Session, token: string, deps: ClassesReadDeps = defaultClassesReadDeps()): Promise<Response> {
  const closed = jovenesRolloutClosed(session);
  if (closed) return closed;
  if (!UUID.test(token)) return jsonNoStore({ ok: false, error: "gone" }, 404);
  const today = deps.today();
  const { from, to } = classesWindow(today);
  let events: MinistryEventView[];
  try {
    events = await deps.events(session, from, to);
  } catch (err) {
    return readFailed("classes/shift", err);
  }
  const anchor = events.find((e) => meetingToken(e._id) === token) ?? null;
  if (!anchor) return jsonNoStore({ ok: false, error: "gone" }, 404);
  const group = classGroup(anchor);
  if (!group) return jsonNoStore({ ok: false, error: "invalid_shift", message: NOT_SHIFTABLE_WORDS }, 400);
  // A leader of A who is only a member of B can READ a published B class: the door's own refusal (D3 step 2).
  if (pickGroup(group, viewerOf(session)) !== group) return notPlannable();
  const cls = anchor as ClassView;
  if (cls.lesson.done || cls.lesson.track === "sin_clase") {
    return jsonNoStore({ ok: false, error: "invalid_shift", message: NOT_SHIFTABLE_WORDS }, 400);
  }
  const body = buildShiftPreview(events, cls, today, deps.marker());
  if (!body) return jsonNoStore({ ok: false, error: "invalid_shift", message: NOT_SHIFTABLE_WORDS }, 400);
  return jsonNoStore(body);
}
