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
phone's door also calls. No behaviour change on the web (its tests keep passing unchanged, plus a
caller-coverage test per module):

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
silently; pinning costs nothing and the web keeps the same answers.

### D2. The doors

All under `/api/app/v1/me/`, `requireAppSession(request, { needs: "self" })` first, literal `needs`
(the `appAuthStatic` guard). The doors that can lead to mail are none (no writer here sends mail), so
plain `export async function`.

- `GET /settings` — one read for the screen: `{ alias, email, name, photoUrl, hasPassword, themePref,
  emailPrefs: {emailAssigned, …5}, calendar: CalendarFeedState-as-JSON, devices: [{id, platform,
  createdAt, lastUsedAt, current}], recentSignIn: boolean, recentUntil: ISO|null }`. `current` is
  `grant.id === session.grantId`. `hasPassword` is a boolean, never the hash (as the web).
- `POST /profile` `{ alias?, email? }` → `patchOwnProfile`. **Email in the body requires a recent
  sign-in (D3).** Alias alone does not.
- `POST /password` `{ current?, next }` → `setOwnPassword`. **Always requires a recent sign-in (D3)**,
  and still the current password when one exists.
- `POST /photo` multipart `photo` → `setOwnPhoto` (same limits as E3).
- `POST /email-prefs` `{ emailAssigned?: bool, … }` → only the five per-kind keys; anything else 400.
- `POST /theme` `{ theme: "system"|"light"|"dark" }`.
- `POST /calendar-feed` → rotate; answers the new state.
- `POST /app-sessions/[grantId]/revoke` → `revokeOwnGrant`; **refuses `grantId === session.grantId`**
  with 400 `use_sign_out` (the phone's own session ends only through «Cerrar sesión», which also
  unregisters push — N-P1 D7).

Answers: `jsonNoStore`; refusals `{ error: <Spanish>, code? }`; a store failure 503
`appUnavailableResponse`. Rate: the password door counts failures per member in a 15-minute window
(D4).

### D3. Recent sign-in for identity changes (stricter than the web, on purpose)

A web session is a cookie on a browser the person sits at; a phone grant is a 90-day bearer token
that refreshes silently (E8). Whoever holds a copied refresh token could, with the web's rules,
change the email to their own Google account and own the person's login everywhere. So on the
phone, **changing the email or setting/changing the password needs a sign-in in the last 10 minutes**:
`grant.createdAt` ≥ now − 10 min, read fresh from the grant (not from the token's claims).

- Without it the door answers 403 `{ code: "reauth_required" }`, writing nothing.
- The phone shows «Por seguridad, vuelve a entrar para cambiar tu correo/contraseña» with «Volver a
  entrar». That runs the normal visible-tap sign-in (E9, ephemeral, so it really asks for Google or
  the password); on success the new tokens replace the old ones, the OLD grant is revoked
  (`/auth/revoke` with the old refresh token, best effort; a failure leaves a grant the person can
  close from «Dispositivos»), and the form reopens with what was typed (never the passwords: those
  are typed again).
- A person who signs in with Google only and has no password: setting a first password also needs
  the recent sign-in, and nothing else (as the web).
- Why 10 minutes and not «the last refresh»: a refresh is silent and proves nothing about the person.

Why not simply leave email/password to the web: parity is Frank's rule, and the stricter phone rule
costs one extra sign-in only for the two changes that hand over the account.

### D4. Password attempts

`setOwnPassword` counts wrong `current` answers per member: after 5 wrong in 15 minutes the writer
answers 429 «Demasiados intentos. Espera unos minutos.» for the rest of the window, web and phone
alike (one counter on the member's private `passwordAttempts.<id>` document, `ifRevisionId`, created
on the first miss, reset by a success). Today the web has no limit; adding it to the shared writer is
the point of moving it. Correct passwords never count.

### D5. Photo from the phone

PhotosPicker (no camera permission needed; «Tomar foto» via the camera uses `UIImagePickerController`
and `NSCameraUsageDescription`). The phone crops square (as the web shows faces), scales to ≤ 1024 px,
encodes JPEG q 0.85 (always under 5 MB), uploads multipart. The face updates from the answer's
`photoUrl`. HEIC never leaves the phone (the server's MIME list has no HEIC).

### D6. Email preferences and calendar

- «Correos» shows the five web rows (same labels, from a shared copy list mirrored into Swift and
  guarded by a contract golden). A toggle saves at once, optimistic, reverts on failure with a line
  («No se guardó. Intenta de nuevo.»), as the web.
- «Calendario» (worship only, from `calendar`): «Suscribirme en Calendario» opens the `webcal://` URL
  (iOS offers to add the subscription: better than the web, which shows a link to copy), «Copiar
  enlace», and «Crear un enlace nuevo» behind a confirmation («El enlace anterior deja de
  funcionar en todos los calendarios donde lo agregaste»). «Descargar mis servicios (.ics)» shares an
  .ics built on the phone from the services it already loaded (the same builder as «Agregar al
  calendario», extended to many events).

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
  rotate the calendar link and close OTHER sessions (not its own). Those are recoverable and visible.
- 10 minutes after a real sign-in, someone holding that phone unlocked can change the email. That is
  the same as holding a signed-in laptop.
- The calendar URL is a secret delivered to the phone; anyone who sees the phone's screen can copy it,
  as on the web.

## Rollout and rollback

Server first (moves are behaviour-preserving; the attempt counter is new behaviour on the web too and
the doors are additive). One PR; gates; one Fable code review; dev verify (read-only: agents never
press write buttons); prod; TestFlight. Rollback: revert the PR; the counter documents are inert.

## Tests

- Each moved writer: the old route tests unchanged + a caller-coverage test (only these callers).
- Doors: `needs: "self"`; email/password without a recent sign-in → 403 `reauth_required`, nothing
  written; with it → writer called; `revoke` of own grant → 400; another person's grant → 404.
- Password counter: 5 misses → 429 in window; success resets; correct password never counts;
  `ifRevisionId` conflict re-reads once.
- Swift: settings decode from the golden; reauth flow keeps typed alias/email, clears passwords;
  theme mapping; text size mapping; optimistic toggle revert; own device has no button.
