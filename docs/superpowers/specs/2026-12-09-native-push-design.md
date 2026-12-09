# Native push notifications on the iPhone (N-P1)

Status: APPROVED (adversarial review rounds 12 and 13 on identical bytes, 3a2f9c1108fbe41d; log beside
this file). Amendments A1–A16 below apply the non-blocking notes of the approving rounds.
Branch: `claude/project-thread-714bbm`. Base: `main` 7bfb4be8 (M-D1 and its fix in production).

## Requirement

Frank (2026-12-09), on a decision card «¿Qué parte del plan del iPhone hago ahora?», chose «Notificaciones push»:
«Sirves mañana», «Setlist listo» y «Te toca dirigir» llegan al iPhone. The approved native plan
(https://claude.ai/artifact/CeintepXqmzQsyf93aHBWf, «Push») says: FCM for both platforms through the existing
server sender; email stays; push adds to it for whoever has the app; the audience rules (ADR-0054) do not
change; every notification opens its screen; the APNs key (.p8) is uploaded to Firebase and documented in
`docs/SECRETS.md`. Today push reaches 0 of 36 people.

Frank widened it the same day (17:40Z and 17:43Z, in his words): «Cuando se agregan canciones y en los
cambios que los afecten. Entonces si es un cambio en las canciones se les notifica a todos, pero si es un
cambio en el rol solo a las personas afectadas y a los admins» (D9), and «Necesitamos también notificaciones
push de los mensajes dentro de la app (de cada set con los admins), cuando se agrega un mensaje de parte del
pastor o para el equipo, y para los admins cuando las personas registran que no están y hay un conflicto»
(D11).

Standing rules: each native slice has the web's full functionality and an equal-or-better design; ship to
production and TestFlight automatically once the reviews and gates pass.

## Risk tier

Critical. (1) A new mutation trust boundary: a bearer session registers a device under ITS member, and the
server decides which member's notifications a phone receives. A wrong binding sends one person's
assignments, service dates and proposal messages to another person's lock screen. (2) A notification
audience: `sendPush` is on the hot path of every assignment, setlist, proposal and reminder notice. (3) A
secret boundary: Firebase service-account credentials reach Production.

## Non-scope

- Android (plan phase 5) and the Capacitor wrap's legacy `deviceTokens` (kept readable and sendable, unchanged).
  `/api/me/push-token` stays: it writes only to the caller's own member (web session), no deployed client
  calls it (the wrap was never published), and its tokens now pass the same active and dedup rules (D5.2,
  D5.4). It is retired with the Android slice, which decides whether Android registers through D4.
  `docs/NOTIFICATIONS.md` states that a legacy token has no session and survives a sign-out (0 exist today).
- Per-category push toggles in the app. The web has none either (`/me/ajustes` shows only email toggles,
  `EmailPrefToggles`); the push categories keep reading `notifPrefs.{assignments,setlist,proposals,reminders}`
  as today. The phone's off switch in this slice is iOS Settings. The toggles come with «Mi perfil y Ajustes».
- Any push beyond Frank's list. The new or changed pushes are exactly: «Probar notificación» (D4, only the
  person who taps it), the setlist pushes of D9 (Frank's rule), the pushes of D11 (Frank's list), the
  collapsing of D12, the past-date gate on the assignment pushes (D11.4), and the tap paths of
  `notifyProposalReview` (D11.1). Every other sender, audience and payload stays as it is.
- Badges, notification actions, Communication Notifications, Time Sensitive.

## Evidence (repository premises)

- E1. `app/utils/push.ts` `sendPush(memberIds, category, {title, body, path})`: firewall gate on the member
  count (`blockDelivery({channel: "fcm"})`), one read `*[_type == "teamMembers" && _id in $ids]{_id,
  deviceTokens, notifPrefs}` with `serverClient` (carries `SANITY_API_READ_TOKEN`), opt-in per category
  (`optedIn`: `setlist` reads `notifPrefs.setlist != "off"`, the others `notifPrefs[category] != false`),
  `getMessaging().sendEachForMulticast({tokens, notification, data: {path}})`, prune on
  `registration-token-not-registered`/`invalid-argument` (own firewall channel `prune`), never throws.
- E2. Callers (some awaited inside `after()`, some fire-and-forget OUTSIDE it: `notifySetlistSaved`, the
  default `notifyProposalReview`, the two `void sendPush` in `proposalNotify.ts`; D9 moves those into
  `after()`): `serviceMutationSideEffects.ts` (assignments
  path `/me`, setlist path `/`, proposal review `/me`), `proposalNotify.ts` (`/admin`, `/me/propose/{roleId}`),
  `proposalMessageCommit.ts` (`/admin`), `serviceThreadNotify.ts` (`/me/propose/{roleId}`),
  `api/cron/service-reminders` («Sirves mañana», `/me`), `leadSongReminder.ts` (`/me`). `app/mcp/writes/reports.ts`
  only DESCRIBES the push audience to the chat («solo miembros con un dispositivo registrado (deviceTokens)»).
- E3. The only token writer today: `app/api/me/push-token/route.ts` (web session, Capacitor): unsets then
  appends `{token, platform, updatedAt}` onto `teamMembers.deviceTokens` — no `_key` (breaks the «array writes
  need a `_key`» invariant), no claim from another member, and every write bumps the member's `_rev`.
- E4. `firebaseAdmin.ts` builds the Admin app from `FIREBASE_SERVICE_ACCOUNT` behind
  `requireDeliveryAllowed`. Vercel today: `FIREBASE_SERVICE_ACCOUNT` exists ONLY on Preview scoped to the
  `verify/service-readiness` branch; Production has none, so production push cannot be sent at all.
- E5. Preview writes to the real dataset (CLAUDE.md «Vercel safety»); preview email is redirected by
  `EMAIL_REDIRECT_TO`, push has no redirect.
- E6. The Sanity production dataset is PUBLIC (security audit 2026-10-31): `teamMembers` fields are readable
  without a token; documents with a dotted `_id` are private (CLAUDE.md, fairness ledger, app grants).
- E7. App sessions: `requireAppSession(request, {needs})` → `AppSession {sanityId, access, platform, grantId,
  origin}`. Grants are `appAuthGrant.*` documents (dotted, private) read through `grantStore.ts`; a grant is
  revoked by «Cerrar sesión» (`/api/app/v1/auth/revoke`), by the member's «Apps conectadas»
  (`/api/me/app-sessions/[grantId]/revoke`), by refresh-token reuse, or lapses after its refresh lifetime
  (`grantStoreProtocol.ts` `liveSince`).
- E8. Writers that pin `teamMembers` with `ifRevisionId` (availability M-D1, `memberCommit.ts`, rules rename):
  any other write to the member document between their read and commit turns their save into a 409.
- E9. iOS: `native/ios/project.yml` (XcodeGen, no Swift packages yet), entitlements only associated-domains;
  `ios-testflight.yml` signs manually with `IOS_APPSTORE_PROFILE` and checks the profile carries
  associated-domains. The App ID `com.owtBackstage.app` has Push enabled (2026-11-24).

## Decisions

### D1. Transport: FCM, as the plan says

The phone uses the Firebase SDK (`FirebaseMessaging`, Swift Package Manager, pinned to an exact version) to turn
its APNs token into an FCM registration token; the server sends through the existing `sendPush`. Apple still
delivers the notification. Rejected: talking to APNs directly from the server (no SDK in the app). It would be
a second sender with its own key, JWT signing, HTTP/2 client, error table and pruning, and Android needs FCM
anyway; the plan weighed exactly this and chose one server path.

### D2. A native device is its own private document, never a field on `teamMembers`

`appPushDevice` documents, `_id = "appPushDevice." + sha256hex(token)` (dotted: private, E6). Fields:
`member` (string member id), `grantId` (the app grant that registered it), `origin` (the session's
origin, `AppSession.origin`), `platform` (`"ios"`), `token`, `createdAt`, `updatedAt`. Names live in a no-import contract module like `app/appAuth/documentTypes.ts`;
a hidden Sanity schema file declares the type (as the grant types do).

Why not `teamMembers.deviceTokens`: it is publicly readable (E6), every registration would bump the member's
`_rev` and turn a concurrent availability or profile save into a 409 (E8), and a token can only be «owned» by
one member if its identity is the token itself. With the id derived from the token, one token is one
document, so a phone can never be registered under two people at once.

### D3. One writer: `appPushDeviceCommit.ts`

- `registerPushDevice({memberId, grantId, origin, token, now})` (member, grant and origin from the
  `AppSession`, never from the body): one transaction that
  1. `createOrReplace`s `appPushDevice.<hash>` with this member and grant (a token registered by someone else
     is CLAIMED: the phone now belongs to whoever is signed in on it);
  2. deletes every other `appPushDevice` of the same `grantId` (one sign-in on one phone is one device: a
     refreshed FCM token replaces the old one instead of piling up; a grant has one origin, so this never
     crosses deployments);
  3. deletes this member's devices OF THIS ORIGIN beyond the 10 newest by `updatedAt` (bounded growth). A
     local `next dev` or a Debug sign-in never deletes a production registration, in line with D5.3.
  The claim in step 1 does cross origins on purpose: a token belongs to one app install on one phone, so
  whoever signed in on that install last owns it, whatever server they signed in against.
  The ids to delete come from one read just before the transaction; a device registered between that read and
  the commit is left for the next registration or the send-time checks (D5), never wrongly kept bound.
- `unregisterPushDevice({memberId, token})`: deletes `appPushDevice.<hash>` only if its `member` is the caller
  (a stale phone can never remove another person's registration). Deleting a missing document is success.
  The read and the delete are pinned: one transaction holds a patch on the document that sets `updatedAt`
  under `ifRevisionId(<the _rev just read>)` (a real operation, not a bare revision check) followed by its
  delete, so a claim by another member between the read
  and the commit fails the whole transaction (answered as success with nothing deleted: the document now
  belongs to someone else).
- `prunePushDevices(ids)`: deletes the given documents (send-time only, D5).
Nothing else writes the type (a coverage test greps for the type name and the id prefix).
A member deleted by the members API leaves their `appPushDevice` documents behind. They are never sent to
(the send reads devices only for members that the `teamMembers` read returned, D5) and their grants stop
working with the member; they are inert rows, listed and removed only by a consented one-off script if ever
needed. The member DELETE (a production writer) is not touched by this slice.

### D4. Three doors

`POST /api/app/v1/me/push-device` and `DELETE /api/app/v1/me/push-device`, body `{token}` (zod strict; token
`^[A-Za-z0-9_:.-]{1,4096}$`, the web route's rule). Both: `requireAppSession(request, {needs: "self"})` as the
first statement (any active member of any ministry), then the body, then the writer with the session's
`sanityId` and `grantId`. Answers `{ok: true}`; 400 `invalid_request`; 503 `temporarily_unavailable` on a
failed write (nothing half-written: one transaction). They send nothing, so they are not wrapped in
`withVerificationRunContext`. `dynamic = "force-dynamic"`. The route joins the matcher's `/api/app/v1`
exclusion (already covered by the prefix) and `routeMatcher.test.ts`'s list.

`POST /api/app/v1/me/push-test` (the profile sheet's «Probar notificación», D7): `export const POST =
withVerificationRunContext(handler)` whose first statement is `requireAppSession(request, {needs: "self"})`
(the shape the W1 addendum requires of a route that can send). No body. It calls `sendTestPush(sanityId)`
(D5.7): a push titled «Prueba» · «Así te llegarán los avisos de tus servicios.», path `/me`, to the CALLER's
own live native devices only, ignoring the category preferences (the person asked for it). Answers
`{ok: true, sent: n, failures: {<FCM code>: count}}`, or `{ok: false, problem: "no_device" | "not_configured" |
"not_production" | "blocked"}`. It writes nothing except the D5.6 prune. Its only audience is the person who
tapped, so it needs no rate limit beyond FCM's own. Agents never press it; it is Frank's acceptance tool (see
«Acceptance»).

### D5. Sending: who gets a native push

`sendPush` keeps its signature, its callers, its firewall gates and its legacy path. It adds, for the same
opted-in members:

1. One read of `appPushDevice` documents for those members, through `readPushDevices(memberIds)` in the
   writer's module, with the write-token client. It FAILS CLOSED like `grantStore.ts`: a missing token (an
   untokened read of a dotted id answers «nothing» with no error) or a throw is `{ok: false}`, logged as
   `[push] device read failed; native devices skipped`; the legacy tokens still go.
2. The member must be ACTIVE (`disabled != true`, read in the same `teamMembers` query, which gains
   `disabled`); this applies to legacy tokens too. Rationale: a disabled member has no app access; a phone
   that is still signed in must not keep showing their notices. This narrows the audience; it never widens it.
3. The device's grant must be LIVE. One read of all the devices' grants:
   `readAppGrantsForPush(ids)`, a new function in `grantStore.ts` (the only module that reads grants) that runs
   one `*[_type == "appAuthGrant" && _id in $ids]` with the store's client and parses each row with the existing
   `parseAppGrantDocument` — no second parser. It answers `{ok: true, grants: Map<id, AppGrant>}` or
   `{ok: false}` (a throw or the missing token). Liveness is one named pure helper in `grantDocument.ts`,
   `appGrantLive(grant, origin, now)`: not revoked, `grant.origin` equals this deployment's origin
   (`canonicalOrigin()` from `app/mcp/oauth/origin.ts`, the same source `requireAppSession` uses; a `null`
   origin skips every native device and prunes none), and `(lastRefreshAt ?? createdAt)` within `APP_REFRESH_TOKEN_TTL_SECONDS`.
   Per device:
   - read `ok` and the grant is live and `grant.sub == device.member` → sent;
   - read `ok` and the grant is revoked, lapsed, or belongs to another member, and its `origin` is THIS
     deployment's → NOT sent and pruned (the session it belonged to is over for good);
   - read `ok` and the grant is ABSENT (no row, or a row `parseAppGrantDocument` refuses) → NOT sent; pruned
     only when the DEVICE's stored `origin` (D2) is this deployment's and its `updatedAt` (its last registration) is older than 10
     minutes
     (a query that does not yet see a just-created grant never deletes its device);
   - read `ok` and the grant's `origin` is another deployment's (a Debug build signed in against
     `http://localhost:3000`, E9, or the reverse) → NOT sent and NOT pruned, whatever its state: one deployment
     never revokes or deletes another's session state (the same rule as `grantStoreProtocol.ts`
     `rotateRefresh`'s `wrong_origin`). A local `next dev` reads the real dataset (E5) and must not delete
     production registrations; production must not delete a developer's Debug registration.
   - read failed (`ok: false`) → NOT sent, NOT pruned, one log line `[push] grant read failed; native devices
     skipped`. A Sanity blip skips one notice on the phone (email still goes); it never deletes registrations.
   This stops a phone's pushes whenever its session ended on the SERVER (sign-out that reached the server,
   «Apps conectadas», reuse revocation, lapse). A session that ended only on the phone (offline sign-out,
   `account_disabled`) is handled on the phone (D7 «Session end»).
4. FCM: the same `notification` and `data: {path}`, plus `apns: {payload: {aps: {sound: "default"}}}`. One
   `sendEachForMulticast` for legacy and native tokens together, deduplicated (a token in both lists is sent
   once, as native, and a token whose native device was SKIPPED by 2 or 3 is dropped from the legacy list
   too, so the legacy path can never bypass the liveness check), chunked at 500. The device read and the grant read run after the `teamMembers` read and in
   one round each (no per-device reads): the reminder cron's time budget (`service-reminders/route.ts`) grows by
   two small queries, not by the number of devices. A device read that fails logs one line and sends the legacy
   tokens. Now that real tokens exist, the FCM leg (Admin init, Google's OAuth exchange, the multicast) is
   no longer free: `sendPush` races it against a 10 s bound; past it, one log line `[push] fcm timed out`,
   `{sent: 0, pruned: 0}`, nothing pruned (the abandoned call gets a `.catch` that logs, so it never becomes an unhandled rejection on a shared
   instance; it may still deliver after `sent=0` is logged, which the log line says: `timedOut=true`), and the
   caller goes on. That bound alone does NOT protect the reminder cron (review round 4): its pushes run today
   BEFORE the email steps (`service-reminders/route.ts` awaits «Sirves mañana» first; `sendLeadSongReminders`
   awaits its own push), and the eve email and the Jóvenes reminders start no wave once
   `spent + 20 s > 35 s` (`serviceEveReminder.ts`, `ministryEventReminder.ts`), so a hung FCM on a Sunday
   (≈ 2 × 10 s) would skip every «Sirves mañana» email, never retried. So D10 reorders the cron.
5. The chat's audience sentence (`reports.ts` `pushConditions`) becomes «solo miembros activos con la app o un
   dispositivo registrado», so what the chat says stays true.
6. Prune: an FCM `registration-token-not-registered` on a native token deletes its `appPushDevice` (through
   `prunePushDevices`, behind the existing `prune` firewall gate). `invalid-argument` does NOT delete a native
   device: `push.ts` itself warns that it can mean a bad payload, and this slice changes the payload (the `apns`
   block); a native token answered `invalid-argument` is logged by count only. The legacy path keeps its rule.
7. Visibility. Every `sendPush` that reaches FCM logs ONE line: `[push] <category> sent=<n> failed=<n>
   pruned=<n> codes={<FCM code>: <count>, …}` (no token, member id or device id). Every failure code is
   counted, not only the prune codes, so an APNs-auth (`messaging/third-party-auth-error`), sender-mismatch
   (`messaging/mismatched-credential`) or payload error shows in the runtime logs on the first notice. A
   missing or unparsable `FIREBASE_SERVICE_ACCOUNT` logs `[push] not configured; <n> tokens not sent` once per
   call instead of the generic failure. `sendTestPush(memberId)` shares this code path (device read, active
   check, grant liveness, gates, timeout, prune, log) with the member list `[memberId]`, native devices only,
   and no preference filter; it returns the counts and codes so the phone can show them.

### D6. Push leaves only from Production

`sendPush` returns `{sent: 0, pruned: 0}` without reading or initializing Firebase when `VERCEL_ENV` is set and
is not `"production"`. The check comes AFTER the existing `blockDelivery({channel: "fcm"})` gate, so a
`verify/service-readiness` run still emits its `delivery_blocked` line (this applies to Preview and every preview branch). Local runs (no `VERCEL_ENV`) behave as today. Reason: dev writes the real dataset
(E5) and push has no redirect, so a save on dev would buzz the real team. `FIREBASE_SERVICE_ACCOUNT` is set
on Production only; `docs/SECRETS.md` says so, and says why Preview must never get it. `sendTestPush` obeys
the same return (answered `not_production`) on Preview. A Debug build talks to a local server (no
`VERCEL_ENV`), which answers `not_configured` (no credential locally) or `no_device`; the phone shows each
reason in words.

### D7. The phone

- **Setup.** `FirebaseApp.configure()` at launch through a `UIApplicationDelegateAdaptor`, only when
  `GoogleService-Info.plist` is in the bundle and the process is not hosting XCTests
  (`XCTestConfigurationFilePath` absent from the environment: the hosted `BackstageTests` never start
  Firebase); `Messaging.messaging().delegate` and
  `UNUserNotificationCenter.current().delegate` set there. Firebase's method swizzling is turned off
  (`FirebaseAppDelegateProxyEnabled = NO`), so the APNs token is handed over explicitly in
  `didRegisterForRemoteNotificationsWithDeviceToken` (`Messaging.messaging().apnsToken = token`).
- **Asking.** Never at launch and never before sign-in, and only for a person the app already treats as worship
  (the predicate `RootView` uses: in Alabanza, or a super-admin), so a Kids- or Jóvenes-only member never
  sees it and Frank always can. On Inicio,
  while the system status is
  `.notDetermined`, a row «Activa las notificaciones» · «Te avisamos cuando te asignen, cuando el setlist esté
  listo y un día antes de servir.» with «Activar» (runs the system prompt) and «Ahora no» (hides it for 30
  days, stored per device). While `.notDetermined`, the profile sheet also shows «Activar notificaciones»
  (the same system prompt), so «Ahora no» never leaves the person without a way in. When the status is
  `.denied`, the profile sheet shows «Notificaciones apagadas» with
  «Abrir Ajustes» (`UIApplication.openNotificationSettingsURLString`), and when authorized it shows «Probar
  notificación» (D4), which reports «Enviada: revisa tu pantalla» or the reason it was not
  («Este iPhone aún no está registrado», «El servidor aún no tiene las notificaciones configuradas», with the
  FCM code in small print for Frank).
  `registerForRemoteNotifications()` is called only through one gate, `PushRegistrar.registerIfAllowed()`:
  signed in AND authorized AND no `push.pendingTokenDelete`. The gate runs at launch, at sign-in, after the
  permission prompt is accepted, and when the app becomes active. A signed-out phone never registers.
- **Registering.** `PushRegistrar` (an `@MainActor` object on `AppModel`) holds the latest FCM token. It never
  waits for a delegate callback to learn the token after a sign-in: once `registerIfAllowed()` has run and
  Firebase has the APNs token, it ASKS for it (`Messaging.messaging().token()`) and POSTs `{token}` with the
  current member's session. POST moments: every sign-in (always, whatever was posted before: the claim of D3.1
  is what rebinds the phone); a token that arrives or changes through the delegate while signed in; the app
  becoming active while signed in when the last successful POST of this token by this member is older than
  24 h. A failed POST is retried on the next of those moments; nothing loops.
- **Session end** — every way the phone stops being signed in: «Cerrar sesión», a refresh the server refused,
  `account_disabled`, a reset in either arm of `show(_:)`. One function, `PushRegistrar.sessionEnded(session:)`,
  runs from all of them, in this order:
  1. if a session is still usable (only «Cerrar sesión», before the revoke), DELETE the current token with it
     (5 s timeout, result ignored);
  2. `UIApplication.shared.unregisterForRemoteNotifications()` — local, needs no network: the phone stops
     accepting this app's notifications at once, so a signed-out phone shows nothing even if the server still
     sends (FCM may later answer `registration-token-not-registered` and D5.6 prunes it). After an OFFLINE «Cerrar
     sesión» this step is what keeps the lock screen quiet until the phone is next online (the grant is still
     live and the token delete is pending); it is checked on a device in acceptance;
  3. `Messaging.messaging().deleteToken()`; if it fails (offline), a flag `push.pendingTokenDelete` is kept in
     `UserDefaults`; while it is set, `registerIfAllowed()` refuses (the phone stays unregistered with APNs)
     and the delete is retried at launch, at every sign-in and whenever the app becomes active, BEFORE any
     registration;
  4. the registrar forgets its token and its last-POST record.
  On the next sign-in: the pending delete (if any) runs first; only once it has succeeded does
  `registerIfAllowed()` register, fetch the (new) token explicitly and POST it, which binds the phone to
  whoever signed in (D3.1).
- **Signed out without a session end.** A launch can resolve to `.signedOut` without `sessionEnded` having
  run (the Keychain cleared by `SessionAuthority.adopt` after a failed save, `AppModel.start()`). Whenever the
  phase becomes `.signedOut` for any reason, the registrar runs session-end steps 2–4 (unregister, delete
  the FCM token or set `push.pendingTokenDelete`, forget), so such a phone shows nothing and a different
  person who signs in next never inherits the old token; its server-side device is pruned when APNs reports the token
  dead, or claimed at the next sign-in.
- **Account switch** (a sign-in as someone else after a session end, even in the same app run after an
  offline «Cerrar sesión»): the old token is deleted from Firebase before the phone registers again, so the
  token the server still binds to the previous member is dead (FCM answers `registration-token-not-registered`
  and D5.6 prunes it), and the new token is POSTed at sign-in under the new member. While the delete keeps
  failing the phone is not registered with APNs at all, so nothing of the previous member can be shown.
- **Foreground.** `willPresent` shows banner, list and sound.
- **Tap.** `didReceive` reads `data.path` into one pure table, `PushRoute.from(path)`: `/admin` → `.admin`;
  `/admin?panel=disponibilidad` → `.adminAvailability` (A-M5's «Disponibilidad» screen for a manager, Inicio
  for anyone else); `/me/propose/{roleId}` → `.proposal(roleId)`; `/?service={roleId}` → `.service(roleId)` (that service's
  page when it is in the upcoming list, else Inicio); `/`, `/me` and anything unknown → `.home`. The route is HELD in
  `AppModel.pendingPushRoute` (the latest tap wins) and resolved by `resolvePendingPushRoute()` once the phase is
  `.signedIn` and the upcoming services have settled (loaded or failed), which covers a tap that cold-starts the
  app (`.starting`, services `.loading`) and one that arrives `.offline`. Resolution: `.admin` → the Admin tab
  for a manager, Inicio for anyone else; `.proposal(roleId)` → the «Proponer setlist» screen
  (`Route.proposal(service)`, the native twin of `/me/propose/{roleId}`, with its conversation) when that service
  is in the upcoming list and the person may propose for it, else that service's page if listed, else Inicio;
  `.home` → Inicio. A held route is dropped when a session ends (D7 «Session end»), and a tap that arrives while the phase is
  `.signedOut` is dropped: after a session end the phone shows no notices (step 2), so such a tap can only be
  stale.
- **Entitlement.** `aps-environment: $(APS_ENVIRONMENT)` in `project.yml`'s entitlements, with the build
  setting `APS_ENVIRONMENT` = `development` for Debug and `production` for Release (TestFlight and the App Store
  use the production gateway; a Debug build on a device keeps working). `ios-testflight.yml`'s profile check
  adds `Entitlements:aps-environment` with a clear error («The profile lacks Push Notifications: …generate the
  profile again»).
- **Signing with a Swift package (blocker found in review).** The archive today passes `CODE_SIGN_STYLE=Manual`,
  `CODE_SIGN_IDENTITY` and `PROVISIONING_PROFILE_SPECIFIER` on the `xcodebuild` command line, which reaches every
  target; Firebase's package targets refuse a provisioning profile. As the workflow's own comment prescribes, the
  manual settings move to the `Backstage` target's Release config: `project.yml` gives that target
  `configFiles: {Release: Support/ReleaseSigning.xcconfig}`; the committed file holds the automatic defaults
  (so `ios.yml` and local builds are unchanged), and `ios-testflight.yml` overwrites it in a new step right
  after «Install the App Store provisioning profile» (where `PROFILE_UUID` is first known) and before
  «Archive» (an xcconfig is read at build time, so `xcodegen generate` keeps its place), with `CODE_SIGN_STYLE = Manual`, `CODE_SIGN_IDENTITY = Apple Distribution`,
  `PROVISIONING_PROFILE_SPECIFIER = <uuid>`; the command line keeps only `CURRENT_PROJECT_VERSION`. Proof: the
  TestFlight job runs only from `main` (`if: github.ref == 'refs/heads/main'` and the `testflight` environment,
  `ios-testflight.yml`), so a real signed archive can only be proven after the merge. Before the merge,
  `ios.yml` gains two secret-free steps: a Release build (`-configuration Release CODE_SIGNING_ALLOWED=NO`,
  which proves the Firebase package resolves and compiles in Release), and a check that writes the same
  Manual xcconfig the TestFlight job writes (with a placeholder profile uuid), regenerates, and asserts with
  `xcodebuild -showBuildSettings -target Backstage -configuration Release` that the app target resolves
  `CODE_SIGN_STYLE = Manual`, `CODE_SIGN_IDENTITY = Apple Distribution` (a target-level identity from
  XcodeGen's preset would beat the xcconfig; if it does, `project.yml` clears it for Release) and the
  placeholder specifier. Package targets are not asserted (that listing may
  not include them, so the check would pass vacuously). That proves the routing to the app target, not the
  certificate. If the first archive from `main` still fails, TestFlight is
  blocked until a fix PR (production web is unaffected: the server half is inert without the app); this is
  said to Frank, not hidden.
- **Firebase version.** `firebase-ios-sdk` pinned `exactVersion` in `project.yml`; its own dependencies resolve
  within Firebase's declared ranges (the generated project is not committed, so there is no `Package.resolved`
  to pin them). Accepted: Firebase pins those ranges tightly.
- **Config file.** `native/ios/Backstage/Resources/GoogleService-Info.plist` is committed. It holds identifiers
  (project id, app id, sender id, an API key), not credentials: sending needs the server's service account.
  `docs/SECRETS.md` records this. Restricting that API key to the iOS bundle id in Google Cloud is a REQUIRED
  step of Frank's list below; if GitHub push protection flags the file, the key is restricted first and the
  push is allowed for that file.

### D9. The setlist pushes follow Frank's rule, and every push is held by `after()`

Frank's rule (Requirement): songs ADDED or songs CHANGED → everyone; a change in the TEAM → only the people
affected and the admins. Today the only setlist push is `notifySetlistSaved`, called by the manual setlist PUT
(`setlistSaveCommit.ts`) on EVERY save of a published setlist, with no songs or past-date gate, fire-and-forget
outside `after()`; approval (`proposalReviewCommit.ts`, which writes the live setlist) and publish
(`publishReadyCommit.ts`, `api/admin/roles/publish`, through `queuePublishedSetlistNotices`) queue only the
email. ADR-0054 deferred «a push broadcast at publish» until the app had tokens; this slice is that moment.

1. One module, `serviceMutationSideEffects.ts`, owns two setlist pushes. Both need a service members can see
   (owning role exists, `published != false`) that is not past (date ≥ CDMX today); a cleared setlist (songs →
   none) pushes nothing.
   - READY: the service goes from no songs to songs: PUT (`beforeSongs` empty, saved list non-empty — the
     commit already computes `beforeSongs` for `queueSetlistNotice`), approval (same test, same subject),
     publish (a `false → true` transition of a service that HAS songs, the publish email's own rule).
     «Setlist de la semana» · «Ya están las canciones de este servicio.», path `/?service={roleId}`.
   - CHANGED: a PUT or an approval whose ordered song references differ from the stored ones on a service that
     already had songs (a team-note or key-only edit is not a song change). «El setlist cambió» · «Cambiaron
     las canciones del servicio del {d}.», path `/?service={roleId}`. Debounced on its leading edge, judged on SONGS, not on
     the notice's existence (a key-only or leader-only save also queues a notice and must not swallow a later
     song change): in `queueSetlistNotice`'s `after()` block, one read of the service's pending outbox notice
     just before its upsert (a consumed notice is deleted, so a pending one exists). CHANGED is sent when
     there is no pending notice, or when the ordered song references (`ref`) of the pending notice's `before`
     rows EQUAL this write's `beforeSongs` references (the notice's `before` is the snapshot of the write that
   created it; a notice re-pended by an interrupted sweep keeps it, so one later song change may be skipped:
   rare, recorded in the ADR-0054 addendum): then no song change has happened since the window
     opened, so none was announced. When they differ, a song change was already announced in this window and
     the push is skipped. Order inside the block: for the PUT and the approval (a debounced notice: no email of
     the same moment) the push goes right after the upsert transaction and BEFORE `commitUpserts`' layer-2
     sweep (split for this), so a long opportunistic sweep never starves it; for a publish (debounce 0) the
     push goes after the sweep, which may send the «Setlist listo» email of the same moment. Either way under
     `min(8 s, 50 s − (now − committedAt))`, where `committedAt` is `Date.now()` taken by the writer right
     after its commit and passed into the side-effect helper (the handler's time before the commit is small
     and covered by the 10 s margin); skipped (logged) under 2 s, so a push never runs
     before an email of the same moment and never pushes the block past the route's 60 s. Two saves racing
     in the same second may both push: accepted (no lock for a notification). So a burst of song changes
     inside the `NOTIFY_DEBOUNCE_MINUTES` window buzzes once, a key fix followed by a song swap still buzzes,
     and the grouped email says what changed.
   Audience for both: everyone, as Frank said: `setlistPushAudience(date)`, which is exactly the audience
   `notifySetlistSaved` resolves today (the worship audience on `all`, plus that date's published assignees by
   their own preference, `setlistRecipientIds`), category `setlist`.
2. The audience is resolved SYNCHRONOUSLY in the commit, before the response, as today, so `effects` carry it
   (D9.4); only the SEND runs inside `after()`, awaited with `attempt`, its registration wrapped in
   `attemptSync` (an `after()` outside a request scope throws; a throw must not turn a committed write into an
   error). This applies to every new registration in D9, D11 and D12.
3. Publish of several services in one write: one READY push per member per write, «Ya están las canciones de
   N servicios.» (path `/`) when N > 1. The publish rule needs `hasSongs`, decided inside `queuePublishedSetlistNotices`'
   `after()`; the commit resolves the audience for the transitioned DISTINCT dates up front (one batched
   query per audience part, not three reads per service) and that `after()` keeps
   only the services with songs (none → nothing). No exclusions anywhere: a Lead also gets «Propuesta
   aprobada», an assignee also gets the publish push; they say different things, and an exclusion would
   silence someone whose other category is off (`notifPrefs` are per category).
4. A TEAM change is Frank's second half, «solo a las personas afectadas y a los admins»: D11.4.
5. MCP reports (`app/mcp/writes/reports.ts`, «built from the descriptors, never a second derivation»):
   - `SetlistSaveEffects.push` becomes `{kind: "ready" | "changed", recipients} | null` (`null`: nothing due);
     `setlistSaveNotifications` reads it; a `changed` entry carries the condition «solo si no hubo otro aviso
     de cambio de este servicio en los últimos NOTIFY_DEBOUNCE_MINUTES minutos»;
   - `ProposalReviewEffects` gains `setlistPush` of the same shape; `proposalReviewNotifications` adds the
     entry, and `proposalReviewNotificationForecast` (the check) says which of the two the approval would send;
   - `PublishReadyEffects` gains `setlistPush: {recipients, roleIds} | null`, reported with the condition «solo
     si el servicio tiene canciones»;
   - the WHEN comment becomes true as written: every push runs inside `after()` («tras la respuesta»).
   Tests pin each builder against its descriptor.
6. The other pushes started outside `after()` move inside it, awaited: `notifyProposalReview` always awaits
   inside an `after()` block it registers (the `awaitDelivery` option becomes `{inline: true}`, D11.1), and
   `proposalNotify.ts`' two `void sendPush` become one `after()` block awaiting both, registered inside
   `attemptSync` so a throw can never skip the admin email beside it.
7. ADR-0054 gets an addendum (Frank's rule, the two kinds, the leading-edge debounce, the publish push, no
   exclusions, one per write); `docs/NOTIFICATIONS.md` lists every push and its audience.
These touch only post-commit side effects of production writers, never their writes; the
`serviceCommitCallers` and notification-audience tests stay green, and new tests pin each path.

### D11. Frank's other pushes (17:43Z)

1. The service conversation with the admins. Admins → leads already pushes (`serviceThreadCommit.ts` →
   `notifyLeadsAboutServiceMessage`, path `/me/propose/{roleId}`; `postAdminProposalMessage` → the Lead).
   Leads → admins pushes only on an `approved` proposal today (`proposalMessageCommit.ts`, gate
   `previousStatus === "approved"`, rule «one signal per message, never both»): on `pending` and
   `changes_requested` the admins get only the debounced email, so a Lead's answer to «Cambios solicitados»
   never reaches an admin's phone. NEW: the same `pushAdminsAboutLeadMessage` (same audience, author left
   out, path `/admin`, inside the same guarded `after()`) also fires on `pending` and `changes_requested`,
   gated on the service date ≥ CDMX today. Those two statuses get BOTH signals: the push says a message
   arrived, the grouped email carries the words. `draft` pushes too: the admins read the proposal thread at
   any status from the service card (`serviceConversationQuery` in `serviceReadQueries.ts` has no status
   filter, ADR-0065) and the Lead may write there at any status (`proposalMessageCommit.ts` checks only the
   Lead seat, a published service and an open thread), so a Lead answering an admin from a saved draft must
   reach them. So the gate becomes: any status, service date ≥ CDMX today. On `draft` the push is the only
   signal (the email notice stays `pending`/`changes_requested` only). The
   «one signal per message» comment and the `docs/NOTIFICATIONS.md` table are amended; the MCP's message
   report gains the push entry; tests pin each status. With native devices
   these reach the iPhone. Their tap targets: the leads' push already carries `/me/propose/{roleId}`
   (`.proposal`, the screen with the conversation) and the admins' carries `/admin` (`.admin`). The admin's
   message in the proposal thread and the review transitions go through `notifyProposalReview`, which
   hard-codes `/me` today (Inicio); it gains a `path` argument: the thread message, «Cambios solicitados» and
   «Propuesta reabierta» use `/me/propose/{serviceRef}` (the Lead lands where they answer or edit), and
   «Propuesta aprobada» keeps `/me`. A `PushRoute` test pins each. `notifyProposalReview` registers its own
   `after()` (D9.6); its one caller already inside an `after()` block (`proposalMessageCommit.ts`) passes
   `{inline: true}` and awaits the delivery directly instead of nesting. Acceptance (below) includes one of
   them.
2. «Mensaje del pastor» and «Mensaje para el equipo». Today only the leads hear of a pastor's message
   (push + email, when it APPEARS on a published service), and the team note (`teamNotes`) notifies nobody.
   New, both through one helper `notifyServiceTeamMessage({roleId, kind, authorId})` in
   `serviceThreadNotify.ts`: when the message APPEARS (none → text) on a published, not-past service, a push
   to that service's participants (the five seats, `assignedMemberRefsQuery`) minus the author, and for the
   PASTOR kind also minus the leads (who keep their existing pastor push and email unchanged; a team note
   notifies nobody today, so its leads are in its audience): «Mensaje del pastor» · «Hay un mensaje del
   pastor para el servicio del {d}.» / «Mensaje para el equipo» · «Hay un mensaje para el equipo del servicio
   del {d}.», path `/?service={roleId}` (D7 «Tap»), category `assignments`. The moments: `setPastorMessage` (set), `saveTeamNotes` (none →
   text), and an approval that adopts a pastor message or a team note where none was (`adoptProposalPastorMessage`,
   the approval's team-note copy — on an approval these are FOLDED into the approval's setlist push when
   one is sent to that person: one push «Setlist de la semana» whose body adds «Hay un mensaje del pastor.»
   / «Hay un mensaje para el equipo.», never three pushes for one approval; «where none was» compares with the stored `team_notes` captured PRE-COMMIT:
   the approval's pre-commit projection gains `team_notes`, and the approval's authors are the proposal's
   authors and the approving admin, all left out). `saveTeamNotes` gains an `actorId` argument (its two routes and the MCP tool hold
   the session or bearer member) for «minus the author». An edit or a clear sends nothing (the existing rule: a typo fix must not
   buzz the team). `PastorMessageEffects` and `TeamNotesEffects` gain `teamPushRecipients`, reported by the MCP
   builders like the leads' notice.
3. Availability conflicts, for the admins. `availabilityFixCommit.ts`' sweep emails the worship admins
   (`AUDIENCE_QUERY`, preference `proposals`) once per new event. New: in the same «act» run (production only;
   a dry run sends nothing), AFTER its emails and only if its deadline leaves room for the push bound, ONE push
   to the same audience for the events it just emailed (the email reads the person's «proposals» EMAIL
   preference through `wantsNotification`; the push reads the push preference `notifPrefs.proposals` through
   `sendPush`'s own opt-in; `docs/NOTIFICATIONS.md` names both keys): «Conflicto de disponibilidad» ·
   «{Nombre} marcó que no puede el {d}, y está asignado.» for one event, «Hay N conflictos nuevos de
   disponibilidad.» for more; path `/admin?panel=disponibilidad` (the phone opens A-M5's screen). Through a new
   `deps.push` so its tests stay pure. The web `/admin` ignores the query.
4. Team changes: the people affected and the admins (Frank's «solo a las personas afectadas y a los
   admins»). Today only ADDED people get a push (`notifyRoleAssignments` → `roleUpdateNotice` uses
   `addedAssignees`), immediately, with no past-date gate; a removal, a seat move or a role DELETE pushes
   nobody. Per-write pushes would multiply (a cross-service swap queues one notice per role, `delete_services`
   and the month-deletes door loop `deleteRole`, the stored-service copy loops `copyInstruments`, the web
   planner PATCHes one service at a time) and would need their own past gate. The role-change EMAIL already
   solves all three: every team writer (edit, create, swap, copy-instruments, DELETE) queues a role notice
   through `queueRoleNotices`/`queueRoleNoticesNow`; the flush classifies each member's lines (`assigned`,
   `removed`, `roleChanged`, `outboxClassify.ts`), drops a past service, and groups every change of the
   debounce window into one email per member. So the new pushes ride the FLUSH, not the write:
   - Added: today's immediate assignment push stays (the person learns at once), now gated on the service
     date ≥ CDMX today (the same rule as D9), like the publish push of D12. Not repeated at the flush.
   - Removed or moved: a new sweep stage 9. Control flow, as the sweep really runs (`outboxSweep.ts`): only
     «nothing claimed» returns before anything is consumed; «no pairs», «nothing grouped» (every recipient
     filtered out by the EMAIL preference) and the `catch` path all reach the `finally`, which consumes (the `catch` path pushes too: a classification that
     succeeded before the throw is still a real change). So:
     the classified lines are collected, BEFORE the email-preference filter, into a variable declared
     OUTSIDE the `try`; the `finally` consumes as today; stage 9 runs right after the `finally` on every path
     that claimed something (the early `return`s inside the `try` become a flag plus a fall-through to it, so
     no path skips it); and it pushes only for the notices `consume()` actually DELETED (`consume` is changed
     to return the deleted ids instead of a count; a notice whose `claimRev` assertion failed survives,
     re-classifies next sweep and must not buzz twice). For those notices it pushes each member who has a
     `removed` or `roleChanged` line ONE push: «Cambió tu participación» · «Ya no estás en el servicio del
     {d}.» / «Cambió tu lugar en el servicio del {d}.» for one line, «Cambió tu participación en N
     servicios.» for more; path `/me`, category `assignments` (the push preference, through `sendPush`; the
     lines are taken from the classification BEFORE the email preference filter, so an email preference
     never silences a push or the reverse). Past services never reach a line (the classifier drops them).
   - Admins: in the same stage, ONE push per flush to the worship admins (the `AUDIENCE_QUERY` shape:
     admins and super-admins in Alabanza, active, no system accounts), category `proposals`, when the flush
     carried at least one `assigned`, `removed` or `roleChanged` line: «Cambió el equipo» · «Cambió el equipo
     del servicio del {d}.» / «…de N servicios.», path `/admin`. Minus the actors: the role notice gains
     `actors` (member ids, a string array, appended at each upsert; no `_key` needed for strings), passed as
     `actorId` by the five writers from their callers (the web session's member, the MCP bearer's subject, the
     app session's `sanityId`, and «Aplicar»'s clicking admin through `applyAvailabilityFix` →
     `deps.editRole`; a script passes none); an admin is left out when they are an actor of every
     ROLE notice that produced a line in this flush (setlist and lead-notes notices carry no actors) in the flush.
   - Key or song-leader changes: a `setlistChanged` line of a consumed (deleted) notice whose ordered song
     refs did NOT change (only keys or song leaders) pushes that line's members (the participants the email
     targets, exactly ADR-0054's «El setlist cambió» audience, INCLUDING the notice's `servedRecipients`, who were emailed by an earlier interrupted sweep and
     are not in this sweep's pairs) «Cambió el setlist» · «Hubo ajustes en el setlist del servicio del {d}: tono, quién dirige u orden de un
     popurrí.» (the classifier's comparison also counts a medley regroup, `sameSetlistSongs`), path
     `/?service={roleId}`, category `setlist`. A line whose refs changed pushes nothing here (D9's immediate
     CHANGED push already went to everyone). Recommended to Frank on a card; dropped if he says no.
   - Known gap, disclosed: a person added and removed again inside one debounce window got the immediate «Te
     asignaron» and gets no correction (the flush sees no change for them, `classifyRole`); rare.
   - The admin push is one per SWEEP: a backlog drained over several sweeps (the flush cron's rounds) sends
     one per sweep. Accepted.
   - Timing: these arrive when the grouped email does (the debounce window, 15 min, at most 60 min), not at
     the write. That is the price of one push per person per burst of edits, and it matches today's pairing
     «the push says something changed, the grouped email says what».
   - Stage 9's budget: the HOSTING ROUTE's deadline, not the sweep's own lifetime (a drain round 2+ or the
     daily cron's tail starts a sweep late in its route): `SweepOptions` gains `routeDeadlineAt` (an absolute
     time each caller passes: the flush route and the daily cron from their start + 55 s, layer 2 from
     `committedAt` + 50 s), and stage 9 runs only when at least 4 s remain before it, bounded by
     `min(8 s, remaining − 2 s)`, so the destroyed-mail alarm after the sweep keeps its time; a skipped stage logs and is not retried (the
     emails already went). It never runs before stages 7–8 and never delays a consume.
   - Reports: the MCP descriptors gain nothing for these (they happen at a later flush, like the grouped
     email); the role-notice report entry adds «y un aviso en el iPhone al enviarse el correo» to its WHEN.
   This touches the outbox (the notice's `actors`, stage 9): ADR-0054's addendum and `docs/NOTIFICATIONS.md`
   say so, and the sweep's existing tests stay green with stage 9 stubbed.

### D12. A user-facing email never waits behind a push (review round 5)

`notifyRolePublished` awaits one `sendPush` per service, sequentially, and only then sends the consolidated
publish email (`sendAssignmentEmailsBatch`, a direct send with no retry) inside routes capped at 60 s; with
real tokens a hung FCM on a month publish would spend the cap before the email. New order in that `after()`
block: the email batch FIRST, then the pushes. The pushes are collapsed to ONE per member per write («Te
asignaron el servicio del {d}» for one service, «Te asignaron N servicios» for more) and run with
`Promise.allSettled` under ONE bound for the whole block, `min(8 s, 50 s − (now − committedAt))` as in
D9.1 (the writer passes `committedAt`), skipped and logged under 2 s. `notifyRoleAssignments` likewise: one bounded
`allSettled` block, one push per member per write. The descriptors follow: `RolePublishedDescriptor.pushes`
and `RoleAssignmentPushDescriptor.pushes` become `[{memberId, kind, dates: string[]}]` (one entry per member and
kind, the dates it covers; past dates left out, D11.4), and `reports.ts`' publish, assignment and swap builders read that shape. The rule for every
push in this slice: a push never runs
before an email of the same moment, and a block of pushes shares one bound.

### D10. The reminder cron sends its pushes AFTER its emails

`service-reminders/route.ts` today: push «Sirves mañana» → leads' step (email + push) → eve email →
Jóvenes reminders → liveness → sweep. New order: leads' step (EMAIL only: `sendLeadSongReminders` returns
its push targets BESIDE its report, `{report, pushTargets: [{title, memberIds}]}`, never inside the report,
which is logged and returned as JSON, instead of sending them) → eve email → Jóvenes
reminders → liveness → ONE push step (the «Sirves mañana» push and the leads' pushes, run together with
`Promise.allSettled`, under one bound) → sweep. After the liveness alarm, so the 35 s step deadlines still
leave the alarm its 20 s. The push step's bound is `min(8 s, 58 s − time the route has spent)`, and the step
is skipped (logged) when that is under 2 s: in the worst case (steps to 35 s + alarm 20 s) it is skipped
rather than killed at 60 s. The push step's elapsed time is added to
`remindersMs`, so `sweepOptionsAfterReminders` derates the sweep by it. Numbers: the email steps keep exactly
the time they have today minus the old push time (they no longer wait on FCM at all); the push step costs at
most 8 s; the sweep's derate covers it (and stays lossless: whatever it cannot reach is re-pended for layer 1).
The push is a convenience on top of the emails, so it goes last among the reminders. Test: a hung `sendPush`
on a Sunday leaves the eve and Jóvenes steps their full budget, the push step returns at 8 s, and `remindersMs`
includes it.

### D8. Copy

Spanish, final: «Activa las notificaciones» / «Te avisamos cuando te asignen, cuando el setlist esté listo y un
día antes de servir.» / «Activar» / «Ahora no» / «Notificaciones apagadas» / «Actívalas en Ajustes para enterarte
de tus servicios.» / «Abrir Ajustes» / «Probar notificación» / «Enviada: revisa tu pantalla» / «Este iPhone aún
no está registrado» / «El servidor aún no tiene las notificaciones configuradas» / «No se pudo enviar». «Activar notificaciones». The
test push itself: «Prueba» · «Así te llegarán los avisos de tus servicios.». The new push texts are those of
D9, D11 and D12, written there.

## What Frank does (outside the repository)

1. Apple Developer: an APNs key (.p8), Sandbox & Production, Key ID noted.
2. Firebase (the project of `FIREBASE_SERVICE_ACCOUNT`): add the iOS app `com.owtBackstage.app`, download
   `GoogleService-Info.plist`, upload the .p8 (Key ID, Team ID `2NM4872N5S`) under Cloud Messaging.
3. Google Cloud (the same project) → APIs & Services → Credentials → the iOS key → «Application restrictions:
   iOS apps», bundle `com.owtBackstage.app`.
4. Vercel: `FIREBASE_SERVICE_ACCOUNT` on Production only.
5. If the TestFlight profile check reports no `aps-environment`, generate the App Store profile again and
   replace `IOS_APPSTORE_PROFILE`.
DONE by Frank on 2026-12-09: steps 1–4 (the .p8 uploaded for Development and Production; a NEW
`FIREBASE_SERVICE_ACCOUNT` key on Production only, production redeployed so it holds it; the iOS API key
restricted to `com.owtBackstage.app`). The plist is in the working tree and ships with the build. Step 5 is
known at the first TestFlight run. The older value scoped to the `verify/service-readiness` Preview branch
stays inert (D6 returns before Firebase on any non-production deployment, and the delivery firewall lists it
as a variable that deployment must not carry); `docs/SECRETS.md` says so and recommends deleting it. Whether
the new key and the plist are of the same Firebase project is proven by acceptance step 3 (a
`mismatched-credential` code would show in the log line, D5.7).

## Acceptance (before the slice is called done)

Unit tests and XCTests prove the logic, not delivery, and production has never delivered a push
(`docs/NOTIFICATIONS.md`: «Push delivery could not be proven for any path»). The slice is DONE only after:
1. Frank's five steps are done and the TestFlight build is on his iPhone;
2. Frank taps «Probar notificación» (his own device only, his own consent): the push arrives with the app in
   the background and in the foreground, and tapping it opens Inicio (`/me`);
3. the runtime log of that send shows `sent=1 failed=0`, read with the Vercel runtime logs;
4. the first natural «Setlist listo» push after that (an approval, a publish or a setlist save, with its
   `[push] setlist sent=…` log line) is confirmed on Frank's phone, and so is the first «Sirves mañana» or
   «Te toca dirigir» that reaches him.
5. on Frank's phone: «Cerrar sesión» in airplane mode, then the network back on WITHOUT opening the app,
   then a push to his account (a «Probar notificación» from a second signed-in install of the app, or a
   natural notice) does not show on the signed-out phone (this is the one device proof of D7 step 2);
6. the first push of D11 that reaches Frank (a service message, a pastor or team message, or, as an admin, a
   team change or an availability conflict) is confirmed with its tap target.
The «/me/propose/{roleId}» tap route is covered by the `PushRoute` XCTests and checked on Frank's phone the
first time a proposal notice reaches him. The result replaces the «could not be proven» sentence in
`docs/NOTIFICATIONS.md` in a docs follow-up. Until step 3 passes, the memory and the reply to Frank say
«en producción, falta la prueba de entrega», never «terminado».

## What Frank should know about the audience

Push now reaches phones for the first time, with sound. Song changes buzz the whole team (his rule), at most
once per service per debounce window; team changes buzz the people affected and the other admins; the admins
also hear of every new availability conflict. Removed and moved people and the admins hear of team
changes when the grouped email goes (up to 15 minutes later), one push per person per burst. A key or
song-leader change buzzes that day's team with the grouped email (asked on a card). Not pushed: a date, time
or name move of a service (no seat changed); said to Frank before the build. The only off switch in this slice is iOS Settings (all or
nothing); the per-category switches come with «Mi perfil y Ajustes».

## Rollout and rollback

Server and phone ship together. Fast kill switch, no revert needed: remove `FIREBASE_SERVICE_ACCOUNT` from
Production and redeploy; every push stops at «not configured» (D5.7) and email is untouched. Rollback = revert
the PR; `appPushDevice` documents left behind are inert (no
reader) and can be deleted by a consented script. The legacy path is untouched. A TestFlight build cannot be
recalled: after a server rollback an installed build's POST/DELETE get 404, which the registrar treats as a
failed POST (retried at the next moment, never in a loop) and the phone stays silent.

## Tests

- `appPushDeviceCommit.test.ts`: claim from another member; replace the same grant's older token; cap at 10;
  unregister refuses another member's device; a failed transaction leaves nothing.
- `pushDeviceDoor.test.ts`: guard first (`appAuthStatic.test.ts` covers the shape), 400 on bad bodies, the
  writer called with the session's member and grant, 503 on a writer failure.
- `push.test.ts` (extended): native devices of opted-in members are sent; a disabled member gets nothing (both
  paths); a revoked, lapsed, missing or other-member grant of THIS origin is skipped and pruned; an
  other-origin grant (live or not) is skipped and NOT pruned; a FAILED grant
  read skips every native device and prunes none; `invalid-argument` on a native token prunes nothing; a token
  in both lists is sent once; the `fcm` firewall block still fires before the Preview return; prune deletes the device on
  the FCM codes; Preview sends nothing and never initializes Firebase; the payload carries `apns.aps.sound`;
  chunking at 500; a failed device read still sends the legacy tokens; the one log line counts every failure
  code; a missing credential logs `not configured`; an FCM call past 10 s returns `{sent: 0, pruned: 0}` and
  prunes nothing; `sendTestPush` sends only to the caller's own native devices, ignores preferences, and
  answers `no_device`/`not_configured`/`not_production`/`blocked`.
- D10: `service-reminders` route test: a hung `sendPush` on a Sunday — eve and Jóvenes steps see the same
  `spentMs` as with no push, the push step returns at 8 s, `remindersMs` includes it; `sendLeadSongReminders`
  returns push targets and sends no push.
- D9 debounce: a key-only save then a song change inside the window → ONE CHANGED push; two song changes
  in the window → one; a change after the window → a new one.
- D9: `serviceMutationSideEffects` tests: the setlist send runs inside `after()` and is awaited; the PUT
  pushes READY on empty → songs and CHANGED on a song-order or song-set change of a visible, not-past
  service, CHANGED when no notice of that service is pending, or when the pending notice's `before` refs equal this
  write's `beforeSongs` refs (no song change announced yet in the window), and not otherwise; a cleared setlist, a
  note-only edit, a draft or a past one pushes nothing; approval likewise; a publish transition with songs pushes, one without
  songs or an unpublish nothing; several song-bearing services in one publish send ONE push per member («N
  servicios»); no exclusions; `notifyProposalReview` and `notifyProposalSubmitted` deliver inside `after()`
  (the latter's registration inside `attemptSync`); the audience of a due push equals today's PUT audience;
  the three `reports.ts` builders and the forecast match their descriptors.
- D11: a pastor message that appears on a published, not-past service pushes the participants minus the
  leads minus the author; a team note pushes the participants (leads included) minus the author; an edit, a clear, a draft or a past service pushes nothing; an approval
  that adopts either pushes the same; the availability sweep pushes once after its emails in «act» only, not
  past its deadline, one-event and N-event wording; stage 9: a flush with `removed`/`roleChanged` lines pushes each such member once
  (one-line and N-line wording), the admins once minus an admin who is an actor of every notice, nothing for a
  flush with no role lines, skipped under its time floor without delaying stage 8; a DELETE's notice yields
  `removed` lines; the immediate added push and the publish push skip a past date; `actors` appended per
  upsert; a draft change nothing; the effects and MCP builders match.
- D11.1: a Lead's message pushes the admins on every status, `draft` included (not past); the email notice still queues on the two reviewable statuses.
- Stage 9 also: every recipient has the role email off → the notice is consumed («nothing grouped») and
  stage 9 still pushes the member and the admins; the `catch` path after classification pushes; «nothing
  claimed» pushes nothing; a notice whose consume failed (claimRev) does not push; `consume` returns ids;
  pushes only for consumed notices (a re-pended one does not push); key-only `setlistChanged`
  lines push their members once; a refs change pushes nothing at the flush.
- Approval folding: an approval with songs ready and a new pastor message sends one push per person; when
  the approval's CHANGED push is debounced away, the pastor/team message push goes standalone.
- `PushRoute`: `/?service={roleId}` → `.service`.
- D11.1: `notifyProposalReview` paths per transition; `{inline: true}` awaits without registering.
- D12: a hung `sendPush` on a 9-service publish still sends the email batch first; one push per member per
  write; the block returns within its 8 s bound.
- `appPushDeviceCommit.test.ts` also: the cap and the same-grant replacement never delete another origin's
  device; `readPushDevices` without the token answers `{ok: false}`.
- `push.test.ts` also: an absent grant prunes only a same-origin device older than 10 minutes;
  a `null` canonical origin skips natives and prunes none; a legacy twin of a skipped
  native token is not sent.
- XCTests also: the phase becoming `.signedOut` without a session end unregisters; `/admin?panel=disponibilidad`
  maps to `.adminAvailability`; the profile row shows «Activar notificaciones» while `.notDetermined`.
- `pushTestDoor.test.ts`: the guard first and the `withVerificationRunContext` shape (`appAuthStatic.test.ts`),
  the caller's `sanityId` passed, the answers mapped.
- `appPushDeviceCommit.test.ts` also: `unregisterPushDevice` whose document was claimed between read and
  commit deletes nothing (the pinned transaction fails) and answers success.
- `pushDeviceCoverage.test.ts`: only the writer names the type or id prefix for writes.
- `deliveryFirewallTransports.test.ts`: still green (production unchanged apart from D5.2).
- `grantDocument` tests: `appGrantLive` (revoked, lapsed by `lastRefreshAt` and by `createdAt`, other origin).
- XCTests: `PushRoute.from` table; the pending route held through `.starting` and resolved after services settle,
  dropped on session end and when `.signedOut`; the registrar's POST decisions (signed out → none; same token
  within 24 h → none; new member → POST); session end from every cause runs DELETE (only with a usable session)
  → unregister → deleteToken, and keeps `pendingTokenDelete` when the delete fails; the pending delete runs at
  launch, at sign-in and on becoming active, before any registration; `registerIfAllowed()` refuses while
  signed out, unauthorized or with a pending delete; offline sign-out of A, then B signs in in the same run:
  the pending delete runs first, no registration happens until it succeeds, then the token is fetched
  explicitly and POSTed under B; every sign-in POSTs even when the token equals the last one posted; Firebase
  is not configured under XCTest.
- `ios.yml`: the signing-routing step above.

## Docs in the same delivery

`docs/NOTIFICATIONS.md` (native devices, active-only, Production-only; a member who does not open the
app for 90 days stops receiving pushes and the device is pruned, the refresh lifetime), `docs/API_REFERENCE.md` (three rows),
`docs/MOBILE.md` (a row), `docs/SECRETS.md` (`FIREBASE_SERVICE_ACCOUNT` Production-only and why;
`GoogleService-Info.plist`; the APNs key lives in Firebase), ADR-0091 addendum, CLAUDE.md + AGENTS.md (the
writer line), `docs/UTILITIES_AND_COMPONENTS.md`.

## Amendments after approval (A1–A16, from rounds 12 and 13's non-blocking notes)

- A1. Debounce figures: production and Preview run `NOTIFY_DEBOUNCE_MINUTES=5` (`docs/NOTIFICATIONS.md`);
  15 is only the code default. Every «15 min» above reads «the debounce window (5 minutes in production,
  at most 60)»; Frank is told «unos 5 a 10 minutos después».
- A2. A sweep hosted on Preview (a save on dev) can consume production's due notices; under D6 its stage 9
  pushes nothing, so those flush pushes are lost (their emails are already redirected there). Recorded in
  `docs/NOTIFICATIONS.md`; not fixed in this slice.
- A3. `prunePushDevices` deletes each device pinned to the `_rev` read at send time (patch `updatedAt` under
  `ifRevisionId` then delete, as unregister does): a re-registration in between keeps its device.
- A4. The key/leader flush push's audience is exactly the «El setlist cambió» audience: that day's
  participants plus the console team (`resolveSetlistAudience` with `everyone = false`, `outboxSweep.ts`).
  Said so in the ADR-0054 addendum, in `docs/NOTIFICATIONS.md` and to Frank.
- A5. Layer 2 is told about the pre-sweep push: `routeDeadlineAt` (D11.4) also caps the sweep's own deadline
  (`sweepDeadlineMs = min(its value, routeDeadlineAt − now − stage-8 reserve)`), pinned by a test like D10's.
- A6. D11.3's push follows the events the run marked notified (`notifiedSeq` advanced), not the emails that
  actually went: an admin email preference never silences the admins' push.
- A7. D9.1: if the read of the pending notice fails, CHANGED is sent (a duplicate buzz is better than a
  silent song change); tested.
- A8. «Te toca dirigir», «Sirves mañana», «Te asignaron» and «Cambió tu participación» keep `/me` (Inicio,
  where the person's next services are listed). Said to Frank; a per-service target is a later improvement.
- A9. D5.3's prunes (revoked, lapsed, other member, absent) sit behind the same `prune` firewall gate as D5.6.
- A10. `docs/NOTIFICATIONS.md` notes the legacy route's residual (a caller can aim their own notices at a
  token string they hold) beside «no session, survives sign-out»; it retires with Android.
- A11. Frank confirmed the key/leader push on the card (18:19Z, «Sí, a quienes sirven ese día»): D11.4's
  «recommended… dropped if he says no» and «asked on a card» read as decided.
- A12. Approval folding, mechanics: for the approval path `queueSetlistNotice` is called with
  `push: "caller"` (it upserts and reports the debounce verdict but sends nothing), and the approval registers
  ONE `after()` block after `adoptProposalPastorMessage` has answered; that block receives the pre-commit
  `team_notes`, the adoption outcome and the setlist verdict, and sends per person one folded push, or the
  message pushes standalone when the setlist push is not sent (debounced away or under its time floor).
- A13. A pastor message or team note written while the service is a draft is not pushed, then or at
  publish (today's rule for the leads). Listed under «Not pushed» for Frank.
- A14. A revert inside one window (A,B → A,C → A,B) leaves «cambiaron las canciones» uncorrected and a third
  change buzzes again; recorded in the ADR-0054 addendum.
- A15. Some hosting routes declare no `maxDuration` (some `/api/app/v1` doors); the 50 s clamp is
  conservative there. «The route's 60 s» reads «the route's limit».
- A16. The notice's `before` is the snapshot of the write that created it; with A7 and A14 the debounce's
  known imperfections are: one extra buzz on a revert or a failed read, never a silent first song change.
