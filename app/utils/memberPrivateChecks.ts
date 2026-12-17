import "server-only";

// The two proving modes of the member private data migration (plan 2026-12-16-member-private-data §7):
// `writecheck` and `selfcheck`, run by `POST /api/cron/member-private-migration` after the copy.
//
// WHY THE REAL READ PATHS, NOT A SECOND COPY OF THEIR GROQ: a check that re-typed each reader's query
// would prove the copy of the query, not the code that serves the team. So every check below calls
// the function the app itself calls (or runs the exported query constant on the same client its real
// consumer uses, where the consumer is a request handler that needs a session). Those modules import
// the Sanity clients themselves, so this module does too: in production that is the right client, and
// the tests mock the client modules with the shared fake Content Lake (real GROQ through groq-js).
//
// WHY COUNTS AND BOOLEANS ONLY: the workflow's logs are public (§7). Each check reports how many members
// of the group pass, fail or are not applicable; no answer carries an id, a name, an email, a URL or a
// stored value, and a thrown error is counted, never echoed.
//
// WHY `writecheck` WRITES: it proves, against the real Content Lake, that a write pinned to the data
// revision lands on the profile and leaves the public stub alone, before more than one member is sealed
// (I3). It writes only values the member already holds, except the synthetic member's changed-name
// round trip and test photo, both undone in the same call. Without `apply` it reads and counts only.
//
// WHERE THE COMPARISONS COME FROM: the stored documents themselves, read raw by
// `memberPrivateMigration.ts` (`loadState`, `loadMemberDocs`), the one library allowed to read member
// fields raw. The source of truth is the profile once moved, else the member document (I2), which is
// what `selfcheck`'s `baseline` form compares against before the move.

import { NextRequest } from "next/server";

import { getMemberByEmail } from "@/auth";
import { GET as memberPhotoGET } from "@/app/api/member-photo/[key]/route";
import { MEMBER_PROFILE_QUERY } from "@/app/(client)/me/queries";
import { normalizeMinistries, type MinistryId } from "@/app/ministries";
import { loadKidsRoster } from "@/app/mcp/reads/kidsRoster";
import { presentMemberAvailability } from "@/app/mcp/reads/memberAvailabilityPresenter";
import { loadWorshipMemberDirectory, type WorshipMemberRow } from "@/app/mcp/reads/memberDirectory";
import { loadPeople, loadPerson } from "@/app/mcp/reads/memberRoster";
import { operationalClient } from "@/sanity/lib/operationalClient";
import { serverClient } from "@/sanity/lib/serverClient";
import { ASSIGNMENT_MEMBERS_QUERY } from "./assignmentEmail";
import { readJovenesPeople } from "./jovenesPeople";
import { KIDS_MEMBER_AVAILABILITY_QUERY } from "./kidsCommit";
import { accessFromDoc, fetchMemberAccessFresh, getMemberAccess } from "./memberAccess";
import { readOwnAvailability } from "./memberAvailabilityCommit";
import { emailOwners, readStored } from "./memberCommit";
import { memberView } from "./memberEdits";
import { PHOTO_ROUTE_PATH, memberPhotoUrl, resolveMemberPhotos, sha256Hex, signedPhotoUrl } from "./memberPhotoUrl";
import { MEMBER_PHOTO, memberPrivateId } from "./memberPrivateGroq";
import {
  SHARPCHECK_PNG_BASE64,
  budget,
  byId,
  isMoved,
  loadMemberDocs,
  loadState,
  parseSnapshot,
  refuse,
  resolveGroup,
  sameValue,
  type AnswerValue,
  type Doc,
  type MemberChecks,
  type MigrationAnswer,
  type MigrationBody,
  type MigrationDeps,
  type MigrationState,
} from "./memberPrivateMigration";
import { commitMemberGuarded, commitMemberPhoto, commitMemberUnguarded, removeMemberPhoto } from "./memberPrivateWrite";
import { commitPublishReadyOps } from "./publishReadyCommit";
import { memberAssertionOp } from "./publishReadyTransaction";
import type { CanonicalMember } from "./serviceReadModel";
import { SETLIST_PUSH_WORSHIP_QUERY } from "./notifyTargets";
import { MEMBERS_QUERY as OUTBOX_RECIPIENTS_QUERY, SETLIST_LISTENERS_QUERY } from "./outboxSweep";
import { canonicalMembersByIdsQuery, fairnessMembersByIdsQuery, worshipRosterQuery } from "./serviceReadQueries";
import { readAdminRoles, readMembers } from "./v3MonthPlanReads";

// ── Tallies ──────────────────────────────────────────────────────────────────

/** A check's verdict for one member: pass, fail, or not applicable (`null`). */
type Verdict = boolean | null;

/** Per check, how many members passed, failed or were not applicable. Counts only. */
class Tally {
  readonly pass: Record<string, number> = {};
  readonly fail: Record<string, number> = {};
  readonly skip: Record<string, number> = {};
  private readonly failing = new Set<string>();

  constructor(checks: readonly string[]) {
    for (const c of checks) {
      this.pass[c] = 0;
      this.fail[c] = 0;
      this.skip[c] = 0;
    }
  }

  add(check: string, memberId: string, v: Verdict): void {
    if (v === null) this.skip[check]++;
    else if (v) this.pass[check]++;
    else {
      this.fail[check]++;
      this.failing.add(memberId);
    }
  }

  /** Run one check for one member; a throw (a failed read, a refused write) counts as a fail. */
  async run(check: string, memberId: string, fn: () => Promise<Verdict> | Verdict): Promise<Verdict> {
    let v: Verdict;
    try {
      v = await fn();
    } catch {
      v = false;
    }
    this.add(check, memberId, v);
    return v;
  }

  get failTotal(): number {
    return Object.values(this.fail).reduce((a, b) => a + b, 0);
  }

  get membersFailing(): number {
    return this.failing.size;
  }

  toBody(): Record<string, AnswerValue> {
    return { pass: { ...this.pass }, fail: { ...this.fail }, skip: { ...this.skip }, failTotal: this.failTotal, membersFailing: this.membersFailing };
  }
}

// ── Expectations from the stored documents ───────────────────────────────────

/** Absent and null are the same to a reader: GROQ projects a missing field as null. */
const same = (a: unknown, b: unknown) => sameValue(a ?? null, b ?? null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

/** The two system accounts the setlist listeners leave out (`outboxSweep.ts`'s `SYSTEM_MEMBER_IDS_GROQ`). */
const isSystemMember = (id: string) => id.startsWith("service-account-") || id === "member-dev-verify";

interface Subject {
  id: string;
  moved: boolean;
  /** Where the member's data lives (I2): the profile once moved, else the member document. */
  source: Record<string, unknown>;
  /** The data revision (I3): the profile's `_rev` once moved, else the member's. */
  dataRev: string;
  ministries: MinistryId[];
}

function subjectOf(s: MigrationState, id: string): Subject {
  const moved = isMoved(s, id);
  const doc = (moved ? s.profiles.get(id) : s.members.get(id)) as Doc;
  return { id, moved, source: doc, dataRev: doc._rev, ministries: normalizeMinistries(doc.ministries) };
}

const isWorship = (m: Subject) => m.ministries.includes("worship");

/** The access snapshot the code must derive from the stored fields (role, disabled, ministries, groups). */
const expectedAccess = (m: Subject) =>
  accessFromDoc({
    _id: m.id,
    disabled: m.source.disabled as boolean | undefined,
    role: str(m.source.role),
    ministries: m.source.ministries,
    managesMinistries: m.source.managesMinistries,
    ministryRoles: m.source.ministryRoles,
  });

/**
 * A photo URL with its expiry and signature taken off: two signings a moment apart may fall on either
 * side of a 7-day bucket boundary, and the check is about WHICH photo the reader points at.
 */
function photoIdentity(url: unknown): string | null {
  if (typeof url !== "string" || !url) return null;
  return url.includes(PHOTO_ROUTE_PATH) ? url.replace(/[?&]e=[^&]*/, "").replace(/[?&]s=[^&]*/, "") : url;
}

/** The photo URL the readers must produce for this member (`memberPhotoUrl`'s order, from the stored fields). */
async function expectedPhotoUrl(m: Subject, deps: MigrationDeps): Promise<string | null> {
  if (m.moved) {
    const p = m.source.photo as { key?: unknown; sha256?: unknown } | undefined;
    if (typeof p?.key === "string" && typeof p?.sha256 === "string") {
      const signed = signedPhotoUrl(p.key, p.sha256, deps.env);
      if (signed) return signed;
    }
  } else {
    const ref = (m.source.profilePhoto as { asset?: { _ref?: unknown } } | undefined)?.asset?._ref;
    if (typeof ref === "string" && ref) {
      const url = await deps.read.fetch(`*[_type == "sanity.imageAsset" && _id == $ref][0].url`, { ref });
      if (typeof url === "string" && url) return url;
    }
  }
  return nonEmpty(m.source.googlePhotoUrl) ? m.source.googlePhotoUrl : null;
}

/** The stored data of a profile, for "the write changed no value": every field but the system ones. */
function dataOf(doc: Doc | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc ?? {})) if (!k.startsWith("_")) out[k] = v;
  return out;
}

// ── Shared reads ─────────────────────────────────────────────────────────────

/** A whole-roster read, run once per call. A failed read fails its check for every member, never "absent". */
type Settled<T> = { ok: true; value: T } | { ok: false };

async function settle<T>(run: () => Promise<T>): Promise<Settled<T>> {
  try {
    return { ok: true, value: await run() };
  } catch {
    return { ok: false };
  }
}

const rowsById = <T extends { _id?: unknown }>(rows: unknown): Map<string, T> => {
  const out = new Map<string, T>();
  for (const r of Array.isArray(rows) ? (rows as T[]) : []) if (r && typeof r._id === "string") out.set(r._id, r);
  return out;
};

/** The raw photo of one member, for `memberPhotoUrl` (the photo URL is only ever made in code). */
const MEMBER_PHOTO_ROW_QUERY = `*[_type == "teamMembers" && _id == $id][0]{ ${MEMBER_PHOTO} }`;

// ── selfcheck ────────────────────────────────────────────────────────────────

export const SELFCHECKS = [
  "signIn",
  "emailUnique",
  "meProfile",
  "meAvailability",
  "plannerAvailability",
  "fairnessRoster",
  "solverRoster",
  "mcpAvailability",
  "kidsRoster",
  "jovenesRoster",
  "peopleList",
  "adminList",
  "schedule",
  "notifyAudience",
  "outboxRecipients",
  "access",
  "worshipAudience",
  "setlistListeners",
] as const;

type SeatPerson = { _id?: unknown; member_name?: unknown; alias?: unknown } | null | undefined;

/** Every seated person of an admin roles row (all five seats). */
function seatPeople(role: Record<string, unknown>): SeatPerson[] {
  const out: SeatPerson[] = [];
  for (const k of ["leads", "bgvs", "chorus"]) out.push(...(arr(role[k]) as SeatPerson[]));
  for (const k of ["instruments", "foh"]) for (const s of arr(role[k]) as { person?: SeatPerson }[]) out.push(s?.person);
  return out;
}

/** Months the MCP presenter is asked about: every month the member marked, and the current one. */
function monthsOf(m: Subject, now: Date): string[] {
  const months = new Set<string>([now.toISOString().slice(0, 7)]);
  for (const d of arr(m.source.unavailableDates)) if (typeof d === "string" && /^\d{4}-\d{2}/.test(d)) months.add(d.slice(0, 7));
  return [...months].sort();
}

async function runSelfcheck(body: MigrationBody, deps: MigrationDeps): Promise<MigrationAnswer> {
  const s = await loadState(deps.read);
  const group = resolveGroup(body.pick!, s, deps.env);
  if (!group.ok) return refuse("selfcheck", group.refused);
  const notMoved = group.ids.filter((id) => !isMoved(s, id)).length;
  // `baseline` (synthetic only, checked by the body parser) runs before the move: no refusal.
  if (notMoved && !body.baseline) return refuse("selfcheck", "group_not_moved", { groupSize: group.ids.length, notMoved });

  // Pages over the group in `_id` order; with `everyone` and every member moved, that is the moved set,
  // which does not change while the workflow loops (§7).
  const ordered = [...group.ids].sort(byId);
  const page = ordered.slice(body.offset, body.offset + body.limit);
  const moreAfter = Math.max(0, ordered.length - body.offset - page.length);
  const tally = new Tally(SELFCHECKS);
  const subjects = page.map((id) => subjectOf(s, id));
  const pageIds = page.slice();

  if (subjects.length) {
    const [people, adminMembers, adminRoles, kids, jovenes, directory, solver, worship, fairness, outbox, assignment] = await Promise.all([
      settle(() => loadPeople()),
      settle(() => readMembers({ allMembers: true })),
      settle(() => readAdminRoles()),
      settle(() => loadKidsRoster()),
      settle(() => readJovenesPeople()),
      settle(async () => {
        const d = await loadWorshipMemberDirectory();
        if (!d.ok) throw new Error("directory");
        return d.members;
      }),
      settle(async () => {
        const q = worshipRosterQuery();
        return operationalClient.fetch<unknown>(q.query, q.params);
      }),
      settle(() => operationalClient.fetch<unknown>(SETLIST_PUSH_WORSHIP_QUERY)),
      settle(async () => {
        const q = fairnessMembersByIdsQuery(pageIds);
        return operationalClient.fetch<unknown>(q.query, q.params);
      }),
      settle(() => operationalClient.fetch<unknown>(OUTBOX_RECIPIENTS_QUERY, { ids: pageIds })),
      settle(() => serverClient.fetch<unknown>(ASSIGNMENT_MEMBERS_QUERY, { ids: pageIds })),
    ]);
    // The listeners read needs a published service to hang on: the first published one the schedule
    // read returned (its own projection says `published`), with `everyone` so FOH does not matter.
    const role = adminRoles.ok ? (adminRoles.value.find((r) => r.published !== false) ?? null) : undefined;
    const listeners = role
      ? await settle(() => operationalClient.fetch<unknown>(SETLIST_LISTENERS_QUERY, { everyone: true, roleType: role._type, roleId: role._id }))
      : null;

    const peopleById = new Map(people.ok ? people.value.map((p) => [p.id, p]) : []);
    const adminById = rowsById<Record<string, unknown>>(adminMembers.ok ? adminMembers.value : []);
    const kidsById = rowsById<Record<string, unknown>>(kids.ok ? kids.value.volunteers : []);
    const jovenesById = new Map(jovenes.ok ? jovenes.value.map((p) => [p.id, p]) : []);
    const directoryById = rowsById<WorshipMemberRow>(directory.ok ? directory.value : []);
    const solverById = rowsById<Record<string, unknown>>(solver.ok ? solver.value : []);
    const worshipById = rowsById<Record<string, unknown>>(worship.ok ? worship.value : []);
    const fairnessById = rowsById<Record<string, unknown>>(fairness.ok ? fairness.value : []);
    const outboxById = rowsById<Record<string, unknown>>(outbox.ok ? outbox.value : []);
    const assignmentById = rowsById<Record<string, unknown>>(assignment.ok ? assignment.value : []);
    const listenersById = rowsById<Record<string, unknown>>(listeners && listeners.ok ? listeners.value : []);
    const now = deps.now();

    for (const m of subjects) {
      const src = m.source;
      const email = str(src.email);
      const photo = await expectedPhotoUrl(m, deps).catch(() => undefined);

      await tally.run("signIn", m.id, async () => {
        if (!nonEmpty(email)) return null;
        const found = await getMemberByEmail(email);
        return !!found && found._id === m.id && Boolean(found.passwordHash) === nonEmpty(src.passwordHash);
      });
      await tally.run("emailUnique", m.id, async () => {
        if (!nonEmpty(email)) return null;
        const owners = await emailOwners([...new Set([email.toLowerCase(), email.trim().toLowerCase()])], null);
        return owners.some((o) => o._id === m.id);
      });
      await tally.run("meProfile", m.id, async () => {
        const row = resolveMemberPhotos(await serverClient.fetch<Record<string, unknown> | null>(MEMBER_PROFILE_QUERY, { id: m.id }));
        if (!row || row._id !== m.id) return false;
        return (
          ["member_name", "alias", "email", "role", "notifPrefs"].every((f) => same(row[f], src[f])) &&
          row.hasPassword === nonEmpty(src.passwordHash) &&
          photo !== undefined &&
          photoIdentity(row.photoUrl) === photoIdentity(photo)
        );
      });
      await tally.run("meAvailability", m.id, async () => {
        const own = await readOwnAvailability(m.id);
        return !!own && own._rev === m.dataRev && same(own.unavailableDates, arr(src.unavailableDates)) && same(own.unavailabilityNotes, arr(src.unavailabilityNotes));
      });

      const admin = adminById.get(m.id);
      await tally.run("plannerAvailability", m.id, () =>
        adminMembers.ok && !!admin && same(admin.unavailableDates, src.unavailableDates) && same(admin.unavailabilityNotes, src.unavailabilityNotes),
      );
      await tally.run("adminList", m.id, () =>
        adminMembers.ok &&
        !!admin &&
        ["member_name", "alias", "email", "role", "disabled", "ministries"].every((f) => same(admin[f], src[f])) &&
        photo !== undefined &&
        photoIdentity(admin.photoUrl) === photoIdentity(photo),
      );
      const fair = fairnessById.get(m.id);
      await tally.run("fairnessRoster", m.id, () =>
        fairness.ok && !!fair && ["member_name", "alias", "ministries", "memberType", "unavailableDates"].every((f) => same(fair[f], src[f])),
      );
      // Both ways: present exactly when the code's worship rule says so, with the same days.
      const sol = solverById.get(m.id);
      await tally.run("solverRoster", m.id, () =>
        solver.ok && (isWorship(m) ? !!sol && same(sol.unavailableDates, src.unavailableDates) && same(sol.member_name, src.member_name) : !sol),
      );
      const dir = directoryById.get(m.id);
      await tally.run("mcpAvailability", m.id, () => {
        if (!directory.ok) return false;
        if (!isWorship(m)) return !dir;
        if (!dir) return false;
        const fromSource: WorshipMemberRow = {
          _id: m.id,
          member_name: str(src.member_name),
          alias: str(src.alias),
          memberType: Array.isArray(src.memberType) ? (src.memberType as string[]) : null,
          disabled: typeof src.disabled === "boolean" ? src.disabled : null,
          unavailableDates: Array.isArray(src.unavailableDates) ? (src.unavailableDates as string[]) : null,
          unavailabilityNotes: Array.isArray(src.unavailabilityNotes) ? (src.unavailabilityNotes as { date: string; note: string }[]) : null,
        };
        return monthsOf(m, now).every((month) => sameValue(presentMemberAvailability(dir, month), presentMemberAvailability(fromSource, month)));
      });
      const kid = kidsById.get(m.id);
      await tally.run("kidsRoster", m.id, () => {
        if (!kids.ok) return false;
        if (!m.ministries.includes("kids")) return !kid;
        return (
          !!kid &&
          kid._rev === m.dataRev &&
          same(kid.member_name, src.member_name) &&
          same(kid.alias, src.alias) &&
          same(kid.unavailableDates, arr(src.unavailableDates)) &&
          same(kid.unavailabilityNotes, arr(src.unavailabilityNotes))
        );
      });
      const jov = jovenesById.get(m.id);
      await tally.run("jovenesRoster", m.id, () => {
        if (!jovenes.ok) return false;
        // `coalesce(alias, member_name)`: an empty alias is still an alias in GROQ.
        const name = str(src.alias) ?? str(src.member_name);
        const belongs = m.ministries.includes("jovenes") && src.disabled !== true && nonEmpty(name);
        return belongs ? !!jov && jov.name === name : !jov;
      });
      const person = peopleById.get(m.id);
      await tally.run("peopleList", m.id, () => people.ok && !!person && sameValue(person.view, memberView(src)));
      await tally.run("schedule", m.id, () => {
        if (!adminRoles.ok) return false;
        const seats = adminRoles.value.flatMap((r) => seatPeople(r as unknown as Record<string, unknown>)).filter((p) => p?._id === m.id);
        if (!seats.length) return null;
        return seats.every((p) => same(p!.member_name, src.member_name) && same(p!.alias, src.alias));
      });
      const asg = assignmentById.get(m.id);
      await tally.run("notifyAudience", m.id, () => assignment.ok && !!asg && same(asg.email, src.email) && same(asg.notifPrefs, src.notifPrefs));
      const rec = outboxById.get(m.id);
      await tally.run("outboxRecipients", m.id, () => outbox.ok && !!rec && same(rec.email, src.email) && same(rec.notifPrefs, src.notifPrefs));
      await tally.run("access", m.id, async () => {
        const want = expectedAccess(m);
        const [cached, fresh] = await Promise.all([getMemberAccess(m.id), fetchMemberAccessFresh(m.id)]);
        return sameValue(cached, want) && sameValue(fresh, want);
      });
      const wor = worshipById.get(m.id);
      await tally.run("worshipAudience", m.id, () => {
        if (!worship.ok) return false;
        return isWorship(m) ? !!wor && same(wor.setlist, (src.notifPrefs as { setlist?: unknown } | undefined)?.setlist) : !wor;
      });
      await tally.run("setlistListeners", m.id, () => {
        // No published service to hang the read on: nothing to prove either way.
        if (role === null) return null;
        if (!listeners || !listeners.ok) return false;
        const belongs = isWorship(m) && src.disabled !== true && !isSystemMember(m.id);
        return belongs === listenersById.has(m.id);
      });
    }
  }

  return {
    status: 200,
    body: {
      ok: tally.failTotal === 0,
      mode: "selfcheck",
      baseline: body.baseline,
      groupSize: group.ids.length,
      batch3KindsMissing: group.kindsMissing,
      notMoved,
      offset: body.offset,
      // What the workflow's paging loop reads: the page size it got, how many come after, and whether it was the last.
      pageMembers: page.length,
      moreAfter,
      last: moreAfter === 0,
      ...tally.toBody(),
    },
  };
}

// ── writecheck ───────────────────────────────────────────────────────────────

export const WRITECHECKS = [
  "access",
  "meAvailabilityRev",
  "kidsAvailabilityRev",
  "readinessRev",
  "adminEditorRev",
  "mcpMemberRev",
  "availabilityWrite",
  "lastSeenWrite",
  "nameWrite",
  "nameRoundTrip",
  "staleRevConflict",
  "staleRevRetry",
  "photoSigned",
  "photoTampered",
  "testPhoto",
] as const;

/** The probe writes a member gets with `apply` (the synthetic member's two extra and its test photo apart). */
const WRITES_PER_MEMBER = 5;

/** A write landed when the profile's values did not change and the public stub was not touched. */
function untouched(before: { stub: Doc | null; profile: Doc | null }, after: { stub: Doc | null; profile: Doc | null }): boolean {
  return !!after.stub && !!after.profile && after.stub._rev === before.stub?._rev && sameValue(dataOf(after.profile), dataOf(before.profile));
}

/** A signature that still has the right shape but is not the one the server made. */
function tamper(url: string): string {
  return url.replace(/([?&]s=[A-Za-z0-9_-]*)([A-Za-z0-9_-])$/, (_m, head: string, last: string) => `${head}${last === "A" ? "B" : "A"}`);
}

/** The photo route's own handler, in process: no base URL, no network, the real signature and read. */
async function fetchPhoto(url: string): Promise<{ status: number; type: string | null; sha: string | null }> {
  const parsed = new URL(url);
  const key = decodeURIComponent(parsed.pathname.slice(PHOTO_ROUTE_PATH.length + 1));
  const res = await memberPhotoGET(new NextRequest(url), { params: Promise.resolve({ key }) });
  const bytes = res.status === 200 ? new Uint8Array(await res.arrayBuffer()) : null;
  return { status: res.status, type: res.headers.get("content-type"), sha: bytes ? sha256Hex(bytes) : null };
}

async function runWritecheck(body: MigrationBody, deps: MigrationDeps): Promise<MigrationAnswer> {
  const s = await loadState(deps.read);
  const group = resolveGroup(body.pick!, s, deps.env);
  if (!group.ok) return refuse("writecheck", group.refused);
  const notMoved = group.ids.filter((id) => !isMoved(s, id)).length;
  if (notMoved) return refuse("writecheck", "group_not_moved", { groupSize: group.ids.length, notMoved });

  const tally = new Tally(WRITECHECKS);
  const over = budget(deps);
  const synthetic = body.pick === "synthetic";
  let checked = 0;
  let writes = 0;
  let wouldWrite = 0;
  let photoSet = 0;
  let photoRemoved = 0;
  let timeBudgetHit = false;

  // Pages over the group in `_id` order: eight members with their probes and writes outlast one call's
  // time budget (seen on production with batch3: 7 of 8 checked). writecheck moves nobody, so the group
  // and its order stay the same while the workflow loops. The next page starts after the members this
  // call actually checked (`nextOffset`), so a call cut short by the budget skips nobody.
  const ordered = [...group.ids].sort(byId);
  // An offset at or past the end would check nobody and still answer ok with `last: true`, which reads
  // as a green check that never ran (a typo, or an offset on the one-member synthetic group).
  if (body.offset > 0 && body.offset >= ordered.length) {
    return refuse("writecheck", "offset_past_end", { groupSize: ordered.length, offset: body.offset });
  }
  const page = ordered.slice(body.offset, body.offset + body.limit);

  for (const id of page) {
    if (over()) {
      timeBudgetHit = true;
      break;
    }
    checked++;
    const start = await loadMemberDocs(deps.read, id);
    if (!start.stub || !start.profile) {
      for (const c of WRITECHECKS) tally.add(c, id, false);
      continue;
    }
    const stubRev = start.stub._rev;
    const hadPhoto = Boolean(start.profile.photo);
    // §7 step 2: the photo-less bot gets a generated test photo through the moved-member photo writer
    // before the probes, so the signed URL is checked and the pipeline runs on a bot first.
    const wantsTestPhoto = synthetic && !hadPhoto;
    let testPhotoSet = false;

    try {
      if (wantsTestPhoto && body.apply) {
        const prepared = await deps.preparePhoto(Buffer.from(SHARPCHECK_PNG_BASE64, "base64"));
        const res = await commitMemberPhoto(id, prepared, { now: deps.now().toISOString() });
        testPhotoSet = res.ok;
        if (res.ok) photoSet++;
      }

      let cur = await loadMemberDocs(deps.read, id);
      const m: Subject = { id, moved: true, source: cur.profile!, dataRev: cur.profile!._rev, ministries: normalizeMinistries(cur.profile!.ministries) };

      await tally.run("access", id, async () => {
        const want = expectedAccess(m);
        const [cached, fresh] = await Promise.all([getMemberAccess(id), fetchMemberAccessFresh(id)]);
        return sameValue(cached, want) && sameValue(fresh, want);
      });
      // Every reader whose revision later guards a write projects the DATA revision (I3).
      await tally.run("meAvailabilityRev", id, async () => (await readOwnAvailability(id))?._rev === m.dataRev);
      await tally.run("kidsAvailabilityRev", id, async () => (await serverClient.fetch<{ _rev?: string } | null>(KIDS_MEMBER_AVAILABILITY_QUERY, { id }))?._rev === m.dataRev);
      await tally.run("readinessRev", id, async () => {
        const q = canonicalMembersByIdsQuery([id]);
        const rows = await operationalClient.fetch<{ _id?: string; _rev?: string }[]>(q.query, q.params);
        return Array.isArray(rows) && rows.length === 1 && rows[0]._rev === m.dataRev;
      });
      await tally.run("adminEditorRev", id, async () => (await readStored(id))?._rev === m.dataRev);
      await tally.run("mcpMemberRev", id, async () => (await loadPerson(id))?.rev === m.dataRev);

      if (!body.apply) {
        wouldWrite += WRITES_PER_MEMBER + (synthetic ? 2 : 0) + (wantsTestPhoto ? 2 : 0);
        for (const c of ["availabilityWrite", "lastSeenWrite", "nameWrite", "nameRoundTrip", "staleRevConflict", "staleRevRetry"]) tally.add(c, id, null);
      } else {
        // 1. Readiness's member op, built and committed by publish's own code: the observed days written back
        //    on the document its read named, under the revision that read projected. It must land on the
        //    profile (never the stub) and change nothing.
        await tally.run("availabilityWrite", id, async () => {
          const before = await loadMemberDocs(deps.read, id);
          const q = canonicalMembersByIdsQuery([id]);
          const [row] = await operationalClient.fetch<CanonicalMember[]>(q.query, q.params);
          if (!row) return false;
          const op = memberAssertionOp({ id: row._id, docId: row._dataId, rev: row._rev, unavailableDates: Array.isArray(row.unavailableDates) ? row.unavailableDates : null });
          if (op.id !== memberPrivateId(id)) return false;
          await commitPublishReadyOps([op]);
          writes++;
          return untouched(before, await loadMemberDocs(deps.read, id));
        });
        // 2. The ping's write, with the value already stored (it takes its revision from its own read).
        await tally.run("lastSeenWrite", id, async () => {
          const before = await loadMemberDocs(deps.read, id);
          const seen = before.profile?.lastSeen;
          if (typeof seen !== "string") return null;
          const res = await commitMemberUnguarded(id, () => ({ set: { lastSeen: seen } }));
          if (res.ok && res.doc) writes++;
          return res.ok && !!res.doc && untouched(before, await loadMemberDocs(deps.read, id));
        });
        // 3. The admin editor's helper call (`commitPlan`: `commitMemberGuarded` under the read's `_rev`),
        //    forced with the stored name, since the editor itself skips an unchanged field.
        await tally.run("nameWrite", id, async () => {
          const before = await loadMemberDocs(deps.read, id);
          // The name and the revision come from ONE read: a name from an earlier read written under a
          // later revision would put back a rename an admin made in between (these are real members).
          const stored = await readStored(id);
          const name = stored?.member_name;
          if (!stored || typeof name !== "string") return false;
          const res = await commitMemberGuarded(id, stored._rev, { set: { member_name: name } });
          if (res.ok) writes++;
          return res.ok && untouched(before, await loadMemberDocs(deps.read, id));
        });
        // 4. The synthetic member only: a changed name and back, each moving the profile's revision, so the
        //    check does not rely on Sanity giving a new `_rev` for a patch that sets identical values.
        await tally.run("nameRoundTrip", id, async () => {
          if (!synthetic) return null;
          const before = await loadMemberDocs(deps.read, id);
          const original = before.profile?.member_name;
          if (typeof original !== "string") return false;
          const snapshotName = parseSnapshot(s.backups.get(id))?.member_name ?? original;
          let ok = true;
          try {
            const first = await readStored(id);
            const changed = await commitMemberGuarded(id, first!._rev, { set: { member_name: `${original} (writecheck)` } });
            if (changed.ok) writes++;
            const mid = await loadMemberDocs(deps.read, id);
            ok = changed.ok && mid.profile!._rev !== before.profile!._rev && mid.profile!.member_name !== original && mid.stub?._rev === before.stub?._rev;
            const second = await readStored(id);
            const back = await commitMemberGuarded(id, second!._rev, { set: { member_name: original } });
            if (back.ok) writes++;
            const end = await loadMemberDocs(deps.read, id);
            ok = ok && back.ok && end.profile!._rev !== mid.profile!._rev && end.profile!.member_name === snapshotName && end.stub?._rev === before.stub?._rev;
          } finally {
            // Never leave the bot renamed, whatever failed above.
            const end = await loadMemberDocs(deps.read, id);
            if (end.profile && end.profile.member_name !== original) {
              ok = false;
              await commitMemberUnguarded(id, () => ({ set: { member_name: original } }));
            }
          }
          return ok;
        });
        // 5. A revision that is not the data revision (the stub's, as it stands) is refused; the revision the conflict
        //    answer carries lets the retry land, as a caller's conflict path re-reads and retries.
        let retryRev: string | null = null;
        let retryName: string | null = null;
        const conflictBefore = await loadMemberDocs(deps.read, id);
        await tally.run("staleRevConflict", id, async () => {
          const name = conflictBefore.profile?.member_name;
          if (typeof name !== "string") return false;
          const res = await commitMemberGuarded(id, conflictBefore.stub!._rev, { set: { member_name: name } });
          if (!res.ok && res.reason === "conflict" && res.loc) {
            retryRev = res.loc.dataRev;
            retryName = name;
          }
          return !res.ok && res.reason === "conflict" && untouched(conflictBefore, await loadMemberDocs(deps.read, id));
        });
        await tally.run("staleRevRetry", id, async () => {
          if (retryRev === null || retryName === null) return false;
          // Write back only the name stored under the revision the conflict answered: if the member changed
          // since that answer, this probe has nothing safe to write and does not apply.
          const fresh = await readStored(id);
          if (!fresh || fresh._rev !== retryRev || fresh.member_name !== retryName) return null;
          const res = await commitMemberGuarded(id, retryRev, { set: { member_name: retryName } });
          if (res.ok) writes++;
          return res.ok && untouched(conflictBefore, await loadMemberDocs(deps.read, id));
        });
      }

      // The photo, when the member has one: the signed URL `memberPhotoUrl` makes answers the stored JPEG,
      // and a tampered signature answers 404 (the photo route's handler, called in process).
      cur = await loadMemberDocs(deps.read, id);
      const photo = cur.profile?.photo as { sha256?: unknown } | undefined;
      let photoUrl: string | null = null;
      await tally.run("photoSigned", id, async () => {
        if (!photo) return null;
        const row = await serverClient.fetch<Record<string, unknown> | null>(MEMBER_PHOTO_ROW_QUERY, { id });
        photoUrl = memberPhotoUrl(row, deps.env);
        if (!photoUrl || !photoUrl.includes(PHOTO_ROUTE_PATH)) return false;
        const got = await fetchPhoto(photoUrl);
        return got.status === 200 && got.type === "image/jpeg" && got.sha === photo.sha256;
      });
      await tally.run("photoTampered", id, async () => {
        if (!photo) return null;
        if (!photoUrl) return false;
        return (await fetchPhoto(tamper(photoUrl))).status === 404;
      });
    } finally {
      // Removed in the same call (§7 step 2), whatever happened above, unless the bot had a photo before.
      if (testPhotoSet) {
        const res = await removeMemberPhoto(id).catch(() => ({ ok: false as const }));
        if (res.ok) photoRemoved++;
      }
    }

    await tally.run("testPhoto", id, async () => {
      if (!wantsTestPhoto) return null;
      if (!body.apply) return null;
      const end = await loadMemberDocs(deps.read, id);
      return testPhotoSet && !end.profile?.photo && !end.photo && end.stub?._rev === stubRev;
    });
  }

  return {
    status: 200,
    body: {
      ok: tally.failTotal === 0 && !timeBudgetHit,
      mode: "writecheck",
      apply: body.apply,
      groupSize: group.ids.length,
      batch3KindsMissing: group.kindsMissing,
      notMoved: 0,
      checked,
      writes: body.apply ? writes : 0,
      wouldWrite: body.apply ? 0 : wouldWrite,
      photoSet,
      photoRemoved,
      timeBudgetHit,
      offset: body.offset,
      nextOffset: body.offset + checked,
      moreAfter: Math.max(0, ordered.length - body.offset - checked),
      last: body.offset + checked >= ordered.length,
      ...tally.toBody(),
    },
  };
}

/** What the route passes as `deps.checks`. */
export const memberChecks: MemberChecks = { writecheck: runWritecheck, selfcheck: runSelfcheck };
