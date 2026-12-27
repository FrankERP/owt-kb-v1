# Backups — what is copied, how to get it back

Decision: [ADR-0098](adr/0098-the-dataset-is-copied-every-night-to-a-private-store-at-another-company.md).
Code: `app/utils/sanityBackup.ts`, `app/utils/sanityBackupStore.ts`, `app/api/cron/sanity-backup/route.ts`.

## What there is

Every night at 3 AM (Mexico City; Hobby runs it anywhere within that hour) in the private Vercel Blob store:

| Path | What |
|---|---|
| `sanity/production/<UTC time>.ndjson.gz` | Every document: drafts, hidden member documents and photos included. 30 days. |
| `sanity/production/<UTC time>.json` | Its counts by type, size and SHA-256. |
| `sanity/production/latest.json` | The same, of the last copy that passed its checks. |
| `sanity/production/images/` | Album covers, each once. |

**Not in it:** the rehearsal mixes' audio (their references are; the files come back with
`docs/REHEARSAL_MIXES.md`), and Sanity's own settings (members of the project, tokens, CORS).

A copy to be sure of before a risky change: GitHub → Actions → *Sanity backup* → Run workflow.

## When a mail says it failed

| Reason | Meaning |
|---|---|
| `no_store` | The Blob store is not connected to the project (`BLOB_STORE_ID` missing). |
| `no_read_token` | `SANITY_API_READ_TOKEN` is missing. |
| `export_http`, `export_error_line`, `export_bad_line` | Sanity refused or cut the export. Usually passes; look at status.sanity.io. |
| `export_incomplete` | Far fewer documents than Sanity counts: a cut stream. |
| `export_without_members` | The read token no longer sees hidden documents; `/api/health` is red too. Check `SANITY_API_READ_TOKEN`. |
| `copy_not_found`, `copy_differs`, `copy_bad_line` | What the store gave back is not what was sent. |
| `internal` | Anything else, often the store itself: check Vercel → Storage (a blocked store answers errors). |

Nothing old is deleted on a failed night. A mail saying «the copy is good, but old copies or covers failed» is
about the clean-up after a good copy; it is tried again the next night.

## Getting a copy

Vercel → Storage → `backstage-respaldos` → `sanity/production/` → the copy's **⋯** menu → Download. The browser
may ask where to save it. **The file holds every member's data and password hash:** keep it off shared folders
and delete it when done, every copy the browser made included.

Not with the CLI: the store is connected to Production only, so a plain `vercel env pull` (development) gets no
access to it, and pulling Production's variables would write its secrets to disk.

## One document came out wrong

Do not restore everything. Read the old version and put it back by hand:

```bash
gunzip -c copy.ndjson.gz | grep '"_id":"<id>"'
```

## Restoring everything

This overwrites production, so it needs Frank's explicit yes for that moment.

1. Run the *Sanity backup* workflow first: today's state, broken or not, is worth keeping.
2. Drill the copy (below). A copy that does not pass is not restored.
3. Tell the team not to save anything. Pause the flush job
   (`gcloud scheduler jobs pause flush-notification-outbox --project=eloquent-figure-421401 --location=us-central1`),
   or queued notices from the copy could be mailed again.
4. Import, with Sanity's CLI signed in (`npx sanity login`):

   ```bash
   npx sanity datasets import copy.ndjson.gz --project-id ebb8vcnk --dataset production --replace --allow-assets-in-different-dataset
   ```

   `--replace` puts back every document in the copy. It does **not** delete documents created after it;
   those stay, and are usually wanted. If it stops on a missing file (`404`), that asset was deleted from
   Sanity: run it again with `--allow-failing-assets`, then re-upload the cover from `images/`, or the mix
   with `docs/REHEARSAL_MIXES.md`.
5. Delete the queued notices that came back: `notificationOutbox` documents with `status` pending or
   sending, before resuming the job from step 3.
6. **Accounts deleted since the copy are back.** Whoever is «Exmiembro» in the copy made in step 1 and a
   person again now must be deleted once more (`/privacidad` promises it).
7. Look at Inicio, a service and a song. Pages refresh within the hour, or redeploy to refresh now.

## The restore drill

Proves a real copy restores, without going near production: a temporary dataset in the verification
project (`scbxomq9`), Sanity's own importer, every document compared, and the dataset deleted.

```bash
node scripts/sanity-restore-drill.mjs copy.ndjson.gz           # what it would do
node scripts/sanity-restore-drill.mjs copy.ndjson.gz --apply
```

Do it after changing anything in `sanityBackup.ts`, and a couple of times a year.

| Date | Copy | Result |
|---|---|---|
| 2026-12-27 | `2026-12-26T234934Z` (6,657 documents) | Same 6,657. Missing, different, extra: 0. About a minute. |
