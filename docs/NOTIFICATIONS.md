# Notification emails — how it runs, and what to do when it doesn't

Members get an email when the setlist of a service they serve appears or
changes, and when they are added to, removed from, or moved within a service.
**A new setlist («Setlist listo») also goes to the whole worship team, serving or
not, and every setlist change to the console team (Tipo FOH)** — see "Who hears
about a setlist" below and
[ADR-0054](adr/0054-the-whole-team-hears-a-new-setlist-the-console-hears-every-change.md).
Changes are debounced 5 minutes per subject (15 until 2026-09-10) and grouped into one email per
person. **Publishing is the one exception: it is not debounced at all.** A
single-service publish goes out in the same request, within seconds; a whole-month
batch sends what fits layer 2's derated limit and the rest on the next tick,
still inside five minutes — see "The publish transition is immediate" below and
[ADR-0037](adr/0037-the-publish-notice-is-not-debounced.md).

- **Design and reasoning:** [`superpowers/specs/2026-07-27-service-notification-emails-design.md`](superpowers/specs/2026-07-27-service-notification-emails-design.md) — the authority on every rule.
- **Implementation plan:** [`superpowers/plans/2026-07-27-service-notification-emails.md`](superpowers/plans/2026-07-27-service-notification-emails.md).
- **Secrets:** [`SECRETS.md`](SECRETS.md).

Shipped 2026-07-28. Sanity schema deployed to `ebb8vcnk`/`production`.

---

## The shape of it

A `notificationOutbox` document buffers "this subject changed" notices. A sweep
classifies each against **live** state, groups the resulting lines per recipient,
sends one email each, and deletes them.

```
writer commits ──▶ after() queues a notice (own transaction, writeClient)
                        │
                        ▼
              notificationOutbox  ◀── debounced: notifyAfter slides 5 min
                        │              per edit, hard ceiling 60 min
                        ▼
   sweep: gate ▶ select ▶ claim ▶ classify ▶ filter ▶ group ▶ send ▶ consume
```

**One writer queues inline instead.** The MCP saved-service save (`save_service_edits`
and its card twin `save_service_edits_app`, one function; `copy_instruments`; admin parity phase 1, ADR-0066) writes several services in one call, and Next
runs `after()` only once the response closes, so a call stopped at its time limit would lose the
notices of every service it had already written. Those tools call the shared commits with
`notices: "inline"`: the same notices, from the same pre-commit `before`, are upserted with
`queueRoleNoticesNow` and AWAITED before the next service is written, with **no layer-2 sweep** —
layers 1 and 3 deliver them. `/admin`'s routes keep the deferred path above.

The chat's delete (`delete_services` and its card twin `delete_services_app`; admin parity phase 2,
ADR-0072) does the same through `deleteRole` (`roleDeleteCommit.ts`): a published service's
«Ya no participas» notice to each assignee of its pre-commit `beforeSeats` is upserted inline and
awaited before the next delete; a draft sends nothing. If that upsert fails, the service is already
gone, so a repeat answers «ya no existe» and can never queue it: the answer names those people
for Frank to tell himself. The check's line counts them as «se avisa a hasta N personas» with the
notice builder's own `seatAssignees` («hasta»: `wantsNotification` still drops at flush).

Reading live state at send time rather than storing an "after" snapshot is what
makes the email never stale, and makes any change that nets out to nothing inside
the window collapse to silence. **The proposal thread is the one exception to
the second half:** it diffs a message COUNT against an append-only array, so a
repeat does not net out to nothing and does not collapse. See "The proposal
thread" below.

**Key modules.** `outboxNotice.ts` (ids, snapshots, upsert builders) ·
`outboxClassify.ts` (snapshot vs live → lines) · `setlistDiff.ts` (the standings
table) · `notificationEmail.ts` + `emailShell.ts` (rendering) ·
`emailServiceLabel.ts` (every line's header label: a special's lines add its name
and time, «Sábado 3 oct · CAMP - Set 2 · 09:00», read live — role and setlist lines
from the role, the proposal line through the proposal's `service_ref`) ·
`outboxSweep.ts` (the one pipeline) · `outboxLiveness.ts` (the alarm) ·
`notifyPrefs.ts` (the single preference resolver) ·
`proposalNotifyQueries.ts` (the GROQ the proposal notifications read with — a
leaf with no client, so a test can execute the queries with `groq-js` instead of
hand-writing a fixture that mirrors them).

## The three flush triggers

| Layer | What | Where |
|---|---|---|
| 1 — primary | **Google Cloud Scheduler**, `*/5` ([ADR-0032](adr/0032-layer-1-runs-on-cloud-scheduler.md); live since 2026-09-10) — plus GitHub Actions, declared `*/5` but starved by this repo's CI volume, kept as an independent second caller — see §"Layer 1 does not run on the schedule it declares" | Scheduler job `flush-notification-outbox` (GCP `eloquent-figure-421401`, `us-central1`) and `.github/workflows/flush-notifications.yml`, both → `/api/cron/flush-notifications` (drains up to 5 sweeps per tick when work is re-pended) |
| 2 — backstop | opportunistic sweep after any queueing write (not after the MCP saved-service save's inline upserts, above) | end of `commitUpserts()` in `serviceMutationSideEffects.ts` — keeps its report and raises the destroyed-mail alarm |
| 3 — last resort | the daily Vercel cron | `/api/cron/service-reminders` (mails a person about destroyed mail, as layer 2 also does; layer 1 goes red on the same conditions instead — see §"The destroyed-mail alarm"). On Sundays it first sends «Te toca dirigir» to leads, every day «Sirves mañana» to whoever serves tomorrow and the Jóvenes meeting reminders of 14 and 7 days ahead; then it runs a sweep derated by all three, or skips it if they overran — see §"«Te toca dirigir»", §"«Sirves mañana»" and §"Jóvenes meetings — the reminders" |

**Layer 1 also carries the availability proposals' tick** (ADR-0079): after the drain has
answered, `after()` runs `availabilityTick` on every third 5-minute bucket with at least 40 s left;
it never changes the drain's response, and its failure is only logged. See §"The availability
conflicts email".

**Layer 1 is load-bearing, not one of three redundant paths.** Layer 2 only
flushes subjects that have *already* gone quiet, so it can never flush the
terminal edit of a working session — and the terminal edit is what every notice
eventually is. If both layer-1 callers are down — the Scheduler job paused or
401ing, and the GitHub workflow starved or disabled — the realistic delay is
**up to 24 hours**, until layer 3 runs.

Layer 2 derates **three** knobs (half the recipient limit *and* half the send
budget) — but the budget is derated ABOVE THE RESERVE, not as a whole:

```
layer 2 sendBudgetMs  =  SEND_TIMEOUT_MS + (SEND_BUDGET_MS − SEND_TIMEOUT_MS) / 2
```

A send is admitted while `elapsed + SEND_TIMEOUT_MS <= sendBudgetMs`, and that
reserve is the worst case of ONE send, so it cannot shrink with the budget.
**Halving the budget as a whole did not derate layer 2, it disabled it:** at 20 s
the check read `elapsed + 20 000 > 20 000`, false only at zero, so layer 2 sent
exactly one email per sweep at any latency while its recipient limit said 20.
Fixed 2026-08-27. On the shipped defaults layer 2 now gets 30 s — half of layer 1's
spendable 20 s — which is nine sends at the ~1.2 s measured on Gmail and still one
at the 14.4 s of the retired server, the conservative behaviour the original
halving intended.

**The whole-sweep clock is derated the same way**, and it has to be: it runs from
the top of the SWEEP, not of the invocation, so it never accounted for the host
write route's own elapsed time — the budget derate was the only thing that did.

```
layer 2 sweepDeadlineMs  =  SEND_TIMEOUT_MS + (SWEEP_DEADLINE_MS − SEND_TIMEOUT_MS) / 2
```

32.5 s on the defaults, against layer 1's 45 s. An earlier version of this
paragraph said `SWEEP_DEADLINE_MS` was unchanged and that the invocation's worst
case did not widen; that was wrong, and it is the claim the fix retracts. It does not fire on
proposal submit or review, which queue nothing; layer 1 is what covers those —
nominally within five minutes — the GitHub caller alone ranged 0.09–2.03 runs/h with the repo's CI volume, which is why a Cloud Scheduler job now carries the schedule (§"Layer 1 does
not run on the schedule it declares"). The proposal-submit **email** (`buildProposalEmail`) is immediate, not
queued: intro + CTA, the same setlist table as "Setlist listo" (no Mov. column,
medleys grouped), and the lead's newest `lead_note` message when the thread has one — the same thread source as the debounced email below, moved in the same delivery that stopped writing the legacy field. Empty or unreadable songs still
send the intro and CTA. Push stays a one-line alert.

### The publish transition is immediate

**One notice escapes all of the above, and it is the one members notice most.**
A `false -> true` publish queues its `setlist` notice with **`debounceMs: 0`**
(`PUBLISH_WINDOWS` in `serviceMutationSideEffects.ts`), so it is due the instant
it is committed and **layer 2's sweep — which runs at the end of the very
`commitUpserts` that wrote it — sends it in the same `after()` block.** «Setlist
listo» reaches the team in seconds, with no Scheduler tick involved.

**That is the single-service case. A whole-month «Publicar todos» is partly
deferred and that is expected**, not a bug: layer 2 runs at `EMAIL_LIMIT / 2` =
**20** distinct recipients against layer 1's 40, and stage 2 stops selecting once
the recipient union passes it. August 2026 — 7 services over ~20 people — sits
right on that ceiling, so the overflow waits for the next tick. It is still
inside five minutes, because a deferred notice is ALREADY DUE and the next tick
takes it whole; what it is not is instant for everyone.

That is the only place the sentence above ("layer 2 can never flush the terminal
edit") does not apply, and the reason is that a publish click is not an edit in a
session: it IS the terminal event. It is the same reasoning spec §7 already
applied to the consolidated publish EMAIL, which has never been debounced.

Before 2026-09-16 this notice took the ordinary path, so «Setlist listo» arrived
**5–10 minutes** after a publish the admin experienced as instant — 5 of debounce
plus up to one Scheduler tick — and later still if anyone touched the setlist
inside the window, up to the 60-minute ceiling.

**The cost, accepted deliberately:** publishing and then editing within a few
minutes now sends «Setlist listo» and then «El setlist cambió», where the
debounce used to collapse them into one. Ordinary edits on an already-published
service are untouched and still debounce.
[ADR-0037](adr/0037-the-publish-notice-is-not-debounced.md) has the rejected
alternatives — a global debounce retune, and a `*/1` Scheduler.

### Who hears about a setlist

A `setlist` notice's audience is resolved at flush (`resolveSetlistAudience` in
`outboxSweep.ts`) in two halves, both gated on the role being published:

| | participants (all five seats) | worship team | console team (Tipo `foh`) |
|---|---|---|---|
| «Setlist listo» (empty `beforeSongs`) | yes | **yes** | yes |
| «El setlist cambió» | yes | no | **yes** |

"The worship team" is a worship member with app access (`disabled != true`),
with or without a Tipo; the two system accounts (`service-account-*`,
`member-dev-verify`) are excluded. Only a participant new to the service is *introduced* by a
change; a listener gets the diff, which lists the whole current setlist anyway.
Each member's «Setlist» email switch still applies. Changes stay narrow because the
sender is a free Gmail account (~500 recipients a day for all mail) and changes
repeat with every edit.

**`announcedRecipients`** (setlist notices only) is written at re-pend with everyone
the announcement reached and, unlike `servedRecipients`, survives a writer's
re-queue, so an edit during a part-sent announcement does not announce it to the
team twice (console and participants still hear the edit).

**Consequence for the publish path:** a «Setlist listo» to ~34 people exceeds
layer 2's limit of 20, so it is taken alone and the clock bounds it — 24–32 go
out in the publish request (set by the read phase), the rest on the next
layer-1 tick (lossless). Unpublish-then-republish announces again.

## Send throughput on Gmail — MEASURED 2026-08-27

Probed with `scripts/measure-send-budget.mjs` against the live Gmail transport,
16 messages per run to a single address, 0 failures in both runs. This replaces
an earlier bound in this section that was inferred from a sweep report; the
inferred figure was optimistic.

| | serial (`SEND_CONCURRENCY = 1`) | width 8 |
|---|---|---|
| per-send median | 819 ms | 1 724 ms |
| per-send p95 | 1 838 ms | 4 005 ms |
| **per-WAVE p95** | 1 838 ms | **2 429 ms** (8 messages) |
| inequality at `emailLimit` 40 | **fails** — 39 × 1 838 = 71 682 ms | **holds** — 4 × 2 429 = 9 716 ms |
| recipients the clock allows | **11** | **72** |

An individual send is slower under contention — 4 005 ms p95 against 1 838 —
while the WAVE, which is what the clock charges, costs 2 429 ms for eight. That
is the whole result: **~6.5× the throughput, at a cost the budget can absorb.**

### Confirmed on the real path, from Vercel

`EMAIL_REDIRECT_TO` was set on **Production** for the duration of this probe and
removed afterwards, so the fan-out was completely real and reached nobody. That
is the only reason a 14-recipient rehearsal was safe to run there. Production
carries no redirect in its resting state — Preview does. See `SECRETS.md`.

The probe above runs from a laptop, and the script's own header warns that the
sweep's network round trip may differ. It does not. A production sweep at
concurrency 8 on 2026-08-27, 14 recipients, logged:

```
notify_sweep_done  emailed 14  unserved 0  lost 0
                   elapsedMs 8165  sendMs 5210  claimMs 744  msPerSend 372
```

14 recipients in 2 waves in **5 210 ms** — about **2 605 ms per wave**, against
the laptop's 2 429 ms. Close enough that the laptop probe can be trusted for
future retunes.

Read `msPerSend` with care: it is `sendMs / emailed`, so at width 8 it is an
average per MESSAGE (372 ms), not the per-wave figure the admission check
charges. Divide `sendMs` by the wave count for that.

### The formula, in the runtime's form

The design spec states the gate as
`ms_per_send × NOTIFY_FLUSH_EMAIL_LIMIT < NOTIFY_SEND_BUDGET_MS`. That form is
wrong in two ways and this section was rewritten three times chasing it, so:

1. **The budget reserves one send's worst case.** A send is admitted only while
   `elapsed + SEND_TIMEOUT_MS <= sendBudgetMs`, because a send can take
   `SEND_TIMEOUT_MS` and one admitted without room for it overruns into the
   platform's kill. Spendable time is `sendBudgetMs − SEND_TIMEOUT_MS` — 20 s of
   40 at layer 1.
2. **Admission is per WAVE.** Stage 7 sends in waves of `SEND_CONCURRENCY` and
   checks the clock once per wave.

```
spendable   =  sendBudgetMs − SEND_TIMEOUT_MS
waves       =  floor(spendable / ms_per_wave) + 1
recipients  =  min(emailLimit, waves × SEND_CONCURRENCY)
```

**Two caveats, and both matter for deciding a limit.**

*A second clock can bind first.* The same check also refuses a wave when
`elapsed_since_sweep_start + SEND_TIMEOUT_MS > sweepDeadlineMs` (45 s at layer 1,
32.5 s at layer 2), so `spendable` is really
`min(sendBudgetMs, sweepDeadlineMs − read_phase) − SEND_TIMEOUT_MS`. A slow read
phase silently lowers the ceiling; `stoppedBy` on the
`notify_sweep_send_budget_exhausted` log line says which clock stopped it, and
that line now carries both clocks.

*`emailLimit` does not bound a notice taken alone.* When a single notice's
recipients exceed the limit it is selected **alone and deliberately over budget**
rather than split, because one document per subject cannot represent per-recipient
progress. For that path the `min(emailLimit, …)` term does not apply and the clock
is the only bound.

### What this unlocks

**`NOTIFY_FLUSH_EMAIL_LIMIT=2` WAS the binding constraint, and the last knob still
sized for the retired server.** The clock allows 72 recipients per layer-1 sweep;
the cap allowed 2. The code default of **40 is measured to hold** —
5 waves, 9 716 ms of the spendable 20 000, leaving 10 284 ms of margin — and
layer 2's derated budget holds it too (3 waves, 4 858 ms of 10 000).

**Raised to 40 in Vercel Production on 2026-08-27**, after the sweep above
verified concurrency 8 on the real path. It is stored as `Config`, not `Secret`,
so the operative value can be read back and checked against this section. `MEASURED_MS_PER_SEND` in
`outboxSweep.test.ts` stays at its placeholder: it guards the consistency of the
shipped defaults, and raising it to keep a test green is the one forbidden move.

## Layer 1 does not run on the schedule it declares

**Resolved 2026-09-10 (live from 12:58 CST):** layer 1's primary caller is a
Google Cloud Scheduler job ([ADR-0032](adr/0032-layer-1-runs-on-cloud-scheduler.md));
the GitHub workflow stays as a second trigger. Everything below is the
measurement that forced the move and still describes the GitHub caller's
behaviour.

The route's own comment calls layer 1 "the PRIMARY one, and genuinely
load-bearing". **Its schedule is not honoured, and we now know why.**

### The cause is this repo's own CI volume, not the cron expression

GitHub deprioritizes `schedule` against every other event on the same repository.
Measured over the workflow's whole life (791 scheduled runs, 2026-07-28 →
2026-08-31), the flush cadence tracks CI activity almost perfectly:

| period | CI runs/day | flush runs/day | steady rate |
|---|---|---|---|
| 28 Jul – 24 Aug — before the `gates` workflow existed | **0** | 8–48 | 0.41 – **2.03**/h |
| 25–26 Aug — CI arrives | 7 | 34 → 22 | 1.50 → 0.89/h |
| 27–31 Aug — CI at volume | 6–17 | **4, 3, 6, 5, 1** | **0.09 – 0.26**/h |

`main` became PR-protected on 2026-08-24 and every PR fires `gates` twice, so the
collapse is a direct consequence of this repo's own release discipline. The
2026-08-28 setlist that waited two hours for layer 3 was published on a day with
3 flush runs and 13 CI runs.

**`*/5` works when the repo is quiet.** Over 33 days its median steady rate was
0.88 runs/h, reaching 2.03 — nothing like the "never honoured" reading taken
during the collapse.

### The cadence experiment, and why it is closed

Between `2026-08-30T07:01Z` and `21:30Z` the schedule ran as `7,22,37,52` to test
whether GitHub deprioritizes *aggressive* schedules specifically. **Reverted, and
do not repeat it.** The hypothesis was wrong: the mechanism is repo busyness, not
the declared frequency, and under it asking for fewer ticks is if anything worse.
It delivered 0.19–0.34 runs/h, no better than the collapse it was meant to fix.

Two measurement lessons are worth more than the experiment was:

- **The baseline was sampled from the worst four days on record.** 0.39 runs/h
  looked like "the schedule", and the true range for the same cron was 0.09–2.03.
  A point estimate from a window chosen because it looked bad is not a baseline.
- **Delivery-% cannot compare two cadences.** Asking for a third as many ticks
  triples it arithmetically with no email arriving sooner.

`scripts/measure-cron-delivery.mjs` (pure logic in `scripts/lib/cronDelivery.mjs`,
tested in `scripts/__tests__/cronDelivery.test.ts`) is what produced the table
above. Use `--event schedule` semantics it already applies, and read the **steady
rate**, not delivery-%.

### What fixed it

An external scheduler hitting `/api/cron/flush-notifications` — Google Cloud
Scheduler, set up 2026-09-10, ADR-0032. Vercel Pro (which lifts the
one-cron-per-day Hobby limit) was the other option; rejected on cost. Scheduler
needs a planned rotation of `CRON_SECRET`, which is `Secret`-classified and
unreadable — see `docs/SECRETS.md`, whose rotation command now writes all three
stores; Pro would not have, since a `vercel.json` cron presents the env var the
route already verifies. Tracked in
[issue #25](https://github.com/FrankERP/owt-kb-v1/issues/25).

The Scheduler job: `*/5 * * * *` UTC, `GET` with the bearer in the header, 90 s
attempt deadline, **zero retries** (the next tick is five minutes away and a retry
would overlap the sweep it retries). Inspect it with
`gcloud scheduler jobs describe flush-notification-outbox --project=eloquent-figure-421401 --location=us-central1 --format="value(state,status.code,lastAttemptTime)"`
— **always with a `--format` projection**, because a bare `describe` prints the
bearer and `gcloud` logs its stdout to `~/.config/gcloud/logs/`. `status.code`
empty is a 200 on the last attempt, `-1` is never attempted (both observed 2026-09-10), `16` is a 401
(the bearer no longer matches Vercel — rotate). Measure delivery the same way as before:
`scripts/measure-cron-delivery.mjs` reads GitHub runs only, so for Scheduler read
`lastAttemptTime` or the GCP logs.

**The practical consequence:** a notice becomes due 5 minutes after it is queued,
and layer 2 (the writer's own `after()` sweep) has already run by then, so layer 1
is what must come back. With only the GitHub caller running, the median was an
hour and a bad day was half a day; with Scheduler the next tick is at most five
minutes away. Layer 3's liveness alarm is daily, so a stall shorter than that is
still invisible. The publish notice is the exception that does not depend on any
of this — it is due at commit and layer 2 catches it (§"The publish transition is
immediate").

**The mitigation above is applied.** The bearer travels
in the HEADER, never in a `?secret=` query string, where it would land in access
logs. The GitHub workflow was kept as a second, independent trigger rather than
replaced. Wiring the third consumer meant rotating `CRON_SECRET` in all three
places at once, because the stored value is unrecoverable by design —
`Sensitive` in Vercel and write-only in GitHub Secrets. Two callers on one
outbox cannot double-send (the sweep claims before it sends), but a Scheduler
tick and a late GitHub run CAN overlap and split one backlog across two sweeps
sharing the SMTP width — the workflow's `concurrency` group serialises GitHub
only against itself.

## A toggle-only PATCH queues nothing (solver v3 C1)

`PATCH /api/admin/roles/[id]` queues one outbox upsert per member in the union of
before/after assignees on every published edit — even one that changes nothing a
notice could report — and an upsert on a pending notice slides its `notifyAfter`
and clears `servedRecipients`. The flush would send nothing for such a save, but the
re-debounce would delay a notice about a real change. The «Cuenta para equidad»
switch makes such saves routine, so C1 adds one exception and nothing else:

- a PATCH that **carries `countsForFairness`** and changes nothing a notice could
  report — the date does not move; for a special, the normalized name and the time
  are unchanged (the email names a special by both); and every member in the union of
  stored and requested assignees holds the same SET of seat labels (`rolesForMember`,
  compared with the flush's own `sameSet`) — **queues no outbox notice and sends no
  push**. Revalidation still runs.
- a PATCH **without** the field queues exactly as before, a no-op save included.

The predicate is `isNoticeNeutralEdit` (`serviceMutationSideEffects.ts`). It never
reads the stored toggle — whether the value actually changed is irrelevant — so the
route needs no extra read and `ROLE_PROJECTION` is unchanged. A create never mentions
the toggle: its notices depend on seats and `published` only.

## The proposal thread — what it notifies

Released 2026-08-26. `lead_notes` / `admin_notes` became a `messages[]` thread.

**The debounced admin email now reads the THREAD, not `lead_notes`** (Child B
slice 1). `PROPOSAL_QUERY` no longer projects
`lead_notes` at all: the notice stores `before.beforeMessageCount`, the
pre-commit count of `kind == "lead_note"` messages, and the flush emails
everything appended since that index. **The legacy fields are no longer written
at all** (slice 2): the lead message route, both branches of the save route and
the `request_changes` transition have all stopped mirroring. `lead_notes` and
`admin_notes` are a FROZEN archive — nothing blanks them, nothing updates them,
and the thread is the only record of what was said.

Audience, debounce and preference key are unchanged: the same admin set resolved
at flush, the same 5–60 minute window, the same `notifPrefs.emailProposals`.

A notice minted before that cutover carries `beforeNotes` and no count. It is
classified against the thread too — against the **newest `lead_note` body**,
which is precisely what the mirror held — never dropped. Dropping would be safe
and not correct: a notice that yields no pairs contributes no pending recipients,
so `report.lost` stays 0 while a real message vanishes.

**Both directions of the conversation now reach their counterpart** (Child B
slice 3). **Released to production 2026-08-27** in `c47d30ad` (PR #10),
production alias verified by `alias` + `meta.githubCommitSha`, and the
`notificationOutbox` schema redeployed with `beforeMessageCount` in the same
delivery. They did
not before: `queueLeadNotesNotice` requires the pre-write status to be `pending`
or `changes_requested`, and production holds **13 approved proposals, 1 draft,
and zero in either reviewable status** — so before slice 3 a message posted on a
real proposal notified NOBODY, in either direction.

| Who posts | Where | Signal |
|---|---|---|
| Lead, on `pending` / `changes_requested` | thread | the debounced admin **email** AND, since N-P1 (2026-12-09), a **push to admins**, `/admin`, when the service date is today or later (the push says a message arrived, the grouped email carries the words) |
| Lead, on `approved` — **the dominant real case** | thread | **push to admins**, `/admin` |
| Lead, on `draft` | thread | since N-P1, a **push to admins**, `/admin` (service date ≥ CDMX today): admins read the thread at any status from the service card; no email (the outbox notice stays `pending`/`changes_requested` only) |
| _(the three Lead rows hold for the native app's door too: one writer, `proposalMessageCommit.ts`, W1b)_ | | |
| Admin, standalone message | thread | **push to the lead** + contributors, "Nuevo mensaje" |
| Admin, via `request_changes` / `reopen` | transition | unchanged review push, exactly one. The MCP's `review_setlist_proposal` (admin parity phase 3, ADR-0076) is the same writer (`proposalReviewCommit.ts`) and sends the same; its `approve` sends the same review push and queues the same setlist notice as «Aprobar» |
| Lead, first submission | save | unchanged `notifyProposalSubmitted` |
| Admin, from a **service card** («Mensajes», with or without a proposal; ADR-0065) | `serviceThread` | **push AND email to the service's Leads** (never the author), `/me/propose/<roleId>`; «Nuevo mensaje» / «Mensaje para tu servicio»; email gated on `emailProposals` + allowlist, redirected on Preview; nothing while the service is unpublished. Editing or deleting one's own message (`PATCH`/`DELETE …/messages/[key]`) sends nothing. The MCP's `send_service_message` / `edit_service_message` (admin parity phase 3) go through the same writer (`serviceThreadCommit.ts`) and send the same |
| Admin, the service's **«Mensaje del pastor»** (`PUT …/pastor-message`; ADR-0065, 2026-10-24) | `serviceThread.pastor_message` | the same push AND email to the Leads, worded «Mensaje del pastor», **only when it appears on an empty field** of a published service (so «Quitar» then «Agregar» sends again; one set while unpublished sends nothing, then or at publish); an edit or a clear sends nothing (the DayCard always shows the current text to the whole team). The MCP's `set_pastor_message` is the same writer |
| Proposal approval copying the leads' «Mensaje del pastor» into an EMPTY service field (`adoptProposalPastorMessage`; ADR-0087) | `serviceThread.pastor_message` | **nothing** — the leads wrote it and the approval already queues the setlist notice; the DayCard shows it. «Usar como mensaje del pastor» in the dialog goes through the PUT above and follows ITS rule (mails the leads only when it appears on an empty field of a published service) |
| Admin, editing the **«Mensaje para el equipo»** after publishing (`PUT …/team-notes`) | setlist `team_notes` | **nothing** for an edit or a clear — deliberately not the setlist PUT, whose save notifies the team. Since N-P1: when the note APPEARS (none → text) on a published, not-past service, a push «Mensaje para el equipo» to that service's participants minus the author (`notifyServiceTeamMessage`, see «Native push» below) |

**AT MOST ONE SIGNAL PER MESSAGE** (on the proposal thread — the service-card `serviceThread` row above sends both on purpose, Frank 2026-10-21, ADR-0065; and since N-P1 a Lead's message on `pending`/`changes_requested` sends both too, Frank 2026-12-09: the admins' phone must hear of a Lead's answer to «Cambios solicitados») — never both, and in one named case neither — an email or a push, never the pair. The
gate for the lead→admin push WAS `status === "approved"`; since N-P1 it is any status with the
service date ≥ CDMX today (`proposalMessageCommit.ts`), so the rule now holds only for the admin
side of the thread. Neither branch is reachable by hand in
production, so it rests on `proposalMessageRoutes.test.ts` composed with
`serviceMutationSideEffects.test.ts` — the first pins the push, the second pins
that the status handed to the outbox helper queues nothing.

Four named exceptions, all inherent and none introduced here. Three send twice:
the outbox's send-budget re-pend can re-send a joined body to an admin already
served; a status round-trip inside one 60-minute window can email a message that
was already pushed; and a re-submit fires `notifyProposalSubmitted`, which pushes
and emails admins as it always has (outside this delivery and unchanged by it).

The fourth sends **nothing**, which is why the invariant is "at most one" rather
than "exactly one". A lead posts while `pending`, so a notice is queued and no
push fires. An admin reads the thread and approves inside the 5–60 minute
debounce — the ordinary flow, since reading the message is what prompts the
approval. At flush the live status is no longer reviewable, the notice
classifies to `null`, and it is consumed. The other admins never learn the
message existed, and `report.lost` stays 0. Pre-existing and named in Child B's
plan; closing it would mean firing a push the email was meant to cover, or
widening the flush gate.

**These pushes are not debounced.** N messages, N pushes. Acceptable at this
team's volume; if it becomes noise the fix is a push debounce, not a wider email.
They also gate on a different preference axis from the email: `sendPush` reads
`notifPrefs.proposals` via `optedIn`, while the email reads `emailProposals` via
`wantsNotification`. Independent on purpose — do not "unify" them.

The debounced email's subject is **"Mensajes de la propuesta"**, not "Notas del
líder" — the thread carries admin replies and the body can be several messages
joined. `SUBJECT` feeds both the subject line and the in-body header, so that is
one constant and two visible strings. One accepted drift: the submit email's
section label stays "Notas del líder", so a member sees two names for one thread.

Three smaller behaviours worth knowing. The first two CHANGED with slice 1 and
supersede what Child A §1 named as accepted gaps:

- **A repeated identical message now queues and emails — ON THE THREAD ROUTE.**
  It used to be suppressed twice over: `queueLeadNotesNotice` compared the notes
  trimmed, and so did the flush classifier. Neither comparison is on the path a
  new message takes any more — the queue side has no "after" string to compare
  against, and the flush diffs a count against the thread. (`classifyLeadNotes`
  and its trimmed comparison still exist, and are still reached, on the
  legacy-notice arm of the sweep.) Posting `"ok"` twice inside one window sends one
  email whose body is `ok` / `ok`. An improvement, and intended: a lead repeating
  themselves is saying something.

  The legacy `leadNotes` save path still declines an unchanged note, in the
  writer rather than in the queue helper (`notesChanged` in `saveProposal`,
  `app/utils/proposalSaveCommit.ts`, the body of `POST /api/me/proposals` and of the native app's `POST /api/app/v1/proposals`, so a save from the iPhone mails exactly what one from the web does) — that predicate is now load-bearing alone,
  and it is what stops a client re-sending its one-time initializer from minting
  a bubble on every save.
- **Two messages inside one window produce one email carrying BOTH**, joined by a
  blank line, not only the newest. The debounce deliberately collapses a burst,
  and dropping the middle of a conversation is worse than a longer email. The
  bound is the window; the nominal ceiling is `PROPOSAL_MESSAGES_MAX` ×
  `PROPOSAL_NOTES_MAX` = 200 × 4000 ≈ 800 KB, which no realistic window reaches.
- A pre-deploy client that deliberately CLEARS the note textarea is ignored,
  which retires a signal that used to fire. Unchanged by slice 1.

## The MCP write tools — the same writers

P3's four MCP write tools (`edit_setlist`, `swap_assignment`, `publish_service`,
`unpublish_service`) notify exactly as `/admin` does, because they ARE the same writers. They were
released to production on 2026-09-28 (PR #106, `main` `7c65f2eb`) and proven there the same day
against two throwaway services whose only audience was Frank; the results are in MCP.md's
[P3 release record](MCP.md#release-record-p3-2026-09-28). Each admin write route keeps only
its authorization and calls an `app/utils/*Commit.ts` module, and the tool calls the same module
with the same body ([ADR-0043](adr/0043-admin-writes-delegate-to-commit-modules.md)). So the same
helpers queue the same notices from the same pre-commit `before`, under the same debounce, sweeps,
preferences, `EMAIL_ALLOWLIST` and `EMAIL_REDIRECT_TO`. Nothing else in this document changes for
an MCP write, and there is no MCP-specific notification path to operate. The per-tool audiences
are tabled in [MCP.md](MCP.md#notification-audiences-the-write-tools).

**The month tools notify nobody** (MCP P4, in production since 2026-10-20; ADR-0061). `solve_month` writes only its
private proposal record. `apply_schedule` creates every service as a draft (`published: false`)
through the roles POST's own `createRole`, so `notifyRoleAssignments` and `queueRoleNotices` send
and queue nothing, exactly as «Crear N borradores» in `/admin`; its eligibility-record PUT
notifies no one either. The team hears about those services only when an admin publishes them,
through the publish paths above.

**What the live proof could and could not show.** Email delivery was proven: every email in the
window went to Frank alone, and he confirmed the assignment, «Setlist listo» and grouped-swap emails
arrived. Push delivery could not be proven then for any path, `/admin`'s included: production had no
member with `deviceTokens` (web push was never built), so a push from `/admin` or from the MCP reached
nobody, and the push was verified only as the tool's reported audience. **Push delivery is proven since
2026-12-10** on the native iPhone app (N-P1, «Native push» below): Frank's «Probar notificación» from
TestFlight build 42.1 reached his phone, and the runtime log of that send read
`[push] test sent=1 failed=0 pruned=0` (2026-12-10 01:07Z, production). The natural notices (spec
acceptance steps 4–6: the first «Setlist listo», «Sirves mañana»/«Te toca dirigir», a D11 notice with its
tap target, and the signed-out-offline check) are confirmed as they first reach him.

**The side-effect helpers return what they queued.** So that a tool can report its audience
without re-deriving it (P3 step 2), the post-commit helpers in `serviceMutationSideEffects.ts`
return a descriptor instead of nothing:

| Helper | Returns | Describes |
|---|---|---|
| `notifyRoleAssignments` | `RoleAssignmentPushDescriptor` | the assignment push |
| `notifyRolePublished` | `RolePublishedDescriptor \| null` | the publish push and the consolidated email batch |
| `queueRoleNotices` | `RoleNoticesDescriptor \| null` | the role outbox notices |
| `queueRoleNoticesNow` | `{ descriptor: RoleNoticesDescriptor \| null; queued: boolean }` | the same notices, upserted now and awaited, no sweep (the MCP saved-service save); `queued: false` is «avisos sin confirmar» |
| `queueSetlistNotice` | `SetlistNoticeDescriptor \| null` | a setlist outbox notice |
| `queuePublishedSetlistNotices` | `PublishedSetlistNoticesDescriptor \| null` | «Setlist listo» |
| `planSetlistPush` | `SetlistPushDescriptor \| null` | the setlist push a PUT or an approval is due (`{kind: "ready" \| "changed", recipients}`, N-P1 D9) |

The rules:
- A descriptor means QUEUED, never delivered: device tokens, preferences, the allowlist and the
  redirect still apply downstream.
- Its id lists are copies, so a caller cannot change what the deferred send will read.
- An empty list means the helper ran and notified nobody. `null` means it failed silently or
  skipped.
- The helpers still never throw into the write they follow.

The admin routes ignore the return value. The MCP tools turn it into their `notifications[]`
report, worded «encolada», never «enviada». **Unpublish queues nothing and runs no sweep**, from
`/admin` or from the MCP alike (`roleUnpublishCommit.ts`).

## Native push on the iPhone (N-P1, 2026-12-09)

Spec: `docs/superpowers/specs/2026-12-09-native-push-design.md` (D1–D12, A1–A16). ADR-0091 and ADR-0054
addenda. The native app registers an FCM token per install; `sendPush` sends to those devices only (the
legacy `teamMembers.deviceTokens` leg and `/api/me/push-token` were removed in R1, 2026-12-16).

**Devices.** One private document per install, `appPushDevice.<sha256(token)>` (member, grant, origin,
platform, token, dates), written ONLY by `appPushDeviceCommit.ts` (register claims a token from another
member and replaces the same grant's older token; at most 10 per member per origin; unregister refuses another
member's device; `prunePushDevices` deletes pinned to the `_rev` read at send time, A3). Doors:
`POST|DELETE /api/app/v1/me/push-device` and `POST /api/app/v1/me/push-test` («Probar notificación», the
acceptance tool: one push to the caller's own native devices, no preference filter).

**Android channels (2026-12-26):** a push names its ministry's channel (`ANDROID_CHANNELS` in `push.ts`):
`avisos` (Alabanza), `avisos_kids`, `avisos_jovenes`, so a phone can silence one ministry alone. A build that
never made the last two shows them on the manifest's default channel, `avisos`.

**Who receives a native push** (`push.ts`, per member already opted in by `notifPrefs.<category>`):
- the member is ACTIVE (`disabled != true`);
- the device's grant is LIVE (`appGrantLive`: not revoked, this deployment's origin, refreshed within the
  refresh lifetime). A member who does not open the app for **90 days** (the refresh lifetime) stops
  receiving pushes, and the device is pruned at the next send;
- a grant revoked, lapsed or of another member, on THIS origin, prunes the device; a grant of ANOTHER origin
  (a Debug build against localhost) is skipped and never pruned (local dev writes the real dataset);
- a failed device or grant read skips native devices for that send (logged), never prunes;
- FCM `registration-token-not-registered` prunes a native device; `invalid-argument` does not (A9: every
  prune sits behind the `prune` firewall gate).
Every send that reaches FCM logs ONE line `[push] <category> sent=<n> failed=<n> pruned=<n> codes={…}` (no
token or id). The FCM leg is bounded at 10 s (`FCM_TIMEOUT_MS`; `timedOut=true` on the line).

**Production only (D6).** `sendPush` returns before Firebase on any deployment whose `VERCEL_ENV` is set and
is not `production`, after the delivery firewall. `FIREBASE_SERVICE_ACCOUNT` is on Production only
(`docs/SECRETS.md`). Kill switch: remove that variable from Production and redeploy; every push stops at
`[push] not configured` and email is untouched.

**Every push, and its audience** (category = the `notifPrefs` push key; the EMAIL key, where one is sent
too, is separate and read by `wantsNotification` — independent on purpose):

| Moment | Title | Who | Path | Category |
|---|---|---|---|---|
| Added to a service (immediate, service date ≥ today; one per member per write) | «Nuevo servicio asignado» / «Servicio actualizado» · «Te asignaron…» | the people added | `/me` | assignments |
| A service published (one per member per write, after the publish email) | the same, «Te asignaron…» | its participants | `/me` | assignments |
| Removed or moved (at the outbox flush, stage 9) | «Cambió tu participación» | the people with a `removed`/`roleChanged` line | `/me` | assignments |
| Any team change (at the flush, stage 9; one per sweep) | «Cambió el equipo» | worship admins, minus an admin who made every change | `/admin` | proposals |
| Songs appear (PUT, approval, or publish of a service with songs) | «Setlist de la semana» | everyone (`setlistPushAudience`) | `/?service=<roleId>` (`/` for N > 1) | setlist |
| Songs or their order change (at the flush, stage 9, since ADR-0106) | «Cambió el setlist» | everyone (`setlistAudiences`, read then); muted members get the aviso alone | `/?service=<roleId>` | setlist |
| Only keys, song leaders or a medley regroup changed (at the flush, stage 9) | «Cambió el setlist» | that day's participants + console (the «El setlist cambió» email audience, A4), incl. `servedRecipients` | `/?service=<roleId>` | setlist |
| «Mensaje del pastor» appears (published, not past) | «Mensaje del pastor» | participants minus the author and the leads (the leads keep their own push + email) | `/?service=<roleId>` | assignments |
| «Mensaje para el equipo» appears | «Mensaje para el equipo» | participants minus the author | `/?service=<roleId>` | assignments |
| An approval that adopts either message | folded into the approval's «Setlist de la semana» for each person who gets it | | | |
| Admin → leads, service conversation | «Nuevo mensaje» / «Mensaje para tu servicio» | the Leads | `/me/propose/<roleId>` | proposals |
| Lead → admins, proposal thread (any status, date ≥ today) | «Nuevo mensaje» | worship admins minus the author | `/admin` | proposals |
| Admin message, «Cambios solicitados», «Propuesta reabierta» | review push | the Lead + contributors | `/me/propose/<roleId>` | proposals |
| «Propuesta aprobada» | review push | the Lead + contributors | `/me` | proposals |
| New availability conflicts (after the sweep's emails) | «Conflicto de disponibilidad» | worship admins (email key `emailProposals`, push key `notifPrefs.proposals`, A6) | `/admin?panel=disponibilidad` | proposals |
| «Sirves mañana» (daily cron, AFTER its emails, D10) | unchanged; the body names the day | unchanged | `/me` | reminders |
| «Te toca dirigir» (Sundays, same step) | unchanged | unchanged | `/me/propose/<roleId>` of the lead's first such service (2026-12-23; it opened `/me`) | reminders |
| «Probar notificación» | «Prueba» | the caller's own native devices | `/me` | — |
| Jóvenes «Te toca» (after its email, N-N2) | the email's subject | the people the write adds, read now as active Jóvenes members (no email test) | `/jovenes/reunion/<token>` | jovenesAssigned |
| Jóvenes «Cambió de fecha» (after its email) | the email's subject | whoever already held a role on the old date | `/jovenes/reunion/<token>` | jovenesDates |
| Jóvenes music request or withdrawal (after its email) | the email's subject | the super-admins who are people, minus the actor | `/jovenes/reunion/<token>` | jovenesMusic |
| A Jóvenes group's class change (after its email) | the email's subject | the holder, while in that group | the class, or `/jovenes/calendario` | jovenesClasses |
| Jóvenes reminders, 14/7 days before a meeting and 7/2 before a class (daily cron's push step, D10) | the email's subject | whoever owes the part or gives the class | the meeting or class | jovenesReminders |
| A Kids Sunday published, or changed while published (`kidsSundayPush.ts`, 2026-12-21; no email) | «Te toca en Kids» / «Ya no te toca en Kids» / «Cambió tu lugar en Kids» | the people of its pairs (added, removed, or moved to another room the same day); never a draft or a past Sunday | `/kids?d=<day>` (a build that does not read `d` opens Kids) | kidsAssigned |
| A published service moves day, or a special's time or name changes (`editRole`, 2026-12-21) | «Cambió tu servicio» | who was seated and still is, minus the actor; never a draft or a past service | `/?service=<roleId>` | assignments |
| Someone deletes their own account and held upcoming seats (AD1 D4 follow-up, 2026-12-21) | «Un lugar quedó libre» (never names the person) | worship admins (`ADMIN_RECIPIENTS_QUERY`) | `/admin` | proposals |
| A publish of a service that already carries a pastor message or team note (A13, 2026-12-21) | «Mensaje del pastor» / «Mensaje para el equipo» | as when the message appears (pastor: minus the leads) | `/?service=<roleId>` | assignments |
| The liveness alarm crosses 6 h (daily cron's push step, AFTER its email, 2026-12-22) | «Los correos no están saliendo» | the ACTIVE super-admins (`ALARM_PUSH_QUERY`) | `/admin` | proposals |
| A 19:00 reminder step failed, or left emails unsent (daily cron's push step, AFTER its email, 2026-12-23) | «Fallaron recordatorios» | the ACTIVE super-admins | `/admin` | proposals |
| The destroyed-mail alarm crosses `failed >= 2` or `lost > 0` (after its email; daily cron and layer 2, 2026-12-22) | «Se perdieron correos» | the ACTIVE super-admins | `/admin` | proposals |

**A change notice says what changed (ADR-0106, 2026-12-27).** The words come from `app/utils/changeWords.ts`, with the
before and the after: «Domingo 27 dic: cambió el tono de «Fiel» de G a A.» Several changes: the push keeps whole
phrases up to 170 characters and counts the rest; the bell gets one line each (`PushPayload.detail`, stored as the
aviso's body, never sent to FCM). Titles are read by installed apps (where a tap lands, a row's colour): never reword
one. The outbox notices (setlist, seats) compare the FIRST «before» of a burst with live state; the ones sent at the
save (a moved service, Kids, Jóvenes) compare the writer's pre-commit state with what it stored.

**Jóvenes (N-N2, 2026-12-21).** Until N-N2 every Jóvenes moment was an email only: it never buzzed and never
became an aviso. Each one now ALSO goes through `sendPush` (`ministryEventPush.ts`), after its email and held to
`min(8 s, 50 s − elapsed)` in the write's `after()` (`pushBound`), or planned by the reminders' step and sent by the
cron's ONE push step. The aviso is kept with `ministry: "jovenes"` (`categoryMinistry`), so it counts on the
iPhone's Jóvenes dot and shows tagged JÓVENES in «Avisos». The push audience is the email's minus what only an email
needs (`pushRecipient`: an active member of Jóvenes, read now): a person with no address, or with the email switch
off, is still pushed. The FCM `data` carries, beside `path`: `ministry`, for a build that opens that ministry's
screens on a tap (an older build opens Alabanza); `kind`, the push category, and `title`, the notice's own title, so
the tap lands on the part that changed even when the app was closed. The test push carries no `kind`. A phone only buzzes where the app was asked for push: the iPhone and Android ask everyone in a ministry
from the build after 1.0 (`asksForNotifications`); on 1.0 a Jóvenes-only person gets the aviso but no buzz.

A move sends no email (Frank 2026-12-21: «solo push y aviso»); the outbox still classifies seat changes only.
The A13 push runs inside the publish's own `after()`, after the assignment push, with one read
(`PUBLISHED_MESSAGES_QUERY`). Not pushed: an edit or clear of either message.

**Every push runs after the response and after any email of the same moment.** Each runs inside `after()`,
under `min(8 s, 50 s − (now − committedAt))` and skipped (logged) under 2 s, so a hung FCM never costs an
email or the route's limit (D12). The reminder cron sends its pushes in one step after its emails and the
liveness alarm (D10).

**Stage 9 of the sweep** (`app/utils/outboxFlushPush.ts`, called at the END of `sweepOutbox`'s `finally`):
on every path that claimed something, it pushes only for the notices `consume()` actually deleted (a notice
whose claim failed survives and must not buzz twice), from the lines classified BEFORE the served-skip and
the email-preference filter (an email preference never silences a push or the reverse). It runs only when
the caller passes `routeDeadlineAt` (the flush route and the daily cron: start + 55 s; layer 2:
`committedAt` + 50 s), only with ≥ 4 s left, bounded by `min(8 s, remaining − 2 s)`; a skipped stage logs
and is not retried (the emails went). `routeDeadlineAt` also caps the sweep's own deadline, leaving stage 8
(the destroyed-mail alarm) its reserve (A5). The role notice carries `actors` (member ids appended at each
upsert by the five team writers) so the admin push leaves out an admin who made every change.

**Every push is also kept as an «aviso» (N-N1, 2026-12-13).** Spec
`docs/superpowers/specs/2026-12-11-member-notices-design.md`; ADR-0093, ADR-0094. `sendPush` records ONE private
`memberNotice.<uuid>` per call (title, body, path, `kind` = the category, `ministry: "worship"`, the ids the
caller passed, `origin` = this deployment's canonical origin), written ONLY by `memberNoticeCommit.ts`:
- **Before the preference filter and the Production gate, after the firewall.** A member who turned a push
  category off still gets the aviso, and a preview deployment records (under the preview origin) though it
  pushes nothing. `sendTestPush` («Probar notificación») records nothing.
- **Setlist «off» members get a silent call.** Three setlist sites drop them before `sendPush` (PUT, publish,
  approval), so `setlistAudiences` returns, per day, `{ push, muted }` and each site adds
  `sendPush(muted, "setlist", samePayload, { silent: true })` in the same `runPushBlock`: the
  aviso, never the buzz. Stage 9 does the same for a song change, which goes to that audience (ADR-0106); its other
  pushes need nothing (it passes the seated members and `optedIn` drops `off` after the record).
- **The record runs in parallel with the push, bounded at 1500 ms** (`NOTICE_RECORD_TIMEOUT_MS`); it never throws
  and never delays or drops a push. Watch for `[notice] record failed reason=timeout` after a release: a few are
  expected, a steady stream means Sanity is slow at send time and avisos are being lost.
- **Isolation exception.** Preview and a local run write the PRODUCTION dataset (as everything else does); avisos
  and read state are separated by `origin` (every read filters it; the read state's id carries an origin key), so
  a rehearsal on dev never shows on a production phone and marking read on dev never clears production's unread.
- **Switches.** Unset `MEMBER_NOTICES_RECORD` records on Vercel; `off` stops recording; a local run records only
  with `on` (`docs/SECRETS.md`). A verification run records nothing (`isDeliveryBlocked`, no extra
  `delivery_blocked` line).
- **Each push category is now a switch on the phone.** «Tu perfil» → «Notificaciones» → «Push» posts to
  `POST /api/app/v1/me/push-prefs` (only `assignments`, `proposals`, `reminders`, `setlist`; `setlist` false is
  stored as `"off"`); `GET …/me/settings` answers `pushPrefs` resolved (unset = on, `"assigned"` = on). The rows
  show as «Asignaciones y mensajes», «Setlist», «Propuestas y conversaciones», «Recordatorios», only to the people
  asked for push. A switch turned off stops the buzz only.
- **Doors.** `GET /api/app/v1/me/notices` (this origin's avisos of the last 60 days that list the caller, newest
  first, at most 50, plus `unread` per ministry), `GET …/notices/count` and `POST …/notices/read`
  (`{ids}` or `{all: true, through}`; the cursor moves forward only). Visibility is the recipient list alone, no
  ministry filter (ADR-0093). A failed read is 503, never an empty list.
- **Retention.** The daily cron prunes avisos older than 400 days (`NOTICE_KEEP_DAYS`, MA2, kept for the year-end
  summary; members still see only the last 60 days and the read state keeps its 60-day window; «Actividad» reads up
  to 150 days through `readNoticeDigests`, ADR-0093 MA2 addendum) (every origin, at most 200 a run) as its very
  last step, after `reportDestroyedMail`, only when under 50 s in, bounded to the route's 55 s; it never changes
  the cron's answer. Rollback: `scripts/cleanup-member-notices.mjs` (dry run; `--apply` only with Frank's yes; it
  now also deletes the year kept for the summary, so export first).
- **Log lines** (no ids, no text): `[notice] record skipped reason=blocked|no_origin|off|local`,
  `[notice] record failed reason=no_token|timeout|conflict|rate_limited|unavailable|rejected|error`,
  `[notice] recipients capped count=<n>` (over 300), `[notice] mark read failed reason=<kind>`,
  `[notice] pruned count=<n>`, `[notice] prune skipped reason=late`, `[notice] prune failed reason=<kind>`.

**Known gaps, recorded.**
- A2: a sweep hosted on Preview (a save on dev) can consume production's due notices; under D6 its stage 9
  pushes nothing, so those flush pushes are lost (their emails are already redirected there). Since N-N1 that
  stage 9 also records those avisos under the PREVIEW origin: production phones miss the aviso as they miss the
  push. No iOS build reads the preview origin today (Debug talks to localhost, Release to production), so those
  avisos have no reader; they only matter for a build pointed at dev. Closing A2 closes this too.
- A10: closed. The legacy route (`/api/me/push-token`, Capacitor) had no session tie; it was removed in R1
  (2026-12-16).
- A14/A16: closed by ADR-0106. A song change is pushed at the flush, so a revert inside the window says nothing and a
  burst is one push with the final result. In exchange a song change shares A2's gap above, and is
  lost with a stage 9 that ran out of time or an outbox write that failed at the save.
- A person added and removed inside one window got the immediate «Te asignaron» and no correction.

## The availability conflicts email — admins only (ADR-0079)

When someone marks a day they already serve on, the availability sweep
(`app/utils/availabilityFixCommit.ts`) records a proposal and sends ONE email per sweep that claimed
new events: «Conflictos de disponibilidad (N)», sections «Propuestas» and «Sin reemplazo», a link to
`/admin?tab=availability` (`availabilityConflictEmail.ts`, the light palette). **It never changes a
service**, so it queues no role notice; the notices go out only when an admin presses «Aplicar»,
which saves through `/admin`'s own `editRole` exactly like a hand edit (on a published service the
person removed and the person added hear about it; on a draft nobody does). An instrument or FOH
seat nobody can take is proposed as «queda vacío»; applying it notifies only the person removed. A
proposal that moves a singer up («Lead → Marisela (pasa de BGV), BGV → Lia») changes three people on
that one service, and «Aplicar» notifies the three as any hand edit would.

- **Audience:** `teamMembers` with `role` admin or super-admin, `disabled != true`, in worship
  (`WORSHIP_AUDIENCE_GROQ_FILTER`), not the system accounts (`service-account-*`,
  `member-dev-verify`), with an email, on `EMAIL_ALLOWLIST`, and with the «Propuestas» switch on
  (`wantsNotification(prefs, "proposals")`). Serial sends; `EMAIL_REDIRECT_TO` honoured.
- **Not the outbox.** The sweep sends directly, after claiming its records (`notifiedSeq` =
  `eventSeq` under `ifRevisionId`); a claimed event whose send fails is NOT retried — the claim is
  the de-duplication. The audience is read before any claim, so a failed audience read claims
  nothing.
- **Triggers:** the member's own save (`after()` on `PATCH /api/me/availability`, that member's
  conflicts only), every third tick of layer 1 (`/api/cron/flush-notifications` runs
  `availabilityTick` in `after()`, after the drain answered; a cheap seat pre-check first, so a
  tick with nothing new, nothing unemailed and nothing older than 6 hours reads three small queries
  and stops; a conflict that cannot be judged is re-checked at most every 6 hours), and «Revisar
  ahora» in the panel.
- **Only Production sends** (`fairnessRecordEnvironment`). On Preview the sweep runs dry: no
  record, no email. But «Aplicar» and «Mantener» pressed on dev write the REAL dataset, like every
  admin button there.
- **Kill switch:** `AVAILABILITY_SWEEP_DISABLED=1` (`docs/SECRETS.md`).
- **No liveness alarm.** A sweep that cannot judge (a raw Studio draft, the engine on v2, no read
  token) is visible only as «No se pudo revisar» in the panel and in the `[availability-sweep]`
  logs — an accepted cost (ADR-0079).

## «Te toca dirigir» — the Sunday reminder to leads (ADR-0080)

Every **Sunday at 19:00–19:59 CDMX** the daily cron (`/api/cron/service-reminders`, layer 3)
emails the leads of the coming week's services that still need songs —
`sendLeadSongReminders` in `app/utils/leadSongReminder.ts`. It is NOT an outbox notice: no
debounce, no claim, one direct send per lead.

- **Which services:** published (`published != false`), Monday to the next Sunday, with someone
  in Lead (`LEAD_REMINDER_SCOPE = "week"` — Saturdays six days ahead and specials on their day;
  `"sunday"` narrows it to the next Sunday's `sunday_role`).
- **Silent when** the setlist already has songs (paired `featuredSongs`/`saturdarSongs` by
  `week`, or a special's own `songs`) or the proposal is `pending` or `approved`. A draft with
  songs reads «Tu propuesta no se ha enviado»; `changes_requested` reads «Tu propuesta tiene
  cambios pedidos»; anything else «Te toca dirigir».
- **Who:** each Lead with an email, app access (`disabled != true`) and inside
  `EMAIL_ALLOWLIST` whose «Propuestas» preference resolves on (`wantsNotification`, legacy
  all-email opt-out included; the switch is shown only to admins); the co-lead is named; the
  pastor's message is included when set. Preview mail goes to `EMAIL_REDIRECT_TO`. A best-effort
  push (titled by the state, category `reminders`) goes to every lead with access of those
  services, email or not.
- **Order and budget:** sends run in parallel BEFORE the sweep; the sweep's deadline is derated
  by the time spent (`sweepOptionsAfterReminders`), losslessly. With less than
  `MIN_SWEEP_DEADLINE_MS` (25 s) left the daily sweep is skipped (`notify_daily_sweep_skipped`;
  `sweep: {error: "sweep_skipped_after_lead_reminders"}`) and layer 1 drains it. Since 2026-11-17 the
  time derated is this step's plus «Sirves mañana»'s and the Jóvenes reminders' (below). The route's JSON carries `leadReminders`
  (`{ ran: false }` on other days); Vercel logs carry `lead_reminder_run`,
  `lead_reminder_send_failed` and `lead_reminder_failed`.
- **No "already sent" marker:** a duplicated cron event sends the reminder twice (ADR-0080).
  Calling the route by hand on a Sunday with `CRON_SECRET` sends it again too.

**A service published too late for it** (2026-12-23): when the Sunday run that covers it has already gone
(`leadReminderMissed`), its Leads' copy of the publish email carries the same ask and the button to
`/me/propose/<roleId>` (`lateLeadAsks`: the reminder's own read and rule, so songs or a sent proposal ask
nothing). Same email, no second one. Only the publish email: a service CREATED already published mails
through the outbox, which does not carry it.

## «Sirves mañana» — the day-before reminder (ADR-0080, addendum of 2026-11-19)

**Every day at 19:00–19:59 CDMX** the daily cron (`/api/cron/service-reminders`, layer 3) pushes
«Sirves mañana, domingo 13 dic. ¡Prepárate!» (category `reminders`) and, since 2026-11-19, EMAILS it too —
`sendServiceEveReminders` in `app/utils/serviceEveReminder.ts`. The push alone reached nobody: 0
members had push on. Not an outbox notice: no queue, no claim, no «sent» marker.

- **Which services:** tomorrow's (CDMX) published roles (`published != false`), all three types —
  a weekend role by `week`, a special by `date`. The same `day` the push uses.
- **Who:** the five member-referencing seats (Lead, BGVs, Chorus, instruments, FOH), then each
  person with an email, app access (`disabled != true`), inside `EMAIL_ALLOWLIST` and with
  «Nuevas asignaciones» on (`wantsNotification(…, "assigned")`, legacy all-email opt-out
  included) — the preference the Jóvenes reminders ride too, so no sixth switch.
- **What:** ONE email per person, listing each of tomorrow's services they serve on in start-time
  order: the label (a special's name and time; a weekend service with the team's standing hour,
  `WEEKEND_SERVICE_TIME`), their seat(s), and the setlist's songs with their key. A weekend
  service's songs come from its paired setlist by `week`; two setlist documents for one week are
  ambiguous and show no songs (`pickUnique`). No songs → «Todavía no hay canciones en el
  setlist.». The button opens Inicio («Ensayar el setlist» when there are songs).
- **Order and budget:** after the leads' step and BEFORE the Jóvenes reminders (tomorrow is the
  nearest deadline). Waves of `SEND_CONCURRENCY`; told what the route spent, it starts no wave
  once one more `SEND_TIMEOUT_MS` would pass `EVE_STEP_DEADLINE_MS` (35 s). Its time is part of
  what derates the sweep (`eveMs` in `notify_daily_sweep_skipped`).
- **A slow wave starves the steps after it.** The deadline only stops a wave from STARTING; a
  send that hangs to its 20 s `SEND_TIMEOUT_MS` here pushes the route past the point where the
  Jóvenes step may start one, so that evening's Jóvenes reminders (logged `skipped`) are lost.
  Accepted: tomorrow's service is the nearer deadline, and a Jóvenes part is reminded twice (14 and 7
  days). On an ordinary evening a wave takes about 2.6 s.
- **An instrument or FOH slot with a person but no label** (Studio allows it) still gets the
  email, named «Instrumento» / «Cabina» (`UNLABELLED_SLOT`): the push reaches that person, so the
  email must. `serviceEveReminder.test.ts` checks the email's people equal `assignedMemberRefsQuery`'s.
- **Volume:** a weekend service seats about 10–20 people, so Friday and Saturday evenings add
  that many sends — well inside Gmail's ~500 a day.
- The route's JSON carries `eveReminders` (`services`, `planned`, `emailed`, `failed`,
  `skipped`, `elapsedMs`, or `error: "service_eve_failed"`; it never throws). Logs:
  `service_eve_run`, `service_eve_send_failed`, `service_eve_skipped`, `service_eve_failed`.
  Preview mail goes to `EMAIL_REDIRECT_TO`; Vercel runs crons on Production only.

## Jóvenes meetings — «Te toca» and the music request (ADR-0089)

A write to a Jóvenes meeting may owe two kinds of email. They are NOT outbox notices: no queue, no
debounce, no claim — a meeting names nine people at most, once.

- **Computed by the writer, pre-commit.** `ministryEventCommit.ts` builds `before` from the row it
  read at step 3 (the state its `ifRevisionId` write replaces) and `after` from the fields it
  stores, and `meetingNotices` (`ministryEventNotices.ts`, pure) says what the write owes. Nothing
  is read after the commit — the rule under «Landmines» below, for the same reason. The result
  rides in `effects.notices`; the four routes (create, PATCH, program PATCH, part PATCH) send it in
  `after()` through `sendMinistryEventNotices` (`ministryEventNotify.ts`), `maxDuration = 60`.
- **Which meetings:** for all of Jóvenes (`audience.kind == "ministry"`), `published == true`,
  dated today or later (CDMX). A group's meeting announces nothing here; a group's CLASS has its
  own emails (§"A group's classes" below).
- **«Te toca» — who:** the people the write ADDS to a seat, a part or a program line; everyone on
  the meeting when the write publishes it or moves its date; never the actor. «Cambió de fecha»
  is said only to someone who already held a role when the old date was announced: a person the
  same write adds was never told that date, so theirs is a plain «Te toca».
  At send time one read drops anyone who is not an active member of Jóvenes, has no email, is
  outside `EMAIL_ALLOWLIST`, or turned off «Nuevas asignaciones» (`wantsNotification(…,
  "assigned")`). One email per person per write, listing every role; it links
  `/jovenes/reunion/<token>`, where «Mi parte» is. Never a group, never a typed name.
- **The music request — who:** when Oración or Plática starts or stops asking for the worship team
  (`music == "alabanza"` on a live meeting), or a standing request sits on a meeting whose date
  moved: the super-admins who are people (`service-account-*` and `member-dev-verify` excluded),
  minus the actor, under «Propuestas». Today that is Frank. A withdrawal names who had asked.
- **Not sent:** a «ya no te toca» on a meeting; anything about a meeting on a delete; a note
  edited under a standing request. (A class's delete, «Recorrer» and «Cambiar con…» do mail its
  holders — below.)
- **No debounce, accepted (ADR-0089):** track ↔ alabanza mails each time; removing someone and
  adding them back mails them again; unpublish then publish announces everyone again.
- **Best-effort:** it never throws and never retries (a retry would be a second email to the
  people the first try reached). Logs: `ministry_event_notices` (`planned`, `emailed`),
  `ministry_event_notice_failed`, `ministry_event_notices_failed`. Preview mail goes to
  `EMAIL_REDIRECT_TO`; sends go through `sendEmail`, so the delivery firewall stands in front.
- **Subjects** are constants plus a date and a part's table label; a free line's typed label never
  reaches one.

## Jóvenes meetings — the reminders, 14 and 7 days ahead (ADR-0089, addendum)

**Every day at 19:00–19:59 CDMX** the daily cron (`/api/cron/service-reminders`, layer 3) runs
`sendMinistryEventReminders` (`app/utils/ministryEventReminder.ts`) after the leads' step and
before the sweep. Like «Te toca dirigir» it is NOT an outbox notice: no queue, no claim, no «sent»
marker.

- **Which meetings:** dated EXACTLY 14 and exactly 7 days after today (CDMX), for all of Jóvenes
  (`audience.kind == "ministry"`) and `published == true` — read by `readAnnouncedMeetings`
  (`ministryEventReads.ts`), the reader's one query with no person behind it. A group's meeting,
  a class or a draft reminds nobody.
- **Who, and of what** (`meetingReminders`, pure): each member who answers for a part that still
  lacks something (`partGaps`: a dinámica's description, Plática's topic and music, Oración's
  music) — «Recordatorio: falta llenar Dinámica 1 — sábado 5 de diciembre», naming only what is
  missing; and each `encargado` of a Saturday meeting where Oración or a dinámica has nobody —
  «Recordatorio: falta asignar Oración y Dinámica 2 — …». One email per person per meeting, both
  blocks in it when both apply. A filled part, a free program line, the `apoyo` seat and a
  typed-name guest get nothing.
- **Narrowed at send time** exactly as «Te toca» (`assignedAddress`, `ministryEventNotify.ts`):
  an active member of Jóvenes, with an email, inside `EMAIL_ALLOWLIST`, with «Nuevas
  asignaciones» on. Preview mail goes to `EMAIL_REDIRECT_TO` — and Vercel runs crons on
  Production only, so on `preview` the step runs only when the route is called by hand.
- **Order and budget:** sends go in waves of `SEND_CONCURRENCY`; the step is told what the route
  already spent (`spentMs`: the push, the leads' step, «Sirves mañana») and starts no wave once one more
  `SEND_TIMEOUT_MS` would pass `REMINDER_STEP_DEADLINE_MS` (35 s), which leaves the liveness
  alarm's own email its timeout inside the route's 60 s. The sweep's deadline is derated by the
  leads' step, «Sirves mañana» and this one together (`sweepOptionsAfterReminders`), and the sweep is skipped
  under the same rule when they left under 25 s
  (`sweep_skipped_after_lead_reminders` keeps its name; the log carries `leadMs`, `eveMs` and `meetingMs`).
- **No catch-up:** a day the cron does not run, a meeting published inside the 14 or 7 days, or a
  wave the deadline left out is a reminder nobody gets; a duplicated cron event sends it twice.
- The route's JSON carries `meetingReminders` (`meetings`, `planned`, `emailed`, `failed`,
  `skipped`, `elapsedMs`, or `error: "ministry_reminder_failed"` — it never throws, so the alarms
  always run and the sweep is at worst skipped for layer 1). Logs: `ministry_reminder_run`, `ministry_reminder_send_failed`,
  `ministry_reminder_skipped`, `ministry_reminder_failed`.

## Jóvenes — a group's classes (ADR-0089, addendum of 2026-11-25)

Frank asked for it for Otro Nivel; it applies to every group's classes (today only Otro Nivel has
a roster). Not outbox notices either: no queue, no debounce.

- **A change — computed by the writer, pre-commit,** like «Te toca»: `classNotices`
  (`ministryLessonNotices.ts`, pure) over the rows the write read before its commit and the same
  rows as it stores them, returned as `effects.classNotices` by create, PATCH, DELETE, «Recorrer»
  (`/shift`) and «Cambiar con…» (`/swap`); each of those five routes sends it in `after()` through
  `sendClassNotices` (`ministryEventNotify.ts`), `maxDuration = 60`. The native app's class doors (J2b,
  `/api/app/v1/jovenes/classes/**` and J2a's meeting DELETE) call the same writers and send the same
  `effects.classNotices` in `after()` on success, so a class saved from the iPhone mails exactly what the web's
  would; «Nuevo libro» stays quiet there too (`announce: false`) and «Hecho» changes no seat.
- **Which classes:** a valid lesson on a one-group meeting, not «No hubo clase», `published ==
  true`, today or later (CDMX). A draft, a gap row, a past class owe nothing.
- **Who:** the member ids in the class's seats whose class the write gave, took away, or moved
  (date, hour, place, title, roster). ONE email per person per write, listing every class of
  theirs it touched (a «Recorrer» of ten classes: one per responsable). Never the actor, never a
  typed name («Todos»). «Hecho» and notes owe nothing. «Nuevo libro» sends `announce: false` on
  its creates and announces nothing.
- **Narrowed at send time** by `assignedAddress` (as «Te toca») AND to people who are, read now,
  in the class's group. Subjects: «Te toca dar la clase — <día>», «Ya no te toca dar la clase —
  <día>», «Cambió tu rol de clases — <grupo>»; a class's title is typed text and stays in the body.
- **The reminder:** the daily cron's Jóvenes step (`sendMinistryEventReminders`) also reminds
  whoever gives a class dated EXACTLY 7 and 2 days ahead — «Falta una semana para tu clase — <día>»,
  «Faltan dos días para tu clase — <día>», with the class's notes. It reads Jóvenes' people
  (`JOVENES_PEOPLE_QUERY`) and then each one's OWN member read (`readMinistryEvents`, six at a
  time) — never a no-person read of a group (ADR-0081). The class reads start only AFTER every
  meeting reminder went out, and stop between rounds once one more send timeout would pass
  `REMINDER_STEP_DEADLINE_MS` (`ministry_class_reminder_cut`, with how many people were left
  unread); their emails go in the same kind of waves under the same deadline. So neither a slow
  nor a failed class read (`ministry_class_reminder_failed`) can cost a meeting reminder. The
  route's `meetingReminders` carries `classes` (how many of `planned` are class reminders).
- **A past class moved forward** (a «Recorrer» from last Sunday) is a change for its holder, not
  a new assignment; one moved into the past is a change too. Past on both sides owes nothing.
- Logs: `ministry_class_notices` (`planned`, `emailed`), `ministry_class_notice_failed`,
  `ministry_class_notices_failed`, `ministry_class_reminder_cut`.

## The liveness alarm

The daily cron reports the oldest `firstQueuedAt` across notices in **either**
status — `pending` *and* `sending`, because one stuck mid-fan-out sits in
`sending`. Past `NOTIFY_STALE_ALERT_HOURS` (6) it logs a structured error **and
emails the super-admins**.

The email is the whole mitigation, not belt-and-braces: this repo has no log
drain and Vercel Hobby offers no alerting, so a `console.error` in a daily cron
has no consumer.

**Its copy is now slightly ahead of the measurement, and worth watching.** It
tells the reader the workflow is probably stopped, disabled, or missing its
secret. `STALE_ALERT_HOURS` is 6 and the measured p90 interval is 8.6 h, so the
alarm can fire on lateness that is merely ordinary. Bounded — the alarm rides the
daily cron, so at most one mail a day — but if issue #25's experiment makes
delivery worse, this is the noise that grows.

**Both alarms also push (2026-12-22).** They were the last Alabanza moments that only mailed (Frank 2026-12-22:
the email-only ones should push too). A push is the second channel for exactly the morning these alarms describe:
mail is not moving. Each pushes to the ACTIVE super-admins (`ALARM_PUSH_QUERY`; the email keeps disabled ones,
`sendPush` could not reach them anyway), category `proposals` like every admin-only push, so no new phone switch
and no app build, and it is kept as an aviso. The push follows the alarm's `crossed`, not `alerted`: a crossed
threshold whose email reached nobody, or whose email read threw, still buzzes. The liveness alarm's push is planned
into the cron's ONE push step (`runReminderPushStep`, D10), never before the sweep; the destroyed-mail alarm's runs
right after its email, under `min(8 s, deadline − now)`, skipped under 2 s (`alarmPushBound`; the cron's deadline is
its start + 55 s, layer 2's the write's `committedAt` + 50 s). Logs: `notify_alarm_push_skipped`,
`notify_alarm_push_failed`, `notify_alarm_push_timeout`. Production only, like every push.

**It measures before the sweep runs, deliberately.** Measuring after would read
an outbox the sweep had just emptied and report healthy — which is exactly the
"layer 1 is dead" scenario it exists to catch. If you ever reorder that, the
alarm stops working while continuing to look fine.

### The daily reminders' alarm (2026-12-23)

`reportReminderFailures()` is the third alarm in the same file: the 19:00 reminders («Te toca dirigir»,
«Sirves mañana», Jóvenes) used to report a failure only in the cron's JSON. When a step answers `error`,
`failed > 0` or `skipped > 0` (or the Jóvenes one could not read every class, `classesError`), it mails the
super-admins which one and that nothing is retried (ADR-0080: no «sent» marker), bounded to the route's 50 s;
its push rides the cron's one push step. A step that did not run or had nobody to write to is silent. It
runs right after the liveness alarm. **Not covered: the cron not running at all.** Seeing that needs a stored
record of the last run, and no document holds one.

### The destroyed-mail alarm, and why it runs the other way round

`reportDestroyedMail()` is the second alarm in `outboxLiveness.ts`, and it runs
**after** the sweep — the opposite order, for the opposite reason. The liveness
alarm asks *"is mail still moving?"*; this one asks *"did this sweep just destroy
mail?"*, so it has nothing to measure until the sweep has run. Past zero on
`failed + lost + skipped` it logs `notify_sweep_destroyed`; past `failed >= 2` or
`lost > 0` it also emails the super-admins, reusing the same audience resolution.

**The log and the email have different thresholds on purpose.** All three classes
are destroyed mail and all three are logged. Only two of them are worth waking
someone: layer 1 already reasoned this out and wrote it down — red at `failed >= 2`
because going red on one recurs on every sweep carrying a notice for that member,
and `skipped` a warning only because a narrowed `EMAIL_ALLOWLIST`, or a member
whose `email` is simply empty (the schema permits it), is an expected state.
Mailing on those would put a chronic data condition on the channel this alarm
calls its whole mitigation. `skipped` still appears in the body when the mail goes
out for another reason. **All three count**, because
all three are consumed and never retried: `failed` was refused by the mail server,
`skipped` never had a usable address to try — the shape a narrowed
`EMAIL_ALLOWLIST` takes — and `lost` was discarded by the send budget.

It exists because **layer 3 had no reporter at all.** Layer 1 curls its route
from a GitHub workflow that reads the report and goes red on `failed >= 2` or
`lost > 0`. The daily cron calls the same sweep and returns the same report to
Vercel's scheduler, which reads nothing — so a layer-3 sweep that destroyed every
send looked exactly like one that delivered everything. Since consumption is
unconditional on send outcome (ADR-0026), nothing else would ever have said so.

**A log line does not close this, and that is measured rather than assumed.** On
2026-08-28 a published setlist was swept by layer 3 at 01:00Z and whether its
seven emails arrived could not be established afterwards: Hobby retains about an
hour of runtime logs and the API refuses older windows outright. Delivery was
confirmed by asking a member. Only something that leaves the request counts.

It cannot cover a dead transport — the alert then fails the way the sends did and
says so through `alerted: false`. Two corrections to the obvious reading, both of
which have been got backwards here before:

- **Layer 1 does cover a dead transport.** It produces `failed >= 2` on any sweep
  carrying two recipients, which is layer 1's red gate. The case is unobserved
  only when layer 1 is down as well — a compound failure, not a plain one.
- **The backlog alarm may not cover it, and the discriminator is batch size, not
  how the transport died.** A batch that fits in one send wave
  (`SEND_CONCURRENCY` = 8) is consumed whole with nothing re-pended, so no
  backlog forms and the 6 h alarm never fires. The seven-recipient publish that
  motivated this alarm is exactly that shape. Only a batch wider than one wave
  leaves a tail behind.

**Layer 2 raises the same alarm, and the reason it could is worth keeping.**
`commitUpserts` now keeps its sweep report and passes it to `reportDestroyedMail`
like the daily cron does — same function, same thresholds, no new state.

Issue #20 had assumed layer 2 needed a *different* shape, because it fires on
every mutation and a derated sweep hitting its send budget mid-session is
ordinary. **That premise was false**, and checking it is what made the change one
line: budget exhaustion moves `unserved` only, and those recipients are
**re-pended, not consumed** (`partitionClaimed`). It touches neither `failed` nor
`lost`, so the gate cannot fire on it. Ordinary editing is silent.

What can happen: during a genuine transport refusal, layer 2 fires **once per
`commitUpserts`** — not once per admin action, not once per document, and not
quite once per request either. Most routes call one `queue*` helper once, but
`api/admin/roles/swap` loops
`queueRoleNotices` over each affected destination role, so a two-role swap
evaluates the alarm twice; and a month generation is one request per service. So a
long session under a real outage could send several alerts. That is correct — it
means mail is being destroyed repeatedly. If the transport is dead outright the
alert fails the same way the sends did and reports `alerted: false`.

**Accepted, not solved:** the alarm's sends are serial and bounded only by
`SEND_TIMEOUT_MS` (20 s each), appended to a sweep that already derated its clock
because the write route has spent part of its own `maxDuration`. With two
super-admins and a refusing transport, the function can be killed before the
alert leaves — the alert is least likely to arrive in exactly the case it exists
for. Layer 3 carries the same shape and accepted it. Nothing is wedged when it
happens: stage 8 has already completed, so no claim is orphaned.

**The alert names which sweep sent it** (`El barrido diario` / `Un barrido tras
una edición`). That is load-bearing, not cosmetic: the body tells the reader to
search the logs within the hour, and pointing at the wrong sweep spends that hour
on the wrong window.

Two tests pin this together, and neither is sufficient alone.
`serviceMutationSideEffects.test.ts` mocks the sweep, so it pins the **gate**:
given `failed: 0, lost: 0`, layer 2 sends nothing. `outboxSweep.test.ts`'s "stops
sending at the wall-clock budget and re-pends instead of consuming" runs the real
sweep and pins the **premise**: at `sendBudgetMs: 0`, both `lost` and `failed` are
0. If either fails, the reasoning above has broken and #20's original design
applies after all.

## Operating it

**Is layer 1 alive?**

```bash
gh run list --workflow="Flush notification outbox" --limit 5
gcloud scheduler jobs describe flush-notification-outbox --project=eloquent-figure-421401 --location=us-central1 --format="value(state,status.code,lastAttemptTime)"
```

**Force a sweep now:**

```bash
gh workflow run "Flush notification outbox"
```

A healthy run prints `HTTP 200` and a report like
`{"rounds":1,"claimed":0,"emailed":0,"consumed":0,"deferred":0,"unserved":0,"repended":0,"lost":0,"failed":0,"skipped":0}` — `rounds` FIRST, which is the shape `aggregateFlushReports` builds; the order with `rounds` last comes only from the empty-drain branch, which `drainOutbox` cannot reach. The workflow
asserts the status code explicitly rather than relying on `curl --fail`, which
ignores 3xx — see the landmine below.

**A red run does not always mean the cron is broken.** Two conditions fail the job,
and they are different failures:

- **`lost > 0`** — recipients were claimed, never reached, and their notices were
  **consumed anyway**. Permanently deleted, and the send was never attempted.
- **`failed >= 2`** — sends that WERE attempted and did not succeed. Their notices
  are consumed too, because `sendOne` marks a recipient attempted before awaiting
  and that is what makes the contract at-most-once, so `lost` cannot see them.
  **Red starts at two, not one:** a single failure is usually one undeliverable
  address, and a member with a permanently bad address must never be able to hold
  the alarm red forever. Two or more is the wave shape — `SEND_CONCURRENCY` is 8
  and Gmail throttles per ACCOUNT, so a throttle arrives as a cluster. One
  failure emits a warning instead.

Healthy, and not failures: `unserved > 0` with `repended > 0` — the send budget
stopped early and those recipients wait for the next sweep (declared
declared `*/5`, delivered far less when CI is busy — see §"Layer 1 does not run on the schedule it declares"). `deferred > 0` — work left *unclaimed* for the next
sweep. `skipped > 0` — a recipient with no address or blocked by
`EMAIL_ALLOWLIST`; a warning, since a deliberately narrowed allowlist makes it the
expected state.

**All three gates fail OPEN on an absent field**, so rolling the route back to a
build without `failed`/`skipped` disarms them silently. That is deliberate — it
survives a deploy skew — but it means the gate is only as live as the deployment.

**Is the mail path healthy, and where is its time going?**

```bash
gh workflow run "Probe the SMTP path"
```

Connects, greets, authenticates, asks about a recipient, quits — **no mail sent**
— and reports per-command timings, so "sending is slow" becomes a statement about
which SMTP phase is slow. Reachability from a laptop proves nothing; this measures
Vercel's egress, which is the only path that matters. Inputs:

| input | meaning |
|---|---|
| `to` | whose address `RCPT TO` asks about. Blank = our own mailbox (LOCAL, no callout). An external address tests whether Exim calls out to their MTA |
| `repeat` | readings to take, 1–5, so a figure has variance behind it |
| `data` | `1` submits a REAL message and times `DATA` — the only option that sends anything. Refused for every recipient but our own sending mailbox |
| `bytes` | body padding for a `data` run; scan cost tracks size, so compare `0` against `20000` |

It also reports `redirectTo`, which is the only way to see whether
`EMAIL_REDIRECT_TO` is quietly diverting the whole team's mail.

**Put back notices a lossy flush spent.** After a sweep reports `lost > 0` (not
merely `unserved > 0` — unserved with `repended > 0` is retried automatically),
those notifications are gone; this re-queues them for the affected services:

```bash
npx tsx --env-file=.env.local scripts/requeue-role-notices.mjs <roleId> [<roleId>…]
```

Dry run by default — add `--apply` to write, `--now` to skip the debounce. **Run
it with `tsx`, not bare `node`:** it imports the real `queueRoleNotices` helpers so
a notice minted here cannot drift in shape from one minted by a save, and those
modules use extensionless specifiers Node's ESM loader refuses. Members already
notified will receive a duplicate — that is usually the right trade against
someone never being told they serve.

**Put back the notices of an EDIT that never queued** with `--before`, which
supplies the pre-edit snapshot the writer would have taken (added 2026-09-02,
when a ten-member Saturday edit queued nothing — see "Landmines"). Without it the
script only enumerates the members currently stored on the service, all with an
empty snapshot, which is right for a lost publish and wrong for an edit: a member
the edit REMOVED is not stored any more and is never named, and a member whose
seat CHANGED would be re-introduced as newly assigned instead of told they moved.

```bash
npx tsx --env-file=.env.local scripts/requeue-role-notices.mjs <roleId> \
  --before <removedMemberId>=Líder --before <movedMemberId>=Líder \
  --only <movedMemberId>,<addedMemberId> --apply
```

`--only` names the members the edit touched; without it every member still
stored on the service is queued, and the ones the edit left alone — who would
net out to silence in a real save — get a duplicate of their publish email.
`--before` members are always queued. One role id per invocation with either
flag. The labels are `rolesForMember`'s strings — `Líder`, `BGV`, `Coro`, an
instrument name, an FOH role — copied verbatim into the snapshot, and the flush
classifies them against live state exactly as it would a real save:
`Líder → (absent)` is "Ya no participas", `Líder → BGV` is a role change, and a
member named with the seat they still hold nets out to silence.

**Put back a destroyed setlist notice** the same way:

```bash
npx tsx --env-file=.env.local scripts/requeue-setlist-notice.mjs <roleId> --apply --now
```

Uses an empty `beforeSongs` snapshot so every participant gets "Setlist listo".
Members already notified will receive a duplicate.

**Inspect the outbox** (Studio → the read-only *Cola de avisos* pane, or GROQ):

```groq
*[_type == "notificationOutbox"] | order(firstQueuedAt asc) {
  _id, kind, subjectKey, serviceDate, status, firstQueuedAt, notifyAfter, deadline
}
```

Nothing accumulates in normal operation — every claimed notice is consumed in the
sweep that claimed it. A backlog means layer 1 has stopped.

**Pruning is safe.** `notificationOutbox` is delete-only in the Studio by policy;
an entry is a debounce record, not a ledger. Deleting one loses at most one
pending notification.

## Configuration

| Name | Default | Meaning |
|---|---|---|
| `NOTIFY_DEBOUNCE_MINUTES` | 15 | Quiet period before a subject flushes. **Production and Preview run `5` since 2026-09-10.** Measured over the outbox's first six weeks (Sanity transaction history, 2026-07-28 → 09-10: 74 app edits on 32 services/proposals): a 15-minute window collapsed 9 bursts into 59 notices, a 5-minute one would have produced 63 — four more emails in six weeks, every notice ten minutes sooner. Only four bursts ever spanned more than five minutes, three of them on proposals, whose thread does not collapse anyway. Delivery is now the debounce plus up to one Scheduler tick: 5–10 min after the last edit. **This does not govern the publish transition**, which sets its own `debounceMs: 0` and sends in-request — ADR-0037 |
| `NOTIFY_MAX_WINDOW_MINUTES` | 60 | Hard ceiling from first queue; defeats starvation |
| `NOTIFY_CLAIM_TTL_MINUTES` | 5 | Lease on a claimed notice; expiry makes it due again |
| `NOTIFY_SEND_BUDGET_MS` | 40000 | Wall-clock bound on the send loop |
| `NOTIFY_FLUSH_EMAIL_LIMIT` | 40 | Max recipients per sweep. **Production runs the default, 40**, since 2026-08-27 — it sat at `2` for three weeks against the old cPanel sender and was raised with `SEND_CONCURRENCY`. See `SECRETS.md` for the coupling |
| `NOTIFY_STALE_ALERT_HOURS` | 6 | Oldest age that trips the alarm |

All have code defaults and are validated (empty, non-numeric, zero and negative
all fall back). `CRON_SECRET` and `APP_BASE_URL` are covered in `SECRETS.md`.

## Landmines

Things that are counter-intuitive and were each a real defect at some point.

- **Same-day special sets notify per document.** Six camp sets are six `special_role`
  documents; a member seated in five Saturday sets gets up to five assignment notices
  (debounced per the outbox rules). The day-before reminder is grouped: one push (`array::unique`)
  and one «Sirves mañana» email naming every set. Grouping the assignment notices is not built.
- **Outbox ids are HEX digests, and the alphabet is the point.** Sanity's id
  grammar is `a-zA-Z0-9._-` with no dot-separated segment starting in `-`.
  `outboxId` originally digested the subject to base64url, whose alphabet
  includes `-`, so one subject in 64 produced a segment Sanity rejects. A role's
  notices go out in ONE transaction, so that one subject took every notice for
  the service with it: on 2026-09-02 a ten-member Saturday edit queued nothing,
  the writer logged `Invalid document ID "outbox.role.-gAm0…": invalid element`
  once per save, and three affected members were never told. Hex cannot produce
  the character; `outboxNotice.test.ts` sweeps thousands of subjects for the
  segment rule. Do not "shorten" the id back to a denser alphabet.
- **Never compare raw `medley_tag` values.** `normalizeMedleyTags` mints a fresh
  tag for every group on every editor write, so tag equality reports a change
  whenever any unrelated song moves. Snapshots store the **partition** — the
  index of the contiguous run — and a one-song run normalises to `null`.
- **A worship night's setlist snapshot rows may carry `leads`.** `OutboxSongRow.leads`
  is a sorted array of member ids, ABSENT (never `[]`) when the song has no leader, so a
  snapshot taken before leaders existed compares byte-identical against a leaderless live
  row. A leader-only change — no song added, removed, re-keyed or reordered — is still a
  setlist change and is emailed like any other: `outboxClassify.ts`'s `sameSongs` compares
  `leadsKey` alongside `ref`/`key`/`group`. The email table names each song's leaders but
  does not flag which song's leader changed — the row simply reflects the live state. Names
  are resolved in the sweep's read stage, before `sendStartedAt` starts the budget clock, the
  same stage that resolves song titles; the read is best-effort, so a failure costs the email
  its leader names, never its send. **Release-window hazard:** production's OLD setlist
  writers rebuild `songs` without `leads` and its OLD sweep drops `leads` on both sides of its
  comparison, so between the push to `preview` and the merge to `main`, a save made through
  production wipes leaders assigned on dev, and a leader-only change made on dev is consumed
  with no email once production reads it. See ADR-0036. Assign song leaders only after this
  delivery has reached production. The same hazard outlives the release window on an admin
  browser tab loaded before the deploy: its old `SetlistEditor` sends rows with no `leadIds`,
  which the new setlist PUT stores as leaderless — reload `/admin` (and the phone app) after
  the deploy before editing a worship night's setlist.
- **`before` is captured pre-commit and threaded into `after()`.** Reading live
  state inside `after()` returns post-write state, making `before == after` for
  every notice — a system that silently sends nothing while passing its tests.
  A regression guard in `roleWriteRoutes.test.ts` mutates the store on commit and
  fails if the capture ever moves.
- **The claim is `Patch.commit()`, never `Transaction.commit()`** — the latter
  returns no `_rev` to assert at consume time. The consume is a
  revision-asserting no-op patch plus the delete in one transaction, because
  `delete()` takes no precondition.
- **A deleted role notifies only members whose before-snapshot is non-empty.**
  Otherwise creating a published service and deleting it minutes later mails
  every assignee about a service they were never told existed.
- **`/api/cron/*` must stay excluded from the session middleware.** It was not,
  and both cron routes 307'd to the sign-in page — including the pre-existing
  daily cron, which had been redirecting rather than running. The routes
  authenticate themselves with `CRON_SECRET`; session gating is the wrong gate
  for a machine caller. `routeMatcher.test.ts` enumerates every route off disk
  and pins exactly which are ungated.
- **The flush workflow asserts HTTP 200 explicitly.** `curl --fail` treats only
  4xx/5xx as errors, so the 307 above passed it — the job reported green on every
  run while the sweep never executed once. Layer 1's only failure signal is
  red-vs-green, so a green that means nothing is the worst failure it can have.
- **The email palette is light and deliberately not `brand.css`.** Five attempts
  to hold a dark palette against Outlook for Mac failed; see spec §6 for the full
  table. Client dark-mode transforms assume email is light, and there is no
  reliable hook to win from the sending side.
- **Unpublishing does not notify, and a date move does not notify.** Both are
  deliberate; see spec §1 and §4.
- **Concurrency does not help. Tested twice, and it makes things worse.**
  2026-08-07, ten messages in flight to ten DIFFERENT gmail addresses:
  `sendMs: 20020`, `emailed: 2`, and eight `SMTP send timed out after 20000ms`.
  In twenty seconds with ten connections open the server accepted **two** —
  the same rate it manages serially. The server serializes acceptance for remote
  recipients, so concurrency bought no throughput while turning would-be successes
  into destroyed notices (stage 8 consumes regardless). Recorded as **ADR-0013**.
  **REVERSED 2026-08-27:** that measured THAT server, and it is retired —
  `SEND_CONCURRENCY` is now **8** with the Gmail sender, which is the retirement
  condition ADR-0013 named for itself. **The rule it set still binds:** this value
  answers to measurement, not to reasoning, and the 8 currently rests on a report
  rather than a probe. Do not re-raise or re-lower it on the argument that
  parallelism "should" or "shouldn't" help — run
  `scripts/measure-send-budget.mjs`.
- **That made the grouped monthly email undeliverable by tuning this codebase —
  and the sender move is what changed it.** ~20 recipients × ~14 s is far past the hosting function's 60 s
  ceiling at any concurrency and any cap. Two remedies were named at the time —
  fixing the ~14 s remote accept on the mail server, or re-pending notices the
  sweep never attempted. **Neither is what happened, and the record of both
  matters now:** the server was retired for Gmail (ADR-0025), where a wave costs
  ~2 605 ms and ~20 recipients fit; and re-pending was designed three times,
  adversarially reviewed three times and **rejected** (ADR-0026). Do not revive
  the second from this paragraph — it is kept for the reasoning, not the plan.
- **HISTORICAL (sender retired 2026-08-27).** Remote recipients cost ~14 s to
  ACCEPT while local ones cost 67 ms — the whole problem, and server-side, which
  is precisely why the fix was to change senders rather than tune this repo. Kept
  as the measurement that justified ADR-0025. Measured 2026-08-07 with
  `/api/cron/smtp-probe` (the *Probe the SMTP path* workflow): to a LOCAL
  recipient the entire SMTP conversation — connect, TLS, `EHLO`, `AUTH`,
  `MAIL FROM`, `RCPT TO`, `DATA` and a 20 KB body — completes in **under 600 ms**,
  with the body accepted in 67 ms. `RCPT TO` for an external address is equally
  fast (~35 ms), so it is not recipient callout verification. Yet a real send to
  an external recipient measured **`msPerSend` 14 413 ms** across two successful
  sends. Accepting for remote delivery is the only step left, which points at the
  server delivering synchronously rather than queueing. Ask the host why
  `cp1-dal1.bioxnet.com` takes fourteen seconds to accept a remote message when a
  local one takes 67 ms — everything on this page downstream of that number gets
  easier the moment it comes down.
- **The load that matters is a MONTHLY ROLE PUBLISH, and grouping is the
  requirement — not a nicety.** A month's services are generated and published
  together, so one sweep owes every affected member ONE email covering every
  service they serve that month. August 2026 is 7 services and 88 seats over
  ~20 people. Stage 6 groups what stage 3 claimed, so grouping only happens for
  recipients served in the SAME sweep — which makes
  `NOTIFY_FLUSH_EMAIL_LIMIT` a product setting, not just a safety valve: below
  the month's distinct-recipient count the fan-out fragments into per-service
  singles. (Singles are correct for **setlist** notices, which are published one
  service at a time. They are wrong for a role publish.) The consequence is that
  serial sends are not merely slow but unusable, and
  `ceil(recipients / SEND_CONCURRENCY) × ms_per_send < NOTIFY_SEND_BUDGET_MS` is
  the inequality the design actually has to satisfy — §1's version assumes
  concurrency of one.
- **A batch larger than the budget is re-pended, not destroyed.** Stage 8
  consumes only notices whose every intended recipient was attempted. Recipients
  the send stage never reached stay on a re-pended notice (`repended` in the
  sweep report) with `servedRecipients` recording who was already attempted, so
  the next sweep emails **new** people instead of retrying the first two.
  A writer re-queue on the same subject **clears** that list — a later edit is a
  new change. The GitHub workflow fails only on `lost > 0`. Failed sends still
  count as attempted (no retry for bad addresses — ADR-0026).
- **The rehearsal harness distorts the thing it measures.** `EMAIL_REDIRECT_TO`
  points every message at ONE address, so a fan-out that would have gone to 17
  domains becomes 17 messages to one — and the big providers throttle exactly
  that. The 2026-08-07 rehearsal at 8-wide concurrency returned 16 timeouts and
  zero deliveries, which is strong evidence about one-domain bursts and weak
  evidence about the real case. Use the redirect to prove *safety* and *shape*;
  do not read throughput off it.
- **The send cost is in the MESSAGE, not the connection — measured, not assumed.**
  `/api/cron/smtp-probe` (the *Probe the SMTP path* workflow; it sends no mail
  except on the explicit `data: 1` path, which submits only to our own mailbox)
  reported `coldMs:428, warmMs:328, secondColdMs:200` from production on
  2026-08-07: TCP, TLS, greeting and AUTH together cost under half a second,
  against a whole send of ~13.4 s. So pooling is not what makes a batch fast —
  setup is already cheap. **This is where the reasoning went wrong at the time:**
  "therefore `maxConnections: 1` is the ceiling, so widen it" seemed to follow and
  did not, because the server serializes acceptance regardless. See the
  concurrency landmine above; that conclusion was tested twice and refuted twice.
  Before drawing conclusions from a slow sweep, run the probe — reachability from
  a laptop says nothing about Vercel's egress, and that confusion cost a day.
- **`sendEmail` must resolve within `SEND_TIMEOUT_MS` (20 s), on every path.**
  Nodemailer's own defaults are connection 120 s, greeting 30 s and socket 600 s
  — each at or past the hosting route's `maxDuration = 60` — so a mail server
  that accepts the connection and then stops answering does not fail the send, it
  hangs the whole invocation until the platform kills it. `email.ts` overrides all
  three and additionally races the conversation, because `socketTimeout` bounds
  *inactivity*, not total duration. A timed-out send does **not** tear down the
  pool — `socketTimeout` equals `SEND_TIMEOUT_MS`, so nodemailer destroys that one
  connection and dials a replacement at the same moment we abandon it, which is
  reclamation at the right granularity. (An earlier version closed the whole
  transport. That was defensible at `maxConnections: 1` and became friendly fire
  the moment sends could run alongside each other.) The ceiling is 20 s rather
  than 15 s because a typical send measured 14.4 s: at 15 s a merely
  slower-than-average send was killed, and a killed send is a notification
  destroyed.
- **The send stage answers to two clocks, and the second one is not a budget.**
  `NOTIFY_SEND_BUDGET_MS` deliberately starts at the first send and is never
  charged for the read phase — correct for spec §1's inequality, and not a bound
  on staying alive. `SWEEP_DEADLINE_MS` (45 s, measured from the top of the
  sweep) is the reserve that keeps stage 8 reachable. Without it, reads plus a
  full send budget reach `maxDuration` on their own, the process dies before it
  consumes what it claimed, the 5-minute lease re-offers the identical batch, and
  the next sweep dies in the same place. **This is not theoretical: it is what
  happened.** On 2026-08-06 sends began stalling mid-conversation; 28 claimed
  notices sat in `status:"sending"` for over a day, every flush run timed out at
  60 s, and the team received nothing. `notify_sweep_send_budget_exhausted` now
  carries `stoppedBy`, which names which clock stopped the stage — `sweep_deadline`
  means the read phase is crowding out the sends.

## Verifying the templates

Renders all twenty-three templates (the eight Jóvenes ones, classes included), asserts the email-client constraints, and writes
previews plus `.eml` files:

```bash
PREVIEW_EMAILS=1 npx vitest run app/utils/__tests__/emailTemplateGallery.test.ts
```

Open a `.eml` in a mail client to check real rendering — it goes through the same
pipeline a received message does, with no SMTP credentials and nothing sent.

## Still open

- **A throttled wave is still DESTROYED — but it is no longer silent** (fixed
  2026-08-28). `sendOne` records a recipient as ATTEMPTED before awaiting, so a
  failed send discharges its notice exactly like a successful one: consumed,
  `lost` 0, `unserved` 0. That contract is unchanged, and **the question is now
  closed rather than open**: re-pending what was attempted was designed in three
  revisions, reviewed adversarially in three rounds, and rejected — see
  [ADR-0026](adr/0026-failed-sends-are-not-re-pended.md) for the two nodemailer
  facts and the one Gmail behaviour that killed it, and for what a correct
  implementation would actually require.
  What changed is visibility. The report now carries **`failed`** (attempted, not
  delivered) and **`skipped`** (discharged with no attempt at all — no member, no
  address, or blocked by `EMAIL_ALLOWLIST`, which previously logged nothing
  whatsoever). The flush workflow goes **red on `failed >= 2`** — the wave shape —
  **warns at 1**, since a single failure is usually one undeliverable address and
  a member with a permanently bad address must not hold the alarm red, and
  **warns on `skipped`**, since a deliberately narrowed allowlist makes that the
  expected state.

  **What is NOT mitigated, despite an option that looks like it is.** The pooled
  transport carries `rateDelta`/`rateLimit`, but that is a sustained-rate cap and
  **not a brake on the burst**: nodemailer opens a connection whenever a message
  is queued and the pool is under `maxConnections`, with no rate check on that
  path, and it consults the rate limiter only after a send SUCCEEDS — so the
  error path a provider throttle takes bypasses it entirely. Verified against the
  installed library source, not its docs. The levers that would actually brake a
  wave are `SEND_CONCURRENCY` itself and pacing between waves in stage 7, and
  neither is in place.


- **The send-budget inequality — CLOSED 2026-08-27, kept here for the rule at the
  end.** Spec §1 requires
  `ms_per_send × NOTIFY_FLUSH_EMAIL_LIMIT < NOTIFY_SEND_BUDGET_MS`. The 14 413 ms
  `ms_per_send` that forced `NOTIFY_FLUSH_EMAIL_LIMIT = 2` was the OLD cPanel
  sender; retiring it for Gmail (ADR-0025) brought the measured cost to ~372 ms,
  and the cap went back to 40 with `SEND_CONCURRENCY = 8`. A whole fan-out now
  fits one sweep, so the multi-sweep setlist delivery this bullet described is no
  longer the normal path. **Raising `MEASURED_MS_PER_SEND` to make the guard green
  remains the one forbidden move**, and that part is not closed.
- **Outlook on Windows is untested.** macOS Outlook is WebKit, so the Word-engine
  question spec §6 raises — `border-radius` and `padding` on the key pills — is
  unanswered. Expected degradation is cosmetic: squared chips, tighter padding.
- **A weekend setlist saved before its role exists never notifies.** Rare and
  accepted; see spec §11.
