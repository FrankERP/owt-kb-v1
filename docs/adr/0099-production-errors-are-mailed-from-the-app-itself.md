# ADR-0099: Production errors are mailed from the app itself

**Date:** 2026-12-26 · **Status:** Accepted

## Context

Vercel Hobby keeps runtime logs about an hour, has no log drains and sends no alerts. A route that failed
for one member was found when that member said so. The app already has a way to reach the super-admins
(email and push, `outboxLiveness.ts`) and a job that runs every five minutes (ADR-0032).

## Decision

- `instrumentation.ts` listens in Production to two things: Next's `onRequestError` (what nobody caught)
  and every server `console.error`. The second matters more: this app's routes catch, log and answer a
  500, so Next never sees most failures. **In server code, `console.error` now means «tell someone»**;
  use `console.warn` for what is normal.
- Each distinct error is one hidden `serverError.<fingerprint>` document that counts repeats
  (`serverErrors.ts`, `serverErrorCapture.ts`). Emails, links and long ids are taken out before
  storing (best effort: a name in the text passes); objects are never stored; a structured line keeps only
  its `event` and `reason`, and a next-auth one only its code, because a visitor can choose the rest.
- The flush cron mails the new ones grouped, after its answer (`serverErrorSweep.ts`): at most once a day
  for the same error, claimed under its revision so the cron's two callers cannot both mail. The claim lasts
  an hour, so a mail that failed is tried again and not lost.
- The alert's own failures are not heard (`serverErrorMute.ts`); otherwise one bad address would make an
  error a day about itself, for ever.
- `QUIET_PREFIXES` names the few logged errors that are normal or already have their own alarm, each
  with its reason. So does `NODE_NOTICE` (2026-12-27) for Node's own `ExperimentalWarning` and
  `DeprecationWarning`: Node prints them through `console.error`, nothing has failed, and one of them, which
  no code or package of ours causes, would have been mailed every day. Node's other warnings are still mailed. The sweep asks the
  same question again, so an error stored before it became quiet is settled without a mail.

## Rejected

- **Sentry or similar.** Better grouping and stack traces. Needs an account, a key, a client bundle and
  sending team data to one more company (`/privacidad` lists them all). Measured the day before this: one
  distinct error in the seven days Vercel can show. Worth another look if these mails become many.
- **Only `onRequestError`.** Would have missed nearly every `console.error` in the app.
- **Mailing at the moment of the error.** An outage would send one mail per request.
- **`NODE_OPTIONS=--disable-warning=ExperimentalWarning` in Vercel.** Would hide the notice from the logs too,
  from a setting no test sees.
- **Asking Vercel's log API from a job.** Needs an account-wide token stored in the app.

## Consequences

- An error in the browser is not seen: only the server's.
- When Sanity is down nothing can be recorded; that is exactly what `/api/health` reports (ADR-0100).
- The writes run outside the request's async context on purpose (`AsyncResource`): Next watches `fetch`
  during a render, and an uncached one would turn a cached page dynamic. Do not «simplify» it away.
