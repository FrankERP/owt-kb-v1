# «Eliminar mi cuenta»: a member deletes their own account from the app (AD1)

Status: APPROVED by adversarial plan review (critical tier: a new production writer of member data and of
the private records that name a member, behind the app's auth boundary): rounds 6 and 7, two fresh reviewers,
digest `f70886901d6eab4dcaecc1c5a6c93b9fcee96648aacaafc9db20541c4283a02e` (commit `5861755`); log in
`2026-12-15-account-deletion-design-review-log.md`. The section «Post-approval changes» at the end was added
after that approval and is NOT covered by it. Rebased 2026-12-17 on `main` `cfb726f`,
after ADR-0095 moved every member's data into hidden documents (E0); every citation below is checked on that tree.
Author: the App Store thread, 2026-12-15; rebased 2026-12-17.

## Requirement

Apple's App Review Guideline 5.1.1(v): an app that lets people sign in to an account must let them start
the deletion of that account from inside the app. Deactivating it is not enough; the person must be told
what happens and when. Reauthentication before deleting is allowed.

Frank, 2026-12-15 20:08Z: «que esté también en iOS / Si la app ya está lista para estar en la app store,
dime los pasos siguientes». The thread proposed (and Frank accepted, 23:03Z, «vamos a enfocarnos en poderla
poner en la app stoe»): deletion from Perfil in the iPhone app; the person's data is erased; services they
already served keep their place in the history, shown as «Exmiembro». Frank, 2026-12-17 06:35Z, after the move to
hidden documents, was asked «¿Sigo con «Eliminar mi cuenta»? … ahora la ajusto para que también borre la ficha oculta
y la foto de cada miembro» and answered «Seguir».

## What ADR-0095 changed (evidence on `cfb726f`, 2026-12-17)

- E0a. Every field of a member lives on `memberPrivate.<id>` (dotted: tokened reads only); `teamMembers.<id>`
  is a stub holding `privateSince` only (`worshipTeam.ts`, ADR-0095). All 45 production members were moved and
  sealed on 2026-12-17 (plan `2026-12-16-member-private-data.md` §7, `plan` mode: moved 45, leftovers 0), and
  a new member is created moved (`addMemberCreate`, `memberPrivateWrite.ts`). A member that is not moved can
  exist again only after the migration's `restore`, when ADR-0095's rollback rule governs.
- E0b. Readers pick the document per member with `priv()`/`memberFields()` (`memberPrivateGroq.ts`); the
  reader guard in `memberPrivateGuards.test.ts` fails on a member field read that does not.
- E0c. One writer of member data: `app/utils/memberPrivateWrite.ts`. `locateMember` gives the document that
  holds the data (`docId`, the profile once moved) and its `_rev` (the DATA revision); `addMemberPatch` adds a
  patch on `docId` under the caller's revision; `assertMemberOps` refuses `photo`/`profilePhoto` unless the
  photo option is set. The writer guard (`memberPrivateGuards.test.ts`) fails on any other module that writes
  member fields, creates a `teamMembers` document or writes a literal `memberPrivate.`/`memberPhoto.`/
  `memberPrivateBackup.` id.
- E0d. The photo of a moved member is not an asset: `memberPhoto.<id>` holds the resized JPEG and the
  profile holds `photo: {key, sha256, updatedAt}`; `/api/member-photo/<key>` serves it under a signed URL
  (`MEMBER_PHOTO_URL_SECRET`). `commitMemberPhoto` and `removeMemberPhoto` (`memberPrivateWrite.ts`) are its
  writers. The pre-move assets were deleted by `purge` on 2026-12-17 (the CDN may still serve cached copies
  to someone who kept a URL; Sanity's asset CDN docs).
- E0e. `memberPrivateBackup.<id>`, and `memberPrivateBackup.<id>.restored.<stamp>` after a restore, hold the
  member document as it was before the move, as JSON text in `snapshot`: name, email, `passwordHash`,
  availability, notes. `memberDataDocIds(id)` lists profile, photo and every backup.
- E0f. `deleteMember` deletes `memberDataDocIds(id)` and the stub in ONE transaction
  (`memberCommit.ts:837-840`); a referential-integrity refusal leaves all of them in place.
- E0g. The rules document is `solverConfig.rules` (`SOLVER_CONFIG_RULES_ID`, `solverConfigWriteRequest.ts:72`)
  with the old id as fallback: read with `solverConfigPickGroq`, patched at `solverConfigDocId(doc)`
  (`deleteMember`, `memberCommit.ts:874`).
- E0h. `teamMembers`, `memberPrivate`, `memberPhoto` and `memberPrivateBackup` are already protected and
  read-only in the Studio (`studioProtection.ts:119-122`).
- E0i. A new member field is added to `MEMBER_FIELD_DEFS` (`worshipTeam.ts`) and `MEMBER_FIELDS`
  (`memberPrivateGroq.ts:41`); `memberPrivateGroq.test.ts` checks the two equal. The `memberPrivate` schema is
  built from `MEMBER_FIELD_DEFS` (without `profilePhoto`, plus `memberId` and `photo`).
- E0j. The migration's `restore` (`runRestore`, `memberPrivateMigration.ts`) writes the PROFILE's values back
  on the stub, never the backup's, except the snapshot's photo asset when that asset still exists; it
  archives the backup when there is one and works without one. `verify`/`selfcheck` treat a moved member with
  no backup as one created private (`isCreatedPrivate`).

## What exists (evidence, verified on `fb27ab0`, 2026-12-15)

- E1. No self sign-up: an account is a `teamMembers` document an admin made. Google and email/password
  only sign in to an existing member found by `priv("email")` (`getMemberByEmail`, `auth.ts:32`). A document with no `email` and no
  `passwordHash` cannot be signed in to.
- E2. `disabled: true` is the kill switch. `getMemberAccess`/`accessFromDoc` (`app/utils/memberAccess.ts`
  line 51: `active = !!doc && doc.disabled !== true`, the doc read on `teamMembers` with
  `memberFields([...])`, so `disabled` comes from the profile). Web: `auth.ts`'s JWT callback drops `sanityId` when
  the member is inactive (30 s TTL). App: `requireAppSession` answers 401 `account_disabled`
  (`app/appAuth/requireAppSession.ts:76`). MCP grants check the same access. Calendar feed:
  `app/api/calendar/[memberId]/[generation]/[token]/route.ts` serves only an active member (404 otherwise).
- E3. Hard delete exists for admins: `deleteMember` (`app/utils/memberCommit.ts`): type-pinned, then one
  transaction deleting the data documents and the stub (E0f); a strong reference answers 409 `member_has_references` with `offerRetire`
  (`app/utils/memberDelete.ts`). After a delete: `deleteMemberActivity(id)` and `solverPoolCleanupPatch`
  on the rules document (E0g) under its `_rev`.
- E4. In production (2026-12-15, read-only query): 45 members, 2 active super-admins, no member named
  «Exmiembro». Document types that reference a member: `adminChatUsage`, `fairnessMonth`, `loginEvent`,
  `ministryEvent`, `saturday_role`, `serviceThread`, `setlistProposal`, `special_role`, `sunday_role`. Every
  person who has served is strongly referenced by a role document, so a hard delete fails for them.
- E5. The solver rules document stores `personTokens: "id"` (ADR-0092): rules name people by `_id`, so a
  rename neither detaches a rule nor leaves the person's name in rule text (`memberRuleRename.ts` header).
- E6. Member fields (`MEMBER_FIELDS`, `memberPrivateGroq.ts:41`): `member_name`, `slug`, `alias`, `email`,
  `role`, `disabled`, `ministries`, `ministryRoles`, `managesMinistries`, `themePref`, `deviceTokens`,
  `notifPrefs`, `memberType`, `instruments`, `singsAndPlays`, `profilePhoto`, `googlePhotoUrl`, `lastSeen`,
  `passwordHash`, `unavailableDates`, `unavailabilityNotes`. On a moved member they sit on the profile, which
  also carries `memberId` and `photo` and no `profilePhoto` (E0i); the stub carries `privateSince`. The profile
  is hidden from the public (E0a), but admins read it through the app and Studio users in the Studio (E0h),
  and the person asked for their data to be erased, not hidden.
- E7. An absent or empty `ministries` is read as worship (`WORSHIP_AUDIENCE_GROQ_FILTER` in
  `app/ministries.ts`). Emptying it would move a Jóvenes or Kids person INTO worship audiences.
- E8. Private records keyed to a member (dotted ids, read with a token) and the module that owns each
  (CLAUDE.md «Single writers»): `memberActivity.<sha256(id)>` → `memberActivityCommit.ts`
  (`deleteMemberActivity`); `appPushDevice.<sha256(token)>` (field `member`) → `appPushDeviceCommit.ts`, the
  ONLY writer; `memberNoticeState.<originKey>.<id>` → `memberNoticeCommit.ts`, the ONLY writer;
  `calendarFeed.<id>` → `calendarFeedCommit.ts`; `passwordAttempts.<id>` → `memberPasswordCommit.ts`;
  `adminChatUsage.<id>.<YYYY-MM>` → `adminChatServer.ts`; `loginEvent` (strong `member` reference, holds the
  `email`; new ones at `loginEvent.<uuid>`) → created only by `createLoginEvent`
  (`app/utils/srVerificationLoginEvent.ts`), called from `auth.ts`'s `events.signIn`, deleted today only by an
  operator in the Studio and by the verification reset; `appAuthGrant.*` (field `sub`) → `app/appAuth/grantStore.ts`
  (`revokeAppGrant`); `mcpOauthGrant.*` (field `sub`) → `app/mcp/oauth/grantStore.ts` (`revokeGrant`).
  Guards hold the single writers: `pushDeviceCoverage.test.ts`, `memberNoticeWriters.test.ts`,
  `memberActivityCoverage.test.ts`. `memberNotice.recipients` lists ids only and is kept 400 days
  (`NOTICE_KEEP_DAYS`); a notice's text can name a person as the one who acted.
- E8b. `fairnessMonth.YYYY-MM` (dotted) lists every worship person of the month in `people[]`: a weak
  `member` reference, a display snapshot `name`, and `blocks[]` (date, unavailable, excludedRoles) that feed
  the fairness balances. It is mutated only through `executeFairnessMonthWrites`
  (`fairnessMonthWriteRequest.ts`). The content hash excludes `_key`, `name` and the stamps
  (`fairnessMonthWriteRequest.ts:360-366`), so rewriting `name` leaves an intact record intact. The admin
  ledger shows the snapshot `name` only for a member that no longer exists (`fairnessLedger.ts:718`).
- E8c. `GET /api/admin/members` (`adminMembersQuery`, `serviceReadQueries.ts`) is not only the people list:
  it is the planner's roster (`SOURCE_ENDPOINTS.members`), the rules roster («disabled included»,
  `ruleEdits.ts`), the month editor and others. A seat whose member is missing from it renders the raw
  `_id` (`PlannerGrid.tsx:706-710`).
- E8d. `kidsPair.members[]` are strong references (new pairs at `kidsPair.<uuid>`) and the Kids month plan schedules active pairs without
  a disabled filter (`kidsMonthPlan.ts`); production has no `kidsPair` referencing a member today (E4).
- E9. `requireRecentSignIn` (`app/appAuth/recentSignIn.ts`): the app grant was created in the last 10
  minutes, else 403 `reauth_required`; the iPhone already answers it with «Volver a entrar» for the password
  change (`native/ios/Backstage/Views/ProfileViews.swift`, `API/ProfileStore.swift`).
- E10. Lists that show disabled people: the web admin people list (`GET /api/admin/members`, `app/api/admin/members/route.ts`, read by `MembersPanel.tsx`), the app's Personas door
  (`app/utils/appPeopleDoor.ts`, it projects `disabled`), MCP `memberDirectory.ts` and `memberRoster.ts`.
  `setMemberDisabled` re-enables a disabled person; `POST /api/admin/set-password` sets anyone's password.
- E11. Name uniqueness (D12 in `memberCommit.ts`) is judged only when an admin or member CHANGES a name or
  alias; `readRoster` includes disabled people.
- E12. The solver rules name people (E5). Every Auto resolves each person a rule names (restrictions'
  `person`, conflicts' `personA`/`personB`, presence's `persons[]`) against the worship roster, and a person
  with no Tipo refuses the whole Auto with `no_tipo` (`fairnessEligibility.ts:134-143`, copy
  `v3Copy.ts:332`); an id that is no member refuses with `RULE_PERSON_GONE` (`solverConfigWriteRequest.ts:628`,
  and `ruleEdits.ts:12-14` explains why such a rule is never saved). A presence item is invalid only when
  `persons` is empty (`solverConfigWriteRequest.ts:323-328`); a restriction or conflict has exactly one or
  two named people. The pools hold ids. CLAUDE.md's `solverConfig` paragraph lists the only targeted
  writers: `deleteMember`'s pool patch, the rule-name repair script and a rename's person-path `set`, all in
  `memberCommit.ts` or scripts; `solverConfigReadCoverage.test.ts` pins every module that touches the document.
- E13. A month already registered («bound») gives Auto its stored `fairnessMonth` record as the eligibility
  (`bodyFromRecord`, defined `v3MonthSources.ts:48`, called :89); only a month without a record is resolved from the live roster,
  which seats only worship members whose Tipo includes `voz` (`fairnessEligibility.ts:147-150`).
- E14. Other private or operational types carry a member id as a plain string, not a reference: in a
  field `memberId` on `availabilityConflict` (an admin-reviewed conflict, ids only), `notificationOutbox`
  (queued email and push, delivered to the member's current email or devices), `memberPrivate`, `memberPhoto`
  and `memberPrivateBackup`; in a field `member` on `calendarFeed`, `passwordAttempts`, `memberActivity`,
  `memberNoticeState` and `adminChatUsage`.

## Decisions

### D1. Anonymize always, then try a hard delete

The writer first turns the member's profile (`memberPrivate.<id>`, E0a) into an anonymous, disabled,
unassignable placeholder and deletes their photo document (D3 step B), then tries `deleteMember(id)`, which
deletes the stub and every data document in one transaction (E0f). A referential-integrity refusal is the expected outcome for anyone who
has served (E4) and is not an error: the placeholder stays and past services show «Exmiembro». Someone who
never served (no strong reference left once D3 removed the private records) disappears entirely.

Rejected: hard delete only (fails for nearly everyone, E4); deactivation only (`disabled` keeps the name,
email, password hash and photo on the profile, where admins and the Studio read them, E6, and Apple says
deactivation is not deletion); deleting the profile and keeping only the stub (every reader takes the
member's fields from the profile when it exists and from the stub otherwise, E0b, so the stub alone reads as
a member with no name and no `disabled`: `accessFromDoc` would call it ACTIVE, `memberAccess.ts:51`, and the
app grants, which are not revoked, D2, would keep working); rewriting past services to drop the person (a
writer of every role document, and it changes the team's history, which Frank chose to keep).

### D2. The door

`POST /api/app/v1/me/delete-account`, body `{ "confirm": "delete-account" }`. Order, as CLAUDE.md requires
(`appAuthStatic.test.ts`): `requireAppSession(request, { needs: "self" })` is the first statement; then
`requireRecentSignIn(session)` (403 `reauth_required`); then the body check (any other body: 400, nothing
else read). App sessions never impersonate (MA1 spec `2026-12-13-member-activity-detail-design.md` E8), so the person deleted is always
`session.sanityId`. Wrapped in `withVerificationRunContext` like its siblings. Answers `jsonNoStore`.

- 200 `{ ok: true }`: the account is anonymized and disabled (D3 step B committed). Step C runs in
  `after()` and its failures do not change this answer.
- 403 `{ error, code: "super_admin" }`: refused for any `role == "super-admin"` («Una cuenta de super-admin
  no se borra desde la app. Pide a otro super-admin que te quite ese rol primero.»). Reason: a super-admin
  is the only one who can make or restore accounts; the last one deleting themselves locks the church out,
  and two of them deleting at once is a race this slice need not solve.
- 409 `{ error, code: "changed" }`: the member document or the rules moved twice under us (D3 step B).
  Nothing was written.
- 503 `{ error, code: "unavailable" }`: a read or the step B transaction failed, or the member is not moved
  (`locateMember(...).moved === false`). Nothing was written; the person is still active and signed in; the
  phone offers «Reintentar» (with «Volver a entrar» again if the grant is no longer recent). Why refuse a
  member that is not moved: none exists (E0a); one appears only after a `restore`, when the data is back on
  the PUBLIC stub and the rollback rule governs; carrying the old asset photo path for that case would add
  a second photo writer to a slice that never needs it. Failing closed costs a retry after the next copy.

**How the end of the session reads.** After step B the server answers the person's app calls with one code,
`account_deleted`, wherever it used to say `account_disabled`: `accessFromDoc` (`memberAccess.ts`) computes
`deleted` from `accountDeletedAt` (added to `ACCESS_PROJECTION`'s `memberFields([...])` list, `memberAccess.ts:35`, so it is read from the profile), and one helper,
`inactiveAppResponse(access)` (it takes anything with a `deleted` flag), replaces every direct `appUnauthorizedResponse("account_disabled")` (11 sites
today, `requireAppSession.ts:76` and `freshAdmin.ts:24,49` among them; a guard test forbids the literal
outside the helper). Two of the 11 sites answer from `EVENT_ERROR.inactive` with no access snapshot in hand
(`jovenes/meetings/[token]/parts/[part]/route.ts:96`, `appJovenesPlannerDoor.ts:101`); the refusal that
produces it (`ministryEventCommit.ts:677`) gains `EVENT_ERROR.deleted` when `access.deleted`, and those two
sites pass `{ deleted: error === EVENT_ERROR.deleted }` to the helper. The token route's inactive answers (`app/api/app/v1/auth/token/route.ts:52`, and :77 inside `subjectStatus`) gives
`error_description: account_deleted` the same way. The server cannot say `account_deleted` after a hard
delete (no document, D3 C.4), so the phone does not rely on the code alone (D5 step 4: the «delete sent»
mark). App grants are NOT revoked: `disabled` already makes them useless (E2), and a revoked grant answers
`invalid_token`, which would hide the signal; they name only an id and lapse on their own.

### D3. The orchestrator `deleteOwnAccount(memberId)` — `app/utils/memberSelfDeleteCommit.ts`

The only module that decides an account deletion. It writes no member field and no member data document
itself: the placeholder patch, the photo delete and the backup delete are new functions of
`memberPrivateWrite.ts`, the one writer of member data (E0c), so the writer guard keeps its meaning and its
allow-list. Called only by the D2 route; its
`sweepDeletedAccounts()` only by the daily cron (coverage test, D7). It never writes a private record
itself: each private record is erased by a new function of the module that already owns it (E8), so every
single-writer invariant and its guard test stays true; CLAUDE.md's writer lists gain one line each. Each
such function is idempotent: it reads the ids it deletes fresh, deletes them by explicit id (so a re-run
finds nothing and does nothing), refuses an untokened client before the read (an untokened read answers
«nothing» with no error), and throws on failure.

The order is chosen for safety: NOTHING is erased while the account is still live. Erasing first would let
anyone with a recent session reset the password limiter (`passwordAttempts`, CLAUDE.md invariant), the
admin chat's spend cap (`adminChatUsage`, ADR-0060) and the sign-in audit (`loginEvent`) as often as they
like, by making the member patch fail on purpose (two revision conflicts from their own pings) and never
completing. So the only pre-commit work is reading, and the one commit both detaches the person from the
rules and kills the account.

- **Step A — pinned reads.** `locateMember(id)` (E0c; it reads the stub and the profile in one tokened
  query and drops anything whose stub is missing or not `teamMembers`): missing → 404 (cannot happen from a
  live session; fail closed); `moved === false` → 503 (D2). Then the whole profile, read by a new
  `readProfileForDeletion(loc)` in `memberPrivateWrite.ts` (`*[_id == $docId][0]` with `docId = loc.docId`;
  that module already reads the profile by its id, `removeMemberPhoto`, so the reader guard needs no new
  entry). It returns the `_rev`, `role`, `member_name`, `alias` and the list of the profile's stored keys
  (never their values outside the module), and the patch is pinned to THIS `_rev` (the data revision); a
  profile that moved between the two reads conflicts in step B and takes the retry. `role == "super-admin"` → 403 (D2). Then the rules document,
  `solverConfigPickGroq("{ _id, _rev, ... }")`, with its `_id` and `_rev` (E0g).
- **Step B — one transaction: two patches, each under its own `ifRevisionId`, and one delete** (the
  precedent: a rename adds its member patch with `addMemberPatch` and its rules patch at `solverConfigDocId`
  in one transaction, `commitPlan`, `memberCommit.ts:385-386`).
  1. **The rules patch** (only when something names the person; else left out of the transaction). A new
     pure `memberRuleCleanupPatch(stored, match)` in `memberDelete.ts` (beside `solverPoolCleanupPatch`,
     which it calls for the pools) builds the RAW stored arrays with the person taken out: the id removed
     from `sundayLeads`, `saturdayLeads` and `support`; every restriction whose `person` is the person
     removed; every conflict naming the person on either side removed; the person removed from each
     presence's `persons`, and a presence then left with fewer than `RECORD_LIMITS.presenceMembersMin` (2,
     `fairnessVocabulary.ts:92`) people removed whole, because Auto refuses a presence under that limit
     (`presence_members`, `fairnessEligibility.ts:250`) as the rule editor does («de ${lo} a ${hi} personas»,
     `ruleEdits.ts:571`). The person is matched by `_id` when the document carries `personTokens: "id"`
     (production, E5), else by `rulePersonNamesMember` (`memberRuleNames.ts`, the resolver's own match:
     trimmed, case-insensitive, `member_name` or `alias`) against step A's names; D12 keeps names and
     aliases unique across the roster, disabled people included (E11), so no namesake is matched. Names
     mode returns after an ADR-0092 `--to-names` rollback, so it is tested, not assumed away. Every other
     item keeps its bytes and its `_key`. The patch `set`s only the changed fields plus the stamp
     (`updatedAt`, `updatedBy: "account-deletion"`), on `solverConfigDocId(stored)` under its `_rev`. It MUST land with the member patch: the member patch
     empties `memberType`, and from then on any rule that names the person refuses every Auto with
     `no_tipo` (E12); in one transaction there is no window and no half state.
     Why a targeted patch and not `writeSolverConfig`'s full chain: the chain re-parses and re-keys every
     rule, so ANY other rule that is already broken (another person gone, a stale name) would refuse the
     write and block a deletion Apple requires to work; and it rewrites all six fields where only the
     person's items change. The targeted patch follows `deleteMember`'s pool patch, removes only what names
     this person, and cannot make a valid item invalid (it removes whole items, and trims a presence only
     while at least the minimum stays). CLAUDE.md's list of targeted writers, ADR-0049 and ADR-0092 gain
     this writer; `solverConfigReadCoverage.test.ts`'s entry for the module that holds it says so.
  2. **The profile patch and the photo delete**, added by ONE new function of `memberPrivateWrite.ts`,
     `addAccountDeletion(tx, loc, expectedRev, now, storedKeys)`: it refuses a `loc` that is not moved
     (throws; step A already answered 503), adds ONE patch on `loc.docId` under `ifRevisionId(expectedRev)`,
     and adds `delete(memberPhotoId(id))` (deleting an absent id is a no-op). The SET and KEPT lists live in
     that module beside the patch, exported for the fields test.
     - set: `member_name: "Exmiembro"`, `disabled: true`, `accountDeletedAt: <now ISO>`, `memberType: []`,
       `role: "member"`, `slug: { _type: "slug", current: "exmiembro-" + first 10 hex of sha256(id) }`.
     - unset, KEY-DRIVEN: every stored key of the profile (`storedKeys`, from step A) that does not start
       with `_` and is not in SET or KEPT, plus the fixed list `alias`, `email`, `passwordHash`, `photo`,
       `profilePhoto`, `googlePhotoUrl`, `unavailableDates`, `unavailabilityNotes`, `deviceTokens`,
       `notifPrefs`, `themePref`, `instruments`, `singsAndPlays`, `ministryRoles`, `managesMinistries`,
       `lastSeen` (unsetting an absent key is a no-op). Why key-driven: the copy moved EVERY stored key of a
       member, schema or not (`profileFor` copies `memberDataKeys(member)`, `memberPrivateMigration.ts:713-716`;
       plan §3), so a legacy key outside the schema may sit on a profile, and a schema-only list would leave
       it on the kept placeholder while the screen says it was erased. A key that appears between step A's
       read and the commit changes the `_rev`, so the commit conflicts and step A re-reads the keys.
     - Why not `addMemberPatch`: `assertMemberOps` refuses any root outside `MEMBER_FIELDS`
       (`memberPrivateWrite.ts:70`), so it cannot unset such a key. `addAccountDeletion` is a dedicated
       path inside the one writer module: it still asserts that every SET key is a member field, and it
       writes only `loc.docId`, the profile.
     - KEPT: the profile's `memberId` (readers find the profile by id, not by it, but the migration's state
       and the sweep read it), `ministries` (E7: emptying it would move the placeholder into worship), and
       the stub as it is (`_id`, which past services reference, and `privateSince`; it holds nothing else,
       E0a). The fields test of D7 fails when a new member field or profile field is not classified.
     - Why the photo delete is in the commit and not in step C: it is personal data, not an anti-abuse record
       like those step C keeps until the account is dead, and `/api/member-photo/<key>` serves the bytes of
       `memberPhoto.<id>` to anyone holding a signed URL until it expires (E0d), so the photo stops being
       served at the commit, not later.
     - Name uniqueness (D12) is deliberately not applied: every placeholder is «Exmiembro». A rule cannot
       name one by text (E5, id mode), and D12 keeps refusing a living member renamed to «Exmiembro»
       because `readRoster` includes them (E11).
  - A revision conflict on either document (the person's own `lastSeen` ping is the likely cause) re-runs
    step A once and retries the whole transaction, re-checking the role; a second conflict → 409 `changed`.
    Any other failure → 503. Either way nothing was written.
  - Right after the commit the orchestrator calls a new `forgetMemberAccess(id)` (`memberAccess.ts`; today
    only the test-only `__clearMemberAccessCache` exists, line 59) for this instance: the route's own
    `requireAppSession` has just cached the person as active. Other instances wait out the 30 s TTL, which
    C.3 covers. From the commit on every web, app, MCP and calendar session of the person ends within the
    existing TTLs (E2), whatever step C does.
- **Step C — after the commit, in `after()`** (the precedent of the service-thread message routes; the route
  sets `maxDuration = 60`), so a slow cleanup never turns a committed deletion into a timeout. Each step is
  isolated in its own `try`/`catch`, logged with a hash of the id, never a name; what fails is redone by the
  sweep.
  0. Re-run B.1 alone, as its own `ifRevisionId` patch on a fresh read of the rules (`memberRuleCleanupPatch`;
     nothing to do → no write). When nothing named the person at step A the rules patch was left out of the
     transaction, so a rule naming the person saved between step A and the commit would otherwise refuse
     every Auto with `no_tipo` until the daily sweep; after the commit the rules writer refuses to name the
     placeholder (D4), so this one re-check closes that window.
  1. Erase, in this order: `scrubFairnessName(memberId)` (new, `fairnessMonthWriteRequest.ts`: for each
     `fairnessMonth` whose `people[]` lists the member, set `people[_key=="k"].name` to «Exmiembro», pinned to
     that document's `_rev`, one retry on a conflict; `blocks` stay as the month's fairness history, D5 says
     so; it sets only `people[].name`, which the hash excludes, `fairnessMonthWriteRequest.ts:360-366`, and
     never touches `blocks`, the hash or the stamps; it is a second mutator beside
     `executeFairnessMonthWrites`, so the CLAUDE.md fairness paragraph and ADR-0050 name it, and the
     protected-writer audit registers it); `deleteMemberChatUsage(memberId)` (new, `adminChatServer.ts`:
     `adminChatUsage.<id>.*`); `deleteMemberLoginEvents(memberId)` (new, `app/utils/loginEventCommit.ts`, the
     one runtime deleter of `loginEvent`; `createLoginEvent` stays its only creator; it holds the `email`);
     `deleteOwnFeed(memberId)` (new, `calendarFeedCommit.ts`: `calendarFeed.<id>`); `deletePasswordAttempts`
     (new, `memberPasswordCommit.ts`); `deleteMemberActivity` (exists); `forgetMemberDevices` (new,
     `appPushDeviceCommit.ts`, every `appPushDevice` with `member == $id`); `deleteMemberNoticeState` (new,
     `memberNoticeCommit.ts`, every `memberNoticeState` with `member == $id`); `deleteMemberBackups(memberId)`
     (new, `memberPrivateWrite.ts`, the runtime writer of member data documents: deletes
     `memberPrivateBackup.<id>` and every `memberPrivateBackup.<id>.restored.<stamp>`, the ids from
     `memberDataDocIds` minus the profile and the photo; E0e: each holds the person's name, email and
     password hash as text). The limiter, the spend cap and the audit go only now, when the account can no
     longer use them. The backups go here, not in step B: they are not needed to keep the account dead (a
     `restore` writes the profile's values, the placeholder's, never the backup's, E0j), and keeping step B to
     the documents the kill needs keeps its transaction small; deleting them also means a later `restore`
     cannot bring back the snapshot's photo asset.
  2. (Removed in the 2026-12-17 rebase: a moved member has no photo asset, E0d; the photo document went
     in step B. The numbering below is kept so earlier references stay right.)
  3. Wait 31 s, past the access cache's TTL on every instance, then sweep again: activity, devices, notice
     state (a request already in flight, or a door still trusting its cache, can re-create one, such as the
     phone's push re-registration).
  4. `deleteMember(memberId)` (exists, E3), but ONLY when no `fairnessMonth` lists the person (one tokened
     count, `count(*[_type == "fairnessMonth" && $id in people[].member._ref])`; a failed count skips the
     delete). `people[].member` is a weak reference, so Sanity would let the delete through, and Auto then
     builds a registered month's eligibility from the record's people whether or not they still exist
     (`v3SolveRequest.ts:203-212`): it would seat an id with no document, the planner would show the raw id
     (`PlannerGrid.tsx:706-710`) and saving the month would write a strong reference to a missing document,
     which Sanity refuses. Kept, the placeholder shows «Exmiembro». Otherwise a person nobody references
     (C.1 removed the strong `loginEvent` references first) disappears, and `deleteMember` deletes the stub, the placeholder profile and any data document
     left in one transaction (E0f), and its own pool cleanup (nothing left after step B) and activity delete
     run as for an admin's delete; its 409
     `member_has_references` is the expected outcome for anyone who has served and is silent.
     `deleteMember`'s callers today are the admin DELETE route and the app's admin people door
     (`peopleDoors.test.ts`); `serviceCommitCallers.test.ts` pins `memberCommit`'s importers at module
     level, so `memberSelfDeleteCommit.ts` joins that list.
  5. `revalidateServiceViews()` and `revalidatePath("/me")` (the name changes on ISR pages).
- **MCP grants** are not revoked either: `disabled` already refuses them (E2), and they name only an id.
- **The daily sweep.** `sweepDeletedAccounts()`, called by the existing daily cron that calls `pruneNotices`
  (`app/api/cron/service-reminders/route.ts`). It looks only at placeholders whose `accountDeletedAt` is in
  the last 7 days (a session cannot outlive that; one tokened query on the profiles,
  `*[_type == "memberPrivate" && accountDeletedAt > $since]{memberId}`, then each profile read whole by
  `readProfileForDeletion`, and the owners read with `in $ids`), runs just before `pruneOldNotices`, is
  skipped the same way when the route is 50 s late, and races the route's 55 s bound the way
  `pruneOldNotices` does (`service-reminders/route.ts:146-163`), so it never eats the outbox's budget (a few
  late days cost nothing: step C is the main path and the window is 7 days), and for each: re-runs B.1 alone as its own `ifRevisionId` patch (an admin can type the
  placeholder's name into a rule while it is the only «Exmiembro»; until then Auto names it with the
  existing `no_tipo` line); re-runs C.1 (the backups included); re-applies `addAccountDeletion` (the profile
  patch and the photo delete) pinned to the profile's `_rev` from that read when any stored key outside SET,
  KEPT and the `_` system keys is present, a SET field other than `accountDeletedAt` differs (that one is a timestamp and keeps its first
  value; comparing it would rewrite every day) or `memberPhoto.<id>` exists; a conflict leaves that one for
  the next day. It does not retry C.4.

### D4. Hiding the placeholder from the people lists, and keeping it dead

- The shared rosters keep it (E8c): `adminMembersQuery` and every read built on it still return members
  with `accountDeletedAt`, so a seat they hold shows «Exmiembro», never a raw id. Only what a person
  browses as a list of people leaves them out, after the shared read: `MembersPanel.tsx`'s list, the app
  Personas list built in `appPeopleDoor.ts`, and the MCP `list_members` output.
- The writers refuse to bring it back: `planPatch` (so the admin form, the app door and the MCP chat edit
  all refuse), `setMemberDisabled(…, false)`, `setMemberPasswordAsAdmin`, the admin's `setMemberPhoto` and
  `setKidsAvailability` (`kidsCommit.ts:381`, it writes `unavailableDates`/`unavailabilityNotes`)
  answer 409 «Esta cuenta se
  borró a petición de la persona; crea una nueva si vuelve.» for a member with `accountDeletedAt`. (An
  email or password typed back in would make a deleted account sign-in-able.)
- The rules: a rule that names a member with `accountDeletedAt` is refused like one naming a missing member
  (`RULE_PERSON_GONE`, E12), in the same resolution step of the rules write, and the rule person pickers
  (`ruleEdits.ts` roster, «disabled included») leave placeholders out. Reason: the placeholder stays in the
  rules roster (E8c) and has no Tipo, so a rule naming it refuses every Auto with `no_tipo`, and the admin
  cannot fix that by giving it a Tipo because `planPatch` refuses. The sweep stops looking after 7 days; this
  refusal is what keeps the rules clean after that.
- Schema: `accountDeletedAt` (datetime, read-only, hidden) added to `MEMBER_FIELD_DEFS` and `MEMBER_FIELDS`
  (E0i), so the profile carries it, the readers read it with `priv()`, and a `restore` copies it with the
  rest of the profile (E0j), keeping a restored placeholder dead. The Studio already shows every member
  document read-only (E0h), so nobody types an email or password back in by hand; no Studio change.
- Kids and Jóvenes (E8d): the rosters people pick from leave out members with `accountDeletedAt`
  (`app/api/kids/members/route.ts:20`, the web Kids admin page `app/(client)/kids/admin/page.tsx:61`,
  `app/mcp/reads/kidsRoster.ts:44`, `appKidsRead.ts:99`), and the Kids pair writer refuses a pair that names
  one. A placeholder already in an active `kidsPair` would still be scheduled by the Kids month plan (pairs
  query `kidsMonthPlan.ts:127`, members query :133), shown as «Exmiembro»; no pair references a
  member in production today, and the month plan skipping disabled people stays a follow-up.
- Upcoming services keep the person seated as «Exmiembro»; admins see it in the seat. The person is told
  to warn their leader (D5). No admin notification in this slice.
- A month without a record never seats the placeholder (its Tipo is empty, E13). A month already
  registered keeps the person in its record (its `blocks` are history, D3 C.1), and its exact (`==`) counts
  come from that record (`v3Rules.ts:97-99`), so an Auto run again for that month WILL seat «Exmiembro» where
  such a count names them, and may elsewhere; the admin sees the name in the seat and reassigns it, as for
  anyone who left (which is also why C.4 keeps the placeholder for anyone a record lists). Excluding them from a bound month's body would make the solve disagree with the record the confirm
  checks; the clean fix (the record builder skipping disabled people) belongs to the fairness owner and is a
  follow-up (D6), not this slice.

### D5. iPhone

Perfil → Seguridad: a red row «Eliminar mi cuenta» under «Contraseña».

1. Explanation screen (scrollable): «Se borran tu nombre, correo, foto, contraseña, tu lista de fechas en
   que no puedes y tus notas, tus preferencias y lecturas de avisos, tu actividad y tus sesiones. Se quedan,
   con tu nombre cambiado a "Exmiembro": los servicios en los que participaste o en los que estás asignado,
   los mensajes y propuestas que escribiste en ellos, y los registros de turnos del equipo (los meses
   pasados, este mes y los ya planeados), con los días que marcaste que no podías. Los avisos que ya se
   enviaron pueden seguir mostrando tu nombre hasta que se borren solos. Si tienes servicios próximos,
   avísale a tu líder. Esto no se puede deshacer.» Every clause is checked against D3 and D7's records test:
   what stays is `fairnessMonth` blocks (C.1), `availabilityConflict` (ids and a date, E14), role documents,
   `serviceThread`, `setlistProposal` and `memberNotice` (a notice's text can carry the person's name as
   the one who acted, kept up to 400 days, E8); `mcpProposal` lines (an admin's pending chat proposal) can
   carry it too, and are SHARED_HISTORY. Button «Eliminar mi cuenta» (destructive). Tapping it sends NOTHING.
2. A confirmation alert («¿Eliminar tu cuenta? No se puede deshacer.», «Eliminar» destructive / «Cancelar»).
   Only «Eliminar» sends the POST. «Cancelar» sends nothing.
3. If the server answers `reauth_required`, the existing «Volver a entrar» flow runs; when it succeeds the
   confirmation alert of step 2 is shown AGAIN, and only its «Eliminar» sends the POST. Nothing is re-sent
   on its own.
4. Just before the POST the app stores a «delete sent» mark (keychain, beside the tokens). 200 → the app
   runs its full sign-out and shows a one-line «Tu cuenta se eliminó.» on the sign-in screen;
   `AppModel.signOut` gains a `notice` parameter, because today it ends with `enterSignedOut(notice: nil)`
   (`AppModel.swift:1286`, in `signOut` from line 1264) and its own `push.forgetOnServer()` will meet a 401 that must not overwrite the
   line. While the mark is set, ANY later end of the session (`account_deleted`, `account_disabled`,
   `invalid_token`, `invalid_grant` from the refresh in `TokenEndpoint.swift:58,60`, on a background call,
   on a relaunch) is read as the deletion and shows the same line, which also covers a hard-deleted account
   (D2). A 401 `account_deleted` without the mark shows it too (`APIUnauthorized.classify`,
   `TokenEndpoint.swift:82`, the two `account_disabled` checks at `APIClient.swift:705-707` and :743-745, and
   `case .accountDisabled:` at `AppModel.swift:1376`, notice :1385, gain that code beside `account_disabled`,
   which keeps its own line). The mark is
   cleared by a definite refusal (400, 403, 409, 503) and by any later successful authenticated answer
   (the delete did not commit and the account is alive), so an admin's later disable is never misread. 403
   `super_admin` and 409/503 show the server's message; 503 offers «Reintentar», which goes through the
   alert of step 2 again.

The deletion is immediate, so the screen states no waiting period (Apple asks to state the timeline only
when it is not immediate). Two limits go in the privacy page and docs, not the screen: Sanity keeps a
document's earlier revisions in its history for the plan's retention window (the profile's and the deleted
backup's included), and Sanity's image CDN may still serve a cached copy of a pre-move photo asset to someone
who kept its URL (E0d; `purge` deleted the assets on 2026-12-17).

App Review: the demo account is a plain member (a super-admin would get the 403), and the reviewer may
delete it, so the reviewer-account script can recreate it.

### D6. Scope

- In: the door, the writer (the rules patch included), the `account_deleted` code, D4, the iPhone screen, tests, docs, and the `/privacidad` page's
  deletion paragraph updated to name «Perfil → Seguridad → Eliminar mi cuenta» (the page itself ships
  separately, PR #336).
- Beside it, not in this spec: the App Review demo account is a separate consented script (a plain member,
  dry-run then `--apply`, Frank's yes for the production write); it can recreate the account after a
  reviewer deletes it.
- Out (follow-ups, told to Frank): the same entry on the web `/me` (the web has no recent-sign-in signal
  yet; Frank's parity rule of 2026-12-05 is the reason it is listed, not dropped) and on Android (not on a
  store yet). An admin-side «Borrar datos de esta persona» for someone who asks by message. The Kids month plan
  skipping disabled people (D4). The fairness record builder skipping disabled people in a bound month, and an
  admin notice listing the upcoming seats a deleted person held (D4).

### D7. Tests and docs

- `memberSelfDeleteCommit.test.ts` (orchestrator, fake owners and clients): super-admin refused before any
  write; NO owner function and no erasure runs before the step B commit; a member that is not moved → 503 with nothing written;
  step B is ONE transaction with the profile patch on `loc.docId` (`ifRevisionId` = the profile's `_rev`,
  the exact set/unset lists, `ministries` and `memberId` kept, the stub untouched), the
  `memberPhoto.<id>` delete and, only when something names the person, the rules patch at
  `solverConfigDocId` (`ifRevisionId`); one conflict re-reads both and retries, two → 409
  with nothing written; a non-conflict failure → 503 with nothing written; `forgetMemberAccess` after the
  commit; step C failures still answer 200; step C runs the erasures in order (the backups among them), the second sweep after the wait, and `deleteMember` only when no `fairnessMonth` lists
  the person (a failed count skips it), whose `member_has_references` is silent; no grant is revoked.
- One test per new owner function (idempotent: a second run deletes nothing; untokened client refused;
  explicit ids only). `scrubFairnessName` keeps `contentHashOfStored` equal to the stored hash.
- `memberRuleCleanupPatch` (pure): id mode and names mode; pools, restrictions, conflicts (either side); a
  2-person presence dropped, a 3-person presence trimmed to 2; every untouched item byte-equal with its
  `_key`; no change → `null`.
- The Auto test the reviewer asked for: a production-shaped `solverConfig` (id mode) naming the person in a
  pool, a restriction, a conflict, a 2-person and a 3-person presence, plus the step B placeholder in the
  roster →
  `resolveMonthEligibility` on the cleaned config answers ok (no `presence_members` issue), and on the
  uncleaned config refuses `no_tipo` (the regression this step prevents).
- `memberSelfDeleteFields.test.ts`: every name in `MEMBER_FIELDS`, plus the profile's own `memberId` and
  `photo`, is in at most one of SET and KEPT (the lists `memberPrivateWrite.ts` exports), and every name
  in neither is erased by the key-driven rule (asserted on a profile carrying all of them plus an unknown
  key); the stub's `privateSince` is never written.
- Step C.0: a rule naming the person added between step A and the commit is removed by the re-check; with
  nothing to remove it writes nothing. The rules write refuses a rule naming an `accountDeletedAt` member
  with `RULE_PERSON_GONE`, and the rule pickers leave it out.
- `setKidsAvailability` refuses an `accountDeletedAt` member; the two Jóvenes sites answer
  `account_deleted` for `EVENT_ERROR.deleted`.
- `memberPrivateWrite.test.ts` gains `addAccountDeletion` (refuses a not-moved location; one patch on the
  profile pinned to the given revision; a stored key outside the schema, such as `legacyNote`, is unset; a
  SET key outside `MEMBER_FIELDS` throws; the photo delete in the same transaction),
  `readProfileForDeletion` (returns the keys, never `passwordHash`'s value) and
  `deleteMemberBackups` (deletes the backup and the archived ones by explicit id, never the profile or the
  photo; idempotent). `memberPrivateGuards.test.ts` stays green with no new allow-list entry: the new writes
  live in `memberPrivateWrite.ts`, and `memberSelfDeleteCommit.ts` holds no member field write and no
  literal private id.
- `memberSelfDeleteRecords.test.ts`: every schema type that references `teamMembers` or carries a member id
  field is classified. The field names searched are `member`, `memberId`, `sub`, `recipients`,
  `knownRecipients`, `servedRecipients`, `actors`, `principal`, `appliedBy`, `approvedBy`, `createdBy`,
  `from`, `to`, `by`, `recordedBy` and `updatedBy` (plus any field declared as a reference to `teamMembers`) (E14 and the reviewer's list; a field named after a person that the list misses is the
  test's own gap, so the list lives beside the classification). Each type is SHARED_HISTORY (role documents,
  `setlistProposal`, `serviceThread`, `ministryEvent`, `memberNotice`), SCRUBBED (`fairnessMonth`),
  LIVE_CONFIG (`kidsPair`, D4; `solverConfig`, B.1), IDS_ONLY_KEPT (`availabilityConflict`: an admin record of
  ids that shows «Exmiembro»; `notificationOutbox`: a queued message whose delivery reads the member's email
  and devices, both gone after step B and C, so it delivers nothing), or PERSONAL with its owner function (`memberPhoto`: step B's delete; `memberPrivateBackup`:
  `deleteMemberBackups`), or PLACEHOLDER (`memberPrivate`: rewritten by step B and kept). A new type fails
  until classified. (`mcpProposal` is SHARED_HISTORY: an admin's chat proposal, its lines can
  name the person and it expires on its own; `updatedBy`/`recordedBy`/`appliedBy`/`approvedBy`/`createdBy`/
  `by`/`actors` are actor stamps on shared records, SHARED_HISTORY.)
- The existing single-writer guards stay green unchanged except their documented caller lists
  (`memberActivityCoverage`, `serviceCommitCallers` for `deleteMember`, the protected-writer audit).
- Route test: the session guard runs before the body is read; 400 on a wrong body, `reauth_required` passes
  through, the orchestrator is called with `session.sanityId` only; only the route imports `deleteOwnAccount`
  and only the cron route imports `sweepDeletedAccounts`; `recentSignInCoverage.test.ts` lists the route.
- D4: `adminMembersQuery` still returns an `accountDeletedAt` member; the three lists leave it out;
  `planPatch`, `setMemberDisabled`, `setMemberPasswordAsAdmin` and `setMemberPhoto` refuse.
- The daily sweep: looks only at the last 7 days, batches with `in $ids`, stops at its timeout, runs the
  owners for each id, and nothing when there are none.
- The sweep re-applies the profile patch when a field came back or `memberPhoto.<id>` exists, and writes
  nothing when the placeholder is clean (`accountDeletedAt` ignored in the comparison); it deletes backups
  left behind.
- Access: `accountDeletedAt` → 401 `account_deleted` from `requireAppSession`, `freshAdmin` and every site
  through `inactiveAppResponse`, and `error_description: account_deleted` from the token route; plain
  `disabled` → `account_disabled`; a guard test forbids the literal `appUnauthorizedResponse("account_disabled")`
  outside the helper.
- Kids: the four rosters leave the placeholder out; the pair writer refuses it.
- iOS: `ProfileStore` request/decoding tests; a view-model test that the explanation button and «Cancelar»
  send no request, «Eliminar» sends exactly one, and after a `reauth_required` and a successful «Volver a
  entrar» nothing is sent until «Eliminar» is tapped again; the «delete sent» mark is stored before the POST,
  and with it set any session end (`account_deleted`, `account_disabled`, `invalid_token`, `invalid_grant`)
  → signed out with «Tu cuenta se eliminó.», which `signOut`'s own 401 does not overwrite; the mark is
  cleared by 400/403/409/503 and by a later successful call; without the mark `account_disabled` keeps its
  own line; a snapshot of the explanation screen.
- Docs: CLAUDE.md (each owner's line gains its delete function and caller; the member-data writer line
  gains `addAccountDeletion` and `deleteMemberBackups`; ADR-0095 gains a line on the self-deletion writer; the `solverConfig` targeted
  writers gain the rules patch; the fairness paragraph names `scrubFairnessName`; the N-PE1 «no self delete» line says it
  is about the admin door, and the self-deletion door is listed), ADR-0049, ADR-0050 and ADR-0092 amended,
  docs/MOBILE.md, a new ADR.

### D8. Release

Standard order (CLAUDE.md): gates, one fresh code review of the diff, preview merge and dev alias check,
PR to main, prod alias check, TestFlight. No production data is written by the release itself (no
migration: `accountDeletedAt` is new and absent everywhere). The first real use is a person's own request.

## Post-approval changes (2026-12-17, NOT covered by the review approval)

Adopted from the non-blocking notes of the two approving reviewers. Each is covered by the code review of the
diff, not by the plan review.

- P1. E14 corrected: `calendarFeed.member`, `passwordAttempts.member` and `adminChatUsage.member` are weak
  references (`weak: true` in each schema), not plain strings. Weak references do not block a delete, so no
  decision changes; the records test is written from the schemas, not from E14.
- P2. Line drift: `__clearMemberAccessCache` is at `memberAccess.ts:62`, `presence_members` at
  `fairnessEligibility.ts:249`, the `MEMBER_FIELDS` refusal at `memberPrivateWrite.ts:69`.
- P3. The writer refuses to write a deleted account back to life, in one place. `locateMember` also reads
  `accountDeletedAt` and returns `deleted`; `addMemberPatch` and `commitMemberPhoto` throw a typed
  `MemberDeletedError` for a deleted location (only `addAccountDeletion` writes it). This covers the person's
  own writers (photo, password, availability, preferences) that a door still trusting the 30 s access cache
  on another instance could run just after step B. D4's refusals stay, so admins get the 409 text instead of
  the thrown error. C.3 also re-runs `deleteOwnFeed` and `deletePasswordAttempts`.
- P4. `accessFromDoc`: `active = !!doc && doc.disabled !== true && !doc.accountDeletedAt`, so the kill does not
  depend only on `disabled` staying true.
- P5. C.4 runs only when every C.1 and C.3 step succeeded. After a hard delete the sweep, which finds people
  by their profile, could no longer reach a leftover device token, feed, limiter or notice state.
- P6. The sweep's queries live in `memberPrivateWrite.ts` (a raw reader for the reader guard):
  `listRecentAccountDeletions(since)`. The sweep also looks, with no date limit, for a `memberPhoto` or
  `memberPrivateBackup` whose member's profile has `accountDeletedAt`, deletes it and logs a warning (backups
  hold name, email and password hash; they must not stay because step C and seven sweeps failed). A sweep
  skipped for lateness logs that it was skipped.
- P7. The screen's «tus sesiones» becomes «se cierran tus sesiones»: app and MCP grants are kept (id and
  times only, D2). The records test classifies `appAuthGrant`, `mcpOauthGrant`, `appAuthCodeRedemption` and
  `mcpOauthCodeRedemption` as IDS_ONLY_KEPT, and searches `announcedRecipients` too.
- P8. Two more limits named in the docs and the privacy page: a phone that already loaded the photo keeps it
  until the photo route's private cache expires; a Kids pair's name may carry the person's name (no pair in
  production, checked 2026-12-17).
- P9. Duplicate «Exmiembro» names: the derived solver history keys people by `member_name`
  (`solverHistory.ts`), so two placeholders in the window would show the month generator's «Nombres
  repetidos» warning. The history derivation skips members with `accountDeletedAt` if the code allows it
  without changing anyone else's history; otherwise the limit is written down here and in the ADR.
- P10. Older iPhone builds and Android do not know `account_deleted`: they fall back to the
  `invalid_token`/`invalid_grant` path and sign out without the line. docs/MOBILE.md says so.
- P11. A test for the race of a rules save checked before the commit and landing after C.0: the sweep removes
  it, and until then the rules write refuses whole-document saves that keep that rule (D4).
- P12. The ADR states that 5.1.1(v) is met for a super-admin because another super-admin can remove the role
  first (D2's 403).
- P13. Release check done 2026-12-17, read-only: 45 `teamMembers` stubs, 0 without `privateSince`, 45
  profiles, 0 `kidsPair` with members. ADR-0095's own status line still says R1 is not released; it is
  corrected in this delivery.
