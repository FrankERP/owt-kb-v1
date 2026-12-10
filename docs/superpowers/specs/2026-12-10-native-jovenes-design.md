# Native «Jóvenes» for the pastors: Inicio, Calendario, a meeting and «Mi parte» (J1)

Status: APPROVED (rounds 3 + 4 on `2fb02042`; amendments A1–A20 below are NOT covered). Author: the native-app
thread, 2026-12-10. Review log: `2026-12-10-native-jovenes-design-review-log.md`.
Plan: native app plan (ADR-0091), phase 4 «Jóvenes (pastores): Inicio, calendario, reunión y "Mi parte";
mismo trato que Alabanza; solo lo que hoy ve cada pastor». Follows N-PE1 (Personas). Parity rule (Frank
2026-12-05): each native slice has the web's full functionality and an equal-or-better design.

## Requirement

Frank, 2026-12-10 01:15Z: «Pero faltan cosas en el perfil, no? Y en admin también? Aún faltan muchas cosas que
hay en la web». The order he accepted at 01:18Z («Ese orden está bien»): Perfil, Canciones, Servicios,
Actividad, Personas (all five in production 2026-12-10), **then Jóvenes**, then Kids, then Android.

The plan doc splits Jóvenes in two: what every pastor has (this slice, J1) and «Planear» with its
administration (J2, next). What the web gives a pastor, re-checked on `760fb023`:

| Web (where) | What it does | iPhone today |
|---|---|---|
| `/jovenes` «Inicio» (`app/(client)/jovenes/page.tsx`, `JovenesHome.tsx`, `jovenesHomeModel.ts`) | title, lede «N reuniones por venir · te toca el sábado 14 de noviembre»; buttons «Disponibilidad» (everyone) and «Planear» (planners); «Próxima reunión» open and lit; «Te toca» (count = every turn ahead, up to 3 listed); «Lo que sigue» (3 folded cards); «Ver el calendario · N reuniones más»; «Reunión anterior» (21 days back) | nothing: a Jóvenes-only pastor signs in to «Los servicios de Alabanza aparecen aquí cuando formas parte del equipo.» |
| `/jovenes/calendario` (`MeetingList.tsx`, `MonthBoard.tsx`, `jovenesMeetingList.ts`, `jovenesCalendarModel.ts`) | every meeting from today to +365 days; «Lista» (folded cards under their month, with counts) and «Mes» (a month grid, a dot per audience in its group colour, green for the reader's days, the picked day's cards under it); filters «Todas», «Me toca», one per audience with counts (only from 4 meetings, only when there is a choice) | — |
| `/jovenes/reunion/[token]` (`reunion/[token]/page.tsx`, `PartForm.tsx`) | one meeting: date tile, heading, day, time/arrival/place, audience chips, «Borrador», countdown, «Tú · …»; «Tu parte»/«Tus partes» (the forms, open); «La reunión» (team, program, notes); «Llenar por alguien más» for whoever edits the program; the program editor for those | — |
| A card's body (`MeetingBody.tsx`, `calendarMinistry.ts` `jovenesDayEntry`) | the team as faces with role labels («Tú · Frank» green, «+ foto» on your own face without a photo); the program as numbered steps: Alabanza with that Saturday's published songs and keys («Setlist por definir»), the four fixed parts with their one or two people, note, «Apoyan:», music chip, and «Llenar mi parte →»/«Editar mi parte →» on your own; free lines; the meeting's notes | — |
| «Mi parte» (`PartForm.tsx` → `PATCH /api/ministries/jovenes/events/[token]/parts/[part]`) | the part's ask, «Música» (two options, with «Al guardar se le avisa a quien organiza al equipo de alabanza. Tú no eliges quién toca.»), the note (300, counter), «Jóvenes que apoyan (opcional)» (120); «Guardar mi parte»; a 409 keeps the text and asks to look and save again | — |
| «Disponibilidad» (`JOVENES_AVAILABILITY_HREF`, the member's own calendar shared by every ministry) | mark the days you cannot | **already there**: M-D1 «Mi disponibilidad» (any active member, `needs: "self"`) |

## Risk tier

**Critical.** Two reasons, each enough on its own. (1) A Jóvenes group is a security boundary (ADR-0081): a
group's meetings are kept from another group ONLY by the GROQ in `ministryEventReads.ts`, and this slice puts a
second surface on that read — a 90-day bearer-token client — whose response shape decides what crosses (member
ids, drafts, another group's meetings). (2) The phone becomes a client of a production writer
(`updateMinistryEventPart` in `ministryEventCommit.ts`, which rewrites a meeting's whole `program` array and
owes emails). Two sequential fresh approvals on unchanged bytes, review log beside this file.

## Non-scope

- «Planear Jóvenes» (Saturday roster, groups' calendars, «Clases del grupo», shift/swap, create/edit/delete a
  meeting) and the program editor: slice J2. Until it ships, the phone offers «Planear» and «Editar el programa»
  as links that open the web page (D9).
- Push for Jóvenes (the emails keep doing their job; push reaches worship notices only, N-P1).
- Opening the app from the «Te toca» email's link (universal links for non-auth paths): later.
- Classes (`lesson`): the member pages draw nothing of a lesson today, and neither will the phone.
- The meeting page's wider window: the web's page opens a meeting from today − 30 with no upper bound; the phone
  shows today − 21 … today + 365 (one read, D1). With no deep link into the app, only a meeting 22–30 days back or
  more than a year ahead is out of the phone's reach. J2 (and any future deep link) brings a by-token read with the
  page's own window; it must not inherit this list's.
- A Jóvenes admin opening ANOTHER group's published meeting: the web's meeting page reads in editor mode («all») for
  an admin; the phone's member-mode list shows an admin only their own groups' and the whole ministry's meetings
  (as the web's Inicio and Calendario do). J2's planner covers every group.
- Filling a part of a DRAFT meeting (the web's meeting page in editor mode for a planner, reached only from the
  planner's program editor): J2, with the planner.
- The program editor itself. Note: on the web it is not only a planner's tool; the encargado or apoyo of a
  whole-ministry meeting has it on the cards and the meeting page. Until J2 those pastors get a link to the web
  page (D9), which may ask them to sign in there. Frank is told this in the slice's reply; J2 is the next slice.
- Oasis Kids, Android.

## Evidence (repository premises, verified 2026-12-10 on `760fb023`)

- E1. `readMinistryEvents(access, { me, ministry, from, to, mode })` (`app/utils/ministryEventReads.ts`) is the
  ONE reader. Member mode: `published == true` and (whole ministry, or an audience group the reader is IN, passed
  as `$groups`). Editor mode adds drafts (admins all; a leader the drafts of groups they LEAD). Throws
  `MinistryEventReadUnavailable` without `SANITY_API_READ_TOKEN`. Its view carries `_id` (dotted
  `ministryEvent.<uuid>`), `rev`, `createdById`, and every seat's/line's `memberId`/`member2Id`. The web keeps
  `rev`, `createdById` and the member ids off the cards (`meetingItems.tsx`: «Only what a card draws crosses to the
  browser»; a form gets `rev`, the program editor everything); the dotted `_id` does reach the cards
  (`MeetingCardEvent`, `entry.id`). The phone is stricter: the UUID token only (D2).
- E2. `ministryEventCoverage.test.ts` (G1): only seven listed files may name the token `ministryEvent` or
  `MINISTRY_EVENT_TYPE` in code (import specifiers blanked, comments stripped); a file that imports the reader may
  not contain `unstable_cache`, `"use cache"`, `cacheLife` or `export const revalidate`; nothing under
  `app/mcp/**` or the admin assistant imports the reader or the writer. The scan reads `git ls-files`.
- E3. The three member pages: rollout first (`rolloutAllows("jovenesEvents", access)` → `notFound()`; stage is
  `"all"` today, `app/utils/rollout.ts`), then `requireMinistryMember("jovenes")`. Inicio reads member mode from
  `today − 21` (`HOME_LOOKBACK_DAYS`) to `today + 365` (`JOVENES_HORIZON_DAYS`); the Calendario from `today`; the
  meeting page from `today − 30` (`MEETING_PAGE_BACK_DAYS`) with NO upper bound, in EDITOR mode for planners
  (`plansInMinistry`), so a planner opens a draft there.
- E4. The cards' data: `jovenesDayEntry(e, songs)` (`calendarMinistry.ts`) → seats `{key, label, name, photo,
  mine}` and program steps (Alabanza first on a Saturday, `hasFixedProgram`; parts from `partViews`; then
  `freeLines`), each step `{key, label, name, photo, mine, note, part?, people?, music? (chip words), helpers?,
  songs?, pending?}`; a free line's person only when it has a member. `mySeats({ jovenes: entry }, "")` = the
  reader's labels. `readSaturdaySets(dates)` (`jovenesWorshipSet.ts`) = published Saturday setlists as `{title,
  key}` only; a failed read answers an empty map.
- E5. The forms: `writableParts(partViews(e), { editsProgram, published })` with `editsProgram =
  showsProgramEditor(e, isManager)` (`jovenesPlannerModel.ts`: a Jóvenes manager, or the encargado/apoyo of a
  whole-ministry meeting). `PartForm` sends `{ _rev, note: trimmed|null, music? (only a part with music),
  helpers? (only a part with helpers) }`; it holds the revision it loaded with, keeps the typed text on a 409
  (`stale`), and the next save uses the newer revision once the page refreshed.
- E6. `updateMinistryEventPart(actorId, ministry, token, part, raw)` (`ministryEventCommit.ts` ~916): 404 with no
  I/O for an unknown ministry, a non-UUIDv4 token or an unknown part; 400 `invalid_body`, `rev_required`,
  `invalid_part`, `nothing_to_update`, `invalid_program` (a 21st line); fresh actor (`fetchMemberAccessFresh`;
  inactive 403 «Tu acceso no está activo.»); stored row read by id; not readable → 404 «Ese evento no existe.»;
  not (writer of the stored event, program seat holder, or that part's responsable on a meeting they read as a
  member) → 403 «No puedes editar esta parte.»; `stored._rev !== _rev` → 409 «Alguien más cambió este evento;
  recarga.»; writes ONLY `program` = the stored items with one line changed or one appended, under
  `ifRevisionId`; a revision conflict at commit → 409. Success `{ ok: true, id, rev }` (the dotted id) with
  `effects.notices` (`noticesFor`: only a music change can owe one).
- E7. The web route (`app/api/ministries/[ministry]/events/[token]/parts/[part]/route.ts`): `export const PATCH =
  withVerificationRunContext(patchHandler)`, `maxDuration = 60`, session → `eventRouteGate` (rollout, 404) →
  writer → `after(() => sendMinistryEventNotices(notices))` → `NextResponse.json(outcome.body, { status })`.
- E8. App doors: `requireAppSession(request, { needs })` first, literal `needs` (`appAuthStatic.test.ts`); the
  level `{ ministry: "jovenes", as: "member" }` exists (`app/appAuth/levels.ts`) and passes a super-admin
  (`isMinistryMember`). The session's `access` is the 30 s cached snapshot; writers read fresh.
- E9. iPhone: `MainTabs` (`RootView.swift`) shows Inicio, Biblioteca (worship or super-admin) and Admin
  (admin/super-admin); one destination draws no tab bar. Inicio's `.notInWorship` state is the sentence above.
  `MyAvailabilityScreen` exists and is pushed on Inicio's stack (`Route.myAvailability`); the profile's «Mi
  disponibilidad» row brings Inicio forward (`myAvailabilityRequests` → `tab = .home`).
- E10. Group colours: `brand.css` `--group-<id>-rgb` (dark 248–252, light 573–577); whole ministry = accent;
  unknown id = neutral (`jovenesGroupStyle.ts`); a group's chip carries its monogram (`groupMonogram`).

## Decisions

### D1 — The read door: `GET /api/app/v1/jovenes`

New `app/api/app/v1/jovenes/route.ts`, `export const dynamic = "force-dynamic"`, **no** `export const revalidate`
(G1 forbids it in a reader's importer). `GET`'s first statement is `requireAppSession(request, { needs: {
ministry: "jovenes", as: "member" } })`. Then, in `app/utils/appJovenesDoor.ts`:

1. Rollout: `rolloutAllows("jovenesEvents", auth.session.access)` false → 404 `{ error: "not_found" }`, before
   any read (parity with the pages' `notFound()`).
2. `today` = CDMX. ONE read: `readMinistryEvents(access, { me: sanityId, ministry: "jovenes", from: today − 21,
   to: today + 365, mode: "member" })` — Inicio's window, which contains the Calendario's. `MinistryEventReadUnavailable`
   → `appUnavailableResponse()` (503, the phone says «No pudimos leer las reuniones…», never «no meetings»); any
   other throw → 503 too (logged without the body).
3. `readSaturdaySets` over the Saturday meetings' dates (its own failure = no songs, E4).
4. The pure builder `buildJovenesBody(events, sets, { today, isManager, plans })` (in `appJovenesBody.ts`, neutral,
   no server import, so the contract test runs it) answers `jsonNoStore(body)`.

Member mode for EVERYONE, admins and leaders included — Inicio's and the Calendario's rule (E3). The web's
meeting PAGE reads in editor mode for planners so that a planner can fill a part of a draft; the only way to a
draft's page on the web is the planner's program editor (J2), so that moves with J2 (Non-scope). This door never
returns a draft.

### D2 — What crosses (the body)

```
{
  today: "YYYY-MM-DD",
  plans: boolean,                      // plansInMinistry: shows «Planear» (D9)
  lede: { count: string, mine: string | null },          // meetingsLede over meetings from today
  groups: [{ id, name, monogram }],    // the registry's five, for colours and the legend
  parts: [PartWords],                  // D6: the form's words, one definition
  filters: [{ value, label, count, tone: "ministry" | <group id> | "none" | null }],  // filterOptions over meetings from today
  home: { next: token|null, upcoming: [token], later: n, turns: [token], turnsTotal: n, previous: token|null },
  meetings: [Meeting]                  // ordered by date, time (the reader's order)
}
Meeting = {
  token,                 // meetingToken(_id): the UUID, never the dotted id
  rev,                   // the event's revision, for «Mi parte» only (as the web hands PartForm)
  date, time, arrival, place,
  heading,               // eventHeading
  published: true,       // always true here (member mode); kept so J2's editor read can reuse the shape
  audience: [{ key, label, monogram|null }],   // audienceBadges: "ministry" | group id | "none"
  seats: [{ key, label, name, photo, mine }],
  program: [Step],       // jovenesDayEntry's steps, as they are (E4), keys included
  notes,
  mine: [label],         // mySeats
  editsProgram: boolean, // showsProgramEditor(e, isManager) && date >= today — the web's card rule
  forms: [{ part, label, mine, who, note, music, helpers, owes }]   // writableParts(partViews(e), { editsProgram: showsProgramEditor(e, isManager), published }); owes = partGaps(p).length > 0
}
```

What does NOT cross, on purpose: the dotted `_id`, `createdById`/`createdByName`, every `memberId`/`member2Id`,
`lesson`, `kind` (the heading already says it), and the raw `audience` groups beyond their badges. A person
crosses only as what the web card draws: name, photo URL, `mine`. The door passes the builder's output through
`jsonNoStore`; nothing in it is cached or persisted on the server.

`forms` follows the meeting PAGE's rule (no date check: the page opens 30 days back and so does every meeting in
this window); `editsProgram` follows the CARD's rule (only a meeting still to come) and only drives the «Editar el
programa» link (D9). Both are cosmetic: the writer decides again (E6).

### D3 — The part door: `PATCH /api/app/v1/jovenes/meetings/[token]/parts/[part]`

New route file, `export const PATCH = withVerificationRunContext(patchHandler)` (it imports a `*Commit`, and it
can owe an email), `maxDuration = 60`, `dynamic = "force-dynamic"`, no `revalidate`. `patchHandler`'s first
statement is `requireAppSession(request, { needs: { ministry: "jovenes", as: "member" } })`. Then:

1. Rollout gate as D1 (404 `not_found`), before reading the body.
2. Body: the request's JSON, or `null` when it is not JSON (the writer answers 400 `invalid_body`). The door
   forwards ONLY `_rev`, `note`, `music`, `helpers` that are present (own keys of a plain object); anything else is
   dropped. (The writer already reads only those four; dropping is belt and braces, never a new rule.)
3. `updateMinistryEventPart(auth.session.sanityId, "jovenes", token, part, body)` — the web route's writer, unchanged.
   The ministry is the literal `"jovenes"`; the token and part are the URL's, judged by the writer (E6).
4. On success, `after(() => sendMinistryEventNotices(outcome.effects.notices))` when there are notices — the web
   route's exact call, captured before the response.
5. Translate (no dotted id crosses): `200 { ok: true, rev }`. Refusals keep their status: 404 → `{ error: "gone" }`;
   409 → `{ error: "stale" }`; 403 «Tu acceso no está activo.» (the writer's fresh read found the person inactive) →
`appUnauthorizedResponse("account_disabled")`, as every app door answers a disabled account (the app signs out); any
other 403 → `{ error: "forbidden", message }` (the writer's Spanish); 400 → `{ error:
   <the writer's code> , message: <Spanish from a fixed map> }` (`invalid_part` «Revisa lo que escribiste.»,
   `nothing_to_update` «No hay cambios que guardar.», `rev_required`/`invalid_body` «Vuelve a abrir la reunión e
   intenta de nuevo.», `invalid_program` «La reunión ya tiene demasiadas partes; avísale a quien la organiza.»). An
   unknown writer string falls back to «No se pudo guardar.» A thrown writer error → 503 (the outcome is unknown).

The phone sends the web form's body (E5): `{ _rev, note, music?, helpers? }` built by the same rule.

### D4 — Concurrency and an unknown outcome

The phone keeps the web form's semantics: the form holds the revision it opened with; a 409 keeps the text, reloads
the meetings, says «La reunión cambió mientras escribías. Revisa lo que dice arriba y guarda de nuevo.», and the
next «Guardar» uses the revision the reload brought (the text is still dirty against what is stored). No automatic
retry, no merge: the meeting may hold someone else's part and the person decides with it in view.

An unknown outcome (timeout, 503, connection lost after sending): the text stays, «No sabemos si se guardó.
Revisa la reunión e intenta de nuevo.», and a reload. Then, comparing the reloaded part (trimmed values) with the
form's BASE (what it opened with) and with the TYPED values:

- reloaded == typed → the write landed: the form takes the reloaded revision and reads «Guardado»;
- reloaded == base → nothing changed that part: the form takes the reloaded revision, still dirty, and a second
  «Guardar» sends again;
- anything else (someone else saved that part meanwhile) → the stale path above: the text stays, the stale message
  shows, and only then does the form take the reloaded revision — exactly the web's «look, then save again».

A failed reload leaves the old revision (a later save answers 409 and takes the stale path). The writer's
`ifRevisionId` makes a repeat with an OLD revision a 409, never a double write.

### D5 — Tabs: where Jóvenes lives on the phone

A **«Jóvenes» tab** for whoever the web lets in (`me.ministries` contains `"jovenes"`, or super-admin — the
`isMinistryMember` rule; cosmetic, the door decides). Order: Inicio · Jóvenes · Biblioteca · Admin.

The destination set, as ONE pure function (`MainDestinations.for(me)`, Swift-tested):

| Person | Inicio | Jóvenes | Biblioteca | Admin |
|---|---|---|---|---|
| worship only | ✓ | | ✓ | if admin |
| Jóvenes only (no worship, not super-admin) | **—** | ✓ | | if admin/super-admin role |
| worship + Jóvenes | ✓ | ✓ | ✓ | if admin |
| neither (e.g. Kids only) | ✓ (today's screen, unchanged) | | | if admin |
| super-admin | ✓ | ✓ | ✓ | ✓ |

- Inicio is dropped ONLY for a person who has Jóvenes and not Alabanza (and is not super-admin): their
  destination is Jóvenes instead of a worship screen that tells them they are not in worship. Anyone with neither
  keeps today's Inicio exactly as it is (their way to «Mi disponibilidad», the profile and sign-out).
- One destination draws no tab bar (the existing rule).
- The Jóvenes screen carries the same top bar as Inicio (the mark, «BACKSTAGE», the avatar that opens the profile
  sheet), so a Jóvenes-only pastor reaches the profile and sign-out; and it starts the availability load Inicio
  starts (`model.myAvailability.loadIfNeeded()`), so the profile's row and the «Disponibilidad» button find it ready.
- The profile's «Mi disponibilidad» row brings forward Inicio when the set has it, else Jóvenes, and pushes the
  screen on that tab's stack (every row of the table has one of the two).
- A tapped notice still opens on Inicio/Admin; a Jóvenes-only pastor receives none (N-P1 asks only worship people).
  The tab chosen for a notice or the availability row goes through the same function: a destination not in the set
  falls back to the first one the set has (Swift-tested).
- The Jóvenes screen on a 403 (removed from Jóvenes while the app's `me` is cached) or a 404 (rollout) refreshes `me`
  (the tab disappears when the set no longer has it) and meanwhile shows «Jóvenes no está disponible para tu
  cuenta.», never the generic «Intentar de nuevo».
- `/me` already reports `ministries`; no server change for the tabs.

### D6 — The form's words cross from the server (one definition)

`ministryParts.ts` already holds `PART_ASK`, `MUSIC_WORDS`, `PART_LIMITS`; `PartForm.tsx` holds `NOTE_LABEL`,
`NOTE_PLACEHOLDER`, `MUSIC_SHORT`, and inline the words «Música», «Jóvenes que apoyan (opcional)» and «Sus nombres,
si alguien del grupo te ayudará». All of those move into `ministryParts.ts` (neutral) as `PART_FORM_WORDS`, the
web form imports them, and the door sends `parts: [{ id, label, ask, noteLabel, notePlaceholder, noteLimit: 300,
helpers: bool, helpersLabel, helpersPlaceholder, helpersLimit: 120, musicLabel, music: null | [{ value:
"track"|"alabanza", short, option }] }]`. The phone
draws its form from this list, so the iPhone and the web never word a part differently. The two fixed sentences
(the «alabanza» notice, the stale/unknown lines) live in the phone's copy with the rest of its words.

### D7 — The phone's screens

**Jóvenes (Inicio).** The web's order, in the phone's existing card language (the services cards):
title «Jóvenes» in the display face, the lede (the «te toca…» part in ink; shown only when a meeting is coming,
as the web), two buttons («Disponibilidad»
pushes `MyAvailabilityScreen`; «Planear» for planners, D9). «Próxima reunión»: the full card (date tile in the
audience's colour, heading, countdown, clock/arrival/place, audience chips with monograms, «Tú · …», then the
team as faces, the program as numbered steps on a line, the notes). «Te toca N»: one card with a green rail,
each turn a date tile, heading, countdown · time, and its labels. «Lo que sigue»: folded cards (faces, «Programa ·
N partes», «Nota»). «Ver el calendario · N reuniones más». «Reunión anterior»: a folded card with «Hace N días».
Every card opens the meeting's page (a push, the services' zoom transition). Pull to refresh. Empty: «Aún no hay
reuniones publicadas.» (or «No hay próximas reuniones publicadas.» over a «Reunión anterior»). A failed read: the
web's sentence and «Intentar de nuevo».

**Calendario** (pushed). «Lista | Mes» (the brand segments), then the filter pills when `filters` is not empty
(dot in the audience colour, count). Lista: month headers with counts, folded cards. Mes: a month grid, Monday
first, pages from today's month to the last meeting's (≤ 36), each day with up to three dots in its audiences'
colours plus a green one on the reader's days, «hoy» ringed; a tap picks the day (again un-picks it), the cards of
the picked day — or the whole month — under the grid, with the month's legend. The filter applies to both views; a
filter that the data no longer offers falls back to «Todas». The rules are the web's (`jovenesMeetingList.ts`,
`jovenesCalendarModel.ts`) ported to Swift and tested against the same cases.

**«Llenar mi parte →» on a step.** As the web's `MeetingBody`: a FIXED PART step shows it when any of its
`people` is the reader (`people.some(mine)` — Plática's step carries `mine: false` on purpose, its seat already
says «Comparte»), worded «Llenar mi parte» when the step's `pending` is true, else «Editar mi parte». The phone
never recomputes what a part owes (`partGaps` is ONE rule with the reminder emails): steps carry `pending`, forms
carry `owes`.

**A meeting** (pushed). The page header (big date tile, heading, «Sábado 14 de noviembre», meta, chips: audience,
countdown, «Tú · …»). «Tu parte» / «Tus partes»: each of the reader's forms as a card showing what is stored (music
choice, note, helpers) with «Llenar mi parte» (`owes`) or «Editar mi parte». «La reunión»:
team, program, notes (the same body). «Llenar por alguien más» (only when `forms` holds parts that are not the
reader's): «Parte de Pau y Mkz» / «Sin asignar», the same card with «Llenar». A program step that is the reader's
shows «Llenar mi parte →» on the cards of Inicio/Calendario (rule above): it pushes the meeting and opens that
part's form.

**The form** (a sheet, medium/large detents): the part's ask; «Música» as two segments with the short words (the
full words as the accessibility label) and, on «alabanza», the notice; the note in a multi-line field with «N/300»
(amber from 280); «Jóvenes que apoyan (opcional)» for a dinámica, one line (a line break is refused by the writer,
`optionalLine`, so the field allows none); «Guardar mi parte» / «Guardar», disabled until
something changed. Dismissing with changes asks «¿Descartar los cambios?». Success: a toast «Tu parte quedó
guardada» / «Oración guardada», the sheet closes, the meetings reload. Errors stay in the sheet (D4). Text fields
16 pt+ and Dynamic Type as the rest of the app.

**Lengths and «changed».** The writer counts a trimmed string's `length` (UTF-16 code units, as the web's
`maxLength`). The phone counts `utf16.count` of the trimmed text for «N/300» and the 120 of helpers, and stops
input past the limit, so an emoji never makes a text the counter allowed a 400. «Changed» and «Guardado» compare the
TRIMMED values with what is stored (the body sends trimmed text or `null`, E5).

**Revisions.** A meeting whose `rev` is null cannot be filled: its form says «Vuelve a cargar la reunión para llenar
esta parte.» and «Guardar» stays off (the web's «Recarga la página…»). After a 200 the phone applies the answered
`rev` to that meeting in memory before it reloads (so a failed reload never makes the person's next part 409 against
their own write); an answered `rev: null` is treated as «saved, revision unknown»: the reload decides.

**«+ foto»**: on the reader's own seat without a photo, as the web; it opens the profile sheet (where the photo is).

**Colour.** The five group hues as two-mode colours from `brand.css` (dark for dark, light for light), the
whole ministry in the accent, an unknown group neutral. A group's colour is identity only (chips, rail, date
tile band, dots), never a state; «tú» stays green and «Borrador» never appears here (member mode).

### D8 — Data life on the phone

The answer lives in memory on the tab's controller only (it carries other people's names and photos, as N-PE1's
list): loaded when the tab first appears, on pull to refresh, after a save, and when the app returns to the
foreground after ≥ 5 minutes or on another CDMX day than the answer's `today`. `home` and `lede` are the server's
for its `today`; the Calendario lists only `date >= today` out of a body that also holds 21 days back, and both
it and the countdowns use the answer's `today`, which the day-change reload keeps current. Nothing is written to disk. The meeting page reads its meeting from that answer by
token; a meeting that disappeared after a reload (unpublished, moved out of the reader's groups) pops back to the
list with «Esa reunión ya no está disponible.»

### D9 — «Planear» and «Editar el programa» until J2

For a planner (`plans`), «Planear» opens `/jovenes/admin` on the web; for a meeting with `editsProgram`, «Editar el
programa» opens `/jovenes/reunion/<token>` on the web. Both in the system browser sheet (the app holds no web
cookie, so the person may need to sign in there). J2 replaces both with native screens.

**Replaced by J2a (2026-12-10)** for «Planear» and the program editor: both open natively (the meeting screen keys
on `programEditable`, the web card's rule with no date cut); only «Clases del grupo» stays a web link until J2b.

### D10 — Contract and guards

- Contract golden `native/contract/jovenes-bodies.json`: the builder's output over a fixture (a Saturday with
  songs, a group class with one part, a whole-ministry meeting the reader is encargado of, a past one), plus the
  part door's answers (200, 404, 409, 403, 400s). `UPDATE_JOVENES_CONTRACT=1` regenerates; Swift decodes it.
- Test fixtures that hold views with dotted ids live under `__tests__/` (G1 exempts tests; a fixture module
  elsewhere under `app/**` would fail its scan).
- The Swift ports of `applyFilter`, `listRows`, `dayMarks`, `monthLegend` and `calendarMonths` are checked against a
  shared case file, `native/contract/jovenes-calendar-cases.json`, written by a vitest test from the web functions
  over fixed inputs (`UPDATE_JOVENES_CONTRACT=1`) and asserted by an XCTest, so the two copies cannot drift unseen.
- `appJovenesBody.test.ts`: no dotted id, no `memberId`, no `createdBy` anywhere in a body built from views that
  carry them (a recursive key/value scan); `token` = the UUID; forms and `editsProgram` follow D2's two rules; home
  sections equal `homeSections` over the same items.
- Door tests: rollout 404 before any read; 503 on `MinistryEventReadUnavailable`; the read is member mode with the
  session's access and `today − 21 … today + 365`; the part door forwards only the four keys, calls the writer with
  `"jovenes"`, sends notices in `after()` only on success, and never returns `id`.
- `serviceCommitCallers.test.ts` pins `ministryEventCommit`'s importers to the six web route files: the app's part
  route joins that list as a reviewed edit, its comment saying «and the app's «Mi parte» door (J1)». Never MCP.
- G1 stays green with the two new files importing the reader/writer (neither names the type token nor exports
  `revalidate`); `appAuthStatic.test.ts` and `srVerificationRunContext.test.ts` cover the new handlers.
- Swift: decode the golden, the destination set (D5: worship-only, Jóvenes-only, both, Kids-only, super-admin), the filter/month/legend ports, the form's dirty/body rule, the error mapping.

### D11 — Docs in the same delivery

ADR-0091 addendum (J1: the two doors, member mode for everyone, what never crosses; and that the doors judge the
level before the rollout, so at a stage short of `"all"` a non-member reads 403 where the web says 404 — harmless
at today's `"all"`, written down so a future stage is set knowing it); CLAUDE.md + AGENTS.md (the
writers sentence: «Mi parte» also called by the app's part door); `docs/agents/project-rules.md` mirror; MOBILE row;
API_REFERENCE rows.

## What is NOT protected, on purpose

- Names and photo URLs of the people on meetings the reader may read: the web card draws them already.
- `rev`: the web hands it to every form; it is a revision, not access.
- The Saturday songs (titles and keys only), as the web.
- Reads are not stepped up (`requireRecentSignIn`): no access moves here.

## Acceptance (Frank, after TestFlight)

1. A Jóvenes pastor (or Frank) opens «Jóvenes»: the same meetings, lede and «Te toca» as `/jovenes`, the next
   meeting open, the Saturday's songs on Alabanza.
2. «Ver el calendario»: the same meetings and filters as `/jovenes/calendario`; «Mes» shows the coloured dots.
3. A meeting where Frank holds a part: «Llenar mi parte», fill it, «Guardar mi parte»; the web's page shows it.
4. With the meeting open on the web, save another part there, then save on the phone: the phone says the meeting
   changed and keeps the text; saving again works.

## Amendments after approval (NOT covered by the approval)

- A1 (D3) The door compares the writer's 403 bodies against `EVENT_ERROR.inactive` / `EVENT_ERROR.partForbidden`
  imported from the writer, never copied Spanish.
- A2 (D3) JSON that is not a plain object (array, string, number) is forwarded as `null`, so the writer answers
  `invalid_body`; a door test pins it.
- A3 (D8) The Jóvenes controller's answer is cleared on sign-out, on `account_disabled` and when another person signs
  in, alongside the other stores `AppModel` resets.
- A4 (D2) `rev` crosses as `null` for a meeting whose `forms` is empty (the web hands a revision to a form only).
- A5 (D10) The shared case file also carries the countdown words («Hoy», «Mañana», «En N días», «Hace 1 día», «Hace N
  días») and `monthCells`' Monday-first offset, and two trim cases.
- A6 (D7) «Ver el calendario» carries «· N reuniones más» only when `later > 0` (the web's rule).
- A7 (D4) The three-way compare (typed / base / other) also runs after a 409's reload: a first request that landed
  late reads «Guardado», not the stale message.
- A8 (D5) Admin in the destination set is `me.reviewsProposals` (the existing predicate), whatever the ministry.
- A9 (Non-scope) The web's worship Calendario shows a worship-and-Jóvenes member their Jóvenes meetings; the phone's
  calendar stays worship-only in this slice (told to Frank with the other deferrals).
- A10 (D10) A door test pins the order: guard, then rollout, then read.
- A11 (D7) After a 200 the phone writes the SENT values into that part in memory (its form and its program step,
  `owes`/`pending` left for the reload to correct) together with the answered `rev`, as the web's `setBase`.
- A12 (D3) The writer's «No puedes editar esta parte.» answers 403 `{ error: "part_forbidden", message }`; the guard's
  403 stays `appForbiddenResponse()` (no message) and takes D5's «refresh me» path on the phone.
- A13 (D3/D8) A 404 from the part door makes the phone reload first; «Esa reunión ya no está disponible.» shows only
  when the reload confirms the meeting is gone.
- A14 (D4) If after a reload the meeting is still there but the part is no longer in its `forms`, the sheet keeps the
  typed text (selectable, to copy) with «Ya no puedes editar esta parte.» and «Guardar» off.
- A15 (D7) Every date on the phone is built from the `YYYY-MM-DD` string as a calendar date (the app's existing
  `ServiceDay`: date-only arithmetic in a Gregorian calendar pinned to UTC, never the device's zone; the CDMX day is
  only read for the foreground reload); a Swift case runs with three other device zones.
- A16 (D2) A token may appear in more than one `home` section (a turn can also be in «Lo que sigue»): the phone's
  list identity is per section.
- A17 Rollback: the slice is additive (two new routes, one moved word table, a new app build). Reverting the PR
  undoes the server; the doors are in production before the TestFlight build that calls them (the release order).
- A18 (D6) Each music choice in `parts[].music` also carries `chip` (`MUSIC_WORDS[part][value].chip`, the words the
  program step shows), so A11 can show a saved choice on the step before the reload without the phone wording it.
- A19 (D5) The destination function is `MainDestinations.of(me)` (not `.for`, a keyword).
- A20 (D2) `filters[]` crosses as `{ value, label, count }` without `tone`: the phone colours a filter from its
  `value` (an audience key) exactly as it colours that audience's chips. The code review's notes (the fields off
  while a save is in flight; the typed text selectable when the part is lost; a 403 `part_forbidden` reloads; the
  web's words for a failed read, an empty Calendario and a month with nothing) are fixes to D4/D7/A14, not changes.
