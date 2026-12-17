import "server-only";

// «Visto por servicio» (MA1, spec `docs/superpowers/specs/2026-12-13-member-activity-detail-design.md` D6): who
// of the people seated on a service has opened it, and when. Two readers over the same private records:
//
// - the web's `GET /api/admin/service-views?ids=` (`readServiceViews`): member ids, as the web admin already
//   carries them (E5);
// - the iPhone's `GET /api/app/v1/admin/service-views/[roleId]` (`readServiceViewPeople`): the seat holders by
//   name and seat, each keyed by a 16-hex digest, never a member id.
//
// Fail closed (E3): the read token is checked BEFORE any read, because an untokened read of the dotted records
// answers «nobody has seen it» with no error, and that would be shown as true. A missing token, a throwing read
// or a non-array answer throws `ServiceViewsUnavailable`. Role ids travel only as query params (`$ids`,
// `$role`), never interpolated; each must match `ROLE_ID_RE`. A view counts only for a person seated on THAT
// service (`assignedSeatsByRoleQuery`, per role, never the union of all roles).

import { createHash } from "node:crypto";

import { serverClient } from "@/sanity/lib/serverClient";
import { operationalClient } from "@/sanity/lib/operationalClient";
import { assignedSeatsByRoleQuery } from "@/app/utils/notifyTargets";
import { ROLE_TYPES } from "@/app/utils/serviceReadModel";
import { MEMBER_ACTIVITY_TYPE, ROLE_ID_RE } from "@/app/utils/memberActivityModel";
import { priv } from "@/app/utils/memberPrivateGroq";

export class ServiceViewsUnavailable extends Error {
  constructor(reason: string) {
    super(`service views unavailable: ${reason}`);
    this.name = "ServiceViewsUnavailable";
  }
}

/** The most role ids one web call may ask for (the client chunks above it). */
export const SERVICE_VIEWS_IDS_CAP = 40;

export const SERVICE_VIEW_RECORDS_QUERY = `*[_type == "${MEMBER_ACTIVITY_TYPE}" && count(views[role in $ids]) > 0]{ member, "v": views[role in $ids]{ role, lastAt } }`;
export const SERVICE_VIEW_SEATS_QUERY = assignedSeatsByRoleQuery("_id in $ids && _type in $types");

// Spliced after `->`: the dereferenced member's name through priv() (ADR-0095).
const MEMBER_NAME = `{ "v": coalesce(${priv("alias")}, ${priv("member_name")}) }.v`;
export const SERVICE_VIEW_ROLE_QUERY = `*[_id == $role && _type in $types][0]{
  _id,
  "Lead": Lead[]{ "id": _ref, "name": @->${MEMBER_NAME} },
  "BGVs": BGVs[]{ "id": _ref, "name": @->${MEMBER_NAME} },
  "Chorus": Chorus[]{ "id": _ref, "name": @->${MEMBER_NAME} },
  "instruments": instruments[]{ instrument, "id": person._ref, "name": person->${MEMBER_NAME} },
  "foh_team": foh_team[]{ role, "id": person._ref, "name": person->${MEMBER_NAME} }
}`;

interface Fetcher {
  fetch: (query: string, params: Record<string, unknown>) => Promise<unknown>;
}

export interface ServiceViewsDeps {
  /** The private records (read token). */
  records: Fetcher;
  /** Roles and seats (published perspective, the protected-type audit). */
  roles: Fetcher;
  readToken: () => string | undefined;
}

const defaultDeps = (): ServiceViewsDeps => ({
  records: serverClient as unknown as Fetcher,
  roles: operationalClient as unknown as Fetcher,
  readToken: () => process.env.SANITY_API_READ_TOKEN,
});

/** Parses `?ids=a,b,c`: unique, each matching the id rule, 1..40. Null when the list is not acceptable. */
export function parseServiceViewIds(raw: string | null): string[] | null {
  if (typeof raw !== "string") return null;
  const ids = [...new Set(raw.split(",").map((s) => s.trim()).filter(Boolean))];
  if (ids.length === 0 || ids.length > SERVICE_VIEWS_IDS_CAP) return null;
  return ids.every((id) => ROLE_ID_RE.test(id)) ? ids : null;
}

const isIso = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));

async function fetchArray(f: Fetcher, query: string, params: Record<string, unknown>, what: string): Promise<unknown[]> {
  let answer: unknown;
  try {
    answer = await f.fetch(query, params);
  } catch {
    throw new ServiceViewsUnavailable(`${what} read failed`);
  }
  if (!Array.isArray(answer)) throw new ServiceViewsUnavailable(`${what} read was not a list`);
  return answer;
}

/** roleId → memberId → the latest instant that member opened it. Pure. */
export function viewsByRole(records: unknown[]): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  for (const r of records) {
    if (!r || typeof r !== "object") continue;
    const { member, v } = r as { member?: unknown; v?: unknown };
    if (typeof member !== "string" || member === "" || !Array.isArray(v)) continue;
    for (const view of v) {
      if (!view || typeof view !== "object") continue;
      const { role, lastAt } = view as { role?: unknown; lastAt?: unknown };
      if (typeof role !== "string" || !isIso(lastAt)) continue;
      const byMember = out.get(role) ?? new Map<string, string>();
      const prev = byMember.get(member);
      if (!prev || Date.parse(lastAt) > Date.parse(prev)) byMember.set(member, lastAt);
      out.set(role, byMember);
    }
  }
  return out;
}

/** roleId → the member ids on its five seats. Pure. */
export function seatHoldersByRole(seats: unknown[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const s of seats) {
    if (!s || typeof s !== "object") continue;
    const { _id, members } = s as { _id?: unknown; members?: unknown };
    if (typeof _id !== "string") continue;
    out.set(_id, new Set((Array.isArray(members) ? members : []).filter((m): m is string => typeof m === "string")));
  }
  return out;
}

export type ServiceViewsAnswer = { views: Record<string, Record<string, { lastAt: string }>> };

/** The web read: for each asked role, the views of the people seated on it (D6). */
export async function readServiceViews(ids: string[], deps: ServiceViewsDeps = defaultDeps()): Promise<ServiceViewsAnswer> {
  if (!deps.readToken()) throw new ServiceViewsUnavailable("SANITY_API_READ_TOKEN is not set");
  const [records, seats] = await Promise.all([
    fetchArray(deps.records, SERVICE_VIEW_RECORDS_QUERY, { ids }, "records"),
    fetchArray(deps.roles, SERVICE_VIEW_SEATS_QUERY, { ids, types: [...ROLE_TYPES] }, "seats"),
  ]);
  const byRole = viewsByRole(records);
  const holders = seatHoldersByRole(seats);
  const views: ServiceViewsAnswer["views"] = {};
  for (const id of ids) {
    const seated = holders.get(id);
    if (!seated) continue; // not a service (or deleted): nothing to show
    const row: Record<string, { lastAt: string }> = {};
    for (const [member, lastAt] of byRole.get(id) ?? []) {
      if (seated.has(member)) row[member] = { lastAt };
    }
    views[id] = row;
  }
  return { views };
}

export interface ServiceViewPerson {
  key: string;
  name: string;
  seat: string;
  seenAt: string | null;
}

type SeatPerson = { id?: unknown; name?: unknown };
type RoleSeats = {
  _id?: unknown;
  Lead?: SeatPerson[] | null;
  BGVs?: SeatPerson[] | null;
  Chorus?: SeatPerson[] | null;
  instruments?: (SeatPerson & { instrument?: unknown })[] | null;
  foh_team?: (SeatPerson & { role?: unknown })[] | null;
};

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

/** A seat holder's key on the wire: a digest of the service and the member, never the member id. */
export function serviceViewKey(roleId: string, memberId: string): string {
  return createHash("sha256").update(`service-view:${roleId}:${memberId}`).digest("hex").slice(0, 16);
}

/**
 * The people on a role's five seats, one row per person (seats joined in `seatLabel`'s order: Lead, the
 * instruments, FOH, BGV, Coro), with the instant each opened it. Pure.
 */
export function serviceViewPeople(roleId: string, role: RoleSeats, views: Map<string, string>): ServiceViewPerson[] {
  const order: string[] = [];
  const people = new Map<string, { name: string; seats: string[] }>();
  const add = (p: SeatPerson | null | undefined, seat: string | null) => {
    const id = p ? text(p.id) : null;
    const name = p ? text(p.name) : null;
    if (!id || !name) return; // an empty seat, or a dangling reference, is not a person
    const row = people.get(id) ?? { name, seats: [] };
    if (!people.has(id)) order.push(id);
    if (seat && !row.seats.includes(seat)) row.seats.push(seat);
    people.set(id, row);
  };
  const list = <T,>(v: T[] | null | undefined): T[] => (Array.isArray(v) ? v : []);
  list(role.Lead).forEach((p) => add(p, "Lead"));
  list(role.instruments).forEach((p) => add(p, p ? text(p.instrument) : null));
  list(role.foh_team).forEach((p) => {
    const r = p ? text(p.role) : null;
    add(p, r ? `FOH: ${r}` : "FOH");
  });
  list(role.BGVs).forEach((p) => add(p, "BGV"));
  list(role.Chorus).forEach((p) => add(p, "Coro"));
  return order.map((id) => {
    const row = people.get(id)!;
    return { key: serviceViewKey(roleId, id), name: row.name, seat: row.seats.join(" · "), seenAt: views.get(id) ?? null };
  });
}

/** The iPhone read: null when `roleId` is not a service document. */
export async function readServiceViewPeople(
  roleId: string,
  deps: ServiceViewsDeps = defaultDeps(),
): Promise<ServiceViewPerson[] | null> {
  if (!ROLE_ID_RE.test(roleId)) return null;
  if (!deps.readToken()) throw new ServiceViewsUnavailable("SANITY_API_READ_TOKEN is not set");
  let role: unknown;
  try {
    role = await deps.roles.fetch(SERVICE_VIEW_ROLE_QUERY, { role: roleId, types: [...ROLE_TYPES] });
  } catch {
    throw new ServiceViewsUnavailable("role read failed");
  }
  if (role === null || role === undefined) return null;
  if (typeof role !== "object") throw new ServiceViewsUnavailable("role read was not a document");
  const records = await fetchArray(deps.records, SERVICE_VIEW_RECORDS_QUERY, { ids: [roleId] }, "records");
  return serviceViewPeople(roleId, role as RoleSeats, viewsByRole(records).get(roleId) ?? new Map());
}
