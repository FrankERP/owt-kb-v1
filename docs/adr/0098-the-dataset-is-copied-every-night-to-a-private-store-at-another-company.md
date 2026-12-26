# ADR-0098: The dataset is copied every night to a private store at another company

**Date:** 2026-12-26 · **Status:** Accepted

## Context

Sanity's Free plan has no backups (they are an Enterprise feature) and keeps document history for
days. The dataset is the whole app: services, songs, people. Migrations and one-off scripts write to it
from sessions. A wrong delete noticed a week later could not be undone. Frank, 2026-12-26: «Haz las 4»
(backup with a tested restore, dependencies, error alerts, uptime monitor).

Two facts limit where a copy can go: the repository is public, so its Actions logs and artifacts are
too; and the copy holds the hidden member documents (ADR-0095), password hashes included.

## Decision

- `GET /api/cron/sanity-backup`, a second daily Vercel cron (09:00 UTC, 3 AM in Mexico City), streams
  Sanity's export API with the read token (drafts and dotted documents included), gzips it and stores
  it in a **private Vercel Blob store** (`app/utils/sanityBackup.ts`, `sanityBackupStore.ts`).
- **A copy counts only after it is read back** from the store, unzipped and matched to what was sent, and
  only if its document count is what Sanity itself counts (give or take 50, since people may be saving) and
  it holds the hidden member documents: a token that lost its access would shrink both numbers alike. Old copies go only after a good one: 30 days
  kept, never fewer than the 7 newest.
- Album covers (only images a song uses) are copied once each beside it and never pruned. **The mixes' audio is not copied** (~40 GB against 1 GB
  free); its source is Frank's SSD and `docs/REHEARSAL_MIXES.md` re-uploads it.
- The format is the raw NDJSON that `sanity datasets import` takes, so a restore needs Sanity's own CLI
  and none of this app's code. `scripts/__tests__/sanityRestore.test.ts` puts a copy through that
  importer; `scripts/sanity-restore-drill.mjs` does it against a real, temporary dataset.
- `docs/BACKUPS.md` is the runbook. `/privacidad` states the 30 days.

## Rejected

- **GitHub Actions artifacts, encrypted or not.** Public to download. An encrypted one would hang on a
  key that has to be kept somewhere for years, and a lost key is a lost backup.
- **A private GitHub repository.** Private, but git never forgets: a member who deletes their account
  would stay in its history, against what `/privacidad` promises. It also needs a new write token.
- **Google Cloud Storage in the solver's project.** Would work. Needs a new long-lived service-account
  key in Vercel; Blob signs in with the deployment's own short-lived identity, so there is no key to
  leak or rotate. It is the place to move to if the copies outgrow 1 GB.
- **A second Sanity dataset.** Same company, same account, public on the Free plan.
- **Sanity Growth.** US$15 a seat a month, already declined (ADR-0095), and it has no backups either.
- **A weekly copy.** The cost is the same (nothing), and it would lose up to a week of availability and
  setlists.

## Consequences

- The free gigabyte is a hard wall: past it Hobby **blocks the store for 30 days** (it never bills). The
  route mails at 80 %. Do not put anything else in this store.
- Vercel holds both the app and its backups. Losing that account loses the copies, not the data, which
  is at Sanity. Losing both at once is not covered; an occasional download to Frank's Mac is.
- A restore brings back accounts deleted since the copy. `docs/BACKUPS.md` says how to delete them again.
