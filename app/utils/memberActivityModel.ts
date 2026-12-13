// MA1 (spec `docs/superpowers/specs/2026-12-13-member-activity-detail-design.md` D1, D2.3): the PURE model of a
// member's private activity record, `memberActivity.<sha256hex(memberId)>`. No client, no I/O: the writer
// (`memberActivityCommit.ts`) reads, calls `nextMemberActivity`, and writes what it returns.
//
// The record answers three questions an admin asks (which days, which services, when availability last
// changed) and one the member answers once (the notice). Each list is capped, newest first, so the record stays
// small and old activity ages out on its own (D9).

import { createHash } from "node:crypto";

export const MEMBER_ACTIVITY_TYPE = "memberActivity";
export const MEMBER_ACTIVITY_ID_PREFIX = "memberActivity.";

/** Days kept per surface (≈ two months, enough for the 30-day counts). */
export const ACTIVITY_DAYS_CAP = 60;
/** Services kept, newest `lastAt` first. */
export const ACTIVITY_VIEWS_CAP = 60;
/** Availability changes kept. */
export const ACTIVITY_AVAILABILITY_CAP = 10;
/** A repeat view of the same service on the same surface inside this window writes nothing. */
export const VIEW_REFRESH_MS = 30 * 60 * 1000;

/** A role id the writer accepts: no dot, so never a `drafts.*` or a private id. */
export const ROLE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export type ActivitySurface = "web" | "app";

export interface ActivityView {
  _key: string;
  role: string;
  firstAt: string;
  lastAt: string;
  web: boolean;
  app: boolean;
}

/** The writable fields of the record (what the writer sets as a whole). */
export interface MemberActivityFields {
  member: string;
  webDays: string[];
  appDays: string[];
  views: ActivityView[];
  availabilityChanges: string[];
  noticeSeenAt: string | null;
  updatedAt: string;
}

/** What happened, besides "the member used this surface today" (which every event also records). */
export interface ActivityEvent {
  /** A role id the member opened (the writer checks it is a published worship role first). */
  opened?: string;
  availabilityChanged?: true;
  noticeSeen?: true;
}

export type ActivityInput = { surface: ActivitySurface } & ActivityEvent;

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function memberActivityId(memberId: string): string {
  return `${MEMBER_ACTIVITY_ID_PREFIX}${sha256Hex(memberId)}`;
}

export function viewKey(roleId: string): string {
  return sha256Hex(roleId).slice(0, 12);
}

/** The CDMX calendar day of an instant (CLAUDE.md timezone invariant). */
export function cdmxDay(instant: string | Date): string {
  const d = typeof instant === "string" ? new Date(instant) : instant;
  return d.toLocaleDateString("sv", { timeZone: "America/Mexico_City" });
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function finiteMs(value: unknown): number | null {
  if (typeof value !== "string" || value === "") return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** Days, unique, valid, newest first, capped. */
function normalizeDays(value: unknown): string[] {
  const unique = [...new Set(strings(value).filter((d) => DAY_RE.test(d)))];
  return unique.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0)).slice(0, ACTIVITY_DAYS_CAP);
}

function normalizeViews(value: unknown): ActivityView[] {
  if (!Array.isArray(value)) return [];
  const byRole = new Map<string, ActivityView>();
  for (const v of value) {
    if (!v || typeof v !== "object") continue;
    const r = v as Record<string, unknown>;
    if (typeof r.role !== "string" || !ROLE_ID_RE.test(r.role)) continue;
    const firstMs = finiteMs(r.firstAt);
    const lastMs = finiteMs(r.lastAt);
    if (firstMs === null || lastMs === null) continue;
    if (byRole.has(r.role)) continue;
    byRole.set(r.role, {
      _key: viewKey(r.role),
      role: r.role,
      firstAt: r.firstAt as string,
      lastAt: r.lastAt as string,
      web: r.web === true,
      app: r.app === true,
    });
  }
  return [...byRole.values()].sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt)).slice(0, ACTIVITY_VIEWS_CAP);
}

function normalizeInstants(value: unknown, cap: number): string[] {
  return strings(value)
    .filter((v) => finiteMs(v) !== null)
    .sort((a, b) => Date.parse(b) - Date.parse(a))
    .slice(0, cap);
}

/** A stored record (or null) read as clean fields. Unknown shapes never throw. */
export function readActivityFields(memberId: string, doc: unknown): Omit<MemberActivityFields, "updatedAt"> {
  const d = doc && typeof doc === "object" ? (doc as Record<string, unknown>) : {};
  return {
    member: memberId,
    webDays: normalizeDays(d.webDays),
    appDays: normalizeDays(d.appDays),
    views: normalizeViews(d.views),
    availabilityChanges: normalizeInstants(d.availabilityChanges, ACTIVITY_AVAILABILITY_CAP),
    noticeSeenAt: finiteMs(d.noticeSeenAt) === null ? null : (d.noticeSeenAt as string),
  };
}

/**
 * The next field set after `input` at `nowIso`, or null when nothing would change (the write budget, D2.3).
 * Every input marks today on its surface; `opened` adds or refreshes a view; the other two set their field.
 */
export function nextMemberActivity(
  memberId: string,
  prev: unknown,
  input: ActivityInput,
  nowIso: string,
): MemberActivityFields | null {
  const cur = readActivityFields(memberId, prev);
  const nowMs = Date.parse(nowIso);
  const today = cdmxDay(nowIso);
  let changed = prev === null || prev === undefined;

  const daysKey = input.surface === "web" ? "webDays" : "appDays";
  let days = cur[daysKey];
  if (!days.includes(today)) {
    days = normalizeDays([today, ...days]);
    changed = true;
  }

  let views = cur.views;
  if (typeof input.opened === "string") {
    const opened = input.opened;
    const existing = views.find((v) => v.role === opened);
    if (!existing) {
      views = normalizeViews([
        { _key: viewKey(opened), role: opened, firstAt: nowIso, lastAt: nowIso, web: input.surface === "web", app: input.surface === "app" },
        ...views,
      ]);
      changed = true;
    } else {
      const flagged = existing[input.surface];
      const fresh = nowMs - Date.parse(existing.lastAt) < VIEW_REFRESH_MS;
      if (!(flagged && fresh)) {
        const updated: ActivityView = { ...existing, lastAt: nowIso, [input.surface]: true };
        views = normalizeViews([updated, ...views.filter((v) => v.role !== opened)]);
        changed = true;
      }
    }
  }

  let availabilityChanges = cur.availabilityChanges;
  if (input.availabilityChanged === true) {
    availabilityChanges = normalizeInstants([nowIso, ...availabilityChanges], ACTIVITY_AVAILABILITY_CAP);
    changed = true;
  }

  let noticeSeenAt = cur.noticeSeenAt;
  if (input.noticeSeen === true && noticeSeenAt === null) {
    noticeSeenAt = nowIso;
    changed = true;
  }

  if (!changed) return null;
  return {
    member: memberId,
    webDays: daysKey === "webDays" ? days : cur.webDays,
    appDays: daysKey === "appDays" ? days : cur.appDays,
    views,
    availabilityChanges,
    noticeSeenAt,
    updatedAt: nowIso,
  };
}

/** How many of `days` fall in the 30 CDMX days ending today (today included). */
export function daysInLast30(days: string[], todayDay: string): number {
  const end = new Date(`${todayDay}T12:00:00`);
  const start = new Date(end);
  start.setDate(start.getDate() - 29);
  const startDay = start.toISOString().slice(0, 10);
  return days.filter((d) => d >= startDay && d <= todayDay).length;
}
