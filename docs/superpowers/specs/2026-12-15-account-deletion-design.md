# «Eliminar mi cuenta»: a member deletes their own account from the app (AD1)

Status: DRAFT for adversarial plan review (critical tier: a new production writer of `teamMembers` and of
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
- E8. Private records keyed to a member (dotted ids, read with a token):
  `memberActivity.<sha256(id)>` (`deleteMemberActivity`), `appPushDevice.<sha256(token)>` (field `member`),
  `calendarFeed.<id>`, `passwordAttempts.<id>`, `adminChatUsage.<id>.<YYYY-MM>`,
  `memberNoticeState.<originKey>.<id>`, `loginEvent` (strong `member` reference, holds the `email`),
  `appAuthGrant.*` (field `sub`, revoked through `revokeAppGrant`), `mcpOauthGrant.*` (field `sub`, revoked
  through `revokeGrant` in `app/mcp/oauth/grantStore.ts`). `memberNotice.recipients` lists ids only and is
  pruned after 60 days (`pruneNotices`).
- E9. `requireRecentSignIn` (`app/appAuth/recentSignIn.ts`): the app grant was created in the last 10
  minutes, else 403 `reauth_required`; the iPhone already answers it with «Volver a entrar» for the password
  change (`native/ios/Backstage/Views/ProfileViews.swift`, `API/ProfileStore.swift`).
- E10. Lists that show disabled people: the web admin people list (`GET /api/admin/members`, `app/api/admin/members/route.ts`, read by `MembersPanel.tsx`), the app's Personas door
  (`app/utils/appPeopleDoor.ts`, it projects `disabled`), MCP `memberDirectory.ts` and `memberRoster.ts`.
  `setMemberDisabled` re-enables a disabled person; `POST /api/admin/set-password` sets anyone's password.
- E11. Name uniqueness (D12 in `memberCommit.ts`) is judged only when an admin or member CHANGES a name or
  alias; `readRoster` includes disabled people.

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

`POST /api/app/v1/me/delete-account`, body `{ "confirm": "delete-account" }` (any other body: 400, nothing
read). `requireAppSession(request, { needs: "self" })`, then `requireRecentSignIn(session)` (403
`reauth_required`). App sessions never impersonate (MA1 spec `2026-12-13-member-activity-detail-design.md` E8), so the person deleted is always
`session.sanityId`. Wrapped in `withVerificationRunContext` like its siblings. Answers `jsonNoStore`.

- 200 `{ ok: true }`: the account is anonymized and disabled (D3 step C committed). D3 step D failures do
  not change this answer.
- 403 `{ error, code: "super_admin" }`: refused for any `role == "super-admin"` («Una cuenta de super-admin
  no se borra desde la app. Pide a otro super-admin que te quite ese rol primero.»). Reason: a super-admin
  is the only one who can make or restore accounts; the last one deleting themselves locks the church out,
  and two of them deleting at once is a race this slice need not solve.
- 409 `{ error, code: "changed" }`: the member document moved twice under us (D3 step C).
- 503 `{ error, code: "unavailable" }`: a read or a step B delete failed; nothing about the person was
  anonymized; the phone offers «Reintentar» (the person is still signed in, the grant still recent or
  reauth again).

### D3. The writer `deleteOwnAccount(memberId)` — `app/utils/memberSelfDeleteCommit.ts`

The only module that writes the account-deletion fields. Called only by the D2 route (coverage test, D7).

- **Step A — pinned read.** `*[_id == $id][0]{ _id, _type, _rev, role, profilePhoto }` with the server
  client (token). Missing, a draft id, or `_type != "teamMembers"` → 404 (cannot happen from a live
  session; fail closed). `role == "super-admin"` → 403 (D2).
- **Step B — private records, before anything public changes.** Delete, by query on the member id, every
  private record of E8 that holds personal data: `memberActivity` (via `deleteMemberActivity`; its `false`
  is a failure here), `appPushDevice` where `member == $id`, `calendarFeed.<id>`, `passwordAttempts.<id>`,
  `adminChatUsage` where `_id in path("adminChatUsage." + $id + ".*")`, `memberNoticeState` where
  `member == $id`, `loginEvent` where `member._ref == $id`. One Sanity transaction of explicit-id deletes
  built from one tokened read (ids collected first; an untokened client is refused before the read, as
  every private read does). Any failure → 503 and step C does not run. Re-running is safe: deleting an id
  already gone is a no-op in the transaction (ids come from a fresh read each run).
  Grants are NOT touched here: revoking them would end the very session the person needs to retry.
- **Step C — anonymize, one patch, `ifRevisionId(A._rev)`.**
  - set: `member_name: "Exmiembro"`, `disabled: true`, `accountDeletedAt: <now ISO>`, `memberType: []`,
    `role: "member"`, `slug: { _type: "slug", current: "exmiembro-" + first 10 hex of sha256(id) }`.
  - unset: `alias`, `email`, `passwordHash`, `profilePhoto`, `googlePhotoUrl`, `unavailableDates`,
    `unavailabilityNotes`, `deviceTokens`, `notifPrefs`, `themePref`, `instruments`, `singsAndPlays`,
    `ministryRoles`, `managesMinistries`, `lastSeen`.
  - kept: `_id` (past services reference it), `ministries` (E7: emptying it would move the placeholder into
    worship), and any field this list does not name (the schema test of D7 fails when a new
    `teamMembers` field is added without being classified as set, unset or kept).
  - A revision conflict (the person's own `lastSeen` ping is the likely cause) re-runs step A once and
    retries step C with the new `_rev`, re-checking the role; a second conflict → 409 `changed`.
  - `disabled: true` lands in the same patch as the erasure, so from this commit on every web, app, MCP and
    calendar session of the person ends within the existing TTLs (E2), whatever step D does.
  - Name uniqueness (D12) is deliberately not applied: every placeholder is «Exmiembro». A rule cannot name
    one by text (E5, id mode), and D12 keeps refusing a living member renamed to «Exmiembro» because
    `readRoster` includes them (E11), which is the behavior we want.
- **Step D — best effort, after the answer is decided, each step isolated (`try`/`catch`, logged with the
  member id hash, never the name).**
  1. Revoke every live `appAuthGrant` and `mcpOauthGrant` whose `sub` is the id, in every origin, through
     each store's own revoke function (reason `account_deleted`). Disabled already makes them useless
     (E2); revoking stops refresh-token rotation and empties «Sesiones» for good.
  2. Delete the profile photo asset read in step A, when nothing else references it
     (`count(*[references($assetId)]) == 0`). The asset URL is public on the CDN.
  3. Solver pool cleanup: `solverPoolCleanupPatch(stored, id)` under the `solverConfig` `_rev`, one retry on
     a conflict (same as `deleteMember`, E3). A leftover pool id names an unassignable, disabled
     placeholder.
  4. `writeClient.delete(id)` (D1). A referential-integrity error is expected and silent; another error is
     logged.
  5. `revalidateServiceViews()` and `revalidatePath("/me")` (the name changes on ISR pages).
  None of these can bring personal data back; a failure leaves an orphan revoked grant, an orphan asset,
  or a pool id, each logged.

### D4. Hiding the placeholder from people lists, and keeping it dead

- `accountDeletedAt` defined ⇒ left out of: the web admin people list, the app's Personas door
  (`appPeopleDoor.ts`), MCP `memberDirectory.ts` and `memberRoster.ts`. Services, history, fairness and the
  year summary keep it (it shows «Exmiembro»).
- `setMemberDisabled(id, false, …)` refuses a member with `accountDeletedAt` (409, «Esta cuenta se borró a
  petición de la persona; crea una nueva si vuelve.»), on every surface that calls it (admin route, app
  door, MCP `set_member_access`). `patchMember` and `POST /api/admin/set-password` refuse such a member the same way (an
  admin typing an email or a password back in would make a sign-in-able account out of a deleted one).
- Schema: `accountDeletedAt` (datetime, read-only, hidden) on `teamMembers`.

### D5. iPhone

Perfil → Seguridad: a red row «Eliminar mi cuenta» under «Contraseña».

1. Explanation screen (scrollable): «Se borran tu nombre, correo, foto, contraseña, tus fechas de
   disponibilidad y tus notas, tus avisos y tu actividad. Los servicios en los que ya participaste se quedan
   en el historial del equipo como "Exmiembro". Si tienes servicios próximos, avísale a tu líder. Esto no se
   puede deshacer.» Button «Eliminar mi cuenta» (destructive).
2. If the server answers `reauth_required`, the existing «Volver a entrar» flow runs, then the request is
   sent again once.
3. A confirmation alert («¿Eliminar tu cuenta? No se puede deshacer.», «Eliminar» destructive / «Cancelar»).
4. 200 → the app runs its full sign-out (`AppModel.signOut`: tokens, keychain, cached me and services, push
   registration) and shows a one-line «Tu cuenta se eliminó.» on the sign-in screen. 403 `super_admin` and
   409/503 show the server's message; 503 offers «Reintentar».

The deletion is immediate, so the screen states no waiting period (Apple asks to state the timeline only
when it is not immediate).

### D6. Scope

- In: the door, the writer, D4, the iPhone screen, tests, docs.
- Out (follow-ups, told to Frank): the same entry on the web `/me` (the web has no recent-sign-in signal
  yet; Frank's parity rule of 2026-12-05 is the reason it is listed, not dropped) and on Android (not on a
  store yet). An admin-side «Borrar datos de esta persona» for someone who asks by message.

### D7. Tests

- `memberSelfDeleteCommit.test.ts` (writer, with fake clients): super-admin refused before any write;
  step B failure → 503 and no member patch; step C carries `ifRevisionId`, the exact set/unset lists, keeps
  `ministries`; one conflict retries with the new revision, two → 409; step D failures still answer 200;
  referential-integrity refusal on the final delete is silent; photo asset deleted only when unreferenced.
- `memberSelfDeleteFields.test.ts`: every field of `worshipTeam.ts` is in exactly one of SET, UNSET, KEPT
  (a new field fails the test until classified).
- `memberSelfDeleteRecords.test.ts`: every schema type that names a member (a `reference` to
  `teamMembers`, or a documented `member`/`sub` id field) is classified as SHARED_HISTORY (kept) or
  PERSONAL (deleted in step B or revoked in step D).
- Route test: 400 on a wrong body, `reauth_required` passes through, the writer is called with
  `session.sanityId` only. Coverage: only the route imports the writer; `recentSignInCoverage.test.ts`
  lists the new route.
- D4: list queries exclude `accountDeletedAt`; `setMemberDisabled`, `patchMember` and set-password refuse.
- iOS: `ProfileStore` request/decoding tests and a snapshot of the explanation screen.

### D8. Release

Standard order (CLAUDE.md): gates, one fresh code review of the diff, preview merge and dev alias check,
PR to main, prod alias check, TestFlight. No production data is written by the release itself (no
migration: `accountDeletedAt` is new and absent everywhere). The first real use is a person's own request.
