// The caller pin for the service domain modules (`app/**/*Commit.ts`).
//
// WHY THIS EXISTS. The admin write routes delegate everything after
// authorization to a `*Commit` module, and the MCP write tools call the same
// modules — one code path, so refusal, notification and cache parity hold by
// construction. The protected-write audit follows the TRANSACTION, so its
// registry entries now name the modules, not the routes. That left a gap the
// old per-route entries did not have: a brand-new surface could import a
// registered writer and reach production content without touching any
// reviewed list. This pin closes it. The exact set of non-test importers of
// every `*Commit` module, and of the one publish predicate `publishVerdict`
// (which the writer and the MCP reads must share, I4), is written down below,
// so a new caller — or a new `*Commit` module — fails here until someone adds
// it on purpose.
//
// WHAT COUNTS AS A CALLER. Any git-tracked, non-test source under `app/` or
// `scripts/` (widened for the fairness write executor, solver v3 C2 WR-16: C4's
// `tsx` script is its one importer outside `app/`, and a wider scan loosens no
// existing row — no script imports any other pinned module) whose
// comment-stripped code imports the module by a value import: `import … from`,
// `export … from`, a side-effect `import "…"`, a dynamic `import("…")` or a
// `require("…")`. A TYPE-ONLY import (`import type …`, or braces whose every
// specifier is `type …`) is erased at compile time and cannot reach the
// writer, so it is not a caller. Specifiers are RESOLVED (`@/…` from the repo
// root, `./…`/`../…` from the importer), never matched by basename.
//
// The scan reads `git ls-files`, so a new file is invisible until it is staged.
// Stage new files before running this suite (the committed tree is what CI sees).

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { stripComments } from "../../../scripts/lib/strip-comments.mjs";
import { DELIVERY_CAPABLE_IMPORTS } from "./__fixtures__/deliveryCapableImports";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/**
 * THE PIN: module name → every non-test source allowed to import it, sorted.
 * Adding a caller is a reviewed change to this table, never a loosening of the scan.
 */
const EXPECTED_CALLERS: Record<string, string[]> = {
  publishReadyCommit: [
    "app/api/admin/roles/publish-ready/route.ts",
    "app/api/app/v1/admin/publication/[roleId]/publish/route.ts",
    "app/mcp/tools/publishService.ts",
    // The migration's writecheck commits one member's readiness op through `commitPublishReadyOps`.
    "app/utils/memberPrivateChecks.ts",
  ],
  publishVerdict: ["app/mcp/reads/publishRefusal.ts", "app/utils/publishReadyCommit.ts"],
  // MCP P4: the create writer — the roles POST and `apply_schedule` (D4); `create_service` (S3).
  roleCreateCommit: ["app/api/admin/roles/route.ts", "app/mcp/tools/applySchedule.ts", "app/mcp/tools/createService.ts"],
  roleSwapCommit: ["app/api/admin/roles/swap/route.ts", "app/mcp/tools/swapAssignment.ts"],
  // Admin parity phase 1: the PATCH route and `save_service_edits` (T2.5, ADR-0066); the copy
  // route and `copy_instruments` (S3).
  // ADR-0079: «Aplicar» on an availability proposal saves through the same PATCH writer.
  roleEditCommit: [
    "app/api/admin/roles/[id]/route.ts",
    "app/mcp/tools/serviceEditor.ts",
    "app/utils/availabilityFixCommit.ts",
  ],
  // ADR-0079: the availability proposals — the four admin routes, the member's availability
  // PATCH (its `after()` trigger) and layer 1's flush cron (the tick). Never an MCP tool. A-M5: the
  // native app's four «Disponibilidad» doors' module (the same four functions, in process).
  availabilityFixCommit: [
    "app/api/admin/availability-conflicts/apply/route.ts",
    "app/api/admin/availability-conflicts/keep/route.ts",
    "app/api/admin/availability-conflicts/route.ts",
    "app/api/admin/availability-conflicts/sweep/route.ts",
    "app/api/cron/flush-notifications/route.ts",
    "app/api/app/v1/me/availability/route.ts",
    "app/api/me/availability/route.ts",
    "app/utils/appAvailabilityDoor.ts",
  ],
  // M-D1: the member's OWN days (`unavailableDates` + `unavailabilityNotes`) — the web PATCH and the native
  // app's «Mi disponibilidad» door (spec 2026-12-08-native-my-availability D1). The app route schedules the
  // trigger itself, so it joins the `availabilityFixCommit` list above.
  memberAvailabilityCommit: [
    "app/api/me/availability/route.ts",
    // Member private data §7: the migration's `writecheck`/`selfcheck` call `readOwnAvailability` (the
    // read whose `_rev` guards the member's own availability save) to prove it projects the data
    // revision and the moved days. Read only; it never calls this module's writers.
    "app/utils/memberPrivateChecks.ts",
    "app/utils/myAvailabilityDoor.ts",
  ],
  // N-P1: the native app's push devices — the device doors' module, and the send path's own
  // read and prune (spec 2026-12-09 D3/D5).
  // AD1 (account self-deletion): `forgetMemberDevices`, from the orchestrator.
  appPushDeviceCommit: ["app/utils/appPushDeviceDoor.ts", "app/utils/memberSelfDeleteCommit.ts", "app/utils/push.ts"],
  // N-N1 D5: the avisos — the send path records (`push.ts`), the three notices doors read and mark,
  // the daily cron prunes, «Actividad» reads each member's avisos (MA2 D3, `readNoticeDigests`). Nothing else
  // (the rollback script is a raw client, not an importer).
  memberNoticeCommit: [
    "app/api/app/v1/me/notices/count/route.ts",
    "app/api/app/v1/me/notices/read/route.ts",
    "app/api/app/v1/me/notices/route.ts",
    "app/api/cron/service-reminders/route.ts",
    "app/utils/memberActivityRead.ts",
    // AD1 (account self-deletion): `deleteMemberNoticeState`, from the orchestrator.
    "app/utils/memberSelfDeleteCommit.ts",
    "app/utils/push.ts",
  ],
  // N-SV1: the native app's «Copiar la banda» door module (spec 2026-12-10-native-services-extras D3).
  copyInstrumentsCommit: [
    "app/api/admin/roles/copy-instruments/route.ts",
    "app/mcp/tools/serviceEditor.ts",
    "app/utils/appBandCopyDoor.ts",
  ],
  // ADR-0081 (G1c): Jóvenes' meetings — the six route files of its seven handlers, never MCP
  // (the shift and swap of a group's classes: plan 2026-11-12 L3, L4; «Mi parte»: ADR-0089, W10),
  // the app's «Mi parte» door (ADR-0091 J1: the same `updateMinistryEventPart`), and the app's planner door
  // module (ADR-0091 J2a: create, update, delete, program — the web routes' own writers, behind its four routes),
  // and the app's classes door module (J2b: create, update, shift, swap — the same writers, behind its six routes).
  ministryEventCommit: [
    "app/api/app/v1/jovenes/meetings/[token]/parts/[part]/route.ts",
    "app/utils/appJovenesClassesDoor.ts",
    "app/utils/appJovenesPlannerDoor.ts",
    "app/api/ministries/[ministry]/events/[token]/parts/[part]/route.ts",
    "app/api/ministries/[ministry]/events/[token]/program/route.ts",
    "app/api/ministries/[ministry]/events/[token]/route.ts",
    "app/api/ministries/[ministry]/events/[token]/shift/route.ts",
    "app/api/ministries/[ministry]/events/[token]/swap/route.ts",
    "app/api/ministries/[ministry]/events/route.ts",
  ],
  // Admin parity phase 2 (T1): the DELETE route and `delete_services`/`delete_services_app`.
  roleDeleteCommit: ["app/api/admin/roles/[id]/route.ts", "app/mcp/tools/serviceDeletes.ts"],
  roleUnpublishCommit: [
    "app/api/admin/roles/unpublish/route.ts",
    "app/api/app/v1/admin/publication/[roleId]/unpublish/route.ts",
    "app/mcp/tools/unpublishService.ts",
  ],
  // The web route, the chat's tool, and the native app's door module (A-W5, ADR-0091).
  setlistSaveCommit: ["app/api/admin/setlists/route.ts", "app/mcp/tools/editSetlist.ts", "app/utils/appSetlistEditDoor.ts"],
  // The lead's proposal save: the web route and the native app's door (ADR-0091 W1).
  proposalSaveCommit: ["app/api/app/v1/proposals/route.ts", "app/api/me/proposals/route.ts"],
  // The proposal-thread messages: the lead's web route and app door (ADR-0091 W1b), the admin's
  // web route and app door (A-W1).
  proposalMessageCommit: [
    "app/api/admin/proposals/[id]/messages/route.ts",
    "app/api/app/v1/admin/proposal-messages/[proposalId]/route.ts",
    "app/api/app/v1/proposal-messages/[proposalId]/route.ts",
    "app/api/me/proposals/[id]/messages/route.ts",
  ],
  // Admin parity phase 3: the four service-conversation routes (ADR-0065), the native app's four
  // doors (A-W2), the MCP message tools, and the proposal approval (ADR-0087).
  serviceThreadCommit: [
    "app/api/admin/service-threads/[roleId]/messages/[key]/route.ts",
    "app/api/admin/service-threads/[roleId]/messages/route.ts",
    "app/api/admin/service-threads/[roleId]/pastor-message/route.ts",
    "app/api/admin/service-threads/[roleId]/team-notes/route.ts",
    // A-W2 (ADR-0091): the native app's four doors onto the same writers.
    "app/api/app/v1/admin/service-threads/[roleId]/messages/[key]/route.ts",
    "app/api/app/v1/admin/service-threads/[roleId]/messages/route.ts",
    "app/api/app/v1/admin/service-threads/[roleId]/pastor-message/route.ts",
    "app/api/app/v1/admin/service-threads/[roleId]/team-notes/route.ts",
    "app/mcp/tools/serviceMessages.ts",
    // ADR-0087: an approval's post-commit copy of the leads' pastor's message
    // (`adoptProposalPastorMessage`), never a route of its own.
    "app/utils/proposalReviewCommit.ts",
  ],
  // Admin parity phase 3 (S4): the four Kids write routes and the MCP Kids tools.
  kidsCommit: [
    "app/api/kids/members/[id]/availability/route.ts",
    "app/api/kids/pairs/[id]/route.ts",
    "app/api/kids/pairs/route.ts",
    "app/api/kids/schedules/route.ts",
    "app/mcp/tools/kids.ts",
    // K2 (ADR-0091): the native app's Kids write door (its routes are pinned under `appKidsDoor`).
    "app/utils/appKidsDoor.ts",
    // Member private data §7: `writecheck` runs `KIDS_MEMBER_AVAILABILITY_QUERY` (the read whose `_rev`
    // guards a Kids availability save) to prove it projects the data revision. The query constant only.
    "app/utils/memberPrivateChecks.ts",
  ],
  // Admin parity phase 3 (S1): the proposals PATCH route and the MCP proposal-decision tools.
  proposalReviewCommit: [
    "app/api/admin/proposals/[id]/route.ts",
    "app/api/app/v1/admin/proposals/[proposalId]/route.ts",
    "app/mcp/tools/setlistProposalReview.ts",
  ],
  // Admin parity phase 3 (S3): /admin's song and author routes and the MCP song tools.
  // N-S1: the web tags route's `ensureTag`, and the native app's song doors (`appSongEditDoor.ts`).
  songSaveCommit: [
    "app/api/content/authors/route.ts",
    "app/api/content/posts/[id]/cover/route.ts", // its 403 wording (SONG_ERROR) only; it writes through songCoverCommit
    "app/api/content/posts/[id]/route.ts",
    "app/api/content/posts/route.ts",
    "app/api/content/tags/route.ts",
    "app/mcp/tools/songEdits.ts",
    "app/utils/appSongEditDoor.ts",
  ],
  // Admin parity phase 4 (slice M): /admin's three people routes, the member's own /me PATCH and the
  // MCP people tools.
  // N-PE1: the native app's Personas doors (create, edit + delete, access).
  memberCommit: [
    "app/api/admin/members/[id]/disable/route.ts",
    "app/api/admin/members/[id]/route.ts",
    "app/api/admin/members/route.ts",
    "app/api/app/v1/admin/people/[token]/access/route.ts",
    "app/api/app/v1/admin/people/[token]/route.ts",
    "app/api/app/v1/admin/people/route.ts",
    "app/api/app/v1/me/profile/route.ts",
    "app/api/me/route.ts",
    "app/mcp/tools/members.ts",
    // Member private data §7: `writecheck` calls `readStored` (the admin editor's and the chat's read,
    // whose `_rev` guards their save) and `selfcheck` calls `emailOwners` (the uniqueness check). Reads
    // only; the probe writes go through `memberPrivateWrite.ts`, as the editor's `commitPlan` does.
    "app/utils/memberPrivateChecks.ts",
    // AD1 D3 C.4: the self-deletion's hard delete, only when nothing still references the person.
    "app/utils/memberSelfDeleteCommit.ts",
  ],
  // MA1 D2: the private activity record's one writer; its member-side doors, the gate the existing routes
  // call after their own work, and the member delete (best-effort cleanup).
  memberActivityCommit: [
    "app/utils/memberActivityDoor.ts",
    "app/utils/memberActivityGate.ts",
    "app/utils/memberCommit.ts",
    // AD1 D3 C.1/C.3: the self-deletion's erasure (it turns `false` into a logged failure).
    "app/utils/memberSelfDeleteCommit.ts",
  ],
  // AD1: the account self-deletion's orchestrator; `deleteOwnAccount`/`finishAccountDeletion` from the app
  // door, `sweepDeletedAccounts` from the daily cron.
  memberSelfDeleteCommit: [
    "app/api/app/v1/me/delete-account/route.ts",
    "app/api/cron/service-reminders/route.ts",
  ],
  // N-PF1 D1: the member's own settings writers, moved out of their /me routes; each has the web route
  // and the native app's door.
  // N-PE1 D8/D9: the super-admin's writers moved in beside them, each with the web route and the app's door.
  memberPasswordCommit: [
    "app/api/admin/set-password/route.ts",
    "app/api/app/v1/admin/people/[token]/password/route.ts",
    "app/api/app/v1/me/password/route.ts",
    "app/api/me/password/route.ts",
    // AD1 (account self-deletion): `deletePasswordAttempts`, from the orchestrator.
    "app/utils/memberSelfDeleteCommit.ts",
    // Fable review 2026-12-23: the sign-in limiter and the session stamp share its counter.
    "app/utils/accountStepUp.ts",
    // ADR-0108: the unknown-email counters are the same implementation; no password is written there.
    "app/utils/signInLimit.ts",
  ],
  memberPhotoCommit: [
    "app/api/admin/members/[id]/photo/route.ts",
    "app/api/app/v1/admin/people/[token]/photo/route.ts",
    "app/api/app/v1/me/photo/route.ts",
    // Plan 2026-12-16-member-private-data §7: the migration's copy and sharpcheck resize through
    // `prepareMemberPhoto` only; the photo's write is the migration's own per-member transaction.
    "app/api/cron/member-private-migration/route.ts",
    "app/api/me/photo/route.ts",
    // Its image checks (type, magic bytes, 5 MB), shared with a song's album cover.
    "app/utils/songCoverCommit.ts",
  ],
  // A song's album cover (ADR-0088, 2026-12-10): /admin's cover route, and the lookup `createSong`
  // schedules after every new song.
  songCoverCommit: ["app/api/content/posts/[id]/cover/route.ts", "app/utils/songCoverLookup.ts"],
  // N-N1 D9: the native app's push switches door joins the email one.
  notifPrefsCommit: [
    "app/api/app/v1/me/email-prefs/route.ts",
    "app/api/app/v1/me/push-prefs/route.ts",
    "app/api/me/notif-prefs/route.ts",
  ],
  themePrefCommit: ["app/api/app/v1/me/theme/route.ts", "app/api/me/theme/route.ts"],
  // AD1 (account self-deletion): `deleteOwnFeed`, from the orchestrator.
  calendarFeedCommit: [
    "app/api/app/v1/me/calendar-feed/route.ts",
    "app/api/me/calendar-feed/route.ts",
    "app/utils/memberSelfDeleteCommit.ts",
  ],
  // The one runtime deleter of `loginEvent`: the account self-deletion (AD1), and `deleteMember`, which queues
  // the person's sign-ins in the transaction that deletes them.
  loginEventCommit: ["app/utils/memberCommit.ts", "app/utils/memberSelfDeleteCommit.ts"],
  // Admin parity phase 4 (slice R): the rules POST and the MCP rule tools (ADR-0084); A-M4: the native
  // app's rules doors' module (the chat's by-parts pair and the view read).
  solverConfigCommit: ["app/api/admin/solver-config/route.ts", "app/mcp/tools/rules.ts", "app/utils/appRulesDoor.ts"],
  // Solver v3 C2 WR-16 / IF2-23: the ONE mutation path of `fairnessMonth`. Its importer
  // list grows only by a reviewed edit here — C2 adds `fairnessMonthCommit.ts` and
  // `fairnessLedgerRead.ts`; C4 adds its CLI file and its `scripts/lib` core.
  fairnessMonthWriteRequest: [
    "app/utils/fairnessLedgerRead.ts",
    "app/utils/fairnessMonthCommit.ts",
    // `deleteMember` asks `countFairnessMonthsListing` before an admin's delete, from this month on.
    "app/utils/memberCommit.ts",
    // AD1 (account self-deletion): `scrubFairnessName` and `countFairnessMonthsListing`, from the orchestrator.
    "app/utils/memberSelfDeleteCommit.ts",
    // Solver v3 C4 R20 b: the reconstruction core's ONE gateway to the module (IF2-18 …
    // IF2-21), which never calls the executor — and the CLI file, its one caller outside app/.
    "scripts/lib/reconstructDecide.ts",
    "scripts/reconstruct-fairness-months.mjs",
  ],
  // Solver v3 C2 WR-1, amended by MCP P4 (D4): the PUT route and `apply_schedule`, both actor
  // `route` through the one executor (ADR-0050).
  // A-M3 D11: «Registrar elegibilidad» on the phone, through the door helper that builds the body
  // on the server (a third caller beside the web PUT and `apply_schedule`).
  fairnessMonthCommit: ["app/api/admin/fairness/months/route.ts", "app/mcp/tools/applySchedule.ts", "app/utils/appMonthEditDoor.ts"],
  // The saved-month editor (ADR-0066) reaches `editRole` and `copyInstruments` one step removed:
  // its importers are pinned too, so a third surface cannot reach those writers through it unseen.
  // The MCP registration, the native app's two «Editar equipo» doors (A-W4 D7), and two MCP tools
  // that borrow only its timing helpers (`SAVE_HARD_STOP_MS`, `beforeStop`, `keepWriteAlive`).
  // `apply_schedule` reaches `createRole` and `commitFairnessMonths` one step removed: the MCP
  // registration and the native app's «Crear borradores» door (A-M1 D7), and nothing else.
  applySchedule: ["app/api/app/v1/admin/month-plans/apply/route.ts", "app/mcp/toolList.ts"],
  // A-M3 (D2): the native app's two «Editar mes» doors.
  serviceEditor: [
    "app/api/app/v1/admin/month-edits/check/route.ts",
    "app/api/app/v1/admin/month-edits/save/route.ts",
    "app/api/app/v1/admin/team-edits/[roleId]/check/route.ts",
    "app/api/app/v1/admin/team-edits/[roleId]/save/route.ts",
    "app/mcp/toolList.ts",
    "app/mcp/tools/createService.ts",
    "app/mcp/tools/serviceDeletes.ts",
  ],
  // A-M3 (D2): three MCP tools that reach `createRole`, the roles DELETE and `swapRoles` one step
  // removed, now also through the native app's «Editar mes» doors — and nothing else.
  createService: ["app/api/app/v1/admin/month-services/route.ts", "app/mcp/toolList.ts"],
  serviceDeletes: [
    "app/api/app/v1/admin/month-deletes/check/route.ts",
    "app/api/app/v1/admin/month-deletes/delete/route.ts",
    "app/mcp/toolList.ts",
  ],
  swapAssignment: ["app/api/app/v1/admin/month-swaps/route.ts", "app/mcp/toolList.ts"],
  // The «Editar mes» door helper reaches `commitFairnessMonths` (the register door): only those doors.
  appMonthEditDoor: [
    "app/api/app/v1/admin/fairness/register/route.ts",
    "app/api/app/v1/admin/fairness/route.ts",
    "app/api/app/v1/admin/month-deletes/check/route.ts",
    "app/api/app/v1/admin/month-deletes/delete/route.ts",
    "app/api/app/v1/admin/month-edits/check/route.ts",
    "app/api/app/v1/admin/month-edits/save/route.ts",
    "app/api/app/v1/admin/month-services/route.ts",
    "app/api/app/v1/admin/month-swaps/route.ts",
  ],
  // The «Planear Jóvenes» write door reaches four meeting writers (J2a D4): only its routes.
  appJovenesPlannerDoor: [
    "app/api/app/v1/jovenes/meetings/[token]/program/route.ts",
    "app/api/app/v1/jovenes/meetings/[token]/route.ts",
    "app/api/app/v1/jovenes/meetings/route.ts",
    // J2b: the classes door reuses J2a's reverser, stored read and answers (D4).
    "app/utils/appJovenesClassesDoor.ts",
  ],
  // The «Clases del grupo» write door reaches five class writers (J2b D4): only its routes.
  appJovenesClassesDoor: [
    "app/api/app/v1/jovenes/classes/[token]/done/route.ts",
    "app/api/app/v1/jovenes/classes/[token]/route.ts",
    "app/api/app/v1/jovenes/classes/[token]/shift/route.ts",
    "app/api/app/v1/jovenes/classes/[token]/swap/route.ts",
    "app/api/app/v1/jovenes/classes/book/route.ts",
    "app/api/app/v1/jovenes/classes/route.ts",
  ],
  // The native Kids write door reaches the four Kids writers (K2 D4): only its four write routes.
  appKidsDoor: [
    "app/api/app/v1/kids/pairs/[pairId]/route.ts",
    "app/api/app/v1/kids/pairs/route.ts",
    "app/api/app/v1/kids/people/[token]/availability/route.ts",
    "app/api/app/v1/kids/sundays/[date]/route.ts",
  ],
};

/**
 * Pinned modules whose name does not end in `Commit` — a shared predicate that a
 * writer and a tool must agree on, or a module that reaches a writer one step removed
 * (`serviceEditor`). Each is a repo-relative path.
 */
const PINNED_BEYOND_COMMIT: string[] = [
  "app/utils/publishVerdict.ts",
  "app/utils/fairnessMonthWriteRequest.ts",
  "app/mcp/tools/serviceEditor.ts",
  "app/mcp/tools/applySchedule.ts",
  "app/mcp/tools/createService.ts",
  "app/mcp/tools/serviceDeletes.ts",
  "app/mcp/tools/swapAssignment.ts",
  "app/utils/appMonthEditDoor.ts",
  "app/utils/appJovenesPlannerDoor.ts",
  "app/utils/appJovenesClassesDoor.ts",
  "app/utils/appKidsDoor.ts",
];

const SOURCE_RE = /\.(ts|tsx|mjs|cjs|js)$/;
const RESOLVABLE_EXT_RE = /\.(ts|tsx|mjs|cjs|js)$/;

function isNonTestSource(file: string): boolean {
  if (!SOURCE_RE.test(file)) return false;
  if (/(^|\/)__tests__\//.test(file) || /\.test\.[^/]+$/.test(file)) return false;
  return true;
}

function trackedAppSources(): string[] {
  return execFileSync("git", ["ls-files", "app", "scripts"], { cwd: REPO_ROOT, encoding: "utf8" })
    .split("\n")
    .filter((f) => f && isNonTestSource(f));
}

function moduleName(file: string): string {
  return path.posix.basename(file).replace(RESOLVABLE_EXT_RE, "");
}

/** A specifier resolved to a repo-relative path without extension, or null for a package. */
function resolveSpecifier(importer: string, specifier: string): string | null {
  let resolved: string;
  if (specifier.startsWith("@/")) resolved = specifier.slice(2);
  else if (specifier.startsWith("./") || specifier.startsWith("../")) {
    resolved = path.posix.join(path.posix.dirname(importer), specifier);
  } else return null;
  return path.posix.normalize(resolved).replace(RESOLVABLE_EXT_RE, "");
}

/** True when an import/export clause brings in types only. */
function typeOnlyClause(typeKeyword: string | undefined, clause: string): boolean {
  if (typeKeyword) return true;
  const braces = clause.trim().match(/^\{([\s\S]*)\}$/);
  if (!braces) return false;
  const specifiers = braces[1]
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return specifiers.length > 0 && specifiers.every((s) => /^type\s/.test(s));
}

/** Every VALUE import specifier in one source, comments ignored. */
function valueImportSpecifiers(source: string): string[] {
  const code = stripComments(source);
  const out: string[] = [];
  // `import X from "m"`, `import { a, type B } from "m"`, `export * from "m"`, `export { a } from "m"`.
  // The clause holds no quote or semicolon, so a match never spans two statements.
  for (const m of code.matchAll(
    /\b(?:import|export)\s+(type\s+)?([^;"'`]*?)\s*from\s*(["'])([^"']+)\3/g,
  )) {
    if (!typeOnlyClause(m[1], m[2])) out.push(m[4]);
  }
  for (const m of code.matchAll(/\bimport\s*(["'])([^"']+)\1/g)) out.push(m[2]);
  for (const m of code.matchAll(/\bimport\s*\(\s*(["'`])([^"'`]+)\1\s*\)/g)) out.push(m[2]);
  for (const m of code.matchAll(/\brequire\s*\(\s*(["'])([^"']+)\1\s*\)/g)) out.push(m[2]);
  return out;
}

describe("the import scan this pin relies on", () => {
  const importer = "app/api/x/route.ts";
  const callsOf = (source: string) =>
    valueImportSpecifiers(source).map((s) => resolveSpecifier(importer, s));

  it("counts value imports in every form, resolved from the importer", () => {
    expect(
      callsOf(
        [
          'import { saveSetlist } from "@/app/utils/setlistSaveCommit";',
          'import { type A, saveSetlist as s } from "../../utils/setlistSaveCommit.ts";',
          'export { saveSetlist } from "./local";',
          'import "@/app/utils/sideEffect";',
          'const m = await import("@/app/utils/lazy");',
          'const r = require("../../utils/required");',
        ].join("\n"),
      ),
    ).toEqual([
      "app/utils/setlistSaveCommit",
      "app/utils/setlistSaveCommit",
      "app/api/x/local",
      "app/utils/sideEffect",
      "app/utils/lazy",
      "app/utils/required",
    ]);
  });

  it("ignores type-only imports, packages and commented-out imports", () => {
    expect(
      callsOf(
        [
          'import type { SetlistSaveEffects } from "@/app/utils/setlistSaveCommit";',
          'import { type CommitOutcome } from "@/app/utils/commitOutcome";',
          'export type { X } from "@/app/utils/setlistSaveCommit";',
          'import { NextResponse } from "next/server";',
          '// import { saveSetlist } from "@/app/utils/setlistSaveCommit";',
          '/* import { saveSetlist } from "@/app/utils/setlistSaveCommit"; */',
        ].join("\n"),
      ).filter((s) => s !== null),
    ).toEqual([]);
  });

  it("never lets one clause span two statements", () => {
    expect(
      callsOf('import "server-only";\nimport type { T } from "@/app/utils/setlistSaveCommit";'),
    ).toEqual([null]);
  });
});

describe("service *Commit modules are imported only by their pinned callers", () => {
  const sources = trackedAppSources();
  const commitModules = sources.filter((f) => /Commit\.(ts|tsx)$/.test(f));
  const pinned = [...commitModules, ...PINNED_BEYOND_COMMIT];

  it("reads a real inventory (a zero-file scan would pass vacuously)", () => {
    expect(sources.length).toBeGreaterThan(100);
  });

  it("pins every *Commit module, and nothing that does not exist", () => {
    expect(pinned.map(moduleName).sort()).toEqual(Object.keys(EXPECTED_CALLERS).sort());
  });

  it("lists every *Commit module in DELIVERY_CAPABLE_IMPORTS, so a route that imports only its domain module cannot silently drop out of the SR-verification scan (F5)", () => {
    for (const file of commitModules) {
      const name = moduleName(file);
      expect(DELIVERY_CAPABLE_IMPORTS, name).toContain(name);
    }
  });

  it("finds exactly the pinned importers of each module", () => {
    const actual: Record<string, string[]> = {};
    for (const file of pinned) actual[moduleName(file)] = [];
    const targets = new Map(pinned.map((f) => [f.replace(RESOLVABLE_EXT_RE, ""), moduleName(f)]));

    for (const importer of sources) {
      const source = readFileSync(path.join(REPO_ROOT, importer), "utf8");
      const reached = new Set<string>();
      for (const specifier of valueImportSpecifiers(source)) {
        const resolved = resolveSpecifier(importer, specifier);
        const name = resolved ? targets.get(resolved) : undefined;
        if (name && resolved !== importer.replace(RESOLVABLE_EXT_RE, "")) reached.add(name);
      }
      for (const name of reached) actual[name].push(importer);
    }
    for (const name of Object.keys(actual)) actual[name].sort();

    const expected: Record<string, string[]> = {};
    for (const [name, callers] of Object.entries(EXPECTED_CALLERS)) expected[name] = [...callers].sort();
    expect(actual).toEqual(expected);
  });
});

describe("the native app's API writes only through the domain writers (ADR-0091 W1, spec D7)", () => {
  // A route under `/api/app/v1` that reached Sanity's write client directly would be a second
  // writer beside the `*Commit` modules. The sign-in endpoints write through `grantStore`, which
  // imports the client itself and stays allowed.
  it("no app route imports the write client", () => {
    const routes = trackedAppSources().filter((f) => f.startsWith("app/api/app/v1/"));
    expect(routes.length).toBeGreaterThan(3);
    const offenders = routes.filter((file) => {
      const source = readFileSync(path.join(REPO_ROOT, file), "utf8");
      const importsServerClient = valueImportSpecifiers(source).some(
        (s) => resolveSpecifier(file, s) === "sanity/lib/serverClient",
      );
      return importsServerClient && /\bwriteClient\b/.test(stripComments(source));
    });
    expect(offenders).toEqual([]);
  });
});
