// The iPhone's «Copiar la banda» (N-SV1, spec docs/superpowers/specs/2026-12-10-native-services-extras-design.md
// D1–D7, A2–A4, A8, A11): everything after each route's own guard
// (`requireAppSession(request, { needs: "manager" })`) for
//
//   GET  /api/app/v1/admin/band-copy/[roleId]   this service and every other copyable service in the range (D2)
//   POST /api/app/v1/admin/band-copy            one copy, `{ source: { id, rev }, target: { id, rev } }` (D3)
//
// Both read the admin's access fresh (`freshAdminAccess`: content-editors refused, as the web route).
// The write is the web's: the body goes UNCHANGED to `copyInstruments` (`copyInstrumentsCommit.ts`, the one
// copy writer the web route and the MCP `copy_instruments` call), with deferred notices like the web route.
// The door adds no write, no read before the writer and no retry, and translates the writer's outcome
// (D4) because the writer's own refusal body can carry member ids (`danglingRefs`, `seatClashes[].memberId`).
// No member id crosses either door: seats carry names and states, and `lineup` is a digest (D6).
//
// LOGGING: none here (the writer and its side effects log their own fixed tags).
//
// This module imports `copyInstrumentsCommit`, so it is a delivery-capable import for the SR-verification
// scan and one of the writer's pinned callers (`serviceCommitCallers.test.ts`, `protectedReadAudit.ts`).

import "server-only";

import { createHash } from "node:crypto";

import type { AppSession } from "@/app/appAuth/requireAppSession";
import { freshAdminAccess } from "@/app/appAuth/freshAdmin";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import { kindOfType, serviceLabel } from "@/app/components/admin/v3Services";
import { copyInstruments } from "@/app/utils/copyInstrumentsCommit";
import { isCanonicalDocumentId } from "@/app/utils/roleWriteRequest";
import { serviceDayKey } from "@/app/utils/serviceReadSelect";
import { bandCopyRolesQuery, canonicalMembersByIdsQuery } from "@/app/utils/serviceReadQueries";
import { compareServiceTime } from "@/app/utils/serviceTime";
import { operationalClient } from "@/sanity/lib/operationalClient";

/** «Traer de otro día» reaches this many days back (D1). */
export const BAND_COPY_DAYS_BACK = 35;
/** The forward edge: the member read's window (`APP_SERVICES_DAYS_AHEAD`, E7). */
export const BAND_COPY_DAYS_AHEAD = 95;

const COPYABLE = new Set(["sunday_role", "saturday_role", "special_role"]);
const WEEKEND = new Set(["sunday_role", "saturday_role"]);

export type BandSeatState = "empty" | "person" | "missing";
export interface BandSeat {
  instrument: string;
  state: BandSeatState;
  name: string | null;
}
export interface BandSide {
  id: string;
  rev: string;
  kind: "sunday" | "saturday" | "special";
  date: string;
  time: string | null;
  title: string;
  published: boolean;
  past: boolean;
  band: BandSeat[];
  people: number;
  missing: number;
  lineup: string;
}

export interface BandCopyRow {
  _id?: unknown;
  _rev?: unknown;
  _type?: unknown;
  service_name?: unknown;
  time?: unknown;
  day?: unknown;
  published?: unknown;
  instruments?: unknown;
}

interface MemberRow {
  _id?: unknown;
  alias?: unknown;
  member_name?: unknown;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

/** `YYYY-MM-DD` plus `days`, by UTC-noon string math (no clock skew). */
export function shiftDay(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days, 12)).toISOString().slice(0, 10);
}

/** D2: the kept range, and the one-day-wider range the GROQ filter reads. */
export function bandCopyRange(today: string): { from: string; to: string; queryFrom: string; queryTo: string } {
  const from = shiftDay(today, -BAND_COPY_DAYS_BACK);
  const to = shiftDay(today, BAND_COPY_DAYS_AHEAD);
  return { from, to, queryFrom: shiftDay(from, -1), queryTo: shiftDay(to, 1) };
}

/** The stored seats an item list carries, non-objects skipped (D6). */
function seatsOf(instruments: unknown): Array<{ instrument: string; ref: string | null }> {
  if (!Array.isArray(instruments)) return [];
  const out: Array<{ instrument: string; ref: string | null }> = [];
  for (const item of instruments) {
    if (!isObj(item)) continue;
    out.push({ instrument: typeof item.instrument === "string" ? item.instrument : "", ref: str(item.ref) });
  }
  return out;
}

/** D6: SHA-256 of `[[instrument, ref], …]` over the stored order, first 16 hex. */
export function bandLineup(instruments: unknown): string {
  const pairs = seatsOf(instruments).map((s) => [s.instrument, s.ref ?? ""]);
  return createHash("sha256").update(JSON.stringify(pairs)).digest("hex").slice(0, 16);
}

function memberName(row: MemberRow): string {
  return str(typeof row.alias === "string" ? row.alias.trim() : null) ?? str(typeof row.member_name === "string" ? row.member_name.trim() : null) ?? "Sin nombre";
}

function sideOf(row: BandCopyRow, day: string, today: string, members: ReadonlyMap<string, string>): BandSide {
  const type = String(row._type);
  const kind = kindOfType(type) as BandSide["kind"];
  const band: BandSeat[] = seatsOf(row.instruments).map((s) => {
    if (!s.ref) return { instrument: s.instrument, state: "empty", name: null };
    const name = members.get(s.ref);
    return name === undefined
      ? { instrument: s.instrument, state: "missing", name: null }
      : { instrument: s.instrument, state: "person", name };
  });
  return {
    id: String(row._id),
    rev: String(row._rev),
    kind,
    date: day,
    time: typeof row.time === "string" && row.time ? row.time : null,
    title: serviceLabel(kind, day, typeof row.service_name === "string" ? row.service_name : null),
    published: row.published !== false,
    past: day < today,
    band,
    people: band.filter((s) => s.state === "person").length,
    missing: band.filter((s) => s.state === "missing").length,
    lineup: bandLineup(row.instruments),
  };
}

export type BandCopyListing =
  | { ok: true; here: BandSide; others: BandSide[] }
  | { ok: false; status: 404; error: "not_found" }
  | { ok: false; status: 409; error: "ambiguous" };

/** Pure: D2's answer from the role rows and the members the strict read returned. */
export function buildBandCopyListing(
  roleId: string,
  rows: readonly BandCopyRow[],
  members: ReadonlyMap<string, string>,
  today: string,
): BandCopyListing {
  const { from, to } = bandCopyRange(today);
  const kept: Array<{ row: BandCopyRow; day: string }> = [];
  for (const row of rows) {
    if (!isObj(row) || !str(row._id) || !str(row._rev) || !COPYABLE.has(String(row._type))) continue;
    const day = serviceDayKey(row.day);
    if (!day || day < from || day > to) continue;
    kept.push({ row, day });
  }
  // A weekend day with two roles of one type: neither is listed (the member read's rule, E7).
  const weekendCount = new Map<string, number>();
  for (const { row, day } of kept) {
    if (!WEEKEND.has(String(row._type))) continue;
    const k = `${String(row._type)}|${day}`;
    weekendCount.set(k, (weekendCount.get(k) ?? 0) + 1);
  }
  const ambiguous = (row: BandCopyRow, day: string) =>
    WEEKEND.has(String(row._type)) && (weekendCount.get(`${String(row._type)}|${day}`) ?? 0) > 1;

  const hereRow = kept.find((k) => k.row._id === roleId);
  if (!hereRow) return { ok: false, status: 404, error: "not_found" };
  // A past day is not offered at all (404) before its duplicates matter (409).
  if (hereRow.day < today) return { ok: false, status: 404, error: "not_found" };
  if (ambiguous(hereRow.row, hereRow.day)) return { ok: false, status: 409, error: "ambiguous" };

  const others = kept
    .filter((k) => k.row._id !== roleId && !ambiguous(k.row, k.day))
    .map((k) => sideOf(k.row, k.day, today, members))
    .sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      const t = compareServiceTime(a.time, b.time);
      return t !== 0 ? t : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  return { ok: true, here: sideOf(hereRow.row, hereRow.day, today, members), others };
}

function cdmxToday(): string {
  return new Date().toLocaleDateString("sv", { timeZone: "America/Mexico_City" });
}

export interface BandCopyReadDeps {
  today: () => string;
  roles: (from: string, to: string) => Promise<unknown>;
  members: (ids: string[]) => Promise<unknown>;
}

const defaultReadDeps: BandCopyReadDeps = {
  today: cdmxToday,
  roles: (from, to) => {
    const q = bandCopyRolesQuery(from, to);
    return operationalClient.fetch<unknown>(q.query, q.params);
  },
  members: (ids) => {
    const q = canonicalMembersByIdsQuery(ids);
    return operationalClient.fetch<unknown>(q.query, q.params);
  },
};

export async function readAppBandCopy(
  session: AppSession,
  params: Promise<{ roleId: string }>,
  deps: BandCopyReadDeps = defaultReadDeps,
): Promise<Response> {
  const { roleId } = await params;
  // Who first, then what: a caller who is no longer an admin gets 403 whatever id it sends.
  const fresh = await freshAdminAccess(session.sanityId);
  if (!fresh.ok) return fresh.response;
  if (!isCanonicalDocumentId(roleId)) return jsonNoStore({ error: "not_found" }, 404);

  const today = deps.today();
  const range = bandCopyRange(today);
  let rows: unknown;
  try {
    rows = await deps.roles(range.queryFrom, range.queryTo);
  } catch {
    return appUnavailableResponse();
  }
  if (!Array.isArray(rows)) return appUnavailableResponse();

  // ONE strict members read over every seat's ref (E10, the writer's dangling rule).
  const refs = new Set<string>();
  for (const row of rows as BandCopyRow[]) {
    if (!isObj(row)) continue;
    for (const s of seatsOf(row.instruments)) if (s.ref) refs.add(s.ref);
  }
  const members = new Map<string, string>();
  if (refs.size > 0) {
    let memberRows: unknown;
    try {
      memberRows = await deps.members([...refs]);
    } catch {
      return appUnavailableResponse();
    }
    if (!Array.isArray(memberRows)) return appUnavailableResponse();
    for (const m of memberRows as MemberRow[]) {
      if (isObj(m) && typeof m._id === "string") members.set(m._id, memberName(m));
    }
  }

  const listing = buildBandCopyListing(roleId, rows as BandCopyRow[], members, today);
  if (!listing.ok) return jsonNoStore({ error: listing.error }, listing.status);
  return jsonNoStore({ here: listing.here, others: listing.others }, 200);
}

/** D4: the writer's outcome as the phone sees it. Never the writer's own refusal body. */
export function translateBandCopyOutcome(outcome: { ok: boolean; status: number; body: unknown }): { status: number; body: Record<string, unknown> } {
  if (outcome.ok) {
    const copied = isObj(outcome.body) && typeof outcome.body.copied === "number" ? outcome.body.copied : 0;
    return { status: 200, body: { status: "copied", copied } };
  }
  const body = isObj(outcome.body) ? outcome.body : {};
  const code = typeof body.error === "string" ? body.error : "";
  const details = isObj(body.details) ? body.details : {};
  if (code === "stale_revision" || code === "bootstrap_completed_reload") return { status: 409, body: { error: "changed" } };
  if (code === "bootstrap_outcome_unknown") return { status: 409, body: { error: "stuck" } };
  if (code === "invalid_request") {
    const issues = Array.isArray(details.issues) ? details.issues : [];
    if (issues.includes("seat_clash")) {
      const clashes = Array.isArray(details.seatClashes) ? details.seatClashes : [];
      const sentences = clashes
        .map((c) => (isObj(c) && typeof c.sentence === "string" ? c.sentence : null))
        .filter((s): s is string => s !== null);
      return { status: 409, body: { error: "clash", sentences } };
    }
    return { status: 400, body: { error: "invalid" } };
  }
  if (code === "integrity_conflict" && Array.isArray(details.danglingRefs) && details.danglingRefs.length > 0) {
    return { status: 409, body: { error: "dangling", count: details.danglingRefs.length } };
  }
  if (code === "not_found") return { status: 404, body: { error: "not_found" } };
  // Every other conflict, and `integrity_conflict` with other details (A2).
  return { status: 409, body: { error: "blocked" } };
}

export interface BandCopyWriteDeps {
  copy: typeof copyInstruments;
}

const defaultWriteDeps: BandCopyWriteDeps = { copy: copyInstruments };

export async function copyAppBand(
  request: Request,
  session: AppSession,
  deps: BandCopyWriteDeps = defaultWriteDeps,
): Promise<Response> {
  const fresh = await freshAdminAccess(session.sanityId);
  if (!fresh.ok) return fresh.response;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ error: "invalid" }, 400);
  }
  let outcome;
  try {
    outcome = await deps.copy(body, { actorId: session.sanityId });
  } catch {
    // A non-conflict commit failure: the copy may or may not have landed (D7 re-reads).
    return jsonNoStore({ error: "failed" }, 500);
  }
  const answer = translateBandCopyOutcome(outcome);
  return jsonNoStore(answer.body, answer.status);
}
