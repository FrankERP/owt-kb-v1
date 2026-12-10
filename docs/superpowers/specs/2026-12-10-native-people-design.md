# Native «Personas»: the super-admin's people list on the iPhone (N-PE1)

Status: APPROVED (rounds 3 + 4 on `55a4c327`; amendments A1–A16 below are NOT covered). Review log:
`2026-12-10-native-people-design-review-log.md`. Author: the native-app thread, 2026-12-10.
Plan: native app plan (ADR-0091). Follows N-A1 (Actividad). Parity rule (Frank 2026-12-05): each native
slice has the web's full functionality and an equal-or-better design.

## Requirement

Frank, 2026-12-10 01:15Z: «Pero faltan cosas en el perfil, no? Y en admin también? Aún faltan muchas
cosas que hay en la web». The order he accepted at 01:18Z («Ese orden está bien»): 1 Perfil, 2 Canciones,
3 Servicios, 4 Actividad (all in production), **5 Personas**; then Jóvenes, Kids, Android.

What the web gives, re-checked on `57020f84` (`/super-admin` › «Personas», `MembersPanel.tsx`, mounted
only by `SuperAdminPanel` with `role="super-admin"`):

| Web | What it does |
|---|---|
| List | every member (disabled too) the super-admin reads (`adminMembersQuery(true)`); ministry scope Alabanza (default) / Todos / Oasis Kids / Jóvenes; search (Fuse over alias, name, email); «Filtros» sheet: Tipo, Rol, Orden A→Z / Z→A; letter sections while not searching; row: photo (tap = change photo), alias or name (full name beside from `sm`), «Voz · Líder Dom · Bass» (Tipos + instruments; email from `md`), «Sin acceso» or the role word, a password dot («Con contraseña» / «Solo SSO» legend) |
| «Agregar miembro» | name, alias, email, «Rol en Alabanza», Tipo, Instrumentos, «Canta y toca a la vez», ministries (≥ 1), «Administra» ministries, Jóvenes level (Miembro / Líder / Admin), groups, «Lidera» groups → `POST /api/admin/members` → `createMember` |
| «Editar» | the same form plus the five email switches; sends only touched fields for prefs, ministries, instruments, «Canta y toca» → `PATCH /api/admin/members/[id]` → `patchMember` (D6 rule rename, D12 name taken, D5 email taken, a worship role needs worship) |
| «Contraseña» | set a password (≥ 8, repeated) → `POST /api/admin/set-password` (route writes `passwordHash` itself) |
| «Ver como este miembro» | NextAuth impersonation (web session only) |
| «Cerrar sesiones de la app» | `POST /api/admin/members/[id]/app-sessions/revoke` → `revokeAllAppGrants` (this origin) |
| «Deshabilitar / Habilitar acceso» | confirm first when disabling → `PATCH …/[id]/disable` → `setMemberDisabled` (never yourself, never the last enabled super-admin) |
| «Eliminar» | confirm → `DELETE /api/admin/members/[id]` (the route deletes itself, then a targeted rules-pool cleanup; 409 «tiene referencias» offers «Deshabilitar acceso» instead; a failed cleanup is retried by repeating the delete) |
| Photo | `POST /api/admin/members/[id]/photo` (the route uploads and patches itself) |

The iPhone has none of it.

## Risk tier

**Critical.** Production writers of people (identity: login email, password hash, role, access), an
ACL boundary (super-admin only), a destructive write (delete), and three writer moves (password, photo,
delete) out of web routes into `*Commit.ts` modules. Adversarial plan review: two sequential fresh
approvals on unchanged bytes, review log beside this file.

## Non-scope

- «Ver como este miembro» (impersonation). It switches a NextAuth WEB session; the app's bearer tokens
  have no impersonation, and ADR-0091 forbids any reduced-power or substituted session on a deployed
  origin. The phone says so on the person's sheet: «“Ver como este miembro” está en la web».
- Worship admins (non-super): the web shows them no «Personas»; the phone neither.
- Android. Any change to what the web does: the web routes keep their bodies and answers byte for byte;
  the three writer moves are verbatim except ONE deliberate addition, D9's revalidation after an admin
  photo change (cache only, no answer changes).

## Evidence (verified 2026-12-10 on `57020f84`)

- E1. `GET /api/admin/members`: `requireActiveManager`, content-editor 403; `adminMembersQuery(role ==
  "super-admin")` projects `_id, member_name, alias, email, role, memberType, instruments, singsAndPlays,
  notifPrefs, ministries, managesMinistries, disabled, ministryRoles (only $all), unavailableDates,
  unavailabilityNotes, hasPassword, photoUrl`.
- E2. `POST/PATCH/DELETE /api/admin/members[/id]`, `…/disable`, `…/photo`, `/api/admin/set-password`: each
  `requireActiveManager` then `session.user.role !== "super-admin"` → 403 (the JWT's role). The revoke route
  alone reads LIVE access (`fetchMemberAccessFresh`) and refuses while impersonating.
- E3. `memberCommit.ts`: `createMember(raw)`, `patchMember(id, raw, actorId)`, `setMemberDisabled(id,
  disabled, { operatorIds })`; `patchMember` pins the person read it judged with (`ifRevisionId`, 409
  «Alguien más cambió…») and moves renamed rules in the same transaction. Nobody is notified by a people
  write.
- E4. `teamMembers._rev` changes on every `lastSeen` ping (`POST /api/activity/ping`, ≤ 1 per 30 min per
  open tab) and every sign-in. A client-held revision would make stale refusals routine (D6 says why the
  phone sends none).
- E5. `recentSignInCoverage.test.ts`: any `app/api/app/v1` route (or `app*Door.ts` it imports) that imports
  `memberCommit` or `memberPasswordCommit` must call `requireRecentSignIn`. It names this slice.
- E6. `memberToken(key, root, id)` / `memberTokens` (`app/mcp/monthProposals/memberTokens.ts`): HMAC tokens,
  reversed only over a given id set (A-M5's «app-availability» precedent).
- E7. N-PF1 already ships on the iPhone: the photo picker and square JPEG (`ProfileStore.uploadPhoto`), the
  five email switches' words, the «Por seguridad, vuelve a entrar…» step-up flow (`reauth_required`).
- E8. `setOwnPhoto` / `hasImageMagicBytes` (`memberPhotoCommit.ts`) and `setOwnPassword`
  (`memberPasswordCommit.ts`, bcrypt 12) exist for the member's OWN photo and password. The admin photo
  route is NOT a duplicate of `setOwnPhoto`: it pins the type (404), answers in ENGLISH («File exceeds 5 MB
  limit», «Only JPEG, PNG, WebP, and GIF are allowed», «File content does not match an image format») and
  revalidates nothing; `setOwnPhoto` has no type pin, answers in Spanish and revalidates service views and
  `/me`. The admin password route hashes inline (bcrypt 12, type pin).
- E9. Sign-in resolves a person by email alone, first match (`auth.ts`), so whoever can CREATE a person
  with an email and a role can sign in as that role.
- E10. `requireAppSession` has a literal `"super-admin"` level (`app/appAuth/levels.ts`).
- E11. `patchMember`'s answer spreads the stored document (`...written.doc`: `_id`, `passwordHash`,
  everything); the web reads `emailPrefs` from flat `notifEmail*` fields (`NOTIFY_PREF_FIELD`).

## Decisions

- **D1. Who.** A FRESH super-admin only, on every door: `requireAppSession(request, { needs: "super-admin" })`
  first (literal, E10), then `freshAdminAccess`, then `fresh.access.role === "super-admin"` else 403
  `{error: "forbidden"}`. Stricter than the web's JWT role, as the revoke route already is. The Admin entry
  shows only when the app's own access says super-admin; the door decides.

- **D2. Who is addressed.** No member id crosses (ADR-0091's rule for the app). Each person is
  `memberToken(key, "app-people", id)`; a write's token is reversed over a FRESH read of every
  `teamMembers` id (drafts excluded). An unknown token → 404 «Esta persona ya no existe.» (nothing written).
  The key is the existing member-token secret (`memberTokenKey`, `MCP_OAUTH_SECRET`); no new secret. A
  missing key answers 503 `temporarily_unavailable` before any read (A-M5's precedent), tested.

- **D3. The read.** `GET /api/app/v1/admin/people` → `{ people: [...], options: {...} }`, `jsonNoStore`,
  `force-dynamic`. Per person: `token, name (member_name), alias, email, role, types (memberType), instruments,
  singsAndPlays, hasPassword, photoUrl (appAvatarUrl), disabled, ministries (normalized), managesMinistries,
  ministryRoles (normalized: ministry, level, groups, leaderOf), emailPrefs (resolved booleans, the five
  fields), self (true for the caller)`, built by a door projection that names each field (never a spread of
  the stored document). No `unavailableDates`, notes, `passwordHash`, or ids. The read is
  `adminMembersQuery(all)` with `all` bound from the FRESH role (`memberReadScope.test.ts`), never a literal. Emails DO cross: the
  super-admin needs them to edit and the web shows them; this door is the only app door that carries other
  people's emails, and it is super-admin-only and no-store. `options`: the Tipos (id + word), the
  instrument seats (`DEFAULT_INSTRUMENT_SEATS` with their words), the assignable ministries (id + name),
  the leveled ministries with their groups, the roles (value + `ROLE_LABEL`), the email switches (field +
  label + hint + adminOnly) — so the phone hard-codes no list. Drafts are left out.

- **D4. Create.** Step-up first (D7: always). `POST /api/app/v1/admin/people` with the web form's body (`member_name, alias, email,
  role, memberType, instruments?, singsAndPlays?, ministries, managesMinistries, ministryRoles`) →
  `createMember(body)`. Answer `{ person }` (D3's shape, re-read) or the writer's refusal word. An unknown
  outcome (timeout, offline after send) is NOT repeated: the phone re-reads the list; the email rule (D5 of
  the people writer: a taken email is refused) makes a blind repeat answer «ese correo ya lo tiene…»,
  so the sheet says «No sabemos si se guardó. Revisa la lista.» and refreshes. `createMember` has no
  idempotency of its own and two racing creates with one email can both pass the email check (web parity);
  the re-read is the defence, said plainly.

- **D5. Edit.** `PATCH /api/app/v1/admin/people/[token]` with ONLY the fields the super-admin changed on the
  phone (the web's touched-field discipline, extended to every field), in the WRITER's keys, pinned:
  `member_name, alias, email, role, memberType, instruments, singsAndPlays, ministries + ministryRoles
  (together), managesMinistries, emailPrefs {the five NOTIFY_PREF_FIELD names}`. The door refuses any other
  key (400 `bad_request`, nothing written), translates `emailPrefs` by an allowlist of the five fields into
  the flat keys the writer reads (never a spread of a client object: `{emailPrefs: {role: …}}` must not
  reach `role`), then applies D7 to the translated body, then calls `patchMember(id, body, actorId)`. D4's
  create body uses the same keys. The phone computes the diff against the person as it read them;
  an empty diff sends nothing. The door translates `emailPrefs` (by field) into the flat
  `NOTIFY_PREF_FIELD` keys the writer reads (E11) and nothing else. The answer is the person re-read and
  PROJECTED (D3's shape, never `patchMember`'s spread of the stored document: E11) plus `ruleLines` /
  `ruleNotes`, shown after the save («También se renombró en N reglas»).

- **D6. No client revision, on purpose.** E4: the member's `_rev` moves on every web visit, so a held
  revision would refuse most edits. Sending only changed fields means a concurrent change to ANOTHER field
  survives; the same field is last-writer-wins, exactly as the web. `patchMember`'s own pin still guards the
  judge-then-write window.

- **D7. Step-up (E5, E9).** `requireRecentSignIn` (a sign-in in the last 10 minutes) runs BEFORE any write,
  any judging and any read of the target, on EVERY door that reaches an identity or access writer:
  - CREATE (D4) — a new person carries an email and a role, and sign-in is by email (E9);
  - PASSWORD (D8);
  - ACCESS on and off (D10) — enabling restores sign-in to an account that may hold a role;
  - DELETE (D12) — the one action with no undo;
  - a PATCH whose final body (after D5's translation) CARRIES any access field: `email`, `role`,
    `ministries`, `ministryRoles`, `managesMinistries`. «Changes» is judged by the key's PRESENCE in the body
    handed to `patchMember`, on the server, before anything is read: the phone sends only changed fields
    (D5), so a present key is a change. Ministries are access: a Jóvenes group is a security boundary
    (ADR-0081) and «Administra» is management.
  Otherwise 403 `reauth_required` and nothing is written. The phone shows N-PF1's «Por seguridad, vuelve a
  entrar para hacer este cambio.» with «Volver a entrar» (the ephemeral browser session, so a live web cookie
  cannot satisfy it), and the form keeps what was typed. Not stepped up: a PATCH of name, alias, Tipo,
  instruments, «Canta y toca» or email switches only; the photo (D9); closing app sessions (D11).
  - **Module layout, so the guard keeps meaning what it says.** Each door is its OWN `route.ts` that imports
    its writer (`memberCommit` / `memberPasswordCommit` / `memberPhotoCommit` / `grantStore`) DIRECTLY and
    calls `requireRecentSignIn` in that file where D7 asks for it. The shared helper
    `app/utils/appPeopleDoor.ts` (tokens, projection, body translation, refusal words) imports NO writer.
    So `recentSignInCoverage.test.ts`'s rule («a route reaching `memberCommit` or `memberPasswordCommit`
    calls the helper») holds for real on create, PATCH, access, delete and password; its third case's pinned
    list of reaching routes gains these five. The PATCH's call is conditional (the guard proves the call is
    there; D15's tests prove the condition); ADR-0091's N-PF1 addendum sentence is amended to say so.

- **Wrapping.** Every new door that imports a `*Commit` is exported as
  `withVerificationRunContext(<local function>)` with the guard its first statement (CLAUDE.md, the W1
  addendum); the two web routes that now import a `*Commit` for the first time (`/api/admin/set-password`,
  the admin photo route) are wrapped the same way (`srVerificationRunContext.test.ts` scans by import) — a
  wrapper only, their bodies and answers unchanged.

- **D8. Password.** `POST /api/app/v1/admin/people/[token]/password` `{ password }` (≥ 8; the phone asks
  for it twice, as the web) → a new `setMemberPasswordAsAdmin(id, password)` in `memberPasswordCommit.ts`:
  the web route's body MOVED verbatim (type pin to `teamMembers` → 404; bcrypt 12; `set passwordHash`), and
  `/api/admin/set-password` calls it too. No attempt counter (that guards guessing your own current
  password; an admin set has no compare). The password is never logged, echoed or stored on the phone.

- **D9. Photo.** `POST /api/app/v1/admin/people/[token]/photo` (multipart `photo`, the square JPEG N-PF1
  makes) → a new `setMemberPhoto(id, file)` in `memberPhotoCommit.ts` holding the ADMIN route's body AFTER
  its type pin (5 MB, MIME + magic bytes, upload, patch). The pin stays a separate FIRST call in both routes
  (`storedRevisionOfType(id, "teamMembers")` → 404 before the body is read), so
  `typePinnedWriters.test.ts`'s «404 with `formData` never called» stays green UNCHANGED; sharing only `hasImageMagicBytes` and the size constant
  with `setOwnPhoto`, which is NOT touched (E8). It answers refusal CODES (`no_file`,
  `too_large`, `bad_type`, `bad_content`): the web admin route maps them to its current English strings and
  statuses byte for byte; the phone door maps them to `setOwnPhoto`'s Spanish words (one shared constant).
  It ALSO revalidates service views and `/me` after the patch (the CLAUDE.md «Cache» invariant): today the
  web admin route revalidates nothing, so an avatar changed there stays stale on ISR pages; this is the one
  deliberate change to a web route's behaviour (cache only, no answer changes), said in the PR. On the
  phone the photo is changed from the person's sheet («Cambiar foto»), not by tapping the row (a row tap
  opens the person).

- **D10. Access.** Step-up first (D7). `PATCH …/[token]/access` `{ disabled: boolean }` →
  `setMemberDisabled(id, disabled, { operatorIds: new Set([actorId]) })`; the answer is the person re-read and
  projected (D3's shape; the writer answers the stored document, E11). Disabling asks first, in the web's words («¿Deshabilitar el acceso de N?» / «No podrá
  iniciar sesión. No cambia su Tipo, sus asignaciones ni su historial.»); enabling is one tap. The writer's refusals (yourself,
  the last super-admin, a conflict) are shown as they are worded.

- **D11. App sessions.** `POST …/[token]/app-sessions/revoke` → `revokeAllAppGrants(id, origin,
  APP_REVOKE_REASON.admin)` (null origin or a failure → 503 «No se pudo cerrar; intenta de nuevo.»). The
  answer `{ revoked: n }` reads «Se cerraron N sesiones» / «No tenía sesiones abiertas». Revoking the
  caller's OWN sessions is refused on the phone door (409 «Esa es tu propia sesión; ciérrala desde
  Perfil.»), because it would sign out the device making the request mid-answer.

- **D12. Delete.** Step-up first (D7). `DELETE …/[token]` → a new `deleteMember(id)` in `memberCommit.ts`: the web route's body
  after authorization MOVED verbatim (W9 type check, `writeClient.delete`, 409 `has_references` with
  `offerRetire`, then the targeted pool cleanup under the rules `_rev`, `POOL_CLEANUP_FAILED` with
  `deleted: true`); the web route calls it. Confirm first, in the web's words («¿Eliminar a N? Esta acción no
  se puede deshacer.»). Deleting yourself is refused by the door (409 «No puedes eliminarte a ti mismo.»).
  - `has_references` → the writer's message (`MEMBER_HAS_REFERENCES_MESSAGE`, which suggests removing the
    Tipo) and, beside it, «Deshabilitar acceso» (D10) — the web's `offerRetire`.
  - `deleted: true` + cleanup failed → the writer's message and «Reintentar», which repeats the SAME
    DELETE, as the web does: for THIS door only, the token is reversed over the fresh roster UNION the member
    ids still stored in the rules' pools (`sundayLeads`, `saturdayLeads`, `support`), so a person already
    deleted whose id is still in a pool resolves, and `deleteMember` (stored type null) runs only the
    cleanup. A person deleted and cleaned resolves to nobody → 404, which the phone reads as done and then
    re-reads the list (someone else may have deleted them).
  - The move carries the DELETE's pool read and its targeted pool patch into `memberCommit.ts`, so the
    allowlists that pin them to the route file are updated in the same change, by name:
    `solverConfigReadCoverage.test.ts` (the pool read), `serviceCommitCallers.test.ts` (the callers of
    `memberCommit`, `memberPasswordCommit`, `memberPhotoCommit`), and CLAUDE.md's «only targeted writers»
    sentence (the member DELETE's pool patch, now `deleteMember`).

- **D13. The phone's screens.** Admin › «Personas» (the eighth entry, after «Actividad»; super-admin
  only). The screen: the ministry scope as `BrandSegments` (Alabanza first, Todos, Oasis Kids, Jóvenes, with
  counts); a search field (accent- and case-insensitive contains over alias, name, email — not fuzzy: the
  phone has no Fuse and a contains search is predictable); «Filtros» (Tipo, Rol, Orden) as a sheet with a
  count badge; letter sections while not searching; «+» in the bar opens «Agregar». Row: photo, alias or
  name, the facts line, «Sin acceso» / role word, the password dot with a legend at the end. A row opens the
  PERSON sheet: photo (+ «Cambiar foto»), name, alias, email, role, facts, ministries, then the actions
  «Editar», «Contraseña», «Cerrar sesiones de la app», «Deshabilitar/Habilitar acceso», «Eliminar» (red, last),
  and the impersonation note. «Editar» / «Agregar» is one form sheet with the web's fields in the web's
  order, ministry rows that open Jóvenes level and groups when ticked, and the email switches on «Editar».
  Client-side checks before sending: name ≥ 2, an email shape, ≥ 1 ministry, a Jóvenes leader leads ≥ 1
  group (the web's words). The server judges everything again.

- **D14. Failures.** A failed read is its own state («No se pudo cargar la lista.» + «Intentar de nuevo»); a
  later failed refresh keeps the list (banner). A write's refusal is shown in its sheet, worded by the writer;
  a write whose outcome is unknown is never auto-repeated (D4) and the list is re-read. 403 `forbidden` →
  «Personas es para el super admin.»

- **D15. Tests.** Server: each door's auth order (guard first, fresh super-admin, admin → 403); D2 (unknown
  token 404, a token never resolves outside the fresh roster, a missing token key 503, no id and no
  `passwordHash` in any answer); D3's shape (no unavailability, drafts out, emails present, `all` from the
  fresh role); D5 forwards only the sent fields and translates `emailPrefs`; D7 (create, password, and a
  PATCH carrying each access field without a recent sign-in → 403 and NO write and no read of the target;
  a name change without it → written; access and delete without it → 403; `{emailPrefs: {role: "x"}}` →
  400 or the prefs only, never a role write; an unknown key → 400; `recentSignInCoverage.test.ts`'s list
  updated); D9 (the web admin
  route's answers unchanged for each refusal; `setOwnPhoto` untouched; revalidation called); D8/D9/D12 moved verbatim
  (the web routes' existing tests stay green unchanged); D11 and D12 self refusals; D12's retry reaches only the cleanup for an id left in a pool, and 404 once clean. Golden
  `native/contract/people-bodies.json` (`UPDATE_PEOPLE_CONTRACT=1`). iPhone: decode the golden; the diff
  builder (an untouched form sends nothing; ministries and roles travel together); search folding; filters
  and letters; the client checks; the unknown-outcome path.

- **D16. Docs.** CLAUDE.md: the people writer list (the three moved writers and the app doors), the
  «only targeted writers» sentence (D12). ADR-0091 addendum (the doors, tokens, step-up fields, why no client revision, why no
  impersonation, and the deliberate differences from the web: the phone refuses closing your own app
  sessions (D11) and deleting yourself (D12), and the admin photo now revalidates (D9)); API_REFERENCE (six doors); CLAUDE.md's writer list gains the three moved writers and the
  app doors (people's, password's, photo's); MOBILE; UTILITIES.

## What is NOT protected, said plainly

- Same-field concurrent edits: last writer wins (web parity).
- A stolen, unlocked phone of the super-admin, without signing in again, can rename people, change Tipos,
  instruments and email switches, change a photo and close people's app sessions. Everything that grants,
  removes or moves access (create, email, role, ministries, management, password, access on/off, delete)
  needs a sign-in in the last 10 minutes. Listed in the ADR addendum.

## Rollout and rollback

One PR. Rollback = revert (no data migration; the moved writers are verbatim apart from D9's added
revalidation).

## Acceptance (Frank, after TestFlight)

1. Admin › «Personas» shows the same people, counts and filters as `/super-admin`.
2. Edit a test person's alias and a Tipo; the web shows it.
3. Change that person's email: the phone asks to sign in again (if the last sign-in is older than 10 min).
4. Add «Prueba N-PE1», set a password, disable and enable access, close app sessions, then delete it.

## Amendments after approval (NOT covered by the approval of `55a4c327…`)

From the two approving rounds' non-blocking notes:

- **A1. Route files.** Next puts one path's methods in one `route.ts`: GET + POST share `people/route.ts`,
  PATCH + DELETE share `people/[token]/route.ts`. So D7's «one route per door» reads «one route FILE per
  path»: four files reach an identity writer (`people`, `people/[token]`, `[token]/access`,
  `[token]/password`), and the coverage test's pinned list gains those four. In `[token]/route.ts` the
  static guard is satisfied by PATCH's call, so DELETE's unconditional step-up is proven by D15's
  per-method behavioural test (kept per method). Every handler in a file importing a `*Commit` is wrapped
  (GET included).
- **A2. Password shape.** The phone door refuses a non-string or < 8 password with 400 `bad_request` before
  the step-up's write path reaches the writer (nothing hashed, nothing written); tested.
- **A3. Email switch rows.** `EMAIL_PREF_ROWS` (field, label, hint, adminOnly) moves from the `"use client"`
  `EmailPrefToggles.tsx` to a plain module (`app/utils/emailPrefRows.ts`) that the component imports and
  re-exports; no behaviour change on the web. D3's `options` reads it there.
- **A4. Photo words.** `setOwnPhoto` stays untouched; the phone door's Spanish refusal words are written in
  `appPeopleDoor.ts`, the same sentences as `setOwnPhoto`'s, duplicated on purpose (said beside them).
- **A5. Last super-admin.** The door refuses a PATCH that changes the CALLER's own `role` away from
  super-admin (409 «No puedes quitarte el super admin a ti mismo.»), beside D11's and D12's self refusals;
  the web keeps its parity (listed in the ADR as a deliberate difference).
- **A6.** D3's `memberReadScope.test.ts` citation is withdrawn: `all` from the fresh role is proven by D15's
  own test.
- **A7. Docs.** Every CLAUDE.md rule touched is mirrored in `docs/agents/project-rules.md`; D16 lists the
  CLAUDE.md writer list once.
- **A8. Failures.** The DELETE door answers 503 when the roster or the pools read fails (nothing written).
  The phone keeps the list (other people's emails) in memory only, never on disk; door logs carry no email
  and no id.
- **A9. Pool ids.** The read of the pools' member ids that D12's token union needs is exported from
  `memberCommit.ts` (`deletedMemberPoolIds()`), next to the moved cleanup, so
  `solverConfigReadCoverage.test.ts` pins one file.
- **A10. Options.** D3's `options` also carries the manageable ministries («Administra») and the level words
  (Miembro / Líder / Admin), so the phone hard-codes no list.
- **A11. Writer English.** The door maps the moved writers' leftover English («Not found», «name and email
  required», «Invalid role», the password route's 400) to Spanish words; the writers' Spanish refusals pass
  through as worded.
- **A12. Enable 500.** `setMemberDisabled(id, false)` can throw on a concurrent `lastSeen` write (no catch,
  web parity); the phone treats a 5xx there as D14's unknown outcome and re-reads.
- **A13. Diff base.** The phone diffs against the PROJECTED values (a null stored role projects as
  `member`), never a picker default, so an unrelated edit never carries `role` and never asks for a step-up.
- **A14.** E11's flat pref fields are `emailAssigned`, `emailRemoved`, … (`notifyPrefs.ts`), not
  `notifEmail*`.
- **A15. NOT protected, reads.** A copied refresh token of the super-admin reads every member's email and
  `hasPassword` through D3's GET without a step-up (web parity: the web's session reads the same); in the
  ADR addendum.
- **A16. Where things are proven.** The iPhone tests run in the iOS CI (`ios.yml`); the three moved web
  writers are looked at on dev (the release order) before the PR to main.

