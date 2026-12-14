# ADR-0093: Avisos are visible to their recipients alone, and kept per origin

**Date:** 2026-12-13 · **Status:** Accepted

## Context

N-N1 (Frank, 2026-12-11: «una parte donde puedas revisar tus notificaciones»). Every native push is now
also kept as an aviso, one private `memberNotice.<uuid>` per `sendPush` call, read by the iPhone's
«Avisos» sheet and its bell (spec `docs/superpowers/specs/2026-12-11-member-notices-design.md`, D3, D4, D6).
Each aviso carries a `ministry` tag, and the obvious read is «this ministry's avisos for a member of it».
But the worship pushes deliberately reach people who are not Alabanza members: the `proposals` pushes go to
`ADMIN_RECIPIENTS_QUERY` (`proposalNotifyQueries.ts`, no ministry filter), and assignment and reminder pushes
go to whoever is seated. And preview and a local run write the production dataset, so a rehearsal on dev
writes avisos into the same place production reads.

## Decision

- **Visibility is the recipient list alone.** Every read filters `$member in recipients` with the session's
  member id and nothing else about the person; `ministry` only tags and counts. Whoever was pushed finds
  the aviso. Recipients never leave the server; mark-read ignores ids the caller is not a recipient of.
- **Everything is per origin.** Each aviso stores `canonicalOrigin()` and every read filters it; the read
  state is one `memberNoticeState.<originKey>.<memberId>` per member and origin (a cursor `readBefore`
  plus `readIds` bounded by the 60-day window, compacted into the cursor past 500). An unknown origin
  records and reads nothing.
- **A failed read is 503**, never an empty list.

## Rejected

- **A ministry filter on the read.** Would hide «Nueva propuesta» from an admin outside Alabanza and an
  assignment from a seated non-member, the very people the push chose.
- **One document per recipient.** A whole-team setlist push would be ~45 writes instead of one.
- **Read state on the aviso** (a `readBy` list). Every mark-read would contend on shared documents.
- **One read state per member across origins.** «Marcar todo como leído» on dev would clear production's
  unread.
- **Dropping the oldest `readIds` past the cap.** A read aviso would come back as unread.

## Consequences

- Someone who leaves Alabanza keeps its avisos until they age out at 60 days (they were told those things).
- A2 (`docs/NOTIFICATIONS.md`): a preview sweep that consumes production's notices records those avisos
  under the preview origin, so production phones miss them as they miss the push.
- Mark-read with `through` may cover an aviso that committed after the phone loaded (≤ 1500 ms window).
- A deleted member's state documents stay as small private orphans; `deleteMember` does not remove them.

## Addendum 2026-12-13: admins see each member's Alabanza avisos in «Actividad», and avisos are kept 400 days (MA2)

Spec `docs/superpowers/specs/2026-12-13-member-activity-avisos-design.md` (critical: approved in two fresh rounds in
a row; review log beside it).

- **One admin read, Alabanza only.** `readNoticeDigests` (in `memberNoticeCommit.ts`, the write-token client, fail
  closed) is called only by `memberActivityRead.ts`, for the worship members the «Actividad» read lists, with
  `ministry == "worship"` in the query: a member's Kids or Jóvenes avisos never reach it (ADR-0075's two-way
  isolation). It matches `recipients[@ in $members]` on this origin over the last 150 days (the 90-day history
  plus the 60 days a mark can reach back), and recipients never leave the function. A missing token, an unknown
  origin, a throw, a malformed answer or 2001 avisos (the cap) is `{ ok: false }`: «Actividad» still shows, says
  the avisos could not be read, and marks the history incomplete. The iPhone body carries a digest of each aviso
  id, never the Sanity id. A guard test pins the one caller and that no other module under `app/**` reads avisos.
- **Avisos are kept 400 days** (the prune's age, `NOTICE_KEEP_DAYS`), for the year-end summary. Members still see
  only the last 60 days (`NOTICE_RETENTION_DAYS`); the read state keeps its 60-day window. Someone who leaves
  Alabanza no longer sees its avisos after 60 days, though they are kept; a deleted member's id stays in the
  `recipients` of their avisos for 400 days instead of 60.
- **«Marcar todo» covers every ministry's avisos** on the phone (one list); only Alabanza's are counted and shown.
  A mark credits avisos past the phone's 50-row list, as the read state does; at today's volume the list holds
  them all. A grant cannot tell a build without the avisos sheet from one with it.
- **Rollback.** Before any revert or rollback, export the `memberActivity` records and the avisos older than 60
  days (MA3 needs them). A revert prunes avisos at 60 days again, and the year is lost from that day. The
  rollback script `scripts/cleanup-member-notices.mjs` now also deletes the year kept for MA3.
