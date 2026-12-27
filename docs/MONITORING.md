# Monitoring — who tells us, and about what

| What goes wrong | Who notices | How it arrives |
|---|---|---|
| A route or page fails in production | The app (ADR-0099) | Email and push to super-admins within ~5 minutes, grouped; the same error at most once a day |
| The app or its database does not answer | Google Cloud, every 5 minutes (ADR-0100) | Email when it fails from two places, and when it is back |
| The nightly backup failed | The backup itself (ADR-0098) | Email and push that night |
| The nightly backup never ran | Google Cloud, every 15 minutes | Email once the last copy is 50 hours old |
| Notices are stuck, lost, or a reminder failed | The daily cron | Email and push ([NOTIFICATIONS](NOTIFICATIONS.md#the-liveness-alarm)) |

**Not covered:** errors in the browser or inside the native apps, and slowness that still answers.

## The health routes

`GET /api/health` and `GET /api/health/backup`: `200 {"ok":true}` or `503 {"ok":false,"failed":"database"|"backup"}`.
No session, no detail, answers reused so they cost nothing to call.

## Setting up the outside checks

**Done 2026-12-27**: both checks, their alerts and the email channel are active. To set them up again, on a
computer with `gcloud` signed in, **after** both routes answer 200 in production:

```bash
scripts/setup-uptime-checks.sh you@example.com           # what it would create
scripts/setup-uptime-checks.sh you@example.com --apply
```

It refuses to create anything while a route is not healthy (`/api/health/backup` can take ten minutes to notice
the very first copy), and running it twice changes nothing. See them
at Google Cloud → Monitoring → Uptime checks (project `eloquent-figure-421401`).

**To test that the mail arrives:** in the console, edit the check «Backstage responde», change its path to
`/api/health-test` (a page that does not exist), wait for the mail (10 to 25 minutes), and put it back.

## The error mails

- An error that is normal goes in `QUIET_PREFIXES` (`app/utils/serverErrors.ts`) with its reason, or becomes
  a `console.warn` where it is logged. Do not raise the interval to silence it. Node's own experimental and
  deprecation notices are already quiet (`NODE_NOTICE`, same file).
- Everything recorded is in the hidden `serverError` documents, 60 days.
- To turn it off in an emergency, remove the `register` body in `instrumentation.ts` and deploy.
