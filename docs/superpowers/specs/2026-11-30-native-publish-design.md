# Native «Publicar / despublicar» for admins (A-W3)

Status: approved (critical tier, two approvals on `876dae3f…1ca481565`; log beside it), plus the post-approval amendments at the end.
Branch: `claude/project-thread-714bbm`. Base: `main` 8370cdbc (A-W2 in production).

## Requirement

Frank, 2026-11-27 («Dale, no te detengas»), set the order for the weekly admin on the native iPhone
app: 1) Revisar propuestas (A-W1, in production), 2) Mensajes del servicio (A-W2, in production),
**3) Publicar/despublicar**, 4) Editar equipo, 5) Editar setlist. His standing goal for the app:
«como mínimo igual que la web app, pero apunta a ser mejor». On 2026-11-30 he said «sigue».

So: an admin can publish a draft service and unpublish a published one from the iPhone, with the
same rules, refusals and notifications as `/admin` → Servicios, through the same writers.

## Risk tier

**Critical.** Each new door is a second mutation door onto a production writer:

- `publishReady` (`app/utils/publishReadyCommit.ts`) notifies every assignee and queues «Setlist
  listo» to the whole worship team;
- `unpublishRoles` (`app/utils/roleUnpublishCommit.ts`) hides a service from the team.

The phone also adds a lost-answer protocol around both. Two fresh approvals on identical bytes are
required (`.agents/skills/adversarial-plan-review/`).

## Non-scope

- **No writer changes.** Not to `publishReady`, `unpublishRoles`, `publishVerdict`,
  `publishReadyBundle.ts` or `serviceMutationSideEffects.ts`.
- **No batch.** The web's «Publicar listos» / «Publicar todos» stays web-only for now; the phone
  publishes or unpublishes ONE service per request. A batch is a later slice if Frank wants it.
- **No `recover` mode on the phone.** See D5: the read door answers the same question read-only.
- **No live write on dev by agents.** Dev writes the real dataset and a publish mails real people;
  Frank tests on TestFlight.
- **No song list on the draft detail.** The phone shows who is seated (names by seat) and the
  setlist's state («listo», «incompleto», «sin setlist»), not the songs. The readiness sources carry
  a weekend setlist's content state, not its rows. The web card shows the songs. This narrowing is
  stated for Frank; songs on the phone come with slice 5 («Editar setlist»).
- **Reach** stays what the lists show: drafts and services today to +95 days (A-W2 A11). The web
  can also unpublish a service beyond that window or in the past.

## Evidence (repository premises)

- `app/api/admin/roles/publish-ready/route.ts` and `app/api/admin/roles/unpublish/route.ts`: the web
  doors. Guard: `requireActiveManager()`, content-editor 403, JSON parse, then the writer. Both are
  wrapped in `withVerificationRunContext`.
- `publishReady(body)` modes:
  - `ready`: `{ mode, roles: [{ id, rev }] }`;
  - `override`: each role also carries `acknowledgedBlockers`;
  - `recover`: read-only.

  It recomputes `publishVerdict` on a fresh `loadServiceReadinessSources()` and commits one
  revision-guarded transaction. A retry after a landed publish is refused (`already_published`,
  plus `stale_revision`, because the role `_rev` moved). So a resend can never publish twice or
  notify twice.
- `unpublishRoles(body)`: `{ roles: [{ id, rev }] }` (mode defaults to `unpublish`) or `recover`.
  - It writes only `published: false` under the role `_rev` and the weekend lock heartbeat.
  - It notifies nobody.
  - An already-draft role is a silent success (`effects.alreadyDraft`), not a refusal.
- `publishRefusalFor(assembled)` (`app/mcp/reads/publishRefusal.ts`) is the read adapter over
  `publishVerdict`. It returns:
  - `ready` and `refusals`;
  - Spanish `copy`;
  - the full `blockers { hard, workflow }` with Spanish `blockerCopy`, built from
    `PUBLISH_SKIP_COPY` (`app/components/admin/serviceCardModel.ts`).
- `assembleService(sources, id)` (`app/utils/publishReadyBundle.ts`):
  - It gives `{ readiness, observation }`, where `observation.roleRev` is the revision the writer
    asserts.
  - It is null for an id it does not know.
  - Precondition: canonical ids only.
- The app's guards, as A-W2 uses them:
  - `requireAppSession(request, { needs: "manager" })`, then content-editor 403;
  - `isCanonicalDocumentId`, then `refuseUnlessFreshAdmin` (`app/appAuth/freshAdmin.ts`);
  - `readJsonBody` (`app/utils/appServiceMessagesDoor.ts`), then `appRefusal`
    (`app/utils/appAdminProposals.ts`).
- Registries:
  - `serviceCommitCallers.test.ts` pins `publishReadyCommit` and `roleUnpublishCommit` callers;
  - `deliveryCapableImports.ts` puts both in the run-context scan, so a route importing them must
    be wrapped;
  - `appAuthStatic.test.ts` enforces the guard form;
  - `routeMatcher.test.ts` lists `PUBLIC_ROUTES`.

## D1. Where it lives on the phone

- **Draft service.** «Admin» → «Servicios sin publicar» (A-W2 A11) → a row now opens a **draft
  detail** screen. The row only navigates: everything the screen shows comes from its own D2 read
  (below), never from the list. The screen holds:
  - the service header (date, time, title, leads) and the team by seat, from D2;
  - the setlist's state, from D2;
  - a «Publicación» card (D2's verdict and the action);
  - the existing «Mensajes del servicio» entry.
- **Published service.** «Servicios» → a service's detail. For an admin only (`me.reviewsProposals`,
  the same flag that shows «Mensajes del servicio» there), a «Despublicar» row sits at the bottom,
  styled destructive.
- **Who.** The web's rule: an active manager who is not a content-editor. It is decided again on a
  fresh access read at every door.

## D2. The read door: `GET /api/app/v1/admin/publication/[roleId]`

Guard order, exactly A-W2's read door:

1. `requireAppSession({ needs: "manager" })`;
2. content-editor → 403;
3. `!isCanonicalDocumentId(roleId)` → 404 before any read;
4. `refuseUnlessFreshAdmin` → 401 `account_disabled` / 403 / 503;
5. `loadServiceReadinessSources()` → a throw is 503;
6. `sources.sources.roles !== "ready"` → 503 `unknown`. A failed `roles` source leaves `rolesById`
   empty, so `assembleService` would answer null and the door would say 404 for a service that
   exists. A failed answer is never «no existe» and never «publicado».

   Any OTHER failed source (members, proposals, role targets, setlist targets) does not stop the
   read. `publishVerdict` reports it as the hard blocker `source_unready`, so publishing is off, but
   unpublishing stays available. That is the web's rule: unpublish «must stay available precisely
   when readiness is unsafe», and `unpublishRoles` reads none of those sources;
7. `assembleService(sources, roleId)` → null is 404;
8. `publishRefusalFor(assembled)`.

Not wrapped, because it sends nothing. Its source names no delivery-capable module: it imports
`publishReadyBundle` and `app/mcp/reads/publishRefusal`, neither of which is on the list.

Answer, built by a new pure `buildAppPublication(sources, roleId, assembled, refusal)` in
`app/utils/appPublication.ts`. Every field below comes from the ONE `sources` snapshot the door
loaded, the same one `rev` comes from:

```
{
  service: {                           // the canonical role document, sources.rolesById.get(roleId)
    id, kind: "sunday" | "saturday" | "special",
    date: "YYYY-MM-DD",                // coalesce(week, date), first 10 chars
    time: string | null,               // a special's "HH:mm" (isServiceTime), else null
    title: string,                     // appServiceTitle(kind, service_name)
    leads: string[]                    // names, Lead seat order
  },
  team: [{ seat: string, names: string[] }],   // see below; [] when the role has no usable record
  setlist: "none" | "incomplete" | "ready" | "other",   // readiness.setlistStatus, the four
                                       // integrity states (duplicate, draft_conflict, invalid,
                                       // unknown) folded into "other"; their words come in `hard`
  state: "draft" | "published",        // assembled.readiness.publishState
  rev: string | null,                  // the canonical role document's _rev (sources.rolesById), see below
  ready: boolean,                      // refusal.ready
  canPublish: boolean,                 // see below
  canOverride: boolean,                // see below
  canUnpublish: boolean,               // state == "published" && rev != null
  workflow: [{ code, label }],         // refusal.blockers.workflow + blockerCopy.workflow, in order
  hard: [{ code, label }],             // refusal.blockers.hard + blockerCopy.hard, in order
  refusals: [{ code, label }],         // refusal.refusals + copy
  assignees: number                    // validateRole(observation.role).assignedRefs.length, 0 when no observation
}
```

- `rev` is `sources.rolesById.get(roleId)._rev` when it is a non-empty string, else null. When an
  observation exists, `observation.roleRev` is built from that same document (`record.rev` in
  `assembleService`), so they are equal. The builder takes the observation's value when there is
  one and asserts the two agree: if they ever differ, `rev` is null and every action is off.

  The rev comes from the document, not only from the observation, because an invalid or
  draft-conflicted record has no observation. Such a service is exactly one that may need hiding,
  and the unpublish writer checks its own target (`loadRoleForWrite`).
- `canPublish` = `state == "draft"`, `observation != null`, `rev != null` and `ready`.
- `canOverride` = all of: `state == "draft"`, `observation != null`, `rev != null`, `hard` empty,
  `workflow` non-empty, and `refusals` equal to exactly `["not_ready"]`. This is the web's
  individual override: workflow blockers only.
- **Names.** Every name (`leads`, `team`) is resolved through the members of the role's record in
  `sources.roleSummary`, the same lookup `assembleService` does (target whose `canonicalIds`
  contains the id, then its record). The display name is `alias` or `member_name`, as everywhere in
  the app.
  - `team` lists, in this order, Lead («Líder»), BGVs («Voces»), Chorus («Coro»), each instrument
    (its stored `instrument` text) and each FOH seat (its stored `role` text), skipping empty
    seats.
  - A reference with no resolvable member is left out of the names. It already shows in `hard` as
    `dangling_assignment`.
  - With no record (an invalid role), `leads` and `team` are empty and the header comes from the
    document alone.
- No member id, no setlist or proposal id leaves the server: names, codes, Spanish labels, a count,
  the role `_rev`.
- `canOverride` is display gating only, and deliberately stricter than the web's
  `isOverrideEligible`. The writer decides.
- A failed `roles` source never reaches the builder: step 6 answers 503 first. D5 treats a D2 503
  as "unknown", never as either state. Another failed source reaches it as `source_unready`, under
  `hard`.
- The header, team and setlist state come from this door, never from the list the screen was
  opened from. A list row has no `rev`, and its age is unbounded.

## D3. The publish door: `POST /api/app/v1/admin/publication/[roleId]/publish`

Body, exactly one of:

- `{ "rev": "<rev>" }`;
- `{ "rev": "<rev>", "acknowledgedBlockers": ["team_empty", …] }`.

Guard order:

1. A-W2's write order: guard, content-editor, id, fresh access, then `readJsonBody` (400 `["json"]`).
2. The door builds the writer body itself. It never forwards the client object:
   - without `acknowledgedBlockers` → `{ mode: "ready", roles: [{ id: roleId, rev }] }`;
   - with it → `{ mode: "override", roles: [{ id: roleId, rev, acknowledgedBlockers }] }`.

   A `rev` that is not a string, or an `acknowledgedBlockers` that is not an array of strings, is
   400 `invalid_request` with no write. Shape checks beyond that are the writer's parser's
   (`isRevisionString`, the blocker vocabulary).
3. `publishReady(body)`. A throw is 503.
4. Answer:
   - success → `200 { published: true }`;
   - refusal → `appRefusal(outcome)` (`{ error, conflict, details?: { issues } }`).

   The per-service reasons in `details.services` are not forwarded: the phone re-reads D2 after
   every refusal and shows the fresh verdict.

Wrapped: `export const POST = withVerificationRunContext(handler)`, whose first statement is the
guard. It exports `maxDuration = 60`, as both web doors do, because publishing fans out mail in
`after()`.

**Why the phone sends `acknowledgedBlockers`.** They are the workflow codes D2 returned, shown to
the admin in the confirmation. The writer compares them with its own fresh set and refuses
`blocker_set_changed` (code `stale_revision`) on any difference. The phone can only acknowledge
what it showed.

## D4. The unpublish door: `POST /api/app/v1/admin/publication/[roleId]/unpublish`

- Body: `{ "rev": "<rev>" }`.
- Same guard order as D3. The door builds `{ roles: [{ id: roleId, rev }] }`.
- `unpublishRoles(body)`. A throw is 503.
- Answer:
  - success → `200 { unpublished: true }`. This includes the writer's already-draft no-op, which is
    the state the admin asked for;
  - refusal → `appRefusal`.
- Wrapped as in D3, and `maxDuration = 60` for parity with the web door: the module is
  delivery-capable by name, though it sends nothing.

## D5. Lost answers and retries

Nothing on the phone ever resends a publish or unpublish by itself.

- **One write at a time.**
  - While a publish or unpublish is in flight, both buttons and the card's pull-to-refresh are
    disabled.
  - The sheet or screen cannot be dismissed (`interactiveDismissDisabled`).
  - The draft detail cannot be popped (`navigationBarBackButtonHidden` while busy).
- **Answer lost** (network error or timeout, no status):
  1. The phone shows «Comprobando…» and makes ONE D2 read.
  2. It decides on that read:
     - for a publish, `state == "published"` → «Publicado» (it landed; the writer already queued the
       notices once);
     - for an unpublish, `state == "draft"` → «Despublicado»;
     - otherwise, or if that read fails, it shows «No sabemos si se guardó» with «Comprobar de
       nuevo», which is another D2 read and never a write.
  3. Only after a D2 read that shows the old state does the action button come back. Pressing it is
     a NEW request with the rev that read returned. That is safe even if the first one landed late:
     the writer refuses `already_published` / `stale_revision`, and an unpublish of an already-draft
     service writes nothing.
- **Refusal** (`409`, `400`, `404`): the phone re-reads D2 and shows the fresh verdict, plus one line
  by code:
  - `stale_revision` → «El servicio cambió mientras lo veías. Revisa y vuelve a intentar.»;
  - `integrity_conflict` or `ambiguous_target` → «Hay un problema con los datos de este servicio.
    Revísalo en la web.»;
  - `not_found` → «Este servicio ya no existe.»;
  - anything else → «No se pudo. Intenta de nuevo.»
- **`401` / `403`:** the app's usual session handling (sign-in, or «solo para admins»).
- **`503` or any other status not listed above** (500, 502, 504, a platform timeout): treated
  exactly like a lost answer. The phone makes one D2 read and decides on it; it never writes.

  A failure after the commit is possible. A non-conflict commit error throws, and so can the
  post-commit code (`validateRole`, the notice helpers), which is outside any catch. So no failure
  status is ever read as "not written".
- **`401` during the check read.** The app goes to sign-in as usual. When the admin comes back, the
  screen makes its D2 read on appear, so the true state is what they see; the confirmation never
  reopens by itself.
- **Reads land newest-first.** A D2 read started before a write ended never replaces the state the
  write's own follow-up read set. This is the same ticket rule as A-W2's `ServiceMessagesState`: an
  epoch bumped when a write ends, plus a per-read number.

## D6. The confirmations (what the admin agrees to)

- **Everything a confirmation names comes from the D2 answer it was opened from**: title, date,
  time, leads, the team count, `workflow`, and `rev`.
- **Publicar** (`canPublish`): a confirmation sheet, «¿Publicar el <título> <fecha>?». It shows the
  leads and the team by seat from that answer, and says:
  - «Se avisa a las <n> personas asignadas (correo y notificación, según sus preferencias).» When
    `assignees` is 0 this becomes «Nadie está asignado todavía.»;
  - «Si ya tiene canciones, el «Setlist listo» se envía por correo a todo el equipo de alabanza.»

  Buttons: «Publicar» / «Cancelar».
- **Publicar de todos modos** (`canOverride`): the same sheet, plus the list of `workflow` labels
  under «Pendientes:». Its button reads «Publicar de todos modos». It sends exactly those codes as
  `acknowledgedBlockers`, in D2's order.
- **No action** (neither): the card lists the `hard` labels under «No se puede publicar:». When `hard`
  is empty (for example `unusable_observation` alone), it lists the `refusals` labels instead, so the
  list is never empty. Then «Arréglalo en la web (Admin → Servicios).». Already published shows «Ya
  está publicado».
- **Despublicar** (`canUnpublish`). On the published detail, tapping «Despublicar» makes the D2 read
  first («Revisando…»). There is no read on open, because each read loads the whole catalogue.
  Then:
  - with `canUnpublish`, a destructive confirmation from that answer: «¿Despublicar el <título>
    <fecha>?», «El equipo deja de verlo. No se avisa a nadie.» Buttons: «Despublicar» /
    «Cancelar»;
  - with `state == "draft"`, «Ya no está publicado» and a services reload;
  - with `rev == null`, «No se pudo leer el servicio con seguridad. Revísalo en la web.»
- **Revision.** Each confirmation holds the whole D2 answer it was opened from and sends that
  answer's `rev`. If a newer D2 read lands while it is open, the confirmation closes and the screen
  shows «El servicio cambió; revísalo de nuevo.» when anything it displayed differs: `rev`,
  `service`, `team`, `canPublish`/`canOverride`, or the `workflow` codes.

  This is the A-W1 rule: a decision only on what was shown. Any edit to the role (date, title, any
  seat) moves `rev`, which the writer asserts. A member's rename does not, but it changes `team`,
  which the comparison covers.

## D7. After a success

- **Publish:**
  - reload the drafts list (A11) and the services list (`loadServices`);
  - pop the draft detail back to the list, with a toast «Publicado»;
  - the service now appears in «Servicios».
- **Unpublish:**
  - reload the services list and the drafts list;
  - pop the published detail, with a toast «Despublicado»;
  - the service now appears in «Servicios sin publicar».

## D8. Registries and rules that move with the doors

- `serviceCommitCallers.test.ts`:
  - `publishReadyCommit` gains `app/api/app/v1/admin/publication/[roleId]/publish/route.ts`;
  - `roleUnpublishCommit` gains `…/unpublish/route.ts`.
- `routeMatcher.test.ts`: three `PUBLIC_ROUTES` entries with justifications.
- `appAuthStatic.test.ts`: passes by form. The two POSTs are wrapped; the GET is a plain guarded
  export.
- `srVerificationRunContext` scan: the two POST routes import delivery-capable modules and are
  wrapped. The GET imports none.
- Docs in the same delivery:
  - CLAUDE.md, AGENTS.md and `docs/agents/project-rules.md` (the «ten admin write paths» entry
    names the app's two publish doors, as A-W1 did for the proposals PATCH);
  - an ADR-0091 addendum;
  - MOBILE.md, API_REFERENCE.md and UTILITIES_AND_COMPONENTS.md.

## D9. Tests

**vitest:**
- `buildAppPublication`: the header, team and setlist come from the snapshot, names only, seats in
  order, a dangling reference left out. Plus one case for each of:
  - draft ready;
  - draft with workflow blockers only;
  - draft with a hard blocker;
  - published;
  - no observation, but a role document with a `_rev` (unpublish still allowed when published);
  - a failed non-roles source.

  Plus `canOverride` false whenever `refusals` holds anything besides `not_ready`.
- The D2 door answers 503 when the `roles` source failed, never 404 and never a state. With another
  source failed, it answers `canPublish` false and `canUnpublish` true for a published service.
- Door tests in the A-W2 style for all three doors:
  - 401/403 before any read or write;
  - malformed id 404 before the fresh read;
  - the fresh-read refusals;
  - JSON 400;
  - a writer throw 503;
  - the writer body built by the door. An extra client field such as `mode: "recover"` or `roles`
    is ignored, and `acknowledgedBlockers` switches the mode to override;
  - the wiring, once per POST door: the body the door builds passes the REAL
    `parsePublishReadyRequest` / `parseUnpublishRequest` with no issues;
  - the success shapes;
  - refusals reduced by `appRefusal`;
  - no member id in any answer.

**XCTest:**
- D2 decode;
- the card's action rule (which button, which copy);
- the lost-answer rule:
  - one read decides, for a lost answer, a 503 and a 502 alike;
  - a failed read is unknown;
  - the button comes back only after a read that shows the old state;
- the confirmation closing on a changed read (`rev`, `service`, `team`, `workflow` each);
- the ticket rule.

**Snapshots:** the draft detail (ready, override, hard), the publish confirmation, and the
unpublish confirmation.

## D10. Live check and rollback

- No agent writes live on dev. Frank checks on TestFlight with the test service «Prueba app (no es
  real)» (2027-02-24, a draft). Publishing it would mail its assignees and, if it had songs, the
  whole team: it has no songs and must stay that way. Frank decides whether to try it.
- Rollback: revert the three additive routes and the iOS screens. No writer or data changes.

## Open questions for the review

None. The batch and `recover` are left out deliberately (Non-scope, D5).

## Post-approval amendments (adopted from the reviewers' non-blocking notes, not re-reviewed)

The plan above was approved by two fresh reviewers on digest `876dae3f…1ca481565` (log:
`2026-11-30-native-publish-design-review-log.md`). These amendments came from their non-blocking
notes. They were adopted afterwards without a further plan round, and the merge-range code review
checks them in the diff. Each was checked against the cited code first.

- **A1. `canUnpublish` needs an observation.** D2's rationale was wrong: a draft-conflicted role
  does have an observation (`serviceReadSummary.ts`), and a role with NO observation is exactly a
  non-groupable one, which `loadRoleForWrite` always refuses with `integrity_conflict`
  (`roleWriteOps.ts`). Offering «Despublicar» there would always end in «Revísalo en la web». So
  `canUnpublish` = `state == "published"`, `observation != null` and `rev != null`. A published
  service with no observation shows «No se puede despublicar desde el teléfono. Revísalo en la
  web.» The D9 case "no observation… unpublish still allowed" becomes "…unpublish NOT offered".
- **A2. The coordination-lock bootstrap gets its own line.** A legacy weekend role without a lock
  makes the writer create the lock and refuse with `bootstrap_completed_reload` (or
  `bootstrap_outcome_unknown`), and a second try is expected to succeed. The phone re-reads D2 as
  for any refusal and shows «Se preparó el servicio para guardarse. Vuelve a intentar.» for both
  codes.
- **A3. Neutral wording after a check that shows the old state.** The phone never says «no se
  publicó» (a late landing is possible). It shows the fresh card plus «No se confirmó el cambio.
  Revisa y vuelve a intentar.»
- **A4. Singular copy.** One assignee reads «Se avisa a la persona asignada (correo y
  notificación, según sus preferencias).»
- **A5. The «Despublicar» tap's own read failing.** A 404 shows «Este servicio ya no existe.» and
  reloads the services list; a 503, a network error or any other status shows «No se pudo revisar
  el servicio. Intenta de nuevo.» Neither opens a confirmation.
- **A6. An invalid role's header.** `date` may be `""` (an invalid role may lack one); the phone
  then shows the title alone. A document whose `_type` is not a role type is 404, as before.
- **A7. D5 wording, two corrections.** (a) `APIClient.send` resends a request once only after a
  `401`, which the guard answers before any writer runs, so that resend can never write twice.
  (b) "An unpublish of an already-draft service writes nothing" holds with a matching rev; a
  resend with the old rev is refused `stale_revision`. No write either way.
- **A8. A shared request-body fixture.** `native/contract/publication-bodies.json` lists the three
  bodies the phone sends (publish, publish with acknowledged blockers, unpublish). The iOS XCTest
  encodes each request type and asserts that JSON; the vitest test feeds each through the door's
  body builder and the writer's real parser.
- **A9. Narrowings named for Frank** in the release card: no batch publish, no song list on the
  draft detail, and the drafts list's reach (today to +95 days, A-W2's A11).
- **A10. From the merge-range code review (no HIGH), adopted in the diff:**
  - a refusal whose re-read shows the state asked for (a late first try, or another admin) is a
    landing: lists reload, the page leaves, the toast shows (D7 parity);
  - a 404 on any later read, or on the check read, says «Este servicio ya no existe.», ends the
    check and reloads both lists; an already-draft «Despublicar» tap reloads both lists too;
  - the confirmation also closes when `setlist` or `assignees` change (a setlist gaining songs widens
    who is mailed without moving the role's rev);
  - the page cannot start anything while it is leaving after a landed write;
  - the draft's «Mensajes del servicio» opens from the row's id, whatever the publication read did;
  - the confirmation's question is «¿Publicar este servicio?» («¿Publicar de todos modos?»,
    «¿Despublicar este servicio?») over the read's own header card, which names the title, date,
    time and leads D6 lists.
