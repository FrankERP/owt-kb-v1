# Native «Generar mes» for admins (A-M1)

Status: implemented on the branch (critical tier); adversarial review: two rounds, churn cap reached (review log beside this file); code review APPROVED 2026-12-04 with one MEDIUM and four LOW fixed.
Branch: `claude/project-thread-714bbm`. Base: `main` 7e940029 (the A-W4 «Editar equipo» redesign in production).

## Requirement

Frank, 2026-12-04 («Se ve muy bien. Vamos con lo que sigue»), after the weekly admin (A-W1–A-W5) shipped. The next item of the native-app plan (phase 4, «admin del mes») is the month: Generar mes, Editar mes, then rules, fairness and availability. His standing goal for the app is «como mínimo igual que la web app, pero apunta a ser mejor».

This slice is **Generar mes**. An admin, from the iPhone:

1. picks the first month and whether to plan one or two months;
2. takes out any Sunday or Saturday the team will not serve, and adds weekday specials;
3. runs the same solver v3 the web's «Generar mes» runs, and reads the proposal: each new service with its team, the seats left empty, the dates not planned, who is unavailable, and each person's fairness;
4. creates the proposal's services as **drafts** (nobody is notified), then reviews, edits (A-W4) and publishes (A-W3) each draft with the screens that already exist.

## Risk tier

**Critical.** The apply door is a new mutation door onto two production writers:

- `executeFairnessMonthWrites` through `commitFairnessMonths` (the month's eligibility records, ADR-0050), and
- `createRole` (`roleCreateCommit.ts`), one draft per planned service.

Both are reached only through `applyScheduleResult` (`app/mcp/tools/applySchedule.ts`), the chat's `apply_schedule`, whose multi-call, receipt-based recovery protocol (R-OBS / R-CALL) is the critical contract the phone must respect. Two fresh approvals on identical bytes are required (`.agents/skills/adversarial-plan-review/`).

## Non-scope

- **No change to the planner, the solver, the confirm or the writers.** `planV3Month`, `runV3ConfirmAttempt`, `commitFairnessMonths`, `createRole`, `observeProposal`, `proposalStore.ts` and `proposalDocument.ts` stay as they are. The two tool modules gain only what D7 lists (additive fields and a log label).
- **No proposal editing on the phone.** The chat can revise a proposal before applying it (`check_proposal_edits` / `save_proposal_edits`, ADR-0062); the phone cannot. The admin changes a draft AFTER it is created, with A-W4's «Editar equipo» on the draft's page, as the web's month editor does after «Crear borradores». So the phone never holds a proposal with waivers.
- **No publishing in this slice.** Drafts are published one by one with A-W3, or on the web. «Publicar todo el mes» is a later slice if Frank asks.
- **No wide board.** The iPad/Mac grid view of the month is a later slice; this one is per service, as the phone is.
- **No live write on dev or production by agents.** Dev writes the real dataset. The first live run will be Frank's, on TestFlight (production).
- **The web's hand controls.** What the chat's `solve_month` does not take, the phone does not offer either: «Omitir» a planned date, a weekend's own «Cuenta para equidad», hand-placed cells and pins before Auto, «Solo llenar vacíos», and unsaved rule edits (the plan always uses the stored rules; `v3MonthPlan.ts` header). The admin edits the drafts afterwards, or uses the web.
- **Not the v2 engine.** Both tools refuse unless `resolveSolverEngine` says `v3`, which Production does (ADR-0056). The phone says so in its own words.

## Evidence (repository premises)

- **The tool pair.** `solveMonthResult(args, principal, deps)` and `applyScheduleResult(args, principal, deps)` are exported and callable without a server; the MCP registration (`app/mcp/toolList.ts`) is their only caller today.
- **`solve_month`** (`solveMonth.ts`):
  - input `{ month, months?: 1|2, excludeSundays?, excludeSaturdays?, specials?: [{date, name, countsForFairness?}] }`, `.strict()`, at most 10 of each list;
  - engine gate before any read; then `planV3Month` (reads, preview, ledger, solve under the 52 s soft deadline, `MCP_SOLVE_MAX_MS` 45 s);
  - every exit but success stores nothing: `invalid` (details `month`, `months`, `exclusion_not_weekend_of_horizon`, `special_not_in_horizon`), `no_columns`, `sources` (`retry: true`), `time_budget` (`retry: true`), `solve_refused`, `solve_failed` (`retry` from the solver);
  - **`solve_refused` means the solver was NEVER called.** It is `runV3Auto`'s `refused` (`v3AutoRun.ts`): a pre-read refusal (a past or over-ceiling month, a rule that names nobody or several people), the stored services unreadable, the fairness ledger read failing («vuelve a intentar»), or a request build refusal. Several of these are transient, yet the tool answers `retry: false`;
  - **`solve_failed` is every non-success solver outcome** (`settleV3AutoResult`, `v3Board.ts`): a transport failure or timeout as well as the solver's own coded refusals, such as no plan within its limit (`v3Copy.ts` `STAGE_REASON`). Its `retry` is the browser's `v3RetryOffered`;
  - a success with at least one creatable draft is stored as a private `mcpProposal` bound to `(origin, sub)`, expiring in 7 days (`PROPOSAL_TTL_MS`); zero creatable drafts store nothing; a failed store answers the report with `proposal: null`;
  - the answer is `solveReport` (`reports.ts`): `{ ok, proposal, expiresAt, stored, months, runLine, stages, notices, services[{service, planned, seats{Lead, BGV, Coro, instrumentos, FOH}}], unfilled[{service, seat}], refusedSpecials[{date, name, reason}], leftOut[{service, reasons}], unavailability[{name, date, service}], fairness[{name, tabs[{tab, enEstePlan, queda}]}] }`. People are names or aliases (`v3Names`), never ids; services are labels, never ids.
  - Its refusals put the solver's reason ONLY in the text (`refusalLines`): `structuredContent` has `{ refused, code, detail?, retry? }`.
- **`apply_schedule`** (`applySchedule.ts`), input `{ proposal, waivers? }`:
  - Phase 0: engine gate; a malformed handle, an unknown one, or one bound to another `(origin, sub)` or expired, all answer the same `not_found`.
  - Phase 1: a fresh read of every source; `sources` → `retry: true`; a rules `_rev` other than the solve's → `stale_revision` / `rules_changed`, `next: "solve_month"`. `observeProposal` recognises each draft whose create landed by its receipt (`creationRequestId`), whatever the stored state says.
  - Phase 2: nothing pending → the per-service answer, no write.
  - Phase 3: a planned target that is no longer creatable, or stored services that changed → `integrity_conflict` / `target_lost`, `next: "solve_month"`, before any write. Waivers (Q1) apply only to an edited version (`payload.v === 2`).
  - Phase 4: `runV3ConfirmAttempt` — the records PUT first (one write for the horizon, idempotent: a repeat answers «sin cambios»), then each draft through `createRole` with `published: false`, oldest month first. No create starts after 40 s (`APPLY_CREATE_CUTOFF_MS`); those are `pending`.
  - Phase 5: what the call learned is merged into the proposal's state under `ifRevisionId`; a failed state write is harmless because receipts are the truth.
  - The answer: `{ ok, complete, months, revision, recordsSaved, services[{month, service, status, detail?}], next?, retry? }`, status one of `created | already | deleted | modified | refused | unknown | pending | blocked | not_planned`. Refusals: `{ refused, code, detail?, retry?, next? }` with codes `forbidden`, `not_found`, `read_failed`, `integrity_conflict` (`engine_not_v3`, `sources`, `target_lost`, `outside_horizon`, `past`, `ceiling`), `stale_revision` (`rules_changed`, `superseded`), `invalid_request` (`waivers`, `seat_clash`), `server_error`, `record_refused` (a `FairnessPutRefusal` detail or `invalid`), `record_unknown` (`retry: true`).
  - **A repeat with the same handle is safe:** the records PUT answers unchanged, a draft that landed reads `already` by its receipt and is never posted again, and only what had not landed is created.
  - `runWriteTool` turns a throw into an `isError` text with no `structuredContent`. Inside phase 4 that is «No pude confirmar qué escribió esta llamada»; a repeat is safe there too.
- **Drafts are silent.** `createRole` with `published: false` queues no notice (the roles POST's own path; `roleCreateCommit.ts`); the records write sends nothing. So neither door can send mail.
- **The principal.** `MonthPrincipal = { sub, origin, allMembers }`. A proposal is bound to `origin` and `sub` (`admitsProposal`). The app's `session.origin` is the verified token audience, the deployment's canonical origin, the same value the MCP route puts in `authInfo.resource`. So a proposal the phone creates belongs to that admin on that deployment, as one from the chat does. `allMembers` must come from the LIVE role (`readsAllMembers`, ADR-0083).
- **The app's doors** (A-W1–A-W5): `requireAppSession(request, { needs: "manager" })` first, a content-editor 403, then the fresh access read (`freshAdminAccess`, A-W4 D3). The A-W4 doors are the closest model: they call an MCP tool's Result function in process and translate its answer (`appTeamEdit.ts`).
- **The web's defaults** (`MonthGenerator.tsx`, HZ-2): a month entering the horizon starts with every Sunday and every Saturday of its own (`weekendDatesOfMonth`, ADR-0048's trailing Saturday) selected and no specials. A special's «Cuenta para equidad» defaults to `countsForFairnessDefault("special_role")` = false.
- **The iPhone today.** The Admin tab holds «Propuestas» with the «Servicios sin publicar» entry (`DraftServicesEntry` → `DraftServicesScreen`, A-W3), and a draft's page (`DraftServiceDetail`) offers «Editar equipo» (A-W4) and «Publicar» (A-W3). The app's requests use URLSession's 60 s default unless a call sets its own.

## Decisions

### D1. Reuse the chat's tool pair, not the web's browser planner

The phone becomes the second client of `solveMonthResult` and `applyScheduleResult`.

- **Rejected: porting the web's planner to Swift.** The web plans in the browser (`MonthGenerator.tsx`, ~5 000 lines: the grid, the local fills, the confirm). A Swift port is a second planner that must agree with the first by hand, which is what P4's server path exists to avoid.
- **Rejected: a phone door that posts drafts and records itself** (the web's roles POST plus fairness PUT). The confirm's ordering, its idempotent records write, its receipts and its recovery after a lost answer are the critical contract. A second implementation of them would be a second contract to keep right.
- **Why this is the best option.** `planV3Month` already composes the planner's own functions on the server (D3 of P4), and `applyScheduleResult` already runs the browser's own `runV3ConfirmAttempt` with server transports. Both have run in production for the chat since October. The phone gets the same plan, the same records, the same drafts and the same recovery, and any fix lands in both clients at once.

### D2. Two doors

- `POST /api/app/v1/admin/month-plans`, body = `solve_month`'s input (`SOLVE_MONTH_INPUT`, exported today).
- `POST /api/app/v1/admin/month-plans/apply`, body `{ proposal }` (strict; the handle in the body, never the path, so it stays out of request logs as it does in the chat).

Guard order for both, each a statement before any read:

1. `requireAppSession(request, { needs: "manager" })`, then a content-editor 403.
2. The fresh access read (`freshAdminAccess`), which also binds the principal (D3).
3. The JSON read, then `SOLVE_MONTH_INPUT.safeParse` (solve) or `{ proposal: string ≤ 64 }` strict (apply); a failure is `400 { error: "invalid_request", details: { issues } }`. A string that is not `isProposalHandle` is the tool's own `not_found`, as in the chat.

Both are plain `export async function POST` with `maxDuration = 60` and `dynamic = "force-dynamic"`. Neither can send mail (Evidence, «Drafts are silent»), so neither needs `withVerificationRunContext`; a test pins that the apply door calls `applyScheduleResult` with no `waivers` (D4), and that `applySchedule.ts` still passes `published: false` to `runV3ConfirmAttempt`. The apply route's header says so: a later slice that publishes through this door must wrap it.

*Superseded by A-M2 D5 (spec 2026-12-05-native-edit-month-proposal-design.md): the apply door now forwards exactly `{ proposal, waivers? }`.* The apply door builds `{ proposal }` itself from the parsed body. It never forwards `waivers`. An edited proposal (made in the chat) that carries waivers is refused by the tool's Q1 before any write, and the phone shows its generic line (D6).

### D3. The principal comes from the live access read

`principal = { sub: session.sanityId, origin: session.origin, allMembers: fresh.access.role === "super-admin" }`, exactly A-W4 D3. `freshAdminAccess` already refuses a member who is no longer an admin or whose access was removed. A super-admin demoted to admin plans with worship members only from the next request.

### D4. The answers, translated once

`app/utils/appMonthPlan.ts` (pure, tested) turns each `CallToolResult` into the door's JSON. **The tool's `text` is never forwarded.** It names tools and calls («llama apply_schedule», «vuelve a correr solve_month»; `V3_CONNECTOR_LINES`), so the phone gets structured fields only and words its own screens (D6).

**Solve, with `structuredContent.ok`:** `200` with

- `proposal` (the handle, or null), `expiresAt`, `months`;
- `outcome`: `"stored"` when `proposal` is a string; `"nothing_to_create"` when no service is `planned`; `"store_failed"` otherwise (a creatable plan whose store failed);
- `services`: `[{ service, date, type, planned, lead, bgv, coro, instruments: [{seat, person}], foh: [{seat, person}] }]` from D7's additive fields;
- `unfilled`, `refusedSpecials`, `leftOut`, `unavailability`, `fairness` as the report has them;
- `runLine`, `stages`, `notices`: the browser's own lines, which `/admin` shows under «Generar mes».

**Solve, refused:** `200 { refused: true, code, detail?, retry?, reasons? }`. `reasons` is D7's additive `structuredContent.reasons`: the solver's refusal or failure lines, the browser's own (`settleV3AutoResult`'s `error` and `notices`), present only for `solve_refused` and `solve_failed`. The door copies `code`, `detail`, `retry` and `reasons` and nothing else.

**Apply, with `structuredContent.ok`:** `200 { ok, complete, months, recordsSaved?, services: [{month, service, date, status, code?, clash?}], next?, retry? }`. `recordsSaved` and `retry` are absent from phase 2's «nothing pending» answer (`applySchedule.ts`); the phone decodes both as optional, and the contract fixture includes that answer. A row's `detail` is NEVER forwarded: it is `serviceRefusalLine`, the chat's copy, which can name tools (`STALE_COPY` says «vuelve a leer con get_service»; `refusals.ts`). A `refused` row carries instead D7's additive `code` (the roles POST's error code) and `clash` (its seat-clash sentences, names and seats only, ADR-0078), when present. `date` is D7's additive field. `revision`, `checked`, `supersededBy` and `stateSaved` are dropped: the phone never edits a proposal, and `stateSaved: false` changes nothing it does.

**Apply, refused:** `200 { refused: true, code, detail?, retry?, next? }`; `expectedWaivers` and `supersededBy` are dropped.

**Without `structuredContent`** (the tool threw):

- solve: `503 { error: "unavailable" }`. Nothing reachable was stored (an orphan proposal, if one landed, has a handle nobody holds and is swept).
- apply: `200 { refused: true, code: "outcome_unknown" }`. The phone treats it as a lost answer (D5): a repeat is safe in every phase.

**Ids on the wire.** No member id, role id or rule key: people are names, services are labels plus their date. The handle is the proposal's own capability (130 random bits), bound to this admin.

### D5. The phone's protocol

`MonthPlanState` (pure, XCTested) holds the form, the last solve answer, and the apply's progress.

**The form.**

- **Month:** chips for the current CDMX month and the next three (the server takes up to +12; these are the months anyone generates). «1 mes» / «2 meses» as a segmented control. Changing either resets EVERY date and special to the defaults (every weekend date of the new horizon selected, no specials). This is simpler than the web, which keeps the selections of a month still in the horizon (HZ-2); on a phone the form is short enough to redo.
- **Weekends:** each Sunday and Saturday of the horizon (`weekendDatesOfMonth`'s rule, re-implemented in Swift from the same civil-calendar formula and tested against a vitest fixture of its output for 24 months), as day chips grouped by month. Tapping one takes it out of the plan (`excludeSundays` / `excludeSaturdays`). A date that already has a stored service in the lists the app holds (upcoming services and drafts) carries «Ya guardado»; this is information only, the server keeps stored services as they are either way.
- **Specials:** «Agregar especial» opens a sheet with a date (limited to the horizon), a name (≤ 80 characters, required) and «Cuenta para equidad» (off by default, the web's default). At most 10.
- The body sends only what the admin changed: `months` only when 2, the two exclusion lists only when non-empty, `countsForFairness` only when on.

**Generate.** «Generar» sends the solve with a **75 s** timeout (the door's limit is 60 s; the solve's own budget ends at 52 s). The screen shows «Generando…» with the horizon's dates as skeleton rows. While it is on its way, the form is locked and a second «Generar» is impossible. Only the newest solve lands (a counter, as A-W4's checks). The state (form, plan, create) lives in the `AppModel`, so leaving the screen and opening «Generar mes» again shows where it stands, including a create on its way or one that may continue: never a fresh form over a create in flight.

The solve's answers, totally:

| Answer | Screen |
| --- | --- |
| `outcome: "stored"` | The proposal (D6) with «Crear N borradores», N = the `planned` services. |
| `outcome: "nothing_to_create"` | The proposal read-only, with «No hay servicios nuevos que crear: las fechas ya tienen servicio o están bloqueadas.» |
| `outcome: "store_failed"` | The proposal read-only, with «No se pudo guardar la propuesta. Genera de nuevo.» and «Generar de nuevo». |
| `refused`, `solve_refused` | «No se pudo generar el mes.» plus `reasons`, which name the cause (a rule, a month, a read that failed). «Intentar de nuevo» always: several causes are transient (the ledger or stored-services read), and a re-run that meets a lasting cause only shows the same reasons again. |
| `refused`, `solve_failed` | «El solver no dio un plan.» plus `reasons`, which say whether it found none within its limit or could not be reached. «Intentar de nuevo» when `retry`. |
| `refused`, `retry: true` (`sources`, `time_budget`) | «No se pudo generar esta vez. Intenta de nuevo.» |
| `refused`, `invalid_request` | D6's line for the `detail` (`no_columns`: «Con esas fechas no queda ningún servicio que planear.»); a phone-built body should never hit the others, which read «No se pudo generar.» |
| `refused`, `integrity_conflict` / `engine_not_v3` | «El servidor no está usando el solver v3. Usa la web.» |
| 503, a transport failure or a timeout | «No se pudo generar. Revisa tu conexión e intenta de nuevo.» |
| 401 / 403 | Sign-in / «Generar mes es para los admins.» |
| A door 400 or another 4xx | «No se pudo generar.» Back to the form. |
| A 200 the phone cannot decode | As a lost answer: «No se pudo generar. Revisa tu conexión e intenta de nuevo.» |

A retry re-sends the same form; each solve is a new proposal, and an abandoned one expires.

**Create.** «Crear N borradores» asks first: «Se crean N servicios como borradores. Nadie recibe aviso hasta que los publiques.» Then:

- The phone keeps `pending = handle` in the `AppModel` (not the screen), so leaving the screen or the tab while it runs does not lose the way back.
- It posts the apply with a **75 s** timeout and shows each service as it was last reported.
- **Automatic continue.** When an answer is `ok`, not `complete`, `next: "apply_schedule"` and `retry: true` (rows `pending` or `unknown`), the phone posts the same handle again at once, up to 3 calls in a row without the admin. This covers the 40 s create cut-off on a two-month plan. A fourth needs «Continuar».

The apply's answers, totally:

| Answer | Settles as | Screen |
| --- | --- | --- |
| `ok`, `complete` | done | «Listo: N borradores creados.» Each row: «Creado» / «Ya estaba». «Ver borradores» opens «Servicios sin publicar». `pending` is cleared and the drafts and services lists are read again. |
| `ok`, not complete, `next: "apply_schedule"` | in progress | Automatic continue (above); after the third, «Continuar» re-sends the same handle. |
| `ok`, not complete, `next: "solve_month"` (a row `refused`, `blocked`, `deleted` or `modified`) | partly written, final | The rows as they are, with `clash` on a refused one when present, and «Algunos servicios no se pudieron crear. Genera el mes de nuevo: lo ya creado se respeta.» «Generar de nuevo» re-runs the solve with the same form. `pending` is cleared. |
| `refused`, `record_unknown`, `read_failed`, `sources` (all `retry: true`) | unknown or not written by this call | «No se pudo terminar. Intentar de nuevo es seguro.» «Continuar» re-sends the same handle. |
| `refused`, `outcome_unknown`; a transport failure, timeout or 5xx | unknown | «No sabemos si se crearon. Continuar es seguro: lo que ya se creó no se repite.» «Continuar» re-sends the same handle. |
| `refused`, `stale_revision` / `rules_changed` | not written | «Las reglas cambiaron desde que generaste el mes.» «Generar de nuevo». `pending` cleared. |
| `refused`, `integrity_conflict` / `target_lost` | not written by this call | «Cambiaron los servicios guardados del mes.» «Generar de nuevo». `pending` cleared. |
| `refused`, `integrity_conflict` / `past`, `ceiling`, `outside_horizon` | not written by this call | «Ese mes ya no se puede crear.» «Generar de nuevo». `pending` cleared. |
| `refused`, `invalid_request` / `seat_clash` | not written by this call | «Una persona quedó en dos lugares que no puede tener a la vez. Genera de nuevo; si vuelve a pasar, crea el mes en la web.» «Generar de nuevo». `pending` cleared. (The chat's way out is revising the proposal, which the phone does not offer.) |
| `refused`, `record_refused` / `month_has_services` | not written | «Ese mes ya tiene servicios que esta propuesta no creó. Genera de nuevo.» «Generar de nuevo». `pending` cleared. |
| `refused`, `record_refused` / `member_unknown`, `member_not_worship`, `tipo_mismatch` | not written | «Cambió el equipo (una persona o su Tipo). Genera de nuevo; si vuelve a pasar, revisa a esa persona en la web.» `pending` cleared. |
| `refused`, `record_refused`, any other detail | not written | «No se pudo guardar el registro del mes.» «Generar de nuevo». `pending` cleared. |
| `refused`, `not_found` | not written | «La propuesta ya venció.» «Generar de nuevo». `pending` cleared. |
| `refused`, any other (`forbidden`, `engine_not_v3`, `waivers`, `superseded`, `server_error`) | not written by this call | «No se pudo crear.» with «Generar de nuevo». `pending` cleared. |
| 401 / 403 | not written | Sign-in / «Generar mes es para los admins.» `pending` cleared. |
| A door 400 or another 4xx | not written (the door refuses before the tool) | «No se pudo crear.» with «Generar de nuevo». `pending` cleared. |
| A 200 the phone cannot decode | unknown | As a transport failure: «Continuar» re-sends the same proposal; `pending` kept. `status` and `code` decode as open strings, so a new value never breaks the decode: an unknown row status reads «Sin confirmar». |

On every «Continuar» row, «Generar de nuevo» is offered too, as the way out of a create that keeps failing: a new solve plans around what landed, and a late create of the old proposal makes the new one refuse before writing (phase 3). The earlier create (its rows, «Continuar» and `pending`) stays on screen until the new plan lands; a new solve that fails shows its problem above it, so the safe repeat is never lost to a failed re-solve (code review 2026-12-04). Signing out, or a 401, drops the whole month plan.

«Generar de nuevo» after a partial create is safe because the new solve reads the drafts that landed as stored services and plans around them (`planV3Month`; the same «lo ya creado se respeta» the chat says).

Clearing `pending` is never a claim about the earlier calls: every row the phone shows came from the server's observation, and the drafts list is read again.

### D6. The phone words every screen itself

The phone shows only:

- **its own lines** (D5's tables, `MonthPlanCopy.swift`), keyed by `code`/`detail`/`status`/`outcome`, with «No se pudo generar.» / «No se pudo crear.» for anything unknown;
- **the browser's own lines** that `/admin` shows for the same plan: `runLine`, `stages`, `notices`, `reasons`, `leftOut[].reasons` (`describePreflightReason`), `refusedSpecials[].reason`, and a refused apply row's `clash` (`seatClashSentencesOf`); any other refused row reads «No se creó»;
- **names and labels**: services, seats, people, fairness tabs and `queda` (`saldoWords`).

Guards:

- A vitest feeds `appMonthPlan` a fixture of every answer kind both tools produce, including a refused row whose `detail` names `get_service`, and asserts that no string the phone may show (the answer less its code keys: `next`, `code`, `detail`, `status`, `type`, `outcome`, `proposal`, `expiresAt`) contains `solve_month`, `apply_schedule`, `revise_proposal`, `save_proposal_edits`, `get_service`, `list_services`, «llama», «conector», «tarjeta» or «chat», nor any snake_case word.
- A second vitest scans the browser copy the forwarded lines come from (`v3Copy.ts` above the connector's twins) for the same list.
- An XCTest asserts every code/detail/status literal in the contract fixture has a `MonthPlanCopy` entry.

### D7. Additive changes to the two tools

All additive: the chat's text is unchanged, and a model or card ignores an unknown field.

- `solveReport`'s `services[]` gains `date` (the draft's `YYYY-MM-DD`), `type` (`sunday_role` / `saturday_role` / `special_role`), `lead`, `bgv`, `coro` (the same name lists as `seats`), and `instruments` / `foh` as `[{ seat, person }]` (the same values `seats.instrumentos` / `seats.FOH` join as «seat: person»), so the phone never splits a string.
- `solveMonthResult`'s `solve_refused` / `solve_failed` refusals gain `reasons: out.lines` in `structuredContent`.
- `applyScheduleResult`'s `services[]` rows gain `date` (the draft's date), and a `refused` row gains `code` (the domain refusal's `error`) and `clash` (`seatClashSentencesOf(body)` joined), when present.
- Both Result functions gain an optional `tool` parameter whose default is today's name, with `"app_solve_month"` / `"app_apply_month"` added, passed to `runWriteTool`, so the phone's calls are apart in the timing logs. Only the label changes.

`serviceCommitCallers.test.ts` gets a module row for `app/mcp/tools/applySchedule.ts` (it reaches `createRole` and `commitFairnessMonths` one step removed): its allowed importers are `app/mcp/toolList.ts` and the apply door, and no other file under `app/**` or `scripts/**`. The phone's doors never import a writer.

### D8. Entry point and screens

- **Entry.** In the Admin tab, under the title and above «Servicios sin publicar», a «Generar mes» row (the same card shape as `DraftServicesEntry`, accent-tinted). Admin and super-admin only, as the tab.
- **The form** (D5) is one scroll: month chips, the 1/2 segmented control, the weekends by month, the specials, and a bottom bar with «Generar».
- **The proposal** reads as the Inicio cards do, one card per planned service, oldest first, grouped by month:
  - the date leaf and day tone (`DateLeaf`, `ServiceTone`), the service label;
  - the team by section (Voces, Banda, Cabina) with `FaceView` faces; photos come from the names the app already holds (`TeamEditContext.photosOf`'s unique-name rule over the loaded services), else the monogram;
  - an empty seat as a dashed «Sin cubrir» cell (`unfilled`);
  - a service not `planned` is dimmed with «No se creará».
  Under the cards: «No se planearon» (`leftOut`, `refusedSpecials`), «No disponibles» (`unavailability`), and «Equidad» folded (`fairness`, one row per person with each tab's «N en este plan · queda …»). `runLine`, `stages` and `notices` sit in a folded «Detalles del solver».
- **The bottom bar** holds «Crear N borradores» and «Cambiar fechas» (back to the form with the same choices).
- **The create** replaces each card's footer with its status as rows land, then D5's result line and «Ver borradores».
- The confirmation is a system alert (the snapshot renderer cannot draw it); snapshots cover the form, the proposal, the in-progress create and the result.

## What is NOT protected, said plainly

- **A solve takes 10–50 s.** The phone shows progress and its timeout is 75 s. A solve that times out on the phone may still store a proposal on the server; nobody holds its handle, and it expires in 7 days.
- **The phone does not edit the plan before creating it.** The admin edits each draft afterwards (A-W4). A plan the admin dislikes as a whole is regenerated (a new seed each run).
- **A backgrounded solve.** A solve is 10–50 s on a foreground request; if iOS suspends the app, the answer is lost and the stored proposal is an orphan that expires. The admin generates again.
- **The pending handle lives in memory.** If the app is killed mid-create, nothing on relaunch says the month is half done. The drafts that landed are in «Servicios sin publicar», and «Generar de nuevo» plans around them. Persisting the handle is a follow-up if it bites.
- **Forwarded browser lines are the web's words.** `reasons` and `notices` can say «Auto» or give web-only advice («Crea esos servicios a mano»). D6 bans the chat's words only; the web's are accepted, because they are what an admin reads on `/admin` for the same plan.
- **Who may generate** follows the web's writers (admin and super-admin; content-editor refused; `freshAdminAccess`), not the chat's tier, which also requires worship membership (ADR-0083). The ADR-0091 addendum says so.
- **No end-to-end run before Frank's first use.** The door tests mock the tools; the tools themselves have their own tests and production history.
- **Two admins generating the same month** each get a proposal; the second to create meets `target_lost` (phase 3) and regenerates. Same as the web and the chat.
- **The «Ya guardado» marks** come from the lists the app holds and can be a few minutes old. The server's plan is the truth; `leftOut` says which dates it did not plan and why.
- **Rollback** is a revert of the PR: the doors and the screens are additive, and the tools' additions are additive fields and labels. The app's kill switch (`appPreflight`) 503s every door meanwhile.
- **Bundle weight.** The doors import the two tool modules, which pull the planner and the MCP server package into those functions, as the MCP route does.

## Tests

- **`app/utils/__tests__/appMonthPlan.test.ts`:** every D4 translation (stored / nothing to create / store failed; each refusal; apply complete, partial, every status, each refusal; both throws); `text` never forwarded; no `_id`, member id or rule key in a translated fixture; the D6 wording guards.
- **`app/appAuth/__tests__/monthPlanDoors.test.ts`:** 401/403/content-editor before any read; the fresh access read's refusals; `allMembers` from the fresh role; an apply body other than `{ proposal }` 400; the tool called with `"app_solve_month"` / `"app_apply_month"` and the apply with exactly `{ proposal }` (no `waivers`).
- **Tool tests:** the D7 fields present and equal to the joined `seats` strings; `reasons` on both refusal kinds and absent elsewhere; the apply row's `date`; the default labels unchanged.
- **`serviceCommitCallers.test.ts`:** the `applySchedule` module row.
- **XCTests for `MonthPlanState`:** the form's defaults and resets (D5), the weekend dates for 24 months against the vitest fixture, the body built (only changed fields), only the newest solve lands, EVERY row of both D5 tables maps to its screen, the automatic continue stops after 3 calls and on any other answer, `pending` survives leaving the screen and is cleared exactly where the table says.
- **Snapshots:** the form, the proposal (with an unfilled seat and a not-planned service), the create in progress, the result.
- **Contract fixture** `native/contract/month-plan-bodies.json`: a solve request; the tools' answers (`tool`) and the doors' translations of them (`door`): a stored solve, a refused one, an apply in progress, complete, partial (a refused row with `code`/`clash` and a model-facing `detail`) and with nothing pending; and the planner's weekend dates for 24 months. The vitest asserts `door` is exactly the translation of `tool` and `weekends` is `weekendDatesOfMonth`'s; the XCTest decodes `door` and checks its weekend rule against `weekends`; the request is checked against `SOLVE_MONTH_INPUT`.

## Docs in the same delivery

`docs/agents/project-rules.md` (the long form of each CLAUDE.md line touched), API_REFERENCE (two rows), MOBILE (a row), UTILITIES (`appMonthPlan`), an ADR-0091 addendum (A-M1: the phone is the tool pair's second client), CLAUDE.md/AGENTS.md (the admin write paths line: `apply_schedule`'s writers are also reached by the app's apply door), and `docs/MCP.md` (the additive fields and labels).
