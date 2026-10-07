# Decision records

Short notes answering **"why is it like this?"** for choices you can't infer from
the code. One decision per file, newest number highest.

The rest of `docs/` says *what the system does today*. These say *what we chose
and what we turned down.* When the two disagree, `docs/` is right about the
present and the ADR is right about the history — fix the ADR's Status, don't
delete it.

## When to write one

Write an ADR when **a real alternative was rejected** and the reason isn't
obvious from reading the code. The test: would a competent person six months
from now "fix" this by undoing it?

Write one for:

- A pin, override, or version floor that looks arbitrary (ADR-0001, ADR-0002)
- Code that looks like a bug or a violation of a stated invariant but isn't (ADR-0005, ADR-0007)
- A thing deliberately *not* done, where the obvious move is to do it (ADR-0006)
- An upgrade attempted and reverted, so nobody re-runs it (ADR-0003)
- A tuning value that was measured, not guessed (ADR-0004)

**Don't** write one for: normal implementation choices, anything the code says
plainly, or a decision with no rejected alternative. Routine work does not need
an ADR — most changes shouldn't produce one. Rules and invariants belong in
`CLAUDE.md`; how a subsystem works belongs in its `docs/*.md`.

## Format

Copy [`TEMPLATE.md`](TEMPLATE.md). Keep it under a page. Number sequentially.
Prefer quoting real evidence (a commit body, a measurement, a production count)
over reconstructing reasoning from memory.

**Status** is one of: `Accepted` · `Accepted, amended by ADR-NNNN` (the decision
still stands, but a later record narrowed or carved an exception out of it) ·
`Superseded by ADR-NNNN` · `Reversed` · `Rationale not recorded` (the decision is
real and load-bearing, but nobody wrote down why — a known gap, not a guess).

## Index

| # | Decision | Status |
|---|----------|--------|
| [0001](0001-npm-overrides-for-transitive-pins.md) | Pin transitive dependencies with npm `overrides` | Accepted |
| [0002](0002-node-pinned-to-exact-22x.md) | Pin `engines.node` to exact `22.x`, not a range | Accepted |
| [0003](0003-eslint-9-with-a-warning-backlog.md) | Stay on ESLint 9; ship warnings as a visible backlog | Accepted |
| [0004](0004-solver-single-search-worker.md) | Solve with 1 search worker to stay on free-tier CPU | Accepted, amended by [0046](0046-auto-sends-no-fairness-history.md) (1 vCPU; 1 worker stands) |
| [0005](0005-play-history-bounded-by-week.md) | Bound play history by week, not by a published-role join | Accepted |
| [0006](0006-approval-keeps-sibling-proposals.md) | Approving a proposal keeps the other proposals | Accepted |
| [0007](0007-client-side-auth-keeps-pages-static.md) | Read auth client-side so member pages stay static | Accepted, amended by ADR-0020 (seven worship pages gate server-side) |
| [0008](0008-forced-dark-theme.md) | Force dark mode app-wide | Superseded by [0016](0016-light-mode-revived-by-tokenisation.md) |
| [0009](0009-redesign-variants-abandoned.md) | Abandon seven UI redesign variants for "Backstage" | Rationale not recorded |
| [0010](0010-specials-fill-locally-not-in-the-solver.md) | Fill special services locally; move the rules to Sanity | Accepted, amended by [0042](0042-the-fairness-history-is-derived-from-stored-services.md) — P6 implemented 2026-08-03 |
| [0011](0011-serialize-special-identities-globally.md) | Serialize special-service identities with one global coordinator | Accepted |
| [0012](0012-grid-drag-excludes-swap-touch-and-auto-scroll.md) | Grid drag moves one seat, desktop only, with no auto-scroll | Accepted |
| [0013](0013-smtp-sends-stay-serial.md) | SMTP sends stay serial, and the recipient cap sits below the seat count | **Reversed** 2026-08-27 — `SEND_CONCURRENCY` is 8 with the Gmail sender |
- [ADR-0014: Two Playwright configs](0014-two-playwright-configs.md) — why the write-safety harness is not reused for visual regression
- [ADR-0015: A third root layout, at a dynamic segment](0015-gallery-root-layout.md) — why the theme gallery's layout cannot be moved upward
- [ADR-0016: Revive light mode by tokenising colour](0016-light-mode-revived-by-tokenisation.md) — **supersedes ADR-0008**; why `dark:` variants and a partial-surface revival were both rejected
- [ADR-0017: Serve the theme gallery without a session](0017-public-theme-gallery.md) — why an auth boundary moved, and why the `/auth/` placement that needs no matcher edit was rejected
- [ADR-0018: Keep lyrics and chord charts as independent fields](0018-lyrics-and-charts-are-independent.md) — why `CHORD_MARKER_RE` must not route the song editor payload
- [ADR-0019: Ship Kids as its own vertical; generalize at the third ministry](0019-generalize-at-the-third-ministry.md) — why `kidsPair`/`kidsSchedule` are Kids-specific and generic ministry schemas were deferred
- [ADR-0020: Gate ministry isolation per page, not in the middleware](0020-ministry-isolation-gates-per-page.md) — **amends ADR-0007**; why seven worship pages became dynamic and their `revalidate` exports are now inert
- [ADR-0021: Kids alternatives spend a bounded amount of fairness, not just ties](0021-kids-alternatives-spend-fairness-not-ties.md) — why «Otra opción» reaches one rest-generation back instead of only reshuffling ties, and the two plausible tests that proved nothing before the third one caught it
- [ADR-0022: An unpublished Kids Sunday does not count as served](0022-unpublished-kids-sundays-do-not-count-as-served.md) — why the fairness clock filters `published == true` while the editing grid beside it deliberately does not, and why an abandoned draft is the ordinary case rather than the exotic one
- [ADR-0023: The message thread does not bump `APPROVAL_RECEIPT_VERSION`](0023-thread-does-not-bump-the-approval-receipt.md) — why a field added to `setlistProposal` is not a "fingerprinted shape change", and what bumping it would do to the 6 live approval receipts
- [ADR-0024: Read state belongs on neither `setlistProposal` nor `teamMembers`](0024-read-state-belongs-on-neither-document.md) — why both obvious homes for unread marks turn a page view into a write on a protected, revision-asserted document
- [ADR-0025: Send mail through a dedicated Gmail account, not the church mailbox](0025-mail-sends-through-a-gmail-account.md) — the 140-send measurement that justified leaving `contacto@example.org`, and the alternatives rejected on the way. Written 2026-08-24 as ADR-0023, never merged, salvaged and renumbered 2026-08-28
- [ADR-0026: A failed send is not re-pended](0026-failed-sends-are-not-re-pended.md) — three designs and three adversarial review rounds that all failed to safely retry a failed send, and the two nodemailer facts and one Gmail behaviour that killed them
- [ADR-0027: Agent verification on dev uses a local read-only runner, not a server login path](0027-agent-dev-verification-is-a-local-read-only-runner.md) — why `scripts/dev-verify.ts` signs in as a dedicated member with no «Tipo» instead of minting a server verification session, and the `loginEvent`/`lastSeen` consequences accepted along the way
- [ADR-0028: Shared predicates live outside client modules](0028-shared-predicates-live-outside-client-modules.md) — why `paintsDayCard` is in `utils/` and not beside `DayCard`
- [ADR-0029: "Tipo" is the only worship eligibility axis](0029-tipo-is-the-only-worship-eligibility-axis.md) — why soft retirement was deleted rather than repaired, the defect that forced the choice, and the one warning capability lost with it
- [ADR-0030: The browser floor is iOS 15](0030-the-browser-floor-is-ios-15.md) — why `AbortSignal.timeout` was reverted to `AbortController`, and why none of the three gates can see a Safari-16-only API
- [ADR-0031: Motion goes through one lazily loaded library, under an iOS 15 floor](0031-motion-library-under-an-ios-15-floor.md) — why `motion` and not CSS-only hooks, why it is importable only from `ui/`, and what the reduced-motion contract is
- [ADR-0032: Layer 1 of the notification outbox runs on Google Cloud Scheduler](0032-layer-1-runs-on-cloud-scheduler.md) — why the five-minute flush moved off GitHub's starved `schedule`, why not Vercel Pro, and the third home `CRON_SECRET` now has
- [ADR-0033: Retire the theme announcement rather than persist its dismissal](0033-the-theme-announcement-is-retired.md) — why a `localStorage` dismissal kept re-showing the banner to members who had dismissed it, and why neither a cookie nor a Sanity flag was worth spending on a month-old notice
- [ADR-0034: A dialog effect that moves focus depends on edges only](0034-dialog-focus-effects-depend-on-edges-only.md) — why `CueDialog`'s focus effects deliberately omit `onDismiss` and two ref props, the three typing surfaces that broke when they did not, and why `useCallback` at the call sites was rejected as the fix
- [ADR-0035: The Control Room is the page — the admin shell is gone](0035-the-admin-shell-is-gone.md) — why `/admin`'s bordered shell, its per-tab panel boxes and its six copies of the tab bar were deleted rather than repaired in CSS, and why the planner's full-screen portal and `MonthGenerator`'s hand-centring stay regardless. **Amended 2026-09-28 by ADR-0044**: the Servicios board is no longer a horizontal scroller
- [ADR-0036: A «Noche de alabanza» is a special's `format`, not a fourth role type](0036-worship-night-is-a-special-format.md) — why per-song leaders are a `special_role.format` flag rather than a fourth document type, and the release-window hazard of running the old writers against the new data mid-rollout
- [ADR-0037: The publish transition's setlist notice is not debounced](0037-the-publish-notice-is-not-debounced.md) — why «Setlist listo» took 5–10 minutes to reach the team, why retuning the debounce globally and raising the Scheduler to `*/1` were both rejected, and what publish-then-edit costs now
- [ADR-0038: The lexicographic objective's weights use per-tier maxima](0038-objective-weights-use-per-tier-maxima.md) — why the solver's eight-tier weight ladder outgrew CP-SAT's integer-objective ceiling (INT64_MAX / 2) on ordinary months, why ortools' `MODEL_INVALID` was indistinguishable from an infeasible fairness tier and so lost fairness optimisation in silence, and why months with history degrade-and-report instead of failing — giving up the floating-point objective `main` fell into on some of them (trade-off accepted 2026-09-23)
- [ADR-0039: MCP client registration is stateless DCR](0039-mcp-client-registration-is-stateless-dcr.md) — why the client id is a signed token and nothing is written to Sanity at registration, why CIMD was not advertised despite MCP 2026-07-28 preferring it, and the `jose@6`/next-auth `jose@4` nesting the pin causes
- [ADR-0040: MCP reads mirror the readiness loader and the publish check instead of widening them](0040-mcp-reads-mirror-the-readiness-loader-and-publish-check.md) — why `loadServiceSnapshot` and `publishRefusalFor` are pinned copies of writer-owned logic rather than widenings of it, the three tests that pin them, the one place the copy deliberately sees more (`setlistDrafts`, issue #97), their exits (D2 at P3, D1 only by a critical-tier widening) and why neither may be consolidated in a routine cleanup. Released with P1 2026-09-25 (PR #98, `main` `a04edb43`). **Amended 2026-09-26 by MCP P3: D2 superseded** — the verdict is one function, `publishVerdict`, called by the publish writer and by `publishRefusalFor`; D1 unchanged; the assertion-stage residual a read cannot see is stated there
- [ADR-0041: Pins are fixed variables, and the rules they contradict go soft under a proven ceiling](0041-pins-are-fixed-variables-and-rules-go-soft-under-a-ceiling.md) — why a pinned seat is a fixed variable with scoped candidacy rather than a removed seat, why the hard spreads give pin slack keyed on the SERVICE (not the role, and not by subtraction), why every contradictable rule goes soft per instance instead of an enumerated exemption list, and how solving for the violation ceiling first reconciles the soft pair rule with ADR-0010: the number of rules set aside is never increased for fairness. Seven rejected designs, each killed by execution
- [ADR-0042: The solver's fairness history is derived from stored role documents, not `localStorage`](0042-the-fairness-history-is-derived-from-stored-services.md) — **amends ADR-0010**; why the history's per-browser gap is closed by a server-side derivation over canonical weekend role documents rather than a stored history document, the staged dormant-then-cutover switch (`SOLVER_HISTORY_SOURCE`), the diff tool's third `unverified` verdict for the H3 narrowing, and the known limitation that the history still only feeds a solver objective ADR-0038 shows is skipped on most real months (issue #94, open). Delivery 1 released 2026-09-26 (PR #104, `main` `24209e11`), dormant; **Delivery 2 (the cutover flip, `"derived"`) released 2026-09-28 (PR #108, `main` `98aa67a9`)**; Delivery 3 waits on Gate D
- [ADR-0043: Admin write routes delegate to `*Commit` domain modules, and the MCP calls the same modules](0043-admin-writes-delegate-to-commit-modules.md) — why the four admin write routes keep only authorization and hand everything else to `app/utils/*Commit.ts`, so the MCP write tools share one code path with `/admin`; the registry move and the caller pin that replace the per-route entries, the SSE buffering that makes a tool finish inside `/api/mcp`, the SR-verification gap stated rather than excepted, and why calling the route internally, a second writer in `app/mcp/`, or an injected `writeClient` were rejected.
- [ADR-0044: The Servicios board scrolls vertically, beside a sticky Participaciones and a stowable rail](0044-the-servicios-board-scrolls-vertically.md) — **amends ADR-0035**; why R5 ruling 5's horizontal snap track of 380 px cards (~1.7 in view at the 1280 cap) became an auto-fill grid scrolled by the page, with Participaciones sticky at the rail's offset and the `lg+` rail user-collapsible to the planner's 56 px icons-only state (`owt_admin_rail_collapsed`, per browser); and why track buttons, an inner scroller, lifting the 1280 cap and hiding the rail were rejected
- [ADR-0045: Every planner-grid occupant gets a named chip — no `+N`](0045-every-grid-occupant-gets-a-named-chip.md) — retires D7's cap-at-`target`-then-`+N` on Lead/BGV/Coro: the over-target occupant is exactly the one the admin needs to name and drag, and `+N` named nobody and had no drag handle. What stays — `hasTarget`, the amber cell and its «Por encima del objetivo» line, the DD11 picker-row anchor as the touch route — and why a draggable `+N`, a `+Name` label and a `title` hover list were rejected.
- [ADR-0046: Auto sends no fairness history; an exact count leaves its role's band](0046-auto-sends-no-fairness-history.md) — **amends ADR-0042, ADR-0038 and ADR-0004**; why the planner stopped sending the derived history (it overflowed the objective on every real month, and when made to fit it gave occasional leaders the Sundays their rare history said they were owed), why a member with an exact `==` count for one role leaves that role's band (a fixed 2 inside the band let anyone lead twice), why the sequential objective («Fix B») was not built, and the 1 vCPU solver. Undo: `SOLVER_SENDS_HISTORY = true`
- [ADR-0047: The trailing Saturday is a solver week with no Sunday](0047-the-trailing-saturday-is-a-solver-week-with-no-sunday.md) — why the month-end Saturday whose Sunday is in the next month (31 Oct 2026) is `weekends_with_saturday` index `weeks + 1`, a real week of the same CP-SAT model with no Sunday seat, variable or objective term, rather than a second solve, a local fill or a remap; `{weeks-N}` still counts Sundays (D2) and every per-week rule binds it (D3). The invariant that a request not naming it builds today's model byte for byte, frozen as `IDENTITY_FINGERPRINTS` on the unchanged solver and confirmed on Linux CI, and why the step-zero fixture landed as this branch's first commits instead of a separate PR. Delivery 1 of 3. When it was written the planner did not send `weeks + 1` yet; it has since delivery 2 ([ADR-0048](0048-the-saturday-after-the-last-sunday-belongs-to-its-calendar-month.md)).
- [ADR-0048: The Saturday after the last Sunday belongs to its calendar month](0048-the-saturday-after-the-last-sunday-belongs-to-its-calendar-month.md) — **amends D16** of the planner-grid plan. Why the planner sends the month-end Saturday whose Sunday is in the next month (31 Oct 2026) as solver week `weeks + 1`, through one definition (`trailingSaturday`) that every week mapping and the grid's rule context (`ruleContextForTarget`) resolve through, and why «Fuera del alcance de Auto» is gone. It is sent only when some lead can take it (T5), and a withheld one sends no exclusion for its own week (Q9). Saturday minimums are judged per person: first what each person can reach (T3), then a per-Saturday seat assignment (`floorsFitSeats`, T4), which replaced a pooled count that kept sets the solver cannot seat. Records when a request stays byte-identical, what the seat model leaves to the solver (the dedicated-lead anchor, zero maximums, pins, the one-Lead-per-Saturday rule), and the rejected alternatives. Since ruling Q19, when the solver itself refuses a month that sent the 31st, Auto solves it once more without it (`withholdTrailing`; the route tags the failures it makes when it cannot get the solver's answer `transport_error`, and those never retry), so each of those limits costs one extra solve and a 31st filled by hand, never the month
- [ADR-0049: «Mes por medio» is a rule setting, and the rules POST refuses another config version](0049-mes-por-medio-is-a-restriction-setting-behind-a-version-guard.md) — solver v3 C3. Why the cadence is a `solverConfig` restriction setting keyed by name (not a `teamMembers` field, ADR-0029) with no stored state, why a whole-document save is protected by a refuse-not-merge `SOLVER_CONFIG_VERSION` (and why `invalid_request`, not `stale_revision`), why the one-exact-count check (parent A38) judges `person` text at save and member id at v3 build, why the resolver applies the worship filter itself, and the rule that every other writer of rule values goes through the parser and serializer — superseding two one-off scripts that appended caps with none. Rollback is UI-only once C2 ships, and keeps the form's data path
