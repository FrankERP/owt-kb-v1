# ADR-0100: Google Cloud watches production from outside

**Date:** 2026-12-26 · **Status:** Accepted

## Context

Every alarm the app had runs inside the app, so none can say «the app is down», nor «the nightly job never
ran». That needs someone outside Vercel.

## Decision

Two Google Cloud Monitoring uptime checks, in the project that already runs the solver and the Scheduler
job (ADR-0032), created by `scripts/setup-uptime-checks.sh`:

- `/api/health` every 5 minutes: the app answers and its token reads Sanity;
- `/api/health/backup` every 15 minutes: the last good copy is under 50 hours old (ADR-0098).

Each mails when at least two of three places fail, and again when it recovers. Both routes are public,
answer only yes or no, and reuse one answer (20 s per instance; one hour for the backup), so calling them
in a loop spends neither Sanity's request quota nor the Blob store's.

Free: about 35,000 runs a month of 1,000,000 included, and alerts on uptime metrics are exempt from the
alerting charges Google starts in September 2027 at the earliest.

## Rejected

- **A GitHub Actions schedule.** Measured here at 3 % of its runs delivered (ADR-0032).
- **UptimeRobot, Better Stack and the like.** Fine tools; one more account and one more company for what
  an account Frank already has does for free.
- **The Scheduler job that calls the flush.** It would notice, but Scheduler does not mail on failure.
- **Watching the sign-in page instead of a health route.** It answers 200 with Sanity down.

## Consequences

- The checks are Google Cloud resources, not repository state: deleting that project removes them with no
  diff here. `docs/MONITORING.md` says how to see and test them.
- Renaming either route, or gating it in `proxy.ts`, sets off the alarm.
