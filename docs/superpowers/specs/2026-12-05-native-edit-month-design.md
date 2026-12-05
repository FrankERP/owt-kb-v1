# Native «Editar mes» for a saved month (A-M3)

Status: draft for adversarial review (critical tier).
Branch: `claude/project-thread-714bbm`. Base: `main` de12dca4 (A-M2 «Editar la propuesta» in production).
Screen design: `2026-12-05-native-edit-month-ux.md` (made with Fable 5.2; mockup published to Frank).

## Requirement

Frank, 2026-12-05 20:55Z, after A-M1 and A-M2: «Se ve bien lo de generar mes y editar las propuestas.
Vamos con lo que sigue». The next item of the native plan's phase 4 is «Editar mes». At 20:57Z:
«En general me gustaría que cada parte que vayamos construyendo tenga las funcionalidades de la web y
un diseño igual o mejor». He chose the full scope over a first narrower slice (decision card closed
on his words).

So: an admin edits a month whose services are already SAVED, from the iPhone, with every function of
the web's stored-mode «Editar mes» (`MonthGenerator.tsx` in stored mode, `PlannerGrid.tsx`,
`ParticipationSidebar.tsx`, `FairnessPreviewPanel.tsx`). The 19 web actions (inventory, verified):

1. Seat a person from a ranked candidate list (search, «No disponible», «Sin declarar», «Ya asignado»,
   recent load, block and rule reasons); unseat.
2. «Asignar de todos modos» on a rule-blocked candidate.
3. «Quitar» a stranded occupant (Tipo no longer fits, unknown id).
4. Move a person to another seat of ANY service of the month; a rule conflict asks «Mover de todos modos».
5. «Copiar a todo el mes» (one instrument/FOH row into every other editable service).
6. «+ Agregar fila» («Nuevo instrumento» / «Nuevo rol FOH»); remove an empty row.
7. Column header: date, a special's name and time, «Cuenta para equidad» (not in a past month).
8. «Pantalla completa» (view only).
9. «+ Nuevo servicio» (an empty unpublished service, immediately).
10. «Intercambiar» → «Equipo completo entre dos fechas» (not Saturday ↔ other).
11. «Intercambiar» → «Una sección entre dos servicios» (Lead, BGV, Coro, instrumentos, FOH).
12. «Llenar especiales…» (greedy fill of empty Lead/BGV/instrument seats of chosen specials, then review).
13. «Equidad · saldo acumulado» (fairness balances by tab; «Registrar elegibilidad de {mes}»).
14. «Limpiar mes…» (delete the month's drafts, opt-in published ones, which mail «ya no participas»).
15. Close with unsaved work («Cerrar de todos modos»).
16. Re-read («Reintentar», «Recargar y verificar»).
17. Participation sidebar (per person counts, «Promedio», «Sin participar este mes», highlight a person).
18. Per-seat and month displays (rule warnings, «Regla anulada», Tipo mismatch, «no declara», over
    target, «Sin cubrir», read-only columns, integrity block).
19. «Guardar N servicios».

## Risk tier

**Critical.** New mutation doors onto three production writers (`editRole` through the saved-month
editor's save, `createRole` through `create_service`, the role DELETE through `delete_services`), and
changes INSIDE the saved-month editor's judge and save (D4: a header date, a new row): a production
writer's trust boundary and a full-roster serializer. Two fresh approvals on identical bytes
(`.agents/skills/adversarial-plan-review/`). Frank's standing go-ahead: as many rounds as needed.

## Non-scope

- **Publishing** stays on its own screens (A-W3). The web's «Editar mes» does not publish either.
- **«Registrar elegibilidad de {mes}»** (item 13's one write) moves to the «Equidad» slice, the next one
  in the native plan («reglas, equidad, disponibilidad»). It is a fourth writer (`fairnessMonthCommit`)
  whose body the web builds in the browser from the eligibility resolver; it deserves its own review.
  The phone shows the panel's balances (D9) and, when the month is registrable, the line «Falta
  registrar la elegibilidad de {mes}. Hazlo en la web por ahora.» It is one of the two web
  functions this slice leaves to the web (with a move to another month, below), said to Frank in the
  delivery message.
- **A date move to another month.** The web's header `DateField` takes any date (`PlannerGrid.tsx:2739`);
  the phone moves a service only within its month, today or later (D4b), because the editor judges one
  month at a time. Moving a service to another month stays on the web, the second function this slice
  leaves there, said to Frank with the first.
- **«Pantalla completa»** has no phone equivalent: the phone's lenses are full screen.
- **Past months** are not offered (the phone lists this month to +3, as A-M1). Past SERVICES inside an
  offered month are shown read-only and never named in an edit the phone builds (A-W4's reach rule:
  an edit there would mail people about a service that already happened). The doors add no date test;
  the writers' reach stays the web's, except where a tool is already stricter (`delete_services`
  refuses a past service).
- **No second judge.** The phone never decides a rule. Every judgement is the server's (D1).

## Evidence (repository premises)

- **The saved-month editor** (`app/mcp/tools/serviceEditor.ts`, ADR-0066): `checkServiceEditsAppResult`
  (`{ month, edits[≤200], seat? }`, ops `place | move | clear | exchange | header`, `force` on place,
  move and exchange) replays the WHOLE edit list from the stored month (`replayStored`: header edits
  first, then seat edits through the planner's gates), judges each changed service as a diff
  (`changeSets` → `judgeTarget`), signs `{service, baseRev, target, diff, mac, unit, lines, waivers?}`,
  derives `groups` and answers `board` (every service: `service, label, date, type, editable, seats`),
  `verdicts`, `refusal`, `warnings`, `needsCard`, `maxGroup` (a group over 6), `monthCheck`
  (`{checked, notes, rules, services, fairness}`), and with `seat`, `candidates`.
  `saveServiceEditsResult` (`{ month, changes[≤31] }`) reads fresh, sorts each change (`already`,
  `changed` → whole call `stale_revision`, `toSave`), refuses a half unit (`unit_incomplete`) or a
  group over 6, re-judges, re-compares diff and lines, checks waivers, then writes one service at a
  time through `editRole(id, parsed, { notices: "inline" })` (45 s hard stop, 30 s start cut-off) and
  answers `services[{service, status}]` (`saved | already | unknown | pending | notSavedRepeat |
  notSavedRecheck | notSavedGroup`) and `next` (`repeat_same_call | check_again`). Every refusal
  returns before the first write.
- **Header today** (`applyHeader`, `headerRefusal`): name and time only on a special;
  `countsForFairness` refused in a past month (F7); a DATE is refused twice: `HEADER` has no `date`,
  and `judgeTarget` → `headerRefusal` answers `date_changed` for `target.date !== stored.date`; the save
  also refuses `target.date !== column.date`.
- **Rows** come only from labels present in the month (`buildStoredGridRows`,
  `storedMonthBoard.ts:62`); a place on an absent row is `unknown_row` (`revise.ts:131`), and the save's
  `judgeTarget` → `diffTargets(board.rows, …)` answers `unknown_row` for a target whose label the fresh
  board lacks (ADR-0066 «review finding 7, accepted»).
- **The writer moves dates.** `editRole` (`roleEditCommit.ts:183-215`) takes `request.date`; a move
  refuses a service with dependencies (setlist, proposal) and checks the destination's occupancy and,
  for a special, its identity, and moves the weekend lock in the same transaction.
- **A-W4's doors** (`/api/app/v1/admin/team-edits/[roleId]/{check,save}`, `appTeamEdit.ts`,
  `appTeamEditDoor.ts`): `requireAppSession(request, { needs: "manager" })`, content-editor 403,
  `freshAdminAccess` (principal `allMembers` from the LIVE role), JSON read, the editor's own zod
  schema, a narrowing. `appTeamEditAnswer` drops `lines`, narrows `board`/`warnings` to one service,
  keeps a refusal's sentence only for `hard_rule`, `same_category_double`, `member_not_eligible`, keeps
  `monthCheck` as `{checked, rules}`, adds `noticesUnconfirmed`; a throw is 503 (check) or
  `outcome_unknown` (save).
- **Create** (`createServiceResult`, `CREATE_SERVICE_INPUT`: `date, type: sunday|saturday|special,
  name?, time?, worshipNight?, countsForFairness?`): idempotent by a hash of the payload and a
  generation; answers `{ok, status: created|already, service}`, `{status: unknown, next:
  repeat_same_call}`, or a refusal (`ambiguous_target` = exists, …).
- **Deletes** (`checkServiceDeletesResult` `{month, include: drafts|all, services?}` → `{deletes:
  [{service, baseRev, line}], token, kept, publishedSkipped, overflow}`; `deleteServicesResult`
  `{month, deletes, token}` → per service `gone | deleted | unknown | pending | notDeleted |
  notDeletedRepeat | notDeletedRecheck`, refusals `stale_revision`/`changed`, `past`, `line`,
  `not_the_checked`). It refuses past services; the web's «Limpiar mes» does not.
- **Fill** (`fillSpecialGroup`, `groupFill.ts:42`): pure, over planner `GridColumn/GridRow/GridCell`,
  `RankMember[]` and `SolverConfig`; answers the filled cells and the unfilled seats.
- **Participation** (`computeParticipation(roles)`, `cellsToParticipantRoles`): pure; the web sidebar
  runs it over the stored roles plus the grid's draft.
- **Fairness read** (`GET /api/admin/fairness?month=&horizon=1`, `assembleFairnessLedger`); the panel's
  rows are `tabRows(data, tab, …)` in `FairnessPreviewPanel.tsx` with its strings in
  `fairnessPreviewModel.ts`; figures through `formatFairnessTenths`.
- **The phone today**: `TeamEditState` (`TeamEdit.swift`) with `TeamEditTarget.service(month, roleId)`
  and `.proposal(handle, service)`; `TeamEdit` cases `place`, `clear`, `exchange` (no service: one
  service); `TeamEditSheet`/`TeamEditBoardView`, `TeamCandidateSheet`, `TeamPersonSheet`,
  `TeamRuleSheet`, `TeamEditBar` (`TeamEditViews.swift`); A7's preview.

## Decisions

### D1. The phone is the saved-month editor's whole-month client

Every seat, row and header edit goes through `checkServiceEditsAppResult` / `saveServiceEditsResult`,
as A-W4 does for one service, now without the one-service narrowing.

- **Rejected: porting the web's browser judge** (`pickJudge`, `moveGate`, `ruleEnforcement`) to Swift: a
  second judge to keep equal by hand, refused by ADR-0062/0063 for the card and A-W4 for the phone.
- **Rejected: the web's save** (N raw PATCHes, no rule check on the server, «the loop continues» past a
  refusal). The editor's save re-judges on a fresh read, signs what the admin confirmed, refuses half a
  move, and a repeat is idempotent. That is the «mejor» part of «igual o mejor».
- **Rejected: N calls of A-W4's per-service doors.** A move between services is ONE signed unit; split
  across two calls, one half could land without the other (ADR-0066 review finding 1).

### D2. Doors

All under `/api/app/v1/admin/`, each with A-W4's guard order: `requireAppSession(request, { needs:
"manager" })`, content-editor 403, `freshAdminAccess` (principal from the LIVE role), JSON read, the
tool's own zod schema, the door's narrowing (D3). Every door that can write or mail is exactly
`export const POST = withVerificationRunContext(postHandler)` with `maxDuration = 60`.

| Door | Body | Calls | Writes |
| --- | --- | --- | --- |
| `POST month-edits/check` | `{ month, edits, seat?, targets?, fill? }` | `checkServiceEditsAppResult(…, "app_check_month_edit")` | nothing |
| `POST month-edits/save` | `{ month, changes }` | `saveServiceEditsResult(…, "app_save_month_edit")` | `editRole` per service, notices inline |
| `POST month-services` | `CREATE_SERVICE_INPUT` | `createServiceResult` (label `app_create_service`) | `createRole` |
| `POST month-deletes/check` | `{ month, include }` | `checkServiceDeletesResult` (label `app_check_month_deletes`) | nothing |
| `POST month-deletes/delete` | `{ month, deletes, token }` | `deleteServicesResult` (label `app_delete_month_services`) | role DELETE per service, notices |
| `GET fairness?month=` | — | `assembleFairnessLedger` (the web GET's own call), horizon 1 | nothing |

The fairness GET's guard is the same with `needs: "manager"`; it returns the web GET's JSON unchanged
(member ids are already the web panel's wire; the phone shows names and tenths).

### D3. What the doors narrow

- **check:** `edits.length ≤ 200` (the schema's). The phone never sends more: a step that would take the
  list past 200 is not added, and the bar says «Guarda tus cambios antes de seguir: ya son muchos para
  revisarlos juntos.» (a full-team swap costs about two edits per person). No narrowing of ops: `move`, `header` and the new
  `row` (D4) are the phone's. `seat`, `targets` and `fill` are mutually exclusive (400).
- **save:** none beyond the schema: `changes` is whatever one check signed. The editor refuses a half
  unit, a group over 6, a stale or unsigned change.
- **create:** `date` within the current CDMX month to +3 and not before today (the phone's own range;
  the tool itself accepts any date).
- **deletes check:** `services` is not accepted (the phone deletes the month's set, as «Limpiar mes»);
  `include` is required.

### D4. Additions to the saved-month editor

Each is additive for the chat and the card unless said; each is in the editor (one judge), never in a door.

**D4a. A new row (`op: "row"`).** `TOKEN_EDIT` (the app schema only; the chat's `NAME_EDIT` is
unchanged) gains `{ op: "row", kind: "instrument" | "foh", label }`. The replay adds the row to the
board when the month has no row of that kind whose label equals it under `normalizeLabel` AND a case
fold (`rowFor` matches without the fold; the fold makes «bajo» a duplicate of «Bajo» instead of a second
row); a duplicate is refused `row_exists`, an empty or over-long label `header_invalid`. The new row's
id is the builder's own (`prefix:writeLabel`), so a later `place` can target it. A row with nobody in it writes nothing: it exists only inside the edit list.
The SAVE's fresh board is extended with the rows the targets' instrument and FOH labels imply, before
the sort and the judge (`withTargetRows(board, targets)`, built through the same row builder from the
labels). This also closes ADR-0066 «review finding 7»: a repeat after half a move onto a custom row
now finds its row instead of answering `unknown_row`.
Why not a row list in the save body: the rows a save needs are exactly those its signed targets name;
deriving them from the targets keeps the save stateless (F3) and adds nothing to sign.

**Row order no longer matters to a signed diff.** `diffTargets` emits `removed`/`added` in `board.rows`
order, and the save refuses `canonicalJson(diff) !== canonicalJson(change.diff)`. With rows that exist
only in an edit list, the check's order (stored rows, then `row` ops in list order) and the save's (stored
rows, then rows implied by the targets) can differ, and after half a group lands a new label becomes a
STORED row at another position. So the wire diff is made canonical where it is minted (`wireDiff` in
`changeSets`) and where it is compared (the save): `removed` and `added` each sorted by `row`, then by
member token, by code unit. The MAC is computed over that canonical diff. `lines` are already compared
as an NFC multiset (F4), so their order needs nothing. A change set signed before this release fails
the save's compare once (`not_the_checked` → «Revisar de nuevo»), which a fresh check re-signs.

**D4b. A header date (`header.date`, `header.force`).** `HEADER` gains `date?: "YYYY-MM-DD"` and, in
`TOKEN_EDIT` only, `force?`. `applyHeader` accepts a date when: the service is editable; the date is
in the check's month; it is today or later (CDMX); a `sunday_role` lands on a Sunday and a
`saturday_role` on a Saturday (`kindOfType`; a special any day); no other column of the month holds
the same identity at that date (a weekend type, or a special with the same normalized name). Otherwise
`date_invalid` with the phone's sentence. `judgeTarget` receives the stored board (check) or the fresh
board (save), never the replayed one, so `headerRefusal` decides a date STATELESSLY from the target
itself: `target.date` in the call's month, today or later, and on the weekday its type requires; on
the save, the MAC vouches that the check accepted the identity, and `editRole` refuses a taken
destination. Then `judgeTarget` treats a moved service's every occupant as an addition at the new date
(its removals board is the column emptied, with the final header): the planner's pick judge runs for
each, so a hard rule, a clash and the whole-board safety net see the service at its new date.
A finding the move adds needs a waiver like any other. A forced header covers the findings ADDED on
its own service (`findingIsRule` over every seat of that column).

**The line.** `changeLines` gains `S.date(label, from, to)` («{label}: la fecha cambia del {from} al
{to}»), rendered from the STORED label and the two dates, first among the header lines; the save
compares it like every line (F4). The confirmation therefore names every date move.

**The forcing flow (phone).** A date move is first checked unforced. When the answer carries
`needsCard`, the app answer also carries the uncovered findings as data, `unconfirmed: [{ service,
sentence, where }]` (the same `E.needsConfirm` inputs the text uses); the phone shows them in the rule
sheet («Mover la fecha rompe estas reglas: …», «No mover» / «Mover de todos modos») and only «Mover de
todos modos» re-sends the step with `header.force: true`. So every finding a force waives was shown to
the admin first.

**The chat is unchanged.** `NAME_EDIT` gets no `date`: the model-visible check keeps refusing a date
(«La fecha de un servicio no se cambia desde aquí», `S.judge.date_changed`, its tool description and
the tool-list digest stay as they are). Only `TOKEN_EDIT`, the card's and the phone's, carries it; the
card does not build one today.
The SAVE accepts `target.date !== column.date` when the change is signed (the MAC covers the target),
still refuses a date outside the month or before today, and hands `editRole` the new date, which
refuses a service with a setlist or proposal (`dependency_conflict`), a taken destination
(`ambiguous_target`/integrity) and moves the weekend lock. Groups: `deriveGroups` orders by date. The check (`changeSets`, today `column.date`) and the save (today `column.date` of the fresh board) both pass the TARGET's date instead, so a moved service is ordered by its new date on both sides and the signed `unit` order matches.

**D4c. `targets` (where can this person go).** The app check takes `targets: { member, row }` and, like
`seat`, skips the month check. For every editable column that shows `row` (`columnShowsRowId`), it runs
the same `serverPickCandidates` it runs for `seat` and answers that member's entry:
`targets: [{ service, row, occupants: [token], available, alreadyAssigned, undeclared, blocked, rule }]`
(only worship members, as `candidates`). It is a forecast for the move sheet; the move itself is still
judged by its own check.

**D4d. `fill` (Llenar especiales).** The app check takes `fill: { services: [id…] }` (specials of the
month, editable, at most 10). After the replay it runs `fillSpecialGroup` over the replayed board for
those columns with the month's members and rules, and answers `fill: { edits: [place…], unfilled:
[{service, row}] }` as token edits the phone appends to its list and checks like any other edit. It
writes nothing and skips the month check. A fill over a refused replay answers the refusal.

**D4e. `participation`.** The app board check (no `seat`/`targets`/`fill`) adds `participation`:
`computeParticipation(cellsToParticipantRoles(replayed board))` plus the saved services of the month
outside the board, as the web sidebar counts them, with members as tokens:
`{ people: [{ token, name, sunLead, satLead, sunBGV, satBGV, coro, especial, total, instrWeeks,
fohWeeks }], idle: [{ token, name, unavailable }] }` (`idle` = worship members with no seat this month;
`unavailable` = marked for every service date of the month).

**D4f. `seatFindings`.** The app board check adds every rule finding of the REPLAYED month that sits on a
seat: `[{ service, row, members: [token], sentence, waived }]`, `waived` when the change's waivers (or
the stored baseline) cover it. Same findings the whole-board safety net computes; the phone shows them
as the web's «⚠ X: {regla}» / «Regla anulada — X: {regla}».

**D4g. `published` on the stored board.** `boardView` adds `published: boolean` for a stored column (the
proposal editor's board leaves it out). The phone needs it to say who gets mail.

**D4h. Labels.** The four new tool labels of D2 join the editor's `tool` unions.

### D4i. A-W4's door refuses what it never offered

`teamEditCheckIssues` (A-W4) is a `switch` with no default, so once `TOKEN_EDIT` gains `row` the
one-service door would admit a new row. It gains `case "row": issues.add("op")`, a `header` already adds
`"op"`, and an exhaustive `default` that adds `"op"` for any op it does not name, so a future op is
refused until a door opts in. A door test sends `row` and a header with `date` to the A-W4 check and
expects 400.

### D5. The answers, translated once (`app/utils/appMonthEdit.ts`, pure)

A-W4's `appTeamEditAnswer` rules, without the one-service narrowing:

- `lines` never forwarded; a refusal keeps its sentence only for `hard_rule`, `same_category_double`,
  `member_not_eligible`, `date_invalid`, `row_exists`; prompts keep only rule sentences.
- `monthCheck` → `{ checked, rules, services, fairness }`. `services` and `fairness` are new to the
  phone; a wording guard (Tests) asserts none of their strings names a tool, «la tarjeta», «el chat»,
  «llamada» or «conector», over a fixture of every line builder (`boardLines`, `fairnessLines`, the `E`
  strings they use).
- `noticesUnconfirmed` as A-W4. A throw: 503 (check), `outcome_unknown` (save).
- **create:** `{ status: created|already, service }`, `{ status: unknown }` → `outcome_unknown`;
  refusals `{ refused, code, detail }` without lines.
- **deletes:** check → `{ deletes: [{service, baseRev, line}], token, kept: [{service, reason}],
  publishedSkipped, overflow }` (the `line`s are human: «sáb 12 dic · Sábado (borrador)»; asserted by the
  wording guard); delete → `services[{service, status}]`, `next`, or a refusal; a throw →
  `outcome_unknown`.

### D6. The phone's model: one state machine for a service, a proposal and a month

`TeamEditTarget` gains `.month(month)`. `TeamEdit` becomes service-aware: `TeamSeatRef` gains
`service`; cases `place(service,row,member,force)`, `clear(service,row,member)`,
`exchange(a,b,force)`, `move(from: TeamSeatRef, toService, toRow, force)`, `header(service, name?,
time?, countsForFairness?, date?, force?)`, `row(kind, label)`. A-W4's and A-M2's targets build only
the cases they did (their doors still narrow), so their wire is byte-identical (contract fixtures).
`TeamEditState` keeps its protocol unchanged and generalizes three things:

- `board` is the answer's `[Service]` (one entry for `.service`/`.proposal`, the month for `.month`).
- **Batches.** `edits` is a list of steps; a step is ONE admin action and holds one or more edits (a
  swap, a copy, a fill, a move). «Deshacer» drops the last step. A refusal with `index = i` drops the
  STEP holding edit `i`; D6 of A-W4 (`hard_rule` on the last edit → «¿Asignar de todos modos?») applies
  when edit `i` is the last edit of the last step and that step is a single edit; a multi-edit step
  refused by a rule shows the sentence and is dropped, with the step's own words: a swap «Ese
  intercambio rompe una regla: …», a copy «Esa copia rompe una regla: …», a fill «El llenado propuso a
  alguien que rompe una regla: …», each followed by «Hazlo persona por persona para asignarlo de todos
  modos.» A replay judges edits in order, so a swap can be refused on an intermediate state its final
  board would not break; person by person is the way out.
- **Save** sends ALL `changes` of the landed answer (raw bytes). Enabled when `changes` is non-empty,
  no refusal, no `needsCard`, no `maxGroup`, the answer is for the steps on screen, nothing in flight,
  no unsettled save. With `maxGroup`: «Estos cambios mueven gente entre más de 6 servicios a la vez.
  Deshaz algunos y guarda por partes.» (the card's parts are not ported: rare, and a part's failure
  leaves the others saved, which the phone would have to explain).

**The save's answers (month).** `next` decides first (`repeat_same_call` → the same body,
`check_again` → drop the steps), then the statuses; an answer with no `next` and every status `saved` or
`already` is done.

| Answer | Screen | Next |
| --- | --- | --- |
| every status `saved`/`already` | sheet closes; toast «Se guardaron N servicios» (+ «No pudimos confirmar los avisos por correo.» when `noticesUnconfirmed`) | re-open from stored (`edits: []`) |
| `stale_revision` (`services` ids) | «{fechas} cambió mientras editabas. No se guardó nada.» | «Revisar de nuevo» (same steps, fresh check: a whole-call refusal before any write, so nothing to drop); «Descartar y volver a cargar» also offered |
| `retry: true` | «No se pudo leer el mes. No se guardó nada en este intento.» | «Intentar de nuevo» (same body) |
| other refusal (pre-write) | the phone's copy for the code | «Revisar de nuevo» (same steps, fresh check) |
| `next: check_again` | «SE GUARDARON k DE N»: each service with its status in words; for a stopped group, who is where now (the board after the re-open shows it) | the steps are DROPPED and the month re-opens from stored (ADR-0066: a list is never replayed after a save started) |
| `next: repeat_same_call` with no `unknown` status (the 30 s start cut-off left services `pending`, or a lock contention left `notSavedRepeat`) | «Se guardaron k de N. Falta terminar.» with each service's status | «Terminar de guardar» (same body: what landed answers `already`) |
| `outcome_unknown`, any `unknown` status, transport, timeout, 5xx | «No sabemos si se guardó todo.» | «Guardar de nuevo» (same body) or «Descartar y volver a cargar» |
| 401/403 | sign-in / «Editar mes es para los admins.» | — |

Why a partial save drops the steps: some services were written (and mailed); replaying the list would
re-place people already placed (`already_in_cell`) or judge against a board the list never saw. The
admin redoes the rest on the stored month, which now shows what landed. That is the card's rule
(ADR-0066 addendum) and what the web's «conserva sus cambios» cannot promise safely.

### D7. Immediate writes never mix with a draft

«Nuevo servicio» and «Limpiar mes…» write at once (as on the web). They are offered only with no steps,
no check in flight and no unsettled save («Guarda o descarta tus N cambios antes de …»), so a write never
races the draft. After either one the month re-opens from stored.

- **Create:** the sheet sends the body; `created`/`already` → the new service opens; `outcome_unknown` →
  «No sabemos si se creó.» + «Crear de nuevo» (same body: the tool's receipt answers `already`);
  `ambiguous_target` → «Ya hay un {tipo} ese día.»; other refusals → the phone's copy.
- **Delete:** the sheet runs the deletes check with `include` from its switch («Incluir los N
  publicados» off by default; on, it says «Su equipo recibe el correo «ya no participas».»), lists the
  `line`s and `kept` reasons, and «Mantén para borrar N servicios» (hold 1 s) sends `{month, deletes,
  token}` untouched. `outcome_unknown`/`unknown`/`pending`/`notDeletedRepeat`/`repeat_same_call` →
  «Borrar de nuevo» (same body; what is gone answers `gone`); `stale_revision`/`line`/`not_the_checked`
  → «El mes cambió. Revisa de nuevo.» (runs the check again); `past` cannot occur (the check never lists
  one). The card's rule holds: one «Borrar de nuevo» after a contention, then only a fresh check.

### D8. Month actions that become edits

The phone builds these as ONE step of plain edits and checks them; the server judges each edit.

- **Swap a whole team** between two services A and B (not Saturday ↔ other: the phone disables it,
  and the replay would refuse a row the column does not show anyway): for every row both show, `clear`
  every occupant of A and of B, then `place` B's former occupants in A and A's in B, keeping order. A
  person in both stays (no clear, no place for them on that row).
- **Swap a section** (Lead, BGV, Coro, instrumentos, FOH): the same over that section's rows only.
- **Copy to the month** (an instrument or FOH row of service S): for every OTHER editable, not-past
  service T showing the row, `clear` T's occupants not in S's, `place` S's occupants not in T's.
- **Fill specials:** the `fill` answer's edits.
- **Move** (person sheet «Llevar a otro servicio»): one `move` to a free seat; «Intercambiar con X» is
  one `exchange`; «Reemplazarlo» is `clear` X then `move`.
- **New row:** one `row` edit; «Quitar {fila} del mes» is only offered for a row this draft added and
  nobody holds (it drops that step); a stored row disappears by itself once nobody holds it.

The confirmation before saving shows every change's `lines` grouped by service, then the warnings, then
who gets mail: for each PUBLISHED service in `changes`, the names in its `diff` (added and removed),
«reciben el aviso del cambio»; drafts mail nobody (ADR-0054). A published service whose date moves adds «Su equipo no recibe aviso del
cambio de fecha.» (`docs/NOTIFICATIONS.md`: a date move does not notify).

### D9. Screens

As `2026-12-05-native-edit-month-ux.md`: an «Editar mes» entry on the Admin tab; month segments (this
month to +3); three lenses over one draft — **Servicios** (compact cards, summary chips «Sin cubrir ·
N», «Reglas · N», «Con cambios · N» that filter, past services folded read-only), **Lugares** (one
row across the month: «Copiar a todo el mes», «+ Lugar»), **Personas** (`participation`, a highlight
mode, and the fairness panel from the GET, read-only); one service opens A-W4's `TeamEditBoardView`
unchanged with a date strip; the person sheet gains «Llevar a otro servicio» (the `targets` forecast)
and «Ver a {nombre} en el mes»; «···» holds Nuevo servicio, Intercambiar, Llenar especiales, Nuevo
instrumento o rol FOH, Equidad, Limpiar mes; one bar, one confirmation, the result states of D6.
Leaving or switching month with steps asks «¿Descartar los N cambios de {mes}?».

### D10. Copy

The phone words every screen (A-W4 D10): its own table keyed by code/detail/status; the editor's human
sentences only where A-W4 allows them plus D5's additions; never a tool's text line.

## What is NOT protected, said plainly

- A month check judges the whole month and reads the fairness ledger: 1–3 s on a full month. A7's
  preview applies (the board draws the step at once, «Revisando…»), extended to `move` and to steps.
- A swap or copy refused by a rule cannot be forced as a whole: the admin forces person by person.
- `targets` is a forecast on the board the check saw; the move's own check is the judgement.
- A date move cannot be forced past `editRole`'s own refusals (setlist, proposal, taken date).
- A date move judges every occupant as an addition, so a service holding a stranded occupant (Tipo no
  longer fits: `member_not_eligible`) or a stored double (`same_category_double`) cannot move until that
  seat is fixed; `editRole` alone would only refuse a clash the write ADDS. The phone's copy: «{nombre}
  ya no puede estar en {fila}; quítalo antes de cambiar la fecha.»
- The card's app-only check accepts `row` and `header.date`/`force` (it does not build them today); both
  are judged the same way. The model-visible chat is unchanged (D4b).
- Rollback is a revert of the PR; the editor additions are additive except D4b's relaxed date checks and
  D4a's extended save rows, which a revert removes with them.

## Tests

- **Editor (vitest):** `row` (added, duplicate incl. case, place onto it, save onto a fresh board without
  it, the ADR-0066 finding-7 repeat; two new rows, one instrument and one FOH, on one service; two
  services naming them in opposite order; the half-group repeat with two new rows), the canonical diff
  at mint and compare; `header.date` (weekday, month, past, identity taken, every occupant judged
  at the new date, a forced move's waivers, the save hands `editRole` the new date, the MAC binds it,
  the date line in `changeLines` and its compare, `unconfirmed` as data, the chat's `NAME_EDIT` still
  refusing a date); `targets`; `fill` (edits equal `fillSpecialGroup`'s cells as places);
  `participation` equals the sidebar's for the same roles; `seatFindings` waived flags; `published`.
- **Doors:** the guards before any read, the principal from the live role, D3's narrowings, the exact
  `withVerificationRunContext` wrap on every writing door (source assertion), `serviceCommitCallers`
  pins (the editor module, `createService`, `serviceDeletes` importers).
- **Translation and wording:** `appMonthEdit` over fixtures of every answer kind; the wording guard over
  `monthCheck.services/fairness` builders and delete lines.
- **Contract fixture** `native/contract/month-edit-bodies.json`: check/save bodies (each op), answers,
  create and delete bodies and answers, decoded by vitest and XCTest; A-W4's and A-M2's fixtures
  unchanged (their bodies are byte-identical after D6).
- **XCTests:** steps and undo; a refusal drops its step; the forced-last-edit rule only for single-edit
  steps; save gating incl. `maxGroup`; every row of D6's table; swap/section/copy edit synthesis
  (persons in both, order, Saturday); create and delete outcomes; D7's gating.
- **Snapshots:** the three lenses, one service with the date strip, the move sheet, the month actions,
  «Nuevo servicio», the save confirmation, a partial-save result.

## Docs in the same delivery

ADR-0066 addendum (D4: rows, dates, the phone as a client, finding 7 closed), ADR-0091 addendum (A-M3),
API_REFERENCE (six rows), MOBILE, UTILITIES (`appMonthEdit`), MCP.md (the app-only check's `row`, `header.date`, `targets`, `fill`, and the new answer fields), CLAUDE.md /
AGENTS.md / project-rules (the admin write paths line: the new doors onto `editRole`, `createRole`
and the DELETE; the «MCP proposal editor» paragraph: the month check door also mints waiver tokens),
the spec's review log.
