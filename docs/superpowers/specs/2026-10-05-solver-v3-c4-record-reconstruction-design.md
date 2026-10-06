# Spec C4: reconstructing the fairness records of past months (solver v3)

## Status

`DRAFT` · **Risk tier: CRITICAL** — it writes production data: `fairnessMonth` documents in the
production dataset that every later v3 solve, the «Equidad» panel and the DL floor read as the truth
about who was eligible in a past month. A wrong record silently creates or erases debt for real
people for three months. The parent's §11 table assigns this tier («production data»); CLAUDE.md
puts any production Sanity write behind a dry run and Frank's explicit consent.

Child **C4** of the approved parent
[`2026-10-05-solver-v3-fairness-design.md`](2026-10-05-solver-v3-fairness-design.md) (§6 L6; §11 row
C4; §13 «→ C4»), **aligned on 2026-10-05 to the parent's amendments A1–A40** (§3 «Amendments from
writing the children»; A27, A28, A31, A37, A38 and A39 are the rulings of the second pass that touch
this child; A40 concerns Auto's confirm only). The parent wins on every conflict, and an amendment
row wins over the older wording of the clause it names. **C2 §7 is the single source of every C2
interface this spec uses** (consolidation approved by Frank, 2026-10-05): this spec cites C2's stable
`IF2-` IDs and never restates a C2 type, signature, route shape, code list, builder or executor
contract; what it keeps is its own use of each item and its own obligations. Every capability C4
once listed as owed by C2 (the roster and rule-set builders, the stored-record parser, the
record-free seat step, the CLI file as the executor's call site) is in C2's text as IF2-27, IF2-28,
IF2-20, IF2-11 and IF2-23. Remaining gaps in the parent are in «Parent issues».

**Contracts, not prescriptions.** What must be true and what must never happen. Helper names, file
splits and loop shapes belong to the C4 implementation plan. Existing files are cited as evidence.

**Names.** This repository is public. No member name, alias or per-person number appears here or in
anything the script commits or prints to stdout. Neither does any document identifier: a `_key`,
`id` or `_id` copied from `solverConfig` or a member document. Some of those embed first names in
production (Evidence, «Document identifiers»). Examples use fictitious people («Anel Ejemplo»,
«Beto Ejemplo», «Carla Ejemplo», «Dani Ejemplo»). Members are described by policy role («the
cadence members», «the fixed-count lead»), as in the parent.

**This document authorizes nothing.** Not the implementation, not a dry run against production, not
an `--apply`.

## Original request

The parent's request, as the parent records it:

> Necesitamos arreglar en solver.
> Tiene que tomar en cuenta el historial, pero debe de considerar a personas "especiales" como el caso
> que te platique de [REDACTED: three member names] que solo dirigen un mes sí y un mes no.
> Y mantener el fariness en ventanas más grandes, siempre siendo claro y transparente con el admin al
> respecto.
> Lo que pasa es que mientras el equipo crece más, no caben todos para dirigir en un solo mes, pero
> quiero que sus participaciones sigan siendo parejas.
> Si es necesario construir un nuevo solver desde cero, estoy abierto a la posibilidad.
> Recuerda que debe de poder respetar los espacios asignados y necesitamos también que pueda llenar 2
> meses de jalón
>
> — and, mid-session: «Y la participación total también»

And the go-ahead for this child: «Aprobado, sigue con los specs de las entregas» — Frank, 2026-10-05.

## Outcome

- **Primary outcome.** Each lookback month that will feed a v3 solve and was planned before any v3
  writer existed gets a `fairnessMonth` record with `source: "reconstructed"`, written **through
  C2's one write executor** (IF2-22; parent A4), after Frank has read a per-person table of exactly what will
  be written and what balances it implies, and consented to that table. The months are August and
  September 2026 first — the exit of «→ C4» (A37); October 2026 on or after 2026-11-01 (it must be
  past — A21); then every month confirmed under v2 before cutover, **each as it becomes past** (A21;
  until then it reads «sin registro»). A v2-planned month that a v3 Auto confirm includes in its
  horizon gets a `source: "auto"` record at that confirm (A27: the confirm creates a record for
  every recordless horizon month, stored services or not); that record is not the reconstruction's,
  so the month leaves C4's scope and its row reads «no lo escribió la reconstrucción: no se toca» —
  the expected outcome, not a failure (R14).
- **Operator.** Frank reviews and consents; Claude (or Frank) runs the script from a checkout whose
  `.env.local` points at production.
- **Problem today.** Nobody recorded who was eligible in a past month. The pool ticks live in one
  overwritten singleton; its revision history starts 2026-09-29. Under parent F3 a lookback month
  with no record counts for nothing — so without this child, the first v3 runs would balance against
  an empty past, which is the very gap the program exists to close.
- **Success measure.** For each reconstructed month: Frank has signed off the table; the record that
  landed has the content hash the reviewed dry run printed; a second dry run reports «sin cambios»
  for every month and plans zero writes; the «Equidad» panel preview (C2) shows those months as
  «reconstruido» and Frank reads the resulting balances as correct.

## Evidence

| Fact | Source | Planning implication |
|---|---|---|
| No per-month record of pool ticks exists anywhere. `solverConfig` is one document replaced whole on every «Guardar reglas»; its Sanity revision history starts 2026-09-29; before the document existed the rules lived in one browser's `localStorage` | `sanity/schemas/solverConfig.ts:8-13`; `scripts/seed-solver-config.ts` header (applied 2026-08-02); private `evidence/u_real-data.md` «What data exists», `u_history-derivation.md` §4 | Past eligibility can only be **inferred**, so it must be reviewed by Frank before it is written (parent L6) |
| Weekend role documents exist from 2026-04-26 only; specials exist too; October 2026 is mostly `published: false` | `evidence/u_real-data.md` «What data exists» | Seat evidence starts in April 2026; drafts count (parent D14, F3), so "has stored services" ignores `published` |
| Tipo decides pool fit: `voz` plus the pool subtype. v2 dedupes pools Sunday > Saturday > support. v2's role sets: Sun.Lead ← Sunday pool; Sat.Lead ← Sunday ∪ Saturday pools; Sun.BGV, Sat.BGV, Sun.Choir ← every pool | `app/components/admin/plannerModel.ts:805-811`, `:873-879`; `gcf/owt_solver_v2.py:642-648` | «Tipo today applied backward» is expressible as hypothetical pool ticks; the pool → role mapping belongs to C2's eligibility resolver (RES-1, parent A7), not to this script |
| An earlier reconstruction attempt that marked everyone eligible from the first stored month showed two late joiners owed large, false debts and two Saturday-only singers owed Sundays; bounding each person by the first month they served fixed it | `evidence/d_persistence-ux.md` §0 («Why inference must be reviewed») | A join bound is required, and the result is reviewed per person, with balances, before any write |
| Raw served counts with no eligibility denominator read occasional leads as owed Sundays | ADR-0046 (`docs/adr/0046-auto-sends-no-fairness-history.md`) | Never infer eligibility from seats served (parent L6, §10); seats may only delay a line's start (A21) |
| The fixed-count lead's exact rule exists in today's config, but stored seats show months in which that person held fewer Sunday leads than the rule's value; no rule's start date is recoverable | `evidence/u_real-data.md` (b), (d) | Today's exact rules applied backward can be wrong for early months: every mismatch must be listed, and correctable by Frank |
| The cadence members' Sunday rhythm was managed by ticking and unticking pools; the stored seats only partly show it | `evidence/u_real-data.md` (c) | Their DL eligibility cannot be inferred from seats; the cadence **setting** is applied instead (parent F7, L4) |
| As read for the parent, the cadence members all carry the `sunday_lead` Tipo, and today's rules give none of them an exact `Sun.Lead` count or a `Sun.Lead` exclusion. A28 nevertheless puts the removal of such a rule at the flip, after C4's first apply, so the configuration may hold one when C4 runs | `evidence/u_real-data.md` (Tipo table; (d)); parent A28; C3 §6.12 (C3 saves the setting beside an exact `Sun.Lead` count as written) | R4 makes their `Sun.Lead` `"in"` without any pool edit; a v2-only `Sun.Lead` rule on a cadence member, if one appears, is handled in the overrides file before the flip (R6 case c), never by a `solverConfig` edit that changes v2 |
| `unavailableDates` lives on the member, is written wholesale, past dates are never pruned automatically but a member may delete them, with no change log | `sanity/schemas/worshipTeam.ts:222-228`; `evidence/u_history-derivation.md` §3 | The availability snapshot is «as stored at reconstruction time», and the table says so |
| `operationalClient` reads the `published` perspective with `SANITY_API_READ_TOKEN` **optional** («public published reads work without it»). Under A2 the record id is dotted (`fairnessMonth.YYYY-MM`), and a dotted id is private in Sanity, so a client without the token answers **zero records** for a month that has one — silently | `sanity/lib/operationalClient.ts:13-23`; parent A2; C2 §3 row «The dataset answers unauthenticated published reads» (Sanity «IDs and paths» docs, checked 2026-10-05) | A tokenless dry run would plan «crear» for recorded months and show Frank a false table. Every client the script builds carries a token, checked before construction (R3, R19) |
| Every existing `*Commit.ts` module imports `server-only` and the server `writeClient`; a pure, `server-only`-free module is how a route and an `--apply` script share one validator | `app/utils/roleSwapCommit.ts:39-41`; `app/utils/solverConfigWriteRequest.ts:1-6`; `scripts/seed-solver-config.ts` header («npx tsx rather than bare node») | C2's neutral write-request module (IF2-18–IF2-22; its executor takes injected clients, A4) is what the script imports; the script runs under `tsx` |
| Scripts that import `app/utils/*.ts` must run under `npx tsx --env-file=.env.local`; bare `node` fails at import with `ERR_MODULE_NOT_FOUND` | `scripts/requeue-role-notices.mjs:18-27`; `docs/NOTIFICATIONS.md:662` | Runtime decided below (Decision D1) |
| Production write scripts: dry run by default; read token for the dry run, write token for `--apply`; each document written under `ifRevisionId` of the revision read; a failed write may have landed, so re-run the dry run before any repair; `process.exitCode`, never `process.exit()` | `scripts/migrate-proposal-messages.mjs:41-47`, `:162-167`, `:194-200`, `:207-209` | The write protocol follows these, plus a plan binding (R15). An apply needs **both** tokens: C2's executor re-reads each record through the injected **read** client before it mutates (IF2-22) |
| An operator script that holds member names refuses every input/output path inside the repository, any of its working trees, before reading or writing a file | `scripts/lib/solverHistoryDiffRun.ts:386-395`, `:221` | Same refusal for `--out` and `--overrides` |
| The protected-read audit is a static scan; operator scripts that read protected role types are listed by exact `file#module` with a reason and removal owner; the test pins the list and forbids globs | `app/utils/protectedReadAudit.ts:367` (`OPERATOR_TOOLING_ALLOWLIST`); `app/utils/__tests__/protectedReadAudit.test.ts:354-361`, `:491-504` | Under C2's GU-5 executor rule, the file that calls C2's write executor is always a `protected-write` site, so it gets an exact `OPERATOR_TOOLING_ALLOWLIST` entry (IF2-23, R20); a retired entry must itself import `./lib/sr-retired-writer.mjs` and call `assertRetiredWriter("` (`protectedReadAudit.test.ts:457-462`), so the executor call stays in the CLI file (R20, R22) |
| The commit-module caller pin scans **`app/` only** today (`git ls-files app`); it already pins named non-`*Commit` modules in `PINNED_BEYOND_COMMIT` | `app/utils/__tests__/serviceCommitCallers.test.ts:16`, `:54`, `:65-69` | IF2-23 extends the scan to `scripts/` for the write-request module's row; C4 adds its CLI file and its `scripts/lib` core to that row (R20) |
| The weekend range read exists, deliberately unfiltered on `published`; there is no specials-in-range read | `app/utils/serviceReadQueries.ts:380-397` | The script reads role documents through C2's voice-role range builder (IF2-26), which covers specials too |
| Today no read builder returns the **whole** worship roster with Tipo: the only roster builder projects `_id, member_name` with no ministry filter. No builder reads `solverConfig`: the admin route reads `*[_id == $id][0]` inline and parses it with `solverConfigFromDocument`, and answers an absent document as `present: false`, never as the defaults | `app/utils/serviceReadQueries.ts:398-407`; `app/api/admin/solver-config/route.ts:71-90`; `app/utils/solverConfigWriteRequest.ts:51`, `:351` | C2 adds both builders (IF2-27, IF2-28; C2 RD-6); the script uses them and writes no roster or rule GROQ of its own. An absent `solverConfig` refuses the run (R3) |
| The record-schema check lives, in C2's design, in the neutral write-request module, not in the `server-only` reader; the ledger reads seats only in **recorded** months (C2 LG-3), while join months are computed over unrecorded ones | C2 IF2-20 (stored-record parser, called by RD-2's reader too), IF2-11 (record-free seat step, run by the ledger before LG-7) | The preview (R11), the replace backup check (R13, R18) and R3's «malformed record aborts» use IF2-20; R5's join months use IF2-11 — so no second record parser or seat rule grows under `scripts/` |
| Worship membership: absent or empty `ministries` means worship; a bare `"worship" in ministries` drops every member who predates the kids feature. The audience filter is `WORSHIP_AUDIENCE_GROQ_FILTER` (no super-admin `$all` arm) | `app/ministries.ts:60-75` | Kids-only members never enter a record; the roster comes from IF2-27, which uses that filter, never a hand-written one |
| C1's toggle: legacy documents carry no `countsForFairness` until a post-C1 stored-mode save writes their effective value (C1-D5); the effective value is `coalesce(countsForFairness, _type != "special_role")`. Services of months before the current one cannot be toggled **from any app surface** (A25) — but the rule is **client-side**: neither route refuses on the month, so a hand-built admin request can still set a past service's flag, and a date move, which C1 does not gate, can carry a service and its flag into or out of a past month | C1 spec §6.0, C1-D7, §9 «Facts the consumers must hold», §10 (read 2026-10-05); parent L1, A25 | Specials stored in Aug–Sep 2026 were created before C1 ships, carry no field and read uncounted — unless a hand-built request sets one, or a date move brings a later, counted special in. October 2026 is the current month: a special created in October after C1 ships may be counted, and its flag can still change until October becomes past (A21 keeps October out of C4 until 2026-11-01). A past month's counted set is **not** frozen: the plan binding (R15) digests every service's effective flag, so a change between dry run and apply refuses the apply, and R21's runbook tells the operator to re-run the dry run after any such change |
| The dry-run (read) and `--apply` (write) halves of `scripts/` are already covered by `SANITY_API_READ_TOKEN` and `SANITY_WRITE_TOKEN`, both in local `.env.local` | `docs/SECRETS.md:274-296` | No new secret or env var; no `docs/SECRETS.md` entry owed by C4 (the note that the read token is needed to read `fairnessMonth` is C2's, A2) |
| Document identifiers are **not** name-free. Seed-era `solverConfig` keys are `d-<first-name>` / `d-<first-name>-<first-name>` (`app/components/admin/solverConfigDefaults.ts:53-96`), and the rules panel keeps a rule's id across every edit (`MonthGenerator.tsx:668-675`, `initialValues?.id ?? uid()`), so they survive in production: 3 of the 8 restriction keys, all 5 conflict keys and the one presence key are of that shape (private `prototype/config.json`). Only keys the panel added are opaque (`uid()`, `MonthGenerator.tsx:388`). Member `_id`s are minted by Sanity when the app creates a member (`app/api/admin/members/route.ts:82`), but a seed mints `kidsMember-<slug>` (`scripts/seed-kids-roster.mjs:23`), and such ids have met worship members before (`scripts/merge-kids-duplicates.mjs:54-65`) | `solverConfigDefaults.ts`; `MonthGenerator.tsx`; private `prototype/config.json`, `prototype/members.json` | Stdout and stderr print no `_key`, `id` or `_id` (R12, R13). Those go only to the private files |
| Parent L3 and A4: «past» means before the current CDMX month; past months are written only by the reconstruction, which writes past months only and creates, replaces or deletes only records it wrote, under a revision check | parent §6 L3; §3 A4 | Month scope (R1) and the decision matrix (R14, R18) |

## Interfaces

C4 owns no data shape. It **consumes** C1's field, C2's record, write-request module, resolver,
ledger, builders and formatter, and C3's cadence setting and name resolver, and **provides**
reconstructed records and an operator CLI. **Every C2 shape is C2's, by `IF2-` ID** (C2 §7; C2 §7.4
row «C4» is the list of C4's obligations as C2 states them): this section names the items and says
what C4 does with each, never what they look like. C1 and C3 shapes are cited by section. Where a
sibling renames a thing, its name wins and its ID or section survives.

### Consumes from C1

- The stored field `countsForFairness` and its read rule (C1 §9 «C1 provides», rows «Stored field»
  and «Read-rule module»; parent L1), applied by C2's builders (IF2-24, IF2-26) and ledger (IF2-10,
  IF2-11). C4 writes no query of its own for it. Used for: which seats count toward a join month
  (R5), the per-service «cuenta» column of the table (R11 — C1 lists C4 as a consumer that prints
  it), and the balance preview (R11).
- C1 §9 «Facts the consumers must hold», as C4 holds them: the past-month rule is **client-side**
  (C1 §6.0, C1-D7) — a hand-built admin request can still set a past service's flag, and a date
  move, which C1 does not gate, can carry a service and its flag into or out of a past month. C4
  therefore never treats a past month's counted set as frozen: it reads every flag live, binds the
  effective flags it read into the plan (R15's service-input digest), and its runbook tells the
  operator to re-run the dry run after any such change (R21).

### Consumes from C2

1. **The record** — IF2-2 (the stored document), IF2-3 (`LogicalRecord`), IF2-1 (role keys,
   statuses, lines, units), and IF2-4's `FairnessMonthWrite` as the body type only (the resolver
   returns it without `source` and `expectedRev`; C4's transform keeps that shape; C4 never calls the
   PUT). C4 never constructs an id, `_key`, `name`, stamp or `contentHash` (R2;
   IF2-2's «only the write-request module constructs one»); it reads records only through IF2-25 and
   IF2-20. Its records carry the reconstruction actor's stamps (C2 WR-14; R10).
2. **The write-request module** — IF2-18 (`Actor`, `validateFairnessMonthWrite`), IF2-19
   (`contentHashOfWrite`, `contentHashOfStored`; «intact» is IF2-19's equality), IF2-20 (the
   stored-record parser), IF2-21 (the write decision), IF2-22 (the write executor), with IF2-6's
   refusal codes. The script imports this module, never `app/utils/fairnessMonthCommit.ts` (C2 WR-1).
   C4's own use:
   - **Validation (IF2-18).** C4 passes every transformed body (order below) through IF2-18 as actor
     `reconstruction` before planning it; an invalid body refuses the run (exit 2), no plan written.
   - **Parsing (IF2-20).** Every **stored** record the script hands the ledger, compares against or
     backs up passes through IF2-20 first; a refusal is a malformed read (R3: exit 1, nothing
     written). The rollback alone does not use it (R18 reads `_id`, `_rev`, `source` and
     IF2-19's recomputed hash only, so a malformed record can still be listed and refused there).
   - **Planning (IF2-21).** The dry run plans each month by calling IF2-21 with actor
     `reconstruction` — the function the executor itself runs — so a planned action and the
     executor's verdict cannot differ («Decision per month», R14).
   - **Writing (IF2-22).** Every create, replace and delete goes through IF2-22 with actor
     `reconstruction`, called only from the CLI file (R20, IF2-23). The script builds the read client
     IF2-22's read-client contract requires (R19) and hands the executor only the plan's actions (R15,
     R16). For a month decided create or replace the executor reads the listed members itself and
     takes each item's `name` from that read; a listed id with no member document refuses that month
     `member_unknown` (C2 WR-14 row 9) — the run then stops (R16). The mutation forms (WR-11's
     revision-asserted patch for a replace, WR-14's patch-plus-delete transaction for a delete, never
     `createOrReplace`) are IF2-22's, not C4's.
3. **The resolver** — IF2-15 (`resolveMonthEligibility`; it is **not** in the write-request module,
   C2 §7.2). C4 hands it, per month, `members` = IF2-27's rows **unaltered** and a `config` whose
   three pools are R4's hypothetical ticks and whose restrictions and cadence settings are today's,
   from IF2-28 parsed by `solverConfigFromDocument`, **unaltered** — the overrides file never edits
   the `config` (D11). C4 never branches on a refusal reason or issue code: every `ok: false` of
   IF2-15 is terminal for the run. C4 relies on RES-8's invariant (an `ok: true` body passes IF2-18).
   **Order (C4's own):** (i) the resolver runs per month on that `config`; any `ok: false` refuses
   the run (exit 2) before any body is transformed, reported per R13, never by name or identifier on stdout; there
   is no body to correct, so no override can clear it and the fix is in `solverConfig` (the same
   rules refuse v3's Auto: C2 §7.4 row «C6»; C3 §6.12). (ii) Only on `ok: true` do R5–R8
   **transform** the returned body: R5's join bounds only narrow it; R6–R8 set what the overrides
   file says (a status, an exact rule, `exempt`, the cadence setting, join months, blocked dates),
   which may also widen a cell, or add a `people` item for a worship member the resolver did not
   list (R8 «adding a person»; C2 WR-17 names this transform). (iii) The transformed body goes
   through IF2-18, which catches any contradiction an override introduced (A11's pair and A38's
   overlap included). By RES-8, a refusal at (iii) can only come from C4's own transform — an
   overrides-file contradiction, or a C4 bug that R5–R8's tests must prevent — never from today's
   rules.
4. **The ledger** — IF2-10 (`computeFairnessLedger`, `LedgerInput`, `LedgerService`) and IF2-11
   (`keepVoiceSeats`, the record-free seat step), over IF2-8's output shapes and IF2-9's notes.
   C4 counts no seat itself: R5's join months read only IF2-11's kept seats (so a dropped duplicate
   or a second seat never sets one, and the join month and the ledger read the same seats); R7's
   «tuvo» counts and R11's seats come from the ledger's integers (IF2-8 `held`, `Figures.seats`;
   A39); the preview's figures are IF2-10's output. C4 builds `LedgerInput` from IF2-26's rows
   (mapped to `LedgerService`), IF2-27's rows as `members`, and the records R11 names.
5. **The read builders** — IF2-24 (freezing-services counts, R1's skip), IF2-25 (records; C4 passes
   its own bound and keeps the months it needs), IF2-26 (voice role documents of all three types in
   the join and preview windows), IF2-27 (the worship roster: IF2-15's `members`, C3's roster for
   R13's name lookups, R4's Tipo source, R9's availability source, R8's roster check) and IF2-28
   (the rule set; `null` refuses the run, R3). The script writes no roster, rule, record or role
   GROQ of its own, and runs every builder only on its token-carrying, `published`-perspective,
   no-CDN read client (R3, R19).
6. **The display formatter** — IF2-13. The table and preview format every fairness figure through
   it, from the ledger's tenths, never from hundredths, and never format or round a number
   themselves (A17); seat counts are the ledger's integers (A39).

### Consumes from C3

- The cadence setting `solverConfig.restrictions[].sundayCadence` (C3 §7 item 1), reached only
  through C2's resolver (IF2-15, RES-5, RES-7), never read by the script on its own beyond R12's
  count of settings found.
- The name resolver `app/utils/sundayCadence.ts` (C3 §7 item 4: `RosterMember`, which carries
  `ministries?: unknown`, `resolveRulePersonId`, `cadenceMembers`), reached through IF2-15 and called
  directly only to name a refusal's `person` by member `_id` in the private refusal report (R13), never on stdout (R12). **C4's obligation (C3 §7
  «Obligations», C4 and «Every caller»):** the roster C4 passes — to IF2-15 and to C3's functions —
  is IF2-27's rows as read, `ministries` projected and never stripped, never a `voz`-filtered list or
  a pool; C3's functions and IF2-15 apply the worship predicate themselves. Any refusal refuses the
  run (R13, D9).
- C3's v2-view guarantee (C3 §7 item 7; parent A8, A34) — the reason «Mes por medio» may be saved,
  **alone**, before C4's dry run (A22, A28), and removed again without changing v2. Every **other**
  `solverConfig` edit v3 needs — the pools, and a cadence member's exact `Sun.Lead` count or
  `Sun.Lead` exclusion — is made only at the flip, after the constant (A28), so C4 never asks for
  one; a cadence member who still carries such a rule is handled by R6 case (c).

### Provides

- **To C2's reader, C5's requests and C6's panel (as data):** `fairnessMonth` records with
  `source: "reconstructed"` for the months Frank approved, each strictly before the CDMX month in
  which it was written. Nothing else is written, ever. A reconstructed record never binds a horizon
  month (A6), because Auto refuses a horizon containing a past month (A24).
- **To C7 (operator CLI)** — `npx tsx --env-file=.env.local scripts/reconstruct-fairness-months.mjs`:
  - `--months YYYY-MM[,YYYY-MM…]` — required, no default;
  - `--out <dir>` — required; private directory outside the repository;
  - `--overrides <file>` — optional; private file outside the repository;
  - `--preview-run YYYY-MM` — optional; the run month whose 3-month lookback the balance preview
    shows (default: the month after the last requested month);
  - no write flag → dry run; `--apply --plan <file>` → writes exactly the reviewed plan; `--plan`
    is refused inside the repository like `--out` (R11);
  - `--rollback` → plans deletions (dry run; `--overrides` and `--preview-run` refused with it,
    R18); `--rollback --apply --plan <file>` → deletes exactly the reviewed plan;
  - exit codes: `0` done (dry run printed, or every planned write landed); `2` refused before any
    write; `1` failed or partial.

## Requirements

### Scope and inputs

| ID | Requirement | Rationale | Acceptance criterion |
|---|---|---|---|
| **R1** | **Months.** The run covers exactly the `--months` list, oldest first. Every listed month must be **strictly before the current CDMX month** (today = `new Date().toLocaleDateString("sv",{timeZone:"America/Mexico_City"})`), otherwise the whole run refuses (exit 2) before any read — so October 2026 is accepted only on or after 2026-11-01 (A21). A listed month with **no record** and **no stored weekend services and no counted specials** (A5's predicate — C2's «freezing services», any published state, read through IF2-24) is skipped and reported «sin servicios guardados: no se reconstruye». A listed month that **has** a record is never skipped: it takes its row of «Decision per month» like any other (the executor applies no stored-services rule to this actor, C2 WR-14), so a reconstructed record whose services were all deleted afterwards is replaced or rolled back, never silently left. A service belongs to the month of its stored `YYYY-MM-DD` (`week` for weekend roles, `date` for specials), never through a `Date` | Parent L3, A4 («past» = before the current CDMX month; the reconstruction writes past months only), A21; a month with only uncounted specials contributes nothing to any line (LG-2), so its record would be meaningless — A5's predicate, not «any service», is the program's definition of a month with services | A run naming the current month refuses; one naming an empty, recordless month, or a recordless month whose only service is an uncounted special, skips it; an empty month holding a reconstructed record is not skipped (it gets its matrix row); a 31-Oct Saturday counts in October |
| **R2** | **One writer.** Every create, replace and delete goes through C2's write executor (IF2-22) with actor `reconstruction` (Interfaces 2; A4). The script contains no Sanity mutation call of its own, never imports `app/utils/fairnessMonthCommit.ts` (C2 WR-1), and never builds what the writer derives for a **written** record: an `_id`, a `_key`, a stamp, a `name` or the record's `contentHash` (computed only through IF2-19). It never sets `source` itself: the actor stamps `source: "reconstructed"`. What it does build is outside this rule and never written: the transformed body's eligibility content (R5–R8), the in-memory records the balance preview hands C2's ledger (the planned bodies' eligibility content — `month`, `people`, `presence` — in the input shape the ledger takes, beside the stored records exactly as IF2-20 returns them (R11); never a stored-shaped document, and nothing in them reaches a write), and its own plan fingerprint and overrides-file hash (R15), which are not record hashes | Parent L6 «never a parallel writer»; A4; ADR-0043 | A static test finds no mutation method and no import of `fairnessMonthCommit` in the script or its `scripts/lib` modules; the fake client's mutation log shows only executor-issued mutations |
| **R3** | **Reads.** Canonical documents only (`drafts.**` excluded); every published state; through C2's read builders (Interfaces 5: IF2-24–IF2-28); **every client carries a token** and reads the `published` perspective with `useCdn: false` — a dry run never constructs a client without `SANITY_API_READ_TOKEN` (A2: a tokenless read answers zero records and would look like «sin registro»; IF2-22 asserts the same three on the executor's read client). Members: the **unfiltered worship roster**, IF2-27's rows as read (`ministries` projected); `disabled` does not matter (it removes app access, not schedulability). Today's rules: IF2-28's document, parsed by `solverConfigFromDocument`; an **absent** document refuses the run (exit 2, «no hay reglas guardadas»), because the defaults are not today's rules and would silently drop every exclusion and exact rule. Any failed or malformed read aborts the run (exit 1) **before** any table or plan is written — never a partial table. A month with no record is not a failure | A half-read or tokenless table would be reviewed as if it were whole; A2's «an unreadable record must never look like sin registro»; the admin route already refuses to treat an absent `solverConfig` as the defaults (`solver-config/route.ts:79-90`) | A rejected read writes no file and prints no plan fingerprint; a missing token exits 2 with no client constructed; an absent `solverConfig` exits 2 with no file written; a fixture member with absent `ministries` and one with `[]` are both on the roster, a kids-only one is not |

### Inference (what each record says)

| ID | Requirement | Rationale | Acceptance criterion |
|---|---|---|---|
| **R4** | **Base eligibility = Tipo today, as hypothetical pool ticks.** For every reconstructed month, the pool ticks in the `config` handed to `resolveMonthEligibility` are: every worship member whose **current** Tipo fits the pool subtype (`voz` + `sunday_lead` / `saturday_lead` / `support`; C2's RES-1 does no cross-pool de-duplication, and none changes a status). The resolver then applies **today's** `solverConfig` restrictions (exclusions, `==`, «Exenta», week exclusions, presence) and C3's cadence settings. A member with no Tipo, or `voz` alone, fits no pool and is `"out"` everywhere. Today's **actual** pool ticks never enter the `config`; they are read only to print R13's two pool anomalies («not ticked today», «ticked today, never seated») | The rule «Tipo today applied backward»; ADR-0029 (Tipo is the only eligibility axis); one resolver for live and reconstructed records (A7) | The fictitious fixture's statuses equal C2's resolver output for those ticks, before R5–R8 |
| **R5** | **Join bound per line — seats may only delay a line's start.** For each person and line (`DL`, `SL`, `BGV`, `CORO`, by IF2-1's role → line map), the **join month** is the calendar month of that person's earliest **kept** seat that counts to that line — kept by C2's record-free seat step (IF2-11's `kept`; Interfaces 4), so a dropped duplicate or a second seat never sets a join month and the join month and the ledger read the same seats — over every stored **counted** service dated **before the first day of the month after the last requested month** — the **join window** (any published state; a counted special mapped by day class, D14/A13); a seat in an uncounted service never sets a join month. A seat after the join window cannot change any reconstructed month's status (its join month would fall after every requested month anyway), so the window keeps a later draft, edit or deletion out of this run's output (R15, R17). In every reconstructed month **before** the join month, every role of that line is `out` (reason «antes de su primer servicio en esta línea»). A person with no counted seat in a line inside the join window is `out` for that line in every reconstructed month — and when R4 and today's pools would otherwise have made her eligible there, R13 lists her («ticked today, never seated»), because this is the one case in which the join bound can hide real debt. A seat never makes anyone eligible: a seat held by someone whom R4 makes `out` stays `out` and is listed as an anomaly. **Exact rules stay whole:** a join bound that turns an `"exact"` role `out` removes, for that month, the exact rule covering it (a role is `"exact"` iff exactly one rule covers it — C2 REC-3, IF2-2); any role of an already-joined line that the same rule also covers becomes `"in"` for that month, and the month lists the anomaly «regla fija partida por el inicio de línea» (R13) — Frank restores an exact rule there through the overrides file if he wants one. A join bound never adds or splits a rule | Parent A21, verbatim: «Seats served may only delay the start of a line; they never make anyone eligible»; L6 and §10; the evidence shows that ignoring join months invents debt. Per line, because the DL floor starts each line at its first recorded eligibility (F10) | A fixture member first seated on BGV in September is `"out"` for BGV in August and `"in"` from September; a fixture member whom today's rules exclude from Saturday, but who held a Saturday seat, stays `out` and appears in the anomalies; a fixture rule covering two lines' roles, cut by one line's later join month, leaves that month's body valid (no rule, the other role `"in"`) with the anomaly listed; adding a draft seat dated after the join window changes neither the planned bodies nor (with the default `--preview-run`) the plan file; a fixture member's only BGV seat being a second seat (she also holds Lead at that service), or a seat only in a duplicated weekend document, sets no BGV join month |
| **R6** | **Cadence members: setting applied, never inferred.** A person whose cadence setting is «Mes por medio» (from `solverConfig` via C3, or from the overrides file, R8) is recorded with `sundayCadence: "alternate"` in every reconstructed month, and her `Sun.Lead` status is **not** join-bounded: it is `"in"` in every reconstructed month where Tipo and today's rules allow it. Her `SL`, `BGV`, `CORO` lines follow R4–R5 like anyone's. The record stores the setting, never an `on` / `off` / `out` state (F7, A14). A setting on someone whose `Sun.Lead` status is `"out"` (today's exclusion, or a Tipo without `sunday_lead`) is **kept** exactly as the resolver returns it (C2 RES-5 puts `sundayCadence` on every `people` item `cadenceMembers` returns, whatever her `Sun.Lead` status) and listed as an anomaly — C4 never strips it, so the record says what a live record would, and a DL seat she held is set aside by the ledger as `cadence`, as it would be live (C2 LG-9 b, LG-11); an override setting her cadence to «normal» removes it. One whose status is `"exact"` is A11's pair, below — never silently dropped. **The setting together with an exact rule covering `Sun.Lead` refuses the run** (exit 2) before any plan is written, printed per R13 (stdout: ordinal, reason and month; the member's name and `_id` only in the private refusal report) (A11), at whichever layer it first appears (Interfaces 3, order): **(a) in today's rules** — the resolver answers `ok: false` with `cadence_and_exact` (IF2-15; C2 RES-7), so there is no body and no override can clear it; Frank removes one of the two in `solverConfig`, which v3's Auto needs anyway (C2 §7.4 row «C6»; C3 §6.12); **(b) introduced by the overrides file** — an «alternate» override on someone whose rules give an exact `Sun.Lead`, or an exact-rule override covering `Sun.Lead` on a cadence member — IF2-18 refuses the transformed body (C2 WR-4, WR-17); Frank corrects the overrides file (cadence «normal», or a different status or exact rule); **(c) a v2-only `Sun.Lead` rule still in place (A28)** — the flip, not C4, removes a cadence member's exact `Sun.Lead` count or `Sun.Lead` exclusion, so before the flip such a rule may still be in today's configuration: her cadence then comes from the overrides file, «alternate» plus a `Sun.Lead` status `"in"` (which replaces the exact rule under R8's replacement rule, or the exclusion's `"out"`), marked «corregido» — and the setting is not saved in `solverConfig` beside an exact `Sun.Lead` count, which would be case (a). If it already is, Frank removes the setting (a v2-neutral edit, A34) and uses the override, or the run waits for the flip; a `Sun.Lead` exclusion beside a saved setting is not a refusal (R4 gives `"out"`, the anomaly above lists it, the same override corrects it). C4 never edits `solverConfig` and never picks one silently | Parent F7, L2, L4, A11, A14; the stored seats cannot show the rhythm (evidence); without the setting, the cadence members would read as ordinary DL members in the lookback — the ADR-0046 false «owed» reborn | Fixture: a cadence member with a single Sunday in the window is `"in"` + `alternate` for `Sun.Lead` in all reconstructed months; her Sundays are set aside by C2's ledger (no DL debt in the preview); a fixture member with both the setting and `Sun.Lead == 2` **in the rules** refuses the run with exit 2 and no plan, through the resolver's `cadence_and_exact`, and an override setting her cadence to «normal» does **not** clear it (only the rule fix does); a fixture member whose `Sun.Lead == 2` is in the rules and whose «alternate» comes **from the overrides file** refuses through the validator, and removing that override clears it; the same member with an override of «alternate» **plus** `Sun.Lead` `"in"` passes, recorded `"in"` + `alternate` with no exact rule covering `Sun.Lead`, marked «corregido» (case c) |
| **R7** | **Exact rules applied backward, mismatches surfaced.** Today's `==` rules apply in every reconstructed month from the line's join month (R5), with the count resolved for that month by C2's resolver. For every month in which the seats the person actually held in the rule's roles (the ledger's integer `held` at counted services — IF2-8, Interfaces 4; C4 counts no seat itself) differ from the rule's value, the table lists the mismatch as an anomaly («regla fija = N, tuvo M») so Frank can override it (R8) | No rule's start date is recoverable (evidence); a rule applied to months before it existed misstates them | A fixture member with `Sun.BGV == 1` who held 0 in one month produces exactly that anomaly line |
| **R8** | **Overrides — Frank's corrections.** An optional JSON file **outside the repository**, keyed by member `_id`, with a schema version. Per member it may set: a role status (`"in"` / `"out"`) or an exact rule in IF2-4's `exactRules` item shape (making those roles `"exact"`) for one month or for every month of the run; `exempt`; the cadence setting («alternate» or «normal»); a join month per line (replacing the seat-derived one, earlier or later); **blocked dates** added to the month's `blocks[]` (all roles → `unavailable: true`, or named roles → `excludedRoles`), for a member who joined mid-month or who deleted a past unavailable date; a free-text note (printed in the private table, **never written to Sanity**). **Adding a person:** a worship member on the roster who has **no** `people` item in the resolver's body (her current Tipo lacks `voz` — RES-5 — e.g. someone who sang in the month but has since lost `voz`) gets one when the override sets any role of hers for that month: every role the override does not set is `"out"`; `exempt` and the cadence setting only as the override says; `blocks[]` from her stored `unavailableDates` inside the month (`unavailable: true`, as RES-4 builds them) plus the override's blocked dates — today's week exclusions are not applied to her, and the table says so. The item is marked «corregido» and listed among the anomalies («añadida por corrección»); the executor's own member read supplies her `name` (IF2-22). An override wins over every inferred value. **Replacement rule (A38: at most one exact count per person per role key):** an override that sets a role — a status, or an exact rule covering it — replaces, whole, every exact rule of the body that covers that role; every other role such a rule covers must be set by the same member's override for the same month too, or the file refuses (exit 2, printed per R13: the member's `_id` and the month in the private refusal report, never on stdout). An override therefore never leaves half a rule, and never a second exact count for a role key beside today's. The file is validated in full **before** any record is built: a member `_id` not on the unfiltered worship roster (IF2-27), an unknown key or value, a malformed month, a replacement left incomplete, or a status or exact rule that IF2-18 would refuse (a role covered by more than one of the file's own rules — A38 —, a count outside 1–31) makes the whole run refuse (exit 2). Two exact rules covering one role key **in today's rules** are not the file's to fix: the resolver refuses them (A38; IF2-15, Interfaces 3), terminal like every resolver refusal, and the fix is in `solverConfig` (where C3 now refuses to save them). A contradiction that exists only **between** an override and today's rules (A11's pair, R6 case b) cannot be seen in the file alone: it is caught by IF2-18 on the transformed body (Interfaces 3, order), still exit 2 and still before any plan is written. Overrides transform the resolver's body only; they never edit the `config` the resolver reads (D11). Entries for valid months outside `--months` are listed «no aplica a esta corrida» and ignored. Every overridden cell is marked in the table | Parent L6 («never overwrites a record Frank edited» — corrections are made here, then re-run); fail closed on typos | Each refusal case has a test, including an exact-rule override on one role of a two-role rule that does not restate the other role; an override replacing today's `Sun.BGV == 1` with `Sun.BGV == 2` yields exactly one exact rule for `Sun.BGV`; an override setting `Sun.BGV` `"in"` for a fixture worship member without `voz` adds her item (every other role `"out"`, her month's `unavailableDates` as blocks) and lists the addition; an overridden cell shows «corregido» in the table and in the planned record |
| **R9** | **Availability.** Each person's availability snapshot for the month is the member's stored `unavailableDates` falling in that month **as read at reconstruction time** (`blocks[].unavailable`, binding every service of that date), plus today's week exclusions resolved by C2's resolver (IF2-15) to that month's **weekend** dates (`blocks[].excludedRoles`, binding weekend services only — A13), plus any blocked dates the overrides file adds (R8). Join bounds are monthly (R5); a join inside a month is expressed as blocked dates before the first seat, through the overrides file, so a mid-month newcomer accrues no share for weekends before she joined. The table header states «disponibilidad: lo guardado hoy, no lo que había entonces» | Parent L2 snapshots availability; A13 scopes date-scoped rule exclusions to weekend services; past dates may have been deleted with no trail (evidence) | Fixture dates outside the month never enter it; a week exclusion never lands on a special's date as a binding exclusion |
| **R10** | **Record stamps.** Every record the script writes carries C2's REC-2 stamps as the executor (IF2-22) sets them for actor `reconstruction` (C2 WR-14): `source: "reconstructed"`; `engine: "v2"` (A4 — every month C4 targets was planned under v2); `environment: "local"` (REC-2 derives it from `VERCEL_ENV`, unset in a local run — so it is never a Preview write, L3); `recordedBy` the script's fixed marker, never a member id | The panel's «reconstruido» chip and the decision matrix (R14) both read `source` | Asserted on the planned records in the dry-run test |

### Review output

| ID | Requirement | Rationale | Acceptance criterion |
|---|---|---|---|
| **R11** | **The per-person table, in Spanish, in a private file.** `--out` is required and is refused (exit 2, before any read) if it resolves — symlinks followed — inside the repository or any of its working trees; same for `--overrides` and for `--plan` (read by `--apply`). The dry run writes there: (a) the **table** (Markdown); (b) the **plan** (JSON, R15); (c) before planning any **replace**, the backup of the record it would replace (R18's backup rule, applied to a replace). A run refused **after** its reads writes only the refusal report of R13 there, never a table or plan. The table has, per month: the month's services (date, type, effective «cuenta» flag — C1); then one row per member in the record: name; per role the status, rendered `elegible` / `fuera` / `fija N` for `"in"` / `"out"` / `"exact"`, with its reason code and a «corregido» mark; join month per line (or «—» when none in the join window, R5); seats held that month per line (reference only; integer counts from the ledger, never derived from hundredths — A39); blocked dates in the month; «Exenta»; «Mes por medio». Then the month's **presence rules** exactly as the record will store them (C2 REC-4: rule key, roles, member names, «exclusiva» or not) — today's rules applied backward, like every restriction (R4), with the limitation stated in the table header: the overrides file cannot edit a presence rule (it transforms people, not `presence`), and C4 never asks for a `solverConfig` edit that changes v2 (A28) — so a presence rule that did not hold in a past month is either accepted as recorded, with R13's presence anomaly showing where it bites, or the month is not applied. Then a **balance preview**: for the `--preview-run` month, each person's 3-month carried balance per line (`DL`, `SL`, `BGV` with presence sub-lines folded in, `CORO`, Total = sum) computed by C2's ledger (IF2-10) over, for each month of that window, the record that will exist **after this plan is applied** — the planned body for a month planned «crear» or «reemplazar»; the **stored** record, through IF2-20 (Interfaces 2), for a month whose row is «sin cambios», «no lo escribió la reconstrucción: no se toca» or «editado después de reconstruir: no se toca», and for a window month outside `--months`; no record for a month skipped «sin servicios guardados» or with none stored — so Frank never consents to a balance built from a body the run will not write. The table names, per preview month, which of those it used. Every figure is shown exactly as the panel shows it: **one decimal** from the ledger's tenths through IF2-13 (A17, Interfaces 6). Then the **anomalies** (R13). Rows are sorted deterministically (month, then display name with `es` collation, then `_id`) | Frank reviews outcomes, not just inputs: the earlier failure was visible only as balances (evidence). Names stay out of the repository | The fictitious fixture's table matches a golden file, presence rules included; a newcomer shows «al día» before her join month; a preview month whose row is «editado después de reconstruir» feeds the ledger the stored record, not the computed body (the fixture's edited record differs from its computed body, and the preview figures match the stored one); a `--plan` path inside the repository is refused with exit 2 and no read |
| **R12** | **Stdout carries no member name and no document identifier.** Stdout prints: the resolved target (project · dataset · «DRY-RUN» / «APPLY» / «ROLLBACK») **before any read**; per month the planned action (R14) and counts (people, `in`/`out`/`exact` cells, overrides applied, anomalies); the number of cadence settings found, from `solverConfig` and from the overrides file separately (with a loud warning on zero — A2 below); the plan fingerprint; the paths of the two private files. For a refusal it prints only R13's name-free line. Stdout and stderr never carry a member `_id`, or a restriction, cap, week-exclusion, conflict or presence `_key`/`id`, and never a record's presence `ruleKey` (C2 REC-4, which is the config id unchanged, C2 RES-6). Those go only to the private files (R11, R13). This holds for every mode and every exit code, error paths included: an uncaught error is printed as its class and C4's own message, never with a document or request body attached | stdout reaches terminals, transcripts and logs; the private file is the only place names go. A key is not a safe stand-in for a name, because production's seed keys and some member ids embed first names (Evidence, «Document identifiers») | A test runs the fixture end to end and asserts that stdout and stderr contain no fixture name or alias, and none of the fixture's member `_id`s or rule keys. In every mode, a refusal included, the fixture uses **seed-shaped** identifiers that embed fictitious first names: a restriction keyed `d-anel`, a conflict `d-anel-beto`, a presence rule `d-beto-carla`, and a member `_id` `kidsMember-dani` on the worship roster. That way the test checks production's identifier shape, not only opaque `uid()`s |
| **R13** | **Anomalies are listed, never auto-resolved.** At least: a seat held by someone `out` for that role; a seat on a date where the holder is `unavailable` (any service), or rule-excluded for that role (weekend services only — A13); a join month whose first seat is **not** on that month's first counted service of the line (the person may have joined mid-month: R8's blocked-date override is the fix); an `exact` value ≠ seats held (R7); a cadence setting on someone not `"in"` for `Sun.Lead` (R6 — kept as the resolver returns it); a Tipo-eligible member **not ticked in today's pool** (the inference may overstate them); **«ticked today, never seated»** — for a person and line: some role of that line is `"in"` or `"exact"` in R4's resolver output (before R5) in at least one requested month, she is ticked in today's **stored** pool that C2's RES-1 maps to a role of that line (read from IF2-28's document), and R5 makes that line `out` in **every** requested month because she holds no counted seat in it inside the join window (the inference may **understate** her: «al día» where she may be owed). Printed per person and line, with the fix named: R8's join-month override. A cadence member's `Sun.Lead` never appears here (R6: not join-bounded). The A21 policy and D3 are unchanged — the anomaly makes the one systematic understatement visible, it decides nothing; a presence rule that applies at a counted weekend service of the month but has no presence seat there, or whose presence seat the ledger sets aside as `outside_population` (C2 LG-7, LG-15 — today's rule applied backward may not have held); a person added by an override (R8); **«miembro eliminado o fuera de alabanza: sus lugares no cuentan»** — a seat holder who is not on the worship roster the run read (IF2-27): a member deleted since (or a dangling reference), or one no longer in worship. She cannot be listed in the month's record (the resolver never sees her, R8 refuses her id, and for a deleted member the executor would refuse `member_unknown`, C2 WR-14 row 9), so the ledger sets her seats aside `not_in_record` (C2 LG-9 c) and the other members' shares at those services move. C4 passes IF2-27's rows as the ledger's `members`, so these holders are exactly the ledger's IF2-8 `diagnostics.unknownMembers` (a seat holder with no member document and no record listing, LG-15) over each requested month, computed with the record R11's preview rule uses for that month; listed per month and holder by `_id` (the run reads no name for a holder off the roster), so Frank sees the shift before `--apply`; two documents of one weekend type on one date (dropped by the ledger, C2 LG-1); one person in two voice seats of one service (her second seat set aside `second_seat`, C2 LG-4); an exact rule cut by a join month (R5); **«fecha bloqueada perdida»** — on a month planned «reemplazar», a date the existing record (parsed through IF2-20) holds as `unavailable: true` for a person and the planned body does not (the member deleted that past date since the record was written, or an override that added it was dropped): the replace would remove it from the snapshot, and C2 LG-6's union with live dates could then no longer protect it, so it is listed per person and date with the fix named — R8's blocked-date override restores it — and the replaced record is backed up first (R18). Three cases are **not** anomalies but refusals (exit 2, no table or plan written): a restriction name that does not resolve to exactly one member, or that names a member with no Tipo — IF2-15's `unresolved` / `ambiguous` / `no_tipo` (A7, L4); two exact rules covering one role key for one person in today's rules — the resolver's A38 refusal; and the cadence-plus-exact pair of R6 (A11) — the resolver's `cadence_and_exact` when it is in the rules, the validator's refusal when an override introduced it, its `person` resolved through C3's `resolveRulePersonId` over the same roster. Every **other** IF2-15 `ok: false` (its remaining refusals and every issue) refuses the same way. No override clears a resolver refusal (Interfaces 3, order). **How a refusal is printed:** stdout carries one **name-free line** per refusal: an ordinal (`rechazo 2 de 3`), the reason code, the rule kind (restriction, cap, week exclusion, conflict, presence, exact, cadence, override, plan binding), the role key and the month where they apply, and the report's path. It never carries a display name, alias, `_key`, `id` or member `_id` (R12). **Refusal report:** every refusal that happens **after** the reads (resolver, validator, overrides file, the plan binding of R15) also writes a private Markdown report to `--out` — already validated before any read (R11). Under the same ordinal, the report names each refused rule and member by display name, rule `_key` and member `_id`, with the reason and the fix. This is where Frank finds what to edit, and where he copies an `_id` for the overrides file (D8). A refusal **before** any read (a path inside the repository, a missing token, a month not past, a flag combination) writes nothing | Inference is lossy (evidence); Frank decides each case through the overrides file; A7/L4 refuse an unresolvable name | Each anomaly type has a fixture case and appears in the table, including «fecha bloqueada perdida» for a fixture reconstructed record holding a date the member has since deleted; each refusal exits 2 with no table or plan written, and each post-read refusal writes the refusal report (with the fixture names) while stdout stays name-free |

### Decision per month

Planned in the dry run by calling C2's write decision (IF2-21) with actor `reconstruction` — the same
function the executor (IF2-22) re-runs at write time, so its rows and order are C2 WR-14's and IF2-6
names every verdict; C4 adds only the skip of R1 and the labels. The table below is C4's mapping of
those verdicts to planned actions and labels, not a second decision.

| Existing record for the month (as read) | Planned action | Executor verdict | Table / stdout label |
|---|---|---|---|
| any, month not past | — (the run refused, R1) | `not_past_month` | — |
| none, month has no stored weekend services and no counted specials | skip (C4's own rule, R1) | — | «sin servicios guardados» |
| any `source`, intact, `contentHash` equal to the planned one | **no-op** (nothing sent) | `unchanged` | «sin cambios» |
| none | **create** with `expectedRev: null` | `created` (an `_id` collision at write time → `record_exists`, that month refused) | «crear» |
| `source` ≠ `"reconstructed"` (hash differs) — e.g. a v3 Auto confirm's record (A27) or a «Registrar» record | refuse | `not_reconstruction_owned` | «no lo escribió la reconstrucción: no se toca» |
| `"reconstructed"`, **not** intact | refuse | `record_edited` | «editado después de reconstruir: no se toca» |
| `"reconstructed"`, intact, planned hash differs | **replace** with `expectedRev` = the `_rev` read in the dry run; the table shows the per-person diff | `replaced` (a changed `_rev` → `stale_revision`) | «reemplazar» |
| a month planned **create** or **replace** whose body lists a `memberId` that has no member document when the executor reads it (C2 WR-14 row 9; IF2-22) | the planned create or replace (nothing extra is planned) | `member_unknown` — that month refused, the run stops (R16) | «crear» / «reemplazar» in the plan; the refusal in the apply report |

Every person a planned body lists is on the roster the dry run read, and `--apply` re-derives from
the live roster (R15), so a member deleted before the apply changes the fingerprint and refuses the
run before any write; `member_unknown` is reachable only for a deletion between that re-derivation
and the executor's own member read — a race the executor closes, not one C4 can plan around.

### Write protocol

| ID | Requirement | Rationale | Acceptance criterion |
|---|---|---|---|
| **R14** | **Decision per month.** Each requested month gets exactly one of the first seven rows of «Decision per month» above (the last row is a write-time refusal of a planned create or replace, not a planned action); no other action exists. A record the executor would call `unchanged` is never sent, whatever its `source` (both sides write nothing) | Parent L3, L6, A4, A27 (a month a v3 confirm recorded is that confirm's, permanently); IF2-21 is the one decision function the dry run and the executor both call; d_skeptic-delivery H2 (a losing `createIfNotExists` writer gets silent success) | One test per row of the matrix, asserting both the planned action and the executor verdict against the fake client, including `member_unknown` for a member the fake read client stops returning after the plan is re-derived |
| **R15** | **Consent attaches to bytes: the plan binding.** The dry run writes a plan file holding, per month: the action, the full planned body, its `contentHash`, and the existing record's `_rev`, `source` and stored hash (or «none»); the content hash of the overrides file (or «none»); the content hash of each replace backup (R11 c); the **anomaly list** and the **balance-preview figures** (member id → line → hundredths) Frank reviewed; a **service-input digest** — SHA-256 over a canonical serialization of every role document the run read in the join window (R5) and the preview window, each projected to `_id`, `_type`, stored date (`week` / `date`), effective counted flag and its voice seat references (`Lead`, `BGVs`, `Chorus`, member `_ref`s in stored order), sorted by `_id` (no `_rev`, `_updatedAt` or `published`, so publishing a draft or touching an instrument seat does not move it, R17); plus a **fingerprint** over all of it, excluding only the printed generation time. `--apply --plan <file>` re-derives everything from live data and the same overrides, and **refuses the whole run, writing nothing** (exit 2), if any part of the fingerprinted content differs from the file. It then hands the executor **only** the plan's create/replace actions, each with the `expectedRev` the plan recorded | Frank consents to the table he read; a seat swap, a member edit or an overrides edit between the dry run and the apply must send him back to the table, not slip past it — the same discipline as CLAUDE.md's «auto-merge approves a COMMIT». A seat edit in a past month can change the preview without changing any planned record, so the preview is bound too; and a voice-seat edit inside the windows the run read may change none of the derived figures yet still be a change to what Frank was shown as the run's evidence, so the inputs are bound by digest, not only through what they produce | Mutating one voice seat inside the join window or the preview window (even one that moves no join month and changes no planned body, anomaly or preview figure), one `unavailableDates` entry inside a requested or preview month, one override or one record `_rev` after the dry run makes `--apply` refuse with zero writes (fake client records no mutation); a seat outside both windows, publishing a draft, or an instrument or FOH edit changes nothing (R5, R17) |
| **R16** | **Sequencing and partial failure.** Writes go month by month, oldest first, one guarded mutation per month (records are independent documents; no cross-record invariant needs one transaction — IF2-22: for actor `reconstruction`, one guarded transaction per month). **No month is attempted after a month whose verdict is a refusal or a thrown error**: the run stops, reports which months landed and which did not, and exits 1. (Handing the executor one month per call satisfies this whatever the executor does with a list.) The report says, as `scripts/migrate-proposal-messages.mjs:194-200` does: a failed write may have landed — **run the dry run again before any repair**; landed months then read «sin cambios» | A stop is safer than continuing past an unknown state; idempotency (R17) makes the re-run the repair | Fixture: the second month's write fails → first month landed, third not attempted, exit 1; a fresh dry run plans only the missing months |
| **R17** | **Idempotent and deterministic.** Re-running the dry run after a successful apply plans zero writes («sin cambios» everywhere); re-applying an unchanged plan writes nothing. The planned bodies, the table and the plan are a deterministic function of the inputs. The clock enters **only** R1's past-month check and the executor's `now` / `currentMonth` stamps, never a planned body, a content hash or the fingerprint; the generation time is printed but excluded from every hash | Parent L6 re-runs per month; the review must be reproducible | Two dry runs over the same inputs produce byte-identical plan files except the printed time |
| **R18** | **Rollback = delete only what it wrote.** `--rollback --months …` plans the deletion of each month's record **only** if it has `source: "reconstructed"` and is intact (C2 WR-14 rows D1–D3); any other record is refused and listed. Before planning, the full content of each record to delete is saved to the private `--out` directory. **The same backup rule binds a replace:** a (non-rollback) dry run saves the full stored content of every record it plans «reemplazar» to `--out` before writing the plan, and the backup's content hash enters that plan (R15) — a replace re-snapshots `unavailableDates` from live data, and a past date a member has deleted since cannot be recomputed, so no replace overwrites a production record without a copy (the loss itself is listed, R13 «fecha bloqueada perdida»). **A rollback infers nothing:** it reads only the requested months' records (through the token-carrying client of R3) — no roster, no `solverConfig`, no role documents, no resolver, no ledger — and refuses `--overrides` and `--preview-run` (exit 2), so a later rule refusal, a stale rule name or an overrides-file error can never block it. Its plan holds, per month: the record's `_id` as read (never built), `_rev`, `source`, stored `contentHash`, the hash recomputed by IF2-19's `contentHashOfStored` (intact or not), the planned action, and the content hash of the backup file; its fingerprint covers all of it except the printed time. `--rollback --apply --plan <file>` re-reads those records, refuses the whole run with zero deletes (exit 2) if any fingerprinted field differs, and deletes through the executor (IF2-22) with `op: "delete"` and the `_rev` the plan recorded (row D4). After a rollback, those months read «sin registro, no cuenta» (F3) | Parent §11 C4 rollback («Delete reconstructed records (dry-run first, consent)»); A4; a record Frank or a v3 writer produced is not this script's to delete | Fixture: a reconstructed intact record is planned for deletion; a `source: "manual"` one and an edited one are refused; the backup file exists before the plan is written, for a planned delete and for a planned replace alike; a rollback over a `solverConfig` the resolver would refuse still plans and applies; a record whose `_rev` moved after the rollback dry run makes `--rollback --apply` refuse with zero deletes |
| **R19** | **Consent and runtime.** `--apply` and `--rollback --apply` run only after Frank's explicit consent in chat to **that plan file's fingerprint**, once per run (diagnosing ≠ consent; a consent never carries to a second plan). The script runs as `npx tsx --env-file=.env.local scripts/reconstruct-fairness-months.mjs …` (D1). It checks for its tokens **before constructing any client**: a dry run needs `SANITY_API_READ_TOKEN`; an apply or rollback-apply needs it **and** `SANITY_WRITE_TOKEN` (the executor's injected read client must see the dotted record, A2; its write client mutates). Its read client is built with the read token, `perspective: "published"` and `useCdn: false` — the three the executor asserts before any read (IF2-22) — and the same client serves the script's own reads. It introduces no environment variable | CLAUDE.md production-write rule; A2; the script cannot verify consent itself, so the procedure is part of the contract | The plan's runbook (R21) states the consent step; a missing token exits 2 with no client constructed |

### Guards, docs, retirement

| ID | Requirement | Rationale | Acceptance criterion |
|---|---|---|---|
| **R20** | **Visible to the guards.** (a) **The executor call lives in the CLI file.** C2's executor (IF2-22) is called only from `scripts/reconstruct-fairness-months.mjs`; the `scripts/lib` core computes reads, bodies, the table and the plan and may import the write-request module's pure functions (IF2-18–IF2-21) and the resolver (IF2-15, which is outside that module), but never calls the executor. Under C2's GU-5 executor rule the CLI file is therefore **always** a `protected-write` site, whatever else it reads or writes (IF2-23, C2 REC-9), so it is listed in `OPERATOR_TOOLING_ALLOWLIST` by exact `file#module` with a reason (reads protected role types and members' availability; writes only `fairnessMonth` through C2's executor; dry run by default; `--apply` bound to a reviewed plan) and a `removalOwner` (R22), and `protectedReadAudit.test.ts`'s pinned list gains it — never a directory or glob. Any **other** file of the delivery the scan flags gets its own exact entry; a file it does not flag gets none, because the suite refuses an unused exemption (`protectedReadAudit.test.ts:531-538`). (b) **The caller pin** is the write-request module's row in `PINNED_BEYOND_COMMIT`, whose scan covers `scripts/` as well as `app/` (A4; IF2-23); C4 adds every file of its own that imports the module — the CLI file and the `scripts/lib` core — to that row's exact importer list in its own change. The script never imports `fairnessMonthCommit.ts` | A new writer of production data must not be invisible to the audit or the caller pin (A4: «pinned like the commit modules and its pin scans `scripts/` too»); one executor caller is one file to retire (R22) | Both tests fail if the entry is removed or a second script imports the write-request module; a static test fails if the script imports `fairnessMonthCommit`, or if any `scripts/lib` file calls the executor |
| **R21** | **Docs in the same delivery.** `docs/SOLVER_AND_INFRA.md` (the `scripts/` toolbox section) gains a runbook: purpose, inputs, the token check, the consent step, the dry run → review → apply → second dry run sequence, rollback, the private paths, the rule «names never enter the repository», and the standing instruction **«after any seat edit, date move, «cuenta» flag change or member availability edit that touches a reconstructed month, re-run the dry run for that month»** — nothing else prompts it (C1 §9 «Facts the consumers must hold», C1-D7: the past-month rule is client-side, a date move can carry a service and its flag into or out of a past month, and a hand-built admin request can still set a past flag); a change of a service's «cuenta» flag in a reconstructed month is such an edit too, and a «reemplazar» row with its per-person diff then shows what the edit changed, for a fresh consent. The inference rules (R4–R9) are recorded in the fairness-record ADR (created by C2, GU-3 — A31 makes C2 the author of the record's ADR and gives C4 no ADR of its own; C4 adds its reconstruction section to it in C4's delivery), because they reject real alternatives (seats as eligibility; starting the ledger empty; everyone eligible from April). No `docs/SECRETS.md` change by C4: the two tokens already cover both halves (`docs/SECRETS.md:274-296`), and the «needed to read `fairnessMonth`» note on the read token is C2's (A2) | CLAUDE.md «keep documentation current»; ADR bar | Docs reviewed in the C4 code review |
| **R22** | **Retirement.** Once C7 records that the last v2-confirmed month is reconstructed and the cutover's rollback window is closed, the script becomes a retired writer: the CLI file — the one executor caller and the one audit entry (R20 a) — imports `./lib/sr-retired-writer.mjs` and calls `assertRetiredWriter("…")` as its first statement, and its entry moves from `OPERATOR_TOOLING_ALLOWLIST` to `RETIRED_ONE_SHOT_WRITERS` (whose test requires exactly that import and call in the registered file, `protectedReadAudit.test.ts:457-462`, and pins the list's length). Owner: C7's checklist (C7 Step 12). Until then it stays live, because rollback needs it | Precedent `protectedReadAudit.ts:307` (`RETIRED_ONE_SHOT_WRITERS`); an orphan production writer is a standing risk; a `scripts/lib` executor caller could not carry the gate the test looks for | C7's plan carries the step |
| **R23** | **The dry-run test, fictitious data.** A vitest suite drives the script's pure core and its CLI wiring with **injected fake Sanity clients** (read and write) and a fictitious world (six to nine people, some covering more than one case; three past months, weekend and special services — one counted, one uncounted —, drafts, one cadence member, one exact rule, one presence pair, one newcomer, one excluded-but-seated member, one member ticked in today's Sunday pool and never seated (R13's «ticked today, never seated»), one worship member without `voz`, one member with absent and one with empty `ministries`, one kids-only member, one seat whose holder has no member document (a deleted member), blocked dates and a week exclusion, one existing reconstructed record, one manual record, one edited record; rule keys and one worship member `_id` of production's seed shape, embedding fictitious first names — R12). It never touches Sanity, the network or `.env.local` | Precedent `scripts/__tests__/migrateProposalMessages.test.ts` (the one-shot writer is never executed; its rules are asserted) | See «Acceptance and verification» |

## Scope

### In scope

- `scripts/reconstruct-fairness-months.mjs` and its pure core under `scripts/lib/`.
- Its test suite (R23), its audit and caller-pin entries (R20), its runbook and ADR section (R21).
- Applying, **with Frank's consent**, the records for August and September 2026, and October 2026 on
  or after 2026-11-01 (R1, A21).

### Non-goals

- The record's shape, the executor, the writer's other actor (Auto confirm, «Registrar»), the ledger
  formula, the formatter, the panel — C2.
- The cadence setting's storage and UI — C3. The toggle — C1.
- Running the re-runs for v2-confirmed months at cutover — C7 runs this script as each month becomes
  past (C7 Step 10); C4 only provides it.
- Inferring eligibility from seats served (parent §10), or recovering past pool ticks from Sanity's
  document history (it starts 2026-09-29).
- Any write to role documents, members, or `solverConfig`; toggling any service's
  `countsForFairness` (no app surface can for past months — A25, client-side per C1 §6.0 and C1-D7;
  C4 reads the flags live and binds them in the plan, R15).
- Writing the current or a future month (R1; those belong to the v3 writers, L3).
- Reconstructing months before the first stored service (April 2026 holds one service; it is only
  reconstructed if Frank lists it).

## Behavior and invariants

- **Required behaviour:** R1–R23.
- **Preserved:** CDMX dates (service month = stored date string); `saturdarSongs` untouched; the five
  member seats are read through C2's builders; canonical documents only; `_key` on every array item
  (minted by C2's module); no `revalidate*` call is needed (no ISR page reads `fairnessMonth`, C2
  WR-13, and the script changes no content a page renders); v2 behaviour unchanged (records are
  inert under v2, parent §13).
- **Data:** the only documents this script can create, replace or delete are `fairnessMonth`
  records it wrote, of past months, through C2's executor (A4). It reads members' availability,
  which is why its outputs are private.
- **Security/privacy:** no member name, and no document identifier that may embed one (R12), in
  the repository or on stdout; no member name in Sanity beyond the
  display-name text C2's record stores; the record's dotted id keeps it out of unauthenticated reads
  (A2); private files only under a path outside every working tree.
- **Interaction with the policy:** the DL join months this script records are the start of each
  pre-cutover member's DL line, so they decide where the DL floor's look-back begins (F10); the
  cadence setting it records makes the cadence members' Sundays set-asides in those months (F5, F7);
  a month it skips, or that is not yet past, stays «sin registro, no cuenta» (F3, A21).
- **Failure and recovery:** a failed read → nothing written, exit 1; a refused input or a missing
  token → nothing read or written, exit 2; a partial apply → stop, report, re-run the dry run (R16);
  a bad record discovered later → correct the overrides file and re-run (replace, R14), or roll back
  (R18).

## Decisions

| ID | Decision | Choice | Why | Tradeoffs | Owner |
|---|---|---|---|---|---|
| D1 | Runtime | `npx tsx --env-file=.env.local`, keeping the `.mjs` name | It must import C2's TypeScript modules; bare `node` cannot resolve their extensionless imports (`scripts/requeue-role-notices.mjs:18-27`, `scripts/seed-solver-config.ts` header). The task text's «node --env-file» yields to that evidence | One more tool in the command line | Claude |
| D2 | Month scope | Strictly past months only; current/future refused | Parent L3, A4, A21 | October 2026 cannot be applied before 2026-11-01; a v2-confirmed current month waits until it is past | Parent |
| D3 | Join granularity | Per line (DL, SL, BGV, CORO) | F10 starts each line at its first record; A21 lets seats delay a line's start | A member who only ever sang Choir is `out` for BGV until she first holds a BGV seat — conservative (no debt), correctable by override; when she never held one and is ticked in today's pool, R13 lists her («ticked today, never seated»), since «al día» may then hide a debt | Claude |
| D4 | Cadence members' DL | Not join-bounded; setting applied | L6 and A21 forbid seat inference of eligibility; their Sundays are set-asides anyway (F5, F7) | Relies on the setting being present, or given in the overrides file (A2 below; parent A22, A28) | Claude |
| D5 | Where names go | Private table and report files only; stdout free of names **and** of document identifiers (rule `_key`/`id`, member `_id`), with refusals given as ordinals | Public repository; transcripts and logs; printing by `_key`/`_id` as a «name-free» handle (refuted: production's seed keys and some member ids embed first names, Evidence «Document identifiers») | Frank must open a file to review, even to locate a single refusal | Claude |
| D6 | Apply binding | Re-derive and refuse on any difference from the reviewed plan, preview and anomalies included | Consent attaches to what was read | Any concurrent edit of a past month forces a new review | Claude |
| D7 | Write granularity | One guarded write per month, stop on first refusal or failure | Records are independent; idempotent re-run is the repair | A crash leaves some months recorded — visible, recoverable | Claude |
| D8 | Overrides identity | Member `_id` | Names change and collide; the record is keyed by id | Frank copies ids from the table | Claude |
| D9 | Unresolvable restriction name | Refuse the run | Parent L4, A7 (every rule name must match exactly one member); applying half a rule set would misstate someone silently | A stale rule blocks reconstruction until fixed in the rules panel | Parent |
| D10 | Skip predicate | A5's «no stored weekend services and no counted specials» | One definition of «a month with services» across the program; a month with only uncounted specials contributes nothing | A camp-only month gets no record — correct, since it has no line to balance | Claude |
| D11 | Override scope | Overrides transform the resolver's body only; the `config` handed to the resolver is today's, unaltered; a resolver `ok: false` (any reason, `cadence_and_exact` included) is terminal for the run | The same `solverConfig` refuses v3's Auto (A11; C2 §7.4 row «C6»; C3 §6.12), so the rules must be fixed anyway; a second, override-edited config path would let the reconstruction record a rule set the live solver rejects, and would need a reverse map from resolved roles to patterns that does not exist (IF2-16, C2 RES-2, is one-way) | A contradictory rule set blocks reconstruction until fixed in the rules panel, as D9 | Claude |

## Assumptions

| Assumption | Impact if false | Validation | Failure response |
|---|---|---|---|
| A1 — C2 ships the items C2 §7.4 row «C4» lists (IF2-1–IF2-3, IF2-6, IF2-8–IF2-11, IF2-13, IF2-15, IF2-18–IF2-28), plus IF2-4 (the body type, not the route) and IF2-16 (cited for D11 only), under the IDs this spec cites, and renames none without updating this spec (C2 §7 lead-in) | C4 cannot be built without a parallel writer, a second formatter, a second record parser or seat rule, or GROQ of its own for the roster and the rules (R3 forbids it; a hand-written worship filter is exactly where the legacy team is dropped, `app/ministries.ts:60-75`) | C2's spec text, checked in this revision: §7.2 lists every cited ID, §7.3 defines it, and §7.4 row «C4» states C4's obligations as this spec does. **True as of this revision** | Stop; amend C2, not C4 |
| A2 — Frank sets «Mes por medio» on the cadence members (C3, inert under v2 — A8, A22, A34) before the dry run, or lists them in the overrides file — the overrides file, not the setting, for a cadence member who still carries a v2-only exact `Sun.Lead` count before the flip (A28; R6 case c) | The cadence members read as ordinary DL members in the lookback | The dry run prints how many cadence settings it found, from `solverConfig` and from overrides, and a loud warning on zero (R12) | Frank sets them or adds overrides; re-run the dry run |
| A3 — Today's Tipo is close to what held in Aug–Oct for most members | Wrong eligibility for someone whose Tipo changed | The «not ticked today», «ticked today, never seated» and «seat while out» anomalies; Frank's review | Overrides: a status or exact rule for someone still listed; for someone who has since lost `voz` (no item), R8's «adding a person» |
| A4 — Stored `unavailableDates` for Aug–Oct are still largely present | Someone shows owed for a date they had blocked | Blocked-date counts per person in the table; Frank's review | Overrides: add the blocked dates (R8), not `out` for the whole month |
| A5 — `.env.local` targets the production dataset when Frank intends it | Records land elsewhere | The target line printed before any read (R12) | Abort; fix the environment |

## Open questions (non-blocking, with defaults)

| Question | Why it matters | Recommendation and why | Tradeoffs | Owner | Blocking? | Resolution point | Bounded default |
|---|---|---|---|---|---|---|---|
| Q1 — Does a seat in a **counted special** set a join month? | A camp set could start someone's line early | Yes: D14 makes it a seat of that line, and the ledger counts it (IF2-11 keeps it). **Moot for Aug–Sep 2026 in practice**: their specials were created before C1 ships and read uncounted, and no app surface can toggle a past month (A25) — but the rule is client-side (C1 §6.0, C1-D7), so a hand-built admin request or a date move bringing in a later, counted special could still make one count (C1 §9 «Facts the consumers must hold»). **Not moot for October 2026**: it is the current month, so a special created in October after C1 ships may be counted, and its flag can change until October becomes past (C4 cannot run on October before 2026-11-01, A21). Live too for every later month a C7 run reconstructs. R15 binds whatever flag the dry run read | None material | Frank | No | C4 dry-run review | Yes |
| Q2 — Should a Tipo-eligible member who is not ticked in today's pool default to `out`? | Today's ticks may encode a deliberate exclusion Tipo does not | No: the rule is Tipo; the anomaly list (R13) names each case for an override | Frank reads more anomalies | Frank | No | C4 dry-run review | `"in"` + anomaly |

## Parent issues

Open: none. Every gap this child raised is settled by an amendment row.

Resolved by the amendments (text removed; IDs kept so sibling citations still resolve):
PI-1 «October before 2026-11-01» → **A21**; PI-2 «v2-confirmed months not yet past at cutover» →
**A21**, with A27 for a month a v3 confirm includes; PI-3 «L3 names no delete path» → **A4**; PI-4
«seats vs never inferring eligibility» → **A21**; PI-5 «when the cadence setting is saved» → **A22**,
as amended by **A28**; PI-6 «engine of a reconstructed record» → **A4**; PI-7 «§13 "→ C4" still
reads Aug–Oct» → **A37**.

### Sibling changes this spec depends on (not made here)

None open. Applied by their owners and removed from this table (each checked in the sibling's text
on 2026-10-05): C2's earlier rows (the dotted id and the executor's token, the formatter over tenths,
the freezing-services builder, a reconstruction body without `source`, WR-17's «transforms», A38's
`overlapping_exact` refusal and RES-8's invariant, the one-seat-per-service rule) and C6's S-6;
and C4's former rows 1–6 on C2 — row 1 as IF2-27 and row 2 as IF2-28 (C2 RD-6), row 3 in C2
WR-17's wording, row 4 as IF2-20 (C2 RD-2), row 5 as IF2-11 (C2 LG-4), row 6 in IF2-23 and C2
REC-9, WR-16 and GU-5 (the CLI file is the executor's one call site outside `app/`, with an
unconditional `OPERATOR_TOOLING_ALLOWLIST` entry, and both the CLI file and the `scripts/lib` core on
the importer pin). C2's asks of C4 are applied here: R20's unconditional audit entry, WR-14 row 9's
`member_unknown` and the names read, the read client's perspective and CDN, replace and delete as
guarded patches — now by citation of IF2-22 (Interfaces 2, R14, R19, R20) — and the
«miembro eliminado» anomaly from `unknownMembers` (R13). C3's ask (the `RosterMember` shape with
`ministries`, projected by the roster read) is met by citing C3 §7 item 4 and IF2-27 («Consumes from
C3»). C1's qualifier on the past-month rule is applied in the Evidence table, «Consumes from C1», R21,
the Non-goals and Q1.

## Acceptance and verification

All with fictitious data, injected fake clients, no network (R23), plus the repository's gates
(`npx tsc --noEmit`, `npm test`, `npx eslint .` with 0 errors).

| Requirement | Acceptance evidence | Verification method |
|---|---|---|
| R1 | Current/future month refused before any read; month with no weekend service and no counted special skipped; month by stored date string | Unit + CLI tests |
| R2 | No mutation method and no `fairnessMonthCommit` import in the script or its lib; every mutation in the fake log issued by the executor; no `source` set by the script | Static scan test; fake-client mutation log |
| R3 | A failed read writes no file and prints no fingerprint; a missing read token exits 2 with no client constructed; an absent `solverConfig` exits 2 with no file; members with absent and empty `ministries` present, kids-only member absent; `drafts.**` ignored; the read client is built with the token, `published` and `useCdn: false` | Fake client that rejects / returns overlays / returns `null` for the config; CLI test |
| R4–R7 | Golden table for the fictitious world: newcomer `out` before her join month per line; excluded-but-seated member `out` + anomaly; a two-line exact rule cut by a join month leaves a valid body and an anomaly; cadence member `"in"` + `alternate` for `Sun.Lead` in all months, her lines otherwise bounded; a cadence member excluded from `Sun.Lead` today keeps `alternate` (as RES-5 returns it) with the anomaly; a seat after the join window changes nothing; cadence + exact refusal (A11) from the rules (resolver `cadence_and_exact`; a cadence «normal» override does not clear it) and from the overrides file (validator; removing the override clears it); case (c): «alternate» + `Sun.Lead` `"in"` by override over a rules-side `Sun.Lead == 2` passes; exact-rule mismatch listed from the ledger's integer counts | Golden-file test |
| R8 | Overrides win and are marked; the replacement rule (A38) leaves exactly one exact count per role key, and an incomplete replacement refuses; an override adds a worship member without `voz` and lists the addition; an id off the worship roster refuses; each invalid file refuses with exit 2 before any record is built; out-of-run months listed | Table-driven tests |
| R9 | Snapshot holds only the month's dates; week exclusions only on weekend dates | Unit test |
| R10 | `source: "reconstructed"`, `engine: "v2"`, `environment: "local"`, the script's `recordedBy` marker on every planned record | Assertion on the plan and the fake write log |
| R11 | `--out`/`--overrides` inside the repo (incl. via symlink and another worktree) refused; table and preview match golden (one decimal and the saldo words via IF2-13); services listed with their «cuenta» flag; newcomer «al día» before joining; exact balances sum to zero per line per service | Path tests; golden file; ledger property check |
| R12 | No fixture name, alias, member `_id` or rule `_key`/`id` on stdout/stderr in any mode, refusals and error exits included. The fixture uses seed-shaped, name-bearing identifiers (`d-anel`, `d-anel-beto`, `d-beto-carla`, `kidsMember-dani`) | Captured-output test |
| R13 | Every anomaly type appears, including «ticked today, never seated» for the fixture member ticked in today's Sunday pool with no counted seat (and not for the cadence member's `Sun.Lead`), the presence anomaly, an override-added person, and «miembro eliminado o fuera de alabanza» for the fixture seat whose holder has no member document (from the ledger's `diagnostics.unknownMembers`, listed by `_id`); each resolver refusal reason (`unresolved`, `ambiguous`, `no_tipo`, `cadence_and_exact`, A38's `overlapping_exact`, and one presence refusal) refuses with exit 2 and no table or plan written. Stdout gets the ordinal, the reason code and the rule kind, never a name, `_key` or `_id`. The private refusal report names each rule by `_key` and each member by display name and `_id`; cadence + exact introduced by an override refuses through the validator; an untransformed resolver body always passes the validator (A38, asserted on the fixture) | Fixture cases |
| R14 | One test per decision-matrix row: the planned action (IF2-21) and the executor verdict (IF2-22) agree | Fake clients with seeded records |
| R15 | Any voice-seat change after the dry run inside the join or preview window (incl. one that moves no join month and no derived figure, caught by the service-input digest) → `--apply` refuses, zero mutations; publishing a draft or an instrument edit does not | Fake client mutation log |
| R16 | Mid-run failure → stop, report, exit 1; next dry run plans only the rest | Fake client failing on the second write |
| R17 | Two dry runs → identical plans (time excluded); apply then dry run → zero writes | Determinism test |
| R18 | Only reconstructed + intact records deleted; backups written first, before a delete and before a replace, each hash in its plan; refusals listed; a rollback reads no roster, config or roles and refuses `--overrides`; it plans and applies over a `solverConfig` the resolver would refuse; a moved `_rev` refuses with zero deletes | Fake clients |
| R19 | Missing token (either, for an apply) → exit 2, no client constructed; consent step in the runbook | CLI test; doc review |
| R20 | Audit list pins the CLI file's exact entry (always flagged under GU-5, IF2-23) and no unused one; the write-request module's caller-pin row lists the CLI file and the `scripts/lib` core and its scan covers `scripts/`; no `scripts/lib` file calls the executor | `protectedReadAudit.test.ts`; `serviceCommitCallers.test.ts`; static test |
| R21–R22 | Runbook and ADR section present; C7 plan carries retirement | Code review of the delivery |
| Production | For each applied month: Frank's consent to the fingerprint is in the chat; the post-apply dry run reports «sin cambios»; the C2 panel preview shows the months as «reconstruido» and Frank reads the balances as correct | Manual, recorded in the worklog and the C4 PR |

## Review handoff

- Review order: after the parent, C1, C3 and **C2** (whose §7 must define every `IF2-` ID «Interfaces →
  Consumes from C2» cites); before C5–C7. A reviewer checks C4's citations against C2 §7, never a
  copy kept here.
- Critical tier: adversarial plan review loop, two sequential fresh `APPROVED` verdicts on unchanged
  text; review log beside this file.
- Evidence: this file's Evidence table; private `owt-agent-logs/sdd/2026-10-05-solver-v3-fairness/`
  (`evidence/u_real-data.md`, `u_history-derivation.md`, `u_config-rules.md`,
  `d_persistence-ux.md`, `d_skeptic-delivery.md`) — they contain member data and stay out of this
  repository.
- Prior planning dialogue excluded from reviewers: yes.
- A material change here that touches L2/L3/L6 or C2's interface propagates to the parent and C2.

## Terminal state

`READY_FOR_ADVERSARIAL_REVIEW`, after C2 (review order: the parent, C1, C3, C2, then C4). Every C2
item this spec cites is in C2 §7 (IF2-1–IF2-4, IF2-6, IF2-8–IF2-11, IF2-13, IF2-15, IF2-16, IF2-18–IF2-28),
and no «Sibling changes» row is open. Per Frank's go-ahead of 2026-10-05 for the interface
consolidation, the review loop restarts on this text with a fresh churn cap. No open parent issue.
