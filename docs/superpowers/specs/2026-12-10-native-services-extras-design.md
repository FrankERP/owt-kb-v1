# Native «Servicios» leftovers: copy the band to another day, and «Datos de servicios» (N-SV1)

Status: DRAFT. Author: the native-app thread, 2026-12-10.
Plan: native app plan (ADR-0091). Follows N-S1 (Canciones). Parity rule (Frank 2026-12-05): each
native slice has the web's full functionality and an equal-or-better design.

## Requirement

Frank, 2026-12-10 01:15Z: «Pero faltan cosas en el perfil, no? Y en admin también? Aún faltan muchas
cosas que hay en la web». The order he accepted at 01:18Z («Ese orden está bien»): 1 Perfil (done,
N-PF1), 2 Canciones (done, N-S1), **3 the rest of Servicios** (Copiar instrumentos, «Datos
incompletos», Participaciones, Equidad), 4 Actividad, 5 Personas; then Jóvenes, Kids, Android.

What the web gives and the iPhone does not, re-checked on `f2c57f5e`:

| Web (where) | What it does | iPhone today |
|---|---|---|
| `/admin` › Servicios, a card's «Copiar instrumentos a otro día» (`ServiceReadinessCard`, `ServicesPanel.copyInstrumentsTo`) | pick a source service, then «Pegar aquí» on another day; a `confirm()` «¿Copiar N instrumento(s) de X a Y? Reemplazará los instrumentos del destino.»; `POST /api/admin/roles/copy-instruments` | — |
| `/admin` › «Integridad de datos» (`IntegrityQueuePanel`, `useIntegrityQueue`, `serviceIntegrityQueue.ts`) | three reads (`/api/admin/service-integrity/{roles,setlists,proposals}`); a clean inventory is one quiet line; otherwise each problem with its kind, reasons, exact ids and the guarded cleanup action; a failed domain says the list may be incomplete and offers a retry | — |
| Participaciones (`ParticipationSidebar`) | load per person (Voces / Instrumentos, «Incluir especiales») | **already there**: «Editar mes» › people load (A-M3, `MonthEditViews`, Voces / Banda y cabina, sort, «Incluir especiales») |
| Equidad (`FairnessPreviewPanel`, v3 «Equidad») | the month's ledger balances | **already there**: «Editar mes» › «Equidad · saldo acumulado» (A-M3 D5/D11) and «Generar mes» › «Equidad» (A-M1) |

So this slice builds the first two rows. The last two are on the phone already; the reply to Frank
says where.

## Risk tier

**Critical.** The slice adds the phone as a client of a production writer (`copyInstrumentsCommit.ts`,
a registered protected writer that overwrites a service's whole instrument lineup and notifies the
people it adds or drops), from a 90-day bearer-token client. Two sequential fresh approvals on unchanged
bytes, review log beside this file. The integrity half is read-only and would be standard on its own.

## Non-scope

- Any cleanup action from the phone: the web's queue never writes either (its actions are descriptors
  naming the operator command `scripts/service-readiness-cleanup.mjs`).
- Copying anything but instruments (the web copies instruments only).
- The web board's card-level readiness badges («Datos incompletos» on one card): the phone shows every
  integrity entry in one list, each naming its service when it has one (D10).
- Android.

## Evidence (repository premises, verified 2026-12-10 on `f2c57f5e`)

- E1. `app/utils/copyInstrumentsCommit.ts` `copyInstruments(raw, { actorId, notices? })`: parses
  exactly `{ source: { id, rev }, target: { id, rev } }` (`parseCopyInstrumentsRequest`); loads BOTH
  current roles server-side (`loadRoleForWrite(id, rev)`), never accepting a client instrument payload;
  refuses a type outside `sunday_role | saturday_role | special_role`, a malformed seat array, a dangling
  member reference on the source (`integrity_conflict`, `details.danglingRefs` = member ids), a seat
  clash the copy ADDS on the target (`invalid_request`, `seatClashErrorDetails` = `{ issues:
  ["seat_clash"], seatClashes: [{ memberId, name, seats, sentence }] }`), a coordination failure; then
  ONE transaction patches only the target's `instruments`, asserting both role revisions and
  heart-beating both coordination tokens; a revision conflict → 409 `stale_revision` (or
  `bootstrap_completed_reload`). After the commit: `revalidateRoleMutation()`, the immediate push for
  people ADDED to the target (`notifyRoleAssignments`), and the target's debounced role notices
  (`queueRoleNotices`, deferred through `after()`; `notices: "inline"` only for the MCP). Success:
  `{ ok: true, sourceId, targetId, copied: <seat rows> }`, status 200. A non-conflict commit failure
  THROWS. Refusal bodies are `serviceError(code, { details })` with the HTTP status of the code.
- E2. `app/api/admin/roles/copy-instruments/route.ts`: `export const POST =
  withVerificationRunContext(postHandler)`; `requireActiveManager()` and a content-editor refusal (403);
  JSON parse; `copyInstruments(body, { actorId: session.user.sanityId })`; body and status as-is. The
  MCP `copy_instruments` (`app/mcp/tools/serviceEditor.ts:1555`) is the other caller, with
  `notices: "inline"`. Callers are pinned by `serviceCommitCallers.test.ts`.
- E3. The web's copy flow (`ServicesPanel.tsx` 562–610): refuses a second click while one is in flight
  (the old double-click gave a false «Alguien más cambió este servicio» after the admin's own copy);
  confirm text counts seats with a person; on a 409 it reloads its sources; on success it leaves copy
  mode and reloads.
- E4. `app/api/admin/service-integrity/{roles,setlists,proposals}/route.ts`: GET, `requireActiveManager`
  and a content-editor refusal (403); each reads canonical documents through `operationalClient` and raw
  drafts through `rawIntegrityClient`, and answers the domain summary (`buildRoleTargets`,
  `buildSetlistTargets`/…, `buildProposalGroups`/…) or `500 { error: "Integrity read failed" }`.
- E5. `app/components/admin/serviceIntegrityQueue.ts` (no `"use client"`, pure): `buildIntegrityQueue({
  sources, cards, roles, setlists, proposals })` → `{ entries (global), byCard, cardIssues, incomplete,
  unproven, count, associatedCount }`; entry = `{ key, domain, kind, ids, reasons, relatedIds,
  targetKey, blocking, action, cardId }`; `INTEGRITY_KIND_LABEL`, `describeIntegrityReason`,
  `INTEGRITY_ACTION_COPY`, `integrityQueueSummary`, `cardsFromRoleTargets(roles)`. A source that is
  not `ready`, or `ready` with a null summary, makes the queue `incomplete` and lists it in `unproven`;
  it never reads as clean.
- E6. `app/appAuth/requireAppSession.ts` + `levels.ts`: every `/api/app/v1/*` handler's first statement
  is `requireAppSession(request, { needs })` with a literal level, or the handler is exactly
  `export const METHOD = withVerificationRunContext(<local async function>)` whose first statement is
  that guard (`appAuthStatic.test.ts`). `freshAdminAccess(memberId)` (`app/appAuth/freshAdmin.ts`):
  one fresh access read; inactive → 401 `account_disabled`, not admin/super-admin (content-editor
  included) → 403, failed read → 503.
- E7. `app/utils/appServices.ts`: `appServicesWindow(today)` = today (CDMX) through +95 days; the
  member read hides drafts and fails closed on a duplicate weekend target (`indexUniqueByKey`). The
  admin's draft list is `GET /api/app/v1/admin/draft-services` (A-W2 A11).
- E8. iPhone: `ServiceAdminActions` (ServiceViews.swift) draws an admin's rows on a published service's
  page (Editar equipo and Editar setlist only for today or later via `TeamEditState.offered`, Mensajes,
  Despublicar); `DraftServicePage` (PublicationViews.swift) draws a draft's. The Admin tab's entries
  (`AdminViews.swift` 48–55): Generar mes, Editar mes, Reglas, Disponibilidad del equipo, Servicios sin
  publicar. No phone read carries a role `_rev` today.

## Decisions

### Copy the band to another day

- **D1. Where.** A row «Copiar la banda a otro día» on a service's page for admins, beside «Editar
  equipo», on the same days (`TeamEditState.offered`: today or later), on both a published service's
  page and a draft's. It opens a sheet. Named «la banda», not «instrumentos», because that is what the
  team calls the people on instruments; the sheet's first line says «Copia quién toca cada instrumento».

- **D2. One read door.** `GET /api/app/v1/admin/band-copy/[roleId]`. First statement
  `requireAppSession(request, { needs: "manager" })`, then `freshAdminAccess` (content-editors are
  refused, as on the web). It answers, from ONE GROQ read in the published perspective
  (`operationalClient`), every role of the three copyable types whose day is within
  `appServicesWindow(today)` — published AND drafts, because an admin copies onto a draft too:

  ```
  { source: Side, targets: Side[] }       // targets: every other role in the window, by date then time
  Side = { id, rev, kind: "sunday"|"saturday"|"special", date, time|null, title, published,
           band: [{ instrument, name|null }],   // seat order as stored; name null = empty seat or a
                                                 // reference to nobody (see D5)
           people: number,                       // seats with a resolvable person
           lineup: string }                      // D6
  ```

  - `404 { error: "not_found" }` when `[roleId]` is not one of those roles in the window (a past
    service, a deleted one, a non-role id). `503 { error: "unavailable" }` when the read fails.
  - A weekend day that holds TWO roles of the same type is answered as neither source nor target
    (each such role is left out; a `[roleId]` among them → `409 { error: "ambiguous" }`), the same
    fail-closed rule as the member read (E7). The writer would refuse such a target anyway
    (`ambiguous_target`); leaving it out keeps the list honest.
  - No member id crosses: `band` carries names only.

- **D3. One write door.** `POST /api/app/v1/admin/band-copy`, exactly
  `export const POST = withVerificationRunContext(postHandler)` whose first statement is
  `requireAppSession(request, { needs: "manager" })` (it notifies). Then `freshAdminAccess`, then the
  JSON body, which must be exactly `{ source: { id, rev }, target: { id, rev } }` — the door passes it
  to `copyInstruments(body, { actorId: auth.session.sanityId })` UNCHANGED (deferred notices, as the web
  route). The door adds no write, no read before the writer, and no retry.

- **D4. The door's answers** (the writer's outcome translated; the writer's own body never reaches the
  phone, because it can carry member ids):

  | Writer outcome | Door answer |
  |---|---|
  | 200 ok | `200 { status: "copied", copied }` |
  | 409 `stale_revision`, `bootstrap_completed_reload` | `409 { error: "changed" }` |
  | `invalid_request` with `issues: ["seat_clash"]` | `409 { error: "clash", sentences: [seatClashes[].sentence] }` |
  | `integrity_conflict` with `danglingRefs` | `409 { error: "dangling", count }` |
  | any other `invalid_request` (bad body, wrong type) | `400 { error: "invalid" }` |
  | `not_found` | `404 { error: "not_found" }` |
  | any other conflict code | `409 { error: "blocked" }` |
  | the writer throws | `500 { error: "failed" }` — the outcome is UNKNOWN to the phone (D7) |

  A JSON parse failure → `400 { error: "invalid" }` before the writer.

- **D5. What the sheet shows.** Head: the source's day and its band as rows (instrument · name, or
  «Sin asignar» for an empty seat). Then the target list (D2's `targets`), grouped by week, each row:
  date leaf, title, «Borrador» when unpublished, and its CURRENT band in one line («Bajo: Luis ·
  Batería: Anel…», or «Sin banda»). A row whose `lineup` equals the source's says «Ya tiene esta banda»
  and cannot be chosen. If the source has no seats at all, the sheet says «Este servicio no tiene
  instrumentos para copiar.» and lists nothing (the web would let that empty the target; the phone does
  not offer a copy that only erases). A source seat whose reference resolves to nobody shows «Persona
  que ya no existe»; the copy will be refused (`dangling`), and the sheet says so up front: «Arregla
  primero la banda de este servicio: tiene a alguien que ya no existe.» with no target choosable.

- **D6. `lineup`.** The server computes, per side, a digest of the stored `instruments` as
  `JSON.stringify(seats.map(s => [s.instrument ?? "", s.person?._ref ?? ""]))` → SHA-256 → first 16 hex.
  Same seats in the same order ⇔ same digest. It lets the phone tell «already copied» (D7) and «already
  the same» (D5) without member ids on the wire. Equality, not identity: `_key`s are not part of it.

- **D7. Confirm, send, and an unknown outcome.**
  - Tapping a target opens a confirmation sheet: «Copiar la banda del {sáb 12 dic} al {dom 13 dic}»,
    «Se reemplaza la banda de ese día: {its current line}.», «Se avisa a quienes entran o salen.» (only
    when the target is published: an unpublished target notifies nobody until it is published, as on
    the web), and the button «Copiar».
  - While the POST is in flight the sheet is locked: no second tap, no other target, no close (E3's
    lesson).
  - `200` → toast «Banda copiada», the sheet closes, the page and the Servicios list read again.
  - `409 changed` → «Alguien cambió uno de los dos servicios. Ya traje la versión nueva.» and the sheet
    reads D2 again (new revs); nothing is re-sent.
  - `409 clash` → the sentences, and «Arréglalo en «Editar equipo» de ese día y vuelve a intentar.»
  - `409 dangling` → D5's message. `409 blocked`, `400`, `404` → «No se pudo copiar a ese día.» and a
    re-read.
  - A network failure, a timeout, a `5xx`, or an undecodable answer → the outcome is unknown. The sheet
    reads D2 again ONCE: if the target's `lineup` now equals the source's, it reports «Banda copiada»
    (the write landed); otherwise «No se pudo confirmar. Revisa e inténtalo de nuevo.» with the fresh
    revs, and a new tap is a NEW request. It never re-sends the old revs: the writer would answer
    `stale_revision` to a copy that already landed (E3), and a re-sent copy over a target someone
    changed in between would be wrong. If that re-read fails too, the sheet says «Sin conexión.
    Revisa en un momento.» and keeps the target unchoosable until a successful read.

### «Datos de servicios»

- **D8. One read door.** `GET /api/app/v1/admin/service-integrity`. First statement
  `requireAppSession(request, { needs: "manager" })`, then `freshAdminAccess`. The three web routes'
  bodies (after their authorization) move VERBATIM into `app/utils/serviceIntegrityReads.ts`:
  `readRoleIntegrity()`, `readSetlistIntegrity()`, `readProposalIntegrity()`, each returning
  `{ ok: true, summary } | { ok: false }` and logging as today. The three web routes keep only their
  authorization and the JSON shape they answer now (`summary` 200, or the same 500 body), so the web
  queue does not change. The door runs the three in parallel and builds
  `buildIntegrityQueue({ sources: { <domain>: ok ? "ready" : "failed" }, cards:
  cardsFromRoleTargets(roles), roles, setlists, proposals })` on the SERVER (E5's module, imported
  there; it is pure).

- **D9. What crosses.**

  ```
  { checked: { roles: bool, setlists: bool, proposals: bool },   // which domains were read
    incomplete: bool, unproven: [string],                         // E5's, as Spanish domain names
    entries: [{ key, domain, kind: <INTEGRITY_KIND_LABEL>, reasons: [describeIntegrityReason(r)],
                action: <INTEGRITY_ACTION_COPY>, blocking, ids, relatedIds,
                service: { date, kind } | null }] }               // D10
  ```

  `entries` = the global queue first, then every `byCard` entry. The labels are built on the server
  with the web's own functions, so both say the same words. `ids` and `relatedIds` are document ids, as
  the web shows them to the same admins (a `dangling_assignment` can name the id of a member that does
  not exist; no existing member's id is added). Never a `200` that reads clean when a domain failed:
  `incomplete` is then true and the phone says so.

- **D10. Service label.** For an entry with a `cardId`, `service` is that role record's `serviceDate`
  and its kind from `type` (`sunday`/`saturday`/`special`; the role summary's `RoleTargetRecord` carries
  `id`, `type`, `serviceDate`, no name), which the phone draws as «Domingo»/«Sábado»/«Especial» with the
  date; null for a global entry or a card whose record has no date. The phone groups entries: «En un servicio»
  (with the date leaf) and «Generales».

- **D11. Where and how it looks.** A sixth Admin entry, «Datos de servicios», after «Servicios sin
  publicar», only for admins. Subtitle from a read made when the Admin tab opens (one read, no polling):
  «Todo en orden» / «N problemas» / «No se pudo revisar todo». The screen: a summary line in the web's
  words (`integrityQueueSummary`, rebuilt on the phone from the counts), the groups of D10, each entry a
  card with its kind (title), reasons, the action text, and its ids in monospace with «Copiar ids»
  (copies `ids` then `relatedIds`, one per line). When `incomplete`, a banner «Esta lista puede estar
  incompleta: no se pudo revisar {dominios}.» with «Intentar de nuevo». Pull to refresh. Nothing on it
  writes.

### Both

- **D12. Spanish lives on the server where the web has it** (integrity), and in one `ServicesExtrasCopy`
  enum on the phone for the band copy's own words.
- **D13. Tests.** Server: the two app doors (auth order, content-editor 403, the D4 table row by row
  with a fake writer, no member id in any answer, the D2 window and duplicate rule, `lineup`); the three
  web routes unchanged in body and status; `serviceCommitCallers.test.ts` gains the door module;
  `routeMatcher.test.ts` the three paths; the delivery-capable import list the door module; a golden
  `native/contract/band-copy-bodies.json` and `service-integrity-bodies.json` decoded by XCTests.
  iPhone: D5's choosability rules, D7's outcomes (unknown → re-read → landed/not landed), D11's summary
  line.
- **D14. Docs.** CLAUDE.md, AGENTS.md and project-rules: the writers clause names the band-copy door
  as a caller of `copyInstrumentsCommit.ts`; ADR-0091 addendum; `API_REFERENCE.md` rows;
  `MOBILE.md` row; `UTILITIES_AND_COMPONENTS.md` (`serviceIntegrityReads.ts`).

## What is NOT protected, on purpose

- The read door lists drafts to any admin: admins see drafts on the web board too.
- `lineup` reveals whether two services share a band, to admins who can see both bands anyway.

## Acceptance (Frank, after TestFlight)

1. On a service today or later, «Copiar la banda a otro día» lists the next services with their bands.
2. Copy onto a draft or a day without a band; the day shows the band; the web board shows the same.
3. A day with the same band says «Ya tiene esta banda».
4. «Datos de servicios» says «Todo en orden» (or lists what the web's «Integridad de datos» lists).
