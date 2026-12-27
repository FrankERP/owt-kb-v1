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
 * - a setlist whose ORDERED song refs did not change (only keys, song leaders or a
 *   medley regroup) → «Cambió el setlist» to that line's members plus the
 *   notice's `servedRecipients`;
 * - a setlist whose songs or their order changed → the same title to EVERYONE in the
 *   setlist push audience, and a silent aviso to whoever turned that push off
 *   (ADR-0106; until then D9 pushed it at the save, without saying what changed).
 *
 * Every one SAYS WHAT CHANGED, with the before and the after (ADR-0106): the outbox
 * keeps the first «before» of a burst and the line's «after» is live, so what is said
 * is what people last saw against what the app shows now, never a step in between.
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
import { memberFields, priv } from "@/app/utils/memberPrivateGroq";
import { NO_NAMES, composeChange, ownSeatChange, personSeatChange, setlistChanges, type ChangeNames } from "./changeWords";
import { serviceLabel } from "./emailServiceLabel";
import { servicePath } from "./serviceLink";
import { setlistAudiences } from "./setlistAudience";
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

/** The titles and names the words of a change use, in one read. */
export const CHANGE_NAMES_QUERY = `{
  "songs": *[_type == "post" && _id in $songs]{ _id, title },
  "people": *[_type == "teamMembers" && _id in $people]{ _id, ${memberFields(["alias", "member_name"])} }
}`;

/** One day's setlist push audience: who is pushed, and who only keeps the aviso (`setlistAudiences`). */
export type SetlistAudience = { push: string[]; muted: string[] };

/** What stage 9 needs of a consumed notice. */
export interface FlushNotice {
  _id: string;
  kind: "role" | "setlist" | "leadNotes";
  roleId: string | null;
  /** Role notices only: who made the changes (appended at each upsert). */
  actors?: string[] | null;
  servedRecipients?: string[] | null;
  /** Setlist only: «Setlist de la semana» already told everyone these songs while the notice waited. */
  songsAnnounced?: boolean | null;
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
  /** Kept as an aviso only (`sendPush(…, { silent: true })`, N-N1 D2). Present only when true. */
  silent?: true;
}

const TEAM_KINDS = new Set<LineKind>(["assigned", "removed", "roleChanged"]);

/** Which service a line is about: «Domingo 9 ago», or a special's day, name and time. */
const lineLabel = (line: Line): string =>
  serviceLabel({ date: line.serviceDate, roleType: line.roleType, serviceName: line.serviceName, serviceTime: line.serviceTime });

function sameOrderedRefs(line: Line): boolean {
  const before = (line.beforeSongs ?? []).map((s) => s.ref);
  const after = (line.songs ?? []).map((s) => s.ref);
  return before.length === after.length && before.every((ref, i) => ref === after[i]);
}

/** The member's push for their `removed`/`roleChanged` lines, one per member. */
export function participationPushPayload(lines: readonly Line[]): PushPayload {
  const own = (line: Line) => ownSeatChange(line.before, line.after, line.serviceDeleted === true);
  const text =
    lines.length === 1
      ? composeChange(lineLabel(lines[0]), [own(lines[0])])
      : composeChange(null, lines.map((line) => `${lineLabel(line)}: ${own(line)}`));
  return { title: "Cambió tu participación", ...text, path: "/me" };
}

/** One service of the admins' push: its name, and each person's change as a phrase. */
export interface TeamChange {
  label: string;
  changes: string[];
  deleted: boolean;
}

/** A service's own part, when the push covers several: whole in the bell, a count in the push when it is long. */
const SERVICE_PART_MAX = 90;

/** The admins' one push per flush: who came, who left and who moved, by service. */
export function teamChangePushPayload(services: readonly TeamChange[]): PushPayload {
  const phrases = (s: TeamChange) => (s.deleted ? ["se eliminó el servicio"] : s.changes);
  if (services.length === 1) {
    return { title: "Cambió el equipo", ...composeChange(services[0].label, phrases(services[0])), path: "/admin" };
  }
  const parts = services.map((s) => {
    const list = phrases(s);
    const full = `${s.label}: ${list.join("; ")}`;
    return full.length <= SERVICE_PART_MAX || list.length < 2 ? full : { short: `${s.label}: ${list.length} cambios`, full };
  });
  return { title: "Cambió el equipo", ...composeChange(null, parts), path: "/admin" };
}

/** What changed in a published service's setlist, to whoever hears of it. */
export function setlistChangePushPayload(line: Line, roleId: string, names: ChangeNames): PushPayload {
  return {
    title: "Cambió el setlist",
    ...composeChange(lineLabel(line), setlistChanges(line.beforeSongs ?? [], line.songs ?? [], names)),
    path: servicePath(roleId),
  };
}

/**
 * Pure: the pushes a flush owes for its CONSUMED notices. `admins` is the worship
 * admins' ids (read only when a team line exists — see `needsAdmins`); `audiences`
 * the setlist push audience of each day with a song change (`songChangeDays`). A day
 * missing from it (its read failed) falls back to the line's own members, so the
 * change is never silent.
 */
export function planFlushPushes(input: {
  consumed: readonly FlushNotice[];
  pairsByNotice: ReadonlyMap<string, readonly FlushPair[]>;
  admins: readonly string[];
  setlistLines?: ReadonlyMap<string, Line>;
  audiences?: ReadonlyMap<string, SetlistAudience>;
  names?: ChangeNames;
}): FlushPushSend[] {
  const names = input.names ?? NO_NAMES;
  const sends: FlushPushSend[] = [];

  // Members: their removed/roleChanged lines across every consumed role notice.
  const memberLines = new Map<string, Line[]>();
  // Admins: every service with a team line, and the role notices that produced one.
  const teamServices = new Map<string, TeamChange>();
  const teamNotices: FlushNotice[] = [];
  for (const notice of input.consumed) {
    if (notice.kind !== "role") continue;
    const pairs = input.pairsByNotice.get(notice._id) ?? [];
    const teamPairs = pairs.filter((p) => TEAM_KINDS.has(p.line.kind));
    if (!teamPairs.length) continue;
    teamNotices.push(notice);
    for (const pair of teamPairs) {
      const key = notice.roleId ?? notice._id;
      const service = teamServices.get(key) ?? { label: lineLabel(pair.line), changes: [], deleted: false };
      service.changes.push(personSeatChange(names.people.get(pair.recipientId), pair.line.before, pair.line.after));
      if (pair.line.serviceDeleted) service.deleted = true;
      teamServices.set(key, service);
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
    const key = `${payload.title}|${payload.body}|${payload.detail ?? ""}`;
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
      sends.push({ recipients, category: "proposals", payload: teamChangePushPayload([...teamServices.values()]) });
    }
  }

  // A setlist's changes. One push per notice (per service).
  for (const notice of input.consumed) {
    if (notice.kind !== "setlist" || !notice.roleId) continue;
    const pairs = (input.pairsByNotice.get(notice._id) ?? []).filter((p) => p.line.kind === "setlistChanged");
    // The line itself, whoever is left to email: on the last of several sweeps that can be nobody.
    const line = input.setlistLines?.get(notice._id) ?? pairs[0]?.line;
    if (!line || line.kind !== "setlistChanged") continue;
    // Songs taken out and put back, or a republish, inside one window: «Setlist de la semana» went already.
    if (notice.songsAnnounced && !sameOrderedRefs(line)) continue;
    if (!setlistChanges(line.beforeSongs ?? [], line.songs ?? [], names).length) continue;
    const payload = setlistChangePushPayload(line, notice.roleId, names);
    const audience = sameOrderedRefs(line) ? undefined : input.audiences?.get(line.serviceDate);
    if (audience) {
      if (audience.push.length) sends.push({ recipients: audience.push, category: "setlist", payload });
      if (audience.muted.length) sends.push({ recipients: audience.muted, category: "setlist", payload, silent: true });
      continue;
    }
    const recipients = [...new Set([...pairs.map((p) => p.recipientId), ...(notice.servedRecipients ?? [])])];
    if (recipients.length) sends.push({ recipients, category: "setlist", payload });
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

/** The days whose setlist push goes to everyone: a consumed setlist whose songs or their order changed. */
export function songChangeDays(consumed: readonly FlushNotice[], setlistLines: ReadonlyMap<string, Line>): string[] {
  const lines = consumed.filter((n) => n.kind === "setlist").map((n) => setlistLines.get(n._id));
  return [
    ...new Set(lines.filter((l): l is Line => l?.kind === "setlistChanged" && !sameOrderedRefs(l)).map((l) => l.serviceDate)),
  ];
}

/** Whose names the words need: the songs of each change, who leads or led them, and who the team lines are about. */
export function namesNeeded(
  consumed: readonly FlushNotice[],
  pairsByNotice: ReadonlyMap<string, readonly FlushPair[]>,
  setlistLines: ReadonlyMap<string, Line>,
): { songs: string[]; people: string[] } {
  const songs = new Set<string>();
  const people = new Set<string>();
  for (const notice of consumed) {
    if (notice.kind === "setlist") {
      const line = setlistLines.get(notice._id);
      if (line?.kind !== "setlistChanged") continue;
      for (const row of [...(line.beforeSongs ?? []), ...(line.songs ?? [])]) {
        songs.add(row.ref);
        for (const id of row.leads ?? []) people.add(id);
      }
    } else if (notice.kind === "role") {
      for (const p of pairsByNotice.get(notice._id) ?? []) if (TEAM_KINDS.has(p.line.kind)) people.add(p.recipientId);
    }
  }
  return { songs: [...songs], people: [...people] };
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
  push: (memberIds: string[], category: NotifCategory, payload: PushPayload, options?: { silent?: true }) => Promise<unknown>;
  readAdmins: () => Promise<string[]>;
  readAudiences: (days: string[]) => Promise<Map<string, SetlistAudience>>;
  readNames: (need: { songs: string[]; people: string[] }) => Promise<ChangeNames>;
  now: () => number;
}

const DEFAULT_DEPS: FlushPushDeps = {
  push: (ids, category, payload, options) => sendPush(ids, category, payload, options),
  readAdmins: async () => {
    const rows = await operationalClient.fetch<string[] | null>(FLUSH_ADMIN_PUSH_QUERY);
    return (rows ?? []).filter((id): id is string => typeof id === "string");
  },
  readAudiences: (days) => setlistAudiences(days),
  readNames: async ({ songs, people }) => {
    const rows = await operationalClient.fetch<{
      songs?: { _id: string; title?: string }[] | null;
      people?: { _id: string; alias?: string; member_name?: string }[] | null;
    } | null>(CHANGE_NAMES_QUERY, { songs, people });
    return {
      songs: new Map((rows?.songs ?? []).flatMap((s) => (s?._id && s.title ? [[s._id, s.title] as const] : []))),
      people: new Map((rows?.people ?? []).flatMap((p) => {
        const name = p?.alias || p?.member_name;
        return p?._id && name ? [[p._id, name] as const] : [];
      })),
    };
  },
  now: () => Date.now(),
};

/** A read the words can do without: logged, and the push still goes. */
async function orElse<T>(what: string, work: Promise<T>, fallback: T): Promise<T> {
  try {
    return await work;
  } catch {
    log("notify_sweep_push_read_failed", { what });
    return fallback;
  }
}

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
    /** Each setlist notice's line, whoever it still had to email. */
    setlistLines?: ReadonlyMap<string, Line>;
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
      const lines = input.setlistLines ?? new Map<string, Line>();
      const days = songChangeDays(input.consumed, lines);
      const need = namesNeeded(input.consumed, input.pairsByNotice, lines);
      const [admins, audiences, names] = await Promise.all([
        needsAdmins(input.consumed, input.pairsByNotice) ? orElse("admins", deps.readAdmins(), []) : [],
        days.length ? orElse("audiences", deps.readAudiences(days), new Map<string, SetlistAudience>()) : new Map<string, SetlistAudience>(),
        need.songs.length || need.people.length ? orElse("names", deps.readNames(need), NO_NAMES) : NO_NAMES,
      ]);
      const plan = planFlushPushes({ ...input, setlistLines: lines, admins, audiences, names });
      sends = plan.length;
      await Promise.allSettled(
        plan.map((s) =>
          Promise.resolve().then(() =>
            s.silent ? deps.push(s.recipients, s.category, s.payload, { silent: true }) : deps.push(s.recipients, s.category, s.payload),
          ),
        ),
      );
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
