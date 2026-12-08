# Native «Reglas del planeador» (A-M4)

Status: APPROVED (critical tier: rounds 3 and 4 on 12567a6b, see the review log), plus the post-approval
amendments at the end (not reviewed). BUILT 2026-12-08 on `claude/project-thread-714bbm` (server dc6e39ae,
iOS f1630866, review fixes 6f5f8858 + f56e6f62: a blocked key keeps «Guardar» shut; iOS CI green on f56e6f62);
release state in the PR.
Branch: `claude/project-thread-714bbm`. Base: `main` a4013b0f (A-M3 «Editar mes» in production).
Screen design: `2026-12-08-native-rules-ux.md` (Fable 5.2). Where the two differ, this spec wins; D9 lists
the differences.

## Requirement

Frank, 2026-12-05, after A-M1: rules on the iPhone, «no hay forma de agregarlas ni editarlas» from the
phone. 2026-12-08, «sigue» after A-M3. Standing rule (2026-12-05): every native slice has the web
screen's whole functionality and a design equal or better.

The web screen is `/admin` → «Generar mes» → the config step: «Grupos del solver» (three pools) and
«Reglas» (person cards, «no coinciden» pairs, «cada semana» groups), saved with «Guardar reglas». This
slice: an admin sees and changes all of that from the phone, and Auto (web, chat, phone) uses the saved
rules from its next run.

## Risk tier

**Critical.** New mutation doors onto the production writer of the `solverConfig` document
(`saveRuleEdits` → `commitSolverConfigFields` under `ifRevisionId`), a widening of who reaches that
writer by parts (the chat's tools are super-admin only; the doors admit worship admins, as the web
panel does), and a change inside the shared pure module `ruleEdits.ts` whose text the save's token
binds. Two fresh approvals on identical bytes.

## Non-scope

- **No change to what an edit does.** `applyRuleEdits`, `judgeRuleEdits`, `plan`, `losslessRules`,
  `prepareSolverConfigWrite`, the token and the id maker keep their behaviour; D5 adds typed line items
  beside the unchanged `lines` and D4 adds the edited config to the plan's answer.
- **No behaviour change to the web panel, the rules POST, or the chat tools' wire and text.** One
  helper moves out of the panel (`cadenceNameChip`, D4) unchanged.
- **No new op.** The phone expresses only what the fourteen ops express; D9 lists what that leaves out.
- **Not the «Equidad» preview, history or eligibility records.** They sit beside the rules on the web's
  config step but are not rules; the phone's fairness view is A-M3's.

## Evidence (repository premises)

- **The web panel** (`MonthGenerator.tsx`): `RuleBuilder`, `RestrictionCard`/`ConflictCard`/
  `PresenceCard`, the three forms, the pools section with search, «Todos», the Tipo-mismatch banner
  («Quitar del pool», `poolTipoMismatch`, `plannerModel.ts`), the «Mes por medio» outside-Líder-Domingo
  banner (`cadenceOutsideSundayPool`, `sundayCadence.ts`), the cadence name chip (`cadenceNameChip`,
  local to `MonthGenerator.tsx`), the exact-overlap card message (`exactOverlapCardMessage`,
  `solverConfigSource.ts`), «Holgura» shown struck with «quitar», «Mostrar notación del solver». Its
  save posts the whole document to `POST /api/admin/solver-config` (`saveSolverConfig`), gated by
  `requireActiveManager` with content-editor excluded.
- **The chat edits by parts** (ADR-0084): `checkRuleEdits(edits, newIdFor, deps)` and
  `saveRuleEdits(edits, newIdFor, {actorId, verify}, deps)` (`solverConfigCommit.ts`) share `plan`: read
  the raw document, the planner roster (`adminMembersQuery(false)`) and the rule-people roster; refuse
  `absent` (404) and `lossy` (`losslessRules` null, 422); `applyRuleEdits`; `judgeRuleEdits` for the next
  CDMX month (only problems the edit ADDS refuse); `prepareSolverConfigWrite`. The save re-plans, empty
  lines answer `unchanged`, `verify(rev, lines)` must accept, then one write under `ifRevisionId`; a
  Content Lake 409 is `changed`.
- **The token and ids** (`app/mcp/rules/ruleTokens.ts`): `ruleEditsToken(key, {rev, edits, lines}, now)`
  `<iat>.<mac>`, 30 min; `checkRuleEditsToken`; `ruleItemIds(key, edits)` makes new item ids from
  `(rev, edits, i/j)` without the token, so check and save build the same document. The key is
  `memberTokenKey(process.env)` (`MCP_OAUTH_SECRET`).
- **The tool wrappers** (`app/mcp/tools/rules.ts`): `CHECK_RULE_EDITS_INPUT` / `SAVE_RULE_EDITS_INPUT`
  (zod, strict, ≤ 30 edits, names ≤ 120 chars, patterns `{day, seat}`), `cleanRuleEdits` (NFC, collapse
  spaces), the refusal map to codes.
- **The ops** (`app/utils/ruleEdits.ts`): `pool`, `never`, `allowAgain`, `weekOff`, `weekOn`, `count`,
  `removeCount`, `cadence`, `balance`, `removePerson`, `notTogether`, `removeNotTogether`, `together`,
  `removeTogether`. An ADD needs one worship member with `voz` whose stored text names only them
  (`personToAdd`); a CHANGE or REMOVE takes the resolved member or a rule's exact stored text
  (`personToChange`). One card per person (`cardsOf` refuses two). `count` updates the one cap with the
  same pattern and op, refuses two. `balance exempt:false` sets `fairness: "none"`, which also clears a
  `"slack"`. Lines: pool lines with their effect (R13), then `ruleLines` («Se quita: «…»», «Regla: «…»
  → «…»», «Nueva regla: «…»»).
- **The app doors' pattern** (A-M3, e.g. `app/api/app/v1/admin/month-edits/save/route.ts`):
  `requireAppSession(request, { needs: "manager" })` first, content-editor → 403, then
  `freshAdminAccess` (one fresh access read; manager, not content-editor), `readJsonBody`, zod, a pure
  translation module, `jsonNoStore`.
- **Faces**: the planner roster's `photoUrl` through `appAvatarUrl` (`appServices.ts`).
- **Live data** (`get_solver_rules`, 2026-12-08): 11 in Líder Domingo, 0 in Líder Sábado, 6 in Soporte;
  11 person cards, 7 pairs, 1 group; no «Holgura», no duplicate cap, no person with two cards.

## Decisions

### D1. The phone is the second client of the chat's by-parts check and save — not of the web POST

The doors call `checkRuleEdits` / `saveRuleEdits` in process with the same token and id maker as the
chat. Why not the web's whole-document POST:

- **The POST refuses any `configVersion` but the server's** (`solverConfigWriteRequest.ts`). Every
  version bump would break every installed phone until a TestFlight update, and a phone build that
  serialised the document would have to carry the panel's whole serializer in Swift — a second writer of
  a destructive full-document contract.
- **By parts, the server owns the document.** The phone says «add Tony to Soporte»; the server applies it
  to the rules as they are NOW, through the lossless gate, judges it the way the v3 solver will, and
  words the lines Frank confirms. Another admin's change to an unrelated rule is kept, not overwritten.
- **The confirmation is the server's.** The token binds `{rev, edits, lines}`: what is saved is exactly
  what the sheet showed, on exactly the rules it was computed on.

### D2. Who: worship admins and super-admins, as the web panel

Each door's first statement is `requireAppSession(request, { needs: "manager" })`; content-editor →
`appForbiddenResponse()`; then `freshAdminAccess(session.sanityId)` (403/503 before any read). This is
the web panel's gate (`requireActiveManager`, content-editor excluded). The chat tools stay super-admin
only: that boundary (ADR-0083) is about an AGENT acting on a grant, not a person in their own app. The
save's `actorId` is `session.sanityId` (the document's `updatedBy`, as the web's).

### D3. Three doors

- `GET /api/app/v1/admin/rules` → the rules view (D4).
- `POST /api/app/v1/admin/rules/check` body `{ edits }` → the check answer (D5).
- `POST /api/app/v1/admin/rules/save` body `{ edits, token }` → the save answer (D5).

Bodies parse with the chat's own `CHECK_RULE_EDITS_INPUT` / `SAVE_RULE_EDITS_INPUT` (same limits, strict)
and go through `cleanRuleEdits` before anything, so the token binds what the server reads, exactly as
in the chat. A body over the limits or malformed → 400 `invalid_request` with the first path segment as
issue (A-M3's `invalidBody`). Every handler of the three routes is `withVerificationRunContext(<local
handler>)`, as the web rules POST is (ADR-0043's rule for every route that reaches a `*Commit` module,
even one that delivers nothing), and `appRulesDoor` joins `DELIVERY_CAPABLE_IMPORTS`
(`__fixtures__/deliveryCapableImports.ts`) as A-W5's `appSetlistEditDoor` did, so the scan sees the
routes. `dynamic = "force-dynamic"`, no cache (`jsonNoStore`). Any throw from a read in the GET or the
check → 503 `{ error: "unavailable" }` (nothing was written; the phone retries).

The doors share `app/utils/appRulesDoor.ts` (server-only: the guard steps after the first statement,
the token key, the calls) and the pure `app/utils/appRules.ts` (the view projection and the answer
translation). The key: `memberTokenKey(process.env)` (the token, the ids and the `pkey`s, D4); `ok: false` → 503
`{ error: "unavailable" }` from any of the three doors, nothing read beyond the guard.

### D4. The rules view (the GET, and `after` in a check answer)

One pure function `rulesView(config, roster, extras)` builds both. The GET's read is a new
`readRulesForApp(deps = defaultRuleEditsDeps())` exported from `solverConfigCommit.ts` — the module
ADR-0092's `solverConfigReadCoverage.test.ts` already lists as a rules reader, so the new read is inside
that scan rather than beside it. It reads the raw document, the rule-people roster and the planner
roster (the deps' own `loadRaw`, `peopleRoster`, `roster`, in parallel; any throw → 503). Then:

- absent → `{ present: false }` (the phone says the rules are created once on the web; nothing editable).
- `losslessRules(raw, people)` null → `{ present: true, editable: false, message: RULES_MESSAGE.lossy,
  view: rulesView(rulePeopleToNames(raw, people).config, …) }`: shown, not editable (the check would
  refuse every edit with the same message).
- otherwise `{ present: true, editable: true, rev, view }` with `view = rulesView(lossless, …)` and
  `extras.existing = judgeRuleEdits(stored, stored, roster, month).existing` (the problems Auto already
  has, never blocking). `rev` is the document's `_rev`: a revision tag, not a secret, so the phone can
  tell that a check ran on other rules than its base (D6g). It never appears in a sentence.

`view`:

- **Person keys.** Every person the view names carries `pkey`, an opaque, stable key: base64url of
  HMAC-SHA256(`memberTokenKey`, `"app-rule-person|" + who`) cut to 16 chars, where `who` is
  `"id:" + memberId` when the text's stored token is a member id (id mode: `rulePeopleToNames`' `back`
  map, which also covers a member no longer in Alabanza) or the text resolves to one worship member
  (`resolveRulePersonId`), else `"text:" + fold(text)` (an orphan in names mode). A `pkey` follows the
  MEMBER (or, for an orphan, the stored token), not the label: a rename, or the renumbering of
  «persona que ya no está en Alabanza (n)» labels (`labelIds`), keeps every key on its own card. It is
  not an id and cannot be turned back into one. The phone keys its draft by `pkey` (D6b) and takes the
  strings it SENDS from the current view at derivation time.
- `vocabulary`: the eleven patterns in `EXCLUSION_PATTERN_ORDER`, each `{ day, seat, code, label, pill }`
  (`code` for «Mostrar notación del solver»; `patternLabel`, `patternPill`) with `day`/`seat` in the wire words (the inverse of
  `wirePatternCode`, a total map over the eleven codes, test-pinned), and the three limit words with
  `CAP_OP_WORD`. The phone draws every place choice from this list; it composes no sentence (D9).
- `lists`: for each pool (`líder domingo`, `líder sábado`, `soporte`): `members` — every roster member
  the pool holds, `{ pkey, name, send, photo, fits, toggle }` (`fits` = `memberFitsPool`; a `fits: false`
  member is the web's Tipo-mismatch row); `candidates` — every worship member with the pool's Tipo,
  `{ pkey, name, send, photo, in, toggle }`; `outside: n` — ids the pool holds that the roster does not (shown
  as a count, never removable, as on the web). `toggle` is `true` or `{ why }`: the server's own verdict
  on whether the `pool` op can name this member — for an add, `resolveRulePersonId(send)` answers this
  member; for a remove, the `pool` op's in-pool match or that resolution does. Both come from one pure
  export of `ruleEdits.ts`, `poolNameVerdict(member, field, config, roster)`, built from the code the
  `pool` case already runs (no behaviour change). The web toggles by id and has no such case; a member
  whose name or alias is shared shows the row disabled with `why`.
- `voices`: every worship member with `voz` (the panel's `personNameOptions` set), `{ pkey, name, send,
  photo, card: boolean, addable: true } | { …, addable: false, why }` (`card` = some card has this
  `pkey`; the picker opens that card by `pkey`). `send` is the text an ADD op carries;
  `addable` is `personToAdd`'s own verdict run on the server for that member (so «use the full name» or
  «also names X» refusals show on the picker, not at check). `ruleEdits.ts` exports a pure
  `addableRulePerson(member, roster)` wrapping the existing private logic (no behaviour change). **`send`
  is exactly `personToAdd(...).text`** — the text a card created by that ADD stores — so a new card's
  `person` in the check's `after` reads as that text. The draft does not depend on it: keys are
  `pkey`s (test-pinned: a card storing `member_name` under a member with an alias has the voice's
  `pkey`).
- `cards`: per restriction, in stored order: `{ id, pkey, person, member: { name, photo } | null, canAdd,
  whyNot?, chips: [{ tone, text, notation, note? }], clauses, flags }`.
  - `person` is the stored text — the string every CHANGE/REMOVE op for this card carries.
  - `canAdd` = `person` passes `personToAdd`; otherwise `whyNot` is its refusal. A card that fails it
    can only lose clauses (the server refuses an add by parts). A CHANGE/REMOVE op for this card sends
    `person`; an ADD to it sends the voice's `send` (same `pkey`), which `personToAdd` resolves to the
    same member and `cardsOf` matches to this card by member.
  - `chips` = `restrictionChips(r)` verbatim.
  - `clauses`: `never: [pattern]`, `weeks: [{ week, pattern }]`, `counts: [{ pattern, limit, value } |
    { pattern, limit, minus }]`, `cadence: boolean`, `exempt: boolean`, `slack: number | null` (a
    `"slack"` fairness, shown struck). Patterns as `{ day, seat }` after `LEGACY_PATTERN_ALIASES`; a
    stored code outside the eleven (only an old document could hold one) makes the card `locked` with
    the sentence «Esta regla tiene un lugar que el iPhone no ofrece; cámbiala en la web.» A `locked`
    card (this, `twoCards`) is shown and cannot be changed or removed from the phone: its clauses have
    no key (D6b), so no op is ever derived for it. A card with `duplicateCounts` is locked for its
    counts only.
  - `flags`: `overlap` (`exactOverlapCardMessage` for the first role `exactCapOverlaps` reports on this
    card), `duplicateCounts` (two caps with the same pattern and op: card `locked` for counts, the
    server's «únelas en /admin» sentence), `twoCards` (another card names the same member: both
    `locked`, the server's «Dos reglas nombran a …» sentence), `nameIssue` (`cadenceNameChip`, moved
    from `MonthGenerator.tsx` to `ruleCopy.ts` as is, for a cadence card whose person does not resolve).
- `pairs`: `{ id, a: { pkey, send, name, photo }, b, pattern, sentence: RuleSentence, notation }` —
  `conflictSentence`, `conflictNotation`. `send` is the stored text.
- `groups`: `{ id, persons: [{ pkey, send, name, photo }], pattern, sentence, notation }` — `presenceSentence`,
  `presenceNotation`.
- `warnings`: `[{ kind, text, target }]` — `tipo` (one per mismatched pool member, target the pool),
  `cadenceOutside` (`CADENCE_OUTSIDE_SENTENCE`, target the card), `nameIssue`, `overlap`, `existing`
  (each `extras.existing` sentence, no target). The phone shows these; it computes none.

`name`/`photo` of a person come from the planner roster (`displayMemberName`, `appAvatarUrl`); a text
the roster does not resolve shows the text with no face. No member id is on the wire: people are
`send` strings for the ops, as in the chat, and `pkey`s for identity (members on the wire are never
ids, ADR-0062's rule for the editor). `readRulesForApp` returns views only, never the raw document or
the `back` map; ids stay inside the server.

### D5. The check and save answers

`RuleEditsPlan`'s `ok` shape gains `config: SolverConfig` (the edited rules, names; `applied.config`),
`roster` (the planner roster `plan` already read, so `after` needs no second read), `back` (the base's
label → stored token map from `rulePeopleToNames(raw, people)`, for the `after` view's `pkey`s) and
`items` (D5a). `checkRuleEdits`'s other callers ignore all four; no door returns `back`.

Check:
- refusal → `{ ok: false, code, message }` with the HTTP status of the plan (404 `absent`, 422 `lossy`
  and `edit`, 409 `changed`). The phone shows `message` verbatim.
- `lines` empty → `{ ok: true, unchanged: true, rev, noops, notes, existing }` (no token).
- otherwise `{ ok: true, unchanged: false, rev, items, noops, notes, existing, token, after }` with
  `token = ruleEditsToken(key, { rev, edits, lines }, now)` and `after = rulesView(plan.config, …)`
  (`plan.roster`, `extras.existing = plan.existing`, so the phone redraws from the server's words). `lines` itself is not sent:
  `items` carries every line's text.

Save (`saveRuleEdits` with `verify` = the chat's: token mismatch → the chat's NOT_CHECKED sentence
reworded for the app — «Estos cambios no son los que se revisaron, o las reglas cambiaron: revísalos
otra vez.» — expired → «La revisión venció: revísalos otra vez.»):
- `{ ok: true, saved: true, items }`, `{ ok: true, saved: false }` (unchanged), or `{ ok: false, code,
  message }` with codes `absent`, `lossy`, `edit`, `changed`, `not_the_checked`, `expired` (`expired` is
  `not_the_checked` whose message is the expiry one; the door distinguishes them by a second field on
  the outcome, below).
- A throw inside the write that is not a Content Lake conflict → 500 `{ error: "unknown" }`: the door
  cannot know whether the write landed (D6h). Any throw before the write (a read) is indistinguishable
  from the door's side; the door answers `unknown` for every throw after the token key was obtained.
  `saveRuleEdits` gains no try/catch of its own.

To tell `expired` from `not_the_checked` without parsing text, `verify` may return `{ code, message }`
— the save's refusal passes `code` through (`not_the_checked` default). The chat's wrapper keeps its
string answers (`verify` accepts both shapes; a string is `not_the_checked`).

#### D5a. Typed line items

`applyRuleEdits` builds `items: RuleLineItem[]` and derives `lines = items.map(lineText)` from them —
the existing strings, byte for byte (a test replays every existing `ruleEdits.test.ts` case and asserts
`lines` unchanged; the token binds `lines`):

- `{ kind: "pool", list, sign: "+" | "−", person, effect }` → `${list}: ${sign} ${person} (${effect})`
- `{ kind: "removed", text }` → `Se quita: «${text}»`
- `{ kind: "changed", person, before, after }` → `Regla: «${before}» → «${after}»` (`person` = the card's
  stored text, for the phone's label)
- `{ kind: "new", text }` → `Nueva regla: «${text}»`

### D6. The phone

#### D6a. Screens
As the UX doc: an Admin entry «Reglas del planeador» (static subtitle; no read on the Admin tab — the
amber subtitle of the UX doc would cost a read every visit), also linked from «Generar mes» («Ver
reglas»). R1 Inicio (Atención, Quién puede, Por persona, No coinciden, Cada semana), R2 lists, S1 person
sheet (+ S1a counts, S1b weeks), S2 pair, S3 group, P picker, S4 review, the bar.

#### D6b. The draft is a map of intents, keyed per clause
Not an op log, and not a whole-item target. Each key holds what the admin wants for one clause, and
every key kind has a value it takes when the thing is ABSENT from a base (a card, pair or group that
does not exist):

| Key | Values | Base value when absent |
| --- | --- | --- |
| `pool(list, pkey)` | in / out | out |
| `never(pkey, pattern)` | on / off | off |
| `week(pkey, week, pattern)` | on / off | off |
| `count(pkey, pattern, limit)` | `{value}` / `{minus}` / none | none |
| `cadence(pkey)` | on / off | off |
| `balance(pkey)` | exempt / none (a stored «Holgura» reads as its own base value, `slack`) | none |
| `pair(pkeyA, pkeyB, pattern)` (sorted) | present / absent | absent |
| `group(sorted pkeys, pattern)` | present / absent | absent |

There is no card-level key. A sheet's «Listo» writes the keys whose value differs from the base it was
opened on and DELETES the keys whose value equals that base (so editing back cancels). «Quitar todas
las reglas de Gaby» sets every clause key of the card AS THE SHEET SHOWED IT to off / none — the clauses
the admin saw, nothing else. Editing a pair or group is `absent` on the old key and `present` on the
new. Undo pops a snapshot of the map taken at each «Listo».

Why per clause: after the rules change underneath (D6g) the same map is compared with the NEW base,
and only the keys that still differ become ops. A whole-card target would re-create a card someone
else removed, or undo someone else's new clause on the same card; an op log could not drop what the
other admin already did, and would carry tick/untick pairs the server refuses (`pool` names one person
in `add` and `remove`).

#### D6c. Ops from the map (pure, `RulesDraft.ops(base:)`)
A key whose value equals its base value (the table's «absent» column when the card, pair or group is
not in the base) emits nothing. So a clause removal for a card that is gone, or a pair someone else
already removed, drops silently; it never reaches the server as a refusing op.

For the rest: removals first — `removeNotTogether` (with its pattern), `removeTogether` (with its
pattern), `allowAgain`, `weekOn`, `removeCount`; then one `pool` op per list with the net `add`/`remove`
(each name sorted); then additions — `never`, `weekOff`, `count`, `cadence`, `balance`, `notTogether`,
`together`. Inside a group, sorted by key. A `count` whose key exists in the base with another value is
ONE `count` (the server updates in place).

**`removePerson` is derived, never stored.** For each card of the CURRENT base the map touches: if the
card after the map's keys would have no clause (no never, no week, no count, cadence off, balance
none — `applyRuleEdits`' own emptiness test), that card's clause removals are replaced by one
`removePerson`. A clause another admin added since the sheet was opened is not in the map, so the card
is not empty and stays, with only the admin's own clauses removed.

**Strings come from the current base.** A CHANGE/REMOVE op sends the current card's `person` (or the
pair's / group's stored `send`s); an ADD sends the current `voices` entry's `send` for that `pkey`, and
a `pool` op the current list row's `send`. A key that must ADD but whose `pkey` has no addable voice (or
no toggleable row) in the current base — the person lost «Voz» or a name became shared after the
«Listo» — emits no op; the bar lists it as «No se puede aplicar: …» with the view's `why`, and «Quitar»
deletes the key. The function is pinned by the contract golden (Tests).

A map that nets to zero ops is never sent (the schema refuses an empty `edits`): the bar shows «Nada
que guardar» locally.

More than 30 ops → the sheet's «Listo» that would cross it is disabled with «Llegaste a 30 cambios:
guarda estos antes de seguir.»; at 25+ the bar says how many remain. If a rebase (D6g) makes the map
derive more than 30, nothing is sent: the bar says «Sobre las reglas nuevas tus cambios suman N; el
máximo es 30. Deshaz algunos.» and «Revisar y guardar» waits.

#### D6d. Check after every «Listo»
The phone sends the whole op list; «Revisando…» in the bar. One check in flight; a newer «Listo» cancels
the waiting answer (generation counter, as A-M3's `MonthEditController`). The answer:
- ok, changed → `after` replaces the drawn view; marks (rail, «Sin guardar», struck chips, «Se quita»)
  come from the map's keys, not from comparing sentences; the bar shows `items.count` and the first item.
- ok, unchanged → «Nada que guardar», the `noops` dimmed; button disabled.
- `edit` refusal right after a «Listo» → red strip with `message`, «Deshacer ese cambio» (pops the last
  snapshot) and «Abrir» on what that «Listo» touched. Button disabled until a check passes.
- `edit` refusal NOT right after a «Listo» (after a rebase, D6g, or a reread) → the strip shows
  `message` and offers «Deshacer el último cambio» and «Descartar todos mis cambios»; it names no step,
  because none is known to be the cause (the message names the person or rule).
- `changed` / rev mismatch → D6g (its message, worded for the chat, is never shown). `absent` /
  `lossy` → the screen rereads and shows the read's state.
- network failure → amber «No se pudo revisar» · «Intentar de nuevo»; editing continues.

#### D6e. S4 «Guardar reglas»
Shows the last ok answer: «LISTAS» (pool items with their effect), «REGLAS» (new / removed / changed,
labels from `kind`, texts verbatim), «YA ESTABA ASÍ», «AVISOS» (`notes`), «PROBLEMAS QUE LAS REGLAS YA
TENÍAN» (`existing`, not blocking), «A nadie se le avisa. Valen desde el próximo Auto. Si hay una
propuesta de mes sin crear, hay que generarla de nuevo: se hizo con las reglas de antes.» (the chat's
PROPOSAL_NOTE; `apply_schedule` refuses such a proposal, `applySchedule.ts`). Opening S4 with
an answer older than 25 minutes re-checks first. «Guardar reglas» sends `{ edits: the same ops, token }`
— the very array the shown answer was computed from (kept beside the answer, never re-derived). The
sheet cannot be dismissed while saving.

#### D6f. Save outcomes
- saved → toast «Reglas guardadas», the map cleared, the view reread.
- unchanged → «Ya estaba así», map cleared, reread.
- `edit` → red strip in S4 with the message; «Seguir editando».
- `expired` → re-check silently; if the new `items` equal the shown ones, S4 stays with the new token
  and Frank taps again; otherwise S4 redraws with «La revisión venció y algo cambió.»
- `not_the_checked` / `changed` → D6g.
- `unknown` / network failure → D6h.

#### D6g. The rules changed underneath
Reread (GET), keep the map, compare it with the new base (D6c), re-check, and show «Las reglas
cambiaron mientras editabas. Repetimos tus cambios sobre las nuevas: revísalos otra vez.» with
«Revisar de nuevo» / «Descartar mis cambios». Keys now equal to the new base drop out silently (someone
already did it, or the thing they changed is gone — D6c). A key that still differs but the server
refuses (e.g. an add for a person who lost «Voz» meanwhile) shows as D6d's not-after-a-«Listo»
refusal. A check answer whose `rev` differs from the base the map was compared with triggers the same
path before its answer is drawn — at most ONCE per user action: if the re-check's `rev` differs again,
the phone stops and shows «Las reglas están cambiando ahora mismo; intenta en un momento.» with
«Intentar de nuevo».

#### D6h. Unknown outcome
«No sabemos si se guardó.» · «Comprobar»: reread, compare the map with the new base. No op left → «Sí
se guardó.» and the map cleared. Ops left → re-check and S4 again (a save is one write: it landed whole
or not at all, so leftover ops mean it did not land). The map is never discarded on an unknown.

### D7. Leaving and refreshing
Leaving R1 with a non-empty map asks «¿Descartar los N cambios?». Pull to refresh with a map asks first
and then follows D6g. The map lives in the screen's controller only (no persistence across launches).

### D8. Docs, labels, logs
The doors log `[app-rules] check|save ms=… ops=… outcome=…` (no names). ADR-0084 addendum (the app is a
second client; the gate difference and why), ADR-0091 addendum (A-M4 doors), CLAUDE.md + the long form
(the solver rules' writer is also called by the app's doors), `docs/API_REFERENCE.md` (3 rows),
`docs/MOBILE.md`, `docs/UTILITIES_AND_COMPONENTS.md` (`appRules`, `appRulesDoor`, `addableRulePerson`,
`RuleLineItem`).

### D9. Differences from the web and from the UX doc

From the web (ops cannot express): set or change a «Holgura» value (only «Quitar»); move a card to
another person (remove and add); two counts with the same place and limit on one card, and editing the
counts of a card that already has such a pair; adding to the card of someone without «Voz» or whose name
does not resolve (removing works); editing a pair or group in place (it becomes remove + add: new id,
end of its list, two lines); removing one of two IDENTICAL pairs or groups (the server refuses «varias
reglas»; the web can); removing a stored week above 5 or a group above 12 (outside the ops' bounds; only
an old document could hold one); any op on a person with two cards; ticking or unticking a list member
whose name or alias is shared (`toggle.why`; the web toggles by id); more than 30 changes per save;
removing from a list someone no longer in Alabanza (the web cannot either); changing or removing a
`locked` card (D4), and removing whole a card with `duplicateCounts` (its counts have no keys, so it
never derives empty); a rule whose stored person text is not NFC or has doubled spaces cannot be named
after `cleanRuleEdits` (only an old document could hold one). And the phone REFUSES more than the web:
a change that adds a problem Auto would refuse, or two counts no month can satisfy, is refused by the
check (`judgeRuleEdits`), while the web POST refuses only exact overlaps. None of the gaps exists in the
live data (2026-12-08). Deliberate: plain words for sections (UX §13 item 8), one card per
person, an emptied card is removed, server ranges (0–31, menos 0–5), a group capped at 12 on screen
(the server's limit), the lists never read-only (the web locks them inside «Generar mes» only when every
month of its horizon is registered; this screen has no horizon, so R2 carries the UX doc's static
footnote «Un mes que ya tiene guardado su registro de equidad conserva sus listas como estaban.»; the
server's note under «AVISOS» covers only «Fuera del balance» and «Mes por medio»).

Server sentences worded for the chat: the phone shows refusals verbatim, so it never sends an op that
reaches one — it always sends a `pattern` on `removeNotTogether`/`removeTogether` (no «di en qué lugar
(pattern)»), exactly one of `value`/`relative` (no «(value)… (relative)»), and derives `removePerson`
for an emptied card (no «quítala con removePerson» note); the `changed` message is never shown (D6d).

From the UX doc: no sentence is composed on the phone — the «SE LEE ASÍ» / «ASÍ QUEDA» previews are
dropped; a sheet shows its choices with the vocabulary's labels, and the card's new chips appear on R1
from the check's `after` a moment after «Listo». (A Swift copy of `ruleCopy.ts` would be a second
wording of every rule; ruleCopy is the ONE.) The Admin entry's subtitle is static. The duplicate-pair
check in S2 compares keys locally («Esa regla ya existe»).

## Proof

No agent writes the rules on dev or production (`preview` writes the real dataset; agents make no live
writes on dev in this project). The server half is proven by the door tests and the contract golden.
The first live write is Frank's own, on TestFlight, after the release: every write shows its lines in
«Guardar reglas» first, and is undone from the same screen.

## What is NOT protected, said plainly

- A worship admin can now change the rules from the phone; they could already from the web.
- The phone's `send` names come from the read; if a member is renamed between read and check, an op
  naming the old text fails with the server's refusal: the server resolves names on its own fresh
  read. The phone's draft keys are `pkey`s (D4), so a rename or the renumbering of «persona que ya no
  está en Alabanza (n)» labels (`labelIds`) never moves a draft key onto another person's card.
- In names mode an orphan's `pkey` is its folded text: two orphan cards with the same folded text would
  share a key, but `cardsOf` already refuses that pair (`twoCards`, locked).
- A chat token and an app token are the same kind (same labels and key): a token from either check is
  valid at either save for the same edits on the same rules. Both doors re-authorize the caller first,
  and a token only lets its holder save exactly what anyone with check access could have checked.
- Notes that never block (registered months keep their flags) are shown, not enforced.

## Tests

- `ruleEdits.test.ts`: `items` → `lines` equality over every existing case; one case per kind.
- `appRules.test.ts` (pure): `pkey` stability (rename, id-mode relabel, names-mode orphan); the inverse pattern map over the eleven codes and the legacy aliases;
  `rulesView` on a fixture built from the live shape (pools with a mismatch and an outside id, a slack
  card, an orphan text, two cards for one person, a duplicate cap, a cadence name issue); `addable`
  verdicts (ambiguous name, no `voz`, alias collision); the answer translation of every plan outcome.
- Door tests (A-M3's style, deps mocked): guard order (401, content-editor 403, fresh-access 403/503
  before any read), 400 on a bad body, 503 without the key, check → token binds `{rev, edits, lines}`
  (save with the same token passes `verify`; one changed edit fails), save outcomes including `expired`
  and `unknown` on a non-conflict throw, `actorId` = the session's member.
- `appAuthStatic.test.ts` picks the three routes up (first statement inside the wrapped handler);
  `serviceCommitCallers.test.ts`'s `solverConfigCommit` callers list gains `appRulesDoor`;
  `solverConfigReadCoverage.test.ts` needs no new entry (the read lives in `solverConfigCommit.ts`);
  the run-context scan covers the three routes through `appRulesDoor`.
- Contract golden `native/contract/rules-bodies.json`: check and save bodies for a map covering every
  key kind (asserted on the TS side by parsing with `CHECK_RULE_EDITS_INPUT` / `SAVE_RULE_EDITS_INPUT`
  and, for the derived order, by `applyRuleEdits` on a fixture base giving the golden's `lines`), plus
  sample answers (view, check ok, unchanged, refusals, save) decoded on the Swift side.
- XCTests `RulesDraftTests`: ops derivation (each key kind, base-equal keys drop, `card` absent
  suppresses, one pool op per list, sort order, the 30 cap), undo, rebase onto a changed base (a key
  someone else already applied drops; a removed card's clause removal stays an op), the state machine
  (in-flight generation, refusal after a «Listo» vs after a rebase, unchanged, rev mismatch → reread at
  most once, expired, unknown → «Comprobar»). Rebase cases: a clause removal for a card another admin
  deleted drops (no op); a clause another admin added to a card whose clauses the map turns all off
  survives (clause ops, no `removePerson`); a card the map empties against the current base becomes
  one `removePerson`; a member renamed between «Listo» and the rebase keeps the key (the op sends the
  new `person`); two orphan cards in id mode, the lower-sorted one removed and the outcome unknown, the
  survivor relabelled: the key does not land on the survivor; an ADD key whose person lost «Voz» emits
  no op and is listed; zero ops → no request; > 30 after a rebase → no request.

## Docs in the same delivery

D8's list, `docs/SECRETS.md` (`MCP_OAUTH_SECRET`: rotating it also voids pending phone rule checks and
changes every `pkey` — a phone with a draft rereads and its keys no longer match: an OFF key equals the
absent base and drops, an ON key stays listed as «No se puede aplicar» until «Quitar» (correction found in
the code review, 2026-12-08); without it all three doors answer 503), the header of
`app/mcp/rules/ruleTokens.ts` (`rev` now also reaches the app's answers, never a sentence or the
chat's text), the spec's status line, and the review log beside this
file.

## Post-approval amendments (adopted from the approving rounds' non-blocking notes; NOT reviewed)

- **A1. Tests wording.** Drop «`card` absent suppresses» (there is no card key) and «a removed card's
  clause removal stays an op»: per D6c, a clause removal for a card absent from the CURRENT base drops.
- **A2. The base a sheet is opened on** is the last GET view (the stored rules the map is compared
  with), never a check's `after`. A sheet shows base + map; its «Listo» compares each key with the GET
  base. After a D6g reread the new GET view is the base.
- **A3. Orphan `pkey` fold** is `cardsOf`'s own criterion: trim + lower case (`names` in `ruleEdits.ts`),
  not the accent-stripping `fold`. Pinned in `appRules.test.ts` («José» and «Jose» orphans differ).
- **A4. `twoCards`** is computed with `cardsOf`'s predicate (for each card, the cards whose text names
  the same member by `rulePersonNamesMember`, or the same exact text for an orphan), not by `pkey`
  equality.
- **A5. Pairs and groups whose stored pattern is outside the eleven** are `locked` like such cards: no
  keys, no ops, shown with the same «cámbiala en la web» sentence.
- **A6. A list row's `send`** is the text `poolNameVerdict` settles on: the display name when it
  resolves to this member, else `member_name` when that does; otherwise `toggle.why`.
- **A7. Keyless clauses.** Each card carries `keyless: boolean` — it holds a clause the phone has no key
  for (a stored week above 5, a duplicate count, anything a later server adds). D6c never derives
  `removePerson` for a `keyless` card; «Quitar todas las reglas» is not offered on it. An already-empty
  card (the chat can leave one) has nothing to key: the phone cannot remove it (added to D9).
- **A8. Status codes from check and save.** 401 → the app's usual signed-out path; 403 → «Ya no tienes
  permiso para cambiar las reglas.» and the screen becomes read-only; 400 → «No se pudo revisar este
  cambio.» with «Deshacer el último cambio» / «Descartar mis cambios»; 503 → D6d's network branch.
  «Todos» in a list may not make one `pool` op name more than 40 people in `add` or `remove`
  (`rules.ts` limit): the R2 «Listo» is disabled with «Como máximo 40 a la vez en una lista.»
- **A9. S2 / S3 on a rule naming a person who is not addable** (no «Voz», shared name, orphan) offer
  only «Quitar esta regla»; the in-place edit (removal + add) is not offered, so a save can never delete
  such a rule while meaning to edit it.
- **A10. `after` carries no `existing`.** The «Auto ya tiene este problema» warnings stay the GET base's
  until a save rereads; the check's `existing` shows in S4 as before.
- **A11. One silent reread on an `edit` refusal.** Before showing a refusal strip, if no reread has run
  since the last «Listo», the phone GETs once: a changed `rev` → D6g; the same `rev` but a different
  view (a rename or a lost «Voz» moves no `rev`) → re-derive with the new strings and re-check once.
  Only then is the strip shown.
- **A12. D9, from the UX doc:** after a rebase, keys equal to the new base drop silently (the intent is
  already met), so «repetimos tus N cambios» counts what remains. Also added to D9's web list: an
  already-empty card cannot be removed from the phone.
- **A13. `present: false` copy:** «Todavía no hay reglas guardadas.» (the rules POST never creates the
  document; `RULES_MESSAGE.absent` is the chat's and is not shown).
- **A14. Refusal codes.** `verify` may return `string | { code: "not_the_checked" | "expired", message }`
  (a string is `not_the_checked`); `RuleEditsRefusal.code` gains `expired`; `rules.ts`'s `CODE` maps it
  to `invalid_request` and the chat's text is unchanged. The door reads `code`, never the message. Non-
  scope's «`plan` keeps its behaviour» also covers its four new return fields (`config`, `roster`,
  `back`, `items`).
- **A15. CLAUDE.md / project-rules:** the `solverConfig` bullet's «every reader goes through
  `solverConfigGetBody`» gains «or, for the app's rules view, `readRulesForApp` through `losslessRules`
  as `plan` does».
- **A16. Rollback.** Additive: reverting removes the three doors and the phone's screen answers its
  load error; no data moves, no `--to-names` step (no rule person changes form).
- **A17. Proof addendum.** No agent holds an app session, so the GET and check doors are first
  exercised live by Frank's TestFlight build. Round 4's reviewer ran a no-op `check_rule_edits` through
  the chat (read-only, answered «no cambiaría nada»): the live document passes the lossless gate today,
  so the GET will answer `editable: true`.
- **A18. D2 put to Frank** (2026-12-08, decision card): admins and super-admins (recommended, web
  parity) or super-admins only. Built as recommended; if he picks the other, the check and save doors
  add a super-admin test after `freshAdminAccess` (the GET stays manager).
