# Project rules — long form (owt-kb-v1)

`CLAUDE.md` / `AGENTS.md` are the **index**: one or two lines per rule, loaded into every
session and nearly every subagent. This file is the **long form** — the rationale, the
incident history, the exact guard behaviour — under the same headings. It was the full
`CLAUDE.md` until 2026-10-07, when the index was cut from 53 KB to keep that per-call cost
down (see `CLAUDE.md` §Token economy). **When a rule changes, change both.** Where the two
disagree, `CLAUDE.md` wins and this file is the one to fix.

## Stack & commands
- Next.js 16 (App Router; `proxy.ts` = middleware), React 19, Sanity v5
  (`next-sanity`), Tailwind, NextAuth v4, Fuse.js. Node 22. Dark and light themes — follows the device by default; members can pin either at `/me`.
  Studio embedded at `/studio`. Native apps in `native/` (SwiftUI, Kotlin/Compose) over `/api/app/v1`.
- **Before claiming done, these must pass:** always `npx tsc --noEmit`, `npm test`
  (vitest) and `npx eslint .` with **0 errors** (warnings are a deliberate backlog —
  see `eslint.config.mjs`); plus the solver suite of each tree the change touches —
  `gcf/**`: `python -m unittest discover -s gcf -t gcf`; `gcf_v3/**`:
  `python -m unittest discover -s gcf_v3 -t gcf_v3`. All five are blocking CI
  gates. Since 2026-10-21 a pull request that touches neither `gcf/` nor the CI
  machinery (`.github/`, `scripts/ci/`, `scripts/lib/ci-*`) nor its deploy
  (`cloudbuild.yaml`, `scripts/deploy-solver-gcf.sh`) skips `solver-v2` — the
  rollback engine since the v3 cutover — and `gates` accepts that skip only when the
  `scope` job said exactly `false`; pushes to `main`/`preview` always run it
  (ADR-0064, `docs/CI.md` «Scoped skip of `solver-v2`»). Add tests for testable pure logic.

## Conventions
- Work on a branch, **merge to `main` periodically** (don't commit routine work
  straight to `main`). **`main` is protected and takes NO direct pushes** — it is
  reached through a PR whose `gates` check is green (`.github/workflows/ci.yml`:
  `gates` requires every CI job — `tsc --noEmit`, `vitest`, `eslint` with 0
  errors, and both solver suites, `solver-v2` only when the PR touches it). `preview` still takes direct
  pushes; CI runs there too, but does not block. Protection applies to admins as
  well, so there is no silent bypass: an emergency override means deliberately
  turning protection off, doing the push, and turning it back on. See
  `docs/CI.md`. **Auto-merge is allowed** (repo setting, since 2026-09-29):
  `gh pr merge <n> --auto --merge` lands a PR once `gates` is green on a branch
  up to date with `main`, so nobody has to watch CI. It merges on green, not on a
  human's look, so it approves a COMMIT: arm it LAST, on the exact commit that
  was reviewed, re-verified and seen on dev. It stays armed across later pushes —
  `gh pr merge <n> --disable-auto` BEFORE pushing anything else to that branch (a
  review fix, a catch-up merge of `main`), and re-arm only once that commit is
  verified too. If another PR lands first, `strict` leaves it waiting out of
  date; nothing here updates it for you (no merge queue).
- **A MERGE TO `main` IS A RELEASE, SO IT NEEDS A FRESH CODE REVIEW FIRST** — a review of
  the *diff*, not the plan. Children E and F were both adversarially reviewed as plans (19
  rounds and 2), merged, and deployed; the code review ran afterwards and found three
  control-flow bugs already serving the team. Plan review cannot see them by construction: it
  reads plans. **How many reviews, and when a fix needs its own re-review, is
  `CLAUDE.md` §Review policy (2026-10-07)**, which replaced the earlier "re-review every fix"
  rule. The history that rule came from still matters for the HIGH case: one cycle ran three
  review rounds and two found the previous fix incomplete — a HIGH fix left a production
  notification audience half-gated, and the fix for that still fired when no role existed.

- **PUSH ORDER IS `preview` FIRST, THEN `main`. Always, without being asked.**
  `main` auto-deploys to **production** — `owt-backstage.vercel.app`, the app the
  team uses. So `git push origin main` *is* a production release, not a checkpoint.
  Pushing it before dev has seen the change means the team gets it first and dev
  becomes the rehearsal you already skipped. The order is:

      feature branch (local gates green)
      → merge the feature branch into preview, push preview, VERIFY the dev alias moved
      → open a PR from the feature branch to main, WAIT for the `gates` check
      → merge the PR — that is the production release

  The verify step is not optional and a green build does not satisfy it — confirm
  `dev-owt-backstage.vercel.app` is in the deployment's `alias` array and that its
  `githubCommitSha` is the commit you pushed. **`preview` still goes first**: the
  PR gate proves the code compiles and passes, never that it looks right to a
  human on dev. Then verify the production alias the same way after the merge.
- **Cloud sessions are the default place to work** (2026-10-22: Frank wants nothing to
  depend on his laptop being open). Each thread runs in its own fresh container with the
  repository cloned, so worktrees and the `.env.local` symlink are Mac-only rules. Before
  the gates, install what the branch's lockfiles say: `npm ci`, and for a solver
  suite a Python 3.12 venv (CI runs 3.12): `python3.12 -m venv .venv &&
  .venv/bin/pip install -r gcf_v3/requirements.txt` (plus `gcf/requirements.txt` when
  `gcf/` is touched), then `.venv/bin/python -m unittest discover -s gcf_v3 -t gcf_v3`.
  The container's system `python` is 3.13 and both interpreters refuse a global
  `pip install` (PEP 668), so the venv is what lets the suite import ortools; `.venv/` is
  gitignored. This is per thread on purpose rather than in the
  environment's setup script: the environment is cached between sessions, so a setup-script
  install would silently go stale against a branch's lockfile. Credentials reach a session
  only as **network secrets** the egress proxy injects (Vercel today: `VERCEL_TOKEN=placeholder`
  in the environment, the real token attached to `api.vercel.com`); a session never holds a
  readable key (each one is recorded in `docs/SECRETS.md`). **Still Mac-only:** the iOS build (Xcode), rehearsal-mix processing
  (Ableton), `scripts/dev-verify.ts` and other `.env.local` scripts until their secrets are
  set up as network secrets, the canonical copy of the adversarial-plan-review skill and the
  agent definitions under `~/.claude/agents/`. Google-side secret rotations go through Google
  Cloud Shell in the browser, not a laptop. **The production solver is verified and re-deployed
  from GitHub Actions** (`.github/workflows/solver-v3-ops.yml`, keyless, ADR-0097): `verify` runs
  by itself after every `gcf_v3/**` merge; a session dispatches `verify` (or, after Frank says
  yes in the thread, `deploy`) with the GitHub connector's `actions_run_trigger` and reads the
  result with `get_job_logs`. If the session's token cannot dispatch, Frank runs it from
  github.com (a phone browser works). **Agent rule — deploy approval is Frank's, by policy:** the
  session acts on GitHub as `FrankERP` with admin, so GitHub would accept an approval it sent and
  record it as Frank's; no setting can stop that, so the rule does. An agent never approves,
  rejects or bypasses a pending deployment (no `POST …/pending_deployments`, by any tool or
  `gh api`), and never changes either environment's protection rules, branch policy or variables,
  nor the Workload Identity pool, provider or grants, without Frank's explicit OK for that change.
  Open phase: a read-only Sanity token for the scripts lands with its own docs and
  `docs/SECRETS.md` entry.
- **On the Mac — worktrees only when two things must be in flight at once** — parallel agents
  writing overlapping files (`Agent` with `isolation: "worktree"`) or protecting the
  primary tree while gates/servers run elsewhere (`EnterWorktree`, never a hand-rolled
  `git worktree add`). Code review is read-only — no worktree. Populate
  `node_modules` with an APFS clone from the primary checkout (`cp -Rc`), never a
  fresh install. **Symlink `.env.local` to the primary checkout's copy**
  (`ln -s ../../../.env.local .env.local` from the worktree root) — never write a
  real one inside a worktree. `.env*.local` is gitignored, so a file created there
  is invisible to git and is destroyed by `git worktree remove` with no warning and
  no Papelera. That is how the `DEV_VERIFY_*` credentials were lost: they were
  written in the worktree that built `scripts/dev-verify.ts` on 2026-09-01, the
  worktree was removed, and the account survived in Sanity while its password did
  not. `git worktree remove` is part of the merge step; `git worktree prune` at
  cycle open.
- Conventional commits (`fix(scope): …`), body explains the *why*.
- **Never** add AI/Claude attribution or `Co-Authored-By` trailers.
- **Keep documentation current in the same delivery.** Implementation, behavior,
  verification counts, branch/commit state, and deployment status must be
  reflected in the canonical docs before reporting completion; remove stale
  "not released" or "preview only" statements when a release advances.
- Production Sanity writes need explicit user consent — dry-run first
  (one-off scripts in `scripts/`, guarded by `--apply`, run with
  `node --env-file=.env.local scripts/<name>.mjs`). Diagnosing ≠ consent to write.
- **Any new secret or env var gets an entry in `docs/SECRETS.md`** in the same
  change: which platforms need it (and which don't), where the value came from,
  how to rotate it, and what breaks mid-rotation. Never the value itself.

## Vercel safety
- Canonical project: `frank-rochas-projects/owt-backstage`
  (`prj_elS88VGezKpy18wizFN1ffoy8cJ5`). Never create or automatically select
  another Vercel project for this repository.
- Before any Vercel command that may link, deploy, alias, or mutate remote
  state, verify `.vercel/project.json` matches that name and ID.
- If the link is missing or incorrect, run:
  `vercel link --yes --project owt-backstage --scope frank-rochas-projects`
  and verify the resulting project ID before continuing.
- Never use automatic `--yes` linking through `vercel`, `vercel deploy`, or
  `vercel curl`.
- **Two branches deploy, and both are real:** `preview` → `dev-owt-backstage.vercel.app`,
  `main` → **production**, `owt-backstage.vercel.app`. There is no staging branch
  that deploys nowhere. **`preview` goes first** — see the push-order rule under
  Conventions.
- **Agents can look at dev once the one-time seed is done** (`docs/DEV_VERIFY.md` — the three
  verification runs in its «Verified runs» section must be recorded before relying on it).
  `scripts/dev-verify.ts` observes `dev-owt-backstage` read-only as the «Verificador (bot)»
  member — screenshots, text, a11y tree, console. Use it for the human-eyes step of the push
  order when the change is visual; it never writes, and it still is not a substitute for
  Frank's own look at a release.
- **Only `main`, `preview` and `verify/service-readiness` get a Vercel deployment.**
  `vercel.json`'s `git.deploymentEnabled` is `"**": false` plus those three refs
  `true` (minimatch; one `true` match deploys), so Vercel creates NOTHING for any
  other ref — a `claude/*` push proves nothing and you still verify on
  `dev-owt-backstage` by merging into `preview`. The `ignoreCommand`
  (`scripts/vercel-ignore-build.mjs`) stays as the fail-open belt for whatever
  still reaches a build. Two quotas drove this: Function Storage counts every
  RETAINED deployment (the embedded Studio makes each ~75 MB; the free tier hit
  100% on 2026-09-17 with 136 of them), and the Hobby plan allows 100 deployments
  per day INCLUDING canceled ones — on 2026-10-22 four threads pushed 44 canceled
  `claude/*` deployments beside 42 real builds, and from 19:50 UTC neither dev nor
  production could build until the next day (ADR-0068). Vercel reads `vercel.json`
  from the commit being pushed, so every push of a branch that does not yet carry
  the map still creates a counted deployment, and merging `main` into it helps
  only once the map is on `main`. To build a skipped ref ON PURPOSE the only hatch
  that CANNOT fail is changing what the branch carries: merge into `preview`, or —
  on that branch only, never on `main` — list it `true` in `git.deploymentEnabled`
  AND drop `ignoreCommand`, then push (the map decides whether a deployment is
  created, the step whether it builds). A branch in the `false` set has no
  deployment to redeploy and a deploy hook bound to it is refused by the same map;
  for a deployment that does exist, the dashboard's «Use project's Ignore Build
  Step» checkbox is documented for a Project Settings ignore step, not a
  `vercel.json` one, so it is a maybe, and a plain redeploy carries the original
  ref and is skipped again. The step fails open: no git ref, `VERCEL_ENV=production`, or a broken policy module all
  build. `deployBranchPolicy.test.ts` guards the policy AND the wiring, and runs the
  script as a process so swapped exit codes cannot pass. See `docs/CI.md`.
- The stable dev domain is owned **exclusively** by the `preview` branch. Never
  point it at or deploy it directly from a feature/development branch. To update
  dev: merge the intended development branch into `preview`, push `preview`,
  then verify that Vercel deployed the `preview` commit to the stable dev domain.
- **Verifying a deploy means checking the ALIAS, not the build.** A `● Ready`
  build proves a commit compiled, not that any domain serves it. HTTP checks prove
  less than nothing — the app answers `302` to SSO. Query the deployment and
  confirm two fields: the target domain appears in `alias`, and `meta.githubCommitSha`
  equals the commit you pushed.
- **Never hand-roll a bash deploy watcher** (`until … vercel inspect … grep …`).
  Two in one day spun silently forever — one on a PATH miss (`vercel` is not
  installed; only `npx vercel` works), one on a grep heuristic that never matched —
  while the deploy had been READY in ~85 s. Builds here take ~90 s, so: push, then
  verify with a direct `get_deployment(domain)` query (Vercel MCP) or dispatch the
  `deploy-verifier` agent, retrying that same authoritative check a few times ≥30 s
  apart. If something must genuinely block on the build, use the vendor's waiter —
  `npx vercel inspect <deployment-url> --wait --timeout 5m` — never a grep loop, and
  never on the stable domain: an alias resolves to the OLD deployment until the new
  one is ready, so `--wait` on it returns instantly with stale success (observed
  2026-08-24). Then still do the alias+SHA check, which `--wait` does not replace.
- **`preview` writes to the real Sanity dataset.** It is a rehearsal of the UI,
  never a dry run of data. Every write lands in the same documents production
  reads.
- **Its email currently does NOT reach the team, and that is a variable, not a
  property.** `EMAIL_REDIRECT_TO` is set on the Preview environment (since
  2026-07-24), so notifications are generated and sent for real but every message
  is rerouted to one address. Two consequences worth holding together: a publish
  on dev will NOT tell the team, so it is not a way to notify them; and the
  moment that variable is removed or the value is cleared, preview mails the
  whole team with no other change. Check `vercel env ls preview` before assuming
  either. Production has no such redirect.
- **`OWT_SOLVER_ENGINE` on Preview exists for rehearsals only and is normally unset.**
  Set it branch-scoped to `preview` for a rehearsal (C7 set it for the v3 rehearsal and removed it
  after the flip) and remove it afterwards: unset, dev follows `SOLVER_ENGINE`, so a flip-back
  reaches dev and production alike. Whatever engine it selects, dev writes the production dataset.
  Production and `verify/service-readiness` ignore it by code. See `docs/SECRETS.md`.
- **Functions run on Fluid compute, in `iad1`** (`vercel.json` `"fluid": true` and
  `"regions": ["iad1"]`, ADR-0074, since 2026-10-27). One warm instance serves concurrent requests, so module-level state is shared
  between them: a cache keyed by member or document is fine (the access cache, the MCP grant store, the
  SMTP pool and the outbox memo were audited; the memo now writes where its read started), per-request data in module scope is a cross-request leak. The region
  stays `iad1` although the Sanity dataset is in Belgium (`gcp-eu-w1`): moving next to the data
  makes every request from Mexico City ~95 ms slower to reach, and only pays on pages with several
  sequential reads. Measure before moving it; the arithmetic is in the ADR.
- **A server module that spawns a process gates the spawn on `NODE_ENV === "production"`.** The
  local solver paths (`app/api/admin/solve/route.ts`, `app/utils/solverV3Upstream.ts`) spawn
  Python with a `process.cwd()` path the file tracer cannot resolve, so it packed the whole
  repository (docs, screenshots, `ios/`, `android/`) into `/api/mcp` and `/api/admin/solve`:
  57–59 MB each, most of every deployment's Function Storage. `turbopackIgnore` comments did not
  stop it; the build-time constant does, because the bundler drops the branch. Guard:
  `functionTraceGuard.test.ts` (CI does not run `next build`, which only warns).

## Decision records
When a choice rejects a real alternative and the reason won't be obvious from
the code later — a pin that looks arbitrary, code that looks like a bug but
isn't, something deliberately *not* done, an upgrade tried and reverted — write
a short ADR in `docs/adr/` (see its README for the bar and the template) and
link it from the code or doc it governs. **Not for routine work:** most changes
need no ADR. Read the relevant ADR before "fixing" something that looks wrong —
several exist precisely to stop a plausible-looking change.

## Don't-break-these invariants
- **Timezone = America/Mexico_City.** Service dates are Sanity `date`
  (`YYYY-MM-DD`). Render pinned to local noon: `new Date(iso.slice(0,10)+"T12:00:00")`
  — never bare `new Date(iso)` (UTC day-flip). Server "today":
  `new Date().toLocaleDateString("sv",{timeZone:"America/Mexico_City"})`.
  For "Hoy/Ayer" / countdown *labels*, use a calendar-day diff at local noon,
  not elapsed hours.
- **`saturdarSongs`** (Saturday setlist type) is a deliberate typo — **do not
  rename**, it would orphan data. Sunday setlist = `featuredSongs`.
- **Five member-referencing seats** on role docs (`sunday_role`/`saturday_role`/
  `special_role`): `Lead[]._ref`, `BGVs[]._ref`, `Chorus[]._ref`,
  `instruments[].person._ref`, `foh_team[].person._ref`. Any "who serves" query
  must cover all five — reuse `assignedMemberRefsQuery()` in `app/utils/notifyTargets.ts`.
- **A special's `time` (`"HH:mm"`) is display and sort only — never identity.** Identity
  stays `date + normalized service_name` (ADR-0011); two sets on one day need different
  names. `isServiceTime`/`compareServiceTime` (`app/utils/serviceTime.ts`) are the ONLY
  validator and comparator under `app/**`; the Studio schema mirrors the regex (a schema
  may import only an import-free `app/` module — `app/ministries.ts`, `app/mcp/oauth/documentTypes.ts`
  — because no CI gate builds `/studio`), and `serviceTimeSchemaSync.test.ts` fails if the two
  drift. `time` is never combined with `date` into a `Date`.
  **Same-day sets are created in `/admin` stored mode («+ Nuevo servicio»)**, which keys
  specials by `_id`/`date|name`; the month CREATE flow drafts one special per date on
  purpose (E19 in `plannerModel.ts`) — do not re-key it.
- **A «Noche de alabanza» is `special_role.format = "worship_night"`, set once at creation** —
  never a fourth role type (ADR-0036); the PATCH route never sets or unsets it. Its songs may
  name one or two leaders (`songs[].leads`, keyed references) who must be in the set's Lead when
  written: the setlist PUT refuses anything else under the role `_rev` it asserts, approval
  carries leaders over by song reference, proposals and weekend setlists never carry them.
  `serviceFormat.ts` and `songLeads.ts` are the ONLY definitions of these rules.
- **`countsForFairness`: one read rule** (`app/utils/countsForFairness.ts` — GROQ fragment + twin +
  default); PATCH absent = unchanged (never the `time` precedent); a PATCH that carries it and
  changes nothing a notice could report queues no notice; `ROLE_PROJECTION` does not carry it;
  in force since v3 began serving Auto on 2026-10-15 (ADR-0056; inert again under the rollback
  engine, v2). The planner's Switch is disabled for a service of a past CDMX month —
  a client-side rule only (C1-D7); neither roles route refuses on the month.
- Member-facing reads must filter `published != false` (draft/publish gating) for the
  **worship** types, whose documents predate the field — an absent `published` there
  must mean "visible". **Kids reads use the stricter `published == true`** instead
  (`kidsSchedule` is minted with the field by its write route, so a field-less doc is a
  bug, not a legacy row). Copy the rule that matches the type you are reading.
  **For `kidsSchedule` the rule is wider than "member-facing":** every read under
  `app/**` must carry `published == true`, manager-only ones included, because a
  fairness clock asking "did this pair serve?" needs the same answer the members got
  (ADR-0022). Two reads are exempt and both are editors of drafts —
  `utils/kidsScheduleReads.ts` (the planner's month read, shared by its GET and the MCP
  `get_kids_month` since 2026-10-27, and since K the native app's planner read and its new
  `readKidsSunday`, the one-Sunday read behind the app's stale check) and the planner page's `"schedules"` projection.
  `draftGatingCoverage.test.ts` enforces this, so a new manager-facing kids read that
  omits the filter fails the suite rather than shipping.
- **Sanity array-of-object writes need a `_key` per item.**
- **`solverConfig` saves carry `SOLVER_CONFIG_VERSION`, and nothing writes a rule value around
  its parser.** The rules POST replaces the whole document and refuses any body whose
  `configVersion` is not exactly `SOLVER_CONFIG_VERSION`
  (`app/utils/solverConfigWriteRequest.ts`), because an older client reads away a field it does
  not know and its next save erases it for everyone. A field **or an allowed value** an older
  client would drop or rewrite bumps the version in the same change; `solverConfigVersion.test.ts`
  is the tripwire. The rules POST and the chat's rule tools write through ONE module,
  `app/utils/solverConfigCommit.ts` (ADR-0084): the POST's body verbatim, and the chat's edits by
  parts on a fresh read, behind a lossless gate (the stored rules must survive the panel's own round
  trip), judged by the v3 eligibility resolver (only a problem the edit ADDS is refused), check →
  save bound by a token over `{rev, edits, lines}`. The eleven patterns the panel offers are ONE list,
  `RULE_PATTERNS` in `ruleCopy.ts`, read by the panel and the chat. Any other writer that sets or restores a rule value goes through
  `solverConfigFromDocument` → `parseSolverConfigWrite` → `solverConfigFields` under
  `ifRevisionId` — never again an `insert`/`append` of caps or restrictions as the two private
  one-off scripts of 2026-09-29/10-01 did (the member DELETE's pool-array patch — `deleteMember` in
  `memberCommit.ts` since N-PE1, called by the web DELETE and the app's people door — and the rule-name
  repair script's single-`person` patch and a member rename's person-path `set` in
  `memberCommit.ts` — ADR-0082, exactly the renamed `person`/`personA`/`personB`/`persons` values, each
  only where the raw value equals the text the reader reads, under the rules' `ifRevisionId` in the
  person's own transaction — are the only targeted writers). A rule person has at most
  one `==` count per role key: refused at save by `exactCapOverlaps` (by `person` text) and at v3
  build by C2 (by member id). ADR-0049.
  **Rule people are member ids in storage, names everywhere else (ADR-0092).** Once the document
  carries `personTokens: "id"` (hidden; set or cleared ONLY by the consented
  `scripts/rekey-solver-rule-people.ts`, dry run first, `--apply --fingerprint`), the four person fields
  hold `teamMember._id`s. Exactly two pure functions in `solverConfigWriteRequest.ts` translate:
  `rulePeopleToNames(doc, roster)` at every read (labels that resolve to exactly their member or to
  nobody: «(persona repetida)», «(fuera de Alabanza)», «persona que ya no está en Alabanza») and
  `rulePeopleToIds` in the one write core, `app/utils/solverConfigWrite.ts` (no `server-only`;
  imported only by `solverConfigCommit.ts` and the migration). A name that names nobody any more
  refuses the save as a 409 `stale_revision` with `details.detail: "person_changed"` (the rename race),
  never detaches. The roster is always `rulePeopleRosterQuery()` (every published member, any ministry,
  with `ministries`). Every reader is listed in `solverConfigReadCoverage.test.ts`; the id canary
  (`rulePeopleIdCanary.test.ts`) asserts no id reaches the chat or a line. In id mode a rename plans no
  rule write and no orphan warning. Without the marker both translations are the identity. **Before
  reverting the PR, an instant rollback to an older deployment, or an ADR-0056 restore of a names-era
  snapshot, run `--to-names --apply`.**
  **Instrument rules (ADR-0103).** How many people an instrument takes on a Saturday or a Sunday, who goes
  first and who never plays it there live in `instrumentRules[]`, one item per (instrument, day). They are
  never patterns: `rolesOfPattern`, the eligibility record and both Python solvers know only voice roles.
  Only `instrumentFill.ts` and `ruleEnforcement.ts` act on them.
- **The fairness ledger has one definition, and its records one writer** (solver v3 C2,
  ADR-0050). `app/utils/fairnessLedger.ts` is the only TypeScript definition of F2–F7 and X1;
  `fixtures/fairness/golden.json` is asserted by both suites (vitest and C5's Python,
  `gcf_v3/tests/test_golden.py`) and its expected values are hand-computed — never regenerated from either implementation's output.
  `fairnessMonth` records are written only through `fairnessMonthCommit` (actor `route`: the PUT,
  and the MCP's `apply_schedule`, which runs the browser's own v3 confirm with `recordedBy` the
  grant's member id — ADR-0061, and the native app's `POST /api/app/v1/admin/fairness/register`, A-M3 D11, which
  builds the body on the server with `resolveMonthEligibility` over fresh reads, `recordedBy` the principal) or the reconstruction actor (C4's consented script), both through `executeFairnessMonthWrites` —
  the ONLY mutation path of the type (`createOrReplace` never; the reconstruction actor's guarded
  delete the only delete). Every reader of `fairnessMonth` carries `SANITY_API_READ_TOKEN` or fails
  closed: the ids are dotted, so private, and an untokened read answers «no record» with no error.
  **Balances count from `FAIRNESS_BALANCE_START`** (`"2026-11"`, `fairnessVocabulary.ts`; ADR-0055):
  August–October 2026 were planned by v2 with no history, and v3 paid their gaps back in one plan.
  `computeFairnessLedger` takes it as `balanceStart` and only `assembleFairnessLedger`
  (`fairnessLedgerRead.ts`) passes it — the one assembly that both the ledger GET and the proposal
  editor's month check (fair share, ADR-0062) call — never make it a default (the golden fixture and C4's reconstruction preview are August–October). A month
  before it still feeds who is listed, `firstRecordedIn` and the exemption (from its record) and
  `countedSundayLeads`/`held` (from its seats, which never needed a record); it adds nothing to
  `window`, `cumulative`, `tabs`, `sang`, `setAsides` or `notInRecordSeats`. The boundary is one
  function, `countsTowardBalance`, read by the ledger and the panel. Moving the start reopens old
  balances.
- **Cache:** admin/API routes that mutate content must call the matching
  `revalidate*` util in `app/utils/revalidate.ts` (or `revalidatePath`), or the
  ISR page stays stale.
- **Auto runs solver v3** (`SOLVER_ENGINE = "v3"` since 2026-10-15, ADR-0056). Every Auto reads
  `GET /api/admin/fairness` FRESH for its own horizon (never a display copy) and refuses on a
  failed read, so nothing is solved with missing balances; carried balances come only from
  `fairnessLedger.ts` (the ledger rule above, not repeated here); the confirm writes every horizon
  month's eligibility record in one PUT before any draft (ADR-0053). The Preview override
  `OWT_SOLVER_ENGINE` is honoured only on the `preview` branch deployment, or locally with
  `VERCEL_ENV` unset — never on Production or `verify/service-readiness`, where the constant wins
  (parent A1). Flipping back is a PR (the constant and its pin test, plus a revert of the
  cutover's copy hunks) plus the private, targeted `solverConfig` restore (ADR-0056).
  **v2 is the rollback engine; everything below applies only when `SOLVER_ENGINE` is flipped back
  to `"v2"`:** Auto sends the solver NO fairness history (`SOLVER_SENDS_HISTORY = false` since
  2026-09-30, ADR-0046): `history: []`, no read at solve time, no refusal over a failed read, no
  «Historial» line — the solver balances within the month and the pool checkboxes decide across
  months. A member whose count for ONE role is fixed by an exact rule (`Sun.Lead == 2`) leaves
  that role's band in the solver; a `>=` floor stays in. Everything below applies only when the
  switch is flipped back to `true` (the rollback, still tested):
  **the solver's history is derived for the target month at solve time; never read from
  `localStorage`, never cached across a solve** (`SOLVER_HISTORY_SOURCE = "derived"` since the
  2026-09-28 cutover, ADR-0042). `handleAutoDerived` re-reads `fetchDerivedHistory` for its OWN
  month on every Auto — never the display copy `useDerivedSolverHistory` holds — and a failed
  read refuses the solve (the specials still fill). No panel is ever handed `[]` as a stand-in
  for a history that has not answered: `priorMonthLeadVisibility` reads it as «sin Lead» for
  every leader. `owt_solver_history_v2` is only WRITTEN on confirm (`appendLocalHistoryEntry`,
  built from `localStorage`'s own contents, never from React state) as the rollback target
  until the dual-write is removed (D3), and READ only if the switch is flipped back to
  `"local"`. The Historial chips are read-only: no manual month exclusion.
- **Two solver parsers, never crossed (solver v3 C6, U8).** Every engine-dependent client branch reads
  the `engine` prop `/admin`'s Server Component resolves (`resolveSolverEngine`), never
  `SOLVER_ENGINE` (`engineProp.test.ts`). Auto dispatches on it BEFORE reading anything: a v3 answer
  goes only through `v3SolveResponse.ts` (classifier, handshake, apply by service id, retry keyed on
  codes) and a v2 answer only through v2's parsers, pin cap (100) and trailing retry —
  `MonthGenerator.v3Auto.test.tsx` spies on both sides. Under v2 the one client change is the 409
  `solver_version_mismatch` reload line. v3 copy lives only in `v3Copy.ts`, keyed on C5's
  `gcf_v3/owt_v3/codes.json` (`v3CodesSync.test.ts`); the v3 pin cap mirrors C5's `PIN_CAP`
  (`v3PinCapSync.test.ts`); no rule key or `ruleKey` ever reaches the v3 wire, a rendered line or a
  log — ids are minted (`v3RuleIds.ts`, `v3KeyHygiene.test.ts`).
- **Client mutation handlers** must wrap `fetch` in try/catch/finally, check
  `res.ok`, reset their loading flag, and never close-as-success on failure.
- **`/api/cron/*` stays excluded from the `proxy.ts` middleware matcher** — those
  routes authenticate with `CRON_SECRET` themselves. The matcher is duplicated in
  `app/utils/routeMatcher.ts` and the two must stay byte-identical (sync guard in
  `routeMatcher.test.ts`). `/api/calendar/*` (the member calendar feed, ADR-0057) is excluded
  too: calendar apps fetch it with no session. The handler checks configuration, then the URL's
  one canonical spelling, then the HMAC over member id + generation — all with zero I/O — and only
  then reads Sanity. That order is what keeps junk traffic from spending the Free-plan quota the
  production app shares (and, in the first draft, from filling `getMemberAccess`'s never-evicted
  cache); `calendarFeedRoute.test.ts` asserts zero fetches for every pre-signature refusal. What it answers is
  `readFeedICS` (`calendarFeedRead.ts`), for the ministries `feedMinistries` gives the person: Kids published only,
  Jóvenes only through `readMinistryEvents` in `member` mode, a failed read a 503. An event leaves the app for good,
  so it never carries notes, a part's text, helpers (youths), a free line's label or a typed name
  (`calendarFeedMinistries.test.ts` plants a sentinel in each).
- **`/api/health` and `/api/health/backup` are excluded from the matcher too** (ADR-0100): an uptime
  monitor has no session, and the sign-in redirect it would get looks healthy. They answer yes or no and
  reuse one answer, so a loop cannot spend Sanity's requests or the Blob store's operations.
- **In server code `console.error` means «tell someone»** (ADR-0099): `instrumentation.ts` turns each
  distinct one into a mail and a push to the super-admins, in Production. Use `console.warn` for what is
  normal. `serverErrors.ts` strips emails, links and long ids, and never stores an object, but a
  name in the text would pass: keep people out of the message. Code on the alarm's own path
  (`opsAlert.ts`, `serverErrorCapture.ts`, `serverErrorSweep.ts`) logs with `warn` only.
- **The nightly backup** (ADR-0098, `docs/BACKUPS.md`): a copy counts only after it is read back;
  pruning runs only after a good copy; `KEEP_DAYS` is the number `/privacidad` promises. Its private Blob
  store holds nothing else, because Hobby blocks a store past 1 GB for 30 days.
- **Notification emails: `before` is captured PRE-COMMIT** and threaded into
  `after()`. Reading live state inside `after()` gives post-write state and the
  system silently sends nothing. The MCP saved-service save (`save_service_edits`,
  `copy_instruments`, ADR-0066) upserts the same notices inline instead
  (`queueRoleNoticesNow`, awaited, no layer-2 sweep), from the same pre-commit
  `before`. See `docs/NOTIFICATIONS.md`.
  **A push never runs before an email of the same moment** (N-P1 D12, 2026-12-09): every post-commit
  push runs in `after()` under one bound for its block, `min(8 s, 50 s − (now − committedAt))`, skipped
  (logged) under 2 s (`runPushBlock`), so a hung FCM never costs an email or the route's limit; the
  reminder cron's pushes run as one step after its emails and the liveness alarm. The flush's pushes
  (removed/moved people, the admins' «Cambió el equipo», key-only setlist changes) are the sweep's stage
  9 (`outboxFlushPush.ts`): only for the notices `consume()` actually deleted (a notice whose claim
  failed must not buzz twice), from lines classified BEFORE the email-preference filter, and only when
  the caller passed `routeDeadlineAt` with ≥ 4 s left.
- **A Server Component may never CALL a value imported from a `"use client"`
  module.** It receives a client reference, not the function, and calling it
  throws at render — that is what took `/` down for 56 minutes on 2026-09-02
  (ADR-0028). Rendering a client component as JSX, or forwarding a client value
  as a prop to one, stays legal. None of the three gates can see this by
  themselves: `tsc` types the export identically on both sides, unit tests import
  the function and never the boundary, and `next build` does not render a dynamic
  route. `clientBoundary.test.ts` is the guard, and it fails on a NEW violation
  anywhere under `app/**`.
- **The impersonation banner and the navbar are both `sticky top-0` in
  different containers.** `ImpersonationBanner` publishes an `impersonating`
  class plus its MEASURED height as `--impersonation-h` on `<html>`; `brand.css`
  offsets `.brand-navbar` by that variable. Nothing but a comment connects the
  two halves, so they must move together — `impersonationOffsetSync.test.ts` is
  the guard. The height is measured, not a constant, because the banner wraps
  to two lines on a phone. Everything sticky or scroll-margined UNDER the navbar
  also adds `var(--impersonation-offset)` to its calc — 0 unless impersonating,
  never `--impersonation-h` itself, which is never 0 — and the same test sweeps
  `app/**` for an under-navbar calc that forgets it.
- **The phone tab bar publishes its MEASURED height as `--bottom-nav-h` (px) on `<html>`**
  plus a `has-bottom-nav` class; `brand.css` pads the route main under that class. Fixed-bottom
  elements must clear either the inset (when the bar is absent) or the bar's own height
  (which already includes the inset) when it is present. Elements that must also clear the
  inset when the bar is absent use `max(env(safe-area-inset-bottom), var(--bottom-nav-h, 0px))`
  (toasts); elements that sit flush on the bar use `var(--bottom-nav-h, 0px)` alone (the audio
  transport, whose own inset padding is zeroed under `html.has-bottom-nav`; the song FAB).
  `bottomNavOffsetSync.test.ts` is the guard — a new fixed-bottom element joins its list.
- **NextAuth's `update()` never rejects and returns `null` on every failure**
  (`fetchData` swallows network, non-2xx and parse errors; `update` returns
  `undefined` while loading). A handler that only inspects the returned
  session's fields reads every real failure as success — check for nullish
  FIRST. Both impersonation handlers do; see `ImpersonationBanner`.
- **A `CueDialog` effect that MOVES FOCUS depends on the presence edge only** —
  entry focus is `[open, top]` (and skips when focus is already inside the shell);
  layer registration is `[id, mounted, registerLayer]`, because its cleanup is the
  unregister and the provider restores focus behind it. Never `onDismiss`, never a
  ref prop: most consumers pass an inline arrow and none is guaranteed stable, so
  those re-run the effect on EVERY render and throw the caret onto the close button — on iOS the keyboard
  closes with it, which is how members lost the ability to edit their profile,
  `/biblioteca`'s filter search and the song editor, for weeks, with all three
  gates green (ADR-0034). The Tab/Escape listener may keep unstable deps; binding
  a listener moves no focus. Four typing tests are the guard — `CueDialog`,
  `ProfilePanel`, `LibraryFilters`, `EditSongButton` — and each one asserts on
  `document.activeElement`, not just on the typed value.
- **`app/(client)/template.tsx` renders a fragment, never a wrapper.** A transformed
  ancestor is a containing block for every `position: fixed` descendant (FAB, audio
  transport, toasts). `reveal.test.ts` is the guard.
- **`/admin` has no shell and no page-level horizontal scroll** — the planner grid and the
  availability matrix are the only horizontal scrollers, each in its own `overflow-x-auto`
  box (ADR-0035). The Servicios board is a vertical grid the PAGE scrolls (ADR-0044).
  **A visually hidden native control (`sr-only`) keeps a positioned ancestor inside its own
  control**: an absolute box whose containing block lies outside an `overflow-x-auto` box is
  not clipped by it, and Select's hidden `<select>` + Checkbox's input panned every planner
  page for weeks that way (fixed 2026-10-06; `hiddenControlContainment.test.ts`). A
  `--full-page` capture's width is not evidence either way — measure with
  `scripts/dev-verify.ts --layout` (`scrollingElement.scrollWidth` vs `clientWidth`).
- **A theme-gallery fixture hosts PRESENTATIONAL halves only** — never a component that
  reads a session, a cookie, the network or an env var. The gallery route is public and
  prerendered (ADR-0017), so `useSession` there breaks both; that is why the `nav` fixture
  hosts `BottomNavBar` and not `BottomNav`. `themeGallery.test.ts` sweeps every fixture for
  `useSession`/`next-auth`/`fetch`/Sanity/env and fails a new one that reaches out. The
  song fixture's `TutorialPoster` is the ONE documented exception — the `i.ytimg.com` URL
  is hard-coded inside the production component — and `e2e/theme-gallery/gallery.spec.ts`
  stubs that route so the baseline stays deterministic. Splitting a component is the
  answer; loosening the guard is not.
- **Form controls are 16 px on a phone.** WebKit zooms into any focused `<input>`/`<textarea>`/`<select>` under 16 px and never zooms back, so every member-reachable control is `text-[16px] sm:text-<size>` (`ui/Select`/`ui/DateField` carry it in their `SIZE` maps). Never `maximum-scale=1` on the viewport. `inputFontSize.test.ts` is the guard (`admin/`, `kids/` excluded by path).
- **OAuth/MCP routes serve only their deployment's canonical origin, fail closed without
  `MCP_OAUTH_SECRET`, and are excluded from `proxy.ts`; `/oauth/authorize` is not, and it depends
  on NextAuth's DEFAULT `redirect` callback preserving its query** — never add a custom
  `redirect` callback without keeping that. `authRedirectCallback.test.ts` is the guard. See
  [`docs/MCP.md`](docs/MCP.md).
- **Native apps sign in through their own door (ADR-0091; spec
  `docs/superpowers/specs/2026-11-19-native-app-auth-design.md`).**
  - **The guard.** Every `/api/app/v1/*` route except `auth/token` and `auth/revoke` calls
    `requireAppSession(request, { needs })` as its FIRST statement with a LITERAL level — `"self"`,
    `{ ministry, as: "member" | "manager" }`, `{ ministry: "jovenes", as: "planner" }`, `"manager"`,
    `"super-admin"`; there is no default, so a forgotten level is a type error, and
    `appAuthStatic.test.ts` refuses a computed one. The guard reads the token, the grant (same person,
    this deployment, not revoked) and the LIVE access, then `meetsNeeds`, which is the cookie guards'
    own predicates (`isMinistryMember`, `isMinistryManager`, `plansInMinistry`, `MANAGER_ROLES`) — a
    level means in the app exactly what it means on the web page. A Jóvenes endpoint also calls
    `rolloutAllows("jovenesEvents", access)` first, like the pages. A handler that writes still goes
    through the matching `*Commit.ts`; a `"self"` handler reads or writes only `session.sanityId`.
    A route that imports a delivery-capable module (the SR-verification scan) has exactly one other
    allowed form: `export const METHOD = withVerificationRunContext(<name>)`, where `<name>` is an
    `async function` declared in the same file whose first statement is that guard (W1 addendum,
    `POST /api/app/v1/proposals`). A write door also re-reads access fresh before the writer.
  - **Verified redirects only on deployed origins.** `app/appAuth/clients.ts` lists ONE `https`
    callback per client on production and preview; the private scheme
    `app.vercel.owt-backstage:` is returned only for `LOCAL_ORIGIN`. Adding it to a deployed origin,
    or a capped/read-only «scheme channel», reopens the attack ADR-0091 rejects: another app on the
    phone receives the redirect with a verifier it made itself, and the cap does not hold here (a
    member can change their own email, and writers re-read the live role).
  - **One visible tap.** Only the same-origin POST `/app/authorize/submit` mints a code; the page
    never submits itself (no script, no autofocus, tested). Android ≤ 11 is refused at both through
    `androidVersionAllows` (the `Sec-CH-UA-Platform-Version` hint, requested by `Accept-CH` +
    `Critical-CH` in `next.config.mjs`; fails closed).
  - **A Sanity failure is a 503, never a sign-out.** The app store refuses to run without
    `SANITY_WRITE_TOKEN` (an untokened read of a dotted id answers «no record» = revoked), a lost
    rotation race is `temporarily_unavailable` and not a revocation, and the apps never retry the
    token POST on their own (a retried refresh is a reuse, which revokes the grant).
  - **The store protocol is shared** (`app/oauthCore/grantStoreProtocol.ts`): the MCP store and the
    app store are its two instances, each handing in its own client, document builders and
    lifetime. A change to rotation, revocation or the live filter changes BOTH doors; the MCP suite
    and `app/appAuth/__tests__/grantStore.test.ts` both run it.
  - **Headers.** The `/app/authorize*` and `/app/callback/*` entries in `next.config.mjs` come AFTER
    the global one (Next sends the last value); `appAuthHeaders.test.ts`.
- **Who connects an agent, and what it reaches (ADR-0083).** The four gates (consent page, code POST,
  both token grants, `/api/mcp`) admit `mcpTierOf(access) !== null` on the LIVE access: `"full"` for a
  super-admin, `"admin"` for an `admin` with worship; the tier is never stored. Since the addendum
  (2026-11-09) an admin's grant made at or after `ADMIN_WRITES_CUTOFF` reaches `ADMIN_TIER_TOOLS`
  (`admin`, or `adminNoApps` on another agent): every worship write of `/admin`, through the same
  writers. Older grants (and an unreadable `createdAt`) keep `READ_TIER_TOOLS` (`adminRead`), what
  their consent said (`adminScopeOf`, fail closed). `SUPER_ADMIN_ONLY_TOOLS` (Oasis Kids + people + the two
  solver-rule tools) never reach an admin. Both lists are literal and every tool of the full list is in exactly one
  (`mcpRoute.test.ts`), so a new tool must be classified on purpose; admin registrations go through
  `allowlistedServer`. Never move a Kids or people tool into `ADMIN_TIER_TOOLS` without a reviewed
  plan. **`ADMIN_WRITES_CUTOFF` is reset on any re-release** (revert, Vercel rollback, a fix-forward
  after a failed post-merge build), and a rolled-back slice-B deployment is never re-promoted:
  grants approved under the read-only page while older code served must not gain writes. The month
  tools and `get_solver_rules` bind the member read from the live tier (`readsAllMembers`: only
  `"full"` reads every ministry), as the members GET binds it from the role; no code under `app/**`
  passes a literal `true` to `adminMembersQuery` (guard in `memberReadScope.test.ts`). Every
  model-visible tool annotated `destructiveHint: true` gets `PERSON_CONFIRMS_RULE` appended at
  registration (`confirmingServer`); the only unruled model-visible non-read tools are `solve_month`
  and `revise_proposal`. The five app-only tools are registered only for a grant whose `client` is
  `"claude"` (handlers `full` and `admin`; `fullNoApps` and `adminNoApps` for any other agent), because their safety is the host
  hiding them. The redirect list is CLOSED (claude.ai, ChatGPT's stable callback, RFC 8252 loopback);
  never open it to «any https» — registration is open, so that hands codes to strangers.
- **MCP tools register only in `registerAllTools` (`app/mcp/toolList.ts`), never directly in the
  route.** claude.ai keeps the tool list it read at connect time and does not act on
  `list_changed`. Each of the five lists (`full`, `fullNoApps`, `admin`, `adminNoApps`, `adminRead`;
  ADR-0083 and its addendum) has its own digest
  in `TOOL_LIST_VERSIONS` (`TOOL_LIST_VERSION` is `full`'s) over what a client caches (names,
  descriptions, schemas, annotations, `_meta`), and every model-visible tool takes its list's back as
  the optional `toolsVersion`. A call with another value, or none, still runs, and its text ends with
  `STALE_TOOL_LIST_NOTE` («refresh the connector», for the model only: the card drops it), as does the
  SDK's refusal of a stale call's arguments. A tool registered outside `registerAllTools`
  would stay out of the digest. Keep `toolsVersion` optional: making it required would turn the
  note into a refused call. Put guidance that depends on an answer (repeat, check again) in the
  answer, which is never stale, not in the description. ADR-0069; tests in `mcpRoute.test.ts`
  («the tool list's version»).
- **The ten admin write paths (setlists PUT, roles create, roles PATCH, roles DELETE, copy-instruments,
  swap, publish-ready, unpublish, the fairness PUT, the proposals PATCH) delegate everything after authorization to `app/utils/*Commit.ts`;
  `serviceCommitCallers.test.ts` pins their callers and `publishVerdict`'s. The native app reaches
  three of them: the proposals PATCH (A-W1), and publish-ready and unpublish through
  `POST /api/app/v1/admin/publication/[roleId]/publish|unpublish` (A-W3, ADR-0091 addendum
  2026-11-30). Those two doors build the writer body themselves from `{rev}` (plus
  `acknowledgedBlockers` for an override): a client can never ask for `recover` or a batch. The roles PATCH is
  also reached through the saved-month editor by `POST /api/app/v1/admin/team-edits/[roleId]/check|save`
  (A-W4, ADR-0091 addendum 2026-12-02): the doors narrow the call to ONE service (place, clear,
  exchange; one change with `unit: [roleId]`) before `checkServiceEditsAppResult`/`saveServiceEditsResult`
  run, bind the member read to the LIVE role, and never forward the editor's model text
  (`appTeamEditAnswer`); `serviceCommitCallers.test.ts` pins who imports `serviceEditor.ts`. The setlists
  PUT's writer (`saveSetlist`) is also called by `PUT /api/app/v1/admin/setlists/[roleId]` (A-W5, ADR-0091
  addendum 2026-12-03) from `appSetlistEditDoor.ts`: the door builds the web editor's body with the kind and
  week from the stored role, refuses a moved `date`, and carries the web editor's gates the writer lacks
  (E1 invalid content, E4 unknown song, a worship night's leaders in Lead). The copy-instruments writer
  (`copyInstruments`) is also called by `POST /api/app/v1/admin/band-copy` (N-SV1, ADR-0091 addendum
  2026-12-10) from `appBandCopyDoor.ts`: the body `{source:{id,rev},target:{id,rev}}` goes UNCHANGED, with
  deferred notices like the web route, and the outcome is translated (`changed`, `stuck`, `clash` with the
  sentences, `dangling` with a count, `blocked`, `invalid`, `not_found`, a throw → 500 `failed`) because the
  writer's own refusal body carries member ids. The roles create's and the
  fairness PUT's writers are also reached by the native app's «Generar mes» (A-M1, ADR-0091 addendum
  2026-12-04) one step removed: `POST /api/app/v1/admin/month-plans` calls `solveMonthResult` and
  `POST /api/app/v1/admin/month-plans/apply` calls `applyScheduleResult` (the chat's own functions, labels
  `app_solve_month`/`app_apply_month`), the apply door with exactly `{ proposal, waivers? }` (the tool's
  own `APPLY_SCHEDULE_INPUT`; A-M2 D5 added `waivers`, so an edited version's forced seats repeat on
  every call); the drafts stay
  `published: false`, so neither door sends mail and neither is wrapped — a slice that publishes through
  them must wrap them. `appMonthPlan.ts` forwards structured fields only, never the tools' text or a row's
  `detail`; `serviceCommitCallers.test.ts` pins `applySchedule.ts`'s importers (the tool list and the
  apply door). «Editar mes» (A-M3, ADR-0091 addendum 2026-12-06) reaches five more one step removed, each door
  wrapped in `withVerificationRunContext` when it can write: the roles PATCH through the saved-month editor in
  month mode (`POST /api/app/v1/admin/month-edits/check|save`: `checkServiceEditsAppResult(…, { month: true })`
  and `saveServiceEditsResult(…, { allowDateMove: true })`, whole-month edit lists with dates and new rows),
  the roles create through `createServiceResult` (`…/month-services`), the roles DELETE through
  `deleteServicesResult` (`…/month-deletes/delete`, only the check's echoed list and token), the swap through
  `swapAssignmentResult` (`…/month-swaps`, both stored dates in the month and not past, the board's `rev`s)
  and the fairness PUT's writer through `commitFairnessMonths` (`…/fairness/register`, the body built on the
  server). `appMonthEdit.ts` translates every answer by name, never the tools' text;
  `serviceCommitCallers.test.ts` pins each new importer. MCP writes go only
  through them; `/api/mcp` buffers SSE so a tool finishes inside the handler.** The MCP's
  `apply_schedule` (P4 on v3, ADR-0061) calls two of them: `createRole` (`roleCreateCommit.ts`, each
  draft, always `published: false`) and `commitFairnessMonths` (the month records, first). It runs
  `runV3ConfirmAttempt` itself, and `solve_month` runs `planV3Month`, which composes the planner's
  own v3 functions: never re-implement either on the server; `monthToolParity.test.tsx` pins
  byte-identical solve bodies against `MonthGenerator`. A Lead's shared setlist proposal save is
  `saveProposal` (`proposalSaveCommit.ts`): the domain body of `POST /api/me/proposals`, which keeps
  only worship membership and the JSON read, moved so the native app's door `POST /api/app/v1/proposals` calls the same writer
  (ADR-0091 and its W1 addendum; spec `docs/superpowers/specs/2026-11-26-native-proposal-save-design.md`). The app's door adds a fresh
  access read before the writer and answers any throw with 503; the editor's reads are `proposalEditorRead.ts`, shared with the web page. A member's activity detail is
  `memberActivityCommit.ts` (MA1, ADR-0091 addendum 2026-12-13), the ONLY writer of the private
  `memberActivity.<sha256(memberId)>` records: days per surface (one write per CDMX day), opened services (one per
  service per 30 min, kept only for a seat holder when read), the last change of stored availability days,
  the notice's dismissal and its version (MA2: the client names the words it shows, `?version=2` / `{ "version": 2 }`;
  none is version 1 and never sets version 2), and, since MA2 (addendum of the same date), when each aviso was opened
  (`noticeReads`, aviso ids only, first time) or marked read (`noticeMarks`, per origin), recorded by the notices read
  door in `after()` only after an `ok` mark, with `noticeTrackingSince` per origin. Lists hold about a year (400 days,
  400 services, 200 availability changes, 1000 taps, 400 marks per origin) for the year-end summary; «Actividad» reads
  them through windowed projections. Reached through `memberActivityGate.ts`, which records only worship members, never
  an impersonated session, and never throws into its route; read by `memberActivityRead.ts` and
  `serviceViewsRead.ts`, which fail closed without the read token (`memberActivityCoverage.test.ts`). A native install's push
  registration is `appPushDeviceCommit.ts` (N-P1, ADR-0091 addendum 2026-12-09), the ONLY writer of the
  private `appPushDevice.<sha256(token)>` documents: called by `POST|DELETE /api/app/v1/me/push-device`
  and by `sendPush`'s prunes, each delete pinned to the `_rev` read at send time; a register claims a
  token from another member, replaces the same grant's older token, keeps at most 10 per member per
  origin. `sendPush` sends to a native device only for an active member whose grant is live on THIS
  origin, and only on Production; another origin's device is never pruned. A member's «avisos» are
  `memberNoticeCommit.ts` (N-N1, ADR-0093, ADR-0094), the ONLY writer of the private `memberNotice.<uuid>`
  and `memberNoticeState.<originKey>.<memberId>` documents: `recordNotice` (called only by `sendPush`, before
  its preference filter and Production gate, after the firewall), `markNoticesRead` (called by
  `POST /api/app/v1/me/notices/read`) and `pruneNotices` (called by the daily cron, at 400 days since MA2: members
  still see 60). Its one admin read, `readNoticeDigests` (ADR-0093 MA2 addendum: Alabanza avisos only, this origin,
  150 days, recipients never leave it, fail closed, a digest id on the wire), is called only by `memberActivityRead.ts`
  (`memberNoticeWriters.test.ts`); the one exception is the rollback script `scripts/cleanup-member-notices.mjs`,
  run only with Frank's yes. Export the activity records and the avisos older than 60 days before any MA2 revert. A Lead's message in a saved
  proposal's thread is `postProposalMessage` (`proposalMessageCommit.ts`, W1b): the domain body of
  `POST /api/me/proposals/[id]/messages` (no `ifRevisionId` on purpose, the Lead check on the
  canonical proposal's role, `isThreadOpen`, the PRE-COMMIT notice snapshot, the admin push — on any
  status with the service date ≥ CDMX today since N-P1, 2026-12-09), moved so the app's `POST /api/app/v1/proposal-messages/[proposalId]` calls the same writer;
  each door passes its own author name (the web the session's, the app one guarded live read). The
  app follows the append's new revision only when `observedRev` is the one it holds, as the web
  does (spec `docs/superpowers/specs/2026-11-27-native-proposal-message-design.md`). The admin's message is
  `postAdminProposalMessage` in the same module (A-W1): the domain body of `POST /api/admin/proposals/[id]/messages`,
  moved so the app's `POST /api/app/v1/admin/proposal-messages/[proposalId]` calls the same writer; the app's
  `PATCH /api/app/v1/admin/proposals/[proposalId]` calls `reviewProposal` (only `approve`, `request_changes`,
  `reopen`), and `/admin`'s list read is `adminProposalsRead.ts`, shared with the app's list. Those doors keep
  the web's rule (an active manager who is not a content-editor, no ministry check, #8), re-read access fresh
  before a write, and reduce a refusal to code, conflict and issues (`appRefusal`). **The app never adopts a
  message's read-back revision as the one it decides on**: that read follows an append that asserts none, so a
  lead's save can be folded into it; the held revision comes only from a list read, and a list read that
  changes the content under an open detail holds every decision until the admin has looked again (spec
  `docs/superpowers/specs/2026-11-27-native-admin-proposal-review-design.md`). The DELETE route's body is `deleteRole`
  (`roleDeleteCommit.ts`, admin parity phase 2, ADR-0072): the route uses the default `notices: "deferred"`
  (`after()`), `delete_services` and its card twin `"inline"` (awaited). A chat delete runs only with
  the list and token `check_service_deletes` minted (HMAC over the month and the whole list, label
  `mcp-delete-list|`); the save re-reads and re-renders every line, and a changed `_rev`, a changed
  line, a past service (before today in CDMX — `/admin` only) or an id outside the month refuses the
  whole call before any delete. Both tools render lines from ONE strict read (`loadRolesForDelete`):
  never the dereferenced admin read, and never a reader that turns a malformed answer into `[]`
  (every service would look «ya no existe»). The line's N is `seatAssignees(normalizeStoredSeats())`,
  the notice builder's own audience (`deleteLines.test.ts`). Only contention is told to repeat, once.
  A service's conversation (ADR-0065: the leads' thread, «Mensaje del pastor», «Mensaje para el
  equipo») has its writers in `serviceThreadCommit.ts` (admin parity phase 3, ADR-0073): the four
  `/api/admin/service-threads/[roleId]/*` routes, the native app's four twins under
  `/api/app/v1/admin/service-threads/[roleId]/*` (A-W2, ADR-0091) and the MCP conversation tools
  (`app/mcp/tools/serviceMessages.ts`) all call them (and `proposalReviewCommit.ts` calls
  `adoptProposalPastorMessage` after an approval commits, ADR-0087), so a chat message reaches the leads exactly as
  `/admin`'s does. The acting member is the session's on `/admin` and the bearer's (`principalOf`) in
  the chat, never an argument; no principal refuses before any read.
  Oasis Kids' writers (one Sunday, the pair roster, a volunteer's absences) live in `kidsCommit.ts`
  (admin parity phase 3, S4): the four `/api/kids/*` writes and the MCP Kids tools
  (`app/mcp/tools/kids.ts`) both call them; the generator's inputs and seed search are
  `proposeKidsMonth` (`kidsMonthPlan.ts`), and the month's draft-seeing read is
  `kidsScheduleReads.ts` (ADR-0022, amended). Kids notifies nobody from either surface.
  The native app (K, ADR-0091 addendum) is a third caller: its four write doors under `/api/app/v1/kids` go through
  `appKidsDoor.ts` (a fresh Kids-manager read first; members as `app-kids` tokens reversed over the fresh Kids roster;
  pair ids cross as on the web), and its reads through `appKidsRead.ts` (the volunteer's Sundays, from the same
  `KIDS_MEMBER_SUNDAYS_QUERY` the `/kids` page uses, and the planner month). The Sunday PUT adds a stale check the web
  lacks — the door reads that Sunday (`readKidsSunday`) and refuses 409 `changed` when it differs from the `seen` state
  the phone sends — so the writer itself is unchanged for all three surfaces.
  Deciding a setlist proposal (approve, «Solicitar cambios», reopen) lives in
  `proposalReviewCommit.ts` (admin parity phase 3, ADR-0076): the proposals PATCH and the MCP's
  `review_setlist_proposal` call `reviewProposal`; `check_setlist_proposal_review` calls
  `planProposalReview(…, "peek")`, the writer's own prefix with the `_rev` reported instead of
  asserted and the weekend lock bootstrap reported (`peekWeekendCoordination`/`peekOwnedCoordination`)
  instead of committed, so the check never writes. Never reuse the writing loaders in a read-only
  tool: `loadWeekendCoordination` commits `bootstrapLegacyLock` on a legacy weekend role.
  The song library's writer is `songSaveCommit.ts` (admin parity phase 3, ADR-0077):
  `POST /api/content/posts`, `PATCH /api/content/posts/[id]` and the authors POST call it without
  options, as before; the MCP's `save_song_edits` and `create_song` call it with options (an
  `ifRevisionId`, a token-derived id, and the new artists created in the song's own transaction).
  The chat never sends a whole array: `applySongEdits` (`songEdits.ts`) applies its edits by parts
  to the freshly read song, and a lyrics edit needs `lyricsGate` (the stored body round-trips
  losslessly through the editor's text form). `/admin` stays last-writer-wins (no `ifRevisionId` on
  the route): a page loaded before a chat save overwrites it when saved.
  The native app (N-S1, ADR-0091 addendum) is its third caller, through `appSongEditDoor.ts`: the phone
  sends ONE whole-field op per field the person changed (`set`, `lyricsAll`, and the app-only `charts`,
  `artists`, `tags`, `links`, `tutorials`; the chat's schema accepts none of those five) under the `rev`
  it showed, «nothing would change» is the structural `unchangedAgainstStored` (never `songChangeLines`),
  and a create's id is `post-app-` + sha256(member id + ":" + createKey). The song DELETE and the tags
  POST moved into the writer too: `deleteSong(id, { ifRevisionId? })` answers 409 `in_use` only after a
  references read confirms it (143 of 148 songs are referenced), and `ensureTag` keys a new tag
  `tag-<slug>` through `createIfNotExists`, refusing an empty slug, a name over 60 and an id held by
  another slug or type. The app's delete is admin and super-admin only (`freshAdminAccess`).
  People's writer is `memberCommit.ts` (admin parity phase 4, ADR-0082): `POST /api/admin/members`,
  `PATCH /api/admin/members/[id]`, its `disable` PATCH and `/me`'s PATCH keep their session checks and
  call `createMember`/`patchMember`/`setMemberDisabled`/`patchOwnProfile`; the MCP people tools call
  `checkMemberEdits`/`saveMemberEdits`/`planNewMembers`/`createMembers`/`setMemberDisabled`. Every
  surface refuses, on CHANGE only, an email another `teamMembers` document has (drafts and disabled
  included) and a name or alias equal to another member's; a rename renames the solver rules that
  would stop naming the person in the same transaction (`memberRuleRename.ts`). The chat edits by
  parts (`applyMemberEdits`), its tokens bind the rendered change rather than `_rev` (`lastSeen`
  moves it), and `chatAccessRefusal`/`chatAccessToggleRefusal` keep it from revoking management
  (Frank, 2026-11-05); the routes never apply that table. `/me` never names anyone else.
  The native app's «Personas» (N-PE1, ADR-0091 addendum 2026-12-10) is a fourth client, through six route
  files under `/api/app/v1/admin/people` (list+create, `[token]` PATCH+DELETE, `access`, `password`,
  `photo`, `app-sessions/revoke`), each importing its writer directly; `appPeopleDoor.ts` (the shared
  helper) imports none. A FRESH super-admin only (`freshSuperAdmin` after `needs: "super-admin"`); people
  cross as `memberToken(MCP_OAUTH_SECRET, "app-people", id)`, reversed over a fresh id read (503 without the
  key); the PATCH body is an allowlist translated to the web's (`translatePeopleBody`), the phone sending
  only the fields the person changed (no client revision: `_rev` moves on every `lastSeen`). The member
  DELETE's body is `deleteMember` (the web route calls it). It deletes the person's sign-ins (`loginEvent`,
  a strong reference), data documents and stub in ONE transaction, the sign-ins first: technical records never
  refuse a delete, real history (services, proposals, service messages, Kids pairs) always does, and then nothing
  is lost. It refuses while a fairness record of this month on lists the person (a weak reference Sanity would
  not stop; ADR-0096 addendum). The app's DELETE reverses its
  token over the roster PLUS `deletedMemberPoolIds()` so the failed-cleanup retry still reaches the id.
  The admin photo and set-password moved into `setMemberPhoto` (codes; the web maps them to its English)
  and `setMemberPasswordAsAdmin`; the photo route keeps its type pin as a separate first call, the
  set-password route's pin moved inside its writer in the same order (shape, pin, hash). Deliberate differences from the
  web: the phone refuses deleting yourself, closing your own app sessions and taking super-admin away from
  yourself; the admin photo now revalidates (`revalidateServiceViews`, `/me`) on both.
  The solver rules' writer is `solverConfigCommit.ts` (admin parity phase 4, ADR-0084): the rules POST
  keeps its session check and calls `saveSolverConfig` (its old body, verbatim); `check_rule_edits` /
  `save_rule_edits` call `checkRuleEdits`/`saveRuleEdits`, which apply `ruleEdits.ts`'s edits by parts
  to a fresh read and write through the same parser, under `ifRevisionId`. The native app's three doors
  under `/api/app/v1/admin/rules` (A-M4, ADR-0084 and ADR-0091 addenda 2026-12-08) are a second client of
  that pair, never of the whole-document POST (whose version check would break installed phones on every
  bump); they admit worship admins as the panel does, carry people as `send` strings and opaque `pkey`s
  (never ids), and read through `readRulesForApp` (the same three reads and lossless gate as `plan`).
  Names are matched the way
  the solver matches them (`resolveRulePersonId`, Tipo Voz, the stored text resolves back to the same
  person); pools take only a Tipo that fits; only the panel's eleven patterns; a pool line says what
  the person can do after. Nobody is notified.
  A member's OWN days (`unavailableDates`, `unavailabilityNotes`) have one writer,
  `memberAvailabilityCommit.ts` (M-D1, ADR-0091 addendum 2026-12-08 «Mi disponibilidad»): the web's
  `PATCH /api/me/availability` (moved there verbatim; bodies and statuses unchanged) and the app's
  `POST /api/app/v1/me/availability` (`myAvailabilityDoor.ts`, `needs: "self"`, a fresh access read).
  The app sends CHANGES by day (`{date, marked, note?}`, ≤ 800), never the arrays: the door applies them
  to a fresh read, drops days before today and marks past a year, writes nothing when the result equals
  the stored state, and commits under `ifRevisionId`, re-applying once on the conflict's re-read (a
  second conflict is 409 `busy`; a throw at the commit 500 `unknown`, which only a read settles). Both
  schedule `memberTick` in `after()` with the same delta. `setKidsAvailability` stays the Kids writer.
  A member's OWN settings (N-PF1, ADR-0091 addendum 2026-12-10 «Tu perfil») have one writer each, moved
  verbatim out of the `/api/me/*` routes (bodies and statuses unchanged): `notifPrefsCommit.ts` (the email
  switches; the app door sends only the five booleans), `themePrefCommit.ts`, `calendarFeedCommit.ts` (a new
  feed link; the web POST stays requestless), `memberPhotoCommit.ts` (≤ 5 MB, JPEG/PNG/WebP/GIF by MIME AND
  magic bytes) and `memberPasswordCommit.ts`. Each is called by its web route and the app's door under
  `/api/app/v1/me/*` (`settings`, `profile`, `password`, `photo`, `email-prefs`, `theme`, `calendar-feed`,
  `calendar.ics`, `app-sessions/[grantId]/revoke`); alias and email stay `patchOwnProfile` (`memberCommit.ts`).
  The password writer counts attempts in a private `passwordAttempts.<memberId>` document: 5 per 15
  minutes, the attempt RESERVED before the compare (a plain `create` for the first, `ifRevisionId` after,
  three tries, then 503), fail-closed without the read token, a success resets the count to 0 (never a
  delete), a hash-write conflict re-compares against the re-read hash without a second reservation; a
  missing `current` with a stored hash answers 400 before counting. The counter is on the web route too.
  A new password found in a known leak is refused inside both writers (`checkLeakedPassword`, ADR-0109), before
  anything is reserved. A password SIGN-IN goes only through `checkSignIn` (`signInLimit.ts`, ADR-0108): the
  account's lock is read first, writing nothing; then a place on the network's counter, always settled in a
  `finally`; then the member's counter, or a shared one for an email nobody has, with the same work and answers.
  Its documents are a FIXED set: never one per address or per email, which anyone could use to fill the dataset.
  The «Personas» doors (N-PE1) call it too: create, password, access and delete always; a PATCH only when
  the translated body carries `email`, `role`, `ministries`, `ministryRoles` or `managesMinistries` (renaming,
  Tipo, instruments, email switches, a photo and closing someone's app sessions need none — said in the ADR).
  The app's email (only when it DIFFERS) and password doors first call `requireRecentSignIn`
  (`app/appAuth/recentSignIn.ts`): the grant's `createdAt` within 10 minutes, read fresh, null = not
  recent, else 403 `reauth_required`. `recentSignInCoverage.test.ts` refuses any `/api/app/v1` route, or
  `app*Door.ts` module it imports, that reaches `memberCommit` or `memberPasswordCommit` without calling
  it, so «Personas» (slice 5) cannot forget it. It is a step-up, not a reduced-power session: every grant
  keeps the same power. The phone's «Volver a entrar» never changes the phase: the candidate pair is
  exchanged without being stored, checked with `GET /me`, adopted only for the same member (push re-posted
  first, then the old grant revoked, retried through the devices door), revoked otherwise; a refresh of
  the old pair that lands after the adoption answers with the adopted pair.
  The moves keep every web body and status except three, all on input the web form never sends or on a
  vanished member: the password writer answers 404 «Miembro no encontrado.» for a member that disappeared
  (the old route failed at the patch) and 409 «Tu cuenta cambió mientras guardabas.» on a hash-write
  conflict, and treats a non-string `currentPassword` as missing (400) instead of a bcrypt throw;
  `setOwnNotifPrefs` answers 400 for a `null` JSON body where the old route threw.
  The availability proposals' writer is `availabilityFixCommit.ts` (ADR-0079): the four
  `/api/admin/availability-conflicts` routes (the GET and its `apply`/`keep`/`sweep` POSTs) (`requireActiveManager`, never a content-editor, never
  impersonating), the member's `PATCH /api/me/availability` and the app's `POST /api/app/v1/me/availability`
  (their `after()` trigger, that member only)
  and layer 1's flush cron (`availabilityTick`, every third bucket) call it, and so do the native app's
  four doors under `/api/app/v1/admin/availability` (A-M5, `appAvailabilityDoor.ts`; ADR-0079 and ADR-0091
  addenda 2026-12-08: worship admins and super-admins, a fresh access read, people as tokens reversed
  over the fresh roster plus the role's seated ids, a fallback's break keys sealed in `waive`); no MCP tool does. Its
  sweep writes ONLY its own `availabilityConflict.<sha256>` records and the admin email, and only on
  Production (`fairnessRecordEnvironment`; dry elsewhere; `AVAILABILITY_SWEEP_DISABLED=1` stops it).
  The one service write is «Aplicar», a person's click, which re-judges on a fresh read under the
  role `_rev` the screen showed and calls `editRole` with `notices: "deferred"`, exactly as the
  PATCH does. The pick is the planner fillers' (`serverPickCandidates`, `orderByEffectiveLoad`,
  `orderForFill`) gated by `judgeTarget` and `monthCheckVerdict`; never re-implement either.
  When a voice seat has nobody, the panel also lists up to four options that break the fewest rules
  (`proposeFallbacks`, each rule one line); «Aplicar de todos modos» sends their keys as `waive`, and
  the writer writes only if the strict check still refuses AND a fresh read re-derives exactly those
  seats and keys (plan 2026-11-05; the applied record keeps them in `waived`).
- **The MCP proposal editor: the server judges, the card only shows** (ADR-0062). The card
  (`mcp-app/proposal-card/`) holds a list of edits, never a board; every check and save replays the
  whole list from the stored proposal through the planner's own gate. Only `editorBoard.ts` calls
  the gates, the finder and the spine, each after `columnRuleInputs` (`editorInputs.test.ts`): a
  rule judged without its inputs passes silently and the solver cannot catch it. A saved edit is a
  NEW `mcpProposal` record (`parent`/`revision`/`root`, a v2 payload) whose base gets `supersededBy`
  in the same transaction — never mutate a stored payload. `force` lives only on the app-only
  `save_proposal_edits` and on the native app's two doors under `/api/app/v1/admin/month-plans/edits`
  (A-M2, ADR-0091 addendum 2026-12-05: one service per call, after the phone's own «¿Asignar de todos
  modos?»); for a SAVED month, waiver tokens are minted only by `check_service_edits_app` and the native
  app's two check doors (A-W4's one service, A-M3's whole month); every confirmed force stores a waiver, and `apply_schedule` refuses a
  version with waivers unless its `waivers` argument repeats each one (`sameWaiverItems`), so a
  forced seat reaches the permission prompt. «Cargar» goes through the chat (`sendMessage`), never
  a direct `apply_schedule` call from the frame. The month check (`monthCheck.ts`) judges the rules
  as written and never calls the solver; `fixtures/month-check/parity.json` pins it to
  `gcf_v3/acceptance/checker.py` from both sides. Members cross the wire as tokens, never ids.
- **The saved-month editor: change sets, judged as diffs, written one service at a time**
  (ADR-0066). `check_service_edits` (model) and `check_service_edits_app` (card, app-only) replay
  edits on the stored month (`storedMonthBoard.ts`, gates in STORED mode) and answer per changed
  service `{service, baseRev, target, diff, mac, lines, waivers?}`; `save_service_edits` reads fresh,
  sorts every service first (equal to target → «ya estaba»; `_rev` ≠ `baseRev` → «cambió», refusing
  the whole call before any write; else «por guardar»), re-judges with `judgeTarget`, compares
  `lines` as an NFC multiset and verifies waiver tokens, then writes through `roleEditCommit`
  (`notices: "inline"`) one service at a time, groups (derived on the server, ≤ 6) back to back,
  under a 45 s hard stop and a 30 s start cut-off. Only the app-only check (and the native app's check door, A-W4, which calls the same function) mints waiver tokens; a
  finding the service already had is a warning (re-forced: a line, no token). «Cuenta para equidad»
  in a past CDMX month is refused on the server. `copy_instruments` goes through
  `copyInstrumentsCommit` with lines naming every seat and no waivers (per-seat rules bind voice
  rows only); `create_service` through `roleCreateCommit`, idempotent by a hash of the call. The
  card's saved-month «Guardar» asks in the card and saves through the app-only `save_service_edits_app`,
  the same function as the chat's save (ADR-0066 addendum, 2026-10-23); once a save starts the card never
  replays its edit list (it keeps it frozen for a repeat, or reads the month from an empty list);
  «Mandar al chat» is the old path through the permission prompt. No delete in phase 1.
- **The admin assistant (`/api/admin/chat`, the `AssistantBubble` on every page) is READ-ONLY** (ADR-0060). Access:
  `super-admin`, or `admin` with the `worship` ministry (`canUseAdminChat`), from the live access
  snapshot, never while impersonating — the spend would land on someone else. Its five tools call
  the MCP read handlers in process (`adminChatServer.ts`); do not give it a write tool, and do not
  route it through `/api/mcp` (OAuth grants, a different audience per tier, write tools on the same
  server). Requests are
  plain text only, so a client cannot forge a tool result or a system turn. Spend is priced from the
  API's own token counts, every attempt in `usage.iterations` (`responseCostMicroUsd`; an unknown
  model is charged at the dearer Opus 5 rate); never pass the request's signal to the SDK (an
  aborted call goes uncharged) — the route's own 50 s deadline under `maxDuration = 60` aborts and
  charges a call in full. It is
  capped at `ADMIN_CHAT_MONTHLY_BUDGET_USD` per admin per CDMX month in the dotted, tokened
  `adminChatUsage.<memberId>.<YYYY-MM>`; a failed read refuses the question, never reads as zero.
  Page context is ids and labels only, never the screen's text (`parsePageContext`, ≤4 refs; a
  malformed one is dropped, never refused); it rides on each user turn as its own block before the
  question, never in the system prompt, and every turn keeps its own so the cached prefix holds. A
  page adds detail with `<AssistantPageContext>`.
  `ANTHROPIC_API_KEY` is set by Frank in Vercel only (`docs/SECRETS.md`).

## Reusable utils (don't reinvent)
`normalizeText` (accent-insensitive search), `assignedMemberRefsQuery`,
`revalidateSongViews`/`revalidateServiceViews`, `buildRuns`/`normalizeMedleyTags`
(medley grouping), `extractYouTubeId`, `computeParticipation`,
`summarizeUnfilledSeats`, `paintsDayCard` (whether a `DayCard` will paint
anything rather than render `null` — the home page asks it instead of copying
the guard), `publishVerdict` (`app/utils/publishVerdict.ts` — the ONLY per-service publish
predicate), `isMemberActive` (30s-TTL auth gate),
`requireActiveSession`/`requireActiveManager`, `requireAppSession`/`meetsNeeds`
(`app/appAuth/` — the ONLY guard of `/api/app/v1/*`, ADR-0091), `plansInMinistry` (the ONLY «may plan
in a leveled ministry» predicate), `wantsNotification` (the ONLY
per-type email-preference resolver — nothing reads `notifPrefs` directly),
`sweepOutbox`, `shell`/`td`/`C` (`emailShell.ts` — the shared email palette),
`serviceLabel`/`serviceIdentity` (`app/utils/emailServiceLabel.ts` — how every notification
email names a special (outbox, publish, «Nueva propuesta»): its `service_name` and `time`, so
same-day sets read apart),
`themeColour` (`app/utils/themeColour.ts`), `useTransientValue` (`[value, show, reset,
hold]` — an inline, in-place flash next to the control that produced it, e.g.
"Guardado ✓" beside a save button. A bare `setTimeout(() => setToast(null))` leaks its
timer, so a second flash inherits the first one's clock and an error can vanish in
100ms. Use `hold` for a message that must PERSIST until something replaces it —
`MonthGenerator`'s swap toast, which reports writes that landed in Sanity but could
not be verified. Never hand-roll the timer. For a FIXED, stacked notification use
`useToast` instead — the two are not interchangeable), `useMediaQuery` (`app/components/ui/useMediaQuery.ts` — the ONE hook for a media query a RENDER depends on, `useSyncExternalStore` with a `false` server/jsdom snapshot; `Select`'s pointer tests and `PlannerGrid`'s candidates sheet read it — never `matchMedia` in render by hand; a one-shot read at event time, `prefers-reduced-motion` as an animation starts, stays a plain read), `useToast`
(`app/components/ui/Toast.tsx` — the ONLY fixed toast stack; `toast({ message, tone?,
duration?, hold?, action? })`, portalled, `z-[95]` above `CueDialog`), `Menu`
(`app/components/ui/Menu.tsx` — every anchored dropdown; real `role="menu"` semantics,
roving focus, merges the trigger's own ref. Since R5 the panel is PORTALLED to
`document.body` and positioned `fixed` from the trigger's rect: an `absolute` panel was
clipped by any scrolling or `overflow-hidden` ancestor, and a `fixed` one inside the
transformed reveal host would be trapped anyway. It flips and sizes itself to the room it
has, clamps to the viewport, is opaque (`bg-surface-raised`) because it can now sit over a
dialog, and CLOSES on any ancestor scroll — a fixed panel cannot honestly travel with its
trigger), `Collapse` (`app/components/ui/Collapse.tsx`
— every disclosure; the one place height animates, on user-triggered opens only),
`SegmentedControl` (`app/components/ui/SegmentedControl.tsx` — every one-of-N choice;
never `aria-pressed` toggles), `SlidingIndicator` (tab bars), `Switch`, `Checkbox`,
`Select` (desktop: a `Menu` popover; touch: the native picker), `DateField`
(native controls under house chrome — never a bare
`<select>`/`<input type="checkbox|date|month">` in `app/**`; **`disabled` reaches the
`kind="month"` stepper arrows too** — a composite field is ONE control, and arrows that
stayed live mid-save started a second load underneath the first), `NumberRoll`,
`AnimatedList` (`app/components/ui/AnimatedList.tsx` — every list that reflows on filter),
`SwipeStrip` (`app/components/ui/SwipeStrip.tsx` — the one drag-with-snap host, `onSwipe(dir)`
past a distance/velocity threshold; the schedule's week strip is its one consumer),
`findDuplicates`/`serviceConflicts` (`app/utils/agenda.ts` — the ONE same-section-repeat check;
`DayCard`'s ⚠ marks and the schedule agenda's conflict count both read it so they can never
disagree), `daysUntil`/`formatCountdown` (`app/utils/daysUntil.ts` — the ONLY countdown; CDMX-pinned),
`CueDialog` (`app/components/ui/CueDialog.tsx` — every dialog, never a hand-rolled
`fixed inset-0` shell; render `<CueDialog open={x}>`, never a literal `open` behind a
conditional — directly or inside a wrapper component (a local `Modal`, a
`SetlistPopover`, a `SeatPicker`) whose only JSX output is `<CueDialog open …>` — a
dialog element with a literal `open` gets no enter/exit either way;
`cueDialogMount.test.ts` is the guard), `Button` (`app/components/ui/Button.tsx` — the ONLY button; six variants, never
an inline class string. `tone` is the one colour prop: the `pill`'s pressed colour
(`accent`/`availability`) and the `icon`'s destructive hover (`danger`) — never a
`hover:` pair in `className`, which races the variant's own), `Presence` (every animated conditional), `Skeleton`/
`SkeletonGroup` (every loading placeholder), `revealProps` (route reveal),
`useAvailability` (`app/components/availability/useAvailability.ts` — the ONLY
client-side availability writer; `MyAvailabilityPanel` (on `/me/disponibilidad`)
calls it once and hands the state down to `AvailabilityGrid`, which only renders —
two hook calls would be two revisions racing into the same document), `MEMBER_TYPE_LABEL`
(`app/utils/memberTypes.ts` — the ONLY Tipo display map, mirrors the
`worshipTeam` schema; `/admin`'s `TYPE_ABBR` is that table's own abbreviations,
not a second source), `useLongPress` (`app/components/ui/useLongPress.ts` — the
ONLY long-press: 450ms/8px, cancelled by a lift, a leave, or any scroll; a
mouse `contextmenu` opens the same sheet on desktop), `QuickActions`
(`app/components/ui/QuickActions.tsx` — the ONLY quick-action sheet a long
press opens, a `CueDialog mode="sheet"` of ghost buttons plus «Cancelar»),
`blackout()` (`app/components/ui/Blackout.tsx` — the sign-out exit; a plain
CSS transition outside `motion` on purpose, since it outlives the component
that triggered it; `cancel()` covers a `signOut` that throws), `PullToRefresh`
(`app/components/ui/PullToRefresh.tsx` — mounted once in the client layout,
never per route; opt a gesture-owning surface out with `data-pull-ignore`),
`CueStrip` (`app/components/ui/CueStrip.tsx` — the navbar's next-service cue,
fetched client-side so `Navbar` stays sync),
`TransposeProvider`/`useTransposeOptional` (`app/components/song/TransposeProvider.tsx`
— the ONLY transposition seat on the song page; `ChordChart` takes a seat of its own
only when rendered WITHOUT a provider, never as a second live copy. Both seats are `useSongSeat`, and
with a `place` (`keyPlace` in `app/utils/songKeys.ts`) they read the one key Atril reads too),
`useOpenChart` (`app/components/song/useOpenChart.ts` — which chart is on screen and how far it is moved,
for `ChordChart` and Atril; never work it out a second time),
`ChartLines` (the ONE drawing of a chart; its chords wear `text-chord-fg`, and nothing else does),
`KeyStepper`, `ChordsHidden`, `SongReadingHeader`, `StageMode`/`useStage`/`StageButton` (Atril, ADR-0102; a
song is the set's only at the place it was opened from, `placeInRun`), `useSongAudio`, `useScrub`,
`transpose.ts` (`app/utils/transpose.ts` — `rootIndex`/`noteAt`/`semitonesBetween`/
`transposeKey`/`transposeChord`/`transposeBracket`/`isChordBracket`/`capoSuggestion`/`isChordPro`; neutral,
so a Server Component may call them. A bracket of a chart moves through `transposeBracket`, which leaves
«[Coro]» alone, and always with the sounding key: without it a chord is spelled by the old one-name list,
ADR-0101. A key is SHOWN through `formatKey`, by the name it goes by: stored «C#» reads «D♭»), `practice.ts` (`app/utils/practice.ts` —
`tempoPeriodMs`/`beatsPerBar`/`autoscrollPxPerSecond`/`countLyricLines`; neutral too),
`lyricMarkers.tsx` (`app/utils/` — the lyric block's typography: `LYRIC_EYEBROW`/
`LYRIC_EYEBROW_BLOCK` restyle the section headings a sheet ALREADY has (never ADD a label —
decision N) and `dimRepeatMarkers` dims `//`. Neutral, so the song page may call it. The
eyebrow element is a bare `div`, never a `p` (a `p` loses the `!important` tie to
`prose-p:!mt-0` on emission order), and the block carries NO `first:` — only the page's
prose wrapper knows which eyebrow is first, via
`[&>div:first-child>div:first-child]:!mt-0`), `TutorialPoster`
(`app/components/song/TutorialPoster.tsx` — the ONLY tutorial embed: a YouTube poster under
a «Reproducir» `Button`, player on press; a url with no extractable id keeps the raw
iframe, a url-less row renders nothing. Never boot an embed on page load),
`RehearsalPlayer`/`Waveform` (`app/components/song/` — the ONLY rehearsal-mix player; one `<audio>`
through `PlayerContext`, URLs are always `/api/audio/[song]/[key]`, never `cdn.sanity.io`; the
canvas paints with `themeColour`; the KEY is the hero dial's — `mixesForKey(mixes, soundingKey)`,
never a picker of its own), `rehearsalMixes.ts` (`app/utils/` — neutral `groupMixes`/
`preselectMix`/`waveformBars`/`mixTones`/`mixesForKey`; `SEAT_TO_FAMILY` pins app seats to
abletonnl families), `rehearsalQueue.ts` (`app/utils/` — «Ensayar el setlist»: the ONE builder of
a setlist's run, `buildRehearsalQueue`/`pickQueueMix`; set key → nearest rendered key, full band
or the seat's family, songs with no mixes skipped and named; it plays through `PlayerContext`'s
`playQueue`, the same one `<audio>`, so a run advances on a locked phone),
`fillSpecialGroup`/`orderGroup` (`app/components/admin/groupFill.ts` — the ONLY stored-mode
filler: a ticked group of special services, Lead/BGV via `fillColumn` and instruments via
`fillInstruments({ fillColumns })`, with `columns = group` and `savedWindow = []` so only
load inside the group counts; empty seats only, nothing vacated, nothing written until
«Guardar»),
`collectPins`/`pinRefusal`/`pinHandshakeHolds` (`app/components/admin/pinModel.ts` — the ONLY
board → solver-pins translation; exact `member_name`, one seat per person per service), `planClear`
(`app/components/admin/clearCells.ts` — «Borrar»; FOH is never cleared in bulk),
`upcomingMonthPills`/`addMonths` (`app/components/admin/monthPills.ts` — the Servicios panel's
upcoming month pills: every month with services from the current one on, PLUS the current
month and the next two even when empty, so a month opens in the stored editor without
generating it),
`isWorshipNight`/`WORSHIP_NIGHT_FORMAT` (`app/utils/serviceFormat.ts` — the ONE format
definition, neutral), `songLeads.ts` (`app/utils/` — `leadSeatIds`/`songItemLeadIds`/
`validateSongLeads`/`carryOverSongLeads`/`unassignedLeads`/`leadRosterOf`/`formatLeadNames`/
`sortedLeadIds`/`SONG_LEADS_MAX`; neutral, shared by the setlist and approval writers, the
editor, the cards and the outbox snapshot. `sortedLeadIds` is the ONE normalizer for
snapshot leader ids, used by both `songRowsFrom` (queue side) and `outboxSweep`'s
`normalizeSnapshotRows` (flush side) — the two must agree byte for byte, or every save on
a worship night emails, or clearing leaders never does),
`BottomNavBar` (`app/components/BottomNavBar.tsx` — the phone tab bar's PRESENTATIONAL
half, props only; `BottomNav` keeps the session, the pathname and the measurement. Anything
that needs the bar without a session — a gallery fixture — hosts this one),
`SongHeroPills` (`app/components/song/` — the ONE 12-key picker on the song page;
never add a second strip, a chart has only `KeyStepper`'s ± pair), `TempoPill`
(`app/components/song/` — the ONE tempo control, on the song hero and in `SongSheet`'s pill row; two clocks: the RING is a CSS animation clocked by
`--tempo-period`, never a `setInterval`, and the CLICK is `createMetronome`
(`app/components/song/metronome.ts` — the ONLY metronome, a Web Audio lookahead
scheduler built on the first tap and stopped on the second, on a hidden tab, on an
`enabled={false}` surface and on unmount; on iOS it obeys the silent switch). ONE
metronome sounds app-wide: a `start()` takes the floor from whichever instance held it
and that pill un-presses through its `onStop`), `LyricsAutoscroll` (`app/components/song/` — rAF +
`window.scrollTo`, NEVER a transform; pauses on touch, stops on the wheel),
`Equalizer`/`PlayPauseGlyph` (`app/components/ui/` — the one playing indicator and the
one play/pause morph, shared by the audio cards, the transport and `PracticeCluster`),
`NAVBAR_H_CLASS` (`app/utils/navbarHeight.ts` — the navbar height's one spelling, for
`Navbar` and `NavbarSkeleton` ONLY; other offsets still hard-code theirs),
`SectionNav practice` → `PracticeCluster` (`app/components/song/` — the song page's
sticky title·key·BPM·play cluster; it lives in the page's own bar, never in `Navbar`),
`AdminRail` (`app/components/admin/AdminRail.tsx` — the Control Room's ONLY section nav:
one component, two layouts (a sticky vertical rail at `lg+`, the underline strip below),
both in the DOM with CSS picking one and a DIFFERENT `SlidingIndicator` id each, or the
marker would fly across the page at the breakpoint; `ADMIN_TAB_ICON` is the one
glyph-per-tab map and every item carries an explicit `aria-label`, because the labels are
`display: none` — and so out of the a11y tree — while the planner is open; the `lg+` rail
is also user-collapsible to those icons, persisted per browser in `owt_admin_rail_collapsed`,
and the planner's forced collapse wins and hides the toggle — ADR-0044),
`seatsClash` (`app/components/admin/seatModel.ts` — the ONE seat-clash predicate: same category
never, voz + instrumento only for a member marked «Canta y toca a la vez» (`singsAndPlays`), FOH beside
either allowed; `rankCandidates`' C2 and `PlannerGrid`'s ⚠ both read it, through one pair loop
`clashingPairs` — ADR-0078). On the server, `addedSeatClashes` (`app/utils/seatClashGuard.ts`) is
the same rule as a DIFF: `editRole`, `createRole`, `swapRoles` and `copyInstruments` refuse only a
pair their write ADDS (an old clash never blocks an unrelated edit), after the request's own
refusals (dangling references, the stored role's read) and before any bootstrap, coordination or transaction
(`seatClashGuardCoverage.test.ts`), with `400 invalid_request` + `details.seatClashes[].sentence`;
every surface that renders a writer's refusal prints that sentence, never the member id. The month
confirm (`runV3ConfirmAttempt`, v2's `handleConfirm`) runs the same check on its drafts
(`draftSeatClashSentences`) BEFORE the fairness records, and `refused_guard` carries its `reason`, `useIntegrityQueue` (`app/components/admin/useIntegrityQueue.ts` — the ONLY integrity
fetch; `AdminPanel` calls it once and the panel AND the rail dot read that one state.
Gated on the role actually having a Servicios tab (`enabled`), re-read on ENTERING
Servicios, and a failed, in-flight or disabled domain reads `unknown`, never `clean`),
`PanelSkeleton` (`app/components/admin/PanelSkeleton.tsx` — the `loading` component for
every admin panel behind `next/dynamic`, and a Suspense fallback ONLY: App Router
`next/dynamic` never hands it an `error`/`retry` pair), `PanelBoundary`
(`app/components/admin/PanelBoundary.tsx` — the error boundary those panels render inside,
and the one place a chunk-load failure surfaces on `/admin`; without it a rejected
`import()` throws through `React.lazy` to the route's error page. «Reintentar» reloads the
page, because `React.lazy` caches the rejection), `MembersPanel`
(`app/components/admin/MembersPanel.tsx` — «Personas» on `/super-admin` since 2026-10-29, the
Miembros tab of `/admin` before (ADR-0075: people span every ministry); row actions are ONE `Menu`
per row behind a ⋯ `Button variant="icon"`, never hover-only buttons, and taking access
away asks first through a confirm `CueDialog` that stays open on a refused PATCH
(decision O). Giving access back needs no confirm), `loadSolverHistory`
(`app/utils/solverHistoryRead.ts` — the ONE server-callable fairness-history builder;
P4 is blocked on a v3 re-baseline (ADR-0056); read only if `SOLVER_ENGINE` and
`SOLVER_SENDS_HISTORY` are both flipped back, ADR-0046), `deriveSolverHistory`/
`historyWindow` (`app/utils/solverHistory.ts` — the ONE derivation; neutral),
`fetchDerivedHistory` (`app/components/admin/derivedHistoryClient.ts` — the planner's ONE
read of that history: checked, never throws, `{ ok: false }` on any failure, used by the display
hook, and by every Auto only while `SOLVER_SENDS_HISTORY` is true), `SOLVER_HISTORY_SOURCE`
(`app/components/admin/solverHistorySource.ts` — the deployment-wide switch, `"derived"`; `"local"`
is the rollback until D3), `SOLVER_SENDS_HISTORY` (same file — `false`: Auto sends `history: []`,
ADR-0046; `true` is the rollback), `countsForFairness`/`countsForFairnessDefault`/`COUNTS_FOR_FAIRNESS_GROQ` (`app/utils/countsForFairness.ts` — the ONE «Cuenta para equidad» read rule; neutral; nothing else spells the fragment or the default), `SOLVER_ENGINE` (`app/components/admin/solverEngine.ts` — the engine constant only, `"v3"` since 2026-10-15, `"v2"` the rollback, ADR-0056; the effective engine is `resolveSolverEngine`'s (`app/utils/solverDeployment.ts`), parent A1), `FairnessSwitch`/`FairnessEngineNote` (`app/components/admin/FairnessSwitch.tsx` — the ONE «Cuenta para equidad» control and its v2 note on all four surfaces; the past-month rule and effective values live in `fairnessToggleModel.ts`), `trailingSaturday`/`rolesOfPattern` (`app/components/admin/plannerModel.ts` — the ONE definition of the Saturday after the last Sunday, solver week `weeks + 1`, ADR-0048; and the ONE pattern → solver-roles map, mirroring the solver's `expand_pattern`, guarded by `patternRolesSync.test.ts`), `rolesOfPatternV3` (`plannerModel.ts` — the ONE v3 six-key pattern map; equals `rolesOfPattern` on the five v2 keys and adds `Sat.Choir`; synced by `patternRolesV3Sync.test.ts`), `capValueForMonth` (`app/components/admin/serviceRuleContext.ts` — the ONE per-month count resolution, over `resolvedCapValue`, a typed result never rounded or clamped), `memberFitsRoleKey` (`plannerModel.ts` — the ONE does-this-Tipo-fit-this-v3-role-key predicate, shared by the eligibility resolver and the record writer), `resolveMonthEligibility` (`app/utils/fairnessEligibility.ts` — the ONE v3 eligibility resolver; client-callable; an `ok` body always passes the record validator), `formatFairnessTenths`/`saldoWords` (`app/utils/fairnessFormat.ts` — the ONLY fairness-figure formatter: one decimal from a tenths figure computed from the exact value, never from hundredths), `resolveSolverEngine` (`app/utils/solverDeployment.ts` — the ONE reader of `OWT_SOLVER_ENGINE`; it overrides `SOLVER_ENGINE` (`app/components/admin/solverEngine.ts`, C1's constant) only on the `preview` branch deployment and locally; never imported by a client module), `parseStoredFairnessMonth` (`app/utils/fairnessMonthWriteRequest.ts` — the ONE record-schema check for `fairnessMonth`; the reader and C4's script both call it), `keepVoiceSeats` (`app/utils/fairnessLedger.ts` — the ONE seat rule: duplicate weekend targets dropped, uncounted services out, one kept seat per person per service), `executeFairnessMonthWrites` (`fairnessMonthWriteRequest.ts` — the only mutation path for `fairnessMonth`, clients injected; every reader of the type carries the read token or fails closed), `rulePeopleToNames`/`rulePeopleToIds`/`rulePeopleRosterQuery` (`app/utils/solverConfigWriteRequest.ts`, `serviceReadQueries.ts` — the ONLY translation between stored rule people and names, and the one roster it reads, ADR-0092), `ruleCopy.ts` (`app/components/admin/ruleCopy.ts` — the ONE Spanish wording of a solver rule, 2026-10-22: `restrictionChips`, `conflictSentence`, `presenceSentence`, `capSentence`, `patternLabel`; the rules card, its forms, `EXACT_ROLE_LABEL` and the MCP's `get_solver_rules` read it; the notation it replaced stays on each chip's `title` and behind «Mostrar notación del solver» because notices still name a rule by `capCardLabel`; display only, the writer never reads it).
**Solver v3 planner (C6, behind the engine prop):** `buildV3SolveRequest` (`app/components/admin/v3SolveRequest.ts`
— the ONE v3 request builder, pure: planner state + ledger GET + roles read + CDMX month in; request, notices,
refusals and the run snapshot out; C7's rehearsal uses the same code), `runV3Auto` (`v3AutoRun.ts` — refusals
before any read, the fresh 20 s ledger read, the 58 s solve), `freezeConfirmEntries`/`runV3ConfirmAttempt`
(`v3Confirm.ts`/`v3ConfirmRun.ts` — the ONE v3 confirm: every month's record in one PUT, then drafts month by
month; critical, reviewed as such), `v3Copy.ts` (the ONLY v3 copy, keyed on codes), `prefillCountedSpecials`
(`v3Prefill.ts` — counted specials before the solve; uncounted ones keep `fillColumn`).
**Service cards (ADR-0088, 2026-11-12)** — the member's worship screens (Inicio, the Calendario's
agenda, `/me`) draw a service as a card, with these and nothing hand-rolled beside them:
`service/Face` and `FaceStack` (`app/components/service/Face.tsx` — a worship member as a photo with
an initials fallback, «tú» in the one green ring; NOT the Jóvenes `PersonAvatar`, which is initials
only because its reader carries no photos), `SongCover`/`CoverRow` (a song's album cover or a
neutral tile), `ServiceFacts` (the ONE folded summary: lead faces, covers, «Setlist pendiente»),
`SeatIcon`/`seatIconKind` (a seat's glyph, always beside its word), `DateTile` (the calendar leaf,
shared with Jóvenes), `SERVICE_TONE`/`MINE_CHIP`/`COUNTDOWN_CHIP` (`app/utils/serviceToneStyle.ts` —
a service's day colour lives on the rail and the leaf's band ONLY, ADR-0059's rule widened by that
band; never a wash behind the head), `songCoverUrl`/`SONG_COVER_GROQ` (`app/utils/songCover.ts` — the
cover is `post.albumArt`, a Sanity image always served as a square JPEG (`fm=jpg`); a song without one has no picture and
the YouTube still is never a stand-in, Frank 2026-11-12; a NEW song's cover is looked up by
`createSong` itself after the response (`songCoverLookup.ts`, MultiTracks' search page first, then Deezer, the same song by the same artist or
nothing; a cover a person picked always wins, `setSongCoverIfMissing`), 2026-12-10; `POST_COVER_GROQ` is the same field read from
the song document, for the Biblioteca, the song page and the song sheet; `COVER_SIZE` names the only
three sizes a caller may ask for — tile 160, shelf 400, hero 640 — because every distinct size is a
distinct image the CDN renders and a phone caches), `recentSongs` (`app/utils/libraryIndex.ts` — the
songs the Biblioteca's shelf shows), `LibraryShelf` and `song/SongHeroCover` (part 2, 2026-11-17: the
two drawings larger than a tile; every other cover is `SongCover`, which gained `size="lg"` for the
song sheet), `greetingService`
(`app/utils/homeGreeting.ts` — the service Inicio's greeting is about, so the page does not repeat
in the lede what the card under it says in chips), `yearInReview.ts` (the year summary's counts, pure;
`yearInReviewRead.ts` is its one published read and `yearInReviewApp.ts` folds `readMemberActivity`'s rows
into the team's app facts, so the summary adds no private read and no writer). The lit border pass has two sites (the next
Jóvenes meeting, Inicio's next service) and ONE worship host; a third is an ADR, then
`litCard.test.ts`.

Motion tokens are `--motion-*` /
`--ease-*`; `motion` is
importable only under `app/components/ui/**` — see `docs/MOTION.md` and
ADR-0031.

## Colour tokens
Colour lives in **73 base roles + 32 composed tokens** (`app/brand.css` `:root`,
`tailwind.config.ts`). The seven retired `--brand-*` COLOUR variables and their `brand.*`
Tailwind keys are **gone**; the four non-colour ones (`--brand-radius-*`,
`--brand-duration-*`) survive.
- **Rose is the second brand colour, and it means the musical key** (`--key-fg-rgb`,
  `text-key-fg`; ADR-0071, 2026-10-24). Every other hue already has a job — cyan is
  navigation, state and action; amber Saturday and warnings; violet specials and info — so the
  rose has exactly one: the key, wherever the song is the protagonist (`LibraryRow`, the song
  page's and the sheet's key pills, the «Tono X» of a history card, the shelf's key plate, `.brand-key-dial`). Never a state, an
  alert, a button, a link or «tú», and the key stays ink inside a day card, where the 3 px rail
  already owns the colour. Frank chose it over gold (which blurred into Saturday's amber) and
  over more cyan (which turns the accent into wallpaper).
- **Each Jóvenes group has a colour, and it means only «this group»** (`--group-otro-nivel-rgb`,
  `--group-invencibles-rgb`, `--group-emprendedores-rgb`, `--group-adrenalin-rgb`,
  `--group-guerreras-rgb`; ADR-0086, 2026-11-12). They exist because `/jovenes` lists the meetings
  of five groups and no existing hue was free to say whose a meeting is. Categorical like the
  `chart-*` six, and as narrow: the audience chip, a card's rail, the date leaf's band, the month
  map's dots, and the dots and legend of the Calendario's month grid (`MonthBoard`, 2026-11-17). Never a state («Publicada» green, «Borrador» amber), never «tú», never a button, and
  never access (which meetings a person sees is the reader's, ADR-0081). `jovenesGroupStyle.ts` is
  the only file that spells the classes (whole, since Tailwind reads it as text); a chip always
  carries the group's two-letter monogram, so the colour is never the only signal; a meeting for
  all of Jóvenes uses the accent and an unknown id is neutral. `lightContrast.test.ts` measures
  each hue on the page AND on its own wash in both themes — the wash is where it is read, and it
  is the row that failed first (teal, 4.49:1). The values were picked by the implementer; real
  group colours replace them in `brand.css` and the guard judges them.
- **Never build a colour by string concatenation.** `` `${hex}55` `` worked on a bare hex;
  a token cannot be appended to, and `rgb(var(--accent-rgb) / 0.2)55` is not a valid
  `<color>` — the browser drops the whole declaration with nothing in the console. Use
  `themeColour(rgbVar, alpha?)`, which always returns a complete colour.
- **`var()` is not substituted inside SVG presentation attributes** (`fill=`, `stroke=`).
  Set `color` on an ancestor and let the attribute inherit `currentColor`.
- **Composed tokens bake their own alpha** — an opacity modifier on one double-applies it.
  A lint clause bans it.
- **Collapsing a `dark:` variant changes specificity.** A `dark:` base at (0,2,0) masks a
  bare `hover:`/`focus:` utility; an unprefixed token at (0,1,0) does not. Check what a
  base was masking before removing it.

## Auth
Roles: `super-admin` > `admin` > `content-editor` > `member`. Gate via
`requireActiveManager`; some actions are super-admin-only (checked in the route).
Impersonation is super-admin-only, enforced server-side in `auth.ts`.

**Ministries** (`worship`, `kids`, `jovenes` — `app/ministries.ts`) are a SECOND axis,
not a role tier. Gate with `requireMinistryMember(id)` / `requireMinistryManager(id)`
(`app/utils/authGuards.ts`); worship pages call `requireWorshipPage`
(`app/utils/worshipPageGate.ts`, which makes them dynamic — ADR-0020). Since ADR-0075
(2026-10-27) both guards are thin wrappers over the pure `isMinistryMember` /
`isMinistryManager` (`app/utils/ministryAccess.ts`), which read ONE snapshot produced by
`accessFromDoc` (`app/utils/memberAccess.ts`, the normalization `getMemberAccess` caches).
`ministryAccess.equivalence.test.ts` holds them to the pre-ADR-0075 predicates, copied
verbatim as its oracle, for every existing member shape — never edit the oracle to make it
pass.
- **Two permission shapes, on purpose (ADR-0075).** Worship's level stays `role` and Kids'
  admin stays `managesMinistries` (`requireActiveManager` reads `role` from 35 files). A
  LEVELED ministry (`LEVELED_MINISTRY_IDS`, today Jóvenes) keeps `ministryRoles`
  (`{_key = ministry, ministry, level: member|leader|admin, groups, leaderOf?}` — `leaderOf` on a leader only, ADR-0085), read only through
  `normalizeMinistryRoles`: an item for a ministry the person is not in, an unknown level, or
  two items for one ministry fail closed to plain membership. A Jóvenes admin is a member with
  level `admin`; `managesMinistries` never grants a leveled ministry. `levelIn`/`groupsIn`
  answer `null`/`[]` for a non-member and have no super-admin arm — a group guard adds it.
  Groups (`MINISTRIES.jovenes.groups`) are a security boundary like the ministry, enforced
  by the meetings' one reader (next bullet).
- **Jóvenes meetings: private by id, one reader, read closed** (ADR-0081; plan
  `docs/superpowers/plans/2026-10-30-jovenes-events-access.md`). `ministryEvent` ids are
  `ministryEvent.<uuid>`, so the public dataset never serves them; every read under `app/**` goes
  through `readMinistryEvents` (`app/utils/ministryEventReads.ts`), whose GROQ carries the id
  prefix, the ministry and, for a pastor, `published == true` and the audience overlap with
  their groups as a query PARAMETER. An absent or malformed `audience` is no member's. No
  token ⇒ it throws (an untokened read would answer «no meetings» with no error). `mayRead` is
  the same rule in TypeScript for a server decision on one event, held equal to the GROQ by a
  `groq-js` matrix (`ministryEventReads.test.ts`); `ministryEventCoverage.test.ts` fails on any
  other file that names the type, on a caching importer, and on MCP or the admin assistant
  importing it. Do not «simplify» it into a wider read plus a TypeScript filter. groq-js does not
  escape the `.` in `path()`, so the matrix avoids ids like `ministryEvent-x`; `mayRead`'s own
  test pins them.
- **Jóvenes meetings: one writer** (ADR-0081 W1–W10). `ministryEventCommit.ts` is the only module
  that writes `ministryEvent`, called only by the routes under `app/api/ministries/[ministry]/events`,
  J1's part door and, since J2a, the native planner's door module `appJovenesPlannerDoor.ts` (its create, edit,
  delete and program routes under `app/api/app/v1/jovenes/meetings`) and, since J2b, its class door module
  `appJovenesClassesDoor.ts` (the six routes under `app/api/app/v1/jovenes/classes`: create, edit, «Hecho», «Nuevo
  libro», «Recorrer», «Cambiar con…»; `serviceCommitCallers.test.ts`; never MCP or the admin assistant). The app's door never builds a body of its own: the phone sends the web's FORM with people as
  `app-jovenes` tokens, the door reverses them over every `teamMembers` id ∪ the stored meeting's people (the writer's `peopleFit` still refuses anyone outside Jóvenes or the group), runs the
  web's `saturdayProblem`/`groupEventProblem` and builds the body with `saturdayBody`/`groupEventBody`/
  `programBody` (ADR-0091 J2a addendum); a class with `classProblem`/`classBody`, a book with `bookProblem`/`bookRows`,
  ten rows a request from the `from` the phone sends with tokens minted once (J2b addendum). It reads the caller's access
  FRESH (`fetchMemberAccessFresh`, never the 30 s cache, so a demotion counts on the next write),
  authorizes against the stored revision it then writes under `ifRevisionId`, and answers 404 —
  not 403 — for an event the caller may not read, so a leader probing ids learns nothing. A joint
  meeting is edited and deleted only by its creator and the admins (Frank, 2026-11-04); the
  encargado or apoyo of a whole-ministry meeting writes its program only. The routes that write a
  client-supplied id of another type pin it first (`storedRevisionOfType`, `typePin.ts`; W9) —
  a new route that patches or deletes an id it was handed does the same.
- **The days a Jóvenes pastor marked reach ONE page** (ADR-0090; plan
  `2026-11-17-jovenes-away-in-planner.md` and its review log). `unavailableDates` is one calendar
  per person, shared by every ministry. Planear Jóvenes (`/jovenes/admin`) is the only Jóvenes
  surface that is sent anybody's days, and only through `readJovenesPeople({ awayFor: access,
  today })`: bare, that read is one query with no availability field (so `/jovenes`,
  `/jovenes/calendario` and `/jovenes/reunion/[token]`, whose program editor a plain pastor can
  hold as a meeting's encargado, cannot receive a day); with the option it computes the visible
  ids in TypeScript and reads the days of those ids alone. `awayVisibleTo` (`jovenesAway.ts`) is
  the audience, on the access snapshot the page's gate read: a Jóvenes admin sees every Jóvenes
  member, a leader the members of a group they LEAD (`ledGroupsIn`), nobody else and nobody
  inactive. The date crosses, never the note (not projected); a year ahead; `away` is ABSENT, not
  `[]`, for a person the reader is not told about. It informs and never refuses: no writer reads
  it. The person is told on `/me/disponibilidad` («Quien planea en Jóvenes ve estos días, sin tu
  nota.»). The native planner's read (`appJovenesPlannerRead.ts`, J2a) sends the days to a Jóvenes ADMIN only
  (its screens have no use for them for a leader); the native classes read (`appJovenesClassesRead.ts`, J2b) follows
  `awayVisibleTo` exactly as the page does, so a leader's phone gets the days of the group they lead on that screen
  (ADR-0090 addenda; Frank 2026-12-10, «Sí, igual que en la web»). Guard:
  `jovenesAwayCoverage.test.ts` (who names `awayFor`; no Jóvenes file names the fields but the read). Do not «simplify» the two queries into one that projects `away` for
  everyone, and do not pass `awayFor` from another page: either sends every pastor's days to any
  pastor who edits a program. Not a confidentiality boundary — `teamMembers` is public until
  DEF-A-16. **The audience is Frank's choice** (2026-11-17, «Admins y líderes de su grupo», over
  «solo admins»); narrowing it to admins is `awayVisibleTo` ending at the manager check.
- **A meeting's fixed parts, «Mi parte» and its emails** (ADR-0089; plan
  `2026-11-17-jovenes-meeting-parts.md`). A part (Oración, Dinámica 1, Dinámica 2, Plática) is a
  program line carrying `part`; `ministryParts.ts` is the ONE table (label, people per line,
  whether it takes `music` and `helpers`), read by the writer, the reader, the emails and the
  screens. Plática's people are the `comparte` seats, never stored on its line. Only the Saturday
  meeting (`hasFixedProgram`) always shows the five steps; «Alabanza» is never stored — it is that
  date's PUBLISHED Saturday setlist, titles and keys only (`jovenesWorshipSet.ts`, the one place a
  Jóvenes pastor sees worship data). **Who assigns writes people; who is assigned writes the
  content:** the program PATCH writes a kept part line's stored `note`/`music`/`helpers` back
  whatever the body says (`keepFilledParts`), and refuses a body that names a part line's `_key`
  without its `part` — do not «simplify» that into trusting the body, or a stale tab erases what a
  responsable wrote. W10 (`updateMinistryEventPart`) is the only writer of those three fields once
  the line exists. **The order is a field of its own** (ADR-0104): `programOrder` names the steps,
  Alabanza and the parts with no line included; draw a program only through `orderSteps`, never in
  `program`'s order, and a writer of `program` that is given no order keeps the stored one
  (`storedOrder`), or a save from an older app undoes it. W10 is called by the web's part
  route and, since J1, by the native app's
  `PATCH /api/app/v1/jovenes/meetings/[token]/parts/[part]`, which forwards only `_rev`, `note`, `music`,
  `helpers` and sends the notices in `after()` on success (ADR-0091 addendum 2026-12-10); it rebuilds `program` from the STORED array with one change. **Emails:** the
  writer computes them (`ministryEventNotices.ts`, pure) from the row it read BEFORE the commit and
  returns them in `effects.notices`; the four routes send in `after()`
  (`ministryEventNotify.ts`). Only a whole-ministry, published, not-past meeting announces; only
  the people a write ADDS (everyone on a publish or a new date); never the actor; never a group or
  a typed name. A request for the worship team goes to the super-admins who are people. Widening
  any of these is a notification-audience change (HIGH in §Review policy): the sender is a free
  Gmail account. **Reminders** (ADR-0089's addendum, Frank 2026-11-17): every day the daily cron
  runs `sendMinistryEventReminders` (`ministryEventReminder.ts`) for the meetings dated exactly 14
  and 7 days ahead. It reads them through `readAnnouncedMeetings` — the reader's ONE query with no
  person behind it, hard-wired to `published == true && audience.kind == "ministry"`, so it is
  narrower than any member's read; never give it a group or a draft arm — and writes only to a
  member who answers for a part that still lacks something (`partGaps`, the cards' own rule for
  «pendiente») and to the `encargado` of a Saturday where Oración or a dinámica has nobody, each
  through `assignedAddress` (the «Te toca» narrowing). Exact days and no «sent» marker on purpose
  (ADR-0080's trade): a missed day is a missed reminder. It never throws, and no wave of sends
  ends past `REMINDER_STEP_DEADLINE_MS` of the route, so the cron's alarms always run (the sweep
  is derated by the time spent, or skipped for layer 1 as ADR-0080 already allows).
  `readAnnouncedMeetings` has ONE importer, pinned in `ministryEventCoverage.test.ts`.
- **A group's classes** (plan `2026-11-12-jovenes-group-classes.md`, ADR-0081 addendum 2026-11-12).
  A class is a ONE-group meeting carrying `lesson { series, track, done }`; `ministryLesson.ts`
  (`parseLesson`/`lessonOf`) is the ONE validity rule, used by the writer and the reader, so the two
  never disagree about which meetings are a roster (a disagreement is a permanent 409 on
  «Recorrer»). The writer never leaves a lesson on a shared meeting (it unsets it). «Recorrer»
  (`shift` route) and «Cambiar con…» (`swap` route) are one transaction each under every row's
  revision; «Recorrer» moves only CLASSES (a «No hubo clase» row is date-bound and is hopped) and
  refuses unless the ids the screen sends equal the stored roster — so the planner reads the roster
  with NO upper date bound. Its roster read is the writer's one other query shape: never widen it,
  never return its rows (since 2026-11-25 it also projects `seats`, `title`, `time` and `place`,
  used only to compute the holders' notices). The «No hubo clase» marker is a DRAFT so no member
  view shows a cancelled Sunday as a meeting. **Class emails** (ADR-0089, addendum of 2026-11-25;
  Frank asked for Otro Nivel): create, PATCH, DELETE, «Recorrer» and «Cambiar con…» compute
  `effects.classNotices` (`ministryLessonNotices.ts`, pure, from the PRE-COMMIT rows) and their
  routes send it in `after()` (`sendClassNotices`): only the seat holders whose class a write gave,
  took away or moved, on a published, real (not «No hubo clase»), not-past class; ONE email per
  person per write; never the actor or a typed name; narrowed at send time by `assignedAddress`
  AND the class's group read now. «Nuevo libro» sends `announce: false` (it can only quiet a
  create). The daily cron's Jóvenes step also reminds a class's holders 7 and 2 days ahead,
  reading each person's classes through `readMinistryEvents` WITH THAT PERSON'S OWN ACCESS — never
  give `readAnnouncedMeetings` a group arm or add a no-person group read for it (ADR-0081). Widening
  any of this is a notification-audience change (HIGH).
- **Rollout registry (`app/utils/rollout.ts`).** A feature built but not for everyone yet has
  one entry (`hidden → superAdmin → admins → all`), keyed by a feature name. `rolloutAllows`
  is the SERVER gate each page and route of the feature calls (a page answers 404); the nav's
  `navRolloutAllows` is cosmetic and, since the session carries no ministry level, shows the
  `admins` stage to the super-admin only, except where the way in already sits on an admins-only
  surface (AdminPanel's year-summary link in «Actividad»). `jovenesEvents` is at `all` since 2026-11-12 (Frank opened
  Jóvenes to every pastor); each page's and route's own guard still decides who gets in, and
  `rollout.test.ts` pins the stage so it never moves as a side effect. The year summary (2026-12-14):
  `yearInReviewTeam` is at `admins` since 2026-12-15 (Frank: «solo para los admins por ahora»);
  `yearInReviewMember` stays at `superAdmin` until he opens it (→ `all`), pinned the same way. For
  `worship`, `admins` means an `admin` in Alabanza (worship's level is the legacy `role`; no worship
  admin carries `managesMinistries`), never a content-editor.
- **Readable ≠ writable (`ASSIGNABLE_MINISTRY_IDS`).** Registering a ministry in `MINISTRIES`
  makes a stored id mean something; only `ASSIGNABLE_MINISTRY_IDS` makes it storable — it feeds
  `validateMinistryWrite("ministries")`, the «Personas» pills and scope bar, and the Studio
  options (`ministrySchemaSync.test.ts`). The reason is the release order: code older than
  the `jovenes` entry drops the unknown id and falls back to worship, so a stored
  `["jovenes"]` reads as a WORSHIP member there — catalog, setlist mail, calendar feed. The
  read side (phase 1's PR 2) therefore reaches production before `jovenes` becomes assignable,
  and that release is never undone — by a git revert, a Vercel instant rollback or promoting
  an older deployment — while anyone holds `"jovenes"`: count
  `*[_type=="teamMembers" && "jovenes" in ministries]` first, and if it is not zero take it off
  those members (a production write: dry run, then Frank's consent). `jovenes` became
  assignable in phase 1's PR 3, after PR 2 (#212) was verified in production on 2026-10-28.
- **Who leads a group is `ledGroupsIn`, never a level comparison (ADR-0085; plan
  `docs/superpowers/plans/2026-11-11-jovenes-per-group-leadership.md`).** A Jóvenes item carries
  `leaderOf`, the groups the person LEADS — a subset of `groups`, the groups they belong to, and
  stored on a `leader` only. `ledGroupsIn(access, ministry)` (`app/utils/ministryAccess.ts`) is the
  one answer: `[]` unless their level is `leader`, then the normalized `leaderOf`; no admin arm. The
  event writer's `led()`, the reader's leader arm (drafts only of LED groups, published meetings of
  every group they are in), the `/jovenes/admin` gate and `viewer.led`, and «Planear» on `/jovenes`,
  `/jovenes/calendario` and the meeting page all call it — the gate and «Planear» through
  `plansInMinistry` («a manager, or `ledGroupsIn` non-empty»), the ONE planner predicate the native
  app's `planner` level shares (ADR-0091); a `leader` who leads nothing is a member everywhere. `ledGroupsCoverage.test.ts`
  fails on any other line comparing a level with `"leader"` (an exact-line allow-list for the form's
  refusal and «Lidera» row, the chat's request rule and its wording). Membership (`groupsIn`) still
  decides who fits a seat.
  - **An absent `leaderOf` on a leader reads as NOTHING (L2, PR 2).** PR 1 read it as every kept
    group (L1) while its writers (K1) could not yet be told which groups a leader leads; every stored
    leader had an explicit `leaderOf` before PR 2 (read 2026-11-12: 7 leaders, drafts included), so
    the flip changed nobody's access and the backfill PR 1 carried was never run and is deleted.
  - **What is sent is what is stored.** Every request item carries `leaderOf` (`[]` for a member or
    admin); the writer stores it as validated, nothing kept from the stored item. PR 1's K1
    (`keepLeaderOf`) is gone; ADR-0085 records it for a rollback to PR 1. A `ministryRoles` write
    always reads the person and pins the write to that read.
  - **Never revert PR 1's read side while a narrowed leader exists** — in the words of «Readable ≠
    writable» below: a revert (git, Vercel instant rollback, promoting an older deployment) reads
    every leader whose `leaderOf` is narrower than their `groups` as leading all of them. Count
    those leaders first (`ledGroupsIn` vs `groupsIn` over every Jóvenes leader); never revert while
    any exists. Same count before moving the `jovenesEvents` stage after any rollback of PR 2.
- **Writing a level (`validateMinistryRolesWrite`, both member routes).** `ministryRoles` is
  accepted only with `ministries` in the SAME request, naming every item's ministry — judged
  against the stored value instead, an absent `ministries` (= worship) would let a Jóvenes level
  sit on someone who is no Jóvenes member at all. Strict where the read is forgiving: exactly
  `groups`/`leaderOf`/`level`/`ministry` (a body from an older form, with no `leaderOf`, is 400 —
  refused, never reinterpreted), a leveled ministry, a known level, known and unique groups, one
  item per ministry; `leaderOf` known, unique and inside `groups` («Solo puede liderar un grupo al
  que pertenece.»); a `leader` leads at least one («Un líder necesita liderar al menos un grupo.»),
  a member or admin none («Solo un líder lidera grupos; un admin ya administra todos.»). Stored by
  `ministryRolesForStorage` (`_key` = ministry, `_type: "ministryRole"`, `leaderOf` on a leader
  only). A `ministries` sent WITHOUT `ministryRoles`
  unsets the level of each leveled ministry it leaves out (`droppedMinistryRolePaths`), so a
  stale level cannot revive; set and unset never touch one path in one patch. The «Personas»
  form sends `ministryRoles` whenever it sends `ministries`, without the stored `_key`/`_type`,
  each item with `leaderOf` (its «Lidera» pills under «Grupos», shown with «Líder», offer only the
  ticked groups and pre-tick nothing; the chat's `jovenes` op must name `leaderOf` for a leader);
  `adminMembersQuery` carries the field only on its super-admin (`$all`) arm, and the Jóvenes
  scope tab is the super-admin's only (`ministryScopeIds`).
- **A worship role needs worship (`worshipRoleWithoutWorship`).** `requireActiveManager` reads
  `role` alone, so a Jóvenes admin saved as `admin` would be a worship admin. The members API
  judges the RESULTING role and ministries (body, else stored) and refuses with 400 only a
  request that CHANGES one of them — the form always re-sends `role`, so refusing an unchanged
  one would lock an already-inconsistent person out of every edit. A PATCH that read the
  stored state for this is pinned to its `_rev` (`ifRevisionId`; a mismatch answers 409
  «Alguien más cambió a esta persona; recarga.»). The Studio, the second writer of `role` and
  `ministries`, blocks publishing the same state with a `role` validation. A Studio edit that
  drops `jovenes` from `ministries` leaves its `ministryRoles` item (the read ignores it, but
  re-adding `jovenes` in the Studio revives the old level) — accepted: «Personas» is the
  supported path.
- **Isolation is two-way:** a kids-only member reaches no worship surface, and a
  worship `admin`/`content-editor` gets nothing in kids. Only `super-admin` spans
  both. Role never implies ministry; management never implies membership. That
  holds for the app's own surfaces — **`/studio` is not ministry-scoped** (`proxy.ts`
  opens it to `admin`), and `teamMembers`, `managesMinistries` included, is editable
  by anyone with Sanity project write access.
- **Storage contract:** **absent** `ministries` ⇒ worship (the legacy,
  migration-free rule — `normalizeMinistries` + `WORSHIP_MEMBER_GROQ_FILTER` are
  the only readers). **Explicitly empty** is rejected at every write boundary
  (`validateMinistryWrite`) and never stored — stored `[]` reads back as worship
  and would hand a kids volunteer the whole catalog.
- **"Tipo" (`memberType`) is the ONLY worship eligibility axis.** Every seat
  filters on it (`rankCandidates`) and every solver pool is built from it
  (`MonthGenerator`), so a member with an EMPTY Tipo matches no seat and is in no
  pool — that is how someone stops being schedulable, and it is editable from
  `/admin`. The `retiredFrom` soft-retirement mechanism was removed on
  2026-09-03 (ADR-0029) after an audit found it made a retired-but-seated member
  impossible to un-seat outside Studio; it had one document in production, the
  dev-verify bot, which carried no Tipo at all. **Do not reintroduce a second
  eligibility axis** without re-reading that ADR. `disabled` is separate and
  unchanged: it removes app ACCESS, not schedulability, and is never written by
  `handleEdit`.

## Continuous improvement
Run `/loop /improve` — the `/improve` command (`.claude/commands/improve.md`)
does one verified improvement per run with a priority ladder, verify gate, and
honesty gate (empty runs over churn).

## Known landmines (don't rediscover as "bugs")
- Lyrics (`body`) and chord charts (`chords`) are independent fields — do not
  re-entangle them with `CHORD_MARKER_RE` on save. See ADR-0018. Adding a filled
  chart hides `body` in both readers until every chart is removed (existing
  reader behavior, not a bug).
- ~15 songs have no lyrics source in the catalog PDF (expected).
- Android build pending. Apple Developer Program: Team ID `2NM4872N5S` (Frank,
  2026-11-24), paid; Apple was still activating the membership, so App Store Connect API keys
  (TestFlight uploads from CI) wait on it. The native iPhone app (`native/ios`) takes over the
  bundle id `com.owtBackstage.app`, which the Capacitor wrap reserved but never published (the wrap
  was removed from the repo on 2026-12-13).
- **Email templates are LIGHT, deliberately not `brand.css`.** Five attempts to
  hold a dark palette against Outlook for Mac failed (spec §6 has the table).
  Client dark-mode transforms assume email is light; there is no reliable hook to
  win from the sending side. Don't "restore the brand colours".
- `MEASURED_MS_PER_SEND` in `outboxSweep.test.ts` is **500 ms and deliberately
  not the real number**, and **it is now OPTIMISTIC, not conservative** — check
  which way before reasoning from it. The guard charges **per WAVE**
  (`(waves - 1) * MEASURED_MS_PER_SEND`), and a wave measured **~2 605 ms** on
  Gmail at width 8. The often-quoted 372 ms is `sendMs / emailed` — per MESSAGE,
  not the figure the guard uses. The old 14 413 ms belonged to the retired cPanel
  sender (ADR-0025). Production runs `NOTIFY_FLUSH_EMAIL_LIMIT=40` with
  `SEND_CONCURRENCY=8`, and the inequality now holds on the REAL number —
  `(5-1) × 2 605 = 10 420 < 20 000` — which it never did before. Raising the
  constant to keep the guard green is still the one forbidden move — see
  `docs/NOTIFICATIONS.md`.

## Agent skills

### Agent worklog (retired 2026-10-22)

**Do not append to `.agents/log/worklog.jsonl`, and do not ask agents for a `WORKLOG:`
trailer.** Frank retired the log on 2026-10-22 when the work moved to cloud sessions.
Its last consumer, the weekly `hr-officer` review (`/hr-report`), was retired on
2026-10-07, and from then on nothing read it: the record of what was done lives in the
PRs, their commits and their review threads. Keeping it in the cloud would have cost
every thread a second repository, a merge driver for concurrent appends and a push per
cycle, for a file nobody opens. Its one later use, counting review dispatches for
§Review policy, is a one-off question the PR history can answer again if it comes up.
The cycle-close review keeps its docs-audit checklist (one agent, one context read;
separate `docs-auditor` dispatches remain available for doc-heavy cycles); only the
worklog-completeness checklist went with the log.

The file stays frozen in the PRIVATE `FrankERP/owt-agent-logs` (2,211 entries,
2026-08-06 → 2026-10-15), which keeps holding what must stay private and must not
depend on one laptop: `solverConfig` snapshots and restore scripts (`backups/`) and the
captured production solver runs (`sdd/…/pairs/`). The `.gitignore` entry for the old
symlink stays, so an old checkout can never stage it here. The vendored
adversarial-plan-review skill still mentions worklog entries. The reviewer's `WORKLOG:`
trailer is simply ignored. Its «make the cap observable» step is not inert, so it is
overridden here: when the churn cap is reached, record the cap and the defect class the
rounds keep finding in the plan's committed `<plan>-review-log.md`, then escalate to Frank
as the skill says. The vendored text changes when its canonical copy is next edited. Past HR bulletins stay in
`docs/agents/reports/`. See `docs/agents/worklog.md` for the historical schema.

### Issue tracker

Issues live in GitHub Issues (`FrankERP/owt-kb-v1`), managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default canonical labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Adversarial plan review

**Reserved for critical contracts only** (retiered 2026-08-19). The evidence for the
retier: Child E ran 19 plan-review rounds and the post-merge *code* review still found
three control-flow bugs serving the team — the diff review is the layer that catches
implementation bugs, so standard work spends its budget there instead.

- **Standard work (the default): no adversarial plan review.** The pipeline is
  spec (self-reviewed, then user-reviewed) → implement → gates → fresh code review
  of the diff. Parent roadmaps and read/model/UI/cutover work are standard unless
  they directly own a critical contract.
- **Critical contracts keep the loop.** Use
  `.agents/skills/adversarial-plan-review/SKILL.md` and record the risk tier and
  rationale. When only a slice of a spec owns the critical contract, review that
  slice's plan, not the whole spec.

That directory is a **vendored copy** of the canonical skill at
`~/.agents/skills/adversarial-plan-review/` (shared with Codex). The two must stay
byte-identical; `scripts/__tests__/vendoredSkillDigest.test.ts` fails loudly if this
copy changes without its digest being updated. Change both in the same delivery.

**Every completed review gets a committed review log** beside the plan —
`<plan-basename>-review-log.md`, written after the loop and never shown to a
reviewer. See `docs/superpowers/plans/2026-08-06-grid-drag-and-drop-review-log.md`.

- **Critical risk:** two sequential fresh `APPROVED` verdicts on byte-identical
  text. Critical means changing a production/server writer or mutation trust
  boundary, destructive/full-array serializer, auth/security/ACL/secret boundary,
  schema/data migration, multi-document transaction/concurrency/recovery protocol,
  or irreversible remote release action. A client/UI consumer of an already-approved
  idempotent writer stays standard unless it changes one of those contracts.
- **Incidents are not exempt.** A change to a production writer's concurrency,
  batching, or deletion behaviour is critical whether planned or discovered
  mid-fire. Under time pressure the bar drops to ONE fresh `APPROVED` on a
  one-paragraph hypothesis — no plan document — but never to zero. The 2026-08-07
  outbox incident shipped ten deploys with no round and paid for it twice.
- Run reviewers **one at a time** and never expose prior findings. **Non-blocking
  findings never trigger a fresh round** — fix or decline them and record the
  disposition. **The churn cap is binding:** after two rounds with *verified
  substantive* blockers, stop; round three needs Frank's explicit go-ahead,
  obtained in advance (the cap was passed silently on 2026-08-11/12 — 15- and
  19-round loops whose real remedy was a rewrite, not another round).
- Plan approval never authorizes implementation. Code review after implementation follows
  `CLAUDE.md` §Review policy — one review per merge range, not one per phase or task.

### Domain docs

Single-context: `CONTEXT.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.
