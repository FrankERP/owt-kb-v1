# Native «Disponibilidad» (A-M5)

Status: DRAFT (critical tier; adversarial review log beside this file).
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
- **No behaviour change to the web tab or its four routes.**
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
- E7 `PanelConflict` (`availabilityFixCommit.ts:761`) carries `recordId` (= `availabilityConflict.` + roleId +
  memberId + date — a MEMBER ID), `memberId`, `options[].seats[].to` (member ids), `toName`, `movedFrom`,
  `none`, `fallbacks[].breaks[{key, line}]`; `PanelRead.kept[]` carries `memberId`, `recordId`, `recordRev`;
  `applied[]` names only.
- E8 `applyAvailabilityFix` re-reads everything, finds the conflict by `(memberId, roleId)`, refuses
  409 `unjudgeable|no_conflict|not_editable|stale_revision|refused(reason)`, 400 `seats`; requires the
  replacements to cover EVERY held seat (plus at most one moved-up seat) and to equal the fresh proposal (or,
  with `waive`, the single fresh fallback option with exactly those break keys); writes through
  `editRole(roleId, parsed, {notices:"deferred"})`; then records bookkeeping (`recorded` true/false). A seat
  clash `editRole` refuses comes back as its own status/body (`details.seatClashes[].sentence`).
- E9 `setConflictKept` refuses 409 `unjudgeable|no_record|stale_revision|not_kept`.
- E10 `readConflictPanel` spends up to `PANEL_BUDGET_MS` (30 s) judging; past it a conflict comes back
  `none.reason = "unchecked"`.
- E11 Seat row ids are `Lead`, `BGV`, `Chorus`-style ids and `instrumento:<name>` / `foh:<name>`
  (`seatLabel`, `availabilityFixCommit.ts:484`): no member id inside.
- E12 `memberToken(key, root, memberId)` / `memberTokens(…)` (`app/mcp/monthProposals/memberTokens.ts`):
  HMAC-SHA256(`MCP_OAUTH_SECRET`, label + root + id), 22 chars base64url, reversed by recomputing over the
  ids the server may name. `memberTokenKey(env)` answers `{ok:false}` without the secret.
- E13 `adminRolesQuery()` / `adminMembersQuery(all)` (`serviceReadQueries.ts`) are what the web tab reads;
  the members query projects `unavailableDates`, `unavailabilityNotes`, `photoUrl`. The roles query reads
  every role ever (no date filter).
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
`freshAdminAccess(session.memberId)` (a revoked or demoted admin stops at once; E15) → the token key (D4;
503 `unavailable` without it) → body → call. The actor passed to the writers is the session's member id (the
same field the web passes, `guard.memberId`).

Who receives a write's mail does not change: the writers decide it (team notices queued by `editRole`
«deferred»; admin emails only from the sweep on Production).

### D3. The wire: no member id, ever

The answer and every body carry people as **person tokens**: `memberToken(key, "app-availability", id)`
(E12; one root for the whole screen, so a token is stable across reads and serves as list identity). A
conflict's key on the wire is `{roleId, date, person}`; the record id (which embeds a member id, E7) never
leaves the server. `rowId`s (E11), `roleId`s, role `_rev`s and record `_rev`s may cross: none names a person.

Reversal (D6, D7) recomputes tokens over the ids the server may name on that request: every worship member
in the fresh roster plus every id seated on the named role (so a seated member who left Alabanza can still be
named). A token that maps to nobody answers 409 `changed` («El servicio cambió; vuelve a revisar.»): the
screen is older than the roster.

A guard test (`appAvailabilityHygiene.test.ts`) builds every answer from fixtures whose member ids are
distinctive strings and asserts that no id and no record id appears anywhere in the serialized JSON.

### D4. The token key

`memberTokenKey(process.env)` (the `MCP_OAUTH_SECRET`, already used by the editor tokens and A-M4's `pkey`).
Missing or short → every door answers 503 `{error:"unavailable"}` before reading anything. Rotating the
secret changes every token: a phone holding an old answer gets 409 `changed` on its next write and rereads
(`docs/SECRETS.md`, a tenth use). Nothing stored holds a token.

### D5. The GET answer

One read for the whole screen (the UX's «one read, one truth»): the panel and the overview are read in
parallel (`Promise.allSettled`), then:

- the overview read failed → 503 `{error:"unavailable"}` (the screen's level-1 failure: «SIN DATOS»);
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
    roleRev, serviceKind, published, service,  // service = the panel's label
    note: string | null,               // the person's note for that date (unavailabilityNotes)
    options: [{ replacements: [{ rowId, to: token|null }], seats: [{ rowId, seat, to: token|null, movedFrom? }] }],
    none?: { reason, message, seats: [{ rowId, seat }] },
    fallbacks?: [{ replacements, seats, waive: string[], breaks: [{ key, line }] }],
  }],
  kept: [{ key, recordRev, serviceKind, published, service, note }],
  applied: [{ service, date, seats: [{ seat, fromName, toName: string|null }] }],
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
  `seats[].{rowId, to}` with `to` tokenized. `fallbacks[i].waive` is that option's `breaks[].key`, in order.
  The phone never builds either.
- `applied[].seats[]` carry the panel's names only (`fromName`, `toName`; `null` = left empty): the panel
  keeps no ids there (E7), and the list is read-only, so the phone draws names, not faces (D10).
- `none.message` is the web's `NONE_COPY` sentence for the reason, with «en Servicios» dropped (D10).
- `overview.services` = the next 14 worship services from CDMX today (`date >= today`, sorted by date, time,
  type, id), from a new date-bounded query `appAvailabilityRolesQuery(today)` that projects the five seat
  kinds (`Lead[]`, `BGVs[]`, `Chorus[]`, `instruments[].person`, `foh_team[].person`) with their labels
  (Lead, BGV, Coro, the instrument name, «FOH: <role>»). Guard: the five-seat coverage test.
- `overview.people` = every member assigned in the window or with any marked day `>= today`, sorted by
  display name (`es`); `marked` all upcoming marked days with notes (not cut at six); `run` =
  `dateRunParts(upcoming dates, currentYear)` so the phone words no Spanish date list.
- `marked[].kept` comes from the panel's `kept` list (so a kept conflict reads «se queda así» in «Fechas»);
  when the panel is `blocked`, all `false`.
- `editable` = `date >= today` (the team editor judges the rest itself; E16).
- `unassignedUnmarked[roleId]` = worship members who are neither assigned nor marked on that service.
- Members are read with the worship filter as the web's (`adminMembersQuery(false)` shape, D9), never `$all`.

When `blocked`, `open`/`kept` are empty (the panel's own shape) and the phone shows the bare conflicts from
`overview.services[].marked` where `assigned` (the web's fallback list), with no write buttons.

### D6. «Aplicar», «Aplicar esta», «Aplicar de todos modos»

`POST …/availability/apply`, body `{ key: {roleId, date, person}, rev, replacements: [{rowId, to: token|null}], waive? }`
— `rev`, `replacements` and `waive` echoed from the option the read gave. Strict parse (zod, unknown keys
refused): `roleId` non-empty, `date` `YYYY-MM-DD`, `person` and each non-null `to` `MEMBER_TOKEN_RE`,
`rowId` non-empty, 1–12 replacements, `waive` 1…`MAX_WAIVED` distinct strings. 400 `invalid_request` else.

Then: fresh roster read + the role's seated ids (one query) → reverse `person` and every `to` (D3); any miss →
409 `changed`. Then `applyAvailabilityFix({roleId, rev, memberId, replacements, waive?, actor})`. The door does
not pass `date`: the writer finds the conflict by `(memberId, roleId)` (E8); the door checks the found
conflict's date only implicitly (a date that moved makes the writer refuse `stale_revision`).

Answer mapping (the phone maps no code to copy except the one «changed» sentence):

| Writer outcome | Door answer |
|---|---|
| 200 `{ok:true, recorded}` | 200 `{ok:true, recorded}` |
| 409 any (`no_conflict`, `not_editable`, `stale_revision`, `refused`) | 409 `{ok:false, code:"changed", message:"El servicio cambió; vuelve a revisar."}` |
| 409 `unjudgeable` | 409 `{ok:false, code:"unjudgeable", message:"No se pudo revisar: <BLOCKED_COPY[reason]>"}` |
| 400 `seats` | 409 `changed` (the phone echoed the read; a seat mismatch means the read is stale) |
| `editRole`'s refusal with `details.seatClashes` | its status, `{ok:false, code:"clash", message: sentences joined by " "}` |
| any other `editRole` refusal | its status, `{ok:false, code:"refused", message:"No se pudo guardar. Intenta de nuevo."}` |
| a throw before `applyAvailabilityFix` returns | 500 `{error:"unknown"}`: the write may have landed (D8) |

### D7. «Mantener así» and «Deshacer»

`POST …/availability/keep`, body `{ key: {roleId, date, person}, serviceKind, published, kept, rev? }` echoed
from the read (`open[]` for keep, `kept[]` for undo with its `recordRev` as `rev`). Same strict parse; reverse
`person` (D3; miss → 409 `changed`); then `setConflictKept({roleId, memberId, date, serviceKind, published,
kept, rev?, actor})`. Mapping: 200 → `{ok:true}`; 409 `unjudgeable` → as D6; any other 409 → `changed`; a throw
→ 500 `{error:"unknown"}`.

Keep is refused by the phone (no button) when the read is `blocked` (the UX's level 2), as the writer's own
`unjudgeable` would otherwise answer; the door does not add a rule of its own.

### D8. «Revisar ahora», and an unknown outcome

`POST …/availability/sweep` (no body): `acts` exactly as E5; answers `{ok, mode, message?}` with
`message` = the web's success sentence («Revisado.» / «Revisado. Fuera de producción no se guarda ni se
envía correo.») or «No se pudo revisar: <reason>.»; status 200/503 as the web.

Unknown outcome (the phone sent apply or keep and got no answer, or a 500 `unknown`): the phone shows «No
sabemos si se guardó.» and «Comprobar», which rereads: for apply, the conflict's key absent from `open`
(or present in `applied` for that service) → «Sí se guardó.»; still in `open` → the card as it is, ready to
try again. Keep: the key now in `kept` (or, for undo, absent from `kept`) → saved. The phone never retries a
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
- Before a write, an answer older than 5 minutes is reread first; if the option the tap named is no longer in
  the fresh answer (same key and same `replacements`), the write is not sent and the card shows «El servicio
  cambió; vuelve a revisar.».
- After every write (any outcome but `unknown`) a quiet reread (no skeleton).
- A generation counter drops a stale reread's answer.
- Timeouts: GET 75 s (the panel may spend 30 s judging), writes 45 s, sweep 75 s; a network failure on a
  write after the request left → `unknown`.

Members for the overview are worship members only for every admin, including a super-admin (the web's
super-admin roster includes other ministries' members only for «Miembros»; for availability the worship team
is the population, as the panel's judge reads it).

### D10. Differences from the web and from the UX doc

From the web, on purpose: one read and one failure state (a failed panel read hides everything instead of
showing the client-side fallback list beside the error); the header splits «por resolver» from «se queda
así»; the matrix is «Fechas» + «Personas» with sheets; the date run is not cut at six; the day's note is on the
conflict; «Aplicar de todos modos» asks once more; «Aplicados» rows show names without faces; «Reasígnalo a mano en Servicios» becomes «Abrir el
servicio»; an unknown outcome is checked («Comprobar»); the success line is «Aplicado en <servicio>.».

From the UX doc: no live count on the Admin entry (static subtitle «Quién no puede y quién lo cubre») and no
badge — both need a cheap count path that is not in this slice; no «who is told» sentence in S2 (the
published/draft line only); the «budget stopped» flag is not separate from `unchecked` (the card's
`unchecked` sentence already says it was not reviewed).

### D11. Docs, labels, logs

Logs: each door logs `[app-availability] door=<get|apply|keep|sweep> ms=<n> status=<n>` — never a token, a
name or an id. Docs in the same delivery (below).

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
  sort), five seat kinds with labels, `marked.kept`, `unassignedUnmarked`, `run` parts, worship-only members.
- `appAvailabilityHygiene.test.ts`: no member id or record id in any answer or door response (D3).
- `availabilityDoors.test.ts`: guard order (session → content-editor → fresh access → key → body), 503 without
  the key, strict bodies (unknown key, bad token, bad date, 0 or 13 replacements, empty waive), token miss →
  409 `changed`, every outcome mapping of D6/D7/D8, a throw → 500 `unknown`, the actor passed is the session
  member, sweep `acts` only on Production, the GET's three failure branches.
- `appAvailabilityContract.test.ts`: rebuilds `native/contract/availability-bodies.json` from the real
  projection over fixtures (`UPDATE_AVAILABILITY_CONTRACT=1`).
- Existing guards extended: `appAuthStatic` (literal `needs`), `routeMatcher` PUBLIC_ROUTES rows,
  `serviceCommitCallers` (the doors as callers of the two writers), the five-seat coverage of the new query.

iOS (XCTest, `AvailabilityTests.swift`): decoding every golden answer; the apply/keep bodies equal the
golden's; the controller — one write at a time, stale answer disables writes, a >5-min answer rereads before
writing and refuses a vanished option, `unknown` → «Comprobar» settles saved / not saved, a generation counter
drops a late reread, `blocked` hides write buttons.

## Docs in the same delivery

`docs/API_REFERENCE.md` (four rows), `docs/MOBILE.md` (a row after A-M4), `docs/UTILITIES_AND_COMPONENTS.md`
(`appAvailability.ts`), ADR-0079 addendum (the app doors as callers), ADR-0091 addendum (the four doors),
CLAUDE.md + AGENTS.md + `docs/agents/project-rules.md` (the availability writer's callers: «never by an MCP
tool» stays, the app's four doors join), `docs/SECRETS.md` (a tenth use of `MCP_OAUTH_SECRET`).
