# Native «Planear Jóvenes» and the program editor (J2a)

Status: DRAFT. Author: the native-app thread, 2026-12-10. Review log: `2026-12-10-native-jovenes-planner-design-review-log.md`.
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
| `ProgramEditor` | «Partes de la reunión» (each part's one or two people, «Ya llenó: …», Plática's speakers line, «Llenar una parte por alguien más →»), «Otros momentos» (free lines: Qué, Quién, Nota; up/down/remove; «Agregar línea» to 20), «Guardar programa» | all of it; «Llenar … por alguien más» opens J1's native meeting screen |

## Risk tier

**Critical.** (1) The phone becomes a client of four production writers in `ministryEventCommit.ts` —
`createMinistryEvent`, `updateMinistryEvent`, `deleteMinistryEvent`, `updateMinistryEventProgram` — which write whole
`seats`/`program` arrays and owe emails (ADR-0089). (2) A Jóvenes group is a security boundary (ADR-0081): the planner
reads in EDITOR mode (drafts, every group for an admin), and the response decides what crosses. (3) ADR-0090: the days a
pastor marked reach ONE page today; this slice adds the app's planner door as the second reader. Two sequential fresh
approvals on unchanged bytes.

## Non-scope

- J2b «Clases del grupo» (above). The doors of this spec forward a class's fields untouched (D4) but the phone sends none.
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
- E6. Person tokens: `memberToken(key, root, id)` / `memberTokens` (`app/mcp/monthProposals/memberTokens.ts`), HMAC
  under `MEMBER_TOKEN_KEY`, reversed by the door over a fresh read of member ids (N-PE1's `appPeopleDoor.ts`,
  A-M5's `appAvailabilityDoor.ts`).
- E7. J1's body (`appJovenesBody.ts`) gives each meeting `token`, `rev`, `editsProgram` (the card's rule, a meeting
  still to come) and draws people as name/photo/`mine`, never an id.

## Decisions

### D1 — The planner read: `GET /api/app/v1/jovenes/planner?month=YYYY-MM`

`needs: { ministry: "jovenes", as: "planner" }`, then `rolloutAllows("jovenesEvents", access)` (404 otherwise, as J1).
`month` is parsed with `parseMonth(raw, today's month)` (a bad value is today's month, as the page). ONE meetings read:
`readMinistryEvents(access, { me, ministry: "jovenes", from, to, mode: "editor" })` for the month's `monthRange`, and
the people read `readJovenesPeople({ awayFor: access, today })`. `MinistryEventReadUnavailable` → 503
`{ error: "unavailable" }` (the phone says J1's «No pudimos leer las reuniones…»); any other error → 500. No
`export const revalidate` (G1). The file joins `jovenesAwayCoverage`'s list (a) and ADR-0090 gets an addendum: the
app's planner door is the second page-equivalent, same gate (`plansInMinistry`), same `awayFor` = the gate's access.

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
         canEdit, editsProgram, form }  // form: SaturdayForm (whole-ministry) or GroupForm (groups), tokens for ids
Person = { token, name, groups: [groupId], away?: [date] }   // away: only dates INSIDE this month, only if visible
```

- **Never crosses:** a dotted `_id` (the UUID token only), any member id, `createdById`, `lesson`, a seat's or line's
  member id, a person's away dates outside the month, any note of a marked day.
- Tokens: `memberToken(key, "app-jovenes", id)` — a root of its own, so a token from another door never reverses here.
- `canEdit`: whole-ministry → `isManager` (the page's `canEdit`); groups → `canEditGroupEvent(e, viewer)`.
  `editsProgram`: `showsProgramEditor(e, isManager)` with NO date cut (the planner edits past months, as the web).
  Both are cosmetic; the writer decides (E2).
- `form` is `saturdayForm(e.date, e)` / `groupEventForm(e.date, viewer, e)` with every member id replaced by its token
  (`picks.*.member`, `extra[].member`). A seat whose member id is no longer a member document at all (deleted) crosses
  as `member: null, gone: true` with its key, so a save keeps the seat out (the web keeps such a seat only while its
  key is sent with the dead id; the phone cannot send an id). Said in the form: «Persona anterior (ya no existe)».
- `defaultDate` as the page: today when the month is this month, else the 1st.
- A person with no Jóvenes groups still crosses (the Saturday pickers list everyone in Jóvenes, as the web).

### D3 — The program read: `GET /api/app/v1/jovenes/meetings/[token]/program?date=YYYY-MM-DD`

The program editor opens on a FRESH read (the web uses the page's `rev`; a fresh one makes a 409 rarer). `needs:
{ ministry: "jovenes", as: "member" }` + rollout. `token` must be a v4 UUID and `date` an ISO day, else 404 with no I/O.
ONE read: `readMinistryEvents(access, { from: date, to: date, mode: plansInMinistry(access) ? "editor" : "member" })`,
the row whose id is `ministryEvent.<token>`; none → 404 `{ error: "not_found" }` (the phone: «La reunión cambió o ya no
existe. Recarga.»). `showsProgramEditor(e, isManager)` false → 403 `{ error: EVENT_ERROR.programForbidden }`. People:
`readJovenesPeople()` BARE (as the web's meeting page, E4); the planner's sheet overlays its own `away` by token (D2),
so this door never asks for a day. Body: `{ token, rev, date, dayTitle, name, lines: [LineForm with tokens], speakers:
[name], people: [Person without away], max: PROGRAM_MAX_LINES, meetingOpens }` where `lines =
programForm(e.program, hasFixedProgram(e))` and `speakers` are the `comparte` seats' names (the web's line).

### D4 — The write doors, and «the door builds the body»

| Door | `needs` | Writer |
|---|---|---|
| `POST /api/app/v1/jovenes/meetings` `{ token, kind: "saturday"\|"group", form }` | planner | `createMinistryEvent` |
| `PATCH /api/app/v1/jovenes/meetings/[token]` `{ rev, kind, form }` | planner | `updateMinistryEvent` |
| `DELETE /api/app/v1/jovenes/meetings/[token]` `{ rev }` | planner | `deleteMinistryEvent` |
| `PATCH /api/app/v1/jovenes/meetings/[token]/program` `{ rev, lines }` | member | `updateMinistryEventProgram` |

Each is `export const METHOD = withVerificationRunContext(handler)` with `requireAppSession` first (the W1 addendum
shape, `appAuthStatic`), then rollout, then the door module `appJovenesPlannerDoor.ts`. The door:

1. parses the phone's FORM with a strict schema (unknown keys refused, strings capped at the writer's `LIMITS`, booleans
   typed, `groups` ⊆ the registry, at most `LIMITS.seats` extra seats and `LIMITS.lines` lines) → 400 `invalid_body`;
2. reverses every person token over ONE fresh read of every `teamMembers` id (`memberTokens(key, "app-jovenes", ids)`);
   a token that reverses to nothing → 400 `{ error: "invalid_member" }` (the writer's own code, so the phone has one
   message: «Una de las personas ya no está en Jóvenes. Elige a alguien más.»);
3. builds the body with the web's OWN function — `saturdayBody` / `groupEventBody` / `programBody` — and adds `token`
   (create) or `_rev` (edit, delete, program). It never passes `lesson`, `announce`, `kind` on a group form, or anything
   else the web's form cannot send;
4. calls the writer with `auth.session.sanityId` (as J1's part door), and translates the outcome: 200 → `{ ok: true, rev }`
   (no id); a refusal → the writer's status and `error` verbatim (its Spanish words or its code), never an `id`;
   `409 already_created` → 200 `{ ok: true, rev: null, repeated: true }` (the token is the phone's; only a reader gets
   that answer, E2);
5. sends `effects.notices`/`effects.classNotices` in `after()` exactly as the web route (`sendMinistryEventNotices`,
   `sendClassNotices`), captured before the response. `maxDuration = 60`.

The PROBLEM checks (`saturdayProblem`, `groupEventProblem`) run in the door before step 3 → 400 `{ error: <words> }`,
and the phone runs Swift twins of the same checks first (golden cases, D9) so a person sees the words without a trip.

Why the door builds the body (A over B): B = the phone ports `saturdayBody`/`groupEventBody`/`programBody` to Swift.
Those three hold the rules that make a save safe (an empty column drops a seat; a stored part sends only its people so
`keepFilledParts` keeps the filled text; a lone second person; `meetingKind` on a non-Saturday). A Swift twin would be a
second definition that a later web change silently forks; the server functions are already tested, and the form is a
smaller, plainer wire than the body. The cost (the form shape is now a wire contract) is held by a golden (D9).

`serviceCommitCallers.test.ts`'s ministry-event pin gains the four app routes; CLAUDE.md/AGENTS.md's ministryEvent
sentence names them.

### D5 — Concurrency and an unknown outcome

- Create: the phone mints the UUID when the sheet opens and keeps it for every retry of that sheet → a repeat lands
  as `repeated: true`. An unknown outcome (network cut after send) offers «Intentar de nuevo» with the SAME token.
- Edit, delete, program: guarded by `rev`. A 409 closes the sheet with J1's words «Alguien más cambió esta reunión.
  Ábrela de nuevo para ver los cambios.» and reloads (the web's behaviour). An unknown outcome does NOT repeat: it
  reloads the month and says «No pudimos confirmar si se guardó. Revisa la reunión antes de intentarlo de nuevo.»,
  with the sheet's text kept until the person closes it (a blind repeat would 409 anyway if the first landed).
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
- **Program editor** (a sheet, from a Saturday card or from J1's meeting screen where `editsProgram`): the web's two
  sections, reorder by ↑/↓ buttons (free lines only; parts keep the table's order), remove, «Agregar línea» to `max`,
  «Guardar programa», the same-person-twice check («Oración: elige a dos personas distintas, o deja la segunda sin
  asignar.»). «Llenar una parte por alguien más» opens J1's meeting screen for that token.
- **Clases** until J2b: «Las clases del grupo llegan pronto a la app. Mientras, ábrelas en la web.» + «Abrir en la web»
  (`classesHref` in J1's `SafariSheet`).
- Dark and light, Dynamic Type, VoiceOver labels from the web's `aria-label`s.

### D8 — Data life

The planner keeps the open month in a `@MainActor @Observable` controller (J1's pattern: `loadIfNeeded`, `reload`,
`refreshIfStale` at 300 s or a new CDMX day, scene-phase refresh). After any landed write: reload the month. A 401/403
from any planner door → J1's `lostAccess` path. Nothing is cached on disk.

### D9 — Contract and guards

- Golden `native/contract/jovenes-planner-bodies.json` (`UPDATE_JOVENES_PLANNER_CONTRACT=1`): a planner body built by
  `appJovenesPlannerBody.ts` from fixtures (admin and leader viewers; a draft; a shared meeting; a gone person; away
  inside and outside the month), the program-read body, and FORM → BODY cases run through the door's builder; decoded by
  `JovenesPlannerTests.swift`. A second golden `jovenes-planner-cases.json`: `saturdayProblem`, `groupEventProblem`,
  `editLosesAccess`, the program twice-check, `isSaturday`, from the TS functions, asserted by Swift.
- Server tests: each door's guard order (401, 403 level, 404 rollout, 400 schema, 400 unknown token, the writer's
  refusals verbatim, 200 shape with no id), that no body field carries a member id or a dotted id (a scan of every
  string in the golden against the fixture ids), that `away` holds only the month's dates and only for visible people,
  `repeated` on `already_created`, and that notices are handed to `after()`.
- Pins: `appAuthStatic` (literal `needs`, wrapped handlers), `routeMatcher.test.ts` PUBLIC_ROUTES (four new paths),
  `ministryEventCoverage` G1 (no `revalidate` in the files importing the reader), `serviceCommitCallers`,
  `jovenesAwayCoverage` (a) gains the planner door, `srVerificationRunContext`.

### D10 — Docs in the same delivery

ADR-0091 J2a addendum; ADR-0090 addendum (D1); CLAUDE.md + AGENTS.md + `project-rules.md` (the ministryEvent writer
callers, the away-days sentence); `docs/MOBILE.md` row; `docs/API_REFERENCE.md` rows; J1 spec's D9 note «replaced by
J2a for Planear and the program editor».

## What is NOT protected, on purpose

- The away days of a group's members reach a LEADER's phone for the month on screen (ADR-0090's audience, unchanged):
  the phone holds them in memory only.
- A seat holding a deleted member cannot be kept by a phone save (D2): the person sees it and picks someone.
- The WhatsApp text includes drafts (the web's choice: it is what the admin is about to send).

## Acceptance (Frank, after TestFlight)

1. «Planear» opens natively; the month, lede, map and cards match `/jovenes/admin` for the same month.
2. Create a test Saturday meeting as a draft on a future month with a typed name, see it on the web, edit it, add two
   program lines and a person on «Oración», see them on the web, delete it.
3. «Copiar para WhatsApp» pastes the same text as the web's button.
4. As a leader (or impersonating one on the web for comparison): «Grupos» shows only what the web shows; create, edit
   and delete a draft group meeting.
5. The encargado of a published Saturday opens «Editar el programa» from the meeting screen natively.
