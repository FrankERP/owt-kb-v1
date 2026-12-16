# Members' private data moves to hidden documents (plan)

**Status:** under adversarial review (critical tier). Approval of this plan is not authorization to
implement; each release below still needs gates, one fresh code review, a dev check and a prod check.

**Requirement (Frank, verbatim).**
- 2026-12-16 01:31Z: «Cómo le haríamos para mover los datos privados a documentos ocultos?»
- 2026-12-16 16:25Z, after hearing that a private dataset needs Sanity's Growth plan: «No puedo pagar
  15 dólares al mes / Vamos a mover los datos / Prueba que la solución funcione, planea la "migración" y
  luego ejecútala».

His last line is his yes to run the production data steps of §7 once the tests and the dev check pass.
It is not a yes to anything outside this plan.

**Risk tier: critical**, derived from the ladder, not raised or lowered: it is a schema and data
migration on production, it moves an ACL boundary (what an untokened reader can see), it changes about
sixteen production writers of member data, and it removes stored fields (rollback-sensitive).

---

## 1. Goal, non-goals, what stays public

**Goal.** After this plan, an untokened query to the dataset returns no member's email, password hash,
availability, availability notes, notification settings, theme, or last-seen time, and no solver rules.
Every screen, the iPhone and Android apps, the MCP connector, the planner and every email keep working
with the same answers they give today.

**Non-goals.** Changing the plan (Growth); a second dataset; the account-deletion feature (AD1, revised
after this lands, §10); moving names, photos or schedules (below); any new feature.

**Still public after this plan, on purpose, and disclosed in `/privacidad` (PR #336):**
- each member's display data: `member_name`, `alias`, `slug`, `profilePhoto`, `googlePhotoUrl`,
  `ministries`, `ministryRoles`, `memberType`, `instruments`, `singsAndPlays`, `role`,
  `managesMinistries`, `disabled`;
- the schedules (`sunday_role`, `saturday_role`, `special_role`, setlists), which hold only
  references and instruments;
- image assets (Sanity serves every asset by URL to anyone).

Names plus a church schedule still reveal religious affiliation. Hiding names too would mean touching
every screen that shows a person; that is a separate decision for Frank, raised in the report, not done
here.

## 2. Evidence

All counts below are counts only; no value was printed.

- **The dataset is public.** Sanity MCP `list_datasets` for project `ebb8vcnk` answers `aclMode:
  public` for `production`. The Free plan offers «2 datasets (public only)»; a private dataset needs
  Growth (15 USD per seat per month), which Frank declined.
- **Proof that dotted ids hide documents** (2026-12-16, GitHub Actions run 49846155290 of
  `.github/workflows/public-exposure.yml`, untokened curl, success): `fairnessMonth` 0, `ministryEvent`
  0, `memberActivity` 0, `loginEvent` 0, `count(*[!(_id in path("*"))])` 0. The same counts with a token
  (Sanity MCP): 5, 18, 21, 442, 703. Untokened, the run also read `teamMembers` 45 (45 with `email`, 1
  with `passwordHash`, 21 with `unavailableDates`, 14 with `unavailabilityNotes`, 2 with `notifPrefs`,
  33 with `lastSeen`), `solverConfig` 1, root-id `setlistProposal` 4. Sanity documents this rule: an id
  with a dot is readable only with a token (sanity.io/docs/content-lake/ids). ADR-0050 and ADR-0081
  already rely on it.
- **Root-id types today** (tokened, `array::unique(*[_id in path("*")]._type)`): `author`,
  `featuredSongs`, `post`, `sanity.fileAsset`, `sanity.imageAsset`, `saturdarSongs`, `saturdaySongs`,
  `saturday_role`, `setlistProposal`, `solverConfig`, `special_role`, `sunday_role`, `tag`,
  `teamMembers`. Drafts 0, release versions 0, `teamMembers` with `deviceTokens` 0, with `themePref` 6.
- **Preview and production share the dataset** (Vercel: `NEXT_PUBLIC_SANITY_DATASET` is one value for
  production, preview and development). So during a release the old production code and the new preview
  code write the same documents. §5 is built around that.
- **Where the migration can run.** The Sanity MCP edits only drafts of non-liveEdit types
  (`patch_documents`: «never directly to published content»), so it cannot move published fields. GitHub
  holds no Sanity token. The only place with `SANITY_WRITE_TOKEN` is Vercel (preview and production).
  `CRON_SECRET` exists only for production. So the migration runs as a server route on production,
  called by a `workflow_dispatch` workflow (the `flush-notifications.yml` pattern), and dispatching from
  this environment works (tested 2026-12-16).
- **The repository is public** (`gh api repos/FrankERP/owt-kb-v1` → `visibility: public`), so workflow
  logs and artifacts are public. A dataset export cannot be stored as an artifact, and a dataset copy
  would be public too (Free plan). §6 is the backup that respects both.
- **GROQ scoping checked 2026-12-16** (Sanity MCP, production): `*[_id == ^._id]` inside a projection
  resolves `^` to the projected member both at top level and after a dereference
  (`Lead[0]->{ "same": *[_id == ^._id][0]._id }` returned the member's own id), and inside a filter
  (`count(*[_type=="teamMembers" && count(*[_id == ^._id]) == 1])` = 45 of 45). A `select(defined(…) =>
  …, field)` inside a filter returned the same 21 members as the plain `count(unavailableDates) > 0`.

## 3. Stored shapes

**`memberPrivate`** — one per member, `_id = "memberPrivate." + <member _id>`.
`memberId` (string, the member's `_id`; a string, never a reference, so it can never block deleting the
member), `email`, `passwordHash`, `unavailableDates`, `unavailabilityNotes`, `notifPrefs`, `themePref`,
`lastSeen`. Same field names and value shapes as today on `teamMembers`, so readers change only where
they read from.

`deviceTokens` is not carried: no member has any (count 0), `appPushDevice` replaced it, and R1 removes
its last writer and reader (`app/api/me/push-token/route.ts`, the `deviceTokens` branch of
`app/utils/push.ts`). If the seal step (§7) finds a `deviceTokens` value it aborts that member, so
nothing is dropped unseen.

**`memberPrivateBackup`** — one per member, `_id = "memberPrivateBackup." + <member _id>`.
`memberId`, `takenAt`, `sourceRev` (the member's `_rev` the copy read), `snapshot` (the whole
`teamMembers` document as read, serialised with `JSON.stringify`, every field, not only the private
ones). Written once by the copy step, never edited.

**`teamMembers`** gains `privateSince` (datetime), set by the copy step. In R1 the private fields stay
in its schema with `hidden: true, readOnly: true`; R2 removes them.

**`solverConfig`** moves from `_id = "solverConfig"` to `_id = "solverConfig.rules"` (same type, same
fields). **The four root-id `setlistProposal` documents** (July and August 2026; nothing references them,
checked) move to `_id = "setlistProposal.legacy." + <old _id>`, same fields.

Both new types join `PROTECTED_STUDIO_TYPES` in `app/utils/studioProtection.ts` as read-only inspection
types, so a Studio user can look and cannot edit or delete.

## 4. Invariants

- **I1 (where a member's data lives).** A member is *moved* if and only if `memberPrivate.<id>`
  exists. For a moved member the private doc is the only source of truth; any private field still on
  `teamMembers` is a leftover that readers ignore and the seal step removes.
- **I2 (readers pick by existence, never per field).** A reader takes every private field from the
  private doc when it exists, otherwise from `teamMembers`. Never `coalesce(private.f, public.f)`:
  clearing a value in the private doc would bring the stale public value back.
- **I3 (every private write is guarded against a move).** A write of a private field reads, with the
  tokened write client, the member's `_rev` and whether the private doc exists, in one query. Moved: it
  patches the private doc under `ifRevisionId(<private _rev>)`. Not moved: it patches `teamMembers`
  under `ifRevisionId(<member _rev>)`. The copy step changes the member's `_rev` (it sets
  `privateSince`), so a writer that decided «not moved» before a copy gets a revision conflict and
  re-decides. On a conflict each writer keeps its current behaviour (retry, 409 to the client, or drop
  for best-effort writes such as `lastSeen`).
- **I4 (one helper).** All private writes go through `app/utils/memberPrivateWrite.ts`, which owns the
  location read and both guarded branches and can add its ops to a caller's existing transaction. The
  helper is the only runtime module that mutates a `memberPrivate.` id (the migration route excepted).
- **I5 (tokened reads only).** No file that names `memberPrivate` imports the untokened
  `sanity/lib/client`. An untokened read of a dotted id answers «no record» with no error (ADR-0050), so
  a reader on the wrong client would silently see an empty member, and a writer would wrongly choose
  «not moved». The location read in I3 uses `writeClient`, the same client as the write.
- **I6 (create and delete).** From R1, creating a member writes `teamMembers` (with `privateSince`) and
  `memberPrivate` in one transaction. `deleteMember` deletes `memberPrivate.<id>` and
  `memberPrivateBackup.<id>` in the same transaction as the member.
- **I7 (nothing new is public).** Every new document id has a dot. The exposure workflow (§8) checks it.

## 5. Releases

Each release goes: implement, gates, one fresh code review, PR to `preview`, dev check, PR to `main`,
prod check (CLAUDE.md release order).

### R1 — read both places, write where the data lives, create private (code only)

1. `app/utils/memberPrivateGroq.ts` exports `MEMBER_PRIVATE_FIELDS` and `priv(field)`, which returns
   `select(defined(*[_id == "memberPrivate." + ^._id][0]._id) => *[_id == "memberPrivate." +
   ^._id][0].<field>, <field>)`. It is valid wherever the current object is a member, at top level or
   after `->` (§2). Every runtime GROQ projection or filter that reads a private field off a member uses
   `"<field>": ${priv("<field>")}` (projection) or `${priv("<field>")}` (filter), so the result shape is
   unchanged. Known sites: `auth.ts` (both email lookups), `memberCommit.ts` (email uniqueness at line
   149, reads), `availabilityFixCommit.ts:268`, the availability, Kids, planner, fairness and readiness
   readers listed by `grep -rlw unavailableDates app lib` (53 runtime files today, 23 for
   `unavailabilityNotes`), `outboxSweep.ts` and `push.ts` (email, `notifPrefs`), `me` and
   `/api/app/v1/me/*` routes, `app/mcp/**`. The implementer re-runs the grep for all seven fields and
   converts every hit that reads a member; hits that are not member reads (for example the
   `notifPrefs.email` toggle key) stay. A member read without a projection (`*[_id == $id][0]`) or with
   `{...}`, whose code then uses a private field, gets `{..., "<field>": ${priv("<field>")}}` for each
   private field it uses; the grep on the field names finds those uses (for example `doc.email` in
   `app/api/app/v1/me/profile/route.ts`).
2. `app/utils/memberPrivateWrite.ts` (I3, I4). Converted writers: `memberCommit.ts` (create, edit,
   email, `notifPrefs`), `notifPrefsCommit.ts`, `memberPasswordCommit.ts` (both lines, including the
   unguarded set at line 216), `memberAvailabilityCommit.ts`, `kidsCommit.ts`, `appKidsDoor.ts` via its
   setter, `availabilityFixCommit.ts` where it writes members, `themePrefCommit.ts`,
   `app/api/activity/ping/route.ts`, `publishReadyTransaction.ts` and `publishReadyBundle.ts` (their
   member op re-sets the observed `unavailableDates` under the member's revision as a guard; it moves to
   the private doc's revision when moved), `app/mcp/tools/members.ts`, `app/mcp/writes/reports.ts`.
   `scripts/set-password.ts`, `scripts/dev-verify-seed.mjs`, `scripts/service-readiness-verification-seed.mjs`
   and `scripts/lib/sr-verification.mjs` use the same helper or write the private doc directly.
3. Create and delete as I6.
4. `solverConfig`: `solverConfigRead.ts`, `serviceReadQueries.ts`, `memberCommit.ts` and
   `solverConfigCommit.ts`/`solverConfigWrite.ts` read `*[_id in ["solverConfig.rules",
   "solverConfig"]] | order(_id == "solverConfig.rules" desc)[0]` and write to whichever id that read
   returned, under its `_rev` (they already use `ifRevisionId`). The move deletes the old id in the same
   transaction that creates the new one, so a writer holding the old `_rev` fails and re-reads.
5. Legacy proposals: readers already select by `_type`; nothing changes in code.
6. Studio: private fields on `teamMembers` become `hidden: true, readOnly: true`; `memberPrivate` and
   `memberPrivateBackup` registered as protected read-only types.
7. The migration route and its workflow (§7), present but unused until the prod check.
8. Tests (vitest, run by `gates`): the helper's two branches and the conflict path; `priv()` output;
   create and delete transactions; route modes with a fake client (§7), including every abort; guards:
   no file outside the helper and the route names a `memberPrivate.` id in a mutation; no file naming
   `memberPrivate` imports `sanity/lib/client`; the single-writer coverage tests, `protectedReadAudit`
   and `studioProtection` tests updated; `devVerifySeedDoc.test.ts` keeps the member id undotted and
   allows the private doc's dotted id.

**Why R1 must reach `main` before any real member moves.** Old `main` code reads only `teamMembers`. If
a real member moved while old `main` served production, that member could not sign in and old writers
would put new private values back on the public document. So R1's data steps wait for R1 on `main`.
While R1 is only on `preview`, the one gap is a member created on dev: it would be created private and
old `main` would not see its email. No member is created on dev during that window (the dev check uses
existing members only), and R1 goes to `main` the same day.

**R1 dev check.** `/me`, `/me/disponibilidad`, `/admin` member editor, the planner month and Kids pages
load on `dev-owt-backstage.vercel.app` with no new errors in Vercel runtime logs; with no member moved,
every answer must equal production's.

### Data steps (between R1 and R2) — §7

### R2 — read and write only the private doc

After §7 ends with zero members left on `teamMembers` and the exposure workflow green twice, at least two
hours apart:
- `priv(field)` becomes `*[_id == "memberPrivate." + ^._id][0].<field>`; the helper drops the
  «not moved» branch and refuses a member with no private doc; the `solverConfig` readers read only
  `solverConfig.rules`.
- The seven private fields and `deviceTokens` are removed from the `teamMembers` schema. A test fails if
  any of them is declared on `teamMembers` again.
- The migration route's write modes are removed (retired-writer pattern, `scripts/lib/sr-retired-writer.mjs`
  precedent); `verify` stays read-only.
- The exposure workflow becomes strict (§8) and scheduled.
- Docs: `docs/DATA_MODEL.md`, `docs/AUTH_AND_SECURITY.md`, `docs/ARCHITECTURE.md`, a new ADR («member
  private data lives in dotted documents»), CLAUDE.md gotcha line.

R2's dev check: same pages as R1 plus sign-in of an existing member on dev through the Vercel MCP fetch is
not possible (no credentials here), so sign-in is covered by the route's `selfcheck` on production
(§7) and the unit tests.

## 6. Backup and restore

The backup is `memberPrivateBackup.<id>`: the whole member document as it was, written in the same
transaction as the copy, readable only with a token, inside the same dataset. It covers every field the
migration touches, so a mapping bug cannot lose data. Sanity's document history keeps earlier revisions
as a second net, but this plan does not rely on its retention. A full dataset export file is not taken
by this plan: it can only be produced with a token, and the two places this environment can write to
from a server are public (§2). Frank can still take one on his Mac with `npx sanity dataset export
production`; the report offers it, the plan does not wait on it.

`restore` (§7) puts the member's private values back on `teamMembers` and deletes the private doc
(not the backup), for one member or all, in one transaction under both revisions. The values come from
the private doc, because it holds any edit made after the copy; the snapshot is used only for a member
whose private doc is missing. It re-exposes that member's data and is for an
emergency only. It exists only while R1 is deployed (R1 reads both places); R2 removes it. Backups are
deleted after R2 has run in production for 30 days, with Frank's yes at that time; `deleteMember`
deletes a member's backup immediately (I6).

## 7. The migration route

`POST /api/cron/member-private-migration`, `Authorization: Bearer $CRON_SECRET` (production only),
`maxDuration = 60`. Body: `{ "mode": "plan" | "copy" | "verify" | "seal" | "selfcheck" | "restore",
"only"?: <member _id>, "limit"?: number }`. Called by `.github/workflows/member-private-migration.yml`
(`workflow_dispatch`, inputs `mode`, `only`, `limit`), which prints the route's JSON. **The JSON holds
counts and booleans only**, never an id, name, email or value, because the logs are public; per-member
problems are counted by reason.

- **plan** (read-only): members total; moved; not moved; members whose `teamMembers` has a private
  field but who are moved (leftovers); private docs whose member is gone (orphans); members with
  `deviceTokens`; whether `solverConfig` and `solverConfig.rules` exist; root-id proposals.
- **copy**: for each not-moved member (or `only`), read the member with `_rev`; one transaction:
  `create(memberPrivate.<id>)` with the seven fields as stored (absent stays absent), `create(memberPrivateBackup.<id>)`,
  `patch(<id>).ifRevisionId(_rev).set({ privateSince })`. `create` fails if the doc exists, so a rerun
  never overwrites. A conflict is counted and left for the next run. Also, once: copy `solverConfig` to
  `solverConfig.rules` and delete the old id in one transaction under its `_rev`; same for each legacy
  proposal. Nothing public is removed for members yet.
- **verify** (read-only): for each moved member, compare each private field of the private doc with the
  backup snapshot (deep equality on the JSON value), then compare any private field still on
  `teamMembers` with the snapshot. Counts: equal; private doc differs from snapshot (expected only if the
  member edited after the copy — reported separately using the private doc's `_updatedAt` after
  `takenAt`); public leftover differs from snapshot (a write landed on the public doc after the copy:
  an I3 violation, must be 0 before seal).
- **seal**: for each moved member with leftovers whose public private fields still equal the snapshot,
  `patch(<id>).ifRevisionId(<current _rev>).unset([<the seven fields>, "deviceTokens"])`. A member
  whose leftover differs from the snapshot, or who has `deviceTokens`, is skipped and counted, never
  unset.
- **selfcheck** (read-only, `only` required): runs the real read paths for that member and returns
  booleans: the sign-in lookup by its stored email returns the member and a hash is present; the email
  uniqueness query sees the email; the `me` profile payload has email and `notifPrefs` equal to the
  private doc; the availability reader returns the private doc's dates; the outbox recipient resolver
  resolves its email.
- **restore**: §6.

**Order in production** (after R1 is on `main` and the R1 prod check passed):
1. `plan` — record the counts.
2. `copy` + `verify` + `selfcheck` + `seal` with `only` = one member chosen by the implementer that is
   not Frank and has an email and availability (the synthetic `member-dev-verify` if it exists in
   production, otherwise the member the plan step names by count only), then the untokened exposure
   workflow: that member no longer shows private fields (the count of members with `email` drops by
   one).
3. `copy` for all, `verify` (public-leftover-differs must be 0), `seal` for all, `verify` again, `plan`
   (not moved 0, leftovers 0, orphans 0, `solverConfig` root gone, root proposals 0).
4. The exposure workflow untokened: `teamMembers` with any private field 0; `solverConfig` 0; root
   `setlistProposal` 0; `memberPrivate` and `memberPrivateBackup` 0.
5. Vercel runtime logs for production show no new errors for one hour.

If step 2 or 3 shows any count that is not as expected, stop, do not seal, and report to Frank with the
counts; `restore` is used only on his yes unless a member cannot sign in.

## 8. Exposure workflow

`.github/workflows/public-exposure.yml` (already on this branch, counts only, no secret). R1 keeps it
manual. R2 makes it run daily and on push to `main`, and fail when any of these untokened counts is
not 0: `teamMembers` with any of the seven fields or `deviceTokens`; `_id == "solverConfig"`; root-id
`setlistProposal`; `memberPrivate`; `memberPrivateBackup`; any root-id document whose `_type` is not in
the public list of §2.

## 9. Concurrency summary

| Actor during the window | What protects the data |
|---|---|
| R1 writer vs. copy | I3: copy bumps `teamMembers._rev`; the writer's guarded patch fails and re-decides |
| R1 writer vs. seal | seal unsets only values equal to the snapshot, under the current `_rev` |
| Two copies at once | `create` of the private doc fails for the second |
| Old `main` code | R1 is on `main` before any real member moves; in-flight old instances end within `maxDuration` |
| Studio | private fields hidden and read-only on `teamMembers`; new types read-only |
| `solverConfig` writer vs. move | move deletes the old id under its `_rev`; writer holding it fails and re-reads |

## 10. Effect on other work

- **AD1 (account deletion)**: its spec is revised after R2: erasing a member's private data becomes
  deleting `memberPrivate.<id>` and its backup; the strong-reference limits (`loginEvent`, `kidsPair`)
  stay AD1's problem.
- **PR #336 (`/privacidad`)**: its text is updated after the data steps to say what stays public (§1),
  then it is released.
- The member whose password hash was publicly readable should change their password; Frank decides how
  to tell them.
