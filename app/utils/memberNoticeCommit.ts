import "server-only";

// «Avisos» — a member's notification history (N-N1, spec
// `docs/superpowers/specs/2026-12-11-member-notices-design.md` D1, D3–D5, D7). The ONE writer of the
// private `memberNotice.*` and `memberNoticeState.*` documents (`memberNoticeWriters.test.ts`; the only
// other module that touches them is the consented rollback script `scripts/cleanup-member-notices.mjs`).
//
//   record — `recordNotice`, called ONLY by `sendPush` (push.ts), in parallel with the delivery and under
//            its own bound there: one `memberNotice.<uuid>` per send, stamped with this deployment's
//            canonical origin, listing the ids the caller passed (deduplicated, at most 300) as plain
//            strings. Gated by the delivery firewall (`isDeliveryBlocked`, which emits no line: `deliver()`
//            already emits the one fcm `delivery_blocked` line), by `MEMBER_NOTICES_RECORD` (`off` stops it;
//            a local run records only with `on`, because a local run writes the production dataset) and by
//            a known origin. Never throws; one line per outcome that is not a write, never an id.
//   read   — `readNotices`, with the write-token client, FAIL CLOSED: an untokened read of a dotted id
//            answers «nothing» with no error (the `appPushDevice` lesson), so a missing token or a failed
//            read is `{ ok: false }` (the doors answer 503), never an empty list. Every read filters
//            `origin == canonicalOrigin()` and `$member in recipients`; recipients never leave this module.
//   mark   — `markNoticesRead`: one state document per member and origin, `memberNoticeState.<key>.<id>`
//            (`originKey`: production / preview / local). `readBefore` (the «Marcar todo» cursor) plus
//            `readIds` (opened one by one), bounded by the 60-day window and compacted into the cursor past
//            500 entries, so a read aviso is never unread again. First write `createIfNotExists`, then a
//            patch under `ifRevisionId` with one re-read and retry on a conflict; a second conflict is
//            `conflict` (the door answers 503 and the phone rolls back).
//   prune  — `pruneNotices`: the daily cron's last step, avisos older than 400 days (`NOTICE_KEEP_DAYS`, MA2 D1;
//            every origin), at most 200 per run. Never throws.
//   digest — `readNoticeDigests` (MA2 D3, ADR-0093 addendum): the Alabanza avisos of the worship members
//            «Actividad» lists, with their read state, for that one read (`memberActivityRead.ts`). Fails
//            closed. Recipients never leave this module.
//   forget — `deleteMemberNoticeState` (AD1): a member's read state on every origin, by explicit id, when the
//            member deletes their own account. Caller: `memberSelfDeleteCommit.ts`.

import { randomUUID } from "node:crypto";

import { writeClient } from "@/sanity/lib/serverClient";
import { canonicalOrigin } from "@/app/mcp/oauth/origin";
import { ORIGIN_KEYS, originKey, type OriginKey } from "@/app/utils/noticeOriginKey";
import {
  MEMBER_NOTICE_ID_PREFIX,
  MEMBER_NOTICE_STATE_ID_PREFIX,
  MEMBER_NOTICE_STATE_TYPE,
  MEMBER_NOTICE_TYPE,
} from "@/app/appAuth/documentTypes";
import { isDeliveryBlocked } from "@/app/utils/deliveryFirewall";
import { sanityConflictKind } from "@/app/utils/roleWriteRequest";

/** How long an aviso is read and listed: the window of every read and read state (D7). */
export const NOTICE_RETENTION_DAYS = 60;
export const NOTICE_RETENTION_MS = NOTICE_RETENTION_DAYS * 24 * 60 * 60 * 1000;
/**
 * MA2 D1: how long an aviso is KEPT (the daily prune's age). Between 60 and 400 days it is invisible to its
 * recipients and to «Actividad», and kept only for the year summary.
 */
export const NOTICE_KEEP_DAYS = 400;
export const NOTICE_KEEP_MS = NOTICE_KEEP_DAYS * 24 * 60 * 60 * 1000;
/** Recipients kept on one aviso (D3). */
export const MAX_NOTICE_RECIPIENTS = 300;
/** Past this many `readIds` entries a write compacts into the cursor (D4). */
export const READ_IDS_CAP = 500;
/** The list door's length (D6). */
export const NOTICE_LIST_LIMIT = 50;
/** Ids one mark-read may name (D6). */
export const MARK_READ_MAX_IDS = 50;
/** Avisos one prune deletes (D7). */
export const PRUNE_BATCH = 200;
/** The env flag (D3; docs/SECRETS.md). */
export const MEMBER_NOTICES_RECORD_ENV = "MEMBER_NOTICES_RECORD";

export const NOTICE_MINISTRIES = ["worship", "jovenes", "kids"] as const;
export type NoticeMinistry = (typeof NOTICE_MINISTRIES)[number];
export type UnreadCounts = Record<NoticeMinistry, number>;

/** The state id's origin part (D4), from `noticeOriginKey.ts` (the activity writer shares it, MA2 D2). */
export { originKey, type OriginKey };

export function noticeStateId(key: OriginKey, memberId: string): string {
  return `${MEMBER_NOTICE_STATE_ID_PREFIX}${key}.${memberId}`;
}

/** The slice of a Sanity client this module uses. `writeClient` satisfies it. */
export interface NoticePatch {
  ifRevisionId(rev: string): NoticePatch;
  set(attrs: Record<string, unknown>): NoticePatch;
  commit(): Promise<unknown>;
}
export interface NoticeTransaction {
  delete(id: string): NoticeTransaction;
  commit(): Promise<unknown>;
}
export interface NoticeClient {
  fetch(query: string, params: Record<string, unknown>): Promise<unknown>;
  create(doc: Record<string, unknown> & { _id: string; _type: string }, options?: { visibility?: "sync" | "async" | "deferred" }): Promise<unknown>;
  createIfNotExists(doc: Record<string, unknown> & { _id: string; _type: string }): Promise<unknown>;
  patch(id: string): NoticePatch;
  transaction(): NoticeTransaction;
}

function client(): NoticeClient {
  return writeClient as unknown as NoticeClient;
}

function hasWriteToken(): boolean {
  return (process.env.SANITY_WRITE_TOKEN ?? "") !== "";
}

/** A fixed word for a failed Sanity call; never its message (which may carry an id). */
export function noticeErrorKind(err: unknown): string {
  if (sanityConflictKind(err)) return "conflict";
  const status = err && typeof err === "object" ? (err as { statusCode?: unknown }).statusCode : undefined;
  if (status === 429) return "rate_limited";
  if (typeof status === "number" && status >= 500) return "unavailable";
  if (typeof status === "number" && status >= 400) return "rejected";
  return "error";
}

const time = (iso: string | null | undefined): number => (typeof iso === "string" ? Date.parse(iso) : Number.NaN);

// ── record (D1, D3) ─────────────────────────────────────────────────────────

export interface RecordNoticeInput {
  recipients: readonly string[];
  ministry: NoticeMinistry;
  /** The push category (`assignments`, `setlist`, `proposals`, `reminders`; N-N2 adds Jóvenes'). */
  kind: string;
  title: string;
  body: string;
  path: string;
  now?: Date;
}

export type RecordSkipReason = "blocked" | "no_origin" | "off" | "local";
export type RecordOutcome =
  | { recorded: true; id: string }
  | { recorded: false; reason: RecordSkipReason | "empty" | "failed" };

/** Why this deployment records nothing, or null when it records (D1, D3). */
export function recordSkipReason(env: Readonly<Record<string, string | undefined>> = process.env): RecordSkipReason | null {
  if (isDeliveryBlocked(env)) return "blocked";
  const key = originKey(canonicalOrigin(env));
  if (key === null) return "no_origin";
  const flag = (env[MEMBER_NOTICES_RECORD_ENV] ?? "").trim().toLowerCase();
  if (flag === "off") return "off";
  if (key === "local" && flag !== "on") return "local";
  return null;
}

/** Keep each id once, in order, at most 300. Pure. */
export function noticeRecipients(ids: readonly unknown[]): { kept: string[]; total: number } {
  const unique = [...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0))];
  return { kept: unique.slice(0, MAX_NOTICE_RECIPIENTS), total: unique.length };
}

/**
 * Keep one aviso for this send (D1/D3). Called only by `sendPush`, which bounds it. Never throws.
 * The create is sent with `visibility: "async"`: acknowledged on commit, without waiting for query
 * visibility (the phone re-asks about 3 s after a push).
 */
export async function recordNotice(input: RecordNoticeInput, c: NoticeClient = client()): Promise<RecordOutcome> {
  try {
    const { kept, total } = noticeRecipients(input.recipients);
    if (kept.length === 0) return { recorded: false, reason: "empty" };
    const skip = recordSkipReason();
    if (skip) {
      console.info(`[notice] record skipped reason=${skip}`);
      return { recorded: false, reason: skip };
    }
    if (!hasWriteToken()) {
      console.warn("[notice] record failed reason=no_token");
      return { recorded: false, reason: "failed" };
    }
    if (total > kept.length) console.warn(`[notice] recipients capped count=${total}`);
    const id = MEMBER_NOTICE_ID_PREFIX + randomUUID();
    await c.create(
      {
        _id: id,
        _type: MEMBER_NOTICE_TYPE,
        origin: canonicalOrigin(),
        ministry: input.ministry,
        kind: input.kind,
        title: input.title,
        body: input.body,
        path: input.path,
        createdAt: (input.now ?? new Date()).toISOString(),
        recipients: kept,
      },
      { visibility: "async" },
    );
    return { recorded: true, id };
  } catch (err) {
    console.warn(`[notice] record failed reason=${noticeErrorKind(err)}`);
    return { recorded: false, reason: "failed" };
  }
}

// ── read state (D4) ─────────────────────────────────────────────────────────

export interface ReadEntry {
  _key: string;
  id: string;
  createdAt: string;
}
export interface ReadState {
  readBefore: string | null;
  readIds: ReadEntry[];
}
/** One of the caller's avisos as the state math sees it. */
export interface NoticeStamp {
  _id: string;
  ministry: NoticeMinistry;
  createdAt: string;
}

/** A stored state, cleaned: a cursor that is not a date reads as none; malformed entries are dropped. */
export function parseReadState(raw: unknown): ReadState & { _rev: string | null } {
  const d = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const readBefore = typeof d.readBefore === "string" && Number.isFinite(time(d.readBefore)) ? d.readBefore : null;
  const readIds: ReadEntry[] = [];
  for (const e of Array.isArray(d.readIds) ? d.readIds : []) {
    const r = (e && typeof e === "object" ? e : {}) as Record<string, unknown>;
    if (typeof r._key === "string" && typeof r.id === "string" && typeof r.createdAt === "string" && Number.isFinite(time(r.createdAt))) {
      readIds.push({ _key: r._key, id: r.id, createdAt: r.createdAt });
    }
  }
  return { _rev: typeof d._rev === "string" ? d._rev : null, readBefore, readIds };
}

/** D4: unread when after the cursor and not opened one by one. Pure. */
export function isUnread(notice: { _id: string; createdAt: string }, state: ReadState): boolean {
  if (state.readBefore !== null && !(time(notice.createdAt) > time(state.readBefore))) return false;
  return !state.readIds.some((e) => e.id === notice._id);
}

/** Unread per ministry. Pure. */
export function unreadCounts(notices: readonly NoticeStamp[], state: ReadState): UnreadCounts {
  const out: UnreadCounts = { worship: 0, jovenes: 0, kids: 0 };
  for (const n of notices) if (isUnread(n, state)) out[n.ministry] += 1;
  return out;
}

/** The `_key` of a read entry: the aviso id's uuid part, so the key holds no dot. */
export function readEntryKey(id: string): string {
  return id.startsWith(MEMBER_NOTICE_ID_PREFIX) ? id.slice(MEMBER_NOTICE_ID_PREFIX.length) : id.replace(/\./g, "-");
}

export type MarkReadRequest = { ids: string[] } | { all: true; through: string };

/**
 * D4/D6: the state after a mark. `notices` are ALL the caller's avisos on this origin in the window (not
 * only the 50 listed). The cursor never moves backwards; entries older than the window or covered by the
 * cursor are dropped; past 500 entries the cursor moves to just before the oldest unread aviso (or to the
 * newest entry when none is unread) and the entries it then covers are dropped — never one that would
 * make a read aviso unread. Pure.
 */
export function nextReadState(input: {
  state: ReadState;
  notices: readonly NoticeStamp[];
  mark: MarkReadRequest;
  now: Date;
}): ReadState {
  const nowIso = input.now.toISOString();
  const windowStart = input.now.getTime() - NOTICE_RETENTION_MS;
  let readBefore = input.state.readBefore;
  const forward = (cursor: string) => {
    if (readBefore === null || time(cursor) > time(readBefore)) readBefore = cursor;
  };
  if ("all" in input.mark) {
    forward(time(input.mark.through) < input.now.getTime() ? new Date(input.mark.through).toISOString() : nowIso);
  }
  let entries = [...input.state.readIds];
  if ("ids" in input.mark) {
    const mine = new Map(input.notices.map((n) => [n._id, n]));
    for (const id of input.mark.ids) {
      const notice = mine.get(id);
      if (!notice || entries.some((e) => e.id === id)) continue;
      entries.push({ _key: readEntryKey(id), id, createdAt: notice.createdAt });
    }
  }
  const covered = (e: ReadEntry) => readBefore !== null && !(time(e.createdAt) > time(readBefore));
  entries = entries.filter((e) => time(e.createdAt) > windowStart && !covered(e));
  if (entries.length > READ_IDS_CAP) {
    const opened = new Set(entries.map((e) => e.id));
    const unread = input.notices.filter(
      (n) => (readBefore === null || time(n.createdAt) > time(readBefore)) && !opened.has(n._id),
    );
    if (unread.length) {
      const oldest = Math.min(...unread.map((n) => time(n.createdAt)));
      forward(new Date(oldest - 1).toISOString());
    } else {
      forward(new Date(Math.max(...entries.map((e) => time(e.createdAt)))).toISOString());
    }
    entries = entries.filter((e) => !covered(e));
  }
  return { readBefore, readIds: entries };
}

function sameState(a: ReadState, b: ReadState): boolean {
  if (a.readBefore !== b.readBefore || a.readIds.length !== b.readIds.length) return false;
  const ids = new Set(a.readIds.map((e) => e.id));
  return b.readIds.every((e) => ids.has(e.id));
}

// ── reads (D5, D6) ──────────────────────────────────────────────────────────

/** One aviso as the list door answers it. Recipients never leave the server. */
export interface NoticeItem {
  id: string;
  ministry: NoticeMinistry;
  kind: string;
  title: string;
  body: string;
  path: string;
  createdAt: string;
  unread: boolean;
}

const ITEM_PROJECTION = "{ _id, ministry, kind, title, body, path, createdAt }";
const STAMP_PROJECTION = "{ _id, ministry, createdAt }";

/** The caller's state and every aviso of theirs on this origin in the window, newest first. */
export function noticesQuery(projection: string): string {
  return `{
  "state": *[_id == $stateId][0]{ _rev, readBefore, readIds },
  "notices": *[_type == $type && origin == $origin && $member in recipients && createdAt > $since] | order(createdAt desc) [0...1000] ${projection}
}`;
}

type RawRow = Record<string, unknown>;

function stampOf(row: RawRow): NoticeStamp | null {
  const ministry = row.ministry;
  if (typeof row._id !== "string" || typeof row.createdAt !== "string" || !Number.isFinite(time(row.createdAt))) return null;
  if (typeof ministry !== "string" || !(NOTICE_MINISTRIES as readonly string[]).includes(ministry)) return null;
  return { _id: row._id, ministry: ministry as NoticeMinistry, createdAt: row.createdAt };
}

const text = (v: unknown): string => (typeof v === "string" ? v : "");

interface Loaded {
  key: OriginKey;
  stateId: string;
  state: ReadState & { _rev: string | null };
  /** True when the state document exists. */
  stored: boolean;
  stamps: NoticeStamp[];
  rows: RawRow[];
}

async function load(memberId: string, items: boolean, now: Date, c: NoticeClient): Promise<Loaded | null> {
  if (!hasWriteToken()) return null;
  const origin = canonicalOrigin();
  const key = originKey(origin);
  if (key === null || !memberId) return null;
  const stateId = noticeStateId(key, memberId);
  const raw = (await c.fetch(noticesQuery(items ? ITEM_PROJECTION : STAMP_PROJECTION), {
    stateId,
    type: MEMBER_NOTICE_TYPE,
    origin,
    member: memberId,
    since: new Date(now.getTime() - NOTICE_RETENTION_MS).toISOString(),
  })) as { state?: unknown; notices?: unknown } | null;
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.notices)) return null;
  const rows: RawRow[] = [];
  const stamps: NoticeStamp[] = [];
  for (const r of raw.notices as unknown[]) {
    if (!r || typeof r !== "object") continue;
    const stamp = stampOf(r as RawRow);
    if (!stamp) continue;
    rows.push(r as RawRow);
    stamps.push(stamp);
  }
  return { key, stateId, state: parseReadState(raw.state), stored: !!raw.state, stamps, rows };
}

export type NoticesRead =
  | { ok: true; items: NoticeItem[]; unread: UnreadCounts }
  | { ok: false };

/**
 * D6: the caller's avisos on this origin in the last 60 days, newest first, at most 50 (`items` false:
 * only the counts, from ids and dates). Fails closed. Never throws.
 */
export async function readNotices(
  memberId: string,
  opts: { items?: boolean; now?: Date } = {},
  c: NoticeClient = client(),
): Promise<NoticesRead> {
  try {
    const loaded = await load(memberId, opts.items === true, opts.now ?? new Date(), c);
    if (!loaded) return { ok: false };
    const unread = unreadCounts(loaded.stamps, loaded.state);
    if (opts.items !== true) return { ok: true, items: [], unread };
    const items = loaded.rows.slice(0, NOTICE_LIST_LIMIT).map((row, i) => {
      const stamp = loaded.stamps[i]!;
      return {
        id: stamp._id,
        ministry: stamp.ministry,
        kind: text(row.kind),
        title: text(row.title),
        body: text(row.body),
        path: text(row.path),
        createdAt: stamp.createdAt,
        unread: isUnread(stamp, loaded.state),
      };
    });
    return { ok: true, items, unread };
  } catch {
    return { ok: false };
  }
}

// ── «Actividad»'s digest (MA2 D3, ADR-0093 addendum) ──────────────────────

/** How far back the digest reads: the 90-day history plus the 60 days an aviso can be old when a mark covers it. */
export const NOTICE_DIGEST_DAYS = 150;
export const NOTICE_DIGEST_MS = NOTICE_DIGEST_DAYS * 24 * 60 * 60 * 1000;
/** Avisos one digest may hold; reaching it is a failure (the counts would be short). */
export const NOTICE_DIGEST_CAP = 2000;

/** One Alabanza aviso of one member, as «Actividad» reads it. `id` is the Sanity id: it never leaves the server. */
export interface NoticeDigestItem {
  id: string;
  kind: string;
  title: string;
  body: string;
  createdAt: string;
  /** Only for an aviso of the last 60 days (older read state is not kept, D4). */
  unread?: boolean;
}

export type NoticeDigests =
  | { ok: true; originKey: OriginKey; byMember: Map<string, NoticeDigestItem[]> }
  | { ok: false };

export function noticeDigestQuery(): string {
  return `{
  "notices": *[_type == $type && origin == $origin && ministry == "worship" && createdAt > $since && count(recipients[@ in $members]) > 0] | order(createdAt desc) [0...${NOTICE_DIGEST_CAP + 1}] { _id, kind, title, body, createdAt, "recipients": recipients[@ in $members] },
  "states": *[_id in $stateIds]{ _id, readBefore, readIds }
}`;
}

/**
 * MA2 D3: the Alabanza avisos (`ministry == "worship"`) of `memberIds` on this origin from the last 150 days,
 * per member, newest first, with `unread` for those of the last 60 days. The caller passes ONLY worship members
 * (the one importer, `memberActivityRead.ts`, filters by `isMinistryMember`). Fails closed: a missing token, no
 * origin key, a throw, a malformed answer or the cap reached is `{ ok: false }`. Never throws.
 */
export async function readNoticeDigests(
  memberIds: readonly string[],
  now: Date,
  c: NoticeClient = client(),
): Promise<NoticeDigests> {
  try {
    if (!hasWriteToken()) return { ok: false };
    const origin = canonicalOrigin();
    const key = originKey(origin);
    if (key === null) return { ok: false };
    const members = [...new Set(memberIds.filter((id) => typeof id === "string" && id !== ""))];
    const byMember = new Map<string, NoticeDigestItem[]>();
    if (members.length === 0) return { ok: true, originKey: key, byMember };
    const raw = (await c.fetch(noticeDigestQuery(), {
      type: MEMBER_NOTICE_TYPE,
      origin,
      members,
      since: new Date(now.getTime() - NOTICE_DIGEST_MS).toISOString(),
      stateIds: members.map((m) => noticeStateId(key, m)),
    })) as { notices?: unknown; states?: unknown } | null;
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.notices) || !Array.isArray(raw.states)) return { ok: false };
    if (raw.notices.length > NOTICE_DIGEST_CAP) return { ok: false };
    const states = new Map<string, ReadState>();
    for (const st of raw.states as unknown[]) {
      const id = st && typeof st === "object" ? (st as RawRow)._id : null;
      if (typeof id === "string") states.set(id, parseReadState(st));
    }
    const listedSince = now.getTime() - NOTICE_RETENTION_MS;
    const memberSet = new Set(members);
    for (const r of raw.notices as unknown[]) {
      if (!r || typeof r !== "object") continue;
      const row = r as RawRow;
      if (typeof row._id !== "string" || typeof row.createdAt !== "string" || !Number.isFinite(time(row.createdAt))) continue;
      const recipients = Array.isArray(row.recipients) ? row.recipients : [];
      for (const m of new Set(recipients.filter((x): x is string => typeof x === "string" && memberSet.has(x)))) {
        const item: NoticeDigestItem = {
          id: row._id,
          kind: text(row.kind),
          title: text(row.title),
          body: text(row.body),
          createdAt: row.createdAt,
        };
        if (time(row.createdAt) > listedSince) {
          const state = states.get(noticeStateId(key, m)) ?? { readBefore: null, readIds: [] };
          item.unread = isUnread({ _id: row._id, createdAt: row.createdAt }, state);
        }
        const list = byMember.get(m) ?? [];
        list.push(item);
        byMember.set(m, list);
      }
    }
    for (const list of byMember.values()) list.sort((a, b) => time(b.createdAt) - time(a.createdAt));
    return { ok: true, originKey: key, byMember };
  } catch (err) {
    console.warn(`[notice] digest failed reason=${noticeErrorKind(err)}`);
    return { ok: false };
  }
}

// ── mark read (D4, D6) ──────────────────────────────────────────────────────

const ISO_INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * The read door's body (D6): exactly `{ ids }` (1–50 non-empty strings) or exactly
 * `{ all: true, through }` with `through` an ISO instant, normalized with `toISOString()`. Anything else
 * is null (a 400). Pure.
 */
export function parseMarkRead(raw: unknown): MarkReadRequest | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  const keys = Object.keys(body).sort().join(",");
  if (keys === "ids") {
    const ids = body.ids;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MARK_READ_MAX_IDS) return null;
    if (!ids.every((id) => typeof id === "string" && id.length > 0 && id.length <= 200)) return null;
    return { ids: [...new Set(ids as string[])] };
  }
  if (keys === "all,through") {
    const through = body.through;
    if (body.all !== true || typeof through !== "string" || !ISO_INSTANT_RE.test(through)) return null;
    const at = Date.parse(through);
    if (!Number.isFinite(at)) return null;
    return { all: true, through: new Date(at).toISOString() };
  }
  return null;
}

export type MarkReadOutcome =
  | { ok: true; unread: UnreadCounts }
  | { ok: false; reason: "unavailable" | "conflict" };

/**
 * D4/D6: mark avisos read for the caller on this origin. Ids the caller is not a recipient of (or that
 * are older than the window) are ignored; a repeat changes nothing and writes nothing. Never throws.
 */
export async function markNoticesRead(
  memberId: string,
  mark: MarkReadRequest,
  opts: { now?: Date } = {},
  c: NoticeClient = client(),
): Promise<MarkReadOutcome> {
  const now = opts.now ?? new Date();
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      let loaded = await load(memberId, false, now, c);
      if (!loaded) return { ok: false, reason: "unavailable" };
      const next = nextReadState({ state: loaded.state, notices: loaded.stamps, mark, now });
      if (sameState(loaded.state, next)) return { ok: true, unread: unreadCounts(loaded.stamps, next) };
      if (!loaded.stored) {
        await c.createIfNotExists({
          _id: loaded.stateId,
          _type: MEMBER_NOTICE_STATE_TYPE,
          member: memberId,
          origin: canonicalOrigin(),
          readIds: [],
        });
        // Re-read: another phone may have created it first, with its own marks.
        loaded = await load(memberId, false, now, c);
        if (!loaded || !loaded.stored) return { ok: false, reason: "unavailable" };
      }
      const rev = loaded.state._rev;
      if (!rev) return { ok: false, reason: "unavailable" };
      const state = nextReadState({ state: loaded.state, notices: loaded.stamps, mark, now });
      if (sameState(loaded.state, state)) return { ok: true, unread: unreadCounts(loaded.stamps, state) };
      try {
        await c
          .patch(loaded.stateId)
          .ifRevisionId(rev)
          .set(state.readBefore === null ? { readIds: state.readIds } : { readBefore: state.readBefore, readIds: state.readIds })
          .commit();
        return { ok: true, unread: unreadCounts(loaded.stamps, state) };
      } catch (err) {
        if (!sanityConflictKind(err)) throw err;
        // Two phones marking at once: one re-read and retry, then give up.
      }
    }
    return { ok: false, reason: "conflict" };
  } catch (err) {
    console.warn(`[notice] mark read failed reason=${noticeErrorKind(err)}`);
    return { ok: false, reason: "unavailable" };
  }
}

// ── prune (D7) ──────────────────────────────────────────────────────────────

export const PRUNE_QUERY = `*[_type == $type && createdAt < $before] | order(createdAt asc) [0...${PRUNE_BATCH}]._id`;

export type PruneOutcome = { ok: true; deleted: number } | { ok: false };

/**
 * D7: delete avisos recorded before `before` (every origin), at most 200, in one transaction. State
 * documents are kept. Never throws: a failure logs `[notice] prune failed reason=<kind>`.
 */
export async function pruneNotices(before: Date, c: NoticeClient = client()): Promise<PruneOutcome> {
  try {
    if (!hasWriteToken()) {
      console.warn("[notice] prune failed reason=no_token");
      return { ok: false };
    }
    const raw = await c.fetch(PRUNE_QUERY, { type: MEMBER_NOTICE_TYPE, before: before.toISOString() });
    if (!Array.isArray(raw)) {
      console.warn("[notice] prune failed reason=bad_read");
      return { ok: false };
    }
    const ids = raw.filter((id): id is string => typeof id === "string" && id.startsWith(MEMBER_NOTICE_ID_PREFIX));
    if (ids.length === 0) return { ok: true, deleted: 0 };
    let tx = c.transaction();
    for (const id of ids) tx = tx.delete(id);
    await tx.commit();
    console.info(`[notice] pruned count=${ids.length}`);
    return { ok: true, deleted: ids.length };
  } catch (err) {
    console.warn(`[notice] prune failed reason=${noticeErrorKind(err)}`);
    return { ok: false };
  }
}

// ── Account self-deletion (AD1 D3 C.1, C.3) ─────────────────────────────────

/** The slice of a Sanity client {@link deleteMemberNoticeState} uses. `writeClient` satisfies it. */
export interface NoticeStateDeleteClient {
  fetch(query: string, params: Record<string, unknown>): Promise<unknown>;
  transaction(): NoticeTransaction;
}

export interface NoticeStateDeleteDeps {
  client?: NoticeStateDeleteClient;
  /** True when the client carries its token. Default: `SANITY_WRITE_TOKEN` is set. */
  hasWriteToken?: () => boolean;
}

// By the `member` string, and by the three ids the writer can make (one per origin key), in case a
// state document ever lacked the field.
const MEMBER_STATE_QUERY = `*[_type == $type && (member == $member || _id in $ids)]._id`;

/**
 * AD1 D3 C.1 (re-run in C.3, after the access cache's TTL, because a door still trusting its cache can
 * mark again): delete the member's read state on every origin, `memberNoticeState.<key>.<memberId>`.
 * The avisos themselves (`memberNotice.*`) are shared history and stay until the prune. Reads the ids
 * fresh and deletes them by explicit id in ONE transaction: a re-run finds nothing, commits nothing and
 * answers 0. Throws on a bad id, an untokened client (refused BEFORE the read: an untokened read answers
 * «nothing» with no error), a read that is not a list, or a failed read or commit. Returns how many
 * documents it deleted. Called only by `app/utils/memberSelfDeleteCommit.ts`.
 */
export async function deleteMemberNoticeState(memberId: string, deps: NoticeStateDeleteDeps = {}): Promise<number> {
  if (typeof memberId !== "string" || memberId === "") throw new Error("[notice] state delete needs a member id");
  const hasToken = deps.hasWriteToken ?? hasWriteToken;
  if (!hasToken()) throw new Error("[notice] state delete refused: SANITY_WRITE_TOKEN is not set");
  const c = deps.client ?? (writeClient as unknown as NoticeStateDeleteClient);

  let raw: unknown;
  try {
    raw = await c.fetch(MEMBER_STATE_QUERY, {
      type: MEMBER_NOTICE_STATE_TYPE,
      member: memberId,
      ids: ORIGIN_KEYS.map((key) => noticeStateId(key, memberId)),
    });
  } catch (err) {
    throw new Error(`[notice] state read failed reason=${noticeErrorKind(err)}`);
  }
  if (!Array.isArray(raw)) throw new Error("[notice] state read answered no list");
  const ids = [
    ...new Set(raw.filter((id): id is string => typeof id === "string" && id.startsWith(MEMBER_NOTICE_STATE_ID_PREFIX))),
  ];
  if (ids.length === 0) return 0;

  let tx = c.transaction();
  for (const id of ids) tx = tx.delete(id);
  try {
    await tx.commit();
  } catch (err) {
    throw new Error(`[notice] state delete failed reason=${noticeErrorKind(err)}`);
  }
  return ids.length;
}
