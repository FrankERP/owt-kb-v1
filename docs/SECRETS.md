# Secrets and environment variables

Where each credential comes from, which platforms need it, and how to rotate it.

**Never record a value here.** This file documents shape and source only.

Platforms in play:

- **Vercel** — the deployed Next.js app (`owt-backstage`, team `frank-rochas-projects`). Settings → Environment Variables.
- **GitHub Actions** — repo secrets for workflows. Settings → Secrets and variables → Actions. Two **environments** (`solver-verify`, `solver-deploy`) hold only non-secret variables for keyless Google access (see «GitHub Actions → Google» below).
- **Google Cloud Scheduler** — the `flush-notification-outbox` job in GCP project `eloquent-figure-421401` (`us-central1`) presents `CRON_SECRET` as a request header. Written with `gcloud`, never through the console.
- **`.env.local`** — local development only, gitignored, loaded via `node --env-file=.env.local` for `scripts/*.mjs`.
- **Claude cloud environment** — network secrets on the default cloud environment (claude.ai/code → environment → gear → Network secrets). The egress proxy attaches the value to requests for the listed hosts; the session only ever sees a placeholder. Set by Frank in that dialog, never through a session.

## Retrievability: assume nothing is recoverable

Worth knowing before you need it, not during:

- **GitHub Actions secrets are write-only.** Neither the UI nor the API will ever show a value again. There is no retrieve — only overwrite.
- **Vercel environment variables are readable only sometimes**, and you cannot tell which from the dashboard listing. Variables marked **`Sensitive`** are write-only: `vercel env pull` writes an 11-character redaction marker in place of the value.

**`npx vercel env ls` will not tell you.** It prints `Encrypted` in the value column for *every* variable, sensitive or not — that column means "not shown here", not "recoverable". Verified on this project: `CRON_SECRET` and `SMTP_PASS` both pull the same 11-character marker, while `SMTP_USER`, `SMTP_HOST`, `SMTP_PORT` and `EMAIL_FROM` — three of them created in the same batch as `SMTP_PASS` — pull their real values.

**The only reliable check is to pull and compare lengths against what you expect.** A password that pulls as 11 characters is a marker, not a secret.

`npx vercel env add` creates `Sensitive` variables, and credential-shaped values added through the dashboard may be marked that way too, so assume any password or token is unrecoverable until proven otherwise.

**This bites in a specific and quiet way.** A pull-and-pipe re-sync against a `Sensitive` variable copies the *placeholder* into the destination. Nothing errors. The secret looks set, and every request authenticated against it fails with a 401 that appears to be a mismatch of correct-looking values. Before trusting any pulled value, check its length against what you expect — a 64-character hex token that pulls as 11 characters is a placeholder, not a secret.

**So: treat Vercel and GitHub as write-only, and rotate rather than recover.** There is no source of truth to copy from once a value is set; the value's only home is the moment it was generated. **Cloud Scheduler is the exception, and that cuts the other way:** the job's header is readable by anyone with `cloudscheduler.jobs.get` on `eloquent-figure-421401` (a bare `describe`, or the console), so the production `CRON_SECRET` is as private as that project's IAM. Never copy it out of there; rotate.

### Setting a shared secret without ever handling the value

Write every store in one shell command, so the value lives only in a variable that is discarded at the end and never reaches your scrollback. For `CRON_SECRET` that is three stores — the canonical block is in its entry below. The shape:

```bash
SECRET=$(openssl rand -hex 32) && \
  printf '%s' "$SECRET" | npx vercel env add <NAME> production && \
  printf '%s' "$SECRET" | gh secret set <NAME> && \
  unset SECRET
```

There is no step where you carry the value between platforms, which is the step that otherwise ends with a secret in a clipboard or a chat log.

**`gcloud` is the exception to "never reaches your scrollback": it logs every invocation, flag values included, to `~/.config/gcloud/logs/<date>/*.log`, and it logs the raw stdout of `describe` too.** Any `gcloud` command that carries a secret runs with `CLOUDSDK_CORE_DISABLE_FILE_LOGGING=true`, and any `describe` of a job that holds one uses `--format` to project the fields you want. If you forget, delete that day's log directory.

### If the stores ever drift

**Rotate all of them. Do not try to recover the old value.** For a `Sensitive` Vercel variable there is nothing to recover, and the attempt fails silently in the way described above.

Rerun the one-shot command with a fresh value, removing the existing Vercel key first (`vercel env add` refuses to overwrite):

```bash
npx vercel env rm CRON_SECRET production
```

then the generate-and-write block for that secret, then redeploy. A rotation leaves every store provably in agreement; a recovery only assumes it, and for a `Sensitive` variable it cannot even do that.

`vercel env pull` remains useful for ordinary `Encrypted` variables — for populating a local `.env.local`, for instance. Point it at a scratch path when you only want to inspect, since it rewrites the target file wholesale.

---

## `BLOB_STORE_ID` (Vercel, the nightly backup's private store)

**Needed in: Vercel Production only.** Not a secret: an id. Vercel adds it (with
`BLOB_WEBHOOK_PUBLIC_KEY`, unused here) when the private Blob store is connected to the project, and the
SDK pairs it with the deployment's own short-lived identity (OIDC), so there is **no key to rotate**. If
Vercel also adds a `BLOB_READ_WRITE_TOKEN`, that one IS a secret (it reads every backup, member data
included): remove it, nothing here needs it.

- **Where it comes from:** Vercel → Storage → the store → Projects → Connect (`owt-backstage`, Production).
- **What breaks without it:** the nightly backup answers `no_store` and mails, and `/api/health/backup`
  goes 503. The app itself does not use it.

---

## `CRON_SECRET`

**Needed in: Vercel, GitHub Actions *and* Google Cloud Scheduler.** Three stores, one handshake — Vercel holds the verifier, the other two are presenters. All three values must match byte-for-byte.

| Platform | Role |
|---|---|
| Vercel (Production only) | The routes read `process.env.CRON_SECRET` and compare the presented bearer token against it |
| GitHub Actions | `.github/workflows/flush-notifications.yml` sends it as `Authorization: Bearer …`; so do the manual `smtp-probe.yml`, `member-private-migration.yml`, `mix-audio-migration.yml` and `sanity-backup.yml` |
| Google Cloud Scheduler | Job `flush-notification-outbox` (project `eloquent-figure-421401`, `us-central1`) sends the same header every five minutes — layer 1's primary caller ([ADR-0032](adr/0032-layer-1-runs-on-cloud-scheduler.md)), live since 2026-09-10 |
| `.env.local` | Not needed. Only required to exercise the cron routes locally |

**Purpose.** Authorizes the `/api/cron/*` routes. Without it:

- `app/api/cron/service-reminders/route.ts:29` — the daily Vercel cron (service reminders **and** the notification-outbox liveness alarm) returns 403.
- `app/api/cron/flush-notifications/route.ts:120` — the notification sweep **fails closed**: when `CRON_SECRET` is unset the route 401s every caller, including one presenting nothing. Layer 1 of the notification outbox stops entirely, and members' emails fall back to the daily cron — up to 24 hours late.
- `app/api/cron/member-private-migration/route.ts` — the member private data migration fails closed (401 to every caller). **Holding `CRON_SECRET` is enough to run its `restore` and `purge` on production** (both dry runs unless `apply: true`), so until R2 removes the route every store above is also a way to run them (plan `2026-12-16-member-private-data` §7).

**Where the value came from.** A random bearer token with no external issuer — any high-entropy string works. Generate one with `openssl rand -hex 32`.

**How to rotate.**

1. Write all three stores in one command, per "Setting a shared secret without ever handling the value" above. Run it from a checkout linked to `owt-backstage` (`.vercel/project.json`) and with `gcloud` on the solver project:
   ```bash
   SECRET=$(openssl rand -hex 32) && \
     printf '%s' "$SECRET" | npx vercel env add CRON_SECRET production && \
     printf '%s' "$SECRET" | gh secret set CRON_SECRET && \
     CLOUDSDK_CORE_DISABLE_FILE_LOGGING=true \
     gcloud scheduler jobs update http flush-notification-outbox \
       --project=eloquent-figure-421401 --location=us-central1 \
       --update-headers="Authorization=Bearer $SECRET" \
       --format="value(name,state)" && \
     unset SECRET
   ```
   The `--format` on the update is load-bearing too: without it `gcloud` prints the whole job to stdout, header included, which is how the value reached a terminal (and from there a chat) on 2026-09-10 and forced an immediate second rotation.
   `vercel env add` refuses an existing key, so on a true rotation remove it first with `npx vercel env rm CRON_SECRET production`. The Scheduler header is the one place the value passes through a process argument, and **`gcloud` writes its arguments to `~/.config/gcloud/logs/<date>/` unless file logging is off** — the `CLOUDSDK_CORE_DISABLE_FILE_LOGGING=true` prefix is not optional. Do not add `set -x` around this block. If it ran without the prefix, delete that day's log directory.
2. **Redeploy.** This is the step that is easy to skip and makes the whole thing look broken if you do — Vercel binds env vars at deploy time, so the running production deployment keeps the old value until it is rebuilt:
   ```bash
   npx vercel deploy --prod
   ```
   Or dashboard → Deployments → ⋯ → Redeploy.
3. Verify end to end, on both presenters:
   ```bash
   gh workflow run "Flush notification outbox"
   ```
   A green run means the new value matches on GitHub's side. A 401 means it does not. Then make sure the Scheduler job is ENABLED (it is created paused, and pausing is the incident off switch — a rotation runbook ends with it running), force one tick, wait out the attempt deadline, and read the last status **with a projection, never a bare `describe`** (which would log the bearer):
   ```bash
   gcloud scheduler jobs resume flush-notification-outbox --project=eloquent-figure-421401 --location=us-central1 --format="value(state)" ; \
     gcloud scheduler jobs run flush-notification-outbox --project=eloquent-figure-421401 --location=us-central1 --format="value(state)" && \
     sleep 90 && \
     gcloud scheduler jobs describe flush-notification-outbox --project=eloquent-figure-421401 --location=us-central1 --format="value(state,status.code,lastAttemptTime)"
   ```
   (Spelled out rather than through a `$J` variable on purpose: zsh does not word-split an unquoted variable, so `gcloud … $J` there sees one argument and fails with "Please use the location flag".)
   `status.code` is the `google.rpc.Code` of the last completed attempt: **empty is success (observed 2026-09-10 on the first live tick), `-1` is never attempted (observed the same day on the job before its first tick), `16` (UNAUTHENTICATED) is a 401** — the bearer no longer matches Vercel. The 401→16 mapping is from Cloud Scheduler's documented HTTP mapping, not yet observed on this job; record the first observed value here. `status` describes the last *completed* attempt and a sweep can run for 60 s, hence the 90 s wait — if `lastAttemptTime` has not advanced, wait and describe again.

**Blast radius of rotation.** From the moment Vercel is updated until the redeploy completes, the deployed app still verifies against the *old* value while GitHub and Scheduler already present the new one — so every flush run goes red (GitHub) or 401s quietly (Scheduler) and no debounced notification email is sent, and Vercel's own daily cron is 403ing in the same window. Nothing is lost: outbox notices accumulate and flush once the values agree. Keep the window to a single deploy by doing step 2 immediately. **A rotation that forgets Scheduler has no alarm:** the job keeps ticking, every tick 401s, and layer 1 silently falls back to GitHub's starved cadence. Step 3's `describe` is the only check.

---

## `APP_BASE_URL`

**Needed in: GitHub Actions only.** Not in Vercel, not in `.env.local`. Setting it in Vercel would have no effect — no application code reads it; the only references in the repo are in the workflow YAML.

**Purpose.** Tells the flush workflow (and the manual `smtp-probe.yml` and `member-private-migration.yml`) which deployment to curl. Each appends its `/api/cron/...` path directly, so the value carries **no trailing slash**.

**Where the value came from.** The project's canonical production domain, from the Vercel project's Domains list: `https://owt-backstage.vercel.app`.

Note this is a public URL, not a credential. It lives in the Actions secret store because that is where workflow configuration goes, not because the value is sensitive.

**How to rotate / change.** Only changes if the production domain changes (e.g. a custom domain is added and becomes canonical):

```bash
gh secret set APP_BASE_URL
```

Then confirm with a manual run as above.

**Blast radius.** A wrong value makes every flush run red — 404 for a wrong path, DNS failure for a wrong host. Notification emails stall until corrected but nothing is lost.

**Related, and easy to confuse with it:** the app's own idea of its base URL is *not* this variable. `appBaseUrl()` (`app/utils/assignmentEmail.ts:70`) resolves `NEXTAUTH_URL` first, falling back to `VERCEL_PROJECT_PRODUCTION_URL`. That is what builds links inside outgoing emails.

---

---

## `SMTP_PASS` (and the rest of the SMTP set)

**Needed in: Vercel.** Also needed locally by anything that actually sends mail — currently only `scripts/measure-send-budget.mjs`.

**THE SENDER MOVED TO GMAIL** ([ADR-0025](adr/0025-mail-sends-through-a-gmail-account.md) carries the measurement that justified it and the alternatives rejected on the way)**.** It was `contacto@example.org` over `mail.oasis.mx` (cPanel/MailBaby) until DNS verification for `oasis.mx` in Resend could not be completed. Sending now goes through **Gmail SMTP as `owt.mailer@example.org`**, and `SMTP_PASS` is a Google **App Password**, not a mailbox password. Anything below that still says cPanel is describing the old sender.

**Not needed in GitHub Actions.** The flush workflow only curls the route; it never sends mail itself and reads none of these.

The set is `SMTP_HOST` (`smtp.gmail.com`), `SMTP_PORT` (465), `SMTP_USER` (`owt.mailer@example.org`), `SMTP_SECURE` (optional — defaults to `port === 465`, so it is normally unset), `SMTP_PASS` and `EMAIL_FROM`. All of them except `SMTP_PASS` pull cleanly from Vercel. **`SMTP_PASS` does not** — it is `Sensitive` and pulls as the 11-character marker described above, so `vercel env pull` alone will never give you a working local mail setup. Attempting it fails with `535 Incorrect authentication data`, which reads like wrong credentials rather than absent ones.

**Where the value came from.** Google Account → Security → 2-Step Verification → **App passwords**, for the `owt.mailer@example.org` account. An app password is shown ONCE at creation and is not recoverable afterwards from Google or from Vercel — a lost one is replaced, never retrieved. It also requires 2-Step Verification to be on for that account; turning 2SV off revokes every app password on it.

**How to rotate.** Create a NEW app password in that Google account first, update `SMTP_PASS` in Vercel for Production *and* Preview, redeploy, confirm a send works, and only then revoke the old one. Creating before revoking is what keeps the blast radius near zero — in the other order every outbound email is down in between: assignment notifications, the debounced notification sweep, proposal emails, and the outbox liveness alarm.

**Gmail's own limits apply now and did not before.** A free Gmail account is bounded at roughly 500 recipients/day and a Workspace account at 2000; the outbox's batches are far under that today, but a large fan-out is a limit that `mail.oasis.mx` did not impose. Gmail may also refuse a `From` that is not the authenticated account or a verified "Send mail as" alias — which is why `EMAIL_FROM` cannot be an arbitrary `noreply@` address on this sender. **Only the ADDRESS is constrained, not the label:** `EMAIL_FROM` currently carries a display name, `Backstage <owt.mailer@example.org>` (Production + Preview; it read `OWT Backstage <…>` until 2026-11-10, when the app was renamed for every ministry — the `verify/service-readiness` branch keeps its own placeholder), which Gmail accepts because the address is still the authenticated account. A `noreply@` needs a domain this project can publish DNS for — and `oasis.mx` is not one: its zone is served by `ns1/ns2.softlayer.com`, not by the cPanel whose Zone Editor is reachable, which is why the Resend verification for it fails with "all required records are missing" no matter what is entered there.

---

## `EMAIL_REDIRECT_TO`

**Not a secret** — an email address, and a deliberate safety valve. Documented here because it is the single most consequential non-secret in the mail path.

**Needed in: Preview, deliberately and permanently. Absent in Production.** The two environments want opposite things and conflating them is the whole hazard:

- **Production must have it absent**, or the team never receives their own mail.
- **Preview has it SET on purpose** (present since ~2026-07-24, dated from the age `vercel env ls preview` reports — no commit records the change). That is what stops a rehearsal on `dev-owt-backstage` from mailing the whole team. **Do not remove it** to "clean up"; removing it is a decision to let dev mail the team, not a tidy-up.

On Production, setting it is a temporary, reversible act. On Preview it is the resting state.

**Purpose.** When set, *every* outgoing email is redirected to that one address instead of its real recipient, with the intended recipient prefixed into the subject as `[→ real@address] …` (`outboxSweep.ts` stage 7). Nothing else changes: classification, grouping, the send loop, and stage 8's unconditional consume all behave exactly as in a real run. That is what makes it the only honest way to rehearse a fan-out — a completely real batch that reaches nobody.

**Where the value came from — Production.** Whoever is running the rehearsal. On 2026-08-07 it was set to the maintainer's own address to measure `msPerSend` for a 17-recipient batch without mailing the team. Set again on 2026-08-27 for the concurrency-8 verification sweep (14 recipients) and removed after, its absence confirmed by pulling the environment.

**Where the value came from — Preview.** Set once, around 2026-07-24 (dated from the age `vercel env ls preview` reports; no commit records it). Read the current target with `npx vercel env pull` against the preview environment — it is a plain address, not a secret, but it is not written down here on purpose so there is one source of truth.

**How to rotate the Preview value.** `npx vercel env rm EMAIL_REDIRECT_TO preview --yes`, then `printf 'new@address' | npx vercel env add EMAIL_REDIRECT_TO preview`, then **redeploy `preview`** and verify the dev alias moved. Blast radius while rotating: between the `rm` and the redeploy that follows the `add`, a running preview function still holds the OLD value, so mail keeps going to the previous address — it does not leak to the team. But if a deploy happens in the window after `rm` and before `add`, preview mails the real team until the next deploy. Do the two commands back to back, then redeploy once.

**How to set and unset.**

```bash
printf 'you@example.com' | npx vercel env add EMAIL_REDIRECT_TO production
npx vercel env rm EMAIL_REDIRECT_TO production --yes
```

**A redeploy is required either way** — a running function keeps the value it booted with, so adding it without redeploying rehearses nothing and removing it without redeploying keeps mail redirected. Verify the alias moved before trusting either state.

**The commands above target `production`. Do not run the `rm` against `preview`** — that is where the variable belongs. Preview deploys against the **real Sanity dataset**, so its writes are real; the redirect is the only thing keeping its *mail* off the team. Substitute `preview` only when you intend to change that deliberately.

**Corrected 2026-08-29.** This section previously told the reader to "confirm it is absent" on `preview` as well, on the belief that preview emails the real team. It does not, and following that instruction would have caused exactly the fan-out this variable prevents. `CLAUDE.md` and `AGENTS.md` carried the same wrong claim and were corrected in the same delivery.

**Blast radius — on Production.** While it is set there, *nobody on the team receives any notification* — and because the outbox consumes unconditionally with no retry, notices flushed during that window are **spent**, not queued. Leaving it set by accident is silent, total notification loss that still reports green. Unset it the moment the rehearsal ends, and confirm with `vercel env ls production`.

**Blast radius — on Preview.** The reverse, and it is the likelier mistake now: removing it there means the next publish, role edit or setlist change made while testing on `dev-owt-backstage` mails the real team, with no other change and no warning.

---

## `NOTIFY_FLUSH_EMAIL_LIMIT` (when overridden in Vercel)

**Not a secret** — a tuning knob with a code default of 40. Listed here only because it is currently **set in Production**, and a knob set in a dashboard with no record is exactly what this file exists to prevent.

**Needed in: Vercel Production only.** Not in GitHub Actions — the flush workflow only curls the route and never reads this. Not in `.env.local`, and not on Preview unless you are deliberately rehearsing there.

**It is a tuning number, not a credential, and it is now stored as `Config` rather than `Secret`.** It was Sensitive until 2026-08-27, which meant `vercel env ls` showed `Hidden` and `vercel env pull` returned `[SENSITIVE]` — so the operative value could not be verified by anyone, only asserted in this file. A knob whose whole purpose is to be checked against a measurement should be readable. Re-add it with `--no-sensitive` if it is ever recreated.

**Why it is set.** It caps the DISTINCT RECIPIENTS one sweep may claim. That cap is what makes stage 8's unconditional delete safe: a sweep is supposed to fully discharge everything it claims, so anything it claims and cannot send is **destroyed**, not retried. When `ms_per_send` is unknown or bad, a low value turns that risk into a bounded experiment — selection claims only what it can serve and leaves the rest **pending and unclaimed** (`report.deferred`), which the next sweep picks up.

**Set to `40` since 2026-08-27**, after the concurrency-8 code was released and a production sweep verified it on the real path. The 2 was sized for the ~14 s per send of the retired `mail.oasis.mx`; the reasoning below explains why the cap was ever below the per-service seat count.

**THE TWO ARE COUPLED, and the order mattered.** 40 is only safe at
`SEND_CONCURRENCY = 8`: against serial code a sweep would claim 40, serve about
11, and **destroy the rest** — the "high loses mail" failure this section
describes. So the code shipped first, a production sweep verified it, and the cap
followed. **If `SEND_CONCURRENCY` is ever lowered, lower this first** — in that
order, or the window between them loses mail. It is the lesser of two bad options, and both are worth understanding before anyone changes it.

The cap governs what a sweep **claims**, and claiming is what commits a notice to being deleted whether or not it was sent. Above the serviceable count, the excess is destroyed. Below the month's distinct-recipient count, the fan-out fragments, because stage 6 can only group what stage 3 claimed — and a month of roles is published at once, so the requirement is ONE grouped email per member covering their whole month. So: high loses mail, low fragments it. **`2` chose fragmentation**, because losing it is worse — and it was the right call for a sender that took ~14 s per message. At Gmail's measured throughput the trade is gone: 40 is inside what the send path services, so the cap no longer has to pick a failure.

**This does not protect `setlist` notices.** One setlist notice carries ALL of a service's participants in a single document, so it cannot be split by any cap: it is taken alone, over budget, and everyone past the serviceable count is destroyed. **`ms_per_send` coming down is exactly what has happened:** on 2026-08-27 a 14-recipient setlist notice went out with `unserved: 0` on Gmail, where the old sender would have destroyed 12. The gap is not closed in the code — the sweep still consumes what it never attempted — but at the current latency it is no longer being hit.

**It WAS the binding constraint, by a factor of 36, and was the last knob still sized for the retired server.** `docs/NOTIFICATIONS.md` §"Send throughput on Gmail" carries the derivation, which depends on BOTH the per-send latency AND the concurrency — earlier versions of this line gave a single-number threshold ("raise it to 40 once a send costs under ~2 s") and an inferred ceiling of ~136 recipients, and both were wrong for that reason. The measured ceiling is **72**.

**The code default of 40 is MEASURED to hold** — probed 2026-08-27 against the live Gmail transport: 40 recipients is 5 waves at a per-wave p95 of 2 429 ms, so 9 716 ms of the spendable 20 000, leaving 10 284 ms of margin. The clock allows 72; the cap allows 40.

It was raised 2 → 40 on 2026-08-27, after a production sweep verified concurrency 8 on the real path. To re-probe, `scripts/measure-send-budget.mjs --to=you@example.com --concurrency=8 --apply` needs the app password, which `vercel env pull` will not give you (verified 2026-08-27: `SMTP_PASS` pulls as an 11-character `[SENSITIVE]` placeholder).

**How to set and unset:**

```bash
# `--no-sensitive` deliberately: this is a tuning number, not a credential, and it
# was stored as a Secret until 2026-08-27 — which meant the operative value could
# not be read back and checked against the measurement it is derived from.
npx vercel env add NOTIFY_FLUSH_EMAIL_LIMIT production --no-sensitive --value=40
npx vercel env rm NOTIFY_FLUSH_EMAIL_LIMIT production --yes
```

**A redeploy is required** for either direction to reach a running function.

**Blast radius.** Set BELOW a service's fan-out, that service is split across sweeps — some members hear now and the rest on a later flush. Slower, but nothing is deleted unsent, which is why it sat at 2 for three weeks. Set ABOVE what the send path can service in `NOTIFY_SEND_BUDGET_MS`, the excess is claimed and destroyed silently. At 40 with `SEND_CONCURRENCY = 8` the measured ceiling is 72, so there is margin on both sides — but that margin is a property of the CURRENT sender and width, not of the number 40.

## Sanity CLI session token (`~/.config/sanity/config.json`)

**Not an environment variable, and not a project token.** This is the credential
`npx sanity login` writes to your machine. It authenticates as *you*, so its
reach is every project and organization your Sanity account can see — wider than
any of the project API tokens below, which are scoped to `ebb8vcnk` alone.

- **Where it lives:** `~/.config/sanity/config.json` on each machine you have run
  `sanity login` from. Nowhere else. **It is not set on Vercel, not in GitHub
  Actions, not in `.env.local`, and no application code reads it** — only the
  `sanity` CLI does, for `schema deploy`, `schema list`, `deploy`, `dataset`, etc.
- **Where it came from:** `npx sanity login`, browser SSO.
- **How to rotate:** `npx sanity logout` (invalidates the session server-side),
  then `npx sanity login`. Repeat per machine. There is no dashboard entry for
  it — revoking project API tokens does *not* touch it.
- **Blast radius of rotation: none for the running app.** Production, preview,
  the cron workflows and every script keep working, because none of them use it.
  What breaks is only the `sanity` CLI on the machine you logged out of, until
  you log back in.
- **Never run `sanity debug --secrets`.** Plain `sanity debug` prints the same
  diagnostics without the token. The `--secrets` flag prints the value to stdout,
  which on 2026-08-25 put it into an agent session transcript and forced a
  rotation. That is the whole reason this section exists.

## Sanity project API tokens

Three separate tokens, created at **sanity.io/manage → project `ebb8vcnk` → API →
Tokens**. All are `Sensitive` in Vercel, so they read back as a placeholder and
cannot be recovered — see [Retrievability](#retrievability-assume-nothing-is-recoverable).

### `SANITY_WRITE_TOKEN`

- **Purpose:** every server-side mutation — proposal writes, role and setlist
  writes, the notification outbox sweep, and the `--apply` half of one-off
  scripts in `scripts/`. Without it, all writes fail and the app is read-only.
  It is also the native apps' grant store's reader (ADR-0091): the app grant documents have dotted
  ids, so without it every `/api/app/v1/*` route and the app sign-in answer 503 (fail closed, never
  a sign-out). «Actividad» reads the grants for «último uso de la app» (N-A1), so without it the web tab
  (`GET /api/admin/login-events`) answers 500 `activity_unavailable` and the iPhone's 503 — a local run
  without it too. MA1: it is also the only writer's and the notice's client for the private
  `memberActivity` records, so without it activity recording and the notice dismissal stop (the ping and
  the availability saves still answer as before, the notice GET answers `{show: false}` and its POST 503).
- **Required on Vercel since ADR-0095:** `writeClient` (`sanity/lib/tokenGuard.ts`) throws
  `MissingSanityTokenError` at call time when this token is empty and `VERCEL_ENV` is `production` or
  `preview`, so a missing write token is a named error, never a write that quietly lands nowhere.
- **Role needed:** Editor.
- **Platforms:** Vercel **twice** — once for `Preview, Production`, and once
  branch-scoped to `Preview (verify/service-readiness)`. Also local `.env.local`.
  **Not** in GitHub Actions (the cron workflows authenticate with `CRON_SECRET`
  against the app, and never touch Sanity directly).
- **Observed by the delivery firewall:** `app/utils/deliveryFirewall.ts:148` lists
  it in `OBSERVED_ENVS` — it must stay SET on the verification deployment. Read
  the comment at `:126-148` before changing anything about it.

### `SANITY_API_READ_TOKEN`

- **Purpose:** authenticated reads that must bypass the CDN — NextAuth member
  lookups (`sanity/lib/serverClient.ts:10`), `operationalClient`, and the
  dry-run half of `scripts/` migrations. **Needed to read `fairnessMonth`** (solver v3
  C2): its ids are dotted, so private — without the token they are invisible, so the
  fairness ledger GET fails closed (`500 fairness_unavailable`) and, after C6, Auto refuses
  to solve; the record writer refuses to read without it too. **Needed to read `loginEvent`**:
  new ids are dotted, so private — without the token Actividad (`GET /api/admin/login-events`)
  fails closed (`500 activity_unavailable`), and so does the iPhone's (`GET /api/app/v1/admin/activity`,
  503). **Needed to read `memberActivity`** (MA1, dotted ids): without it «Actividad» fails closed as
  above, and the «Visto por servicio» doors check it before any read and refuse (web
  `GET /api/admin/service-views` 500 `activity_unavailable`, app
  `GET /api/app/v1/admin/service-views/[roleId]` 503), never «nobody has seen it». The MCP month tools (P4, in production since 2026-10-20) read the
  ledger and the records through the same reader, so without it `solve_month` refuses before
  solving and `apply_schedule`'s PUT fails closed; their `mcpProposal` records are dotted too.
- **Required on Vercel since ADR-0095 (member data in hidden documents).** Every member's
  profile lives at a dotted id (`memberPrivate.<id>`), which an untokened read answers as «no
  record», not as an error. So `serverClient`, `operationalClient` and `rawIntegrityClient`
  (`sanity/lib/tokenGuard.ts`) throw `MissingSanityTokenError` at the moment a query runs when this
  token is empty and `VERCEL_ENV` is `production` or `preview`. **Blast radius: without it nobody can
  sign in and every page or endpoint that shows a person fails with that named error.** That is on
  purpose (I5b): a page that loads with every member blank does more harm than one that does not
  load. Locally and in CI (no `VERCEL_ENV`) the clients behave as before.
- **Role needed:** Viewer.
- **Platforms:** same two Vercel scopes as above, plus local `.env.local`. **Not**
  in GitHub Actions. The fairness ledger reads it on the `Preview, Production` pair and in
  `.env.local`.

### `SR_VERIFY_SANITY_TOKEN`

- **Purpose:** the service-readiness e2e harness only
  (`scripts/lib/sr-verification.mjs:40`, `e2e/service-readiness/lib/harnessGuards.ts:332`).
  The harness refuses to run without it and will not fall back to the other two.
- **Platforms:** **local `.env.local` only.** Deliberately **not** in Vercel and
  **not** in GitHub Actions — do not add it "to be safe"; the harness is run by
  hand against a seeded slice, and giving a deployment a token that can write the
  verification fixtures is exactly what its guards exist to prevent.

### Rotating a project API token

1. Create the **new** token first (same role) at sanity.io/manage → `ebb8vcnk` →
   API → Tokens. Do not revoke the old one yet.
2. Update every platform that holds it. For `SANITY_WRITE_TOKEN` and
   `SANITY_API_READ_TOKEN` that is **four Vercel entries** — the `Preview,
   Production` pair and the `Preview (verify/service-readiness)` pair — plus your
   local `.env.local`. Missing the branch-scoped pair is the easy mistake: the
   app keeps working and only the verification deployment breaks, later, in a
   way that looks unrelated.
3. **Redeploy.** Vercel bakes env vars at build time, so an updated variable does
   nothing until the next deployment. Push `preview`, verify the alias, then
   `main` through the PR gate.
4. Only after the new value is live everywhere, revoke the old token.

**Blast radius if you revoke first:** between the revoke and the last redeploy,
every authenticated read and every write fails — members cannot sign in
(NextAuth reads through `SANITY_API_READ_TOKEN`), proposals cannot be saved or
approved, and the outbox sweep cannot flush. With `SANITY_API_READ_TOKEN` gone the
«Equidad» preview's ledger GET also fails closed (it can no longer see the private
`fairnessMonth` records) and, after C6, Auto refuses to solve. Create-then-swap-then-revoke,
in that order, and the window is zero.

## `RESEND_API_KEY`

**Needed in: Vercel** — and only as the FALLBACK transport. `sendEmail` prefers SMTP whenever `SMTP_HOST` is set (`app/utils/email.ts`), so with the Gmail set configured this key is not on the live path. It becomes the live path the moment SMTP is unset or `SMTP_HOST` is removed.

**Purpose.** Sends through Resend's API instead of an SMTP mailbox. Unlike SMTP it requires a VERIFIED SENDING DOMAIN, which is the whole reason it is not primary: verification for `oasis.mx` was never completed — that zone is served by `ns1/ns2.softlayer.com`, not by the reachable cPanel, so records added there are never published. Until a domain is verified, Resend delivers only to the account owner's own address.

**Where the value came from.** The Resend dashboard → API Keys. Shown once at creation.

**How to rotate.** Create a new key in Resend, update `RESEND_API_KEY` in Vercel (Production and Preview), redeploy, then revoke the old one. **Blast radius is currently nil** because SMTP is preferred and this path is dormant — but that is a property of `SMTP_HOST` being set, not of the key. If SMTP is ever removed, this becomes the only transport and the same create-then-revoke order applies.

## Google OAuth — `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`

**Needed in: Vercel.** `GOOGLE_CLIENT_SECRET` and `GOOGLE_CLIENT_ID` back the web `GoogleProvider`. Not needed in GitHub Actions.

**Purpose.** Sign-in. Without them nobody can authenticate, on any surface.

**Retired (2026-12-13): `GOOGLE_IOS_CLIENT_ID`, `GOOGLE_ANDROID_CLIENT_ID`, `NEXT_PUBLIC_GOOGLE_IOS_CLIENT_ID`, `NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID`.** They served the Capacitor wrap's `google-native` sign-in, removed with the wrap; no code reads them. They can be deleted from Vercel at any time; nothing breaks either way. The native apps sign in through their own OAuth door (ADR-0091) and need none of them.

**Where the values came from.** Google Cloud console → APIs & Services → Credentials, in the project that owns the OAuth consent screen. The client IDs are **not secret** and appear in client bundles by design; only `GOOGLE_CLIENT_SECRET` is.

**How to rotate the secret.** Add a second secret to the same OAuth client in the Google console, update `GOOGLE_CLIENT_SECRET` in Vercel, redeploy, confirm a web sign-in works, then delete the old secret. **Blast radius:** between updating Vercel and the redeploy completing, web Google sign-in fails; existing sessions survive because they are JWT-backed. Rotating the client **ID** is a different and larger job — a new OAuth client, its redirect URIs and consent screen.

## `DEV_VERIFY_EMAIL`, `DEV_VERIFY_PASSWORD`, `DEV_VERIFY_PASSWORD_HASH`

- **Needed on:** local `.env.local` only. **Not needed on:** Vercel (any environment), CI, the mobile build.
- **Purpose:** `scripts/dev-verify.ts` signs in to dev as the «Verificador (bot)» member
  (`member-dev-verify`, role `admin`, empty «Tipo» so it is in no pool, kids manager only). Without `EMAIL`/`PASSWORD`
  the runner refuses (exit 2). `PASSWORD_HASH` is read only by `scripts/dev-verify-seed.mjs`.
- **Where it came from:** the password is chosen by Frank; the hash is generated locally with
  `bcryptjs` (see `docs/DEV_VERIFY.md`). The email is any address Frank controls; it is never mailed.
  Choose a long random `DEV_VERIFY_PASSWORD`: redaction replaces the literal value wherever it
  appears in the report, so a short or common password would mangle unrelated text.
- **Rotate:** `node scripts/dev-verify-rotate.mjs --apply --show` does the whole sequence in
  one command, with nothing to type — mints a new password, hashes it, patches the member,
  rewrites the three keys in `.env.local`, drops the stale storage state, and signs in to dev
  to prove it worked. Dry by default; `--apply` writes. The address defaults to an RFC 2606
  `.invalid` one, which no Google account can ever claim. The manual equivalent:
  generate a new hash → run the seed with `--apply` → update `DEV_VERIFY_PASSWORD` in
  `.env.local` → delete `playwright/.dev-verify-storageState.json`.
- **Lives in the PRIMARY checkout's `.env.local` only.** A worktree reaches it through a
  symlink; a real file written inside a worktree is gitignored, untracked, and destroyed by
  `git worktree remove`. That is how these three values were lost on 2026-09-01 — see
  `docs/DEV_VERIFY.md`. Rotation is the only recovery: the hash in Sanity is bcrypt.
- **Blast radius of rotation:** the runner fails to sign in between the seed and the env update.
  Nothing else uses the member. **Kill switch:** `disabled: true` on the member in Studio.
- **Exposure:** this is an `admin` credential on the production dataset. A leaked `.env.local`
  lets a human sign in to production as an admin; the runner's host check does not bind a human.
  Use an address with **no Google account**: Google SSO signs in by email lookup too, so a Google
  identity on `DEV_VERIFY_EMAIL` would be a second door to the same admin.
- **Writes the sign-in causes:** one `loginEvent` document per credentials sign-in (bounded by
  the cached session; accepted by Frank 2026-09-01). The `lastSeen` heartbeat is suppressed.

## `SR_VERIFY_BYPASS_SECRET`

- **Needed on:** local `.env.local` (A3 harness, `scripts/dev-verify.ts` **and
  `scripts/mcp-dev-smoke.mjs`** — the MCP OAuth+`ping` smoke client, `--reads` optionally
  exercising the P1 read tools too, [docs/MCP.md](MCP.md)). **Not needed on:** Vercel — Vercel
  holds its own copy as the project's Protection Bypass for Automation.
- **Purpose:** passes Vercel SSO protection on preview deployments, sent only as the
  `x-vercel-protection-bypass` header. Without it all three tools refuse — the dev smoke client
  refuses before any network call (the bypass-secret check at the top of its `main()`, right
  after `resolveBase` has accepted the dev base), same as the other two.
- **Where it came from:** Vercel → project `owt-backstage` → Settings → Deployment Protection →
  Protection Bypass for Automation. The A3 harness's use of it is described in
  `docs/VERIFICATION_HARNESS.md` §2 "Secret hygiene" and §3 "Environment"; this entry is the
  rotation record for all three tools.
- **Rotate:** regenerate in that Vercel screen (the old value stops working immediately) → update
  `.env.local`.
- **Blast radius of rotation:** every local A3, dev-verify and MCP dev-smoke run fails until
  `.env.local` is updated. Deployments themselves are unaffected — the MCP connector itself does
  not use this header at all (it authenticates with its own bearer token, never Vercel's SSO
  bypass), only the dev-smoke client's *requests to the dev deployment* do.

## `MCP_OAUTH_SECRET`

**Needed in: Vercel preview AND production — each generated SEPARATELY (`openssl rand -hex 32`,
run and entered by Frank in each environment) — and local `.env.local`. Not needed in: GitHub
Actions, the iOS build, GCF.** Full operator context (what the connector is, how to add/revoke it)
lives in [docs/MCP.md](MCP.md); this entry is the rotation record.

**Set since 2026-09-24** as part of the P0 release: Preview (~07:30) and Production (~10:56, both
per `vercel env ls`'s `created` timestamp at the coordinator's check), each generated separately
by Frank. `vercel env ls` shows separate Preview and Production entries (checked by name only,
per the retrievability rule above — neither value was read back).

**Purpose.** The HS256 signing key (`jose`) for every client id, authorization code, access token
and refresh token this deployment's MCP/OAuth routes mint or verify (`app/mcp/oauth/tokens.ts`).
**Without it, every OAuth and MCP route answers 503** — `mcpRoutePreflight` treats a missing or
under-length (< 32 bytes / 256 bits) value as "no usable key" and fails closed, the same branch
the kill switch below uses.

**Deliberately two independent values, never one shared between preview and production.** Each
deployment is its own issuer (`iss` = that deployment's canonical origin — production →
`owt-backstage.vercel.app`, preview → `dev-owt-backstage.vercel.app`), and a distinct secret per
environment means a token minted on one origin can never even attempt to verify on the other —
the origin check and the key are two independent locks on the same door, not one.

**Where the value came from.** `openssl rand -hex 32`, generated and entered by Frank directly —
there is no dashboard-issued value to copy from.

**How to rotate.** Generate a fresh value, set it in the ONE environment being rotated (`npx
vercel env rm MCP_OAUTH_SECRET <env>` first — `vercel env add` refuses an existing key — then
`printf '%s' "$SECRET" | npx vercel env add MCP_OAUTH_SECRET <env>`), then **redeploy that
environment**. Env vars bind at build time, same as every other variable in this file.

**A second use: the proposal editor's member tokens** (ADR-0062, in production since 2026-10-21; no new
secret or env var). The editor's tools name members by a 22-character token, an HMAC-SHA256 of this
key over the proposal lineage's root handle and the member id (`app/mcp/monthProposals/memberTokens.ts`),
so no member id crosses the wire. Without the key the editor's tools refuse (as every MCP route
does). Rotating it changes every token: an editor screen open at that moment has its pending edits
refused and dropped, and Frank closes and reopens it; stored proposals are unaffected (they hold
ids, never tokens).

**A third use: the saved-month editor** (ADR-0066, admin parity phase 1; no new secret or env var).
Three more HMACs of this key, each under its own label (`app/mcp/monthProposals/changeSetTokens.ts`):
the month-scoped member token (`mcp-member-token|month|YYYY-MM|<id>`), the waiver token a forced
rule needs (`mcp-service-waiver|`, bound to the service and its revision) and the change set's MAC
(`mcp-service-change|`, over the target the check answered). Rotating the key mid-edit invalidates
every pending change set, waiver and token: `save_service_edits` answers «revisa de nuevo» and
writes nothing, and the next check mints fresh ones. Nothing stored holds them.

**A fourth use: the delete list** (ADR-0072, admin parity phase 2; no new secret or env var). One
more HMAC under its own label, `mcp-delete-list|`, over the month and the canonical JSON of the whole
list `check_service_deletes` answered (`deleteListToken`). Rotating the key invalidates every pending
preview: `delete_services` refuses the call before any delete and answers «revisa de nuevo»; the next
check mints a fresh token. Nothing stored holds it.

**A fifth use: the song tools** (ADR-0077, admin parity phase 3; no new secret or env var). Two more
HMACs under their own labels (`app/mcp/songs/songTokens.ts`): `mcp-song-edits|`, over the song, its
revision, the edit list `check_song_edits` answered and the before/after it rendered, and `mcp-song-create|`, over its issue time
and the song `check_new_song` answered (the new song's id is derived from it). Rotating the key voids
every pending song check: the save or create answers «revisa de nuevo» (or «no es la que se revisó»)
and writes nothing. A song already created keeps its id; nothing stored holds a token.

**A sixth use: the people tools** (ADR-0082, admin parity phase 4; no new secret or env var).
`app/mcp/members/peopleTokens.ts` signs `<iat>.<call>.<result>` under `mcp-member-edits-call|`,
`mcp-member-edits|`, `mcp-member-create-call|` and `mcp-member-create|`, and derives a create's ids
under `mcp-member-id|`. Rotating the key voids every pending people check (the save or create answers
«revisa de nuevo» and writes nothing); a person already created keeps their id.

**A seventh use: the solver rule tools** (ADR-0084, admin parity phase 4; no new secret or env var).
Two more HMACs under their own labels (`app/mcp/rules/ruleTokens.ts`): `mcp-rule-edits|`, over the
issue time and the rules revision, edit list and lines `check_rule_edits` answered, and `mcp-rule-ids|`,
the ids of the rule items an edit creates. Rotating the key voids every pending rules check:
`save_rule_edits` answers «vuelve a revisar» and writes nothing. Stored rules keep their ids.

**An eighth use: the native app's «Editar equipo»** (A-W4, ADR-0091 addendum 2026-12-02; no new secret).
The app's two team-edit doors call the same saved-month editor, so its member tokens, change-set MACs
and waiver tokens are keyed by this value too. Without it, those doors fail closed exactly as the
editor's tools do (the editor refuses with `no_secret`); the rest of the app is unaffected. Rotating
it invalidates any check a phone holds: the save is refused and the phone checks again.

**A ninth use: the native app's «Reglas del planeador»** (A-M4, ADR-0091 addendum 2026-12-08; no new
secret). The app's three rules doors call the chat's rule pair, so its `mcp-rule-edits|` token and
`mcp-rule-ids|` ids are keyed by this value, and so is each person's `pkey` in the rules view
(`app-rule-person|`, `app/utils/appRules.ts`). Without it all three doors answer 503. Rotating it voids
any rules check a phone holds (the save answers «revísalos otra vez») and changes every `pkey`: a phone
with an unsaved draft rereads and its keys no longer match anyone. A key that turned something OFF then
equals the rules as read and drops; a key that turned something ON stays in the draft, listed as «No se
puede aplicar», until the admin taps «Quitar» (and redoes the change). Nothing stored holds a `pkey`.

**A tenth use: the native app's «Disponibilidad»** (A-M5, ADR-0091 addendum 2026-12-08; no new secret).
Three derivations of this value: the person tokens (`memberToken(key, "app-availability", id)`), the
seal key of a fallback's `waive` (HMAC-SHA256 under `app-availability-seal|`, then AES-256-GCM;
`app/appAuth/availabilitySeal.ts`) and the applied list's opaque ids (`app-availability-id|`). Without it the
GET, apply and keep doors answer 503 before any data read (the sweep needs no token). Rotating it changes
every token and voids every seal: a phone holding an old answer gets 409 «El servicio cambió» on its next
write and rereads. Nothing stored holds a token or a seal.

**An eleventh use: the native app's «Personas»** (N-PE1, ADR-0091 addendum 2026-12-10; no new secret).
The person tokens (`memberToken(key, "app-people", id)`, `app/utils/appPeopleDoor.ts`). Without it every
people door answers 503 before any data read. Rotating it changes every token: a phone holding the old list
gets 404 «Esta persona ya no existe.» on its next write and rereads the list. Nothing stored holds a token.

**A twelfth use: the native app's «Planear Jóvenes»** (J2a, ADR-0091 addendum 2026-12-10; no new secret).
The person tokens (`memberToken(key, "app-jovenes", id)`, root `JOVENES_TOKEN_ROOT` in
`app/utils/appJovenesPlannerBody.ts`). Without it the planner and program reads and the create answer 503
before any data read; an edit and a program save read the stored meeting first (a stale revision still answers 409)
and then answer 503; a delete needs no token and still runs, and so does the by-token meeting read. Rotating it changes
every token: a phone holding an open sheet sends tokens that no longer reverse, gets 400 «Alguna persona elegida
ya no está en Jóvenes» and rereads. Nothing stored holds a token. The same root and key serve J2b's «Clases del
grupo» doors (`app/utils/appJovenesClassesRead.ts`, `appJovenesClassesDoor.ts`): without the key the classes read, a
create and «Nuevo libro» answer 503 before any write, and an edit reads the stored class first and then answers 503;
the «Recorrer» preview and write, «Hecho» and «Cambiar con…» reverse no person token and still run.

**A thirteenth use: the native app's Oasis Kids** (K, ADR-0091 addendum 2026-12-10; no new secret). The person
tokens (`memberToken(key, "app-kids", id)`, root `KIDS_TOKEN_ROOT` in `app/utils/appKidsRead.ts`). Without it the
volunteer's Sundays still read (they carry no person), but the planner read and «Generar mes» answer 503 before any
data read; creating a pair, a pair edit that changes its members and a volunteer's days answer 503 before their
writer. A Sunday save, a rename, a room change and retire/reactivate reverse no person token and still run. Rotating it changes every token: a phone with the planner open sends tokens that no longer reverse,
gets 400 «Elige dos personas distintas de Oasis Kids.» (a pair) or 404 (a volunteer's days) and rereads. Nothing
stored holds a token.

**Blast radius.** Every access and refresh token that environment's routes ever signed stops
verifying the instant the new key is live — a rotated secret cannot check a token signed under
the old one, by construction. That is **that one environment's grants only**: on production, every
claude.ai connector must be reconnected from Claude; on preview, only dev-smoke runs are affected
and must re-run the handshake — no claude.ai connector exists there (it cannot pass Deployment
Protection; see [docs/MCP.md](MCP.md#adding-the-connector)). The other environment, and
the rest of the app, are unaffected — nothing here touches a session cookie or any non-MCP route.

---

## `CALENDAR_FEED_SECRET`

**Needed in: Vercel preview AND production — each generated SEPARATELY (`openssl rand -hex 32`).
Optional in local `.env.local` (without it the feed answers 503 and «Calendario» in `/me/ajustes`
says «no disponible»). Not needed in: GitHub Actions, the iOS build, GCF.**

**Status: SET in Vercel Preview and Production** (2026-10-15, two separate values, type
*sensitive*) — added with the member calendar feed (ADR-0057). Generated with `openssl rand -hex 32`
in a Claude cloud session at Frank's request and entered through the Vercel API, so both values
passed through that session's transcript: rotate both at the next secrets rotation. Takes effect
on each environment's next deployment. Without it, an environment's feed answers 503 and no
member sees a link.

**Purpose.** The HMAC-SHA256 key that signs every member calendar-feed URL
(`app/utils/calendarFeedToken.ts`): `HMAC(secret, "owt-calendar-feed:v1\n" + memberId + "\n" +
generation)`. The token is never stored anywhere — the server recomputes it — so this value is the
whole credential. A missing or under-length (< 32 bytes) value fails closed: every feed request
503s before any Sanity read. It is also the feed's **kill switch**: remove it and redeploy.

**Its own value, never `NEXTAUTH_SECRET` or `MCP_OAUTH_SECRET`:** rotating it after a leak must not
sign the team out or break the MCP connector, and rotating either of those must not kill every
subscribed calendar. **Separate per environment** so a dev-minted URL never verifies on
production (each environment builds its links from its own canonical origin).

**Where the value came from.** `openssl rand -hex 32`, entered directly into Vercel (preferably
`printf '%s' "$SECRET" | npx vercel env add CALENDAR_FEED_SECRET <env> --sensitive`, which keeps it
out of any log) — no dashboard issues it.

**How to rotate.** Same as `MCP_OAUTH_SECRET`: `npx vercel env rm CALENDAR_FEED_SECRET <env>`, add
the new value, **redeploy that environment** (env vars bind at build time).

**Blast radius / what breaks mid-rotation.** Every calendar URL of that environment stops working
(404) the moment the new deployment is live, and members must subscribe again from «Calendario».
Subscribed calendars do not error loudly — they simply stop updating — so announce it. The edge
cache may keep serving an old URL's last body for up to an hour. Nothing else in the app reads
this variable. To revoke ONE member's link, do not rotate this: the member uses «Generar un enlace
nuevo» (it bumps their `calendarFeed.<memberId>` generation).

---

## `MEMBER_PHOTO_URL_SECRET`

**Needed in: Vercel preview AND production, each generated SEPARATELY (`openssl rand -hex 32`, at
least 32 bytes). Optional in local `.env.local`. Not needed in: GitHub Actions, the iOS or Android
builds, GCF.**

**Status: NOT SET yet.** Added with member photos in hidden documents (ADR-0095). It must be set in
both environments, and a deployment made, before any member is moved: a moved member's uploaded
photo is shown only through a signed URL.

**Purpose.** The HMAC-SHA256 key behind every member photo URL
(`app/utils/memberPhotoUrl.ts`): `/api/member-photo/<key>?v=<version>&e=<expiry>&s=<signature>`.
The server derives its signing key as `HMAC(secret, "photo-url-key")` and signs the photo's random
key, its version (the first 12 hex characters of its sha256) and an expiry rounded to a week, so one
URL serves the same bytes for a week and browsers can cache it. Nothing is stored about a URL: the
route recomputes the signature (constant time) before it reads anything. A missing or under-length
value fails closed: the route answers 503, and every place that would show an uploaded photo shows
the Google photo or the initials instead.

**Its own value, never `NEXTAUTH_SECRET` or `CALENDAR_FEED_SECRET`:** rotating it after a leak must
not sign the team out or kill subscribed calendars. **Separate per environment** so a URL made by
preview never verifies on production.

**Where the value came from.** `openssl rand -hex 32`, entered directly into Vercel (preferably
`printf '%s' "$SECRET" | npx vercel env add MEMBER_PHOTO_URL_SECRET <env> --sensitive`).

**How to rotate.** `npx vercel env rm MEMBER_PHOTO_URL_SECRET <env>`, add the new value, **redeploy
that environment** (env vars bind at build time).

**Blast radius / what breaks mid-rotation.** Every photo URL already handed out stops working (404),
so photos fall back to initials until the page or the app reloads and gets new URLs. Nothing is lost:
the photos themselves are untouched. Nothing else reads this variable.

---

## `APP_AUTH_SECRET`

**Needed in: Vercel preview AND production — a DIFFERENT value each (`openssl rand -base64 48`),
and local `.env.local` to try the native apps against `next dev`. Not needed in: GitHub Actions,
the iOS or Android build (the apps never hold it), GCF.**

**Status: SET on Preview and Production** (2026-11-20, with Frank's go-ahead; two different values,
each generated with `openssl rand -base64 48` and piped straight into `vercel env add … --sensitive`,
so neither value was ever displayed or stored anywhere else). Not set on Development: local work
puts its own value in `.env.local`. Without it an environment's app routes answer 503 ([ADR-0091](adr/0091-native-apps-sign-in-through-their-own-first-party-oauth-door.md));
nothing else in the app reads it.

**Purpose.** The HS256 key (`jose`) for every authorization code, access token and refresh token
the native-app door mints or verifies (`app/appAuth/tokens.ts`, loaded by `loadAppSecret` in
`app/appAuth/preflight.ts`). A missing or under-length (< 32 bytes) value fails closed:
`/app/authorize` shows «No disponible», and `/api/app/v1/*` answers 503.

**Its own value, never `MCP_OAUTH_SECRET` or `NEXTAUTH_SECRET`:** a token of one door must be
unverifiable by the other even if an audience or type check were ever dropped, and rotating one
must not sign out the web or break the connector. **Different per environment** so a token minted
on preview (or local) can never verify on production; each environment is also its own issuer.

**Where the value came from.** `openssl rand -base64 48`, generated and entered by Frank
(`printf '%s' "$SECRET" | npx vercel env add APP_AUTH_SECRET <env> --sensitive`, which keeps it out
of any log). No dashboard issues it.

**How to rotate.** `npx vercel env rm APP_AUTH_SECRET <env>`, add the new value, **redeploy that
environment** (env vars bind at build time).

**Blast radius / what breaks mid-rotation.** Every app user on that environment is signed out the
moment the new deployment is live: their access and refresh tokens stop verifying, and the app asks
them to sign in again (one tap). The `appAuthGrant` documents stay and simply age out after 90
days. A code minted in the seconds before the switch fails its exchange; the person taps «Entrar»
again. Nothing else in the app reads this variable.

---

## `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8` (GitHub `testflight` environment — the App Store Connect API key)

**Needed in: GitHub Actions only, as secrets of the `testflight` ENVIRONMENT** (Settings →
Environments → `testflight`, «Deployment branches and tags» → **Selected branches and tags** →
`main` only; not «Protected branches», which would also admit `preview` if it is ever protected), read by
`.github/workflows/ios-testflight.yml` and, since IP2 (2026-12-13), `.github/workflows/mac-testflight.yml`. **Never as repository secrets:** anyone (or any session)
that can push a branch could add a workflow there that reads a repository secret; an environment
limited to `main` refuses a job from any other ref. **Not needed in:** Vercel, GCF, the app itself, a
cloud session, `.env.local`.

Also used by `.github/workflows/ios-submit-review.yml` (scripts/asc-submit-review.mjs) to create an App Store version,
attach a build and submit it to App Review; that needs the key's **Admin** (or App Manager) role.

**Status: SET** (2026-11-24) by Frank in the `testflight` environment; first successful upload 2026-11-25 (run 4).
Frank enters the three secrets himself; the `.p8` never passes through a chat or a session. A required
reviewer on the environment is optional; if one is set, only that person approves a run (a session never
approves, rejects or bypasses it).

**Purpose.** Lets the TestFlight workflow UPLOAD the iPhone app (`xcodebuild -exportArchive`). Since
2026-11-26 it signs nothing and creates nothing: the signature comes from `IOS_DIST_P12` and
`IOS_APPSTORE_PROFILE` (below), manually. Until then the archive used it for automatic signing, which
made a new development certificate on every run until the account was full (run 13). The workflow writes the key to `$RUNNER_TEMP` and
deletes it at the end, even on failure.

**Where the values come from.** App Store Connect → ••• → Users and Access → Integrations → App Store
Connect API → Team Keys → Generate API Key, role **Admin** (chosen when Xcode's automatic signing created certificates and
profiles through it; with manual signing an **App Manager** key should be enough to upload: try that role at the next rotation and confirm on its first run). The first key needs the Account Holder to request API
access once. `ASC_KEY_ID` is the key's row, `ASC_ISSUER_ID` is shown above the table, `ASC_KEY_P8` is
the whole downloaded `AuthKey_<id>.p8` including the `BEGIN`/`END` lines. Apple lets the `.p8` be
downloaded ONCE.

**How to rotate.** Generate a new key, replace **all three** secrets before the next run (a run
between them pairs one key's id with the other's `.p8` and fails), then **revoke** the old key on the
same page. Revoke at once if the `.p8` was ever shown or sent anywhere; after a leak also revoke the
certificates it created (Certificates, IDs & Profiles → Certificates), which revoking the key does not.

**Blast radius / what breaks mid-rotation.** Only TestFlight uploads: a run between revoking the old
key and saving the new secrets fails to upload. The app on testers' phones, the web and the server are
untouched. A leaked Admin key can upload and submit builds, manage the account's apps, users,
certificates and profiles; that is why it lives only in an environment limited to `main`.

---

## `IOS_DIST_P12`, `IOS_DIST_P12_PASSWORD` (GitHub `testflight` environment — the Apple Distribution certificate)

**Needed in: GitHub Actions only, as secrets of the same `testflight` environment as the `ASC_*`
key** (limited to `main`), read by `.github/workflows/ios-testflight.yml` and `mac-testflight.yml` (the Mac
app is signed with the same certificate, IP2). **Not needed in:** Vercel,
GCF, the app, a cloud session, `.env.local`, repository secrets.

**Status: SET** (2026-11-25) by Frank; first successful upload 2026-11-25 (run 4, build 0.1.0 (4.1)).
Frank makes the certificate on his Mac and enters both secrets himself; the `.p12` never passes through a
chat or a session.
Export from the **login** keychain: a `.cer` double-clicked into «System» sits apart from the CSR's private
key (login), so the pair never forms an identity and «My Certificates» offers only other certificates.

**Purpose.** The identity the TestFlight archive and export sign with. Xcode's cloud-managed distribution
signing (what the export uses when no local identity exists) was refused by App Store Connect as
«Invalid Signature» on the first upload (2026-11-24); with an Apple Distribution certificate in the
keychain the export signs with it. The workflow imports it into a throwaway keychain with a random
password and deletes that keychain at the end, even on failure.

**Where the values come from.** An Apple Distribution certificate of team `2NM4872N5S`, made either
in Xcode → Settings → Accounts → Manage Certificates → + → Apple Distribution, or from a Keychain
Access CSR uploaded at developer.apple.com → Certificates → + → Apple Distribution. Keychain Access →
My Certificates → «Apple Distribution: …» → Export as `.p12` with a NEW password.
`IOS_DIST_P12` = `base64 -i dist.p12 | pbcopy` (one line, straight to the clipboard), `IOS_DIST_P12_PASSWORD` = that password. Delete the
`.p12` file afterwards.

**How to rotate.** The certificate lasts a year (an expired or revoked one stops the run at the
identity check, «no VALID distribution identity»). Make a new one the same way, replace BOTH secrets
AND `IOS_APPSTORE_PROFILE` and `MAC_APPSTORE_PROFILE` (new profiles made for the new certificate, below) before the next run, then revoke the old certificate (developer.apple.com → Certificates). A team can
hold only a few distribution certificates, so revoke the ones nothing uses.

**Reading a failed identity check.** The step first imports Apple's WWDR intermediates (G3–G6) from
apple.com, which the runner image may lack and without which the chain does not validate (an intermediate is
never a trust anchor). On failure it prints only counts, `CSSMERR` trust codes and the issuers' CA names, never
an identity's name: 0 identities = the `.p12` was exported without its private key («Certificates» instead
of «My Certificates»); a `CSSMERR` code = expired, revoked or untrusted; an issuer OU outside G3–G6 = a newer
Apple intermediate to add to the step. A legacy «iPhone Distribution» certificate is accepted for the iPhone only;
the Mac workflow requires «Apple Distribution».

**Blast radius / what breaks mid-rotation.** Only TestFlight uploads, iPhone and Mac: a run with a mismatched
`.p12`/password stops at the import step. Revoking the certificate does not affect builds already on
testers' phones or in TestFlight. A leaked `.p12` plus password lets someone sign apps as this team
(they would still need the `ASC_*` key or an account login to upload): revoke the certificate at once.

---

## `IOS_APPSTORE_PROFILE` (GitHub `testflight` environment — the App Store provisioning profile)

**Needed in: GitHub Actions only, as a secret of the same `testflight` environment** (limited to
`main`), read by `.github/workflows/ios-testflight.yml`. **Not needed in:** Vercel, GCF, the app, a
cloud session, `.env.local`, repository secrets.

**Status: SET** (2026-11-26) by Frank; first successful upload with manual signing 2026-11-26 (run 15,
build 0.1.0 (15.1)). Frank enters it himself. Without it the run stops at «Install the App Store
provisioning profile».

**Purpose.** With `IOS_DIST_P12`, the pair the archive and the export sign with, manually. It is why a
run no longer creates anything in the Apple account: before 2026-11-26 the archive used automatic
signing and each run, on an empty machine, had Apple issue a new development certificate until the
account reached its maximum (run 13). The workflow checks the profile is for
`2NM4872N5S.com.owtBackstage.app` and is an App Store one, prints its app and expiry, installs it for
the run and removes it at the end.

**Where the value comes from.** developer.apple.com → Certificates, IDs & Profiles → Profiles → + →
Distribution → **App Store Connect** → App ID `com.owtBackstage.app` → the Apple Distribution
certificate that is in `IOS_DIST_P12` → a name → Generate → Download. Check first that the App ID has
**Associated Domains** AND **Push Notifications** ticked (Identifiers → `com.owtBackstage.app`): the
workflow refuses a profile without either (since N-P1, 2026-12-09, it checks `aps-environment =
production`; a profile made before Push was ticked must be generated again). Then
`base64 -i <file>.mobileprovision | pbcopy` (one line) into the secret. A profile holds no private
key: it is not sensitive the way the `.p12` is, but it stays a secret so the workflow has one place
to read from.

**How to rotate.** The profile lasts a year and is tied to ONE distribution certificate: make a new
one whenever `IOS_DIST_P12` is replaced (a profile made for the old certificate fails the archive
with «doesn't include signing certificate»), or when the App ID gains a capability (Push, App
Groups). Replace the secret; nothing else changes.

**Blast radius / what breaks mid-rotation.** Only TestFlight uploads: an expired, mismatched or
wrong-kind profile stops the run before anything is uploaded. Builds already on testers' phones are
untouched.

---

## `MAC_INSTALLER_P12`, `MAC_INSTALLER_P12_PASSWORD` (GitHub `testflight` environment — the Mac Installer Distribution certificate)

**Needed in: GitHub Actions only, as secrets of the `testflight` environment** (limited to `main`), read by
`.github/workflows/mac-testflight.yml`. **Not needed in:** Vercel, GCF, the app, a cloud session,
`.env.local`, repository secrets, `ios-testflight.yml`.

**Status: SET** (2026-12-16; certificate valid until 2027-12-16). Frank made the certificate on his Mac and
entered both secrets himself; the `.p12` never passes through a chat or a session. «Mac TestFlight» run 3
used them (build 3.1).

**Purpose.** A Mac upload is a signed installer package (`.pkg`); the app inside is signed with the Apple
Distribution certificate already in `IOS_DIST_P12`, the package with this one. The workflow imports it into
the same throwaway keychain and names it to the export by its SHA-1, whatever Apple calls the type today
(«Mac Installer Distribution», shown in Keychain Access as «3rd Party Mac Developer Installer»).

**Where the values come from.** developer.apple.com → Certificates → + → **Mac Installer Distribution** →
a CSR from Keychain Access (login keychain) → Download → double-click into the **login** keychain → My
Certificates → the installer certificate → Export as `.p12` with a NEW password.
`MAC_INSTALLER_P12` = `base64 -i <file>.p12 | pbcopy`, `MAC_INSTALLER_P12_PASSWORD` = that password.
Delete the `.p12` afterwards. Two traps hit on 2026-12-16 (runs 1 and 2 failed with
`SecKeychainItemImport: Unable to decode the provided data`): Keychain Access names the export
`Certificados.p12` (Spanish) unless renamed, and exporting the certificate from «Certificados» instead of
«My Certificates» gives a bare certificate with no private key. A bare `.cer` also base64-encodes to `MII…`,
so check the file with `openssl pkcs12 -in <file>.p12 -info -noout` (asks the password; must list a
«Shrouded Keybag») before copying it.

**How to rotate.** Lasts a year. Make a new one the same way, replace BOTH secrets, then revoke the old one.
The Mac profile (below) does not name this certificate, so it does not need regenerating.

**Blast radius / what breaks mid-rotation.** Only Mac uploads stop (at the identity check); iPhone uploads
and builds already on testers' Macs are untouched. A leaked `.p12` plus password lets someone sign Mac
installers as this team: revoke it at once.

---

## `MAC_APPSTORE_PROFILE` (GitHub `testflight` environment — the Mac Catalyst App Store provisioning profile)

**Needed in: GitHub Actions only, as a secret of the `testflight` environment**, read by
`.github/workflows/mac-testflight.yml`. **Not needed in:** Vercel, GCF, the app, a cloud session,
`.env.local`, repository secrets, `ios-testflight.yml` (which keeps `IOS_APPSTORE_PROFILE`).

**Status: SET** (2026-12-16; profile expires 2027-11-25). Frank entered it himself.

**Purpose.** The Mac half of manual signing (IP2): the archive and export of the Mac Catalyst build sign
with the Apple Distribution certificate of `IOS_DIST_P12` and this profile. The workflow checks it is for
`2NM4872N5S.com.owtBackstage.app`, is a Mac (`OSX`) distribution profile, carries Associated Domains and
`com.apple.developer.aps-environment = production`, prints its app, platform and expiry, and removes it at
the end.

**Where the value comes from.** First, App Store Connect → the Backstage app → add the **macOS** platform
(the same record; Catalyst keeps the bundle id). Then developer.apple.com → Profiles → + → Distribution →
**Mac App Store Connect** → type **Mac Catalyst** → App ID `com.owtBackstage.app` → the Apple Distribution
certificate in `IOS_DIST_P12` → a name → Generate → Download. `base64 -i <file>.provisionprofile | pbcopy`
(one line) into the secret.

**How to rotate.** Lasts a year and is tied to the distribution certificate: make a new one whenever
`IOS_DIST_P12` is replaced, or the App ID gains a capability. Replace the secret; nothing else changes.

**Blast radius / what breaks mid-rotation.** Only Mac uploads: a wrong profile stops the run before
anything is uploaded.

---

## `FIREBASE_SERVICE_ACCOUNT` (Vercel, Production only — FCM sender)

**Needed in: Vercel PRODUCTION only.** **Not needed in, and must never be set on:** Preview (dev writes the
real dataset and push has no redirect, so a save on dev would buzz the real team; `sendPush` also returns
before Firebase on any non-production `VERCEL_ENV`, N-P1 D6), `verify/service-readiness` (the delivery
firewall, `deliveryFirewall.ts`, lists it as a variable that deployment must not carry), GCF, the app, a
cloud session, `.env.local` (a local run without it answers `not_configured`).

**Status: SET** on Production by Frank, 2026-12-09 (a NEW key of the Firebase project
`owt-knowledge-base`; production redeployed ~17:30Z so it holds it). An older value scoped to the
`verify/service-readiness` Preview branch is inert (D6 returns first); deleting it is recommended.

**Purpose.** The Firebase Admin service-account JSON `sendPush` (`app/utils/push.ts`,
`app/utils/firebaseAdmin.ts`) uses to send FCM messages to the native iPhone app's devices
(`appPushDevice`). The legacy `teamMembers.deviceTokens` are no longer sent (R1, 2026-12-16).

**Where the value comes from.** Firebase console → project `owt-knowledge-base` → Project settings →
Service accounts → «Generate new private key» → the downloaded JSON, pasted whole as the value (`vercel env
add FIREBASE_SERVICE_ACCOUNT production`, never echoed). The APNs side lives in Firebase, not here: the
Apple APNs key (.p8, Key ID, team `2NM4872N5S`) is uploaded under Project settings → Cloud Messaging → the
iOS app (Development and Production), and is rotated there.

**How to rotate.** Generate a new key, replace the Production value, redeploy Production, then delete the
old key in Google Cloud → IAM → Service accounts → Keys.

**Blast radius / what breaks mid-rotation.** Pushes only: a missing or unparsable value logs `[push] not
configured; <n> tokens not sent` per send and the phone's «Probar notificación» says «El servidor aún no
tiene las notificaciones configuradas». Email is untouched. **This is also the kill switch**: remove the
Production value and redeploy, and every push stops.

---

## `GoogleService-Info.plist` (committed: `native/ios/Backstage/Resources/` — not a secret)

**Needed in: the iOS app bundle**, committed with the source. It holds identifiers only (project, sender,
app id) and an iOS API key that Google Cloud RESTRICTS to the bundle `com.owtBackstage.app` (APIs &
Services → Credentials → the iOS key → «Application restrictions: iOS apps»; done by Frank 2026-12-09).
Firebase documents this file as safe to ship inside the app, which is where any user can read it anyway.
`AppDelegate.swift` starts Firebase only when the file is in the bundle and no XCTest hosts the app.

**Where it comes from / rotation.** Firebase console → Project settings → the iOS app → download. Replace
the file only if the Firebase iOS app is recreated or its key is rotated; a mismatch with
`FIREBASE_SERVICE_ACCOUNT`'s project shows as `messaging/mismatched-credential` in the `[push]` log line.

---

## `MEMBER_NOTICES_RECORD`

**Needed in: nowhere by default — leave unset.** Set it on Vercel (production or preview) only to stop
recording avisos, or in `.env.local` only to record on a local run. **Not needed in:** GitHub Actions, the app
builds, GCF.

**Not a secret** — plain config (N-N1, spec `docs/superpowers/specs/2026-12-11-member-notices-design.md`).
`recordNotice` (`app/utils/memberNoticeCommit.ts`) reads it at every send:

- unset (or any other value) on a Vercel deployment: every push is also kept as an aviso, under that
  deployment's origin;
- `off`: nothing is recorded anywhere (`[notice] record skipped reason=off`); pushes are untouched;
- `on`: also record on a local run (`http://localhost:3000`), which otherwise records nothing
  (`reason=local`). A local run writes the PRODUCTION dataset, separated by `origin`.

A verification deployment records nothing whatever the value (the delivery firewall). Recording also needs
`SANITY_WRITE_TOKEN` (`[notice] record failed reason=no_token` without it).

**How to change it.** `vercel env add MEMBER_NOTICES_RECORD production` with the value `off`, then redeploy;
remove it and redeploy to record again. Records are passive, so this is not a safety switch.

**Blast radius.** Avisos only: with `off`, the phone's «Avisos» stops receiving new entries and its unread
count stops growing; the avisos already kept stay until the prune (400 days since MA2).

---

## `APP_MIN_BUILD_IOS`, `APP_MIN_BUILD_MAC`, `APP_MIN_BUILD_ANDROID`

**Needed in: Vercel production (and preview if testing), ONLY when an old build must update — leave
unset otherwise. Not needed in: `.env.local`, GitHub Actions, the app builds, GCF.**

**Not a secret** — plain config (Fable review 2026-12-23, `app/appAuth/minBuild.ts`). A build number
such as `69` or `69.1`. A native request whose `X-App-Build` is lower answers 426
`upgrade_required` and the app shows «Actualiza Backstage». The Mac app sends `X-App-Platform: mac`
and is held to `APP_MIN_BUILD_MAC` (its build numbers are its own). A Mac build from before that header reads
as an iPhone: set `APP_MIN_BUILD_IOS` only once the Mac has a build from 2026-12-23 or later. Unset, empty or
unparseable: no minimum.
A request without the header (builds from before 2026-12-23) is never refused.

**Where it comes from.** Set directly by Frank in Vercel → Settings → Environment Variables, from the
build number TestFlight/App Store or the APK shows.

**Rotate:** n/a — raise it when an old build must go, remove it to stop asking. **Takes effect on the
next deployment.** **Blast radius:** every phone below that build on that platform, until it updates.

---

## `APP_AUTH_DISABLED`

**Needed in: Vercel production and preview, ONLY when switching the native-app sign-in off — leave
unset otherwise. Not needed in: `.env.local`, GitHub Actions, the app builds, GCF.**

**Not a secret** — a kill switch, plain config (ADR-0091). `appPreflight` checks it FIRST, before
the host and the secret: **any non-empty value (`"0"` included)** makes `/app/authorize` show «No
disponible» and every `/api/app/v1/*` route answer 503. The app keeps its tokens and retries later
(a 503 is never a sign-out).

**Where it comes from.** Set directly by Frank in Vercel → Settings → Environment Variables. No
issuer.

**Rotate:** n/a — set a value to switch the door off, remove it to switch back on. **Takes effect on
the next deployment.** **Blast radius:** the native apps on that environment, and nothing else; the
web and the MCP connector do not read it.

---

## `ANTHROPIC_API_KEY`

**Needed in: Vercel production AND preview — a DIFFERENT key each, from different Console
workspaces. Optional in local `.env.local` (without it the assistant bubble says «El asistente
todavía no está configurado» and its route answers 503). Not needed in: GitHub Actions, the iOS
build, GCF.**

**Status: SET 2026-10-20 ~22:05 UTC** in Vercel Preview and Production (type *Sensitive*), added
with the admin assistant (ADR-0060). Frank created both keys in the Console and pasted them into
Vercel himself, so the values never passed through a session transcript. Each key is linked to
Frank's own account («Requests act as you» — the plan's credits are the account holder's) and
**expires 2027-10-20 23:00 CST: rotate both before then** (steps below).

**Purpose.** The Claude API key `/api/admin/chat` sends to the Messages API
(`app/api/admin/chat/route.ts`). Server-only: never `NEXT_PUBLIC_`, never sent to the browser.
It is also the assistant's **kill switch**: remove it and redeploy, and the tab says it is not set up.

**Where the value came from.** Claude Console (`platform.claude.com`), in the organization linked
to Frank's Max plan (claude.ai → Settings → Billing → API credits), whose monthly API credits
(100 USD on Max 5x, no rollover) pay for it. One key per workspace:

- **Production:** its own workspace, spend limit ≈ 80 USD/month.
- **Preview:** workspace «Backstage - Dev» (key «dev-app-key»), spend limit 5 USD/month — dev tests never spend
  production's balance.

Keep **no purchased credits and no auto-reload** on that organization: with only the plan's
credits, an exhausted balance makes the API stop (the tab shows «Se acabó el saldo de este mes»)
instead of charging a card.

**How to rotate.** Create a new key in the same workspace, then `npx vercel env rm
ANTHROPIC_API_KEY <env>`, `npx vercel env add ANTHROPIC_API_KEY <env> --sensitive` (paste it at the
prompt), **redeploy that environment**, and only then delete the old key in the Console.

**Blast radius / what breaks mid-rotation.** Only the assistant: between deleting the old key and
the new deployment going live, questions answer «La llave del asistente no es válida». Nothing else
in the app reads this variable. Spend counters (`adminChatUsage.*`) are unaffected.

---

## `MCP_DISABLED`

**Needed in: Vercel production and preview, ONLY when switching MCP off — leave unset otherwise.
Not needed in: `.env.local`, GitHub Actions, the iOS build, GCF.**

**Not a secret** — a kill switch, plain config. `mcpRoutePreflight` checks it FIRST, before the
host check and before the signing-key check: **any non-empty value (`"0"` included)** makes every
MCP and OAuth route answer 503, and the `/oauth/authorize` consent page renders «No disponible»
instead of the consent form.

**Where it comes from.** Set directly by Frank, Vercel → project `owt-backstage` → Settings →
Environment Variables → the environment to disable. Any non-empty string works; there is no
issuer or generator to run.

**Rotate:** n/a — set a value to switch the connector off, remove it (or clear it to empty) to
switch back on. **Takes effect on the next deployment** — like every Vercel env var, it binds at
build time, so flipping it needs a redeploy to actually bite, not just a save in the dashboard.

**Blast radius.** The MCP connector and the whole OAuth flow on that one environment, and nothing
else — no other route, page or data path reads this variable.

---

## `AVAILABILITY_SWEEP_DISABLED`

**Needed in: Vercel production, ONLY when switching the availability sweeps off — leave unset
otherwise. Not needed in: Preview (it never acts there anyway), `.env.local`, GitHub Actions, the
iOS build, GCF.**

**Not a secret** — a kill switch, plain config ([ADR-0079](adr/0079-availability-conflicts-are-proposed-one-seat-at-a-time-and-a-person-applies-them.md)).
The value `1` stops every AUTOMATIC availability sweep: the member's save trigger and the flush
cron's tick return before reading anything, and «Revisar ahora» answers dry (it computes, writes no
record, sends no email). The panel in `/admin › Disponibilidad › Conflictos` still reads, and
«Aplicar», «Mantener» and «Deshacer» still work — they are a person's own click.

**Where it comes from.** Set directly by Frank, Vercel → project `owt-backstage` → Settings →
Environment Variables → Production. There is no issuer.

**Rotate:** n/a — set `1` to stop, remove it to resume. **Takes effect on the next deployment**, like
every Vercel env var. **Blast radius:** only the availability proposals' automatic sweeps.

---

## `VERCEL_ENV` / `VERCEL_GIT_COMMIT_SHA` / `VERCEL_GIT_COMMIT_REF` — Vercel system variables the app and the build scripts read

**Not secrets, and never configured by hand — Vercel sets all three automatically on every
deployment (they are Vercel system variables).** Listed here, config-style, because the MCP/OAuth
routes', the solver-engine resolver's and the build scripts' behavior depend on them and an
operator debugging a 404, a stale `ping` version, an unexpected engine or a skipped build should
know they exist rather than suspect a missing secret. Not needed in GitHub Actions, Cloud
Scheduler, the iOS build or GCF; never set them in a Vercel dashboard "to be safe".

- **`VERCEL_ENV`** (`production` | `preview` | absent locally) selects this deployment's single
  canonical origin (`app/mcp/oauth/origin.ts`'s `canonicalOrigin`) — production →
  `owt-backstage.vercel.app`, preview → `dev-owt-backstage.vercel.app`, absent, empty or
  `development` → `localhost:3000`. **Any other value makes every `Host` 404**: `canonicalOrigin`
  returns no origin at all, and the routes fail closed to "not found". **A cleared value (absent
  or empty) is not that case** — it selects the LOCAL origin, so on a Vercel deployment every
  request still 404s, but because no real `Host` there is `localhost:3000`, not because there is
  no origin. Either way it fails closed, never open. Never set or override this manually.
  **`VERCEL_ENV` is read in four places outside tests, with four different mappings** — do not
  assume one covers the others: (1) `canonicalOrigin` (above); (2) `resolveSolverEngine`
  (`app/utils/solverDeployment.ts`), which honours `OWT_SOLVER_ENGINE` only when `VERCEL_ENV` is
  `preview` **and** `VERCEL_GIT_COMMIT_REF` is `preview`, or when `VERCEL_ENV` is absent or empty
  (local development) — `development`, `production` and any other value answer the
  `SOLVER_ENGINE` constant; (3) `fairnessRecordEnvironment` (same file), the `environment` stamp
  of a `fairnessMonth` record: `production` → `production`, `preview` → `preview`, **everything
  else, `development` included, → `local`** (so here `development` is not «unset» the way it is
  for the resolver's local path, and not «the constant» either); (4) `evaluateDeployPolicy`
  (`scripts/lib/deploy-branch-policy.mjs`, run by `scripts/vercel-ignore-build.mjs` as
  `vercel.json`'s `ignoreCommand`): `production` builds whatever ref it came from, any other value
  (or none) falls through to the ref allow-list (`docs/CI.md`). The list is a snapshot of the
  non-test readers, not a contract — a `git grep` for the variable name is the authority.
- **`VERCEL_GIT_COMMIT_REF`** — the branch the deployment was built from. Read in several places
  outside tests: `resolveSolverEngine`, to tell the `preview` branch's dev deployment from other
  Preview deployments such as `verify/service-readiness` (also `VERCEL_ENV=preview`), which must
  never honour the override; `evaluateDeployPolicy` (`scripts/lib/deploy-branch-policy.mjs`),
  which checks it against the allow-list of refs that spend a build, and
  `scripts/vercel-ignore-build.mjs`, which only quotes it in its log line;
  `evaluateDeploymentCoherence` (`scripts/lib/deployment-coherence.mjs`, called from
  `next.config.mjs` at build time), which holds `verify/service-readiness` to the isolated
  verification dataset and every other ref off it; and `resolveVerificationEnvironment`
  (`app/utils/srVerificationIdentity.ts`), which reports it as `gitRef` in the verification
  identity. Set by Vercel; absent locally, where the build assertions skip (a build with no ref
  asserts nothing) and the solver resolver's local path keys on `VERCEL_ENV` being unset. See the
  `OWT_SOLVER_ENGINE` entry below. Like the `VERCEL_ENV` list, this one is a snapshot — a
  `git grep` for the variable name is the authority.
- **`VERCEL_GIT_COMMIT_SHA`** — the deployed commit. `ping`'s `version` field reports its first 7
  characters (`"local"` when the variable is absent), so Frank can tell from the phone which
  deployment answered a `ping` call; `resolveVerificationEnvironment`
  (`app/utils/srVerificationIdentity.ts`) also reads it, as the verification identity's
  `gitCommitSha`. Not sensitive — the repository is public.

## `OWT_SOLVER_API_KEY` (Secret Manager: `owt-solver-api-key`)

**Needed in: Vercel Preview AND Production (the SAME value — both environments call the solver
functions) and GCP Secret Manager `owt-solver-api-key` (project `eloquent-figure-421401`), which
BOTH Cloud Functions read: `owt-solver` (v2) and, since solver v3 C5, `owt-solver-v3` (one key for
both — same trust boundary, same caller, spec C5-14). Not needed in:** `.env.local` (with
`OWT_SOLVER_URL` unset, local dev spawns `gcf/owt_solver_v2.py` — or, for v3,
`gcf_v3/owt_solver_v3.py --json-mode` — directly and no key is involved), GitHub Actions *as a stored
secret* (the CI `solver-v3` job calls the handler with a stub key; the `verify` job of
`solver-v3-ops.yml` reads the live value from Secret Manager at run time through `owt-gha-verify`,
masked, never stored in GitHub — see «GitHub Actions → Google» below), the iOS build.
`OWT_SOLVER_URL`, its companion, is ordinary config (Vercel Preview and Production), not a
secret.

| Platform | Role |
|---|---|
| Vercel Preview + Production | `app/api/admin/solve/route.ts` sends it as the `X-Api-Key` header — to v2 itself, and to v3 through `app/utils/solverV3Upstream.ts` (solver v3 C6; the path production takes since the 2026-10-15 cutover, ADR-0056 — v2's only after a flip-back). The MCP's `solve_month` (P4, in production since 2026-10-20) calls the same `solveV3`, so it sends the same header from `/api/mcp` |
| GitHub Actions `solver-v3-ops.yml` → `verify` | Reads `owt-solver-api-key:latest` with `owt-gha-verify` (Secret Accessor on this secret only), masks it, and sends it as `X-Api-Key` for the ping and smoke solve (ADR-0097). Nothing is stored in GitHub |
| Secret Manager `owt-solver-api-key` | Cloud Build deploys each function with `--set-secrets=OWT_SOLVER_API_KEY=owt-solver-api-key:latest`: v2 from `cloudbuild.yaml` (manual: `scripts/deploy-solver-gcf.sh`), v3 from `gcf_v3/cloudbuild.yaml` (manual: a dispatched `deploy` of `solver-v3-ops.yml`, which re-runs that trigger; first creation and last resort: `scripts/deploy-solver-v3-gcf.sh`) |

**Purpose.** The only barrier on each publicly invokable function (`allUsers` holds
`run.invoker`). Without it on a function, its handler (`gcf/main.py`, `gcf_v3/main.py`) answers
**503** to every call (fails
closed); with a value that differs from Vercel's, **401** — either way «Generar mes» fails in both environments: under v2 with "Solver service returned HTTP …",
under v3 with the coded `unauthorized` or `misconfigured` line (`v3Copy.ts`).

**Where the value came from.** The Secret Manager entry was created 2026-06-30, when the
function moved to GitHub continuous deployment, but the value itself was carried over from an
older plaintext env var (`cloudbuild.yaml` still removes it on every deploy), and how that one was
generated is not recorded. No external issuer, so any high-entropy string works for a rotation:
`openssl rand -hex 32`.

**How to rotate** (from a checkout linked to `owt-backstage`, with `gcloud` on the solver
project; the value is only ever piped — never an argument, never printed, never in `gcloud`'s
logs). **The outage window opens at step 2, not at a redeploy:** the function reads
`owt-solver-api-key:latest` when an instance starts and scales to zero, so the first cold start
after the new version is written already serves the new key while Vercel still sends the old one.
Run steps 2–4 back to back, and **push nothing to `preview`, `main` or `verify/service-readiness`
from step 1 until step 4 is done** (and, on a rollback, until its redeploys finish): a Vercel build
in that gap bakes a key in that the function may not be serving yet.

1. **Vercel first** — a changed env var does nothing until a redeploy, so this opens no window:
   ```bash
   SECRET=$(openssl rand -hex 32) && \
     printf '%s' "$SECRET" | npx vercel env add OWT_SOLVER_API_KEY production,preview \
       --force --sensitive --non-interactive
   ```
   (Vercel CLI 60.1.1 flags; not yet run against this project. Without `--git-branch` a Preview
   variable applies to every preview branch, which is what this one needs. If the CLI prompts
   anyway, answer: every Preview branch, Sensitive — nothing is live yet, so stopping here is
   safe. Keep this shell open: step 2 reuses `$SECRET`.)
2. **Secret Manager** — this opens the window:
   ```bash
   printf '%s' "$SECRET" | CLOUDSDK_CORE_DISABLE_FILE_LOGGING=true \
     gcloud secrets versions add owt-solver-api-key --data-file=- --format="value(name)" && \
     unset SECRET
   ```
3. **Redeploy BOTH functions** so no warm instance keeps the old key (`gcf/main.py` and
   `gcf_v3/main.py` each read it once, at import): re-run both Cloud Build triggers on `main`,
   `owt-solver-deploy` and `owt-solver-v3-deploy` (console → Cloud Build → Triggers → Run), or,
   **from the fetched tip of `main`** (`git fetch && git switch --detach origin/main` — each script
   deploys whatever its directory holds on disk, so a stale or feature checkout would ship old or
   unreviewed solver code), `GCP_PROJECT=eloquent-figure-421401 bash scripts/deploy-solver-gcf.sh`
   and `GCP_PROJECT=eloquent-figure-421401 bash scripts/deploy-solver-v3-gcf.sh`. Each function
   reads `:latest` when an instance starts.
4. **Redeploy Vercel Production and Preview** (dashboard → Deployments → ⋯ → Redeploy on the
   current production deployment and on the current `preview` one): env vars bind at build time.
5. Verify with the smoke requests in `docs/SOLVER_AND_INFRA.md` ("Verifying a Cloud Function
   deploy" for v2, "Verifying a v3 deploy" for v3), which read the new value from Secret
   Manager — for v3 a dispatched `verify` of `solver-v3-ops.yml` does this from any browser — then
   one «Generar mes» on dev. A `verify` that runs between steps 2 and 3 can go red on a warm
   instance still holding the old key: expected, re-run it after the redeploys.

**Blast radius of rotation.** From step 2 until both functions and each Vercel environment's
redeploy (steps 3–4) complete, any request that reaches a freshly started instance of EITHER
function fails with HTTP 401 — «Generar mes» fails in both environments, on v2 as today and on
every environment whose engine is v3, intermittently at first (warm instances still hold the
old key) and then always. **Since the 2026-10-15 cutover production's engine is v3** (ADR-0056), so
a gap on `owt-solver-v3` is what breaks production Auto, not only v2; v2's own gap matters only
after a flip-back, which is why step 3 still redeploys both. Nothing is written — Auto only
proposes; «Guardar» writes — so the cost is minutes of Auto unavailable. **If the rotation stalls between steps 2 and 4, finish it forward** —
that is almost always the shortest way out. A real rollback must NOT disable the new version:
`:latest` names the most recently created version even when it is disabled, so the function could
no longer start. Instead write the previous value back as a NEWER version and restore Vercel to
match. Find the previous version's number first (the newest `ENABLED` one created before this
rotation):
```bash
gcloud secrets versions list owt-solver-api-key --format="table(name.basename(),state,createTime)"
```
Then, with that number in place of `N` (a bare number — typing `<N-1>` literally would be read by
the shell as a redirect), buffer it once and write both stores. The value goes through a shell
variable on purpose: the Vercel CLI gives stdin only ~500 ms before treating it as empty, and a
gcloud call piped straight into it can lose that race and leave Secret Manager rolled back with
Vercel still new:
```bash
PREV=$(CLOUDSDK_CORE_DISABLE_FILE_LOGGING=true gcloud secrets versions access N --secret=owt-solver-api-key) && \
  [ -n "$PREV" ] && \
  printf '%s' "$PREV" | CLOUDSDK_CORE_DISABLE_FILE_LOGGING=true \
    gcloud secrets versions add owt-solver-api-key --data-file=- --format="value(name)" && \
  printf '%s' "$PREV" | npx vercel env add OWT_SOLVER_API_KEY production,preview \
    --force --sensitive --non-interactive && \
  unset PREV
```
Then redeploy exactly as steps 3 (both functions) and 4 (Vercel) — warm instances and any
Vercel deployment built in between may hold the new key — and verify as in step 5.

---

## `OWT_SOLVER_ENGINE` (solver v3 — the Preview-only engine override)

**Needed in: Vercel Preview, branch-scoped to `preview` only — and only while Frank wants an
engine rehearsal on dev (normally unset). Optional in local `.env.local` (a local rehearsal). Leave it unset
everywhere else. Not needed in: Vercel Production (the code ignores it there), the
`Preview (verify/service-readiness)` scope (the code ignores it there too — never add it "to be
safe"), GitHub Actions, Cloud Scheduler, the iOS build, GCF.**

**Not a secret** — plain config, `"v2"` or `"v3"`. It is the ONE override of the solver-engine
constant (`SOLVER_ENGINE` in `app/components/admin/solverEngine.ts`, parent A1), read by exactly one
function, `resolveSolverEngine` (`app/utils/solverDeployment.ts`). That function honours an exact
`v2`/`v3` only when `VERCEL_ENV === "preview"` **and** `VERCEL_GIT_COMMIT_REF === "preview"` (the
dev deployment), or when `VERCEL_ENV` is unset or empty (local development). Production, `vercel
dev` (`VERCEL_ENV=development`), the `verify/service-readiness` deployment and any other value
answer the constant. Both `VERCEL_*` variables are set by Vercel automatically.

**Purpose — what changes with it.** Under `v3`, the planner's «Equidad · vista previa» panel offers
«Registrar elegibilidad de {mes}», `PUT /api/admin/fairness/months` accepts writes and Auto runs
the v3 solver; under `v2`, the PUT answers a 409 (`details.detail` `engine_not_v3`) and Auto runs
v2 — the way to rehearse the rollback engine on dev. The MCP month tools (`solve_month`,
`apply_schedule`; P4, in production since 2026-10-20) read the same resolver and refuse `engine_not_v3` under `v2`. Without it (the normal state) the deployment
runs the constant's engine, `"v3"` since the 2026-10-15 cutover (ADR-0056).

**Where it comes from.** A literal typed by Frank: Vercel → project `owt-backstage` → Settings →
Environment Variables → Preview, scoped to the Git branch `preview`; or a line in `.env.local`.
There is no issuer or generator.

**Rotate / change:** edit or remove the value, then redeploy Preview (push `preview` or redeploy
from the dashboard) and verify the dev alias moved — like every Vercel env var it binds at build
time. Locally, restart the dev server. To go back to the constant, remove it.

**Blast radius.** While dev's engine is `v3` — by this override, or by the constant since the
cutover — «Registrar» appears on dev and writes **production** `fairnessMonth` records — `preview` writes the real dataset (CLAUDE.md «Vercel
safety») — stamped `environment: "preview"`, which no app surface can delete (C2 WR-13). Set
locally with `VERCEL_ENV` unset, a local server writes production records stamped `local`. Set to
`v2` on Preview, dev runs the rollback engine while production stays on v3. Nothing is broken
mid-change: a deployment reads the value it was built with.

**Status.** Set on Vercel Preview (branch `preview` only) for solver v3 C7's rehearsal, and
**removed on 2026-10-16, the day after the cutover** (C7 Step 9; `docs/SOLVER_AND_INFRA.md`'s
«Cutover record»), so dev follows `SOLVER_ENGINE` and a flip-back reaches dev and production alike. Never set on Production or `verify/service-readiness` (both ignore it by code);
honoured locally only when `VERCEL_ENV` is unset.

---

## `OWT_SOLVER_V3_BUILD` (function config — not a secret)

**Needed in: the `owt-solver-v3` Cloud Function only.** Not Vercel, not GitHub Actions, not
`.env.local`, not the iOS build — and not v2's `owt-solver`, which has no such field.

**Purpose.** The commit the function was deployed from, echoed as `build` by every v3 response
and by the ping (`{"contract": 3, "ping": true}`). It is what the deploy check compares with the
merged SHA (`docs/SOLVER_AND_INFRA.md` «Verifying a v3 deploy», the function's analogue of the
Vercel alias check). When absent, `build` is `"unknown"` and nothing else breaks.

**Where the value comes from.** Cloud Build's `$COMMIT_SHA` (`gcf_v3/cloudbuild.yaml`,
`--set-env-vars=OWT_SOLVER_V3_BUILD=$COMMIT_SHA`), or `git rev-parse HEAD` in
`scripts/deploy-solver-v3-gcf.sh`. Never set by hand.

**How to rotate.** Nothing to rotate: every deploy rewrites it.

**Blast radius of rotation.** None.

---

## `OWT_SOLVER_V3_URL` (solver v3 — the URL of the `owt-solver-v3` function)

**Needed in: Vercel Preview and Vercel Production — one Preview-wide value like `OWT_SOLVER_URL`,
no branch-scoped pair, so `verify/service-readiness` has it too, which matters because that
deployment's engine is the constant, `"v3"` since the 2026-10-15 cutover. Not needed in:** `.env.local` (with it unset and
`VERCEL_ENV` unset, the route runs `python gcf_v3/owt_solver_v3.py --json-mode` locally — set it
locally only to call the deployed function), GitHub Actions, the iOS build. Not read by either Cloud
Function.

**Not a secret** — ordinary, non-sensitive config, like `OWT_SOLVER_URL`: added as `--type config`
(readable, never `Sensitive`); the function is protected by `OWT_SOLVER_API_KEY` (sent as
`X-Api-Key` on every v3 call too, C5-14), not by its URL.

**Purpose — what breaks without it.** `app/utils/solverV3Upstream.ts` (called by
`app/api/admin/solve/route.ts`, and by the MCP's `solve_month` — P4, in production since 2026-10-20) posts every
`contract: 3` request here; without it `solve_month` stores nothing and answers the same
`not_configured` line. Since the 2026-10-15
cutover every deployment's engine is `v3` unless flipped back (ADR-0056), so on a deployment
without it every Auto answers «No se pudo usar el solver (not_configured)…» and nothing is applied
or written — production included. Under a `v2` engine (a flip-back, or `OWT_SOLVER_ENGINE=v2` on
dev) nothing reads it. A wrong value answers `unreachable`, `http_status`, `not_json` or — if it
points at the v2 function — `contract_echo`, each with its own copy; still nothing is applied.

**Where it comes from.** `URL="$(gcloud functions describe owt-solver-v3 --gen2
--region=us-central1 --format='value(serviceConfig.uri)')"` (C5 §11.5), then
`printf '%s' "$URL" | npx vercel env add OWT_SOLVER_V3_URL <preview|production> --type config` —
never typed into a file or a chat. C6 introduces the variable and sets it nowhere: setting it on
Preview is C7's consented write W0 (its Step 2a) and on Production W4 (its Step 6).

**Rotate / change.** `vercel env add` refuses an existing key, so a rotation is `rm` + `add` back
to back, then one redeploy: (1) read the current URL into `$URL` with the describe command above;
(2) for each environment that has it, `npx vercel env rm OWT_SOLVER_V3_URL <env> --yes` and
immediately `printf '%s' "$URL" | npx vercel env add OWT_SOLVER_V3_URL <env> --type config`;
(3) redeploy that environment once (the value binds at build time) and verify the alias and its
`githubCommitSha`; (4) run one Auto «1 mes» on dev without confirming. A URL changes only if the
function is re-created under another name or region.

**Blast radius.** Between the `rm` and the redeploy, the running deployment keeps the old value,
so nothing changes until the new build serves; a deployment whose engine is `v2` is unaffected
throughout. A build that starts between the `rm` and the `add` has no value, so v3 Auto there
answers `not_configured` until the next redeploy — hence the two commands back to back and one
redeploy after both. If the new value is wrong, v3 Auto on that deployment answers a transport
error until it is corrected — no record or draft is ever written by a failed solve.

**Status.** Set on Vercel Preview **since 2026-10-08** (C7 W0; Preview-wide, `--type config`, so
`verify/service-readiness` has it too) and on Vercel Production **since 2026-10-14** (C7 W4, before the flip merged). Not
set in `.env.local`, CI or the iOS build, which do not need it.

---

## `BACKSTAGE_ANDROID_KEYSTORE_B64`, `BACKSTAGE_ANDROID_KEYSTORE_PASSWORD`, `BACKSTAGE_ANDROID_KEY_ALIAS` (Android release signing)

**Needed in: the `android-release` GitHub environment only**, read by
`.github/workflows/android-release.yml`. The workflow decodes the keystore to a temp file and hands
Gradle (`native/android/app/build.gradle.kts`) `BACKSTAGE_ANDROID_KEYSTORE_PATH`,
`BACKSTAGE_ANDROID_KEYSTORE_PASSWORD`, `BACKSTAGE_ANDROID_KEY_ALIAS` and `BACKSTAGE_ANDROID_KEY_PASSWORD`
(the same password: a PKCS12 keystore has one), plus `BACKSTAGE_ANDROID_VERSION_CODE` = the run number
(not a secret). Without them a release build is unsigned; the debug APK from `android.yml` needs none.
**Not needed in:** Vercel, GCF, the iOS build, a cloud session.

**How they are set:** Frank runs `native/android/scripts/make-release-key.sh` once on his Mac. It
makes the key with a random password that goes only into his Keychain («Backstage Android release
key») and these secrets, keeps the keystore in `~/Documents/Backstage llave Android` as the offline
backup, and creates the environment limited to `main` (like `testflight`). A cloud session cannot
read or set environment secrets, and must never see the password. Losing the key means every
installed copy has to be uninstalled before a new one installs. Its SHA-256 (public) goes into
`app/appAuth/androidAssetLinks.ts` for `/.well-known/assetlinks.json`.

Publishing the APK (the workflow's `publish` job, ADR-0105) needs no secret of its own: it makes the GitHub
release with the run's `GITHUB_TOKEN` (`contents: write` on that job only) and never sees these three. The
`/android` page and `/android/latest.json` read the public release with no credential either.

**Status: SET** (2026-12-16). Frank ran the script; certificate SHA-256 `9B:BA:04:76:9E:92:0B:CA:32:CA:3D:3E:4C:13:8D:F8:03:23:DD:D8:F4:67:FC:A7:6B:2D:37:E0:8D:5F:22:E2`.

---

## Vercel API token for cloud sessions (network secret `VERCEL_TOKEN`)

**Needed in: the Claude cloud environment only**, as a network secret: type Bearer, host
`api.vercel.com`, header `Authorization` with prefix `Bearer`. The environment also sets the
plain variable `VERCEL_TOKEN=placeholder` (not a secret) so the `vercel` CLI starts and sends a
request the proxy can authenticate; the setup script installs `vercel@latest`. **Not needed in:**
Vercel (any environment), GitHub Actions, `.env.local`, the iOS build. The Vercel MCP connector
does not use it; it authenticates with its own sign-in.

- **Set since 2026-10-15** by Frank; verified the same day: `vercel whoami` answered `frankerp`
  and the real token is absent from `env`.
- **Where it comes from:** vercel.com → Account Settings → Tokens, scoped to
  `frank-rochas-projects`, preferably with an expiry. Vercel tokens cannot be read-only, which is
  why it lives as a network secret rather than a readable variable: an error dump cannot leak it.
- **Rotate:** create a new token → edit the network secret's value in the environment dialog →
  start a session and run `VERCEL_TOKEN=placeholder vercel whoami` → delete the old token in
  Vercel.
- **Blast radius of rotation:** between deleting the old token and saving the new value, every
  cloud session's `vercel` CLI and `curl https://api.vercel.com/...` answer 403 "token not valid".
  Deployments, the app and the Vercel MCP connector are unaffected.
- **If it stops working:** a secret the dialog marks "Not sent" is not attached; the note under it
  says why.

---

## GitHub Actions → Google (Workload Identity Federation — no secret)

**Needed in: nothing stores a credential.** `.github/workflows/solver-v3-ops.yml` gets a
short-lived Google token per job by exchanging GitHub's OIDC token (ADR-0097).

**Status (2026-10-22): designed and merged, NOT yet set up or rehearsed.** Nothing below exists
in Google Cloud or GitHub until Frank runs the setup script and creates the environments; until
then every run of the workflow is red at its auth step. The push path stays unproven until the
first `gcf_v3/**` merge after setup shows a green automatic `verify`. Update this line at the
rehearsal. What it sets up:

- **Google Cloud** (project `eloquent-figure-421401`), created by
  `scripts/gcp/setup-solver-v3-gha-wif.sh` (run in Cloud Shell by Frank): Workload Identity pool
  `github-actions`, OIDC provider `owt-kb-v1` (its condition federates only repository id
  837387462, owner 68241914, `refs/heads/main`, the two environments, and the workflow file
  `solver-v3-ops.yml`), and two service accounts with **no keys**: `owt-gha-verify` (Cloud
  Functions Viewer on `owt-solver-v3`, Secret Accessor on `owt-solver-api-key`) and
  `owt-gha-deploy` (Cloud Build Editor on the project, Service Account User on the deploy
  trigger's account — effectively editor-equivalent, which is why deploy runs need Frank's
  approval; ADR-0097 says what that approval does and does not guard).
- **GitHub** — environments `solver-verify` (deployment branches: `main`) and `solver-deploy`
  (`main`; required reviewer FrankERP; admins cannot bypass), each with the plain **variables**
  `GCP_PROJECT`, `GCP_WIF_PROVIDER` and `GCP_SERVICE_ACCOUNT` (that environment's account). Not
  secrets: none of them grants anything without a token only this repository's `main` can mint.
  Not needed in: Vercel, `.env.local`, the cloud environment, the iOS build.

**Where the values come from.** The setup script prints the three variables at the end.

**How to rotate.** Nothing to rotate — no long-lived credential exists. A re-run of the setup
script is idempotent and compares the live provider with the script: a dry run reads back the
pool, the provider and the accounts; the IAM grants are trusted to the `--apply` run's exit status.

**How to revoke (incident switch).** Disable the provider, which stops any new token for both
accounts at once:
`gcloud iam workload-identity-pools providers update-oidc owt-kb-v1 --workload-identity-pool=github-actions --location=global --project=eloquent-figure-421401 --disabled`
(re-enable with `--no-disabled`; the setup script refuses to run while it is disabled). A token
already issued to a running job stays valid until it expires (up to about an hour); cancel the run
too. Finer: remove one account's `roles/iam.workloadIdentityUser` binding.

**Blast radius while revoked.** Only the two workflow actions fail (red runs). The Cloud Build
trigger keeps deploying on merges, the app and Auto are unaffected, and the manual procedures in
`docs/SOLVER_AND_INFRA.md` still work from Cloud Shell.

---

## Not yet documented

Other variables in use — `NEXTAUTH_*`, `EMAIL_ALLOWLIST` — predate this file. Add each one here as it is next touched or rotated.

Notification-outbox tuning knobs (`NOTIFY_DEBOUNCE_MINUTES`, `NOTIFY_MAX_WINDOW_MINUTES`, `NOTIFY_CLAIM_TTL_MINUTES`, `NOTIFY_SEND_BUDGET_MS`, `NOTIFY_FLUSH_EMAIL_LIMIT`, `NOTIFY_STALE_ALERT_HOURS`) are configuration, not secrets, and all have code defaults. They are specified in `docs/superpowers/specs/2026-07-27-service-notification-emails-design.md` §9. Two are currently overridden in Vercel and recorded in this file: `NOTIFY_FLUSH_EMAIL_LIMIT` (above) and `NOTIFY_DEBOUNCE_MINUTES` (below).

---

## `NOTIFY_DEBOUNCE_MINUTES` (when overridden in Vercel)

**Not a secret** — a tuning knob with a code default of 15. Listed because it is **set to `5` on Production and Preview since 2026-09-10**, as plain `Config` (readable), and a knob set in a dashboard with no record is exactly what this file exists to prevent. The measurement that justified 5 is in the `docs/NOTIFICATIONS.md` configuration table.

**Needed in: Vercel Production and Preview.** Preview carries it so dev rehearses the same timing. Not in GitHub Actions or Cloud Scheduler — the callers never read it. Not in `.env.local` unless you want `scripts/requeue-*.mjs` to mint notices with the production window instead of the code default.

**How to change.** `vercel env add` refuses an existing key:

```bash
npx vercel env rm NOTIFY_DEBOUNCE_MINUTES production --yes && printf '5' | npx vercel env add NOTIFY_DEBOUNCE_MINUTES production --type config
```

Same for `preview`. **Then redeploy** — the value binds at build time. To go back to the code default, remove it and redeploy.

**Blast radius.** None mid-change: a notice already queued keeps its own `notifyAfter`; the new value applies to the next edit. A zero, empty or non-numeric value falls back to 15.
