# Native «Disponibilidad» (A-M5)

Status: APPROVED (critical tier: rounds 5 and 6 on e8d78351, see the review log), plus the post-approval
amendments at the end (not reviewed). BUILT on `claude/project-thread-714bbm` (server f7f875cb, iOS 3f549a9b).
Branch: `claude/project-thread-714bbm`. Base: `main` f3771e19 (A-M4 «Reglas del planeador» in production).
Screen design: `2026-12-08-native-availability-ux.md` (Fable 5.2). Where the two differ, this spec wins; D10 lists
the differences.

## Requirement

Frank, 2026-12-08 05:44Z, after A-M4: «vamos con lo que sigue». The next slice of the native admin plan is
the web's `/admin` → «Disponibilidad» tab. Standing rule (2026-12-05): every native slice has the web screen's
whole functionality and a design equal or better.

The web tab (`AvailabilityPanel.tsx`, `AvailabilityProposals.tsx`) shows: the count of conflicts in the next
services; the replacement proposals (ADR-0079) with «Aplicar», «Elegir otro», «Mantener así», the fallback
options that break rules with «Aplicar de todos modos» (plan 2026-11-05), «Se quedan así» with «Deshacer»,
«Aplicados en los últimos 30 días», «Revisar ahora»; «No disponible en próximas fechas»; and the «Matriz»
(people × the next 14 services, four cell states, notes). This slice: an admin does all of that from the phone.

## Risk tier

**Critical.** New mutation doors onto two production writers: `applyAvailabilityFix` (writes a service
through `/admin`'s `editRole`, which queues team notices) and `setConflictKept` (writes the private
`availabilityConflict` records), plus the on-demand sweep (`sweepAvailabilityConflicts`, which writes records
and sends admin emails on Production). The doors add a trust boundary of their own: the phone names people
by opaque tokens, and the door turns them back into member ids before calling the writers. Two fresh
approvals on identical bytes.

## Non-scope

- **No change to what a click does.** `readConflictPanel`, `applyAvailabilityFix`, `setConflictKept`,
  `sweepAvailabilityConflicts`, `propose`, `proposeFallbacks`, `editRole` keep their behaviour and their
  signatures; the doors call them in process, exactly as the four web routes do.
- **No behaviour change to the web tab or its four routes.** The one web edit is moving three copy tables out
  of `AvailabilityProposals.tsx` into `availabilityCopy.ts` unchanged (D5).
- **No availability writes.** An admin never marks a day for someone else (the web cannot either); each
  member's own «Mi disponibilidad» is not this slice.
- **No count outside the screen** (the Admin entry's live count, a tab badge, a pill on other screens): D10.
- **No push notification** for a new conflict (today it is an email to admins).

## Evidence (repository premises)

- E1 `app/api/admin/availability-conflicts/guard.ts` — `conflictAdmin`: active manager, not a
  content-editor, not impersonating; answers the actor's member id.
- E2 `…/availability-conflicts/route.ts` GET → `readConflictPanel()`; `{ok:false, reason}` → 503
  `{error:"unavailable", reason}`; else the `PanelRead` as JSON. `maxDuration = 60`.
- E3 `…/apply/route.ts` POST: body `{roleId, rev, memberId, replacements[{rowId, to: string|null}], waive?}`;
  `waive` 1…`MAX_WAIVED` distinct strings; → `applyAvailabilityFix({…, actor})`; answers its `{status, body}`.
- E4 `…/keep/route.ts` POST: `{roleId, memberId, date (YYYY-MM-DD), serviceKind, published, kept, rev?}` →
  `setConflictKept`.
- E5 `…/sweep/route.ts` POST: `acts = fairnessRecordEnvironment(env) === "production" && !sweepDisabled()`;
  `sweepAvailabilityConflicts({trigger:"manual", deadlineMs, mode})`; 200 when `report.ok`, else 503.
- E6 All four web routes are `withVerificationRunContext(handler)` (apply can queue mail; the sweep can send).
- E7 `PanelConflict` (`availabilityFixCommit.ts:761`) carries `recordId` (= `availabilityConflict.` + a SHA-256 of
  roleId|memberId|date, `conflictRecordId`: derived from a member id), `memberId`, `options[].seats[].to` (member ids), `toName`, `movedFrom`,
  `none`, `fallbacks[].breaks[{key, line}]`; `PanelRead.kept[]` carries `memberId`, `recordId`, `recordRev`;
  `applied[]` names only (plus `recordId`).
- E7b A fallback's `breaks[].key` embeds member ids and rule keys (`s:` + the finding key JSON with its
  `members`, `m:<code>|<memberId>|<month>|n`, `i:` + the instance key) — `availabilityConflicts.ts:542, 571, 578`.
  `applyAvailabilityFix` needs those exact strings back as `waive`.
- E8 `applyAvailabilityFix` re-reads everything, finds the conflict by `(memberId, roleId)`, refuses
  409 `unjudgeable|no_conflict|not_editable|stale_revision|refused(reason)`, 400 `seats`; requires the
  replacements to cover EVERY held seat (plus at most one moved-up seat) and to equal the fresh proposal (or,
  with `waive`, the single fresh fallback option with exactly those break keys); writes through
  `editRole(roleId, parsed, {notices:"deferred"})`; then records bookkeeping (`recorded` true/false). A seat
  clash `editRole` refuses comes back as its own status/body (`details.seatClashes[].sentence`).
- E9 `setConflictKept` refuses 409 `unjudgeable|no_record|stale_revision|not_kept`.
- E10 `readConflictPanel` spends up to `PANEL_BUDGET_MS` (30 s) judging; past it a conflict comes back
  `none.reason = "unchecked"`.
- E11 Seat row ids are `lead`, `bgv`, `coro` and `instrumento:<name>` / `foh:<name>`
  (`seatLabel`, `availabilityFixCommit.ts:483-484`): no member id inside.
- E12 `memberToken(key, root, memberId)` / `memberTokens(…)` (`app/mcp/monthProposals/memberTokens.ts`):
  HMAC-SHA256(`MCP_OAUTH_SECRET`, label + root + id), 22 chars base64url, reversed by recomputing over the
  ids the server may name. `memberTokenKey(env)` answers `{ok:false}` without the secret.
- E13 `adminRolesQuery()` / `adminMembersQuery(all)` (`serviceReadQueries.ts`) are what the web tab reads;
  `/api/admin/members` binds `all = (role === "super-admin")` (`app/api/admin/members/route.ts:27`), and
  `WORSHIP_MEMBER_GROQ_FILTER` is `($all || <worship>)`: a super-admin's web tab lists every ministry's members;
  the members query projects `unavailableDates`, `unavailabilityNotes`, `photoUrl`. The roles query reads
  every role ever (no date filter).
- E13b The panel's judge reads EVERY ministry's members (`loadV3PlanSources({ allMembers: true })`,
  `availabilityFixCommit.ts:233-236`); replacement candidates are worship members only.
- E13c `NONE_COPY`, `BLOCKED_COPY` and the 409 sentence are unexported consts of the `"use client"` module
  `AvailabilityProposals.tsx` (lines 28–44).
- E14 `dateRunParts(isos, currentYear)` (`app/components/admin/adminRowCopy.ts`, pure, no `"use client"`)
  words a date run as parts with an optional `iso` per day.
- E15 App doors' guard pattern: `requireAppSession(request, { needs: "manager" })` first, a content-editor
  refused, then `freshAdminAccess(memberId)` (`app/appAuth/freshAdmin.ts`: disabled 401, not a manager or a
  content-editor 403, read failure 503). App sessions never impersonate (ADR-0091).
- E16 The native team editor (A-W4) opens from a `roleId` (`TeamEditViews.swift`) and judges its own
  refusals (past service, not editable).

## Decisions

### D1. The phone is the second client of the four web writers and reads — in process, unchanged

Four doors under `/api/app/v1/admin/availability`, each a thin translation onto the function its web twin
calls:

| Door | Calls | Web twin |
|---|---|---|
| `GET /api/app/v1/admin/availability` | `readConflictPanel()` + the overview read (D5) | GET `/api/admin/availability-conflicts` + the members and roles reads |
| `POST …/availability/apply` | `applyAvailabilityFix` | POST `…/apply` |
| `POST …/availability/keep` | `setConflictKept` | POST `…/keep` |
| `POST …/availability/sweep` | `sweepAvailabilityConflicts` (same `acts` rule as E5) | POST `…/sweep` |

Why not new writers or a different proposal path: ADR-0079's guarantees (proposals only, re-judged on a fresh
read, a waiver only for exactly the shown breaks) live inside those functions. A second implementation would
be a second definition of «what Aplicar may write». The doors parse, translate tokens and words, and nothing
else.

All four are `export const METHOD = withVerificationRunContext(<local async function>)` whose first statement
is `requireAppSession(request, { needs: "manager" })` (ADR-0091 addendum shape; apply and sweep can send mail,
and the GET follows for one uniform shape, as A-M4 did). `maxDuration = 60`, `dynamic = "force-dynamic"`.

### D2. Who: worship admins and super-admins, as the web tab

Order in every door: `requireAppSession({needs:"manager"})` → a `content-editor` session refused 403 →
`freshAdminAccess(session.sanityId)` (a revoked or demoted admin stops at once; E15) → the token key (D4;
503 `unavailable` without it; the sweep door uses no token and skips this step) → body → call. The actor
passed to the writers is `session.sanityId` (the same member id the web passes as `guard.memberId`).

Who receives a write's mail does not change: the writers decide it (team notices queued by `editRole`
«deferred»; admin emails only from the sweep on Production).

### D3. The wire: no member id, ever

The answer and every body carry people as **person tokens**: `memberToken(key, "app-availability", id)`
(E12; one root for the whole screen, so a token is stable across reads and serves as list identity). A
conflict's key on the wire is `{roleId, date, person}`; the record id (which embeds a member id, E7) never
leaves the server. `rowId`s (E11), `roleId`s, role `_rev`s and record `_rev`s may cross: none names a person.

Reversal (D6, D7) recomputes tokens over the ids the server may name on that request: every member of the
fresh roster read with the caller's scope (D5: worship, or every ministry for a live super-admin) plus every id
seated on the named role (so a seated member who left Alabanza can still be named). A token that maps to nobody answers 409 `changed` («El servicio cambió; vuelve a revisar.»): the
screen is older than the roster.

**Waivers cross sealed.** (The seal is for confidentiality, not authorization: the writer re-derives and
compares the keys exactly as it does for the web, E8.) A fallback's break keys contain member ids (E7b), and the writer needs them back
verbatim. The answer therefore carries, per fallback, `waive`: one opaque string = AES-256-GCM over
`{roleId, rev, person, keys}` (JSON; `person` = the conflict's token) with a fresh 96-bit nonce, key = HMAC-SHA256(token secret,
`"app-availability-seal|"`) (key separation from the member tokens), encoded
`base64url(nonce ‖ ciphertext ‖ tag)`, at most 12 KB (32 break keys, `MAX_WAIVED`, of ~130 bytes fit with
room). A fallback whose seal would exceed the cap is left out of the answer (logged as a count, D10). The apply door opens it; a seal that fails to open, or
whose `roleId`/`rev`/`person` differ from the body's, answers 409 `changed`. The writer receives exactly the opened
`keys`. `breaks[].key` is not in the answer; only `breaks[].line` is. The seal lives in
`app/appAuth/availabilitySeal.ts` (two functions, `sealWaive`/`openWaive`, tested: round trip, tampered
byte, wrong key, other role or rev, over-size).

A guard test (`appAvailabilityHygiene.test.ts`) builds every answer from fixtures whose member ids are
distinctive strings — including a fallback with an `s:` and an `m:` break — and asserts that no id and no
record id appears anywhere in the serialized JSON, and that the only revision strings crossing are `roleRev`
and `recordRev`.

### D4. The token key

`memberTokenKey(process.env)` (the `MCP_OAUTH_SECRET`, already used by the editor tokens and A-M4's `pkey`).
Missing or short → the GET, apply and keep doors answer 503 `{error:"unavailable"}` right after the
guard and the fresh access read (D2), before any data read. Rotating the
secret changes every token: a phone holding an old answer gets 409 `changed` on its next write and rereads
Sealed waivers die with the old key the same way (`docs/SECRETS.md`, a tenth use). Nothing stored holds a token.

### D5. The GET answer

One read for the whole screen (the UX's «one read, one truth»): the panel and the overview are read in
parallel (`Promise.allSettled`), then:

- the overview read failed, the by-id read failed, or the panel promise rejected → 503 `{error:"unavailable"}`
  (the screen's level-1 failure: «SIN DATOS»);
- the panel answered `{ok:false, reason}` (`no_token` | `sources`) → 503 `{error:"unavailable"}` too: the web
  shows a fallback list beside an error here; the phone's one failure state is stricter on purpose (D10);
- otherwise 200 with:

```
{
  readAt: ISO,                         // the server's clock when the read finished
  blocked: null | "incoherent" | "engine",
  blockedMessage?: string,             // the web's BLOCKED_COPY sentence when blocked
  counts: { toResolve, kept },         // open.length, kept.length (both 0 when blocked)
  people: { [token]: { name, photo } },// every person any field below names; photo via appAvatarUrl
  open: [{
    key: { roleId, date, person },     // the conflict on the wire
    roleRev, recordRev: string|null,   // recordRev = the conflict record's _rev, echoed by «Mantener así»
    serviceKind, published, service,   // service = the panel's label
    note: string | null,               // the person's note for that date (unavailabilityNotes)
    options: [{ replacements: [{ rowId, to: token|null }], seats: [{ rowId, seat, to: token|null, movedFrom? }] }],
    none?: { reason, message, seats: [{ rowId, seat }] },
    fallbacks?: [{ replacements, seats, waive: string /* sealed, D3 */, breaks: [{ line }] }],
  }],
  kept: [{ key, recordRev, serviceKind, published, service, note }],
  applied: [{ id, service, date, seats: [{ seat, fromName, toName: string|null }] }],
  overview: {
    services: [{ roleId, date, kind, service, published, editable,
                 assigned: [{ person, seats: [label] }],      // all five seat kinds
                 marked:   [{ person, note: string|null, assigned: bool, kept: bool }] }],
    people:   [{ person, marked: [{ date, note: string|null }], run: [{ text, iso? }] }],
    unassignedUnmarked: { [roleId]: number },
  },
}
```

Rules of the projection (`app/utils/appAvailability.ts`, pure, tested):
- `options[i].replacements` is the exact body slice the phone echoes for that option (D6): the panel's
  `seats[].{rowId, to}` with `to` tokenized. `fallbacks[i].waive` seals that option's `breaks[].key` with the
  conflict's `roleId` and `roleRev` (D3). The phone never builds either.
- `applied[]` carries an opaque `id` for list identity = the first 16 base64url chars of
  HMAC-SHA256(seal key, recordId) (no member id recoverable). `applied[].seats[]` carry the panel's names only (`fromName`, `toName`; `null` = left empty): the panel
  keeps no ids there (E7), and the list is read-only, so the phone draws names, not faces (D10).
- `none.message` is the `NONE_COPY` sentence for the reason, with «en Servicios» dropped (D10).
- **One home for the Spanish.** `NONE_COPY`, `BLOCKED_COPY` and the 409 sentence move, unchanged, from
  `AvailabilityProposals.tsx` to a new neutral module `app/utils/availabilityCopy.ts` (no `"use client"`, no
  client import); the web component imports them from there (no behaviour change) and so do the doors. The
  phone's variant of `NONE_COPY` (without «en Servicios») is a second exported table in that module, beside
  the first, with a test that each phone sentence is the web one minus that phrase.
- `overview.services` = the next 14 worship services from CDMX today (`coalesce(week, date) >= today`: weekend
  roles store `week`; sorted by date, time,
  type, id), from a new date-bounded query `appAvailabilityRolesQuery(today)` that projects the five seat
  kinds (`Lead[]`, `BGVs[]`, `Chorus[]`, `instruments[].person`, `foh_team[].person`) with their labels
  (Lead, BGV, Coro, the instrument name, «FOH: <role>»). Guard: a test in `appAvailability.test.ts` that the
  query text names all five seat paths. Admin read: drafts included, as the web tab (an admin decides on
  drafts too); if `draftGatingCoverage.test.ts` lists admin queries, the new one joins its admin list.
- `overview.people` = every member assigned in the window or with any marked day `>= today`, sorted by
  display name (`es`); `marked` all upcoming marked days with notes (not cut at six); `run` =
  `dateRunParts(upcoming dates, currentYear)` so the phone words no Spanish date list.
- `assigned` and `marked` keep only people in the roster read (D5's scope; for a worship admin a seated member
  who left Alabanza has no row, as on that admin's web matrix); every token any field carries has an entry in `people` (fixture: a seated
  non-worship member who is not in conflict is absent from `assigned`).
- `marked[].kept` comes from the panel's `kept` list (so a kept conflict reads «se queda así» in «Fechas»);
  when the panel is `blocked`, all `false`.
- `editable` = `date >= today` (the team editor judges the rest itself; E16). Every `open[]`/`kept[]`
  conflict is `date >= today` by construction (`findRoleConflicts`, `availabilityConflicts.ts:130`), so «Abrir el
  servicio» on a conflict needs no flag.
- `unassignedUnmarked[roleId]` = roster members (D5's scope) who are neither assigned nor marked on that service.
- **Member scope, as the web tab (E13).** The roster read is `adminMembersQuery(all)` with
  `all = fresh.access.role === "super-admin"` — the LIVE role from `freshAdminAccess`, never the session's
  (the A-W4 precedent, `appTeamEditDoor.ts:40`). A super-admin therefore sees every ministry's members in
  «Personas» and «Fechas» (their away days live in the same `unavailableDates`), exactly as on the web; a
  worship admin sees the worship team. The panel's judge reads every ministry (E13b), so for a worship admin a
  conflict may name a seated member who left Alabanza: for every id the panel names that the roster read lacks, one more read by id (`_id in $ids`, name, alias, photo, notes)
  supplies `people` and `note`. Such a person shows in «Conflictos» but not in «Fechas»/«Personas» for a worship
  admin — as on that admin's web tab. The panel and the overview are two parallel reads, so a role edited
  between them can show in one lens and not the other until the next reread.

When `blocked`, `open`/`kept` are empty (the panel's own shape) and the phone shows the bare conflicts from
`overview.services[].marked` where `assigned` (the web's fallback list), with no write buttons.

### D6. «Aplicar», «Aplicar esta», «Aplicar de todos modos»

`POST …/availability/apply`, body `{ key: {roleId, date, person}, rev, replacements: [{rowId, to: token|null}], waive? }`
— `rev`, `replacements` and `waive` echoed from the option the read gave. Strict parse (zod, unknown keys
refused): `roleId` non-empty, `date` `YYYY-MM-DD`, `person` and each non-null `to` `MEMBER_TOKEN_RE`,
`rev` non-empty, `rowId` non-empty, 1–12 replacements, `waive` one string of at most 12 KB (a seal, D3). 400 `invalid_request` else.

Then: fresh roster read + the role's seated ids (one query) → reverse `person` and every `to` (D3); any miss →
409 `changed`; open `waive` (D3) → its keys, or 409 `changed`. Then `applyAvailabilityFix({roleId, rev, memberId, replacements, waive?, actor})`. The door does
not pass `date`: the writer finds the conflict by `(memberId, roleId)` (E8); the door checks the found
conflict's date only implicitly (a date that moved makes the writer refuse `stale_revision`).

Answer mapping (the phone maps no code to copy except the one «changed» sentence):

| Writer outcome | Door answer |
|---|---|
| 200 `{ok:true, recorded}` | 200 `{ok:true, recorded}` |
| 409 any (`no_conflict`, `not_editable`, `stale_revision`, `refused`), and any `editRole` 409 (stale role, lock) | 409 `{ok:false, code:"changed", message:"El servicio cambió; vuelve a revisar."}` |
| 409 `unjudgeable` | 409 `{ok:false, code:"unjudgeable", message:"No se pudo revisar: <BLOCKED_COPY[reason]>"}` |
| 400 `seats` | 409 `changed` (the phone echoed the read; a seat mismatch means the read is stale) |
| `editRole`'s non-409 refusal with `details.seatClashes` | its status, `{ok:false, code:"clash", message: sentences joined by " "}` |
| any other non-409 `editRole` refusal | its status, `{ok:false, code:"refused", message:"No se pudo guardar. Intenta de nuevo."}` |
| a throw before `applyAvailabilityFix` returns | 500 `{error:"unknown"}`: the write may have landed (D8) |

### D7. «Mantener así» and «Deshacer»

`POST …/availability/keep`, body `{ key: {roleId, date, person}, serviceKind, published, kept, rev? }` echoed
from the read. Here `rev` is always the RECORD revision, never the role's: «Mantener así» sends `open[].recordRev`
when it is non-null (as the web does) and no `rev` otherwise; «Deshacer» sends `kept[].recordRev`. Same strict parse; read the
role (`_type`, `coalesce(week, date)` sliced to 10 characters as the writer's `dayOf`,
`coalesce(published, true)`, seated ids) and the roster; reverse `person` over the roster plus the seated ids
(miss → 409 `changed`); then the role missing, its day ≠ `date`, its type ≠ `serviceKind`, or the person not
seated on it → 409 `changed`; `published` is the role's `coalesce(published, true)` as read (the body's value
is ignored: a service published since the read is not a stale keep) (stricter than the web, which forwards any
fields and lets the next sweep end a stray record); then `setConflictKept({roleId, memberId, date, serviceKind, published,
kept, rev?, actor})`. Mapping: 200 → `{ok:true}`; 409 `unjudgeable` → as D6; any other 409 → `changed`; a throw
→ 500 `{error:"unknown"}`.

The phone offers no keep button when the read is `blocked` (the UX's level 2): with no proposals there is
nothing to keep against. The writer itself would accept the call (it answers `unjudgeable` only without the
records token or on a failed records read), as the web route would; the door adds no rule of its own here.

### D8. «Revisar ahora», and an unknown outcome

`POST …/availability/sweep` (no body): the first statement is the session guard (D1, ADR-0091,
`appAuthStatic.test.ts`); `startedAt` is the statement right after it, before the content-editor check and
the fresh access read, so the 50 s window counts those reads; `acts` exactly as E5; answers `{ok, mode, message?}` with
`message` = the web's success sentence («Revisado.» / «Revisado. Fuera de producción no se guarda ni se
envía correo.») or «No se pudo revisar: <reason>.»; status 200/503 as the web.

Unknown outcome (the phone sent apply or keep and got no answer, a timeout, a 500 `unknown`, a 502/504, or
any body that is not the door's JSON): the phone shows «No
sabemos si se guardó.» and «Comprobar», which rereads. It settles ONLY on a 200 answer with `blocked == null` (a blocked answer has empty `open` and
`kept`, E2/D5, and would read as «saved»): for apply, the conflict's key absent from `open` and from `kept`
→ «Ya no está pendiente.» (the reread proves the conflict is settled, not that this write settled it);
still in `open` → the card as it is, ready to try again. Keep: the key now in `kept` →
saved; undo: the key absent from `kept` and present in `open` → saved. A blocked or failed reread keeps «No
sabemos si se guardó.» with «Comprobar». The phone never retries a
write on its own.

### D9. The phone

Screens and copy are the UX doc's (§2–§12) with these decisions on its open questions (§15), taken as
recommended (standing rule: design equal or better; Frank sees them in D10):

1. A clean «Aplicar» is one tap, published or not; only «Aplicar de todos modos» confirms (S2).
2. Lenses «Conflictos · Fechas · Personas».
3. No tab badge, no live count on the Admin entry (D10).
4. «Abrir el servicio» pushes the native team editor (A-W4) for the conflict's `roleId` when `editable`.
5. Header «N por resolver · M se queda así».

State machine (one controller, `AvailabilityController`, `@MainActor @Observable`):
- `phase`: loading | ready(answer) | failed. A failed refresh after a good read keeps the answer and sets
  `stale = true` («No se pudo actualizar. Lo que ves es de las HH:mm.»), which disables every write.
- One write at a time (`busy` = the conflict key or `"sweep"`); every other write control disabled.
- **A write sends exactly the option the admin saw.** The card's «Aplicar», S1's «Aplicar esta» and S2's
  «Aplicar de todos modos» capture the option BY VALUE when drawn (S2: when it opens) — its `key`, `roleRev`,
  `replacements` and, for a fallback, its `waive` seal and the `breaks[].line` list S2 shows. The write sends
  that captured value and nothing looked up again; a reread that lands meanwhile (pull to refresh,
  foreground, a quiet reread) never substitutes the fresh option's `rev` or seal. There is no pre-write
  reread: staleness is the writer's to judge — a moved role `_rev` is `stale_revision`, and for a waiver the
  writer compares the captured keys with the ones it re-derives (E8), so a fallback whose breaks changed is
  refused (`changed`) even when its people are the same. When a reread removes or changes the option S2
  holds, S2 stays on its captured value and the write is refused or lands only if still exact.
- After every write (any outcome but `unknown`) a quiet reread (no skeleton).
- A generation counter drops a stale reread's answer.
- Timeouts: 75 s for every door (above the functions' `maxDuration` of 60 s, so the phone never declares
  `unknown` while the write can still land); a network failure on a write after the request left → `unknown`.

Members for the overview follow the web tab's scope (D5): every ministry for a live super-admin, the worship
team for a worship admin. The panel's judge reads every ministry (E13b); D5 says how a conflict naming someone
outside the roster read is still drawn.

### D10. Differences from the web and from the UX doc

From the web, on purpose: one read and one failure state (a failed panel read hides everything instead of
showing the client-side fallback list beside the error); the header splits «por resolver» from «se queda
así»; the matrix is «Fechas» + «Personas» with sheets; the date run is not cut at six; the day's note is on the
conflict; «Aplicar de todos modos» asks once more; «Aplicados» rows show names without faces; «Reasígnalo a mano en Servicios» becomes «Abrir el
servicio»; an unknown outcome is checked («Comprobar»); the success line is «Aplicado en <servicio>.». The status line counts what the panel judges (its horizon
months, as the proposals list on the web), while «Fechas»/«Personas» cover the next 14 services (the web's
matrix): a conflict past the 14th service is counted and listed but not drawn in «Fechas». A conflict naming
someone outside Alabanza is listed in «Conflictos» only for a worship admin (as on that admin's web tab). The keep door refuses fields that do not match the
role (D7).

From the UX doc: «Comprobar» answers «Ya no está pendiente.», not «Sí se guardó.» (D8); no pre-write reread of an answer older than 5 minutes (§3) — a write sends the captured
option and the writer judges staleness (D9); no live count on the Admin entry (static subtitle «Quién no puede y quién lo cubre») and no
badge — both need a cheap count path that is not in this slice; a fallback whose sealed waiver would exceed 12 KB is not offered on the phone
(the web still shows it); no «who is told» sentence in S2 (the
published/draft line only); the «budget stopped» flag is not separate from `unchecked` (the card's
`unchecked` sentence already says it was not reviewed).

### D11. Docs, labels, logs

Logs: each door logs `[app-availability] door=<get|apply|keep|sweep> ms=<n> status=<n>` — never a token, a
name or an id. Docs in the same delivery (below).

## Rollout and rollback

- Agents never press «Aplicar», «Mantener así», «Deshacer» or «Revisar ahora» on dev or production: `preview`
  writes the real dataset, and an apply rewrites a real service and queues team notices (preview mail is
  redirected, the service change is not). Frank exercises them on TestFlight.
- Rollback is a plain revert of the PR: nothing stored holds a token or a seal, and the writers are unchanged.

## What is NOT protected, said plainly

- Two admins may apply different options for the same conflict at once: the second is refused by the
  writer's role `_rev` check (E8) and sees «El servicio cambió». Same as the web.
- A sweep's emails on Production go to admins as today; the phone adds a trigger, not an audience.
- Tokens are stable per secret: a token seen once keeps naming the same member until rotation. It names
  nobody outside this screen's root.

## Tests

Server (vitest):
- `appAvailability.test.ts`: the projection — tokens everywhere, `replacements`/`waive` equal the panel's
  seats/breaks, notes joined by date, `none.message` copy, `applied` names, overview window (14, CDMX today,
  sort), five seat kinds with labels, `marked.kept`, `unassignedUnmarked`, `run` parts, the member scope by the
  live role (worship admin vs super-admin), `recordRev` on `open[]`.
- A note for the implementer: TS `isWorship` reads a `ministries` list of only unknown ids as worship while the
  GROQ filter does not; such a member could be proposed and never reversed (permanent 409 `changed`).
  Unreachable through validated writes (`validateMinistryWrite`); covered by a fixture that asserts the 409.
- `appAvailabilityHygiene.test.ts`: no member id or record id in any answer or door response (D3).
- `availabilitySeal.test.ts`: D3's seal cases.
- `availabilityCopy.test.ts`: the phone's `NONE_COPY` variant = the web's minus «en Servicios».
- `availabilityDoors.test.ts`: guard order (session → content-editor → fresh access → key → body; the sweep:
  session → `startedAt` → content-editor → fresh access), 503 without
  the key, strict bodies (unknown key, bad token, bad date, 0 or 13 replacements, empty waive), token miss →
  409 `changed`, every outcome mapping of D6/D7/D8, a throw → 500 `unknown`, the actor passed is the session
  member, sweep `acts` only on Production, the GET's three failure branches.
- `appAvailabilityContract.test.ts`: rebuilds `native/contract/availability-bodies.json` from the real
  projection over fixtures (`UPDATE_AVAILABILITY_CONTRACT=1`).
- Existing guards extended: `appAuthStatic` (literal `needs`), `routeMatcher` PUBLIC_ROUTES rows,
  `serviceCommitCallers` (the doors as callers of the two writers), `__fixtures__/deliveryCapableImports.ts`
  (the door module, which imports `availabilityFixCommit`), `draftGatingCoverage` if it lists admin queries.

iOS (XCTest, `AvailabilityTests.swift`): decoding every golden answer; the apply/keep bodies equal the
golden's; the controller — one write at a time, stale answer disables writes, a write sends the captured option
(never a reread's), `unknown` → «Comprobar» settles saved / not saved, a generation counter
drops a late reread, `blocked` hides write buttons, a reread that returns the same replacements with
different breaks while S2 is open leaves S2's captured seal and lines in place (the body sent is the captured
one), «Comprobar» does not settle on a blocked or failed
reread.

## Docs in the same delivery

`docs/API_REFERENCE.md` (four rows), `docs/MOBILE.md` (a row after A-M4), `docs/UTILITIES_AND_COMPONENTS.md`
(`appAvailability.ts`), ADR-0079 addendum (the app doors as callers), ADR-0091 addendum (the four doors),
CLAUDE.md + AGENTS.md + `docs/agents/project-rules.md` (the availability writer's callers: «never by an MCP
tool» stays, the app's four doors join), `docs/SECRETS.md` (a tenth use of `MCP_OAUTH_SECRET`).

## Post-approval amendments (adopted from the approving rounds' non-blocking notes; NOT reviewed)

- **A1** `unassignedUnmarked[roleId]` counts ACTIVE (`disabled != true`) WORSHIP members who are neither
  assigned nor marked, whatever the caller's scope (S3's footnote speaks of the team, not of every ministry).
- **A2** D10 also lists: for a worship admin, a conflict naming a seated non-worship member carries that
  person's note and photo (the by-id read) — the web proposals list shows neither, but the service-readiness
  read already exposes seated members' notes to any admin (`/api/admin/service-integrity/roles`).
- **A3** «Comprobar» exits: a key in neither `open` nor `kept` → «Ya no está pendiente.» for apply, keep and
  undo; after an apply, the key now in `kept` → «Ya no está pendiente.» too (another admin kept it).
- **A4** In the apply and keep doors, a failure of the door's own roster or seated-ids read (before the writer is
  called) answers 503 `{error:"unavailable"}`, not 500 `unknown`. The phone treats 401, 403 and 503 on a write as
  «not saved» (401: the app's usual sign-out; 403: «Ya no tienes acceso de administrador.»; 503: «No se pudo
  guardar. Intenta de nuevo.»); only no answer, a timeout, 500 `unknown`, 502/504 or a non-JSON body is `unknown`.
- **A5** `applied[].id` uses its own key: HMAC-SHA256(token secret, `"app-availability-id|"`), one key per
  primitive (the seal keeps `"app-availability-seal|"`).
- **A6** The seated ids in the apply and keep doors come from `assignedSeatsByRoleQuery` / `ASSIGNED_SEAT_PATHS`
  (`app/utils/notifyTargets.ts`), not a new five-path list; `appAvailabilityRolesQuery` names the same paths.
- **A7** One seat wording on the screen: the overview's `assigned[].seats` use the panel's labels (Lead, BGV,
  Coro, the instrument name, the FOH role without a prefix) and each carries `category`
  (`voz` | `instrumento` | `foh`) so S3 groups without parsing labels.
- **A8** D10 also lists: an apply carries at most 12 replacements (the web has no cap; a person holds at most a
  handful of seats).
- **A9** Latency, said plainly (D10): «Fechas» and «Personas» wait for the whole read, judge included (up to
  ~30 s on a busy month), where the web paints the matrix first. The foreground reread is throttled to once a
  minute; pull to refresh and post-write rereads are not.
- **A10** The GET's 503 for a panel `{ok:false}` carries `message` = the `BLOCKED_COPY` sentence for its reason,
  shown under «SIN DATOS».
- **A11** The GET projection drops any option or fallback naming a `to` outside the reversal set (the
  unknown-ministries edge) and logs the count, so no button answers 409 forever.
- **A12** One round-trip door test: a GET answer over fixtures, a body echoed to the apply door, and the writer
  receives exactly the panel option's member ids and break keys — including a moved-up singer and a seated
  non-roster person.
- **A13** D8: with `startedAt` after the session guard the 50 s window starts slightly later than on the web; the
  10 s under `maxDuration` cover it.
