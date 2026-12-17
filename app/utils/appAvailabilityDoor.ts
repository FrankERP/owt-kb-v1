// The native app's «Disponibilidad» doors (A-M5, spec `docs/superpowers/specs/2026-12-08-native-availability-design.md`):
// `GET /api/app/v1/admin/availability` and `POST …/availability/apply|keep|sweep`. Everything after each
// route's own guard (`requireAppSession(request, { needs: "manager" })` and the content-editor 403) lives here.
//
// D1 — the phone is the SECOND client of the web tab's functions (`availabilityFixCommit.ts`, ADR-0079),
//   called in process and unchanged: `readConflictPanel`, `applyAvailabilityFix`, `setConflictKept`,
//   `sweepAvailabilityConflicts`. ADR-0079's guarantees (proposals only, re-judged on a fresh read, a waiver
//   only for exactly the shown breaks) live inside them; these doors parse, translate tokens and words, and
//   nothing else.
// D2 — who: worship admins and super-admins, as the web tab. ONE fresh access read per door (the token's
//   level is up to 30 s old); its LIVE role binds the roster scope (a super-admin reads every ministry).
// D3 — no member id crosses: people are `memberToken(key, "app-availability", id)`, reversed over the fresh
//   roster plus the role's seated ids; a fallback's break keys cross sealed (`availabilitySeal.ts`).
// D6/D7 — the writers' refusals become ONE sentence per answer, so the phone maps no code to copy beyond
//   «El servicio cambió; vuelve a revisar.». A throw (or a 5xx) once the writer was called is `unknown`:
//   the write may have landed, and only a reread can tell («Comprobar», D8).
//
// This module imports `availabilityFixCommit`, so it is a delivery-capable import for the SR-verification
// scan (`DELIVERY_CAPABLE_IMPORTS`) and one of the writer's pinned callers (`serviceCommitCallers.test.ts`).

import "server-only";

import { z } from "zod";

import type { AppSession } from "@/app/appAuth/requireAppSession";
import { freshAdminAccess } from "@/app/appAuth/freshAdmin";
import { jsonNoStore } from "@/app/appAuth/responses";
import { openWaive, MAX_SEAL_CHARS } from "@/app/appAuth/availabilitySeal";
import { MEMBER_TOKEN_RE, memberTokenKey, memberTokens } from "@/app/mcp/monthProposals/memberTokens";
import { serviceTodayIso } from "@/app/components/admin/serviceReadiness";
import { operationalClient } from "@/sanity/lib/operationalClient";
import { readJsonBody } from "@/app/utils/appServiceMessagesDoor";
import { seatClashSentencesOf } from "@/app/utils/seatClashGuard";
import {
  SWEEP_WINDOW_MS,
  applyAvailabilityFix,
  readConflictPanel,
  setConflictKept,
  sweepAvailabilityConflicts,
  sweepDisabled,
  type BlockedReason,
  type ClickOutcome,
  type SweepReport,
} from "@/app/utils/availabilityFixCommit";
import { BLOCKED_COPY, CONFLICT_COPY, SWEEP_COPY } from "@/app/utils/availabilityCopy";
import {
  AVAILABILITY_TOKEN_ROOT,
  panelMemberIds,
  projectAvailability,
  type AvailabilityMemberRow,
  type AvailabilityRoleRow,
} from "@/app/utils/appAvailability";
import { adminMembersQuery, appAvailabilityRoleQuery, appAvailabilityRolesQuery } from "@/app/utils/serviceReadQueries";
import { fairnessRecordEnvironment } from "@/app/utils/solverDeployment";
import { MEMBER_PHOTO_VALUE, memberFields } from "@/app/utils/memberPrivateGroq";
import { resolveMemberPhotos } from "@/app/utils/memberPhotoUrl";

/** D6: the refusal the phone shows when it cannot save, and nothing more specific is known. */
export const NOT_SAVED = "No se pudo guardar. Intenta de nuevo.";

/** The role the apply and keep doors read: its type, day, publish state and seated ids. */
export interface AvailabilityRoleRead {
  seated: { _id: string; date: string; members: string[] } | null;
  meta: { _type: string; published: boolean } | null;
}

export interface AppAvailabilityDoorDeps {
  panel: () => ReturnType<typeof readConflictPanel>;
  roster: (all: boolean) => Promise<AvailabilityMemberRow[]>;
  roles: (todayIso: string) => Promise<AvailabilityRoleRow[]>;
  membersById: (ids: string[]) => Promise<AvailabilityMemberRow[]>;
  role: (roleId: string) => Promise<AvailabilityRoleRead>;
  apply: typeof applyAvailabilityFix;
  keep: typeof setConflictKept;
  sweep: typeof sweepAvailabilityConflicts;
  acts: () => boolean;
  tokenKey: () => ReturnType<typeof memberTokenKey>;
  todayIso: () => string;
  now: () => number;
  log: (line: string) => void;
}

// Through priv() (ADR-0095). Both member reads below resolve the photo marker (this one and
// `adminMembersQuery`'s) to the URL.
const MEMBER_FIELDS = `_id, ${memberFields(["member_name", "alias", "unavailableDates", "unavailabilityNotes"])}, "photoUrl": ${MEMBER_PHOTO_VALUE}`;

export function defaultAppAvailabilityDoorDeps(): AppAvailabilityDoorDeps {
  return {
    panel: () => readConflictPanel(),
    roster: async (all) => {
      const q = adminMembersQuery(all);
      const rows: unknown = resolveMemberPhotos(await operationalClient.fetch<unknown>(q.query, q.params));
      if (!Array.isArray(rows)) throw new Error("roster shape");
      return rows as AvailabilityMemberRow[];
    },
    roles: async (today) => {
      const q = appAvailabilityRolesQuery(today);
      const rows: unknown = await operationalClient.fetch(q.query, q.params);
      if (!Array.isArray(rows)) throw new Error("roles shape");
      return rows as AvailabilityRoleRow[];
    },
    membersById: async (ids) => {
      if (!ids.length) return [];
      const rows: unknown = resolveMemberPhotos(await operationalClient.fetch<unknown>(`*[_type == "teamMembers" && _id in $ids]{ ${MEMBER_FIELDS} }`, { ids }));
      if (!Array.isArray(rows)) throw new Error("members shape");
      return rows as AvailabilityMemberRow[];
    },
    role: async (roleId) => {
      const q = appAvailabilityRoleQuery(roleId);
      const read = (await operationalClient.fetch(q.query, q.params)) as Partial<AvailabilityRoleRead> | null;
      if (!read || typeof read !== "object") throw new Error("role shape");
      return { seated: read.seated ?? null, meta: read.meta ?? null };
    },
    apply: (input) => applyAvailabilityFix(input),
    keep: (input) => setConflictKept(input),
    sweep: (options) => sweepAvailabilityConflicts(options),
    acts: () => fairnessRecordEnvironment(process.env) === "production" && !sweepDisabled(),
    tokenKey: () => memberTokenKey(process.env),
    todayIso: () => serviceTodayIso(),
    now: () => Date.now(),
    log: (line) => console.info(line),
  };
}

const unavailable = () => jsonNoStore({ error: "unavailable" }, 503);
const unknown = () => jsonNoStore({ error: "unknown" }, 500);
const changed = () => jsonNoStore({ ok: false, code: "changed", message: CONFLICT_COPY }, 409);
/** A-M3's `invalidBody` shape (not imported: that module reaches the fairness writer). */
const invalidBody = (issues: string[]) =>
  jsonNoStore({ error: "invalid_request", conflict: false, details: { issues: issues.length ? issues : ["payload"] } }, 400);

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ID = z.string().min(1).max(200);
const TOKEN = z.string().regex(MEMBER_TOKEN_RE);
const KEY = z.object({ roleId: ID, date: z.string().regex(DAY), person: TOKEN }).strict();
const KINDS = ["sunday_role", "saturday_role", "special_role"] as const;

export const APPLY_BODY = z.object({
  key: KEY,
  rev: ID,
  replacements: z.array(z.object({ rowId: ID, to: TOKEN.nullable() }).strict()).min(1).max(12),
  waive: z.string().min(1).max(MAX_SEAL_CHARS).optional(),
}).strict();

export const KEEP_BODY = z.object({
  key: KEY,
  serviceKind: z.enum(KINDS),
  published: z.boolean(),
  kept: z.boolean(),
  rev: ID.optional(),
}).strict();

async function body<T>(request: Request, schema: z.ZodType<T>): Promise<{ args: T } | { response: Response }> {
  const read = await readJsonBody(request);
  if ("response" in read) return { response: read.response };
  const parsed = schema.safeParse(read.raw);
  if (!parsed.success) return { response: invalidBody([...new Set(parsed.error.issues.map((i) => String(i.path[0] ?? "payload")))]) };
  return { args: parsed.data };
}

const elapsed = (deps: AppAvailabilityDoorDeps, started: number) => Math.max(0, deps.now() - started);

// ── GET ──────────────────────────────────────────────────────────────────────

export async function getAvailability(session: AppSession, deps: AppAvailabilityDoorDeps = defaultAppAvailabilityDoorDeps()): Promise<Response> {
  const started = deps.now();
  const done = (res: Response) => {
    deps.log(`[app-availability] door=get ms=${elapsed(deps, started)} status=${res.status}`);
    return res;
  };
  const fresh = await freshAdminAccess(session.sanityId);
  if (!fresh.ok) return done(fresh.response);
  const key = deps.tokenKey();
  if (!key.ok) return done(unavailable());
  const all = fresh.access.role === "super-admin";
  const todayIso = deps.todayIso();
  const [panelRead, overviewRead] = await Promise.allSettled([deps.panel(), Promise.all([deps.roster(all), deps.roles(todayIso)])]);
  if (panelRead.status === "rejected" || overviewRead.status === "rejected") {
    console.error("[app-availability] read failed");
    return done(unavailable());
  }
  const panel = panelRead.value;
  if (!panel.ok) return done(jsonNoStore({ error: "unavailable", message: BLOCKED_COPY[panel.reason] }, 503));
  const [roster, roles] = overviewRead.value;
  const rosterIds = new Set(roster.map((m) => m._id));
  let outsiders: AvailabilityMemberRow[];
  try {
    outsiders = await deps.membersById(panelMemberIds(panel).filter((id) => !rosterIds.has(id)));
  } catch {
    console.error("[app-availability] by-id read failed");
    return done(unavailable());
  }
  const projection = projectAvailability({ panel, roster, outsiders, roles, key: key.key, todayIso, readAt: new Date(deps.now()).toISOString() });
  if (projection.dropped.outsiders || projection.dropped.oversize) {
    deps.log(`[app-availability] dropped outsiders=${projection.dropped.outsiders} oversize=${projection.dropped.oversize}`);
  }
  return done(jsonNoStore(projection.answer, 200));
}

// ── Token reversal (D3) ──────────────────────────────────────────────────────

type Reversal = { ok: true; role: AvailabilityRoleRead; idOf: (token: string) => string | null } | { ok: false; response: Response };

/** The role and the fresh roster (the caller's scope), then a reverser over the roster plus the seated ids. */
async function reverser(deps: AppAvailabilityDoorDeps, key: Uint8Array, roleId: string, all: boolean): Promise<Reversal> {
  let role: AvailabilityRoleRead;
  let roster: AvailabilityMemberRow[];
  try {
    [role, roster] = await Promise.all([deps.role(roleId), deps.roster(all)]);
  } catch {
    // A4: the door's own read failed before any write: not saved.
    console.error("[app-availability] reversal read failed");
    return { ok: false, response: unavailable() };
  }
  const tokens = memberTokens(key, AVAILABILITY_TOKEN_ROOT, [...roster.map((m) => m._id), ...(role.seated?.members ?? [])]);
  return { ok: true, role, idOf: (t) => tokens.idOf(t) };
}

/** `unjudgeable`'s sentence, or null for any other refusal. */
function unjudgeableAnswer(out: ClickOutcome): Response | null {
  if (out.body.error !== "unjudgeable") return null;
  const reason = out.body.reason as BlockedReason | undefined;
  const why = reason && reason in BLOCKED_COPY ? BLOCKED_COPY[reason] : BLOCKED_COPY.sources;
  return jsonNoStore({ ok: false, code: "unjudgeable", message: `No se pudo revisar: ${why}` }, 409);
}

// ── POST apply ───────────────────────────────────────────────────────────────

export async function applyAvailability(session: AppSession, request: Request, deps: AppAvailabilityDoorDeps = defaultAppAvailabilityDoorDeps()): Promise<Response> {
  const started = deps.now();
  const done = (res: Response) => {
    deps.log(`[app-availability] door=apply ms=${elapsed(deps, started)} status=${res.status}`);
    return res;
  };
  const fresh = await freshAdminAccess(session.sanityId);
  if (!fresh.ok) return done(fresh.response);
  const key = deps.tokenKey();
  if (!key.ok) return done(unavailable());
  const parsed = await body(request, APPLY_BODY);
  if ("response" in parsed) return done(parsed.response);
  const args = parsed.args;
  const rev = await reverser(deps, key.key, args.key.roleId, fresh.access.role === "super-admin");
  if (!rev.ok) return done(rev.response);
  const memberId = rev.idOf(args.key.person);
  if (!memberId) return done(changed());
  const replacements: Array<{ rowId: string; to: string | null }> = [];
  for (const r of args.replacements) {
    const to = r.to === null ? null : rev.idOf(r.to);
    if (r.to !== null && !to) return done(changed());
    replacements.push({ rowId: r.rowId, to });
  }
  let waive: string[] | undefined;
  if (args.waive !== undefined) {
    const opened = openWaive(key.key, args.waive);
    if (!opened || opened.roleId !== args.key.roleId || opened.rev !== args.rev || opened.person !== args.key.person) return done(changed());
    waive = opened.keys;
  }
  let out: ClickOutcome;
  try {
    out = await deps.apply({ roleId: args.key.roleId, rev: args.rev, memberId, replacements, ...(waive ? { waive } : {}), actor: session.sanityId });
  } catch (err) {
    console.error("[app-availability] apply threw", err instanceof Error ? err.name : "unknown");
    return done(unknown());
  }
  if (out.ok) return done(jsonNoStore({ ok: true, recorded: out.body.recorded === true }, 200));
  // A 5xx from the writer's own save may have landed: only a reread can tell (D8).
  if (out.status >= 500) return done(unknown());
  if (out.status === 409) return done(unjudgeableAnswer(out) ?? changed());
  // The phone echoed the read; a seat mismatch means the read is stale.
  if (out.status === 400 && out.body.error === "seats") return done(changed());
  const clashes = seatClashSentencesOf(out.body);
  if (clashes.length) return done(jsonNoStore({ ok: false, code: "clash", message: clashes.join(" ") }, out.status));
  return done(jsonNoStore({ ok: false, code: "refused", message: NOT_SAVED }, out.status));
}

// ── POST keep ────────────────────────────────────────────────────────────────

export async function keepAvailability(session: AppSession, request: Request, deps: AppAvailabilityDoorDeps = defaultAppAvailabilityDoorDeps()): Promise<Response> {
  const started = deps.now();
  const done = (res: Response) => {
    deps.log(`[app-availability] door=keep ms=${elapsed(deps, started)} status=${res.status}`);
    return res;
  };
  const fresh = await freshAdminAccess(session.sanityId);
  if (!fresh.ok) return done(fresh.response);
  const key = deps.tokenKey();
  if (!key.ok) return done(unavailable());
  const parsed = await body(request, KEEP_BODY);
  if ("response" in parsed) return done(parsed.response);
  const args = parsed.args;
  const rev = await reverser(deps, key.key, args.key.roleId, fresh.access.role === "super-admin");
  if (!rev.ok) return done(rev.response);
  const memberId = rev.idOf(args.key.person);
  if (!memberId) return done(changed());
  // D7: the role must still be the one the phone saw — its day, its type, the person on it.
  const { seated, meta } = rev.role;
  if (!seated || !meta || String(seated.date ?? "").slice(0, 10) !== args.key.date || meta._type !== args.serviceKind || !seated.members.includes(memberId)) {
    return done(changed());
  }
  let out: ClickOutcome;
  try {
    out = await deps.keep({
      roleId: args.key.roleId,
      memberId,
      date: args.key.date,
      serviceKind: args.serviceKind,
      // The role's own state as read: a service published since the read is not a stale keep.
      published: meta.published !== false,
      kept: args.kept,
      actor: session.sanityId,
      ...(args.rev ? { rev: args.rev } : {}),
    });
  } catch (err) {
    console.error("[app-availability] keep threw", err instanceof Error ? err.name : "unknown");
    return done(unknown());
  }
  if (out.ok) return done(jsonNoStore({ ok: true }, 200));
  if (out.status >= 500) return done(unknown());
  if (out.status === 409) return done(unjudgeableAnswer(out) ?? changed());
  return done(jsonNoStore({ ok: false, code: "refused", message: NOT_SAVED }, out.status));
}

// ── POST sweep ───────────────────────────────────────────────────────────────

/** «Revisar ahora» (D8). `startedAt` is taken by the route right after its session guard. */
export async function sweepAvailability(session: AppSession, startedAt: number, deps: AppAvailabilityDoorDeps = defaultAppAvailabilityDoorDeps()): Promise<Response> {
  const done = (res: Response) => {
    deps.log(`[app-availability] door=sweep ms=${elapsed(deps, startedAt)} status=${res.status}`);
    return res;
  };
  const fresh = await freshAdminAccess(session.sanityId);
  if (!fresh.ok) return done(fresh.response);
  const mode = deps.acts() ? "act" : "dry";
  let report: SweepReport;
  try {
    report = await deps.sweep({ trigger: "manual", deadlineMs: startedAt + SWEEP_WINDOW_MS, mode });
  } catch (err) {
    console.error("[app-availability] sweep threw", err instanceof Error ? err.name : "unknown");
    return done(jsonNoStore({ ok: false, mode, message: SWEEP_COPY.failed }, 500));
  }
  if (!report.ok) {
    return done(jsonNoStore({ ok: false, mode: report.mode, message: report.reason ? SWEEP_COPY.blocked(report.reason) : SWEEP_COPY.failed }, 503));
  }
  return done(jsonNoStore({ ok: true, mode: report.mode, message: report.mode === "dry" ? SWEEP_COPY.dry : SWEEP_COPY.done }, 200));
}

