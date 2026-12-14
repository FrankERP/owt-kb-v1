// MA1 (spec `docs/superpowers/specs/2026-12-13-member-activity-detail-design.md` D1, D2.3): the PURE model of a
// member's private activity record, `memberActivity.<sha256hex(memberId)>`. No client, no I/O: the writer
// (`memberActivityCommit.ts`) reads, calls `nextMemberActivity`, and writes what it returns.
//
// The record answers three questions an admin asks (which days, which services, when availability last
// changed) and one the member answers once (the notice). Each list is capped, newest first, so the record stays
// small and old activity ages out on its own (D9).
//
// MA2 (spec `docs/superpowers/specs/2026-12-13-member-activity-avisos-design.md` D1, D2, D4): the caps keep about
// a year (for the year summary); three notice fields record when each aviso was opened one by one
// (`noticeReads`), each «Marcar todo» (`noticeMarks`, per origin) and since when this writer has recorded on each
// origin (`noticeTrackingSince`); `noticeSeenVersion` says which words of the notice the member dismissed.

import { createHash } from "node:crypto";

import type { OriginKey } from "@/app/utils/noticeOriginKey";

export const MEMBER_ACTIVITY_TYPE = "memberActivity";
export const MEMBER_ACTIVITY_ID_PREFIX = "memberActivity.";

/** Days kept per surface (MA2 D1: a year and a bit, for the year summary). */
export const ACTIVITY_DAYS_CAP = 400;
/** Services kept, newest `lastAt` first. */
export const ACTIVITY_VIEWS_CAP = 400;
/** Availability changes kept. */
export const ACTIVITY_AVAILABILITY_CAP = 200;
/** MA2 D2: avisos opened one by one, kept (newest first). */
export const NOTICE_READS_CAP = 1000;
/** MA2 D2: «Marcar todo» marks kept per origin. */
export const NOTICE_MARKS_PER_ORIGIN_CAP = 400;
/** MA2 D2: notice entries older than this are cut on every write. */
export const NOTICE_ENTRY_KEEP_DAYS = 400;
const NOTICE_ENTRY_KEEP_MS = NOTICE_ENTRY_KEEP_DAYS * 24 * 60 * 60 * 1000;
/** MA2 D1: a mark that adds nothing and arrives within this of the newest one is not stored (a double tap). */
export const NOTICE_MARK_REPEAT_MS = 60 * 1000;
/** MA2 D4: the notice's words now; a client that shows them sends this version. */
export const ACTIVITY_NOTICE_VERSION = 2;
/** A repeat view of the same service on the same surface inside this window writes nothing. */
export const VIEW_REFRESH_MS = 30 * 60 * 1000;

/** A role id the writer accepts: no dot, so never a `drafts.*` or a private id. */
export const ROLE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

/** MA2 D2: an aviso id the writer keeps (the avisos' id prefix and a UUID). */
export const NOTICE_ID_RE = /^memberNotice\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const ORIGIN_KEY_WORDS: readonly OriginKey[] = ["production", "preview", "local"];

export type ActivitySurface = "web" | "app";

export interface ActivityView {
  _key: string;
  role: string;
  firstAt: string;
  lastAt: string;
  web: boolean;
  app: boolean;
}

/** MA2 D2: the first time an aviso was opened one by one. */
export interface NoticeReadEntry {
  _key: string;
  notice: string;
  at: string;
}

/** MA2 D2: the first time this writer recorded on an origin. */
export interface NoticeTrackingEntry {
  _key: string;
  origin: OriginKey;
  at: string;
}

/** MA2 D2: one «Marcar todo» (`through` = its cursor, never later than `at`). */
export interface NoticeMarkEntry {
  _key: string;
  origin: OriginKey;
  through: string;
  at: string;
}

/** The writable fields of the record (what the writer sets as a whole). */
export interface MemberActivityFields {
  member: string;
  webDays: string[];
  appDays: string[];
  views: ActivityView[];
  availabilityChanges: string[];
  noticeSeenAt: string | null;
  noticeSeenVersion: number | null;
  noticeReads: NoticeReadEntry[];
  noticeTrackingSince: NoticeTrackingEntry[];
  noticeMarks: NoticeMarkEntry[];
  updatedAt: string;
}

/** What happened, besides "the member used this surface today" (which every event also records). */
export interface ActivityEvent {
  /** A role id the member opened (the writer checks it is a published worship role first). */
  opened?: string;
  availabilityChanged?: true;
  /** The notice was dismissed: `true` = the first words (version 1), `2` = MA2's (D4). */
  noticeSeen?: true | 2;
  /** MA2 D2: avisos marked read on the phone (ids parsed by `parseMarkRead`) or a «Marcar todo». */
  noticeRead?: { ids: string[] } | { through: string };
  /** MA2 D2: the instant the notice entries carry (absent: the writer's clock). */
  at?: Date;
}

/** `origin` is the writer's deployment key (null: no notice tracking, no mark). */
export type ActivityInput = { surface: ActivitySurface; origin?: OriginKey | null } & ActivityEvent;

function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function memberActivityId(memberId: string): string {
  return `${MEMBER_ACTIVITY_ID_PREFIX}${sha256Hex(memberId)}`;
}

export function viewKey(roleId: string): string {
  return sha256Hex(roleId).slice(0, 12);
}

/** MA2 D2: a `noticeReads` entry's key. */
export function noticeReadKey(noticeId: string): string {
  return sha256Hex(noticeId).slice(0, 12);
}

/** MA2 D2: a `noticeMarks` entry's key. */
export function noticeMarkKey(origin: OriginKey, through: string, at: string): string {
  return sha256Hex(`${origin}\0${through}\0${at}`).slice(0, 12);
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

function isOriginKey(value: unknown): value is OriginKey {
  return typeof value === "string" && (ORIGIN_KEY_WORDS as readonly string[]).includes(value);
}

function entries(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((v): v is Record<string, unknown> => !!v && typeof v === "object") : [];
}

/** `noticeReads`: valid ids, one per aviso (the earliest), newest first, capped, nothing older than `cutMs`. */
function normalizeNoticeReads(value: unknown, cutMs: number): NoticeReadEntry[] {
  const byNotice = new Map<string, NoticeReadEntry>();
  for (const r of entries(value)) {
    if (typeof r.notice !== "string" || !NOTICE_ID_RE.test(r.notice)) continue;
    const ms = finiteMs(r.at);
    if (ms === null || ms <= cutMs) continue;
    const prior = byNotice.get(r.notice);
    if (prior && Date.parse(prior.at) <= ms) continue;
    byNotice.set(r.notice, { _key: noticeReadKey(r.notice), notice: r.notice, at: r.at as string });
  }
  return [...byNotice.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, NOTICE_READS_CAP);
}

/** `noticeTrackingSince`: one entry per origin key (the earliest). */
function normalizeTracking(value: unknown): NoticeTrackingEntry[] {
  const byOrigin = new Map<OriginKey, NoticeTrackingEntry>();
  for (const r of entries(value)) {
    if (!isOriginKey(r.origin)) continue;
    const ms = finiteMs(r.at);
    if (ms === null) continue;
    const prior = byOrigin.get(r.origin);
    if (prior && Date.parse(prior.at) <= ms) continue;
    byOrigin.set(r.origin, { _key: r.origin, origin: r.origin, at: r.at as string });
  }
  return ORIGIN_KEY_WORDS.flatMap((o) => (byOrigin.has(o) ? [byOrigin.get(o)!] : []));
}

/** `noticeMarks`: valid, unique, newest first, at most 400 per origin, nothing older than `cutMs`. */
function normalizeMarks(value: unknown, cutMs: number): NoticeMarkEntry[] {
  const seen = new Set<string>();
  const valid: NoticeMarkEntry[] = [];
  for (const r of entries(value)) {
    if (!isOriginKey(r.origin)) continue;
    const atMs = finiteMs(r.at);
    const throughMs = finiteMs(r.through);
    if (atMs === null || throughMs === null || atMs <= cutMs || throughMs > atMs) continue;
    const key = noticeMarkKey(r.origin, r.through as string, r.at as string);
    if (seen.has(key)) continue;
    seen.add(key);
    valid.push({ _key: key, origin: r.origin, through: r.through as string, at: r.at as string });
  }
  valid.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const perOrigin = new Map<OriginKey, number>();
  return valid.filter((m) => {
    const n = perOrigin.get(m.origin) ?? 0;
    perOrigin.set(m.origin, n + 1);
    return n < NOTICE_MARKS_PER_ORIGIN_CAP;
  });
}

function seenVersion(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

/**
 * A stored record (or null) read as clean fields. Unknown shapes never throw. With `nowMs`, notice entries
 * older than 400 days are cut (the writer passes it; a reader projects its own window).
 */
export function readActivityFields(memberId: string, doc: unknown, nowMs?: number): Omit<MemberActivityFields, "updatedAt"> {
  const d = doc && typeof doc === "object" ? (doc as Record<string, unknown>) : {};
  const cutMs = nowMs === undefined ? -Infinity : nowMs - NOTICE_ENTRY_KEEP_MS;
  return {
    member: memberId,
    webDays: normalizeDays(d.webDays),
    appDays: normalizeDays(d.appDays),
    views: normalizeViews(d.views),
    availabilityChanges: normalizeInstants(d.availabilityChanges, ACTIVITY_AVAILABILITY_CAP),
    noticeSeenAt: finiteMs(d.noticeSeenAt) === null ? null : (d.noticeSeenAt as string),
    noticeSeenVersion: seenVersion(d.noticeSeenVersion),
    noticeReads: normalizeNoticeReads(d.noticeReads, cutMs),
    noticeTrackingSince: normalizeTracking(d.noticeTrackingSince),
    noticeMarks: normalizeMarks(d.noticeMarks, cutMs),
  };
}

/** MA2 D4: which words the member dismissed: `noticeSeenVersion`, else 1 with `noticeSeenAt`, else 0. */
export function storedNoticeVersion(fields: { noticeSeenAt: string | null; noticeSeenVersion: number | null }): number {
  if (fields.noticeSeenVersion !== null) return fields.noticeSeenVersion;
  return fields.noticeSeenAt !== null ? 1 : 0;
}

/** MA2 D4: should a client that shows `version`'s words show the notice? */
export function noticeShownFor(stored: number, version: 1 | 2): boolean {
  return version === 1 ? stored === 0 : stored < ACTIVITY_NOTICE_VERSION;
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
  const nowMs = Date.parse(nowIso);
  const cur = readActivityFields(memberId, prev, nowMs);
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
  let noticeSeenVersion = cur.noticeSeenVersion;
  if (input.noticeSeen === true || input.noticeSeen === 2) {
    if (noticeSeenAt === null) {
      noticeSeenAt = nowIso;
      changed = true;
    }
    // Version 1 (an older client) never sets the version: it showed the first words (D4).
    if (input.noticeSeen === 2 && storedNoticeVersion({ noticeSeenAt: cur.noticeSeenAt, noticeSeenVersion }) < 2) {
      noticeSeenVersion = 2;
      changed = true;
    }
  }

  const eventAt = input.at instanceof Date && Number.isFinite(input.at.getTime()) ? input.at.toISOString() : nowIso;

  // MA2 D2: since when this writer records on this origin (set once, on any event; never after the event's
  // own instant, so the first mark it records is covered by it).
  const origin = isOriginKey(input.origin) ? input.origin : null;
  let noticeTrackingSince = cur.noticeTrackingSince;
  if (origin !== null && !noticeTrackingSince.some((t) => t.origin === origin)) {
    const since = Date.parse(eventAt) < nowMs ? eventAt : nowIso;
    noticeTrackingSince = normalizeTracking([...noticeTrackingSince, { origin, at: since }]);
    changed = true;
  }

  let noticeReads = cur.noticeReads;
  let noticeMarks = cur.noticeMarks;
  const read = input.noticeRead;
  if (read && "ids" in read && Array.isArray(read.ids)) {
    const known = new Set(noticeReads.map((r) => r.notice));
    const fresh = read.ids.filter((id) => typeof id === "string" && NOTICE_ID_RE.test(id) && !known.has(id));
    if (fresh.length > 0) {
      noticeReads = normalizeNoticeReads(
        [...[...new Set(fresh)].map((notice) => ({ notice, at: eventAt })), ...noticeReads],
        nowMs - NOTICE_ENTRY_KEEP_MS,
      );
      changed = true;
    }
  } else if (read && "through" in read && origin !== null) {
    const throughMs = finiteMs(read.through);
    if (throughMs !== null) {
      const atMs = Date.parse(eventAt);
      const through = throughMs > atMs ? eventAt : new Date(throughMs).toISOString();
      const newest = noticeMarks.find((m) => m.origin === origin);
      const repeat =
        newest !== undefined &&
        !(Date.parse(through) > Date.parse(newest.through)) &&
        Math.abs(atMs - Date.parse(newest.at)) < NOTICE_MARK_REPEAT_MS;
      if (!repeat) {
        noticeMarks = normalizeMarks(
          [{ origin, through, at: eventAt }, ...noticeMarks],
          nowMs - NOTICE_ENTRY_KEEP_MS,
        );
        changed = true;
      }
    }
  }
  if (!changed) return null;
  return {
    member: memberId,
    webDays: daysKey === "webDays" ? days : cur.webDays,
    appDays: daysKey === "appDays" ? days : cur.appDays,
    views,
    availabilityChanges,
    noticeSeenAt,
    noticeSeenVersion,
    noticeReads,
    noticeTrackingSince,
    noticeMarks,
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
