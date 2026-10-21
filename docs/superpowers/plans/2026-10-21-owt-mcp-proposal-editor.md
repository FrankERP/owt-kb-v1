# OWT MCP — an interactive editor for a month proposal (plan)

**Status:** APPROVED (critical tier) 2026-10-21: rounds 12 and 13 returned `APPROVED` on the same snapshot (sha256 `32bb32ca…7ff0`); review log `2026-10-21-owt-mcp-proposal-editor-review-log.md`. §8 holds the non-blocking notes of rounds 12–13 adopted AFTER the approval — un-reviewed, and they win where they differ from the body. Implementation of S2–S4 needs Frank's go-ahead. S1 (the read-only card) is in production (PR #159, `2744278b`).
**Requirement (Frank, 2026-10-21 00:05Z, verbatim):** «Es posible hacer que el mcp haga un elemento
interactivo donde yo pueda modificar el rol como yo quiera que quede una vez que me muestra la
propuesta y entonces lo puede carga y advertirme si algo no cuadra con las reglas o algo así?» —
and, offered a conversational `revise_proposal` or an interactive screen: «Sí, quiero una pantalla
interactiva» (00:06Z).
**Builds on:** P4 on solver v3 (ADR-0061, plan `2026-10-20-owt-mcp-p4-v3-solve-apply.md`, in
production as `78939c71`). This is the separate plan ADR-0061 Q1 promised for `revise_proposal`.
**Risk tier:** slices S2–S3 are **critical** (they produce the input of a production writer,
`apply_schedule`, and cross the mutation trust boundary: an edit arrives from a client and must be
judged on the server). S1 (a read-only screen) and S4 (the editor's front end, which only consumes
S2's tools) are **standard**. Only the critical slice goes through
`.agents/skills/adversarial-plan-review/` (§Review policy).

---

## 1. What Frank gets

1. He asks Claude (web, desktop or phone) to plan a month. `solve_month` answers as today **and**
   shows a card in the conversation: the month's new services, who sits where, and the unfilled
   seats.
2. «Editar» opens the card full screen. He taps a seat and sees the candidates for it in the
   planner's own order, with the planner's own badges («No disp.», «Sin declarar», «Ya asignado»).
   He places, clears or exchanges people. A choice the planner would refuse (wrong Tipo, the same
   person twice in a section) is refused on the spot with the planner's own sentence. A choice that
   breaks one of his rules (two people kept apart, a person excluded from a role or a week) asks
   «¿Asignar de todos modos?», exactly as `/admin` does (decision Q1 below).
3. «Revisar y guardar» stores his version as a new revision and, before he loads anything, says
   what does not add up **for the whole month**: caps (`≤`, `≥`, `==`), presence rules («al menos
   uno de … cada semana»), pairs, cadence, the protections («Un domingo al mes», «Domingos no
   seguidos», «Mínimo de voz», …), and how each person's total moved against the fairness
   fair share, plus a service left without a Lead or with empty seats. These are **warnings**,
   never refusals: the month is his. (A role or week exclusion is not a month warning: the per-edit
   gate asks about it at the moment of the pick, and the save refuses any one left unconfirmed.)
4. «Cargar» hands the newest revision to `apply_schedule` through the conversation, so the same
   confirmation the Claude app already asks for every destructive tool still stands between a tap
   and a production write (decision Q2).

What does not change: `apply_schedule`'s rules (D7: a date taken since the solve refuses the whole
call; nothing is ever overwritten), the fairness records (the edits move seats, not eligibility),
the 7-day expiry, and the bound rule set.

## 2. The decisions, and why

Each row names the alternative it rejects. The ADR (§7) carries the ones the code will not show.

| # | Decision | Rejected alternative | Why |
|---|---|---|---|
| E1 | **The server judges every edit; the screen only shows.** The screen holds a list of edits, never a board it trusts. Every check, and the save, sends the base handle plus the whole edit list; the server replays it from the stored proposal through the planner's gate and answers the resulting board | (a) Bundle the planner's gate into the screen and trust its verdict. (b) Let the screen send a finished board | (a) makes a second judge that drifts from the planner's and from the server's; (b) lets any client — or the model, through `revise_proposal` — write an unjudged board into a record `apply_schedule` will turn into services. Replaying edits is stateless (the route has no session, `app/api/mcp/route.ts`), deterministic, and testable without a browser |
| E2 | **A revision is a NEW proposal record** (`mcpProposal.<new handle>`) that copies the base's frozen confirm entries, solve-time stored ids, rules revision, expiry, origin, principal, engine and months, mints its own `createdAt` and `requestId`, carries `parent` and `revision: n+1`, and gets **fresh `creationRequestId`s**. Creating it and marking the base `supersededBy` happen in ONE transaction (T2.2) | Mutate the base's payload in place (the pre-v3 design, which then needed an apply lease, `A14`/`proposal_busy`) | The payload is digest-bound and immutable (`proposalDocument.ts:1-20`, D10); keeping it so means `apply_schedule` needs no lease and no new write path (its only changes are E3's refusal, the waiver confirmation of Q1, and naming the revision it applied). Applied **one after another**, revisions of one solve cannot both land: once one created a service, every other finds that date taken and is refused **before** any record or create (`phase3Refusals`, `applySchedule.ts:248`; `observe.ts:100-133`). Applied **at the same time**, two lineages fall into ADR-0061's accepted interleave (identical frozen entries): the month can end up mixed from both, never duplicated (the create path's weekend lock and special identity coordinator, `roleCreateCommit.ts`). E3's fork refusal makes two live lineages of one solve impossible, so this needs two applies of a base and its successor racing, which E3's supersede refusal also narrows. Fresh request ids matter: `observeProposal` recognises a proposal's own creates by the receipt id of each draft's `creationRequestId` (`observe.ts:60-91`), so a child sharing the base's ids would claim the base's services as its own «ya creado», and a create with a reused id and a different body answers `409 idempotency_mismatch` (`roleCreateCommit.ts:11-13`) |
| E3 | **No forks, no revising a started apply, no applying a superseded proposal.** A save is refused when its base (a) is already superseded — naming the successor (`stale_revision`, `detail: "superseded"`); (b) has started applying, judged by `observeProposal` over a fresh roles read, receipts first (R-OBS, `observe.ts:3-6`), never by the `state` cache alone; (c) would fail apply's own D7 checks (a), (b) or (c) today, so Frank learns «hay que volver a generar el mes» before editing, not after; (d) fails `admitsProposal` (origin, principal, expiry; `proposalDocument.ts:279`). `apply_schedule` refuses a superseded proposal naming its successor | Allow these and let D7 sort it out | D7 keeps the data safe either way; these refusals keep Frank from losing his edits silently (applying the solver's original after editing, or a stale tab's sibling revision) and from editing a month that is half in `/admin` already. A base whose `state` lags its receipts falls to D7 at apply, and the edits are lost loudly (apply refuses), never silently |
| E4 | **Per-edit gate = the planner's own gate for each gesture**, against CURRENT members (a fresh pool read) and the proposal's BOUND rules (a changed rule set refuses, `rules_changed`, as apply does): **`place`** (a member from the candidate list into a seat) = the manual pick, `toggleCandidate`/`overrideCandidate` (`PlannerGrid.tsx:921-1010`) — C3 by absence from `rankCandidates` (`candidateRanking.ts:109`), C2 `blockedReason`, C4 `ruleBlockedReason`; **`move`** (a seated member to another seat) = the drag gate `evaluateMove` (`moveGate.ts:231`), which needs a source seat holding the member; **`clear`** = always allowed, as the planner allows removal; **`exchange`** (two seated members trade seats) = ONE judged unit: both are removed, then each placement is judged as a `place` on the board without either, so neither sees the other in its column (no spurious pair-rule C4); either refusal refuses the unit, and each C4 names its own member and rule. C1–C3 refuse; C4 asks (Q1) | Re-implement the checks for the connector; or judge `place` with `evaluateMove` | `evaluateMove` answers `unresolved` for a pick from the pool (`moveGate.ts:252`), so it cannot be the place gate. The pick's verdict AND the assembly of its inputs (`rankFor`, `PlannerGrid.tsx:850-866`) are inline in a client component, so both are **extracted** (T2.3) into a neutral module that `PlannerGrid` calls too — one definition, not a second judge. Sharing only the verdict is not enough: `rankCandidates` enforces no rule when `column` or `config` is missing and no week exclusion without the right `sundayDates` (`candidateRanking.ts:116-135`, `ruleEnforcement.ts:372`), and the solver cannot catch the miss, because exclusions are eligibility, not rule instances (`v3MonthSources.ts:128-146`), and a pinned ineligible person is accepted silently (`gcf_v3/owt_v3/facts.py:38`). So on the server those inputs are required, and a safety net re-checks the whole board after the replay (T2.2's invariant, T2.3) |
| E5 | **The whole-month check is a small checker of its own, `monthCheck.ts`, that judges the board against the rules AS WRITTEN**: every `<=`/`>=`/`==` count rule per person and month with the rule's own value (never clamped), presence («al menos uno de … cada semana»), pairs, «Mes por medio» cadence, **and the solver's built-in protections the team knows by name** («Un domingo al mes», «Un sábado al mes», «Domingos no seguidos», «Mínimo de voz», «Domingo cada dos meses», «Sábado de compensación», `v3Copy.ts:109-121`) — exactly what a hand edit breaks — each creatable weekend without a Lead, and each draft's voice seats against the solve's targets. Where the rule could not have been met (a `>=`/`==` above the person's availability), the line says so («pide 2; solo estaba disponible 1»). It reads the same rule objects the solve sent (`collectV3Rules`/`emitV3Rules`, `v3Rules.ts`) and the same eligibility as the solve (the proposal's frozen entries' months, `v3MonthSources.ts`) | (a) Send the board to solver v3 with every draft fixed and read its report (this plan's rounds 1–4). (b) Port the solver's model | (a) was tried on paper and failed four ways, all for one reason: the solver answers «what is the best achievable», not «does this board meet the rules as written». For a fixed service it clamps `>=`/`==` to the pinned availability (`gcf_v3/owt_v3/facts.py:46-57, 84-97`), skips `mandatory_lead` (`instances.py:93`) and `unfilled` (`report.py:92`), and sizes rows to the pins (`facts.py:32`), so removing Anel from one of two Sunday Leads under `Sun.Lead == 2` reports nothing. (b) would copy CP-SAT staging that a check does not need. **Drift guard, on BOTH sides (the `fixtures/fairness/golden.json` pattern, ADR-0050):** committed fixtures `fixtures/month-check/parity.json` — wire request + assignments + expected broken set (rule instances from `checker.py`'s `_instances` AND protection misses from its `_protections`, `checker.py:177`), in cases where `checker.py`'s semantics and ours coincide (no clamping in play, services not fixed) — are asserted by a `gcf_v3/tests` unittest against `checker.py`'s instance recomputation (through a small public wrapper that returns `(family, rule, scope)` tuples to the test only, so `check()`'s counts-only output, C5-17, is unchanged) AND by vitest against `monthCheck.ts`'s judging core. If the solver's semantics change and `checker.py` follows (the acceptance suite forces it), the Python test goes red until the fixture and the TypeScript core follow too. The two deliberate differences (no clamping; Lead and seats judged on every draft; a seated person counts whatever their eligibility) have their own hand-computed cases, never regenerated from output |
| E6 | **The month check runs on every check and every save** (a candidates-only call skips it and the ledger read), and the screen shows its lines live | Run it only on save | With no solver call the computation costs milliseconds; the call's cost is its reads (proposal, pool, rules, roles, ledger), measured against T4.4's budget. Frank sees «Anel: Lead 1 de 2» the moment he removes her, not after saving |
| E7 | **If the LEDGER read the month check needs fails, the revision is still saved**, marked «sin revisar», and the screen says so in its first line; the lines that need the ledger (fair share, «Mes por medio», «Domingo cada dos meses») are omitted, every other line is still judged. A failed pool, rules or roles read refuses the check and the save (T2.4), because without them neither the replay nor the safety net can run | Refuse to save on a ledger failure too | `apply_schedule` never depended on caps; refusing would make a ledger hiccup an outage of editing. The model, the screen and apply all repeat «sin revisar» |
| E8 | **The screen is an MCP App** (`@modelcontextprotocol/ext-apps` 2.0.x): `solve_month` and `revise_proposal` declare `_meta.ui.resourceUri = "ui://owt/proposal-editor"` (so the card follows a proposal into the chat; the screen itself saves only through the app-only `save_proposal_edits`, T2.5), the route serves that resource (`text/html;profile=mcp-app`), and the per-edit check is an app-only tool (`_meta.ui.visibility: ["app"]`) | An Artifact page, or a link to `/admin` | Frank asked for the screen *in* the conversation, after the proposal. MCP Apps is the official extension Claude renders on web, desktop and mobile for custom connectors; ext-apps 2.0.3 peers on `@modelcontextprotocol/server ^2` (the repo pins 2.1.0) and zod ^4.2 (4.3.6). An Artifact cannot call our server with Frank's OAuth grant; `/admin` already exists and is what he is trying not to open |
| E9 | **One self-contained HTML file, bundled at build time** (esbuild, the existing devDependency, pinned; React 19, the repo's own) and committed, with a vitest guard that rebuilds it and compares bytes | Load scripts from our origin; build only on Vercel | The app's sandbox blocks every external origin unless declared (`_meta.ui.csp`); inline needs no CSP entry and nothing new on `/api/*`. Committed + guarded keeps the gates (tsc, vitest, eslint) the whole truth, as `colour-inventory` does |
| E10 | **«Cargar» sends a message to the conversation** (`app.sendMessage`), and Claude calls `apply_schedule` | The screen calls `apply_schedule` directly | `apply_schedule` is declared destructive (I14) so the Claude app asks before running it; a call from inside an app's frame is not guaranteed that same prompt. The chat also shows apply's report, refusals and `next` exactly as today (decision Q2) |
| E11 | **Instruments and FOH are editable, judged by E4 only** | Leave them read-only | The solver never seats them (it plans voices), so the month check has nothing to say about them; the planner's manual pick does, and Frank edits them in `/admin` today |

## 3. Questions for Frank

- **Q1 — a seat that breaks one of your rules. DECIDED A (Frank, 2026-10-21 00:14Z).** (A) The screen
  asks «Esta asignación rompe la regla “…”. ¿Asignar de todos modos?» and, on yes, stores the waiver
  with every broken rule's wording (one or more), like `/admin`'s «Forzar»; the waiver is listed again before
  «Cargar». (B) Refused, as the pre-v3 design said; forcing stays in `/admin`.
  **What «Claude desde el chat nunca puede forzar» rests on, stated exactly** (Frank is told this
  wording): it covers the PER-SEAT rules — a role or week exclusion and a pair («no juntos») —
  which are the only ones anyone forces. The MONTH rules (caps `≤ ≥ ==`, presence, the
  protections, fair share, empty seats) are warnings for everyone, from the screen or from the chat:
  an edit asked for in the chat through `revise_proposal` can break them, and they are listed in
  that answer and on the screen before «Cargar», but `apply_schedule`'s permission prompt does NOT
  list them. Frank is told this before S2 starts and his acknowledgement is recorded in the review
  log. For the per-seat rules: (1) the force flag exists only on the app-only save (T2.5); the Claude app hides
  app-only tools from the model, but the server cannot tell who called, so this is the host's
  guarantee, not ours; (2) **ours**: `apply_schedule` refuses a proposal that carries waivers unless
  its call repeats every waiver's wording (`waivers` argument, matched exactly against the
  digest-bound payload), so a forced seat can never reach production without its rule appearing in
  the arguments of the destructive call, which the Claude app shows when it asks permission — and
  in the screen's «Cargar» step and the revise answer before that. If Frank has set the app to run
  `apply_schedule` without asking, (2) shows them only in the chat, and the docs say so. A waiver
  outlives a rename: it is dropped only when its seat no longer holds its member (T2.2), never
  because its rule stopped matching for a while, so a breach that comes back is still covered and
  still repeated at apply.
- **Q2 — «Cargar».** (A, recommended; the plan proceeds on it unless Frank says otherwise) Through the chat, so the Claude app asks before writing (E10).
  (B) Directly from the screen after its own «¿Cargar N servicios?» confirmation.

## 4. Slices and tasks

### S1 — a read-only proposal card (standard)

Proves the delivery path in production before anything critical depends on it. Dev cannot prove it:
claude.ai cannot reach dev through Vercel Deployment Protection (`docs/MCP.md`, «Adding the
connector»).

- T1.1 Dependencies: `@modelcontextprotocol/ext-apps@2.0.3` (exact); `esbuild` is already a devDependency (`^0.28.1`) and is pinned to its installed exact version. Check
  that `mcp-handler` 2.2.0 forwards `resources/list`/`resources/read` on the stateless route and
  that the route's auth gate covers them (it gates every request before the server sees it,
  `route.ts:1-30`); a route test asserts an unauthenticated `resources/read` is a 401 and an
  authenticated one returns the HTML with `text/html;profile=mcp-app`.
- T1.2 `app/mcp/app/` (new): `editor/` (the React source, presentational halves only, host theme
  variables, dark and light, safe-area insets, 44-pt targets, 16 px controls), `build.mjs`, and the
  committed `editorHtml.generated.ts`. Guard `mcpAppBundle.test.ts`: rebuilding yields the
  committed bytes; the HTML references no external origin.
- T1.3 `solve_month` gains `_meta.ui.resourceUri`. **S1 as implemented (2026-10-21):** the
  read-only card reads `solve_month`'s EXISTING name-only `structuredContent` (no new wire data, so
  key hygiene is untouched); the `board` below, with member tokens, ships with S2/S4, where the
  screen first needs to name a member back to the server. Then: a `structuredContent.board` (services, seats
  by row with a member TOKEN and display name, unfilled seats, handle, revision, expiry).
  **Key hygiene (KH-1 and the P4 rule, `monthToolHygiene.test.ts`):** no member id, rule key or
  rules revision ever crosses the wire. A member crosses as an opaque token =
  HMAC-SHA256(`MCP_OAUTH_SECRET`, `"mcp-member-token|" + root + "|" + memberId`), truncated
  to 128 bits, where `root` is the lineage's first handle, stored digest-bound in every revision's
  header (T2.2) so no call walks the parent chain: stateless, per lineage, reversed on the server by
  recomputing it over the pool PLUS the board's seated ids (a seated member who left the pool can
  still be cleared).
  Reusing the OAuth secret under a distinct label is key separation, not key reuse; `docs/SECRETS.md`
  gains the new use (rotating the secret invalidates open screens only — they reload).
  `monthToolHygiene.test.ts` is extended to the board. Same I5 audit
  as P4 M17: seats name seated members only; no pool list. A size guard keeps the result far below
  the host's ~150 k-character limit (40 drafts measured).
- T1.4 Release (§Release) and **Frank's look on his phone and on desktop**: the card renders, the
  theme follows the app, «Editar» goes full screen (the button is inert in S1).

### S2 — the revision record and the judge (critical)

- T2.1 **Fixtures first** (semantics first: E5's «rules as written» counts a seated person toward a
  pair or presence rule whoever they are; `checker.py` counts only people eligible for that seat,
  `checker.py:132-143`, and exclusions are eligibility in v3 — a third difference, so every case
  with a forced exclusion or an unavailable holder lives in `cases.json` as hand-computed, never in
  `parity.json`): `fixtures/month-check/parity.json`, built by
  `python gcf_v3/acceptance/month_check_fixtures.py` (committed with the fixture; it chains and
  solves `acceptance/world_realistic.json` and `smoke.json` with the existing acceptance tools and
  then APPLIES EDITS to the solved assignments — clear, place, add — and, because neither world
  holds a `>=` count rule (`world_realistic.json` has `==` and `<=` only, `smoke.json` none), ADDS
  one `>=` rule to a case's request before recomputing (`checker.py` is a pure function of request
  and assignments, so no re-solve is needed) — so that every family
  `checker.py` recomputes is broken in at least one case: count with `<=`, with `>=` and with `==`
  (values within availability, so no clamping), presence, pair, `mandatory_lead` on a non-fixed
  weekend, and every protection code `_protections` reports (`sunday_cap_exceeded`,
  `saturday_cap_exceeded`, `consecutive_sundays`, `voice_floor_missed`, `dl_floor_missed`,
  `compensation_missed`, `cadence_on_missed`, `cadence_off_led` — enumerated by name in both
  suites' coverage assertion) — and writes each case's wire request, assignments and the broken set from the new
  public wrapper in `checker.py`), plus `fixtures/month-check/cases.json`, hand-computed: a `>=` floor and an `==`
  exact each under-assigned by an edit, one above availability, a `<=` cap broken, a presence rule
  whose only holder was cleared, a pair, a «Mes por medio» break, a weekend whose Lead was cleared,
  an emptied BGV seat, and a fair-share case (seats received against share for a horizon month)
  computed by hand. Each case states the expected Spanish line.
  Every `cases.json` case whose semantics match `checker.py` (all but the clamping and fixed-service
  differences) is also run through the wrapper. `gcf_v3/tests/test_month_check_parity.py` asserts
  the wrapper reproduces every parity case, and BOTH suites assert that `parity.json` holds at
  least one broken instance of each family above, so the guard can never pass vacuously;
  because S2 touches `gcf_v3/**`, the gcf_v3 suite is a required gate for it (§5).
- T2.2 **The record contract** (`proposalDocument.ts`, `documentTypes.ts`,
  `sanity/schemas/mcpProposal.ts`):
  - Header gains `parent` (a handle), `revision` (integer ≥ 2) and `root` (the lineage's
    revision-1 handle, for T1.3's tokens), all three present on a revision and all absent on a
    solve's record, which reads as revision 1 and is its own root. `PROPOSAL_FIELDS` and the schema
    gain them (read-only in Studio, like the rest).
  - Payload **v2** = v1's `{entries, drafts, storedServiceIds}` plus `waivers: [{ key, sentence }]`
    (finding keys, defined below) and `baseline` (finding keys). A v2 payload goes with `parent` and
    `revision` present, and v1 with both absent; the parser refuses any other pairing, so the digest
    list is never ambiguous. Waivers live in the
    digest-bound payload, never in the mutable `state`. `parseProposal` accepts v1 (no waivers) and
    v2; `hasOnly` per version. (A v2 payload goes with all three header fields present.)
  - **Digest:** a v1 record keeps today's canonical list exactly (`proposalDigest`,
    `proposalDocument.ts:110-116`), so every record already in the dataset still verifies; a v2
    record's list appends `parent`, `revision` and `root`. Guard: a fixture of a record written by today's
    code verifies byte for byte; a v2 record with `parent`, `revision` or `root` altered reads as no record.
  - `state` gains `supersededBy` (a handle). `mergeState` keeps the STORED `supersededBy` over any
    incoming one and `stateText` serializes it (today it writes only two keys,
    `proposalDocument.ts:204`), so apply's `writeState` retries (`proposalStore.ts:84-105`) can
    never clear or replace it; test: apply's `writeState` after a concurrent supersede keeps it.
    `parseState` accepts it as optional. `app/utils/studioProtection.ts` (pinned to
    `PROPOSAL_FIELDS` by its test) gains the header fields.
  - Payload v2 also carries `checked: boolean` (false = «sin revisar», E7), so `apply_schedule`
    repeats it itself, and `saveId` (T2.5). v2's `hasOnly` = `{v, entries, drafts,
    storedServiceIds, waivers, baseline, checked, saveId}`.
  - **The save transaction:** ONE Sanity transaction = `create` the child + `patch` the base's
    `state` (adding `supersededBy`) under `ifRevisionId` of the base read that passed E3. On a
    revision conflict: re-read the base and re-judge E3 — superseded → refused naming the
    successor; started applying → refused; otherwise (only `state` facts unrelated to either moved)
    retry, at most `STATE_WRITE_RETRIES`. So a child never exists without its base marked, and a
    base is never marked without its child. E3(b) is judged again from a fresh roles read right
    before the transaction, because the month check in between takes seconds.
  - A base superseded while an apply of it was already running (a race E3 narrows but cannot
    close): `apply_schedule` lets a superseded proposal CONTINUE when its own observation shows it
    already created a service (`obs.created` non-empty, receipts first), so a half-created month is
    finished, not stranded; it refuses a superseded proposal that has created nothing. The child is
    refused by D7 (c) either way.
  - The transaction and every other `mcpProposal` read or write live in `proposalStore.ts`, the only
    module that touches the type.
  - **Findings, waivers and the baseline** (one invariant over the WHOLE board, on every check and
    every save — never only over edited columns, so a waiver can never vanish from a breach that
    is still there):
    - A **finding** is one rule breach on the board, keyed once: (column, seat, member, rule) for a
      per-seat rule (an exclusion, a week exclusion); (column, the two members, rule) for a pair
      rule — ONE finding however many of its seats are forced, and unchanged by an exchange inside
      the column. "rule" is the rule's IDENTITY, never its sentence (the sentence is display only)
      and never its config key: **its kind and ordinal in the bound config** (`restriction[i]`,
      `restriction[i].pattern[k]`, `restriction[i].week[j]`, `conflict[i]`) — stable because
      `rulesRev` is bound for the whole lineage, and name-free as KH-1 requires (C6 §5.13: config
      keys may spell first names and no code copies one; `monthToolHygiene.test.ts`). So two rules
      with the same wording stay two findings, and the payload stores no rule key.
    - **The source is a new exported pure function, `ruleFindings`, in `ruleEnforcement.ts`**, built
      on a STRUCTURED refactor of the private `blockingReasons` (`ruleEnforcement.ts:346`; today it
      returns deduplicated strings with no rule identity, `:358-361`) — the refactor makes it return
      `{ kind, ordinal, members, sentence }` items and `evaluate`, its other caller, keeps mapping
      them to the same first string it returns today: for each seat of a column, judged against the column WITHOUT that seat (as
      `reasonsFor` does, so a seated member is not self-exempted), it returns EVERY breach as
      `{ kind: "exclusion" | "week_exclusion" | "pair", ruleId, members, sentence }`. Not
      `ruleViolationsForColumn`: it keeps one reason per seat (`reasons.find(...)`,
      `ruleEnforcement.ts:540-551`) and returns strings that carry no rule identity. `evaluate`,
      `ruleViolationsForColumn` and the grid stay byte-unchanged, and their existing tests pin it.
    - **The finder's inputs are the gate's inputs, from ONE builder.** `blockingReasons` silently
      skips every week exclusion without the right `sundayDates` (`ruleEnforcement.ts:372`), so the
      finder is exposed to exactly the trap E4 hardens the gate against. On the server, the gate
      (`judgePick`'s and `evaluateMove`'s server wrappers), the finder and the safety net all take
      `(column, config, sundayDates)` from one function, `columnRuleInputs(board, columnId)` (T2.3),
      which refuses (`server_error`, fixed line) when the column, the bound config or a weekend's
      spine is missing or empty. No caller assembles them itself; a test greps the editor's modules
      for a direct `ruleFindings`/`rankCandidates`/`evaluateMove` call that bypasses it.
    - **Gate and finder must agree (cross-check).** When an edit's gate answers C4 naming rules for
      a member in a seat, each of those rules must be among the post-edit findings on that seat (in
      the diff, `baseline`, the waivers, or already on the base board), compared by `(kind,
      ordinal)`: the server wrappers read the gate's C4 rules as the refactored `blockingReasons`'
      structured items, never as its first sentence. If the gate saw a breach
      the finder cannot find, the save and the check are refused (`server_error`, fixed line: «no
      pude confirmar esta regla; no se guardó nada»): a judge that disagrees with itself never
      stores a seat silently. So a `force` with an empty diff is legal only when every rule its gate
      named is explained by `baseline`, a waiver or the base board, and the answer says which.
    - A **waiver** is a finding key Frank confirmed, with its sentence verbatim. Waivers are
      finding-level, not seat-level (`/admin`'s per-seat single reason, `ruleEnforcement.ts:540`,
      is not reused for the record; the grid is not changed): a pair forced from either side is one
      waiver, and forcing Beto next to an already-forced Anel confirms the one new pair finding.
    - `baseline` (payload v2) = the findings of the SOLVE's board, computed once when the first
      revision is made from a revision-1 record, and copied verbatim to every later revision.
    - **The invariant:** every finding is in `baseline` (a warning: the solver may break a soft
      pair to meet a floor, `gcf_v3/owt_v3/model.py:113-117`, and the TS rules may disagree on a
      weekend, `ruleEnforcement.ts:440-448`), or a waiver, or already on the BASE board judged
      fresh in this call (a breach no edit made — a rename or a deactivation since the solve:
      a warning, «apareció sin que editaras: …», never a refusal, so a lineage is never stuck), or
      confirmed by `force` in this very call; anything else refuses the save. **What `force` confirms is the board diff**: the
      findings an edit creates that are in neither `baseline` nor the waivers, computed by the
      finder before and after the edit over the whole board. The C4 prompt (and the check tool's
      answer when the pick gate says clean but the diff is not empty, e.g. an exchange across
      columns) lists exactly those, every one, so Frank confirms everything he creates and nothing
      else. Re-forcing a seat whose breach is in `baseline` has an empty diff: nothing is stored
      and the breach stays listed as a solver warning before «Cargar» (the answer says so). A
      waiver is dropped only when its SEAT no longer holds it: for a per-seat finding, its
      (`localId`, row, member) is no longer seated; for a pair, the two members no longer sit
      together in that column. A waiver whose seat still holds but whose finding has gone dormant
      (a rename made its rule resolve to nobody) is KEPT and listed as «sin efecto por ahora», so a
      breach that comes back is still covered; the answer says which waivers were dropped and why.
      Rules are bound (`rulesRev` fixed across a lineage), so a breach that is still there keeps
      its key and its waiver.
    - So the waivers apply must hear repeated are exactly the stored set (dormant ones included).
    - **What `force` carries:** the finding keys the check showed Frank (`confirms`), not a bare
      boolean. The save recomputes the diff from fresh reads; if it differs from `confirms`
      (member data changed between check and save), the save is refused (`stale_check`) and answers
      the new diff, so Frank confirms what is actually stored, never more or less.
  - Revision cap: a save whose child would be `revision` 31 is refused (`revision_limit`); with
    forks refused (E3) the lineage is a chain, so `revision` is its length.
- T2.3 `app/mcp/monthProposals/revise.ts` (neutral): `replayEdits(proposal, edits, members, rules,
  fresh)` → `{ board, verdicts[], waivers, refusal? }`. Members in edits are T1.3's tokens from the
  screen; `revise_proposal` (model-visible) names a member by display name, resolved against the
  worship audience (`normalizeMinistries(m.ministries).includes("worship")`) plus the board's
  seated members, an ambiguous or unknown name refused with the candidates' display names — that
  same filtered set, so a refusal never names a kids-only member (I5). Rules cross only
  as sentences and `(kind, ordinal)`. Edits are `place {service, row, member,
  force?}`, `move {from: seat, to: seat, force?}`, `clear {service, row, member}`, `exchange {a:
  seat, b: seat, force?}`; at most 200 per call. Each edit is judged by its E4 gate on the board as
  the previous edits left it; the first refusal stops the replay and names the edit by index. Plus
  R10 (a service no longer creatable is refused) and R14 (the per-cell cap) from the pre-v3 plan.
  Three extractions it needs, all pure and server-safe (a server module may never call a value from
  a `"use client"` module, ADR-0028, `clientBoundary.test.ts`):
  1. `withUpdatedCell`, today in `PlannerGrid.tsx` and imported back by `moveOccupant.ts:24`, moves
     to a neutral module that both keep importing.
  2. **`judgePick`** = the whole of `rankFor` (`PlannerGrid.tsx:850-866`) plus the verdict half of
     `toggleCandidate`/`overrideCandidate` (`:921-1010`): from (board, row, column, members,
     window roles, config) it assembles `seatDefForRow`, `assignedForColumn`, the column, the
     Sunday spine exactly as `MonthGenerator` wires `sundayDatesForColumn` through
     `ruleContextForTarget` (`serviceRuleContext.ts:75`; trailing Saturday and the second month of
     a 2-month horizon included), calls `rankCandidates`, and answers refused (C2/C3) / prompt (C4,
     with the pre-built override) / clean. It moves to a neutral module, and **`PlannerGrid` is
     changed to call it** for both its candidate list and its pick, so the grid and the connector
     share one definition of inputs and verdict. `judgePick` keeps the grid's contract (`config`
     optional, absent = no rules, `PlannerGrid.tsx:296`); a SERVER wrapper takes `column`,
     `config` and the spine from `columnRuleInputs` (5) and never judges with one missing. The
     grid's existing tests stay green unchanged.
  3. `draftsToCells`, the inverse of `cellsToDrafts` (`plannerModel.ts:1840`) over
     `buildRows`/`buildColumns`, because the stored payload holds drafts, not cells. Guard:
     `cellsToDrafts(draftsToCells(d))` equals `d` for every draft of the recorded boards, seats in
     order.
  4. `moveOccupant.ts` drops its `"use client"` (it imports nothing client-only once (1) lands) and
     performs `move` and each half of `exchange`, so a move has one definition (DD10).
  5. **`columnRuleInputs(board, columnId)`** (server, neutral): the ONE source of `(column, config,
     sundayDates)` for every rule judgment the editor makes — `judgePick`'s server wrapper,
     `evaluateMove`'s server wrapper (whose `sundayDatesForColumn` is optional in the grid,
     `moveGate.ts:312`, and REQUIRED here), the finder and the safety net. The spine comes from
     `ruleContextForTarget` exactly as `MonthGenerator` wires it (weekend: required, non-empty;
     special: `[]`), the config is the bound one. Missing anything → `server_error`.
  **Safety net after the replay:** the T2.2 invariant over the whole board. It catches a gate whose
  inputs were wrong, independently of the gate, and `check_proposal_edits` runs it too, so the
  screen shows forced seats and baseline warnings before any save.
- T2.4 `monthCheck.ts` (neutral, pure), in two layers so parity covers what production runs: a
  **judging core** over the WIRE shapes (services, per-service eligibility, emitted rules,
  assignments, people and prior — exactly what the parity fixtures hold: the protections need
  `people`' cadence, exemptions, `dl_since` and `prev_dl_leads`, and `prior`), and an **adapter**
  that IS the solve's own request builder: `buildV3SolveRequest` (`v3SolveRequest.ts:157`, the ONE
  v3 request builder, already run server-side by `planV3Month`) over the replayed board with every
  draft non-fixed — so services, eligibility, rules (`collectV3Rules`/`emitV3Rules` under the bound
  `rulesRev`), `people` (`buildV3People`, `computeRunCadence`) and `prior` (`buildV3Prior`) are the
  solve's, not re-assembled — plus the board's seats as the assignments and seat targets from
  `buildRows()`. A test asserts the adapter's wire equals `buildV3SolveRequest`'s for the same inputs,
  so parity covers what production runs. The fair-share and «Mes por medio» lines come from
  `computeFairnessLedger` (`fairnessLedger.ts:753`) through ONE shared assembly: the inputs
  `loadFairnessLedger` gathers today (`fairnessLedgerRead.ts:117-170`: records, the window's voice
  services through `toLedgerService`, members) are extracted into a function both the GET's loader
  and the month check call, and the single call that passes `balanceStart: FAIRNESS_BALANCE_START`
  moves with it, so the constant is still passed in exactly one place (the rule in CLAUDE.md and
  the long form is amended to name that function, §7). **Targets:** the fair-share line
  uses `target` = the month AFTER the horizon's last month (the ledger drops records at or after
  `target`, `fairnessLedger.ts:629-633`), over the stored records and roles before the horizon
  plus, for each horizon month, the frozen entry as its record and the month's stored services
  plus the board's drafts as its services; the «Mes por medio» lines use `target` = each solved
  month, as the solve did; fed with the frozen entries turned
  into `LogicalRecord`s by the same builder the fairness PUT path uses for a body, and the board's
  drafts as services (counted specials included as the solve counted them), over a fresh ledger
  read that carries `SANITY_API_READ_TOKEN` (fail closed, ADR-0050)
  (so cadence states may differ from the solve's, and the line says «según el registro de hoy»). Output = Spanish lines through `v3Copy.ts` (C6 U8: no rule
  key on the wire, a line or a log), grouped «Reglas del mes», «Servicios incompletos», and per
  person seats received against share (the ledger's own share, `fairnessLedger.ts`, never
  re-derived). No network, so no time budget. **Which failures do what (E7):** only the ledger
  read can end in «sin revisar» (the fair-share, «Mes por medio» and «Domingo cada dos meses»
  lines — every line that reads the ledger, `v3People.ts:146-147` — are then omitted and the
  revision is saved); a failed pool, rules or roles read refuses the check and the save, because
  without them neither the replay nor the safety net can run; and so does `collectV3Rules`
  answering `ok:false` (a rule's person no longer resolves), with its own lines, as Auto refuses. Uncounted specials are not month-checked, and the answer
  says so. A person seated while marked unavailable for that date is listed too (the planner only
  badges it at pick time).
- T2.5 Tools, one implementation behind three entries:
  - `check_proposal_edits` (app-only, read-only annotation): replay; answer the board, the
    verdicts and, when asked for one seat, its ranked candidates. **I5:** the listed candidates are
    filtered to the worship audience (`normalizeMinistries(m.ministries).includes("worship")`, as
    P4's M17 filters `warnings.unavailable`), while the gate still judges by id against the solver's
    pool; seated members are named under I5's seat exception; an id the replay cannot place is
    refused with one collapsed sentence that never confirms a kids-only id exists (pre-v3 R1).
    Stores nothing.
  - `save_proposal_edits` (app-only): E3's checks, replay, the month check, the T2.2 transaction,
    the sweep. Its edits may carry `force` (Q1-A) with `confirms` (T2.2): it confirms exactly the
    edit's board diff as waivers; it is refused only when the recomputed diff differs from
    `confirms` (`stale_check`, answering the new diff) or the gate and finder disagree
    (`server_error`); an empty diff stores nothing and is legal only when explained (T2.2).
  - `revise_proposal` (model-visible): the same save, with no `force` field in its schema; from the
    chat a rule block is refused and names the rule. **Its schema must never gain `force`**: a test
    asserts the registered input schema is strict and refuses an edit carrying `force`. The screen
    never calls it (T4.2); it exists for edits asked for in the chat. It still carries forward inherited waivers
    (T2.2), and its answer lists them.
  Neither save is destructive (each writes only a private record, like `solve_month`, I14). All
  three refuse unless the engine is v3, as `apply_schedule` does (D2), and all three apply
  `admitsProposal` (D10) before answering anything with names.
  **Time:** no solver call, so a save is reads + replay + check + one transaction, far inside the
  route's 60 s `maxDuration`.
  **Lost answer:** each save carries a client `saveId` stored in the child's payload; a retry whose
  base is superseded by a child with the same `saveId` returns that child as success, so the screen
  never mistakes its own save for a sibling tab's.
  **Replay limits:** a `place` of a member already in that same cell is refused with C1 (the grid's
  `toggleCandidate` would REMOVE them; the replay never toggles). A `place` into a row the column does not show (`rowAppliesTo`, as
  `evaluateMove` refuses, e.g. Coro on a Saturday) or outside `buildRows()` is refused, never
  accepted and then dropped by `cellsToDrafts` (E18). Only seats change: a child's drafts copy every
  non-seat field from the base (`localId`, `exists`, `isExisting`, `skipped`, `countsForFairness`,
  `service_name`, `atSolve`) and get fresh `creationRequestId`s; nothing is recomputed against
  fresh `existingRoles`. Waivers key on the kept `localId`.
  **Forcing:** the pick and move gates still decide WHETHER to ask (C4); what the prompt lists and
  `force` confirms is the board diff of T2.2 — every new finding, on every seat the edit touches,
  not only the first reason (which is all `ruleBlockedReason` and `evaluateMove`'s C4 carry,
  `moveGate.ts:333-340`). An `exchange` is one diff. A `force` whose diff is empty is accepted with
  no waiver only when every rule its gate named is in `baseline`, a waiver or the base board
  (T2.2's cross-check); otherwise it is refused.
  **The spine:** every judgment takes it from `columnRuleInputs` (T2.3 (5)): for a weekend, the
  Sunday spine as `ruleContextForTarget` gives it (required, non-empty); for a special, `[]`, as
  `MonthGenerator` passes (`serviceRuleContext.ts:75-102`, `MonthGenerator.tsx:5500`).
  **I5 sentence:** the collapsed sentence is used only for ids outside the worship audience; a
  worship member with the wrong Tipo gets the planner's own C3 sentence.
  `apply_schedule` gains: refuse a superseded proposal naming its successor (E3) unless it already
  created a service (T2.2), in which case its answer says it was superseded; refuse a proposal
  with waivers unless `waivers` repeats each one exactly (Q1, before any write): each item is
  `{ service, members, rule }` — the rule's sentence is BOUND (stored with the waiver in the
  digest-bound payload); the service label and the members' display names are LIVE, rendered by
  apply from its own fresh read exactly as its refusal lists them; one item per waiver — matched as a multiset after Unicode NFC, nothing else normalized, so
  two seats with the same sentence each need their own item and the permission prompt says who and
  where; a refusal for missing or different items gives the exact expected list, so the next call
  can repeat it (a member renamed between save and apply changes the name; the refusal says so); repeat
  «sin revisar» from the payload; and name the revision it applied.
- T2.6 Tests (vitest, the existing fake-store harness of `applySchedule.test.ts`): `judgePick`
  parity — the grid calls it, and the grid's pick tests stay green; replay cases where a week
  exclusion (a trailing Saturday, and a Sunday of the second month of a 2-month horizon), a role
  exclusion and a pair rule each produce C4, for `place` AND for `move`, each mutation-checked by
  dropping `column`, the spine and `config` in turn; each of those three forced (trailing Saturday,
  month-2 Sunday, role exclusion) asserts the STORED waiver and that apply without it is refused;
  the finder's spine is mutation-checked on its own (a finder fed a wrong or empty spine while the
  gate's is right → the cross-check refuses, nothing stored); `columnRuleInputs` refuses each
  missing input; the safety net refuses an unwaived violation planted past a stubbed gate; a force
  whose `confirms` differs from the recomputed diff → `stale_check` with the new diff; a waiver
  whose rule went dormant after a rename is kept and still demanded by apply, and comes back
  covered when the rename is reverted; `revise_proposal`'s ambiguous-name refusal never names a
  kids-only member; a token resolves for a seated member no longer in the pool; the adapter's wire
  equals `buildV3SolveRequest`'s;
  every T2.1 case through `monthCheck.ts`, and `monthCheckParity.test.ts`; force in revision 2,
  an unrelated `revise_proposal` edit in revision 3, the waiver is kept and an apply without
  `waivers` is refused; the same with a seat forced past TWO rules and the revision-3 edit in a
  different column (both waivers kept; apply without both refused); Anel and Beto each with
  `!in *.Lead` plus a `!with` pair on Lead, both forced into Lead (three findings, three waivers,
  apply needs all three); two rules with identical wording stay two findings; `evaluate`,
  `ruleViolationsForColumn` and the grid's tests unchanged; a member renamed after the solve
  produces a «apareció sin que editaras» warning and the save succeeds; two forced seats with a pair
  rule between them, forced in one call and across revisions (one pair finding, one waiver, the
  save succeeds); an exchange of a waived pair inside a column (still covered) and across columns
  (a diff the check tool offers to force); the grid's own behaviour unchanged (it does not use the
  record's waivers); replay of each edit kind, the
  exchange unit with a pair rule between the two members (no spurious C4); every refusal code; the
  save transaction under a conflict (base superseded meanwhile → refused naming the successor; an
  unrelated state fact → retried and saved); two saves on one base → exactly one child; apply after
  a sibling revision created a service → refused by D7 with nothing written; a superseded proposal
  → refused; waivers missing or altered in apply's call → refused before any write; fresh request
  ids per revision; v1 records parse and verify (fixture), v2 tampering reads as no record; I5 — a
  kids-only member with a worship Tipo is judged but never listed as a candidate; the route test for
  the three tools; `monthToolHygiene.test.ts` extended to `check_proposal_edits`,
  `save_proposal_edits`, `revise_proposal` and `solve_month`'s board (no config key, member id or
  rules revision in any text or `structuredContent`). Each new guard is mutation-checked once, as
  in P4.

### S3 — the editor's server contract is reviewed before S4 starts (critical)

The adversarial plan review covers §2 E1–E7 and S2 only. S1 and S4 are standard and rely on the
merge-range code review.

### S4 — the editing screen (standard)

- T4.1 Seat sheet: tap a seat → `check_proposal_edits` for its candidates → place / clear /
  exchange. Optimistic local board, replaced by the server's answer; a refusal reverts and shows
  the planner's sentence. Q1-A's confirm for C4.
- T4.2 «Revisar y guardar» → `save_proposal_edits` (never `revise_proposal`, T2.5); the warnings panel (month check, waivers,
  «sin revisar»); the new handle becomes the base.
- T4.3 «Cargar» → `app.sendMessage` with the handle, the revision and every waiver's wording
  verbatim, so Claude's `apply_schedule` call can repeat them (Q2-A, Q1).
- T4.4 Latency budget, measured on Frank's phone at release: a seat's candidates ≤ 2.5 s p50. If
  missed, the cheapest fix is caching the pool read per call chain, not moving the judge to the
  client (E1).

## 5. Gates and release

Every slice: `npx tsc --noEmit`, `npm test`, `npx eslint .` (0 errors), and the v3 solver suite
when `gcf_v3/**` is touched — which S2 does (the parity wrapper and test), so for S2 it is required.
**S2's merge to `main` redeploys the production solver:** the `owt-solver-v3-deploy` trigger fires
on any `gcf_v3/**` change (`gcf_v3/cloudbuild.yaml:3-6`). The function's runtime is unchanged
(`.gcloudignore` keeps `acceptance/` and tests out of the build), but the release still verifies
that deploy per `docs/SOLVER_AND_INFRA.md` (the ping's `build` = the merged SHA, then a smoke
solve), and §7 updates that doc's «last `gcf_v3/**` change on `main`» record. Release order per CLAUDE.md: one code review per merge range, preview
(alias + SHA verified), PR to `main`, `gates`, merge, prod alias verified. S1 and S2+S4 are two
releases; S2 is never released without S4's screen, and S4 never without S2's judge.

**Live proof (Frank present, each step on his go), after the S2+S4 release:** solve January 2027
→ edit two seats, one of them forced → «Revisar y guardar» shows the expected warning → «Cargar» →
Frank checks the drafts in `/admin`. This replaces P4's pending L1–L4 if he prefers one session
for both.

## 6. Out of scope

- «Rellenar vacíos» after editing (the solver fills only the seats Frank left empty). The request
  builder already supports it («Solo llenar vacíos»); a later slice once the editor is in use.
- Editing setlists, publishing, or the kids rotation from the screen.
- Any write from the in-app assistant bubble (ADR-0060 stays read-only).
- Adding or removing a service, renaming a special, or changing «Cuenta para equidad» from the
  screen: the editor changes seats only. Those stay in `/admin` or a new `solve_month`.

## 7. Docs in the same delivery

ADR-0062 (E2, E5, E8–E10, Q1's two guarantees — (1) holds only in hosts that honour app-only
visibility, the Claude app; a client without MCP Apps support may show `save_proposal_edits` and
its `force` to the model, and `docs/MCP.md` says so — and the rollback note: after reverting this release every record with a
v2 payload or a `supersededBy` reads as no record, which fails closed; revisions as new records, a month checker of its own that judges the rules as written (and why not the solver), MCP Apps
over an Artifact, «Cargar» through the chat, Q1's exact guarantee); the MCP spec amended: the
`revise_proposal` row and the «Editing a proposal» decision («the connector never forces», spec
`:221`, `:306`) rewritten to Q1's guarantee, I14 and I5 (the candidate list);
`docs/MCP.md` (tools, the screen, troubleshooting: «la tarjeta no aparece» → reconnect the
connector); `docs/DATA_MODEL.md` (`parent`, `revision`, `root`, `supersededBy`); CLAUDE.md and
`docs/agents/project-rules.md`: the fairness ledger rule «`FAIRNESS_BALANCE_START` … passed only by
the GET» amended to name the shared assembly both the GET and the month check call (T2.4); CLAUDE.md and the long
form: the editor is presentational and the server judges (E1); `docs/SECRETS.md`: no new secret or env var, but
`MCP_OAUTH_SECRET` gains the member-token use (T1.3) and its rotation note; the C6 spec's KH-1 and
the P4 plan's hygiene rule amended to name the editor's payload (finding keys by kind and ordinal,
no config key) and wire (member tokens).

## 8. Amendments after approval (rounds 12–13 non-blocking notes; un-reviewed)

Adopted after the two approvals, so no adversarial reviewer has seen them; S2's merge-range code
review checks them against the code. Where this section and the body differ, this section wins.

- **A1 — eligibility and the ledger (E5, E7, T2.4).** The month check takes each horizon month's
  eligibility, `==` rules and presence from the proposal's FROZEN confirm entries (the `write`
  bodies apply will PUT), never from a fresh ledger: it builds the month sources from a synthetic
  horizon in which each month is bound to its frozen entry. The fresh ledger read feeds only
  `people` (cadence, exemptions, `dl_since`, `prev_dl_leads`) and the fair-share lines. **If it
  fails** («sin revisar», saved): still judged are the count rules (`<= >= ==` against the frozen
  eligibility), presence, pairs, Lead and empty seats; omitted are the fair-share lines and EVERY
  protection (all of them read `people`), and the answer names what was omitted.
- **A2 — the adapter overrides the builder where the check needs it (T2.4).** `buildV3SolveRequest`
  marks counted specials `fixed: true` with pins from `prefillCountedSpecials`
  (`v3Services.ts:160`); the adapter takes the builder's output and then sets every service
  `fixed: false`, drops every pin, and passes the BOARD's seats as the assignments, so a special is
  judged on what Frank left in it, not on the prefill. Lead and empty-seat lines are computed from
  the board directly (every draft, counted or not). The wire-equality test compares everything
  except those overridden fields.
- **A3 — a builder refusal never blocks editing (T2.4, T2.2's «never stuck»).** Any refusal from
  `collectV3Rules` (a cap's or pair's person no longer resolves) or from `buildV3SolveRequest`
  (horizon past or ceiling, cadence names, flag disagreements, `V3_LIMITS`, the pin cap) makes the
  month check «sin revisar» with the refusal's own lines; the save proceeds. The per-edit gate and
  the safety net do not depend on them (they read the bound config through `columnRuleInputs`).
  Only a failed pool, rules or roles read still refuses the check and the save.
- **A4 — every confirmed force is stored (Q1 (2), T2.2, T2.5).** A `force` Frank confirms stores a
  waiver for every rule its C4 named, EVEN WHEN the diff is empty (a re-force of a seat whose
  breach is in `baseline` or already on the base board): so everything Frank forces reaches apply's
  permission prompt. What is never stored, and so never in the prompt, is a breach nobody forced:
  the solver's own (`baseline`) and one that appeared with no edit (a rename since the solve). Both
  are warnings on the screen and in the revise answer before «Cargar», and ADR-0062 states this next
  to Q1's guarantee. Frank is told: «Lo que tú fuerces aparece en el permiso al cargar; lo que el
  solver ya traía o lo que cambió solo se muestra como aviso».
- **A5 — `confirms` on the wire (T2.2, T1.3).** Finding keys name members, so `confirms` crosses as
  `(kind, ordinal, column localId, row, member TOKENS)`, never member ids; `monthToolHygiene.test.ts`
  covers the save tool's input echo.
- **A6 — the accepted race (ADR-0062).** An apply of the base that loaded before a save commits
  finishes with the solver's seats, and the child's apply is then refused by D7 (c): Frank's edits
  are lost loudly, after he approved both calls. The ADR names it; nothing is built for it.

