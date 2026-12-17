import "server-only";

// «Actividad»: who has come in, and when — the ONE read behind the web tab (`GET /api/admin/login-events`)
// and the iPhone's door (`GET /api/app/v1/admin/activity`) (N-A1, spec
// `docs/superpowers/specs/2026-12-10-native-activity-design.md` D2–D4).
//
// Three reads: the members with access (the worship scope unless `all`), every `loginEvent` (private dotted
// ids: the read token), and every app grant on this deployment's origin (`readAppGrantsForActivity`, the
// grant store's one reader: the write token). App USE counts as activity (D3): a grant's `lastRefreshAt`
// (else `createdAt`) is the member's «último uso de la app», and joins `lastActive`. A grant is never an
// access in the history: its sign-in already wrote a `loginEvent` (the app signs in through the web page).
//
// Fail closed (D2, A3): the read token is checked before ANY read; a missing token on either side, a null
// origin, a throwing read or a non-array answer throws `ActivityUnavailable`, never an empty list that would
// paint everyone «Sin actividad».

//
// MA1 (spec `docs/superpowers/specs/2026-12-13-member-activity-detail-design.md` D5) adds, under the same
// fail-closed rules: the private `memberActivity` records (days per surface, services opened, availability
// changes), the service conversations' and the proposals' messages and last edits of the last 90 days, and a
// second read of the roles those name, for the labels. Any of them failing fails the whole tab (a partial
// history would be shown as complete). Roles, proposals and threads go through `operationalClient` (the
// protected-type audit); the records and the login events through `serverClient`.
//
// MA2 (spec `docs/superpowers/specs/2026-12-13-member-activity-avisos-design.md` D1, D3, ADR-0093 addendum): the
// records are read through windows (the counts, the history, the 150-day aviso window), and each WORSHIP row
// carries its Alabanza avisos of this origin (`readNoticeDigests`, the avisos' module, called once here with
// the worship rows only), how many were read and when, and notice lines in the history. A failed digests read
// does not fail the tab: `notices` is null and the history says it misses the avisos.

import { createHash } from "node:crypto";

import { WORSHIP_MEMBER_GROQ_FILTER } from "@/app/ministries";
import { canonicalOrigin } from "@/app/mcp/oauth/origin";
import { readAppGrantsForActivity } from "@/app/appAuth/grantStore";
import { serverClient } from "@/sanity/lib/serverClient";
import { operationalClient } from "@/sanity/lib/operationalClient";
import { ROLE_TYPES } from "@/app/utils/serviceReadModel";
import { serviceLabel } from "@/app/utils/emailServiceLabel";
import {
  NOTICE_MARKS_PER_ORIGIN_CAP,
  cdmxDay,
  daysInLast30,
  readActivityFields,
} from "@/app/utils/memberActivityModel";
import {
  NOTICE_DIGEST_MS,
  NOTICE_RETENTION_MS,
  readNoticeDigests,
  type NoticeDigestItem,
  type NoticeDigests,
} from "@/app/utils/memberNoticeCommit";
import { originKey } from "@/app/utils/noticeOriginKey";
import { accessFromDoc } from "@/app/utils/memberAccess";
import { isMinistryMember } from "@/app/utils/ministryAccess";
import { MEMBER_PHOTO_VALUE, memberFields, priv } from "@/app/utils/memberPrivateGroq";
import { resolveMemberPhotos } from "@/app/utils/memberPhotoUrl";

export class ActivityUnavailable extends Error {
  constructor(reason: string) {
    super(`activity unavailable: ${reason}`);
    this.name = "ActivityUnavailable";
  }
}

/** The latest accesses a row carries (the web's cap since the tab began). */
export const ACTIVITY_EVENTS_CAP = 20;

export interface ActivityEvent {
  _id: string;
  timestamp: string;
  provider: string;
}

/** How far back the history reaches (MA1 D5). */
export const ACTIVITY_HISTORY_DAYS = 90;
/** The most history items a row carries. */
export const ACTIVITY_HISTORY_CAP = 30;

export type ActivityHistoryKind = "login" | "service" | "availability" | "message" | "proposal" | "notice";

/** MA2 D3: notice lines a row's history may hold (the newest), so taps never push the rest out. */
export const ACTIVITY_NOTICE_LINES_CAP = 10;
/** MA2 D3: avisos listed per row (the newest of the last 60 days). */
export const ACTIVITY_NOTICE_ITEMS_CAP = 20;
/** MA2 D3: the push categories, in the order both apps show them. */
export const NOTICE_KINDS = ["assignments", "setlist", "proposals", "reminders"] as const;

/** MA2 D3: one aviso as «Actividad» shows it. `id` = 16 hex of sha256(aviso id), never the Sanity id. */
export interface ActivityNoticeItem {
  id: string;
  kind: string;
  title: string;
  body: string;
  createdAt: string;
  read: boolean;
  /** When it was read: a tap, or the «Marcar todo» that covered it (then «read by then»). Null: no time. */
  readAt: string | null;
  readBy: "tap" | "mark" | null;
}

export interface ActivityNoticeKindCount {
  kind: string;
  total: number;
  read: number;
}

/** MA2 D3: a worship row's avisos (the last 60 days), or `{ app: false }` with no app on this origin. */
export type ActivityNotices =
  | { app: false }
  | { app: true; total: number; read: number; byKind: ActivityNoticeKindCount[]; items: ActivityNoticeItem[] };

/** One line of «Movimientos»: the text is built here once, for both apps. `id` is a 16-hex digest. */
export interface ActivityHistoryItem {
  id: string;
  kind: ActivityHistoryKind;
  at: string;
  text: string;
}

/** One row, as the web panel reads it (D4: no email, no member ref on an event, no grant field). */
export interface ActivityRow {
  _id: string;
  member_name: string;
  alias?: string;
  photoUrl: string | null;
  lastSeen: string | null;
  lastLogin: string | null;
  lastAppUse: string | null;
  lastActive: string | null;
  loginCount: number;
  events: ActivityEvent[];
  /** MA1 D5: days used in the last 30 CDMX days (today included), per surface and in all. */
  webDays30: number;
  appDays30: number;
  activeDays30: number;
  /** When the private record began (null with none): the counts are only from then on. */
  countingSince: string | null;
  availabilityChangedAt: string | null;
  history: ActivityHistoryItem[];
  /** MA2 D3: worship rows only (absent on any other row); null when the digests read failed. */
  notices?: ActivityNotices | null;
  /** MA2 D3: true when the history lacks the notice lines (the digests read failed). */
  historyMissesNotices?: boolean;
}

/** A row before MA1's fields (what `buildActivityRows` computes from N-A1's three reads). */
export type BaseActivityRow = Omit<ActivityRow, "webDays30" | "appDays30" | "activeDays30" | "countingSince" | "availabilityChangedAt" | "history">;

interface MemberRow {
  _id: string;
  member_name: string;
  alias?: string;
  lastSeen?: string | null;
  photoUrl?: string | null;
  role?: string | null;
  ministries?: unknown;
}

interface EventRow {
  _id: string;
  memberId: string;
  provider: string;
  timestamp: string;
}

export interface MemberActivityDeps {
  readToken: () => string | undefined;
  origin: () => string | null;
  members: (all: boolean) => Promise<unknown>;
  events: () => Promise<unknown>;
  grants: (origin: string) => Promise<{ ok: true; grants: { sub: string; lastRefreshAt: string | null; createdAt: string | null }[] } | { ok: false }>;
  /** MA1: every private activity record (MA2: through the windows `params` give). */
  records: (params: ActivityRecordsParams) => Promise<unknown>;
  /** MA2 D3: the worship rows' Alabanza avisos on this origin. */
  noticeDigests: (memberIds: string[], now: Date) => Promise<NoticeDigests>;
  /** MA1: the service conversations' messages since `since`. */
  threads: (since: string) => Promise<unknown>;
  /** MA1: the proposals' messages and last edits since `since`. */
  proposals: (since: string) => Promise<unknown>;
  /** MA1: the roles named above, for the labels. */
  roles: (ids: string[]) => Promise<unknown>;
  now: () => Date;
}

/** MA2 D1: the records query's windows. */
export interface ActivityRecordsParams {
  /** The first CDMX day the 30-day counts can reach (a day early, for safety). */
  daysSince: string;
  /** The history window (90 days). */
  since: string;
  /** The aviso window (150 days). */
  avisoSince: string;
  /** This deployment's origin key ("" with none). */
  originKey: string;
}

export const MEMBER_ACTIVITY_MEMBERS_QUERY =
  // The photo as the member list reads it; `disabled != true`: someone whose access was removed cannot come
  // in, so they are not an answer to «who has not come in». Published documents only: a Studio draft is not a
  // second person. Fields through priv() (ADR-0095); `defaultMemberActivityDeps.members` resolves the photo.
  `*[_type == "teamMembers" && !(_id in path("drafts.**")) && ${priv("disabled")} != true && ${WORSHIP_MEMBER_GROQ_FILTER}] | order(${priv("member_name")} asc) { _id, ${memberFields(["member_name", "alias", "lastSeen", "role", "ministries"])}, "photoUrl": ${MEMBER_PHOTO_VALUE} }`;

export const MEMBER_ACTIVITY_EVENTS_QUERY = `*[_type == "loginEvent"] | order(timestamp desc) {
  _id,
  "memberId": member._ref,
  provider,
  timestamp
}`;

// MA2 D1: only the windows the tab uses (the records keep a year). `availabilityChanges` stays whole: the
// «Disponibilidad actualizada» line is the newest change of all time. `markCount` and `oldestMarkAt` (the writer
// stores marks newest first) say whether this origin's marks reached their cap, and where (D3).
export const MEMBER_ACTIVITY_RECORDS_QUERY = `*[_type == "memberActivity" && _id in path("memberActivity.**")]{
  member,
  "webDays": webDays[@ >= $daysSince],
  "appDays": appDays[@ >= $daysSince],
  "views": views[lastAt > $since],
  availabilityChanges,
  noticeTrackingSince,
  "noticeReads": noticeReads[at > $avisoSince],
  "noticeMarks": noticeMarks[at > $avisoSince],
  "markCount": count(noticeMarks[origin == $originKey]),
  "oldestMarkAt": noticeMarks[origin == $originKey][-1].at,
  "createdAt": _createdAt
}`;

export const MEMBER_ACTIVITY_THREADS_QUERY = `*[_type == "serviceThread" && (pastor_message.at > $since || count(messages[at > $since]) > 0)]{
  _id,
  role_id,
  "messages": messages[at > $since && defined(author._ref)]{ _key, "author": author._ref, at },
  "pastor": pastor_message{ "author": author._ref, at }
}`;

export const MEMBER_ACTIVITY_PROPOSALS_QUERY = `*[_type == "setlistProposal" && (last_edited_at > $since || count(messages[at > $since]) > 0)]{
  _id,
  "role": service_ref._ref,
  "messages": messages[at > $since && defined(author._ref) && kind != "system"]{ _key, "author": author._ref, at },
  "editor": last_edited_by._ref,
  "editedAt": last_edited_at
}`;

export const MEMBER_ACTIVITY_ROLES_QUERY = `*[_id in $ids && _type in $types]{ _id, _type, "date": coalesce(date, week), service_name, time }`;

export const defaultMemberActivityDeps: MemberActivityDeps = {
  readToken: () => process.env.SANITY_API_READ_TOKEN,
  origin: () => canonicalOrigin(),
  members: (all) => serverClient.fetch<unknown>(MEMBER_ACTIVITY_MEMBERS_QUERY, { all }).then((r) => resolveMemberPhotos(r)),
  events: () => serverClient.fetch<unknown>(MEMBER_ACTIVITY_EVENTS_QUERY),
  grants: (origin) => readAppGrantsForActivity(origin),
  records: (params) => serverClient.fetch<unknown>(MEMBER_ACTIVITY_RECORDS_QUERY, { ...params }),
  noticeDigests: (memberIds, now) => readNoticeDigests(memberIds, now),
  threads: (since) => operationalClient.fetch<unknown>(MEMBER_ACTIVITY_THREADS_QUERY, { since }),
  proposals: (since) => operationalClient.fetch<unknown>(MEMBER_ACTIVITY_PROPOSALS_QUERY, { since }),
  roles: (ids) => operationalClient.fetch<unknown>(MEMBER_ACTIVITY_ROLES_QUERY, { ids, types: [...ROLE_TYPES] }),
  now: () => new Date(),
};

// ── MA1: the extra facts each row carries ───────────────────────────────────────────────────────────────

/** A history line's id: 16 hex of sha256 over kind, source document, entry and time (stable across reads). */
export function historyId(kind: ActivityHistoryKind, source: string, entry: string, at: string): string {
  return createHash("sha256").update([kind, source, entry, at].join("\0")).digest("hex").slice(0, 16);
}

const LOGIN_TEXT: Record<string, string> = {
  google: "Entró con Google",
  credentials: "Entró con email y contraseña",
  "google-native": "Entró con Google (app anterior)",
};

/** The facts per member that the extra reads give, before the labels. */
export interface ActivityExtras {
  records: Map<string, ReturnType<typeof readActivityFields> & { createdAt: string | null; markCount: number; oldestMarkAt: string | null }>;
  /** Per member: messages, pastor messages and proposal edits, each with its role. */
  writes: Map<string, { kind: "message" | "pastor" | "proposal"; role: string | null; at: string; source: string; entry: string }[]>;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}

function pushWrite(extras: ActivityExtras, member: unknown, item: ActivityExtras["writes"] extends Map<string, (infer T)[]> ? T : never) {
  const m = str(member);
  if (!m || instant(item.at) === null) return;
  const list = extras.writes.get(m) ?? [];
  list.push(item);
  extras.writes.set(m, list);
}

/** Pure: the extra answers reduced per member (MA1 D5). Malformed entries are skipped, never thrown on. */
export function collectActivityExtras(records: unknown[], threads: unknown[], proposals: unknown[], sinceIso: string): ActivityExtras {
  const extras: ActivityExtras = { records: new Map(), writes: new Map() };
  for (const raw of records) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const member = str(r.member);
    if (!member) continue;
    extras.records.set(member, {
      ...readActivityFields(member, r),
      createdAt: instant(r.createdAt) === null ? null : (r.createdAt as string),
      markCount: typeof r.markCount === "number" && Number.isFinite(r.markCount) ? r.markCount : 0,
      oldestMarkAt: instant(r.oldestMarkAt) === null ? null : (r.oldestMarkAt as string),
    });
  }
  const sinceMs = instant(sinceIso) ?? 0;
  for (const raw of threads) {
    if (!raw || typeof raw !== "object") continue;
    const t = raw as Record<string, unknown>;
    const source = str(t._id);
    if (!source) continue;
    const role = str(t.role_id);
    for (const m of Array.isArray(t.messages) ? t.messages : []) {
      if (!m || typeof m !== "object") continue;
      const msg = m as Record<string, unknown>;
      const at = str(msg.at);
      if (!at) continue;
      pushWrite(extras, msg.author, { kind: "message", role, at, source, entry: str(msg._key) ?? at });
    }
    const pastor = t.pastor && typeof t.pastor === "object" ? (t.pastor as Record<string, unknown>) : null;
    const pastorAt = str(pastor?.at);
    if (pastor && pastorAt && (instant(pastorAt) ?? 0) > sinceMs) {
      pushWrite(extras, pastor.author, { kind: "pastor", role, at: pastorAt, source, entry: "pastor_message" });
    }
  }
  for (const raw of proposals) {
    if (!raw || typeof raw !== "object") continue;
    const p = raw as Record<string, unknown>;
    const source = str(p._id);
    if (!source) continue;
    const role = str(p.role);
    for (const m of Array.isArray(p.messages) ? p.messages : []) {
      if (!m || typeof m !== "object") continue;
      const msg = m as Record<string, unknown>;
      const at = str(msg.at);
      if (!at) continue;
      pushWrite(extras, msg.author, { kind: "message", role, at, source, entry: str(msg._key) ?? at });
    }
    const editedAt = str(p.editedAt);
    if (editedAt && (instant(editedAt) ?? 0) > sinceMs) {
      pushWrite(extras, p.editor, { kind: "proposal", role, at: editedAt, source, entry: "last_edited" });
    }
  }
  return extras;
}

/** Every role id the extras name (views since `since`, messages, edits), for the label read. */
export function roleIdsOf(extras: ActivityExtras, sinceIso: string): string[] {
  const sinceMs = instant(sinceIso) ?? 0;
  const ids = new Set<string>();
  for (const rec of extras.records.values()) {
    for (const v of rec.views) if ((instant(v.firstAt) ?? 0) > sinceMs) ids.add(v.role);
  }
  for (const list of extras.writes.values()) for (const w of list) if (w.role) ids.add(w.role);
  return [...ids].sort();
}

/** Pure: role id → «Domingo 15 dic» (a special adds its name and time), from the label read's answer. */
export function roleLabels(roles: unknown[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const raw of roles) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const id = str(r._id);
    const date = str(r.date);
    if (!id || !date) continue;
    out.set(
      id,
      serviceLabel({
        date: date.slice(0, 10),
        roleType: str(r._type),
        serviceName: str(r.service_name) ?? undefined,
        serviceTime: str(r.time) ?? undefined,
      }),
    );
  }
  return out;
}

function lineFor(kind: "service" | "message" | "pastor" | "proposal", label: string | undefined): string {
  if (kind === "service") return label ? `Abrió el servicio: ${label}` : "Abrió un servicio que ya se borró";
  if (kind === "pastor") return label ? `Puso el mensaje del pastor: ${label}` : "Puso el mensaje del pastor de un servicio que ya se borró";
  if (kind === "proposal") return label ? `Editó la propuesta de setlist: ${label}` : "Editó la propuesta de setlist de un servicio que ya se borró";
  return label ? `Escribió en el servicio: ${label}` : "Escribió en un servicio que ya se borró";
}

// ── MA2: avisos ─────────────────────────────────────────────────────────────────────────────────────────

/** A worship row's notice input: its digest items (null when the read failed), whether it has the app here. */
export interface RowNoticeInput {
  items: NoticeDigestItem[] | null;
  app: boolean;
  originKey: string | null;
}

type ActivityRecord = ActivityExtras["records"] extends Map<string, infer R> ? R : never;

export interface NoticeReadResolution {
  readAt: string;
  readBy: "tap" | "mark";
  /** The mark credited (when `readBy` is "mark"). */
  markKey: string | null;
}

/** 16 hex of sha256: the id both apps see for an aviso. */
export function noticeItemId(noticeId: string): string {
  return createHash("sha256").update(noticeId).digest("hex").slice(0, 16);
}

/**
 * Pure (MA2 D3): when each aviso was read. The earliest of its tap entry and each covering mark of this origin
 * (`through ≥ createdAt`, `at ≥ createdAt`, `createdAt > at − 60 days`). A mark counts only for an aviso created at
 * or after that origin's `noticeTrackingSince`, and, once that origin's marks reached their cap, never for an
 * aviso older than the oldest stored mark (a fallen-off mark may have read it first). A tap always counts.
 */
export function resolveNoticeReads(
  items: readonly NoticeDigestItem[],
  rec: ActivityRecord | undefined,
  originKey: string | null,
): Map<string, NoticeReadResolution> {
  const out = new Map<string, NoticeReadResolution>();
  if (!rec) return out;
  const taps = new Map(rec.noticeReads.map((r) => [r.notice, r.at]));
  const tracking = originKey ? rec.noticeTrackingSince.find((t) => t.origin === originKey) : undefined;
  const trackingMs = tracking ? instant(tracking.at) : null;
  const marks = originKey ? rec.noticeMarks.filter((m) => m.origin === originKey) : [];
  const capped = rec.markCount >= NOTICE_MARKS_PER_ORIGIN_CAP;
  const oldestMs = capped ? instant(rec.oldestMarkAt) : null;
  for (const n of items) {
    const created = instant(n.createdAt);
    if (created === null) continue;
    let best: NoticeReadResolution | null = null;
    let bestMs = Infinity;
    const tapAt = taps.get(n.id);
    const tapMs = tapAt ? instant(tapAt) : null;
    if (tapAt && tapMs !== null) {
      best = { readAt: new Date(tapMs).toISOString(), readBy: "tap", markKey: null };
      bestMs = tapMs;
    }
    const markable =
      trackingMs !== null && created >= trackingMs && !(capped && (oldestMs === null || created < oldestMs));
    if (markable) {
      for (const m of marks) {
        const atMs = instant(m.at);
        const throughMs = instant(m.through);
        if (atMs === null || throughMs === null) continue;
        if (throughMs < created || atMs < created || !(created > atMs - NOTICE_RETENTION_MS)) continue;
        if (atMs < bestMs) {
          best = { readAt: new Date(atMs).toISOString(), readBy: "mark", markKey: m._key };
          bestMs = atMs;
        }
      }
    }
    if (best) out.set(n.id, best);
  }
  return out;
}

/** Pure (MA2 D3): a worship row's `notices` and its notice history lines (inside `sinceMs`, newest 10). */
export function noticeFactsFor(
  rowId: string,
  input: RowNoticeInput,
  rec: ActivityRecord | undefined,
  nowIso: string,
  sinceMs: number,
): { notices: ActivityNotices | null; lines: ActivityHistoryItem[]; missing: boolean } {
  if (input.items === null) return { notices: null, lines: [], missing: true };
  const items = input.items;
  const reads = resolveNoticeReads(items, rec, input.originKey);
  const listedSince = (instant(nowIso) ?? 0) - NOTICE_RETENTION_MS;

  let notices: ActivityNotices;
  if (!input.app) {
    notices = { app: false };
  } else {
    const recent = items.filter((n) => (instant(n.createdAt) ?? 0) > listedSince && n.unread !== undefined);
    const isRead = (n: NoticeDigestItem) => n.unread === false;
    const kinds = [...NOTICE_KINDS, ...new Set(recent.map((n) => n.kind).filter((k) => !(NOTICE_KINDS as readonly string[]).includes(k)))];
    notices = {
      app: true,
      total: recent.length,
      read: recent.filter(isRead).length,
      byKind: kinds.flatMap((kind) => {
        const of = recent.filter((n) => n.kind === kind);
        return of.length === 0 ? [] : [{ kind, total: of.length, read: of.filter(isRead).length }];
      }),
      items: recent.slice(0, ACTIVITY_NOTICE_ITEMS_CAP).map((n) => {
        const read = isRead(n);
        const res = read ? reads.get(n.id) : undefined;
        return {
          id: noticeItemId(n.id),
          kind: n.kind,
          title: n.title,
          body: n.body,
          createdAt: new Date(instant(n.createdAt) ?? 0).toISOString(),
          read,
          readAt: res?.readAt ?? null,
          readBy: res?.readBy ?? null,
        };
      }),
    };
  }

  const lines: ActivityHistoryItem[] = [];
  if (rec) {
    const byId = new Map(items.map((n) => [n.id, n]));
    for (const t of rec.noticeReads) {
      const ms = instant(t.at);
      if (ms === null || ms <= sinceMs) continue;
      const aviso = byId.get(t.notice);
      if (!aviso) continue;
      if (reads.get(t.notice)?.readBy !== "tap") continue;
      lines.push({
        id: historyId("notice", rowId, t.notice, t.at),
        kind: "notice",
        at: new Date(ms).toISOString(),
        text: `Leyó el aviso: ${aviso.title || "(sin título)"}`,
      });
    }
    const credited = new Map<string, number>();
    for (const r of reads.values()) if (r.readBy === "mark" && r.markKey) credited.set(r.markKey, (credited.get(r.markKey) ?? 0) + 1);
    for (const m of rec.noticeMarks) {
      if (m.origin !== input.originKey) continue;
      const ms = instant(m.at);
      const n = credited.get(m._key) ?? 0;
      if (ms === null || ms <= sinceMs || n === 0) continue;
      lines.push({
        id: historyId("notice", rowId, `mark:${m._key}`, m.at),
        kind: "notice",
        at: new Date(ms).toISOString(),
        text: n === 1 ? "Marcó 1 aviso como leído" : `Marcó ${n} avisos como leídos`,
      });
    }
  }
  lines.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || (a.id < b.id ? -1 : 1));
  return { notices, lines: lines.slice(0, ACTIVITY_NOTICE_LINES_CAP), missing: false };
}

/** Pure: a row's MA1 fields (D5), and MA2's notice fields for a worship row (`notice` given). */
export function activityExtrasFor(
  row: { _id: string; events: ActivityEvent[] },
  extras: ActivityExtras,
  labels: Map<string, string>,
  nowIso: string,
  notice?: RowNoticeInput,
): Pick<ActivityRow, "webDays30" | "appDays30" | "activeDays30" | "countingSince" | "availabilityChangedAt" | "history" | "notices" | "historyMissesNotices"> {
  const today = cdmxDay(nowIso);
  const sinceMs = (instant(nowIso) ?? 0) - ACTIVITY_HISTORY_DAYS * 24 * 60 * 60 * 1000;
  const rec = extras.records.get(row._id);
  const items: ActivityHistoryItem[] = [];

  for (const e of row.events) {
    const ms = instant(e.timestamp);
    if (ms === null || ms <= sinceMs) continue;
    items.push({ id: historyId("login", e._id, e.provider, e.timestamp), kind: "login", at: new Date(ms).toISOString(), text: LOGIN_TEXT[e.provider] ?? "Entró" });
  }
  if (rec) {
    for (const v of rec.views) {
      const ms = instant(v.firstAt);
      if (ms === null || ms <= sinceMs) continue;
      items.push({ id: historyId("service", row._id, v.role, v.firstAt), kind: "service", at: new Date(ms).toISOString(), text: lineFor("service", labels.get(v.role)) });
    }
    for (const at of rec.availabilityChanges) {
      const ms = instant(at);
      if (ms === null || ms <= sinceMs) continue;
      items.push({ id: historyId("availability", row._id, "availability", at), kind: "availability", at: new Date(ms).toISOString(), text: "Cambió su disponibilidad" });
    }
  }
  for (const w of extras.writes.get(row._id) ?? []) {
    const ms = instant(w.at);
    if (ms === null || ms <= sinceMs) continue;
    const kind: ActivityHistoryKind = w.kind === "proposal" ? "proposal" : "message";
    items.push({
      id: historyId(kind, w.source, w.entry, w.at),
      kind,
      at: new Date(ms).toISOString(),
      text: lineFor(w.kind, w.role ? labels.get(w.role) : undefined),
    });
  }
  const facts = notice ? noticeFactsFor(row._id, notice, rec, nowIso, sinceMs) : null;
  if (facts) items.push(...facts.lines);
  items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || (a.id < b.id ? -1 : 1));

  const webDays = rec?.webDays ?? [];
  const appDays = rec?.appDays ?? [];
  return {
    webDays30: daysInLast30(webDays, today),
    appDays30: daysInLast30(appDays, today),
    activeDays30: daysInLast30([...new Set([...webDays, ...appDays])], today),
    countingSince: rec?.createdAt ?? null,
    availabilityChangedAt: rec?.availabilityChanges[0] ?? null,
    history: items.slice(0, ACTIVITY_HISTORY_CAP),
    ...(facts ? { notices: facts.notices, historyMissesNotices: facts.missing } : {}),
  };
}

/** A stored timestamp as milliseconds, or null when absent or unparseable (A1: never a NaN in a max or a sort). */
export function instant(value: unknown): number | null {
  if (typeof value !== "string" || value === "") return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** The newest of several stored timestamps, as stored, or null (A1). */
export function newest(...values: (string | null | undefined)[]): string | null {
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const v of values) {
    const ms = instant(v);
    if (ms !== null && ms > bestMs) {
      best = v as string;
      bestMs = ms;
    }
  }
  return best;
}

/** Pure: the rows from the three answers (D3, D4). */
export function buildActivityRows(
  members: MemberRow[],
  events: EventRow[],
  grants: { sub: string; at: string }[],
): BaseActivityRow[] {
  const byMember = new Map<string, EventRow[]>();
  for (const e of events) {
    if (!e || typeof e.memberId !== "string") continue;
    const list = byMember.get(e.memberId) ?? [];
    list.push(e);
    byMember.set(e.memberId, list);
  }
  const appUse = new Map<string, string>();
  for (const g of grants) {
    const best = newest(appUse.get(g.sub), g.at);
    if (best) appUse.set(g.sub, best);
  }

  const rows = members.map((m): BaseActivityRow => {
    // Newest first by instant (the query orders by the stored string; A1 does not trust it for the max).
    const memberEvents = [...(byMember.get(m._id) ?? [])].sort(
      (a, b) => (instant(b.timestamp) ?? -Infinity) - (instant(a.timestamp) ?? -Infinity),
    );
    const lastLogin = newest(...memberEvents.map((e) => e.timestamp));
    const lastSeen = instant(m.lastSeen) === null ? null : (m.lastSeen as string);
    const lastAppUse = appUse.get(m._id) ?? null;
    return {
      _id: m._id,
      member_name: m.member_name,
      ...(m.alias !== undefined ? { alias: m.alias } : {}),
      photoUrl: m.photoUrl ?? null,
      lastSeen,
      lastLogin,
      lastAppUse,
      lastActive: newest(lastSeen, lastLogin, lastAppUse),
      loginCount: memberEvents.length,
      events: memberEvents.slice(0, ACTIVITY_EVENTS_CAP).map((e) => ({ _id: e._id, timestamp: e.timestamp, provider: e.provider })),
    };
  });

  // Newest `lastActive` first, never-active last, then by name (the member read's order).
  return rows
    .map((row, index) => ({ row, index, at: instant(row.lastActive) }))
    .sort((a, b) => {
      if (a.at === null && b.at === null) return a.index - b.index;
      if (a.at === null) return 1;
      if (b.at === null) return -1;
      return b.at - a.at || a.index - b.index;
    })
    .map(({ row }) => row);
}

/** The read (D2). Throws `ActivityUnavailable` on any failure (fail closed). */
export async function readMemberActivity(
  { all }: { all: boolean },
  deps: MemberActivityDeps = defaultMemberActivityDeps,
): Promise<ActivityRow[]> {
  // A3: before ANY read. Login events have private dotted ids: an untokened read answers «none».
  if (!deps.readToken()) throw new ActivityUnavailable("SANITY_API_READ_TOKEN is not set");
  const origin = deps.origin();
  if (!origin) throw new ActivityUnavailable("no canonical origin");

  const nowIso = deps.now().toISOString();
  const nowMs = Date.parse(nowIso);
  const since = new Date(nowMs - ACTIVITY_HISTORY_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const key = originKey(origin);
  const daysSinceDate = new Date(`${cdmxDay(nowIso)}T12:00:00Z`);
  daysSinceDate.setUTCDate(daysSinceDate.getUTCDate() - 31);
  const recordsParams: ActivityRecordsParams = {
    daysSince: daysSinceDate.toISOString().slice(0, 10),
    since,
    avisoSince: new Date(nowMs - NOTICE_DIGEST_MS).toISOString(),
    originKey: key ?? "",
  };

  let members: unknown;
  let events: unknown;
  let grants: Awaited<ReturnType<MemberActivityDeps["grants"]>>;
  let records: unknown;
  let threads: unknown;
  let proposals: unknown;
  try {
    [members, events, grants, records, threads, proposals] = await Promise.all([
      deps.members(all),
      deps.events(),
      deps.grants(origin),
      deps.records(recordsParams),
      deps.threads(since),
      deps.proposals(since),
    ]);
  } catch (err) {
    throw new ActivityUnavailable(err instanceof Error ? err.message : "read failed");
  }
  if (!Array.isArray(members)) throw new ActivityUnavailable("members answer is not an array");
  if (!Array.isArray(events)) throw new ActivityUnavailable("events answer is not an array");
  if (!grants.ok) throw new ActivityUnavailable("app grants read failed");
  if (!Array.isArray(records)) throw new ActivityUnavailable("activity records answer is not an array");
  if (!Array.isArray(threads)) throw new ActivityUnavailable("service threads answer is not an array");
  if (!Array.isArray(proposals)) throw new ActivityUnavailable("proposals answer is not an array");

  const extras = collectActivityExtras(records, threads, proposals, since);
  const roleIds = roleIdsOf(extras, since);
  let roles: unknown = [];
  if (roleIds.length > 0) {
    try {
      roles = await deps.roles(roleIds);
    } catch (err) {
      throw new ActivityUnavailable(err instanceof Error ? err.message : "roles read failed");
    }
    if (!Array.isArray(roles)) throw new ActivityUnavailable("roles answer is not an array");
  }
  const labels = roleLabels(roles as unknown[]);

  // A2: each grant is reduced to who and when at once; nothing else of it goes further.
  const uses: { sub: string; at: string }[] = [];
  const withApp = new Set<string>();
  for (const g of grants.grants) {
    if (typeof g.sub === "string") withApp.add(g.sub);
    const at = newest(g.lastRefreshAt) ?? newest(g.createdAt);
    if (at) uses.push({ sub: g.sub, at });
  }

  // MA2 D3: avisos for the WORSHIP rows only (a super-admin also lists Kids-only and Jóvenes-only people, who
  // were never told). A failed digests read leaves the tab up, with `notices` null.
  const memberRows = members as MemberRow[];
  const worship = new Set(
    memberRows
      .filter((m) => m && typeof m._id === "string" && isMinistryMember(accessFromDoc({ _id: m._id, role: m.role ?? null, ministries: m.ministries }), "worship"))
      .map((m) => m._id),
  );
  let digests: NoticeDigests;
  try {
    digests = worship.size > 0 ? await deps.noticeDigests([...worship], new Date(nowMs)) : { ok: false };
  } catch {
    digests = { ok: false };
  }
  const noticeInput = (id: string): RowNoticeInput | undefined => {
    if (!worship.has(id)) return undefined;
    if (!digests.ok) return { items: null, app: withApp.has(id), originKey: key };
    return { items: digests.byMember.get(id) ?? [], app: withApp.has(id), originKey: digests.originKey };
  };

  return buildActivityRows(memberRows, events as EventRow[], uses).map((row) => ({
    ...row,
    ...activityExtrasFor(row, extras, labels, nowIso, noticeInput(row._id)),
  }));
}
