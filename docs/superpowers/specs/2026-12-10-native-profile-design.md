# Native «Tu perfil» complete (N-PF1)

Status: draft for adversarial review (critical). Author: the native-app thread, 2026-12-10.
Plan: native app plan (ADR-0091). Follows N-P1 (push). Parity rule (Frank 2026-12-05): each native
slice has the web's full functionality and an equal-or-better design.

## Requirement

Frank, 2026-12-10 01:15Z, after the push acceptance: «Pero faltan cosas en el perfil, no? Y en admin
también? Aún faltan muchas cosas que hay en la web». The order he was told (and did not change):
Perfil first, then Canciones, the rest of Servicios, Actividad, Personas.

The web's `/me` + `/me/ajustes` give a member, and the iPhone's «Tu perfil» sheet does not:

| Web (where) | What it does | iPhone today |
|---|---|---|
| Ajustes › Perfil (`ProfilePanel`) | change photo; edit alias and email («Guardar perfil») | name, role, ministries only |
| Ajustes › Contraseña | set or change the password (8+ chars, current one when there is one) | — |
| Ajustes › Correos | five email switches (`EMAIL_PREF_ROWS`: assigned, removed, roleChanged, setlist, proposals) | — |
| Ajustes › Calendario (`CalendarFeedPanel`) | the personal subscribe link (webcal + https), copy, «Nuevo enlace» (rotates, old link dies) | per-service «Agregar al calendario» only |
| `/me` › Calendario row (`DownloadCalendarRow`) | download an .ics of my upcoming services | per-service only |
| Ajustes › Tema (`ThemeControl`) | Sistema / Claro / Oscuro, stored on the member (`themePref`), so every device follows | follows the device |
| Ajustes › Tamaño de texto (`TextSizeControl`) | per-device presets, «Automático» follows the OS | follows iOS Dynamic Type only |
| Ajustes › Apps conectadas (`ConnectedAppsPanel`) | the person's live native sessions, «Cerrar sesión en ese dispositivo» | — |

Already on the iPhone and kept: «Mi disponibilidad» entry, the push rows (N-P1), «Cerrar sesión».

## Risk tier

**Critical.** The slice adds the phone as a second client of production writers on the member's
own document (alias, email, photo, password hash, notification preferences, theme), of the calendar
feed's secret rotation, and of grant revocation. Email and password are the person's login
identity: a bearer token that can change them can take over the account on the web. That is an
auth/security boundary, so: two sequential fresh approvals on unchanged bytes, review log beside
this file.

## Non-scope

- Push preferences per kind (the web has none; push follows Frank's rules for everyone). A later
  slice may add them; this one does not invent a second preference model.
- Changing role, ministries, Tipo, groups, instruments — those are admin edits (Personas, slice 5).
- Deleting one's own account (the web has no such button).
- Android.
- The legacy `notifPrefs.email/assignments/proposals/reminders/setlist` fields the notif-prefs route
  still accepts: the phone sends only the five per-kind fields the web's panel sends today.

## Evidence (repository premises, verified 2026-12-10 on `6166969e` + `15bbc3f1`)

- E1. `app/api/me/route.ts` PATCH → `patchOwnProfile(sessionId, body)` in `memberCommit.ts`
  (alias NFC, email lower-cased and `MEMBER_EMAIL_RE`, a taken email/name refused, two attempts,
  409 `meChanged`). Already a shared writer (ADR-0082); the route is a thin caller.
- E2. `app/api/me/password/route.ts` POST: `newPassword.length >= 8`; if a `passwordHash` exists the
  `currentPassword` must bcrypt-compare; then `bcrypt.hash(new, 12)` and a plain `.set`. No
  `ifRevisionId`, no rate limit, body written in the route (not a `*Commit.ts`).
- E3. `app/api/me/photo/route.ts` POST: multipart `photo`, ≤ 5 MB, MIME in {jpeg,png,webp,gif} AND
  magic bytes; `assets.upload` then patch `profilePhoto`; `revalidateServiceViews` + `revalidatePath`.
  Body in the route.
- E4. `app/api/me/notif-prefs/route.ts` PATCH: builds a `set` from booleans, `setIfMissing
  notifPrefs`, answers the resolved prefs through `wantsNotification`. Body in the route.
- E5. `app/api/me/theme/route.ts` PATCH: `isThemePref` (`dark|light|system`), refuses while
  impersonating, `.set({ themePref })`. Body in the route.
- E6. `app/api/me/calendar-feed/route.ts` POST rotates: worship only, needs secret + read token +
  canonical origin, transaction `createIfNotExists` + `inc generation`, answers the new URLs.
  `loadCalendarFeedState` (server only) builds the current URLs. Body in the route.
- E7. `app/api/me/app-sessions/[grantId]/revoke/route.ts` POST: fresh `loadAppGrant`, refuses a grant
  whose `sub` or `origin` is not the caller's, `revokeAppGrant(id, APP_REVOKE_REASON…)`.
  `loadConnectedApps` → `listLiveAppGrants(sub, origin)` maps `{id, platform, createdAt, lastUsedAt}`.
- E8. `requireAppSession` gives `{ sanityId, access, platform, grantId, origin }`; app sessions never
  impersonate. Grants live 90 days (`APP_REFRESH_TOKEN_TTL_SECONDS`); the grant document carries
  `createdAt` (sign-in time) and `lastRefreshAt`.
- E9. iOS sign-in runs `ASWebAuthenticationSession` with `preferredBrowserSession: .ephemeral`: every
  sign-in asks for Google or the password again (no shared cookie).
- E10. iOS fonts are `.custom(..., relativeTo:)` (`Theme.swift`), so they scale with Dynamic Type; the
  colours are dynamic on `userInterfaceStyle`.
- E11. `textZoom.ts` PRESETS are device-local; `themePref` is per member (one value for all devices).

## Decisions

### D1. One writer per thing; web routes become thin callers

Each web route whose body writes today (E2–E7) has that body moved verbatim into a server module the
phone's door also calls. «One writer» means one writer per CALLER PAIR here, not per field: the
admin's `/api/admin/members/[id]/photo` still writes `profilePhoto` and the super-admin's
`/api/admin/set-password` still writes `passwordHash`; this slice does not touch them. Web tests keep
passing (plus a caller-coverage test per module), with one named exception: the calendar-feed POST
stays a REQUESTLESS handler (the scan accepts requestless handlers), so its route tests that call
`POST()` stay unchanged; the other moved routes take a request and are wrapped.

| Module (new unless noted) | Moved from | Callers after |
|---|---|---|
| `memberCommit.ts` `patchOwnProfile` (exists) | — | `/api/me` PATCH, app `POST /me/profile` |
| `memberPasswordCommit.ts` `setOwnPassword(id, {current, next})` | `/api/me/password` | web route, app `POST /me/password` |
| `memberPhotoCommit.ts` `setOwnPhoto(id, file)` | `/api/me/photo` | web route, app `POST /me/photo` |
| `notifPrefsCommit.ts` `setOwnEmailPrefs(id, body)` | `/api/me/notif-prefs` | web route, app `POST /me/email-prefs` |
| `themePrefCommit.ts` `setOwnTheme(id, theme)` | `/api/me/theme` | web route, app `POST /me/theme` |
| `calendarFeedCommit.ts` `rotateOwnFeed(id)` | `/api/me/calendar-feed` | web route, app `POST /me/calendar-feed` |
| `appGrantRevoke.ts` `revokeOwnGrant(sub, origin, grantId)` | `/api/me/app-sessions/[id]/revoke` | web route, app `POST /me/app-sessions/[id]/revoke` |

Impersonation checks stay in the web routes (the phone never impersonates). The password writer
gains `ifRevisionId` on the read revision (one re-read on 409): today two concurrent changes race
silently. Web behaviour that DOES change, named exactly: the password route may answer 429 (D4) and,
after two revision conflicts in a row, 409 «Tu cuenta cambió mientras guardabas. Intenta de nuevo.»
(the member document also moves on activity pings); every other web answer is byte-identical.

**Gates the moves touch (all edited in this slice).** Every `*Commit.ts` must be listed in
`DELIVERY_CAPABLE_IMPORTS` (F5, `serviceCommitCallers.test.ts`), pinned in `EXPECTED_CALLERS`, and
classified in `seatClashGuardCoverage.test.ts`; `memberCommit` is already listed. So every route that
imports one of these modules, web or app, is a mail-capable route by the scan's rule and takes the
wrapped form `export const METHOD = withVerificationRunContext(<local async function>)` whose first
statement is the guard (`srVerificationRunContext.test.ts`, `appAuthStatic.test.ts`). That means the
web's password, photo, notif-prefs and theme routes become wrapped (the calendar-feed POST stays
requestless, see above; the app-sessions revoke route imports only `appGrantRevoke`, which is not in
the scan list, so it stays as it is)
(the wrapper does nothing without the verification headers), and every new app door below is wrapped.
No door module in between: each app route calls its writer directly, so the pins stay one hop.
`appGrantRevoke.ts` is not a `*Commit` (it calls the grant store, which sends nothing), so it is pinned
by its own caller test instead.

### D2. The doors

All under `/api/app/v1/me/`, each `export const METHOD = withVerificationRunContext(<local async
function>)` whose first statement is `requireAppSession(request, { needs: "self" })` (literal `needs`;
D1 says why every one is wrapped: their writers are `*Commit` modules; `/settings` too, because it imports
the calendar state and the grant list beside `memberCommit`'s reader).

- `GET /settings` — one read for the screen: `{ alias, email, name, photoUrl, hasPassword, themePref,
  emailPrefs: {emailAssigned, …5} (each RESOLVED through `wantsNotification`, never a raw field, so a
  legacy `email: false` shows five switches off), calendar: CalendarFeedState-as-JSON, devices: [{id, platform,
  createdAt, lastUsedAt, current}], recentSignIn: boolean, recentUntil: ISO|null }`. `current` is
  `grant.id === session.grantId`. `hasPassword` is a boolean, never the hash (as the web).
- `POST /profile` `{ alias?, email? }` → `patchOwnProfile`. **An email that differs from the stored one
  (compared after the same trim + lower-case `patchOwnProfile` applies) requires a recent sign-in (D3)**;
  the door reads the stored email fresh for that comparison. An unchanged email or an alias alone does
  not. An empty or whitespace `email` is dropped first (as `patchOwnProfile` ignores it), and the
  stored value is trimmed and lower-cased for the comparison, so neither yields a spurious 403.
  Without a recent sign-in the door STRIPS an unchanged `email` from the body before calling
  `patchOwnProfile`, so a change made elsewhere between the door's read and the writer's is never
  written back. The phone sends only the fields the person changed.
- `POST /password` `{ current?, next }` → `setOwnPassword`. **Always requires a recent sign-in (D3)**,
  and still the current password when one exists.
- `POST /photo` multipart `photo` → `setOwnPhoto` (same limits as E3).
- `POST /email-prefs` `{ emailAssigned?: bool, … }` → only the five per-kind keys; anything else 400.
- `POST /theme` `{ theme: "system"|"light"|"dark" }`.
- `POST /calendar-feed` → rotate; answers the new state.
- `GET /calendar.ics` → the person's own services as `.ics`, worship only, built by the feed's own
  pieces for this member with scope `"mine"` (`feedWindow`, `calendarFeedQuery("mine")`,
  `buildFeedEvents`, the `ics` serializer — the same code the `?solo=mios` subscription runs, called
  after the app guard instead of the HMAC; no new reader), for «Descargar mis servicios».
  The calendar block offers both subscription variants as the web does (todo el calendario / solo
  mis servicios).
- `POST /app-sessions/[grantId]/revoke` → `revokeOwnGrant`; **refuses `grantId === session.grantId`**
  with 400 `use_sign_out` (the phone's own session ends only through «Cerrar sesión», which also
  unregisters push — N-P1 D7).

Answers: `jsonNoStore`; refusals `{ error: <Spanish>, code? }`; a store failure 503
`appUnavailableResponse`. Rate: the password writer limits attempts per member in a 15-minute window
(D4).

### D3. Recent sign-in for identity changes (stricter than the web, on purpose)

A web session is a cookie on a browser the person sits at; a phone grant is a 90-day bearer token
that refreshes silently (E8). Whoever holds a copied refresh token could, with the web's rules,
change the email to their own Google account and own the person's login everywhere. So on the
phone, **changing the email or setting/changing the password needs a sign-in in the last 10 minutes**:
`grant.createdAt` ≥ now − 10 min, read fresh from the grant (not from the token's claims).

- Without it the door answers 403 `{ code: "reauth_required" }`, writing nothing. A grant whose
  `createdAt` is missing reads as NOT recent.
- The phone shows «Por seguridad, vuelve a entrar para cambiar tu correo/contraseña» with «Volver a
  entrar». That runs a **dedicated re-entry path, `AppModel.reauthenticate(using:)`, that never changes
  `phase`** (so `RootView` keeps `MainTabs`, the profile sheet and its form stay mounted):
  1. A new PKCE verifier and state; the same visible-tap `ASWebAuthenticationSession`, ephemeral (E9),
     so it really asks for Google or the password.
  2. `SessionAuthority.exchangeCandidate(code:verifier:)` redeems the code and RETURNS the new token set
     WITHOUT storing it; the current tokens (and their refresh token) stay in place untouched.
  3. The phone reads `GET /me` with the candidate access token and compares the id with the current
     member's id.
  4. Same person: `SessionAuthority.adopt(candidate)` stores the new set (Keychain then memory, one
     step, as `exchange` does), the old refresh token (captured by `adopt` before it replaces it) is
     revoked with `/auth/revoke` best effort, and `push.sessionStarted(member, freshSignIn: true)`
     re-posts the device so its registration binds to the new grant (N-P1). The form reopens with what
     was typed except the password fields, and the save is retried once by the person's tap.
  5. A different person: the candidate's refresh token is revoked at once, nothing is stored, the
     current session and form stay, and the line says «Entraste con otra cuenta. Para cambiar de
     cuenta, cierra sesión primero.»
  6. Cancel, denial, an invalid callback, a refused code or a network failure: nothing changes (no
     `enterSignedOut`, no push session end); the line says «No se completó. Tu sesión sigue igual.»
- Every exit that does not adopt (mismatch, cancel after the exchange, a `GET /me` failure, any error
  after step 2) revokes the candidate's refresh token best effort, so no phantom device stays behind.
- A refresh of the OLD tokens in flight when `adopt` runs: `performRefresh`'s superseded-flight guard
  returns the adopted tokens instead of throwing `.signedOut` (today it throws and the caller signs
  out), so the re-entry never ends the session.
- In step 4 the push re-post runs BEFORE the old grant's revoke, so the device is never bound to a
  revoked grant.
- Returning from the auth sheet makes the scene active and may run `refreshIfStale` → `reload()`: a
  `reload` during re-entry never signs out (it runs on the old tokens, still valid, or on the adopted
  ones).
- Swift tests: a reload during re-entry never signs out; a superseded refresh during `adopt` returns the new tokens; cancel keeps phase, tokens and form; a mismatch revokes the candidate and keeps the old
  tokens; a match adopts, revokes the old refresh token and re-posts push; password fields are cleared.
- A person who signs in with Google only and has no password: setting a first password also needs
  the recent sign-in, and nothing else (as the web).
- Why 10 minutes and not «the last refresh»: a refresh is silent and proves nothing about the person.

**One helper, statically guarded.** The check is `requireRecentSignIn(session)` in
`app/appAuth/recentSignIn.ts` (fresh grant read, null `createdAt` = not recent). A static test, beside
`appAuthStatic.test.ts`, refuses any `/api/app/v1/**` route that imports a writer of `email` or
`passwordHash` (`memberCommit`, `memberPasswordCommit`) without importing and calling that helper, so
slice 5 (Personas, `patchMember`) cannot forget it. **Why this is not a «reduced-power session»
(ADR-0091):** every grant keeps the same power; D3 is a step-up that asks for proof of the person
before two identity changes, and a fresh sign-in is an ordinary grant. The ADR-0091 addendum says so in
these words, and Frank is told.

Why not simply leave email/password to the web: parity is Frank's rule, and the stricter phone rule
costs one extra sign-in only for the two changes that hand over the account.

### D4. Password attempts

`setOwnPassword` limits wrong `current` answers per member to 5 in a 15-minute window, web and phone
alike, with a counter on the member's private `passwordAttempts.<memberId>` document. **The attempt is
reserved BEFORE the compare**, so a burst cannot outrun it:

1. When the member has a stored hash (a `current` will be compared): read the counter with the read
   token. A failed read or a missing token (the dotted id would read as «no record») → 503, compare
   nothing.
2. If the window (15 min from `windowStart`) has expired, the reservation resets it; if `count` ≥ 5
   inside the window → 429 «Demasiados intentos. Espera unos minutos.», compare nothing.
3. Reserve. Every reservation is a write that CAN lose a race:
   - counter absent → a plain `create` of `{count: 1, windowStart: now}` (never `createIfNotExists`,
     which never conflicts); «document already exists» means another request won: re-read, step 2;
   - counter present → `count + 1` (or `1` with a new `windowStart` when expired) under `ifRevisionId`
     on the read revision; a revision conflict re-reads, step 2.
   At most three reservation attempts in total, then 503. Only a request whose reservation COMMITTED
   goes on, so N parallel guesses — from an absent counter or a present one — yield at most 5 compares
   in a window.
4. Compare. A hit resets the counter to `count: 0` under its revision (the document is NEVER deleted,
   so the absent state happens once per member; a failed reset is logged and does not fail the change)
   and writes the new hash; a miss answers 400 as today, its reservation already counted.
5. The hash write is `ifRevisionId` on the member revision the compare used. On a conflict the writer
   re-reads the member and RE-COMPARES `current` against the re-read hash (without a second
   reservation: the reserved attempt covers the retry); still conflicting → 409 (D1).

So every attempt with a stored hash counts while it runs; a correct one gives its count back on
success. A member with no stored hash (setting a first password) compares nothing and touches no
counter. This limits only the change door; the web's password sign-in (`auth.ts`) is unchanged and out
of scope, and so is the super-admin's `/api/admin/set-password` (a different writer of `passwordHash`,
outside this counter).

The counter document gets a `_type: "passwordAttempts"` schema entry (hidden, read-only, like the other
private dotted types in `sanity/schema.ts`) and Studio protection entries (`studioProtection.ts`, as
`calendarFeed`), fields `member` (weak reference), `count`, `windowStart`. A deleted member leaves it
behind exactly as `calendarFeed` is left behind today: it holds no personal data beyond a count and a
time, and nothing reads it without the member id.

### D5. Photo from the phone

PhotosPicker (no camera permission needed; «Tomar foto» via the camera uses `UIImagePickerController`
and `NSCameraUsageDescription`). The phone crops square (as the web shows faces), scales to ≤ 1024 px,
encodes JPEG q 0.85 (always under 5 MB), uploads multipart. The face updates from the answer's
`photoUrl`. HEIC never leaves the phone (the server's MIME list has no HEIC).

### D6. Email preferences and calendar

- «Correos» shows the web's rows for the person's role (`visibleEmailPrefRows`: «Propuestas» only for
  admin and super-admin; same labels, mirrored into Swift and guarded by the contract golden, which
  carries the rows with `adminOnly`). A toggle saves at once, optimistic, reverts on failure with a line
  («No se guardó. Intenta de nuevo.»), as the web.
- «Calendario» (worship only, from `calendar`): «Suscribirme en Calendario» opens the `webcal://` URL
  (iOS offers to add the subscription: better than the web, which shows a link to copy), «Copiar
  enlace», and «Crear un enlace nuevo» behind a confirmation («El enlace anterior deja de
  funcionar en todos los calendarios donde lo agregaste»). «Descargar mis servicios (.ics)» shares an
  .ics fetched from `GET /me/calendar.ics` (D2): the subscription's own events, so the download and the
  subscription never disagree. Difference from the web, said to Frank: the web's download is built in
  the browser from `/me`'s twelve-month list; the feed's set is its own (ADR-0057). The calendar URL is
  held in memory only, never written to disk or `UserDefaults`.

### D7. Theme and text size

- Tema: Sistema / Claro / Oscuro writes `themePref` (one value per person, like the web: changing it
  on the phone changes the web too, and the sheet says so in its footnote «También cambia en la
  web»). The app applies it with `.preferredColorScheme` at the root and the window's
  `overrideUserInterfaceStyle`, so the dynamic colours (E10) follow. Read on every `/settings` load
  and at launch from a cached copy.
- Tamaño de texto: device-local (as the web), «Automático» (follow iOS) or the web's four presets
  mapped to `dynamicTypeSize` (`.large`, `.xLarge`, `.xxLarge`, `.xxxLarge`), stored in
  `UserDefaults`. No server write.

### D8. Dispositivos (connected apps)

«Dispositivos conectados»: each live grant with platform and «Última vez <día>»; the current one is
«Este iPhone» with no button. Another row: «Cerrar sesión ahí» → confirmation → door → row removed on
success only. Same list the web shows (they read one store).

### D9. Screen shape

«Tu perfil» stays a sheet from the avatar, now with sections: header (face with «Cambiar foto»,
name, role) · Perfil (Alias, Correo — a form row each opening an edit sheet) · Mi disponibilidad ·
Notificaciones (push rows from N-P1, then «Correos») · Calendario · Apariencia (Tema, Tamaño de
texto) · Seguridad (Contraseña, Dispositivos conectados) · Cerrar sesión. Spanish copy, uppercase
section titles as the app's other sheets. The UX pass may refine layout; it may not change D2–D4.

### D10. Contract

A golden `native/contract/profile-bodies.json` (regen `UPDATE_PROFILE_CONTRACT=1`) pins every door's
request and answer shapes; the Swift decoders test against it.

## What is NOT protected, said plainly

- A stolen grant can still read the person's settings, change alias, photo, email switches, theme,
  rotate the calendar link (cutting every calendar subscription, repeatedly) and close OTHER sessions,
  including signing the real phone out, repeatedly. Those are recoverable and visible; the person's
  answer is «Cerrar sesión» on the web's «Apps conectadas» for the stolen one.
- Anyone with a session (or a web cookie) can make 5 wrong attempts and lock that member's password
  change for 15 minutes; during the lock even the right password answers 429. Recoverable by waiting.
- 10 minutes after a real sign-in, someone holding that phone unlocked can change the email. That is
  the same as holding a signed-in laptop.
- The calendar URL is a secret delivered to the phone; anyone who sees the phone's screen can copy it,
  as on the web.

## Rollout and rollback

Server first (moves are behaviour-preserving; the attempt counter is new behaviour on the web too and
the doors are additive). One PR; gates; one Fable code review; dev verify (read-only: agents never
press write buttons); prod; TestFlight. Rollback: revert the PR; the counter documents are inert.

## Docs (same delivery)

CLAUDE.md + AGENTS.md + `docs/agents/project-rules.md`: the new writers in the «admin write paths»
paragraph with their callers; ADR-0091 addendum (N-PF1: the doors, D3's recent sign-in and re-entry, D4);
`docs/API_REFERENCE.md` rows; `docs/UTILITIES_AND_COMPONENTS.md`; `docs/MOBILE.md` row.

## Tests

- Each moved writer: the old route tests unchanged + a caller-coverage test (only these callers).
- Doors: `needs: "self"`; email/password without a recent sign-in → 403 `reauth_required`, nothing
  written; with it → writer called; `revoke` of own grant → 400; another person's grant → 404.
- `requireRecentSignIn` static guard: a fixture route importing `memberCommit` without the helper fails.
- Password counter: N parallel wrong guesses with NO counter document → at most 5 compares (plain
  `create` loses with «already exists»); a success resets to 0 and never deletes; a hash-write conflict
  re-compares against the re-read hash without a second reservation; 5 misses → 429 in window; window expiry resets; N parallel wrong guesses (mocked
  store with racing revisions) → at most 5 compares; a success clears; a failed counter read or missing
  token → 503 with no compare; three reservation conflicts → 503; first password touches no counter.
- Swift: settings decode from the golden; reauth flow keeps typed alias/email, clears passwords;
  theme mapping; text size mapping; optimistic toggle revert; own device has no button.

## Amendments after approval (A1–A12, NOT covered by the approval of `cde94309…`)

Adopted from the approving reviewers' non-blocking notes. Each narrows or completes; none changes
D2–D4's trust rules. They are un-reviewed until the code review of the diff.

- A1. Calendar parity: the phone's block also has «Google Calendar» (opens the add-by-URL link,
  `googleAll`/`googleMine`), the «Todo / Solo mis servicios» choice, the «¿Cómo funciona?» text, and on
  the preview deployment the web's warning that a new link on dev changes the production link.
- A2. Devices show «Desde el <fecha>» (createdAt) and «Última vez <día>», as the web.
- A3. The old grant's revoke in D3 step 4, when it fails, is retried through the new
  `POST /me/app-sessions/[oldGrantId]/revoke` door (the phone knows the old grant id from `/settings`);
  a still-failing one stays visible in «Dispositivos» to close by hand. The revoke proceeds even when
  the push re-post failed; `forgetLastPost` makes the next foreground retry the post.
- A4. `/settings` reads the member with its own query in the door (no `memberCommit` import), and
  reports `recentSignIn` through `recentSignInState(session)`, the non-refusing twin of
  `requireRecentSignIn` in the same module.
- A5. The D3 static guard also scans `app/utils/app*Door.ts` modules a `/api/app/v1` route imports, so a
  door module reaching `memberCommit`/`memberPasswordCommit` must call the helper too.
- A6. `setOwnPhoto` gets size, MIME and magic-byte tests with the move (the web route had none); the
  password writer's tests come from D4.
- A7. With a stored hash and no `current`, the writer answers today's 400 BEFORE reserving (no attempt
  counted); the counter reset runs only after the hash write committed, so a 409 keeps the attempt.
- A8. `performRefresh`'s changed guard still throws `.signedOut` when `tokens` is nil, and stays ahead
  of the outcome switch, so an old flight's `invalid_grant` after the old grant's revoke never ends the
  session. One Swift test each.
- A9. `GET /me/calendar.ics` and `/settings` answer `Cache-Control: no-store` (`jsonNoStore` / an
  explicit header), never the feed route's CDN header.
- A10. The cached theme in `UserDefaults` and the text-size choice are cleared on «Cerrar sesión», so the
  next person on the phone starts from Sistema / Automático.
- A11. «What is NOT protected» also: a stolen grant reads the calendar feed URLs from `/settings`; they
  keep working after that grant is closed, until the person creates a new link. An email change sends
  no notice to the old address (the web does not either).
- A12. The email-pref rows' labels and `adminOnly` are mirrored for the golden from
  `EmailPrefToggles.tsx` by the vitest generator only; no route imports that client module.
