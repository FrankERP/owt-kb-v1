// The people writer, after authorization (admin parity phase 4, slice M:
// docs/superpowers/plans/2026-11-05-owt-mcp-admin-parity-f4m-members.md). `POST /api/admin/members`,
// `PATCH /api/admin/members/[id]`, `PATCH /api/admin/members/[id]/disable` and `PATCH /api/me` check
// their session and parse JSON, then call this module; the MCP people tools call it too, so every
// surface validates, refuses and writes a person through one code path (ADR-0043, D1).
//
// WHAT EVERY SURFACE GAINED (D5, D6, D12, D13), judged only when the value CHANGES (a present field is
// not a changed one: the /admin form and /me re-send name, alias and email on every save):
//
//   · D5  an email another `teamMembers` document has (drafts and disabled people included; only the
//         person's own `drafts.<id>` excluded) is refused — sign-in takes the FIRST match (`auth.ts`);
//   · D12 a name or alias equal to another member's name or alias is refused — a rule text naming two
//         people resolves to whichever comes first;
//   · D6  a name or alias change renames the solver rules that would stop naming the person, in ONE
//         transaction with the person (both revision-asserted), by a TARGETED set of the renamed person
//         paths only (`memberRuleRename.ts`) — the third targeted rules writer CLAUDE.md allows. A new
//         name equal to a rule text that names nobody is reported («empezaría a aplicarle»).
//
// A person read is now pinned: whenever the commit reads the person (to judge a role, a ministry, a
// name, an alias or an email), the write asserts that read's `_rev` (409 «Alguien más cambió…»).
//
// /me (`patchOwnProfile`) shares the same core, but never shows a member another person's name or a
// rule's text: its refusals are generic (D1, §7.4).
//
// THE CHAT (`checkMemberEdits`, `saveMemberEdits`, `planNewMembers`, `createMembers`,
// `setMemberDisabled` with `chat`) additionally applies §3.1 (`chatAccessRefusal`): it grants, never
// revokes, management. The routes never pass `chat`.
//
// Nobody is notified by a people write; service views and /me are revalidated.

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { memberFields, memberPrivateId, priv } from "@/app/utils/memberPrivateGroq";
import {
  addMemberCreate,
  addMemberDataDelete,
  addMemberPatch,
  commitMemberGuarded,
  commitMemberUnguarded,
  locateMember,
  locateMembers,
  memberDataDocIds,
  memberDocView,
  MemberDeletedError,
  type MemberOps,
} from "@/app/utils/memberPrivateWrite";
import { deleteMemberActivity } from "@/app/utils/memberActivityCommit";
import { countFairnessMonthsListing } from "@/app/utils/fairnessMonthWriteRequest";
import { addMemberLoginEventsDelete, memberLoginEventIds } from "@/app/utils/loginEventCommit";

import { serverClient, writeClient } from "@/sanity/lib/serverClient";
import { operationalClient } from "@/sanity/lib/operationalClient";
import { storedTypeOf } from "@/app/utils/typePin";
import {
  MEMBER_DELETE_ERROR,
  MEMBER_IN_OPEN_FAIRNESS_MONTH_MESSAGE,
  MEMBER_POOL_CLEANUP_FAILED_MESSAGE,
  isSanityReferentialIntegrityError,
  memberDeleteBlockers,
  memberHasReferencesMessage,
  solverPoolCleanupPatch,
} from "@/app/utils/memberDelete";
import {
  WORSHIP_ROLE_NEEDS_WORSHIP,
  droppedMinistryRolePaths,
  ministryRolesForStorage,
  normalizeMinistries,
  validateMinistryRolesWrite,
  validateMinistryWrite,
  worshipRoleWithoutWorship,
  type MinistryRole,
} from "@/app/ministries";
import { parseMemberInstruments } from "@/app/components/admin/seatModel";
import type { CommitOutcome } from "@/app/utils/commitOutcome";
import { MEMBER_TYPES } from "@/app/utils/memberTypes";
import { NOTIFY_PREF_FIELD, wantsNotification, type NotifyKind } from "@/app/utils/notifyPrefs";
import { revalidateServiceViews } from "@/app/utils/revalidate";
import { sanityConflictKind } from "@/app/utils/roleWriteRequest";
import { solverConfigDocId, solverConfigPickGroq } from "@/app/utils/solverConfigWriteRequest";
import { displayMemberName } from "@/app/utils/memberRuleNames";
import { accountDeletedBody, isAccountDeleted } from "@/app/utils/accountDeleted";
import {
  MEMBER_EMAIL_RE,
  STORED_MEMBER_PROJECTION,
  applyMemberEdits,
  chatAccessRefusal,
  chatAccessToggleRefusal,
  memberChangeLines,
  memberView,
  resultingDoc,
  type MemberEdit,
  type MemberView,
  type MemberWriteBody,
  type StoredMember,
} from "@/app/utils/memberEdits";
import {
  ambiguousRuleNote,
  nameTakenBy,
  namesChanged,
  namesOf,
  orphanRuleWarnings,
  planRuleRename,
  type RosterRow,
} from "@/app/utils/memberRuleRename";

const VALID_ROLES = ["super-admin", "admin", "content-editor", "member"];
const EMAIL_KINDS = Object.keys(NOTIFY_PREF_FIELD) as NotifyKind[];

export const MEMBER_ERROR = {
  notFound: "Miembro no encontrado.",
  changed: "Alguien más cambió a esta persona; recarga.",
  rulesChanged: "Alguien cambió las reglas mientras guardabas; recarga y vuelve a guardar.",
  // /me (D1, §7.4): never another person's name or a rule's text.
  meEmailTaken: "Ese correo ya está en uso.",
  meAliasTaken: "Ese alias ya lo usa otra persona.",
  meAliasUnavailable: "Ese alias no está disponible; elige otro.",
  meAliasRules: "No se pudo guardar tu alias; pídele a un administrador que lo cambie.",
  meChanged: "Alguien más cambió tu perfil; recarga.",
  meBadEmail: "Correo electrónico inválido.",
} as const;

type Refusal = { ok: false; status: number; body: Record<string, unknown> };

function refuse(status: number, error: string, extra: Record<string, unknown> = {}): Refusal {
  return { ok: false, status, body: { error, ...extra } };
}

function fields(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
}

const lowerTrim = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : "");

// ── Reads ────────────────────────────────────────────────────────────────────

/**
 * The person, by exact id (the raw perspective: a draft id is its own document). The read behind the
 * admin editor and the chat's member edits, whose `_rev` (the DATA revision) guards the save. Exported
 * for the migration's `writecheck` (plan 2026-12-16-member-private-data §7), which checks that revision
 * against the profile's and writes through the same `commitMemberGuarded` call the editor makes.
 */
export async function readStored(id: string): Promise<StoredMember | null> {
  const stored = await serverClient.fetch<StoredMember | null>(
    `*[_type == "teamMembers" && _id == $id][0]${STORED_MEMBER_PROJECTION}`,
    { id },
  );
  return stored && typeof stored._rev === "string" ? stored : null;
}

/** Every published person's names (D6, D12). Disabled people are people: a rule may name them. */
async function readRoster(): Promise<RosterRow[]> {
  const rows: unknown = await serverClient.fetch(
    `*[_type == "teamMembers" && !(_id in path("drafts.**"))]{ _id, ${memberFields(["member_name", "alias"])} }`,
    {},
  );
  if (!Array.isArray(rows)) throw new Error("member roster read failed");
  return rows as RosterRow[];
}

/**
 * The raw rules document (D6 patches its paths), or null when it does not exist. Whichever rule id exists,
 * the dotted one first (ADR-0095); its `_id` is where D6's patch goes.
 */
async function readRulesDoc(): Promise<(Record<string, unknown> & { _rev: string }) | null> {
  const doc: unknown = await serverClient.fetch(solverConfigPickGroq(), {});
  if (doc === null || doc === undefined) return null;
  if (typeof doc !== "object" || typeof (doc as { _rev?: unknown })._rev !== "string") throw new Error("rules read failed");
  return doc as Record<string, unknown> & { _rev: string };
}

/**
 * D5: who else has this email, case-insensitively, under the raw perspective sign-in reads (drafts and
 * disabled people included). Only the person's own Studio draft is excluded. Exported for the migration's
 * `selfcheck` (plan 2026-12-16-member-private-data §7): uniqueness must still see a moved member's email.
 */
export async function emailOwners(emails: readonly string[], selfId: string | null): Promise<Array<RosterRow & { email?: unknown }>> {
  const rows: unknown = await serverClient.fetch(
    `*[_type == "teamMembers" && lower(${priv("email")}) in $emails && !(_id in $self)]{ _id, ${memberFields(["member_name", "alias", "email"])} }`,
    { emails: [...emails], self: selfId ? [selfId, `drafts.${selfId}`] : [] },
  );
  if (!Array.isArray(rows)) throw new Error("email owner read failed");
  return rows as Array<RosterRow & { email?: unknown }>;
}

const nameOfRow = (row: RosterRow) => displayMemberName(namesOf(row)) || "otra persona";

// ── The members PATCH's own body validation (unchanged from the route) ───────

interface ValidPatch {
  patch: Record<string, unknown>;
  unsetPaths: string[];
  notifPatch: Record<string, unknown>;
  touchesRoleOrMinistries: boolean;
}

function validatePatchBody(body: Record<string, unknown>): { ok: true; value: ValidPatch } | Refusal {
  if (body.role !== undefined && !VALID_ROLES.includes(body.role as string)) return refuse(400, "Invalid role");

  const patch: Record<string, unknown> = {};
  // NFC, as the rules reader (`normalizeLabel`) reads names: an NFD name would otherwise never match its rule text.
  if (typeof body.member_name === "string" && body.member_name.trim()) patch.member_name = body.member_name.trim().normalize("NFC");
  if (typeof body.alias === "string") patch.alias = body.alias.trim().normalize("NFC");
  if (typeof body.email === "string" && body.email.trim()) patch.email = body.email.trim().toLowerCase();
  if (body.role) patch.role = body.role;
  // Keep only recognised member types (drops unknown values rather than storing them).
  if (Array.isArray(body.memberType)) {
    const valid: readonly string[] = MEMBER_TYPES;
    patch.memberType = body.memberType.filter((t) => valid.includes(t));
  }
  // Declared instruments: absent = untouched; `[]` IS stored («declares nothing»).
  if (body.instruments !== undefined) {
    const parsed = parseMemberInstruments(body.instruments);
    if (!parsed.ok) return refuse(400, parsed.error);
    patch.instruments = parsed.value;
  }
  // «Canta y toca a la vez» (ADR-0078): absent = untouched; only a boolean is stored.
  if (body.singsAndPlays !== undefined) {
    if (typeof body.singsAndPlays !== "boolean") return refuse(400, "singsAndPlays must be a boolean");
    patch.singsAndPlays = body.singsAndPlays;
  }
  // Ministry membership/management: absent = untouched (an unconditional write would hand a kids-only
  // volunteer the whole worship catalog). Above the «Nothing to update» check on purpose.
  for (const field of ["ministries", "managesMinistries"] as const) {
    if (body[field] === undefined) continue;
    const error = validateMinistryWrite(field, body[field]);
    if (error) return refuse(400, error);
    patch[field] = body[field];
  }
  // Levels in a leveled ministry (Jóvenes, ADR-0075), validated against THIS request's `ministries`:
  // set whole, or a `ministries` that leaves a leveled ministry out unsets its stale level.
  // What is sent is what is stored: each item's `leaderOf` included (ADR-0085), for a leader only.
  let unsetPaths: string[] = [];
  if (body.ministryRoles !== undefined) {
    const error = validateMinistryRolesWrite(body.ministryRoles, body.ministries);
    if (error) return refuse(400, error);
    patch.ministryRoles = ministryRolesForStorage(body.ministryRoles as MinistryRole[]);
  } else if (body.ministries !== undefined) {
    unsetPaths = droppedMinistryRolePaths(body.ministries as string[]);
  }
  // The five per-type email toggles, keyed off the same map every sender uses.
  const notifPatch: Record<string, unknown> = {};
  if (typeof body.notifEmail === "boolean") notifPatch["notifPrefs.email"] = body.notifEmail;
  for (const kind of EMAIL_KINDS) {
    const field = NOTIFY_PREF_FIELD[kind];
    if (typeof body[field] === "boolean") notifPatch[`notifPrefs.${field}`] = body[field];
  }
  return { ok: true, value: { patch, unsetPaths, notifPatch, touchesRoleOrMinistries: !!body.role || body.ministries !== undefined } };
}

/** Same membership, read through the storage contract (absent = worship), as SETS. */
function sameMinistries(a: unknown, b: unknown): boolean {
  const x = new Set(normalizeMinistries(a));
  const y = new Set(normalizeMinistries(b));
  return x.size === y.size && [...x].every((m) => y.has(m));
}

// ── Planning a person change ─────────────────────────────────────────────────

type Surface = "admin" | "me" | "chat";

interface PatchPlan {
  id: string;
  stored: StoredMember | null;
  valid: ValidPatch;
  before: MemberView | null;
  after: MemberView | null;
  /** D6's targeted rules patch, the rules document it targets (the `_id` the read returned) and the revision it asserts. */
  ruleSets: Record<string, unknown>;
  rulesId: string | null;
  rulesRev: string | null;
  ruleLines: string[];
  /** D12's orphaned-rule warnings and D6's ambiguous-text note. */
  notes: string[];
  /** Field before/after + rule lines + notes: what the chat shows and its token binds (D3). */
  lines: string[];
}

/**
 * Validates and judges one person change, reading what the judgment needs. `stored` may be passed in
 * (the chat applies its edits to the same read). Refusals carry the surface's own words.
 */
async function planPatch(id: string, body: Record<string, unknown>, surface: Surface, given?: StoredMember): Promise<{ ok: true; plan: PatchPlan } | Refusal> {
  const v = validatePatchBody(body);
  if (!v.ok) return v;
  const { patch } = v.value;
  const touchesIdentity = "member_name" in patch || "alias" in patch || "email" in patch;
  // A level always travels with `ministries` (`validateMinistryRolesWrite`), so a `ministryRoles` write
  // is judged against, and pinned to, the read (`touchesRoleOrMinistries`).
  const needsRead = surface !== "admin" || v.value.touchesRoleOrMinistries || touchesIdentity;

  const plan: PatchPlan = { id, stored: null, valid: v.value, before: null, after: null, ruleSets: {}, rulesId: null, rulesRev: null, ruleLines: [], notes: [], lines: [] };

  // /admin's «Nothing to update» answers before any read, as the route always did.
  if (surface === "admin" && Object.keys(v.value.patch).length === 0 && Object.keys(v.value.notifPatch).length === 0) {
    return refuse(400, "Nothing to update");
  }

  // The type-pinned read runs on EVERY patch (W9, ADR-0081): an id that is not a `teamMembers` answers
  // 404, so this writer never patches another type (a Jóvenes event included). Only a patch that is
  // judged against the stored person (`needsRead`) pins the write to this read's revision.
  const stored = given ?? (await readStored(id));
  if (!stored) return refuse(404, MEMBER_ERROR.notFound);
  // AD1 D4: a deleted account stays dead. Judged on this read, before any write, for every surface (the
  // admin form, the app door, the chat): a name, an email or a Tipo typed back in would revive it.
  if (isAccountDeleted(stored)) return { ok: false, status: 409, body: accountDeletedBody() };
  if (!needsRead) return { ok: true, plan };
  plan.stored = stored;

  // A worship management role needs worship, judged on the RESULTING state; refused only when the
  // request CHANGES role or ministries (the form always re-sends `role`).
  const changesRole = !!body.role && body.role !== stored.role;
  const changesMinistries = body.ministries !== undefined && !sameMinistries(body.ministries, stored.ministries);
  const nextRole = body.role || stored.role;
  const nextMinistries = body.ministries ?? stored.ministries;
  if ((changesRole || changesMinistries) && worshipRoleWithoutWorship(nextRole, nextMinistries)) {
    return refuse(400, WORSHIP_ROLE_NEEDS_WORSHIP);
  }

  const afterDoc = resultingDoc(stored, patch as MemberWriteBody);
  plan.before = memberView(stored);
  plan.after = memberView(afterDoc);
  if (surface === "chat") {
    const denied = chatAccessRefusal(plan.before, plan.after);
    if (denied) return refuse(403, denied, { code: "chat_access" });
  }

  // D5 (D13: only a changed email).
  const newEmail = lowerTrim(afterDoc.email);
  if (newEmail && newEmail !== lowerTrim(stored.email)) {
    if (!MEMBER_EMAIL_RE.test(newEmail)) return refuse(400, surface === "me" ? MEMBER_ERROR.meBadEmail : `«${newEmail}» no es un correo válido.`);
    const owners = await emailOwners([newEmail], id);
    if (owners.length) {
      return refuse(409, surface === "me" ? MEMBER_ERROR.meEmailTaken : `Ese correo ya lo tiene ${nameOfRow(owners[0])}.`, { code: "email_taken" });
    }
  }

  // D12 + D6 (D13: only a name or alias that changes as the rule matcher sees it).
  const beforeNames = namesOf(stored);
  const afterNames = namesOf(afterDoc);
  if (namesChanged(beforeNames, afterNames)) {
    const [roster, rulesDoc] = await Promise.all([readRoster(), readRulesDoc()]);
    const changedTexts = [
      ...(beforeNames.member_name.toLowerCase().trim() !== afterNames.member_name.toLowerCase().trim() ? [afterNames.member_name] : []),
      ...((beforeNames.alias ?? "").toLowerCase().trim() !== (afterNames.alias ?? "").toLowerCase().trim() ? [afterNames.alias ?? ""] : []),
    ];
    const taken = nameTakenBy(roster, id, changedTexts);
    if (taken) {
      return refuse(409, surface === "me" ? MEMBER_ERROR.meAliasTaken : `«${taken.text}» ya es el nombre o alias de ${nameOfRow(taken.other)}.`, { code: "name_taken" });
    }
    const rosterAsStored = [...roster.filter((r) => r._id !== id), { _id: id, ...beforeNames }];
    const rename = planRuleRename({ rulesDoc, roster: rosterAsStored, selfId: id, before: beforeNames, after: afterNames });
    if (!rename.ok) return refuse(409, surface === "me" ? MEMBER_ERROR.meAliasRules : rename.message, { code: "rules_" + rename.reason });
    const orphans = orphanRuleWarnings(rulesDoc, rosterAsStored.map(namesOf), [afterNames]);
    if (surface === "me" && (orphans.length || rename.ambiguous.length)) {
      return refuse(409, orphans.length ? MEMBER_ERROR.meAliasUnavailable : MEMBER_ERROR.meAliasRules, { code: "name_rules" });
    }
    plan.ruleSets = rename.sets;
    plan.rulesRev = rulesDoc && Object.keys(rename.sets).length ? rulesDoc._rev : null;
    plan.rulesId = plan.rulesRev ? solverConfigDocId(rulesDoc) : null;
    plan.ruleLines = rename.lines;
    const ambiguous = ambiguousRuleNote(rename.ambiguous);
    plan.notes = [...orphans, ...(ambiguous ? [ambiguous] : [])];
  }

  plan.lines = [...memberChangeLines(plan.before, plan.after), ...plan.ruleLines, ...plan.notes];
  return { ok: true, plan };
}

export interface MemberPatchEffects {
  /** The renamed rules, as lines (D6). */
  ruleLines: string[];
  notes: string[];
}

/**
 * Writes a plan: one transaction when rules move (D6), else the person's own patch, pinned to the read.
 * Through memberPrivateWrite (ADR-0095): the patch lands on whichever document holds the person's data,
 * pinned to the DATA revision the read projected (`STORED_MEMBER_PROJECTION`'s `_rev`).
 */
async function commitPlan(plan: PatchPlan, actorId: string): Promise<{ ok: true; doc: Record<string, unknown> } | Refusal> {
  try {
    return await commitPlanUnchecked(plan, actorId);
  } catch (err) {
    // AD1 D4: the person deleted their account between the read and this write (the writer refuses the
    // placeholder). The same 409 as a read that already saw it, never a 500.
    if (err instanceof MemberDeletedError) return { ok: false, status: 409, body: accountDeletedBody() };
    throw err;
  }
}

async function commitPlanUnchecked(plan: PatchPlan, actorId: string): Promise<{ ok: true; doc: Record<string, unknown> } | Refusal> {
  const { patch, unsetPaths, notifPatch } = plan.valid;
  const stored = plan.stored;
  const hasNotif = Object.keys(notifPatch).length > 0;
  const ops: MemberOps = {
    ...(hasNotif ? { setIfMissing: { notifPrefs: {} } } : {}),
    set: { ...patch, ...notifPatch },
    ...(unsetPaths.length > 0 ? { unset: unsetPaths } : {}),
  };
  if (plan.rulesRev && plan.rulesId && stored) {
    const rulesId = plan.rulesId;
    const loc = await locateMember(plan.id);
    if (!loc) return refuse(409, MEMBER_ERROR.changed);
    try {
      const tx = addMemberPatch(writeClient.transaction(), loc, stored._rev, ops).patch(rulesId, (p) =>
        p.ifRevisionId(plan.rulesRev as string).set({ ...plan.ruleSets, updatedAt: new Date().toISOString(), updatedBy: actorId }),
      );
      const res = (await tx.commit({ returnDocuments: true })) as unknown as Record<string, unknown>[];
      return { ok: true, doc: memberDocView(plan.id, res.find((d) => d?._id === loc.docId)) };
    } catch (err) {
      if (!sanityConflictKind(err)) throw err;
      // Which document moved? Re-read both revisions (D6); the person's is the DATA revision. The rules
      // count as moved when their revision changed OR they now live under another id (ADR-0095's move).
      const [memberRev, rules] = await Promise.all([
        serverClient.fetch<string | null>(`*[_type == "teamMembers" && _id == $id][0]{ "r": ${priv("_rev")} }.r`, { id: plan.id }),
        serverClient.fetch<{ _id?: string; _rev?: string } | null>(solverConfigPickGroq("{ _id, _rev }"), {}),
      ]);
      const rulesMoved = rules?._id !== rulesId || rules?._rev !== plan.rulesRev;
      if (memberRev === stored._rev && rulesMoved) return refuse(409, MEMBER_ERROR.rulesChanged);
      return refuse(409, MEMBER_ERROR.changed);
    }
  }
  if (!stored) {
    // An admin edit of a field no guard reads (no identity, role or ministry change): last write wins,
    // as it always did, on whichever document holds the data now.
    const res = await commitMemberUnguarded(plan.id, () => ops);
    if (!res.ok) return refuse(res.reason === "not_found" ? 404 : 409, res.reason === "not_found" ? "Not found" : MEMBER_ERROR.changed);
    return { ok: true, doc: res.doc ?? memberDocView(plan.id, null) };
  }
  const res = await commitMemberGuarded(plan.id, stored._rev, ops);
  if (!res.ok) return refuse(409, MEMBER_ERROR.changed);
  return { ok: true, doc: res.doc };
}

function revalidatePeople() {
  // A renamed member's name/alias surfaces on ISR schedule/home/me views.
  revalidateServiceViews();
  revalidatePath("/me");
}

// ── /admin: PATCH /api/admin/members/[id] ────────────────────────────────────

/**
 * Edit a person from /admin (super-admin, checked by the route). Answers `{...doc, emailPrefs}` as
 * before, plus `renamedRules` / `ruleLines` / `ruleNotes` when D6 or D12 had something to say.
 */
export async function patchMember(id: string, raw: unknown, actorId: string): Promise<CommitOutcome<MemberPatchEffects>> {
  const body = fields(raw);
  const planned = await planPatch(id, body, "admin");
  if (!planned.ok) return planned;
  const { plan } = planned;
  const written = await commitPlan(plan, actorId);
  if (!written.ok) return written;
  revalidatePeople();
  // `emailPrefs` is RESOLVED through the shared resolver, never the raw fields: an unset boolean
  // would render as its `true` default for a member receiving nothing.
  const p = (written.doc as { notifPrefs?: Record<string, unknown> }).notifPrefs ?? {};
  const emailPrefs = Object.fromEntries(EMAIL_KINDS.map((kind) => [NOTIFY_PREF_FIELD[kind], wantsNotification(p, kind)]));
  return {
    ok: true,
    status: 200,
    body: {
      ...written.doc,
      emailPrefs,
      ...(plan.ruleLines.length ? { renamedRules: plan.ruleLines.length, ruleLines: plan.ruleLines } : {}),
      ...(plan.notes.length ? { ruleNotes: plan.notes } : {}),
    },
    effects: { ruleLines: plan.ruleLines, notes: plan.notes },
  };
}

// ── /me: PATCH /api/me ───────────────────────────────────────────────────────

/** A member editing their OWN alias and email (D1). Same checks; generic refusals; one retry (§7.4). */
export async function patchOwnProfile(sessionId: string, raw: unknown): Promise<CommitOutcome<MemberPatchEffects>> {
  const input = fields(raw);
  const body: Record<string, unknown> = {};
  // Guard against a non-string alias (null/number) so .trim() can't throw a 500.
  if (typeof input.alias === "string") body.alias = input.alias.normalize("NFC");
  if (typeof input.email === "string" && input.email.trim()) {
    const email = input.email.trim().toLowerCase();
    // Never store an email that would silently break the assignment-email pipeline.
    if (!MEMBER_EMAIL_RE.test(email)) return refuse(400, MEMBER_ERROR.meBadEmail);
    body.email = email;
  }
  if (Object.keys(body).length === 0) return refuse(400, "Nothing to update");

  let firstSeen: { alias: string; email: string } | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const planned = await planPatch(sessionId, body, "me");
    if (!planned.ok) return planned;
    const { plan } = planned;
    const seen = { alias: String(plan.stored?.alias ?? ""), email: String(plan.stored?.email ?? "") };
    // A retry only when what changed meanwhile is outside alias and email (the member's own `lastSeen`).
    if (firstSeen && (firstSeen.alias !== seen.alias || firstSeen.email !== seen.email)) return refuse(409, MEMBER_ERROR.meChanged);
    firstSeen = seen;
    const written = await commitPlan(plan, sessionId);
    if (written.ok) {
      revalidatePeople();
      return { ok: true, status: 200, body: written.doc, effects: { ruleLines: plan.ruleLines, notes: plan.notes } };
    }
    if (written.status !== 409) return written;
  }
  return refuse(409, MEMBER_ERROR.meChanged);
}

// ── The chat: check_member_changes / save_member_changes ─────────────────────

export type MemberEditsPlan =
  | { ok: true; name: string; lines: string[]; hasDraft: boolean }
  | Refusal;

async function hasDraft(id: string): Promise<boolean> {
  const n = await serverClient.fetch<number>(`count(*[_id == $draft])`, { draft: `drafts.${id}` });
  return typeof n === "number" && n > 0;
}

async function planEdits(id: string, edits: readonly MemberEdit[]): Promise<{ ok: true; plan: PatchPlan; stored: StoredMember } | Refusal> {
  const stored = await readStored(id);
  if (!stored) return refuse(404, MEMBER_ERROR.notFound, { code: "not_found" });
  const applied = applyMemberEdits(stored, edits);
  if (!applied.ok) return refuse(400, applied.message, { code: "invalid_edit" });
  const planned = await planPatch(id, applied.body as Record<string, unknown>, "chat", stored);
  if (!planned.ok) return planned;
  return { ok: true, plan: planned.plan, stored };
}

/** The chat's check: the fresh person with the edits applied, judged as the save will judge it. Writes nothing. */
export async function checkMemberEdits(id: string, edits: readonly MemberEdit[]): Promise<MemberEditsPlan> {
  const planned = await planEdits(id, edits);
  if (!planned.ok) return planned;
  return { ok: true, name: displayMemberName(namesOf(planned.stored)) || "(sin nombre)", lines: planned.plan.lines, hasDraft: await hasDraft(id) };
}

export interface MemberSaveEffects {
  unchanged: boolean;
  lines: string[];
  name: string;
}

/**
 * The chat's save: re-reads, re-applies, re-renders; `verify(lines)` is the token's check over the
 * fresh lines (D3) — `null`, or the refusal to answer — and runs before anything is written; the write asserts THIS read's revision.
 * A fresh person that already equals the result answers `unchanged` and writes nothing (the caller
 * verified the token's MAC and age before calling, §7.6).
 */
export async function saveMemberEdits(
  id: string,
  edits: readonly MemberEdit[],
  opts: { actorId: string; verify: (lines: readonly string[]) => string | null },
): Promise<CommitOutcome<MemberSaveEffects>> {
  const planned = await planEdits(id, edits);
  if (!planned.ok) return planned;
  const { plan, stored } = planned;
  const name = displayMemberName(namesOf(stored)) || "(sin nombre)";
  if (plan.lines.length === 0) return { ok: true, status: 200, body: { unchanged: true }, effects: { unchanged: true, lines: [], name } };
  const notChecked = opts.verify(plan.lines);
  if (notChecked) return refuse(409, notChecked, { code: "not_the_checked" });
  const written = await commitPlan(plan, opts.actorId);
  if (!written.ok) return written;
  revalidatePeople();
  return { ok: true, status: 200, body: { saved: true }, effects: { unchanged: false, lines: plan.lines, name } };
}

// ── Create ───────────────────────────────────────────────────────────────────

/** Validates one create body exactly as the members POST always has; returns the document to write. */
function buildCreateDoc(body: Record<string, unknown>): { ok: true; doc: Record<string, unknown> } | Refusal {
  const member_name = typeof body.member_name === "string" ? body.member_name : undefined;
  const email = typeof body.email === "string" ? body.email : undefined;
  const alias = typeof body.alias === "string" ? body.alias : undefined;
  const role = body.role as string | undefined;
  if (!member_name?.trim() || !email?.trim()) return refuse(400, "name and email required");
  // The same four roles PATCH accepts, so the worship-role rule below judges a role the app knows.
  if (role !== undefined && !VALID_ROLES.includes(role)) return refuse(400, "Invalid role");
  // The SAME validator PATCH uses: an explicitly empty `ministries` is rejected, an absent one stays absent.
  for (const field of ["ministries", "managesMinistries"] as const) {
    if (body[field] === undefined) continue;
    const error = validateMinistryWrite(field, body[field]);
    if (error) return refuse(400, error);
  }
  if (body.ministryRoles !== undefined) {
    const error = validateMinistryRolesWrite(body.ministryRoles, body.ministries);
    if (error) return refuse(400, error);
  }
  // A worship management role needs worship (absent ministries = worship); a create changes both.
  if (worshipRoleWithoutWorship(role ?? "member", body.ministries)) return refuse(400, WORSHIP_ROLE_NEEDS_WORSHIP);
  let instruments: string[] | undefined;
  if (body.instruments !== undefined) {
    const parsed = parseMemberInstruments(body.instruments);
    if (!parsed.ok) return refuse(400, parsed.error);
    instruments = parsed.value;
  }
  // «Canta y toca a la vez» (ADR-0078): a boolean or nothing.
  if (body.singsAndPlays !== undefined && typeof body.singsAndPlays !== "boolean") return refuse(400, "singsAndPlays must be a boolean");

  const slug = member_name.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "");
  return {
    ok: true,
    doc: {
      _type: "teamMembers",
      member_name: member_name.trim().normalize("NFC"),
      ...(alias?.trim() ? { alias: alias.trim().normalize("NFC") } : {}),
      email: email.trim().toLowerCase(),
      role: role ?? "member",
      memberType: body.memberType ?? [],
      ...(instruments !== undefined ? { instruments } : {}),
      ...(body.singsAndPlays === true ? { singsAndPlays: true } : {}),
      ...(body.ministries !== undefined ? { ministries: body.ministries } : {}),
      ...(body.managesMinistries !== undefined ? { managesMinistries: body.managesMinistries } : {}),
      ...(body.ministryRoles !== undefined ? { ministryRoles: ministryRolesForStorage(body.ministryRoles as MinistryRole[]) } : {}),
      slug: { _type: "slug", current: slug },
    },
  };
}

export interface NewMembersPlan {
  docs: Array<Record<string, unknown>>;
  /** Per person «Persona N: …» blocks plus D12 warnings: what the chat shows and its token binds (D7). */
  lines: string[];
}

/**
 * Validates a batch of new people against each other and the fresh roster: D5 (an email someone has,
 * or that the batch repeats), D12 (a name or alias someone has, or that the batch repeats) and, for
 * the chat, §3.1 (never a super-admin). Writes nothing.
 */
export async function planNewMembers(batch: readonly unknown[], surface: "admin" | "chat"): Promise<{ ok: true; plan: NewMembersPlan } | Refusal> {
  const docs: Array<Record<string, unknown>> = [];
  const who = (i: number) => (batch.length > 1 ? `Persona ${i + 1}: ` : "");
  // The route's single create answers its validation refusals exactly as it always has.
  const at = (i: number) => (batch.length > 1 ? { index: i } : {});
  for (let i = 0; i < batch.length; i++) {
    const built = buildCreateDoc(fields(batch[i]));
    if (!built.ok) return refuse(built.status, `${who(i)}${String(built.body.error)}`, at(i));
    if (!MEMBER_EMAIL_RE.test(built.doc.email as string)) return refuse(400, `${who(i)}«${built.doc.email}» no es un correo válido.`, at(i));
    if (surface === "chat") {
      const denied = chatAccessRefusal(null, memberView(built.doc));
      if (denied) return refuse(403, `${who(i)}${denied}`, { ...at(i), code: "chat_access" });
    }
    docs.push(built.doc);
  }

  // D5 within the batch, then against everyone (drafts and disabled people included).
  const emails = docs.map((d) => d.email as string);
  const repeated = emails.findIndex((e, i) => emails.indexOf(e) !== i);
  if (repeated >= 0) return refuse(409, `${who(repeated)}el correo ${emails[repeated]} se repite en la lista.`, { index: repeated, code: "email_taken" });
  const owners = await emailOwners(emails, null);
  if (owners.length) {
    const i = emails.indexOf(lowerTrim(owners[0].email));
    return refuse(409, `${who(Math.max(i, 0))}ese correo ya lo tiene ${nameOfRow(owners[0])}.`, { index: i, code: "email_taken" });
  }

  // D12 within the batch, then against the roster.
  const [roster, rulesDoc] = await Promise.all([readRoster(), readRulesDoc()]);
  const batchRows: RosterRow[] = docs.map((d, i) => ({ _id: `#new-${i}`, member_name: d.member_name, alias: d.alias }));
  for (let i = 0; i < docs.length; i++) {
    const texts = [docs[i].member_name as string, ...(typeof docs[i].alias === "string" ? [docs[i].alias as string] : [])];
    const taken = nameTakenBy([...roster, ...batchRows], `#new-${i}`, texts);
    if (taken) {
      const other = taken.other._id.startsWith("#new-") ? `la persona ${Number(taken.other._id.slice(5)) + 1} de la lista` : nameOfRow(taken.other);
      return refuse(409, `${who(i)}«${taken.text}» ya es el nombre o alias de ${other}.`, { index: i, code: "name_taken" });
    }
  }

  const lines: string[] = [];
  const rosterNames = roster.map(namesOf);
  docs.forEach((d, i) => {
    const view = memberView(d);
    lines.push(`${batch.length > 1 ? `Persona ${i + 1}` : "Persona nueva"}:`, ...memberChangeLines(null, view).map((l) => `  ${l}`));
    for (const w of orphanRuleWarnings(rulesDoc, rosterNames, [namesOf(d)])) lines.push(`  ${w}`);
  });
  return { ok: true, plan: { docs, lines } };
}

/** POST /api/admin/members: one person, a random id (as always), plus D5 and D12. */
export async function createMember(raw: unknown): Promise<CommitOutcome<{ id: string }, 201>> {
  const planned = await planNewMembers([raw], "admin");
  if (!planned.ok) return planned;
  // A random id, as always (Sanity's own create used one); the stub and the hidden profile land in one
  // transaction (ADR-0095 I6), so a member never exists with its data in public.
  const id = randomUUID();
  const { _type: _t, ...fieldsOnly } = planned.plan.docs[0];
  const res = (await addMemberCreate(writeClient.transaction(), id, fieldsOnly, "create").commit({ returnDocuments: true })) as unknown as Record<string, unknown>[];
  const profile = res.find((d) => d?._id === memberPrivateId(id));
  return { ok: true, status: 201, body: memberDocView(id, profile ?? fieldsOnly), effects: { id } };
}

/**
 * The chat's create (D7): the batch re-planned on the fresh roster, its lines verified against the
 * token, then ONE transaction of `createIfNotExists` at the token's ids, so a retry never makes a
 * second account and a batch never lands half-way.
 */
export async function createMembers(
  batch: readonly unknown[],
  opts: { ids: readonly string[]; verify: (lines: readonly string[]) => string | null },
): Promise<CommitOutcome<{ ids: string[]; lines: string[] }>> {
  if (opts.ids.length !== batch.length) throw new Error("createMembers: one id per person");
  const planned = await planNewMembers(batch, "chat");
  if (!planned.ok) return planned;
  const notChecked = opts.verify(planned.plan.lines);
  if (notChecked) return refuse(409, notChecked, { code: "not_the_checked" });
  let tx = writeClient.transaction();
  const now = new Date().toISOString();
  planned.plan.docs.forEach((doc, i) => {
    const { _type: _t, ...fieldsOnly } = doc;
    tx = addMemberCreate(tx, opts.ids[i], fieldsOnly, "createIfNotExists", now);
  });
  await tx.commit();
  revalidatePeople();
  return { ok: true, status: 200, body: { created: opts.ids.length }, effects: { ids: [...opts.ids], lines: planned.plan.lines } };
}

// ── Access: PATCH /api/admin/members/[id]/disable and set_member_access ──────

interface SuperAdminRow {
  _id: string;
  _rev: string;
  disabled?: boolean | null;
}

type TargetRow = StoredMember;

function writeBackDisabled(observed: boolean | null | undefined): { set: Record<string, unknown>; unset: string[] } {
  if (observed === true) return { set: { disabled: true }, unset: [] };
  if (observed === false) return { set: { disabled: false }, unset: [] };
  return { set: {}, unset: ["disabled"] };
}

/**
 * One transaction: the target disabled, every other enabled super-admin written back as observed, each
 * pinned to its DATA revision on whichever document holds its data (ADR-0095). Throws a 409 like any
 * other commit when anyone moved; the caller's retry re-reads and re-judges.
 */
async function commitDisable(targetId: string, targetRev: string, others: SuperAdminRow[]): Promise<Record<string, unknown>> {
  const locs = await locateMembers([targetId, ...others.map((o) => o._id)]);
  const target = locs.get(targetId);
  if (!target) throw Object.assign(new Error("member gone"), { statusCode: 409 });
  let tx = addMemberPatch(writeClient.transaction(), target, targetRev, { set: { disabled: true } });
  for (const other of others) {
    const loc = locs.get(other._id);
    if (!loc) throw Object.assign(new Error("super-admin gone"), { statusCode: 409 });
    const { set, unset } = writeBackDisabled(other.disabled);
    tx = addMemberPatch(tx, loc, other._rev, { set, ...(unset.length ? { unset } : {}) });
  }
  const res = (await tx.commit({ returnDocuments: true })) as unknown as Record<string, unknown>[];
  return memberDocView(targetId, res.find((d) => d?._id === target.docId));
}

const TARGET_QUERY = `*[_type == "teamMembers" && _id == $id][0]${STORED_MEMBER_PROJECTION}`;

/** The route's answer for someone already disabled: the three fields it always answered, never the projection. */
function disabledBody(row: TargetRow): Record<string, unknown> {
  return { _id: row._id, _rev: row._rev, disabled: row.disabled };
}

const SELF_DISABLE = "No puedes deshabilitar tu propia cuenta mientras administras.";
const LAST_SUPER_ADMIN = "Debe quedar al menos un super-admin habilitado.";

/**
 * Disable or re-enable a person's access. Refuses the operator's own account and leaving no enabled
 * super-admin; one transaction asserts every other enabled super-admin's revision; one conservative
 * retry after a 409. With `chat`, §3.1's `disabled` row is judged on the target's fresh read, on the
 * first attempt AND on the retry.
 */
export async function setMemberDisabled(
  id: string,
  disabled: boolean,
  opts: { operatorIds: ReadonlySet<string>; chat?: boolean },
): Promise<CommitOutcome<{ changed: boolean }>> {
  const chatRefusal = (target: TargetRow): Refusal | null => {
    if (!opts.chat) return null;
    const denied = chatAccessToggleRefusal(memberView(target), !disabled);
    return denied ? refuse(403, denied, { code: "chat_access" }) : null;
  };

  if (!disabled) {
    const target = await serverClient.fetch<TargetRow | null>(TARGET_QUERY, { id });
    if (!target?._rev) return refuse(404, "Not found");
    // AD1 D4: re-enabling a deleted account's placeholder would let nobody in (no email, no password),
    // but it would read as a living member again. Refused before any write.
    if (isAccountDeleted(target)) return { ok: false, status: 409, body: accountDeletedBody() };
    const denied = chatRefusal(target);
    if (denied) return denied;
    let res: Awaited<ReturnType<typeof commitMemberGuarded>>;
    try {
      res = await commitMemberGuarded(id, target._rev, { set: { disabled: false } });
    } catch (err) {
      // Deleted between the read and the write: the same 409 as above.
      if (err instanceof MemberDeletedError) return { ok: false, status: 409, body: accountDeletedBody() };
      throw err;
    }
    if (!res.ok) {
      if (res.reason === "not_found") return refuse(404, "Not found");
      throw Object.assign(new Error("enable conflict"), { statusCode: 409 });
    }
    revalidatePeople();
    return { ok: true, status: 200, body: res.doc, effects: { changed: target.disabled === true } };
  }

  if (opts.operatorIds.has(id)) return refuse(409, SELF_DISABLE);

  const enabledSuperAdmins = await serverClient.fetch<SuperAdminRow[]>(
    `*[_type == "teamMembers" && ${priv("role")} == "super-admin" && ${priv("disabled")} != true]{ _id, ${memberFields(["_rev", "disabled"])} }`,
  );
  const othersEnabled = (enabledSuperAdmins ?? []).filter((m) => m._id !== id);
  if (othersEnabled.length === 0) return refuse(409, LAST_SUPER_ADMIN);

  const target = await serverClient.fetch<TargetRow | null>(TARGET_QUERY, { id });
  if (!target?._rev) return refuse(404, "Not found");
  const denied = chatRefusal(target);
  if (denied) return denied;
  if (target.disabled === true) return { ok: true, status: 200, body: disabledBody(target), effects: { changed: false } };

  try {
    const doc = await commitDisable(id, target._rev, othersEnabled);
    revalidatePeople();
    return { ok: true, status: 200, body: doc, effects: { changed: true } };
  } catch {
    // Conservative retry after a concurrent write (e.g. a `lastSeen` ping → 409), re-judged.
    const freshTarget = await serverClient.fetch<TargetRow | null>(TARGET_QUERY, { id });
    if (!freshTarget?._rev) return refuse(404, "Not found");
    const deniedAgain = chatRefusal(freshTarget);
    if (deniedAgain) return deniedAgain;
    if (freshTarget.disabled === true) return { ok: true, status: 200, body: disabledBody(freshTarget), effects: { changed: false } };
    const freshOthers = await serverClient.fetch<SuperAdminRow[]>(
      `*[_type == "teamMembers" && ${priv("role")} == "super-admin" && ${priv("disabled")} != true && _id != $id]{ _id, ${memberFields(["_rev", "disabled"])} }`,
      { id },
    );
    if ((freshOthers ?? []).length === 0) return refuse(409, LAST_SUPER_ADMIN);
    try {
      const doc = await commitDisable(id, freshTarget._rev, freshOthers ?? []);
      revalidatePeople();
      return { ok: true, status: 200, body: doc, effects: { changed: true } };
    } catch {
      return refuse(409, "Conflicto al deshabilitar — reintenta en un momento.");
    }
  }
}

// ── Delete: DELETE /api/admin/members/[id] and the app's Personas door (N-PE1 D12) ────────────────

type StoredPools = { _id?: string; _rev?: string; sundayLeads?: unknown; saturdayLeads?: unknown; support?: unknown };

// Whichever rule id exists, the dotted one first (ADR-0095); `_id` so the cleanup patches that document.
const POOLS_QUERY = solverConfigPickGroq("{ _id, _rev, sundayLeads, saturdayLeads, support }");

type MemberDeleteAnswer = { status: number; body: Record<string, unknown> };

const hasReferences = (message: string): MemberDeleteAnswer => ({
  status: 409,
  body: { error: MEMBER_DELETE_ERROR.HAS_REFERENCES, message, offerRetire: true },
});

// Everything that points at the person, strong or weak, drafts included; `memberDeleteBlockers` sorts them.
const REFERRERS_QUERY = `*[references($id)]{ _id, _type }`;

/** Attempts at the delete transaction: the second one only after a sign-in landed in between. */
const DELETE_ATTEMPTS = 2;

/**
 * The delete itself: the person's sign-in records, every document holding their data (profile, photo,
 * backups) and the stub, in ONE transaction (ADR-0095 I6). `null` when it committed, else the 409.
 *
 * WHY the sign-ins are in it: a `loginEvent` holds a STRONG reference, so anyone who had ever signed in was
 * refused as «historial». WHY in the same transaction and not before it: Sanity still refuses the delete of
 * somebody with real history (a service, a proposal), and then nothing may be gone, the audit included.
 * The data documents are deleted even when the stub is already gone, so a retry cleans them up.
 */
async function commitMemberDelete(id: string, stubExists: boolean): Promise<MemberDeleteAnswer | null> {
  for (let attempt = 1; ; attempt++) {
    // Read again on every attempt; a failed read throws with nothing written.
    const [signInIds, dataIds] = await Promise.all([memberLoginEventIds(id), memberDataDocIds(id)]);
    let tx = addMemberDataDelete(addMemberLoginEventsDelete(writeClient.transaction(), signInIds), dataIds);
    if (stubExists) tx = tx.delete(id);
    try {
      await tx.commit();
      return null;
    } catch (err) {
      if (!isSanityReferentialIntegrityError(err)) throw err;
      const blockers = memberDeleteBlockers(await readReferrers(id));
      if (blockers.onlySignIns && attempt < DELETE_ATTEMPTS) continue;
      return hasReferences(memberHasReferencesMessage(blockers.history));
    }
  }
}

/** Only words depend on this read (the delete was already refused), so a failure answers the generic ones. */
async function readReferrers(id: string): Promise<unknown> {
  try {
    return await serverClient.fetch<unknown>(REFERRERS_QUERY, { id });
  } catch {
    return [];
  }
}

/**
 * Delete a person — the body of `DELETE /api/admin/members/[id]` after authorization, moved verbatim
 * (N-PE1 D12); called by that route and by the native app's `DELETE /api/app/v1/admin/people/[token]`.
 *
 * W9 (ADR-0081): members only; an id held by ANOTHER type answers 404. An id no document holds is not
 * refused: «Reintenta la eliminación» after a failed pool cleanup re-sends a member already deleted, and
 * the retry must still reach the cleanup. The pool cleanup is the member DELETE's TARGETED rules write
 * (CLAUDE.md), under the rules `_rev`. Throws on any other failure (the routes answer 500 / 503).
 */
export async function deleteMember(id: string): Promise<MemberDeleteAnswer> {
  const storedType = await storedTypeOf(id);
  if (storedType !== null && storedType !== "teamMembers") {
    return { status: 404, body: { error: "Miembro no encontrado." } };
  }

  // The fairness record's reference is weak, so Sanity would not refuse this one (AD1 D3 C.4 has the same
  // check). It used to be hidden: whoever is on a record had signed in, and the sign-in refused the delete.
  // A person already deleted skips it, so the pool cleanup's retry is never stopped. A failed read throws.
  if (storedType !== null) {
    const thisMonth = new Date().toLocaleDateString("sv", { timeZone: "America/Mexico_City" }).slice(0, 7);
    if ((await countFairnessMonthsListing(id, { clients: { read: operationalClient } }, thisMonth)) > 0) {
      return hasReferences(MEMBER_IN_OPEN_FAIRNESS_MONTH_MESSAGE);
    }
  }

  const refusal = await commitMemberDelete(id, storedType !== null);
  if (refusal) return refusal;

  // MA1 D9: the person's private activity record goes with them. Best-effort and never throws (a leftover
  // record names no one: nothing reads a member it cannot find); a retry reaches it again.
  await deleteMemberActivity(id);

  const stored = await operationalClient.fetch<StoredPools | null>(POOLS_QUERY, {});

  if (!stored || typeof stored._rev !== "string") {
    revalidatePeople();
    return { status: 200, body: { ok: true } };
  }

  const patch = solverPoolCleanupPatch(stored, id);
  if (!patch) {
    revalidatePeople();
    return { status: 200, body: { ok: true } };
  }

  try {
    await writeClient
      .patch(solverConfigDocId(stored))
      .ifRevisionId(stored._rev)
      .set(patch)
      .commit();
  } catch (err) {
    return {
      status: 409,
      body: {
        error: MEMBER_DELETE_ERROR.POOL_CLEANUP_FAILED,
        message: MEMBER_POOL_CLEANUP_FAILED_MESSAGE,
        deleted: true as const,
        ...(sanityConflictKind(err) ? { kind: "stale_revision" as const } : {}),
      },
    };
  }

  revalidatePeople();
  return { status: 200, body: { ok: true } };
}

/**
 * The member ids still stored in the planner's pools (N-PE1 A9): the app's delete door reverses a token
 * over the roster UNION these, so a «Reintentar» after a failed cleanup reaches a person already deleted.
 * Throws on a failed read (the door answers 503, nothing written).
 */
export async function deletedMemberPoolIds(): Promise<string[]> {
  const stored = await operationalClient.fetch<StoredPools | null>(POOLS_QUERY, {});
  const ids = new Set<string>();
  for (const field of ["sundayLeads", "saturdayLeads", "support"] as const) {
    const arr = stored?.[field];
    if (Array.isArray(arr)) for (const v of arr) if (typeof v === "string" && v) ids.add(v);
  }
  return [...ids];
}
