// The native app's «Planear Jóvenes» bodies and forms (ADR-0091 J2a; spec
// `docs/superpowers/specs/2026-12-10-native-jovenes-planner-design.md` D2, D3, D4). PURE: no read, no write, no
// secret — the read module (`appJovenesPlannerRead.ts`) and the write door (`appJovenesPlannerDoor.ts`) hand it the
// meetings, the people and a token function. Everything a screen shows is computed by the web's own functions
// (`jovenesPlannerModel.ts`), so the phone draws what `/jovenes/admin` draws.
//
// What NEVER crosses (D2): a meeting's dotted id (the UUID token only), any member id (a person is a token of the
// root `app-jovenes`), `createdById` (`createdByMe` instead), a `lesson`, anybody's days for a reader who is not a
// Jóvenes admin, any note of a marked day.

import type { JovenesPerson } from "./jovenesPeople";
import { awayNames } from "./jovenesAway";
import { groupMonogram } from "./jovenesGroupStyle";
import { eventHeading, seatRoleLabel } from "./jovenesEventView";
import { meetingToken } from "./jovenesPartView";
import {
  JOVENES_GROUPS,
  PROGRAM_MAX_LINES,
  SATURDAY_PICKS,
  SATURDAY_SEATS,
  canCreateGroupEvent,
  canEditGroupEvent,
  groupEventForm,
  groupEvents,
  monthRange,
  monthTitle,
  plannerLede,
  programForm,
  programSteps,
  saturdayForm,
  saturdayRows,
  seatNames,
  shiftMonth,
  showsProgramEditor,
  whatsappRoster,
  type GroupEventForm,
  type LineForm,
  type PlannerViewer,
  type ProgramStep,
  type SaturdayForm,
  type SaturdayPick,
} from "./jovenesPlannerModel";
import { PLATICA_SEAT, hasFixedProgram } from "./ministryParts";
import type { MinistryEventView } from "./ministryEventReads";
import { dayTitle } from "./agenda";
import { audienceLabel, eventName } from "./jovenesEventView";
import { isPartMusic, musicChip, partSpec } from "./ministryParts";

/** The token root of this door: a token minted by another door never reverses here (D2). */
export const JOVENES_TOKEN_ROOT = "app-jovenes";

type TokenOf = (memberId: string) => string;

// ── Wire forms (D2, D4) ──────────────────────────────────────────────────────────────────────────────

/** A person slot on the wire: the token, or a typed name; `storedName` only draws «(ya no está en Jóvenes)». */
export type WirePick = { key: string | null; member: string | null; name: string | null; storedName: string | null };
export type WireExtra = { key: string; role: string; member: string | null; name: string | null; storedName: string | null };
export type WireSaturdayForm = Omit<SaturdayForm, "picks" | "extra"> & {
  picks: Record<SaturdayPick, WirePick>;
  extra: WireExtra[];
};
export type WireGroupForm = GroupEventForm;
export type WireLine = Omit<LineForm, "member" | "member2"> & {
  member: string | null;
  member2: string | null;
  storedName: string | null;
  storedName2: string | null;
};

/** The web's Saturday form with every member id as a token, and each slot's stored name beside it. */
export function wireSaturdayForm(form: SaturdayForm, e: MinistryEventView | null, tokenOf: TokenOf): WireSaturdayForm {
  const nameByKey = new Map((e?.seats ?? []).map((s) => [s._key, s.name]));
  const pick = (p: SaturdayForm["picks"][SaturdayPick]): WirePick => ({
    key: p.key,
    member: p.member ? tokenOf(p.member) : null,
    name: p.name,
    storedName: p.key ? (nameByKey.get(p.key) ?? null) : null,
  });
  const picks = Object.fromEntries(SATURDAY_PICKS.map((k) => [k, pick(form.picks[k])])) as Record<SaturdayPick, WirePick>;
  return {
    ...form,
    picks,
    extra: form.extra.map((x) => ({
      key: x.key,
      role: x.role,
      member: x.member ? tokenOf(x.member) : null,
      name: x.name,
      storedName: nameByKey.get(x.key) ?? null,
    })),
  };
}

/**
 * The web's program form with tokens, each line's stored names beside its people (D3). `others` (a free line's
 * people after the first) are tokens too. No app edits them yet: `parseLines` refuses the field on the way back,
 * and a save without it keeps the stored people (`keepOthers`).
 */
export function wireLines(lines: readonly LineForm[], e: MinistryEventView, tokenOf: TokenOf): WireLine[] {
  const names = new Map<string, string | null>();
  for (const l of e.program) {
    if (l.memberId) names.set(l.memberId, l.name);
    if (l.second?.memberId) names.set(l.second.memberId, l.second.name);
  }
  return lines.map((l) => ({
    ...l,
    member: l.member ? tokenOf(l.member) : null,
    member2: l.member2 ? tokenOf(l.member2) : null,
    ...(l.others ? { others: l.others.map(tokenOf) } : {}),
    storedName: l.member ? (names.get(l.member) ?? null) : null,
    storedName2: l.member2 ? (names.get(l.member2) ?? null) : null,
  }));
}

// ── The planner body (D1, D2) ────────────────────────────────────────────────────────────────────────

export type PlannerPerson = { token: string; name: string; groups: string[]; away?: string[] };
export type PlannerSeatColumn = { role: string; label: string; names: string[]; face: { name: string; photo: string | null } | null };
export type PlannerCard = {
  token: string;
  rev: string | null;
  date: string;
  heading: string;
  published: boolean;
  time: string | null;
  arrival: string | null;
  place: string | null;
  notes: string | null;
  audience: MinistryEventView["audience"];
  kind: string | null;
  /** The three Saturday columns (whole-ministry cards only), as the web's card draws them. */
  columns: PlannerSeatColumn[];
  /** Admins, Saturday cards only (A11): the assigned people who marked the date. */
  awayNames: string[];
  /** A shared group meeting's creator, by name (the card's «Creada por …»). */
  createdByName: string | null;
  createdByMe: boolean;
  canEdit: boolean;
  form: WireSaturdayForm | WireGroupForm;
};

export type PlannerBody = {
  month: string;
  title: { name: string; year: string };
  lede: Array<{ text: string; strong: boolean }>;
  today: string;
  prev: string;
  next: string;
  viewer: { isManager: boolean; canCreateGroup: boolean; led: string[]; groups: Array<{ id: string; name: string; monogram: string }> };
  saturdays: Array<{ date: string; meetings: PlannerCard[] }>;
  groupMeetings: PlannerCard[];
  map: Array<{ date: string; audience: MinistryEventView["audience"]; published: boolean }>;
  whatsapp: string;
  people: PlannerPerson[];
  newSaturday: WireSaturdayForm;
  newGroup: WireGroupForm;
  classesHref: string;
};

const isWide = (e: Pick<MinistryEventView, "audience">) => e.audience?.kind === "ministry";

/** Every person a meeting names (seats and both slots of each line): the web's `assignedIds`. */
function assignedIds(e: MinistryEventView): Array<string | null> {
  return [...e.seats.map((x) => x.memberId), ...e.program.flatMap((l) => [l.memberId, l.second?.memberId ?? null, ...(l.others ?? []).map((o) => o.memberId)])];
}

function columnsOf(e: MinistryEventView): PlannerSeatColumn[] {
  return SATURDAY_SEATS.map((role) => {
    const face = e.seats.find((s) => s.role === role && s.name) ?? null;
    return {
      role,
      label: seatRoleLabel(role),
      names: seatNames(e, role),
      face: face?.name ? { name: face.name, photo: face.photo } : null,
    };
  });
}

function cardOf(e: MinistryEventView, ctx: { viewer: PlannerViewer; people: readonly JovenesPerson[]; tokenOf: TokenOf }): PlannerCard {
  const wide = isWide(e);
  const joint = e.audience?.kind === "groups" && e.audience.groups.length > 1;
  return {
    token: meetingToken(e._id),
    rev: e.rev,
    date: e.date,
    heading: eventHeading(e),
    published: e.published,
    time: e.time,
    arrival: e.arrival,
    place: e.place,
    notes: e.notes,
    audience: e.audience,
    kind: e.kind,
    columns: wide ? columnsOf(e) : [],
    awayNames: wide && ctx.viewer.isManager ? awayNames(ctx.people, assignedIds(e), e.date) : [],
    createdByName: joint ? e.createdByName : null,
    createdByMe: e.createdById !== null && e.createdById === ctx.viewer.me,
    canEdit: wide ? ctx.viewer.isManager : canEditGroupEvent(e, ctx.viewer),
    form: wide
      ? wireSaturdayForm(saturdayForm(e.date, e), e, ctx.tokenOf)
      : groupEventForm(e.date, ctx.viewer, e),
  };
}

/**
 * The planner's month. `events`: the month's meetings read in EDITOR mode for this reader; `people`: the roster
 * (with `away` only when the reader is a Jóvenes admin, D1 — the read module decides that, not this function).
 */
export function buildPlannerBody(
  events: readonly MinistryEventView[],
  people: readonly JovenesPerson[],
  opts: { month: string; today: string; viewer: PlannerViewer; tokenOf: TokenOf },
): PlannerBody {
  const { month, today, viewer, tokenOf } = opts;
  const { from, to } = monthRange(month);
  const inMonth = events.filter((e) => e.date >= from && e.date <= to);
  const rows = saturdayRows(month, inMonth);
  const groups = groupEvents(month, inMonth);
  const ctx = { viewer, people, tokenOf };
  const defaultDate = month === today.slice(0, 7) ? today : `${month}-01`;
  return {
    month,
    title: monthTitle(month),
    lede: plannerLede(month, rows, groups),
    today,
    prev: shiftMonth(month, -1),
    next: shiftMonth(month, 1),
    viewer: {
      isManager: viewer.isManager,
      canCreateGroup: canCreateGroupEvent(viewer),
      led: [...viewer.led],
      groups: JOVENES_GROUPS.map((g) => ({ id: g.id, name: g.name, monogram: groupMonogram(g.name) })),
    },
    saturdays: rows.map((r) => ({ date: r.date, meetings: r.events.map((e) => cardOf(e, ctx)) })),
    groupMeetings: groups.map((e) => cardOf(e, ctx)),
    map: [...inMonth]
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      .map((e) => ({ date: e.date, audience: e.audience, published: e.published })),
    whatsapp: whatsappRoster(month, rows),
    people: people.map((p) => ({
      token: tokenOf(p.id),
      name: p.name,
      groups: [...p.groups],
      ...(p.away && p.away.length > 0 ? { away: [...p.away] } : {}),
    })),
    newSaturday: wireSaturdayForm(saturdayForm(defaultDate), null, tokenOf),
    newGroup: groupEventForm(defaultDate, viewer),
    classesHref: `/jovenes/admin?mes=${month}`,
  };
}

// ── The program read (D3) ────────────────────────────────────────────────────────────────────────────

export type ProgramBody = {
  token: string;
  rev: string | null;
  date: string;
  dayTitle: string;
  name: string | null;
  lines: WireLine[];
  /**
   * Each part line's spec as the web's editor reads it (`partSpec`, `musicChip`): how many people it takes (0 =
   * Plática, given by «Comparte») and what its responsable already filled, in the web's words — so the phone
   * keeps no copy of the parts table.
   */
  parts: Array<{ part: string; people: 0 | 1 | 2; filled: string | null }>;
  /**
   * Every step in the meeting's order (ADR-0104): `part-<id>`, Alabanza included, or `line-<i>` for the free line at
   * `i` of `lines`. An app that knows it sends the refs back as `order`; one from before ignores it and sends none.
   */
  steps: ProgramStep[];
  speakers: string[];
  people: Array<{ token: string; name: string; groups: string[] }>;
  max: number;
};

/** May this reader open the program editor on this meeting (the web's card rule, no date cut, D3)? */
export function opensProgram(e: MinistryEventView, isManager: boolean): boolean {
  return showsProgramEditor(e, isManager);
}

export function buildProgramBody(e: MinistryEventView, people: readonly JovenesPerson[], tokenOf: TokenOf): ProgramBody {
  const form = programForm(e.program, hasFixedProgram(e));
  const parts: ProgramBody["parts"] = [];
  for (const l of form) {
    const spec = partSpec(l.part);
    if (!spec) continue;
    const chip = musicChip(l.part, l.music);
    const filled = [l.note.trim(), l.helpers.trim() ? `Apoyan: ${l.helpers.trim()}` : "", chip ?? ""].filter(Boolean);
    parts.push({ part: spec.id, people: spec.people, filled: filled.length ? filled.join(" · ") : null });
  }
  return {
    token: meetingToken(e._id),
    rev: e.rev,
    date: e.date,
    dayTitle: dayTitle(e.date),
    name: eventName(e) ?? audienceLabel(e.audience),
    lines: wireLines(form, e, tokenOf),
    parts,
    steps: programSteps(e, form),
    speakers: e.seats.filter((s) => s.role === PLATICA_SEAT && s.name).map((s) => s.name as string),
    people: people.map((p) => ({ token: tokenOf(p.id), name: p.name, groups: [...p.groups] })),
    max: PROGRAM_MAX_LINES,
  };
}

// ── Wire → the web's forms (D4 steps 1–2) ────────────────────────────────────────────────────────────

/** The seat roles the writer knows; it re-checks every one (`parseSeats`). */
const ROLES = ["encargado", "apoyo", "comparte"];
/** The writer's seat cap (`LIMITS.seats`); it re-checks. */
const MAX_SEATS = 6;
/**
 * A belt against a huge payload, never a length rule: the writer owns every limit and trims first (A10), so the
 * door never refuses a text the web would accept.
 */
const MAX_TEXT = 4000;

export type ParseError = { error: "invalid_body" | "invalid_member" };
type IdOf = (token: string) => string | null;

const plain = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const text = (x: unknown): x is string => typeof x === "string" && x.length <= MAX_TEXT;
const textOrNull = (x: unknown): x is string | null => x === null || text(x);
/** Exactly these keys (the display keys `storedName*` allowed and dropped). */
function keysAre(o: Record<string, unknown>, keys: readonly string[], optional: readonly string[] = []): boolean {
  const all = Object.keys(o);
  return keys.every((k) => Object.hasOwn(o, k)) && all.every((k) => keys.includes(k) || optional.includes(k));
}

class Bad extends Error {
  constructor(readonly code: ParseError["error"]) {
    super(code);
  }
}

function person(x: unknown, idOf: IdOf): string | null {
  if (x === null) return null;
  if (typeof x !== "string") throw new Bad("invalid_body");
  const id = idOf(x);
  if (!id) throw new Bad("invalid_member");
  return id;
}

const SATURDAY_KEYS = ["kind", "date", "time", "arrival", "title", "place", "notes", "published", "picks", "extra"];
const PICK_KEYS = ["key", "member", "name"];
const EXTRA_KEYS = ["key", "role", "member", "name"];
const STORED = ["storedName"];

/** The phone's Saturday form back as the web's `SaturdayForm` with member ids, or why not. */
export function parseSaturdayForm(raw: unknown, idOf: IdOf): SaturdayForm | ParseError {
  try {
    if (!plain(raw) || !keysAre(raw, SATURDAY_KEYS)) throw new Bad("invalid_body");
    if (raw.kind !== "saturday" && raw.kind !== "ministry") throw new Bad("invalid_body");
    for (const k of ["date", "time", "arrival", "title", "place", "notes"]) if (!text(raw[k])) throw new Bad("invalid_body");
    if (typeof raw.published !== "boolean") throw new Bad("invalid_body");
    const picksRaw = raw.picks;
    if (!plain(picksRaw) || !keysAre(picksRaw, SATURDAY_PICKS)) throw new Bad("invalid_body");
    const picks = {} as SaturdayForm["picks"];
    for (const k of SATURDAY_PICKS) {
      const p = picksRaw[k];
      if (!plain(p) || !keysAre(p, PICK_KEYS, STORED)) throw new Bad("invalid_body");
      if (!textOrNull(p.key) || !textOrNull(p.name)) throw new Bad("invalid_body");
      picks[k] = { key: p.key, member: person(p.member, idOf), name: p.name };
    }
    if (!Array.isArray(raw.extra) || raw.extra.length > MAX_SEATS) throw new Bad("invalid_body");
    const extra: SaturdayForm["extra"] = raw.extra.map((x) => {
      if (!plain(x) || !keysAre(x, EXTRA_KEYS, STORED)) throw new Bad("invalid_body");
      if (!text(x.key) || typeof x.role !== "string" || !ROLES.includes(x.role) || !textOrNull(x.name)) throw new Bad("invalid_body");
      return { key: x.key, role: x.role, member: person(x.member, idOf), name: x.name };
    });
    return {
      kind: raw.kind,
      date: raw.date as string,
      time: raw.time as string,
      arrival: raw.arrival as string,
      title: raw.title as string,
      place: raw.place as string,
      notes: raw.notes as string,
      published: raw.published,
      picks,
      extra,
    };
  } catch (err) {
    if (err instanceof Bad) return { error: err.code };
    throw err;
  }
}

const GROUP_KEYS = ["date", "time", "title", "place", "notes", "groups", "published"];

/** The phone's group form back as the web's `GroupEventForm`, or why not (no people on it). */
export function parseGroupForm(raw: unknown): GroupEventForm | ParseError {
  if (!plain(raw) || !keysAre(raw, GROUP_KEYS)) return { error: "invalid_body" };
  for (const k of ["date", "time", "title", "place", "notes"]) if (!text(raw[k])) return { error: "invalid_body" };
  if (typeof raw.published !== "boolean") return { error: "invalid_body" };
  const ids = JOVENES_GROUPS.map((g) => g.id);
  const groups = raw.groups;
  if (!Array.isArray(groups) || groups.length > ids.length || !groups.every((g) => typeof g === "string" && ids.includes(g))) {
    return { error: "invalid_body" };
  }
  return {
    date: raw.date as string,
    time: raw.time as string,
    title: raw.title as string,
    place: raw.place as string,
    notes: raw.notes as string,
    groups: [...(groups as string[])],
    published: raw.published,
  };
}

const LINE_KEYS = ["key", "label", "part", "member", "member2", "note", "music", "helpers"];
const LINE_STORED = ["storedName", "storedName2"];

/**
 * The phone's program lines back as the web's `LineForm`s, or why not. A KEYED part line's `note`, `music` and
 * `helpers` are carried but not judged (A10): `programBody` never sends them and the writer writes the stored ones back.
 */
export function parseLines(raw: unknown, idOf: IdOf): LineForm[] | ParseError {
  try {
    if (!Array.isArray(raw) || raw.length > PROGRAM_MAX_LINES) throw new Bad("invalid_body");
    return raw.map((l): LineForm => {
      if (!plain(l) || !keysAre(l, LINE_KEYS, LINE_STORED)) throw new Bad("invalid_body");
      if (!textOrNull(l.key) || !text(l.label)) throw new Bad("invalid_body");
      const part = l.part === null ? null : partSpec(l.part)?.id;
      if (part === undefined) throw new Bad("invalid_body");
      const member = person(l.member, idOf);
      const member2 = person(l.member2, idOf);
      if (part && l.key) {
        // Carried as sent, never judged: `programBody` reads them only to keep a part line that holds no person
        // but was filled (dropping it would lose the responsable's text), and never sends them for a keyed line.
        const note = typeof l.note === "string" ? l.note : "";
        const helpers = typeof l.helpers === "string" ? l.helpers : "";
        return { key: l.key, label: l.label, part, member, member2, note, music: isPartMusic(l.music) ? l.music : null, helpers };
      }
      if (!text(l.note) || !text(l.helpers)) throw new Bad("invalid_body");
      if (l.music !== null && !isPartMusic(l.music)) throw new Bad("invalid_body");
      return { key: l.key, label: l.label, part, member, member2, note: l.note, music: l.music, helpers: l.helpers };
    });
  } catch (err) {
    if (err instanceof Bad) return { error: err.code };
    throw err;
  }
}

export const isParseError = (x: unknown): x is ParseError => plain(x) && typeof x.error === "string" && Object.keys(x).length === 1;
