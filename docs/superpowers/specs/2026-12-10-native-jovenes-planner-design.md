# Native «Planear Jóvenes» and the program editor (J2a)

Status: APPROVED (rounds 3 + 4 on `fb92e7fc`; amendments A1–A14 below are NOT covered). Author: the native-app thread, 2026-12-10. Review log: `2026-12-10-native-jovenes-planner-design-review-log.md`.
Plan: native app plan (ADR-0091), phase 4 «Jóvenes … Planear»; follows J1 (pastors' screens, PR #310, in production
2026-12-10). Parity rule (Frank 2026-12-05): each native slice has the web's full functionality and an equal-or-better
design. J1's spec (`2026-12-10-native-jovenes-design.md`) D9 promised «Planear» and «Editar el programa» natively in J2.

## Requirement and split

The web's «Planear Jóvenes» (`app/(client)/jovenes/admin/page.tsx`, re-read on `996ab704`) is three sections under a
month header: «Sábados» (`SaturdayPlanner.tsx`), «Clases» (`GroupClasses.tsx`) and «Grupos» (`GroupCalendar.tsx`), with
a month map (`MonthMap.tsx`) and, on each Saturday card, the program editor (`ProgramEditor.tsx`), which the encargado
or apoyo of a whole-ministry meeting also has on the meeting page. J2 is too big for one release, so it ships in two:

- **J2a (this spec):** the planner screen with its month header, lede and map; «Sábados» (cards, create, edit, delete,
  publish, «Copiar para WhatsApp»); «Grupos» (list, create, edit, delete, publish, shared meetings); the program editor,
  from the planner AND from J1's meeting screen (it replaces J1's web link for the encargado/apoyo).
- **J2b (next spec):** «Clases del grupo» (rosters, a class's create/edit/delete, «Hecho», «Nuevo libro», «Recorrer»,
  «Cambiar»). Until J2b ships, the «Clases» section shows one line and a button that opens the web page (J1's D9 pattern).

| Web | What it does | J2a on the phone |
|---|---|---|
| Header | month title, ‹ › arrows, year, lede «4 sábados · 3 con reunión · 1 borrador · 2 de grupo» | same; arrows plus a swipe-free month menu (D7) |
| `PlannerSections` | «Sábados / Clases / Grupos» segmented on a phone; leaders start on «Clases», admins on «Sábados» | same control; start section per D7 |
| `MonthMap` | the month as a picture: a dot per meeting in its audience colour, hollow while a draft, legend | same picture under «Sábados» and «Grupos» (J1's `JovenesCalendar.cells`/marks reused) |
| `SaturdayPlanner` | every Saturday of the month: a card per meeting (heading, «Borrador», time/arrival/place, Encargado/Apoyo/Quién comparte with faces, «No disponible» note for admins, notes), «Sin reunión» outline with «Crear»; «Nueva reunión»; «Copiar para WhatsApp»; the sheet: Fecha, Hora, Llegada, Qué, Lugar, the four picks (member, «Sin asignar», «Escribir un nombre…»), Notas, Publicada, Borrar (two taps), Guardar; «Ya hay una reunión ese día…» | all of it (D6, D7) |
| `GroupCalendar` | month's group meetings (not classes), audience chips, «Creada por …» on a shared one, «Editar» where allowed; the sheet: Fecha, Hora, Qué, Lugar, Grupos (1–3, checkboxes), the shared-meeting note, Notas, Publicada, the «you will lose access» warning, Borrar, Guardar | all of it |
| `ProgramEditor` | «Partes de la reunión» (each part's one or two people, «Ya llenó: …», Plática's speakers line, «Llenar una parte por alguien más →»), «Otros momentos» (free lines: Qué, Quién, Nota; up/down/remove; «Agregar línea» to 20), «Guardar programa» | all of it; «Llenar … por alguien más» opens J1's native meeting screen, fed by D3b's by-token read (drafts included for a planner) |

## Risk tier

**Critical.** (1) The phone becomes a client of four production writers in `ministryEventCommit.ts` —
`createMinistryEvent`, `updateMinistryEvent`, `deleteMinistryEvent`, `updateMinistryEventProgram` — which write whole
`seats`/`program` arrays and owe emails (ADR-0089). (2) A Jóvenes group is a security boundary (ADR-0081): the planner
reads in EDITOR mode (drafts, every group for an admin), and the response decides what crosses. (3) ADR-0090: the days a
pastor marked reach ONE page today; this slice adds the app's planner door as the second reader. Two sequential fresh
approvals on unchanged bytes.

## Non-scope

- J2b «Clases del grupo» (above). The doors of this spec never pass `lesson` (D4) and refuse a class's token (D4 step 2).
- A deep link from an email into the app; push for Jóvenes; Oasis Kids; Android.
- Drafts that survive closing the app (as J1: unsaved edits are lost on a cold start; the sheet asks before discarding).

## Evidence (verified 2026-12-10 on `996ab704`)

- E1. The web's four write routes (`app/api/ministries/[ministry]/events/route.ts`, `…/[token]/route.ts`,
  `…/[token]/program/route.ts`) check the session and `eventRouteGate` (rollout + ministry), call the writer with the
  session's `sanityId`, and send `effects.notices`/`effects.classNotices` in `after()`. They are wrapped in
  `withVerificationRunContext` and set `maxDuration = 60`.
- E2. The writers re-read FRESH access (`fetchMemberAccessFresh`), read the stored row by its dotted id, answer 404 for
  an unreadable row, 403 by W3/W3a, 409 on a stale `_rev`, keep a person by `_key` without re-validating them, and
  validate every ADDED person with `peopleFit` (active, in Jóvenes, in one of the audience's groups). Create is
  idempotent on the client's UUID `token` (a repeat answers `409 already_created` to a reader). Delete is a transaction
  guarded by `ifRevisionId`.
- E3. The web builds every body from a FORM with pure functions in `jovenesPlannerModel.ts`: `saturdayForm`/
  `saturdayBody`/`saturdayProblem`, `groupEventForm`/`groupEventBody`/`groupEventProblem`/`editLosesAccess`,
  `programForm`/`programBody`, `whatsappRoster`, `plannerLede`, `saturdayRows`, `groupEvents`, `canEditGroupEvent`,
  `canCreateGroupEvent`, `showsProgramEditor`. A form holds MEMBER IDS (`picks[*].member`, `extra[*].member`,
  `LineForm.member/member2`).
- E4. The planner page reads `readMinistryEvents(access, { …, from, to: month, mode: "editor" })` and
  `readJovenesPeople({ awayFor: access, today })`; it is the only caller with `awayFor` (`jovenesAwayCoverage.test.ts`
  (a)). The meeting page and the Calendario read `readJovenesPeople()` bare for an encargado's program editor.
- E5. The app's guard levels: `{ ministry: "jovenes", as: "member" | "planner" | "manager" }`
  (`app/appAuth/levels.ts`); `planner` is `plansInMinistry`, the planner page's own gate.
- E6. Person tokens: `memberToken(key, root, id)` / `memberTokens` (`app/mcp/monthProposals/memberTokens.ts`),
  HMAC-SHA256 keyed by `MCP_OAUTH_SECRET` (`memberTokenKey` → `loadSecret`; `{ ok: false }` when missing), reversed by
  recomputing over the ids the call may name — «the pool plus the board's seated ids, so a seated member who left the
  pool can still be cleared» (the module's header; A-M5's `appAvailabilityDoor.ts` `reverser` does roster ∪ seated).
- E8. The web's answer words: `app/components/jovenes/eventWrite.ts` (`writeMessage(status, body)`, a neutral module:
  the writer's Spanish refusal, else a known code's words from `CODE_WORDS`, else a plain line).
- E7. J1's body (`appJovenesBody.ts`) gives each meeting `token`, `rev`, `editsProgram` (the card's rule, a meeting
  still to come) and draws people as name/photo/`mine`, never an id.

## Decisions

### D1 — The planner read: `GET /api/app/v1/jovenes/planner?month=YYYY-MM`

`needs: { ministry: "jovenes", as: "planner" }`, then `rolloutAllows("jovenesEvents", access)` (404 otherwise, as J1).
`month` is parsed with `parseMonth(raw, today's month)` (a bad value is today's month, as the page). ONE meetings read:
`readMinistryEvents(access, { me, ministry: "jovenes", from, to, mode: "editor" })` for the month's `monthRange`, and
the people read: `readJovenesPeople({ awayFor: access, today })` when `isMinistryManager(access, "jovenes")`, else
`readJovenesPeople()` BARE. `MinistryEventReadUnavailable` → 503 J1's `appUnavailableResponse()` (the phone says J1's «No
pudimos leer las reuniones…»); a missing token key → 503 (appPeopleDoor's pattern); any other error → 500. No
`export const revalidate` (G1).

Why away days only for an ADMIN in J2a (A over B): ADR-0090's audience is an admin (everyone) and a leader (the members
of the groups they lead), and its own reasoning rejects «exposure without use» — it keeps the line off a leader's
read-only Saturday cards. In J2a a leader has no person picker at all (Sábados and «Programa» are admin-only, the group
sheet has no people; the class pickers are J2b). So J2a asks for days only for a reader who has a picker; J2b widens
the call to `awayFor: access` for leaders when «Clases» ships, in its own spec. The days cross in the read's FULL window
(today → +365, as the web), not trimmed to the month: the sheet's Fecha is free, and a trimmed list would show a moved
meeting's people as available (the people read's own rule: «no mark» must never mean «could not ask»).

The read lives in `app/utils/appJovenesPlannerRead.ts` (the two GETs, D1 and D3), the ONE file outside the planner page
that names `awayFor`: it joins `jovenesAwayCoverage`'s list (a), and that test's Jóvenes tree (b) widens to
`app/api/app/v1/jovenes/**` and `app/utils/appJovenes*`. ADR-0090 gets an addendum: the app's planner read is the
second reader, same gate (`plansInMinistry` + the admin condition above), `awayFor` = the gate's access.

### D2 — What crosses (the planner body)

```
{ month, title: { name, year }, lede: [{ text, strong }], today, prev, next,          // prev/next: shiftMonth ±1
  viewer: { isManager, canCreateGroup, led: [groupId], groups: [{ id, name }] },        // groups: JOVENES_GROUPS
  saturdays: [{ date, meetings: [Card] }],                                                 // saturdayRows
  groupMeetings: [Card],                                                                   // groupEvents (no classes)
  map: [{ date, audience, published }],                                                    // every month event, for MonthMap
  whatsapp: string,                                                                        // whatsappRoster(month, rows)
  people: [Person],
  newSaturday: SaturdayForm, newGroup: GroupForm,                                          // defaults on defaultDate
  classesHref }                                                                            // the web page, until J2b
Card = { token, rev, date, heading, published, time, arrival, place, notes, audience, kind,
         seats: [{ role, roleLabel, name, photo, mine }], saturdaySeats?: [{ role, label, names, face }],
         awayNames: [string],          // admins only: awayNames(people, assignedIds(e), e.date); [] otherwise
         createdByName: string|null,   // shared group meetings only, as the card
         createdByMe: boolean,         // createdById === me, for the editLosesAccess twin (the id never crosses)
         canEdit, editsProgram, form }  // form: SaturdayForm (whole-ministry) or GroupForm (groups), tokens for ids
Person = { token, name, groups: [groupId], away?: [date] }   // away: admins only (D1), the read's window
```

- **Never crosses:** a dotted `_id` (the UUID token only), any member id, `createdById`, `lesson`, a seat's or line's
  member id, any note of a marked day, a leader's view of anybody's days (D1).
- Tokens: `memberToken(key, "app-jovenes", id)` — a root of its own, so a token from another door never reverses here.
  `docs/SECRETS.md`'s `MCP_OAUTH_SECRET` rotation note gains this root (a rotation makes open planner screens reload).
- Every person slot of a form carries the STORED name beside the token for drawing D6's «(ya no está en Jóvenes)»:
  `picks.*.storedName`, `extra[].storedName` (from the seat with that `_key`), `LineForm.storedName/storedName2`
  (from the line's people, D3). The door accepts these keys and ignores them.
- `viewer.led` is `ledGroupsIn(access, "jovenes")` (ADR-0085); `Card.rev` may be null (the web then says «Recarga la
  página para editar esta reunión.»; the phone disables «Editar»/«Programa» on that card with the same words).
- `canEdit`: whole-ministry → `isManager` (the page's `canEdit`); groups → `canEditGroupEvent(e, viewer)`.
  `editsProgram`: `showsProgramEditor(e, isManager)` with NO date cut (the planner edits past months, as the web).
  Both are cosmetic; the writer decides (E2).
- `form` is `saturdayForm(e.date, e)` / `groupEventForm(e.date, viewer, e)` with every member id replaced by its token
  (`picks.*.member`, `extra[].member`). A person who left Jóvenes, or whose member document is gone, crosses as a token
  like anyone: the write door reverses over the stored meeting's people too (D4 step 2), so the web's keep-by-key holds
  on the phone exactly as on the web.
- `defaultDate` as the page: today when the month is this month, else the 1st.
- A person with no Jóvenes groups still crosses (the Saturday pickers list everyone in Jóvenes, as the web).

### D3 — The program read: `GET /api/app/v1/jovenes/meetings/[token]/program?date=YYYY-MM-DD`

The program editor opens on a FRESH read (the web uses the page's `rev`; a fresh one makes a 409 rarer). `needs:
{ ministry: "jovenes", as: "member" }` + rollout. `token` must be a lower-case v4 UUID and `date` an ISO day, else 404 `{ error: "gone" }` with no I/O.
ONE read: `readMinistryEvents(access, { from: date, to: date, mode: plansInMinistry(access) ? "editor" : "member" })`,
the row with `meetingToken(e._id) === token` (J1's helper; the door never spells the type, G1); none → 404
`{ error: "gone" }` (the phone: «La reunión cambió o ya no existe.» and a reload). `showsProgramEditor(e, isManager)`
false → 403 `{ error: "not_allowed", message: <the writer's programForbidden words, copied into the read module's own constant so it imports no writer> }` (NOT a bare 403: D5's table). People:
`readJovenesPeople()` BARE (as the web's meeting page, E4); the planner's sheet overlays its own `away` by token (D2),
so this door never asks for a day. Body: `{ token, rev, date, dayTitle, name, lines: [LineForm with tokens and
storedName/storedName2], speakers: [name], people: [Person without away], max: PROGRAM_MAX_LINES }` where `lines =
programForm(e.program, hasFixedProgram(e))` and `speakers` are the `comparte` seats' names (the web's line).

From J1's meeting screen the editor is offered by a new J1 body field `programEditable` = `showsProgramEditor(e,
isManager)` with NO date cut (the web's meeting page, `reunion/[token]/page.tsx`, has none); the card's
`editsProgram` keeps its cut (the web's card rule). J1's golden regenerates.

### D3b — One meeting by token: `GET /api/app/v1/jovenes/meetings/[token]?date=YYYY-MM-DD`

J1's meeting screen resolves a token in J1's list (member mode, today−21…+365, never a draft). The planner's cards are
editor mode and any month, and the web's meeting page reads in EDITOR mode for a planner «so an admin can fill a part of
a meeting that is not published yet» (`reunion/[token]/page.tsx`); J1's Non-scope deferred exactly this to J2. So:
`needs: { ministry: "jovenes", as: "member" }` + rollout; token and date shape-checked (else 404 `{ error: "gone" }`, no
I/O); ONE read `readMinistryEvents(access, { from: date, to: date, mode: plansInMinistry(access) ? "editor" : "member" })`
(the page's mode), the row with `meetingToken(e._id) === token`, else 404 `gone`; Saturday songs via `readSaturdaySets`
as J1; the answer is J1's OWN body shape (`buildJovenesBody([e], sets, { today, isManager, plans })`) holding that one
meeting, so the phone decodes it with J1's types and the part forms (`writableParts(…, { editsProgram, published })`)
and «Mi parte» saves (J1's PATCH, whose writer already admits `canWriteStored`) work unchanged on a draft. Everything J1's
D2 says never crosses still never crosses. When the planner opens a meeting (a card, «Llenar una parte por alguien
más»), the meeting screen is fed by this read; from J1's Inicio and Calendario it stays fed by J1's list.

### D4 — The write doors, and «the door builds the body»

| Door | `needs` | Writer |
|---|---|---|
| `POST /api/app/v1/jovenes/meetings` `{ token, kind: "saturday"\|"group", form }` | planner | `createMinistryEvent` |
| `PATCH /api/app/v1/jovenes/meetings/[token]` `{ rev, seenDate, kind, form }` | planner | `updateMinistryEvent` |
| `DELETE /api/app/v1/jovenes/meetings/[token]` `{ rev }` | planner | `deleteMinistryEvent` |
| `PATCH /api/app/v1/jovenes/meetings/[token]/program` `{ rev, seenDate, lines }` | member | `updateMinistryEventProgram` |

`seenDate` is the meeting's STORED date as the phone read it (the card's or D3's `date`, never the form's new date).

Each handler is `export const METHOD = withVerificationRunContext(handler)` with `requireAppSession` first (the W1
addendum shape, `appAuthStatic`), then rollout, then the door module `app/utils/appJovenesPlannerDoor.ts` (writes only;
the GETs live in `appJovenesPlannerRead.ts`, D1). Because the SR scan reads route sources and follows no import, the
door module joins `DELIVERY_CAPABLE_IMPORTS`, so EVERY handler in a route file importing it is wrapped — including D3's
GET, which shares `program/route.ts` with the PATCH. The door:

1. parses the request with a strict schema per `kind` (a `saturday` form must have the SaturdayForm keys and a `group`
   form the GroupForm keys, else 400 `invalid_body`; unknown keys refused except the display keys D2 names, which are
   dropped; strings capped at the writer's `LIMITS`; `kind` of a SaturdayForm ∈ {saturday, ministry}; `groups` ⊆ the
   registry; seat roles ∈ `SEAT_ROLES`; at most `LIMITS.seats` seats and `LIMITS.lines` lines; booleans typed);
2. reverses every person token with ONE reverser built over a fresh read of every `teamMembers` id ∪ (PATCH and
   program only) the member ids on the stored meeting as THIS reader reads it — `readMinistryEvents(access, { from:
   seenDate, to: seenDate, mode })` (mode as D3), the row whose `meetingToken` is the URL's. That is the module's own
   rule (E6) and keeps the web's keep-by-key for a person who left or was deleted. No such row → 409 `stale` (the
   meeting moved or went: the phone reloads). On the meeting PATCH the same row also guards the shape: a `saturday`
   form on a groups meeting, a `group` form on a whole-ministry one, or a row with a `lesson` (a class, J2b) → 400
   `invalid_body` — the writer would otherwise unset a class's lesson on a widened audience, the reason the web's
   `groupEvents` hides classes from its editor. The program door checks only that the row exists (it writes only
   `program`). A token that reverses to nobody → 400 `invalid_member`. A missing token
   key → 503;
3. runs the web's PROBLEM check (`saturdayProblem` / `groupEventProblem` with the viewer from the session's access,
   `ledGroupsIn`) → 400 `invalid_form` with its words; then builds the body with the web's OWN function —
   `saturdayBody` / `groupEventBody` / `programBody` — and adds `token` (create) or `_rev` (edit, delete, program). It
   never passes `lesson`, `announce`, or anything else the web's form cannot send;
4. calls the writer with `auth.session.sanityId` (as J1's part door) and translates the outcome by D5's table; the body
   never carries an `id`;
5. sends `effects.notices`/`effects.classNotices` in `after()` exactly as the web route (`sendMinistryEventNotices`,
   `sendClassNotices`), captured before the response. `maxDuration = 60`.

The phone also runs Swift twins of the two problem checks (golden cases, D9) so a person sees the words without a trip.

Why the door builds the body (A over B): B = the phone ports `saturdayBody`/`groupEventBody`/`programBody` to Swift.
Those three hold the rules that make a save safe (an empty column drops a seat; a stored part sends only its people so
`keepFilledParts` keeps the filled text; a lone second person; `meetingKind` on a non-Saturday). A Swift twin would be a
second definition that a later web change silently forks; the server functions are already tested, and the form is a
smaller, plainer wire than the body. The cost (the form shape is now a wire contract) is held by a golden (D9).

Pins: `serviceCommitCallers.test.ts`'s ministry-event pin gains `appJovenesPlannerDoor.ts` (the one direct importer of
the writers; the read module imports nothing from `ministryEventCommit.ts`), and the door module's own importers (the
four route files) join `PINNED_BEYOND_COMMIT` as `appMonthEditDoor`'s do; CLAUDE.md/AGENTS.md's ministryEvent sentence names the four app routes.

### D5 — Answers, concurrency and an unknown outcome

One answer table for the four write doors and D3 (J1's, extended). Every refusal body is `{ ok: false, error, message }`,
`message` from the web's own `writeMessage(status, body)` (E8), imported by the door so the phone has the web's words:

| Writer / door outcome | HTTP | `error` | Phone |
|---|---|---|---|
| 200 | 200 | — `{ ok: true, rev }` | toast, reload |
| 409 `already_created` (a create repeated) | 409 | `already_created` | the web's: close, «Esta reunión ya estaba creada. Ábrela de nuevo para ver cómo quedó.», reload — never «creada» |
| 409 stale / door's 409 | 409 | `stale` | close, «Alguien más cambió esta reunión. Ábrela de nuevo para ver los cambios.», reload |
| 404 from the writer or D3 | 404 | `gone` | close, «La reunión cambió o ya no existe.», reload |
| 403 «Tu acceso no está activo.» | 401 | `account_disabled` | J1's sign-out path, like every app door |
| any other writer 403 | 403 | `not_allowed` + message | the message in the sheet; never `lostAccess` |
| guard 401/403, rollout 404 | as J1 | J1's codes | J1's `lostAccess` / unavailable |
| 400 (writer code, `invalid_form`, `invalid_member`, `invalid_body`) | 400 | the code + message | the message in the sheet |
| a throw (Sanity, `assertToken`, the door's own reads) | 503 | `unknown` | below |
| the guard's own 503 before any write | 503 | J1's `temporarily_unavailable` | «No se guardó. Intenta de nuevo.» (nothing ran) |

- Create: the phone mints the UUID when the sheet opens and sends it LOWER-CASE (Swift's `uuidString` is upper-case;
  the door's schema accepts only `^[0-9a-f-]{36}$` v4). An unknown outcome freezes the form and offers «Intentar de
  nuevo» with the SAME token and the SAME frozen form; a repeat that answers `already_created` says so (above).
- Edit, delete, program: guarded by `rev`. An unknown outcome does NOT repeat: it reloads (the planner's month, or the
  meeting screen's source when the program editor was opened there; the same after a landed write) and says «No pudimos
  confirmar si se guardó. Revisa la reunión antes de intentarlo de nuevo.», with the sheet's text kept until the person
  closes it (a blind repeat would 409 anyway if the first landed).
- Delete asks twice («Borrar reunión» → «Sí, borrar»), as the web.

### D6 — Picking a person on the phone

One native picker sheet replaces `PersonSelect`: a search field, «Sin asignar», the people (name; «· no disponible»
in the availability colour on that date when `away` holds it; the planner only), and, where the web offers it,
«Escribir un nombre…» (Saturday seats only) which turns the row into a text field (60, one line, the web's help line
«Para quien no tiene cuenta en Jóvenes. No le aparece en su calendario.»). A stored person no longer in the list shows
as «<name> (ya no está en Jóvenes)» and stays chosen until changed. «No disponible ese día.» under a picked person.

### D7 — The phone's screens

- **Entry.** Inicio's «Planear» and the Jóvenes tab's toolbar open the native planner (J1 opened the web). Shown when
  the J1 body's `plans` is true (`plansInMinistry`, the flag J1 already sends for the web link).
- **Header.** Big month title (J1's Calendario style), year, ‹ › round buttons, the lede with its strong part.
  Pull to refresh. The section control «Sábados · Clases · Grupos» under it; the first section is «Sábados» for an
  admin and «Grupos» for a leader until J2b (the web starts leaders on «Clases», which the phone cannot show yet).
- **Sábados.** The month map then the cards (J1's card surface and date leaf; the three seats with faces; «Borrador»;
  the admin-only «No disponible: …» line; notes), «Sin reunión» outlines with «Crear» (admins), toolbar «Nueva reunión»
  (admins) and «Copiar para WhatsApp» (everyone in the planner; copies `whatsapp`, toast «Rol copiado. Pégalo en
  WhatsApp.»). A card's buttons: «Editar» and «Programa» (admins), as the web.
- **The Saturday sheet.** Native date and time pickers (Hora and Llegada optional: a «Sin hora» toggle clears one),
  Qué (80), Lugar (120, one line), the four picks, Notas (2000), «Publicada · La ven todos los pastores», «Ya hay una
  reunión ese día…» on a new meeting whose date has one, Borrar/Cancelar/Guardar. Toast «Reunión creada/guardada» +
  « para el sábado …» when it lands in another month, then the planner moves to that month (the web's push).
- **Grupos.** The month map, the group cards (audience chips, «Creada por …» on a shared one, «Editar» where `canEdit`),
  the empty state «No hay reuniones de grupo este mes.», «Nueva reunión» when `canCreateGroup`. The sheet: Fecha, Hora,
  Qué, Lugar, Grupos as five toggles with their monogram colours, the shared note, Notas, «Publicada · La ven los
  pastores del grupo», the warning when `editLosesAccess` (Swift twin, golden), Borrar, Guardar.
- **Program editor** (a sheet, from a Saturday card or from J1's meeting screen where `programEditable`, D3): the web's two
  sections, reorder by ↑/↓ buttons (free lines only; parts keep the table's order), remove, «Agregar línea» to `max`,
  «Guardar programa», the same-person-twice check («Oración: elige a dos personas distintas, o deja la segunda sin
  asignar.»). «Llenar una parte por alguien más» opens J1's meeting screen for that token.
- **Clases** until J2b: «Las clases del grupo llegan pronto a la app. Mientras, ábrelas en la web.» + «Abrir en la web»
  (`classesHref` in J1's `SafariSheet`).
- Dark and light, Dynamic Type, VoiceOver labels from the web's `aria-label`s.

### D8 — Data life

The planner keeps the open month in a `@MainActor @Observable` controller (J1's pattern: `loadIfNeeded`, `reload`,
`refreshIfStale` at 300 s or a new CDMX day, scene-phase refresh). After any landed write: reload the month. Answers
follow D5's table: only the GUARD's 401/403 and the rollout 404 take J1's `lostAccess`/unavailable path; a writer's
`not_allowed` stays in the sheet. Nothing is cached on disk.

### D9 — Contract and guards

- Golden `native/contract/jovenes-planner-bodies.json` (`UPDATE_JOVENES_PLANNER_CONTRACT=1`): a planner body built by
  `appJovenesPlannerBody.ts` from fixtures (admin and leader viewers; a draft; a shared meeting created by the
  viewer and by someone else; a seat, an `extra` seat and a program line holding a person who left Jóvenes and one whose
  member document is gone, each kept through a PATCH; away for an admin across months, none for a leader), the program-read body, and FORM → BODY cases run through the door's builder; decoded by
  `JovenesPlannerTests.swift`. A second golden `jovenes-planner-cases.json`: `saturdayProblem`, `groupEventProblem`,
  `editLosesAccess`, the program twice-check, `isSaturday`, from the TS functions, asserted by Swift.
- Server tests: each door's guard order (401, 403 level, 404 rollout, 400 schema, 400 unknown token, the writer's
  outcomes mapped by D5's table row by row (incl. inactive → 401 `account_disabled`, other 403 → `not_allowed`, a throw
  → 503, `already_created` → 409), the 200 shape with no id), the reverser over roster ∪ stored people (a stored
  person outside the roster reverses; a stranger token does not; no stored row → 409), a `kind`/form mismatch → 400,
  that no body field carries a member id or a dotted id (a scan of every string in the golden against the fixture ids),
  that `away` crosses only to an admin, that notices are handed to `after()`, D3b (an admin opens a draft; a non-planner
  gets 404 `gone` for it; the body is J1's shape), the PATCH refusals for a class row and a kind/audience mismatch.
- Pins: `appAuthStatic` (literal `needs`, wrapped handlers), `routeMatcher.test.ts` PUBLIC_ROUTES (the new paths: planner, meetings, meetings/[token], …/program),
  `ministryEventCoverage` G1 (no `revalidate` in the files importing the reader; no file spells the type),
  `serviceCommitCallers` (the door module), `jovenesAwayCoverage` (a) gains `appJovenesPlannerRead.ts` and (b)'s tree
  widens (D1), `srVerificationRunContext` (`DELIVERY_CAPABLE_IMPORTS` gains the door module, D4).

### D10 — Docs in the same delivery

ADR-0091 J2a addendum; ADR-0090 addendum (D1); CLAUDE.md + AGENTS.md + `project-rules.md` (the ministryEvent writer
callers, the away-days sentence); `docs/SECRETS.md` (the new token root, D2); `docs/MOBILE.md` row; `docs/API_REFERENCE.md` rows; J1 spec's D9 note «replaced by
J2a for Planear and the program editor».

## What is NOT protected, on purpose

- An admin's phone holds everyone's marked days (dates only, a year ahead) in memory while the planner is open, as the
  web page does.
- The WhatsApp text includes drafts (the web's choice: it is what the admin is about to send).

## Acceptance (Frank, after TestFlight)

1. «Planear» opens natively; the month, lede, map and cards match `/jovenes/admin` for the same month.
2. Create a test Saturday meeting as a draft on a future month with a typed name, see it on the web, edit it, add two
   program lines and a person on «Oración», see them on the web, delete it.
3. «Copiar para WhatsApp» pastes the same text as the web's button.
4. As a leader (or impersonating one on the web for comparison): «Grupos» shows only what the web shows; create, edit
   and delete a draft group meeting.
5. The encargado of a published Saturday opens «Editar el programa» from the meeting screen natively.
6. From a DRAFT Saturday card, «Llenar una parte por alguien más» opens the meeting natively and a part saves.
7. As an admin, a person who marked the meeting's day shows «no disponible» in the picker, as on the web.

## Amendments after approval (NOT covered by the approval)

From the two approving rounds' non-blocking notes:

- A1. D4 step 2: when the door holds the fresh row (PATCH, program) and its `rev` differs from the body's, answer 409
  `stale` FIRST, before reversing tokens or checking the shape, so a changed meeting reads as «cambió», as on the web.
- A2. Non-scope corrected: only the meeting PATCH refuses a class row. DELETE and the program door behave as the web's
  own routes on a class (the writer decides W3; DELETE's `after()` sends `classNotices`, tested). The phone never shows
  a class in J2a.
- A3. D5 catch-all: any other status, a timeout, a lost answer or an undecodable 2xx is `unknown` (J1's default).
- A4. Refusal shapes: the decoder reads `error` and an optional `message`; J1's guard/rollout bodies are bare
  `{ error }`. D3/D3b's 404 is `{ ok: false, error: "gone" }`.
- A5. The phone's own words win for `stale`, `gone` and `already_created` (D5's table); `message` is shown for the rest.
- A6. D3 and D3b also answer 503 without the token key (D3) and `appUnavailableResponse()` on a read failure (both,
  like D1; never `unknown`, which is a write's). Both GETs live in `appJovenesPlannerRead.ts`.
- A7. D3/D3b read the exact `date` with no floor (the planner edits past months); stated in the ADR-0091 addendum.
- A8. The «Programa» button on a planner card keys on `viewer.isManager` (the web's `canEdit`); `editsProgram` is not
  used on planner cards. J1's meeting screen uses `programEditable` (D3).
- A9. A null stored name reads «Persona anterior (ya no está en Jóvenes)», as the web.
- A10. The door's schema caps strings AFTER trimming (or leaves length to the writer); it never refuses what the web
  accepts. A keyed part line's `note`/`music`/`helpers` are ignored by the schema (`programBody` drops them), so an
  over-limit stored value never makes a meeting unsavable from the phone.
- A11. `awayNames` is computed for Saturday (whole-ministry) cards only, as the web.
- A12. D7's «swipe-free month menu» is dropped: the month moves by the ‹ › arrows only (the web's control). D1 answers
  through `jsonNoStore`. D10 adds `docs/ROUTES.md` if it names the audience. The planner GET's guard 403 for a demoted
  leader takes J1's `lostAccess`, which lands on Jóvenes' Inicio (checked in the implementation).
- A13. (Implementation.) The program read also carries `parts: [{part, people, filled}]` — each part line's spec
  from `ministryParts.ts` and what its responsable already filled, in the web's words (`musicChip`, «Apoyan: …») —
  so the phone keeps no copy of the parts table; the planner viewer's groups carry their `monogram` (ADR-0086); the
  golden gains a shared junta in December (only the contract block sees it) so a group card is decoded. The program
  editor opened from a planner card uses the planner's people (an admin's marks, as in the web's Planear); opened
  from a meeting's page, the program read's people (no marks, as on the web). The by-token meeting read and J1's
  `JovenesLoad` gain a `gone` outcome so a meeting that vanished says so instead of a skeleton. D2's `Card` ships
  `seats`/`saturdaySeats` as one `columns` list (`[{role, label, faces}]`, the web card's own columns) and drops
  `editsProgram`: every whole-ministry card a planner sees offers «Programa» to an admin, as the web's Planear does,
  and the program read's 403 `not_allowed` is the rule (`docs/API_REFERENCE.md` lists the shipped shape).
- A14. (Review.) D5's row «the door's own reads → 503 `unknown`» is replaced: a failed read the door makes BEFORE
  the writer runs (the member ids, the stored meeting, the token key) answers 503 `temporarily_unavailable`, which
  the phone reads as `notRun` (nothing ran, «Guardar» stays on). Only a writer that threw is 503 `unknown`. Also:
  a card with a null `rev` disables «Editar»/«Programa» with the phone's words «Recarga el planeador para editar
  esta reunión.» (the web's «Recarga la página…» names a page the phone has not); only a 400 is `refused` (A3's
  «any other status» → `unknown` holds for 405/413/429); an `already_created` repeat moves to the meeting's month
  like a fresh save; closing a frozen create rereads the month.
