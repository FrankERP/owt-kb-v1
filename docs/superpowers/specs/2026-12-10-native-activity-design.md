# Native «Actividad»: who has come in, and when (N-A1)

Status: APPROVED (rounds 2 + 3 on `cf5c4bfa`; amendments A1–A9 below are NOT covered).
Review log: `2026-12-10-native-activity-design-review-log.md`. Author: the native-app thread, 2026-12-10.
Plan: native app plan (ADR-0091). Follows N-SV1 (Servicios). Parity rule (Frank 2026-12-05): each native
slice has the web's full functionality and an equal-or-better design.

## Requirement

Frank, 2026-12-10 01:15Z: «Pero faltan cosas en el perfil, no? Y en admin también? Aún faltan muchas
cosas que hay en la web». The order he accepted at 01:18Z («Ese orden está bien»): 1 Perfil (N-PF1, done),
2 Canciones (N-S1, done), 3 Servicios (N-SV1, done), **4 Actividad**, 5 Personas; then Jóvenes, Kids, Android.

What the web gives, re-checked on `2f80ceb6`:

| Web (where) | What it does | iPhone today |
|---|---|---|
| `/admin` › «Actividad» (`ActivityPanel.tsx`, tab roles super-admin + admin, `adminTabs.ts`) over `GET /api/admin/login-events` | lede «N activos esta semana · N este mes · N sin entrar», «De N personas con acceso…»; filter Todos / Activos / Inactivos with counts; one row per person (photo or initials, alias or name, «Hoy 9:14» / «Ayer» / «Hace N días» / date, «N accesos», a status word: Activo ≤ 7 days, Reciente ≤ 30, Inactivo, Sin actividad); a row opens «Última visita», «Último inicio de sesión», «Historial de accesos · N» (latest 20, 4 shown, «Ver los N» / «Ver los últimos 20»), each access a time and how («Google», «Email», «Microsoft») | — |

## The gap the phone itself opens (why this slice is more than a copy)

«Actividad» decides «activo» from two things only: `teamMembers.lastSeen` (stamped by the web's
`ActivityPing` → `POST /api/activity/ping`, at most once per 30 min per browser tab) and `loginEvent`s
(written only by `auth.ts` `events.signIn`). The native iPhone app signs in through the server's page in an
EPHEMERAL browser session (`AppModel.swift` `preferredBrowserSession: .ephemeral`, first sign-in and «Volver
a entrar»), so each app sign-in DOES write a `loginEvent` (prod: both app sign-ins have a «google» event 7–8 s
before their grant's `createdAt`). Between sign-ins the app lives on 90-day refresh tokens, and that daily
use stamps neither `lastSeen` nor a `loginEvent`. A member who uses only the iPhone app would read
«Inactivo» on the web and on the phone a week after signing in. Today that is one person (prod 2026-12-10: 2 `appAuthGrant`
documents, 1 person, both on `https://owt-backstage.vercel.app`); it is the whole team once the app ships.

So the slice also counts app USE (not app sign-ins, which are already counted), from what the server ALREADY
stores, and the web panel gains it too (D5b).

## Risk tier

**Critical (ACL boundary on a private audit trail).** The door serves, to a 90-day bearer-token client,
data read only with `SANITY_API_READ_TOKEN` (private dotted `loginEvent.*` ids and `appAuthGrant`s;
an untokened read answers «nothing» with no error, which would paint everyone «Sin actividad»). It also
moves the web route's read into a shared module. No writer is added. Two sequential fresh approvals on
unchanged bytes, review log beside this file.

## Non-scope

- Any write: no ping door, no new `loginEvent` writer, nothing in `auth.ts` (D3 says why).
- Editing people (slice 5, «Personas»), revoking app sessions (web `/super-admin`), emails.
- Android.

## Evidence (repository premises, verified 2026-12-10 on `2f80ceb6`)

- E1. `app/api/admin/login-events/route.ts` GET: `requireActiveManager`, content-editor 403; refuses 500
  `activity_unavailable` without `SANITY_API_READ_TOKEN`; reads members `*[_type == "teamMembers" &&
  disabled != true && ${WORSHIP_MEMBER_GROQ_FILTER}] | order(member_name asc) { _id, member_name, alias,
  lastSeen, "photoUrl": coalesce(profilePhoto.asset->url, googlePhotoUrl) }` with `{ all: role ==
  "super-admin" }` (`WORSHIP_MEMBER_GROQ_FILTER` = `($all || <worship audience>)`), and ALL `loginEvent`s
  `{ _id, "memberId": member._ref, email, provider, timestamp } | order(timestamp desc)`; per member:
  `lastLogin` = newest event, `lastActive` = max(lastSeen, lastLogin) by string sort, `loginCount`,
  `providers` (unique), `events` = latest 20 (each still carrying `memberId` and `email`); rows sorted by
  `lastActive` desc, never-active last. Its reads throw to a 500 with no body shape guarantees.
- E2. `ActivityPanel.tsx` uses `_id`, `member_name`, `alias`, `photoUrl`, `lastSeen`, `lastLogin`,
  `lastActive`, `loginCount`, `events[]{_id, timestamp, provider}`; never `email`, `memberId` or
  `providers`. `PROVIDER_LABEL` = google «Google», credentials «Email», azure «Microsoft»; anything else is
  shown raw (prod has `google-native`, the retired Capacitor wrap, which shows as «google-native»).
- E3. Prod 2026-12-10: 44 members with access, 33 with a `lastSeen`; 435 `loginEvent`s, providers
  `credentials`, `google`, `google-native`; the most for one person 85.
- E4. `appAuthGrant` (`app/appAuth/grantDocument.ts`): `{ sub (member id), clientId, platform ("ios" |
  "android"), origin, createdAt, lastRefreshAt, currentRefreshJti, revoked }`, dotted private id, read only
  through `grantStore.ts` (its header: the only reader and writer of grants) with the WRITE token
(`missingToken()` checks `SANITY_WRITE_TOKEN` → `{ ok: false }`, never a throw; `readAppGrantsForPush` is the
pattern: one GROQ read on `writeClient`, non-array → `{ ok: false }`, rows through `parseAppGrantDocument`). The access token lives
  60 min (`APP_ACCESS_TOKEN_TTL_SECONDS`), so `lastRefreshAt` moves at most about once an hour while the
  app is in use, and `createdAt` is the app sign-in. «Apps conectadas» (`connectedApps.ts`) already shows
  `createdAt` / `lastRefreshAt` as «Conectada» / «Último uso» on THIS origin.
- E5. A `lastSeen` patch bumps the member's `_rev`; `memberCommit.ts` (lines ~430, ~728) and
  `publishReadyTransaction.ts` already carry retries for the 409 such a ping causes.
- E5b. Each app sign-in mints a NEW grant and «Volver a entrar» revokes the old one
  (`SessionAuthority.swift`); `canonicalOrigin()` (`app/mcp/oauth/origin.ts`) can be null.
- E6. `freshAdminAccess(sanityId)` (`app/appAuth/freshAdmin.ts`): a fresh read; admin or super-admin,
  else 403; the N-SV1 doors use it after `requireAppSession({ needs: "manager" })`.

## Decisions

- **D1. Where.** A seventh Admin entry, «Actividad», after «Datos de servicios», for admins (the entry
  list is already admin-only). Subtitle «Quién ha entrado y cuándo». It opens a screen; nothing is read
  until it opens (no badge, no polling).

- **D2. One shared read, two doors.** `app/utils/memberActivityRead.ts`
  `readMemberActivity({ all, deps })` does the three reads (members as E1 and all `loginEvent`s on
  `serverClient`, the grants through grantStore) and builds the rows. The grants have ONE reader, a new
  `readAppGrantsForActivity(origin)` in `grantStore.ts` beside `readAppGrantsForPush`: `missingToken()` first,
  then `*[_type == $type && origin == $origin]{ APP_GRANT_READ_FIELDS }` on `writeClient`, a throw or a
  non-array → `{ ok: false }`, each row through `parseAppGrantDocument` (a row it refuses is left out, as
  for push: an unreadable grant is no app use). `readMemberActivity` throws `ActivityUnavailable` when
  `SANITY_API_READ_TOKEN` is missing, when `canonicalOrigin()` is null, when the grant read answers
  `{ ok: false }` (a missing `SANITY_WRITE_TOKEN` included), when a member or event read throws, or when
  either answer is not an array. So no missing token can paint app use or sign-ins as «nothing». The web
  route keeps its guard and its 500 `activity_unavailable` (now also for a failed read) and returns the
  same row shape minus what the panel never reads (D4). The app door is
  `GET /api/app/v1/admin/activity`: `requireAppSession(request, { needs: "manager" })` as its first
  statement (not wrapped: it can deliver nothing), then `freshAdminAccess`; `all` = the FRESH role is
  super-admin; any throw → `appUnavailableResponse()` (503).

- **D3. App use counts as activity, read from the grants (no new writer).** Per member:
  `lastAppUse` = the newest of `lastRefreshAt ?? createdAt` over that member's grants on the deployment's
  canonical origin (revoked ones included: a revoked grant's last use still happened); `lastActive` =
  the newest of `lastSeen`, `lastLogin`, `lastAppUse` (compared as instants, not strings). A grant is NOT an
  access in the history and does not change `loginCount`: its sign-in already wrote a `loginEvent` (E3,
  the gap section), so counting `createdAt` would show every app sign-in twice. Why not the alternatives:
  - a ping door that stamps `lastSeen` from the app: a second `teamMembers` writer that bumps `_rev` on
    every app open and walks into the 409s E5 already works around, plus a Sanity write per open, for an
    answer the grants already hold to the hour;
  - a `loginEvent` per app use: `loginEvent` has one writer by design (`auth.ts`; `studioProtection.ts`
    calls a second source a falsified audit record), and it is the SIGN-IN history, not a use log.
  The other origin's grants (dev) are left out: they are rehearsals of the same people, and «Apps
  conectadas» shows this origin only.

- **D4. What crosses.** Web: `{ _id, member_name, alias, photoUrl, lastSeen, lastLogin, lastAppUse,
  lastActive, loginCount, events: [{ _id, timestamp, provider }] }` (`email`, `memberId` and `providers`
  dropped: E2; `app/api/__tests__/adminMemberVisibility.test.ts`'s `providers` assertion moves to
  `events[].provider`).
  Phone: `{ people: [{ key, name, fullName, photoUrl, lastSeen, lastLogin, lastAppUse, lastActive,
  loginCount, events: [{ key, at, via }] }], total }`: `key` = first 16 hex of SHA-256 of the member id
  (events: of the event id); `name` = alias trimmed else `member_name`; `fullName` = `member_name` only
  when an alias is shown, else null; timestamps ISO-8601 as stored; `via` = the stored provider (`google`,
  `credentials`, `azure`, `google-native`, or anything else, raw). No member id, email, grant id or event id
  crosses to the phone (the keys are unsalted digests: stable and linkable, not secret, as N-SV1's). Rows sorted as E1 (newest `lastActive` first, never-active last, then by name).

- **D5. The phone's words and states** (the web's, one `ActivityCopy` enum).
  - Status from `lastActive` by CALENDAR days in the device's time zone (the web's «Hoy/Ayer» rule, a
    viewer's clock, not CDMX: these are instants, not service dates): ≤ 7 «Activo» (positive), ≤ 30
    «Reciente» (accent), else «Inactivo» (negative), none «Sin actividad» (dim). The counts and filters use
    the same rule. The web moves to the same rule (D5b), so both read the same.
  - Lede: «N activos esta semana · N este mes · N sin entrar» and «De N personas con acceso. Activo = entró
    en los últimos 7 días; reciente, en los últimos 30.»; filter Todos · N / Activos · N / Inactivos · N
    («Inactivos» = everyone not seen in 30 days, never-seen included, as the web).
  - Row: photo (initials when none), name, «Hoy 9:14» / «Ayer» / «Hace N días» / «12 nov 2026» or «Nunca
    ha entrado», «· N accesos», the status dot and word. A row with any detail opens a sheet: «Última
    visita en la web», «Último inicio de sesión», «Último uso de la app» (each a date and time, or «—»),
    then «Historial de accesos · N» (4 shown, «Ver los N» / «Ver los últimos 20»), each access a time and
    how («Google», «Email», «Microsoft», «Google (app anterior)» for `google-native`, the retired Capacitor
    wrap, else the raw word).
  - Pull to refresh; a failed read is its own state («No se pudo cargar la actividad.» and «Intentar de
    nuevo»), never an empty list or «Sin actividad» for everyone; a later failed refresh keeps the list
    and says so (the app's banner). 403 → «La actividad es para los admins.»

- **D5b. The web panel** (`ActivityPanel.tsx`, the same release). The interface gains `lastAppUse` and
  drops `providers`; the open row shows three fields, «Última visita en la web», «Último inicio de
  sesión», «Último uso de la app» (the grid goes to three columns from `sm`, stacked below); `hasDetail`
  is `loginCount > 0 || lastSeen || lastAppUse`; `PROVIDER_LABEL` gains `google-native` → «Google (app
  anterior)»; `statusOf` and the counts use calendar days (`calendarDaysAgo`), not `daysSince`'s elapsed
  days, so the web and the phone give the same word to the same person. Test: a member with only
  `lastAppUse` reads «Activo» with «Último uso de la app» filled and «—» in the other two.

- **D6. Tests.** Server: the door's auth order (guard first; content-editor 403 via `freshAdminAccess`;
  `all` from the fresh role); `readMemberActivity` throws on a missing read token, a null canonical origin, a
  grant read `{ ok: false }` (missing write token, throw, non-array), a throwing or non-array member or
  event read; `readAppGrantsForActivity` (missing token, origin filter, a refused row left out); D3's
  `lastAppUse` / `lastActive` (string-unsafe instants, revoked grant counted, grant without `lastRefreshAt`
  uses `createdAt`); a grant adds nothing to `events` or `loginCount`; D5b's panel test;
  D4: no member id, email, grant id or event id anywhere in the app answer's JSON; the web route's shape
  (E2's fields present, `email` absent). Golden `native/contract/activity-bodies.json`
  (`UPDATE_ACTIVITY_CONTRACT=1`). Guards: `routeMatcher.test.ts` gains the path; the read joins whatever
  audit lists the private-read token users (checked during the build). iPhone: decode the golden; D5's
  status by calendar day (23:00 yesterday is «Ayer», not «Hoy»), counts and filters, the history preview.

- **D7. Docs.** ADR-0091 addendum (the door; app use from grants and why not a ping or a second
  `loginEvent` writer; device-local «Hoy/Ayer» on purpose); `docs/API_REFERENCE.md` (the door, the web
  route's new and dropped fields); `docs/DATA_MODEL.md` (the Actividad read now also reads grants);
  `docs/SECRETS.md` (`SANITY_WRITE_TOKEN` is now needed by «Actividad» too, for the grant read: without it
  the tab fails closed); `docs/MOBILE.md`; `docs/UTILITIES_AND_COMPONENTS.md` (`readMemberActivity`,
  `readAppGrantsForActivity`, the `ActivityPanel` row). CLAUDE.md unchanged unless
  the build finds a rule it must name.

## What is NOT protected, on purpose

- App use is known to the hour (the access token's life), not to the minute; status works in days.
- A person who uses only the dev deployment's app reads as not using the app (D3).

## Acceptance (Frank, after TestFlight)

1. Admin › «Actividad» on the iPhone shows the same people, counts and words as the web's tab (both now
   by calendar days).
2. His own row says «Activo», with «Último uso de la app» within the last hour of use, and his sign-in
   history unchanged (no extra rows for the app).
3. On the web, his open row also shows «Último uso de la app».

## Amendments after approval (NOT covered by the approval)

From the two approving rounds' non-blocking notes:

- **A1.** «Compared as instants»: every timestamp goes through `Date.parse`; an unparseable one is ignored
  (as if absent), and a grant whose `lastRefreshAt` and `createdAt` are both absent or unparseable adds
  nothing (as `appGrantLive` does). The sort uses the same parsed values, never a NaN. Tested.
- **A2.** `readMemberActivity` reduces each grant to `{ sub, at }` at once; no grant field other than those
  two reaches the row builder, and D6's «no grant id anywhere» assertion covers the WEB body too.
- **A3.** The read-token check stays the first thing `readMemberActivity` does, before ANY read (the grant
  read included), so `adminMemberVisibility.test.ts`'s fail-closed cases also assert the grant reader was not
  called; that test mocks the grant reader and the origin.
- **A4.** The door answers with `jsonNoStore` and exports `dynamic = "force-dynamic"` (the N-SV1 pattern).
- **A5.** D4's `total` is dropped: the phone counts `people` itself.
- **A6.** D6's «joins whatever audit lists…» line is dropped: no such guard exists by that name.
- **A7.** Dev cannot show a real «Último uso de la app» (both grants are on the production origin); the PR
  says so, and the first real check is acceptance 2. The web's status boundary moves from elapsed to
  calendar days (an access 7.9 days old can read «Reciente» where it read «Activo»), and acceptance 1 holds
  when the phone and the browser share a time zone; both go in the PR and the ADR addendum.
- **A8.** Rollback: a revert (nothing is written). Version skew is benign both ways: an old panel never read
  `providers`, and the new one shows «—» for an absent `lastAppUse`.
- **A9.** The route's header comment and `docs/SECRETS.md` say the tab now also fails closed without
  `SANITY_WRITE_TOKEN` or with a null canonical origin (a local run included). The grant read is unbounded
  (one document per app sign-in, revoked kept), like the existing all-`loginEvent` read; fine at this scale.
