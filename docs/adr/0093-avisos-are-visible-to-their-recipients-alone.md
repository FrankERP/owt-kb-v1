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
