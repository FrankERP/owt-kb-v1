# Native push notifications on the iPhone (N-P1)

Status: DRAFT, in adversarial review (critical tier).
Branch: `claude/project-thread-714bbm`. Base: `main` 7bfb4be8 (M-D1 and its fix in production).

## Requirement

Frank (2026-12-09), on a decision card «¿Qué parte del plan del iPhone hago ahora?», chose «Notificaciones push»:
«Sirves mañana», «Setlist listo» y «Te toca dirigir» llegan al iPhone. The approved native plan
(https://claude.ai/artifact/CeintepXqmzQsyf93aHBWf, «Push») says: FCM for both platforms through the existing
server sender; email stays; push adds to it for whoever has the app; the audience rules (ADR-0054) do not
change; every notification opens its screen; the APNs key (.p8) is uploaded to Firebase and documented in
`docs/SECRETS.md`. Today push reaches 0 of 36 people.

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
- Per-category push toggles in the app. The web has none either (`/me/ajustes` shows only email toggles,
  `EmailPrefToggles`); the push categories keep reading `notifPrefs.{assignments,setlist,proposals,reminders}`
  as today. The phone's off switch in this slice is iOS Settings. The toggles come with «Mi perfil y Ajustes».
- New notifications, new wording or new audiences. Every sender and payload stays as it is.
- Badges, notification actions, Communication Notifications, Time Sensitive.

## Evidence (repository premises)

- E1. `app/utils/push.ts` `sendPush(memberIds, category, {title, body, path})`: firewall gate on the member
  count (`blockDelivery({channel: "fcm"})`), one read `*[_type == "teamMembers" && _id in $ids]{_id,
  deviceTokens, notifPrefs}` with `serverClient` (carries `SANITY_API_READ_TOKEN`), opt-in per category
  (`optedIn`: `setlist` reads `notifPrefs.setlist != "off"`, the others `notifPrefs[category] != false`),
  `getMessaging().sendEachForMulticast({tokens, notification, data: {path}})`, prune on
  `registration-token-not-registered`/`invalid-argument` (own firewall channel `prune`), never throws.
- E2. Callers (all fire-and-forget or awaited inside `after()`): `serviceMutationSideEffects.ts` (assignments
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
`member` (string member id), `grantId` (the app grant that registered it), `platform` (`"ios"`), `token`,
`createdAt`, `updatedAt`. Names live in a no-import contract module like `app/appAuth/documentTypes.ts`;
a hidden Sanity schema file declares the type (as the grant types do).

Why not `teamMembers.deviceTokens`: it is publicly readable (E6), every registration would bump the member's
`_rev` and turn a concurrent availability or profile save into a 409 (E8), and a token can only be «owned» by
one member if its identity is the token itself. With the id derived from the token, one token is one
document, so a phone can never be registered under two people at once.

### D3. One writer: `appPushDeviceCommit.ts`

- `registerPushDevice({memberId, grantId, token, now})`: one transaction that
  1. `createOrReplace`s `appPushDevice.<hash>` with this member and grant (a token registered by someone else
     is CLAIMED: the phone now belongs to whoever is signed in on it);
  2. deletes every other `appPushDevice` of the same `grantId` (one sign-in on one phone is one device: a
     refreshed FCM token replaces the old one instead of piling up);
  3. deletes this member's devices beyond the 10 newest by `updatedAt` (bounded growth).
  The ids to delete come from one read just before the transaction; a device registered between that read and
  the commit is left for the next registration or the send-time checks (D5), never wrongly kept bound.
- `unregisterPushDevice({memberId, token})`: deletes `appPushDevice.<hash>` only if its `member` is the caller
  (a stale phone can never remove another person's registration). Deleting a missing document is success.
- `prunePushDevices(ids)`: deletes the given documents (send-time only, D5).
Nothing else writes the type (a coverage test greps for the type name and the id prefix).

### D4. Two doors

`POST /api/app/v1/me/push-device` and `DELETE /api/app/v1/me/push-device`, body `{token}` (zod strict; token
`^[A-Za-z0-9_:.-]{1,4096}$`, the web route's rule). Both: `requireAppSession(request, {needs: "self"})` as the
first statement (any active member of any ministry), then the body, then the writer with the session's
`sanityId` and `grantId`. Answers `{ok: true}`; 400 `invalid_request`; 503 `temporarily_unavailable` on a
failed write (nothing half-written: one transaction). They send nothing, so they are not wrapped in
`withVerificationRunContext`. `dynamic = "force-dynamic"`. The route joins the matcher's `/api/app/v1`
exclusion (already covered by the prefix) and `routeMatcher.test.ts`'s list.

### D5. Sending: who gets a native push

`sendPush` keeps its signature, its callers, its firewall gates and its legacy path. It adds, for the same
opted-in members:

1. One read of `appPushDevice` documents for those members (`serverClient`, token-carrying; a failed read
   sends to no native device and logs, the legacy tokens still go).
2. The member must be ACTIVE (`disabled != true`, read in the same `teamMembers` query, which gains
   `disabled`); this applies to legacy tokens too. Rationale: a disabled member has no app access; a phone
   that is still signed in must not keep showing their notices. This narrows the audience; it never widens it.
3. The device's grant must be LIVE: one read of the grant documents by id (`appAuthGrant.*`, through
   `grantStore.ts`'s read, never a second grant parser), live = not revoked and within the refresh lifetime.
   A device whose grant is revoked, lapsed, missing or for another member (`grant.sub != device.member`) is not
   sent to and is pruned. This makes every way a session ends (sign-out, «Apps conectadas», reuse revocation,
   lapse) stop that phone's pushes, even when the phone never managed to unregister.
4. FCM: the same `notification` and `data: {path}`, plus `apns: {payload: {aps: {sound: "default"}}}`. One
   `sendEachForMulticast` for legacy and native tokens together (≤ 500 per call; the batch is chunked at 500).
5. The chat's audience sentence (`reports.ts` `pushConditions`) becomes «solo miembros activos con la app o un
   dispositivo registrado», so what the chat says stays true.
6. Prune: an FCM `registration-token-not-registered`/`invalid-argument` on a native token deletes its
   `appPushDevice` (through `prunePushDevices`, behind the existing `prune` firewall gate).

### D6. Push leaves only from Production

`sendPush` returns `{sent: 0, pruned: 0}` without reading or initializing Firebase when `VERCEL_ENV` is set and
is not `"production"` (Preview and every preview branch, including `verify/service-readiness`, where the
firewall already blocks). Local runs (no `VERCEL_ENV`) behave as today. Reason: dev writes the real dataset
(E5) and push has no redirect, so a save on dev would buzz the real team. `FIREBASE_SERVICE_ACCOUNT` is set
on Production only; `docs/SECRETS.md` says so, and says why Preview must never get it.

### D7. The phone

- **Setup.** `FirebaseApp.configure()` at launch through a `UIApplicationDelegateAdaptor`, only when
  `GoogleService-Info.plist` is in the bundle; `Messaging.messaging().delegate` and
  `UNUserNotificationCenter.current().delegate` set there. Firebase's method swizzling is turned off
  (`FirebaseAppDelegateProxyEnabled = NO`), so the APNs token is handed over explicitly in
  `didRegisterForRemoteNotificationsWithDeviceToken` (`Messaging.messaging().apnsToken = token`).
- **Asking.** Never at launch and never before sign-in. On Inicio, while the system status is
  `.notDetermined`, a row «Activa las notificaciones» · «Te avisamos cuando te asignen, cuando el setlist esté
  listo y un día antes de servir.» with «Activar» (runs the system prompt) and «Ahora no» (hides it for 30
  days, stored per device). When the status is `.denied`, the profile sheet shows «Notificaciones apagadas» with
  «Abrir Ajustes» (`UIApplication.openNotificationSettingsURLString`). When authorized, the app calls
  `registerForRemoteNotifications()` at every launch.
- **Registering.** `PushRegistrar` (an `@MainActor` object on `AppModel`) holds the latest FCM token. It POSTs
  `{token}` when: a token arrives or changes while signed in; the person signs in and a token is known; the app
  becomes active while signed in and the last successful POST of this token by this member is older than 24 h.
  A failed POST is retried on the next of those moments; nothing loops.
- **Signing out.** `AppModel.signOut()` first DELETEs the current token with the still-valid session (5 s
  timeout, result ignored), then revokes the session as today, then `Messaging.messaging().deleteToken()` so the
  next person on this phone gets a new token. If the DELETE fails, D5.3 still stops the pushes (the grant is
  revoked), and the next person's registration claims the token if it was not rotated (D3.1).
- **Account switch without sign-out** (`show(_:)` both arms reset the stores today): the registrar re-POSTs for
  the new member, which claims the device (D3.1).
- **Foreground.** `willPresent` shows banner, list and sound.
- **Tap.** `didReceive` reads `data.path` and routes through one table, `PushRoute.from(path)`:
  `/admin` → the Admin tab (only for a manager; anyone else lands on Inicio); `/me/propose/{roleId}` → that
  service's page when it is in the loaded upcoming list, else Inicio; `/`, `/me` and anything unknown → Inicio.
  A tap that arrives while signed out opens the sign-in screen and is dropped.
- **Entitlement.** `aps-environment: production` in `project.yml`'s entitlements (TestFlight and the App Store
  use the production APNs gateway). `ios-testflight.yml`'s profile check adds `Entitlements:aps-environment`
  with a clear error («The profile lacks Push Notifications: …generate the profile again»).
- **Config file.** `native/ios/Backstage/Resources/GoogleService-Info.plist` is committed. It holds identifiers
  (project id, app id, sender id, an API key), not credentials: sending needs the server's service account.
  `docs/SECRETS.md` records this and how to restrict the API key to the bundle id in Google Cloud.

### D8. Copy

Spanish, final: «Activa las notificaciones» / «Te avisamos cuando te asignen, cuando el setlist esté listo y un
día antes de servir.» / «Activar» / «Ahora no» / «Notificaciones apagadas» / «Actívalas en Ajustes para enterarte
de tus servicios.» / «Abrir Ajustes».

## What Frank does (outside the repository)

1. Apple Developer: an APNs key (.p8), Sandbox & Production, Key ID noted.
2. Firebase (the project of `FIREBASE_SERVICE_ACCOUNT`): add the iOS app `com.owtBackstage.app`, download
   `GoogleService-Info.plist`, upload the .p8 (Key ID, Team ID `2NM4872N5S`) under Cloud Messaging.
3. Vercel: `FIREBASE_SERVICE_ACCOUNT` on Production only.
4. If the TestFlight profile check reports no `aps-environment`, generate the App Store profile again and
   replace `IOS_APPSTORE_PROFILE`.
The code ships before these steps are done: without the plist the app skips Firebase and shows no row; without
the Production credential `sendPush` logs its existing failure and email is unaffected.

## Rollout and rollback

Server and phone ship together. Rollback = revert the PR; `appPushDevice` documents left behind are inert (no
reader) and can be deleted by a consented script. The legacy path is untouched.

## Tests

- `appPushDeviceCommit.test.ts`: claim from another member; replace the same grant's older token; cap at 10;
  unregister refuses another member's device; a failed transaction leaves nothing.
- `pushDeviceDoor.test.ts`: guard first (`appAuthStatic.test.ts` covers the shape), 400 on bad bodies, the
  writer called with the session's member and grant, 503 on a writer failure.
- `push.test.ts` (extended): native devices of opted-in members are sent; a disabled member gets nothing (both
  paths); a revoked, lapsed, missing or other-member grant is skipped and pruned; prune deletes the device on
  the FCM codes; Preview sends nothing and never initializes Firebase; the payload carries `apns.aps.sound`;
  chunking at 500; a failed device read still sends the legacy tokens.
- `pushDeviceCoverage.test.ts`: only the writer names the type or id prefix for writes.
- `deliveryFirewallTransports.test.ts`: still green (production unchanged apart from D5.2).
- XCTests: `PushRoute.from` table; the registrar's POST decisions (signed out → none; same token within 24 h →
  none; new member → POST); sign-out order (DELETE before revoke).

## Docs in the same delivery

`docs/NOTIFICATIONS.md` (native devices, active-only, Production-only), `docs/API_REFERENCE.md` (two rows),
`docs/MOBILE.md` (a row), `docs/SECRETS.md` (`FIREBASE_SERVICE_ACCOUNT` Production-only and why;
`GoogleService-Info.plist`; the APNs key lives in Firebase), ADR-0091 addendum, CLAUDE.md + AGENTS.md (the
writer line), `docs/UTILITIES_AND_COMPONENTS.md`.
