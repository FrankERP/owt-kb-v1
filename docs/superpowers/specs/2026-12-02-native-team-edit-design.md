# Native «Editar equipo» for admins (A-W4)

Status: draft for adversarial review (critical tier).
Branch: `claude/project-thread-714bbm`. Base: `main` dc0bdfac (A-W3 and the «Anteriores» history in production).

## Requirement

Frank, 2026-11-27 («Dale, no te detengas»), set the weekly admin order for the native iPhone app:

1. Revisar propuestas (A-W1, in production)
2. Mensajes del servicio (A-W2, in production)
3. Publicar/despublicar (A-W3, in production)
4. **Editar equipo**
5. Editar setlist

His standing goal for the app is «como mínimo igual que la web app, pero apunta a ser mejor». On 2026-12-02 he confirmed the A-W3 build («Se ve bien»), which opens slice 4.

So: an admin can change who serves in ONE service from the iPhone. They add a person to a seat, take one out, or swap two people between seats of that service. The phone uses the same rule checks, the same overrides, the same writer and the same notices as `/admin`'s «Editar servicio» and the chat's saved-month editor.

## Risk tier

**Critical.** The new save door is another mutation door onto a production writer:

- `editRole` (`app/utils/roleEditCommit.ts`) is a full-roster serializer under the role `_rev` and the weekend lock.
- It queues «Te asignaron» / «El setlist cambió» notices to the people it adds or removes (ADR-0054).

The phone also adds rule overrides (waivers) and a lost-answer protocol. Two fresh approvals on identical bytes are required (`.agents/skills/adversarial-plan-review/`).

## Non-scope

- **No writer, judge or editor changes.** The following stay unchanged except where D7 says otherwise:
  - `editRole`, `parseEditRequest`, `storedJudge.ts`, `editorBoard.ts`, `revise.ts`, `changeSetTokens.ts`;
  - `serviceEditor.ts`'s check and save logic.
- **One service per edit.** The door refuses the rest at the door:
  - a `move` between services;
  - a `header` edit (a special's name, its time, «Cuenta para equidad»);
  - a copy of instruments.

  These are month tools on the web too (ADR-0063 hides «Copiar a todo el mes» in the single-service view). The header edits are a later slice if Frank asks.
- **No new instrument or FOH row.** The phone edits the rows the month's board shows for that service, as the chat's card does. The web can add an instrument row the month does not have yet; the phone says so and sends the admin to the web («Para agregar otro instrumento, usa la web»).
- **No live write on dev by agents.** Dev writes the real dataset and a save mails real people. Frank tests on TestFlight.
- **Reach.** The server editor edits what the board marks `editable`: an approved, coherent column that serializes (`storedMonthBoard.ts:64-68`). It has no date test, so `/admin` and the chat can edit a past service.
  - The phone narrows this on purpose: it offers «Editar equipo» only for a service dated today or later (CDMX). `ServiceDetailView` also opens past services from «Anteriores», and an edit there would mail people about a service that already happened.
  - This is a UI narrowing; the doors do not add a date test, because the writer's reach stays the web's.
  - A service the board does not mark `editable` opens read-only, with «Este servicio no se puede editar aquí».

## Evidence (repository premises)

- **The web door.** `app/api/admin/roles/[id]/route.ts` PATCH:
  - guard: `requireActiveManager()`, then content-editor 403, then `parseEditRequest`, then `editRole`;
  - wrapped in `withVerificationRunContext`, `maxDuration = 60`.
- **The web view.** The single-service view is the stored month editor (ADR-0063). Every judgement reads the whole month, and rule checks and the picker run in the browser's planner.
- **The chat's card has the same editor without a browser planner** (ADR-0062, ADR-0066, `app/mcp/tools/serviceEditor.ts`). The server judges and the card only shows. Two exported functions:
  - `checkServiceEditsAppResult(args, principal, deps)` (`check_service_edits_app`). Input `{ month, edits[], seat? }` with month-scoped member tokens.
    - Ops: `place`, `move`, `clear`, `exchange`, `header`. A `force` on place, move and exchange mints a waiver token for each rule finding it creates.
    - It replays the WHOLE edit list from the stored state through the planner's gates (`replayStored`), then judges each changed service's target as a diff (`storedJudge.ts`).
    - It answers `board` (`boardView`: per service its seats, each with `row`, `label`, `target`, `members [{token, name, unavailable}]`) and `verdicts`.
    - It answers `changes` (`{service, baseRev, target, diff, mac, unit, lines, waivers?}`, HMAC-signed), `groups`, `refusal` (`{index, code, sentence, prompt?}`) and `monthCheck` (`{checked, notes, rules, services, fairness}`).
    - With `seat`, it also answers `candidates` (`{token, name, available, alreadyAssigned, undeclared, blocked, rule, load, recent}`, worship members only, in the planner's order) and skips the month check.
  - `saveServiceEditsResult(args, principal, deps, "save_service_edits_app")`. Input `{ month, changes[] }` exactly as the check answered.
    - It reads the month fresh and sorts every change:
      - equal to its target → `already`;
      - `_rev ≠ baseRev` → the WHOLE call is refused `stale_revision` / `changed`;
      - otherwise → to save.
    - It verifies the MAC, re-judges, re-compares the lines and the diff, and verifies a waiver for every finding the target adds.
    - Then it writes one service at a time through `editRole(id, parsed, { notices: "inline" })`, under a 45 s hard stop and a 30 s start cut-off.
    - It answers `services [{service, status}]` with status `saved | already | unknown | pending | notSavedRepeat | notSavedRecheck | notSavedGroup`, and `next: "repeat_same_call" | "check_again"`.
    - **A repeat of the same call is safe:** what landed reads `already` and is not written or notified again.
- **Throws.** `runWriteTool` turns a throw into an `isError` text with no `structuredContent`. The text depends on the phase:
  - before the domain: `SERVICE_EDITOR_COPY.pre` («No se escribió nada»);
  - inside a write: `.domain` («repite exactamente la misma llamada»).
- **The principal.** `MonthPrincipal = { sub, origin, allMembers }`.
  - The service editor reads only its null-ness and `allMembers` (`openMonth`, which passes `allMembers` to `loadV3PlanSources`). `sub` and `origin` bind month PROPOSALS (D10), which this slice never touches.
  - `allMembers` must come from the LIVE role: a live super-admin reads every ministry's members, and anyone else reads worship only (`readsAllMembers`, ADR-0083).
- **Tokens.** Member tokens are `HMAC(MCP_OAUTH_SECRET, "mcp-member-token|" + month + "|" + memberId)` truncated to 128 bits (`memberTokens.ts`). They depend on the month, not the caller. `MCP_OAUTH_SECRET` is set on Preview and Production (the MCP route fails closed without it).
- **Engine.** The editor refuses unless `resolveSolverEngine` says `v3`, which Production does (ADR-0056).
- **The app's doors.** A-W1–A-W3 doors begin with `requireAppSession(request, { needs: "manager" })`, a content-editor 403, then a fresh access read (`refuseUnlessFreshAdmin`). A door that can send mail is exactly `export const POST = withVerificationRunContext(<local function>)` (`appAuthStatic.test.ts`).
- **The iPhone today.** A published service's page (`ServiceDetailView`, `ServiceViews.swift`) and a draft's page (`DraftServiceDetail`, `PublicationViews.swift`) exist. The app's requests use URLSession's default 60 s timeout.

## Decisions

### D1. Reuse the chat card's server editor, not the web's browser planner

The phone becomes a third client of `checkServiceEditsAppResult` and `saveServiceEditsResult`.

- **Rejected: a phone port of the planner's rule checks.** It is a second judge in Swift that must agree with the planner's by hand. That is exactly what ADR-0062 refused for the card, and ADR-0063 refused for a lighter web dialog (the retired `SeatBoard`).
- **Rejected: a door that takes a full roster and calls `editRole` directly** (the web PATCH's body). `editRole` checks referential integrity, seat clashes and revisions, but not the solver rules. The web checks those in the browser before it sends. A phone PATCH would skip every rule, the waiver and the «¿Seguro?» the web shows.
- **Why this is the best option.** The check/save pair already judges a saved month on the server, signs what it judged (MAC + waivers), and re-judges on a fresh read before writing. It is idempotent on repeat and has been in production for the chat since 2026-10-23. The phone gets the same rules, the same overrides and the same notices for free, and any rule fix lands in all three clients at once.

### D2. Two doors

- `POST /api/app/v1/admin/team-edits/[roleId]/check`, body `{ month, edits, seat? }`.
- `POST /api/app/v1/admin/team-edits/[roleId]/save`, body `{ month, changes }`.

Both are plain POSTs: the check is read-only but carries a body. Guard order for both, each a statement before any read:

1. `requireAppSession(request, { needs: "manager" })`, then content-editor 403.
2. `roleId` must be `isCanonicalDocumentId`, else 404 before any read.
3. The fresh access read (D3).
4. The JSON read, then the door's narrowing (D4).

On the save:

- The save is exactly `export const POST = withVerificationRunContext(postHandler)`, with `maxDuration = 60`, because `editRole` queues mail and the push runs in `after()`.
- The check is a plain `export async function POST` with `maxDuration = 60`. A month check reads the fairness ledger and can take several seconds. It sends nothing.

### D3. The principal comes from the live access read

A new helper `freshAdminAccess(memberId)` in `app/appAuth/freshAdmin.ts` returns `{ ok: true, access }` or `{ ok: false, response }` with exactly `refuseUnlessFreshAdmin`'s refusals. `refuseUnlessFreshAdmin` becomes a wrapper over it, so its callers are unchanged.

The door builds:

`principal = { sub: session.sanityId, origin: session.origin, allMembers: access.role === "super-admin" }`

`access` is the FRESH read, so a demoted super-admin's members read narrows within one request, never from the token's 30 s-old level. `origin` is the verified token audience, which the editor does not read; it is passed so the type stays honest.

### D4. The door narrows the edit to one service

Before calling the editor, the door parses the body with the editor's own zod schemas (`CHECK_SERVICE_EDITS_APP_INPUT`, `SAVE_SERVICE_EDITS_INPUT`, exported today). It then refuses `400 { error: "invalid_request", details: { issues: [...] } }` when any of these hold:

- **check:**
  - any `edits[i].op` is `move` or `header`;
  - any edit names a service other than `roleId` (`place.service`, `clear.service`, both `exchange` seats);
  - `seat.service !== roleId`;
  - `edits.length > 40` (one service has at most ~15 seats; 40 is room for undoing and redoing).
- **save:**
  - `changes.length !== 1`;
  - `changes[0].service !== roleId`;
  - `changes[0].unit` is not exactly `[roleId]`.

The editor still checks everything it checks for the chat. The door only removes what the phone does not offer. A `force` flag is allowed (D6).

### D5. The answer is the editor's, translated once

`app/utils/appTeamEdit.ts` (pure, tested) turns a `CallToolResult` into the door's JSON.

- **With `structuredContent`:** `200 { ...structuredContent }`, with `lines` NEVER forwarded. The editor's text is written for a model: it names tools, calls, «la tarjeta» and «el chat» (`v3Copy.ts:730-788`). The card needs a pinned filter for it (`storedModel.ts:55-63, 270-293`). The phone gets structured fields only and words every screen itself (D10).
  - When `structuredContent.board` is an array, it is NARROWED to the one entry whose `service === roleId`; the month's other services carry names the phone does not need. If a `board` array is present and has no such entry, the answer is `404 { error: "not_found" }`: the service is not in that month.
  - An answer with no `board` passes through unchanged. Every save answer has none, and neither do the check's refusals from `openMonth`, an unresolvable token or a bad `seat`.
  - The phone reads `refused: true` for a refusal and `ok` for success; `code`/`detail`/`retry` say which.
  - `candidates`, `verdicts`, `changes`, `refusal`, `groups`, `needsCard`, `next`, `services` and `monthCheck` pass through as the editor answered.
- **Save success flags.** For a save answer, `appTeamEdit` adds `noticesUnconfirmed: true` when a text line EQUALS `V3_STORED_EDITOR_LINES.noticesUnknown`, imported from `v3Copy.ts`. The comparison is exact equality with the constant itself, so a wording change cannot silently break it. The editor's status stays `saved`, and only that line says the mail may not have gone (`serviceEditor.ts:1341-1349`).
- **Warnings.** `structuredContent.warnings` (D7) is narrowed to the entries whose `service === roleId`.
- **Without `structuredContent`:** the editor threw.
  - **check:** `503 { error: "unavailable" }`.
  - **save:** `200 { refused: true, code: "outcome_unknown" }`. The phone treats it as a lost answer (D8). A repeat is safe whether the throw was inside a write or before the domain.
- **Ids on the wire.** Member ids never appear: candidates, the board and verdicts carry tokens and names only. `changes[].target` carries tokens, which is the editor's own wire. `service` is the role id, which the app already holds.

### D6. Rule overrides need the admin's explicit tap

A solver rule reaches the phone in two ways, and both end in the same prompt.

- **A candidate with `rule`.** The candidate sheet shows that person dimmed, with the rule's sentence. Picking them asks the same «¿Asignar de todos modos?» before anything is sent; «Asignar» sends the `place` with `force: true`.
- **A refusal `code: "hard_rule"` on the LAST edit.** The replay answers this for an unforced `place` or `exchange` with a `prompt` (`revise.ts:163-164, 218-233`); an exchange inside one service, such as swapping Lead and BGV, can trip an exclusion or a pair rule.
  - The phone keeps that edit and asks «¿Asignar de todos modos?» with `refusal.sentence` and every `refusal.prompt.rules[].sentence`.
  - «Asignar» re-sends the list with that last edit's `force: true`; «Cancelar» drops it and checks again without it.
  - This is the card's own rule (`storedModel.ts:150-158`, `useStoredEditor.tsx:137-139`).

The check then answers waivers inside `changes[0].waivers`, and the save requires them, exactly as the card does.

Other states are not rules and cannot be forced:

- **`blocked`** is the seat clash (ADR-0078). It shows its reason and cannot be forced; the editor refuses it anyway.
- **`available: false`** («no disponible») is information, never a block, as on the web (`revise.ts:80-82`). The person can be picked, and the line says so.

The confirmation before saving shows `changes[0].lines` verbatim. These are the same lines the chat's permission prompt shows, and the save compares them on a fresh read. A forced edit's line already names the rule it breaks.

### D7. Two additions to `serviceEditor.ts`: the log label, and the check's warnings as data

`saveServiceEditsResult`'s `tool` parameter gains `"app_save_team_edit"`, and `checkServiceEditsAppResult` gains an optional `tool` parameter whose default is today's name, with `"app_check_team_edit"` added. This keeps the phone's calls apart in the timing logs. Only the label changes.

The board check's answer gains `warnings: [{ service, sentence }]`. These are exactly the lines it already adds to its text:

- `baselineLines(c.judged)` for each change: a rule that was already broken before this change;
- `songLeadLines(...)`: a worship night's song leader who is no longer in the Lead. This is ADR-0036's invariant, which the role writer does not check (`serviceEditor.ts:741-754, 875-876`).

They are the same strings, built once and used for both the text and the field. The addition is additive: the chat's text and the card's reading are unchanged, and the card ignores an unknown field. Neither changes a judgement, a MAC, a save or a write.

`serviceCommitCallers.test.ts` pins by MODULE import, so the module `app/mcp/tools/serviceEditor.ts` gets its own row. Its allowed importers are `app/mcp/toolList.ts` (the MCP registration), `createService.ts` and `serviceDeletes.ts` (which borrow only its timing helpers today), and the two new doors, and no other file under `app/**`. The card's `mcp-app/proposal-card/storedModel.ts` also imports it, outside that scan's scope. The phone never imports `editRole`.

### D8. The phone's protocol

`TeamEditState` (pure, XCTested) holds:

- `edits`: the list the admin built, in order;
- `answer`: the last check that landed, as decoded fields plus its RAW `changes` JSON bytes (D8 save);
- `checkNumber`: the board checks' counter, as A-W3's read tickets;
- `seatNumber`: a SEPARATE counter for candidate checks, as the card's `seatRequest`;
- `pending`: an unsettled save body (raw bytes) or none.

**Board checks** (`edits` only, no `seat`). Each landed answer records the `edits` list it was checked for (`answer.edits`):

- **Opening** sends a check with `edits: []`. It answers the board, `changes: []` and the month check for the stored state.
- **Every change** (place, clear, exchange, undo) sends a NEW check with the whole list. Only the newest-numbered answer lands; older ones are dropped. While a check is on its way, «Guardar» is disabled.
- **A refused check with no board** (`openMonth`'s `sources`/`engine_not_v3`/`no_secret`/`forbidden`; an unresolvable token, which carries a `refusal` with an index but no board; a 503, a transport failure) puts `edits` back to `answer.edits`: the edit that could not be checked is dropped, as the card drops it (`useStoredEditor.tsx:129-132`). The last landed answer stays on screen. The phone shows D10's copy for the code (or «No se pudo revisar. Revisa tu conexión.») with «Intentar de nuevo», which re-opens with the same `answer.edits`.
  - On the OPENING check there is no answer yet, so the screen shows only that line and the retry.
  - A door 400 on a check is a phone bug, since the phone caps `edits` at 40 like the door: it shows «No se pudo revisar» and drops the edit.
  - A 404 means the service is gone from that month: «Este servicio ya no existe en ese mes.», with no retry.
- **A `refusal` with `index = i`:**
  - `code: "hard_rule"` and `i` is the last edit → D6's prompt;
  - otherwise the phone removes edit `i`, shows D10's copy for the code, and checks again without it.

  The board on screen is always a landed answer's board, never a local guess.
- **A `refusal` with no `index`** (the judge refused the result after a clean replay, `serviceEditor.ts:842-851`) lands that answer's board. It shows D10's copy for the code, disables «Guardar», and keeps «Deshacer» (drop the last edit and check again) available.
- **`needsCard`** disables «Guardar» with «Hay una regla sin confirmar; vuelve a asignar a esa persona para confirmarla.» The phone always forces through D6, so this should not occur. It is a guard, not a flow.

**Candidate checks** (`seat` set): «Añadir» in a row sends the check with `seat: { service, row }` and the current `edits`, numbered on `seatNumber`. A candidate answer never lands on the board or `answer`, because it carries no month check. The sheet shows only its `candidates`, in the editor's order, with load, «ya asignado», «no disponible» and «no dijo». A refused or failed candidate check closes the sheet with its line. Closing the sheet or picking someone bumps `seatNumber`, so a late answer is dropped.

**Save:**

- **«Guardar»** is enabled only when the last landed answer has `changes.length === 1`, no `refusal`, no `needsCard`, `answer.edits == edits` (the answer is for the list on screen), no check in flight and no unsettled save. It shows `changes[0].lines` and asks «¿Guardar?».
- **The body** is `{ "month": …, "changes": <the raw changes bytes of that answer> }`. It is built from the stored raw JSON, never re-encoded from Swift structs, so the MAC'd target, the lines and the waivers reach the server as the check answered them.
- The request has a 75 s timeout, above the door's 60 s. The body becomes `pending` until the save settles; leaving the screen keeps it, as A-W3's `Confirmation`. While a save is pending, the screen allows no new edit and no other save.

The save's answers, totally:

| Answer | Settles as | Screen |
| --- | --- | --- |
| No `refused`, every `services[].status` `saved` or `already` | done | Toast «Equipo guardado», or «Equipo guardado. No pudimos confirmar los avisos por correo.» when `noticesUnconfirmed`. Then dismiss, and reload this service's page and the lists (D9). |
| `refused: true`, `code: "stale_revision"` (`detail: "changed"`) | not written | «Alguien cambió este servicio mientras lo editabas.» «Volver a cargar» clears `pending` and `edits` and re-opens. |
| `refused: true` with `retry: true` (`integrity_conflict`/`sources`) | not written by this attempt, retryable | «No se pudo leer el mes. No se guardó nada en este intento.» «Intentar de nuevo» re-sends the SAME body. |
| `refused: true`, any other code (`invalid_request` `not_the_checked`/`needs_card`/`not_editable`/`target`/`service`/`unit_incomplete`/`group_too_big`; `integrity_conflict` `engine_not_v3`/`no_secret`; `forbidden`) | not written by this attempt | D10's copy for the code. «Revisar de nuevo» clears `pending` and re-sends the board check with the same `edits`, so the admin sees the current judgement and saves again from a fresh answer. |
| `next: "check_again"`, or any `notSavedRecheck` / `notSavedGroup` | partly or not written | «No se guardó el cambio.» «Revisar de nuevo» clears `pending` and re-opens from the stored state (`edits: []`), never replaying the list, as the card does. |
| A door 400 (D4/zod) or 404 | not written (the door refuses before the editor) | 400: «No se pudo guardar.»; 404: «Este servicio ya no existe en ese mes.» Both clear `pending`; «Revisar de nuevo» re-opens. |
| `refused: true`, `code: "outcome_unknown"`; or `unknown`/`pending`/`notSavedRepeat`; or `next: "repeat_same_call"`; or a transport failure, timeout or 5xx | unknown | «No sabemos si se guardó.» «Guardar de nuevo» re-sends the SAME `pending` body. The editor answers `already` for what landed (no second write, no second notice), `stale_revision` if someone changed it since, or saves what had not landed. |
| 401 / 403 | not written | Sign-in / «Editar equipo es para los admins.» `pending` is cleared. |

The copy says «en este intento», never «no se guardó»: after a lost answer, a pre-sort refusal (`not_editable`, `sources`, `engine_not_v3`) cannot tell whether the EARLIER attempt landed, and the re-check that follows shows the stored truth.

Why «not written by this attempt» is safe for every `refused: true` save answer: every save refusal returns before the first `editRole` (`serviceEditor.ts:1193-1247`). A refusal after the sorting step implies the change was `toSave`: `_rev === baseRev`, and the stored state is not the target. So no earlier attempt of the same body landed either.

### D9. Entry points

«Editar equipo» is a row, for an admin only (`me.role` is admin or super-admin, as the Admin tab), and only for a service dated today or later in CDMX (Non-scope, Reach):

- on `ServiceDetailView`, under the team, beside A-W3's `UnpublishRow`;
- on `DraftServiceDetail`, under the team.

It pushes `TeamEditView(roleId:, date:)`, with `month = date.prefix(7)`. After a save the page reloads through `model.publicationChanged()`'s sibling `model.teamChanged()`, which reloads the services list and, when the drafts list is shown, the drafts.

*Implementation note (2026-12-02):* the row opens a sheet (`TeamEditEntry` → `TeamEditSheet`), as «Mensajes del servicio» does, and the row owns `TeamEditState`, so closing the sheet over an unsettled save keeps its body. The reload is `model.teamSaved(noticesUnconfirmed:)` (the toast, then `publicationChanged()`), and a draft's page reads its publication again. The override prompt and the save confirmation are system alerts, which the snapshot renderer cannot draw; the snapshots cover the board and the candidate sheet.

### D10. The phone words every screen itself

The phone never shows the editor's text lines. Its strings come from three sources:

- **The editor's human sentences, used only where they are the planner's reason about a person or a rule.** They contain no tool or chat wording (`revise.ts:161-164, 208-211`):
  - `refusal.sentence` for `hard_rule`, `same_category_double` and `member_not_eligible`;
  - `refusal.prompt.rules[].sentence`;
  - a candidate's `blocked`/`rule`;
  - `changes[0].lines` (the confirmation, `changeLines`);
  - `warnings[].sentence`;
  - `monthCheck.rules`.
- **The phone's own table, keyed by `code`/`detail`/`status`** in `TeamEditCopy.swift`, for every other refusal code of the replay (`ReplayCode`), the judge (`JudgeCode`), the save's details listed in D8's table, and `openMonth`'s codes. An unknown code shows «No se pudo hacer este cambio.»
- **`monthCheck.notes`, only when `checked` is false**, replaced by the phone's «Sin revisar las reglas del mes». The notes' own text is not shown.

Guards:

- A vitest renders `appTeamEdit`'s output for a fixture of every answer kind the editor produces and asserts no string contains `check_service_edits`, `save_service_edits`, `get_integrity_queue`, «llamada», «conector», «tarjeta» or «chat».
- A second vitest walks `changeLines`, `baselineLines`, `songLeadGone` and the three replay reasons' copy and asserts the same list, so a wording change that adds a tool name to a string the phone DOES show fails here.
- An XCTest asserts every `ReplayCode`/`JudgeCode` literal in the contract fixture has an entry in `TeamEditCopy`.

## What is NOT protected, said plainly

- A save can take up to ~45 s on a slow month read. The phone shows «Guardando…» and its timeout is 75 s.
- The month check's lines are month-wide strings. The phone shows `monthCheck.rules` (a rule the month breaks) and the service's `warnings` (baseline rules and song leaders), not the per-service or fairness lines, which the web shows in its full month view. When `checked` is false, the phone says «Sin revisar las reglas del mes».
- An exchange's prompt names the rules of the first placement that was refused (`revise.ts:226-229`), while `force` waives both. The confirmation's forced lines name every rule, so the tap before saving is informed, as on the card.
- **Rollback** is a revert of the PR: the doors and the screen are additive, and the editor's two additions are additive fields and labels. The app's kill switch (`appPreflight`) 503s every door meanwhile.
- **The first live write** will be Frank's, on a TestFlight build that talks to PRODUCTION (`owt-backstage.vercel.app`). That is the only backend a TestFlight build uses.
- **Bundle weight.** The two doors import `serviceEditor.ts`, which pulls the MCP card's HTML and `@modelcontextprotocol/server` into those two functions. They work as the MCP route does; splitting the editor core out is a refactor for another day.

## Tests

- **`app/utils/__tests__/appTeamEdit.test.ts`:**
  - the board narrowing, and 404 when the service is absent;
  - every D4 refusal;
  - the throw translation for check and save;
  - no `_id`/member id anywhere in a translated fixture.
- **`app/appAuth/__tests__/teamEditDoors.test.ts`:**
  - 401/403/content-editor before any read, and a malformed id 404 before any read;
  - the fresh access read's three refusals;
  - `allMembers` from the fresh role (a token super-admin whose fresh role is admin reads worship only);
  - the editor called with `"app_save_team_edit"`.
- **The save door's wrap is pinned explicitly.** A new assertion in `teamEditDoors.test.ts` reads the save route's source and requires exactly `export const POST = withVerificationRunContext(postHandler)`, because `appAuthStatic.test.ts` also accepts an unwrapped handler and the SR import scan is not transitive.
- **The importers of `saveServiceEditsResult` are pinned** in `serviceCommitCallers.test.ts`: the MCP tool registration and the app's save door, and no other module. Without this, the indirection would let a third caller reach `editRole` unseen, which is what that test exists to stop.
- **`freshAdmin` tests:** the wrapper still answers as before.
- **The wording guards** of D10 (two vitests and an XCTest).
- **The `warnings` field** in `serviceEditor` tests: present on a board check, equal to the text's baseline and song-leader lines, and absent from the copy and save answers.
- **XCTests for `TeamEditState`:**
  - only the newest board check lands, and a candidate answer never lands on the board;
  - a refusal with an index drops its edit, a `hard_rule` on the last edit asks (place and exchange), «Asignar» forces exactly that edit, and «Cancelar» drops it;
  - an index-less refusal keeps Deshacer, and a board-less refused check keeps the last answer;
  - «Guardar» gating, including `needsCard` and `answer.edits != edits`;
  - a failed board check reverts `edits` to the landed answer's list;
  - the 40-edit cap;
  - the save body carries the answer's raw `changes` bytes unchanged;
  - EVERY row of D8's table maps to its screen, including each named `refused` code;
  - an unknown save re-sends the same body, and a «not written» one clears `pending`.
- **Snapshots:** the team editor, the candidate sheet, the override prompt and the save confirmation.
- **Contract fixture** `native/contract/team-edit-bodies.json`: a check answer and a save answer, decoded by both the vitest and the XCTest.

## Docs in the same delivery

`docs/agents/project-rules.md` (the long form of every CLAUDE.md line touched), API_REFERENCE (two rows), MOBILE (a row), UTILITIES (`appTeamEdit`, `freshAdminAccess`), an ADR-0091 addendum (A-W4: the phone is the editor's third client), CLAUDE.md/AGENTS.md (the admin write paths line names the two new doors; the MCP editor line says waiver tokens are minted by `check_service_edits_app` AND the app's check door), and SECRETS.md (`MCP_OAUTH_SECRET` gains a consumer: the app's team edits fail closed without it).

## Post-approval amendments (2026-12-03, NOT reviewed)

Rounds 3 and 4 approved the bytes above (SHA-256 `0b5dbf0b…6b54`). These follow-ups from their non-blocking notes and from the code review came after that approval and sit outside it:

- **A1 (D5 text).** `refusal` and `monthCheck` do NOT pass through as the editor answered: a refusal keeps its `sentence` only for `hard_rule`, `same_category_double` and `member_not_eligible`; its `prompt` reaches the phone as `{rules: [{sentence}]}` only (no rule ids, kinds or seat); `monthCheck` is `{checked, rules}`. This is what D10 requires and what `appTeamEdit.ts` does.
- **A2 (unknown outcome's way out).** Besides «Guardar de nuevo», an unknown save offers «Descartar y volver a cargar»: the body is dropped and the screen re-opens from the stored state (`edits: []`). Safe for the same reason as D8's re-open: a later save is checked against the stored revision, so a body that had landed meets «ya estaba» or `stale_revision`, never a second write. Without it, a deterministic pre-domain throw left no exit short of leaving the page.
- **A3 (where «no header edits» lives).** The check door refuses a header edit and the phone never builds one; the save door takes any single-service change a check signed (`unit: [roleId]`). An admin who could sign a header change in the chat could save it there, so this is no escalation.
- **A4 (D8 table).** The «any other code» row also covers the save's re-judge refusals, whose `detail` is a `JudgeCode` (`serviceEditor.ts` re-judge step); they take the generic line and «Revisar de nuevo».
- **A5 (`needsCard`).** It is a real state on the card; on the phone «Guardar» stays off and «Deshacer» works. The copy's advice may not apply to an added finding no gate prompt names; it is a guard line, not a flow.
- **A6 (Tests).** The contract fixture also pins the request bodies against the editor's strict zod schemas. The override prompt and the save confirmation are system alerts the snapshot renderer cannot draw (D9 note). The importer pin is by module, with the five importers D7 lists. Line references into `serviceEditor.ts` have drifted by 5–15 lines since the draft.
- **A7 (2026-12-03, after Frank's TestFlight check «no se siente tan fluido»).** Production logs put one check at 0.6–1.1 s on the server, plus the phone's round trip, and the screen showed nothing until it landed. While a board check is on its way, the board now draws a PREVIEW: the clean board (a landed answer with no refusal) of the same list (an undo, a re-check), or the clean board of the list less its last edit with that edit drawn over it, with the touched rows marked «Revisando…». A place previews only when the person's name is already known (a board or a candidate list named them); an edit that does not fit the drawn board previews nothing. The preview only shows: what would be saved, the warnings and «Guardar» stay the landed answer's (D8), taps are still ignored until the check lands (one check at a time), and a refusal puts the landed board back with its line. A refused edit's line stays through the automatic check of the rest, so the admin reads why the person they saw appear went again. A row's candidates are kept for the list AND the landed board they were asked over, and shown at once when the same row is opened again in the same sitting with no check on its way (a pick is judged by its own check either way); opening the sheet again, a refused save and a re-open from the stored state forget them, and a re-open forgets the clean boards too. Touch is ignored during a check without greying the rows (a check with nothing to preview still dims them), and the edit actions refuse too, so an assistive activation cannot start a second check. Skeletons replace the spinners; a light tap marks an edit the admin started, a warning haptic anything the server sent back. iOS only; no wire or server change.
- **Not adopted, follow-up:** a vitest that feeds a REAL `checkServiceEditsAppResult` answer through `appTeamEditAnswer` and checks the fields Swift requires (today the fixture is hand-written; a drift would fail closed as «No se pudo revisar»).
