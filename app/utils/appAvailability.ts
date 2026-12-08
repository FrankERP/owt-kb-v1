import "server-only";

// The native app's «Disponibilidad» answer (A-M5, spec `docs/superpowers/specs/2026-12-08-native-availability-design.md`
// D3, D5): the web tab's panel read (`readConflictPanel`, ADR-0079) plus the matrix the web builds from the
// members and roles reads, in ONE shape the phone draws without wording any Spanish or assembling any write.
//
// Pure over its inputs: the door (`appAvailabilityDoor.ts`) does the reads; this turns ids into person
// tokens (`memberToken(key, "app-availability", id)`, one root for the whole screen so a token is stable
// across reads and serves as list identity), seals each fallback's break keys (`availabilitySeal.ts`), and
// projects the overview. NO member id and NO conflict record id leaves here (`appAvailabilityHygiene.test.ts`).
//
// Each option carries the exact `replacements` the apply door takes back (the phone echoes, never builds);
// an option naming someone the apply door could not reverse (outside the roster and not seated on the
// role) is dropped (A11), so no button answers «El servicio cambió» forever.

import { memberToken } from "@/app/mcp/monthProposals/memberTokens";
import { appliedId, sealWaive } from "@/app/appAuth/availabilitySeal";
import { dateRunParts, type DateRunPart } from "@/app/components/admin/adminRowCopy";
import { normalizeMinistries } from "@/app/ministries";
import type { NoneReason } from "./availabilityConflicts";
import { BLOCKED_COPY, NONE_COPY_PHONE } from "./availabilityCopy";
import type { BlockedReason, PanelConflict, PanelRead } from "./availabilityFixCommit";
import { appAvatarUrl } from "./appServices";
import { serviceLabel } from "./emailServiceLabel";

/** The one token root of this screen (D3). */
export const AVAILABILITY_TOKEN_ROOT = "app-availability";

type RoleKind = "sunday_role" | "saturday_role" | "special_role";

/** A member row: the roster read (`adminMembersQuery`) or the by-id read for a panel-named outsider. */
export interface AvailabilityMemberRow {
  _id: string;
  member_name?: string | null;
  alias?: string | null;
  photoUrl?: string | null;
  ministries?: unknown;
  disabled?: boolean | null;
  unavailableDates?: string[] | null;
  unavailabilityNotes?: Array<{ date?: string | null; note?: string | null }> | null;
}

/** A row of `appAvailabilityRolesQuery` (`serviceReadQueries.ts`). */
export interface AvailabilityRoleRow {
  _id: string;
  _type: RoleKind;
  service_name?: string | null;
  time?: string | null;
  date: string;
  published: boolean;
  lead?: Array<string | null> | null;
  bgv?: Array<string | null> | null;
  coro?: Array<string | null> | null;
  instruments?: Array<{ instrument?: string | null; person?: string | null } | null> | null;
  foh?: Array<{ role?: string | null; person?: string | null } | null> | null;
}

export type SeatCategory = "voz" | "instrumento" | "foh";

export interface ConflictKey { roleId: string; date: string; person: string }
export interface WireSeat { rowId: string; seat: string; to: string | null; movedFrom?: string }
export interface WireReplacement { rowId: string; to: string | null }

export interface AvailabilityAnswer {
  readAt: string;
  blocked: BlockedReason | null;
  blockedMessage?: string;
  counts: { toResolve: number; kept: number };
  people: Record<string, { name: string; photo: string | null }>;
  open: Array<{
    key: ConflictKey;
    roleRev: string;
    recordRev: string | null;
    serviceKind: RoleKind;
    published: boolean;
    service: string;
    note: string | null;
    options: Array<{ replacements: WireReplacement[]; seats: WireSeat[] }>;
    none?: { reason: NoneReason; message: string; seats: Array<{ rowId: string; seat: string }> };
    fallbacks?: Array<{ replacements: WireReplacement[]; seats: WireSeat[]; waive: string; breaks: Array<{ line: string }> }>;
  }>;
  kept: Array<{ key: ConflictKey; recordRev: string; serviceKind: RoleKind; published: boolean; service: string; note: string | null }>;
  applied: Array<{ id: string; service: string; date: string; seats: Array<{ seat: string; fromName: string; toName: string | null }> }>;
  overview: {
    services: Array<{
      roleId: string;
      date: string;
      kind: RoleKind;
      service: string;
      published: boolean;
      editable: boolean;
      assigned: Array<{ person: string; seats: Array<{ label: string; category: SeatCategory }> }>;
      marked: Array<{ person: string; note: string | null; assigned: boolean; kept: boolean }>;
    }>;
    people: Array<{ person: string; marked: Array<{ date: string; note: string | null }>; run: DateRunPart[] }>;
    unassignedUnmarked: Record<string, number>;
  };
}

export interface AvailabilityProjection {
  answer: AvailabilityAnswer;
  /** Options or fallbacks left out (A11 outsiders, D3 over-size seals): logged as counts, never named. */
  dropped: { outsiders: number; oversize: number };
}

const NOBODY = "alguien que ya no está en la lista";
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const displayName = (m: AvailabilityMemberRow | undefined): string | null => (m ? (text(m.alias) ?? text(m.member_name)) : null);
const noteOf = (m: AvailabilityMemberRow | undefined, date: string): string | null =>
  text(m?.unavailabilityNotes?.find((n) => n?.date === date)?.note);
const isActiveWorship = (m: AvailabilityMemberRow) => m.disabled !== true && normalizeMinistries(m.ministries).includes("worship");

/** The next 14 services from `todayIso`, in the query's order (date, time, type, id), as a floor under it. */
export function overviewWindow(rows: readonly AvailabilityRoleRow[], todayIso: string): AvailabilityRoleRow[] {
  const by = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").localeCompare(b ?? "");
  return rows
    .filter((r) => typeof r.date === "string" && r.date.slice(0, 10) >= todayIso)
    .map((r) => ({ ...r, date: r.date.slice(0, 10) }))
    .sort((a, b) => by(a.date, b.date) || by(a.time, b.time) || by(a._type, b._type) || by(a._id, b._id))
    .slice(0, 14);
}

/** The five seats of a role, in board order, with the panel's labels (A7). Null ids dropped. */
export function seatsOf(role: AvailabilityRoleRow): Array<{ id: string; label: string; category: SeatCategory }> {
  const out: Array<{ id: string; label: string; category: SeatCategory }> = [];
  const push = (id: unknown, label: string, category: SeatCategory) => {
    if (typeof id === "string" && id) out.push({ id, label, category });
  };
  for (const id of role.lead ?? []) push(id, "Lead", "voz");
  for (const id of role.bgv ?? []) push(id, "BGV", "voz");
  for (const id of role.coro ?? []) push(id, "Coro", "voz");
  for (const i of role.instruments ?? []) push(i?.person, text(i?.instrument) ?? "Instrumento", "instrumento");
  for (const f of role.foh ?? []) push(f?.person, text(f?.role) ?? "FOH", "foh");
  return out;
}

export function projectAvailability(input: {
  panel: PanelRead;
  /** The roster read with the caller's scope (D5): worship, or every ministry for a live super-admin. */
  roster: readonly AvailabilityMemberRow[];
  /** Panel-named people the roster lacks (the by-id read). */
  outsiders: readonly AvailabilityMemberRow[];
  roles: readonly AvailabilityRoleRow[];
  key: Uint8Array;
  todayIso: string;
  readAt: string;
}): AvailabilityProjection {
  const { panel, key, todayIso } = input;
  const rosterById = new Map(input.roster.map((m) => [m._id, m]));
  const outsiderById = new Map(input.outsiders.map((m) => [m._id, m]));
  const rowOf = (id: string) => rosterById.get(id) ?? outsiderById.get(id);
  const people: AvailabilityAnswer["people"] = {};
  const dropped = { outsiders: 0, oversize: 0 };

  /** The token of `id`, entering it in `people` (name from the rows, else the panel's, else «alguien…»). */
  const tok = (id: string, fallbackName?: string | null): string => {
    const t = memberToken(key, AVAILABILITY_TOKEN_ROOT, id);
    if (!people[t]) {
      const row = rowOf(id);
      people[t] = { name: displayName(row) ?? text(fallbackName) ?? NOBODY, photo: appAvatarUrl(row?.photoUrl) };
    }
    return t;
  };

  // ── Conflicts ────────────────────────────────────────────────────────────
  /** A11: the apply door reverses over the roster plus the role's seated ids. */
  const reversible = (c: PanelConflict, seats: PanelConflict["options"][number]["seats"]) =>
    seats.every((s) => s.to === null || rosterById.has(s.to) || s.to === c.memberId || s.movedFrom !== undefined);
  const wireSeats = (seats: PanelConflict["options"][number]["seats"]) => {
    const wire: WireSeat[] = seats.map((s) => ({
      rowId: s.rowId,
      seat: s.seat,
      to: s.to === null ? null : tok(s.to, s.toName),
      ...(s.movedFrom !== undefined ? { movedFrom: s.movedFrom } : {}),
    }));
    return { seats: wire, replacements: wire.map((s) => ({ rowId: s.rowId, to: s.to })) };
  };

  const open: AvailabilityAnswer["open"] = panel.open.map((c) => {
    const person = tok(c.memberId, c.person);
    const options = c.options.filter((o) => {
      const ok = reversible(c, o.seats);
      if (!ok) dropped.outsiders++;
      return ok;
    }).map((o) => wireSeats(o.seats));
    let fallbacks: NonNullable<AvailabilityAnswer["open"][number]["fallbacks"]> | undefined;
    if (c.fallbacks) {
      fallbacks = [];
      for (const f of c.fallbacks) {
        if (!reversible(c, f.seats)) {
          dropped.outsiders++;
          continue;
        }
        const waive = sealWaive(key, { roleId: c.roleId, rev: c.roleRev, person, keys: f.breaks.map((b) => b.key) });
        if (waive === null) {
          dropped.oversize++;
          continue;
        }
        fallbacks.push({ ...wireSeats(f.seats), waive, breaks: f.breaks.map((b) => ({ line: b.line })) });
      }
    }
    return {
      key: { roleId: c.roleId, date: c.date, person },
      roleRev: c.roleRev,
      recordRev: c.recordRev,
      serviceKind: c.serviceKind,
      published: c.published,
      service: c.service,
      note: noteOf(rowOf(c.memberId), c.date),
      options,
      ...(c.none ? { none: { reason: c.none.reason, message: NONE_COPY_PHONE[c.none.reason], seats: c.none.seats.map((s) => ({ rowId: s.rowId, seat: s.seat })) } } : {}),
      ...(fallbacks && fallbacks.length ? { fallbacks } : {}),
    };
  });

  const kept: AvailabilityAnswer["kept"] = panel.kept.map((k) => ({
    key: { roleId: k.roleId, date: k.date, person: tok(k.memberId, k.person) },
    recordRev: k.recordRev,
    serviceKind: k.serviceKind,
    published: k.published,
    service: k.service,
    note: noteOf(rowOf(k.memberId), k.date),
  }));
  const keptPairs = new Set(panel.blocked ? [] : panel.kept.map((k) => `${k.roleId}|${k.memberId}`));

  // Names only (the panel keeps no ids there, E7): a read-only list.
  const applied: AvailabilityAnswer["applied"] = panel.applied.map((a) => ({
    id: appliedId(key, a.recordId),
    service: a.service,
    date: a.date,
    seats: a.seats.map((s) => ({ seat: s.seat, fromName: s.from, toName: s.to })),
  }));

  // ── Overview: «Fechas» and «Personas» ────────────────────────────────────
  const window = overviewWindow(input.roles, todayIso);
  const currentYear = Number(todayIso.slice(0, 4));
  const marks = new Map(input.roster.map((m) => [m._id, new Set((m.unavailableDates ?? []).filter((d) => typeof d === "string").map((d) => d.slice(0, 10)))]));
  const involved = new Set<string>();
  const unassignedUnmarked: Record<string, number> = {};
  const services: AvailabilityAnswer["overview"]["services"] = window.map((role) => {
    const assignedIds = new Set<string>();
    const grouped = new Map<string, Array<{ label: string; category: SeatCategory }>>();
    for (const s of seatsOf(role)) {
      if (!rosterById.has(s.id)) continue; // D5: a seated member outside the roster has no row here
      assignedIds.add(s.id);
      involved.add(s.id);
      grouped.set(s.id, [...(grouped.get(s.id) ?? []), { label: s.label, category: s.category }]);
    }
    const marked = input.roster
      .filter((m) => marks.get(m._id)?.has(role.date))
      .map((m) => ({
        name: displayName(m) ?? NOBODY,
        row: {
          person: tok(m._id),
          note: noteOf(m, role.date),
          assigned: assignedIds.has(m._id),
          kept: keptPairs.has(`${role._id}|${m._id}`),
        },
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "es"))
      .map((x) => x.row);
    unassignedUnmarked[role._id] = input.roster.filter((m) => isActiveWorship(m) && !assignedIds.has(m._id) && !marks.get(m._id)?.has(role.date)).length;
    return {
      roleId: role._id,
      date: role.date,
      kind: role._type,
      service: serviceLabel({ date: role.date, roleType: role._type, serviceName: role.service_name ?? undefined, serviceTime: role.time ?? undefined }),
      published: role.published !== false,
      editable: role.date >= todayIso,
      assigned: [...grouped].map(([id, seats]) => ({ person: tok(id), seats })),
      marked,
    };
  });

  for (const m of input.roster) if ([...(marks.get(m._id) ?? [])].some((d) => d >= todayIso)) involved.add(m._id);
  const overviewPeople = input.roster
    .filter((m) => involved.has(m._id))
    .map((m) => ({ m, name: displayName(m) ?? NOBODY }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"))
    .map(({ m }) => {
      const dates = [...(marks.get(m._id) ?? [])].filter((d) => d >= todayIso).sort();
      return { person: tok(m._id), marked: dates.map((date) => ({ date, note: noteOf(m, date) })), run: dateRunParts(dates, currentYear) };
    });

  return {
    answer: {
      readAt: input.readAt,
      blocked: panel.blocked,
      ...(panel.blocked ? { blockedMessage: BLOCKED_COPY[panel.blocked] } : {}),
      counts: { toResolve: open.length, kept: kept.length },
      people,
      open,
      kept,
      applied,
      overview: { services, people: overviewPeople, unassignedUnmarked },
    },
    dropped,
  };
}

/** Every member id the panel names (the conflicts' people and every option's takers): the by-id read's input. */
export function panelMemberIds(panel: PanelRead): string[] {
  const ids = new Set<string>();
  for (const c of panel.open) {
    ids.add(c.memberId);
    for (const o of [...c.options, ...(c.fallbacks ?? [])]) for (const s of o.seats) if (s.to) ids.add(s.to);
  }
  for (const k of panel.kept) ids.add(k.memberId);
  return [...ids];
}
