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
- **Reach** is what the server marks `editable`: an approved, coherent, not-past column of the stored month (`storedMonthBoard`). A service the board does not mark editable opens read-only, with the reason.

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

`app/utils/appTeamEdit.ts` (pure, tested) turns a `CallToolResult` into the door's JSON:

- **With `structuredContent`:** `200 { ...structuredContent, lines }`, where `lines` is the text content split on `\n`, and `board` is NARROWED to the one entry whose `service === roleId`. The month's other services carry names the phone does not need. If no entry matches, the answer is `404 { error: "not_found" }`: the service is not in that month.
  - The phone reads `refused: true` for a refusal and `ok` for success; `code`/`detail` say which.
  - `candidates`, `verdicts`, `changes`, `refusal`, `groups` and `monthCheck` pass through as the editor answered.
- **Without `structuredContent`:** the editor threw.
  - **check:** `503 { error: "unavailable" }`.
  - **save:** `200 { refused: true, code: "outcome_unknown", lines }`. The domain-phase text says to repeat the same call. The phone treats it exactly as a lost answer (D8). A throw before the domain carries the `pre` text («No se escribió nada»); the phone shows the line, and its repeat is equally safe.
- **Ids on the wire.** Member ids never appear: candidates, the board and verdicts carry tokens and names only. `changes[].target` carries tokens, which is the editor's own wire. `service` is the role id, which the app already holds.

### D6. Rule overrides need the admin's explicit tap

When a candidate carries `rule` (a solver rule would block that person there):

1. The phone shows the person dimmed with the rule's sentence.
2. A tap asks «¿Asignar de todos modos?» with the sentence.
3. «Asignar» sends that edit with `force: true`.

The check then answers waivers inside `changes[0].waivers`, and the save requires them, exactly as the card. `blocked` (not a worship member of that Tipo, a seat clash, unavailable and so on) is shown with its reason and cannot be forced. The editor refuses it anyway.

The confirmation before saving shows `changes[0].lines` verbatim. These are the same lines the chat's permission prompt shows, and the save compares them on a fresh read. A forced edit's line already names the rule it breaks.

### D7. One addition to `serviceEditor.ts`: the log label

`saveServiceEditsResult`'s `tool` parameter gains `"app_save_team_edit"`, and `checkServiceEditsAppResult` gains an optional `tool` parameter whose default is today's name, with `"app_check_team_edit"` added. This keeps the phone's calls apart in the timing logs. Only the label changes; `serviceCommitCallers.test.ts` and the protected-writer registry are unchanged, because the phone never imports `editRole`.

### D8. The phone's protocol

`TeamEditState` (pure, XCTested) holds:

- `edits`: the list the admin built, in order;
- `answer`: the last check that landed;
- `checkNumber`: as A-W3's read tickets.

The rules:

- **Opening** sends a check with `edits: []`. It answers the board, `changes: []` and the month check for the stored state.
- **Every change** (place, clear, exchange, undo) appends to or removes from `edits` and sends a NEW check with the whole list. Only the newest-numbered answer lands; older ones are dropped. While a check is on its way, «Guardar» is disabled.
- **A refusal** (`refusal.index = i`) removes edit `i` from `edits`. The refusal's sentence is shown and the phone checks again without it. The board on screen is always the last landed answer's board, never a local guess.
- **«Guardar»** is enabled only when the last landed answer has `changes.length === 1`, no `refusal`, no `needsCard`, and no check in flight. It shows `changes[0].lines` and asks for confirmation. «Guardar» then sends `{ month, changes: answer.changes }` byte for byte, never rebuilt from `edits`.
- **The save request** has a 75 s timeout, above the door's 60 s. A sent save locks the screen until it is settled:
  - every service status `saved` or `already` → done: toast «Equipo guardado», dismiss, and reload the services list and this service's page;
  - `stale_revision` / `changed` → «Alguien cambió este servicio mientras lo editabas». «Volver a cargar» drops `edits` and re-opens;
  - `next: "check_again"` or `notSavedRecheck` → its line and «Revisar de nuevo», which re-sends the check with the same `edits`;
  - `outcome_unknown`, `unknown`, `pending`, `notSavedRepeat`, `next: "repeat_same_call"`, or a transport failure / timeout → «No sabemos si se guardó». «Revisar» re-sends the SAME save body. The editor answers `already` for what landed (no second write, no second notice), `stale_revision` if someone else changed it since, or saves what had not landed. The phone never sends a different body while a save is unsettled, and leaving the screen keeps the body for the next «Revisar» (as A-W3's `Confirmation`).
  - 401 → sign-in; 403 → «Editar equipo es para los admins.»
- **Candidates.** A tap on «Añadir» in a row sends the check with `seat: { service, row }` and the current `edits`. The sheet lists `candidates` in the editor's order, showing load, «ya asignado», «no disponible» and «no dijo» from the flags. A check with `seat` skips the month check, so the sheet opens faster.
- **Read-only.** When `board[0].editable` is false, the screen shows the team with «Este servicio ya no se puede editar aquí» and no controls.

### D9. Entry points

«Editar equipo» is a row, for an admin only (`me.role` is admin or super-admin, as the Admin tab):

- on `ServiceDetailView`, under the team, beside A-W3's `UnpublishRow`;
- on `DraftServiceDetail`, under the team.

It pushes `TeamEditView(roleId:, date:)`, with `month = date.prefix(7)`. After a save the page reloads through `model.publicationChanged()`'s sibling `model.teamChanged()`, which reloads the services list and, when the drafts list is shown, the drafts.

## What is NOT protected, said plainly

- A save can take up to ~45 s on a slow month read. The phone shows «Guardando…» and its timeout is 75 s.
- The month check's lines are month-wide strings. The phone shows `monthCheck.notes` and `monthCheck.rules` (a rule the month breaks), not the per-service or fairness lines, which the web shows in its full month view. When `checked` is false, the phone says «Sin revisar las reglas del mes».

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
  - the editor called with `"app_save_team_edit"`;
  - the save door is wrapped (`appAuthStatic.test.ts` already scans).
- **`freshAdmin` tests:** the wrapper still answers as before.
- **XCTests for `TeamEditState`:**
  - only the newest check lands;
  - a refusal drops its edit;
  - «Guardar» gating;
  - the save body is the answer's `changes` byte for byte;
  - every save status maps to its screen;
  - an unsettled save re-sends the same body.
- **Snapshots:** the team editor, the candidate sheet, the override prompt and the save confirmation.
- **Contract fixture** `native/contract/team-edit-bodies.json`: a check answer and a save answer, decoded by both the vitest and the XCTest.

## Docs in the same delivery

API_REFERENCE (two rows), MOBILE (a row), UTILITIES (`appTeamEdit`, `freshAdminAccess`), an ADR-0091 addendum (A-W4: the phone is the editor's third client), CLAUDE.md/AGENTS.md (the admin write paths line names the two new doors), and SECRETS.md (`MCP_OAUTH_SECRET` gains a consumer: the app's team edits fail closed without it).
