# Native «Reglas del planeador» (A-M4)

Status: DRAFT (critical tier; adversarial review pending).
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
- **No change to the web panel, the rules POST, or the chat tools' wire and text.**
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
issue (A-M3's `invalidBody`). No door is wrapped in `withVerificationRunContext`: none sends mail.
`dynamic = "force-dynamic"`, no cache (`jsonNoStore`).

The doors share `app/utils/appRulesDoor.ts` (server-only: the guard steps after the first statement,
the reads, the token key) and the pure `app/utils/appRules.ts` (the view projection and the answer
translation). The key: `memberTokenKey(process.env)`; `ok: false` → 503 `{ error: "unavailable" }`,
nothing read for check/save beyond the guard.

### D4. The rules view (the GET, and `after` in a check answer)

One pure function `rulesView(config, roster, extras)` builds both. The GET reads the raw document, the
rule-people roster and the planner roster (`defaultRuleEditsDeps()`'s own `loadRaw`, `peopleRoster`,
`roster`, in parallel; any throw → 503). Then:

- absent → `{ present: false }` (the phone says the rules are created once on the web; nothing editable).
- `losslessRules(raw, people)` null → `{ present: true, editable: false, message: RULES_MESSAGE.lossy,
  view: rulesView(rulePeopleToNames(raw, people).config, …) }`: shown, not editable (the check would
  refuse every edit with the same message).
- otherwise `{ present: true, editable: true, rev, view }` with `view = rulesView(lossless, …)` and
  `extras.existing = judgeRuleEdits(stored, stored, roster, month).existing` (the problems Auto already
  has, never blocking). `rev` is the document's `_rev`: a revision tag, not a secret, so the phone can
  tell that a check ran on other rules than its base (D6g). It never appears in a sentence.

`view`:

- `vocabulary`: the eleven patterns in `EXCLUSION_PATTERN_ORDER`, each `{ day, seat, label, pill }`
  (`patternLabel`, `patternPill`) with `day`/`seat` in the wire words (the inverse of
  `wirePatternCode`, a total map over the eleven codes, test-pinned), and the three limit words with
  `CAP_OP_WORD`. The phone draws every place choice from this list; it composes no sentence (D9).
- `lists`: for each pool (`líder domingo`, `líder sábado`, `soporte`): `members` — every roster member
  the pool holds, `{ name, send, photo, fits }` (`fits` = `memberFitsPool`; a `fits: false` member is the
  web's Tipo-mismatch row); `candidates` — every worship member with the pool's Tipo, `{ name, send,
  photo, in }`; `outside: n` — ids the pool holds that the roster does not (shown as a count, never
  removable, as on the web).
- `voices`: every worship member with `voz` (the panel's `personNameOptions` set), `{ name, send, photo,
  card: boolean, addable: true } | { …, addable: false, why }`. `send` is the text an ADD op carries;
  `addable` is `personToAdd`'s own verdict run on the server for that member (so «use the full name» or
  «also names X» refusals show on the picker, not at check). `ruleEdits.ts` exports a pure
  `addableRulePerson(member, roster)` wrapping the existing private logic (no behaviour change).
- `cards`: per restriction, in stored order: `{ id, person, member: { name, photo } | null, canAdd,
  whyNot?, chips: [{ tone, text, notation, note? }], clauses, flags }`.
  - `person` is the stored text — the string every CHANGE/REMOVE op for this card carries.
  - `canAdd` = `person` passes `personToAdd`; otherwise `whyNot` is its refusal. A card that fails it
    can only lose clauses (the server refuses an add by parts).
  - `chips` = `restrictionChips(r)` verbatim.
  - `clauses`: `never: [pattern]`, `weeks: [{ week, pattern }]`, `counts: [{ pattern, limit, value } |
    { pattern, limit, minus }]`, `cadence: boolean`, `exempt: boolean`, `slack: number | null` (a
    `"slack"` fairness, shown struck). Patterns as `{ day, seat }` after `LEGACY_PATTERN_ALIASES`; a
    stored code outside the eleven (only an old document could hold one) makes the card `locked` with
    the sentence «Esta regla tiene un lugar que el iPhone no ofrece; cámbiala en la web.»
  - `flags`: `overlap` (`exactOverlapCardMessage` for the first role `exactCapOverlaps` reports on this
    card), `duplicateCounts` (two caps with the same pattern and op: card `locked` for counts, the
    server's «únelas en /admin» sentence), `twoCards` (another card names the same member: both
    `locked`, the server's «Dos reglas nombran a …» sentence), `nameIssue` (`cadenceNameChip`, moved
    from `MonthGenerator.tsx` to `ruleCopy.ts` as is, for a cadence card whose person does not resolve).
- `pairs`: `{ id, a: { send, name, photo }, b, pattern, sentence: RuleSentence, notation }` —
  `conflictSentence`, `conflictNotation`. `send` is the stored text.
- `groups`: `{ id, persons: [{ send, name, photo }], pattern, sentence, notation }` — `presenceSentence`,
  `presenceNotation`.
- `warnings`: `[{ kind, text, target }]` — `tipo` (one per mismatched pool member, target the pool),
  `cadenceOutside` (`CADENCE_OUTSIDE_SENTENCE`, target the card), `nameIssue`, `overlap`, `existing`
  (each `extras.existing` sentence, no target). The phone shows these; it computes none.

`name`/`photo` of a person come from the planner roster (`displayMemberName`, `appAvatarUrl`); a text
the roster does not resolve shows the text with no face. No member id is on the wire: people are
`send` strings, as in the chat (members on the wire are never ids, ADR-0062's rule for the editor).

### D5. The check and save answers

`RuleEditsPlan`'s `ok` shape gains `config: SolverConfig` (the edited rules, names; `applied.config`),
`roster` (the planner roster `plan` already read, so `after` needs no second read) and `items` (D5a).
`checkRuleEdits`'s other callers ignore all three.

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
Not an op log, and not a whole-item target. Each key holds what the admin wants for one clause:

| Key | Value |
| --- | --- |
| `pool(list, send)` | in / out |
| `never(person, pattern)` | on / off |
| `week(person, week, pattern)` | on / off |
| `count(person, pattern, limit)` | `{value}` / `{minus}` / absent |
| `cadence(person)` | on / off |
| `balance(person)` | exempt / none |
| `card(person)` | absent (only this value: «Quitar todas las reglas») |
| `pair(a, b, pattern)` (a, b sorted) | present / absent |
| `group(sorted persons, pattern)` | present / absent |

A sheet's «Listo» writes the keys whose value differs from the base and DELETES the keys whose value
equals the base (so editing back cancels). A sheet that ends with no clause on a card writes only
`card(person) = absent` and deletes that person's clause keys (an empty card is never left behind; the
web's form refuses one too). Editing a pair or group is `absent` on the old key and `present` on the new.
Undo pops a snapshot of the map taken at each «Listo».

Why per clause: after the rules change underneath (D6g) the same map is compared with the NEW base,
and only the keys that still differ become ops. A whole-card target would re-create a card someone
else removed, or undo someone else's new clause on the same card; an op log could not drop what the
other admin already did, and would carry tick/untick pairs the server refuses (`pool` names one person
in `add` and `remove`).

#### D6c. Ops from the map (pure, `RulesDraft.ops(base:)`)
For each key whose value differs from `base`: removals first — `removeNotTogether` (with its pattern),
`removeTogether` (with its pattern), `allowAgain`, `weekOn`, `removeCount`, `removePerson`; then one
`pool` op per list with the net `add`/`remove` (each name sorted); then additions — `never`, `weekOff`,
`count`, `cadence`, `balance`, `notTogether`, `together`. Inside a group, sorted by key. A `count` whose
key exists in the base with another value is ONE `count` (the server updates in place). A
`card(person) = absent` emits `removePerson` and suppresses that person's other keys. A key that equals
the base emits nothing. People are the `send` strings of the view (D4). The function is pinned by the
contract golden (Tests).

More than 30 ops → the sheet's «Listo» that would cross it is disabled with «Llegaste a 30 cambios:
guarda estos antes de seguir.»; at 25+ the bar says how many remain.

#### D6d. Check after every «Listo»
The phone sends the whole op list; «Revisando…» in the bar. One check in flight; a newer «Listo» cancels
the waiting answer (generation counter, as A-M3's `MonthEditController`). The answer:
- ok, changed → `after` replaces the drawn view; marks (rail, «Sin guardar», struck chips, «Se quita»)
  come from the map's keys, not from comparing sentences; the bar shows `items.count` and the first item.
- ok, unchanged → «Nada que guardar», the `noops` dimmed; button disabled.
- `edit` refusal → red strip with `message`, «Deshacer ese cambio» (pops the last snapshot) and «Abrir»
  on what the last «Listo» touched. Button disabled until a check passes.
- `changed` / rev mismatch → D6g. `absent` / `lossy` → the screen rereads and shows the read's state.
- network failure → amber «No se pudo revisar» · «Intentar de nuevo»; editing continues.

#### D6e. S4 «Guardar reglas»
Shows the last ok answer: «LISTAS» (pool items with their effect), «REGLAS» (new / removed / changed,
labels from `kind`, texts verbatim), «YA ESTABA ASÍ», «AVISOS» (`notes`), «PROBLEMAS QUE LAS REGLAS YA
TENÍAN» (`existing`, not blocking), «A nadie se le avisa. Valen desde el próximo Auto.» Opening S4 with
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
«Revisar de nuevo» / «Descartar mis cambios». Keys now equal to the base drop out silently (someone
already did it); a key that no longer makes sense (a clause removal for a card that is gone) becomes an
op the server answers with a refusal or a «Ya estaba así», shown as such. A check answer whose `rev`
differs from the base the map was compared with triggers the same path before its answer is drawn.

#### D6h. Unknown outcome
«No sabemos si se guardó.» · «Comprobar»: reread, compare the map with the new base. No op left → «Sí
se guardó.» and the map cleared. Ops left → re-check and S4 again (if the save did land partly — it
cannot: one write — the leftover ops are what was not saved). The map is never discarded on an unknown.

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
end of its list, two lines); more than 30 changes per save; removing from a list someone no longer in
Alabanza (the web cannot either). Deliberate: plain words for sections (UX §13 item 8), one card per
person, an emptied card is removed, server ranges (0–31, menos 0–5), a group capped at 12 on screen
(the server's limit), the lists never read-only (the web locks them inside «Generar mes» only when every
month of its horizon is registered; this screen has no horizon — the server's own note about registered
months appears under «AVISOS»).

From the UX doc: no sentence is composed on the phone — the «SE LEE ASÍ» / «ASÍ QUEDA» previews are
dropped; a sheet shows its choices with the vocabulary's labels, and the card's new chips appear on R1
from the check's `after` a moment after «Listo». (A Swift copy of `ruleCopy.ts` would be a second
wording of every rule; ruleCopy is the ONE.) The Admin entry's subtitle is static. The duplicate-pair
check in S2 compares keys locally («Esa regla ya existe»).

## What is NOT protected, said plainly

- A worship admin can now change the rules from the phone; they could already from the web.
- The phone's `send` names come from the read; if a member is renamed between read and check, an op
  naming the old text fails with the server's refusal (never a write to the wrong person: the server
  resolves names on its own fresh read).
- A chat token and an app token are the same kind (same labels and key): a token from either check is
  valid at either save for the same edits on the same rules. Both doors re-authorize the caller first,
  and a token only lets its holder save exactly what anyone with check access could have checked.
- Notes that never block (registered months keep their flags) are shown, not enforced.

## Tests

- `ruleEdits.test.ts`: `items` → `lines` equality over every existing case; one case per kind.
- `appRules.test.ts` (pure): the inverse pattern map over the eleven codes and the legacy aliases;
  `rulesView` on a fixture built from the live shape (pools with a mismatch and an outside id, a slack
  card, an orphan text, two cards for one person, a duplicate cap, a cadence name issue); `addable`
  verdicts (ambiguous name, no `voz`, alias collision); the answer translation of every plan outcome.
- Door tests (A-M3's style, deps mocked): guard order (401, content-editor 403, fresh-access 403/503
  before any read), 400 on a bad body, 503 without the key, check → token binds `{rev, edits, lines}`
  (save with the same token passes `verify`; one changed edit fails), save outcomes including `expired`
  and `unknown` on a non-conflict throw, `actorId` = the session's member.
- `appAuthStatic.test.ts` picks the three routes up (first statement); `serviceCommitCallers.test.ts` /
  the rules-writer callers list gains the doors.
- Contract golden `native/contract/rules-bodies.json`: check and save bodies for a map covering every
  key kind (asserted on the TS side by parsing with `CHECK_RULE_EDITS_INPUT` / `SAVE_RULE_EDITS_INPUT`
  and, for the derived order, by `applyRuleEdits` on a fixture base giving the golden's `lines`), plus
  sample answers (view, check ok, unchanged, refusals, save) decoded on the Swift side.
- XCTests `RulesDraftTests`: ops derivation (each key kind, base-equal keys drop, `card` absent
  suppresses, one pool op per list, sort order, the 30 cap), undo, rebase onto a changed base (a key
  someone else already applied drops; a removed card's clause removal stays an op), the state machine
  (in-flight generation, refusal, unchanged, rev mismatch → reread, expired, unknown → «Comprobar»).

## Docs in the same delivery

D8's list, the spec's status line, and the review log beside this file.
