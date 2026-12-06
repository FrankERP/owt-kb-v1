# Native «Editar mes» for a saved month (A-M3)

Status: APPROVED (rounds 8 and 9 on `4e536fc2`, review log beside this file); post-approval amendments A1–A18 at the end are not reviewed (A15–A18 written at delivery).
Branch: `claude/project-thread-714bbm`. Base: `main` de12dca4 (A-M2 «Editar la propuesta» in production).
Screen design: `2026-12-05-native-edit-month-ux.md` (made with Fable 5.2; mockup published to Frank).

## Requirement

Frank, 2026-12-05 20:55Z, after A-M1 and A-M2: «Se ve bien lo de generar mes y editar las propuestas.
Vamos con lo que sigue». The next item of the native plan's phase 4 is «Editar mes». At 20:57Z:
«En general me gustaría que cada parte que vayamos construyendo tenga las funcionalidades de la web y
un diseño igual o mejor». He chose the full scope over a first narrower slice (decision card closed
on his words). At 22:10Z, asked on a card whether «Registrar elegibilidad» and a move to another month
could stay on the web for now, he chose «No, mételas en esta parte»: both are in this slice (D11, D4l).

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
13. «Equidad · saldo acumulado» (fairness balances by tab with each row's «Motivo» and the people
    outside the line; «Registrar elegibilidad de {mes}»).
14. «Limpiar mes…» (delete the month's drafts, opt-in published ones, which mail «ya no participas»).
15. Close with unsaved work («Cerrar de todos modos»).
16. Re-read («Reintentar», «Recargar y verificar»).
17. Participation sidebar (per person counts, «Promedio», «Sin participar este mes», highlight a person).
18. Per-seat and month displays (rule warnings, «Regla anulada», Tipo mismatch, «no declara», over
    target, «Sin cubrir», read-only columns, integrity block).
19. «Guardar N servicios».

## Risk tier

**Critical.** New mutation doors onto five production writers (`editRole` through the saved-month
editor's save, `createRole` through `create_service`, the role DELETE through `delete_services`,
`swapRoles` through `swap_assignment`'s function, `commitFairnessMonths` through a new door, D11), and
changes INSIDE the saved-month editor's judge and save (D4: a header date, a new row): a production
writer's trust boundary and a full-roster serializer. Two fresh approvals on identical bytes
(`.agents/skills/adversarial-plan-review/`). Frank's standing go-ahead: as many rounds as needed.

## Non-scope

- **Publishing** stays on its own screens (A-W3). The web's «Editar mes» does not publish either.
- **A move to a month outside the phone's range** (before this month or after +3). The web's `DateField`
  takes any date (`PlannerGrid.tsx:2739`); the phone moves within this month to +3, today or later (D4b,
  D4l). Listed among the differences told to Frank (D12).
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
- **Swaps** («Intercambiar», items 10 and 11): NOT a draft edit on the web. `MonthGenerator.tsx:3834` and
  `:3961` POST `{ kind: "team" | "section", path?, roles: [{id, rev}, {id, rev}] }` to
  `/api/admin/roles/swap` → `swapRoles` (`roleSwapCommit.ts`), one of the ten admin write paths: it asserts
  both revisions and locks in ONE transaction (a partial swap is impossible), refuses a Saturday ↔ other
  team swap and a Saturday Chorus section, judges no rule, and queues each published service's notices.
  The MCP tool `swap_assignment` (`swapAssignmentResult`, `swapAssignment.ts`) calls it with the
  planner's admission first (`writes/swapAdmission.ts`) and answers a structured report.
- **«Registrar elegibilidad de {mes}»** (item 13's one write, UI-6, `FairnessPreviewPanel.tsx:13-19,
  204-270, 341-400`): offered when the GET's engine is v3 and the month is between the current one and
  `RECORD_LIMITS.monthsAhead` ahead; replaced by «… ya tiene servicios guardados: su registro ya no se
  puede reemplazar» when `horizon.recordBinds`. The browser builds the body with
  `resolveMonthEligibility({ month, config, members })` (`fairnessEligibility.ts:118`, pure, not a client
  module) from the on-screen rules and members, and sends `PUT /api/admin/fairness/months`
  `{ months: [{ ...body, source: "manual", expectedRev: horizon.record?.rev ?? null }] }`; that route is
  manager-not-content-editor, `recordedBy` = the session's member id, and delegates to
  `commitFairnessMonths` (`fairnessMonthCommit.ts:137`: engine gate, `validatePut`, then
  `executeFairnessMonthWrites`; a byte-identical replay answers `unchanged`; a stale `expectedRev` is a
  409). The dialog's lines and refusal copy are `REGISTRAR` and `REFUSAL_COPY` (`fairnessPreviewModel.ts:352-393`).
- **Fill** (`fillSpecialGroup`, `groupFill.ts:42`): pure, over planner `GridColumn/GridRow/GridCell`,
  `RankMember[]` and `SolverConfig`; answers the filled cells and the unfilled seats.
- **Participation** (`computeParticipation(roles)`, `cellsToParticipantRoles`): pure; the web sidebar
  runs it over the stored roles plus the grid's draft.
- **Fairness read** (`GET /api/admin/fairness?month=&horizon=1`, `assembleFairnessLedger`); the panel's
  rows are `tabRows(data, tab, …)` (`fairnessPreviewModel.ts:225`, a module with no `"use client"`, so the
  door may call it), drawn by `FairnessPreviewPanel.tsx`; figures through `formatFairnessTenths`.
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
- **Swaps are the exception, on purpose: they keep the web's writer** (D7). Rejected: synthesizing a
  swap as clears and places through the editor. It would be weaker than the web twice: not atomic (two
  `editRole` writes, each mailing its team, so half a swap could land and mail before the other half),
  and not always possible (every `place` goes through the pick gate, so a team carrying a breach the
  web would swap is refused whole and cannot be forced). `swapRoles` is one transaction and is what the
  web and the chat already call.
- **Rejected: N calls of A-W4's per-service doors.** A move between services is ONE signed unit; split
  across two calls, one half could land without the other (ADR-0066 review finding 1).

### D2. Doors

All under `/api/app/v1/admin/`, each with A-W4's guard order: `requireAppSession(request, { needs:
"manager" })`, content-editor 403, `freshAdminAccess` (principal from the LIVE role), JSON read, the
tool's own zod schema, the door's narrowing (D3). Every door that can write or mail is exactly
`export const POST = withVerificationRunContext(postHandler)` with `maxDuration = 60`.

| Door | Body | Calls | Writes |
| --- | --- | --- | --- |
| `POST month-edits/check` | `{ month, edits, seat?, targets?, fill?, copy?, incoming? }` (`APP_MONTH_CHECK_INPUT`, D4j) | `checkServiceEditsAppResult(…, "app_check_month_edit", { month: true })` | nothing |
| `POST month-edits/save` | `{ month, changes }` | `saveServiceEditsResult(…, "app_save_month_edit", { allowDateMove: true })` | `editRole` per service, notices inline |
| `POST month-services` | `CREATE_SERVICE_INPUT` | `createServiceResult` (label `app_create_service`) | `createRole` |
| `POST month-swaps` | `{ month, kind: "team" \| "section", path?, services: [{serviceId, rev}, {serviceId, rev}] }` (the door takes `month` off and parses the rest with `SWAP_ASSIGNMENT_INPUT`) | `swapAssignmentResult` (label `app_swap_month_services`) | `swapRoles`, one transaction, notices |
| `POST month-deletes/check` | `{ month, include }` | `checkServiceDeletesResult` (label `app_check_month_deletes`) | nothing |
| `POST month-deletes/delete` | `{ month, deletes, token }` | `deleteServicesResult` (label `app_delete_month_services`) | role DELETE per service, notices |
| `POST fairness/register` | `{ month, expectedRev }` | `resolveMonthEligibility` over a FRESH read, then `commitFairnessMonths` (D11) | the month's `fairnessMonth` record |
| `GET fairness?month=` | — | `loadFairnessLedger` (the web GET's own call, which ends in `assembleFairnessLedger`), horizon 1 | nothing |

The fairness GET's guard is the same with `needs: "manager"`. It does NOT return the web GET's JSON: it
answers a projection (D5) with members as tokens and names, every column the panel shows (its «Motivo»
sentences included) and no member id, keeping ADR-0091's «no member id on the wire» (recorded in its
addendum).

### D3. What the doors narrow

- **check:** `edits.length ≤ 200` (the schema's). The phone never sends more: a step that would take the
  list past 200 is not added, and the bar says «Guarda tus cambios antes de seguir: ya son muchos para
  revisarlos juntos.» No narrowing of ops: `move`, `header` and the new
  `row` (D4) are the phone's. `seat`, `targets`, `fill` and `copy` are mutually exclusive (400).
- **save:** none beyond the schema: `changes` is whatever one check signed. The editor refuses a half
  unit, a group over 6, a stale or unsigned change.
- **swap:** the tool's own schema (`kind` team or section, never a seat; two services); both services
  must be of the body's `month` and today or later in CDMX (checked against the two stored dates before
  the call, 400 otherwise; swap admission has no past test of its own). The tool's admission and `swapRoles`' topology rules do the rest.
- **create:** `date` within the current CDMX month to +3 and not before today (the phone's own range;
  the tool itself accepts any date).
- **incoming:** at most one id, only with no `seat`/`targets`/`fill`/`copy`, and the edit list holds only
  that service's one header `date` edit (400 otherwise; D4l).
- **deletes check:** `services` is not accepted (the phone deletes the month's set, as «Limpiar mes»);
  `include` is required.

### D4. Additions to the saved-month editor

Each is additive for the chat and the card unless said; each is in the editor (one judge), never in a door.

**D4a. A new row (`op: "row"`).** `MONTH_EDIT` (D4j: the month door's schema only; `TOKEN_EDIT` and the
chat's `NAME_EDIT` are unchanged) has `{ op: "row", kind: "instrument" | "foh", label }`. The replay adds the row to the
board when the month has no row of that kind whose label equals it under `normalizeLabel` AND a case
fold (`rowFor` matches without the fold; the fold makes «bajo» a duplicate of «Bajo» instead of a second
row); a duplicate is refused `row_exists`, an empty or over-long label `header_invalid`. The new row's
id is the builder's own (`prefix:writeLabel`), so a later `place` can target it. A row with nobody in it writes nothing: it exists only inside the edit list.
BOTH judges' boards are extended with the rows the targets' instrument and FOH labels imply
(`withTargetRows(board, targets)`, built through the same row builder from the labels): the check's
`changeSets` judges on the stored board (`serviceEditor.ts:652`), which lacks a new row too, and the
save's fresh board, before the sort and the judge. A label is accepted only when `prefix:label` fits
`ROW` (80 characters) and `serializeStoredColumn`'s write-label check passes it; otherwise the `row` op
is refused `header_invalid` with its index, never a later `server_error`. This also closes ADR-0066 «review finding 7»: a repeat after half a move onto a custom row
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

**D4b. A header date (`header.date`, `header.confirms`).** The shared `HEADER` object (`serviceEditor.ts:141`,
which both `TOKEN_EDIT` and `NAME_EDIT` spread) and `TOKEN_EDIT` itself are UNTOUCHED. `MONTH_EDIT`'s
header variant (D4j) is
`z.object({ ...HEADER, date: <a YYYY-MM-DD string>.optional(), confirms: z.array(<finding key>).max(50).optional() }).strict()`
(the finding key is the proposal editor's `confirms` form, A5: `keyView` in `editorView.ts`, members as
tokens), so only the phone's month door can carry a date. There is no boolean `force` on a header.
**A date refusal in the replay** answers code `date_invalid` with the header edit's `index` and its
sentence (today every header refusal in the replay is coded `column_not_created`, `serviceEditor.ts:621`;
the date rules get their own code so the phone's copy can name them).
`applyHeader` accepts a date when: the service is editable; the date is in the check's month; it is
today or later (CDMX); a `sunday_role` lands on a Sunday and a `saturday_role` on a Saturday
(`kindOfType`; a special any day); and the identity at that date (a weekend type, or a special with the
same normalized name) is held by NO role other than the service itself, neither on the replayed board
NOR among the month's STORED roles the editor read (`adminRoles`, translated into a column or not, so an
untranslated role on that date counts too). The stored test is what keeps a signed set of moves completable: `editRole`
checks the stored destination (`roleEditCommit.ts:205-228`), so a chain (the 3rd → 10th while the 10th
→ 17th) would pass a replay-only test and fail at the write. A destination a stored service still holds
is refused `date_invalid` with «Esa fecha ya la tiene {servicio}. Si también lo vas a mover, guarda ese
cambio primero.» (to exchange two services' dates, one moves to a free date first: three saves; for a
whole team between two dates «Intercambiar» is the one-step way). Otherwise `date_invalid` with the phone's
sentence for the rule that failed.
**When the date rules run.** `judgeTarget` receives the stored board (check) or the fresh board (save),
never the replayed one, so `headerRefusal` decides a date STATELESSLY, and ONLY when `target.date !==
stored.date`: then the target's date must be in the call's month, today or later, on the weekday its
type requires, and the move must be allowed for the caller (below). An unmoved target is judged exactly
as today, so an edit to a past service, the F7 `past_counts` path and a legacy weekend role stored on an
off weekday are unchanged. On the save, the MAC vouches that the check accepted the identity, and
`editRole` still refuses a destination taken since. Then `judgeTarget` treats a moved service's every occupant as an addition at the new date
(its removals board is the column emptied, with the final header): the planner's pick judge runs for
each, so a hard rule, a clash and the whole-board safety net see the service at its new date.
A finding the move adds needs a waiver like any other. **A header's `confirms` covers exactly the
findings whose key it names** (equality of the canonical key view), nothing else on the column: a finding
the admin was not shown is never covered. Two header edits on one service: their `confirms` are a union,
and any added finding outside it stays in `unconfirmed`, so a second date move, a rules change between
checks, or a later step that adds a finding answers `needsCard` again.

**What a move signs and mails.** «Every occupant as an addition» is the JUDGING loop only. A moved
service's wire `diff`, its «entra/sale» lines and the confirmation's mail names stay the real seat diff
(stored seats vs target seats), so a pure date move signs an empty `diff`, one date line, and names
nobody for mail (`docs/NOTIFICATIONS.md:1100`: a date move notifies nobody).

**A judge refusal on a moved service** (`member_not_eligible`, `same_category_double`) carries, in the
app answer only, `service` and `seat: { row, member }` (the stored occupant the move cannot carry), so
the phone can say «{nombre} ya no puede estar en {fila}; quítalo antes de cambiar la fecha.»

**The line.** `changeLines` gains `S.date(label, from, to)` («{label}: la fecha cambia del {from} al
{to}»), rendered from the STORED label and the two dates, first among the header lines; the save
compares it like every line (F4). The confirmation therefore names every date move.

**The forcing flow (phone).** A date move is first checked with no `confirms`. When the answer carries
`needsCard`, the app answer also carries the uncovered findings as data, `unconfirmed: [{ service, key,
sentence, where }]` (`key` in the `confirms` form; `sentence`/`where` the same `E.needsConfirm` inputs the
text uses); the phone shows that service's ones in the rule sheet («Mover la fecha rompe estas reglas:
…», «No mover» / «Mover de todos modos») and only «Mover de todos modos» re-sends the step with those
`key`s appended to its header's `confirms`. So every finding a header waives was shown to the admin
first, and its waiver token names it.

**The chat and the card are unchanged.** No registered tool's schema changes: `NAME_EDIT`, `TOKEN_EDIT`,
`CHECK_SERVICE_EDITS_APP_INPUT` and `CHECK_SERVICE_EDITS_INPUT` stay byte for byte, so the tool-list digest
(`toolListVersion.ts`, which hashes every registered input schema, app-only twins included) does not
move and no grant gets a refresh note. Their strict schemas keep rejecting a `date` or `confirms` key. The
model-visible save (`tool = "save_service_edits"`) and the card's save (`"save_service_edits_app"`) keep
refusing any moved target with `date_changed` («Desde el chat no se cambia la fecha de un servicio; hazlo
en /admin.», `v3Copy.ts:724`): `judgeTarget` gains an option `allowDateMove`, passed true ONLY by the
phone's two month doors (the check, through `{ month: true }`, and the save).
With `allowDateMove`, the SAVE accepts `target.date !== column.date` when the change is signed (the MAC
covers the target), refuses a moved date outside the month or before today, and hands `editRole` the new date, which
refuses a service with a setlist or proposal (`dependency_conflict`), a taken destination
(`ambiguous_target`/integrity) and moves the weekend lock. Groups: `deriveGroups` orders by date. The check (`changeSets`, today `column.date`) and the save (today `column.date` of the fresh board) both pass the TARGET's date instead, so a moved service is ordered by its new date on both sides and the signed `unit` order matches.

**D4c. `targets` (where can this person go).** The app check takes `targets: { member, row }` and, like
`seat`, skips the month check. For every editable, NOT-PAST (CDMX today or later) column that shows
`row` (`columnShowsRowId`), it runs
the same `serverPickCandidates` it runs for `seat` and answers that member's entry:
`targets: [{ service, row, occupants: [token], available, alreadyAssigned, undeclared, blocked, rule }]`
(only worship members, as `candidates`). It is a forecast for the move sheet; the move itself is still
judged by its own check.

**D4d. `fill` (Llenar especiales) and `copy` (Copiar a todo el mes), computed and pre-judged by the
server.** The app check takes `fill: { services: [id…] }` (specials of the month, editable, not past, at most 10;
a past one is refused `invalid_request`)
or `copy: { service, row }` (an instrument or FOH row). After the replay it builds the candidate edits:
for `fill`, `fillSpecialGroup` over the replayed board for those columns with the month's members and
rules; for `copy`, for every OTHER editable, not-past service showing the row, `clear` its occupants not
in the source's and `place` the source's occupants not in it. Then it REPLAYS the candidate edits on the
replayed board in the order it will answer them, service by service: a service whose edits a gate
refuses is left out whole (copy: `skipped: [{service, sentence}]`; fill: its seats join `unfilled`). It
answers `{ edits, skipped }` (copy) or `{ edits, unfilled: [{service, row}] }` (fill): token edits, in
that order, that the phone appends as one step and checks like any other step, so the step's own check
is expected to pass. `fillSpecialGroup` gets the editor's `rules.config` (never null: an absent rules
document resolves to the defaults, `v3MonthPlanReads.ts` `readRules`), as the web's fill does. If appending the answered edits would take the list past 200, the phone does not
add the step and shows D3's «Guarda tus cambios antes de seguir…». It writes nothing and skips the month
check. A fill or copy over a refused replay
answers the refusal. Why: the web's copy has no gate, so one refused service must not cost the other
eleven; the phone shows «No se copió a {fechas}: {regla}» for `skipped`.

**D4e. `participation`.** The app board check (no `seat`/`targets`/`fill`/`copy`) adds `participation`:
`computeParticipation(cellsToParticipantRoles(replayed board))` plus the saved services of the month
outside the board, as the web sidebar counts them, with members as tokens:
`{ people: [{ token, name, sunLead, satLead, sunBGV, satBGV, coro, especial, total, instrWeeks,
fohWeeks }], idle: [{ token, name, unavailable }] }` (`idle` = worship members with no seat this month;
`unavailable` = marked for every service date of the month).

**D4f. `seatFindings`.** The app board check adds every rule finding of the REPLAYED month that sits on a
seat: `[{ service, row, members: [token], sentence, waived }]`, `waived` when the change's waivers (or
the stored baseline) cover it. Same findings the whole-board safety net computes; the phone shows them
as the web's «⚠ X: {regla}» / «Regla anulada — X: {regla}».

**D4g. `published` and `rev` on the stored board.** `boardView` adds `published: boolean` and `rev` (the
stored `_rev` the check read) for a stored column (the proposal editor's board leaves both out). The
phone needs `published` to say who gets mail and `rev` for a swap's body (D7): a swap asserts the
revisions the admin saw, so a service changed since is refused `stale_revision`, never swapped blind.
With the month option (D4j) the board also carries `dateLocked: boolean` per stored column, computed by
`inventoryRoleDependencies` (`roleDependencies.ts:161`, the move rule's own function, fail-closed on raw
drafts and malformed records) with `operation: "move"` over ONE month-wide read of the documents
`loadDependencies` reads (a new loader beside it, `loadMonthDependencyFacts`, registered with the
protected-read audit like its sibling), never a second key match. The phone disables its date control
with «Tiene setlist o propuesta; no se le puede cambiar la fecha.», AND `applyHeader` refuses a date on a
`dateLocked` service with `date_invalid` and that sentence, at the check, so a setlist saved after the date
step was added is caught by the next check before any write (the save's check of a moved change re-reads
the same facts and refuses it before the first write too). `editRole` remains the last word: a
dependency keyed to the DESTINATION date surfaces as the save's per-service `code` (D4k).
**Per-occupant marks (item 18, item 3).** With the month option every board occupant also carries
`tipoMismatch` (`!occupantFitsSeat(member, row.category)`, the predicate behind the web grid's
`seatMismatch`, `PlannerGrid.tsx:725`), `undeclared` (an instrument row whose label is in
`DEFAULT_INSTRUMENT_SEATS` and `!occupantDeclaresInstrument(member, label)`, the web's
`instrumentUndeclared`, `PlannerGrid.tsx:737`) and `unknown` (an occupant id that is no current
member). The editor calls the same two exported predicates (`seatModel.ts`), never a copy, and
`occupantDeclaresInstrument`'s «read in exactly two places» comment gains this third reader. The phone
draws «Tipo: no es {categoría}», «no declara {instrumento}» and, for `unknown`, «Ya no está en el equipo»
with «Quitar», as the web does; a `tipoMismatch` or `unknown` occupant also explains up front why a date
move of that service would be refused (D4b). The month answer also carries `coherent` and `untranslated` (the two facts
behind `S.readOnlyMonth` and `S.untranslated`, which D5 drops as text) so the phone can say why a month
is read-only («Este mes tiene un problema de datos; arréglalo en la web.») and that services are missing
from the board.

**D4h. Labels.** The two editor labels of D2 join the editor's `tool` unions. `createServiceResult`
hard-codes `"create_service"` today: it gains a `tool` parameter (default `"create_service"`, the
phone's `"app_create_service"`). In `serviceDeletes`, `deleteServicesResult` already takes a `tool`
label and `checkServiceDeletesResult` gains one. `swapAssignmentResult`
hard-codes `runWriteTool("swap_assignment", …)` and gains the same optional parameter.

**D4l. A move into another month (`incoming`).** The month check door takes `incoming: [roleId]` (at most
one) with `month` = the DESTINATION month, and the edits hold that service's header `date` in `month`
(and nothing else for it). The board is the destination month's stored board plus the incoming role's
stored column, translated by the same translator from the same `adminRoles` read (`storedMonthBoard`
gains `incoming`), marked `incoming: true`; the incoming role must be in this month to +3, not past,
editable by the same rules, and not `dateLocked`, else `invalid_request`. Everything else is D4b's: the
date rules, the stored-identity test over the destination month's roles, every occupant judged at the
new date (week rules and the month check see it among the destination month's services), `confirms`,
the date line, the MAC. The SAVE (month door) derives the incoming columns statelessly from its
`changes`: a change whose service is not a stored role of `month` is grafted from the fresh `adminRoles`
read when its stored date is in this month to +3 and its target date is in `month`; otherwise
`unknown_service` as today. `editRole` moves it (lock, identity, dependencies). Why a graft and not a
two-month editor: the destination month is where the service will be judged, rule by rule; the source
month only loses one service, which the web's save does not judge either.

**D4k. A code per unsaved service (month save only).** With `allowDateMove` (the phone's save door), each
`notSaved*` status carries the writer's refusal `code` when the service was refused by `editRole`
(`dependency_conflict` and the other `serviceDependencyError` codes, `integrity_conflict` with
`dependencyIssues`, `ambiguous_target`, `stale_revision`, a seat clash), so the
phone can say «No se movió {fecha}: tiene setlist o propuesta» / «… ya hay un servicio ese día». Other
callers' statuses are unchanged.

**D4j. The month-only inputs and answers are the month door's alone.** A new schema,
`APP_MONTH_CHECK_INPUT` = `{ month, edits: MONTH_EDIT[≤200], seat?, targets?, fill?, copy?, incoming? }`, where
`MONTH_EDIT` is `TOKEN_EDIT`'s five variants with the header variant of D4b plus `row` (D4a), lives in
`appMonthEdit.ts`'s door module and is registered with NO tool. `checkServiceEditsAppResult` accepts that
superset type and gains an option `{ month: true }`, passed only by the phone's month check door, which
also turns on `allowDateMove`. Without it, a `row` edit, a header `date`/`confirms`, `targets`, `fill`,
`copy` and `incoming` are refused (`invalid_request`; they cannot arrive anyway, since the tools' schemas lack
them) and the answer carries no `participation`, `seatFindings`, `unconfirmed` as data, `published`,
`rev`, `dateLocked`, per-occupant marks, `coherent`, `untranslated` or a refusal's `seat`. The card's
and A-W4's answers equal today's except the order of a change's `diff` entries (D4a's canonical sort).

### D4i. A-W4's door refuses what it never offered

A-W4's door parses with `CHECK_SERVICE_EDITS_APP_INPUT`, which D4j leaves unchanged, so its strict
schema already refuses `row`, a header `date`/`confirms`, `targets`, `fill` and `copy` (400). As a second
line, `teamEditCheckIssues` (a `switch` with no default today) gains an exhaustive `default` that adds
`"op"` for any op it does not name, so a future op is refused until a door opts in. A door test sends each
of those to the A-W4 check and expects 400.

### D5. The answers, translated once (`app/utils/appMonthEdit.ts`, pure)

A-W4's `appTeamEditAnswer` rules, without the one-service narrowing:

- `lines` never forwarded; a refusal keeps its sentence only for `hard_rule`, `same_category_double`,
  `member_not_eligible`, `date_invalid`, `row_exists`; prompts keep only rule sentences.
- `monthCheck` → `{ checked, rules, services, fairness }`. `services` and `fairness` are new to the
  phone; a wording guard (Tests) asserts none of their strings names a tool, «la tarjeta», «el chat»,
  «llamada» or «conector», over a fixture of every line builder (`boardLines`, `fairnessLines`, the `E`
  strings they use).
- `noticesUnconfirmed` as A-W4. A throw: 503 (check), `outcome_unknown` (save).
- **swap:** success → `{ ok: true, services: [{service, rev?}] }` (the tool's `freshRevs`; no text lines);
  a refusal → `{ refused, code }` with the phone's copy (`stale_revision`, the two topology codes,
  `integrity_conflict` with its `detail`); a throw or a lost answer → `outcome_unknown`.
- **fairness:** `{ month, engine, environment, registrable, recordBinds, record: { rev, recordedAt } | null,
  storedServices, recordsSince, diagnostics: [line], tabs: [{ tab, rows: [Row], out: [Row] }] }` with
  `Row = { token, name, leTocaba, tuvo, saldo, desde, motivo, canto, balance }`: `tabRows`'
  `PreviewRow` (`fairnessPreviewModel.ts`) for every tab, with `memberId` replaced by the member token
  and nothing else dropped. `motivo` is built exactly as the panel builds it with no v3 plan (the stored
  editor has none): `motivo()` over the window notes, plus `extraMotivo`'s «Mes por medio» cadence line on
  Dom Lead from `cadenceLine` with `resolved` = `resolveMonthEligibility` over the saved rules and members
  (D11's reads), `countedSundays` from the stored services, and each member's live unavailable dates.
  The sentences name people and months, never ids (`noteSentence` resolves ids to names);
  `diagnostics` are `ledgerDiagnosticsLines`. Plus the facts UI-6 decides on (`registrable` computed
  exactly as the panel's `registrable`, `recordBinds` from `horizon`).
- **register:** `{ status: create | replace | unchanged }`, a refusal `{ refused, detail }` keyed by
  `FAIRNESS_PUT_REFUSALS` (the phone words them as `REFUSAL_COPY` does), or the resolver's refusal
  `{ refused: "eligibility", lines }` (`resolverLines`, human sentences, under the wording guard); a
  throw → `outcome_unknown`.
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
time?, countsForFairness?, date?, confirms?)`, `row(kind, label)`. A-W4's and A-M2's targets build only
the cases they did (their doors still narrow), so their wire is byte-identical (contract fixtures).
`TeamEditState` keeps its protocol unchanged and generalizes three things:

- `board` is the answer's `[Service]` (one entry for `.service`/`.proposal`, the month for `.month`).
- **Batches.** `edits` is a list of steps; a step is ONE admin action and holds one or more edits (a
  copy, a fill, a «Reemplazarlo», a move). «Deshacer» drops the last step. A refusal with `index = i` drops the
  STEP holding edit `i`; D6 of A-W4 (`hard_rule` on the last edit → «¿Asignar de todos modos?») applies
  when edit `i` is the last edit of the last step and that step is a single edit; a multi-edit step
  refused by a rule shows the sentence and is dropped, with the step's own words: a copy «Esa copia rompe
  una regla: …», a fill «El llenado propuso a alguien que rompe una regla: …», each followed by «Hazlo
  persona por persona para asignarlo de todos modos.» (A copy or fill is pre-judged by D4d, so this
  happens only when an earlier step changed between the two checks.)
- **Header first.** The replay applies every header edit before any seat edit. The phone never lets a
  date step follow an unsaved seat step of the same service (below), so seat steps of a moved service
  always come after its date step and are judged, prompted and forced at the new date. A stored occupant
  the move breaks goes to the forcing sheet (D4b).
- **A refusal with no `index`.** A judge refusal on a moved service (`member_not_eligible`,
  `same_category_double`, with its `seat`) drops that service's DATE step and shows D4b's sentence. Any
  other refusal with no index (`judge_disagreement`, `server_error`) leaves «Guardar» off and offers
  «Deshacer» and «Descartar», as A-W4 does today.
- **`needsCard` on a service with no header step.** A seat's force covers what its own gate prompted, so
  this should not happen; if it does, the phone shows the sentences with «Deshacer» and «Descartar» only,
  and «Guardar» stays off (a header's `confirms` is the only other cover).
- **A re-shown force.** Whenever a check answers `needsCard`, the phone shows `unconfirmed` in the rule
  sheet again (D4b): a header's `confirms` never covers a finding it does not name. «No mover» drops the
  step. The confirmation's `lines` list every waived finding as well.
- **«Reemplazarlo»** is a two-edit step, `clear` X then `move`. When its refusal's `index` is the move and
  the code is `hard_rule`, the phone offers «Reemplazar de todos modos», which re-sends the step with the
  move's `force` (the clear has nothing to force); any other refusal drops the step.
- **Save** sends ALL `changes` of the landed answer (raw bytes). Enabled when `changes` is non-empty,
  no refusal, no `needsCard`, no `maxGroup`, the answer is for the steps on screen, nothing in flight,
  no unsettled save, and at most 31 `changes` (`MAX_CHANGES`; over it the bar says «Son más de 31
servicios con cambios. Deshaz algunos y guarda por partes.»). With `maxGroup`: «Estos cambios mueven gente entre más de 6 servicios a la vez.
  Deshaz algunos y guarda por partes.» (the card's parts are not ported: rare, and a part's failure
  leaves the others saved, which the phone would have to explain).

**A body that may have written.** The phone marks a save body «may have written» from the moment any
attempt of it ends with anything but a refusal answered before any write ON ITS FIRST ATTEMPT: an
`outcome_unknown`, a transport loss or timeout, any `unknown`/`pending`/`notSavedRepeat` status, or any
`saved`. From then on (ADR-0066's rule after a save starts: the list is either repeated frozen or thrown
away), every later REFUSAL of that body, and every `check_again`, DROPS the steps and re-opens the month
from stored, with «Puede que una parte ya se haya guardado. Revisa el mes como quedó y vuelve a hacer
lo que falte.» That includes a `stale_revision` or other pre-write refusal of a REPEAT: the earlier
attempt may have written and mailed. «Revisar de nuevo» with the same steps exists only for a refusal of
a body's first attempt. A `repeat_same_call` (with no `unknown` status) is never a refusal: it always
answers «Terminar de guardar» with the same frozen body, on any attempt, which ADR-0066 allows; a save
that needs three calls repeats twice.

**A date move after forced seats.** The replay applies headers first, so a date step would re-judge an
earlier forced `place`/`move`/`exchange` of that service at the new date, where its `force` could cover a
rule the admin was never asked about. So the phone does not add a date step to a service that already
has an unsaved seat step, meaning any edit in the list that names that service, on either side (a
`place`, `clear`, `exchange` or `move` from or to it, and copy or fill edits): «Guarda los cambios de {servicio} antes de cambiarle la fecha.» Seat steps added
AFTER a date step are judged, prompted and forced at the new date, as the admin sees them.

**The save's answers (month).** `next` decides first (`repeat_same_call` → the same body,
`check_again` → drop the steps), then the statuses; an answer with no `next` and every status `saved` or
`already` is done.

| Answer | Screen | Next |
| --- | --- | --- |
| every status `saved`/`already` | sheet closes; toast «Se guardaron N servicios» (+ «No pudimos confirmar los avisos por correo.» when `noticesUnconfirmed`) | re-open from stored (`edits: []`) |
| `stale_revision` (`services` ids), first attempt | «{fechas} cambió mientras editabas. No se guardó nada.» | «Revisar de nuevo» (same steps, fresh check: a whole-call refusal before any write, so nothing to drop); «Descartar y volver a cargar» also offered |
| `retry: true` (on any attempt: it is a failed read before any write in THIS attempt, and the same frozen body is what ADR-0066 allows; it wins over the «may have written» row) | «No se pudo leer el mes. No se guardó nada en este intento.» | «Intentar de nuevo» (same body) |
| other refusal (pre-write), first attempt | the phone's copy for the code | «Revisar de nuevo» (same steps, fresh check) |
| any refusal or `check_again` of a body marked «may have written» | «Puede que una parte ya se haya guardado. Revisa el mes como quedó y vuelve a hacer lo que falte.» | the steps are DROPPED and the month re-opens from stored |
| `next: check_again` with an `unknown` status | «Se guardaron k de N; de {fechas} no sabemos todavía.» with each status | the steps are DROPPED; the month re-opens from stored and the phone re-reads it once more after 10 s, since a write already started may still land |
| `next: check_again` | «SE GUARDARON k DE N»: each service with its status in words; for a stopped group, who is where now (the board after the re-open shows it) | the steps are DROPPED and the month re-opens from stored (ADR-0066: a list is never replayed after a save started) |
| `next: repeat_same_call` with no `unknown` status (the 30 s start cut-off left services `pending`, or a lock contention left `notSavedRepeat`) | «Se guardaron k de N. Falta terminar.» with each service's status | «Terminar de guardar» (same body: what landed answers `already`) |
| `outcome_unknown`, any `unknown` status, transport, timeout, 5xx | «No sabemos si se guardó todo.» | «Guardar de nuevo» (same body) or «Descartar y volver a cargar» |
| 401/403 | sign-in / «Editar mes es para los admins.» | — |

Why a partial save drops the steps: some services were written (and mailed); replaying the list would
re-place people already placed (`already_in_cell`) or judge against a board the list never saw. The
admin redoes the rest on the stored month, which now shows what landed. That is the card's rule
(ADR-0066 addendum) and what the web's «conserva sus cambios» cannot promise safely.

### D7. Immediate writes never mix with a draft

«Nuevo servicio», «Intercambiar», «Registrar elegibilidad» and «Limpiar mes…» write at once (as on
the web); a move to another month runs as its own one-step check and save (D4l). They are offered only with no steps,
no check in flight and no unsettled save («Guarda o descarta tus N cambios antes de …»), so a write never
races the draft. After either one the month re-opens from stored.

- **Create:** the sheet sends the body; `created`/`already` → the new service opens; `outcome_unknown` →
  «No sabemos si se creó.» + «Crear de nuevo» (same body: the tool's receipt answers `already`);
  `ambiguous_target` → «Ya hay un {tipo} ese día.»; a date that became past since the sheet opened
  (midnight) → «Esa fecha ya pasó.»; other refusals → the phone's copy.
- **Swap** (whole team between two dates, not Saturday ↔ other; or one section: Lead, BGV, Coro,
  instrumentos, FOH; Coro never with a Saturday): the sheet lists only editable, not-past services (the
  door refuses a past one, 400, D3) and picks the two services and the section, shows
  both teams side by side and who moves, and for each PUBLISHED service «{nombres} reciben el aviso del
  cambio». «Intercambiar» sends the two services with the `rev`s of the board the admin is looking at.
  Success → the month re-opens from stored, and the month check's `seatFindings` show any rule the
  swapped teams break where they landed (the web judges no rule on a swap either; the phone shows them
  after). `stale_revision` → «{fecha} cambió mientras lo veías. No se intercambió nada.» + «Volver a
  cargar»; a topology refusal → its sentence; `outcome_unknown`/transport → «No sabemos si se
  intercambió.» + «Volver a cargar» only (never a resend: the swap is one transaction, so the month
  re-opened from stored shows either both teams moved or neither, and a resend with the old `rev`s would
  be refused anyway).
- **Delete:** the sheet runs the deletes check with `include` from its switch («Incluir los N
  publicados» off by default; on, it says «Su equipo recibe el correo «ya no participas».»), lists the
  `line`s and `kept` reasons, and «Mantén para borrar N servicios» (hold 1 s) sends `{month, deletes,
  token}` untouched. With `overflow` (more than 31 to delete) the sheet adds «Y {n} más. Borra estos primero
  y vuelve a abrir «Limpiar mes».» `outcome_unknown`/`unknown`/`pending`/`notDeletedRepeat`/`repeat_same_call` →
  «Borrar de nuevo» (same body; what is gone answers `gone`); `stale_revision`/`line`/`not_the_checked`
  → «El mes cambió. Revisa de nuevo.» (runs the check again); `past` (a service of today, checked before
  midnight and deleted after it) → «{fecha} ya pasó; no se borra.» and the check runs again. The card's rule holds: one «Borrar de nuevo» after a contention, then only a fresh check.

- **Move to another month** (D4l): the date sheet offers dates from today to the end of +3; a date in
  another month is offered only with no steps («Guarda o descarta tus N cambios antes de moverlo a otro
  mes.»). It runs its own check (`month` = destination, `incoming`, the one date edit), the forcing sheet
  if needed, the confirmation (the date line; «Su equipo no recibe aviso del cambio de fecha» when
  published) and the save, with D6's answers; then the source month re-opens from stored and a toast
  says «{servicio} pasó al {fecha}.» with «Ver en {mes}».
- **Registrar elegibilidad** (D11): its own confirmation, immediate.

### D8. Month actions that become edits

The phone builds these as ONE step of plain edits and checks them; the server judges each edit.

- **Copy to the month** (an instrument or FOH row of service S): the `copy` answer's edits (D4d).
- **Fill specials:** the `fill` answer's edits (D4d).
- **Move** (person sheet «Llevar a otro servicio»): one `move` to a free seat; «Intercambiar con X» is
  one `exchange`; «Reemplazarlo» is `clear` X then `move`.
- **New row:** one `row` edit; «Quitar {fila} del mes» is only offered for a row this draft added and
  nobody holds (it drops that step); a stored row disappears by itself once nobody holds it.

The confirmation before saving shows every change's `lines` grouped by service, then the warnings, then
who gets mail: for each PUBLISHED service in `changes`, the names in its `diff` (added and removed),
«reciben el aviso del cambio»; drafts mail nobody (ADR-0054). A published service whose date moves adds «Su equipo no recibe aviso del
cambio de fecha.» (`docs/NOTIFICATIONS.md`: a date move does not notify).

### D9. Screens

As `2026-12-05-native-edit-month-ux.md`, where THIS spec wins on every difference. Known differences:
«Intercambiar» is an immediate write with its own confirmation (D7), not «Añadir a mis cambios» with
rules asked (UX §8); «Registrar elegibilidad» follows D11 (the saved rules, a server-built body); a partial save drops the draft (D6); copy and fill report `skipped`/`unfilled`
(D4d); the date control is disabled for a `dateLocked` service (D4g). The Equidad sheet reads the STORED
month only (the web panel overlays the grid's draft through `tabRows(…, planned)`); its title says
«Según lo guardado». Otherwise: an «Editar mes» entry on the Admin tab; month segments (this
month to +3); three lenses over one draft — **Servicios** (compact cards, summary chips «Sin cubrir ·
N», «Reglas · N», «Con cambios · N» that filter, past services folded read-only), **Lugares** (one
row across the month: «Copiar a todo el mes», «+ Lugar»), **Personas** (`participation`, a highlight
mode, and the fairness panel from the GET with D11's «Registrar»); one service opens A-W4's `TeamEditBoardView`
unchanged with a date strip; the person sheet gains «Llevar a otro servicio» (the `targets` forecast)
and «Ver a {nombre} en el mes»; «···» holds Nuevo servicio, Intercambiar, Llenar especiales, Nuevo
instrumento o rol FOH, Equidad, Limpiar mes; one bar, one confirmation, the result states of D6.
Leaving or switching month with steps asks «¿Descartar los N cambios de {mes}?».

### D10. Copy

The phone words every screen (A-W4 D10): its own table keyed by code/detail/status; the editor's human
sentences only where A-W4 allows them plus D5's additions; never a tool's text line.

### D11. «Registrar elegibilidad de {mes}» on the phone

The phone offers it exactly when the web panel does (`registrable` and not `recordBinds`; when
`recordBinds`, the panel's line «… ya tiene servicios guardados: su registro ya no se puede
reemplazar»), on the Equidad sheet and as a hint row in «···». The confirmation shows `REGISTRAR.body`,
`replace(recordedAt)` when a record exists, `frozenCreate` when the month has stored services, and the
dev line on preview. «Registrar» sends `{ month, expectedRev: record?.rev ?? null }` from the GET the
sheet shows.

The door (`POST /api/app/v1/admin/fairness/register`, A-W4's guard order, `withVerificationRunContext`)
builds the body ON THE SERVER: it reads the saved rules through the one config reader
(`solverConfigGetBody`, so rule people resolve as everywhere) and the worship members with Tipo,
ministries and unavailable dates (the members read the editor uses, `allMembers` from the live role),
runs `resolveMonthEligibility`, and on `ok` calls `commitFairnessMonths({ months: [{ ...body, source:
"manual", expectedRev }] }, { recordedBy: <the principal's member id> })`, the web route's own call.
**Rejected: the phone building the body.** The resolver needs the full roster with ids and unavailable
dates, which ADR-0091 keeps off the wire, and a second client of the body would be a second place to
keep equal. **A difference from the web, said plainly:** the web registers «tal como están en
pantalla», including unsaved rule edits (`REGISTRAR.unsaved`); the phone has no rule editor, so it
registers the SAVED rules and members as they are now.

Answers: `create`/`replace`/`unchanged` → «Registrado ✓» and the sheet re-reads; a 409 (`stale_revision`
or a refusal) → its sentence and the sheet re-reads the GET before «Registrar» is offered again
(WR-15: never retry on the refused revision); the resolver's refusal → its lines; `outcome_unknown` →
«No sabemos si se registró.» and a re-read (a resend with the same `expectedRev` either answers
`unchanged` or is refused as stale; the re-read shows which). The engine gate is the commit's own
(`engine_not_v3` worded by `REFUSAL_COPY`).

### D12. Differences from the web, told to Frank

The delivery message lists, plainly: a past month is not offered and a past service is read-only (A-W4's
reach rule), so a swap or a fill never names one; «Limpiar mes» never deletes a past service
(`delete_services`); a date move reaches this month to +3 only; exchanging two services' dates takes a
free date in between, three saves (D4b); a service with a stranded occupant or a stored double cannot
change date until that seat is fixed (D4b); a date change is refused while that service has unsaved seat
edits (D6); a move group over 6 services saves in parts (D6); a partial save drops the rest of the draft
instead of keeping it (D6); copy and fill skip a service a rule refuses instead of writing past the rule
(D4d); a swap shows rule findings after it lands, as the web; the Equidad sheet reads the saved month, not
the draft; «Registrar elegibilidad» uses the saved rules (D11).

## What is NOT protected, said plainly

- A month check judges the whole month and reads the fairness ledger: 1–3 s on a full month. A7's
  preview applies (the board draws the step at once, «Revisando…»), extended to `move` and to steps.
- A copy or fill leaves out a service a rule refuses (D4d); the admin forces that one person by person.
- A swap judges no rule (the web's writer, unchanged): the phone shows the findings after it lands.
- A swap asserts the board's `rev`s; it never retries on its own after a lost answer.
- Moves into a date another stored service holds cannot be signed together (D4b): two saves.
- `targets` is a forecast on the board the check saw; the move's own check is the judgement.
- A date move cannot be forced past `editRole`'s own refusals (setlist, proposal, taken date).
- A date move judges every occupant as an addition, so a service holding a stranded occupant (Tipo no
  longer fits: `member_not_eligible`) or a stored double (`same_category_double`) cannot move until that
  seat is fixed; `editRole` alone would only refuse a clash the write ADDS. The phone's copy: «{nombre}
  ya no puede estar en {fila}; quítalo antes de cambiar la fecha.»
- Only the phone's month door can send `row`, a date or `targets`/`fill`/`copy`; every registered tool,
  the card's included, is unchanged (D4b, D4j).
- Rollback is a revert of the PR; the editor additions are additive except D4b's relaxed date checks and
  D4a's extended save rows, which a revert removes with them.

## Tests

- **Editor (vitest):** `row` (added, duplicate incl. case, place onto it, save onto a fresh board without
  it, the ADR-0066 finding-7 repeat; two new rows, one instrument and one FOH, on one service; two
  services naming them in opposite order; the half-group repeat with two new rows), the canonical diff
  at mint and compare; `header.date` (weekday, month, past, identity taken, every occupant judged
  at the new date, a forced move's waivers, the save hands `editRole` the new date, the MAC binds it,
  the date line in `changeLines` and its compare, `unconfirmed` as data, the chat's `NAME_EDIT` still
  refusing a date, the model-visible save still answering `date_changed` for a moved target, a chain of
  moves into stored-held dates refused at the check, an unmoved PAST service still saving, a stored
  off-weekday weekend role still saving unmoved); `copy` and `fill` (a refused service skipped whole, the
  answered edits re-checked in order pass; a past special refused by `fill`, a past column absent from
`targets`); header `confirms` (only named findings covered; a forced move then a second move answers
`needsCard` again; two headers on one service union their `confirms`); `dateLocked`; the judge refusal's
`seat` on a moved service; per-occupant marks equal the web grid's predicates over a fixture with a Tipo
mismatch, an undeclared instrument and an unknown id; the replay's `date_invalid` code and index; D4k's
per-service code for a dependency and a taken destination; the tool-list digest unchanged (an assertion
that `TOOL_LIST_VERSIONS` equals its value before this change); the card's save still answering
`date_changed`; D4j (no month option: the new inputs refused, the answer equal to a fixture of today's
  except the order of `diff` entries); `targets`; `fill` (edits equal `fillSpecialGroup`'s cells as places);
  `participation` equals the sidebar's for the same roles; `seatFindings` waived flags; `published`.
- **Fairness door:** no `memberId` (nor any `_id`-shaped value) anywhere in the body; `motivo` equals
  `tabRows`' for the same ledger with the cadence line; `out` rows present.
- **dateLocked:** computed through `inventoryRoleDependencies`; a date step on a locked service refused
  at the check; a setlist saved between check and save refuses the moved change before any write.
- **Register door:** the body equals `resolveMonthEligibility` over the fresh reads, `source: "manual"`,
  `recordedBy` the principal; a 409 and each `FAIRNESS_PUT_REFUSALS` detail pass through; the resolver's
  refusal lines; the guards; `serviceCommitCallers`-style pin for the new `commitFairnessMonths` importer.
- **Incoming (D4l):** a move into the next month judged on the destination board (a week rule of the
  destination fires), the save grafts it statelessly, a non-incoming foreign id is `unknown_service`, a
  past or `dateLocked` incoming refused.
- **Pure date move:** empty `diff`, one date line, nobody named for mail; a place on a new row appears in
  the change's `lines` on both the check and the save; A-W4's save (`app_save_team_edit`) refuses a
  month-minted moved change with `date_changed`; `dateLocked` for a weekend role with a week setlist.
- **Swap door:** both `rev`s are the board's; a service changed since answers `stale_revision`; a past
  service refused (400), the tool's admission and topology refusals pass through, the month check of D3, a lost
  answer maps to `outcome_unknown`, never a resend.
- **Doors:** the guards before any read, the principal from the live role, D3's narrowings, the exact
  `withVerificationRunContext` wrap on every writing door (source assertion), `serviceCommitCallers`
  pins (the editor module, `createService`, `serviceDeletes`, `swapAssignment` importers).
- **Translation and wording:** `appMonthEdit` over fixtures of every answer kind; the wording guard over
  `monthCheck.services/fairness` builders and delete lines.
- **Contract fixture** `native/contract/month-edit-bodies.json`: check/save bodies (each op), answers,
  create and delete bodies and answers, decoded by vitest and XCTest; A-W4's and A-M2's fixtures
  unchanged (their bodies are byte-identical after D6).
- **XCTests:** steps and undo; the «may have written» mark (unknown → repeat → `stale_revision` drops the
  steps with the «Puede que una parte…» copy; a first-attempt `stale_revision` keeps them); `check_again`
  with an `unknown` status; «Reemplazar de todos modos»; a three-call save (repeat, repeat, done) keeps the
  frozen body; a date step refused on a service with unsaved seat steps; a refusal drops its step; the forced-last-edit rule only for single-edit (plus «Reemplazarlo»)
  steps; save gating incl. `maxGroup`; every row of D6's table; the swap sheet's body (the board's `rev`s, team vs section, Saturday and Coro disabled), copy and fill
  appended as one step with `skipped`/`unfilled` shown
  (persons in both, order, Saturday); create and delete outcomes; D7's gating.
- **Snapshots:** the three lenses, one service with the date strip, the move sheet, the month actions,
  «Nuevo servicio», the save confirmation, a partial-save result.

## Docs in the same delivery

ADR-0066 addendum (D4: rows, dates, the phone as a client, finding 7 closed), ADR-0091 addendum (A-M3),
API_REFERENCE (eight rows), MOBILE, UTILITIES (`appMonthEdit`), MCP.md (the editor functions' month option and `allowDateMove`, used only by the phone's doors; no tool changes), CLAUDE.md /
AGENTS.md / project-rules (the admin write paths line: the new doors onto `editRole`, `createRole`,
the DELETE, `swapRoles` (through `swap_assignment`'s function) and `commitFairnessMonths` (the register
door, a third caller beside the web PUT and `apply_schedule`; also CLAUDE.md's fairness-ledger invariant,
which names its callers); the «MCP proposal editor» paragraph: the month check door also mints waiver tokens),
the spec's review log. **Release note** (PR body and MCP.md): a chat or card change set signed before
this release fails its save once with `not_the_checked` (D4a's canonical diff); a fresh check re-signs it.

## Post-approval amendments (not reviewed)

From the non-blocking notes of rounds 8 and 9. Where an amendment and the text above differ, the
amendment wins.

- **A1. `dateLocked` passes a `newDate`.** `inventoryRoleDependencies` with `operation: "move"` and no
  `newDate` reports the issue `new_date` and fails closed. The board flag passes the role's own date; the
  role's date is read as `coalesce(week, date)`, as `adminRoles` does.
- **A2. Destination dependencies at the check.** `applyHeader`, for a date edit, runs
  `inventoryRoleDependencies({ operation: "move", role, newDate: <destination> })` over the facts the
  loader read, so a setlist or proposal keyed to the destination date is refused `date_invalid` at the
  check, before any write.
- **A3. The loader's scope.** `loadMonthDependencyFacts` reads what `loadDependencies` reads for each
  role of the month AND for an `incoming` role at its own (source) date: setlists and proposals by target
  key, proposals by `service_ref`, and the documents referencing each role. An `incoming` role that is
  `dateLocked` is refused at the check (D4l).
- **A4. A dropped date step drops that service's later steps.** When a check refuses a date step and the
  phone drops it, every later step naming that service is dropped with it («Quité también los cambios
  de {servicio} que dependían de la nueva fecha.»), so no `force` is re-judged at the old date.
- **A5. Fill is worship-only.** `fill` ranks only worship members (`WORSHIP_MEMBER_GROQ_FILTER`'s rule,
  as `targets` and `candidates`).
- **A6. The register door reads rules with `readRules`** (`v3MonthPlanReads.ts`, a `SolverConfig` with the
  defaults for an absent document), not `solverConfigGetBody` directly.
- **A7. No one-time `not_the_checked`.** The save canonicalises BOTH its recomputed diff and the given
  diff before the compare; the MAC is verified over the given bytes as today. Change sets signed before
  the release still save. The release note of the Docs section is dropped.
- **A8. Case fold in `withTargetRows`.** Rows implied by targets match stored rows with the same
  `normalizeLabel` + case fold as the `row` op, so a case-variant stored between check and save is the
  same row, not a second one.
- **A9. Register statuses** on the wire are the commit's: `created | replaced | unchanged`.
- **A10. «Sin cubrir · N»** is computed on the phone from `target` versus occupants, pinned against
  `summarizeUnfilledSeats` by a vitest over the contract fixture.
- **A11. After a swap**, the month re-opens and its check's `warnings` (song-leader orphans on a worship
  night included) are drawn on the Servicios lens.
- **A12. Fairness tokens** are the board's month-scoped member tokens (`monthMemberTokens`), so the
  Personas lens joins rows with `participation`.
- **A13. D9 wording.** In stored mode the web panel has no plan either (`MonthGenerator.tsx:5602`), so
  «Según lo guardado» is parity, not a difference; it leaves D12's list.
- **A14. D12 additions.** «Nuevo servicio» reaches today through +3 (the web takes any date); the
  200-edit and 31-service caps; no «Pantalla completa» (the lenses are full screen). Non-scope's «the
  doors add no date test» reads «except D3's for swap and create».
- **A15. A separate Swift state.** The phone's draft is `MonthEditState` (with `MonthEdit`, `MonthStep` and
  the month bodies in `MonthEdit.swift`), not a generalised `TeamEditState`: A-W4's and A-M2's state,
  bodies and fixtures stay byte-identical. D6's "one state machine for a service, a proposal and a month"
  reads "the same rules in two state machines".
- **A16. A8 as built: exact match in `withTargetRows`.** The `row` op's duplicate test folds case;
  `withTargetRows` matches by `normalizeLabel` alone, as `rowFor` and `targetSeats` do, because the
  writer keeps the stored label: a folded match would seat people on a row `targetSeats` cannot find.
- **A17. `participation`'s shape.** `{people, weekendPeople, saturdays, pool}`: `people` and
  `weekendPeople` (specials left out, the sidebar's «Incluir especiales» off) are `computeParticipation`'s
  rows with tokens; `saturdays` counts each person's Saturday voice services; `pool` is every worship member
  with `voces`, `instrumentos` and `unavailable` (on every date of the board) for «Sin participar».
- **A18. The board's header fields.** Each month board service also carries `storedDate`,
  `countsForFairness` and a special's `name` and `time` (as replayed), so the phone's header sheet starts
  from the stored values and marks a moved service.

