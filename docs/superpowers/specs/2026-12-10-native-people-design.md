# Native «Personas»: the super-admin's people list on the iPhone (N-PE1)

Status: DRAFT (round 1 pending). Author: the native-app thread, 2026-12-10.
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
- Android. Any change to what the web does (the web routes keep their bodies and answers byte for byte,
  apart from the three writer moves, which are verbatim).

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
  (`memberPasswordCommit.ts`, bcrypt 12) exist for the member's OWN photo and password; the admin routes
  duplicate the photo checks and the hash inline.

## Decisions

- **D1. Who.** A FRESH super-admin only, on every door: `requireAppSession(request, { needs: "manager" })`
  first (literal), then `freshAdminAccess`, then `fresh.access.role === "super-admin"` else 403
  `{error: "forbidden"}`. Stricter than the web's JWT role, as the revoke route already is. The Admin entry
  shows only when the app's own access says super-admin; the door decides.

- **D2. Who is addressed.** No member id crosses (ADR-0091's rule for the app). Each person is
  `memberToken(key, "app-people", id)`; a write's token is reversed over a FRESH read of every
  `teamMembers` id (drafts excluded). An unknown token → 404 «Esta persona ya no existe.» (nothing written).
  The key is the existing member-token secret; no new secret.

- **D3. The read.** `GET /api/app/v1/admin/people` → `{ people: [...], options: {...} }`, `jsonNoStore`,
  `force-dynamic`. Per person: `token, name (member_name), alias, email, role, types (memberType), instruments,
  singsAndPlays, hasPassword, photoUrl (appAvatarUrl), disabled, ministries (normalized), managesMinistries,
  ministryRoles (normalized: ministry, level, groups, leaderOf), emailPrefs (resolved booleans, the five
  fields), self (true for the caller)`. No `unavailableDates`, notes, or ids. Emails DO cross: the
  super-admin needs them to edit and the web shows them; this door is the only app door that carries other
  people's emails, and it is super-admin-only and no-store. `options`: the Tipos (id + word), the
  instrument seats (`DEFAULT_INSTRUMENT_SEATS` with their words), the assignable ministries (id + name),
  the leveled ministries with their groups, the roles (value + `ROLE_LABEL`), the email switches (field +
  label + hint + adminOnly) — so the phone hard-codes no list. Drafts are left out.

- **D4. Create.** `POST /api/app/v1/admin/people` with the web form's body (`member_name, alias, email,
  role, memberType, instruments?, singsAndPlays?, ministries, managesMinistries, ministryRoles`) →
  `createMember(body)`. Answer `{ person }` (D3's shape, re-read) or the writer's refusal word. An unknown
  outcome (timeout, offline after send) is NOT repeated: the phone re-reads the list; the email rule (D5 of
  the people writer: a taken email is refused) makes a blind repeat answer «ese correo ya lo tiene…»,
  so the sheet says «No sabemos si se guardó. Revisa la lista.» and refreshes.

- **D5. Edit.** `PATCH /api/app/v1/admin/people/[token]` with ONLY the fields the super-admin changed on the
  phone (the web's touched-field discipline, extended to every field: name, alias, email, role, types,
  instruments, singsAndPlays, emailPrefs by field, ministries + ministryRoles together, managesMinistries)
  → `patchMember(id, body, actorId)`. The phone computes the diff against the person as it read them;
  an empty diff sends nothing. The answer is the person re-read (D3's shape) plus `ruleLines` /
  `ruleNotes`, shown after the save («También se renombró en N reglas»).

- **D6. No client revision, on purpose.** E4: the member's `_rev` moves on every web visit, so a held
  revision would refuse most edits. Sending only changed fields means a concurrent change to ANOTHER field
  survives; the same field is last-writer-wins, exactly as the web. `patchMember`'s own pin still guards the
  judge-then-write window.

- **D7. Step-up (E5).** A PATCH that changes `email` or `role`, and every password set, calls
  `requireRecentSignIn` (a sign-in in the last 10 minutes) BEFORE any write; otherwise 403
  `reauth_required` and nothing is written. The phone shows N-PF1's «Por seguridad, vuelve a entrar para
  hacer este cambio.» with «Volver a entrar», and the form keeps what was typed. Why only these: they are
  the takeover and privilege fields (log in as someone, or make someone an admin). Name, Tipo, ministries,
  prefs and access do not need it; the coverage test is satisfied because the PATCH door calls the helper.

- **D8. Password.** `POST /api/app/v1/admin/people/[token]/password` `{ password }` (≥ 8; the phone asks
  for it twice, as the web) → a new `setMemberPasswordAsAdmin(id, password)` in `memberPasswordCommit.ts`:
  the web route's body MOVED verbatim (type pin to `teamMembers` → 404; bcrypt 12; `set passwordHash`), and
  `/api/admin/set-password` calls it too. No attempt counter (that guards guessing your own current
  password; an admin set has no compare). The password is never logged, echoed or stored on the phone.

- **D9. Photo.** `POST /api/app/v1/admin/people/[token]/photo` (multipart `photo`, the square JPEG N-PF1
  makes) → a new `setMemberPhoto(id, file)` in `memberPhotoCommit.ts`: the admin route's body moved verbatim
  (type pin, 5 MB, MIME + magic bytes, upload, patch); `setOwnPhoto` and the admin route both call it. On the
  phone the photo is changed from the person's sheet («Cambiar foto»), not by tapping the row (a row tap
  opens the person).

- **D10. Access.** `PATCH …/[token]/access` `{ disabled: boolean }` → `setMemberDisabled(id, disabled, {
  operatorIds: new Set([actorId]) })`. Disabling asks first, in the web's words («¿Deshabilitar el acceso de N?» / «No podrá
  iniciar sesión. No cambia su Tipo, sus asignaciones ni su historial.»); enabling is one tap. The writer's refusals (yourself,
  the last super-admin, a conflict) are shown as they are worded.

- **D11. App sessions.** `POST …/[token]/app-sessions/revoke` → `revokeAllAppGrants(id, origin,
  APP_REVOKE_REASON.admin)` (null origin or a failure → 503 «No se pudo cerrar; intenta de nuevo.»). The
  answer `{ revoked: n }` reads «Se cerraron N sesiones» / «No tenía sesiones abiertas». Revoking the
  caller's OWN sessions is refused on the phone door (409 «Esa es tu propia sesión; ciérrala desde
  Perfil.»), because it would sign out the device making the request mid-answer.

- **D12. Delete.** `DELETE …/[token]` → a new `deleteMember(id)` in `memberCommit.ts`: the web route's body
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
    cleanup. A person deleted and cleaned resolves to nobody → 404, which the phone reads as done.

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
  token 404, a token never resolves outside the fresh roster, no id in any answer); D3's shape (no
  unavailability, drafts out, emails present); D5 forwards only the sent fields; D7 (email or role change
  without a recent sign-in → 403 and NO write; name change without it → written); D8/D9/D12 moved verbatim
  (the web routes' existing tests stay green unchanged); D11 and D12 self refusals; D12's retry reaches only the cleanup for an id left in a pool, and 404 once clean. Golden
  `native/contract/people-bodies.json` (`UPDATE_PEOPLE_CONTRACT=1`). iPhone: decode the golden; the diff
  builder (an untouched form sends nothing; ministries and roles travel together); search folding; filters
  and letters; the client checks; the unknown-outcome path.

- **D16. Docs.** ADR-0091 addendum (the doors, tokens, step-up fields, why no client revision, why no
  impersonation); API_REFERENCE (six doors); CLAUDE.md's writer list gains the three moved writers and the
  app doors (people's, password's, photo's); MOBILE; UTILITIES.

## What is NOT protected, said plainly

- Same-field concurrent edits: last writer wins (web parity).
- A stolen, unlocked phone of the super-admin can rename, disable or delete people without a step-up; it
  cannot change a login email, a role or a password without signing in again. Revoking that phone's
  grant (web «Apps conectadas») stops it.

## Rollout and rollback

One PR. Rollback = revert (no data migration; the moved writers are verbatim).

## Acceptance (Frank, after TestFlight)

1. Admin › «Personas» shows the same people, counts and filters as `/super-admin`.
2. Edit a test person's alias and a Tipo; the web shows it.
3. Change that person's email: the phone asks to sign in again (if the last sign-in is older than 10 min).
4. Add «Prueba N-PE1», set a password, disable and enable access, close app sessions, then delete it.
