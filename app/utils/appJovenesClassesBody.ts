// The native app's «Clases del grupo» BODIES (ADR-0091 J2b; spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-classes-design.md` D1, D3, D4, A1–A15): what the classes read
// answers, the «Recorrer» preview, and the strict parsers of the two forms the phone sends back. Pure: no read, no
// write, no secret. Every rule is the web's own (`jovenesClassesModel.ts`); this file only translates between the
// reader's view and the wire, where a person is an `app-jovenes` token and a meeting is its UUID.

import { JOVENES_TOKEN_ROOT, type ParseError } from "./appJovenesPlannerBody";
import { awayNames } from "./jovenesAway";
import {
  bookForm,
  classForm,
  groupRosters,
  isOpenClass,
  plannableGroups,
  responsable,
  shiftPreview,
  splitRoster,
  type BookForm,
  type ClassForm,
  type ClassView,
  type ResponsablePick,
  type Roster,
} from "./jovenesClassesModel";
import { groupMonogram } from "./jovenesGroupStyle";
import { meetingToken } from "./jovenesPartView";
import type { JovenesPerson } from "./jovenesPeople";
import { JOVENES_GROUPS, monthLabel, type PlannerViewer } from "./jovenesPlannerModel";
import { LESSON_TRACKS, type LessonTrack } from "./ministryLesson";
import type { MinistryEventView } from "./ministryEventReads";

export { JOVENES_TOKEN_ROOT };

type TokenOf = (id: string) => string;
type IdOf = (token: string) => string | null;

/** D1 step 3's refusal, the words a leader sees for a group they do not plan. */
export const NOT_PLANNABLE_WORDS = "No planeas las clases de este grupo.";

// ── Wire shapes ──────────────────────────────────────────────────────────────────────────────────────

export type WireResponsable = { member: string | null; name: string | null; storedName: string | null };
export type WireClassForm = Omit<ClassForm, "responsable"> & { responsable: WireResponsable };
export type WireBookForm = Omit<BookForm, "rotation"> & { rotation: Array<{ member: string | null; name: string | null }> };

export type ClassFace = { name: string; photo: string | null; mine: boolean };
export type ClassCard = {
  token: string;
  rev: string | null;
  date: string;
  title: string | null;
  time: string | null;
  place: string | null;
  notes: string | null;
  published: boolean;
  track: LessonTrack;
  done: boolean;
  open: boolean;
  responsable: ClassFace | null;
  awayNames: string[];
  form: WireClassForm;
};
export type ClassRoster = {
  series: string;
  held: number;
  total: number;
  past: ClassCard[];
  months: Array<{ month: string; label: string; classes: ClassCard[] }>;
};
export type ClassesPerson = { token: string; name: string; away?: string[] };
export type ClassesBody = {
  today: string;
  group: string;
  groups: Array<{ id: string; name: string; monogram: string }>;
  rosters: ClassRoster[];
  people: ClassesPerson[];
  newClass: WireClassForm;
  newBook: WireBookForm;
};

export type ShiftPreviewBody = {
  rev: string | null;
  moves: Array<{ token: string; title: string | null; from: string; to: string }>;
  collisions: string[];
  marker: string;
};

// ── Reads ────────────────────────────────────────────────────────────────────────────────────────────

/** The groups this viewer plans, in the ministry's order (`plannableGroups`). */
export function plannable(viewer: PlannerViewer): Array<{ id: string; name: string }> {
  return plannableGroups(JOVENES_GROUPS, viewer);
}

/** The group a read shows: the asked one when plannable, the first plannable one when none was asked; `null` refuses. */
export function pickGroup(asked: string | null, viewer: PlannerViewer): string | null {
  const groups = plannable(viewer);
  if (asked === null || asked === "") return groups[0]?.id ?? null;
  return groups.some((g) => g.id === asked) ? asked : null;
}

/** A class's group (one group, `isClassOf`'s shape), or `null` when the row is not a class. */
export function classGroup(e: MinistryEventView): string | null {
  if (!e.lesson || e.audience?.kind !== "groups" || e.audience.groups.length !== 1) return null;
  return e.audience.groups[0];
}

function wireResponsable(r: ResponsablePick, c: ClassView | null, tokenOf: TokenOf): WireResponsable {
  const seat = c ? responsable(c) : null;
  return { member: r.member ? tokenOf(r.member) : null, name: r.name, storedName: seat?.name ?? null };
}

export function wireClassForm(form: ClassForm, c: ClassView | null, tokenOf: TokenOf): WireClassForm {
  return { ...form, responsable: wireResponsable(form.responsable, c, tokenOf) };
}

export function wireBookForm(form: BookForm, tokenOf: TokenOf): WireBookForm {
  return { ...form, rotation: form.rotation.map((p) => ({ member: p.member ? tokenOf(p.member) : null, name: p.name })) };
}

function cardOf(c: ClassView, people: readonly JovenesPerson[], tokenOf: TokenOf): ClassCard {
  const seat = responsable(c);
  const gap = c.lesson.track === "sin_clase";
  return {
    token: meetingToken(c._id),
    rev: c.rev,
    date: c.date,
    title: c.title,
    time: c.time,
    place: c.place,
    notes: c.notes,
    published: c.published,
    track: c.lesson.track,
    done: c.lesson.done,
    open: isOpenClass(c),
    responsable: seat?.name ? { name: seat.name, photo: seat.photo ?? null, mine: seat.mine ?? false } : null,
    // The web's AwayNote, over EVERY person the read returned (before the group filter, D1).
    awayNames: gap ? [] : awayNames(people, [seat?.memberId], c.date),
    form: wireClassForm(classForm(classGroup(c) ?? "", c.date, c.lesson.series, c), c, tokenOf),
  };
}

function rosterOf(r: Roster, today: string, people: readonly JovenesPerson[], tokenOf: TokenOf): ClassRoster {
  const split = splitRoster(r, today);
  return {
    series: r.series,
    held: r.held,
    total: r.total,
    past: split.past.map((c) => cardOf(c, people, tokenOf)),
    months: split.months.map((m) => ({ month: m.month, label: monthLabel(m.month), classes: m.classes.map((c) => cardOf(c, people, tokenOf)) })),
  };
}

/**
 * D1: one group's rosters. `events`: the window read in EDITOR mode for this reader; `people`: the roster with `away`
 * only where `awayVisibleTo` allows (the read decides, ADR-0090); `group`: already checked plannable.
 */
export function buildClassesBody(
  events: readonly MinistryEventView[],
  people: readonly JovenesPerson[],
  opts: { today: string; group: string; viewer: PlannerViewer; tokenOf: TokenOf },
): ClassesBody {
  const { today, group, viewer, tokenOf } = opts;
  return {
    today,
    group,
    groups: plannable(viewer).map((g) => ({ id: g.id, name: g.name, monogram: groupMonogram(g.name) })),
    rosters: groupRosters(events, group, today).map((r) => rosterOf(r, today, people, tokenOf)),
    people: people
      .filter((p) => p.groups.includes(group))
      .map((p) => ({ token: tokenOf(p.id), name: p.name, ...(p.away && p.away.length > 0 ? { away: [...p.away] } : {}) })),
    newClass: wireClassForm(classForm(group, today, ""), null, tokenOf),
    newBook: wireBookForm(bookForm(group, today), tokenOf),
  };
}

/** D3: «Recorrer» on `anchor` by the web's own `shiftPreview`, as meeting tokens. `null` when the anchor has no roster. */
export function buildShiftPreview(events: readonly MinistryEventView[], anchor: ClassView, today: string, marker: string): ShiftPreviewBody | null {
  const group = classGroup(anchor);
  if (!group) return null;
  const roster = groupRosters(events, group, today).find((r) => r.series === anchor.lesson.series);
  if (!roster) return null;
  // The web's `groupMeetings`: every meeting of the group, for the collision warning.
  const groupMeetings = events.filter((e) => e.audience?.kind === "groups" && e.audience.groups.includes(group));
  const preview = shiftPreview(roster, anchor, groupMeetings);
  return {
    rev: anchor.rev,
    moves: preview.moves.map((m) => ({ token: meetingToken(m.id), title: m.title, from: m.from, to: m.to })),
    collisions: preview.collisions,
    marker,
  };
}

// ── Parsers (D4, A6) ─────────────────────────────────────────────────────────────────────────────────

/**
 * A belt against a huge payload, never a length rule: the writer owns every limit and trims first (J2a A10), and the
 * web's own checks (`classProblem`, `bookProblem`) run after the parse, so the door refuses nothing the web accepts.
 */
const MAX_TEXT = 4000;
/** A6: the rotation's bound (the web's book has at most `MAX_NEW_CLASSES` rows, so more picks are never used). */
const MAX_ROTATION = 60;

class Bad extends Error {
  constructor(readonly code: ParseError["error"]) {
    super(code);
  }
}
const plain = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
function keysAre(o: Record<string, unknown>, keys: readonly string[], optional: readonly string[] = []): boolean {
  const all = Object.keys(o);
  return keys.every((k) => Object.hasOwn(o, k)) && all.every((k) => keys.includes(k) || optional.includes(k));
}
function str(x: unknown): string {
  if (typeof x !== "string" || x.length > MAX_TEXT) throw new Bad("invalid_body");
  return x;
}
function strOrNull(x: unknown): string | null {
  return x === null ? null : str(x);
}
function bool(x: unknown): boolean {
  if (typeof x !== "boolean") throw new Bad("invalid_body");
  return x;
}
function int(x: unknown): number {
  if (typeof x !== "number" || !Number.isInteger(x)) throw new Bad("invalid_body");
  return x;
}
function pick(raw: unknown, idOf: IdOf, optional: readonly string[]): ResponsablePick {
  if (!plain(raw) || !keysAre(raw, ["member", "name"], optional)) throw new Bad("invalid_body");
  const name = strOrNull(raw.name);
  let member: string | null = null;
  if (raw.member !== null) {
    if (typeof raw.member !== "string") throw new Bad("invalid_body");
    member = idOf(raw.member);
    if (!member) throw new Bad("invalid_member");
  }
  // A member XOR a typed name (or nobody): the web's pick never holds both.
  if (member !== null && name !== null) throw new Bad("invalid_body");
  return { member, name };
}

const CLASS_KEYS = ["group", "series", "date", "time", "place", "title", "track", "done", "responsable", "notes", "published"];

/** The phone's class form back as the web's `ClassForm` with a member id, or why not. */
export function parseClassForm(raw: unknown, idOf: IdOf): ClassForm | ParseError {
  try {
    if (!plain(raw) || !keysAre(raw, CLASS_KEYS)) throw new Bad("invalid_body");
    const track = raw.track;
    if (typeof track !== "string" || !(LESSON_TRACKS as readonly string[]).includes(track)) throw new Bad("invalid_body");
    return {
      group: str(raw.group),
      series: str(raw.series),
      date: str(raw.date),
      time: str(raw.time),
      place: str(raw.place),
      title: str(raw.title),
      track: track as LessonTrack,
      done: bool(raw.done),
      responsable: pick(raw.responsable, idOf, ["storedName"]),
      notes: str(raw.notes),
      published: bool(raw.published),
    };
  } catch (e) {
    if (e instanceof Bad) return { error: e.code };
    throw e;
  }
}

const BOOK_KEYS = ["group", "series", "firstChapter", "count", "firstDate", "everyDays", "time", "place", "rotation", "published"];

/** The phone's «Nuevo libro» form back as the web's `BookForm` with member ids, or why not. */
export function parseBookForm(raw: unknown, idOf: IdOf): BookForm | ParseError {
  try {
    if (!plain(raw) || !keysAre(raw, BOOK_KEYS)) throw new Bad("invalid_body");
    const rotation = raw.rotation;
    if (!Array.isArray(rotation) || rotation.length < 1 || rotation.length > MAX_ROTATION) throw new Bad("invalid_body");
    return {
      group: str(raw.group),
      series: str(raw.series),
      firstChapter: int(raw.firstChapter),
      count: int(raw.count),
      firstDate: str(raw.firstDate),
      everyDays: int(raw.everyDays),
      time: str(raw.time),
      place: str(raw.place),
      rotation: rotation.map((p) => pick(p, idOf, [])),
      published: bool(raw.published),
    };
  } catch (e) {
    if (e instanceof Bad) return { error: e.code };
    throw e;
  }
}
