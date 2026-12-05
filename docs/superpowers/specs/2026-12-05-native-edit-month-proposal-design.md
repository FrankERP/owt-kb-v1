# Native «Editar la propuesta» before creating the month (A-M2)

Status: APPROVED (critical tier: rounds 5 and 6 on 82800cf2, see the review log), plus the post-approval amendments at the end (not reviewed).
Branch: `claude/project-thread-714bbm`. Base: `main` 067dae37 (A-M1 «Generar mes» in production).

## Requirement

Frank, 2026-12-05, after trying A-M1 on TestFlight: «no puedo editar uno si quiero hacerlo, solo puedo
aceptar toda la propuesta o rechazarla por completo». Today the phone offers «Crear N borradores» or
«Cambiar fechas» / «Generar de nuevo»; the only way to change one seat is to create the drafts and edit
each one afterwards with «Editar equipo» (A-W4). The web planner and the chat's proposal card both let
the admin change seats of the proposal BEFORE anything is created.

This slice: from the proposal on the phone, the admin taps a planned service, edits its team with the
same «Editar equipo» screen (faces by Voces / Banda / Cabina, person sheet, picker in groups, rule
sheet, «¿Asignar de todos modos?»), saves, and the proposal on screen becomes the edited version.
«Crear N borradores» then creates exactly that version.

## Risk tier

**Critical.** Two new mutation doors onto the proposal store's revision writer (`saveRevision`, a
two-document transaction that marks the base `supersededBy`), plus a change to the apply door's trust
boundary: it now forwards `waivers` to `apply_schedule`, the writer of the month's fairness records and
drafts. Two fresh approvals on identical bytes (`.agents/skills/adversarial-plan-review/`).

## Non-scope

- **No change to the proposal editor, the replay, the planner's gates, the store or the confirm.**
  `checkProposalEditsResult`, `saveProposalEditsResult`, `editorBoard.ts`, `proposalStore.ts`,
  `applyScheduleResult` stay as they are. D8 lists the only tool-side additions: a log label on the
  two editor functions, and the solve answer's per-service `id` (the draft's `localId`).
- **One service at a time; no `move`.** A move is the only edit that spans two services; the phone
  edits a service's team (place, clear, exchange inside it), as A-W4 does. A person moved between two
  dates is two edits on two cards.
- **Only the drafts the proposal will create** (`editable`, R10). A stored service shown in the plan
  is edited after the fact with A-W4, as today.
- **Fairness, unavailability and the solver's lines are not recomputed for the edited version.** They
  describe the solve. The edited proposal says so (D7).
- **No web change.** The web's planner already edits before creating.

## Evidence (repository premises)

- **The editor the chat's card uses.** `checkProposalEditsResult` and `saveProposalEditsResult`
  (`app/mcp/tools/proposalEditor.ts`) are the app-only pair (`check_proposal_edits`,
  `save_proposal_edits`): token edits `place | move | clear | exchange` with `force`, `confirms` (the
  finding keys the screen showed), `saveId` (8–64 of `[A-Za-z0-9_-]`). Every call replays the WHOLE
  edit list from the stored proposal through the planner's gates (`editorBoard.ts`), against current
  members and the proposal's bound rules. Neither writes a service.
- **A save is a NEW proposal.** `saveEdits` builds a child (`lineage.parent`, `revision + 1`, the same
  `expiresAt`) and stores it with the base's `supersededBy` in one transaction; it refuses when the
  base was superseded (`stale_revision/superseded`, `successor`), after `PROPOSAL_MAX_REVISION` (30)
  revisions (`revision_limit`), or once the base started being applied (`started_applying`).
- **A lost save answer is recognised.** A repeat with the same `saveId` on a superseded base whose
  child carries that `saveId` answers the child (`replayed: true`); an `unknown` store outcome says so
  and «the same saveId again finds the child».
- **Forcing.** A forced edit stores a waiver. `apply_schedule` refuses a version with waivers unless
  `waivers` repeats each one exactly (`sameWaiverItems`: service-and-seat text, names, the rule
  sentence; `invalid_request/waivers` with `expectedWaivers`). The save answers `waivers` in that very
  form.
- **The board view is A-W4's.** `boardView` (`editorView.ts`) answers `[{service, label, date, type,
  editable, seats: [{row, label, target, members: [{token, name, unavailable}]}]}]`, the same shape
  the saved-month editor answers and the phone's `TeamCheckAnswer` decodes; candidates, `refusal`
  (with `prompt.rules[].sentence`) and `monthCheck` too. People cross as tokens, never member ids.
- **The editor names a service by the draft's `localId`** (`boardView`'s `service`;
  `board.columnIdOf.get(seat.service)`). It is the planner's `uid()`, random and local to the
  proposal: not a role id, a member id or a rule key. The A-M1 solve answer does NOT carry it today
  (`solveReport` gives `service: draftLabel(draft)`; the phone keys a service by date and label).
- **A replayed save answers no board and no waivers.** `saveEdits`' lost-answer branch answers
  `{ ok, proposal, revision, expiresAt, checked, replayed: true }` only.
- **A row id says its category:** `lead`, `bgv`, `coro`, `instrumento:<name>`, `foh:<name>`
  (`seatModel.ts`).
- **What the proposal editor does not answer that A-W4's does:** `changes` (the per-service lines
  and diff the phone's bar shows and its save sends back) and `warnings`.
- **The phone's editor is parametrised by its door.** `TeamEditState` holds an edit list, builds the
  check body (`TeamEditBodies.check(month:service:edits:seatRow:)`) and saves the landed answer's raw
  `changes` (`TeamEditBodies.save(month:changes:)`); `AppModel.teamEditCheck/Save(roleId:body:)` post it.

## Decisions

### D1. The phone is the second client of the card's proposal editor

The doors call `checkProposalEditsResult` and `saveProposalEditsResult` in process, as A-M1 calls the
month tools.

- **Rejected: `revise_proposal`** (the model-visible save): it takes names, has no `force` and no
  check, so the phone could show no candidates and no «¿Asignar de todos modos?»; the web and A-W4 both
  allow forcing with the admin's confirmation.
- **Rejected: editing after creating only** (today's path): Frank asked for the opposite, and each
  change made after creating is a separate service edit, made after the month's drafts already exist.
- **Why this is the best option.** It is the card's own judge, in production since October
  (ADR-0062): the same replay, the same gates, the same waiver protocol `apply_schedule` already
  enforces. The phone adds a door, not a second judge.

### D2. Two doors, the handle in the body

- `POST /api/app/v1/admin/month-plans/edits/check` — `{ proposal, service, edits, seat? }`
- `POST /api/app/v1/admin/month-plans/edits/save` — `{ proposal, service, changes }`

Both `maxDuration = 60` and `dynamic = "force-dynamic"`, as the sibling doors (a check and a replayed
save each make two editor calls).

Guard order as A-M1 (`openMonthPlanDoor`): `requireAppSession({ needs: "manager" })` first, the
content-editor 403, `freshAdminAccess` (which binds the principal from the LIVE role), the JSON body,
then a strict zod schema. The handle stays out of the path and out of logs, as in A-M1.

**The narrowing (`appProposalEdit.ts`, pure), before the editor reads anything** — a `400
invalid_request` with `details.issues`:

- `edits`: at most 40 (`TEAM_EDIT_MAX_EDITS`), each `place | clear | exchange` (the editor's own
  `TOKEN_EDIT` shapes) whose service (or both of an exchange's) is `service`; a `move` is refused;
- `seat`, when present, names `service`;
- `changes` (save): exactly one entry, as the check door answered it (D3), for `service`. The strict
  schema accepts the echoed fields the door ignores, bounded: `lines` at most 40 strings of at most
  300 characters, `diff.added` / `diff.removed` at most 40 `{ row, member }` each, `confirms` at most
  `PROPOSAL_MAX_WAIVERS` keys.

Neither door sends mail (a proposal is a private record; no service, record or notice is written), so
neither is wrapped in `withVerificationRunContext`, like A-M1's.

### D3. The answers, in A-W4's wire

`appProposalEditAnswer` turns the editor's `CallToolResult` into the `TeamCheckAnswer` the phone
already decodes. The tool's `text` is never forwarded, nor `lines`.

**Naming the service.** `solveReport`'s `services[]` gains `id` (the draft's `localId`), copied by
`appMonthSolveAnswer` (A-M1's translation) and decoded by the phone's `PlannedService` as `draftId`
(its computed `id` stays the `Identifiable` key), optional, so an older answer still decodes: such a
card has no «Editar». The save answer's `services` (below)
carries it too. The phone sends it as `service`.

**Check, `ok`:** `{ ok, board, candidates?, refusal?, monthCheck, changes, warnings }` where

- `board` is the editor's `board` narrowed to `service` (404 `not_found` when absent or not
  `editable`);
- `refusal` keeps its sentence only for the three human codes and its `prompt` only its rule
  sentences (A-W4's `phoneRefusal`, exported from `appTeamEdit.ts` to be reused, as is
  `phoneMonthCheck`). The editor's TOP-level `prompt` (`{ diff }`, finding
  views) is dropped: the phone's «¿Asignar de todos modos?» reads `refusal.prompt.rules`;
- `monthCheck` is `{ checked, rules }` (A-W4's `phoneMonthCheck`);
- `warnings` is every finding of the editor's `rules.diff` and `rules.appeared` (whatever service they
  name: a save confirms the diff, so the strip shows it all) plus the `rules.solver` findings on
  `service`, as
  `[{ service, sentence }]` with `sentence` = «where: sentence»;
- `changes` is built by the door, `[]` when the request has no edits OR the edits leave the
  service's seats as the base has them (an empty `diff`, e.g. place then clear: A-W4's «no change»,
  so «Guardar» stays off and no revision is spent), else one entry: `{ service, lines, diff: { added, removed }, edits,
  confirms }`, `added` / `removed` as `[{ row, member }]` (member = the token, the shape the phone's
  `Change.Diff` decodes). `diff` compares the service's seats in the answer's board with the base (D4); `lines`
  use the stored editor's own copy (`V3_STORED_EDITOR_LINES.seatChange`, «Domingo 10 de enero · BGV:
  entra Anel; sale Toño»), names from the boards; `edits` are the request's edits; `confirms` are
  `rules.diff`'s keys as the editor gave them (`KeyView`: kind, the rule's ORDINAL in the bound
  config such as `restriction[2]`, service, row, member tokens; no rule key, no member id). The phone
  carries `changes` back opaque, as A-W4 does.

**Check, refused:** any refusal of either editor call (D4) is `{ refused, code, detail?, retry? }`
(`successor` is dropped: the phone never adopts another version) (`not_found`, `stale_revision` with `superseded` / `started_applying` / `target_lost`,
`engine_not_v3`, `integrity_conflict/sources`, `invalid_request` with its detail, `server_error`). A
tool throw is `503 { error: "unavailable" }`.

**Save.** The save body's `changes` is narrowed exactly as the check's edits (D2): one entry, for
`service`, its `edits` 1 to 40, each `place` / `clear` / `exchange` within `service`, no `move`;
anything else is 400 before the editor is called. The door replays `changes[0].edits` with `confirms`
and a derived `saveId`: `app-` + the
first 40 hex of `sha256(JSON([proposal, service, edits, confirms]))`, so the same body always carries
the same `saveId` and «Guardar de nuevo» finds the child a lost first attempt stored. Then:

- **`ok` with a board** (a fresh save): `{ ok, proposal, revision, expiresAt, checked, services,
  waivers }`. `services` are built from the saved board in A-M1's solve shape plus `id`: `planned` =
  `editable`, `lead`/`bgv`/`coro` from rows `lead`/`bgv`/`coro`, `instruments` / `foh` from rows
  `instrumento:` / `foh:` as `{ seat: label, person: name }`. `waivers` verbatim. **No `unfilled`:**
  the board's targets are not the solver's rule (FOH rows carry a target nothing fills, undeclared
  instruments are not reported, a worship night's Lead has no target, a voice row short by two is two
  entries), so the phone keeps the solve's list and moves it by the edit only (D6).
- **`stale_revision/superseded` is asked once more.** Two sends of the same body can overlap (the
  phone resends while the server still works on the first): both carry the same `saveId` but mint
  different child handles, and the transaction's loser is answered `superseded` by `saveRevision`,
  which recognises only its OWN child, without comparing the winner's `saveId`. So on `superseded` the
  door calls `saveProposalEditsResult` once more with the same args: the base is now superseded, so
  the lost-answer branch compares the child's `saveId` and answers `replayed` when it is this body's.
  Only a second `superseded` is the answer (the version was edited elsewhere). The extra call writes
  nothing when the child is someone else's. A test pins the overlapping resend.
- **`ok` with `replayed: true`** (a lost answer found): the door completes it with one more editor
  call, a check with `edits: []` and `seat` (no month check) on the CHILD handle, and builds
  `services` from that board (no `unfilled`, as above) and `waivers` from that answer's `rules.waivers` as `{ service:
  where, members: names, rule: sentence }` — the very mapping `waiverItems` uses (`whereOf`, live
  names, the bound sentence); a test pins the two equal over one board. If that call refuses with
  `stale_revision` or `not_found` (the child was itself superseded, started, or expired), the answer
  is that refusal (the phone's `.gone`, never a loop); any other refusal or a throw is
  `outcome_unknown` and the phone sends the same body again.
- **`server_error` with `detail: "unknown"`, `retry: true`** (the store could not say): answered as
  `outcome_unknown` too, so the phone repeats and the next call finds the child or saves it.
- **refused:** `{ refused, code, detail?, retry?, diff? }` (`needs_confirmation` /
  `stale_check` carry the finding sentences as `diff: [{ sentence }]` only).
- **a throw:** `{ refused: true, code: "outcome_unknown" }`.

`supersededBy`, lineage ids, member ids and rule keys never reach the phone; a waiver's `rule` is the
rule's Spanish sentence (`ruleCopy.ts`), which the create confirmation shows.

### D4. The base for `changes`

The check door needs the service's seats in the proposal as saved, to say who enters and who leaves.
With no edits the answer IS the base, and `changes` is `[]` (A-W4's answer for «no change», so
«Guardar» stays off on a freshly opened sheet and a no-op save never spends a revision). With edits, the door
first calls the editor with `edits: []` and `seat: { service, row }` (the row of the first edit, or
`a.row` of an exchange). That call stores nothing; with `seat` set it skips the month check, and the
door keeps only its board for `service`. Then it calls the editor with the request. If either call
refuses (an unknown row included, `invalid_request/seat`), the door answers that refusal.

Rejected: diffing in the phone against the previous answer, which is the previous CHECK, not the saved
proposal, and drifts after an undo; and a direct store read in the door, which would be a second
reader of the proposal document beside the editor's own `openProposal` (binding, expiry, origin).

### D5. The apply door forwards `waivers`

`APP_APPLY_MONTH_INPUT` becomes `{ proposal, waivers? }` (strict; `waivers` the tool's own
`WAIVER_ITEM`, exported from `applySchedule.ts` for this, at most `PROPOSAL_MAX_WAIVERS`). The door forwards it unchanged; `apply_schedule`
compares it against the version's own waivers (Q1) before any write, on every call, so a wrong or
partial list is refused exactly as from the chat. A version with no waivers is applied as today.

- **The phone sends the waivers on every apply call** of that version: the first, every automatic
  continue and «Continuar» (`MonthPlanState.Create` keeps them beside the handle).
- **`invalid_request/waivers`** (a person renamed since the save, so the live names differ): the
  apply answer now carries `expectedWaivers` (`{ service, members, rule }` only, the same three
  strings). The phone shows them in a new confirmation («Los cambios forzados ahora se ven así:») and,
  on «Crear de todos modos», sends the same proposal with those waivers. This is the chat's own
  recovery (it repeats `expectedWaivers`), with the admin's confirmation in between. It can arrive on
  ANY apply call, an automatic continue mid-create included (a rename between two calls): it is a new
  `CreateEnd.waiversChanged([WaiverItem])`, never `createLanded`'s default `.regenerate`; the plan keeps
  `Create` (handle, what was created so far) and the confirmation's «Crear de todos modos» continues
  it with the new list (tested on the first call and mid-create).
- **`stale_revision/superseded` on apply** (newly reachable: the phone applies a version the chat or
  another phone has since edited) reads «La propuesta cambió en otro lado. Genera de nuevo.»
  (`regenerate`-class, `pending` cleared). The phone's own unseen save never reaches it (D6,
  `unsettledEdit`).
- The A-M1 guards that pinned «the apply door never forwards `waivers`» (`monthPlanDoors.test.ts`,
  the `appMonthPlanDoor.ts` comment, the apply route's header, A-M1's spec D2/D4) change to «forwards
  exactly `{ proposal, waivers? }`».

### D6. The phone

- **Entry.** Each planned card of the proposal shows an «Editar» capsule only while the plan holds a
  handle, no create has started (`create == nil`, so a create stopped at `.again` keeps the handle it
  sent) and no `unsettledEdit` is held (a check on the base after an unseen save would answer
  `superseded`); the card is not dimmed; tapping opens the existing `TeamEditSheet` with a `TeamEditTarget.proposal(handle,
  service)` instead of `.service(month, roleId)`. Only the body keys and the paths differ
  (`proposal`/`service` for `month`) and the save's outcome (below); every view of the sheet is reused.
- **The save's outcome is the proposal's own.** A-W4's `TeamSaveOutcome` reads `services[].status`
  and maps `stale_revision` to «re-open»; the proposal save is decoded by `ProposalSaveOutcome`
  (`.saved(ProposalEdited)`, `.retry` for `outcome_unknown`, `.gone(code, detail)` for
  `superseded` / `started_applying` / `target_lost` / `not_found` / `revision_limit`, `.refused(...)`
  for the rest), and `TeamEditState` settles it through the same `settle` with these cases mapped:
  `.saved` → done (the sheet closes), `.retry` → «Guardar de nuevo», `.gone` → closed with D6's line.
  Codes and their lines: `superseded` «La propuesta cambió en otro lado. Genera de nuevo.»,
  `started_applying` «Ya se empezó a crear este mes.», `target_lost` / `rules_changed` «Cambiaron los
  servicios o las reglas desde que generaste el mes. Genera de nuevo.», `not_found` «La propuesta ya
  venció. Genera de nuevo.», `revision_limit` «Llegaste al límite de cambios de esta propuesta. Genera
  de nuevo.» (all `.gone`); `read_failed`, `conflict`, `integrity_conflict/sources` (`.retry`, the same
  body); `needs_confirmation` / `stale_check` (`.recheck`: the sheet checks again); anything else
  «No se pudo guardar el cambio.».
- **An unsettled save never leaves silently.** While a save's answer is unknown the sheet cannot be
  swiped away; its «Cerrar» keeps the body as the plan's `unsettledEdit`, and the plan then shows «Tu
  último cambio no se confirmó» with «Confirmar cambio» (the same body again) in place of «Crear»,
  until it settles (`.saved` replaces the proposal; `.gone` / a refusal clears it with its line).
  So a save that landed unseen is recognised by its `saveId` (a resend that overlaps the first
  included, D3's second ask), never reported as «cambió en otro lado», and never applied over.
- **«Sin cubrir» after an edit.** The phone keeps the SOLVE's `unfilled` and the solve's people per
  service as the baseline for the whole life of the proposal, and after every save computes, for
  each seat label of a service, open = max(0, solve's open + solve's people − people now), people now
  counted from the saved `services`. It is never computed from the previous card, so a sequence of
  saves cannot leave a phantom open seat (add a second Keys, save, remove it later: back to the
  solve's value). An untouched row keeps the solver's value exactly; filling an open seat closes it;
  emptying one opens it.
- **Save.** The sheet's «Guardar» confirmation reads «Guardar cambios en la propuesta» and «Nadie
  recibe aviso: todavía no se crea nada.». On `ok` the plan's handle, `expiresAt`, services and
  waivers are replaced and «Sin cubrir» recomputed from the solve's baseline (`MonthPlanState.proposalEdited`), and the sheet closes. A lost answer is
  A-W4's: «Guardar de nuevo» sends the same body.
- **An unknown save keeps its body.** `outcome_unknown` and a network loss (no answer) map to the
  sheet's `.unknown` («Guardar de nuevo», the same body). For a proposal target the A-W4 button
  «Descartar y volver a cargar» is NOT shown: on a stored service it re-reads a state that shows
  whether the save landed, but on a proposal a landed save has superseded the base, so the empty
  check would answer `superseded` and lose the body and every earlier edit. The sheet's only ways out
  of `.unknown` are «Guardar de nuevo» and «Cerrar» (which keeps the body as `unsettledEdit`, above);
  `discardPending()` refuses on a proposal target. An XCTest pins that an unknown proposal save can
  drop its body only through «Generar de nuevo» / «Cambiar fechas».
- **Superseded / started on a CHECK.** A check refused with `stale_revision` (`superseded`,
  `started_applying`, `target_lost`, `rules_changed`) or `not_found` is a new path in `TeamEditState`:
  A-W4's `land` keeps the sheet open with a line for a board-less refusal, but for a proposal target
  these codes close the sheet with the same D6 line as the save and offer «Generar de nuevo» (tested).
  Any other check refusal keeps A-W4's behaviour (the line in the sheet).
- **Other codes.** `forbidden/no_principal`, `integrity_conflict/no_secret` and any unlisted code read
  «No se pudo guardar el cambio.» (`.refused`, the sheet stays open).
- **`checked: false`** on a save (the month check could not run): the plan shows «No se pudo revisar
  todo el mes después de tu cambio.» under the cards until the next save or a create.
- **Near the limit.** When the saved `revision` reaches 27 the plan shows «Te quedan N cambios en esta
  propuesta.» (30 − revision), so the limit never arrives unannounced.
- **Create.** «Crear N borradores» counts the edited version's creatable services. When the version
  has waivers, the confirmation alert adds «Se asignó de todos modos:» and one line per waiver
  («domingo 10 ene · BGV: Anel — <regla>»), including findings keyed on another service than the one
  edited, and every apply call sends them (D5).
- **Stale panels.** Once edited, «Equidad», «No disponibles» and «Detalles del solver» carry «Antes
  de tus cambios». The cards show names only, as today; whether a person placed by the edit is
  unavailable is shown in the sheet (the board's marks and the rule findings) before the save.
- **«Cambiar fechas» / «Generar de nuevo»** drop the edited version like any proposal (it expires),
  and clear `unsettledEdit` with it: they are the two ways out of an unsettled save.
- **An answer for an older version is dropped.** `MonthPlanState.proposalEdited` applies a `.saved`
  answer only when the handle it was sent for is still the plan's current handle (and «Confirmar
  cambio» only while that `unsettledEdit` is the plan's), so a late answer never grafts an old lineage
  onto a newer solve's cards and panels.

### D7. What the edited proposal shows

The cards are rebuilt from the save's `services`, and «Sin cubrir» from the solve's baseline (D6). `runLine`, `stages`, `notices`,
`leftOut`, `refusedSpecials`, `unavailability` and `fairness` stay the solve's (D6 labels them).

### D8. Labels

`solveReport`'s services gain `id` (D3), additive; the chat's text is unchanged. Both editor
functions gain the optional `tool` parameter A-M1 gave the month tools (default the
tool's name; `app_check_proposal_edits` / `app_save_proposal_edits`), so the phone's calls are apart
in the timing logs. `serviceCommitCallers.test.ts`: nothing new reaches a service writer (the editor
writes proposals only); the apply door's row is unchanged.

## What is NOT protected, said plainly

- **Fairness on screen is the solve's, not the edited version's.** The records `apply_schedule`
  writes are the solve's frozen eligibility entries, copied unchanged into every edited version
  (`proposal.payload.entries`, carried by the save); they do not depend on seats, so what is stored is
  right. Only the panel is stale, and says so.
- **Two editors on one proposal** (the phone and the chat card): the second save is refused as
  superseded; the phone regenerates. Same as two cards.
- **30 revisions** per proposal (`revision_limit`): the phone says «Llegaste al límite de cambios de
  esta propuesta. Genera de nuevo.».
- **A forced seat** is created as forced: the waiver is the admin's confirmation, as on the web.
- **Two editor calls per check** (D4) double the check's latency; a check is ~1 s today.
- **No end-to-end run before Frank's first use**, as in A-M1.
- **«Sin cubrir» after an edit is the solve's list moved by the edit** (D6), not a fresh solver
  judgement: emptying a row the solver had filled shows it open, adding someone to a row the solver
  had not reported as short (a second Keys) changes nothing.
- **The `confirms` keys carry a rule's ordinal** in the bound config (`restriction[2]`), never a key
  or a name; the phone never shows them, only echoes them.

## Tests

- `appProposalEdit.test.ts`: the narrowing (move, other service, seat, >40, changes ≠ 1); the check
  translation (board narrowed, non-editable 404, refusal/prompt/monthCheck reduced, `changes` lines and
  diff from a base and an edited board, `warnings` for the service only, no `text`/`lines`/rule ids);
  the save translation (`services` from a board and no `unfilled`, `waivers` verbatim, refusals, throw
  → `outcome_unknown`); the save body narrowed as the check's; `superseded` asked once more (an
  overlapping resend of the same body answers `replayed`; a second `superseded` is final);
  `changes: []` for a check with no edits; `saveId` stable for the same body and different for any
  change.
- `proposalEditDoors.test.ts`: guard order, fresh access, principal, the editor called with the
  narrowed args and the derived `saveId`, the label.
- `monthPlanDoors.test.ts`: `waivers` forwarded verbatim; anything else still 400.
- End to end on the existing in-memory editor fixtures (`editorToolFixtures`), no mocks between the
  doors and the editor: solve → check (forced seat) → save → apply with the save's waivers creates the
  edited service's seats exactly; apply without them is refused with `expectedWaivers`.
- Contract fixture `native/contract/proposal-edit-bodies.json` (check ok / refused / forced prompt,
  save ok with waivers / superseded / needs_confirmation), decoded by XCTests through the A-W4 types.
- `solveMonth.test.ts` / `appMonthPlan.test.ts`: each service's `id` equals the draft's `localId` and
  the translation copies it; the replay completion (a `replayed` save → the child's board and waivers;
  `waivers` derived from `rules.waivers` equal `waiverItems` over the same board).
- XCTests: `TeamEditBodies` for both targets; `ProposalSaveOutcome` for every code; `MonthPlanState.proposalEdited` (handle and services
  replaced, `pending` untouched, waivers kept; «Sin cubrir» from the solve's baseline, and a no-net-change
  save leaves it equal to the solve's; add-then-remove across two saves returns to the solve's);
  `unsettledEdit` blocks «Crear» and hides «Editar» until settled; «Editar» hidden once a create
  started; a check's `superseded` / `started_applying` closes the sheet; every apply call of the version sends the waivers
  (first, automatic continue, «Continuar»); `expectedWaivers` re-confirmed and resent; the D6 copy for every
  refusal code.
- Snapshots: the proposal with «Editar», the sheet on a proposal service, the create confirmation
  with a forced seat is an alert (not drawn).

## Docs in the same delivery

API_REFERENCE (two rows + the apply row's `waivers`), MOBILE (the A-M1 row), UTILITIES
(`appProposalEdit`), the ADR-0091 addendum (A-M2), a pointer in ADR-0062 (forcing is no longer
card-only: the phone's sheet forces after its own «¿Asignar de todos modos?»), `docs/MCP.md` (the
phone as the editor's second client, labels), CLAUDE.md/AGENTS.md and `project-rules.md` (the proposal editor line: «and the
native app's two doors under `/api/app/v1/admin/month-plans/edits`»).

## Post-approval amendments (adopted from the approving rounds' non-blocking notes; NOT reviewed)

- **A1.** `ProposalSaveOutcome` and the contract fixture key on `(code, detail)`, never on `code`
  alone: `revision_limit`, `needs_confirmation`, `stale_check` are details of `invalid_request`;
  `superseded`, `started_applying`, `target_lost`, `rules_changed` of `stale_revision`;
  `engine_not_v3`, `no_secret`, `sources` of `integrity_conflict`. A-W4's «`stale_revision` →
  changed» by code would misroute here. `rules_changed` joins D3's refused-check list and D6's `.gone`.
- **A2.** When the save carries non-empty `confirms`, the «Guardar» confirmation lists their
  sentences (from `warnings`) above «Nadie recibe aviso…», so every confirmed finding was on screen
  at the moment of the tap, as ADR-0062 defines `confirms`.
- **A3.** The replay completion's `seat` is the first edit's row (an exchange: `a.row`), as D4's.
- **A4.** A candidate check (`seat` with edits) skips D4's base call and answers `changes: []`; its
  `changes` never lands on the phone (`landSeat`).
- **A5. Release order and rollback.** The phone OMITS `waivers` when the version has none, so a plain
  A-M1 create keeps working against a server without this change. Production ships before the
  TestFlight build. Reverting the apply door while an edited version with waivers is open makes
  that create fail with «No se pudo crear»; accepted (the admin regenerates).
- **A6.** `id` (a proposal-local uid from the planner, never a Sanity id) now reaches
  `solve_month`'s structured answer: `reports.ts`'s header comment, `docs/MCP.md` and the hygiene
  test's expectations say so.
- **A7.** `unsettledEdit` is cleared when a NEW solve lands (`solveLanded(.plan)`, as `create` is),
  not on the tap: a «Generar de nuevo» that fails keeps the old plan with its «Confirmar cambio»,
  so «Crear» never runs on a base the phone's own save superseded.
- **A8. Not protected (additions).** A failed «Generar de nuevo» with no plan left drops the edited
  version from the phone (the server copy expires unused). Seat ORDER inside a row is not an edit:
  the sheet offers no reordering and D3's diff compares people, so a clear-and-replace of the same
  person is «no change».
- **A9.** The tool-side additions also include: `WAIVER_ITEM` exported from `applySchedule.ts`;
  `TOKEN_EDIT` / the confirms key schema reachable by the door; `phoneRefusal` / `phoneMonthCheck`
  exported from `appTeamEdit.ts`; `appMonthApplyAnswer` forwarding `expectedWaivers` (this flips the
  pin in `appMonthPlan.test.ts` and adds a case to `native/contract/month-plan-bodies.json`).
- **A10.** The phone sorts a save's `services` into the solve's order (by `draftId`), so cards and
  seats never reorder after a save.
- **A11 (code review, 2026-12-05).** The save door bounds an echoed `lines` entry at 4000 characters,
  not 300: the check builds one line per row with every name entering and leaving it, so a whole row
  replaced must still pass. The check marks `rules.diff`'s warnings `confirm: true`, and «Guardar»
  lists only those (A2). A «Confirmar cambio» answered with a refusal or `.recheck` ends the version
  («Generar de nuevo»): the first attempt may have landed, so «Crear» on the base is never offered.
