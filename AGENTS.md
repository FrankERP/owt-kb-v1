# AGENTS.md — OWT Worship Team app (owt-kb-v1)

Internal app for the Oasis Worship Team: song library, weekly setlists, team
role assignments, member availability, and proposals. **Spanish-language UI.**

**This file is the index** — one or two lines per rule, because it is loaded into every
session and nearly every subagent. The long form (rationale, incident history, exact guard
behaviour) is [`docs/agents/project-rules.md`](docs/agents/project-rules.md) under the same
headings: **read the matching section there before changing code a rule governs.** When a
rule changes, change both; if they disagree, this file wins.

## Stack & commands
- Next.js 16 (App Router; `proxy.ts` = middleware), React 19, Sanity v5 (`next-sanity`),
  Tailwind, NextAuth v4, Fuse.js. Node 22. Dark and light themes (device by default, pinnable
  at `/me`). Studio embedded at `/studio`. Native apps in `native/` (SwiftUI, Kotlin/Compose) over `/api/app/v1`.
- **Before claiming done, these must pass:** always `npx tsc --noEmit`, `npm test` (vitest)
  and `npx eslint .` with **0 errors** (warnings are a deliberate backlog — see
  `eslint.config.mjs` — capped by the `--max-warnings` ratchet in `ci.yml`: never add one); plus the solver suite of each tree the change touches — `gcf/**`:
  `python -m unittest discover -s gcf -t gcf`; `gcf_v3/**`:
  `python -m unittest discover -s gcf_v3 -t gcf_v3`. All five are blocking CI gates (a PR
  that touches neither `gcf/` nor CI skips `solver-v2`; `gates` vouches — ADR-0064). Add
  tests for testable pure logic.

## Conventions
- Work on a branch. **`main` is protected and takes NO direct pushes** — only a PR whose
  `gates` check is green (`.github/workflows/ci.yml`; protection applies to admins too;
  `docs/CI.md`). `preview` takes direct pushes; CI runs there but does not block.
- **Release order — always, without being asked:**

      implement → gates green → code review (§Review policy) → fix → gates on the final tree
      → merge the branch into preview, push, VERIFY the dev alias moved
      → PR to main, wait for `gates` → merge (= the production release) → verify the prod alias

  `main` auto-deploys to **production** (`owt-backstage.vercel.app`, the app the team uses),
  so `preview` goes first: the PR gate proves the code passes, never that it looks right on dev.
- **Auto-merge** (`gh pr merge <n> --auto --merge`, allowed since 2026-09-29) approves a
  COMMIT: arm it LAST, on the exact commit that cleared §Review policy, verified and seen on dev.
  `gh pr merge <n> --disable-auto` BEFORE pushing anything else to that branch. No merge
  queue: a PR left out of date by `strict` waits until someone updates it.
- **Cloud sessions are the default place to work** (2026-10-22): each thread is its own
  container — no worktrees, no `.env.local`. Before the gates: `npm ci`; for a solver suite
  `python3.12 -m venv .venv && .venv/bin/pip install -r gcf_v3/requirements.txt` (and/or `gcf/`),
  then run the suite with `.venv/bin/python` (the system `python` is 3.13 and refuses global
  installs). Keys reach a session only as network secrets the proxy injects (`docs/SECRETS.md`),
  never as readable variables. The long form lists what still needs the Mac. The solver is
  verified/re-deployed via `solver-v3-ops.yml` (ADR-0097): ask Frank before dispatching `deploy`;
  **never approve, reject or bypass a pending deployment**, nor change its environments or the WIF
  setup without his OK — the session acts as `FrankERP`, so this rule is the only gate.
- **On the Mac — worktrees only when two things must be in flight at once** (`Agent` with
  `isolation: "worktree"`, or `EnterWorktree` — never a hand-rolled `git worktree add`; code
  review needs none). `node_modules` via APFS clone (`cp -Rc`) from the primary checkout — never a fresh install.
  **Symlink `.env.local`** (`ln -s ../../../.env.local .env.local`) — never write a real one in
  a worktree: `git worktree remove` destroys it silently (how `DEV_VERIFY_*` was lost).
  `git worktree remove` is part of the merge step; `git worktree prune` at cycle open.
- Conventional commits (`fix(scope): …`), body explains the *why*. **Never** add AI/Claude
  attribution or `Co-Authored-By` trailers.
- **Keep docs current in the same delivery** — behaviour, verification counts, branch/commit
  and deployment state; remove stale "not released"/"preview only" claims as a release advances.
- **Production Sanity writes need explicit user consent** — dry-run first (one-off scripts in
  `scripts/`, guarded by `--apply`, run with `node --env-file=.env.local scripts/<name>.mjs`).
  Diagnosing ≠ consent to write.
- **Any new secret or env var gets an entry in `docs/SECRETS.md`** in the same change: which
  platforms need it (and which don't), where the value came from, how to rotate it, what
  breaks mid-rotation. Never the value itself.

## Review policy (2026-10-07)
Reviews were 590 of the ~940 subagent dispatches between 2026-09-08 and 10-07 — 1.7 per
implementation dispatch. The diff review is the layer that catches implementation bugs, so
the budget goes there, once.
- **One fresh code review per merge range**, by ONE `code-reviewer`, before the merge to
  `main` — the same dispatch carries the docs-audit checklist (`finish-cycle`).
- **Fixes:** every fix re-runs the gates on the final tree. A **scoped re-review** (one agent,
  the fix range only) only when the fix closes a **HIGH** finding: a production writer's
  correctness, data loss, auth/security, a notification audience. Any other fix: gates plus
  the author's own re-read of the fix diff, said so in the PR. A third round needs Frank.
  The last step before a merge is still a verification (that gates re-run, or the HIGH
  re-review), never a fix.
- **No per-task reviewers** when executing a plan (`subagent-driven-development`'s spec and
  quality reviewers, any `task-reviewer`): the merge-range review covers the tasks. Exception:
  a task that itself owns a critical contract.
- **Plans: no adversarial plan review for standard work** — spec self-reviewed, then Frank.
  **Critical contracts only** — a production/server writer or mutation trust boundary, a
  destructive or full-array serializer, an auth/security/ACL/secret boundary, a schema/data
  migration, a multi-document transaction/concurrency/recovery protocol, an irreversible
  remote release action — use `.agents/skills/adversarial-plan-review/SKILL.md` on the slice
  that owns the contract: reviewers one at a time, binding churn cap (two rounds with verified
  blockers → stop; a third needs Frank's go-ahead in advance), a committed
  `<plan>-review-log.md`. Incidents are not exempt: a mid-fire change to a production writer's
  concurrency, batching or deletion needs ≥1 fresh `APPROVED` on a one-paragraph hypothesis.
- **No review fan-out:** a review, re-review, reconcile or "preflight" never runs as a
  multi-agent Workflow.

## Token economy
- **Workflows only for genuinely parallel, independent work.**
- Subagent briefs name the files and the question; reports return conclusions, not dumps.
  Pipe long command output to a file and read the part you need.

## Vercel safety
- Canonical project: `frank-rochas-projects/owt-backstage`
  (`prj_elS88VGezKpy18wizFN1ffoy8cJ5`). Never create or automatically select another. Before
  any Vercel command that may link, deploy, alias or mutate, verify `.vercel/project.json`
  matches; if not: `vercel link --yes --project owt-backstage --scope frank-rochas-projects`
  and verify the resulting ID. Never automatic `--yes` linking through `vercel`,
  `vercel deploy` or `vercel curl`.
- **Two branches deploy, both real:** `preview` → `dev-owt-backstage.vercel.app` (owned
  **exclusively** by `preview` — update dev only by merging into `preview`), `main` →
  production. No staging branch.
- **Only `main`, `preview` and `verify/service-readiness` get a deployment** — `vercel.json`
  `git.deploymentEnabled` (`"**": false` + those three, ADR-0068) creates nothing for any other
  ref, and `ignoreCommand` → `scripts/vercel-ignore-build.mjs` is the fail-open belt. A `claude/*`
  push proves nothing. Guard: `deployBranchPolicy.test.ts`; quotas and the deliberate-build hatch:
  `docs/CI.md`.
- **Verifying a deploy means checking the ALIAS:** the target domain is in the deployment's
  `alias` and `meta.githubCommitSha` is the pushed commit. A `● Ready` build proves only that
  it compiled; HTTP checks prove nothing (SSO answers `302`). Builds take ~90 s: one
  `get_deployment(domain)` query (Vercel MCP) or the `deploy-verifier` agent, retried a few
  times ≥30 s apart. **Never a hand-rolled bash watcher.** If something must block:
  `npx vercel inspect <deployment-url> --wait --timeout 5m` — never on the stable domain (it
  answers with the OLD deployment) — then still the alias+SHA check.
- **Agents may look at dev** with `scripts/dev-verify.ts` (read-only, as «Verificador (bot)»)
  once `docs/DEV_VERIFY.md`'s three verified runs are recorded — use it for the human-eyes
  step when the change is visual; it is not Frank's own look.
- **`preview` writes to the real Sanity dataset** — a rehearsal of the UI, never a dry run of data.
- **`OWT_SOLVER_ENGINE` on Preview is for rehearsals only and normally unset** (branch-scoped to
  `preview` while set; Production and `verify/service-readiness` ignore it). See `docs/SECRETS.md`.
- **Functions run on Fluid compute in `iad1`**, both pinned in `vercel.json` (ADR-0074): concurrent requests share
  one instance, so module-level state must be safe to share. Sanity lives in Europe; read the ADR
  before moving the region. A server module that spawns a process gates it on
  `NODE_ENV === "production"` or the tracer packs the whole repo (`functionTraceGuard.test.ts`).
- **Preview email reaches one address only because `EMAIL_REDIRECT_TO` is set** on Preview
  (since 2026-07-24): a publish on dev does not notify the team, and clearing that variable
  makes preview mail the whole team. Check `vercel env ls preview`. Production has no redirect.

## Decision records
A choice that rejects a real alternative for a reason the code won't show (a pin that looks
arbitrary, code that looks like a bug but isn't, something deliberately *not* done, an upgrade
tried and reverted) gets a short ADR in `docs/adr/` (README: bar and template), linked from
what it governs. Not for routine work. **Read the relevant ADR before "fixing" something that
looks wrong** — several exist to stop a plausible-looking change.

## Don't-break-these invariants
- **Timezone = America/Mexico_City.** Service dates are Sanity `date` (`YYYY-MM-DD`), rendered
  at local noon: `new Date(iso.slice(0,10)+"T12:00:00")` — never bare `new Date(iso)`. Server
  today: `new Date().toLocaleDateString("sv",{timeZone:"America/Mexico_City"})`. «Hoy/Ayer» and
  countdown labels: calendar-day diff at local noon, not elapsed hours.
- **`saturdarSongs`** (Saturday setlist) is a deliberate typo — **do not rename**, it would
  orphan data. Sunday setlist = `featuredSongs`.
- **Five member-referencing seats** on role docs (`sunday_role`/`saturday_role`/`special_role`):
  `Lead[]._ref`, `BGVs[]._ref`, `Chorus[]._ref`, `instruments[].person._ref`,
  `foh_team[].person._ref`. Every "who serves" query covers all five — reuse
  `assignedMemberRefsQuery()` (`app/utils/notifyTargets.ts`).
- **A special's `time` (`"HH:mm"`) is display and sort only — never identity** (identity =
  `date` + normalized `service_name`, ADR-0011; never combined into a `Date`).
  `isServiceTime`/`compareServiceTime` (`app/utils/serviceTime.ts`) are the only validator and
  comparator under `app/**`; the Studio mirror is guarded by `serviceTimeSchemaSync.test.ts`.
  Same-day sets are created in `/admin` stored mode; the month CREATE flow drafts one special
  per date on purpose (E19 in `plannerModel.ts`) — do not re-key it.
- **A «Noche de alabanza» is `special_role.format = "worship_night"`, set once at creation** —
  never a fourth role type, never set or unset by PATCH (ADR-0036). Song leaders
  (`songs[].leads`, one or two) must be in the set's Lead (the setlist PUT refuses others under
  the role `_rev` it asserts; approval carries them over by song reference); proposals and
  weekend setlists never carry them. `serviceFormat.ts` and `songLeads.ts` are the only definitions.
- **`countsForFairness`: one read rule** (`app/utils/countsForFairness.ts`); PATCH absent =
  unchanged; a PATCH that changes nothing reportable queues no notice; `ROLE_PROJECTION` does
  not carry it; the planner Switch is disabled for a past CDMX month (client-only, C1-D7).
- **Draft gating:** member-facing **worship** reads filter `published != false` (absent =
  visible). **Every `kidsSchedule` read under `app/**` uses `published == true`**, manager
  reads included (ADR-0022), except its two draft editors (`utils/kidsScheduleReads.ts` — also the
  native app's planner and Sunday stale check, K — and the planner page's `"schedules"` projection), and the
  Sunday writer's own pre-commit read for its push (`KIDS_SUNDAY_BEFORE_QUERY`, `kidsSundayPush.ts`).
  Guard: `draftGatingCoverage.test.ts`.
- **Sanity array-of-object writes need a `_key` per item.**
- **`solverConfig`:** saves carry `SOLVER_CONFIG_VERSION`; the rules POST refuses any other
  (`app/utils/solverConfigWriteRequest.ts`), and a field or allowed value an older client would
  drop bumps it (`solverConfigVersion.test.ts`). No writer sets a rule value around
  `solverConfigFromDocument` → `parseSolverConfigWrite` → `solverConfigFields` under
  `ifRevisionId` in `solverConfigWrite.ts`, called by `solverConfigCommit.ts` (the rules POST and the chat, ADR-0084; the only targeted writers: the member DELETE's pool patch (`deleteMember` in `memberCommit.ts`), the account self-deletion's patch that removes only the deleted person's items (`memberRuleCleanupPatch`, written by `memberSelfDeleteCommit.ts`, AD1), the rule-name
  repair script, a member rename's person-path `set` in `memberCommit.ts`, ADR-0082). One `==` count per person per role key (`exactCapOverlaps`; C2). ADR-0049.
  Rule people are member ids once the document carries `personTokens: "id"` (set only by the consented
  `scripts/rekey-solver-rule-people.ts`); only `rulePeopleToNames`/`rulePeopleToIds` translate, every
  reader goes through `solverConfigGetBody` (or, for the app's rules view, `readRulesForApp` through
  `losslessRules` as the chat's plan does), every write through `solverConfigWrite.ts`
  (`solverConfigReadCoverage.test.ts`). Run `--to-names` BEFORE any revert or rollback (ADR-0092).
  Instruments by day are `instrumentRules[]`, never patterns: the solvers do not see them (ADR-0103).
- **The fairness ledger has one definition, and its records one writer** (ADR-0050).
  `app/utils/fairnessLedger.ts` is the only TS definition of F2–F7 and X1;
  `fixtures/fairness/golden.json` is asserted by vitest and `gcf_v3/tests/test_golden.py` and
  is hand-computed — never regenerated from output. `fairnessMonth` is mutated only through
  `executeFairnessMonthWrites` (`fairnessMonthCommit` — the PUT, the MCP's `apply_schedule` and the
  app's `POST /api/app/v1/admin/fairness/register`, A-M3, which builds the record on the server —
  or C4's consented reconstruction script; never `createOrReplace`; the reconstruction actor's guarded delete is the only delete). The one other mutator is `scrubFairnessName` (same module), called only by the account self-deletion: it sets `people[].name` to «Exmiembro», which the content hash excludes, and never touches `blocks`, the hash or the stamps (AD1). Every reader carries `SANITY_API_READ_TOKEN` or fails
  closed — the dotted ids are private, and an untokened read answers «no record» with no error.
  Balances count from `FAIRNESS_BALANCE_START` (`2026-11`, ADR-0055), passed only by
  `assembleFairnessLedger` (the GET's and the editor's month check's one call); an
  earlier month still feeds who is listed and `firstRecordedIn` (its record) and «Mes por medio» (its seats).
- **Cache:** admin/API routes that mutate content call the matching `revalidate*`
  (`app/utils/revalidate.ts`) or `revalidatePath`, or the ISR page stays stale.
- **Auto runs solver v3** (`SOLVER_ENGINE = "v3"` since 2026-10-15, ADR-0056): every Auto reads
  `GET /api/admin/fairness` fresh for its own horizon and refuses on a failed read; carried
  balances come only from the ledger (above); the confirm writes the eligibility records before
  any draft. The override `OWT_SOLVER_ENGINE` is honoured only on the `preview` branch deployment
  or locally, never on Production or `verify/service-readiness`. Flipping back is a PR plus the
  targeted `solverConfig` restore (ADR-0056).
  **v2 is the rollback engine; everything below applies only when `SOLVER_ENGINE` is flipped back
  to `"v2"`:** Auto sends NO fairness history (`SOLVER_SENDS_HISTORY = false`, ADR-0046):
  `history: []`, no read at solve time. An exact rule (`Sun.Lead == 2`) takes that member out of
  that role's band; a `>=` floor stays in. Only if that switch flips back too: history is derived
  for the target month on every Auto (never `localStorage`, never cached — ADR-0042), a failed
  read refuses the solve, no panel (`priorMonthLeadVisibility`) is handed `[]` as a stand-in, and
  `owt_solver_history_v2` is written only on confirm. The Historial chips are read-only.
- **Two solver parsers, never crossed (solver v3 C6, U8):** client branches read the server-resolved
  `engine` prop, never `SOLVER_ENGINE`; a v3 answer goes only through `v3SolveResponse.ts`, a v2 one
  only through v2's parsers; v3 copy only in `v3Copy.ts`; no rule key on the wire, a line or a log.
- **Client mutation handlers** wrap `fetch` in try/catch/finally, check `res.ok`, reset their
  loading flag, and never close-as-success on failure.
- **`/api/cron/*` stays excluded from the `proxy.ts` matcher** (those routes check
  `CRON_SECRET`); the matcher is duplicated byte-identical in `app/utils/routeMatcher.ts`
  (`routeMatcher.test.ts`). So is **`/api/calendar/*`**, the member calendar feed: its handler
  verifies the HMAC with ZERO I/O before any Sanity read, and nothing in it may move a read ahead
  of that check (ADR-0057); it carries the ministries of `feedMinistries`, only through `readFeedICS`. And **`/api/health*`**, for the outside uptime monitor: yes or no, answers reused (ADR-0100).
- **In server code `console.error` means «tell someone»:** in Production it mails the super-admins
  (ADR-0099). Something normal is a `console.warn`; an error that must stay quiet goes in `QUIET_PREFIXES`
  (`app/utils/serverErrors.ts`) with its reason. Never put a person's data in the message.
- **The nightly backup (ADR-0098, `docs/BACKUPS.md`) keeps member data 30 days; `/privacidad` promises that
  number**: `KEEP_DAYS` and the page change together. Nothing else goes in its Blob store (1 GB, then blocked).
- **Notification emails: `before` is captured PRE-COMMIT** and threaded into `after()` (or
  awaited inline by the MCP saved-service save, `queueRoleNoticesNow`) — reading live state there
  sends nothing (`docs/NOTIFICATIONS.md`). **A push never runs before an email of the same moment**
  and a block of pushes shares one bound (N-P1 D12); the flush's pushes are sweep stage 9
  (`outboxFlushPush.ts`, only for notices `consume()` deleted, only with the caller's `routeDeadlineAt`).
  A change notice says WHAT changed, before and after, in `changeWords.ts`' words; its title never changes: installed apps read it (ADR-0106).
- **A Server Component may never CALL a value imported from a `"use client"` module**
  (rendering it as JSX or forwarding it as a prop is fine). It took `/` down for 56 minutes
  (ADR-0028); no gate sees it except `clientBoundary.test.ts`.
- **Impersonation banner ↔ navbar:** `ImpersonationBanner` publishes `impersonating` and its
  MEASURED `--impersonation-h` on `<html>`; `brand.css` offsets `.brand-navbar`; everything
  sticky or scroll-margined under the navbar adds `var(--impersonation-offset)` (never
  `--impersonation-h` itself, which is never 0). Guard:
  `impersonationOffsetSync.test.ts`.
- **The phone tab bar publishes its MEASURED `--bottom-nav-h`** plus `has-bottom-nav` on
  `<html>`. Fixed-bottom elements clear it: toasts use
  `max(env(safe-area-inset-bottom), var(--bottom-nav-h, 0px))`; elements flush on the bar (the
  audio transport, the song FAB) use `var(--bottom-nav-h, 0px)`. A new one joins
  `bottomNavOffsetSync.test.ts`.
- **NextAuth's `update()` never rejects and returns `null` on every failure** (`undefined`
  while loading) — check for nullish FIRST (see `ImpersonationBanner`).
- **A `CueDialog` effect that MOVES FOCUS depends on the presence edge only** — entry focus
  `[open, top]`, layer registration `[id, mounted, registerLayer]`; never `onDismiss` or a ref
  prop, or the caret jumps every render and iOS closes the keyboard (ADR-0034). Guards: the
  typing tests of `CueDialog`, `ProfilePanel`, `LibraryFilters`, `EditSongButton`, asserting
  `document.activeElement`.
- **`app/(client)/template.tsx` renders a fragment, never a wrapper** — a transformed ancestor
  traps every `position: fixed` descendant. Guard: `reveal.test.ts`.
- **`/admin` has no shell and no page-level horizontal scroll** — only the planner grid and
  the availability matrix scroll sideways, each in its own `overflow-x-auto` (ADR-0035,
  ADR-0044). A visually hidden native control keeps a positioned ancestor inside its control
  (`hiddenControlContainment.test.ts`). Measure with `scripts/dev-verify.ts --layout`.
- **A theme-gallery fixture hosts PRESENTATIONAL halves only** — nothing that reads a session,
  cookie, network or env (ADR-0017; `themeGallery.test.ts`). `TutorialPoster` is the one
  documented exception (stubbed in `e2e/theme-gallery/gallery.spec.ts`). Split the component;
  never loosen the guard.
- **Form controls are 16 px on a phone** (`text-[16px] sm:text-<size>`); never
  `maximum-scale=1`. Guard: `inputFontSize.test.ts`.
- **OAuth/MCP routes** serve only their deployment's canonical origin, fail closed without
  `MCP_OAUTH_SECRET`, and are excluded from `proxy.ts`; `/oauth/authorize` is not, and depends
  on NextAuth's DEFAULT `redirect` callback keeping its query — never add a custom `redirect`
  callback that drops it (`authRedirectCallback.test.ts`; `docs/MCP.md`).
- **Native apps (ADR-0091):** `/api/app/v1/*` authenticates with `requireAppSession(request, { needs })`
  as its first statement, with a literal `needs` level (no default; `appAuthStatic.test.ts`), or is
  exactly `export const METHOD = withVerificationRunContext(<local async function>)` whose first
  statement is that guard (a route that can send mail; the W1 addendum). The app
  door accepts only the verified `https` redirects on production and preview, and mints a code only
  on the person's visible tap (never on Android ≤ 11); the private scheme exists only on localhost —
  never add it, any auto-submit, or any reduced-power session to a deployed origin. Its own secret
  (`APP_AUTH_SECRET`), store (`app/appAuth/grantStore.ts`, 503 without the write token) and
  matcher exclusions (`/api/app/v1`, the two callback pages). The app's email and password doors also
  call `requireRecentSignIn` (a sign-in in the last 10 minutes; a step-up, never a reduced-power session;
  N-PF1, `recentSignInCoverage.test.ts`), and so do the «Personas» doors for everything that grants, removes
  or moves access (create, password, access, delete; a PATCH carrying email, role or a ministry field; N-PE1).
- **Who connects an agent (ADR-0083 + addendum):** `mcpTierOf` on the LIVE access — super-admin `"full"`,
  worship admin `"admin"`, never stored. An admin reaches `ADMIN_TIER_TOOLS` (a literal allowlist:
  everything but `SUPER_ADMIN_ONLY_TOOLS` = Kids + people + the two rule tools), or `READ_TIER_TOOLS` on a grant made before
  `ADMIN_WRITES_CUTOFF` (reset it on ANY re-release); every tool is in exactly one list (test). The five
  app-only tools only on a grant whose `client` is `"claude"`; every model-visible destructive tool
  carries `PERSON_CONFIRMS_RULE`; month tools bind the member read from the live tier
  (`readsAllMembers`); the redirect list stays CLOSED (claude.ai, ChatGPT's stable callback, loopback).
- **MCP tools register only in `registerAllTools`** (`app/mcp/toolList.ts`): each list's digest
  (`TOOL_LIST_VERSIONS`, one per handler since ADR-0083) is the `toolsVersion` its model-visible tools
  ask for, and a stale copy gets a refresh note (ADR-0069). Guidance that depends on an answer goes in the answer, not the description.
- **The ten admin write paths** (setlists PUT, roles create, roles PATCH, roles DELETE,
  copy-instruments, swap, publish-ready, unpublish, the fairness PUT, the proposals PATCH) delegate everything after
  authorization to `app/utils/*Commit.ts`; the proposals PATCH's writer is also called by the native app's
  `PATCH /api/app/v1/admin/proposals/[proposalId]` (A-W1), publish-ready's and unpublish's by its two
  doors under `/api/app/v1/admin/publication/[roleId]` (A-W3; the door builds the body, never `recover`
  or a batch), the roles PATCH's through the saved-month editor by its two doors under
  `/api/app/v1/admin/team-edits/[roleId]` (A-W4; one service, the editor's own check and save), the setlists PUT's by
  `PUT /api/app/v1/admin/setlists/[roleId]` (A-W5; the web editor's body and gates, identity from the role), copy-instruments' by
  `POST /api/app/v1/admin/band-copy` (N-SV1; the body unchanged, the outcome translated so no member id crosses); «Editar mes»
  (A-M3) reaches the roles PATCH, create, DELETE and swap and the fairness PUT one step removed, through the
  editor in month mode (`…/month-edits/check|save`), `create_service`'s, `delete_services`' and
  `swap_assignment`'s own functions (`…/month-services`, `…/month-deletes/*`, `…/month-swaps`) and
  `commitFairnessMonths` (`…/fairness/register`); MCP writes go only through them (`apply_schedule`: roles
  create + fairness PUT, ADR-0061, also reached by the app's `POST /api/app/v1/admin/month-plans/apply`
  through the tool's own function, A-M1; the saved-month editor: PATCH, copy, create, ADR-0066;
  `delete_services`: DELETE, only with the check's echoed list and token, never a past service,
  ADR-0072; the proposal tools: proposals PATCH, its planner in peek for the check, ADR-0076;
  `serviceCommitCallers.test.ts`). The service conversation's writers live in
  `serviceThreadCommit.ts` too, called by its four routes, the app's four doors under
  `/api/app/v1/admin/service-threads/[roleId]` (A-W2), the MCP conversation tools (ADR-0073) and the
  proposal approval's post-commit pastor's-message copy (ADR-0087);
  Oasis Kids' in `kidsCommit.ts`, called by the four `/api/kids/*` writes, the MCP Kids tools and the
  native app's four write doors under `/api/app/v1/kids` through `appKidsDoor.ts` (K: a fresh manager read, pair ids
  but `app-kids` member tokens, a Sunday PUT refused 409 `changed` when the stored Sunday differs from what the phone saw);
  a Lead's shared setlist proposal in `proposalSaveCommit.ts`, called by `POST /api/me/proposals`
  and the native app's `POST /api/app/v1/proposals` (a fresh access read first; ADR-0091 addendum);
  a member's OWN settings in `notifPrefsCommit.ts`, `themePrefCommit.ts`, `calendarFeedCommit.ts`,
  `memberPhotoCommit.ts` and `memberPasswordCommit.ts` (5 attempts per 15 min, counted BEFORE the compare; a leaked
  new password refused inside it, ADR-0109; password SIGN-IN only through `checkSignIn`, which adds the limit per
  network on a FIXED set of counters, never a document per address or email, ADR-0108),
  each called by its `/api/me/*` route and the app's door under `/api/app/v1/me/*` (N-PF1), plus `deleteOwnFeed` and
  `deletePasswordAttempts`, called only by `memberSelfDeleteCommit.ts` (AD1); the admin's
  versions of the last two (`setMemberPhoto`, `setMemberPasswordAsAdmin`) by the web's admin photo and
  set-password routes and the app's `…/admin/people/[token]/photo|password` (N-PE1);
  a member's ACTIVITY detail (days, opened services, availability changes, the notice and its version, when each
  aviso was read) in `memberActivityCommit.ts`, the ONLY writer of the private `memberActivity.<sha256(memberId)>`
  records, reached through `memberActivityGate.ts` (worship members only, never while impersonating, never throws), the
  app's `POST /api/app/v1/me/activity`, the two notice doors, the notices read door (in `after()`, only after an
  `ok` mark; MA2), `deleteMember` and the account self-deletion (MA1, MA2, ADR-0091 addenda; AD1);
  a native install's push registration in `appPushDeviceCommit.ts` (the ONLY writer of the private
  `appPushDevice.*` documents), called by the app's `POST|DELETE /api/app/v1/me/push-device` and by
  `sendPush`'s prunes (each pinned to the `_rev` read at send time), and `forgetMemberDevices`, called only by the
  account self-deletion (AD1); a native push goes only to an active
  member's device whose grant is live on this origin, and only from Production (N-P1, ADR-0091 addendum);
  a member's «avisos» in `memberNoticeCommit.ts` (the ONLY writer of the private `memberNotice.*` and
  `memberNoticeState.*` documents): `recordNotice`, called only by `sendPush`, `markNoticesRead`, called by
  `POST /api/app/v1/me/notices/read`, `pruneNotices`, called by the daily cron (at 400 days, MA2), and the one admin
  read, `readNoticeDigests` (Alabanza only), called only by `memberActivityRead.ts`, and `deleteMemberNoticeState`,
  called only by the account self-deletion (AD1); the one exception is the
  rollback script `scripts/cleanup-member-notices.mjs`, run only with Frank's yes (N-N1, ADR-0093 + MA2 addendum, ADR-0094);
  a Lead's message in a saved proposal's thread in `proposalMessageCommit.ts`, called by
  `POST /api/me/proposals/[id]/messages` and the app's `POST /api/app/v1/proposal-messages/[proposalId]` (W1b);
  the admin's message there too (`postAdminProposalMessage`), called by `POST /api/admin/proposals/[id]/messages`
  and the app's `POST /api/app/v1/admin/proposal-messages/[proposalId]` (A-W1);
  the song library's in `songSaveCommit.ts`, called by the song, author and tags routes, the MCP song
  tools and the native app's doors under `/api/app/v1/admin/songs` (N-S1: one whole field per op under the
  shown `rev`, a member-and-key create id, `deleteSong` admin-only with an `in_use` read, `ensureTag`)
  (edits by parts, a lossless lyrics gate, `ifRevisionId`, a token-keyed create; ADR-0077);
  people's in `memberCommit.ts`, called by the three `/api/admin/members` routes, `/me`'s PATCH,
  the MCP people tools and the native app's «Personas» doors under `/api/app/v1/admin/people` (N-PE1:
  a FRESH super-admin, member tokens never ids, only the changed fields, no self delete (that admin door; a
  member deletes their OWN account only through `POST /api/app/v1/me/delete-account`, below), self role change or
  self session close) (a taken email or name refused, a rename renames its rules in the same
  transaction, the chat grants but never revokes management; ADR-0082);
  a member's OWN account deletion in `memberSelfDeleteCommit.ts` (AD1, ADR-0096), called only by
  `POST /api/app/v1/me/delete-account` (a recent sign-in first; super-admins refused) and its daily sweep by the
  service-reminders cron: one transaction turns the profile into «Exmiembro» and detaches the person from the
  rules, then each private record goes through its owner's delete function (`loginEventCommit.ts` is the only
  runtime deleter of `loginEvent`, also for `deleteMember`, which takes the person's sign-ins in its own
  transaction), never through its own writes;
  the solver rules' in `solverConfigCommit.ts`, called by the rules POST, the MCP rule tools and the
  native app's three doors under `/api/app/v1/admin/rules` (A-M4; the chat's by-parts pair, never the
  whole-document POST) (edits by parts on a fresh read, a lossless gate, only problems the edit ADDS
  refused; ADR-0084);
  a member's OWN days (`unavailableDates`/`unavailabilityNotes`) in `memberAvailabilityCommit.ts`, called by
  `PATCH /api/me/availability` and the app's `POST /api/app/v1/me/availability` (M-D1; changes by day on a
  fresh read under `ifRevisionId`, one re-apply on a conflict; `setKidsAvailability` stays the Kids writer);
  the availability proposals' in `availabilityFixCommit.ts`, called by the four
  `/api/admin/availability-conflicts` routes, the member's availability PATCH and the app's
  `POST /api/app/v1/me/availability` (their `after()` trigger), the flush cron and the
  native app's four doors under `/api/app/v1/admin/availability` (A-M5; tokens, sealed waivers), never
  by an MCP tool — its sweep NEVER writes a service, only «Aplicar» does, through `editRole`
  (ADR-0079); `/api/mcp` buffers SSE so a tool finishes in the handler.
- **The MCP proposal editor: the server judges, the card only shows** (ADR-0062). Every check and
  save replays the whole edit list through the planner's gate in `editorBoard.ts` only; a saved edit
  is a NEW `mcpProposal` (base `supersededBy` in the same transaction), never a mutated payload;
  `force` only on the app-only save and the native app's two doors under
  `/api/app/v1/admin/month-plans/edits` (A-M2), every force a waiver `apply_schedule` makes the call repeat;
  «Cargar» goes through the chat. Members on the wire are tokens, never ids. A SAVED month's edits
  (ADR-0066) are change sets judged as diffs by `storedJudge.ts`, written one service at a time
  through `roleEditCommit`; the save sorts first («ya estaba»/«cambió»/«por guardar»), derives move
  groups on the server, compares the prompt's `lines`, and only `check_service_edits_app` (app-only)
  and the native app's two check doors (A-W4's, A-M3's month check) mint waiver tokens; the card's «Guardar» saves through the app-only twin `save_service_edits_app`
  (the same function) after its own confirmation, and never replays its edit list once a save starts.
- **The admin assistant (`/api/admin/chat`, a bubble on every page) is READ-ONLY**: super-admin or
  worship admin, never impersonating; its tools call the MCP read handlers in process, never a write
  tool or the connector; spend is capped per admin per CDMX month in `adminChatUsage.*` (fail
  closed; `deleteMemberChatUsage` in `adminChatServer.ts` erases a deleted account's, AD1); page context is ids and labels on each user turn, never screen text or the system prompt. ADR-0060.
- **Member data lives in `memberPrivate.<id>`** (ADR-0095): read it with `priv()`/`memberFields()`
  (`memberPrivateGroq.ts`, by existence, never a per-field `coalesce`), write it only through
  `memberPrivateWrite.ts` under the data revision (`priv("_rev")`); `teamMembers` is a stub the seats
  reference. A deleted account (AD1) is a placeholder profile with `accountDeletedAt`, written only by
  `addAccountDeletion` (its backups erased by `deleteMemberBackups`); every other member write refuses it
  (`MemberDeletedError`), and the access read treats it as inactive (`account_deleted`). Photos are `memberPhoto.<id>` behind signed URLs, never Sanity assets again. Every new
  document carrying member data gets a dotted id. Guards: `memberPrivateGuards.test.ts`,
  `sanityTokenGuard.test.ts`. **Rollback rule:** once any `memberPrivate` document exists (`plan`
  reports the count), no deployment that reads the production dataset (production or preview, a revert,
  a promote or redeploy of an older build) runs code below R1 until the migration route's `restore`
  with `confirm: "all"` has run; then ADR-0092's own rollback order applies.
- **Rehearsal-mix audio lives in `rehearsalMixAudio.<postId>`** (ADR-0097): read a mix's file only
  through `mixAudioPrivate.ts` (`MIX_AUDIO_FILE`, a per-mix `coalesce`, hidden first) on a tokened
  client; the post keeps the items without `audioFile`; the ingest writes both in one transaction.
  **Rollback rule:** once any song has moved (`plan` on the mix audio migration), no build from before
  ADR-0097 serves production until `restore` has run.

## Reusable utils (don't reinvent)
Before writing a helper, hook or UI primitive, check this list, the long form's section (what
each one owns, and its rules) and `docs/UTILITIES_AND_COMPONENTS.md`. Most are "the ONLY" one.
- **Data/logic:** `normalizeText`, `assignedMemberRefsQuery`, `revalidateSongViews`/
  `revalidateServiceViews`, `buildRuns`/`normalizeMedleyTags`, `extractYouTubeId`,
  `computeParticipation`, `summarizeUnfilledSeats`, `paintsDayCard`, `publishVerdict`,
  `isMemberActive`, `requireActiveSession`/`requireActiveManager`, `accessFromDoc`,
  `isMinistryMember`/`isMinistryManager`, `ledGroupsIn`, `plansInMinistry` (the ONE Jóvenes planner
  predicate, shared with the app's `planner` level), `requireAppSession`/`meetsNeeds` (the native app
  API's only guard), `normalizeMinistryRoles`, `wantsNotification` (nothing
  reads `notifPrefs` directly), `sweepOutbox`, `shell`/`td`/`C` (email palette),
  `serviceLabel`/`serviceIdentity`, `findDuplicates`/`serviceConflicts`,
  `daysUntil`/`formatCountdown`, `MEMBER_TYPE_LABEL`, `isWorshipNight`, `songLeads.ts`
  (`sortedLeadIds` must agree byte for byte on the queue and flush sides), `transpose.ts`,
  `practice.ts`, `rehearsalMixes.ts`, `rehearsalQueue.ts` (the setlist run;
  `appRehearsal.ts` for the apps), `themeColour`,
  `songCoverUrl`/`SONG_COVER_GROQ`/`POST_COVER_GROQ` (a song's album cover, `post.albumArt` — never the
  YouTube still; three sizes only, `COVER_SIZE`), `recentSongs` (the Biblioteca's shelf),
  `servicePath`/`entryPath` (a service's ONE address, its push's path), `adminNextStep`, `shortcutFor`,
  `greetingService`, `SERVICE_TONE` (a service's day colour: rail + date leaf only, ADR-0088),
  `yearInReview.ts` (the year summary's counts; read once in `yearInReviewRead.ts`).
- **Planner/solver:** `fillSpecialGroup`/`orderGroup`, `collectPins`/`pinRefusal`/
  `pinHandshakeHolds`, `planClear`, `upcomingMonthPills`/`addMonths`, `trailingSaturday`
  (ADR-0048), `rolesOfPattern`/`rolesOfPatternV3` (`patternRolesSync`/`patternRolesV3Sync`
  tests mirror the solver), `capValueForMonth`, `memberFitsRoleKey`,
  `resolveMonthEligibility`, `formatFairnessTenths`/`saldoWords`, `keepVoiceSeats`,
  `parseStoredFairnessMonth`, `executeFairnessMonthWrites`, `countsForFairness`/
  `countsForFairnessDefault`/`COUNTS_FOR_FAIRNESS_GROQ`, `FairnessSwitch`, `SOLVER_ENGINE` +
  `resolveSolverEngine` (server only), `SOLVER_HISTORY_SOURCE`, `SOLVER_SENDS_HISTORY`,
  `loadSolverHistory`, `deriveSolverHistory`/`historyWindow`, `fetchDerivedHistory`,
  `useIntegrityQueue`, `ruleCopy.ts` (the ONE Spanish wording of a rule — card, forms, MCP),
  `rulePeopleToNames`/`rulePeopleToIds` + `rulePeopleRosterQuery` (rule people ↔ member ids, ADR-0092),
  `seatsClash` (the ONE «two seats one person may not hold on a service»: same category, or voz +
  instrumento unless the member is marked «Canta y toca a la vez» — ADR-0078; the four seat writers
  refuse a clash the write ADDS, `addedSeatClashes`, and the month confirm before its records).
- **UI — never hand-roll these:** `Button` (the only button; `tone`, never a `hover:` pair in
  `className`), `CueDialog` (every dialog; `<CueDialog open={x}>`, never a literal `open` —
  `cueDialogMount.test.ts`), `Menu`, `Select`, `DateField`, `Switch`, `Checkbox` (never a bare
  `<select>`/`<input type="checkbox|date|month">`), `SegmentedControl`, `FiltersPill` + `SearchLine` (a filter sheet's opener and the hairline search), `Collapse`,
  `Presence`, `Skeleton`/`SkeletonGroup`, `AnimatedList`, `SlidingIndicator`, `NumberRoll`,
  `SwipeStrip`, `useToast` (fixed stack) vs `useTransientValue` (inline flash) — not
  interchangeable, `useLongPress`, `useMediaQuery` (a media query a RENDER depends on; server/jsdom = false), `QuickActions`, `PullToRefresh` (mounted once),
  `blackout()`, `Equalizer`/`PlayPauseGlyph`, `revealProps`, `HairlineField` (a floating label; text-only forms), `DisclosureChevron` (every fold's arrow), `CueStrip`,
  `NAVBAR_H_CLASS`, `AdminRail`, `PanelSkeleton`/`PanelBoundary`, `MembersPanel`,
  `BottomNavBar` (presentational half of `BottomNav`).
- **Song page:** `TransposeProvider`/`useTransposeOptional`, `SongHeroPills` (the one key
  picker), `TempoPill` + `createMetronome` (one metronome app-wide), `LyricsAutoscroll`,
  `lyricMarkers.tsx`, `TutorialPoster`, `RehearsalPlayer`/`Waveform` (URLs always
  `/api/audio/[song]/[key]`), `PracticeCluster`, `ChartLines` (the one chart drawing), `KeyStepper`,
  `useOpenChart`/`songKeys.ts` (the one key a song is left in, shared with Atril), `SongReadingHeader`,
  `StageMode`/`useStage` (Atril, ADR-0102), `useSongAudio`, `useScrub`.
- **Service cards (ADR-0088):** `service/Face`/`FaceStack` (a worship member as a photo), `SongCover`/
  `CoverRow`, `ServiceFacts` (the ONE folded summary), `SeatIcon`/`seatIconKind`, `DateTile`.
  A cover anywhere else is `SongCover` too (Biblioteca rows, the song sheet); `LibraryShelf` and
  `SongHeroCover` are the two larger drawings.
- **Availability:** `useAvailability` is the ONLY client-side writer — one hook call per page.
- **Solver v3 planner (C6, behind the engine prop):** `buildV3SolveRequest` (the ONE v3 request
  builder), `runV3Auto`, `freezeConfirmEntries`/`runV3ConfirmAttempt` (the ONE v3 confirm —
  critical), `v3Copy.ts`, `prefillCountedSpecials`.
- Motion tokens are `--motion-*`/`--ease-*`; `motion` is importable only under
  `app/components/ui/**` (`docs/MOTION.md`, ADR-0031).

## Colour tokens
**73 base roles + 32 composed tokens** (`app/brand.css` `:root`, `tailwind.config.ts`); the
retired `--brand-*` colour variables are gone. **The five `group-*` hues are the Jóvenes groups' identity** —
never a state, never access, only through `jovenesGroupStyle.ts`, a monogram beside each (ADR-0086). **Rose (`key-fg`) is the second brand colour and
means the musical KEY only** — never a state, button or link; ink inside a day card (ADR-0071). **Never build a colour by string
concatenation** — use `themeColour(rgbVar, alpha?)`. **`var()` is not substituted in SVG
presentation attributes** — set `color` on an ancestor and inherit `currentColor`. **Composed
tokens bake their own alpha** — no opacity modifier (a lint clause bans it). **Collapsing a
`dark:` variant changes specificity** — check what the base was masking first.

## Auth
Roles: `super-admin` > `admin` > `content-editor` > `member`. Gate via `requireActiveManager`;
some actions are super-admin-only (checked in the route). Impersonation is super-admin-only,
enforced server-side in `auth.ts`.

**Ministries** (`worship`, `kids`, `jovenes` — `app/ministries.ts`; ADR-0075) are a SECOND axis,
not a role tier: `requireMinistryMember(id)`/`requireMinistryManager(id)` (`app/utils/authGuards.ts`,
built on `ministryAccess.ts` over ONE snapshot, `accessFromDoc`); worship pages call
`requireWorshipPage` (dynamic — ADR-0020).
- **Isolation is two-way**; only `super-admin` spans every ministry; role never implies ministry,
  management never implies membership (in Jóvenes, management is a member's `admin` level in
  `ministryRoles`). `/studio` is not ministry-scoped.
- **Absent `ministries` ⇒ worship** (`normalizeMinistries`, `WORSHIP_MEMBER_GROQ_FILTER`);
  explicitly empty is rejected at every write (`validateMinistryWrite`) — a stored `[]` would
  read back as worship. A `ministryRoles` level counts only for a ministry named in `ministries`.
- **Readable ≠ writable:** `ASSIGNABLE_MINISTRY_IDS`, not `ALL_MINISTRY_IDS`, gates every write and
  offer; old code reads a new id as WORSHIP, so never undo its read side while anyone holds it.
- **Who leads a group is `ledGroupsIn`, never a level comparison** (ADR-0085; `ledGroupsCoverage.test.ts`):
  a Jóvenes `leader` leads only `leaderOf` (⊆ `groups`; absent = none, every write names it); never revert its read
  side while a narrowed leader exists.
- **A worship role needs worship:** `admin`/`content-editor` outside Alabanza is refused by the members
  API (on change, pinned with `ifRevisionId`, 409) and the Studio (`worshipRoleWithoutWorship`) —
  `requireActiveManager` reads `role` alone. A `ministryRoles` write carries `ministries` with it.
- **"Tipo" (`memberType`) is the ONLY worship eligibility axis** — an empty Tipo is in no seat
  and no pool. Do not reintroduce a second axis (ADR-0029 removed `retiredFrom`). `disabled`
  removes app ACCESS, not schedulability, and `handleEdit` never writes it.
- **A Jóvenes group is a security boundary** (ADR-0081): `ministryEvent` has dotted ids and is
  read ONLY through `readMinistryEvents` (id prefix + the reader's groups as a parameter, audience
  read closed); never a wider read filtered in TypeScript (`ministryEventCoverage.test.ts`). Written
  ONLY by `ministryEventCommit.ts` (fresh access, stored `_rev`, 404 for an unreadable event; the native
  planner's four doors reach it through `appJovenesPlannerDoor.ts`, which builds the body with the web's own
  `saturdayBody`/`groupEventBody`/`programBody` from the web's form with `app-jovenes` tokens, J2a; its class doors
  through `appJovenesClassesDoor.ts` with `classBody`/`bookRows`, «Nuevo libro» in chunks of 10, J2b); its
  one other query shape is «Recorrer»'s roster read (one group the actor writes, never returned).
  The reader's one read with no person is the reminder cron's `readAnnouncedMeetings` (published,
  whole-ministry, exact days): what every member reads, never widened, one importer.
  A group's CLASS is a one-group meeting with a `lesson` (`ministryLesson.ts` is its one validity
  rule). A route that writes a client-supplied id pins its type first (`storedRevisionOfType`, W9).
  A meeting's fixed PARTS are program lines carrying `part` (`ministryParts.ts`, the one table;
  ADR-0089): the program PATCH decides a part's people and writes its stored `note`/`music`/`helpers`
  back (`keepFilledParts`); only «Mi parte» (`updateMinistryEventPart`, W10; its web route and the
  app's `PATCH /api/app/v1/jovenes/meetings/[token]/parts/[part]`, J1) changes those. Its
  emails are computed by the writer from the PRE-COMMIT row, sent by the routes in `after()`, and
  go only to the people a write adds on a whole-ministry, published, not-past meeting (everyone on
  it when the write publishes it or moves its date), plus the music request to the super-admins
  who are people. Both are deliberate. The daily cron's reminders (`ministryEventReminder.ts`, 14
  and 7 days ahead) go only to whoever still owes something on those same meetings (`partGaps`),
  and to the encargado of a Saturday whose Oración or a dinámica nobody holds. A CLASS's writes
  mail only the seat holders they change (one email per person per write, never the actor; «Nuevo
  libro» quiet), and its 7- and 2-day reminders read each holder through `readMinistryEvents` with
  their OWN access — never a no-person group read (ADR-0089 addendum 2026-11-25).
  Unreleased features gate on `rolloutAllows` (`app/utils/rollout.ts`) on the server, not the nav.
- **The days a Jóvenes pastor marked reach ONE page** (ADR-0090): only `/jovenes/admin` calls
  `readJovenesPeople({ awayFor: access, today })` (and the app's planner read, `appJovenesPlannerRead.ts`, which
  sends them to a Jóvenes ADMIN only, J2a addendum, and its classes read, `appJovenesClassesRead.ts`, which follows
  `awayVisibleTo` as the page does, J2b addendum); bare, that read projects no availability, so the
  member pages cannot receive a day. `awayVisibleTo` (`jovenesAway.ts`) is the audience: an admin
  everyone, a leader the members of a group they LEAD; the date, never the note; it informs
  (`PersonSelect` `date`, `AwayNote`) and never refuses. Guard: `jovenesAwayCoverage.test.ts`.

## Continuous improvement
Invoke `$improve-owt` from `.agents/skills/improve-owt/SKILL.md`. It performs
one verified improvement per run with a priority ladder, verification gate, and
honesty gate (empty runs over churn). Use a Codex scheduled task for a recurring
cadence.

## Known landmines (don't rediscover as "bugs")
- Lyrics (`body`) and chord charts (`chords`) are independent fields — don't re-entangle them
  on save (ADR-0018). A filled chart hides `body` in both readers (expected).
- ~15 songs have no lyrics source in the catalog PDF (expected).
- Native Android app (`native/android`, Kotlin + Compose): phase 1 member screens built in
  `.github/workflows/android.yml`; signed APK by hand in `android-release.yml` with the key Frank made on 2026-12-16 via `native/android/scripts/make-release-key.sh` (key and password stay with him); `assetlinks.json` names the release certificate; APK distribution pending. Apple Developer: Team ID `2NM4872N5S`, paid 2026-11-24, activation pending (App Store
  Connect keys wait on it). The native iPhone app (`native/ios`) took over `com.owtBackstage.app` from the never-published Capacitor wrap (removed 2026-12-13).
- **Email templates are LIGHT on purpose**, not `brand.css` — five dark palettes lost to
  Outlook for Mac. Don't "restore the brand colours".
- `MEASURED_MS_PER_SEND` in `outboxSweep.test.ts` is 500 ms, deliberately not the real number,
  and now OPTIMISTIC: the guard charges per WAVE (~2 605 ms measured). Raising it to keep the
  guard green is the one forbidden move (`docs/NOTIFICATIONS.md`).

## Agent skills
- **Worklog: retired 2026-10-22** — nothing read it after `hr-officer` went (2026-10-07), and
  the PR and commit history already record the work. Do not append to it or ask agents for a
  `WORKLOG:` trailer; the file stays frozen in the private `FrankERP/owt-agent-logs`, which
  still holds private backups and solver runs. A churn cap hit in an adversarial plan review is
  recorded in the plan's committed review log instead. `docs/agents/worklog.md`.
- **Issues:** GitHub Issues (`FrankERP/owt-kb-v1`) via `gh` — `docs/agents/issue-tracker.md`.
  Labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`
  (`docs/agents/triage-labels.md`).
- **Adversarial plan review:** when, see §Review policy. `.agents/skills/adversarial-plan-review/`
  is a vendored copy of `~/.agents/skills/adversarial-plan-review/` (shared with Codex), kept
  byte-identical by `scripts/__tests__/vendoredSkillDigest.test.ts` — change both together.
- **Domain docs:** single-context, `CONTEXT.md` + `docs/adr/` — `docs/agents/domain.md`.
