import "server-only";

// The member private data migration (ADR-0095; plan 2026-12-16-member-private-data §6, §7): the library behind
// `POST /api/cron/member-private-migration`, run on production by
// `.github/workflows/member-private-migration.yml`.
//
// WHY A ROUTE AND NOT A SCRIPT: the only place that holds `SANITY_WRITE_TOKEN` is Vercel, and the
// Sanity MCP cannot move published fields (plan §2). So the move runs as a server route that a
// `workflow_dispatch` calls with `CRON_SECRET`.
//
// WHY COUNTS AND BOOLEANS ONLY IN EVERY ANSWER: the repository is public, so the workflow's logs are
// public. No answer carries an id, a name, an email, a URL or a stored value, and no member id is ever
// an input: `pick` names a group the route resolves with a tokened read (§7).
//
// WHY EVERY WRITE IS A DRY RUN UNLESS `apply`: CLAUDE.md's production rule (dry run first, then
// apply). A dry run reads, prepares and counts exactly what the apply would write, and writes nothing.
//
// WHY THE CLIENTS ARE INJECTED: the tests run every mode against the fake Content Lake
// (`__tests__/__fixtures__/fakeLake.ts`, real GROQ through groq-js), and the route passes the real
// clients. This module imports no Sanity client of its own.
//
// WHY THIS MODULE READS AND WRITES RAW MEMBER FIELDS: it is the one place that moves them. The reader
// and writer guards (`memberPrivateGuards.test.ts`) list it with the helper as the only exceptions;
// everything else goes through `priv()` and `memberPrivateWrite.ts`.

import { createHmac } from "node:crypto";

import { normalizeMinistries } from "@/app/ministries";
import {
  MEMBER_PHOTO_TYPE,
  MEMBER_PRIVATE_BACKUP_TYPE,
  MEMBER_PRIVATE_TYPE,
  STUB_FIELD,
  memberPhotoId,
  memberPrivateBackupId,
  memberPrivateId,
} from "./memberPrivateGroq";
import { MIN_PHOTO_SECRET_BYTES } from "./memberPhotoUrl";
import type { PreparedMemberPhoto } from "./memberPrivateWrite";
import { sanityConflictKind } from "./roleWriteRequest";
import { SOLVER_CONFIG_DOC_ID, SOLVER_CONFIG_RULES_ID } from "./solverConfigWriteRequest";

// ── The body ─────────────────────────────────────────────────────────────────

/** Every mode of §7, in its order. `writecheck` and `selfcheck` live in `memberPrivateChecks.ts` (see `MemberChecks`). */
export const MIGRATION_MODES = ["plan", "copy", "verify", "writecheck", "seal", "selfcheck", "purge", "restore", "sharpcheck"] as const;
export type MigrationMode = (typeof MIGRATION_MODES)[number];

/** The groups a run acts on. A member id is never an input: the logs are public (§7). */
export const MIGRATION_PICKS = ["synthetic", "batch3", "everyone"] as const;
export type MigrationPick = (typeof MIGRATION_PICKS)[number];

const WRITING_MODES: ReadonlySet<MigrationMode> = new Set(["copy", "writecheck", "seal", "purge", "restore"]);
const PICK_REQUIRED: ReadonlySet<MigrationMode> = new Set(["copy", "verify", "writecheck", "seal", "selfcheck"]);
const PICK_ALLOWED: ReadonlySet<MigrationMode> = new Set([...PICK_REQUIRED, "restore"]);

export const MAX_LIMIT = 50;
/** One transaction per member, each with a photo fetch and a resize: ten fit `maxDuration` with room. */
export const DEFAULT_LIMIT = 10;

export interface MigrationBody {
  mode: MigrationMode;
  pick?: MigrationPick;
  limit: number;
  offset: number;
  apply: boolean;
  allowMissingPhoto: boolean;
  confirm?: "all";
  baseline: boolean;
}

const BODY_KEYS = new Set(["mode", "pick", "limit", "offset", "apply", "allowMissingPhoto", "confirm", "baseline"]);

export type ParsedBody = { ok: true; body: MigrationBody } | { ok: false; error: string };

/**
 * The body of §7, strictly: an unknown key, a wrong type or an option the mode does not use is refused
 * (400), so a typo in a dispatch never runs a different operation than the one meant.
 */
export function parseMigrationBody(raw: unknown): ParsedBody {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "body_not_object" };
  const b = raw as Record<string, unknown>;
  for (const k of Object.keys(b)) if (!BODY_KEYS.has(k)) return { ok: false, error: "unknown_field" };
  if (typeof b.mode !== "string" || !(MIGRATION_MODES as readonly string[]).includes(b.mode)) return { ok: false, error: "bad_mode" };
  const mode = b.mode as MigrationMode;
  if (b.pick !== undefined && (typeof b.pick !== "string" || !(MIGRATION_PICKS as readonly string[]).includes(b.pick))) {
    return { ok: false, error: "bad_pick" };
  }
  const pick = b.pick as MigrationPick | undefined;
  for (const k of ["apply", "allowMissingPhoto", "baseline"] as const) {
    if (b[k] !== undefined && typeof b[k] !== "boolean") return { ok: false, error: `bad_${k}` };
  }
  const isCount = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
  if (b.limit !== undefined && !isCount(b.limit, 1, MAX_LIMIT)) return { ok: false, error: "bad_limit" };
  if (b.offset !== undefined && !isCount(b.offset, 0, 100_000)) return { ok: false, error: "bad_offset" };
  if (b.confirm !== undefined && b.confirm !== "all") return { ok: false, error: "bad_confirm" };

  if (PICK_REQUIRED.has(mode) && !pick) return { ok: false, error: "pick_required" };
  if (pick && !PICK_ALLOWED.has(mode)) return { ok: false, error: "pick_not_used" };
  if (b.confirm !== undefined && mode !== "restore") return { ok: false, error: "confirm_not_used" };
  if (mode === "restore" && !pick && b.confirm !== "all") return { ok: false, error: "pick_or_confirm_required" };
  if (mode === "restore" && pick && b.confirm !== undefined) return { ok: false, error: "pick_and_confirm" };
  if (b.apply !== undefined && !WRITING_MODES.has(mode)) return { ok: false, error: "apply_not_used" };
  if (b.allowMissingPhoto !== undefined && mode !== "copy") return { ok: false, error: "allow_missing_photo_not_used" };
  if (b.offset !== undefined && mode !== "selfcheck" && mode !== "writecheck") return { ok: false, error: "offset_not_used" };
  if (b.baseline !== undefined && (mode !== "selfcheck" || pick !== "synthetic")) return { ok: false, error: "baseline_not_used" };

  return {
    ok: true,
    body: {
      mode,
      pick,
      limit: (b.limit as number | undefined) ?? DEFAULT_LIMIT,
      offset: (b.offset as number | undefined) ?? 0,
      apply: b.apply === true,
      allowMissingPhoto: b.allowMissingPhoto === true,
      confirm: b.confirm === "all" ? "all" : undefined,
      baseline: b.baseline === true,
    },
  };
}

// ── Dependencies ─────────────────────────────────────────────────────────────

/** Just the read the module needs (the route passes `operationalClient` and `rawIntegrityClient`). */
export interface MigrationReader {
  fetch(query: string, params?: Record<string, unknown>): Promise<unknown>;
}
export interface MigrationPatch {
  ifRevisionId(rev: string): MigrationPatch;
  set(values: Record<string, unknown>): MigrationPatch;
  unset(paths: string[]): MigrationPatch;
}
export interface MigrationTx {
  create(doc: Record<string, unknown> & { _id: string; _type: string }): MigrationTx;
  patch(id: string, build: (p: MigrationPatch) => MigrationPatch): MigrationTx;
  delete(id: string): MigrationTx;
  commit(): Promise<unknown>;
}
export interface MigrationWriter {
  transaction(): MigrationTx;
}

export interface MigrationDeps {
  /** Tokened, `perspective: "published"`: every member, profile, photo and backup read (§7). */
  read: MigrationReader;
  /** Tokened, `perspective: "raw"`: draft counts and the reference check that must see drafts. */
  raw: MigrationReader;
  write: MigrationWriter;
  /** The photo writer's own resize (`prepareMemberPhoto`), so a copied photo is stored exactly as an upload is. */
  preparePhoto(input: Buffer): Promise<PreparedMemberPhoto>;
  /** The bytes of a Sanity CDN asset; throws when they cannot be fetched. */
  fetchBytes(url: string): Promise<Uint8Array>;
  /** The HTTP status of a server-side GET of a Sanity CDN URL (purge's check that a deleted asset is gone). */
  fetchStatus(url: string): Promise<number>;
  env: Readonly<Record<string, string | undefined>>;
  now(): Date;
  /** In [0, 1): the batch's copy order (§7 step 3). */
  random(): number;
  projectId: string;
  dataset: string;
  /**
   * `writecheck` and `selfcheck` (§7): they run the app's REAL read paths and the real writer helper, which
   * import the Sanity clients themselves, so they live in `memberPrivateChecks.ts` and the route passes
   * them in. Kept out of this module so it stays client-free and its tests stay light. Absent: 501.
   */
  checks?: MemberChecks;
}

export interface MemberChecks {
  writecheck(body: MigrationBody, deps: MigrationDeps): Promise<MigrationAnswer>;
  selfcheck(body: MigrationBody, deps: MigrationDeps): Promise<MigrationAnswer>;
}

// ── Answers ──────────────────────────────────────────────────────────────────

/** A JSON answer: counts, booleans, the mode's own name and refusal codes. Never an id or a value. */
export type AnswerValue = number | boolean | string | Record<string, number>;
export interface MigrationAnswer {
  status: number;
  body: Record<string, AnswerValue>;
}

/** Per-member problems counted by reason (§7). */
export class Problems {
  private readonly counts: Record<string, number> = {};
  add(reason: string): void {
    this.counts[reason] = (this.counts[reason] ?? 0) + 1;
  }
  get total(): number {
    return Object.values(this.counts).reduce((a, b) => a + b, 0);
  }
  toJSON(): Record<string, number> {
    return { ...this.counts };
  }
}

export const refuse = (mode: MigrationMode, refused: string, extra: Record<string, AnswerValue> = {}): MigrationAnswer => ({
  status: 409,
  body: { ok: false, mode, refused, ...extra },
});

// ── Ids ──────────────────────────────────────────────────────────────────────

/** Sanity's id rule (letters, digits, `.`, `_`, `-`; at most 128). The fake lake would not reject a bad one. */
export const SANITY_ID_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;

export const LEGACY_PROPOSAL_PREFIX = "setlistProposal.legacy.";
export const MEMBER_PRIVATE_BACKUP_ARCHIVE_INFIX = ".restored.";
export const SYNTHETIC_MEMBER_ID = "member-dev-verify";
export const SERVICE_ACCOUNT_ID = "service-account-claude";
const PROPOSAL_TYPE = "setlistProposal";
const IMAGE_ASSET_TYPE = "sanity.imageAsset";

function minted(id: string): string {
  if (!SANITY_ID_RE.test(id)) throw new Error("member private migration: an id it would mint is not a valid Sanity id");
  return id;
}

export function legacyProposalId(rootId: string): string {
  return minted(`${LEGACY_PROPOSAL_PREFIX}${rootId}`);
}

/** The restore time in digits only (`YYYYMMDDHHmmssSSS`): an ISO time's `:` is not allowed in a Sanity id (§6). */
export function restoreStamp(at: Date): string {
  return at.toISOString().replace(/\D/g, "").slice(0, 17);
}

export function archivedBackupId(memberId: string, at: Date): string {
  return minted(`${memberPrivateBackupId(memberId)}${MEMBER_PRIVATE_BACKUP_ARCHIVE_INFIX}${restoreStamp(at)}`);
}

/** Every id this module mints for one member, so the id-shape test covers the same code that writes. */
export function mintedMemberIds(memberId: string, at: Date): string[] {
  return [
    minted(memberPrivateId(memberId)),
    minted(memberPhotoId(memberId)),
    minted(memberPrivateBackupId(memberId)),
    archivedBackupId(memberId, at),
  ];
}

// ── The stored state ─────────────────────────────────────────────────────────

export type Doc = Record<string, unknown> & { _id: string; _rev: string; _type?: string };

export interface PhotoMeta {
  _id: string;
  _rev: string;
  key?: string;
  sha256?: string;
  updatedAt?: string;
}

export interface BackupDoc extends Doc {
  memberId?: string;
  takenAt?: string;
  sourceRev?: string;
  snapshot?: string;
}

export interface MigrationState {
  /** Root-id `teamMembers` documents (the published member or stub), by id. */
  members: Map<string, Doc>;
  /** `memberPrivate.<id>` by member id. */
  profiles: Map<string, Doc>;
  /** Profiles whose member is gone. */
  orphanProfiles: number;
  photos: Map<string, PhotoMeta>;
  /** The current backup `memberPrivateBackup.<id>`, by member id. */
  backups: Map<string, BackupDoc>;
  /** Every backup, archived ones included (purge reads the photos they name). */
  allBackups: BackupDoc[];
}

const MEMBERS_QUERY = `*[_type == "teamMembers"]`;
const PROFILES_QUERY = `*[_type == "${MEMBER_PRIVATE_TYPE}"]`;
// Never `data`: a photo's bytes stay out of every read but the photo route's.
const PHOTOS_QUERY = `*[_type == "${MEMBER_PHOTO_TYPE}"]{_id, _rev, key, sha256, updatedAt}`;
const BACKUPS_QUERY = `*[_type == "${MEMBER_PRIVATE_BACKUP_TYPE}"]{_id, _rev, _createdAt, memberId, takenAt, sourceRev, snapshot}`;
// `string::startsWith`, not `path()`, whose groq-js behaviour differs from the Content Lake (ADR-0081).
const MEMBER_DRAFTS_QUERY = `count(*[_type == "teamMembers" && (string::startsWith(_id, "drafts.") || string::startsWith(_id, "versions."))])`;

const idAfter = (prefix: string, id: string): string | null => {
  if (!id.startsWith(prefix)) return null;
  const rest = id.slice(prefix.length);
  return rest && !rest.includes(".") ? rest : null;
};

export async function loadState(read: MigrationReader): Promise<MigrationState> {
  const [members, profiles, photos, backups] = (await Promise.all([
    read.fetch(MEMBERS_QUERY),
    read.fetch(PROFILES_QUERY),
    read.fetch(PHOTOS_QUERY),
    read.fetch(BACKUPS_QUERY),
  ])) as [Doc[], Doc[], PhotoMeta[], BackupDoc[]];
  const state: MigrationState = {
    members: new Map(),
    profiles: new Map(),
    orphanProfiles: 0,
    photos: new Map(),
    backups: new Map(),
    allBackups: backups ?? [],
  };
  // Member ids are root ids; a dotted `teamMembers` id is a draft or a release version, never a member.
  for (const m of members ?? []) if (!m._id.includes(".")) state.members.set(m._id, m);
  for (const p of profiles ?? []) {
    const id = idAfter(`${MEMBER_PRIVATE_TYPE}.`, p._id);
    if (!id) continue;
    if (state.members.has(id)) state.profiles.set(id, p);
    else state.orphanProfiles++;
  }
  for (const p of photos ?? []) {
    const id = idAfter(`${MEMBER_PHOTO_TYPE}.`, p._id);
    if (id) state.photos.set(id, p);
  }
  for (const b of backups ?? []) {
    const id = idAfter(`${MEMBER_PRIVATE_BACKUP_TYPE}.`, b._id);
    if (id) state.backups.set(id, b);
  }
  return state;
}

/**
 * One member's three documents as stored, re-read after each probe write of `writecheck` (§7): the
 * root-id member (or stub), the profile and the photo's metadata (never its bytes).
 */
export interface MemberDocs {
  stub: Doc | null;
  profile: Doc | null;
  photo: PhotoMeta | null;
}

export async function loadMemberDocs(read: MigrationReader, memberId: string): Promise<MemberDocs> {
  const [docs, photo] = (await Promise.all([
    read.fetch(`*[_id in $ids]`, { ids: [memberId, memberPrivateId(memberId)] }),
    read.fetch(`*[_id == $id][0]{_id, _rev, key, sha256, updatedAt}`, { id: memberPhotoId(memberId) }),
  ])) as [Doc[], PhotoMeta | null];
  const byDocId = new Map((docs ?? []).map((d) => [d._id, d]));
  const stub = byDocId.get(memberId);
  const profile = byDocId.get(memberPrivateId(memberId));
  return {
    stub: stub && stub._type === "teamMembers" ? stub : null,
    profile: profile && profile._type === MEMBER_PRIVATE_TYPE ? profile : null,
    photo: photo && typeof photo._id === "string" ? photo : null,
  };
}

export const isMoved = (s: MigrationState, id: string) => s.profiles.has(id);
/** A member created private in R1 (I6): moved, with no backup to compare or restore from. */
const isCreatedPrivate = (s: MigrationState, id: string) => isMoved(s, id) && !s.backups.has(id);

/** A member's data fields: every key but the system ones and the stub's own field. */
export function memberDataKeys(doc: Record<string, unknown>): string[] {
  return Object.keys(doc).filter((k) => !k.startsWith("_") && k !== STUB_FIELD);
}
/** A profile's data fields: every key but the system ones, `memberId` and `photo`. */
function profileDataKeys(doc: Record<string, unknown>): string[] {
  return Object.keys(doc).filter((k) => !k.startsWith("_") && k !== "memberId" && k !== "photo");
}
/** The leftovers of a moved member: any field on the stub but `privateSince` (I1). */
const leftoverKeys = (stub: Doc) => memberDataKeys(stub);

function canon(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) out[k] = canon((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}
/** Deep equality on the JSON value (§7 verify). `undefined` only equals itself. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === undefined || b === undefined) return a === b;
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
}

export function parseSnapshot(b: BackupDoc | undefined): Record<string, unknown> | null {
  if (!b || typeof b.snapshot !== "string") return null;
  try {
    const v = JSON.parse(b.snapshot) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function assetRef(photo: unknown): string | null {
  const ref = (photo as { asset?: { _ref?: unknown } } | null | undefined)?.asset?._ref;
  return typeof ref === "string" && ref ? ref : null;
}

const hasDeviceTokens = (doc: Record<string, unknown>) => doc.deviceTokens !== undefined;

// ── Pick ─────────────────────────────────────────────────────────────────────

/** `K = HMAC-SHA256(MEMBER_PHOTO_URL_SECRET, "batch3-draw-key")`: a key for this draw only (§7). */
export function batch3DrawKey(env: Readonly<Record<string, string | undefined>>): Buffer | null {
  const secret = env.MEMBER_PHOTO_URL_SECRET;
  if (!secret || Buffer.byteLength(secret, "utf8") < MIN_PHOTO_SECRET_BYTES) return null;
  return createHmac("sha256", secret).update("batch3-draw-key").digest();
}

/** The four kinds of §7 step 3, in order. */
export const BATCH3_KINDS = ["worshipWithEmailAvailabilityPhoto", "kidsOrJovenesNotWorship", "disabled", "admin"] as const;
const BATCH3_OTHERS = 4;

function kindsOf(src: Record<string, unknown>): Set<(typeof BATCH3_KINDS)[number]> {
  const out = new Set<(typeof BATCH3_KINDS)[number]>();
  const ministries = normalizeMinistries(src.ministries);
  const worship = ministries.includes("worship");
  const hasPhoto = Boolean(src.profilePhoto) || Boolean(src.photo);
  const hasEmail = typeof src.email === "string" && src.email.trim() !== "";
  const hasDays = Array.isArray(src.unavailableDates) && src.unavailableDates.length > 0;
  if (worship && src.disabled !== true && hasEmail && hasDays && hasPhoto) out.add("worshipWithEmailAvailabilityPhoto");
  if (!worship && (ministries.includes("kids") || ministries.includes("jovenes"))) out.add("kidsOrJovenesNotWorship");
  if (src.disabled === true) out.add("disabled");
  if (src.role === "admin") out.add("admin");
  return out;
}

/**
 * The data a member's kind is read from. Once copied, the backup snapshot (the member as it was
 * read for the copy), so an edit made after the copy cannot change the draw; before, the profile or
 * the member by I2. Either way the same values the dry run saw, whatever the moved state.
 */
function kindSource(s: MigrationState, id: string): Record<string, unknown> {
  return parseSnapshot(s.backups.get(id)) ?? s.profiles.get(id) ?? s.members.get(id) ?? {};
}

/**
 * The batch of §7 step 3: over every member but the bot, the service account and members created
 * private, ordered by `HMAC-SHA256(K, _id)`; for each kind the first member of that kind not yet
 * taken, then the first four others. The key is secret, so the order cannot be recomputed from the
 * public stubs and nobody can tell the four kinds from the four others.
 */
export function drawBatch3(s: MigrationState, key: Buffer): { ids: string[]; kindsMissing: number } {
  const pool = [...s.members.keys()]
    .filter((id) => id !== SYNTHETIC_MEMBER_ID && id !== SERVICE_ACCOUNT_ID && !isCreatedPrivate(s, id))
    .map((id) => ({ id, score: createHmac("sha256", key).update(id).digest("hex") }))
    .sort((a, b) => (a.score < b.score ? -1 : a.score > b.score ? 1 : 0))
    .map((x) => x.id);
  const taken: string[] = [];
  let kindsMissing = 0;
  for (const kind of BATCH3_KINDS) {
    const hit = pool.find((id) => !taken.includes(id) && kindsOf(kindSource(s, id)).has(kind));
    if (hit) taken.push(hit);
    else kindsMissing++;
  }
  taken.push(...pool.filter((id) => !taken.includes(id)).slice(0, BATCH3_OTHERS));
  return { ids: taken, kindsMissing };
}

export type Group = { ok: true; ids: string[]; kindsMissing: number } | { ok: false; refused: string };

export function resolveGroup(pick: MigrationPick, s: MigrationState, env: MigrationDeps["env"]): Group {
  if (pick === "synthetic") {
    return s.members.has(SYNTHETIC_MEMBER_ID) ? { ok: true, ids: [SYNTHETIC_MEMBER_ID], kindsMissing: 0 } : { ok: false, refused: "group_empty" };
  }
  if (pick === "everyone") {
    const ids = [...s.members.keys()].sort(byId);
    return ids.length ? { ok: true, ids, kindsMissing: 0 } : { ok: false, refused: "group_empty" };
  }
  const key = batch3DrawKey(env);
  if (!key) return { ok: false, refused: "draw_key_missing" };
  const { ids, kindsMissing } = drawBatch3(s, key);
  return ids.length ? { ok: true, ids, kindsMissing } : { ok: false, refused: "group_empty" };
}

/**
 * The member ids a `pick` names right now, for the tests (batch stability) and the later
 * `selfcheck`. Never put into an answer: the answers carry counts only.
 */
export async function loadPickGroup(pick: MigrationPick, deps: Pick<MigrationDeps, "read" | "env">): Promise<Group> {
  return resolveGroup(pick, await loadState(deps.read), deps.env);
}

/** Code-point order, as GROQ's `order(_id asc)`. */
export const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function shuffle<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// ── Time budget ──────────────────────────────────────────────────────────────

/** Stop starting new members past this, inside the route's `maxDuration = 60`. */
export const TIME_BUDGET_MS = 45_000;

export function budget(deps: MigrationDeps): () => boolean {
  const start = deps.now().getTime();
  return () => deps.now().getTime() - start > TIME_BUDGET_MS;
}

// ── Commit ───────────────────────────────────────────────────────────────────

async function commitCounted(tx: MigrationTx, problems: Problems): Promise<boolean> {
  try {
    await tx.commit();
    return true;
  } catch (err) {
    problems.add(sanityConflictKind(err) ? "conflict" : "commitFailed");
    return false;
  }
}

/** A real operation under `ifRevisionId`, then the delete: the delete fails if the document changed. */
function pinnedDelete(tx: MigrationTx, id: string, rev: string, at: string): MigrationTx {
  return tx.patch(id, (p) => p.ifRevisionId(rev).set({ migrationRetiredAt: at })).delete(id);
}

/** A document's stored fields for a copy under a new id: everything but the revision and the update time. */
function contentOf(doc: Doc): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc)) if (k !== "_id" && k !== "_rev" && k !== "_updatedAt") out[k] = v;
  return out;
}

// ── The two root documents that move with `everyone` (§3, §7) ────────────────

type RootDocs = { solverRoot: Doc | null; solverRules: Doc | null; rootProposals: Doc[]; legacyProposals: Doc[] };

const SOLVER_DOCS_QUERY = `*[_id in $ids]`;
const PROPOSALS_QUERY = `*[_type == "${PROPOSAL_TYPE}"]`;

async function loadRootDocs(read: MigrationReader): Promise<RootDocs> {
  const [solver, proposals] = (await Promise.all([
    read.fetch(SOLVER_DOCS_QUERY, { ids: [SOLVER_CONFIG_DOC_ID, SOLVER_CONFIG_RULES_ID] }),
    read.fetch(PROPOSALS_QUERY),
  ])) as [Doc[], Doc[]];
  return {
    solverRoot: (solver ?? []).find((d) => d._id === SOLVER_CONFIG_DOC_ID) ?? null,
    solverRules: (solver ?? []).find((d) => d._id === SOLVER_CONFIG_RULES_ID) ?? null,
    rootProposals: (proposals ?? []).filter((d) => !d._id.includes(".")),
    legacyProposals: (proposals ?? []).filter((d) => idAfter(LEGACY_PROPOSAL_PREFIX, d._id) !== null),
  };
}

interface RootMoveReport {
  solverConfigMoved: number;
  legacyProposalsMoved: number;
}

/**
 * `copy` with `everyone`: `solverConfig` → `solverConfig.rules` and each root-id proposal →
 * `setlistProposal.legacy.<id>`, each in one transaction that creates the copy and deletes the old id
 * under its `_rev` (a rules writer holding that revision fails and re-reads, §9). A proposal keeps its
 * `_createdAt`, because readers pick a role's first proposal by it; `legacyCreatedAt` records the
 * original so `verify` can tell whether the Content Lake kept it (§3).
 */
async function moveRootDocsForward(deps: MigrationDeps, apply: boolean, problems: Problems, at: string): Promise<RootMoveReport> {
  const docs = await loadRootDocs(deps.read);
  const out: RootMoveReport = { solverConfigMoved: 0, legacyProposalsMoved: 0 };
  if (docs.solverRoot && docs.solverRules) problems.add("solverConfigBothIds");
  else if (docs.solverRoot) {
    const root = docs.solverRoot;
    const tx = pinnedDelete(deps.write.transaction().create({ ...contentOf(root), _id: minted(SOLVER_CONFIG_RULES_ID), _type: String(root._type) }), root._id, root._rev, at);
    if (!apply || (await commitCounted(tx, problems))) out.solverConfigMoved++;
  }
  for (const p of docs.rootProposals) {
    const target = legacyProposalId(p._id);
    if (docs.legacyProposals.some((l) => l._id === target)) {
      problems.add("legacyProposalBothIds");
      continue;
    }
    const doc = { ...contentOf(p), _id: target, _type: String(p._type), legacyCreatedAt: p._createdAt };
    const tx = pinnedDelete(deps.write.transaction().create(doc), p._id, p._rev, at);
    if (!apply || (await commitCounted(tx, problems))) out.legacyProposalsMoved++;
  }
  return out;
}

/** `restore` with `confirm: "all"`: both moves back, because code below R1 reads only the old ids (§7). */
async function moveRootDocsBack(deps: MigrationDeps, apply: boolean, problems: Problems, at: string): Promise<RootMoveReport> {
  const docs = await loadRootDocs(deps.read);
  const out: RootMoveReport = { solverConfigMoved: 0, legacyProposalsMoved: 0 };
  if (docs.solverRoot && docs.solverRules) problems.add("solverConfigBothIds");
  else if (docs.solverRules) {
    const rules = docs.solverRules;
    const tx = pinnedDelete(deps.write.transaction().create({ ...contentOf(rules), _id: SOLVER_CONFIG_DOC_ID, _type: String(rules._type) }), rules._id, rules._rev, at);
    if (!apply || (await commitCounted(tx, problems))) out.solverConfigMoved++;
  }
  for (const l of docs.legacyProposals) {
    const rootId = idAfter(LEGACY_PROPOSAL_PREFIX, l._id) as string;
    if (docs.rootProposals.some((p) => p._id === rootId)) {
      problems.add("legacyProposalBothIds");
      continue;
    }
    const { legacyCreatedAt, ...content } = contentOf(l);
    const createdAt = typeof legacyCreatedAt === "string" ? legacyCreatedAt : l._createdAt;
    const doc = { ...content, _id: rootId, _type: String(l._type), ...(createdAt ? { _createdAt: createdAt } : {}) };
    const tx = pinnedDelete(deps.write.transaction().create(doc), l._id, l._rev, at);
    if (!apply || (await commitCounted(tx, problems))) out.legacyProposalsMoved++;
  }
  return out;
}

// ── Modes ────────────────────────────────────────────────────────────────────

/** A 1024×16 PNG: `sharpcheck` resizes it through the photo writer's own call; 512×8 JPEG comes back. */
export const SHARPCHECK_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAABAAAAAAQCAIAAAAH5ppcAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAZElEQVR42u3XQQ0AAAjEsJODJtQhFR2EJlWw31I9AADAE5EAAAAMAAAAYAAAAAADAAAAGAAAAMAAAAAABgAAADAAAACAAQAAAAwAAABgAAAAAAMAAAAGAAAAMAAAAIABAAAA7ljIMoQ5DgQf/gAAAABJRU5ErkJggg==";

/** Width and height from a JPEG's frame header, or null. */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const marker = bytes[i + 1];
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    // SOF0-SOF15, minus DHT (C4), JPG (C8) and DAC (CC), carry the frame size.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (bytes[i + 5] << 8) | bytes[i + 6], width: (bytes[i + 7] << 8) | bytes[i + 8] };
    }
    i += 2 + len;
  }
  return null;
}

async function runSharpcheck(deps: MigrationDeps): Promise<MigrationAnswer> {
  try {
    const out = await deps.preparePhoto(Buffer.from(SHARPCHECK_PNG_BASE64, "base64"));
    const bytes = Buffer.from(out.data, "base64");
    const size = jpegSize(bytes);
    return {
      status: 200,
      body: {
        ok: Boolean(size) && size!.width === 512 && size!.height === 8,
        mode: "sharpcheck",
        jpeg: out.contentType === "image/jpeg" && Boolean(size),
        width: size?.width ?? 0,
        height: size?.height ?? 0,
        bytes: bytes.length,
      },
    };
  } catch {
    return { status: 500, body: { ok: false, mode: "sharpcheck", jpeg: false, width: 0, height: 0, bytes: 0 } };
  }
}

const UNREFERENCED_ASSETS_QUERY = `*[_type == "${IMAGE_ASSET_TYPE}" && count(*[references(^._id)]) == 0]{_id, url}`;
const ASSET_IDS_QUERY = `*[_type == "${IMAGE_ASSET_TYPE}"]._id`;

/** Asset ids that some backup snapshot (current or archived) names as a member's `profilePhoto`, with whose. */
function snapshotPhotoAssets(s: MigrationState): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const b of s.allBackups) {
    const snap = parseSnapshot(b);
    const ref = snap ? assetRef(snap.profilePhoto) : null;
    if (!ref) continue;
    const memberId = typeof snap!._id === "string" ? snap!._id : String(b.memberId ?? "");
    const set = out.get(ref) ?? new Set<string>();
    set.add(memberId);
    out.set(ref, set);
  }
  return out;
}

async function runPlan(deps: MigrationDeps): Promise<MigrationAnswer> {
  const s = await loadState(deps.read);
  const [drafts, unreferenced, roots] = await Promise.all([
    deps.raw.fetch(MEMBER_DRAFTS_QUERY) as Promise<number>,
    deps.raw.fetch(UNREFERENCED_ASSETS_QUERY) as Promise<{ _id: string }[]>,
    loadRootDocs(deps.read),
  ]);
  const ids = [...s.members.keys()];
  const moved = ids.filter((id) => isMoved(s, id));
  const named = snapshotPhotoAssets(s);
  return {
    status: 200,
    body: {
      ok: true,
      mode: "plan",
      membersTotal: ids.length,
      moved: moved.length,
      notMoved: ids.length - moved.length,
      createdPrivate: ids.filter((id) => isCreatedPrivate(s, id)).length,
      // The rollback rule's number (§5): with any profile, no code below R1 may serve this dataset.
      memberPrivateDocs: s.profiles.size + s.orphanProfiles,
      memberDrafts: Number(drafts) || 0,
      leftovers: moved.filter((id) => leftoverKeys(s.members.get(id)!).length > 0).length,
      orphanProfiles: s.orphanProfiles,
      deviceTokens: ids.filter((id) => hasDeviceTokens(s.profiles.get(id) ?? s.members.get(id)!)).length,
      photoMoved: moved.filter((id) => Boolean(s.profiles.get(id)!.photo)).length,
      photoNotMoved: ids.filter((id) => !isMoved(s, id) && assetRef(s.members.get(id)!.profilePhoto)).length,
      memberPhotoDocs: s.photos.size,
      backups: s.backups.size,
      archivedBackups: s.allBackups.length - s.backups.size,
      unreferencedImageAssets: (unreferenced ?? []).length,
      unreferencedSnapshotNamed: (unreferenced ?? []).filter((a) => named.has(a._id)).length,
      solverConfigRootExists: Boolean(roots.solverRoot),
      solverConfigRulesExists: Boolean(roots.solverRules),
      rootProposals: roots.rootProposals.length,
      legacyProposals: roots.legacyProposals.length,
    },
  };
}

/** The profile a copy creates: every data field of the member, `profilePhoto` → `photo` (§3). */
function profileFor(memberId: string, member: Doc, photo: { key: string; sha256: string; updatedAt: string } | null) {
  const doc: Record<string, unknown> & { _id: string; _type: string } = {
    _id: minted(memberPrivateId(memberId)),
    _type: MEMBER_PRIVATE_TYPE,
    memberId,
  };
  for (const k of memberDataKeys(member)) {
    if (k === "profilePhoto" || k === "deviceTokens") continue;
    doc[k] = member[k];
  }
  if (photo) doc.photo = photo;
  return doc;
}

async function runCopy(body: MigrationBody, deps: MigrationDeps): Promise<MigrationAnswer> {
  const s = await loadState(deps.read);
  const group = resolveGroup(body.pick!, s, deps.env);
  if (!group.ok) return refuse("copy", group.refused);
  const problems = new Problems();
  const at = deps.now();
  // One stamp for the whole call, so the stubs' timestamps do not single anyone out (§7 step 3).
  const stamp = at.toISOString();
  const notMoved = group.ids.filter((id) => !isMoved(s, id)).sort(byId);
  let take = notMoved.slice(0, body.limit);
  if (body.pick === "batch3") take = shuffle(take, deps.random);

  const refs = take.map((id) => assetRef(s.members.get(id)!.profilePhoto)).filter((r): r is string => Boolean(r));
  const assets = refs.length
    ? new Map(((await deps.read.fetch(`*[_type == "${IMAGE_ASSET_TYPE}" && _id in $ids]{_id, url}`, { ids: refs })) as { _id: string; url?: string }[]).map((a) => [a._id, a.url]))
    : new Map<string, string | undefined>();

  const over = budget(deps);
  let moved = 0;
  let photosCreated = 0;
  let photosReplaced = 0;
  let photosKept = 0;
  let copiedWithoutPhoto = 0;
  let timeBudgetHit = false;
  for (const id of take) {
    if (over()) {
      timeBudgetHit = true;
      break;
    }
    const member = s.members.get(id)!;
    if (hasDeviceTokens(member)) {
      problems.add("deviceTokens");
      continue;
    }
    if (s.backups.has(id)) {
      problems.add("backupExists");
      continue;
    }
    const ref = assetRef(member.profilePhoto);
    let prepared: PreparedMemberPhoto | null = null;
    let photoFailed = false;
    if (ref) {
      try {
        const url = assets.get(ref);
        if (!url) throw new Error("no asset url");
        prepared = await deps.preparePhoto(Buffer.from(await deps.fetchBytes(url)));
      } catch {
        photoFailed = true;
      }
    }
    if (photoFailed && !body.allowMissingPhoto) {
      problems.add("photoNotFetchable");
      continue;
    }
    const existingPhoto = s.photos.get(id);
    const updatedAt = stamp;
    let tx = deps.write.transaction();
    let photo: { key: string; sha256: string; updatedAt: string } | null = null;
    let photoKind: "created" | "replaced" | "kept" | null = null;
    if (prepared) {
      photo = { key: prepared.key, sha256: prepared.sha256, updatedAt };
      const bytes = { key: prepared.key, contentType: prepared.contentType, data: prepared.data, sha256: prepared.sha256, updatedAt };
      if (existingPhoto) {
        // A member restored earlier: the photo document stayed (§6); replace it under its revision.
        tx = tx.patch(existingPhoto._id, (p) => p.ifRevisionId(existingPhoto._rev).set(bytes));
        photoKind = "replaced";
      } else {
        tx = tx.create({ _id: minted(memberPhotoId(id)), _type: MEMBER_PHOTO_TYPE, memberId: id, ...bytes });
        photoKind = "created";
      }
    } else if (existingPhoto && existingPhoto.key && existingPhoto.sha256) {
      // Restored after `purge`: the photo document is the only copy left; keep it and point at it.
      photo = { key: existingPhoto.key, sha256: existingPhoto.sha256, updatedAt: existingPhoto.updatedAt ?? updatedAt };
      photoKind = "kept";
    }
    tx = tx
      .create(profileFor(id, member, photo))
      .create({
        _id: minted(memberPrivateBackupId(id)),
        _type: MEMBER_PRIVATE_BACKUP_TYPE,
        memberId: id,
        takenAt: stamp,
        sourceRev: member._rev,
        snapshot: JSON.stringify(member),
      })
      .patch(id, (p) => p.ifRevisionId(member._rev).set({ [STUB_FIELD]: stamp }));
    if (body.apply && !(await commitCounted(tx, problems))) continue;
    moved++;
    if (photoKind === "created") photosCreated++;
    if (photoKind === "replaced") photosReplaced++;
    if (photoKind === "kept") photosKept++;
    if (photoFailed) copiedWithoutPhoto++;
  }

  const roots = body.pick === "everyone" ? await moveRootDocsForward(deps, body.apply, problems, stamp) : { solverConfigMoved: 0, legacyProposalsMoved: 0 };
  return {
    status: 200,
    body: {
      ok: true,
      mode: "copy",
      apply: body.apply,
      groupSize: group.ids.length,
      batch3KindsMissing: group.kindsMissing,
      notMovedBefore: notMoved.length,
      attempted: take.length,
      // `moved` is what the workflow loops on: always 0 on a dry run.
      moved: body.apply ? moved : 0,
      wouldMove: body.apply ? 0 : moved,
      notMovedAfter: body.apply ? notMoved.length - moved : notMoved.length,
      photosCreated,
      photosReplaced,
      photosKept,
      copiedWithoutPhoto,
      solverConfigMoved: roots.solverConfigMoved,
      legacyProposalsMoved: roots.legacyProposalsMoved,
      timeBudgetHit,
      problemsTotal: problems.total,
      problems: problems.toJSON(),
    },
  };
}

interface MemberCompare {
  fieldsEqual: boolean;
  photoDiffers: boolean;
  photoAbsent: boolean;
  leftovers: number;
  leftoverDiffers: boolean;
}

/** One moved member against its current backup (§7 verify). Null when there is no backup to compare. */
function compareMember(s: MigrationState, id: string): MemberCompare | null {
  const snap = parseSnapshot(s.backups.get(id));
  if (!snap) return null;
  const profile = s.profiles.get(id)!;
  const stub = s.members.get(id)!;
  const snapKeys = memberDataKeys(snap).filter((k) => k !== "profilePhoto");
  const keys = new Set([...snapKeys, ...profileDataKeys(profile)]);
  const fieldsEqual = [...keys].every((k) => sameValue(profile[k], snap[k]));
  const photo = profile.photo as { key?: string; sha256?: string } | undefined;
  const doc = s.photos.get(id);
  const photoDiffers = Boolean(photo) && (!doc || doc.sha256 !== photo!.sha256 || doc.key !== photo!.key);
  const photoAbsent = Boolean(assetRef(snap.profilePhoto)) && !photo;
  const left = leftoverKeys(stub);
  const leftoverDiffers = left.some((k) => !sameValue(stub[k], snap[k]));
  return { fieldsEqual, photoDiffers, photoAbsent, leftovers: left.length, leftoverDiffers };
}

async function runVerify(body: MigrationBody, deps: MigrationDeps): Promise<MigrationAnswer> {
  const s = await loadState(deps.read);
  const group = resolveGroup(body.pick!, s, deps.env);
  if (!group.ok) return refuse("verify", group.refused);
  const notMoved = group.ids.filter((id) => !isMoved(s, id)).length;
  if (notMoved) return refuse("verify", "group_not_moved", { groupSize: group.ids.length, notMoved });
  let createdPrivate = 0;
  let checked = 0;
  let equal = 0;
  let profileDiffers = 0;
  let profileDiffersAfterEdit = 0;
  let photoDiffers = 0;
  let photoAbsent = 0;
  let leftoverMembers = 0;
  let leftoverDiffers = 0;
  for (const id of group.ids) {
    const c = compareMember(s, id);
    if (!c) {
      createdPrivate++;
      continue;
    }
    checked++;
    if (c.fieldsEqual && !c.photoDiffers) equal++;
    if (!c.fieldsEqual) {
      profileDiffers++;
      const updated = s.profiles.get(id)!._updatedAt;
      const takenAt = s.backups.get(id)!.takenAt;
      if (typeof updated === "string" && typeof takenAt === "string" && updated > takenAt) profileDiffersAfterEdit++;
    }
    if (c.photoDiffers) photoDiffers++;
    if (c.photoAbsent) photoAbsent++;
    if (c.leftovers) leftoverMembers++;
    if (c.leftoverDiffers) leftoverDiffers++;
  }
  const roots = await loadRootDocs(deps.read);
  return {
    status: 200,
    body: {
      ok: leftoverDiffers === 0 && photoDiffers === 0,
      mode: "verify",
      groupSize: group.ids.length,
      batch3KindsMissing: group.kindsMissing,
      notMoved: 0,
      createdPrivate,
      checked,
      equal,
      profileDiffers,
      profileDiffersAfterEdit,
      photoDiffers,
      photoAbsent,
      leftoverMembers,
      // Must be 0 before `seal`: a write landed on the public document after the copy (I3).
      leftoverDiffers,
      solverConfigRootExists: Boolean(roots.solverRoot),
      solverConfigRulesExists: Boolean(roots.solverRules),
      rootProposals: roots.rootProposals.length,
      legacyProposals: roots.legacyProposals.length,
      // §3: whether the Content Lake kept the `_createdAt` the move gave each legacy proposal.
      legacyCreatedAtDiffers: roots.legacyProposals.filter((l) => typeof l.legacyCreatedAt === "string" && l.legacyCreatedAt !== l._createdAt).length,
    },
  };
}

async function runSeal(body: MigrationBody, deps: MigrationDeps): Promise<MigrationAnswer> {
  const s = await loadState(deps.read);
  const drafts = Number(await deps.raw.fetch(MEMBER_DRAFTS_QUERY)) || 0;
  if (drafts) return refuse("seal", "member_drafts", { memberDrafts: drafts });
  const group = resolveGroup(body.pick!, s, deps.env);
  if (!group.ok) return refuse("seal", group.refused);
  const notMoved = group.ids.filter((id) => !isMoved(s, id)).length;
  if (notMoved) return refuse("seal", "group_not_moved", { groupSize: group.ids.length, notMoved });
  const problems = new Problems();
  const over = budget(deps);
  let sealed = 0;
  let alreadySealed = 0;
  let timeBudgetHit = false;
  for (const id of group.ids) {
    const stub = s.members.get(id)!;
    const left = leftoverKeys(stub);
    if (!left.length) {
      alreadySealed++;
      continue;
    }
    if (over()) {
      timeBudgetHit = true;
      break;
    }
    if (hasDeviceTokens(stub)) {
      problems.add("deviceTokens");
      continue;
    }
    const snap = parseSnapshot(s.backups.get(id));
    if (!snap) {
      problems.add("noBackup");
      continue;
    }
    // Only values equal to the snapshot are removed, under the stub's current revision (§9).
    if (left.some((k) => !sameValue(stub[k], snap[k]))) {
      problems.add("leftoverDiffers");
      continue;
    }
    const tx = deps.write.transaction().patch(id, (p) => p.ifRevisionId(stub._rev).unset(left));
    if (body.apply && !(await commitCounted(tx, problems))) continue;
    sealed++;
  }
  return {
    status: 200,
    body: {
      ok: problems.total === 0,
      mode: "seal",
      apply: body.apply,
      groupSize: group.ids.length,
      batch3KindsMissing: group.kindsMissing,
      sealed: body.apply ? sealed : 0,
      wouldSeal: body.apply ? 0 : sealed,
      alreadySealed,
      timeBudgetHit,
      problemsTotal: problems.total,
      problems: problems.toJSON(),
    },
  };
}

async function runRestore(body: MigrationBody, deps: MigrationDeps): Promise<MigrationAnswer> {
  const s = await loadState(deps.read);
  const group = body.confirm === "all" ? resolveGroup("everyone", s, deps.env) : resolveGroup(body.pick!, s, deps.env);
  if (!group.ok) return refuse("restore", group.refused);
  const problems = new Problems();
  const at = deps.now();
  const stamp = at.toISOString();
  // Always from the start, like copy: the moved set shrinks as it works, so an offset would skip members.
  const stillMoved = group.ids.filter((id) => isMoved(s, id)).sort(byId);
  const take = stillMoved.slice(0, body.limit);
  const snapRefs = take.map((id) => assetRef(parseSnapshot(s.backups.get(id))?.profilePhoto)).filter((r): r is string => Boolean(r));
  const liveAssets = new Set(
    snapRefs.length ? ((await deps.read.fetch(`*[_type == "${IMAGE_ASSET_TYPE}" && _id in $ids]._id`, { ids: snapRefs })) as string[]) : [],
  );
  const over = budget(deps);
  let restored = 0;
  let photoReturned = 0;
  let photoAssetGone = 0;
  let photoDocKept = 0;
  let backupsArchived = 0;
  let noBackup = 0;
  let timeBudgetHit = false;
  for (const id of take) {
    if (over()) {
      timeBudgetHit = true;
      break;
    }
    const stub = s.members.get(id)!;
    const profile = s.profiles.get(id)!;
    const backup = s.backups.get(id);
    const snap = parseSnapshot(backup);
    // The values come from the profile, which holds any edit made after the copy (§6).
    const set: Record<string, unknown> = {};
    for (const k of profileDataKeys(profile)) set[k] = profile[k];
    // A leftover the profile no longer has is unset, so a value cleared after the copy does not come back.
    const unset = leftoverKeys(stub).filter((k) => !(k in set) && k !== "profilePhoto");
    unset.push(STUB_FIELD);
    const ref = assetRef(snap?.profilePhoto);
    let photoBack = false;
    if (ref && liveAssets.has(ref)) {
      set.profilePhoto = snap!.profilePhoto;
      photoBack = true;
    } else if ("profilePhoto" in stub) unset.push("profilePhoto");
    let tx = deps.write.transaction().patch(id, (p) => {
      let chain = p.ifRevisionId(stub._rev);
      if (Object.keys(set).length) chain = chain.set(set);
      return chain.unset(unset);
    });
    tx = pinnedDelete(tx, profile._id, profile._rev, stamp);
    if (backup) {
      // Archived, not deleted: a later copy writes a fresh backup and the old snapshot is still kept (§6).
      const { _id: _bid, _rev: _brev, ...content } = backup;
      void _bid;
      void _brev;
      tx = tx.create({ ...content, _id: archivedBackupId(id, at), _type: MEMBER_PRIVATE_BACKUP_TYPE, restoredAt: stamp });
      tx = pinnedDelete(tx, backup._id, backup._rev, stamp);
    }
    if (body.apply && !(await commitCounted(tx, problems))) continue;
    restored++;
    if (photoBack) photoReturned++;
    if (ref && !photoBack) photoAssetGone++;
    if (s.photos.has(id)) photoDocKept++;
    if (backup) backupsArchived++;
    else noBackup++;
  }
  let roots: RootMoveReport = { solverConfigMoved: 0, legacyProposalsMoved: 0 };
  let kidsPairsDotted = 0;
  if (body.confirm === "all") {
    roots = await moveRootDocsBack(deps, body.apply, problems, stamp);
    // §5 rollback rule: code below R1's phone door refuses these ids, so say how many there are.
    kidsPairsDotted = Number(await deps.read.fetch(`count(*[_type == "kidsPair" && string::startsWith(_id, "kidsPair.")])`)) || 0;
  }
  return {
    status: 200,
    body: {
      ok: problems.total === 0,
      mode: "restore",
      apply: body.apply,
      all: body.confirm === "all",
      groupSize: group.ids.length,
      batch3KindsMissing: group.kindsMissing,
      movedBefore: stillMoved.length,
      restored: body.apply ? restored : 0,
      wouldRestore: body.apply ? 0 : restored,
      // What the workflow loops on: 0 means the restore "has run" (§6).
      stillMoved: body.apply ? stillMoved.length - restored : stillMoved.length,
      // A restored member shows the snapshot's photo; a newer one stays in memberPhoto for the next copy (§6).
      photoReturned,
      photoAssetGone,
      photoDocKept,
      backupsArchived,
      createdPrivateRestored: noBackup,
      solverConfigMoved: roots.solverConfigMoved,
      legacyProposalsMoved: roots.legacyProposalsMoved,
      kidsPairsDotted,
      timeBudgetHit,
      problemsTotal: problems.total,
      problems: problems.toJSON(),
    },
  };
}

/** The CDN URL of an image asset id (`image-<hash>-<w>x<h>-<ext>`), for an asset whose document is gone. */
export function imageAssetCdnUrl(assetId: string, projectId: string, dataset: string): string | null {
  const m = /^image-([A-Za-z0-9]+)-(\d+x\d+)-([a-z0-9]+)$/.exec(assetId);
  if (!m || !/^[a-z0-9-]+$/.test(projectId) || !/^[a-z0-9_-]+$/.test(dataset)) return null;
  return `https://cdn.sanity.io/images/${projectId}/${dataset}/${m[1]}-${m[2]}.${m[3]}`;
}

async function runPurge(body: MigrationBody, deps: MigrationDeps): Promise<MigrationAnswer> {
  const s = await loadState(deps.read);
  const ids = [...s.members.keys()];
  const notMoved = ids.filter((id) => !isMoved(s, id)).length;
  const leftovers = ids.filter((id) => isMoved(s, id) && leftoverKeys(s.members.get(id)!).length > 0).length;
  // After step 6 only: every member moved and sealed, so no member document still names a photo asset.
  if (notMoved || leftovers) return refuse("purge", "not_sealed", { notMoved, leftovers });
  const [unreferenced, existing] = (await Promise.all([
    // Raw perspective: a draft that references an asset must keep it too.
    deps.raw.fetch(UNREFERENCED_ASSETS_QUERY),
    deps.read.fetch(ASSET_IDS_QUERY),
  ])) as [{ _id: string; url?: string }[], string[]];
  const named = snapshotPhotoAssets(s);
  const existingSet = new Set(existing ?? []);
  const candidates: { _id: string; url?: string }[] = [];
  let keptNoMemberPhoto = 0;
  let unreferencedNotNamed = 0;
  for (const a of unreferenced ?? []) {
    const owners = named.get(a._id);
    if (!owners) {
      // Old replaced photos no snapshot names, or anything else: left for Frank to decide (§7).
      unreferencedNotNamed++;
      continue;
    }
    // A member copied with allowMissingPhoto has no memberPhoto: this asset is their only photo.
    if ([...owners].some((m) => !s.photos.has(m))) {
      keptNoMemberPhoto++;
      continue;
    }
    candidates.push(a);
  }
  const problems = new Problems();
  const toCheck: string[] = [];
  // Assets a snapshot names whose document an earlier purge deleted: is the CDN still serving them?
  for (const ref of named.keys()) {
    if (existingSet.has(ref)) continue;
    const url = imageAssetCdnUrl(ref, deps.projectId, deps.dataset);
    if (url) toCheck.push(url);
  }
  let deleted = 0;
  if (body.apply) {
    for (const a of candidates) {
      if (!(await commitCounted(deps.write.transaction().delete(a._id), problems))) continue;
      deleted++;
      const url = a.url ?? imageAssetCdnUrl(a._id, deps.projectId, deps.dataset);
      if (url) toCheck.push(url);
    }
  }
  let cdn404 = 0;
  let cdnOther = 0;
  const statuses = await Promise.all(toCheck.map((u) => deps.fetchStatus(u).catch(() => 0)));
  for (const st of statuses) {
    if (st === 404) cdn404++;
    else cdnOther++;
  }
  return {
    status: 200,
    body: {
      ok: problems.total === 0,
      mode: "purge",
      apply: body.apply,
      unreferencedImageAssets: (unreferenced ?? []).length,
      wouldDelete: body.apply ? 0 : candidates.length,
      deleted,
      keptNoMemberPhoto,
      unreferencedNotNamed,
      cdnChecked: toCheck.length,
      cdn404,
      cdnOther,
      problemsTotal: problems.total,
      problems: problems.toJSON(),
    },
  };
}

const notWired = (mode: MigrationMode): MigrationAnswer => ({ status: 501, body: { ok: false, mode, error: "checks_not_wired" } });

/** Run one call of the migration route. The caller has checked the bearer and the environment. */
export async function runMigration(body: MigrationBody, deps: MigrationDeps): Promise<MigrationAnswer> {
  switch (body.mode) {
    case "sharpcheck":
      return runSharpcheck(deps);
    case "plan":
      return runPlan(deps);
    case "copy":
      return runCopy(body, deps);
    case "verify":
      return runVerify(body, deps);
    case "seal":
      return runSeal(body, deps);
    case "restore":
      return runRestore(body, deps);
    case "purge":
      return runPurge(body, deps);
    case "writecheck":
      return deps.checks ? deps.checks.writecheck(body, deps) : notWired(body.mode);
    case "selfcheck":
      return deps.checks ? deps.checks.selfcheck(body, deps) : notWired(body.mode);
    default:
      return { status: 501, body: { ok: false, mode: body.mode, error: "not_implemented" } };
  }
}
