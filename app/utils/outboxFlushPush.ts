/**
 * N-P1 D11.4 — the outbox sweep's stage 9: the pushes that ride the FLUSH.
 *
 * A team change («solo a las personas afectadas y a los admins») and a key or
 * song-leader change («a quienes sirven ese día») are debounced into one grouped
 * email per member by the outbox. Their pushes ride the same flush, so one burst
 * of edits buzzes each phone once, when the email that explains it goes out:
 *
 * - a member with a `removed` or `roleChanged` line → «Cambió tu participación»;
 * - the worship admins, minus an admin who made every one of the changes →
 *   «Cambió el equipo» (one per sweep);
 * - a `setlistChanged` line whose ORDERED song refs did not change (only keys,
 *   song leaders or a medley regroup) → «Cambió el setlist» to that line's
 *   members plus the notice's `servedRecipients`. A line whose refs changed
 *   pushes nothing here: D9's immediate CHANGED push already went to everyone.
 *
 * Added members are NOT pushed here: the write's own immediate push told them
 * (D12). Only notices the sweep actually DELETED push — a re-pended notice or one
 * whose consume lost its revision re-classifies next sweep and must not buzz twice.
 *
 * Lines are taken BEFORE the email-preference filter: an email preference never
 * silences a push, nor the reverse (`sendPush` applies the push preference).
 *
 * The planning is pure (`planFlushPushes`); `runFlushPushStage` reads the admins
 * and sends, under the HOSTING ROUTE's deadline (`routeDeadlineAt`), never throws.
 */
import "server-only";

import { operationalClient } from "@/sanity/lib/operationalClient";
import { WORSHIP_AUDIENCE_GROQ_FILTER } from "@/app/ministries";
import { priv } from "@/app/utils/memberPrivateGroq";
import { formatServiceDate } from "./emailServiceLabel";
import { servicePath } from "./serviceLink";
import type { Line, LineKind } from "./outboxClassify";
import { sendPush, type NotifCategory, type PushPayload } from "./push";

/** Stage 9 runs only with at least this much left before the route's deadline. */
export const FLUSH_PUSH_FLOOR_MS = 4_000;
/** …and is bounded by `min(this, remaining − FLUSH_PUSH_TAIL_MS)`. */
export const FLUSH_PUSH_MAX_MS = 8_000;
/** Left after stage 9 for the destroyed-mail alarm and the response. */
export const FLUSH_PUSH_TAIL_MS = 2_000;

/**
 * The worship admins (the availability sweep's audience shape): admins and
 * super-admins in Alabanza, active, no system accounts.
 */
export const FLUSH_ADMIN_PUSH_QUERY = `*[_type == "teamMembers" && ${priv("role")} in ["super-admin", "admin"] && ${priv("disabled")} != true && ${WORSHIP_AUDIENCE_GROQ_FILTER} && !(string::startsWith(_id, "service-account-") || _id == "member-dev-verify")]._id`;

/** What stage 9 needs of a consumed notice. */
export interface FlushNotice {
  _id: string;
  kind: "role" | "setlist" | "leadNotes";
  roleId: string | null;
  /** Role notices only: who made the changes (appended at each upsert). */
  actors?: string[] | null;
  servedRecipients?: string[] | null;
}

/** A classified line of a notice, as stage 4 produced it (before any filter). */
export interface FlushPair {
  recipientId: string;
  line: Line;
}

export interface FlushPushSend {
  recipients: string[];
  category: NotifCategory;
  payload: PushPayload;
}

const TEAM_KINDS = new Set<LineKind>(["assigned", "removed", "roleChanged"]);

/** «domingo 9 ago», lower-cased for the middle of a sentence. */
function pushDay(iso: string): string {
  const label = formatServiceDate(iso);
  return label.charAt(0).toLowerCase() + label.slice(1);
}

function sameOrderedRefs(line: Line): boolean {
  const before = (line.beforeSongs ?? []).map((s) => s.ref);
  const after = (line.songs ?? []).map((s) => s.ref);
  return before.length === after.length && before.every((ref, i) => ref === after[i]);
}

/** The member's push for their `removed`/`roleChanged` lines, one per member. */
export function participationPushPayload(lines: readonly Line[]): PushPayload {
  const body =
    lines.length === 1
      ? lines[0].kind === "removed"
        ? `Ya no estás en el servicio del ${pushDay(lines[0].serviceDate)}.`
        : `Cambió tu lugar en el servicio del ${pushDay(lines[0].serviceDate)}.`
      : `Cambió tu participación en ${lines.length} servicios.`;
  return { title: "Cambió tu participación", body, path: "/me" };
}

/** The admins' one push per flush. `services` is the changed services' dates by role id. */
export function teamChangePushPayload(services: ReadonlyMap<string, string>): PushPayload {
  const dates = [...services.values()];
  const body =
    dates.length === 1
      ? `Cambió el equipo del servicio del ${pushDay(dates[0])}.`
      : `Cambió el equipo de ${dates.length} servicios.`;
  return { title: "Cambió el equipo", body, path: "/admin" };
}

export function keyChangePushPayload(serviceDate: string, roleId: string): PushPayload {
  return {
    title: "Cambió el setlist",
    body: `Hubo ajustes en el setlist del servicio del ${pushDay(serviceDate)}: tono, quién dirige u orden de un medley.`,
    path: servicePath(roleId),
  };
}

/**
 * Pure: the pushes a flush owes for its CONSUMED notices. `admins` is the worship
 * admins' ids (read only when a team line exists — see `needsAdmins`).
 */
export function planFlushPushes(input: {
  consumed: readonly FlushNotice[];
  pairsByNotice: ReadonlyMap<string, readonly FlushPair[]>;
  admins: readonly string[];
}): FlushPushSend[] {
  const sends: FlushPushSend[] = [];

  // Members: their removed/roleChanged lines across every consumed role notice.
  const memberLines = new Map<string, Line[]>();
  // Admins: every service with a team line, and the role notices that produced one.
  const teamServices = new Map<string, string>();
  const teamNotices: FlushNotice[] = [];
  for (const notice of input.consumed) {
    if (notice.kind !== "role") continue;
    const pairs = input.pairsByNotice.get(notice._id) ?? [];
    const teamPairs = pairs.filter((p) => TEAM_KINDS.has(p.line.kind));
    if (!teamPairs.length) continue;
    teamNotices.push(notice);
    for (const pair of teamPairs) {
      teamServices.set(notice.roleId ?? notice._id, pair.line.serviceDate);
      if (pair.line.kind === "assigned") continue;
      const lines = memberLines.get(pair.recipientId) ?? [];
      lines.push(pair.line);
      memberLines.set(pair.recipientId, lines);
    }
  }

  // One push per member; identical messages share a send.
  const byPayload = new Map<string, FlushPushSend>();
  for (const [memberId, lines] of memberLines) {
    const payload = participationPushPayload(lines);
    const key = `${payload.title}|${payload.body}`;
    const send = byPayload.get(key) ?? { recipients: [], category: "assignments" as const, payload };
    send.recipients.push(memberId);
    byPayload.set(key, send);
  }
  sends.push(...byPayload.values());

  if (teamNotices.length && input.admins.length) {
    // An admin is left out only when they made EVERY change of this flush; a
    // notice with no actors (a script) leaves nobody out.
    const everyChange = teamNotices
      .slice(1)
      .reduce<Set<string>>(
        (common, notice) => new Set((notice.actors ?? []).filter((a) => common.has(a))),
        new Set(teamNotices[0].actors ?? []),
      );
    const recipients = input.admins.filter((id) => !everyChange.has(id));
    if (recipients.length) {
      sends.push({ recipients, category: "proposals", payload: teamChangePushPayload(teamServices) });
    }
  }

  // Key or song-leader changes: the line's members plus those an earlier,
  // interrupted sweep already emailed. One push per notice (per service).
  for (const notice of input.consumed) {
    if (notice.kind !== "setlist" || !notice.roleId) continue;
    const pairs = (input.pairsByNotice.get(notice._id) ?? []).filter((p) => p.line.kind === "setlistChanged");
    if (!pairs.length || !sameOrderedRefs(pairs[0].line)) continue;
    const recipients = [...new Set([...pairs.map((p) => p.recipientId), ...(notice.servedRecipients ?? [])])];
    sends.push({
      recipients,
      category: "setlist",
      payload: keyChangePushPayload(pairs[0].line.serviceDate, notice.roleId),
    });
  }

  return sends;
}

/** Whether the plan needs the admins' read (a consumed role notice with a team line). */
export function needsAdmins(
  consumed: readonly FlushNotice[],
  pairsByNotice: ReadonlyMap<string, readonly FlushPair[]>,
): boolean {
  return consumed.some(
    (n) => n.kind === "role" && (pairsByNotice.get(n._id) ?? []).some((p) => TEAM_KINDS.has(p.line.kind)),
  );
}

/** `min(8 s, remaining − 2 s)`, or null with less than 4 s left before the route's deadline. */
export function flushPushBound(routeDeadlineAt: number, now: number = Date.now()): number | null {
  const remaining = routeDeadlineAt - now;
  if (remaining < FLUSH_PUSH_FLOOR_MS) return null;
  return Math.min(FLUSH_PUSH_MAX_MS, remaining - FLUSH_PUSH_TAIL_MS);
}

export interface FlushPushOutcome {
  ran: boolean;
  sends: number;
  timedOut?: boolean;
}

export interface FlushPushDeps {
  push: (memberIds: string[], category: NotifCategory, payload: PushPayload) => Promise<unknown>;
  readAdmins: () => Promise<string[]>;
  now: () => number;
}

const DEFAULT_DEPS: FlushPushDeps = {
  push: (ids, category, payload) => sendPush(ids, category, payload),
  readAdmins: async () => {
    const rows = await operationalClient.fetch<string[] | null>(FLUSH_ADMIN_PUSH_QUERY);
    return (rows ?? []).filter((id): id is string => typeof id === "string");
  },
  now: () => Date.now(),
};

function log(event: string, fields: Record<string, unknown>): void {
  console.log(JSON.stringify({ event, ...fields }));
}

/**
 * Stage 9. Runs after stage 8 (never delays a consume), only for notices it
 * deleted, under the hosting route's deadline. A skipped stage logs and is not
 * retried: the emails already went. Never throws.
 */
export async function runFlushPushStage(
  input: {
    routeDeadlineAt: number;
    consumed: readonly FlushNotice[];
    pairsByNotice: ReadonlyMap<string, readonly FlushPair[]>;
  },
  deps: FlushPushDeps = DEFAULT_DEPS,
): Promise<FlushPushOutcome> {
  try {
    if (!input.consumed.length) return { ran: false, sends: 0 };
    const startedAt = deps.now();
    const bound = flushPushBound(input.routeDeadlineAt, startedAt);
    if (bound === null) {
      log("notify_sweep_push_skipped", { reason: "no_time", consumed: input.consumed.length });
      return { ran: false, sends: 0 };
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), bound);
    });
    let sends = 0;
    const work = (async () => {
      const admins = needsAdmins(input.consumed, input.pairsByNotice) ? await deps.readAdmins() : [];
      const plan = planFlushPushes({ consumed: input.consumed, pairsByNotice: input.pairsByNotice, admins });
      sends = plan.length;
      await Promise.allSettled(plan.map((s) => Promise.resolve().then(() => deps.push(s.recipients, s.category, s.payload))));
    })();
    const first = await Promise.race([work.then(() => "done" as const, () => "failed" as const), timeout]);
    if (timer) clearTimeout(timer);
    if (first === "failed") {
      log("notify_sweep_push_failed", { consumed: input.consumed.length });
      return { ran: true, sends };
    }
    const timedOut = first === "timeout";
    log("notify_sweep_push", { sends, timedOut, boundMs: bound, elapsedMs: deps.now() - startedAt });
    return timedOut ? { ran: true, sends, timedOut } : { ran: true, sends };
  } catch {
    log("notify_sweep_push_failed", { consumed: input.consumed.length });
    return { ran: false, sends: 0 };
  }
}
