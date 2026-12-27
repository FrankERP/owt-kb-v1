// app/utils/outboxSweep.ts
//
// THE sweep (spec §1, "One pipeline, stated once"). One control flow, eight
// stages, in this order and nowhere else:
//
//   1. gate      — refuse before touching the outbox when delivery is blocked
//   2. select    — due notices, bounded by the UNION of their recipients
//   3. claim     — one revision-asserting Patch.commit() per notice
//   4. classify  — the queue-time snapshot against live state
//   5. filter    — each line by the preference for its own kind
//   6. group     — one email per recipient, covering every line they own
//   7. send      — bounded by wall clock
//   8. consume   — every claimed notice, whatever each send returned
//
// Reads go through `operationalClient` (published perspective, read token);
// outbox writes go through `writeClient`. Nothing here mutates protected
// content — the sweep only reads role/setlist/proposal state.
//
// TWO PROPERTIES THAT LOOK LIKE DETAILS AND ARE NOT:
//
//   · Selection bounds the union of RECIPIENTS, not a count of notices. That is
//     what makes stage 8 safe: every claimed notice is fully discharged by
//     stage 7, so there is no partial state to represent and no per-recipient
//     progress to track. A notice whose own recipients exceed the budget is
//     taken ALONE rather than split, because splitting would reintroduce the
//     per-recipient ledger that "Claim and delete" shows is incompatible with
//     one document per subject.
//
//   · Consumption is UNCONDITIONAL on send outcome, and on classification
//     outcome, and on a throw. Delivery is best-effort with no retry (§1);
//     retrying would need delivery receipts, an attempt counter and a
//     dead-letter path, and half-building that is worse than not building it. A
//     member with a permanently-undeliverable address must never be able to hold
//     the outbox — and therefore the liveness alarm — red forever.

import "server-only";

import { operationalClient } from "@/sanity/lib/operationalClient";
import { WORSHIP_AUDIENCE_GROQ_FILTER } from "@/app/ministries";
import { memberFields, priv } from "@/app/utils/memberPrivateGroq";
import { ADMIN_RECIPIENTS_QUERY, PROPOSAL_QUERY } from "./proposalNotifyQueries";
import { writeClient } from "@/sanity/lib/serverClient";

import { getAllowlist, isEmailAllowed, rolesForMember } from "./assignmentEmail";
import { isDeliveryBlocked } from "./deliveryFirewall";
import { SEND_CONCURRENCY, SEND_TIMEOUT_MS, sendEmail } from "./email";
import { serviceIdentity } from "./emailServiceLabel";
import { buildGroupedEmail } from "./notificationEmail";
import { wantsNotification } from "./notifyPrefs";
import { assignedMemberRefsQuery } from "./notifyTargets";
import {
  LINE_PREF,
  classifyLeadNotes,
  classifyProposalMessages,
  type LeadNoteMessage,
  classifyRole,
  classifySetlist,
  normalizeSnapshotRows,
  type Line,
} from "./outboxClassify";
// A generic "positive number, or the fallback" env parser whose name records its
// first caller. Reused rather than re-implemented: it already rejects `""`,
// non-numeric and non-positive values, and has its own tests.
import {
  isDue,
  parseMinutesEnv as parsePositiveEnv,
  songRowsFrom,
  type NoticeKind,
  type OutboxSongRow,
} from "./outboxNotice";
import { normalizeStoredSeats, storedRoleDate } from "./roleWriteRequest";
import { runFlushPushStage } from "./outboxFlushPush";

const TIMEZONE = "America/Mexico_City";

/** Max DISTINCT RECIPIENTS per sweep — see §1: it must exceed the largest
 * per-service seat count, which for a Sunday on this team is 12–20. */
export const EMAIL_LIMIT = parsePositiveEnv(process.env.NOTIFY_FLUSH_EMAIL_LIMIT, 40);

/**
 * Wall-clock bound on the SEND STAGE, inside the hosting route's maxDuration.
 *
 * "Send stage" is literal: the clock starts immediately before the first
 * `sendEmail`, not at the top of the sweep. §1 states the budget as
 * `ms_per_send × EMAIL_LIMIT < SEND_BUDGET_MS`, and charging the read phase
 * (the due-notices fetch, one recipient round trip per candidate, one
 * `Patch.commit()` per claim, 2–3 reads per classification, the members read,
 * the titles read and the leader-names read) against it would silently turn that into
 * `ms_per_send × EMAIL_LIMIT < SEND_BUDGET_MS − read_time`.
 */
export const SEND_BUDGET_MS = parsePositiveEnv(process.env.NOTIFY_SEND_BUDGET_MS, 40_000);

/**
 * Wall clock measured from the TOP of the sweep, past which stage 7 refuses to
 * start another send — the reserve that keeps stage 8 reachable.
 *
 * `SEND_BUDGET_MS` deliberately does not charge for the read phase, which is the
 * right call for the inequality in §1 and the wrong one for staying alive: reads
 * plus a full send budget can already reach the hosting route's `maxDuration = 60`
 * on their own, and a sweep killed there never consumes what it claimed. The
 * claims then outlive the process, the 5-minute lease re-offers exactly the same
 * batch, and the next sweep dies in the same place — the outbox stops making
 * progress permanently, which is how one slow evening on 2026-08-06 cost the team
 * a day of notifications.
 *
 * So this is not a second send budget; it is the promise that stage 8 runs. 15 s
 * of the route's 60 is what stage 8 needs for one `Patch.commit()` per claimed
 * notice at `EMAIL_LIMIT`-scale batches, plus the response.
 */
export const SWEEP_DEADLINE_MS = 45_000;

/**
 * How many candidate notices one sweep looks at. `deferred` counts the due
 * notices left behind INSIDE this window; nothing accumulates in normal
 * operation, and §3's liveness alarm is what notices a backlog that does.
 */
const SCAN_LIMIT = 200;

export interface SweepReport {
  claimed: number;
  emailed: number;
  consumed: number;
  deferred: number;
  /** Recipients never attempted this sweep (informational; repended, not destroyed). */
  unserved: number;
  /** Notices returned to `pending` for another sweep to finish. */
  repended: number;
  /** Recipients never attempted whose notices were consumed anyway. */
  lost: number;
  /**
   * Sends ATTEMPTED that did not succeed. Their notices are consumed anyway —
   * `sendOne` marks a recipient attempted before awaiting, deliberately, so the
   * at-most-once contract holds — which means a failure is discharged exactly
   * like a success and `lost` cannot see it.
   *
   * That is survivable and silent, and silent is the part this field fixes.
   * `SEND_CONCURRENCY = 8` turns one provider throttle into up to eight
   * destroyed notifications at once, and Gmail throttles per ACCOUNT, so the
   * failure arrives as a wave rather than as one bad address.
   */
  failed: number;
  /**
   * Recipients discharged without a send even being attempted: no member
   * document, no email address, or blocked by `EMAIL_ALLOWLIST`. Also consumed,
   * also invisible to `lost`, and previously not logged at all — a member
   * missing an email address simply never received anything and nothing said so.
   */
  skipped: number;
}

export interface SweepOptions {
  emailLimit?: number;
  sendBudgetMs?: number;
  /**
   * Overrides `SWEEP_DEADLINE_MS` for THIS sweep. Exists for layer 2, whose
   * sweep is hosted inside a write route that has already spent part of its own
   * `maxDuration` — and this clock runs from the top of the SWEEP, so it never
   * accounted for that. Derating the send budget alone leaves the whole-sweep
   * bound at 45 s, which the host route cannot afford on top of its own work.
   */
  sweepDeadlineMs?: number;
  /**
   * N-P1 D11.4: the absolute time (ms) the HOSTING ROUTE must be done by — the
   * flush route and the daily cron pass their start + 55 s, layer 2 its commit
   * + 50 s. Stage 9 (the flush pushes) runs only with ≥ 4 s left before it, and
   * it also caps this sweep's own deadline (A5) so stage 8 keeps its reserve
   * when the sweep starts late in its route. Absent: no stage 9.
   */
  routeDeadlineAt?: number;
}

/**
 * A5: what stage 8 (and stage 9's floor) keep before `routeDeadlineAt`. At a
 * route start of 0 and a deadline of 55 s this leaves exactly today's 45 s
 * sweep deadline, so only a sweep started late in its route is cut.
 */
export const STAGE_8_RESERVE_MS = 10_000;

type RoleTypeName = "sunday_role" | "saturday_role" | "special_role";

interface StoredNotice {
  _id: string;
  _rev: string;
  kind: NoticeKind;
  subjectKey: string;
  memberId: string | null;
  roleId: string | null;
  proposalId: string | null;
  serviceDate: string;
  roleType: RoleTypeName | null;
  before?: {
    beforeRoles?: string[];
    beforeSongs?: OutboxSongRow[];
    beforeNotes?: string;
    /**
     * `leadNotes` only, and ABSENT on a notice minted by pre-Child-B code —
     * which is why the classifier tests `typeof === "number"` rather than
     * truthiness: `0` is the legitimate first-message case.
     */
    beforeMessageCount?: number;
  } | null;
  knownRecipients?: string[] | null;
  servedRecipients?: string[] | null;
  /** `role` only: who made the changes (N-P1 D11.4), appended at each upsert. */
  actors?: string[] | null;
  /** `setlist` only — see the schema field and ADR-0054. */
  announcedRecipients?: string[] | null;
  /** `setlist` only: «Setlist de la semana» already went for this notice's songs (ADR-0106). */
  songsAnnounced?: boolean | null;
  firstQueuedAt: string;
  notifyAfter: string;
  deadline: string;
  status: "pending" | "sending";
  claimedAt: string | null;
}

interface ClaimedNotice {
  notice: StoredNotice;
  /** The revision the CLAIM returned — the one stage 8 asserts. */
  claimRev: string;
}

interface StoredMember {
  _id: string;
  email?: string;
  alias?: string;
  member_name?: string;
  notifPrefs?: unknown;
}

interface Pair {
  noticeId: string;
  recipientId: string;
  line: Line;
}

// ── Queries ─────────────────────────────────────────────────────────────────

/**
 * A SUPERSET of due-ness, narrowed by `isDue` in memory. `status == "sending"`
 * is included wholesale because the lease clause is a time comparison against
 * `claimedAt + CLAIM_TTL`, and `isDue` is the single authority on it.
 */
const DUE_NOTICES_QUERY = `*[_type == "notificationOutbox" && (status == "sending" || notifyAfter <= $now || deadline <= $now)] | order(firstQueuedAt asc) [0...${SCAN_LIMIT}] {
  _id, _rev, kind, subjectKey, memberId, roleId, proposalId, serviceDate, roleType,
  before, knownRecipients, servedRecipients, actors, announcedRecipients, songsAnnounced, firstQueuedAt, notifyAfter, deadline, status, claimedAt
}`;

/**
 * §4: participants of THAT service, across all five member-referencing seats,
 * scoped to the notice's role type. `published != false` is carried at the
 * query per the member-facing-read invariant — not left to a later drop rule.
 */
const SETLIST_RECIPIENTS_QUERY = assignedMemberRefsQuery(
  "_type == $roleType && _id == $roleId && published != false",
);

/**
 * The member documents that are accounts, not people: the UX-review service
 * account (`service-account-*`, docs/SOLVER_AND_INFRA.md §Accounts) and the
 * dev-verify bot «Verificador (bot)» (docs/DEV_VERIFY.md).
 */
const SYSTEM_MEMBER_IDS_GROQ = `(string::startsWith(_id, "service-account-") || _id == "member-dev-verify")`;

/**
 * The setlist's LISTENERS: worship members who hear about it without serving on
 * it (ADR-0054). A NEW setlist («Setlist listo», `$everyone`) goes to the whole
 * worship team; a CHANGE («El setlist cambió») only to the console team (Tipo
 * `foh`), who prepare the mix per song whether or not they run it that day.
 * Changes stay narrow because they repeat with every edit and the sender is a
 * free Gmail account (~500 recipients a day for ALL mail, not only this).
 *
 * "The team" is every worship member with app access (`disabled != true`),
 * WITH OR WITHOUT a Tipo — Frank's call on 2026-10-13: someone with no Tipo
 * serves in no seat but still hears about the setlist. The two system accounts
 * (`SYSTEM_MEMBER_IDS_GROQ`) are not people and are never listeners. Kids-only
 * volunteers are not part of it (`WORSHIP_AUDIENCE_GROQ_FILTER`, the setlist
 * push's own filter).
 * The role's `published != false` gates this list exactly as it gates the
 * participants, so a draft service has no listeners at the query.
 */
// Exported for the migration's `selfcheck` (plan 2026-12-16-member-private-data §7): the audience is
// checked both ways against the profile, so a moved Kids-only or disabled member is proven absent.
export const SETLIST_LISTENERS_QUERY = `*[_type == "teamMembers" && ${WORSHIP_AUDIENCE_GROQ_FILTER} && !${SYSTEM_MEMBER_IDS_GROQ} && ${priv("disabled")} != true && ($everyone || "foh" in ${priv("memberType")}) && count(*[_type == $roleType && _id == $roleId && published != false]) > 0]{ _id, "console": coalesce("foh" in ${priv("memberType")}, false) }`;

/** One projection for both role-shaped notices: seats for `role`, songs for a
 * special-service `setlist`, the publication/date state both classify on, and a
 * special's name and time for the email header. */
const ROLE_QUERY = `*[_type == $roleType && _id == $roleId][0]{
  _id, _type, published, week, date, service_name, time, Lead, BGVs, Chorus, instruments, foh_team, songs
}`;

const WEEKEND_SONGS_QUERY = `*[_type == $setlistType && week == $week][0].songs`;

/** A setlist due BECAUSE of its deadline still gets a few more sweeps when its read fails (ADR-0106). */
const UNREAD_GRACE_MS = 15 * 60_000;

/** The catalogue's own keys: a row with no `play_key` is SHOWN in its song's key on every screen (ADR-0106). */
const SONG_KEYS_QUERY = `*[_type == "post" && _id in $ids]{ _id, key }`;

const SONG_TITLES_QUERY = `*[_type == "post" && _id in $ids]{ _id, title }`;

// Through priv() (ADR-0095). The outbox recipient resolver; exported for the migration's `selfcheck`
// (plan 2026-12-16-member-private-data §7), which checks it still resolves a moved member's email.
export const MEMBERS_QUERY = `*[_type == "teamMembers" && _id in $ids]{ _id, ${memberFields(["email", "alias", "member_name", "notifPrefs"])} }`;

/** A worship night's song leaders, named in the setlist email (spec §8). */
const LEADER_NAMES_QUERY = `*[_type == "teamMembers" && _id in $ids && defined(${priv("member_name")})]{ _id, ${memberFields(["alias", "member_name"])} }`;

const WEEKEND_SETLIST_TYPE: Record<string, string> = {
  sunday_role: "featuredSongs",
  saturday_role: "saturdarSongs",
};

/** A proposal that is still reviewable. `draft`, `approved` and a deleted
 * proposal all drop (§1). */
const REVIEWABLE_STATUSES = new Set(["pending", "changes_requested"]);

// ── Small helpers ───────────────────────────────────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object";

function log(event: string, fields: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ event, ...fields }));
}

function logError(event: string, fields: Record<string, unknown>, err?: unknown): void {
  console.error(JSON.stringify({ event, ...fields }), err ?? "");
}


function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function minusServed(ids: string[], notice: StoredNotice): string[] {
  const served = new Set(notice.servedRecipients ?? []);
  if (!served.size) return ids;
  return ids.filter((id) => !served.has(id));
}

// ── Stage 2a: recipients (a COUNT, before anything is claimed) ──────────────

async function resolveRecipients(notice: StoredNotice): Promise<string[]> {
  if (notice.kind === "role") return minusServed(notice.memberId ? [notice.memberId] : [], notice);
  if (notice.kind === "leadNotes") {
    const rows = await operationalClient.fetch<string[] | null>(ADMIN_RECIPIENTS_QUERY, {});
    return minusServed(unique(rows ?? []), notice);
  }
  const { participants, listeners } = await resolveSetlistAudience(notice);
  return minusServed(unique([...participants, ...listeners]), notice);
}

/**
 * A `setlist` notice's audience in its two halves: the service's PARTICIPANTS
 * (all five seats) and its LISTENERS (`SETLIST_LISTENERS_QUERY`). Which
 * listeners depends on what the flush will say, and that is fixed by the
 * snapshot: an empty `beforeSongs` can only classify as «Setlist listo».
 *
 * A listener the announcement already reached (`announcedRecipients`) is left
 * out unless they are console: an edit landing while a large announcement is
 * part-sent clears `servedRecipients`, and without this the whole team would get
 * «Setlist listo» twice. The console team still hears that edit, as they hear
 * every change; participants are untouched (pre-existing behaviour).
 */
async function resolveSetlistAudience(
  notice: StoredNotice,
): Promise<{ participants: string[]; listeners: string[] }> {
  if (!notice.roleId || !notice.roleType) return { participants: [], listeners: [] };
  const params = { roleType: notice.roleType, roleId: notice.roleId };
  const everyone = normalizeSnapshotRows(notice.before?.beforeSongs).length === 0;
  const [participants, rows] = await Promise.all([
    operationalClient.fetch<string[] | null>(SETLIST_RECIPIENTS_QUERY, params),
    operationalClient.fetch<{ _id: string; console?: boolean }[] | null>(SETLIST_LISTENERS_QUERY, {
      ...params,
      everyone,
    }),
  ]);
  const announced = new Set(notice.announcedRecipients ?? []);
  const listeners = (rows ?? [])
    .filter((r) => r.console || !announced.has(r._id))
    .map((r) => r._id);
  return { participants: participants ?? [], listeners };
}

// ── Stage 4: classification against live state ──────────────────────────────

/**
 * Per-sweep memo for the subject read, reset at the top of every sweep.
 *
 * Notices are one per (member, subject), so a batch is naturally MANY notices
 * over FEW subjects: the 2026-08-06 backlog was 28 role notices across exactly
 * two Sunday services. Unmemoized that is 28 sequential round trips for two
 * documents, and it was the read phase — not the sends — that pushed the sweep
 * past its deadline once the batch grew.
 *
 * Every notice in one sweep therefore classifies against the subject as of the
 * first read of it, which is if anything more coherent than each notice reading
 * its own moment. Two overlapping sweeps in one warm instance can reset each
 * other's memo; the cost is a repeated read, never a wrong one.
 */
let roleReadCache = new Map<string, Record<string, unknown> | null>();

async function fetchRole(notice: StoredNotice): Promise<Record<string, unknown> | null> {
  if (!notice.roleId || !notice.roleType) return null;
  const key = `${notice.roleType}:${notice.roleId}`;
  // The memo current when this read STARTED: under Fluid compute another sweep on this
  // instance may swap in its own while the read is in flight, and an older read must not
  // land in the newer sweep's memo (ADR-0074).
  const cache = roleReadCache;
  const memo = cache.get(key);
  if (memo !== undefined) return memo;
  const row = await operationalClient.fetch<Record<string, unknown> | null>(ROLE_QUERY, {
    roleType: notice.roleType,
    roleId: notice.roleId,
  });
  const value = isObj(row) ? row : null;
  cache.set(key, value);
  return value;
}

/**
 * A special's name and time ride on its line, read live like the date, so the
 * email can tell same-day sets apart. Weekend roles carry neither and pass
 * through untouched; a vanished role has none, and the header says «Servicio
 * especial».
 */
function withServiceIdentity(line: Line, role: Record<string, unknown> | null): Line {
  if (line.roleType !== "special_role") return line;
  return { ...line, ...serviceIdentity(role) };
}

async function classifyRoleNotice(notice: StoredNotice, today: string): Promise<Pair[]> {
  const memberId = notice.memberId;
  if (!memberId) return [];
  const role = await fetchRole(notice);
  const roleExists = !!role;
  const line = classifyRole({
    before: notice.before?.beforeRoles ?? [],
    after: role ? rolesForMember(memberId, normalizeStoredSeats(role)) : [],
    // Live state wins whenever the subject document exists; the queue-time
    // snapshot is the fallback for a role that is gone (§1).
    serviceDate: (role ? storedRoleDate(role) : null) ?? notice.serviceDate,
    roleType: notice.roleType,
    today,
    roleExists,
    // `published` is only a real reading while the document is there.
    // `classifyRole`'s unpublish guard is gated on `roleExists` precisely so
    // this value cannot decide a deleted role's fate — a vanished role still
    // owes its assignees "Ya no participas".
    published: role ? role.published !== false : true,
  });
  return line ? [{ noticeId: notice._id, recipientId: memberId, line: withServiceIdentity(line, role) }] : [];
}

async function liveSetlistRows(
  notice: StoredNotice,
  role: Record<string, unknown>,
): Promise<OutboxSongRow[]> {
  if (notice.roleType === "special_role") return songRowsFrom(role.songs);
  const setlistType = WEEKEND_SETLIST_TYPE[notice.roleType ?? ""];
  const week = storedRoleDate(role);
  if (!setlistType || !week) return [];
  const songs = await operationalClient.fetch<unknown>(WEEKEND_SONGS_QUERY, { setlistType, week });
  return songRowsFrom(songs);
}

/**
 * Both sides of a setlist with the key the app shows for each row: its own, or the song's when it has none. So «blank →
 * A» on a song in G reads «de G a A», and «blank → G» is no change at all. One read, only when a row is blank; if it
 * fails the rows stay as stored.
 */
async function withShownKeys(before: OutboxSongRow[], after: OutboxSongRow[]): Promise<[OutboxSongRow[], OutboxSongRow[]]> {
  const blank = unique([...before, ...after].filter((r) => !r.key.trim()).map((r) => r.ref));
  if (!blank.length) return [before, after];
  try {
    const rows = await operationalClient.fetch<{ _id: string; key?: unknown }[] | null>(SONG_KEYS_QUERY, { ids: blank });
    const keys = new Map((rows ?? []).flatMap((r) => (typeof r?.key === "string" && r.key.trim() ? [[r._id, r.key] as const] : [])));
    const shown = (r: OutboxSongRow) => (r.key.trim() ? r : { ...r, key: keys.get(r.ref) ?? r.key });
    return [before.map(shown), after.map(shown)];
  } catch (err) {
    logError("notify_sweep_song_keys_failed", { ids: blank.length }, err);
    return [before, after];
  }
}

async function classifySetlistNotice(
  notice: StoredNotice,
  today: string,
  setlistLines: Map<string, Line>,
): Promise<Pair[]> {
  const role = await fetchRole(notice);
  // §4: a `setlist` notice whose role is gone is dropped, silently. Stated
  // rather than left to converge by accident on an empty audience.
  if (!role) return [];

  const liveDate = storedRoleDate(role);
  const [before, after] = await withShownKeys(
    normalizeSnapshotRows(notice.before?.beforeSongs),
    await liveSetlistRows(notice, role),
  );
  const common = {
    after,
    serviceDate: liveDate ?? notice.serviceDate,
    roleType: notice.roleType,
    today,
    roleExists: true,
    published: role.published !== false,
    // A date move invalidates the snapshot: `before.songs` was captured against
    // another week's setlist, so there is nothing truthful to say.
    dateMatches: liveDate === notice.serviceDate,
  };

  const classified = classifySetlist({ ...common, before });
  // Nothing changed for the subject → nothing to introduce anybody to either.
  if (!classified) return [];
  const changed = withServiceIdentity(classified, role);
  setlistLines.set(notice._id, changed);
  // A recipient absent from `knownRecipients` is new to the subject and is
  // INTRODUCED ("Setlist listo") rather than sent a diff against a list they
  // never saw. The `role` kind needs no equivalent (its snapshot is that one
  // member's own seats) and `leadNotes` renders no diff at all.
  const introducedLine = classifySetlist({ ...common, before: [] });
  const introduced = introducedLine ? withServiceIdentity(introducedLine, role) : null;
  const known = new Set(notice.knownRecipients ?? []);
  // The AUTHORITATIVE recipient set, re-read after the claim: a member added
  // five minutes after the setlist changed still gets the email (§1). Stage 2's
  // read was only a count, taken before anything was claimed.
  const { participants, listeners } = await resolveSetlistAudience(notice);
  // Anyone the listeners query returns gets the diff on a change, never an
  // introduction: «Setlist listo» already went to the whole team when the setlist
  // was new, and the change email lists the full current setlist anyway. That
  // includes a console member newly seated on the service. Only a participant
  // who is neither known nor a listener is introduced.
  const listening = new Set(listeners);
  const recipients = minusServed(unique([...participants, ...listeners]), notice);
  return recipients.map((recipientId) => ({
    noticeId: notice._id,
    recipientId,
    line: known.has(recipientId) || listening.has(recipientId) ? changed : (introduced ?? changed),
  }));
}

/**
 * The body of the newest `lead_note`, or `""` when there is none — precisely
 * what the `lead_notes` mirror held, which is why the legacy branch compares
 * against it. The array is append-only, so "newest" is the last element.
 */
function newestBody(messages: readonly LeadNoteMessage[]): string {
  const last = messages[messages.length - 1];
  return typeof last?.body === "string" ? last.body : "";
}

async function classifyLeadNotesNotice(notice: StoredNotice, today: string): Promise<Pair[]> {
  if (!notice.proposalId) return [];
  const row = await operationalClient.fetch<Record<string, unknown> | null>(PROPOSAL_QUERY, {
    proposalId: notice.proposalId,
  });
  const proposal = isObj(row) ? row : null;
  const liveDate = typeof proposal?.service_date === "string" ? proposal.service_date.slice(0, 10) : null;
  // GROQ returns `null`, not `[]`, when `messages` is absent. Coerced HERE, at
  // the call site, as §The projection requires — `classifyProposalMessages` is
  // total over `null` too, but the newest-message read below is not.
  const leadMessages: LeadNoteMessage[] = Array.isArray(proposal?.leadMessages)
    ? (proposal.leadMessages as LeadNoteMessage[])
    : [];
  const serviceDate = liveDate ?? notice.serviceDate;
  const reviewable = !!proposal && REVIEWABLE_STATUSES.has(String(proposal.status ?? ""));

  // A notice minted by PRE-Child-B code carries `beforeNotes` and no count.
  // `typeof`, not truthiness: `beforeMessageCount: 0` is the legitimate
  // first-message case and belongs on the new path.
  //
  // Such a notice is CLASSIFIED, never dropped. Dropping is safe — no pairs, so
  // `partitionClaimed` routes it to `toConsume` and the `finally` deletes it —
  // but it is not correct: a notice that yields no pairs contributes no pending
  // recipients, so `countLost` reports nothing and a real message vanishes with
  // no signal anywhere.
  //
  // `after` is the NEWEST `lead_note` body, not the live `lead_notes` field.
  // That field is what the mirror used to hold, so this reproduces today's
  // semantics exactly — one email carrying the lead's most recent word — while
  // staying correct once nothing writes the mirror.
  const line =
    typeof notice.before?.beforeMessageCount === "number"
      ? classifyProposalMessages({
          beforeCount: notice.before.beforeMessageCount,
          leadMessages,
          serviceDate,
          today,
          reviewable,
        })
      : classifyLeadNotes({
          before: notice.before?.beforeNotes ?? "",
          after: newestBody(leadMessages),
          serviceDate,
          today,
          reviewable,
        });
  if (!line) return [];
  const recipients = await resolveRecipients(notice);
  const named = withProposalService(line, proposal);
  return recipients.map((recipientId) => ({ noticeId: notice._id, recipientId, line: named }));
}

/**
 * A proposal for a special names that special in the «Mensajes de la propuesta»
 * header, read live through `service_ref` like the role notices read theirs. The
 * classifiers leave `roleType` null on this line; it becomes `special_role` here
 * whenever the proposal is for a special, so even an unresolvable reference
 * reads «Servicio especial» rather than passing for a weekend service.
 */
function withProposalService(line: Line, proposal: Record<string, unknown> | null): Line {
  const service = isObj(proposal?.service) ? proposal.service : null;
  const special = service ? service._type === "special_role" : proposal?.service_type === "special";
  if (!special) return line;
  return withServiceIdentity({ ...line, roleType: "special_role" }, service);
}

function classifyNotice(notice: StoredNotice, today: string, setlistLines: Map<string, Line>): Promise<Pair[]> {
  if (notice.kind === "role") return classifyRoleNotice(notice, today);
  if (notice.kind === "leadNotes") return classifyLeadNotesNotice(notice, today);
  return classifySetlistNotice(notice, today, setlistLines);
}

// ── Stage 8: consume ────────────────────────────────────────────────────────

/**
 * `delete()` takes no revision precondition — `ifRevisionId` is a `Patch`
 * method only — so the guard is a revision-asserting NO-OP patch in the same
 * transaction, asserting the revision the CLAIM returned. Same shape as the
 * guarded role delete (`app/api/admin/roles/[id]/route.ts:458`). A notice
 * re-pended by a writer during the send therefore fails to delete and survives
 * to be re-classified, which is the correct outcome.
 *
 * One transaction PER NOTICE: a batched transaction would roll the whole batch
 * back on one conflict.
 */
/**
 * How many consumes are in flight at once.
 *
 * Still one transaction per notice — each asserts its OWN claim revision, and a
 * batched transaction would abort the whole set on one conflict — but they no
 * longer wait in line. Sequentially, an `EMAIL_LIMIT`-scale batch is that many
 * round trips at the very end of the sweep, which is the least affordable moment
 * it could ask for them: on 2026-08-07 a 29-notice batch reached stage 8 with
 * ~12 s left and the function was killed partway through, leaving claims behind
 * for the lease to re-offer. Bounded rather than unbounded so a large batch
 * cannot open an arbitrary number of connections at once.
 */
const CONSUME_CONCURRENCY = 8;

/**
 * How many claims are in flight at once. Same shape and same reason as
 * `CONSUME_CONCURRENCY`, at the other end of the sweep — stage 3 pays one round
 * trip per notice too, and it pays them BEFORE any email is sent, so a serial
 * claim of a large batch consumes the budget that batch needed.
 */
const CLAIM_CONCURRENCY = 8;

/** Consume the notices; answers the ids actually DELETED (stage 9 pushes only for those). */
async function consume(claimed: ClaimedNotice[]): Promise<string[]> {
  const consumed: string[] = [];
  const consumeOne = async (c: ClaimedNotice): Promise<void> => {
    try {
      await writeClient
        .transaction()
        .patch(c.notice._id, (p) => p.ifRevisionId(c.claimRev).set({ status: "sending" }))
        .delete(c.notice._id)
        .commit();
      consumed.push(c.notice._id);
    } catch (err) {
      // Unchanged contract: one failed consume costs only its own notice, which
      // the lease re-offers. It must never abort the rest of the batch.
      logError("notify_sweep_consume_failed", { id: c.notice._id }, err);
    }
  };
  for (let i = 0; i < claimed.length; i += CONSUME_CONCURRENCY) {
    await Promise.all(claimed.slice(i, i + CONSUME_CONCURRENCY).map(consumeOne));
  }
  return consumed;
}

interface RependInput {
  notice: ClaimedNotice;
  servedRecipients?: string[];
  /** `setlist` only: `servedRecipients` ∪ the stored list (ADR-0054). */
  announcedRecipients?: string[];
}

/**
 * Return a claimed notice to `pending` so the next sweep can finish unserved
 * recipients. Uses the claim revision — a writer re-pend during the send still
 * wins via revision conflict, same as consume.
 */
async function repend(inputs: RependInput[]): Promise<number> {
  let repended = 0;
  const rependOne = async (input: RependInput): Promise<void> => {
    const patch: Record<string, unknown> = {
      status: "pending",
      claimedAt: null,
      // Immediately due: the debounce already ran; only the send budget stopped us.
      notifyAfter: new Date().toISOString(),
    };
    if (input.servedRecipients) patch.servedRecipients = input.servedRecipients;
    if (input.announcedRecipients) patch.announcedRecipients = input.announcedRecipients;
    try {
      await writeClient
        .patch(input.notice.notice._id)
        .ifRevisionId(input.notice.claimRev)
        .set(patch)
        .commit();
      repended++;
    } catch (err) {
      // Stays `sending` with the claim lease — re-offered when the lease expires.
      logError("notify_sweep_repend_failed", { id: input.notice.notice._id }, err);
    }
  };
  for (let i = 0; i < inputs.length; i += CONSUME_CONCURRENCY) {
    await Promise.all(inputs.slice(i, i + CONSUME_CONCURRENCY).map(rependOne));
  }
  return repended;
}

/**
 * Split claimed notices into those fully discharged (consume) and those with
 * recipients the send stage never reached (re-pend). Failed sends still consume
 * that recipient (no retry); only never-attempted recipients stay on the notice.
 */
function partitionClaimed(
  claimed: ClaimedNotice[],
  classifiedIds: Set<string>,
  pendingByNotice: Map<string, Set<string>> | null,
  attemptedRecipientIds: Set<string>,
): { toConsume: ClaimedNotice[]; toRepending: RependInput[] } {
  const toConsume: ClaimedNotice[] = [];
  const toRepending: RependInput[] = [];

  for (const c of claimed) {
    if (!classifiedIds.has(c.notice._id)) {
      toRepending.push({ notice: c });
      continue;
    }
    const pending = pendingByNotice?.get(c.notice._id);
    if (!pending?.size) {
      toConsume.push(c);
      continue;
    }
    const attemptedHere = [...pending].filter((r) => attemptedRecipientIds.has(r));
    const neverAttempted = [...pending].filter((r) => !attemptedRecipientIds.has(r));
    if (!neverAttempted.length) {
      toConsume.push(c);
      continue;
    }
    const servedRecipients = unique([...(c.notice.servedRecipients ?? []), ...attemptedHere]);
    toRepending.push({
      notice: c,
      servedRecipients,
      ...(c.notice.kind === "setlist"
        ? { announcedRecipients: unique([...(c.notice.announcedRecipients ?? []), ...servedRecipients]) }
        : {}),
    });
  }

  return { toConsume, toRepending };
}

/** Count recipients never attempted whose notices were consumed anyway. */
function countLost(
  consumed: ClaimedNotice[],
  pendingByNotice: Map<string, Set<string>> | null,
  attemptedRecipientIds: Set<string>,
): number {
  let lost = 0;
  for (const c of consumed) {
    const pending = pendingByNotice?.get(c.notice._id);
    if (!pending) continue;
    for (const r of pending) {
      if (!attemptedRecipientIds.has(r)) lost++;
    }
  }
  return lost;
}

// ── The pipeline ────────────────────────────────────────────────────────────

export async function sweepOutbox(opts: SweepOptions = {}): Promise<SweepReport> {
  const emailLimit = opts.emailLimit ?? EMAIL_LIMIT;
  const sendBudgetMs = opts.sendBudgetMs ?? SEND_BUDGET_MS;
  /** Whole-sweep wall clock — for the completion log only, never for the budget. */
  const sweepStartedAt = Date.now();
  // A5: a sweep started late in its route keeps stage 8's reserve before the
  // route's deadline, whatever clock its caller handed it.
  const sweepDeadlineMs =
    opts.routeDeadlineAt === undefined
      ? (opts.sweepDeadlineMs ?? SWEEP_DEADLINE_MS)
      : Math.max(
          0,
          Math.min(opts.sweepDeadlineMs ?? SWEEP_DEADLINE_MS, opts.routeDeadlineAt - sweepStartedAt - STAGE_8_RESERVE_MS),
        );
  /** Stage-7 wall clock, set where stage 7 begins; `null` if it never ran. */
  let sendMs: number | null = null;
  // Scoped to THIS sweep: stage 4 must classify against state read now, not
  // against whatever a previous invocation of this warm instance saw.
  roleReadCache = new Map();
  const report: SweepReport = {
    claimed: 0,
    emailed: 0,
    consumed: 0,
    deferred: 0,
    unserved: 0,
    repended: 0,
    lost: 0,
    failed: 0,
    skipped: 0,
  };

  // ── 1. Gate ───────────────────────────────────────────────────────────────
  // BEFORE anything is claimed, and before the outbox is even read. A
  // verification run must not mail the team, and `sendEmail` returns the same
  // `{ok:false}` for a firewall block, missing configuration and a genuine SMTP
  // failure alike — so it is useless for deciding whether to consume.
  if (isDeliveryBlocked()) {
    log("notify_sweep_blocked", { reason: "delivery_blocked" });
    return report;
  }

  const now = new Date();
  // Server "today" as a CALENDAR day in America/Mexico_City. A naive UTC
  // comparison would drop every notice for today's service from 18:00 local on.
  const today = now.toLocaleDateString("sv", { timeZone: TIMEZONE });

  // ── 2. Select ─────────────────────────────────────────────────────────────
  const candidates = await operationalClient.fetch<StoredNotice[] | null>(DUE_NOTICES_QUERY, {
    now: now.toISOString(),
  });
  const due = (candidates ?? []).filter((n) => isDue(n, now));

  const selected: StoredNotice[] = [];
  const union = new Set<string>();
  for (let i = 0; i < due.length; i++) {
    // The sweep clock reaches stage 2 as well. `resolveRecipients` is one serial
    // round trip per candidate for setlist and leadNotes notices, up to
    // SCAN_LIMIT of them, and nothing here was bounded: a large batch of those
    // could spend the whole sweep SELECTING and leave stage 8 to be killed —
    // the original wedge, through a path stage 7's two clocks never see.
    // Reaching here means the sweep is already too slow to send anything, so it
    // ABANDONS THE SELECTION TOO rather than claiming it. Nothing has been
    // claimed yet, and an unclaimed notice is simply still pending — so this
    // path costs a delay and cannot cost a notification. Claiming a batch this
    // late would hand stage 4 work it has no time to classify, which is how the
    // first version of this guard turned a stall into silent deletion.
    if (Date.now() - sweepStartedAt >= sweepDeadlineMs) {
      report.deferred = due.length - i + selected.length;
      log("notify_sweep_select_deadline", {
        deferred: report.deferred,
        abandonedSelection: selected.length,
      });
      selected.length = 0;
      break;
    }
    const notice = due[i];
    const recipients = await resolveRecipients(notice);
    if (!selected.length && recipients.length > emailLimit) {
      // Oversized: taken ALONE, deliberately exceeding the budget. Splitting one
      // notice's recipients across sweeps would reintroduce per-recipient
      // progress, which one document per subject cannot represent.
      selected.push(notice);
      report.deferred = due.length - 1;
      break;
    }
    const next = new Set(union);
    for (const r of recipients) next.add(r);
    if (next.size > emailLimit) {
      report.deferred = due.length - i;
      break;
    }
    selected.push(notice);
    for (const r of recipients) union.add(r);
  }
  if (report.deferred > 0) {
    // Silent truncation is not acceptable (§1).
    log("notify_sweep_deferred", {
      deferred: report.deferred,
      selected: selected.length,
      emailLimit,
    });
  }
  if (!selected.length) return report;

  // ── 3. Claim ──────────────────────────────────────────────────────────────
  // A patch commit, NOT a transaction: `Transaction.commit()` resolves to a
  // MultipleMutationResult carrying no `_rev`, while `Patch.commit()` returns
  // the patched document — and stage 8 asserts the revision this returns.
  // One commit per notice, because a batched transaction would abort the whole
  // sweep on one conflict; the intended behaviour is that a failed claim drops
  // only that notice (another sweeper has it, or a writer just re-pended it).
  const claimed: ClaimedNotice[] = [];
  // IN WAVES, for the same reason stage 8 is: one round trip per notice, taken
  // serially, is a cost that scales with the batch and is paid BEFORE a single
  // email is sent. A monthly role publish is the large-batch case by design —
  // and on 2026-08-07 a 27-notice claim took 27.7 s of a 45 s sweep, so stage 7
  // was refused its first wave and the whole batch was consumed with
  // `emailed: 0`. The sweep spent its life taking ownership of work it then had
  // no time to do.
  //
  // Still one `Patch.commit()` per notice, each asserting its OWN revision: a
  // batched transaction would abort every claim on one conflict, and a lost
  // claim is supposed to cost only its own notice.
  const claimOne = async (notice: StoredNotice): Promise<ClaimedNotice | null> => {
    try {
      const patched = await writeClient
        .patch(notice._id)
        .ifRevisionId(notice._rev)
        .set({ status: "sending", claimedAt: now.toISOString() })
        .commit();
      const claimRev = typeof patched?._rev === "string" ? patched._rev : null;
      if (!claimRev) {
        // Nothing to assert later, so this notice cannot be consumed safely.
        // Drop it and let the lease expiry re-offer it.
        logError("notify_sweep_claim_unrevisioned", { id: notice._id });
        return null;
      }
      return { notice, claimRev };
    } catch (err) {
      logError("notify_sweep_claim_lost", { id: notice._id }, err);
      return null;
    }
  };
  const claimStartedAt = Date.now();
  for (let i = 0; i < selected.length; i += CLAIM_CONCURRENCY) {
    const wave = await Promise.all(selected.slice(i, i + CLAIM_CONCURRENCY).map(claimOne));
    // `map` preserves order, so classification and therefore the line order
    // inside each grouped email are unchanged by the waves.
    for (const c of wave) if (c) claimed.push(c);
  }
  const claimMs = Date.now() - claimStartedAt;
  report.claimed = claimed.length;
  if (!claimed.length) return report;

  // From here EVERY claimed notice is discharged on every path — including a
  // throw — which is what `finally` is for. Unserved recipients are re-pended,
  // not destroyed; only fully-discharged notices are consumed.
  const classifiedIds = new Set<string>();
  let pendingByNotice: Map<string, Set<string>> | null = null;
  const attemptedRecipientIds = new Set<string>();
  // N-P1 D11.4: every notice's classified lines, BEFORE the served skip and the
  // email-preference filter, kept outside the `try` so stage 9 sees them on every
  // path that claimed something (the early returns and the `catch` included).
  const pairsByNotice = new Map<string, Pair[]>();
  // ADR-0106: a setlist notice's own line, kept apart from who is left to email: a notice finished over several
  // sweeps can reach its last one with nobody left, and its push still has to go.
  const setlistLines = new Map<string, Line>();
  try {
    // ── 4. Classify ─────────────────────────────────────────────────────────
    const pairs: Pair[] = [];
    let classified = 0;
    const pending = new Map<string, Set<string>>();
    for (const c of claimed) {
      // Bounded for the same reason stage 2 is, and it matters MORE here because
      // these notices are already claimed: overrunning means the function dies
      // before stage 8 and the lease has to re-offer them.
      //
      // THE TAIL IS COUNTED AS UNSERVED, and that is the whole point. An
      // unclassified notice produces no line, so it never reaches stage 7's
      // entries and stage 7 cannot count it — yet stage 8 deletes it anyway.
      // The first version of this guard left that gap, which reported
      // `unserved: 0` while destroying the tail and so read as GREEN to the very
      // workflow gate added alongside it to catch exactly this.
      if (Date.now() - sweepStartedAt >= sweepDeadlineMs) {
        report.unserved += claimed.length - classified;
        log("notify_sweep_classify_deadline", {
          classified,
          claimed: claimed.length,
          unclassified: claimed.length - classified,
        });
        break;
      }
      classified++;
      classifiedIds.add(c.notice._id);
      try {
        const noticePairs = await classifyNotice(c.notice, today, setlistLines);
        pairsByNotice.set(c.notice._id, noticePairs);
        const served = new Set(c.notice.servedRecipients ?? []);
        for (const p of noticePairs) {
          if (served.has(p.recipientId)) continue;
          pairs.push(p);
          let set = pending.get(c.notice._id);
          if (!set) {
            set = new Set();
            pending.set(c.notice._id, set);
          }
          set.add(p.recipientId);
        }
      } catch (err) {
        // One unreadable subject must not cost the rest of the batch its email.
        logError("notify_sweep_classify_failed", { id: c.notice._id }, err);
        // A setlist's push rides this flush too (ADR-0106): a failed read re-pends it instead of deleting it unsaid,
        // until a little past the notice's own ceiling, so an unreadable one cannot hold the outbox.
        if (c.notice.kind === "setlist" && now.getTime() < Date.parse(c.notice.deadline) + UNREAD_GRACE_MS) classifiedIds.delete(c.notice._id);
      }
    }
    if (!pairs.length) return report;

    pendingByNotice = pending;

    const memberIds = unique(pairs.map((p) => p.recipientId));
    const memberRows = await operationalClient.fetch<StoredMember[] | null>(MEMBERS_QUERY, {
      ids: memberIds,
    });
    const byId = new Map((memberRows ?? []).map((m) => [m._id, m]));

    // ── 5. Filter, ── 6. Group ──────────────────────────────────────────────
    const grouped = new Map<string, Line[]>();
    for (const { noticeId, recipientId, line } of pairs) {
      const m = byId.get(recipientId);
      if (!m) {
        pending.get(noticeId)?.delete(recipientId);
        continue;
      }
      // The single per-type resolver — nothing reads `notifPrefs` directly.
      if (!wantsNotification(m.notifPrefs, LINE_PREF[line.kind])) {
        pending.get(noticeId)?.delete(recipientId);
        continue;
      }
      const lines = grouped.get(recipientId);
      if (lines) lines.push(line);
      else grouped.set(recipientId, [line]);
    }
    if (!grouped.size) return report;

    // Departed songs' refs exist only in `before`, so titles come from the
    // UNION of before- and after-refs, in one query. A song deleted in the
    // interim simply yields no title and its row renders with the ref.
    const refs = unique(
      [...grouped.values()].flat().flatMap((l) => [
        ...(l.songs ?? []).map((s) => s.ref),
        ...(l.beforeSongs ?? []).map((s) => s.ref),
      ]),
    );
    const titles = new Map<string, string>();
    if (refs.length) {
      const rows = await operationalClient.fetch<{ _id: string; title?: string }[] | null>(
        SONG_TITLES_QUERY,
        { ids: refs },
      );
      for (const row of rows ?? []) if (row?._id && row.title) titles.set(row._id, row.title);
    }

    // A worship night's song leaders, named after each title (spec §8), and in
    // «Qué cambió» with who led before (ADR-0106). Same read stage as
    // the titles — BEFORE `sendStartedAt`, so the budget never pays for it.
    // BEST-EFFORT: the leader change is already classified and its recipients
    // already chosen, so a failed read costs the email its names, never its send.
    const leaderIds = unique(
      [...grouped.values()].flat().flatMap((l) => [...(l.beforeSongs ?? []), ...(l.songs ?? [])].flatMap((s) => s.leads ?? [])),
    );
    const leaders = new Map<string, string>();
    if (leaderIds.length) {
      try {
        const rows = await operationalClient.fetch<
          { _id: string; alias?: string; member_name?: string }[] | null
        >(LEADER_NAMES_QUERY, { ids: leaderIds });
        for (const row of rows ?? []) {
          const name = row?.alias || row?.member_name;
          if (row?._id && name) leaders.set(row._id, name);
        }
      } catch (err) {
        leaders.clear();
        logError("notify_sweep_leader_names_failed", { ids: leaderIds.length }, err);
      }
    }

    // ── 7. Send ─────────────────────────────────────────────────────────────
    const allow = getAllowlist();
    const redirectTo = process.env.EMAIL_REDIRECT_TO?.trim();
    const entries = [...grouped.entries()];
    // THE BUDGET CLOCK STARTS HERE, not at the top of the sweep. Everything
    // above this line is read time, and stage 8 consumes UNCONDITIONALLY: a
    // batch that overran a budget already half-spent on reads would lose the
    // tail of its recipient list permanently and silently — on exactly the
    // 12–20-seat Sunday services `EMAIL_LIMIT = 40` exists to protect. With the
    // clock here, §1's inequality means what §1 says it means.
    const sendStartedAt = Date.now();
    // IN FLIGHT TOGETHER, in waves of SEND_CONCURRENCY. The probe on 2026-08-07
    // measured setup at ~0.4 s against ~13 s for a whole send, so the cost is in
    // the message and serial sends simply cannot serve a Sunday inside a 60 s
    // function: one email went out and sixteen people were dropped, because
    // stage 8 consumes whether or not stage 7 reached them. The clocks are checked
    // per WAVE rather than per recipient — a wave is the smallest unit that can
    // now be abandoned, and checking mid-wave would abandon sends already sent.
    const sendOne = async (recipientId: string, lines: Line[]): Promise<void> => {
      attemptedRecipientIds.add(recipientId);
      const m = byId.get(recipientId);
      const email = m?.email?.trim().toLowerCase();
      if (!m || !email || !isEmailAllowed(email, allow)) {
        // Counted AND logged. This path discharges a recipient without ever
        // trying, and said nothing at all before — a member with no email
        // address was indistinguishable from one who was mailed successfully.
        report.skipped++;
        log("notify_sweep_recipient_skipped", {
          memberId: recipientId,
          reason: !m ? "no_member" : !email ? "no_email" : "allowlist",
        });
        return;
      }
      // GUARDED, because a throw here is the last silent-discharge path. The
      // recipient is already in `attemptedRecipientIds`, so a rejection would
      // propagate through `Promise.all`, be caught by the sweep's outer handler,
      // and leave that person consumed with no counter in ANY bucket — not
      // `emailed`, not `failed`, not `lost`. Counted as `failed`, which is what
      // it is: attempted and not delivered.
      let subject: string;
      let html: string;
      try {
        ({ subject, html } = buildGroupedEmail(
          { name: m.alias || m.member_name || "", lines },
          titles,
          leaders,
        ));
      } catch (err) {
        report.failed++;
        logError("notify_sweep_render_failed", { memberId: recipientId, error: String(err) });
        return;
      }
      const res = await sendEmail({
        to: redirectTo || email,
        subject: redirectTo ? `[→ ${email}] ${subject}` : subject,
        html,
      });
      if (res.ok) {
        report.emailed++;
      } else {
        report.failed++;
        logError("notify_sweep_send_failed", { memberId: recipientId, error: res.error });
      }
    };

    for (let i = 0; i < entries.length; i += SEND_CONCURRENCY) {
      // Bounded by wall clock, on TWO clocks. The stage clock is §1's budget;
      // the sweep clock is the reserve that keeps stage 8 reachable no matter how
      // long the read phase took. Whichever trips first ends the stage — and
      // stopping early costs one batch its tail, while overrunning costs the
      // outbox its ability to make progress at all.
      //
      // ADMISSION, not just expiry: a wave is admitted only if its WORST CASE
      // fits in what is left. Testing `elapsed >= deadline` asks whether the
      // deadline has already passed, which lets a wave start at 44 s and run to
      // 59 s — measured at 57 888 ms on 2026-08-07, past the 45 s reserve and
      // into the platform's kill, so stage 8 never ran and the batch was
      // re-offered to the next sweep. Every send is bounded by SEND_TIMEOUT_MS,
      // so that IS the worst case and the reserve can actually be reserved.
      const budgetSpent = Date.now() - sendStartedAt + SEND_TIMEOUT_MS > sendBudgetMs;
      const deadlineHit = Date.now() - sweepStartedAt + SEND_TIMEOUT_MS > sweepDeadlineMs;
      if (budgetSpent || deadlineHit) {
        // `+=`, not `=`: stage 4 may already have recorded a tail it could not
        // classify, and overwriting that would hide it again.
        report.unserved += entries.length - i;
        log("notify_sweep_send_budget_exhausted", {
          unserved: report.unserved,
          emailed: report.emailed,
          sendBudgetMs,
          // BOTH clocks, because layer 2 derates them to different values and
          // `stoppedBy` alone does not say WHICH deadline was in force.
          sweepDeadlineMs,
          // WHICH bound stopped the stage. `sweep_deadline` means the read phase
          // is crowding out the sends and the budget is no longer the real limit.
          stoppedBy: budgetSpent ? "send_budget" : "sweep_deadline",
          elapsedMs: Date.now() - sweepStartedAt,
        });
        break;
      }
      // `sendEmail` never rejects, so one bad recipient cannot reject the wave
      // and cost its siblings their sends.
      await Promise.all(
        entries.slice(i, i + SEND_CONCURRENCY).map(([recipientId, lines]) => sendOne(recipientId, lines)),
      );
    }
    sendMs = Date.now() - sendStartedAt;
  } catch (err) {
    logError("notify_sweep_failed", { claimed: claimed.length }, err);
  } finally {
    // ── 8. Discharge ──────────────────────────────────────────────────────────
    // Fully-served notices are consumed; notices with never-attempted recipients
    // are re-pended for the next sweep. Failed sends still consume — only the
    // budget tail is returned, which is what makes setlist fan-out lossless.
    const { toConsume, toRepending } = partitionClaimed(
      claimed,
      classifiedIds,
      pendingByNotice,
      attemptedRecipientIds,
    );
    const consumedIds = await consume(toConsume);
    report.consumed = consumedIds.length;
    report.repended = await repend(toRepending);
    report.lost = countLost(toConsume, pendingByNotice, attemptedRecipientIds);
    // §1's inequality rests on `ms_per_send`, and nobody has ever measured one.
    // This line is what turns it from an assumption into an observed production
    // number: `sendMs` is stage 7 alone, so `msPerSend` is exactly the quantity
    // the release gate asks for, while `elapsedMs − sendMs` is the read time the
    // budget deliberately no longer charges for. It is the smallest change that
    // gives silent notification loss a number someone can look at.
    log("notify_sweep_done", {
      ...report,
      elapsedMs: Date.now() - sweepStartedAt,
      sendMs,
      // Stage 3's own cost, broken out because it is the one phase that scales
      // with the batch and is paid before anything is sent. A sweep that reports
      // `emailed: 0` with a large `claimMs` did not fail to send — it never got
      // to try, which reads identically in every other field.
      claimMs,
      // `sendMs / emailed` is an average per MESSAGE. At SEND_CONCURRENCY > 1
      // that is NOT the per-wave figure the admission check charges — divide by
      // the wave count for that.
      msPerSend: sendMs !== null && report.emailed > 0 ? Math.round(sendMs / report.emailed) : null,
      emailLimit,
      sendBudgetMs,
    });

    // ── 9. Flush pushes (N-P1 D11.4) ─────────────────────────────────────────
    // At the END of the `finally`, which is "right after it on every path that
    // claimed something": the two early `return`s inside the `try` and the
    // `catch` all pass through here, so no path skips it. After stage 8, so it
    // never delays a consume, and only for the notices stage 8 DELETED.
    // `runFlushPushStage` never throws, so it cannot replace a `return`.
    if (opts.routeDeadlineAt !== undefined) {
      const deleted = new Set(consumedIds);
      await runFlushPushStage({
        routeDeadlineAt: opts.routeDeadlineAt,
        consumed: toConsume.filter((c) => deleted.has(c.notice._id)).map((c) => c.notice),
        pairsByNotice,
        setlistLines,
      });
    }
  }

  return report;
}
