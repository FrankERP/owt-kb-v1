# Native «Clases del grupo» (J2b)

Status: DRAFT for review. Author: the native-app thread, 2026-12-10. Review log: `2026-12-10-native-jovenes-classes-design-review-log.md`.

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
| Roster picker | a `Select` of the group's rosters (`lesson.series`), the one with the next class first (`groupRosters`); the roster line «8 de 12 clases» | same order; a `Menu` button; the same counts |
| «Nueva clase» | a sheet: Rol (series, typed), Fecha, Hora, Lugar, Tema (title), Tipo (Libro · Corazón · No hubo clase, `LESSON_TRACKS`, `CORAZON_HELP`), Responsable (a member of the group or a typed name such as «Todos»; hidden for «No hubo clase»), Hecha, Notas, Publicada; Otro Nivel and Invencibles default to 11:40, Oasis Tepepan (`CLASS_DEFAULTS`) | same sheet, same defaults, same checks (`classProblem`) |
| A class card | date tile, title, Libro/Corazón chip, time/place, the responsable with a face, «Borrador», the AwayNote (someone who marked the date), notes; the «Hecha» checkbox; a menu with Editar · Recorrer · Cambiar con…; past classes folded under «Anteriores» | same card and menu; «Hecha» is a check button on the card |
| «Hecha» | one tap flips `lesson.done` (a PATCH with `_rev` and the whole lesson) | same, one door (D4c) |
| «Nuevo libro» | Libro, first chapter, how many classes (1–60), first date, every N days, Hora, Lugar, the rotation of responsables (a list), Publicadas. It creates «Cap N» rows one POST at a time with one UUID token per row, minted once; the form freezes after the first POST, so a retry never duplicates a row; `announce: false`; on a stop it says «Se crearon 3 de 10…» | same form; the server runs the loop (D4d); same freeze, same words |
| «Recorrer» | for an open class: a preview list (every later class of the roster moves one week, skipping «No hubo clase» dates, with the collisions named), then one POST `…/shift` with the anchor's `_rev`, a marker token and the previewed ids; the writer adds a draft «No hubo clase» row on the anchor's date; a held later class refuses with `SHIFT_DONE_WORDS` | same preview (computed by the server, D3), same confirmation, same words |
| «Cambiar con…» | for an open class: pick another open class of the same roster (`swapCandidates`), one POST `…/swap` under both revisions; the two classes trade their people | same picker, same write |
| Delete | in the class sheet, two steps | same |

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
4. «Nuevo libro» moves a client-side retry loop to the server. That is a recovery protocol.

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
- Then `readJovenesPeople({ awayFor: access, today })` (see D2 for who receives `away`).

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
- `awayNames` is the web card's `AwayNote`: the people on the class who marked its date, for a reader `awayVisibleTo` allows. Otherwise `[]`.
- No dotted `_id`, member id, `createdBy` or raw `lesson` object crosses. `track` and `done` cross as fields.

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
2. Find the class by token. If it is not readable, answer 404 `gone`. If it is not open, answer 400 with the writer's own words for `invalidShift`.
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
- It lives in a new module, `appJovenesClassesDoor.ts`, beside J2a's. It reuses J2a's exported `reverser`, `storedRow`, `callWriter` and answer helpers, moving them to a shared file only if an import cycle requires it.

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

**d. «Nuevo libro»: `POST /api/app/v1/jovenes/classes/book`**, body `{form: BookForm, tokens: [uuid]}`.
1. The door reverses every rotation member and runs `bookProblem`.
2. It refuses a group the viewer may not plan, before any write.
3. It builds `rows = bookRows(form)` and requires `tokens.length === rows.length`, with every token a unique lower-case UUID.
4. Then, IN ORDER, for each row it calls `createMinistryEvent` with `{…classBody(row), token: tokens[i], announce: false}`.
   - A 409 `already_created` counts as done, as on the web. That is the retry.
   - The first other refusal stops the loop.
5. The door answers `{ok: true, created: rows.length}`, or `{ok: false, created: i, error, message}` with that refusal's status.
6. If the time budget runs out, it answers 503 `unknown` with `created: i` and stops before the next row.
   - The budget is checked before each row: the route's 60 s minus a 10 s margin, the A-M2/N-P1 deadline pattern.
   - A write already sent completes or throws; the door never abandons one mid-call.

The phone:
- mints the tokens ONCE, when the person taps «Crear»;
- freezes the form after any answer that is not a full success;
- repeats with the SAME tokens on «Intentar de nuevo». Rows already created answer `already_created` and count;
- shows the web's words «Se crearon N de M. …».

A lost answer is `unknown`. The phone keeps the form frozen, offers «Intentar de nuevo» with the same tokens, and rereads the roster when the sheet closes, as J2a A14.

*Why on the server, not the web's client loop:* a phone on a mobile network drops more connections. One request with an idempotent loop and a resumable token list makes the same set of writes with one round trip, and a retry is still exact.

*What it costs:* one route invocation of up to 60 create transactions. Each is a single-document create. The writer's shift cap is 120 rows, so 60 rows is in range.

**e. «Recorrer»: `POST /api/app/v1/jovenes/classes/[token]/shift`**, body `{rev, marker, moves: [token]}`.
- `marker` and `moves` come from D3.
- The door maps each token to its dotted id (`ministryEvent.<token>`, the module's one helper; it is not a person token).
- It calls `shiftMinistryLesson` with `{_rev: rev, token: marker, ids}`.
- The writer's handshake decides. A roster that changed since the preview answers the writer's own 409 or 400, which the phone shows and then rereads the preview.

**f. «Cambiar con…»: `POST /api/app/v1/jovenes/classes/[token]/swap`**, body `{rev, with: {token, rev}}`. The door forwards the call to `swapMinistryLessons` with the same shape. Tokens are meeting UUIDs.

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
| book 503 `unknown` / lost | stay frozen, «No pudimos confirmar cuántas se crearon. Intenta de nuevo: no se duplica ninguna.» |
| shift 409 `SHIFT_DONE_WORDS` | stay on the preview with those words (the web keeps its dialog) |
| shift 409 stale / 400 invalidShift | close the preview, toast the words plus «Ábrela de nuevo para ver los cambios.», reread |
| done (any refusal) | toast the words; on stale, reread (the web's `toggleDone`) |

### D6 — Screens

- The «Clases» segment of J2a's planner stops opening the web.
  - It shows the group chips and the roster `Menu` with «8 de 12 clases».
  - Then two buttons, «Nueva clase» and «Nuevo libro».
  - Then the months, each class as a card in the group's colour (ADR-0086, `jovenesGroupStyle`) with its monogram, with «Anteriores» folded at the end.
- A leader still starts on «Grupos» (J2a D7). Once «Clases» is native, a leader starts on «Clases», as on the web («initial = classes» for a non-admin). J2a's controller change is a one-line D7 update.
- The card's «⋯» menu offers:
  - Editar;
  - Recorrer, when the class is open;
  - Cambiar con…, when the class is open and `swapWith` is not empty.
- «Hecha» is a round check on the card, with 44 pt hit space. A tap greys the card while the door runs; there is no optimistic flip.
- The sheets:
  - **Class:** J2a's field pieces, the person picker filtered to the group's members, a typed-name option, and «No disponible» from `away`.
  - **Book:** the rotation is a list of picks with add, remove and reorder.
  - **Shift preview:** a list of «Cap 3 · 7 dic → 14 dic» with the collisions in the warning tone, and «Recorrer» in the primary style.
  - **Swap:** a list of the candidates with their date and responsable. Tapping one asks to confirm.
- Snapshots `43-clases` (admin, light and dark) and `44-nuevo-libro`.

### D7 — Contract and guards

- Goldens: `native/contract/jovenes-classes-bodies.json`, generated by the door tests with `UPDATE_JOVENES_CLASSES_CONTRACT=1`. They hold the read, the preview, each write answer, and the book's partial and full answers.
- Swift decodes the goldens in `JovenesClassesTests.swift`.
- Door tests cover:
  - every refusal before a write: group not plannable, a non-class row, a group change, stale before reversal, tokens length mismatch;
  - the book loop resuming over `already_created` and stopping at the deadline;
  - the shift token → id mapping;
  - away days for a leader limited to the led group (D2).

### D8 — Docs in the same delivery

- ADR-0091: a J2b addendum (the doors, the server-side book loop).
- ADR-0090: an addendum (the second reader now serves leaders their led group's days).
- `CLAUDE.md`, `AGENTS.md` and `project-rules.md`: the writer-callers sentence and the away-days sentence.
- `docs/MOBILE.md`, `docs/API_REFERENCE.md` (six rows) and `SECRETS.md` (the twelfth use also covers the class doors).

## What is NOT protected, on purpose

- A leader who planned a class keeps seeing the shown group's marked days for as long as the sheet is open after being removed as leader. The next read or write is refused by the guard and the writer.
- `collisions` are a warning, as on the web. The writer does not refuse a moved class landing on another meeting's date.

## Acceptance (Frank, after TestFlight)

1. «Clases» shows the same rosters, counts and cards as the web for the same group.
2. Create a test class, edit it, mark it «Hecha» and unmark it, delete it; see each step on the web.
3. «Nuevo libro» with 3 classes on a test roster: three «Cap» rows appear on the web, with no emails, as on the web.
4. «Recorrer» on its first class: the preview matches the web's; after it, the web shows a «No hubo clase» row and the
   others a week later.
5. «Cambiar con…» between two of them: their responsables trade on the web. Delete the test roster.
6. As a leader of one group: only that group appears, and a member who marked a class date shows «no disponible».

## Amendments after approval (NOT covered by the approval)

(none yet)
