// Who an admin action tells, in one line, said BEFORE the click (Fable review 2026-12-23, point 4).
//
// Pure words over data the screen already holds; it changes nothing about who is told or when. Each
// builder mirrors ONE server rule, and claims only what that rule does:
//  - publish      `notifyRolePublished` (everyone seated, whatever the day) and
//                 `queuePublishedSetlistNotices` (a service with songs also reaches all of worship, ADR-0054;
//                 dropped for a past day);
//  - create+publish `roleCreateCommit`: the seated people, upcoming days only, and never a setlist;
//  - save         `roleUpdateNotice` + `queueRoleNotices` (who enters, leaves or changes seat) and
//                 `serviceMovedPush` (a moved day, or a special's name or time, for those who stay);
//  - delete       `roleDeleteCommit`: everyone seated hears they no longer serve; upcoming days only.
// A count is of people SEATED, never of people reached: each one's notification switches still apply,
// and the words say so.

import { normalizeServiceName } from "@/app/utils/normalizeLabel";

/** One service's seats as plain ids, across the five member-referencing paths. */
export interface ForecastSeats {
  leads: readonly string[];
  bgvs: readonly string[];
  chorus: readonly string[];
  instruments: readonly { label: string; memberId: string }[];
  foh: readonly { label: string; memberId: string }[];
}

interface RoleLike {
  leads: readonly { _id: string }[];
  bgvs: readonly { _id: string }[];
  chorus: readonly { _id: string }[];
  instruments: readonly { instrument: string; person: { _id: string } | null }[];
  foh: readonly { role: string; person: { _id: string } | null }[];
}

export function seatsOfRole(role: RoleLike): ForecastSeats {
  return {
    leads: (role.leads ?? []).map((m) => m._id),
    bgvs: (role.bgvs ?? []).map((m) => m._id),
    chorus: (role.chorus ?? []).map((m) => m._id),
    instruments: (role.instruments ?? []).flatMap((s) => (s.person ? [{ label: s.instrument, memberId: s.person._id }] : [])),
    foh: (role.foh ?? []).flatMap((s) => (s.person ? [{ label: s.role, memberId: s.person._id }] : [])),
  };
}

/** Each seated person's own seats, as one comparable string. */
function seatsByMember(seats: ForecastSeats): Map<string, string> {
  const labels = new Map<string, Set<string>>();
  const add = (id: string, label: string) => {
    if (!id) return;
    labels.set(id, (labels.get(id) ?? new Set()).add(label));
  };
  seats.leads.forEach((id) => add(id, "lead"));
  seats.bgvs.forEach((id) => add(id, "bgv"));
  seats.chorus.forEach((id) => add(id, "coro"));
  seats.instruments.forEach((s) => add(s.memberId, `instrumento:${s.label}`));
  seats.foh.forEach((s) => add(s.memberId, `foh:${s.label}`));
  return new Map([...labels].map(([id, set]) => [id, [...set].sort().join("|")]));
}

export function seatedIds(seats: ForecastSeats): string[] {
  return [...seatsByMember(seats).keys()];
}

function uniqueSeated(services: readonly { seats: ForecastSeats }[]): number {
  return new Set(services.flatMap((s) => seatedIds(s.seats))).size;
}

const seatedWords = (n: number) => (n === 1 ? "a la persona asignada" : `a las ${n} personas asignadas`);
const OWN_SWITCHES = "según los avisos que tenga prendidos cada quien";

export interface PublishForecastService {
  seats: ForecastSeats;
  /** `YYYY-MM-DD`. */
  date: string;
  /** Does it have songs? `null`: the screen cannot tell. */
  hasSongs: boolean | null;
}

/** «Publicar»: one or many drafts in one click. */
export function publishNoticeLine(services: readonly PublishForecastService[], todayIso: string): string {
  const people = uniqueSeated(services);
  const base = people === 0 ? "No hay nadie asignado." : `Avisa ${seatedWords(people)}, ${OWN_SWITCHES}.`;
  const upcoming = services.filter((s) => s.date.slice(0, 10) >= todayIso);
  const withSongs = upcoming.filter((s) => s.hasSongs === true).length;
  if (withSongs > 0) {
    const which =
      services.length === 1
        ? "Ya tiene setlist"
        : withSongs === services.length
          ? "Ya tienen setlist"
          : withSongs === 1
            ? "Uno ya tiene setlist"
            : `${withSongs} ya tienen setlist`;
    return `${base} ${which}: eso también se avisa a todo Alabanza.`;
  }
  if (upcoming.some((s) => s.hasSongs === null)) return `${base} Si ya hay setlist, también se avisa a todo Alabanza.`;
  return people === 0 ? "No hay nadie asignado ni setlist: no se avisa a nadie." : base;
}

/**
 * How many people a publish tells, for its result. `null` when a coming service has, or may have, a setlist: that one
 * also reaches all of Alabanza, whom this screen cannot count.
 */
export function publishTold(services: readonly PublishForecastService[], todayIso: string): number | null {
  if (services.some((s) => s.date.slice(0, 10) >= todayIso && s.hasSongs !== false)) return null;
  return uniqueSeated(services);
}

/** «Crear y publicar»: new services, so nothing is said about a setlist. */
export function createPublishNoticeLine(
  services: readonly { seats: ForecastSeats; date: string }[],
  todayIso: string,
): string {
  const people = uniqueSeated(services.filter((s) => s.date.slice(0, 10) >= todayIso));
  return people === 0 ? "No se avisa a nadie." : `Avisa ${seatedWords(people)}, ${OWN_SWITCHES}.`;
}

/** «Eliminar servicio». */
export function deleteNoticeLine(
  service: { seats: ForecastSeats; date: string; published: boolean },
  todayIso: string,
): string {
  if (!service.published) return "Es un borrador: no se avisa a nadie.";
  if (service.date.slice(0, 10) < todayIso) return "Ya pasó: no se avisa a nadie.";
  const people = seatedIds(service.seats).length;
  if (people === 0) return "No hay nadie asignado: no se avisa a nadie.";
  return people === 1
    ? "La persona asignada recibirá aviso de que ya no participa."
    : `Las ${people} personas asignadas recibirán aviso de que ya no participan.`;
}

export interface SaveForecastChange {
  published: boolean;
  /** The day the save writes. */
  date: string;
  before: ForecastSeats;
  after: ForecastSeats;
  /** The day, or a special's name or time, changed too. */
  moved?: boolean;
}

const MAX_NAMES = 4;

function nameList(ids: readonly string[], nameOf: (id: string) => string): string {
  const names = ids.map(nameOf);
  const shown = names.slice(0, MAX_NAMES);
  const rest = names.length - shown.length;
  if (rest > 0) return `${shown.join(", ")} y ${rest} más`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} y ${shown[shown.length - 1]}` : shown.join("");
}

const joinClauses = (parts: readonly string[]) =>
  parts.length > 1 ? `${parts.slice(0, -1).join(", ")} y ${parts[parts.length - 1]}` : parts.join("");

/**
 * Saving (or copying a band onto) services that members already see: who enters, who leaves and who changes
 * seat. `null` when no changed service is published and upcoming, so nothing needs saying.
 */
export function saveNoticeLine(
  changes: readonly SaveForecastChange[],
  nameOf: (id: string) => string,
  todayIso: string,
): string | null {
  const told = changes.filter((c) => c.published && c.date.slice(0, 10) >= todayIso);
  if (told.length === 0) return null;
  const enters = new Set<string>();
  const leaves = new Set<string>();
  const changesSeat = new Set<string>();
  let movedForSomeone = false;
  for (const change of told) {
    const before = seatsByMember(change.before);
    const after = seatsByMember(change.after);
    for (const [id, seats] of after) {
      if (!before.has(id)) enters.add(id);
      else {
        if (before.get(id) !== seats) changesSeat.add(id);
        if (change.moved) movedForSomeone = true;
      }
    }
    for (const id of before.keys()) if (!after.has(id)) leaves.add(id);
  }
  const clauses = [
    enters.size > 0 ? `a quien entra (${nameList([...enters], nameOf)})` : null,
    leaves.size > 0 ? `a quien sale (${nameList([...leaves], nameOf)})` : null,
    changesSeat.size > 0 ? `a quien cambia de lugar (${nameList([...changesSeat], nameOf)})` : null,
    movedForSomeone ? "del cambio de fecha, hora o nombre a quien sigue en el equipo" : null,
  ].filter((c): c is string => c !== null);
  return clauses.length === 0 ? "Este cambio no avisa a nadie." : `Avisa ${joinClauses(clauses)}.`;
}

/** Whether a stored service's day, or a special's name or time, differs from what would be saved. */
export function serviceMoved(
  before: { _type: string; date: string; service_name?: string | null; time?: string | null },
  after: { date: string; serviceName: string | null; time: string | null },
): boolean {
  if (before.date.slice(0, 10) !== after.date.slice(0, 10)) return true;
  if (before._type !== "special_role") return false;
  return (
    normalizeServiceName(before.service_name) !== normalizeServiceName(after.serviceName) ||
    (before.time ?? null) !== (after.time ?? null)
  );
}
