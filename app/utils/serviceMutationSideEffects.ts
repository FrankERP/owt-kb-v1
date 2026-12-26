// Post-commit side effects for every protected service writer (Service
// Readiness A2 §7). One place, so the rules cannot drift per route:
//
//  - Recipients derive from COMMITTED server state across all five seat paths
//    (`Lead[]._ref`, `BGVs[]._ref`, `Chorus[]._ref`, `instruments[].person._ref`,
//    `foh_team[].person._ref`) — never a client-supplied list.
//  - Nothing here runs unless a business commit succeeded. A prevalidation or
//    transaction conflict, a no-op idempotent retry, an unpublish and a DRAFT
//    edit are all silent; the caller simply never builds a notice. A REMOVAL is
//    no longer silent — see `queueRoleNotices` below.
//  - IMMEDIATE signals: published create -> a push to every initial assignee.
//    Published/grandfathered edit, swap or copy -> a push to the newly added
//    assignees PER DESTINATION ROLE. `false -> true` -> a push plus the
//    consolidated publish EMAIL, which deliberately stays outside the outbox
//    (spec §7): publishing is a single deliberate click and that email must not
//    be delayed.
//  - DEBOUNCED signals: every committed seat write also queues one
//    `notificationOutbox` notice per member in the union of before- and
//    after-assignees (spec §2). The immediate assignment email is gone, absorbed
//    by that queue — keeping both would produce "te asignaron" now and "tu rol
//    cambió" fifteen minutes later for one edit. The push says SOMETHING
//    changed; the grouped email, once the edits stop, says WHAT.
//    A committed live-setlist write queues one `setlist` notice for the SERVICE
//    (keyed on the owning role, so the manual writer and the approve path share
//    one subject), a `false -> true` publish queues the same notice with an EMPTY
//    snapshot so publishing INTRODUCES the setlist, and a lead-notes edit on an
//    already-reviewable proposal queues one `leadNotes` notice for admins.
//    THE PUBLISH ONE IS NOT ACTUALLY DEBOUNCED: it is queued with `debounceMs: 0`
//    so layer 2 sends it in the same `after()` block (ADR-0037). It sits in this
//    list because it travels through the outbox — the classify/group/preference
//    pipeline is the outbox's — not because it waits.
//  - LAYER 2 of the flush triggers (spec §3): the same `after()` block that
//    commits an outbox upsert then runs the sweep OPPORTUNISTICALLY, derating
//    BOTH knobs to half. See `commitUpserts` for why it lives there and what it
//    structurally cannot do.
//  - Delivery is BEST-EFFORT, NO RETRY, DUPLICATES POSSIBLE on two enumerated
//    paths (spec §1): a re-pend during a send, and a lease expiry after a killed
//    sweep. Spec §1 explicitly retired the earlier "at-most-once" label — it is
//    simply the wrong name for a mechanism that enumerates two duplicate paths,
//    and it was load-bearing in three separate justifications. What is true:
//    each attempt is logged and swallowed,
//    never rolled back into content, and one failure never skips the rest. A
//    committed request can register MORE THAN ONE deferred `after()` block —
//    a published edit registers two (the push fan-out, then the outbox
//    upsert), a swap registers one push fan-out plus one outbox upsert per
//    affected role. What stays true per notice is idempotency: each outbox
//    upsert's `_id` is deterministic (member + role, role, or proposal), so an
//    HTTP retry that replays a request produces no second outbox document,
//    whatever the number of attempts.
//
// Reads here go through the canonical operational client, so the audience is the
// published perspective and a `drafts.*` overlay can never widen it. The one
// WRITE here is the outbox upsert, on `writeClient`, in its own transaction.
//
// DESCRIPTORS. The six post-commit helpers that a write reports on
// (`notifyRoleAssignments`, `notifyRolePublished`, `queueRoleNotices`,
// `queueSetlistNotice`, `queuePublishedSetlistNotices`, `planSetlistPush`)
// each RETURN what they queued or started, built from the values they already
// used — so a caller that must say WHO a write notified reads those values
// instead of re-deriving them. A descriptor is never a delivery claim: pushes
// are sent inside `after()`, outbox notices are sent (or
// not) by a later sweep, and every downstream filter (device tokens,
// preferences, `EMAIL_ALLOWLIST`, `wantsNotification`) still applies. Read one
// as "queued", never "delivered". An EMPTY list (`recipients: []`,
// `pushes: []`) means the helper ran and notified nobody; `null` means it
// skipped silently or swallowed a failure (ruling P3-R12). Every id list in a
// descriptor is a COPY — `emailBatch[].body`'s seat arrays and seat objects
// included — so a caller that sorts or edits one cannot reach the deferred
// work. Existing callers ignore the return value, and each helper's behaviour
// is unchanged.

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { operationalClient } from "@/sanity/lib/operationalClient";
import { writeClient } from "@/sanity/lib/serverClient";
import { revalidateServiceViews } from "./revalidate";
import { servicePath } from "./serviceLink";
import { setlistNoticeEligible } from "./setlistNoticeEligibility";
import { sendPush } from "./push";
import {
  rolesForMember,
  sendAssignmentEmailsBatch,
  type EmailService,
  type ServiceBody,
  type ServiceType,
} from "./assignmentEmail";
import {
  addedAssignees,
  SETLIST_PUSH_ASSIGNED_QUERY,
  SETLIST_PUSH_PREFS_QUERY,
  SETLIST_PUSH_WORSHIP_QUERY,
  setlistRecipientIds,
  type SetlistPref,
} from "./notifyTargets";
import {
  buildUpsert,
  outboxId,
  songRowsFrom,
  type UpsertWindowOverrides,
} from "./outboxNotice";
import {
  EMAIL_LIMIT,
  SEND_BUDGET_MS,
  SWEEP_DEADLINE_MS,
  sweepOutbox,
  type SweepOptions,
  type SweepReport,
} from "./outboxSweep";
import { reportDestroyedMail } from "./outboxLiveness";
import { lateLeadAsks } from "./leadSongReminder";
import { SEND_TIMEOUT_MS } from "./email";
import { notifyProposalSubmitted } from "./proposalNotify";
import { canonicalSetlistsForWeeksQuery } from "./serviceReadQueries";
import { normalizeStoredSeats, seatAssignees, type NormalizedSeats } from "./roleWriteRequest";
import { sameSet } from "./outboxClassify";
import { normalizeServiceName } from "./normalizeLabel";
import { isServiceTime } from "./serviceTime";
import { pushDate } from "./emailServiceLabel";

/** Run one delivery attempt; log and swallow any failure. Never rejects. */
export async function attempt(label: string, fn: () => unknown | Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.error(`[sideEffects] ${label} failed:`, err);
  }
}

/**
 * Synchronous counterpart to {@link attempt}: run one SYNCHRONOUS build step
 * that happens after a business write already committed, and log-and-swallow
 * any throw exactly like a deferred delivery attempt. Without this, a throw
 * while building a post-commit payload would propagate out of the route
 * handler and turn an already-committed content write into a 500 for the
 * client — the one thing §7's guarantee says must never happen.
 */
export function attemptSync(label: string, fn: () => void): void {
  try {
    fn();
  } catch (err) {
    console.error(`[sideEffects] ${label} failed:`, err);
  }
}

// N-P1 D9.6 retired `fireAndForget` (a delivery started and never awaited): its
// last callers, the setlist push and the default proposal-review push, now run
// inside their own `after()` block that AWAITS the send. That is the rule for
// every new push: inside `after()`, the callback awaiting the promise (`attempt`
// does both). `after(() => fireAndForget(p))` was the trap: the callback hands
// the queue a `void`, `waitUntil` settles at once, and a frozen instance drops
// the send. A push that is the write's only deferred work also needs its OWN
// block, bounded by `runPushBlock`, so a hung FCM call cannot hold the instance.

// ── Side-effect descriptors ─────────────────────────────────────────────────
//
// What each post-commit helper queued or started (see the module header). Every
// shape reads as "queued", never "delivered".

/**
 * One member's assignment push of one write (N-P1 D12): one per member per
 * write, naming every upcoming service it covers (`dates`, sorted; a past
 * service is left out, D11.4). `kind` is `created` only when every service it
 * covers was a creation.
 */
export interface MemberAssignmentPush {
  memberId: string;
  kind: RoleAssignmentKind;
  dates: string[];
}

/** {@link notifyRoleAssignments}: the pushes it registered — or none. */
export interface RoleAssignmentPushDescriptor {
  pushes: MemberAssignmentPush[];
}

/**
 * {@link notifyRolePublished}: one push per service, to every current assignee
 * (an empty list included — the helper pushes it too), plus `emailBatch`, which
 * is the argument handed to `sendAssignmentEmailsBatch` (less a late service's `leadAsk`, read later). The batch
 * carries NO recipient list: it derives its own at send time (`assigneesOf` +
 * `rolesForMember`), so a report that names those members must say it applied
 * that derivation. Each `body` is equal to the one the batch receives but is a
 * copy ({@link copyServiceBody}), so editing it cannot change the email.
 */
export interface RolePublishedDescriptor {
  pushes: MemberAssignmentPush[];
  emailBatch: ({ body: ServiceBody } & EmailService)[];
}

/**
 * A descriptor's copy of a {@link ServiceBody}: every key kept, and the five
 * seat lists replaced by fresh arrays of fresh seat objects, so no id a report
 * can reach is shared with the deferred email. Never throws on a well-typed
 * body, which matters because it runs synchronously after the commit.
 */
function copyServiceBody(body: ServiceBody): ServiceBody {
  const copy: ServiceBody = { ...body };
  if (Array.isArray(body.leads)) copy.leads = [...body.leads];
  if (Array.isArray(body.bgvs)) copy.bgvs = [...body.bgvs];
  if (Array.isArray(body.chorus)) copy.chorus = [...body.chorus];
  if (Array.isArray(body.instruments)) copy.instruments = body.instruments.map((slot) => ({ ...slot }));
  if (Array.isArray(body.foh)) copy.foh = body.foh.map((slot) => ({ ...slot }));
  return copy;
}

/**
 * {@link queueRoleNotices}: the members it queued one `role` notice for — the
 * union of before- and after-assignees, in upsert order.
 */
export interface RoleNoticesDescriptor {
  kind: "role";
  roleId: string;
  memberIds: string[];
}

/**
 * {@link queueSetlistNotice}: the one `setlist` notice it queued, and the
 * `knownRecipients` THIS CALL offered it. When a notice for that role already
 * exists, `commitUpserts`' `createIfNotExists` keeps it and the patch
 * (`notifyAfter`, `status`, `servedRecipients`) leaves `knownRecipients` alone,
 * so the stored list stays the one from the call that created the notice. The
 * audience itself is resolved at flush.
 */
export interface SetlistNoticeDescriptor {
  kind: "setlist";
  roleId: string;
  knownRecipients: string[];
}

/**
 * {@link queuePublishedSetlistNotices}: every subject handed to the deferred
 * block. Song presence (and so whether a subject's notice is minted at all) is
 * resolved INSIDE `after()`, so each entry means "queued if the service has
 * songs". Its `knownRecipients` are what this call OFFERED: as with
 * {@link SetlistNoticeDescriptor}, a notice that already exists for the role
 * keeps the list from the call that created it.
 */
export interface PublishedSetlistNoticesDescriptor {
  kind: "publishedSetlist";
  subjects: { roleId: string; knownRecipients: string[] }[];
  /**
   * N-P1 D9.3: the READY push offered for this publish — «solo si el servicio tiene
   * canciones», decided in `after()` — one per member per write. Null: none due.
   */
  setlistPush: { recipients: string[]; roleIds: string[] } | null;
}

/** N-P1 D9.3: the publish's READY push audiences, resolved by the commit. */
export interface PublishSetlistPushPlan {
  /** Service day → that day's setlist push audience ({@link setlistPushAudiences}). */
  audiences: Map<string, string[]>;
  /**
   * N-N1 D2: service day → the members whose setlist push is off, who get the same aviso silently
   * ({@link setlistAudiences}). Absent reads as none.
   */
  muted?: Map<string, string[]>;
  committedAt: number;
}

/**
 * D9.3: resolve the publish's READY push audiences IN THE COMMIT, for the DISTINCT
 * not-past days of the transitioned services. Never throws; null on a failed read.
 */
export async function planPublishSetlistPush(
  dates: string[],
  committedAt: number,
): Promise<PublishSetlistPushPlan | null> {
  try {
    const today = cdmxToday();
    const days = [...new Set(dates.filter((d) => d && d >= today))];
    if (!days.length) return null;
    const both = await setlistAudiences(days);
    const audiences = new Map<string, string[]>();
    const muted = new Map<string, string[]>();
    for (const [day, lists] of both) {
      audiences.set(day, lists.push);
      muted.set(day, lists.muted);
    }
    return { audiences, muted, committedAt };
  } catch {
    console.error("[sideEffects] publish setlist push audience failed");
    return null;
  }
}

/**
 * One READY push per member per write (D9.3): a member in the audience of ONE
 * song-bearing service gets that service's push; of several, «Ya están las
 * canciones de N servicios.» (path `/`). Grouped by identical payload, so one
 * `sendPush` per distinct message. Pure.
 */
export function publishSetlistPushes(
  subjects: { roleId: string; serviceDate: string }[],
  audiences: Map<string, string[]>,
): { recipients: string[]; payload: { title: string; body: string; path: string } }[] {
  const byMember = new Map<string, { roleId: string; serviceDate: string }[]>();
  for (const subject of subjects) {
    for (const memberId of audiences.get(subject.serviceDate) ?? []) {
      const list = byMember.get(memberId) ?? [];
      if (!list.some((x) => x.roleId === subject.roleId)) list.push(subject);
      byMember.set(memberId, list);
    }
  }
  const groups = new Map<string, { recipients: string[]; payload: { title: string; body: string; path: string } }>();
  for (const [memberId, list] of byMember) {
    const payload =
      list.length === 1
        ? setlistPushPayload("ready", list[0].roleId, list[0].serviceDate)
        : setlistPushPayload("ready", "", "", list.length);
    const key = `${payload.body}|${payload.path}`;
    const group = groups.get(key) ?? { recipients: [], payload };
    group.recipients.push(memberId);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/**
 * N-P1 D9: the setlist push a write is DUE to send — READY (no songs → songs) or
 * CHANGED (the ordered song references changed) — and its audience, resolved in
 * the commit. Sent inside `after()`; a CHANGED push is still subject to the
 * leading-edge debounce there («solo si no hubo otro aviso de cambio de este
 * servicio en la ventana»). `null` (where the field is nullable): nothing due.
 */
export interface SetlistPushDescriptor {
  kind: SetlistPushKind;
  recipients: string[];
  /**
   * N-N1 D2: the members whose setlist push is off. They get the same aviso through a silent
   * `sendPush` in the same block, and no buzz. Absent reads as none; never overlaps `recipients`.
   */
  muted?: string[];
}

// ── Role assignment notices ─────────────────────────────────────────────────

export type RoleAssignmentKind = "created" | "updated";

export interface RoleAssignmentNotice {
  /** Member ids from committed server state across all five seat paths. */
  recipients: string[];
  type: ServiceType;
  date: string;
  /** Built by `bodyOf`, which shares its five seat arrays with the caller's own
   * `seatStates.after` — never read this inside deferred work without copying. */
  body: ServiceBody;
  kind: RoleAssignmentKind;
}

const PUSH_TITLE: Record<RoleAssignmentKind, string> = {
  created: "Nuevo servicio asignado",
  updated: "Servicio actualizado",
};

/** «Te asignaron el servicio del {d}.» / «Te asignaron N servicios.» (D12). */
export function assignmentPushPayload(kind: RoleAssignmentKind, dates: readonly string[]) {
  const body =
    dates.length === 1 ? `Te asignaron el servicio del ${pushDate(dates[0])}.` : `Te asignaron ${dates.length} servicios.`;
  return { title: PUSH_TITLE[kind], body, path: "/me" };
}

/**
 * One push per member per write (D12): each member's upcoming dates across the
 * write's notices, past ones left out (the same rule as D9). Pure.
 */
export function memberAssignmentPushes(
  entries: readonly { recipients: readonly string[]; date: string; kind: RoleAssignmentKind }[],
  today: string = cdmxToday(),
): MemberAssignmentPush[] {
  const byMember = new Map<string, { kinds: Set<RoleAssignmentKind>; dates: Set<string> }>();
  for (const entry of entries) {
    if (!entry.date || entry.date.slice(0, 10) < today) continue;
    for (const memberId of entry.recipients) {
      const slot = byMember.get(memberId) ?? { kinds: new Set(), dates: new Set() };
      slot.kinds.add(entry.kind);
      slot.dates.add(entry.date.slice(0, 10));
      byMember.set(memberId, slot);
    }
  }
  return [...byMember].map(([memberId, slot]) => ({
    memberId,
    kind: slot.kinds.size === 1 && slot.kinds.has("created") ? "created" : "updated",
    dates: [...slot.dates].sort(),
  }));
}

/** The member pushes grouped by identical message, one `sendPush` each. Pure. */
export function assignmentPushGroups(
  pushes: readonly MemberAssignmentPush[],
): { recipients: string[]; payload: { title: string; body: string; path: string } }[] {
  const groups = new Map<string, { recipients: string[]; payload: { title: string; body: string; path: string } }>();
  for (const push of pushes) {
    const payload = assignmentPushPayload(push.kind, push.dates);
    const key = `${payload.title}|${payload.body}`;
    const group = groups.get(key) ?? { recipients: [], payload };
    group.recipients.push(push.memberId);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Register ONE bounded block for a write's assignment pushes (D12). */
function sendAssignmentPushes(label: string, pushes: readonly MemberAssignmentPush[], committedAt: number): Promise<void> {
  return runPushBlock(
    label,
    pushBlockBound(committedAt),
    assignmentPushGroups(pushes).map((g) => () => sendPush(g.recipients, "assignments", g.payload)),
  );
}

const copyMemberPushes = (pushes: readonly MemberAssignmentPush[]): MemberAssignmentPush[] =>
  pushes.map((p) => ({ memberId: p.memberId, kind: p.kind, dates: [...p.dates] }));

function bodyOf(seats: NormalizedSeats): ServiceBody {
  return {
    leads: seats.leads,
    bgvs: seats.bgvs,
    chorus: seats.chorus,
    instruments: seats.instruments,
    foh: seats.foh,
  };
}

/**
 * A published create notifies every initial assignee. A draft create is silent —
 * the service is admin-only until it is published, and publishing is what
 * notifies (see {@link notifyRolePublished}).
 */
export function roleCreateNotice(input: {
  published: boolean;
  seats: NormalizedSeats;
  type: ServiceType;
  date: string;
}): RoleAssignmentNotice | null {
  if (!input.published) return null;
  const recipients = seatAssignees(input.seats);
  if (!recipients.length) return null;
  return {
    recipients,
    type: input.type,
    date: input.date,
    body: bodyOf(input.seats),
    kind: "created",
  };
}

/**
 * The IMMEDIATE PUSH audience only. A published (or grandfathered: `published`
 * absent) edit / swap / copy pushes to the assignees this operation ADDED to
 * that destination role; a draft, a removal and a no-op change push nothing.
 *
 * A removal is no longer silent overall — `queueRoleNotices` queues its email
 * from the UNION of before- and after-assignees. Only the push stays additive,
 * because "Te asignaron" is the wrong words for someone who was just dropped.
 */
export function roleUpdateNotice(input: {
  published: unknown;
  /**
   * The assignees stored BEFORE this transaction, across all five seat paths.
   * Passed in rather than re-derived so each writer keeps its own committed-state
   * source of truth (a validated role's raw refs, or its normalized seats).
   */
  beforeAssignees: string[];
  after: NormalizedSeats;
  type: ServiceType;
  date: string;
}): RoleAssignmentNotice | null {
  // `published !== false` — missing/true is member-visible (grandfathered).
  if (input.published === false) return null;
  const recipients = addedAssignees(input.beforeAssignees, seatAssignees(input.after));
  if (!recipients.length) return null;
  return {
    recipients,
    type: input.type,
    date: input.date,
    body: bodyOf(input.after),
    kind: "updated",
  };
}

/**
 * Solver v3 C1 §5.4.4 — a PATCH that CARRIES `countsForFairness` and changes
 * nothing a notice could report queues no outbox notice and sends no push.
 *
 * "Nothing a notice could report" is the flush's own definition: the date does
 * not move; for a special, the normalized name and the time are unchanged (the
 * email names a special by both, `emailServiceLabel.ts`); and every member in the
 * union of stored and requested assignees holds the same SET of seat labels —
 * `rolesForMember` compared with the flush's `sameSet` (`outboxClassify.ts`).
 *
 * A request WITHOUT the field always answers false, so every client that predates
 * the field — a no-op save included — queues exactly as before (C1-D2). Whether
 * the stored toggle actually differs is irrelevant here, so the route needs no
 * read of it and `ROLE_PROJECTION` stays unchanged.
 */
export function isNoticeNeutralEdit(input: {
  carriesCountsForFairness: boolean;
  roleType: ServiceType;
  storedDate: string;
  requestedDate: string;
  storedServiceName: unknown;
  requestedServiceName: string | null;
  storedTime: unknown;
  requestedTime: string | null;
  before: NormalizedSeats;
  after: NormalizedSeats;
}): boolean {
  if (!input.carriesCountsForFairness) return false;
  if (input.storedDate !== input.requestedDate) return false;
  if (input.roleType === "special_role") {
    if (normalizeServiceName(input.storedServiceName) !== normalizeServiceName(input.requestedServiceName)) {
      return false;
    }
    const storedTime = isServiceTime(input.storedTime) ? input.storedTime : null;
    if (storedTime !== input.requestedTime) return false;
  }
  const members = new Set([...seatAssignees(input.before), ...seatAssignees(input.after)]);
  for (const memberId of members) {
    if (!sameSet(rolesForMember(memberId, input.before), rolesForMember(memberId, input.after))) return false;
  }
  return true;
}

/**
 * ONE deferred fan-out for a whole committed batch: a push per destination role,
 * and nothing else. `null`/empty notices are dropped, so a batch with nothing to
 * say registers no attempt at all.
 *
 * The immediate assignment EMAIL this used to send is gone (spec §7): it is
 * fully absorbed by the outbox notice `queueRoleNotices` queues on the same
 * committed write. Keeping it would mail "te asignaron" now and "tu rol cambió"
 * fifteen minutes later for one edit. Only the email leg went — the push leg is
 * untouched, so members still get an immediate in-app signal, and the pairing is
 * deliberate: the push says SOMETHING changed, the grouped email says WHAT.
 */
export function notifyRoleAssignments(
  notices: (RoleAssignmentNotice | null)[],
  /** When the write committed; the callers call this right after their commit. */
  committedAt: number = Date.now(),
): RoleAssignmentPushDescriptor {
  const real = notices.filter(
    (n): n is RoleAssignmentNotice => !!n && n.recipients.length > 0,
  );
  // N-P1 D12 + D11.4: one push per member per write, upcoming services only,
  // all sent together under one bound.
  const pushes = memberAssignmentPushes(real);
  if (!pushes.length) return { pushes: [] };
  const toSend = copyMemberPushes(pushes);
  after(() => attempt("assignment push", () => sendAssignmentPushes("assignment push", toSend, committedAt)));
  return { pushes: copyMemberPushes(pushes) };
}

/**
 * N-N2 sibling (Frank 2026-12-21, «solo push y aviso»): a published service that moves to another day, or a
 * special whose time or name changes, used to tell nobody — the outbox classifies only seat changes, and a date
 * move leaves every seat as it was. This is the push (and so the aviso) for the people who were seated and still
 * are; someone the same edit adds gets «Te asignaron» instead, someone it removes gets «Cambió tu participación».
 * Never the actor, never a draft, never a service already past. Pure.
 */
export function serviceMovedPush(input: {
  roleId: string;
  roleType: ServiceType;
  published: unknown;
  oldDate: string;
  newDate: string;
  oldName: unknown;
  newName: string | null;
  oldTime: unknown;
  newTime: string | null;
  beforeAssignees: readonly string[];
  afterAssignees: readonly string[];
  actorId: string | null;
  today?: string;
}): { recipients: string[]; payload: { title: string; body: string; path: string } } | null {
  if (input.published === false) return null;
  const newDate = input.newDate.slice(0, 10);
  const oldDate = input.oldDate.slice(0, 10);
  if (!newDate || newDate < (input.today ?? cdmxToday())) return null;
  const special = input.roleType === "special_role";
  const oldTime = isServiceTime(input.oldTime) ? input.oldTime : null;
  const timeMoved = special && oldTime !== input.newTime;
  const renamed = special && normalizeServiceName(input.oldName) !== normalizeServiceName(input.newName);
  let body: string;
  if (oldDate !== newDate) body = `Tu servicio del ${pushDate(oldDate)} ahora es el ${pushDate(newDate)}.`;
  else if (timeMoved) {
    body = input.newTime
      ? `Tu servicio del ${pushDate(newDate)} ahora es a las ${input.newTime}.`
      : `Tu servicio del ${pushDate(newDate)} cambió de hora.`;
  } else if (renamed && input.newName?.trim()) body = `Tu servicio del ${pushDate(newDate)} ahora se llama «${input.newName.trim()}».`;
  else return null;
  const before = new Set(input.beforeAssignees);
  const recipients = [...new Set(input.afterAssignees)].filter((id) => before.has(id) && id !== input.actorId);
  if (!recipients.length) return null;
  return { recipients, payload: { title: "Cambió tu servicio", body, path: servicePath(input.roleId) } };
}

/** Register the move's push, bounded like every assignment push, after the response. */
export function notifyServiceMoved(
  push: { recipients: string[]; payload: { title: string; body: string; path: string } } | null,
  committedAt: number = Date.now(),
): void {
  if (!push) return;
  const recipients = [...push.recipients];
  const payload = { ...push.payload };
  after(() =>
    attempt("service moved push", () =>
      runPushBlock("service moved push", pushBlockBound(committedAt), [() => sendPush(recipients, "assignments", payload)]),
    ),
  );
}

export interface PublishedServiceNotice extends EmailService {
  /** Every CURRENT assignee of the newly published service. */
  recipients: string[];
  body: ServiceBody;
  /** The service's id and stored document, for A13's message push (absent: no message push). */
  roleId?: string;
  role?: unknown;
}

/**
 * A `false -> true` publish batch: a push per newly published service to every
 * one of its current assignees, plus ONE consolidated email per member across
 * the whole batch. An unpublish (or a batch with no real transition) is silent.
 */
export function notifyRolePublished(
  services: PublishedServiceNotice[],
  /** When the publish committed; the callers call this right after their commit. */
  committedAt: number = Date.now(),
): RolePublishedDescriptor | null {
  if (!services.length) return null;
  const pushes = memberAssignmentPushes(
    services.map((s) => ({ recipients: s.recipients, date: s.date, kind: "created" as const })),
  );
  const toSend = copyMemberPushes(pushes);
  after(async () => {
    // N-P1 D12: the consolidated EMAIL first (a direct send with no retry), then
    // ONE push per member for the whole publish, under one bound: a hung FCM call
    // on a month publish can no longer spend the route before the email.
    await attempt("publish email batch", async () => {
      // A service published after its Sunday reminder: its Leads' copy of this same email asks for the songs.
      const asks = await lateLeadAsks(services.map((s) => ({ roleId: s.roleId, date: s.date, leads: s.body.leads })));
      await sendAssignmentEmailsBatch(
        services.map((s) => {
          const leadAsk = s.roleId ? asks.get(s.roleId) : undefined;
          return leadAsk ? { ...emailEntry(s, s.body), leadAsk } : emailEntry(s, s.body);
        }),
      );
    });
    await attempt("publish push", () => sendAssignmentPushes("publish push", toSend, committedAt));
    // A13: a message already on a service, written while it was a draft, is announced now (after the
    // assignment push, under the same route bound). Loaded here so the two modules never import each other
    // at load time.
    const withIds = services.filter((s) => typeof s.roleId === "string");
    if (withIds.length) {
      await attempt("published message push", async () => {
        const { sendPublishedServiceMessages } = await import("./serviceThreadNotify");
        await sendPublishedServiceMessages(
          withIds.map((s) => ({ roleId: s.roleId as string, date: s.date, role: s.role })),
          committedAt,
        );
      });
    }
  });
  return {
    pushes: copyMemberPushes(pushes),
    emailBatch: services.map((s) => emailEntry(s, copyServiceBody(s.body))),
  };
}

/**
 * The email half of a published notice — exactly the keys the batch reads, never
 * `recipients` or anything else a caller's object happens to carry. A special's
 * name and time are copied only when present, so a weekend entry keeps the
 * `{ type, date, body }` shape it always had.
 */
function emailEntry(s: PublishedServiceNotice, body: ServiceBody): { body: ServiceBody } & EmailService {
  return {
    type: s.type,
    date: s.date,
    body,
    ...(s.serviceName !== undefined ? { serviceName: s.serviceName } : {}),
    ...(s.serviceTime !== undefined ? { serviceTime: s.serviceTime } : {}),
  };
}

// ── Outbox: the debounced role notice (spec §2) ─────────────────────────────

export type RoleTypeName = "sunday_role" | "saturday_role" | "special_role";

export interface QueueRoleNoticesInput {
  roleId: string;
  roleType: RoleTypeName;
  /** `YYYY-MM-DD`, snapshotted so a DELETED role still renders a subject line. */
  serviceDate: string;
  /** The role's stored publication state. `published !== false` is visible. */
  published: unknown;
  /**
   * The seats stored BEFORE this transaction, captured PRE-COMMIT by the writer
   * from the role document it had already loaded (`normalizeStoredSeats`), and
   * threaded in as a value. It is never re-read here: inside `after()` live
   * state is already the POST-write state, which would make `before == after`
   * for every notice — a system that silently sends nothing.
   */
  beforeSeats: NormalizedSeats | null;
  /** The seats this transaction wrote. `null` when the role no longer exists. */
  afterSeats: NormalizedSeats | null;
  /** The role document is gone; it can have no post-state at all. */
  deleted?: boolean;
  /**
   * N-P1 D11.4: the member who made this write (the web session's member, the
   * MCP bearer's subject, the app session's `sanityId`, «Aplicar»'s admin). It is
   * APPENDED to each notice's `actors`, so stage 9 can leave an admin out of
   * «Cambió el equipo» for changes they made themselves. A script passes none.
   */
  actorId?: string | null;
}

const NO_SEATS: NormalizedSeats = { leads: [], bgvs: [], chorus: [], instruments: [], foh: [] };

/**
 * Queue one debounced `notificationOutbox` notice per affected member, in a
 * post-commit `after()` block, as its OWN transaction on `writeClient` — never
 * the business transaction. A failed outbox write must never abort a committed
 * content write; the accepted cost is that a crash between commit and queue
 * drops that notice.
 *
 * Recipients are the UNION of before- and after-assignees, not the diff.
 * `addedAssignees` compared member ids, which is exactly why being dropped from
 * a service, or moved from BGV to Líder inside one, said nothing at all today.
 *
 * Each member's snapshot holds their OWN seat labels (`rolesForMember`), which
 * is what lets a member who was never introduced to a service stay silent when
 * it is deleted: their `beforeRoles` is empty, so the classifier has no
 * transition to describe.
 *
 * A draft service queues nothing: it is admin-only until it is published, and
 * publishing is what introduces it.
 */
export function queueRoleNotices(input: QueueRoleNoticesInput): RoleNoticesDescriptor | null {
  let descriptor: RoleNoticesDescriptor | null = null;
  // The caller already committed the business write; everything below runs
  // AFTER that commit. `attemptSync` guards this whole synchronous build the
  // same way `attempt` guards the deferred write below, so a throw here is
  // logged and swallowed instead of turning a committed write into a 500.
  attemptSync("queueRoleNotices build", () => {
    const built = buildRoleNoticeUpserts(input);
    if (!built) return;
    // ONE transaction for this role's notices — see `commitUpserts`.
    const committedAt = Date.now();
    after(() => commitUpserts("outbox role upsert", built.upserts, { committedAt }));
    descriptor = built.descriptor;
  });
  return descriptor;
}

/**
 * The same notices as {@link queueRoleNotices}, upserted NOW and awaited, with no
 * layer-2 sweep: the MCP stored-service save (admin parity phase 1, T2.5 item 4)
 * writes several services in one call, and Next runs `after()` only once the
 * response closes, so a call killed at its time limit would lose the notices of
 * every service it had already written. `queued` says whether they landed: `true`
 * when there was nothing to queue or the upsert committed, `false` when the build
 * or the upsert failed (logged with a fixed tag, never the error's text). Never
 * rejects. The route keeps the deferred path.
 */
export async function queueRoleNoticesNow(
  input: QueueRoleNoticesInput,
): Promise<{ descriptor: RoleNoticesDescriptor | null; queued: boolean }> {
  let built: ReturnType<typeof buildRoleNoticeUpserts> = null;
  try {
    built = buildRoleNoticeUpserts(input);
  } catch {
    console.error("[sideEffects] queueRoleNoticesNow build failed");
    return { descriptor: null, queued: false };
  }
  if (!built) return { descriptor: null, queued: true };
  try {
    let tx = writeClient.transaction();
    for (const upsert of built.upserts) {
      tx = tx
        .createIfNotExists(upsert.createIfNotExists as { _id: string; _type: string })
        .patch(upsert.id, upsertPatch(upsert));
    }
    await tx.commit();
    return { descriptor: built.descriptor, queued: true };
  } catch {
    console.error("[sideEffects] outbox role upsert (inline) failed");
    return { descriptor: built.descriptor, queued: false };
  }
}

/** The role notices' upserts and descriptor, or `null` when there is nothing to queue. May throw. */
function buildRoleNoticeUpserts(
  input: QueueRoleNoticesInput,
): { upserts: BuiltUpsert[]; descriptor: RoleNoticesDescriptor } | null {
  // `published !== false` — missing/true is member-visible (grandfathered).
  if (input.published === false) return null;
  // Same guard as `setlistUpsert`, and for the same reason: `isPast` at flush
  // is a lexicographic YYYY-MM-DD comparison with no defined reading for `""`,
  // so a dateless notice would be minted here and then dropped silently at
  // flush — losing a "Ya no participas" for a deleted role. Unreachable today
  // (every call site supplies a validated date); stated here so the reasoning
  // lives in ONE place rather than only on the setlist path.
  if (!input.serviceDate) return null;

  const before = input.beforeSeats ?? NO_SEATS;
  // A deleted role has no post-state, whatever the caller passed.
  const afterState = (input.deleted ? null : input.afterSeats) ?? NO_SEATS;

  const members = [...new Set([...seatAssignees(before), ...seatAssignees(afterState)])];
  if (!members.length) return null;

  // Every value the write carries is computed HERE, synchronously, from
  // arguments the writer captured pre-commit. The write itself reads nothing.
  const now = new Date();
  const actorId = typeof input.actorId === "string" && input.actorId ? input.actorId : null;
  const upserts: BuiltUpsert[] = members.map((memberId) => ({
    ...(actorId ? { appendActors: [actorId] } : {}),
    id: outboxId("role", `${memberId}__${input.roleId}`),
    ...buildUpsert(
      {
        kind: "role",
        subjectKey: `${memberId}__${input.roleId}`,
        memberId,
        roleId: input.roleId,
        proposalId: null,
        serviceDate: input.serviceDate,
        roleType: input.roleType,
        before: { beforeRoles: rolesForMember(memberId, before) },
        // One member per `role` notice, so they are the whole known audience.
        knownRecipients: [memberId],
      },
      now,
    ),
  }));
  return { upserts, descriptor: { kind: "role", roleId: input.roleId, memberIds: [...members] } };
}

// ── Outbox: the debounced setlist notice (spec §2/§4) ───────────────────────

/** The participants of one service, across all five member-referencing seats. */
export function serviceParticipants(role: unknown): string[] {
  return seatAssignees(normalizeStoredSeats(role));
}

export interface QueueSetlistNoticeInput {
  /**
   * The SERVICE ROLE that owns this setlist — the `setlist` subject key (§4).
   * The manual weekend writer holds only `week` + `setlistType` and must resolve
   * it through `loadWeekendCoordination(...).coordination.role`; the approve path
   * holds the same id as `target.serviceRef`, which it has already asserted is
   * that same coordination role. Both therefore key one service one way.
   */
  roleId: string;
  roleType: RoleTypeName;
  /** `YYYY-MM-DD`. A notice whose live date has moved is dropped at flush (§4). */
  serviceDate: string;
  /** The role's stored publication state. `published !== false` is visible. */
  published: unknown;
  /**
   * The stored `songs` array as it was BEFORE this transaction, captured
   * PRE-COMMIT by the writer from the target it had already loaded, and threaded
   * in as a value. Never re-read here: inside `after()` live state is already the
   * POST-write state, which would make `before == after` for every notice.
   * `loadWeekendSetlistTarget(...).target.record` is nullable, so a missing
   * record is `[]` — an absent setlist target, not a malformed one.
   */
  beforeSongs: unknown;
  /**
   * Does the service hold ANY songs after this write? `[] -> []` says nothing,
   * so it is not worth an outbox document — the same reading `classifySetlist`
   * applies when it refuses to build a line for an empty live setlist.
   */
  hasSongs: boolean;
  /**
   * The participants known at queue time. A recipient absent from this set is
   * new to the subject and is INTRODUCED at flush ("Setlist listo") rather than
   * sent a diff against a list they never saw.
   */
  knownRecipients: string[];
  /** N-P1 D9: the setlist push this write is due (`planSetlistPush`), or null. */
  push?: SetlistPushDescriptor | null;
  /** `Date.now()` taken by the writer right after its commit (the push block's bound). */
  committedAt?: number;
  /**
   * `"caller"`: queue the notice but send no push — the approval folds the setlist
   * push with its message pushes in its own block (A12). Default `"self"`.
   */
  pushMode?: "self" | "caller";
}

/** Build one `setlist` upsert, or `null` when this write says nothing. */
function setlistUpsert(
  input: QueueSetlistNoticeInput,
  now: Date,
  windows: UpsertWindowOverrides = {},
) {
  // The one eligibility rule, shared with the MCP proposal check's forecast.
  if (!setlistNoticeEligible(input)) return null;
  return {
    id: outboxId("setlist", input.roleId),
    ...buildUpsert(
      {
        kind: "setlist",
        subjectKey: input.roleId,
        memberId: null,
        roleId: input.roleId,
        proposalId: null,
        serviceDate: input.serviceDate,
        roleType: input.roleType,
        before: { beforeSongs: songRowsFrom(input.beforeSongs) },
        knownRecipients: input.knownRecipients,
      },
      now,
      windows,
    ),
  };
}

type BuiltUpsert = NonNullable<ReturnType<typeof setlistUpsert>> & {
  /** `role` notices only: appended to the notice's `actors` (N-P1 D11.4). */
  appendActors?: string[];
};

/**
 * The notice's patch: the lifecycle `set`, plus `actors` APPENDED when the write
 * names its actor. A string array needs no `_key`; within one patch Sanity runs
 * `setIfMissing` before the insert, so a notice created by this same transaction
 * (no `actors` yet) and an older one both end with the actor appended.
 */
interface PatchOps<P> {
  set(attrs: Record<string, unknown>): P;
  setIfMissing(attrs: Record<string, unknown>): P;
  append(selector: string, items: unknown[]): P;
}

function upsertPatch(upsert: BuiltUpsert) {
  return <P extends PatchOps<P>>(p: P): P => {
    const set = p.set(upsert.patchSet);
    return upsert.appendActors?.length
      ? set.setIfMissing({ actors: [] }).append("actors", upsert.appendActors)
      : set;
  };
}

/**
 * LAYER 2 of the three flush triggers (§3): the opportunistic sweep, DERATED.
 *
 * Both knobs are halved, not one. The knobs satisfy an inequality —
 * `ms_per_send × emailLimit < sendBudgetMs` (§1, "Bounding the sweep") — and
 * halving only the limit would let a sweep hosted inside an admin's save spend a
 * FULL 40 s of send budget after that write route had already consumed part of
 * its own `maxDuration`.
 *
 * SO THE BUDGET IS DERATED ABOVE THE RESERVE, NOT AS A WHOLE. The send loop
 * admits a send only while `elapsed + SEND_TIMEOUT_MS <= sendBudgetMs` — a
 * RESERVE, because a send's worst case is `SEND_TIMEOUT_MS` and a wave that
 * starts without room for it overruns into the platform's kill. That reserve is
 * a property of ONE send and cannot shrink with the budget.
 *
 * Halving the budget as a whole therefore did not derate layer 2, it disabled
 * it: at `SEND_BUDGET_MS / 2` = 20 s the check read `elapsed + 20 000 > 20 000`,
 * false only when `elapsed` is 0, so layer 2 sent **exactly one email per
 * sweep at any latency** and its `emailLimit` never bound. The knobs said 20
 * recipients and the clock allowed one.
 *
 * Only the part ABOVE the reserve is actually spendable, so that is what gets
 * halved:
 *
 *     sendBudgetMs = SEND_TIMEOUT_MS + (SEND_BUDGET_MS - SEND_TIMEOUT_MS) / 2
 *
 * On the shipped defaults: 20 000 + 10 000 = 30 000, giving layer 2 half of
 * layer 1's spendable 20 s. Sends admitted are `floor(spendable / d) + 1` — nine
 * at the ~1.2 s measured on Gmail, and still **one** at the 14.4 s of the retired
 * server, which is the conservative behaviour the original halving intended and
 * accidentally made unconditional.
 *
 * AND THE WHOLE-SWEEP CLOCK IS DERATED THE SAME WAY. Precisely: the 45 s
 * ceiling capped stage 7 either way, so the GLOBAL worst case did not move — what
 * the budget fix raised is what layer 2 spends at a normal, short read phase,
 * from 20 s to 30 s. Derating this clock is what lowers the ceiling itself, from
 * 45 s to 32.5 s.
 * `SWEEP_DEADLINE_MS` runs from the top of the SWEEP, not the top of the
 * invocation, so it never accounted for the write route's own elapsed time — the
 * budget derate was the only thing that did. Halving its spendable part too
 * (32.5 s on the defaults) restores a real bound on what layer 2 can add to a
 * route that has already been running.
 *
 * That clock is what keeps stage 8 reachable, and stage 8 not running is the
 * 2026-08-06/07 wedge: claims left at `status: "sending"`, the lease re-offering
 * the same batch, nothing delivered.
 *
 * The consequence named in §1 still holds: at a limit of 20 a large Sunday
 * setlist is "oversized" for layer 2 and taken alone.
 *
 * Derived from the sweep's own exported defaults rather than restated as
 * numbers, so retuning `NOTIFY_FLUSH_EMAIL_LIMIT` / `NOTIFY_SEND_BUDGET_MS`
 * cannot leave layer 2 behind on stale constants.
 */
const LAYER_2_DERATE = 2;

/** N-P1 D11.4: layer 2's route deadline, from the write's commit (the push block's 50 s). */
export const LAYER_2_ROUTE_DEADLINE_MS = 50_000;

/**
 * Halve a sweep clock's SPENDABLE part — everything above the per-send reserve —
 * rather than the clock itself.
 *
 * Exported for its own unit test, because the interesting configurations are the
 * ones no shipped config reaches: below the reserve there is nothing to halve,
 * and `SEND_TIMEOUT_MS + 0` would hand layer 2 MORE than layer 1 and invert the
 * point of derating. `Math.min` against the full value makes "layer 2 never
 * outspends layer 1" hold unconditionally instead of only at the defaults.
 */
export function derateClock(full: number, derate = LAYER_2_DERATE): number {
  return Math.min(full, SEND_TIMEOUT_MS + Math.max(0, full - SEND_TIMEOUT_MS) / derate);
}

export function opportunisticSweepOptions(): Required<
  Pick<SweepOptions, "emailLimit" | "sendBudgetMs" | "sweepDeadlineMs">
> {
  return {
    emailLimit: Math.max(1, EMAIL_LIMIT / LAYER_2_DERATE),
    sendBudgetMs: derateClock(SEND_BUDGET_MS),
    sweepDeadlineMs: derateClock(SWEEP_DEADLINE_MS),
  };
}

/**
 * ONE transaction on `writeClient` for a whole batch of upserts — never the
 * business transaction (§2). No op asserts a revision, so there is no per-op
 * conflict to isolate; a failure here is transport or auth, which would fail
 * every op alike, and `attempt` keeps it logged and swallowed.
 *
 * This is also where LAYER 2 lives, and it lives here for one reason: it is the
 * single funnel every queued notice already passes through, from all four
 * writers (role, setlist, publish-setlist, lead notes), inside an `after()`
 * block that has already left the user's request. Adding the call at each queue
 * function — let alone each route — would be the same line copy-pasted four or
 * fourteen times, with four or fourteen chances to drift.
 *
 * It runs AFTER the upsert, and unconditionally on its outcome: a failed upsert
 * is exactly the moment an older subject's notice most wants flushing, and the
 * sweep gates itself (`isDeliveryBlocked`) rather than trusting its callers.
 * What layer 2 cannot do is flush the subject the admin is editing right now —
 * an in-flight burst keeps sliding `notifyAfter` forward — which is why §3 calls
 * layer 1 load-bearing rather than one of three redundant paths.
 *
 * Nor does layer 2 fire on every protected write. It hangs off the outbox
 * upsert, so a write that queues nothing never reaches it: a draft edit, a
 * no-op save — and also PROPOSAL SUBMIT and PROPOSAL REVIEW, which §3's text
 * names as protected writes but which send immediately via
 * `notifyProposalSubmitted`/`notifyProposalReview` and queue no outbox document
 * at all. Layer 1 sweeps afterwards — five-minutely from Cloud Scheduler
 * (ADR-0032); the GitHub caller alone was starved when the repo is busy with
 * CI, anywhere from half an hour to many hours (docs/NOTIFICATIONS.md), a delay rather
 * than the near-immediate follow-up it was written as; noted
 * so the next reader does not read this as complete coverage.
 */
async function commitUpserts(
  label: string,
  upserts: BuiltUpsert[],
  hooks: {
    beforeSweep?: () => Promise<void>;
    /**
     * When the business write committed (captured synchronously by the caller,
     * before its `after()`): layer 2's route deadline is this + 50 s (N-P1 D11.4,
     * A5), so the sweep and its stage 9 never outlive the hosting write route.
     */
    committedAt?: number;
  } = {},
): Promise<void> {
  const committedAt = hooks.committedAt ?? Date.now();
  await attempt(label, () => {
    let tx = writeClient.transaction();
    for (const upsert of upserts) {
      tx = tx
        .createIfNotExists(upsert.createIfNotExists as { _id: string; _type: string })
        .patch(upsert.id, upsertPatch(upsert));
    }
    return tx.commit();
  });
  // N-P1 D9.1: a debounced setlist notice's push goes right after its upsert and
  // BEFORE the opportunistic sweep, so a long sweep never starves it (no email of
  // the same moment can be due: the notice is debounced).
  if (hooks.beforeSweep) await attempt("setlist push", hooks.beforeSweep);
  // The report is KEPT, not discarded. Layer 2 used to be the only flush path
  // with no reporter at all: layer 1's workflow reads its report and goes red,
  // layer 3 mails a super-admin (`reportDestroyedMail`), and this one threw the
  // same numbers away — so a sweep here that destroyed every send looked exactly
  // like one that delivered everything, and consumption is unconditional on send
  // outcome (ADR-0026), so nothing else would ever have said otherwise.
  //
  // Issue #20 assumed this needed a DIFFERENT alarm from layer 3's, because
  // layer 2 fires on every mutation and a derated sweep hitting its send budget
  // mid-session is ordinary. That premise was wrong, and checking it is what made
  // this small: budget exhaustion moves `unserved` ONLY, and those recipients are
  // RE-PENDED rather than consumed (`outboxSweep.ts` `partitionClaimed`). It
  // touches neither `failed` nor `lost`, so the alarm's gate cannot fire on it.
  // Ordinary editing is silent, and the same thresholds work here unchanged.
  let sweep: SweepReport | undefined;
  await attempt("opportunistic sweep", async () => {
    sweep = await sweepOutbox({
      ...opportunisticSweepOptions(),
      routeDeadlineAt: committedAt + LAYER_2_ROUTE_DEADLINE_MS,
    });
  });
  // Guarded even though `reportDestroyedMail` never throws by contract. Three of
  // the four callers are bare `after(() => commitUpserts(...))` with no outer
  // guard, so without this the module's "a post-commit throw never escapes"
  // property would depend on a contract maintained in another file. `undefined`
  // (the sweep itself threw) reports nothing destroyed rather than guessing.
  // Its push (2026-12-22) goes after its email, inside the write's push budget.
  await attempt("destroyed-mail alarm", () =>
    reportDestroyedMail(sweep, "Un barrido tras una edición", { pushDeadlineAt: committedAt + PUSH_ROUTE_BUDGET_MS }),
  );
}

/**
 * Queue the debounced `setlist` notice for ONE service, in a post-commit
 * `after()` block. Called by the two writers that change a live setlist: the
 * manual editor save and the proposal approval — the latter writes the live
 * setlist today and said nothing about it at all.
 */
export function queueSetlistNotice(input: QueueSetlistNoticeInput): SetlistNoticeDescriptor | null {
  let descriptor: SetlistNoticeDescriptor | null = null;
  // The caller already committed the business write. `attemptSync` guards this
  // whole synchronous build so a throw here is logged and swallowed instead of
  // turning a committed content write into a 500 for the client.
  attemptSync("queueSetlistNotice build", () => {
    const upsert = setlistUpsert(input, new Date());
    const plan = input.pushMode === "caller" ? null : (input.push ?? null);
    const muted = plan?.muted ?? [];
    // N-N1 D2: a change whose whole push audience is muted still records its aviso.
    if (!upsert && !(plan && (plan.recipients.length || muted.length))) return;
    const committedAt = input.committedAt ?? Date.now();
    const { roleId, serviceDate, beforeSongs } = input;
    after(async () => {
      // D9.1: CHANGED is debounced on its leading edge, judged BEFORE the upsert. It gates the
      // silent aviso too, so the aviso follows the same moment as the push (N-N1 D2).
      const due = plan?.kind === "changed" ? await changedPushDue(roleId, beforeSongs) : true;
      const sends: (() => Promise<unknown>)[] = [];
      if (plan && due) {
        const payload = setlistPushPayload(plan.kind, roleId, serviceDate);
        if (plan.recipients.length) sends.push(() => sendPush(plan.recipients, "setlist", payload));
        if (muted.length) sends.push(() => sendPush(muted, "setlist", payload, { silent: true }));
      }
      const push = sends.length
        ? () => runPushBlock("setlist push", pushBlockBound(committedAt), sends)
        : undefined;
      if (upsert) await commitUpserts("outbox setlist upsert", [upsert], { beforeSweep: push, committedAt });
      else if (push) await attempt("setlist push", push);
    });
    if (upsert) descriptor = { kind: "setlist", roleId: input.roleId, knownRecipients: [...input.knownRecipients] };
  });
  return descriptor;
}

export interface PublishedSetlistSubject {
  roleId: string;
  roleType: RoleTypeName;
  serviceDate: string;
  /** The canonical role document — a special service carries its songs inline. */
  role: unknown;
  knownRecipients: string[];
}

const WEEKEND_SETLIST_TYPE: Record<string, string> = {
  sunday_role: "featuredSongs",
  saturday_role: "saturdarSongs",
};

/**
 * The publish transition's outbox window: NO debounce, so the notice is due the
 * moment it is committed and layer 2's sweep — which runs at the end of the very
 * `commitUpserts` that writes it — sends it without waiting for a Scheduler
 * tick. Exported so a guard can assert the value rather than infer it from a
 * timing test. `maxWindowMs` is deliberately left at its default: the starvation
 * ceiling is already satisfied by `notifyAfter`, and pinning it here would only
 * be a second way to say the same thing. See ADR-0037.
 */
export const PUBLISH_WINDOWS: Readonly<UpsertWindowOverrides> = Object.freeze({ debounceMs: 0 });

/**
 * Publishing must ANNOUNCE the setlist (§2). The dominant workflow is *create as
 * draft → build the setlist → publish*, and nothing queues while the service is a
 * draft — so without this a service published with a setlist already on it would
 * send no setlist email at all, and the member's first one would be "El setlist
 * cambió" on the first post-publish edit.
 *
 * Every `false -> true` transition therefore queues one `setlist` notice with an
 * EMPTY before-snapshot, which classifies as "Setlist listo": the member's proper
 * introduction. A service published with no songs is `[] -> []` and queues
 * nothing.
 *
 * Both publish surfaces (`publish` and `publish-ready`) call exactly this, so the
 * two cannot drift. Publishing writes no songs, so resolving song presence INSIDE
 * the deferred block is exact — and it keeps the read off the admin's request.
 * The `before` snapshot is the constant `[]`, so nothing here is subject to the
 * pre-commit capture rule.
 *
 * **This notice is NOT DEBOUNCED — `debounceMs: 0`, so it is due the instant it
 * is written and layer 2's sweep at the end of `commitUpserts` sends it in this
 * same `after()` block.** It is the one outbox notice that behaves that way, and
 * the reason is the one spec §7 already gives for the consolidated publish
 * EMAIL, which has never been debounced: publishing is a single deliberate
 * click, and the click IS the terminal edit. The debounce exists to collapse a
 * burst of edits and to let a change that nets out to nothing fall silent;
 * neither applies here, because the before-snapshot is the constant `[]` and
 * `[] -> songs` can never net out to nothing. What it cost before this was the
 * whole delay: 5 minutes of debounce plus up to one Cloud Scheduler tick
 * (ADR-0032), so «Setlist listo» reached the team 5–10 minutes after a publish
 * the admin experienced as instant — and longer if anyone touched the setlist
 * inside the window, since an edit slides `notifyAfter` forward up to the 60
 * minute ceiling. See ADR-0037.
 *
 * The trade is real and was accepted deliberately: publishing and THEN editing
 * within a few minutes now sends «Setlist listo» and a second «El setlist
 * cambió», where the debounce used to collapse both into one. Ordinary editing
 * of an already-published service is untouched — it still debounces.
 */
export function queuePublishedSetlistNotices(
  subjects: PublishedSetlistSubject[],
  push: PublishSetlistPushPlan | null = null,
): PublishedSetlistNoticesDescriptor | null {
  let descriptor: PublishedSetlistNoticesDescriptor | null = null;
  // The caller already committed the business write. `attemptSync` guards this
  // whole synchronous body — including registering the deferred block below —
  // the same way its siblings (`queueRoleNotices`, `queueSetlistNotice`,
  // `queueLeadNotesNotice`) guard theirs, so a throw here is logged and
  // swallowed instead of turning a committed content write into a 500 for the
  // client.
  attemptSync("queuePublishedSetlistNotices build", () => {
    if (!subjects.length) return;
    const committedAt = Date.now();
    after(async () => {
      await attempt("outbox publish setlist upsert", async () => {
        const weeks = [
          ...new Set(
            subjects
              .filter((s) => s.roleType !== "special_role")
              .map((s) => s.serviceDate)
              .filter(Boolean),
          ),
        ];
        const bound = weeks.length ? canonicalSetlistsForWeeksQuery(weeks) : null;
        const rows = bound
          ? ((await operationalClient.fetch<Record<string, unknown>[]>(bound.query, bound.params)) ?? [])
          : [];

        const hasSongs = (subject: PublishedSetlistSubject): boolean => {
          if (subject.roleType === "special_role") {
            const songs = (subject.role as { songs?: unknown } | null)?.songs;
            return Array.isArray(songs) && songs.length > 0;
          }
          const type = WEEKEND_SETLIST_TYPE[subject.roleType];
          const doc = rows.find((r) => r?._type === type && r?.week === subject.serviceDate);
          return Array.isArray(doc?.songs) && (doc.songs as unknown[]).length > 0;
        };

        const now = new Date();
        const withSongs = subjects.filter((subject) => hasSongs(subject));
        const upserts = subjects
          .map((subject) =>
            setlistUpsert(
              {
                roleId: subject.roleId,
                roleType: subject.roleType,
                serviceDate: subject.serviceDate,
                // Publishing IS the `false -> true` transition; the role is visible.
                published: true,
                beforeSongs: [],
                hasSongs: hasSongs(subject),
                knownRecipients: subject.knownRecipients,
              },
              now,
              // Due immediately — see this function's doc comment and ADR-0037.
              PUBLISH_WINDOWS,
            ),
          )
          .filter((u): u is BuiltUpsert => !!u);
        if (upserts.length) await commitUpserts("outbox publish setlist upsert", upserts, { committedAt });
        // N-P1 D9.3: the READY push AFTER the sweep, which may have sent the
        // «Setlist listo» email of this same moment (debounce 0). Only services
        // with songs; one push per member per write; one bound for the block.
        if (push && withSongs.length) {
          const songSubjects = withSongs.map((s) => ({ roleId: s.roleId, serviceDate: s.serviceDate }));
          const groups = publishSetlistPushes(songSubjects, push.audiences);
          // N-N1 D2: the members whose setlist push is off get the same message as an aviso only,
          // grouped the same way («N servicios» by the same day count), in the same block.
          const silentGroups = publishSetlistPushes(songSubjects, push.muted ?? new Map());
          await runPushBlock("publish setlist push", pushBlockBound(push.committedAt), [
            ...groups.map((g) => () => sendPush(g.recipients, "setlist", g.payload)),
            ...silentGroups.map((g) => () => sendPush(g.recipients, "setlist", g.payload, { silent: true })),
          ]);
        }
      });
    });
    const offered = push
      ? subjects.filter((s) => push.audiences.has(s.serviceDate))
      : [];
    const offeredRecipients = [...new Set(offered.flatMap((s) => push?.audiences.get(s.serviceDate) ?? []))];
    descriptor = {
      kind: "publishedSetlist",
      subjects: subjects.map((s) => ({ roleId: s.roleId, knownRecipients: [...s.knownRecipients] })),
      setlistPush: offered.length
        ? { recipients: offeredRecipients, roleIds: offered.map((s) => s.roleId) }
        : null,
    };
  });
  return descriptor;
}

// ── Outbox: the debounced lead-notes notice (spec §2) ───────────────────────

/**
 * The statuses that mean a proposal is ALREADY in front of admins. The predicate
 * is deliberately about the state BEFORE this write, not after: a `draft ->
 * pending` submit already sends admins the immediate "Nueva propuesta", and
 * queueing on the same write would mail them twice about one submission. Lead
 * notes on a `draft` proposal are silent for the same reason inverted — there is
 * nothing in front of admins to act on yet.
 */
const REVIEWABLE_BEFORE_WRITE = new Set(["pending", "changes_requested"]);

export interface QueueLeadNotesNoticeInput {
  proposalId: string;
  /** `YYYY-MM-DD`, snapshotted so a deleted proposal still renders a subject. */
  serviceDate: string;
  /** The proposal's stored status BEFORE this write; `null` when it is new. */
  previousStatus: unknown;
  /**
   * The stored `lead_notes` BEFORE this write, captured PRE-COMMIT.
   *
   * KEPT even though the flush no longer classifies against it.
   *
   * WHO READS IT: production's OLD sweep, which compares this snapshot against
   * the live `lead_notes` during the preview→main window and after a revert.
   * Nothing in THIS tree writes that field any more; the version running in
   * production during the window still does. That is the whole subtlety, and it
   * is why no universal about the two values belongs in this comment — five
   * successive rewrites of this paragraph asserted one, and each was wrong in a
   * different direction, because a claim true of one version is being made about
   * a system running two.
   *
   * WHAT YOU MAY RELY ON: a message posted through `preview` in that window can
   * reach nobody, and when it does, nothing records it — the notice yields no
   * pairs, `partitionClaimed` consumes it, and `countLost` reports 0.
   *
   * SO THE WINDOW IS NOT CLOSED BY THIS MECHANISM. It is closed by release
   * procedure step 3 in
   * `docs/superpowers/plans/2026-08-25-proposal-thread-b-notifications.md` — do
   * not post a thread message through `preview` — which holds even when the
   * outbox pre-check has just returned zero, because the notice at risk is one
   * the window creates. Do not read this field as a mechanical guarantee and
   * relax that step. §The cutover seam owns the analysis, including the revert.
   *
   * Nothing may drop it as dead weight. Five test files touch it and three
   * ASSERT it — the schema field set, and the notice's `before` on each of the
   * two call sites — precisely because the flush no longer gives it a reason to
   * exist.
   */
  beforeNotes: unknown;
  /**
   * The number of `kind == "lead_note"` messages the proposal held BEFORE this
   * write, captured PRE-COMMIT — the index the flush slices the thread from.
   *
   * Counted with `isLeadNote`, the same predicate `LEAD_NOTE_MESSAGES` filters
   * on at flush. Counting the WHOLE array instead is the failure this shape is
   * most exposed to and it is total: with `T` total messages and `L` lead notes,
   * `leadMessages.slice(T)` over a post-commit array of length `L + 1` is empty
   * whenever `T > L` — which is every proposal that has been through one review
   * cycle — so admins stop receiving the debounced email entirely, with a `null`
   * classification, the notice consumed, and `report.lost` at 0.
   */
  beforeMessageCount: number;
}

const asNotes = (v: unknown): string => (typeof v === "string" ? v : "");

/** Queue the debounced `leadNotes` notice, in a post-commit `after()` block. */
export function queueLeadNotesNotice(input: QueueLeadNotesNoticeInput): void {
  attemptSync("queueLeadNotesNotice build", () => {
    if (!input.proposalId) return;
    if (!REVIEWABLE_BEFORE_WRITE.has(String(input.previousStatus ?? ""))) return;
    const before = asNotes(input.beforeNotes);
    // NO trimmed-equal early return any more. It compared `beforeNotes` against
    // `afterNotes`, and post-Child-B there is no "after" string to compare
    // against — the flush diffs a count against the thread. The guard has not
    // moved somewhere else in here: it is now the CALLERS' alone, and both must
    // decline to queue when they appended nothing. A no-append queue is bounded
    // (it classifies to `null` and is consumed) but it clears `servedRecipients`
    // and slides a live debounce for a message that does not exist.

    const upsert = {
      id: outboxId("leadNotes", input.proposalId),
      ...buildUpsert(
        {
          kind: "leadNotes",
          subjectKey: input.proposalId,
          memberId: null,
          roleId: null,
          proposalId: input.proposalId,
          serviceDate: input.serviceDate,
          roleType: null,
          before: { beforeNotes: before, beforeMessageCount: input.beforeMessageCount },
          // The admin audience is resolved at flush from the live team roster;
          // there is no queue-time set to introduce anybody against, and
          // `leadNotes` renders no diff for `knownRecipients` to qualify.
          knownRecipients: [],
        },
        new Date(),
      ),
    };
    const committedAt = Date.now();
    after(() => commitUpserts("outbox leadNotes upsert", [upsert], { committedAt }));
  });
}

// ── Setlist pushes (N-P1 D9) ────────────────────────────────────────────────
//
// Frank's rule (2026-12-09): songs ADDED or CHANGED → everyone; a change in the
// TEAM → the people affected and the admins (D11.4, at the flush). Two kinds:
//   READY   — a service goes from no songs to songs (PUT, approval, publish);
//   CHANGED — the ordered song references change on a service that had songs
//             (PUT, approval), debounced on its LEADING edge (`changedPushDue`).
// Both need a service members can see (`published != false`), not past (CDMX),
// and songs after the write. The audience is resolved in the commit; only the
// send runs in `after()`, awaited, under `pushBlockBound`.

export type SetlistPushKind = "ready" | "changed";

/** The most one block of pushes may hold a post-commit `after()` (D9.1, D12). */
export const PUSH_BLOCK_MAX_MS = 8_000;
/** The route time a push block may reach, counted from the commit (the route's limit minus a margin). */
export const PUSH_ROUTE_BUDGET_MS = 50_000;
/** Under this much room a push block is skipped (logged), never started. */
export const PUSH_BLOCK_FLOOR_MS = 2_000;

/** CDMX today, `YYYY-MM-DD`. */
export function cdmxToday(now: Date = new Date()): string {
  return now.toLocaleDateString("sv", { timeZone: "America/Mexico_City" });
}

/** Re-exported from the neutral module, so a light caller can name a day without this one's imports. */
export { pushDate };

/** `min(8 s, 50 s − time since the commit)`, or null under the 2 s floor. */
export function pushBlockBound(committedAt: number, now: number = Date.now(), budgetMs = PUSH_ROUTE_BUDGET_MS): number | null {
  const ms = Math.min(PUSH_BLOCK_MAX_MS, budgetMs - (now - committedAt));
  return ms < PUSH_BLOCK_FLOOR_MS ? null : ms;
}

/**
 * Run a block of pushes together (`allSettled`) under ONE bound. Never rejects; a
 * push past the bound keeps running on its own (`sendPush` never rejects and has
 * its own 10 s bound) but no longer holds the block.
 */
export async function runPushBlock(
  label: string,
  bound: number | null,
  sends: (() => Promise<unknown>)[],
): Promise<void> {
  if (!sends.length) return;
  if (bound === null) {
    console.warn(`[sideEffects] ${label} skipped: no time left in the route`);
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), bound);
  });
  const all = Promise.allSettled(sends.map((send) => Promise.resolve().then(send)));
  const first = await Promise.race([all, timeout]);
  if (timer) clearTimeout(timer);
  if (first === "timeout") console.warn(`[sideEffects] ${label} passed its ${bound} ms bound`);
}

/** The ordered song references of a stored `songs` array (the outbox's own row reader). */
function songRefsOf(songs: unknown): string[] {
  return songRowsFrom(songs).map((r) => r.ref);
}

function sameRefs(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((ref, i) => ref === b[i]);
}

/** D9.1: which setlist push a PUT or an approval is due, or null. Pure. */
export function setlistPushKind(input: {
  published: unknown;
  serviceDate: string;
  beforeSongs: unknown;
  afterSongs: unknown;
  today: string;
}): SetlistPushKind | null {
  if (input.published === false) return null;
  if (!input.serviceDate || input.serviceDate < input.today) return null;
  const after = songRefsOf(input.afterSongs);
  if (!after.length) return null;
  const before = songRefsOf(input.beforeSongs);
  if (!before.length) return "ready";
  return sameRefs(before, after) ? null : "changed";
}

/** The words of a setlist push (D9.1, D9.3). `count` > 1 only for a multi-service publish. */
export function setlistPushPayload(
  kind: SetlistPushKind,
  roleId: string,
  serviceDate: string,
  count = 1,
): { title: string; body: string; path: string } {
  if (kind === "ready") {
    return count > 1
      ? { title: "Setlist de la semana", body: `Ya están las canciones de ${count} servicios.`, path: "/" }
      : { title: "Setlist de la semana", body: `Ya están las canciones del servicio del ${pushDate(serviceDate)}.`, path: servicePath(roleId) };
  }
  return {
    title: "El setlist cambió",
    body: `Cambiaron las canciones del servicio del ${pushDate(serviceDate)}.`,
    path: servicePath(roleId),
  };
}

/** The pending `setlist` notice's captured «before» (N-P1 D9 debounce). */
export const SETLIST_NOTICE_BEFORE_QUERY = `*[_id == $id][0]{ before }`;

/**
 * D9.1 leading-edge debounce for CHANGED, judged on SONGS: due when no notice of
 * this service is pending, or when the pending notice's `before` refs EQUAL this
 * write's `beforeSongs` refs (no song change announced yet in the window). A
 * failed read answers DUE (A7: a duplicate buzz beats a silent song change).
 * Read just before (PUT) or after (approval) the upsert: the verdict is the same,
 * since `createIfNotExists` keeps an existing notice's `before`.
 */
export async function changedPushDue(roleId: string, beforeSongs: unknown): Promise<boolean> {
  try {
    // The same tokened client the sweep reads the outbox with (the ids are dotted).
    const notice = await operationalClient.fetch<{ before?: { beforeSongs?: unknown } } | null>(
      SETLIST_NOTICE_BEFORE_QUERY,
      { id: outboxId("setlist", roleId) },
    );
    if (!notice) return true;
    const rows = Array.isArray(notice.before?.beforeSongs) ? (notice.before.beforeSongs as unknown[]) : [];
    const stored = rows
      .map((r) => (r && typeof r === "object" ? (r as { ref?: unknown }).ref : null))
      .filter((ref): ref is string => typeof ref === "string" && ref.length > 0);
    return sameRefs(stored, songRefsOf(beforeSongs));
  } catch {
    return true;
  }
}

/**
 * The setlist push audience per service day, exactly the audience the manual PUT
 * always pushed to: every worship member whose `setlist` preference is `all`, plus
 * that day's PUBLISHED assignees on `assigned` (resolved by id, without the
 * audience filter: someone rostered on a service is entitled to hear of it).
 * Batched: one read per audience part, whatever the number of days (D9.3).
 *
 * MINISTRY-SCOPED: a Kids-only member is not in `WORSHIP_AUDIENCE_GROQ_FILTER`, and
 * the filter has no super-admin arm (seeing someone is not a reason to notify them).
 */
export async function setlistPushAudiences(dates: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const [day, lists] of await setlistAudiences(dates)) out.set(day, lists.push);
  return out;
}

/**
 * N-N1 D2: per service day, the setlist push audience (`push`, exactly
 * {@link setlistPushAudiences}) and the members whose setlist push is `"off"`
 * (`muted`), placed as if their pref were `"all"`: in every day's audience. The
 * muted get the same aviso through a silent `sendPush`. The two never overlap.
 * The same three reads as before.
 */
export async function setlistAudiences(dates: string[]): Promise<Map<string, { push: string[]; muted: string[] }>> {
  const days = [...new Set(dates.filter(Boolean))];
  const out = new Map<string, { push: string[]; muted: string[] }>();
  if (!days.length) return out;
  const members = await operationalClient.fetch<{ _id: string; setlist?: SetlistPref }[]>(SETLIST_PUSH_WORSHIP_QUERY);
  const roles = await operationalClient.fetch<{ date?: string; members?: string[] }[]>(
    SETLIST_PUSH_ASSIGNED_QUERY,
    { days },
  );
  const assignedByDay = new Map<string, Set<string>>();
  for (const row of roles ?? []) {
    if (!row?.date) continue;
    const set = assignedByDay.get(row.date) ?? new Set<string>();
    for (const id of row.members ?? []) if (typeof id === "string") set.add(id);
    assignedByDay.set(row.date, set);
  }
  const allAssigned = [...new Set([...assignedByDay.values()].flatMap((s) => [...s]))];
  const assignedMembers = allAssigned.length
    ? await operationalClient.fetch<{ _id: string; setlist?: SetlistPref }[]>(
        SETLIST_PUSH_PREFS_QUERY,
        { assigned: allAssigned },
      )
    : [];
  const audience = [
    ...new Map([...(members ?? []), ...(assignedMembers ?? [])].map((m) => [m._id, m])).values(),
  ];
  // Placed where an "all" member is: in every day's list (D2).
  const muted = audience.filter((m) => m.setlist === "off").map((m) => m._id);
  for (const day of days) {
    const push = setlistRecipientIds(audience, [...(assignedByDay.get(day) ?? [])]);
    const pushSet = new Set(push);
    out.set(day, { push, muted: muted.filter((id) => !pushSet.has(id)) });
  }
  return out;
}

/** One day's setlist push audience ({@link setlistPushAudiences}). */
export async function setlistPushAudience(date: string): Promise<string[]> {
  return (await setlistPushAudiences([date])).get(date) ?? [];
}

/**
 * D9.1/D9.2 — resolve, IN THE COMMIT, the setlist push a PUT or an approval is due.
 * Never throws (a failed audience read is logged and answers null: no push).
 */
export async function planSetlistPush(input: {
  published: unknown;
  serviceDate: string;
  beforeSongs: unknown;
  afterSongs: unknown;
}): Promise<SetlistPushDescriptor | null> {
  try {
    const kind = setlistPushKind({ ...input, today: cdmxToday() });
    if (!kind) return null;
    const lists = (await setlistAudiences([input.serviceDate])).get(input.serviceDate) ?? { push: [], muted: [] };
    return { kind, recipients: lists.push, muted: lists.muted };
  } catch {
    console.error("[sideEffects] setlist push audience failed");
    return null;
  }
}

// ── Proposals ───────────────────────────────────────────────────────────────

/**
 * A proposal committed as `pending`: the existing admin/co-lead push plus the
 * allowlist- and preference-aware admin email.
 */
export async function notifyProposalPending(opts: {
  leadId: string;
  roleId: string;
  proposalId: string;
  serviceType: "sunday" | "saturday" | "special";
  serviceDate: string;
}): Promise<void> {
  await attempt("proposal pending notify", () => notifyProposalSubmitted(opts));
}

/**
 * Everyone who should hear a review outcome on a shared proposal: its creator plus
 * every contributor, deduped. Derived from the canonical proposal the caller
 * already loaded — never a client list, never a second uncontrolled read.
 */
export function proposalReviewRecipients(doc: Record<string, unknown>): string[] {
  const lead = typeof doc.lead === "string" ? doc.lead : null;
  const contributors = Array.isArray(doc.contributors) ? doc.contributors : [];
  const people = contributors.map((row) => {
    if (!row || typeof row !== "object") return null;
    const person = (row as { person?: unknown }).person;
    if (typeof person === "string") return person;
    return (person as { _ref?: string } | null)?._ref ?? null;
  });
  return [...new Set([lead, ...people].filter((id): id is string => !!id))];
}

/**
 * `request_changes` / `reopen` / `approve` review push to the shared-proposal
 * team — and, with `excludeIds`, the admin's standalone thread message.
 *
 * The audience is the LEAD plus contributors. Read who RECEIVES, not the
 * arrow's direction: this is the right helper whenever the recipient is the
 * lead, and the wrong one whenever the recipient is admins, who have their own
 * query.
 *
 * `excludeIds` is an optional THIRD parameter and changes neither existing call
 * site, both of which pass two arguments. It exists because the helper resolves
 * its own recipients internally and exposes no hook, so "filter in the route"
 * would mean re-implementing `proposalReviewRecipients` + `sendPush` — a second
 * copy of the audience rule.
 *
 * **The filter runs BEFORE the empty-audience guard, and that ordering is the
 * whole point.** A proposal whose only review recipient is the posting admin
 * would otherwise pass the guard on a non-empty list and push them about their
 * own message. Filtering after the guard is a no-op precisely in the one case
 * the parameter exists for.
 */
export async function notifyProposalReview(
  doc: Record<string, unknown>,
  push: { title: string; body: string; path?: string },
  excludeIds?: readonly string[],
  opts?: { inline?: boolean },
): Promise<void> {
  await attempt("proposal review push", async () => {
    const excluded = new Set(excludeIds ?? []);
    const recipients = proposalReviewRecipients(doc).filter((id) => !excluded.has(id));
    if (!recipients.length) return;
    // N-P1 D11.1: the tap target. `/me` (Inicio) unless the caller names the
    // Lead's proposal screen (`/me/propose/{roleId}`) for a message, «Cambios
    // solicitados» or «Propuesta reabierta».
    const payload = { title: push.title, body: push.body, path: push.path ?? "/me" };
    // `inline`: the caller is ALREADY inside an `after()` block and awaits this, so
    // the delivery is awaited here directly instead of nesting a second block.
    if (opts?.inline) {
      await sendPush(recipients, "proposals", payload);
      return;
    }
    // N-P1 D9.6: every other caller gets its own `after()` block, AWAITED inside
    // (never fire-and-forget: a frozen instance would drop the send), its
    // registration guarded (an `after()` outside a request scope throws).
    attemptSync("proposal review push register", () =>
      after(() => attempt("proposal review push", () => sendPush(recipients, "proposals", payload))),
    );
  });
}

/** The Lead's proposal screen of the service a proposal targets (`/me/propose/{roleId}`), or `/me`. */
export function proposalScreenPath(doc: Record<string, unknown>): string {
  const ref = doc.service_ref;
  const id = typeof ref === "string" ? ref : ref && typeof ref === "object" ? (ref as { _ref?: unknown })._ref : null;
  return typeof id === "string" && id ? `/me/propose/${encodeURIComponent(id)}` : "/me";
}

// ── Cache revalidation, once per affected batch ─────────────────────────────

/** Role create / edit / delete / swap / copy: service views plus the member view. */
export function revalidateRoleMutation(): void {
  revalidateServiceViews();
  revalidatePath("/me");
}

/**
 * Role publish / unpublish: the member-facing views, so an unpublish disappears
 * promptly. Song play-history pages are untouched — publication state does not
 * change any setlist.
 */
export function revalidateRolePublication(): void {
  revalidatePath("/");
  revalidatePath("/schedule");
  revalidatePath("/me");
}

/** Manual setlist save. */
export function revalidateSetlistSave(): void {
  revalidateServiceViews();
}

/** Proposal approval — it just wrote the live setlist. */
export function revalidateProposalApproval(): void {
  revalidateServiceViews();
}
