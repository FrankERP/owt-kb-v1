# «Eliminar mi cuenta»: a member deletes their own account from the app (AD1)

Status: DRAFT for adversarial plan review, round 4 (critical tier: a new production writer of `teamMembers` and of
the private records that name a member, behind the app's auth boundary).
Author: the App Store thread, 2026-12-15.

## Requirement

Apple's App Review Guideline 5.1.1(v): an app that lets people sign in to an account must let them start
the deletion of that account from inside the app. Deactivating it is not enough; the person must be told
what happens and when. Reauthentication before deleting is allowed.

Frank, 2026-12-15 20:08Z: «que esté también en iOS / Si la app ya está lista para estar en la app store,
dime los pasos siguientes». The thread proposed (and Frank accepted, 23:03Z, «vamos a enfocarnos en poderla
poner en la app stoe»): deletion from Perfil in the iPhone app; the person's data is erased; services they
already served keep their place in the history, shown as «Exmiembro».

## What exists (evidence, verified on `fb27ab0`, 2026-12-15)

- E1. No self sign-up: an account is a `teamMembers` document an admin made. Google and email/password
  only sign in to an existing document found by `email` (`auth.ts`). A document with no `email` and no
  `passwordHash` cannot be signed in to.
- E2. `disabled: true` is the kill switch. `getMemberAccess`/`accessFromDoc` (`app/utils/memberAccess.ts`
  line 48: `active = !!doc && doc.disabled !== true`). Web: `auth.ts`'s JWT callback drops `sanityId` when
  the member is inactive (30 s TTL). App: `requireAppSession` answers 401 `account_disabled`
  (`app/appAuth/requireAppSession.ts:76`). MCP grants check the same access. Calendar feed:
  `app/api/calendar/[memberId]/[generation]/[token]/route.ts` serves only an active member (404 otherwise).
- E3. Hard delete exists for admins: `deleteMember` (`app/utils/memberCommit.ts`): type-pinned, then
  `writeClient.delete(id)`; a strong reference answers 409 `member_has_references` with `offerRetire`
  (`app/utils/memberDelete.ts`). After a delete: `deleteMemberActivity(id)` and `solverPoolCleanupPatch`
  on `solverConfig` under its `_rev`.
- E4. In production (2026-12-15, read-only query): 45 members, 2 active super-admins, no member named
  «Exmiembro». Document types that reference a member: `adminChatUsage`, `fairnessMonth`, `loginEvent`,
  `ministryEvent`, `saturday_role`, `serviceThread`, `setlistProposal`, `special_role`, `sunday_role`. Every
  person who has served is strongly referenced by a role document, so a hard delete fails for them.
- E5. The solver rules document stores `personTokens: "id"` (ADR-0092): rules name people by `_id`, so a
  rename neither detaches a rule nor leaves the person's name in rule text (`memberRuleRename.ts` header).
- E6. `teamMembers` fields (`sanity/schemas/worshipTeam.ts`): `member_name`, `slug`, `alias`, `email`,
  `role`, `disabled`, `ministries`, `ministryRoles`, `managesMinistries`, `themePref`, `deviceTokens`,
  `notifPrefs`, `memberType`, `instruments`, `singsAndPlays`, `profilePhoto`, `googlePhotoUrl`, `lastSeen`,
  `passwordHash`, `unavailableDates`, `unavailabilityNotes`. The dataset is public: a non-dotted document is
  world-readable, so whatever stays on the member document stays public.
- E7. An absent or empty `ministries` is read as worship (`WORSHIP_AUDIENCE_GROQ_FILTER` in
  `app/ministries.ts`). Emptying it would move a Jóvenes or Kids person INTO worship audiences.
- E8. Private records keyed to a member (dotted ids, read with a token) and the module that owns each
  (CLAUDE.md «Single writers»): `memberActivity.<sha256(id)>` → `memberActivityCommit.ts`
  (`deleteMemberActivity`); `appPushDevice.<sha256(token)>` (field `member`) → `appPushDeviceCommit.ts`, the
  ONLY writer; `memberNoticeState.<originKey>.<id>` → `memberNoticeCommit.ts`, the ONLY writer;
  `calendarFeed.<id>` → `calendarFeedCommit.ts`; `passwordAttempts.<id>` → `memberPasswordCommit.ts`;
  `adminChatUsage.<id>.<YYYY-MM>` → `adminChatServer.ts`; `loginEvent` (strong `member` reference, holds the
  `email`) → written only by `auth.ts`'s sign-in event, deleted today only by an operator in the Studio and
  by the verification reset; `appAuthGrant.*` (field `sub`) → `app/appAuth/grantStore.ts`
  (`revokeAppGrant`); `mcpOauthGrant.*` (field `sub`) → `app/mcp/oauth/grantStore.ts` (`revokeGrant`).
  Guards hold the single writers: `pushDeviceCoverage.test.ts`, `memberNoticeWriters.test.ts`,
  `memberActivityCoverage.test.ts`. `memberNotice.recipients` lists ids only and is kept 400 days
  (`NOTICE_KEEP_DAYS`); a notice's text can name a person as the one who acted.
- E8b. `fairnessMonth.YYYY-MM` (dotted) lists every worship person of the month in `people[]`: a weak
  `member` reference, a display snapshot `name`, and `blocks[]` (date, unavailable, excludedRoles) that feed
  the fairness balances. It is mutated only through `executeFairnessMonthWrites`
  (`fairnessMonthWriteRequest.ts`). The content hash excludes `_key`, `name` and the stamps
  (`fairnessMonthWriteRequest.ts:360-366`), so rewriting `name` leaves an intact record intact. The admin
  ledger shows the snapshot `name` only for a member that no longer exists (`fairnessLedger.ts:669-672`).
- E8c. `GET /api/admin/members` (`adminMembersQuery`, `serviceReadQueries.ts`) is not only the people list:
  it is the planner's roster (`SOURCE_ENDPOINTS.members`), the rules roster («disabled included»,
  `ruleEdits.ts`), the month editor and others. A seat whose member is missing from it renders the raw
  `_id` (`PlannerGrid.tsx:706-710`).
- E8d. `kidsPair.members[]` are strong references and the Kids month plan schedules active pairs without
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
  `v3Copy.ts:332`); an id that is no member refuses with `RULE_PERSON_GONE` (`solverConfigWriteRequest.ts:591`,
  and `ruleEdits.ts:12-14` explains why such a rule is never saved). A presence item is invalid only when
  `persons` is empty (`solverConfigWriteRequest.ts:286-292`); a restriction or conflict has exactly one or
  two named people. The pools hold ids. CLAUDE.md's `solverConfig` paragraph lists the only targeted
  writers: `deleteMember`'s pool patch, the rule-name repair script and a rename's person-path `set`, all in
  `memberCommit.ts` or scripts; `solverConfigReadCoverage.test.ts` pins every module that touches the document.
- E13. A month already registered («bound») gives Auto its stored `fairnessMonth` record as the eligibility
  (`bodyFromRecord`, `v3MonthSources.ts:88`); only a month without a record is resolved from the live roster,
  which seats only worship members whose Tipo includes `voz` (`fairnessEligibility.ts:147-150`).
- E14. Other private or operational types carry a member id as a plain string field `memberId`, not a
  reference: `availabilityConflict` (an admin-reviewed conflict, ids only), `notificationOutbox` (queued
  email and push, delivered to the member's current email or devices), `calendarFeed`, `passwordAttempts`,
  `memberActivity`, `memberNoticeState`, `adminChatUsage`.

## Decisions

### D1. Anonymize always, then try a hard delete

The writer first turns the member document into an anonymous, disabled, unassignable placeholder (D4),
then tries `writeClient.delete(id)`. A referential-integrity refusal is the expected outcome for anyone who
has served (E4) and is not an error: the placeholder stays and past services show «Exmiembro». Someone who
never served (no strong reference left once D3 removed the private records) disappears entirely.

Rejected: hard delete only (fails for nearly everyone, E4); deactivation only (`disabled` keeps the name,
email and photo public, E6, and Apple says deactivation is not deletion); rewriting past services to drop
the person (a writer of every role document, and it changes the team's history, which Frank chose to keep).

### D2. The door

`POST /api/app/v1/me/delete-account`, body `{ "confirm": "delete-account" }`. Order, as CLAUDE.md requires
(`appAuthStatic.test.ts`): `requireAppSession(request, { needs: "self" })` is the first statement; then
`requireRecentSignIn(session)` (403 `reauth_required`); then the body check (any other body: 400, nothing
else read). App sessions never impersonate (MA1 spec `2026-12-13-member-activity-detail-design.md` E8), so the person deleted is always
`session.sanityId`. Wrapped in `withVerificationRunContext` like its siblings. Answers `jsonNoStore`.

- 200 `{ ok: true }`: the account is anonymized and disabled (D3 step C committed). D3 step D failures do
  not change this answer.
- 403 `{ error, code: "super_admin" }`: refused for any `role == "super-admin"` («Una cuenta de super-admin
  no se borra desde la app. Pide a otro super-admin que te quite ese rol primero.»). Reason: a super-admin
  is the only one who can make or restore accounts; the last one deleting themselves locks the church out,
  and two of them deleting at once is a race this slice need not solve.
- 409 `{ error, code: "changed" }`: the member document moved twice under us (D3 step C).
- After step C, every app request of the person answers 401 `account_deleted` instead of
  `account_disabled`: `ACCESS_PROJECTION` (`memberAccess.ts:32`) gains `accountDeletedAt`, the access result
  carries `deleted`, and `requireAppSession` (`requireAppSession.ts:76`) picks the code. The phone shows «Tu
  cuenta se eliminó.» for that code wherever it arrives (a lost 200, a background call racing the delete, a
  relaunch), and keeps «Tu acceso está desactivado…» for an admin's disable, so the two are never confused.
- 503 `{ error, code: "unavailable" }`: a read, a step B erasure or the step C patch failed. The member
  document is not anonymized and the person is still active and signed in; whatever step B already erased
  stays erased; the phone offers «Reintentar» (with «Volver a entrar» again if the grant is no longer
  recent).

### D3. The orchestrator `deleteOwnAccount(memberId)` — `app/utils/memberSelfDeleteCommit.ts`

The only module that writes the account-deletion fields of `teamMembers`. Called only by the D2 route
(coverage test, D7). It never writes a private record itself: each private record is erased by a new
function of the module that already owns it (E8), so every single-writer invariant and its guard test
stays true; CLAUDE.md's writer lists gain one line each. Each such function is idempotent: it reads the
ids it deletes fresh, deletes them by explicit id (so a re-run finds nothing and does nothing), refuses an
untokened client before the read (an untokened read answers «nothing» with no error), and throws on failure.

- **Step A — pinned read.** `*[_id == $id][0]{ _id, _type, _rev, role, profilePhoto, member_name, alias }` with the server
  client (token). Missing, a draft id, or `_type != "teamMembers"` → 404 (cannot happen from a live
  session; fail closed). `role == "super-admin"` → 403 (D2).
- **Step B — detach the person from the live rules, then erase private data while the person is still
  signed in**, in this order, each awaited; the first that throws ends the request with 503 and step C does
  not run (the phone offers «Reintentar»; a retry redoes every step from A, and the steps already done find
  nothing):
  0. `removeMemberFromRules(memberId, names)` (new, `memberCommit.ts`, beside `deleteMember`'s pool patch;
     `names` are step A's `member_name` and `alias`). It MUST run before step C: step C empties `memberType`,
     and from then on any rule that names the person refuses every Auto with `no_tipo` (E12). It reads
     `solverConfig` fresh with its `_rev` and builds, with a new pure `memberRuleCleanupPatch(stored, token)`
     in `memberDelete.ts` (beside `solverPoolCleanupPatch`, which it calls for the pools), the RAW stored
     arrays with the person taken out: the id removed from `sundayLeads`, `saturdayLeads` and `support`;
     every restriction whose `person` is the person removed; every conflict naming the person on either side
     removed; the person removed from each presence's `persons`, and a presence left with no one removed. The
     person is matched by `_id` when the document carries `personTokens: "id"` (production, E5), else by
     `rulePersonNamesMember` (`memberRuleNames.ts`, the resolver's own match: trimmed, case-insensitive,
     `member_name` or `alias`) against step A's names; D12 keeps names and aliases unique across the roster,
     disabled people included (E11), so no namesake is matched. Names mode returns after an ADR-0092
     `--to-names` rollback, so it is tested, not assumed away. Every other item keeps its bytes and its `_key`. Nothing to remove → no
     write. Otherwise one `set` of only the changed fields plus the usual stamp (`updatedAt`, `updatedBy:
     "account-deletion"`) under `ifRevisionId`; a conflict re-reads and retries once; a second conflict or
     any other failure throws (→ 503, the person is still active, a retry finishes).
     Why a targeted patch and not `writeSolverConfig`'s full chain: the chain re-parses and re-keys every
     rule, so ANY other rule that is already broken (another person gone, a stale name) would refuse the
     write and block a deletion Apple requires to work; and it rewrites all six fields where only the
     person's items change. The targeted patch is the precedent `deleteMember`'s pool patch set, removes only
     what names this person, and cannot make a valid item invalid (it removes whole items, and trims a
     presence only while one person is left). CLAUDE.md's list of targeted writers, ADR-0049 and ADR-0092
     gain this writer; `solverConfigReadCoverage.test.ts`'s `memberCommit.ts` entry says so.
  1. `scrubFairnessName(memberId)` (new, `fairnessMonthWriteRequest.ts`): for each `fairnessMonth` whose
     `people[]` lists the member, set `people[_key=="k"].name` to «Exmiembro», pinned to that document's
     `_rev`, one retry on a conflict. `blocks` stay: they are the month's fairness history, kept like the
     services themselves (D5 says so to the person). Registered in the protected-writer audit beside the
     executor. It is a second mutator of `fairnessMonth` beside `executeFairnessMonthWrites`, so the CLAUDE.md
     fairness paragraph («mutated only through») and ADR-0050 are amended to name it, with its one field: it
     sets only `people[].name`, which the hash excludes, and never touches `blocks`, the hash or the stamps.
  2. `deleteMemberActivity(memberId)` (exists); its `false` counts as a failure here.
  3. `forgetMemberDevices(memberId)` (new, `appPushDeviceCommit.ts`): every `appPushDevice` with
     `member == $id`.
  4. `deleteMemberNoticeState(memberId)` (new, `memberNoticeCommit.ts`): every `memberNoticeState` with
     `member == $id`.
  5. `deletePasswordAttempts(memberId)` (new, `memberPasswordCommit.ts`): `passwordAttempts.<id>`.
  6. `deleteMemberChatUsage(memberId)` (new, `adminChatServer.ts`): `adminChatUsage.<id>.*`.
  7. `deleteMemberLoginEvents(memberId)` (new, `app/utils/loginEventCommit.ts`, the one runtime deleter of
     `loginEvent`; `auth.ts` stays its only creator): every `loginEvent` with `member._ref == $id`.
  Grants and the calendar feed are NOT touched here: revoking a grant would end the very session the
  person needs to retry, and deleting `calendarFeed.<id>` resets its generation, which would revive old
  feed links if step C then failed.
- **Step C — anonymize, one patch, `ifRevisionId(A._rev)`.**
  - set: `member_name: "Exmiembro"`, `disabled: true`, `accountDeletedAt: <now ISO>`, `memberType: []`,
    `role: "member"`, `slug: { _type: "slug", current: "exmiembro-" + first 10 hex of sha256(id) }`.
  - unset: `alias`, `email`, `passwordHash`, `profilePhoto`, `googlePhotoUrl`, `unavailableDates`,
    `unavailabilityNotes`, `deviceTokens`, `notifPrefs`, `themePref`, `instruments`, `singsAndPlays`,
    `ministryRoles`, `managesMinistries`, `lastSeen`.
  - kept: `_id` (past services reference it) and `ministries` (E7: emptying it would move the placeholder
    into worship). The fields test of D7 fails when a new `teamMembers` field is not classified.
  - A revision conflict (the person's own `lastSeen` ping is the likely cause) re-runs step A once and
    retries with the new `_rev`, re-checking the role; a second conflict → 409 `changed`. Any other failure
    → 503. In both cases the person is still active and signed in, step B's erasures stand, and a retry
    completes the deletion.
  - `disabled: true` lands in the same patch as the erasure, so from this commit on every web, app, MCP and
    calendar session of the person ends within the existing TTLs (E2), whatever step D does. Right after the
    commit the orchestrator drops the person's entry from this instance's access cache (the route's own
    `requireAppSession` has just cached them as active); other instances still wait out the 30 s TTL, which
    D.1 covers.
  - If step C never commits and the person gives up, B.0 has already taken them out of the rules and B.3/B.4
    have forgotten their devices and notice reads while they stay an active member. Accepted: they asked to
    be deleted, their next retry finishes it, and nothing of anyone else's changed. The orchestrator logs
    `account_delete_incomplete` with the hashed id so an operator can see it; the ADR states the trade.
  - Name uniqueness (D12) is deliberately not applied: every placeholder is «Exmiembro». A rule cannot name
    one by text (E5, id mode), and D12 keeps refusing a living member renamed to «Exmiembro» because
    `readRoster` includes them (E11).
- **Step D — after the answer is decided (it is 200 from here).** The route answers 200 at once and runs
  step D in Next's `after()` (the precedent of the service-thread message routes), so a slow cleanup never
  turns a committed deletion into a timeout the phone would read as a failure. Each step isolated in its
  own `try`/`catch`, logged with a hash of the id, never a name. If the 200 is still lost (the network),
  the phone's retry meets 401 `account_disabled`, and D5 reads that, after a sent delete, as success.
  1. Wait 31 s inside `after()` (the route sets `maxDuration = 60`), past the access cache's 30 s TTL on
     every instance, then sweep again: B.2, B.3 and B.4. A request that was already in flight, or a door that still trusts the
     30 s access cache, can re-create an activity record, a push device (the phone's re-registration after
     «Volver a entrar») or a notice read state just after step C.
  2. `deleteOwnFeed(memberId)` (new, `calendarFeedCommit.ts`): `calendarFeed.<id>`. The feed already
     answers 404 for a disabled member (E2).
  3. Revoke every live `appAuthGrant` and `mcpOauthGrant` whose `sub` is the id, in every origin, through
     each store's own revoke function (reason `account_deleted`). Disabled already makes them useless.
  4. Delete the profile photo asset read in step A, when nothing references it any more
     (`count(*[references($assetId)]) == 0`): its CDN URL is public. The same check-and-delete runs for any
     photo the sweep unsets later (a photo uploaded inside the cache window).
  5. `deleteMember(memberId)` (exists, E3), but ONLY when no `fairnessMonth` lists the person (one tokened
     count, `count(*[_type == "fairnessMonth" && $id in people[].member._ref])`; a failed count skips the
     delete). `people[].member` is a weak reference, so Sanity would let the delete through, and Auto then
     builds a registered month's eligibility from the record's people whether or not they still exist
     (`v3SolveRequest.ts:203-212`): it would seat an id with no document, the planner would show the raw id
     (`PlannerGrid.tsx:706-710`) and saving the month would write a strong reference to a missing document,
     which Sanity refuses. Kept, the placeholder shows «Exmiembro». Otherwise a person nobody references disappears, and its own pool
     cleanup (normally nothing left after B.0) and activity delete run as they do for an admin's delete; its
     409 `member_has_references` is the expected outcome for anyone who has served and is silent; its 409
     pool-cleanup failure is logged. `deleteMember`'s callers today are the admin DELETE route and the app's
     admin people door (`peopleDoors.test.ts`); `serviceCommitCallers.test.ts` pins `memberCommit`'s importers
     at module level, so `memberSelfDeleteCommit.ts` joins that list.
  6. `revalidateServiceViews()` and `revalidatePath("/me")` (the name changes on ISR pages).
- **The daily sweep.** `sweepDeletedAccounts()`, exported by `memberSelfDeleteCommit.ts` (so step C's set
  and unset lists keep one writer), called by the existing daily cron that calls `pruneNotices`
  (`app/api/cron/service-reminders/route.ts`). It runs, for every member with `accountDeletedAt` (one query
  for those ids; normally none): B.0 (an admin can type the placeholder's name into a rule while it is the
  only «Exmiembro»; until the sweep, Auto names it with the existing `no_tipo` line), B.2–B.7, D.2, D.3, and
  step C's set and unset lists again as one `ifRevisionId` patch when any UNSET field is present or a SET
  field other than `accountDeletedAt` differs (that one is a timestamp and keeps its first value; comparing
  it would rewrite every day) (a request already in flight inside the 30 s access cache, such as the photo upload, an
  availability save or the `lastSeen` ping, can write a field back just after step C). This catches anything
  step D missed within a day, with no admin action. Each sweep step is isolated like step D. The D.5
  hard delete is not retried by the sweep.

### D4. Hiding the placeholder from the people lists, and keeping it dead

- The shared rosters keep it (E8c): `adminMembersQuery` and every read built on it still return members
  with `accountDeletedAt`, so a seat they hold shows «Exmiembro», never a raw id. Only what a person
  browses as a list of people leaves them out, after the shared read: `MembersPanel.tsx`'s list, the app
  Personas list built in `appPeopleDoor.ts`, and the MCP `list_members` output.
- The writers refuse to bring it back: `planPatch` (so the admin form, the app door and the MCP chat edit
  all refuse), `setMemberDisabled(…, false)` and `setMemberPasswordAsAdmin` answer 409 «Esta cuenta se
  borró a petición de la persona; crea una nueva si vuelve.» for a member with `accountDeletedAt`. (An
  email or password typed back in would make a deleted account sign-in-able.)
- Schema: `accountDeletedAt` (datetime, read-only, hidden) on `teamMembers`.
- Kids and Jóvenes (E8d): the rosters people pick from leave out members with `accountDeletedAt`
  (`app/api/admin/kids/members/route.ts:19`, `app/mcp/reads/kidsRoster.ts:43`, `appKidsRead.ts:98`), and the
  Kids pair writer refuses a pair that names one. A placeholder already in an active `kidsPair` would still be
  scheduled by the Kids month plan (`kidsMonthPlan.ts:133`), shown as «Exmiembro»; no pair references a
  member in production today, and the month plan skipping disabled people stays a follow-up.
- Upcoming services keep the person seated as «Exmiembro»; admins see it in the seat. The person is told
  to warn their leader (D5). No admin notification in this slice.
- A month without a record never seats the placeholder (its Tipo is empty, E13). A month already
  registered keeps the person in its record (its `blocks` are history, D3 B.1), and its exact (`==`) counts
  come from that record (`v3Rules.ts:97-99`), so an Auto run again for that month WILL seat «Exmiembro» where
  such a count names them, and may elsewhere; the admin sees the name in the seat and reassigns it, as for
  anyone who left (which is also why D.5 keeps the placeholder for anyone a record lists). Excluding them from a bound month's body would make the solve disagree with the record the confirm
  checks; the clean fix (the record builder skipping disabled people) belongs to the fairness owner and is a
  follow-up (D6), not this slice.

### D5. iPhone

Perfil → Seguridad: a red row «Eliminar mi cuenta» under «Contraseña».

1. Explanation screen (scrollable): «Se borran tu nombre, correo, foto, contraseña, tu lista de fechas en
   que no puedes y tus notas, tus preferencias y lecturas de avisos, tu actividad y tus sesiones. Se quedan,
   con tu nombre cambiado a "Exmiembro": los servicios en los que participaste o en los que estás asignado,
   los mensajes y propuestas que escribiste en ellos, y los registros de turnos del equipo (los meses
   pasados, este mes y los ya planeados), con los días que marcaste que no podías. Los avisos que ya se
   enviaron al equipo se borran solos con el tiempo. Si tienes servicios próximos, avísale a tu líder. Esto
   no se puede deshacer.» Every clause is checked against D3 and D7's records test: what stays is
   `fairnessMonth` blocks (B.1), `availabilityConflict` (ids and a date, E14), role documents,
   `serviceThread`, `setlistProposal` and `memberNotice`. Button «Eliminar mi cuenta» (destructive). Tapping it sends NOTHING.
2. A confirmation alert («¿Eliminar tu cuenta? No se puede deshacer.», «Eliminar» destructive / «Cancelar»).
   Only «Eliminar» sends the POST. «Cancelar» sends nothing.
3. If the server answers `reauth_required`, the existing «Volver a entrar» flow runs; when it succeeds the
   confirmation alert of step 2 is shown AGAIN, and only its «Eliminar» sends the POST. Nothing is re-sent
   on its own.
4. 200 → the app runs its full sign-out (`AppModel.signOut`: tokens, keychain, cached me and services, push
   registration) and shows a one-line «Tu cuenta se eliminó.» on the sign-in screen. A 401
   `account_deleted` anywhere (D2) does the same; `APIClient.swift:705-707` and `AppModel.swift:1378` gain
   that code beside `account_disabled`. 403 `super_admin` and 409/503 show the server's message; 503 offers «Reintentar», which
   goes through the alert of step 2 again.

The deletion is immediate, so the screen states no waiting period (Apple asks to state the timeline only
when it is not immediate). Two limits go in the privacy page and docs, not the screen: Sanity keeps a
document's earlier revisions in its history for the plan's retention window, and a photo the person
replaced earlier is an asset nothing references (`memberPhotoCommit` never deleted old assets).

App Review: the demo account is a plain member (a super-admin would get the 403), and the reviewer may
delete it, so the reviewer-account script can recreate it.

### D6. Scope

- In: the door, the writer (B.0 included), D4, the iPhone screen, tests, docs, and the `/privacidad` page's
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
  Deleting earlier replaced photo assets.

### D7. Tests and docs

- `memberSelfDeleteCommit.test.ts` (orchestrator, fake owners and clients): super-admin refused before any
  write; B.0 runs first and its throw → 503 with nothing else written; B runs in order and the first throw → 503 with no member patch; C carries `ifRevisionId`, the
  exact set/unset lists, keeps `ministries`; one conflict re-reads and retries, two → 409; a non-conflict
  C failure → 503; D failures still answer 200; D runs the sweep, the feed, the grants, the photo (only
  when unreferenced) and `deleteMember`, whose `member_has_references` is silent.
- One test per new owner function (idempotent: a second run deletes nothing; untokened client refused;
  explicit ids only). `scrubFairnessName` keeps `contentHashOfStored` equal to the stored hash.
- `memberRuleCleanupPatch` (pure): id mode and names mode; pools, restrictions, conflicts (either side),
  presence trimmed and an emptied presence dropped; every untouched item byte-equal with its `_key`; no
  change → `null`. `removeMemberFromRules`: `ifRevisionId`, one retry, a second conflict throws.
- The Auto test the reviewer asked for: a production-shaped `solverConfig` (id mode) naming the person in a
  pool, a restriction, a conflict and a presence, plus the step C placeholder in the roster →
  `resolveMonthEligibility` on the cleaned config answers ok, and on the uncleaned config refuses `no_tipo`
  (the regression this step prevents).
- `memberSelfDeleteFields.test.ts`: every field of `worshipTeam.ts` is in exactly one of SET, UNSET, KEPT.
- `memberSelfDeleteRecords.test.ts`: every schema type that references `teamMembers` or carries a member id
  field is classified. The field names searched are `member`, `memberId`, `sub`, `recipients`,
  `knownRecipients`, `servedRecipients`, `principal`, `appliedBy`, `from`, `to`, `by`, `recordedBy` and
  `updatedBy` (E14 and the reviewer's list; a field named after a person that the list misses is the
  test's own gap, so the list lives beside the classification). Each type is SHARED_HISTORY (role documents,
  `setlistProposal`, `serviceThread`, `ministryEvent`, `memberNotice`), SCRUBBED (`fairnessMonth`),
  LIVE_CONFIG (`kidsPair`, D4; `solverConfig`, B.0), IDS_ONLY_KEPT (`availabilityConflict`: an admin record of
  ids that shows «Exmiembro»; `notificationOutbox`: a queued message whose delivery reads the member's email
  and devices, both gone after step C, so it delivers nothing), or PERSONAL with its owner function. A new
  type fails until classified. (`mcpProposal.principal` is PERSONAL with the MCP grant store's owner;
  `updatedBy`/`recordedBy`/`appliedBy`/`by` are actor stamps on shared records, SHARED_HISTORY.)
- The existing single-writer guards stay green unchanged except their documented caller lists
  (`memberActivityCoverage`, `serviceCommitCallers` for `deleteMember`, the protected-writer audit).
- Route test: the session guard runs before the body is read; 400 on a wrong body, `reauth_required` passes
  through, the orchestrator is called with `session.sanityId` only; only the route imports `deleteOwnAccount`
  and only the cron route imports `sweepDeletedAccounts`; `recentSignInCoverage.test.ts` lists the route.
- D4: `adminMembersQuery` still returns an `accountDeletedAt` member; the three lists leave it out;
  `planPatch`, `setMemberDisabled` and `setMemberPasswordAsAdmin` refuse.
- The daily sweep: runs the owners for each `accountDeletedAt` id, and nothing when there are none.
- The sweep re-applies step C when a field came back, and writes nothing when the placeholder is clean
  (`accountDeletedAt` ignored in the comparison); an unset photo's asset is deleted when unreferenced.
- D.5: a person listed in any `fairnessMonth` is not hard-deleted; a failed count skips the delete.
- Access: `accountDeletedAt` → 401 `account_deleted`; plain `disabled` → `account_disabled`.
- Kids: the three rosters leave the placeholder out; the pair writer refuses it.
- iOS: `ProfileStore` request/decoding tests; a view-model test that the explanation button and «Cancelar»
  send no request, «Eliminar» sends exactly one, and after a `reauth_required` and a successful «Volver a
  entrar» nothing is sent until «Eliminar» is tapped again; 401 `account_deleted` from any call → signed out
  with «Tu cuenta se eliminó.», 401 `account_disabled` keeps its own line; a snapshot of the explanation screen.
- Docs: CLAUDE.md (each owner's line gains its delete function and caller; the `solverConfig` targeted
  writers gain B.0; the fairness paragraph names `scrubFairnessName`; the N-PE1 «no self delete» line says it
  is about the admin door, and the self-deletion door is listed), ADR-0049, ADR-0050 and ADR-0092 amended,
  docs/MOBILE.md, a new ADR.

### D8. Release

Standard order (CLAUDE.md): gates, one fresh code review of the diff, preview merge and dev alias check,
PR to main, prod alias check, TestFlight. No production data is written by the release itself (no
migration: `accountDeletedAt` is new and absent everywhere). The first real use is a person's own request.
