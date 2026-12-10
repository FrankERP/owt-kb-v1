# Native «Clases del grupo» (J2b)

Status: APPROVED (rounds 3 + 4 on `313808ce`; amendments A1–A15 below are NOT covered). Author: the native-app thread, 2026-12-10. Review log: `2026-12-10-native-jovenes-classes-design-review-log.md`.

**Context**
- Plan: native app plan (ADR-0091), phase 4 «Jóvenes … Planear». This spec follows J2a («Planear Jóvenes»: Sábados, Grupos and the program editor; PR #311, in production 2026-12-10, main `b3483f6e`).
- J2a's spec (`2026-12-10-native-jovenes-planner-design.md`) split J2 in two and left «Clases» as a web link until this slice.
- Parity rule (Frank 2026-12-05): each native slice has the web's full functionality and an equal-or-better design.

## Requirement

Frank, 2026-12-05: «En general me gustaría que cada parte que vayamos construyendo tenga las funcionalidades de la web y
un diseño igual o mejor.» The web's «Clases del grupo» (`app/components/jovenes/GroupClasses.tsx`, re-read on `b3483f6e`)
is the third section of «Planear Jóvenes». A Jóvenes admin sees every group's class rosters; a leader sees the groups
they LEAD (`plannableGroups`). Both use it the same way:

| Web | What it does | J2b on the phone |
|---|---|---|
| Group picker | one chip per plannable group (an admin five, a leader the groups they lead) | same, as `BrandSegments` when there are 2–5 groups; none for one |
| Roster picker | a `Select` of the group's rosters (`lesson.series`), shown only with more than one roster, the one with the next class first (`groupRosters`); the roster line «8 de 12 clases hechas»; two empty states (no roster yet; a roster with nothing coming, GroupClasses.tsx:404, :437) | same order, same rule for showing it; a `Menu` button; the same counts and the same two empty states with their words |
| «Nueva clase» | a sheet: Rol (series, typed, prefilled with the picked roster, the group's rosters offered as suggestions, GroupClasses.tsx:118, :455-457), Fecha, Hora, Lugar, Tema (title), Tipo (Libro · Corazón · No hubo clase, `LESSON_TRACKS`, `CORAZON_HELP`), Responsable (a member of the group or a typed name such as «Todos»; hidden for «No hubo clase»), Notas, Publicada (no «Hecha» field); Otro Nivel and Invencibles default to 11:40, Oasis Tepepan (`CLASS_DEFAULTS`) | same sheet, same defaults, same checks (`classProblem`) |
| A class card | date tile, title, Libro/Corazón chip, time/place, the responsable with a face, «Borrador», the AwayNote (someone who marked the date), notes; the «Hecha» checkbox; a menu with Editar · «No hubo clase: recorrer» · Cambiar con…; past classes folded under «Anteriores» | same card and menu, same labels; «Hecha» is a check button on the card |
| «Hecha» | one tap on the card's box flips `lesson.done` (a PATCH with `_rev` and the whole lesson); the class SHEET has no «Hecha» field (`done` rides in the form unchanged, GroupClasses.tsx:466-548) | the card's check, one door (D4c); the sheet has no field either, `done` rides unchanged |
| «Nuevo libro» | Libro, first chapter, how many classes (1–60), first date, every N days, Hora, Lugar, the rotation of responsables (a list), Publicadas; under it the list of what will be created («Se crearán N clases (máximo 60)», each row's date · Cap N · responsable), each row marked as it is created (GroupClasses.tsx:747-760). It creates «Cap N» rows one POST at a time with one UUID token per row, minted once; the form freezes after the first POST, so a retry never duplicates a row; it resumes at `created`; `announce: false`; on a stop it says «Se crearon 3 de 10…» | same form and the same list (a golden-tested Swift twin of `bookRows`, D4d); the phone sends the rows in chunks of 10 (D4d), marking rows as each chunk lands; same freeze, resume and words |
| «Recorrer» | for an open class: a preview list (every later class of the roster moves one week, skipping «No hubo clase» dates, with the collisions named), then one POST `…/shift` with the anchor's `_rev`, a marker token and the previewed ids; the writer adds a draft «No hubo clase» row on the anchor's date; a held later class refuses with `SHIFT_DONE_WORDS` | same preview (computed by the server, D3), same confirmation, same words |
| «Cambiar con…» | for an open class: pick another open class of the same roster (`swapCandidates`), one POST `…/swap` under both revisions; the two classes trade their people | same picker, same write |
| Delete | «Borrar» in the class sheet, one tap (GroupClasses.tsx:489) | two steps (J2a's sheet pattern: «Borrar» then «Sí, borrar»), deliberately safer on a phone |

## Risk tier

**Critical.** Four reasons:
1. The phone becomes a client of five production writers in `ministryEventCommit.ts`:
   - `createMinistryEvent` for a class, including «Nuevo libro»'s bulk loop;
   - `updateMinistryEvent` with `lesson`;
   - `deleteMinistryEvent`;
   - `shiftMinistryLesson`, a multi-document transaction of up to `SHIFT_MAX_ROWS` = 120 rows;
   - `swapMinistryLessons`, two documents under two revisions.

   These writers owe emails to class seat holders (the ADR-0089 addendum of 2026-11-25).
2. A Jóvenes group is a security boundary (ADR-0081): the classes read is in EDITOR mode over a wide window.
3. ADR-0090: J2a sends marked days to a Jóvenes ADMIN only. This slice widens that to a LEADER, for the members of the groups they lead, the exact audience the web's page uses.
4. «Nuevo libro» is a resumable multi-request create (chunks of rows under one token list). That is a recovery protocol.

Two sequential fresh approvals on unchanged bytes are required.

## Non-scope

- A class's program (the web has none: classes have no program editor).
- Reminders and emails: they are unchanged, and only the routes send them.
- Push for Jóvenes, Oasis Kids and Android.
- Drafts that survive closing the app. As in J1 and J2a, unsaved edits are lost on a cold start, and the sheet asks before discarding.
- Anything on «Sábados»/«Grupos» (J2a). J2a's doors keep refusing a class row: the PATCH refuses one (J2a D4 step 2), and the program read answers 403 for a class.

## Evidence (verified 2026-12-10 on `b3483f6e`)

- **E1. The web routes.**
  - Class create, edit and delete go through the same three routes as any meeting (`app/api/ministries/[ministry]/events/route.ts`, `…/[token]/route.ts`). «Recorrer» and «Cambiar» have their own: `…/[token]/shift/route.ts` → `shiftMinistryLesson`, and `…/[token]/swap/route.ts` → `swapMinistryLessons`.
  - Each route checks `requireActiveSession` and `eventRouteGate`, calls the writer with the session's `sanityId`, and sends `effects.classNotices` with `sendClassNotices` in `after()`.
  - Each route is wrapped in `withVerificationRunContext`, with `maxDuration = 60`.
- **E2. What the writers decide.** Fresh access; the stored row by dotted id; 404 for an unreadable row; W3/W3a (an admin, or a leader who LEADS the one group of the class, `canWriteStored`); 409 on a stale `_rev`; `peopleFit` on every ADDED person.
  - **Create** is idempotent on the UUID `token`. A repeat answers 409 `already_created` («Esta reunión ya estaba creada.»), and `body.announce === false` sends no class notice (line ~747).
  - **Shift** takes `{_rev, token (marker UUID), ids (dotted ids, 1–120, unique)}`. It refuses a held or «No hubo clase» anchor with 400 `invalidShift` and a stale anchor with 409. It re-reads the roster with `ROSTER_QUERY` and requires the ids to equal the roster's later classes (the L3 handshake). A held later class is 409 `SHIFT_DONE_WORDS`.
  - **Swap** takes `{_rev, with: {token, _rev}}`, refuses unless both rows are open classes of one roster, and answers 409 on either stale revision.
- **E3. The pure model the web uses** (`jovenesClassesModel.ts`): `plannableGroups`, `isClassOf`, `groupRosters`, `splitRoster`, `responsable`, `shiftPreview`, `swapCandidates`, `isOpenClass`, `CLASS_DEFAULTS`, `classForm`, `classProblem`, `classBody(form, keepKey)`, `MAX_NEW_CLASSES` = 60, `bookForm`, `bookProblem` and `bookRows`.
  - A `ClassForm` holds a MEMBER ID (`responsable.member`).
  - `classBody` keeps the stored responsable's `_key` (W5) so an unchanged person is kept, not re-validated.
- **E4. The web's read and away days.**
  - The page reads the class window with `readMinistryEvents(access, { …, from: month−12 first day, to: "9999-12-31", mode: "editor" })`. It has NO upper bound, so the list «Recorrer» sends is the server's own set.
  - The page passes `readJovenesPeople({ awayFor: access, today })` to `GroupClasses`. `awayVisibleTo` gives an admin everyone's days and a leader the days of the members of a group they LEAD.
- **E5. J2a's infrastructure.**
  - Read module: `appJovenesPlannerRead.ts` (`PlannerReadDeps.events`, `people`).
  - Write module: `appJovenesPlannerDoor.ts` (`reverser` over all `teamMembers` ids ∪ the stored row's people, `storedRow` by token and `seenDate`, `callWriter` with D5's answer table, `DoorAnswer.effects.classNotices`).
  - Tokens: `memberToken(key, "app-jovenes", id)`; a meeting's token is the UUID after `ministryEvent.`.
  - Guard levels: `planner` = `plansInMinistry`.
- **E6. The web's words:** `eventWrite.ts` `writeMessage`; «Clase creada», «Clase guardada», «Clase borrada», «N clases creadas», «Rol recorrido una semana», «Clases cambiadas», «Se crearon N de M. …».

## Decisions

### D1 — The classes read: `GET /api/app/v1/jovenes/classes?group=<id>`

Guard order:
1. `requireAppSession(request, { needs: { ministry: "jovenes", as: "planner" } })` first.
2. Then `rolloutAllows("jovenesEvents")`.
3. Then `group` must be one of `plannableGroups(JOVENES_GROUPS, viewer)`. If the group is absent, the first one is used. A group the viewer may not plan answers 403 `not_allowed`, «No planeas las clases de este grupo.»

Then the read:
- ONE `readMinistryEvents(access, { me, ministry: "jovenes", from: <CDMX month − 12>-01, to: "9999-12-31", mode: "editor" })`. This is the web's window, anchored on today's month. The web anchors on the page's month, and the phone has no month on this section.
- Then `readJovenesPeople({ awayFor: access, today })` (see D2 for who receives `away`). The read lives in a new module,
  `appJovenesClassesRead.ts`, which names `awayFor` itself (it does not go through J2a's `deps.people(…, {withAway})`),
  so ADR-0090's name scan sees it; the module joins `jovenesAwayCoverage.test.ts` (a)'s list of `awayFor` callers; the header of
  `appJovenesPlannerRead.ts` («ONLY for a Jóvenes admin») is corrected to say its own read stays admin-only and the
  classes read follows `awayVisibleTo`.

Body:

```
{ today, group, groups: [{id, name, monogram}], rosters: [Roster], people: [Person], newClass: ClassForm, newBook: BookForm }
Roster = { series, held, total, past: [ClassCard], months: [{month, label, classes: [ClassCard]}] }   // groupRosters + splitRoster
ClassCard = { token, rev, date, title, time, place, notes, published, track, done, open,
              responsable: Face | null /* J2a's card face */, awayNames, swapWith: [token], form: ClassForm }
ClassForm (wire) = the web's ClassForm with responsable.member as an "app-jovenes" token (or null), responsable.storedName
BookForm (wire) = the web's BookForm with each rotation member as a token
Person = { token, name, away? }   // J2a's person, the group's members only (members of `group`)
```

- `open` is `isOpenClass`. `swapWith` is `swapCandidates(roster, card)` as tokens, and is empty when the class is not open. «Recorrer» needs `open` only; its preview is D3.
- `awayNames` is the web card's `AwayNote`: the people on the class who marked its date, for a reader `awayVisibleTo` allows. Otherwise `[]`. It is computed over ALL the people the read returned (the web's `awayNames(people, …)`, GroupClasses.tsx:301), BEFORE `people` is filtered to the group, so a responsable who left the group keeps the note an admin sees on the web.
- No dotted `_id`, member id, `createdBy` or raw `lesson` object crosses. `track` and `done` cross as fields.
- `newClass` is the group's empty form; the phone overwrites its `series` with the roster on screen, as the web does
  (`openClass(null)` with `picked`), and offers the group's roster names as suggestions.
- A card with a null `rev` disables «Editar», the menu's writes and «Hecha», with J2a A14's words («Recarga el
  planeador para editar esta reunión.»).

### D2 — Marked days reach a leader (ADR-0090 addendum)

`Person.away` and `ClassCard.awayNames` follow `awayVisibleTo` exactly:
- an admin sees everyone's marked days;
- a leader sees the days of the members of a group they LEAD, which on this screen is the shown group.

This is what the web's page gives the same reader. J2a gave days to admins only because a leader had no screen that used them (J2a round 1, finding 4). This screen uses them in the person picker and on the card. The date crosses, never the note.

Guard: `jovenesAwayCoverage.test.ts` gains this read module and the route that imports it. A test asserts that a leader's body carries days only for a group they lead, and that a member of the group who is only a member gets 403 at the guard.

### D3 — The «Recorrer» preview: `GET /api/app/v1/jovenes/classes/[token]/shift`

Guard: `planner` level, then the rollout.

Then:
1. One editor-mode read of the D1 window.
2. Find the class by token. If it is not readable, answer 404 `gone`. If its group is not one of `plannableGroups`
   (a leader of A who is only a member of B can READ a published B class), answer 403 `not_allowed` with the D1
   words, before a marker is minted. If it is not open, answer 400 with the writer's own words for `invalidShift`.
3. Build its roster with `groupRosters` and run the web's own `shiftPreview(roster, anchor, groupMeetings)`.

Answer:

```
{ rev, moves: [{ token, title, from, to }], collisions: [date], marker: <fresh UUID> }
```

- `rev` is the anchor's revision at that read.
- The phone shows the moves and the collisions, as the web's dialog does.
- No Swift copy of `shiftedDate` exists.

### D4 — The write doors (planner level; the door builds every body)

Every door does the same three things:
- It wraps its handler in `withVerificationRunContext` and sets `maxDuration = 60`.
- It sends `classNotices` in `after()` only on success.
- It lives in a new module, `appJovenesClassesDoor.ts`, beside J2a's. J2a's module-private `reverser`, `storedRow`,
  `callWriter`, `refusal`/`stale`/`unknown` become exports of `appJovenesPlannerDoor.ts` (no move, no behaviour change);
  `serviceCommitCallers.test.ts` lists the new module as a caller of `ministryEventCommit.ts`.
- Every door that names a stored class (b, c, e, f) reads it with J2a's `storedRow(session, token, seenDate)` (the
  phone sends the date it showed; e and f carry `seenDate`, f also `with.seenDate`), and checks that its group is one
  of `plannableGroups` (403 `not_allowed` with the D1 words). The refusal is the door's own and comes before any write;
  the tests assert the writer was NOT called.
- Wire forms go through strict parsers, as J2a's `parseGroupForm`: exact keys; `responsable` is `{member: token|null,
  name: string|null, storedName?: string|null}` with member XOR name (or both null); `storedName` is dropped; `track`
  in `LESSON_TRACKS`; `published`/`done` booleans; the book's `firstChapter`, `count`, `everyDays` integers. Anything
  else is 400 `invalid` before any read.
- The classes door has its own `translate` (J2a's for every status except 409): 409 `already_created` as J2a; the
  writer's `shiftDone` words → 409 `shift_done` with that message; `shiftChanged` → 409 `shift_changed`; any other 409
  → J2a's bare `stale`.

People cross as `app-jovenes` tokens. They are reversed over every `teamMembers` id ∪ the stored row's people (J2a D4).

**a. Create a class: `POST /api/app/v1/jovenes/classes`**, body `{token, form}`.
- `token` is a lower-case UUID.
- The door reverses `form.responsable.member`, runs `classProblem`, refuses a `group` the viewer may not plan (403 `not_allowed`, before any write), builds `classBody(form)` and calls `createMinistryEvent` with `{…body, token}`.
- `announce` is absent, so one class announces itself as on the web.

**b. Edit a class: `PATCH /api/app/v1/jovenes/classes/[token]`**, body `{rev, seenDate, form}`.
1. The door reads the stored row with `storedRow(token, seenDate)`.
2. If the row is not a class (`isClassOf` its own group), it answers 400 `invalid`.
3. If `row.rev ≠ rev`, it answers 409 `stale` before any reversal (J2a A1).
4. If `form.group` differs from the stored class's group, it answers 400. A class never moves between groups; the web sheet has no group field.
5. Then it reverses, runs `classProblem`, builds `classBody(form, responsable(row)?._key ?? null)` with `_rev: rev`, and calls `updateMinistryEvent`.

**c. «Hecha»: `POST /api/app/v1/jovenes/classes/[token]/done`**, body `{rev, seenDate, done: boolean}`.
1. The door reads the stored row. It must be a class whose track is not «sin_clase», as on the web, where the box is absent on those rows.
2. It checks `rev`.
3. It calls `updateMinistryEvent` with `{_rev: rev, lesson: {series, track, done}}`, built from the STORED lesson with `done` replaced. The phone never sends a lesson.

**d. «Nuevo libro»: `POST /api/app/v1/jovenes/classes/book`**, body `{form: BookForm, tokens: [uuid], from: int}`.
1. The door parses the form strictly, reverses every rotation member and runs `bookProblem`.
2. It refuses a group the viewer may not plan, before any write.
3. It builds `rows = bookRows(form)` and requires `tokens.length === rows.length`, every token a unique lower-case
   UUID, and `0 ≤ from < rows.length`.
4. It creates the CHUNK `rows[from ..< min(from + 10, rows.length)]`, IN ORDER: for each, `createMinistryEvent` with
   `{…classBody(row), token: tokens[i], announce: false}`.
   - A 409 `already_created` counts as done, as on the web (a row an earlier, lost answer already wrote).
   - The first other refusal stops the chunk.
   - Before each row the door checks a deadline (the route's 60 s minus a 10 s margin, the A-M2/N-P1 pattern); a
     write already sent completes or throws, never abandoned. With 10 rows this never binds in practice (below).
5. The door answers one of four shapes:
   - `{ok: true, created: k}`: `k` is the index after the last row done (the chunk's end, or earlier on a deadline stop);
   - `{ok: false, created: i, error, message}` with a writer refusal's status (i = the first row not done);
   - a refusal with NO `created` field: steps 1–3 (parse, `bookProblem`, group, tokens, `from`), before any write;
   - 503 `unknown` (a writer throw or lost answer, no `created`), or 503 `temporarily_unavailable` (a failed read
     before the chunk's first write: the reverser's member ids, the token key; J2a A14).

The phone:
- shows the web's list (date · Cap N · responsable) from `bookRows`'s Swift twin before «Crear». The twin is pure (dates
  by `plusDays`, «Cap N», the rotation by index) and pinned by `native/contract/jovenes-classes-cases.json`, generated
  from the TS `bookRows` (forms × expected rows), the J2a cases pattern;
- runs the Swift twin of `bookProblem` first (and of `classProblem` in the class sheet), pinned by the same cases file;
  the row list shows only when it passes, as on the web (GroupClasses.tsx:658);
- mints the tokens ONCE, when the person taps «Crear» and the local check passed, and freezes the form;
- sends chunk after chunk with `from` = the last `created`, marking those rows created as each answer lands;
- after a refusal stops: «Se crearon N de M. <message>», and «Intentar de nuevo» resumes at `from = created` with the
  SAME tokens;
- after a lost answer (`unknown`): «No pudimos confirmar si se crearon. Intenta de nuevo: no se duplica ninguna.» and
  «Intentar de nuevo» repeats THAT chunk (same `from`, same tokens): rows that landed answer `already_created` and count;
- rereads the roster when the sheet closes after any partial result, and selects the new roster on success.

*Why chunks driven by the phone, not one server loop:* a single 60-row request has no forward progress if it cannot
finish inside the time budget, since each retry restarts at row 0 and an already-created row costs one more round trip
than a fresh one (`readStored` after the 409, ministryEventCommit.ts:758). Chunks resume where the last answer stopped,
like the web, and show progress row by row. Ten rows, not one: a phone round trip per chunk instead of per row, and a
chunk stays far inside the budget.

*Cost:* a create is three sequential Sanity calls (fresh access, `peopleFit`, the create; four on `already_created`).
At ADR-0074's ~85 ms per round trip from iad1 plus the commit, a row is well under 1 s; ten rows are under 10 s against
a 50 s budget. This is an estimate from the ADR, not a production measurement; the deadline check is the guard if it
is wrong.

**e. «Recorrer»: `POST /api/app/v1/jovenes/classes/[token]/shift`**, body `{rev, seenDate, marker, moves: [token]}`.
- `marker` and `moves` come from D3; `seenDate` is the anchor's date the preview showed.
- The door maps each token to its dotted id (`ministryEvent.<token>`, the module's one helper; it is not a person token).
- It parses strictly and calls `shiftMinistryLesson` with `{_rev: rev, token: marker, ids}` (the phone's `rev` is the
  writer's `_rev`).
- The writer's handshake decides. A roster that changed since the preview answers the writer's own 409 or 400, which the phone shows and then rereads the preview.

**f. «Cambiar con…»: `POST /api/app/v1/jovenes/classes/[token]/swap`**, body `{rev, seenDate, with: {token, rev,
seenDate}}`. The door parses strictly (both tokens lower-case UUIDs, both revs non-empty, both dates ISO days), reads
BOTH classes with `storedRow`, checks both groups are plannable, and calls
`swapMinistryLessons` with `{_rev: rev, with: {token, _rev: with.rev}}`. Tokens are meeting UUIDs.

**g. Delete:** the phone uses J2a's `DELETE /api/app/v1/jovenes/meetings/[token]` (`deleteMeeting`), which already serves any meeting the writer lets this reader delete. No new door.

Pins:
- `serviceCommitCallers.test.ts` lists the new door module and its six route files.
- `ministryEventCoverage.test.ts`: the read module and the routes import only `readMinistryEvents` and export no `revalidate` (G1).
- `routeMatcher.test.ts` `PUBLIC_ROUTES` gains the six paths.
- `appAuthStatic` covers the literal `needs`.
- `srVerificationRunContext` covers every handler being wrapped.

### D5 — Answers on the phone

J2a's D5 table holds unchanged (`PlannerWrite`: saved, alreadyCreated, stale, gone, notAllowed, refused (400 only), noAccess, notRun, unknown). These answers are specific to J2b:

| Door answer | Phone |
|---|---|
| book `{ok:true, created}` | close, toast «N clases creadas», select that roster, reread |
| book `{ok:false, created:i}` + message | stay frozen, «Se crearon i de M. <message>», «Intentar de nuevo» repeats with the same tokens |
| book refusal with no `created` (before any write), on the first chunk (`from == 0`) with no earlier `unknown` | UNFREEZE: show the message, discard the tokens, the person fixes the form (the web checks before it freezes) |
| the same, after an earlier `unknown` or `created > 0` | stay frozen with the message; «Intentar de nuevo» repeats |
| book `temporarily_unavailable` | «No se pudo crear ahora. Intenta de nuevo.»; frozen if tokens exist, else editable |
| book 503 `unknown` / lost | stay frozen, «No pudimos confirmar cuántas se crearon. Intenta de nuevo: no se duplica ninguna.» |
| book `{ok:true, created:end}`, end < M | send the next chunk |
| shift 409 `shift_done` + message | stay on the preview with those words (the web keeps its dialog, GroupClasses.tsx:256) |
| shift 409 `shift_changed` / `stale` / 400 `invalid_shift` | close the preview, toast «El rol cambió. Ábrelo de nuevo para ver los cambios.», reread |
| done (any refusal) | toast the words; on stale, reread (the web's `toggleDone`) |
| shift, swap or done `unknown` / lost | reread, never repeat: a repeated shift after a landed one answers 409 (the anchor's rev moved, the marker exists, ministryEventCommit.ts:1071-1076), a repeated flip would undo it |

### D6 — Screens

- The «Clases» segment of J2a's planner stops opening the web.
  - It shows the group chips and the roster `Menu` with «8 de 12 clases».
  - Then two buttons, «Nueva clase» and «Nuevo libro».
  - Then the months, each class as a card in the group's colour (ADR-0086, `jovenesGroupStyle`) with its monogram, with «Anteriores» folded at the end.
- A leader starts on «Clases», as on the web (`initial = classes` for a non-admin); admins on «Sábados». This replaces
  J2a D7's interim «Grupos» start.
- The card's «⋯» menu offers:
  - Editar;
  - Recorrer, when the class is open;
  - Cambiar con…, when the class is open and `swapWith` is not empty.
- «Hecha» is a round check on the card, with 44 pt hit space. A tap greys the card while the door runs; there is no optimistic flip.
- The sheets:
  - **Class:** no «Hecha» field (as the web); J2a's field pieces, the person picker filtered to the group's members, a typed-name option, and «No disponible» from `away`.
  - **Book:** the rotation is a list of picks with add, remove and reorder; under the form, the rows to create
    (date · Cap N · responsable), each marked as its chunk lands.
  - **Shift preview:** the web's two sentences («… queda como "No hubo clase" (solo lo ven los líderes)» and «No se
    puede deshacer de un toque…», GroupClasses.tsx:586-601), a list of «Cap 3 · 7 dic → 14 dic», the collisions in
    the warning tone, and «Recorrer» in the primary style.
  - **Swap:** a list of the candidates with their date and responsable. Tapping one asks to confirm.
- Snapshots `43-clases` (admin, light and dark) and `44-nuevo-libro`.

### D7 — Contract and guards

- Goldens: `native/contract/jovenes-classes-bodies.json`, generated by the door tests with `UPDATE_JOVENES_CLASSES_CONTRACT=1`. They hold the read, the preview, each write answer, and the book's partial and full answers.
- Swift decodes the goldens in `JovenesClassesTests.swift`, and runs the `bookRows`, `bookProblem` and
  `classProblem` cases (`native/contract/jovenes-classes-cases.json`, `UPDATE_JOVENES_CLASSES_CONTRACT=1`).
- Door tests cover:
  - every refusal before a write: group not plannable, a non-class row, a group change, stale before reversal, tokens length mismatch;
  - the book chunk: `from` bounds, a chunk resuming over `already_created`, a refusal mid-chunk answering the right
    `created`, the deadline stop, and a retry after a deadline stop that FINISHES the book;
  - the classes `translate`: `shift_done` with its words, `shift_changed`, bare `stale`;
  - a class of a readable but not plannable group refused 403 by the preview, PATCH, done, shift and swap doors;
  - the shift token → id mapping;
  - away days for a leader limited to the led group (D2).

### D8 — Docs in the same delivery

- ADR-0091: a J2b addendum (the doors, the server-side book loop).
- ADR-0090: an addendum (the second reader now serves leaders their led group's days).
- `CLAUDE.md`, `AGENTS.md` and `project-rules.md`: the writer-callers sentence and the away-days sentence.
- `docs/MOBILE.md`, `docs/API_REFERENCE.md` (eight rows) and `SECRETS.md` (the twelfth use also covers the class doors).
- `ministryEventCommit.ts`'s header and `docs/NOTIFICATIONS.md`, wherever they list the callers that send class notices.

## What is NOT protected, on purpose

- A leader who planned a class keeps seeing the shown group's marked days for as long as the sheet is open after being removed as leader. The next read or write is refused by the guard and the writer.
- `collisions` are a warning, as on the web. The writer does not refuse a moved class landing on another meeting's date.
- A «Nuevo libro» retry is trusted to carry the same form as the first chunk: `already_created` counts whatever is
  stored under that token. The phone freezes the form, as the web does; the rows are the actor's own.

## Acceptance (Frank, after TestFlight)

1. «Clases» shows the same rosters, counts and cards as the web for the same group.
2. Create a test class, edit it, mark it «Hecha» and unmark it, delete it; see each step on the web.
3. «Nuevo libro» with 3 classes on a test roster: three «Cap» rows appear on the web, with no emails, as on the web.
4. «Recorrer» on its first class: the preview matches the web's; after it, the web shows a «No hubo clase» row and the
   others a week later.
5. «Cambiar con…» between two of them: their responsables trade on the web. Delete the test roster.
6. As a leader of one group: only that group appears, and a member who marked a class date shows «no disponible».

## Amendments after approval (NOT covered by the approval)

From the two approving rounds' non-blocking notes.

- A1. Every write door runs the rollout (`jovenesRolloutClosed`) right after the guard, as J2a's doors and the web's
  `eventRouteGate` do; a door test pins it.
- A2. The phone's «Nuevo libro» state (freeze, unfreeze, resume, repeat after `unknown`) is a pure reducer with a Swift
  unit test over every D5 book row: a wrong unfreeze after a landed chunk is the only way to duplicate a book.
- A3. No progress loop: the door ALWAYS attempts the first row of a chunk; the deadline is checked only before the
  following rows, so `{ok: true, created}` always has `created > from`.
- A4. A writer refusal on the first row of the first chunk (`{ok: false, created: 0}`) with no earlier `unknown` wrote
  nothing: the form UNFREEZES and discards the tokens, like the no-`created` refusal (better than the web, which stays
  frozen). A book `temporarily_unavailable` follows the same two rules.
- A5. Pins the tests force: `appJovenesClassesDoor.ts` joins the importer list of the `appJovenesPlannerDoor` pin and
  `DELIVERY_CAPABLE_IMPORTS`; the D1 and D3 GETs share route files with wrapped POSTs, so each is
  `withVerificationRunContext(<local fn>)` with the guard first, as J2a's program GET.
- A6. Strict parsers: refusals use J2a's code `invalid_body`; strings are capped at the writer's `LIMITS` (series and
  place one line); the book's `rotation` has 1–60 picks; the shift's `moves` 1–120 unique lower-case UUIDs.
- A7. Shift 400 `invalid_shift` (for example more than 120 rows from the anchor) stays on the preview with the writer's
  words, as the web shows them; only `shift_changed`/`stale` close and reread.
- A8. `swapWith` is dropped from the body: the phone derives the candidates from the roster (`swapCandidates`: the
  roster's other open classes), pinned by a case in the cases file.
- A9. Wording: the box is «Hecho» (GroupClasses.tsx:334); the swap dialog carries «¿Con quién cambia? Cada quien toma el
  día y el capítulo del otro.»; an empty title shows the track's name; every «Hecho» box is disabled while one runs; the
  book's `unknown` sentence is D5's. Several web line citations above drifted by a few lines; the content is right.
- A10. The class window is anchored on today (D1): classes older than 12 months, which the web reaches by moving the page
  month back, stay web-only. Told to Frank.
- A11. NOT protected: a cold start in the middle of a book loses its tokens; a second «Nuevo libro» could then duplicate
  the rows already created (the web has the same exposure on a closed tab).
- A12. The `bookRows` cases include a month end, a year end and 29 February.
- A13. Acceptance steps 2–5 use DRAFT classes or the typed name «Todos», so no member gets an email from a test.
- A14. D8 also updates ADR-0091's J2a «Rejected» line about leaders' away days on the phone.
- A15. The leader away-days widening (D2) is put to Frank explicitly as his ADR-0090 audience decision; until he answers,
  the implementation follows the recommendation (yes, the web's audience) and the ADR-0090 addendum records his answer.

## Notes from the build (after approval)

- A6 as built: the parsers cap strings with J2a's `MAX_TEXT` belt (4000, never a length rule) and leave every limit
  to the web's own checks and the writer, as J2a A10 does; a cap at `LIMITS` in the parser would refuse words the web
  accepts (the writer trims first).
- A8 as built: `swapCandidates` on the phone filters the roster's other `open` classes; it is pinned against the
  golden roster in `JovenesClassesTests.swift` rather than a cases-file entry (the TS function takes stored rows).
- A15: Frank answered 2026-12-10 15:50Z, «Sí, igual que en la web» (ADR-0090 J2b addendum).
- The «Anteriores» fold sits above the months, as on the web (D6 said «at the end»).
- A7 as built: the door's own belt refuses more than 120 `moves` as `invalid_body` before the writer could say
  `invalid_shift`, so the phone shows the generic «no se pudo guardar» words instead of the writer's. Accepted: it needs
  more than 120 later classes in one roster (over two years of weekly classes; a book is at most 60), and the result
  is the same refusal. D5's «400 `invalid_shift` closes» row is
  superseded by A7: it stays on the preview.
