// Static audit of protected-type query sites (Service Readiness A1 §1/§3, A2 §8/item 12).
//
// The protected service and coordination types must be read through the canonical operational
// clients (`sanity/lib/operationalClient`). This module statically detects every
// git-tracked query site that reads or writes a protected type through any other
// Sanity client, so a new direct read cannot land unnoticed.
//
// Detection deliberately covers three shapes, because a helper must not be able
// to evade the audit merely by omitting a type literal:
//   1. literal `_type` queries (`_type == "sunday_role"`, `_type in [...]`)
//   2. generic `_id`/reference queries whose projection consumes protected fields
//   3. mutation regions whose payload/branching names a protected type
// A generic `_id` read that projects ONLY `_type` is a defensive type-rejection
// guard: it is detected as its own kind and satisfied only by the separate,
// non-A2-owned guard exclusion registry.
//
// This module performs no I/O; the test supplies git-tracked paths and sources.

import { stripComments } from "../../scripts/lib/strip-comments.mjs";

export const PROTECTED_TYPES = [
  "sunday_role",
  "saturday_role",
  "special_role",
  "featuredSongs",
  // Deliberate stored typo (Saturday setlist). Never rename — it would orphan data.
  "saturdarSongs",
  "setlistProposal",
  "specialIdentityCoordinator",
  // Solver v3 C2 REC-9: the monthly eligibility record. Its ids are dotted (private), so a
  // read off a non-canonical client is the A2 failure; its one writer is the executor
  // (`PROTECTED_WRITE_EXECUTORS`).
  "fairnessMonth",
  // The availability proposals' records (ADR-0079): dotted (private) ids, read only through
  // `operationalClient`, written only by `availabilityFixCommit.ts`.
  "availabilityConflict",
  // Jóvenes' meetings (ADR-0081): dotted (private) ids, read only through `operationalClient` in
  // `ministryEventReads.ts`, written only by `ministryEventCommit.ts`.
  "ministryEvent",
] as const;

export type ProtectedType = (typeof PROTECTED_TYPES)[number];

/**
 * Fields that only exist on the protected role/setlist/proposal documents. Used
 * to decide whether a generic `_id`/`references()` query is really a protected
 * read. Intentionally excludes ambiguous fields shared with `post`/`teamMembers`
 * (`published`, `date`, `title`), so the signal stays specific.
 */
const PROTECTED_FIELDS = [
  "Lead",
  "BGVs",
  "Chorus",
  "instruments",
  "foh_team",
  "service_ref",
  "service_type",
  "service_date",
  "contributors",
  "play_key",
  "medley_tag",
  "team_notes",
  // `ministryEvent` (ADR-0081). Its `seats` is left out on purpose: Kids and the availability
  // records use that name too.
  "audience",
  "program",
  "programOrder",
  "place",
  // A group's class (plan 2026-11-12 L0): one distinctive name for its roster, track and «hecho».
  "lesson",
] as const;

const MUTATION_METHODS = [
  "create",
  "createIfNotExists",
  "createOrReplace",
  "createOrUpdate",
  "patch",
  "delete",
  "transaction",
  "commit",
] as const;

const CLIENT_METHODS = ["fetch", ...MUTATION_METHODS] as const;

const HTTP_METHOD_NAMES = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;

/** Module specifiers that hand out a Sanity client instance. */
const SANITY_CLIENT_MODULE = /(^|\/)sanity\/lib\/[\w[\]./-]+$|^next-sanity$|^@sanity\/client$/;
/** The one module whose clients satisfy the canonical read contract. */
const OPERATIONAL_CLIENT_MODULE = /(^|\/)sanity\/lib\/operationalClient$/;
/** Bound-query helper module: `X.query`/`X.params` sourced from here is canonical. */
const QUERY_HELPER_MODULE = /(^|\/)app\/utils\/serviceReadQueries$|(^|\/)serviceReadQueries$/;

/** Names exported by a Sanity client module that are not client instances. */
const NON_CLIENT_EXPORTS = new Set(["createClient", "groq", "defineQuery", "defineLive"]);

/**
 * Guard-gated client FACTORIES used by the operator/verification tooling. A
 * `const client = makeVerificationClient(...)` hands out a real Sanity client
 * just like `createClient(...)` does, so the receiver must be audited — otherwise
 * a script could reach the Content Lake through a helper and stay invisible here.
 */
const GUARDED_CLIENT_FACTORIES = ["makeVerificationClient"];

/**
 * Shared helpers that RESOLVE a protected document and hand it back. A mutation
 * region that calls one is operating on a protected document even when no type
 * literal appears, because the type came from stored data. This is how a
 * delete-by-id writer stays visible to the audit.
 */
const PROTECTED_LOADER_HELPERS = [
  "loadRoleForWrite",
  "loadRoleForMutation",
  "loadCanonicalRole",
  "loadCanonicalProposal",
  "resolveOwnedCoordination",
  "loadSpecialIdentityCoordinator",
] as const;

const PROTECTED_LOADER_RE = new RegExp(`\\b(${PROTECTED_LOADER_HELPERS.join("|")})\\s*\\(`);

/**
 * Protected WRITE EXECUTORS (solver v3 C2 GU-5) — the `PROTECTED_LOADER_HELPERS`
 * precedent applied to writing. An executor mutates through a client its CALLER injects,
 * so neither its declaring module nor a caller that only hands it a client shows a
 * recognisable mutation: both would be invisible to every rule above. So a CALL to a
 * registered executor, or its DECLARATION, is itself a `protected-write` site of the
 * operation it sits in — detected whether or not the file imports or creates any Sanity
 * client (the rule runs before the no-client early return) and whatever else the file
 * mutates. It adds no read classification: the executor's injected reads are held by its
 * own runtime assertion. An ALIASED import is not chased; the executor's caller pin
 * (`serviceCommitCallers.test.ts`) pins its importers by module instead.
 */
// `scrubFairnessName` (account self-deletion, AD1 D3 C.1) is the second mutator of `fairnessMonth`:
// it sets only a deleted member's `people[].name` through an injected client too. Its one caller is
// `app/utils/memberSelfDeleteCommit.ts`, which becomes a `protected-write` site by this rule.
export const PROTECTED_WRITE_EXECUTORS = ["executeFairnessMonthWrites", "scrubFairnessName"] as const;

const PROTECTED_EXECUTOR_RE = new RegExp(`\\b(function\\s+)?(${PROTECTED_WRITE_EXECUTORS.join("|")})\\s*(?=[<(])`, "g");

/** One `protected-write` site per operation that declares or calls a registered executor. */
function executorSites(file: string, code: string, regions: Region[]): ProtectedSite[] {
  const byOperation = new Map<string, ProtectedSite>();
  PROTECTED_EXECUTOR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PROTECTED_EXECUTOR_RE.exec(code))) {
    const operation = operationAt(regions, m.index);
    if (byOperation.has(operation)) continue;
    byOperation.set(operation, {
      file,
      operation,
      kind: "protected-write",
      client: "executor",
      compliant: false,
      evidence: m[1]
        ? `declares the protected write executor ${m[2]}()`
        : `calls the protected write executor ${m[2]}()`,
    });
  }
  return [...byOperation.values()];
}

export type ProtectedSiteKind =
  | "protected-literal-read"
  | "generic-id-protected-read"
  | "type-rejection-guard"
  | "protected-write";

export interface ProtectedSite {
  /** Repo-relative, git-tracked path. */
  file: string;
  /** Exported HTTP method for route handlers, otherwise `"module"`. */
  operation: string;
  kind: ProtectedSiteKind;
  /** Receiver identifier of the Sanity call (or `"http"` for raw Sanity HTTP). */
  client: string;
  /** Reads through the canonical operational clients. Writes are never compliant. */
  compliant: boolean;
  evidence: string;
}

export interface AuditExemption {
  file: string;
  operation: string;
  reason: string;
  removalOwner: string;
}

// ── Registries ──────────────────────────────────────────────────────────────
//
// Four disjoint registries, each exact `file + operation`. They are separate on
// purpose: "a temporary read we have not migrated yet" and "a writer that must
// write" are different claims with different owners and different lifetimes, and
// collapsing them would let a regression in the first hide behind the second.
//
//   A2_HANDOFF_ALLOWLIST      temporary unmigrated READS — empty (plan item 12)
//   PROTECTED_RUNTIME_WRITERS permanent guarded WRITES — satisfies writes only
//   RETIRED_ONE_SHOT_WRITERS  fail-closed historical scripts — reads and writes
//   OPERATOR_TOOLING_ALLOWLIST guarded operator/verification tooling A2 added
//
// plus DEFENSIVE_TYPE_REJECTION_GUARDS for the `_type`-only rejection guard kind.

/**
 * TEMPORARY A1→A2 READ HANDOFF — **empty**, and it must stay empty.
 *
 * A1 used this registry for mutation-local *reads* of the protected types that it
 * could not migrate without also rewriting the writer. A2 §2/§4/§5/§6 migrated
 * every one of those reads onto `operationalClient` / `rawIntegrityClient` via the
 * shared write helpers, so plan item 12 ("remove all A1 mutation-read audit
 * allowlist entries") is satisfied by an empty list rather than by a rename.
 *
 * The export is deliberately kept: `auditViolations` still consults it for every
 * non-guard kind, so the "is the handoff empty?" question stays machine-checkable,
 * and a future slice that needs a *temporary* read exemption has an owned place to
 * put it instead of widening a permanent registry.
 *
 * A legitimate, permanent protected **write** is a different category and lives in
 * `PROTECTED_RUNTIME_WRITERS`; a fail-closed historical writer lives in
 * `RETIRED_ONE_SHOT_WRITERS`; guarded operator tooling lives in
 * `OPERATOR_TOOLING_ALLOWLIST`. None of those are read exemptions.
 */
export const A2_HANDOFF_ALLOWLIST: readonly AuditExemption[] = [];

/**
 * PERMANENT protected WRITERS — the guarded runtime mutation routes. A writer must
 * write: these entries exist because the route commits a revision-asserted
 * transaction over a protected type, not because a read is unmigrated. Nothing
 * removes them; the app would have no mutation surface without them.
 *
 * Scope is deliberately narrower than the old handoff allowlist: this registry
 * satisfies ONLY `protected-write` sites. A non-canonical **read** appearing in one
 * of these files/operations is still a violation, so migrating the reads cannot be
 * silently undone later. Every entry is exact `file + operation`; no globs.
 */
export const PROTECTED_RUNTIME_WRITERS: readonly AuditExemption[] = [
  {
    file: "app/utils/roleCreateCommit.ts",
    operation: "module",
    reason:
      "guarded role create: one transaction creates the deterministic roleCreationReceipt, the role, and the claimed/reclaimed weekend roleTargetLock (A2 §2); the role always stores the effective countsForFairness boolean, and the fingerprint carries it only off the type default (solver v3 C1). The domain body of `POST /api/admin/roles`, moved here so the MCP `apply_schedule` tool calls the same writer (MCP P4); the route keeps only authorization and its JSON parse, and `serviceCommitCallers.test.ts` pins who may import this module",
    removalOwner: "permanent runtime writer (never removed — the create surface itself)",
  },
  {
    file: "app/utils/roleEditCommit.ts",
    operation: "module",
    reason:
      "guarded role edit: revision-asserted assignment/date patch that also vacates the old and claims the new weekend roleTargetLock on a permitted date move (A2 §2); sets countsForFairness only when the body carries it and never unsets it, and a PATCH that carries it and changes nothing a notice could report queues no notice (solver v3 C1). The domain body of `PATCH /api/admin/roles/[id]`, moved here so the MCP stored-service save calls the same writer (admin parity phase 1); the route keeps only authorization and its parse, and `serviceCommitCallers.test.ts` pins who may import this module",
    removalOwner: "permanent runtime writer (never removed — the edit surface itself)",
  },
  {
    file: "app/utils/roleWriteOps.ts",
    operation: "module",
    reason:
      "the shared A2 write-ops helper. `bootstrapLegacyLock` patches a legacy role onto its owned weekend lock under the role's observed revision, so the module itself is a protected writer, not only a loader for other writers. Like the delete surface it names no protected type literal — it is detected through the canonical loader it resolves with",
    removalOwner: "permanent runtime writer (never removed — the shared write-op surface)",
  },
  {
    file: "app/utils/roleDeleteCommit.ts",
    operation: "module",
    reason:
      "guarded role delete: refuses dependent setlist/proposal history, then one transaction vacates the owned weekend lock, retires the creation receipt and deletes the role under its observed revision (A2 §2). It names no protected type literal — the type comes from the stored document — so it is detected by the loader it resolves through. The domain body of `DELETE /api/admin/roles/[id]`, moved here so the MCP deletes call the same writer (admin parity phase 2); the route keeps only authorization and its parse, and `serviceCommitCallers.test.ts` pins who may import this module",
    removalOwner: "permanent runtime writer (never removed — the delete surface itself)",
  },
  {
    file: "app/api/admin/roles/publish/route.ts",
    operation: "POST",
    reason:
      "guarded batch publish/unpublish: one transaction patches every requested role's publication state under its client-observed revision and heartbeats each coordination token (A2 §2)",
    removalOwner: "permanent runtime writer (never removed — the publish surface itself)",
  },
  {
    file: "app/utils/publishReadyCommit.ts",
    operation: "module",
    reason:
      "guarded readiness-aware publish (Plan B item 3): reloads the five A1 read domains, recomputes the shared readiness predicate, and commits ONE transaction whose every op asserts an observed revision — role, weekend lock, setlist singleton, proposal singleton and every assigned member — with `published: true` folded into each role's own assertion. The domain body of `POST /api/admin/roles/publish-ready`, moved here so the MCP `publish_service` tool calls the same writer, and called by the native app's `POST /api/app/v1/admin/publication/[roleId]/publish` too (A-W3, ADR-0091, one service, ready or override, a body the door builds); the route keeps only authorization, and `serviceCommitCallers.test.ts` pins who may import this module (the route, the MCP tool, and the native app's «Copiar la banda» door module `appBandCopyDoor.ts`, N-SV1)",
    removalOwner: "permanent runtime writer (never removed — the ready/override publish surface itself)",
  },
  {
    file: "app/utils/roleUnpublishCommit.ts",
    operation: "module",
    reason:
      "guarded narrow unpublish (Plan B item 3): proves canonical singleton identity, raw-draft absence, observed revision, target occupancy and weekend lock ownership, then patches `published: false` under that revision and heartbeats each token; deliberately consults no readiness or blocker acknowledgement. The domain body of `POST /api/admin/roles/unpublish`, moved here so the MCP `unpublish_service` tool calls the same writer, and called by the native app's `POST /api/app/v1/admin/publication/[roleId]/unpublish` too (A-W3, ADR-0091, one service, a body the door builds); the route keeps only authorization, and `serviceCommitCallers.test.ts` pins who may import this module",
    removalOwner: "permanent runtime writer (never removed — the hide-a-service safety surface itself)",
  },
  {
    file: "app/utils/roleSwapCommit.ts",
    operation: "module",
    reason:
      "guarded atomic swap: one transaction exchanges stored seat/team assignments across both roles under both observed revisions (A2 §4). The domain body of `POST /api/admin/roles/swap`, moved here so the MCP `swap_assignment` tool calls the same writer; the route keeps only authorization, and `serviceCommitCallers.test.ts` pins who may import this module",
    removalOwner: "permanent runtime writer (never removed — the swap surface itself)",
  },
  {
    file: "app/utils/copyInstrumentsCommit.ts",
    operation: "module",
    reason:
      "guarded copy-instruments: one transaction patches only the target role's instruments, read from the stored source under both observed revisions (A2 §4). The domain body of `POST /api/admin/roles/copy-instruments`, moved here so the MCP `copy_instruments` tool calls the same writer (admin parity phase 1); the route keeps only authorization, and `serviceCommitCallers.test.ts` pins who may import this module",
    removalOwner: "permanent runtime writer (never removed — the copy surface itself)",
  },
  {
    file: "app/utils/setlistSaveCommit.ts",
    operation: "module",
    reason:
      "guarded live setlist writer: one transaction creates/patches featuredSongs/saturdarSongs at the deterministic id, or patches special_role songs, under the client-observed target state (A2 §5). The domain body of `PUT /api/admin/setlists`, moved here so the MCP `edit_setlist` tool calls the same writer; the route keeps only authorization, and `serviceCommitCallers.test.ts` pins who may import this module",
    removalOwner: "permanent runtime writer (never removed — the setlist save surface itself)",
  },
  {
    file: "app/utils/proposalSaveCommit.ts",
    operation: "module",
    reason:
      "guarded shared proposal writer: one transaction creates the deterministic setlistProposal or patches the observed one, heartbeating the weekend lock or special-role revision (A2 §6). The domain body of `POST /api/me/proposals`, moved here so the native app's planned door (W1, ADR-0091) can call the same writer; the route keeps only authorization and the JSON read, and `serviceCommitCallers.test.ts` pins who may import this module",
    removalOwner: "permanent runtime writer (never removed — the proposal save surface itself)",
  },
  {
    file: "app/utils/proposalMessageCommit.ts",
    operation: "module",
    reason:
      "guarded thread writers, lead and admin: each resolves the setlistProposal through `loadCanonicalProposal`, then appends one message. (1) the lead's, the domain body of `POST /api/me/proposals/[id]/messages`, moved here so the native app's door (`POST /api/app/v1/proposal-messages/[proposalId]`, W1b, ADR-0091) calls the same writer. (2) the admin's (`postAdminProposalMessage`), the domain body of `POST /api/admin/proposals/[id]/messages`, moved so the native app's door calls the same writer (`POST /api/app/v1/admin/proposal-messages/[proposalId]`, A-W1): same shape as the lead side, and does NOT touch `admin_notes`. Nothing does any more: Child B stopped the transition mirroring it too, so that field is a frozen change-request archive rather than one the transition keeps current. Restoring either write is what a rollback does, and the e2e fixtures move with it (Child A §1, §4). The routes keep only authorization and the JSON read, and `serviceCommitCallers.test.ts` pins who may import this module. It NO LONGER mirrors `lead_notes` — Child B removed that write, so the thread is the only record of a lead's note and the legacy field is a frozen archive. It carries no `ifRevisionId` ON PURPOSE — two co-leads posting at once must both land — so the usual observed-revision assertion is deliberately absent here and the entry exists to say so out loud (Child A §4)",
    removalOwner: "permanent runtime writer (never removed — both sides of the thread)",
  },
  {
    file: "app/utils/serviceThreadCommit.ts",
    operation: "module",
    reason:
      "the service conversation's guarded writers (ADR-0065, amended 2026-10-24), moved here from the four `/api/admin/service-threads/[roleId]/…` routes so the MCP message tools call the same code (admin parity phase 3), and called by the native app's four twins under `/api/app/v1/admin/service-threads/[roleId]/…` too (A-W2, ADR-0091); the routes keep only authorization and their JSON parse, and `serviceCommitCallers.test.ts` pins who may import this module. (1) message append: resolves the role through `loadCanonicalRole` only to read its date and Lead seat, then appends one message to `serviceThread.<roleId>` — never to the role, never to a proposal; `createIfNotExists` + `setIfMissing` + `append` carry no `ifRevisionId` ON PURPOSE (two admins posting at once must both land). (2) own-message edit/delete: ONE `messages[_key==…]` item after checking the caller is its author; no `ifRevisionId` ON PURPOSE (a message's author never changes). (3) pastor's message: compares the admin's observed stamp, then sets or unsets `pastor_message` asserting the thread `_rev` it read (`create` when there is none, so a concurrent thread is told). (4) team note: resolves the live setlist target exactly as the setlist PUT does (fail closed on duplicates and raw drafts), compares the observed target, and writes ONLY `team_notes` under that `_rev`, heartbeating the weekend lock in the same transaction; replaces no songs and notifies nobody. (5) the approval's copy of the leads' pastor's message (`adoptProposalPastorMessage`, ADR-0087; caller: `proposalReviewCommit.ts`, after its commit): reads the thread, writes `pastor_message` ONLY when empty, under the `_rev` it read (`create` when none), one re-read on conflict, never notifies, never throws",
    removalOwner: "permanent runtime writer (never removed — the service conversation)",
  },
  {
    file: "app/utils/proposalReviewCommit.ts",
    operation: "module",
    reason:
      "guarded proposal transitions and atomic approval: one transaction asserts the reviewed proposal revision, writes the live featuredSongs/saturdarSongs/special_role target, and records the approval receipt (A2 §6). The domain body of `PATCH /api/admin/proposals/[id]`, moved here so the MCP proposal-decision tools call the same writer (admin parity S1); the route keeps only authorization, and `serviceCommitCallers.test.ts` pins who may import this module; in peek only (the MCP check), the live target's `team_notes` read by `_id` and `_rev` (the shared projections do not carry it) and the service thread's `pastor_message.body` (ADR-0087; a failed read never refuses the check); after an approval commits, `adoptProposalPastorMessage` (`serviceThreadCommit.ts`) copies the reviewed proposal's `pastor_message` into an EMPTY service field",
    removalOwner: "permanent runtime writer (never removed — the review/approval surface itself)",
  },
  {
    file: "app/utils/outboxSweep.ts",
    operation: "module",
    reason:
      "the notification sweep: claims and consumes notificationOutbox documents through writeClient while reading protected role/setlist/proposal documents through operationalClient; never mutates protected content",
    removalOwner: "permanent runtime writer (never removed — the notification sweep itself)",
  },
  {
    file: "app/utils/fairnessMonthCommit.ts",
    operation: "module",
    reason:
      "the eligibility-record writer behind `PUT /api/admin/fairness/months` (solver v3 C2 WR-1, ADR-0043): it holds the route's domain body — the engine gate, the strict body and the server stamps — and DELEGATES every mutation to the write executor with actor `route`: create-only-by-collision, revision-asserted whole replace, the freezing-services gate (A5), all-or-nothing in one transaction, no side effects. It commits no transaction itself; it is a site through the executor rule (`PROTECTED_WRITE_EXECUTORS`), and `serviceCommitCallers.test.ts` pins its one caller",
    removalOwner: "permanent runtime writer (never removed — the eligibility record's write surface itself)",
  },
  {
    file: "app/utils/memberSelfDeleteCommit.ts",
    operation: "module",
    reason:
      "the account self-deletion (AD1, spec 2026-12-15-account-deletion-design.md D3 C.1): after the account is dead it calls `scrubFairnessName`, the fairness owner's second executor, which sets only `people[].name` to «Exmiembro» on the months that list the person (outside the content hash; `blocks`, the hash and the stamps untouched). It commits no fairness transaction itself; `serviceCommitCallers.test.ts` pins its callers (the app's delete-account door and the daily cron)",
    removalOwner: "permanent runtime writer (never removed — the account deletion Apple requires)",
  },
  {
    file: "app/utils/fairnessMonthWriteRequest.ts",
    operation: "module",
    reason:
      "declares the one write executor of the monthly eligibility record (`fairnessMonth`, solver v3 C2 WR-16), which mutates through an INJECTED client for both actors: the route's create-by-collision and revision-asserted whole replace, and the reconstruction actor's guarded delete (a revision-asserting no-op patch and the delete in one transaction) — the only delete of the type. It never uses createOrReplace. It also declares `scrubFairnessName` (account self-deletion, AD1), which sets only a deleted member's `people[].name` (outside the content hash) under each month's `_rev`, called only by `app/utils/memberSelfDeleteCommit.ts`. A site through the executor rule (`PROTECTED_WRITE_EXECUTORS`); its importers are pinned by `serviceCommitCallers.test.ts`, over app/ and scripts/",
    removalOwner: "permanent runtime writer (never removed — the eligibility record's only mutation path)",
  },
  {
    file: "app/utils/serviceMutationSideEffects.ts",
    operation: "module",
    reason:
      "post-commit outbox upsert: writes notificationOutbox documents through writeClient in a module that names sunday_role for the setlist audience query; queues only, never mutates protected content",
    removalOwner:
      "permanent runtime writer (never removed — the post-commit notice-queueing surface itself)",
  },
  {
    file: "app/utils/availabilityFixCommit.ts",
    operation: "module",
    reason:
      "the availability proposals' writer (ADR-0079): writes only its own `availabilityConflict` records through writeClient (guarded `create`, `ifRevisionId` patches) in a module whose seat pre-check names the role types; its one role write is «Aplicar», which DELEGATES to `editRole` (`roleEditCommit.ts`) unchanged. Its reads go through `operationalClient`; `serviceCommitCallers.test.ts` pins its callers",
    removalOwner: "permanent runtime writer (never removed while the availability proposals exist)",
  },
];

/**
 * RETIRED one-shot executable writers — kept as the historical record of what was
 * applied to production, and unreachable in code. Each of these seven files calls
 * `assertRetiredWriter()` (`scripts/lib/sr-retired-writer.mjs`) as its first
 * statement, before any client is constructed and before any mutation is
 * assembled, and that gate is an unconditional non-zero exit (A2 §8).
 *
 * They are still listed because this audit is a STATIC scan: the historical GROQ
 * and mutation text remains in the files, so removing the entries would fail the
 * audit rather than prove anything. They are NOT read exemptions in any live path —
 * no code path reaches them — and they are not A2's to remove: deleting the files
 * would erase the record, and `scripts/lib/__tests__/sr-retired-writer.test.mjs`
 * proves the gate precedes every write marker in each one.
 */
export const RETIRED_ONE_SHOT_WRITERS: readonly AuditExemption[] = [
  {
    file: "scripts/cleanup-superseded-proposals.mjs",
    operation: "module",
    reason:
      "retired one-shot: queried setlistProposal and deleted stale non-approved proposals; now fails closed at assertRetiredWriter() before any client is constructed. Replacement: scripts/service-readiness-cleanup.mjs --action resolve-proposal",
    removalOwner: "retired historical writer (never A2 — the file is the record, the gate is the guard)",
  },
  {
    file: "scripts/migrate-proposal-messages.mjs",
    operation: "module",
    reason:
      "retired one-shot: folded lead_notes/admin_notes on every published setlistProposal into messages[] under two deterministic _keys. It RAN — 2026-08-26, 8 documents, 10 messages, 0 failures — and now fails closed at assertRetiredWriter() before any client is constructed. Replacement: nothing, the fold is done; scripts/reconcile-proposal-messages.mjs is the read-only check, and a repair is a consented top-up with a distinct _key",
    removalOwner: "retired historical writer (never A2 — the file is the record, the gate is the guard)",
  },
  {
    file: "scripts/import-schedule.ts",
    operation: "module",
    reason:
      "retired one-shot: create-if-missing and patched sunday_role/saturday_role assignment arrays over raw Sanity HTTP; now fails closed at assertRetiredWriter(). Replacement: POST /api/admin/roles and PATCH /api/admin/roles/[id]",
    removalOwner: "retired historical writer (never A2 — the file is the record, the gate is the guard)",
  },
  {
    file: "scripts/import-setlist-history.mjs",
    operation: "module",
    reason:
      "retired one-shot: queried featuredSongs/saturdarSongs and created missing history documents; now fails closed at assertRetiredWriter(). Replacement: PUT /api/admin/setlists",
    removalOwner: "retired historical writer (never A2 — the file is the record, the gate is the guard)",
  },
  {
    file: "scripts/migrate-shared-proposals.mjs",
    operation: "module",
    reason:
      "retired one-shot: queried setlistProposal, patched the retained shared proposal, and deleted losers; now fails closed at assertRetiredWriter(). Already applied in production on 2026-07-03",
    removalOwner: "retired historical writer (never A2 — the file is the record, the gate is the guard)",
  },
  {
    file: "scripts/unpublish-july-2026.mjs",
    operation: "module",
    reason:
      "retired one-shot: queried July 2026 role documents and patched published: false; now fails closed at assertRetiredWriter(). Replacement: POST /api/admin/roles/publish",
    removalOwner: "retired historical writer (never A2 — the file is the record, the gate is the guard)",
  },
  {
    file: "scripts/normalize-instrument-names.mjs",
    operation: "module",
    reason:
      "retired one-shot: collapsed 7 spellings of 5 instruments on sunday_role/saturday_role/special_role documents to canonical forms; now fails closed at assertRetiredWriter(). Already applied in production. Replacement: seatModel.ts provides canonical forms; the new seat board uses them",
    removalOwner: "retired historical writer (never A2 — the file is the record, the gate is the guard)",
  },
];

/**
 * Guarded OPERATOR TOOLING — kept SEPARATE from the A2 writer allowlist and NOT
 * owned by A2, because A2 does not remove these tools. Each is run by hand and listed
 * here by exact file + operation, so it is visible to the audit rather than invisible
 * to it. Two kinds live here:
 *
 *  - isolated-dataset tooling (the Service Readiness cleanup, feasibility harness and
 *    deployed-route dataset adapter): meant for the verification dataset only, its
 *    guards (`scripts/lib/sr-verification.mjs`) hard-refuse the production project and
 *    dataset on either axis, in dry-run too;
 *  - consented PRODUCTION tools: dry run (or read-only) by default, `--apply` only after
 *    the user's explicit consent, each writing one narrow target — the notice requeue
 *    tools (`notificationOutbox`), the one-off backfills and lock bootstrap, the
 *    read-only proposal reconcile, and the solver v3 fairness-record reconstruction
 *    (`fairnessMonth` records, only through C2's write executor, its `--apply` bound to a
 *    reviewed plan's fingerprint). Their guards do not refuse production; consent and
 *    a dry run do.
 */
export const OPERATOR_TOOLING_ALLOWLIST: readonly AuditExemption[] = [
  {
    file: "scripts/service-readiness-cleanup.mjs",
    operation: "module",
    reason:
      "guarded operator cleanup: gathers its own dependency/orphan proof over the protected types and commits one revision-asserted transaction; hard-refuses the production project/dataset and is dry-run by default",
    removalOwner: "operator cleanup tooling (never A2 — A2 adds it, nothing removes it)",
  },
  {
    file: "scripts/service-readiness-feasibility.mjs",
    operation: "module",
    reason:
      "A3 isolated-dataset feasibility harness: creates and conflicts protected role/setlist/proposal documents inside the verification dataset only; hard-refuses the production project/dataset",
    removalOwner: "A3 verification tooling (never A2)",
  },
  {
    file: "e2e/service-readiness/lib/dataset.ts",
    operation: "module",
    reason:
      "A3 §4 deployed-route harness dataset adapter: the ONLY Sanity access in the Playwright harness. It re-queries the protected role/setlist/proposal types after each deployed mutation (the stored document is the fact, the HTTP body is only the route's claim) and resets the deterministic fixtures between scenarios. Its client comes exclusively from makeVerificationClient(), whose guards hard-refuse production project ebb8vcnk and dataset production on either axis, and every read/write re-checks the exclusive dataset lease first",
    removalOwner: "A3 verification tooling (never A2)",
  },
  {
    file: "scripts/reconcile-proposal-messages.mjs",
    operation: "module",
    reason:
      "READ-ONLY post-release reconcile for Child A's message migration: reads setlistProposal's lead_notes/admin_notes and messages[] and REPORTS a mismatch; it constructs no write, and exit 1 means a human looks. It exists for the window between the --apply and production serving the new code, in which old code wrote the legacy fields directly and minted no message — a note that the thread surfaces no longer render, so nothing else would report it",
    removalOwner:
      "operator verification tooling (never A2 — retire it with the legacy fields, once no unmigrated note can exist)",
  },
  {
    file: "scripts/requeue-role-notices.mjs",
    operation: "module",
    reason:
      "notification repair tool: READS the protected role document to recover its assignees and service date, and writes only notificationOutbox — the debounce queue, never protected content. Exists because the 2026-08-07 flush recovery discharged a 17-recipient batch with one delivery, and stage 8 consumes whether or not stage 7 reached anyone, so the notices were spent rather than retried. Dry-run by default; --apply guards the write; the notice shape comes from queueRoleNotices' own helpers rather than being rebuilt here",
    removalOwner:
      "operator repair tooling (never A2 — retire it when notification delivery is reliable enough that a spent batch cannot happen)",
  },
  {
    file: "scripts/requeue-setlist-notice.mjs",
    operation: "module",
    reason:
      "notification repair tool: READS the protected role document and its weekend setlist to recover participants and song presence, and writes only notificationOutbox — never protected content. Same shape as queueSetlistNotice's helpers. Dry-run by default; --apply and --now for incident recovery after a lossy setlist fan-out",
    removalOwner:
      "operator repair tooling (never A2 — retire it when notification delivery is reliable enough that a spent batch cannot happen)",
  },
  {
    file: "scripts/backfill-legacy-seat-arrays.mjs",
    operation: "module",
    reason:
      "spent one-off: read six hardcoded legacy role ids and added the seat arrays that predated those fields, revision-guarded and idempotent; already applied to production",
    removalOwner: "one-off migration tooling (never A2 — retire alongside the other one-shot writers)",
  },
  {
    file: "scripts/backfill-member-instruments.mjs",
    operation: "module",
    reason:
      "one-off migration: READS role documents' instruments[] seats as evidence of who has played what (sunday_role/saturday_role/special_role), and writes only teamMembers.instruments — never a role document — via setIfMissing guarded by ifRevisionId. Dry-run by default; --apply is gated on explicit consent. The audit's protected-write signal is the heuristic seeing role type names in the same module as a transaction, not an actual role-document mutation",
    removalOwner:
      "one-off migration tooling (never A2 — retire alongside the other one-shot writers once applied to production)",
  },
  {
    file: "scripts/bootstrap-weekend-locks.mjs",
    operation: "module",
    reason:
      "one-off A2 §1 rollout: creates the claimed weekend roleTargetLock for each pre-A2 weekend role. Reads through the canonical published client and the raw client for draft evidence; each lock is created at its deterministic id (a concurrent create loses rather than overwriting) paired with a revision-asserting no-op patch on the role's own unchanged week field, which is the protected write this entry covers. Refuses a duplicate target, a draft overlay, a malformed role, or an existing lock",
    removalOwner: "one-off migration tooling (never A2 — retire alongside the other one-shot writers)",
  },
  {
    file: "scripts/reconstruct-fairness-months.mjs",
    operation: "module",
    reason:
      "solver v3 C4 fairness-record reconstruction CLI: its core reads role documents, the fairness records and members' availability through C2's read builders on an injected token-carrying client, and this file writes ONLY `fairnessMonth` records — every create, replace and delete through C2's write executor (`executeFairnessMonthWrites`, actor `reconstruction`), which makes it a `protected-write` site under the executor rule whatever else it does (C2 IF2-23, GU-5). Dry run by default; `--apply` and `--rollback --apply` write exactly a reviewed plan, under the fingerprint the user consented to (C4 R15, R19); its stdout carries no member name, member id or rule key (C4 R12)",
    removalOwner:
      "solver v3 C7 Step 12, the retirement PR (C4 R22): once the last v2-confirmed month is reconstructed and the cutover's rollback window closes, this entry moves to RETIRED_ONE_SHOT_WRITERS and the file gains assertRetiredWriter()",
  },
];

/**
 * Defensive type-rejection guards — kept SEPARATE from the A2 writer allowlist
 * and NOT owned by A2. A write-path handler outside the Service Readiness writer
 * set may fetch only a target's `_type`, never projecting or consuming protected
 * content, solely to reject a protected document. A generic `_id` read that
 * projects or consumes protected fields is not covered by this narrow exclusion
 * and still fails the audit.
 */
export const DEFENSIVE_TYPE_REJECTION_GUARDS: readonly AuditExemption[] = [
  {
    file: "app/utils/songSaveCommit.ts",
    operation: "module",
    reason:
      "`*[_id == $id][0]{ _type }` ownership guard on the song-content editor (`patchSong`, called by the posts/[id] PATCH route and the MCP `save_song_edits`), so a manager cannot overwrite a role/proposal/teamMembers document by id; projects only _type",
    removalOwner: "song-content editor refactor (never A2)",
  },
  {
    file: "app/utils/kidsCommit.ts",
    operation: "module",
    reason:
      "`*[_id == $id][0]{ _type }` ownership guard on the kids pair editor (`patchKidsPair`, called by the pair PATCH route and the MCP `save_kids_pair`): the id comes from the caller, so without it a Kids manager — a role that must reach no worship data at all — could rename any document with a `name` field (author, tag, role) by id; projects only _type and 404s anything that is not a kidsPair",
    removalOwner: "kids ministry routes (never A2)",
  },
];

// ── Source scanning ─────────────────────────────────────────────────────────

/**
 * Blank out `//` and block comments while preserving byte offsets, so a protected
 * type named in prose (e.g. the posts/[id] guard comment) is never evidence.
 * String and template-literal bodies (including `${}` interpolations) are kept.
 *
 * Re-exported from `scripts/lib/strip-comments.mjs`, which is the single
 * implementation — `scripts/colour-inventory.mjs` needs the same one, and a
 * second copy would drift. Importers of this module are unaffected.
 */
export { stripComments };

interface Region { operation: string; start: number; end: number }

/**
 * Split a source into operations: exported route methods, else `"module"`.
 *
 * BOTH export shapes count, because a route handler may be exported directly or
 * wrapped:
 *
 *   export async function POST(req) { … }
 *   export const POST = withVerificationRunContext(postHandler);
 *
 * The wrapped form (A3 §3's request-scoped run context) is still the `POST`
 * operation, and its handler body follows the export. Recognizing only the first
 * shape would silently re-attribute every query in a wrapped route to `"module"`
 * and make the handoff allowlist's per-method keys stop matching — this audit must
 * describe the route as it is, not as it used to be written.
 */
export function operationRegions(code: string): Region[] {
  const methods = HTTP_METHOD_NAMES.join("|");
  const re = new RegExp(
    `export\\s+(?:async\\s+)?function\\s+(${methods})\\s*\\(` + `|export\\s+const\\s+(${methods})\\s*=`,
    "g",
  );
  const marks: Array<{ operation: string; start: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) marks.push({ operation: m[1] ?? m[2], start: m.index });
  const regions: Region[] = [
    { operation: "module", start: 0, end: marks.length ? marks[0].start : code.length },
  ];
  for (let k = 0; k < marks.length; k++) {
    regions.push({
      operation: marks[k].operation,
      start: marks[k].start,
      end: k + 1 < marks.length ? marks[k + 1].start : code.length,
    });
  }
  return regions;
}

function operationAt(regions: Region[], index: number): string {
  for (const r of regions) if (index >= r.start && index < r.end) return r.operation;
  return "module";
}

interface ClientInfo {
  clients: Set<string>;
  operational: Set<string>;
  helperFns: Set<string>;
  rawSanityHttp: boolean;
}

/** Identify which local identifiers are Sanity clients, and which are canonical. */
export function sanityClientIdentifiers(code: string): ClientInfo {
  const clients = new Set<string>();
  const operational = new Set<string>();
  const helperFns = new Set<string>();
  const importRe = /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = importRe.exec(code))) {
    const spec = m[2].replace(/^@\//, "");
    const names = m[1]
      .split(",")
      .map((raw) => raw.trim().replace(/^type\s+/, ""))
      .map((raw) => (raw.includes(" as ") ? raw.split(" as ")[1].trim() : raw))
      .filter((name) => /^[A-Za-z_$][\w$]*$/.test(name) && !NON_CLIENT_EXPORTS.has(name));
    if (SANITY_CLIENT_MODULE.test(spec)) for (const name of names) clients.add(name);
    if (OPERATIONAL_CLIENT_MODULE.test(spec)) for (const name of names) operational.add(name);
    if (QUERY_HELPER_MODULE.test(spec)) for (const name of names) helperFns.add(name);
  }
  const createRe = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*createClient\s*\(/g;
  while ((m = createRe.exec(code))) clients.add(m[1]);
  const factoryRe = new RegExp(
    `(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*(?:await\\s+)?(?:${GUARDED_CLIENT_FACTORIES.join("|")})\\s*\\(`,
    "g",
  );
  while ((m = factoryRe.exec(code))) clients.add(m[1]);
  // A transaction handle inherits its client's write capability.
  const txRe = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*)\s*\.\s*transaction\s*\(/g;
  while ((m = txRe.exec(code))) if (clients.has(m[2])) clients.add(m[1]);
  return { clients, operational, helperFns, rawSanityHttp: /api\.sanity\.io/.test(code) };
}

/** Index just past the matching `)` for the `(` at `open`. */
function matchParen(code: string, open: number): number {
  let depth = 0;
  let i = open;
  const n = code.length;
  const stack: Array<{ kind: "tpl" } | { kind: "expr"; depth: number }> = [];
  while (i < n) {
    const top = stack[stack.length - 1];
    const c = code[i];
    if (top && top.kind === "tpl") {
      if (c === "\\") { i += 2; continue; }
      if (c === "`") { stack.pop(); i++; continue; }
      if (c === "$" && code[i + 1] === "{") { stack.push({ kind: "expr", depth: 0 }); i += 2; continue; }
      i++;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && code[j] !== c) {
        if (code[j] === "\\") j++;
        else if (code[j] === "\n") break;
        j++;
      }
      i = j + 1;
      continue;
    }
    if (c === "`") { stack.push({ kind: "tpl" }); i++; continue; }
    if (top && top.kind === "expr") {
      if (c === "{") top.depth++;
      else if (c === "}") {
        if (top.depth === 0) { stack.pop(); i++; continue; }
        top.depth--;
      }
    }
    if (c === "(") depth++;
    else if (c === ")") {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  return n;
}

/** Skip a generic argument list, returning the index of the call's `(`. */
function callParenIndex(code: string, afterName: number): number {
  let i = afterName;
  while (i < code.length && /\s/.test(code[i])) i++;
  if (code[i] === "<") {
    let depth = 0;
    while (i < code.length) {
      if (code[i] === "<") depth++;
      else if (code[i] === ">") {
        depth--;
        if (depth === 0) { i++; break; }
      }
      i++;
    }
    while (i < code.length && /\s/.test(code[i])) i++;
  }
  return code[i] === "(" ? i : -1;
}

/** First top-level argument expression inside `(...)`. */
function firstArgument(argsText: string): string {
  const inner = argsText.slice(1, -1);
  let depth = 0;
  const stack: Array<{ kind: "tpl" } | { kind: "expr"; depth: number }> = [];
  for (let i = 0; i < inner.length; i++) {
    const top = stack[stack.length - 1];
    const c = inner[i];
    if (top && top.kind === "tpl") {
      if (c === "\\") { i++; continue; }
      if (c === "`") stack.pop();
      else if (c === "$" && inner[i + 1] === "{") { stack.push({ kind: "expr", depth: 0 }); i++; }
      continue;
    }
    if (c === '"' || c === "'") {
      i++;
      while (i < inner.length && inner[i] !== c) {
        if (inner[i] === "\\") i++;
        i++;
      }
      continue;
    }
    if (c === "`") { stack.push({ kind: "tpl" }); continue; }
    if (top && top.kind === "expr") {
      if (c === "{") top.depth++;
      else if (c === "}") { if (top.depth === 0) { stack.pop(); continue; } top.depth--; }
      continue;
    }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === "," && depth === 0) return inner.slice(0, i);
  }
  return inner;
}

/** Concatenated bodies of every string/template literal in an expression. */
function literalBodies(expr: string): string {
  const parts: string[] = [];
  let i = 0;
  while (i < expr.length) {
    const c = expr[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      let body = "";
      while (j < expr.length && expr[j] !== c) {
        if (expr[j] === "\\") { body += expr[j + 1] ?? ""; j += 2; continue; }
        body += expr[j];
        j++;
      }
      parts.push(body);
      i = j + 1;
      continue;
    }
    if (c === "`") {
      let j = i + 1;
      let body = "";
      let exprDepth = -1;
      while (j < expr.length) {
        if (expr[j] === "\\") { body += expr[j + 1] ?? ""; j += 2; continue; }
        if (exprDepth < 0 && expr[j] === "`") break;
        if (exprDepth < 0 && expr[j] === "$" && expr[j + 1] === "{") { exprDepth = 0; body += "${"; j += 2; continue; }
        if (exprDepth >= 0) {
          if (expr[j] === "{") exprDepth++;
          else if (expr[j] === "}") { if (exprDepth === 0) { exprDepth = -1; body += "}"; j++; continue; } exprDepth--; }
        }
        body += expr[j];
        j++;
      }
      parts.push(body);
      i = j + 1;
      continue;
    }
    i++;
  }
  return parts.join("\n");
}

/** Initializer text for `const NAME = …`: a literal, or the leading identifier. */
function constInitializer(code: string, name: string): string | null {
  const re = new RegExp(
    `(?:const|let|var)\\s+${name.replace(/[$]/g, "\\$")}\\s*(?::[^=;]*)?=\\s*`,
    "g",
  );
  const m = re.exec(code);
  if (!m) return null;
  const i = m.index + m[0].length;
  if (code[i] === "`" || code[i] === '"' || code[i] === "'") {
    const q = code[i];
    let j = i + 1;
    if (q === "`") {
      const stack: Array<"tpl" | number> = [];
      while (j < code.length) {
        if (code[j] === "\\") { j += 2; continue; }
        if (code[j] === "`" && stack.length === 0) break;
        j++;
      }
    } else {
      while (j < code.length && code[j] !== q) { if (code[j] === "\\") j++; j++; }
    }
    return code.slice(i, j + 1);
  }
  const ident = /^[A-Za-z_$][\w$]*/.exec(code.slice(i));
  return ident ? ident[0] : null;
}

interface ResolvedQuery { text: string | null; helperSourced: boolean }

/** Resolve a `.fetch()` query expression to GROQ text, following local consts. */
export function resolveQueryExpression(
  expr: string,
  code: string,
  info: ClientInfo,
  depth = 0,
): ResolvedQuery {
  const trimmed = expr.trim();
  if (depth > 4 || !trimmed) return { text: null, helperSourced: false };

  const literals = literalBodies(trimmed);
  if (literals) {
    // Inline `${IDENT}` fragments so a query split across consts is still seen.
    const expanded = literals.replace(/\$\{\s*([A-Za-z_$][\w$]*)\s*\}/g, (whole, name: string) => {
      const init = constInitializer(code, name);
      if (!init) return whole;
      return resolveQueryExpression(init, code, info, depth + 1).text ?? whole;
    });
    return { text: expanded, helperSourced: false };
  }

  const member = /^([A-Za-z_$][\w$]*)\s*\.\s*(query|params)$/.exec(trimmed);
  if (member) {
    const init = constInitializer(code, member[1]);
    if (init && info.helperFns.has(init)) return { text: null, helperSourced: true };
    return { text: null, helperSourced: false };
  }

  if (/^[A-Za-z_$][\w$]*$/.test(trimmed)) {
    if (info.helperFns.has(trimmed)) return { text: null, helperSourced: true };
    const init = constInitializer(code, trimmed);
    if (init && init !== trimmed) return resolveQueryExpression(init, code, info, depth + 1);
  }
  return { text: null, helperSourced: false };
}

const PROTECTED_LITERAL_RE = new RegExp(`["'](${PROTECTED_TYPES.join("|")})["']`);
const GENERIC_ID_RE = /(^|[^\w.])_id\s*(==|in)\s*\$|references\s*\(\s*\$/;
const TYPE_ONLY_PROJECTION_RE = /\{\s*_type\s*\}/;
const PROTECTED_FIELD_RE = new RegExp(`(^|[^\\w.])(${PROTECTED_FIELDS.join("|")})\\b`);

/** Classify one resolved GROQ query. Returns null when it touches nothing protected. */
export function classifyQuery(groq: string): ProtectedSiteKind | null {
  if (PROTECTED_LITERAL_RE.test(groq)) return "protected-literal-read";
  if (!GENERIC_ID_RE.test(groq)) return null;
  // A member field read through the ADR-0095 helpers (`${priv("instruments")}`) names the member's own
  // field, not a role seat of the same name, so the helper call's argument is not evidence.
  // Only on a member read: priv() falls back to the raw field when no profile exists, so on a role
  // document `${priv("Lead")}` would read the seat raw and must still count.
  const memberRead = /_type\s*==\s*["']teamMembers["']/.test(groq);
  const groqText = memberRead ? groq.replace(/\$\{\s*(?:priv|memberFields|privObject)\([^}]*\)\s*\}/g, " ") : groq;
  if (PROTECTED_FIELD_RE.test(groqText)) return "generic-id-protected-read";
  if (TYPE_ONLY_PROJECTION_RE.test(groq)) return "type-rejection-guard";
  return null;
}

function condense(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 160);
}

/** Every protected query site in one source file. */
export function scanSource(file: string, source: string): ProtectedSite[] {
  const code = stripComments(source);
  // GU-5: before the no-client early return — a caller of an injected-client executor
  // may import no Sanity client at all.
  const executors = executorSites(file, code, operationRegions(code));
  const info = sanityClientIdentifiers(code);
  if (!info.clients.size && !info.rawSanityHttp) return executors;
  const regions = operationRegions(code);
  const sites: ProtectedSite[] = [...executors];
  const mutatingOperations = new Set<string>();

  const callRe = new RegExp(
    `\\b([A-Za-z_$][\\w$]*)\\s*\\.\\s*(${CLIENT_METHODS.join("|")})\\s*(?=[<(])`,
    "g",
  );
  let m: RegExpExecArray | null;
  while ((m = callRe.exec(code))) {
    const [receiver, method] = [m[1], m[2]];
    if (!info.clients.has(receiver)) continue;
    const operation = operationAt(regions, m.index);
    if (method !== "fetch") {
      mutatingOperations.add(operation);
      continue;
    }
    const open = callParenIndex(code, m.index + m[0].length);
    if (open < 0) continue;
    const args = code.slice(open, matchParen(code, open));
    const resolved = resolveQueryExpression(firstArgument(args), code, info);
    const compliant = info.operational.has(receiver);
    // A bound query from `serviceReadQueries` is canonical only when it is also
    // executed by a canonical client; running one through `serverClient` (raw
    // perspective) is exactly the draft-leaking bypass this audit exists to catch.
    if (resolved.helperSourced) {
      if (compliant) continue;
      sites.push({
        file,
        operation,
        kind: "protected-literal-read",
        client: receiver,
        compliant,
        evidence: "canonical serviceReadQueries helper executed by a non-canonical client",
      });
      continue;
    }
    let kind: ProtectedSiteKind | null = null;
    let evidence = "";
    if (resolved.text != null) {
      kind = classifyQuery(resolved.text);
      evidence = condense(resolved.text);
    } else if (!compliant) {
      // Fail closed: an unresolvable query on a non-canonical client is treated
      // as protected whenever its operation names a protected type at all.
      const regionText = code.slice(
        regions.find((r) => r.operation === operation)?.start ?? 0,
        regions.find((r) => r.operation === operation)?.end ?? code.length,
      );
      if (PROTECTED_LITERAL_RE.test(regionText)) {
        kind = "protected-literal-read";
        evidence = `unresolved query in protected operation: ${condense(firstArgument(args))}`;
      }
    }
    if (kind) sites.push({ file, operation, kind, client: receiver, compliant, evidence });
  }

  if (info.rawSanityHttp) {
    const httpRe = /(^|[^.\w$])fetch\s*\(/g;
    while ((m = httpRe.exec(code))) mutatingOperations.add(operationAt(regions, m.index));
  }

  for (const region of regions) {
    if (!mutatingOperations.has(region.operation)) continue;
    const text = code.slice(region.start, region.end);
    const client = info.rawSanityHttp && !info.clients.size ? "http" : "sanity-client";

    const hit = PROTECTED_LITERAL_RE.exec(text);
    if (hit) {
      sites.push({
        file,
        operation: region.operation,
        kind: "protected-write",
        client,
        compliant: false,
        evidence: `mutation operation names protected type ${hit[1]}`,
      });
      continue;
    }

    // A writer can mutate a protected document without ever naming its type: it
    // resolves the document through a shared loader and then deletes or patches it
    // BY ID, so the type comes from stored data and never appears in the source.
    // The guarded role DELETE is exactly this shape, and it was invisible here —
    // an unguarded delete could have been reintroduced without the audit noticing.
    // Resolving a protected document through a known loader is itself the signal.
    const loader = PROTECTED_LOADER_RE.exec(text);
    if (loader) {
      sites.push({
        file,
        operation: region.operation,
        kind: "protected-write",
        client,
        compliant: false,
        evidence: `mutation operation resolves a protected document via ${loader[1]}()`,
      });
    }
  }

  return sites;
}

// ── Audit ───────────────────────────────────────────────────────────────────

/** Files the audit treats as runtime/script query sites (per plan §1). */
export function isAuditedQuerySiteFile(path: string): boolean {
  if (!/\.(ts|tsx|mjs|cjs|js)$/.test(path)) return false;
  // Tests are fixtures, not query sites.
  if (/(^|\/)__tests__\//.test(path) || /\.test\.[^/]+$/.test(path)) return false;
  return true;
}

function matches(entry: AuditExemption, site: ProtectedSite): boolean {
  return entry.file === site.file && entry.operation === site.operation;
}

/**
 * Protected sites that neither read through the canonical operational clients nor
 * carry an exact documented exemption. Each kind is satisfied by its own registries
 * only — the narrower the kind, the narrower the registry set:
 *
 * - `type-rejection-guard` → `DEFENSIVE_TYPE_REJECTION_GUARDS` only.
 * - `protected-write` → the permanent runtime writers, the retired one-shots, the
 *   guarded operator tooling, or (in principle) the empty A2 read handoff.
 * - any protected READ → everything EXCEPT `PROTECTED_RUNTIME_WRITERS`. A guarded
 *   runtime route is licensed to write, never to read off a non-canonical client.
 *
 * Every registry stays exact `file + operation`; there are no globs anywhere.
 */
export function auditViolations(sites: readonly ProtectedSite[]): ProtectedSite[] {
  return sites.filter((site) => {
    if (site.compliant) return false;
    let registries: ReadonlyArray<readonly AuditExemption[]>;
    if (site.kind === "type-rejection-guard") {
      registries = [DEFENSIVE_TYPE_REJECTION_GUARDS];
    } else if (site.kind === "protected-write") {
      registries = [
        A2_HANDOFF_ALLOWLIST,
        PROTECTED_RUNTIME_WRITERS,
        RETIRED_ONE_SHOT_WRITERS,
        OPERATOR_TOOLING_ALLOWLIST,
      ];
    } else {
      registries = [A2_HANDOFF_ALLOWLIST, RETIRED_ONE_SHOT_WRITERS, OPERATOR_TOOLING_ALLOWLIST];
    }
    return !registries.some((registry) => registry.some((entry) => matches(entry, site)));
  });
}

export function describeSite(site: ProtectedSite): string {
  return `${site.file} [${site.operation}] ${site.kind} via ${site.client} — ${site.evidence}`;
}
