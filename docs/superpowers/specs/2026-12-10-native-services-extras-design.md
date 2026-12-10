# Native «Servicios» leftovers: copy the band to another day, and «Datos de servicios» (N-SV1)

Status: APPROVED (rounds 4 + 5 on `02217546`; amendments A1–A12 below are NOT covered). Author: the native-app thread, 2026-12-10.
Review log: `2026-12-10-native-services-extras-design-review-log.md`.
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
- A copy whose DESTINATION is a past service (the web allows it on a past card; the phone's team edits
  never touch a past service, A-W4 D9, and a past lineup is history). A past service is still a SOURCE
  (D1: «Traer la banda de otro día», five weeks back). Frank is told both limits.
- The web board's card-level readiness badges: the phone lists a service's integrity problems in one
  list, each naming its service (D10).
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
- E9. `app/utils/publishReadyBundle.ts` `loadServiceReadinessSources()` reads the A1 domains once,
  with per-domain `sources` (`roleTargets`, `setlistTargets`, `proposals`: `ready`/`error`); the MCP
  `get_integrity_queue` (`app/mcp/tools/getIntegrityQueue.ts`) already builds the web's queue on the
  server: `adminRolesQuery()` rows, then `loadServiceSnapshot()`, then `integrityQueueFor({ sources,
  roles, summaries })` (`monthPreflight.ts`, the cards /admin draws), and presents a
  `dangling_assignment` WITHOUT the missing members' ids (`presentEntry`).
- E10. `loadCanonicalMembers(ids)` (`roleWriteOps.ts`) is the writer's dangling test: a seat's
  `person._ref` with no `teamMembers` document of that id in the published perspective.
- E8. iPhone: `ServiceAdminActions` (ServiceViews.swift) draws an admin's rows on a published service's
  page (Editar equipo and Editar setlist only for today or later via `TeamEditState.offered`, Mensajes,
  Despublicar); `DraftServiceDetail` (PublicationViews.swift) draws a draft's. `ServiceAdminActions` is also drawn under
  Inicio's «Próximo servicio» (RootView.swift). The Admin tab's entries
  (`AdminViews.swift` 48–55): Generar mes, Editar mes, Reglas, Disponibilidad del equipo, Servicios sin
  publicar. No phone read carries a role `_rev` today.

## Decisions

### Copy the band to another day

- **D1. Where, and both directions.** A row «Copiar la banda» on a service's page for admins, on the
  days «Editar equipo» is offered (`TeamEditState.offered`: today or later), on a published service's
  page (and so also under Inicio's «Próximo servicio», which draws the same `ServiceAdminActions`) and on
  a draft's (`DraftServiceDetail`). It opens one sheet with two directions (a segmented control):
  - «Llevar a otro día» (default): this service is the SOURCE; the list is the other services from
    today to +95 days.
  - «Traer de otro día»: this service is the TARGET; the list is every other service from five weeks
    back (today − 35 days) to +95 days, so «repeat last Sunday's band» works.
  The sheet's first line says «Copia quién toca cada instrumento; el otro día pierde la banda que
  tenía.» Named «la banda» because that is what the team calls the people on instruments.

- **D2. One read door.** `GET /api/app/v1/admin/band-copy/[roleId]`, `maxDuration = 60`. First statement
  `requireAppSession(request, { needs: "manager" })`, then `freshAdminAccess` (content-editors refused, as
  on the web). ONE GROQ read in the published perspective (`operationalClient`) of every role of the
  three copyable types whose day is within [today − 35, today + 95] (CDMX today) — the GROQ filter
  reads one day wider on each side on `coalesce(week, date)` and the door keeps a role only when its
  day key (`serviceDayKey`, the first 10 characters the writer uses) is inside the range — published AND unpublished (an admin copies onto a draft too), then ONE STRICT read of
  `canonicalMembersByIdsQuery(refs)` (the query `loadCanonicalMembers` runs, E10) over every seat's
  `person._ref` — strict: a non-array answer or a thrown read is a failed read (503), never «no
  members». Answer:

  ```
  { here: Side, others: Side[] }     // others: every other role in the range, by date, then
                                      // compareServiceTime(time), then id
  Side = { id, rev, kind: "sunday"|"saturday"|"special", date, time|null, title,
           published: bool,                               // published != false (absent = published)
           past: bool,                                    // date < CDMX today
           band: [{ instrument, state: "empty"|"person"|"missing", name|null }],
           people: number,                                // seats in state "person"
           missing: number,                               // seats in state "missing"
           lineup: string }                               // D6
  ```

  - A seat is `empty` with no `person._ref`, `missing` when its `_ref` is not among the canonical
    members that read returns (the writer's dangling rule; the phone applies it to EVERY seat with a
    ref, also one without an instrument label, which the writer skips — stricter, never looser),
    otherwise `person`
    with the member's display name (`alias`, else `member_name`; a member with neither is still
    `person`, named «Sin nombre»).
  - `title`: `serviceLabel(kind, date, service_name)` (`v3Services.ts`), the label the MCP and the
    month tools already use.
  - `404 { error: "not_found" }` when `[roleId]` is not one of those roles, or is past (the page's own
    service is today or later, D1). `503 { error: "unavailable" }` when either read fails.
  - Two roles of the same weekend type on one day: both are left out of `others`; a `[roleId]` that is
    one of them → `409 { error: "ambiguous" }` (the member read's fail-closed rule, E7). The write door
    does not re-check this (the web route does not either); the list simply never offers it. Specials
    are keyed by id (two specials on one day are both listed, as on the web and in the member read).
  - No member id crosses: `band` carries names and states only.

- **D3. One write door.** `POST /api/app/v1/admin/band-copy` (route file
  `app/api/app/v1/admin/band-copy/route.ts`, which declares its local handler; the guard-after logic
  and D4's translation live in `app/utils/appBandCopyDoor.ts`, the ONE module that imports
  `copyInstrumentsCommit.ts` for the app — N-S1's `appSongEditDoor.ts` pattern), `maxDuration = 60`, exactly
  `export const POST = withVerificationRunContext(postHandler)` whose first statement is
  `requireAppSession(request, { needs: "manager" })` (it notifies). Then `freshAdminAccess`, then the
  JSON body, which must be exactly `{ source: { id, rev }, target: { id, rev } }` — the door passes it
  to `copyInstruments(body, { actorId: auth.session.sanityId })` UNCHANGED (deferred notices, as the
  web route). The door adds no write, no read before the writer, and no retry. It does not refuse a
  past target itself (the web writer accepts one); the phone never offers one (D5).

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
  | `bootstrap_outcome_unknown` | `409 { error: "stuck" }` — the phone: «Ese servicio necesita una revisión antes de cambiarlo. Pídele a Frank que lo revise.», and that pair is not offered again until a re-read shows new revs |
  | any other conflict code | `409 { error: "blocked" }` |
  | the writer throws | `500 { error: "failed" }` — the outcome is UNKNOWN to the phone (D7) |

  A JSON parse failure → `400 { error: "invalid" }` before the writer. The guards' own answers (401,
  403, 503) keep their shared shapes.

- **D5. What the sheet shows, and what can be chosen.** Head: this service's day and its band as rows
  (instrument · name; «Sin asignar» for `empty`; «Persona que ya no existe» for `missing`). Then the
  list for the chosen direction, grouped by week, each row: date leaf, title, «Borrador» when
  unpublished, and that day's CURRENT band in one line («Bajo: Luis · Batería: Anel…», or «Sin banda»).
  A row can be chosen only when ALL hold, and otherwise says why in its subtitle:
  - the source (here in «Llevar», the row in «Traer») has at least one `person` seat — the web hides
    «Copiar» on a card with no filled instrument seat — («Sin banda para copiar»);
  - the source has no `missing` seat — the writer refuses it — («Tiene a alguien que ya no existe:
    arréglalo en «Editar equipo»», or «… arréglalo en la web» when that source is past, where the phone
    offers no «Editar equipo»);
  - the target (the row in «Llevar», here in «Traer») is not `past` (Non-scope);
  - the two `lineup`s differ («Ya tiene esta banda»).
  When «here» itself fails a rule as source or target, the direction's whole list is unchoosable and
  the sheet says so once at the top instead of on every row.

- **D6. `lineup`.** Per side, the server computes SHA-256 of
  `JSON.stringify(instruments.map(s => [s.instrument ?? "", s.person?._ref ?? ""]))` over the stored
  array, first 16 hex. Same seats in the same order ⇔ same digest; `_key`s are not part of it. An
  item that is not an object is skipped. The writer copies the stored items as-is, so after a copy source and target digests are equal. It lets
  the phone tell «already copied» (D7) and «already the same» (D5) without member ids on the wire.

- **D7. Confirm, send, and an unknown outcome.**
  - Tapping a row opens a confirmation: «Copiar la banda del {sáb 12 dic} al {dom 13 dic}», «{Dom 13
    dic} pierde su banda: {its current line}.», «Se avisa a quienes entran o salen.» (only when the
    target is published: an unpublished target notifies nobody, as on the web), and «Copiar».
  - The POST's client timeout is 75 s (the app's other writer calls' value, above `maxDuration = 60`), so
    a slow copy is not reported unknown while it is still running.
  - While the POST is in flight the sheet is locked: no second tap, no other row, no direction change,
    no close (E3's lesson). On Inicio the rows are rebuilt when «Próximo servicio» changes (their
    `.id(service.id)`), which tears the sheet down; a POST in flight then still lands or not on the
    server, nothing wrong is written, and the only loss is the toast; the page's next read shows it.
  - `200` → toast «Banda copiada», the sheet closes, the page and the Servicios list read again.
  - `409 changed` → «Uno de los dos servicios cambió. Ya traje la versión nueva.» and the sheet reads D2
    again (new revs); nothing is re-sent. (`bootstrap_completed_reload` lands here too: a role's legacy
    lock was repaired on the first write, so the next tap works; same as the web.)
  - `409 clash` → the sentences, and «Arréglalo en «Editar equipo» de ese día y vuelve a intentar.»
  - `409 dangling` → D5's message for a `missing` seat, and a re-read. `409 blocked`, `400`, `404` →
    «No se pudo copiar a ese día.» and a re-read.
  - `401` → the app's usual signed-out path; `403` → «Copiar la banda es para los admins.»; `503` →
    «No se pudo copiar ahora. Inténtalo en un momento.» (no write happened behind any of the three).
  - A network failure, a timeout, a `500`, any status or body not listed above (a platform `502`/`504`,
    a `429`, a `503` without the app's shape), or an undecodable answer → the outcome is unknown. The sheet
    reads D2 again ONCE: if, in that SAME fresh read, the target's `lineup` now equals the source's, it reports «Banda copiada»
    (the write landed); otherwise «No se pudo confirmar. Revisa e inténtalo de nuevo.» with the fresh
    revs, and a new tap is a NEW request. It never re-sends the old revs: the writer would answer
    `stale_revision` to a copy that already landed (E3), and a re-sent copy over a target someone
    changed in between would be wrong. If that re-read fails too, the sheet says «Sin conexión. Revisa
    en un momento.» and nothing is choosable until a successful read.
  - The band copy runs no availability or rule check, like the web's; a conflict it creates shows where
    it always does (the web board's paint, the availability sweep). The confirmation says nothing about
    rules.

### «Datos de servicios»

- **D8. One read door, the MCP's reads.** `GET /api/app/v1/admin/service-integrity`, `maxDuration = 60`.
  First statement `requireAppSession(request, { needs: "manager" })`, then `freshAdminAccess`. It builds
  the queue exactly as `get_integrity_queue` does (E9): `adminRolesQuery()` rows, then
  `loadServiceSnapshot()`, then `integrityQueueFor({ sources: snapshot.readiness.sources, roles,
  summaries })`. The shared part moves out of `getIntegrityQueue.ts` into one server function,
  `readIntegrityQueue(deps)` (`app/utils/integrityQueueRead.ts`), called by both the tool and the door,
  so they cannot drift. The web routes and `/admin`'s hook are untouched. A failed roles-rows read →
  `503 { error: "unavailable" }` (the tool fails the same way); a failed snapshot domain makes the queue
  `incomplete` (E5), never clean; a thrown snapshot read → `503 { error: "unavailable" }`.

- **D8a. The two reads the queue does not judge.** `buildIntegrityQueue` decides completeness from
  `roleTargets`, `setlistTargets` and `proposals` only, but the snapshot's canonical roles read and its
  members read feed every summary: with roles failed the summaries are built over nothing (a false
  «Todo en orden»), and with members failed every assigned person reads as missing (invented
  «Asignación a un miembro inexistente» entries). The web cannot do either: its roles route answers
  500 for the whole domain when any of its reads fails. So `readIntegrityQueue` treats
  `snapshot.readiness.sources.roles !== "ready"` or `sources.members !== "ready"` as a FAILED read,
  before building the queue: the door answers `503 { error: "unavailable" }` and the MCP tool its
  usual read error (it had the same hole). And `attempt` in `app/mcp/reads/serviceSnapshot.ts` stops
  turning a non-array answer into an empty success: a non-array is `{ ok: false }` (every reader of
  the snapshot already treats a failed domain as a blocker, so this only makes them stricter). D13
  tests both cases for the door and the tool.

- **D9. What crosses.**

  ```
  { clean: bool,                    // !incomplete && general.length + inServices.length == 0
    incomplete: bool,
    summary: string,                // built on the server, D11
    general: Entry[],               // queue.entries (no service owns them)
    inServices: [{ service: { id, date, title }, entries: Entry[] }]   // queue.byCard, every role
                                    // with ≥1 entry, newest date first, then compareServiceTime(time)
  }
  Entry = { key,                    // first 16 hex of SHA-256 of the queue entry's own key (D9a)
            kind: INTEGRITY_KIND_LABEL[kind], reasons: [describeIntegrityReason(r)],
            action: INTEGRITY_ACTION_COPY[action], blocking,
            ids: string[], brokenRefs: number|null }
  ```

  `Entry` is the MCP's `presentEntry`: for a `dangling_assignment`, `ids` are the records that hold the
  broken references (its `relatedIds`) and `brokenRefs` their count — the missing members' ids never
  cross; for every other kind `ids` are the entry's own document ids and `brokenRefs` is null. Every
  label is built on the server with the web's functions. `title` is `serviceLabel` (D2).

- **D9a. No member id in the integrity answer, `key` included.** The queue's own key is
  `domain|kind|sorted ids` (serviceIntegrityQueue.ts:424), and a `dangling_assignment`'s ids ARE the
  missing members' ids, so the raw key never crosses: the phone gets its SHA-256 (16 hex), stable and
  unique as the key is, and uses it only as a list identity.

- **D10. Grouping.** The phone draws «En un servicio» (one block per service: date leaf, title, its
  entries) and «Generales» (`general`). A service's problems are listed even though the web shows them
  as a card badge rather than in its queue, so the phone lists MORE than the web's panel: the web's
  panel plus its badges. Every stored service counts, past ones too (the web's global queue has no date
  bound either); the blocks are newest first so history sinks to the bottom.

- **D11. Where, and the words.** A sixth Admin entry, «Datos de servicios», after «Servicios sin
  publicar», only for admins. Its subtitle from one read made when the Admin tab appears, at most once per five minutes (the read
  covers every stored service, so it is not repeated on every tab switch; no polling):
  «Todo en orden» (`clean`), «N problemas» (complete, N = all entries), «N problemas · puede haber más»
  (incomplete with entries), «No se pudo revisar todo» (incomplete, none). `summary` uses the same four
  states and words, built on the server over ALL entries (general and in services), so the phone never
  shows «Sin problemas» above a listed problem. The screen: the summary line; when `incomplete`, a
  banner with `INTEGRITY_INCOMPLETE_NOTE` and «Intentar de nuevo»; the D10 groups; each entry a card
  with its kind (title), reasons, the action text, its ids in monospace, and «Copiar ids» (one id per
  line). Pull to refresh. Nothing on it writes.

### Both

- **D12. Where the Spanish lives.** The integrity labels and summary: on the server (D9, D11). The
  band copy's own words: one `BandCopyCopy` enum on the phone; the clash sentences come from the server.
- **D13. Tests.** Server: both doors' auth order (guard first, then fresh admin; content-editor 403);
  D2's range, past flag, duplicate rule, seat states (a member with no name is `person`; an unknown ref
  is `missing`), `lineup`, no member id anywhere in the answer; D4 row by row with a fake writer and no
  member id in any answer; D8 one function for the tool and the door (the tool's existing tests keep
  passing), D9's `clean` over all entries and `brokenRefs`; D9a: with a dangling fixture, no member id
  appears ANYWHERE in the integrity answer's JSON (keys included); D11's four summaries. Guards:
  `serviceCommitCallers.test.ts` and `protectedReadAudit.ts` gain `app/utils/appBandCopyDoor.ts` as a caller
  of `copyInstrumentsCommit.ts`; `draftGatingCoverage.test.ts` gains the band-copy read (an admin read
  that includes unpublished roles on purpose); `routeMatcher.test.ts` the three paths; the
  delivery-capable import list the door module; goldens `native/contract/band-copy-bodies.json` and
  `service-integrity-bodies.json` decoded by XCTests. iPhone: D5's choosability rules in both
  directions, D7's outcomes (unknown → re-read → landed / not landed / offline), D11's subtitle states.
- **D14. Docs.** CLAUDE.md, AGENTS.md and project-rules: the writers clause names the band-copy door as
  a caller of `copyInstrumentsCommit.ts`; ADR-0091 addendum (the two doors; the integrity answer keeps
  the MCP's rule of no missing-member ids); `API_REFERENCE.md` rows; `MOBILE.md` row;
  `UTILITIES_AND_COMPONENTS.md` (`readIntegrityQueue`).

## What is NOT protected, on purpose

- The band-copy read lists unpublished services to any admin: admins see them on the web board too.
- `lineup` reveals whether two services share a band, to admins who can see both bands anyway.

## Acceptance (Frank, after TestFlight)

1. On a service today or later, «Copiar la banda» › «Llevar a otro día» lists the next services with
   their bands; «Traer de otro día» also lists the last five weeks.
2. Copy onto a draft or a day without a band; the day shows the band; the web board shows the same.
3. A day with the same band says «Ya tiene esta banda».
4. «Datos de servicios» says «Todo en orden», or lists what the web's «Integridad de datos» lists plus
   the problems the web shows as badges on its service cards.

## Amendments after approval (NOT covered by the approval)

From the two approving rounds' non-blocking notes:

- **A1.** D8a's edit to `attempt` in `serviceSnapshot.ts` is DROPPED: the snapshot is ADR-0040's pinned
  mirror of `publishReadyBundle.ts` and its header, its mirror test and ADR-0040 all say the two fail the
  same way. The hole that matters is closed by `readIntegrityQueue`'s own check of `sources.roles` and
  `sources.members` (D8a's first half, kept), plus: a staffed roles read with an empty members answer is
  impossible to tell from a non-array one, so nothing more is added.
- **A2.** D4: `integrity_conflict` WITHOUT `danglingRefs` (raw draft overlay, `seat_arrays`, coordination,
  lock detail) is `blocked` — the same code with other details — and is tested.
- **A3.** D7: after `blocked` (as after `stuck`) that pair is not offered again until a re-read shows new
  revs, and the message reads «No se pudo copiar a ese día. Revisa «Datos de servicios».»
- **A4.** D5: the FIRST D2 read's failures have their own state, never a blank sheet: 404 «Este servicio
  ya no está disponible para copiar.», 409 `ambiguous` «Ese día tiene dos servicios iguales; revisa
  «Datos de servicios».», 503 / offline «No se pudo cargar. Intentar de nuevo».
- **A5.** D11: a failed read (503, offline) is a fifth state: subtitle «No se pudo revisar», the screen a
  retry; never «Todo en orden». Tested.
- **A6.** D10: the queue merges dangling entries by the missing-member set, so one missing person on two
  services is ONE entry under the first service, with both records in `ids` (web and MCP behaviour).
- **A7.** Acceptance 4 reads «…plus the INTEGRITY problems the web shows on its service cards» (not every
  card badge: unfilled seats or a missing setlist are not integrity entries).
- **A8.** D2's query builder lives in `app/utils/serviceReadQueries.ts` (`bandCopyRolesQuery`), where the
  protected-read audit and the draft-gating guard already look.
- **A9.** Parity note: a failed roles or members read hides the whole integrity list on the phone (503),
  where the web still shows the other two domains. Fail-closed on purpose.
- **A10.** E8 correction: a phone read already carries a role `_rev` (`GET /api/app/v1/admin/publication/
  [roleId]`); nothing depended on the old sentence.
- **A11.** Non-scope: the past-target limit is the phone's UI only; the write door, like the web route,
  does not refuse a past target (a sheet left open across midnight could send one; same as A-W4).
- **A12.** Out of scope, noted: `v3MonthPlanReads.ts` builds the same queue over a snapshot outside
  `readIntegrityQueue`, so A1's guard does not cover the month planner's preflight.

From the build and its code review (Fable, 2026-12-10; no HIGH):

- **A13.** Both read doors answer 503 with the app's shared `{error: "temporarily_unavailable"}`
  (`appUnavailableResponse`), not `{error: "unavailable"}`. The phone reads both reads by status; for the
  POST it treats only the guard's exact 503 body as «nothing written» and any other 503 as unknown (the safe
  side, D7). The band-copy GET is wrapped in `withVerificationRunContext` like A-W5's GET (its module imports
  the delivery-capable writer). The read door checks `freshAdminAccess` before the id (a demoted caller gets
  403 for any id), and a past `here` answers 404 even when it is also a weekend duplicate.
- **A14.** D7, the lock: the sheet stays locked from a landed copy until it closes (the toast and the lists
  read first), and «Cerrar» is off during the one settling read as well as during the write (the very first
  load may still close). A read the admin asks for (a pull, «Intentar de nuevo») clears the old message; the
  read after an answer keeps that answer's message.
- **A15.** A3: the refused pairs (`stuck`, `blocked`, by ids + revisions) live on `AppModel` for the session,
  so closing and reopening the sheet does not offer them again until a read shows new revisions.
- **A16.** A5: a failed integrity read after one that landed keeps the list on the screen (with the app's
  banner), but the Admin entry's subtitle says «No se pudo revisar», never the old «Todo en orden»; the next
  visit reads again regardless of the five minutes.
