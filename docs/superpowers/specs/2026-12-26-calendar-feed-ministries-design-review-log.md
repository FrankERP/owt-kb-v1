# Review log — `2026-12-26-calendar-feed-ministries-design.md`

Written after the loop ended; never shown to a reviewer. Approval is not authorization to implement or release.

## Tier

**Critical**, derived from the ladder: it changes what a public, signature-gated route serves and adds a ministry
whose groups are a security boundary (ADR-0081). Two sequential fresh `APPROVED` on byte-identical bytes.

## Rounds

| Round | Reviewed digest (SHA-256) | Verdict | Streak |
|---|---|---|---|
| 1 | `941c53ef6dd0772e956cfa2a1232c8cde46c588085cf9bcd7f2a64305a2ce5b7` | APPROVED | 1 |
| 2 | `941c53ef6dd0772e956cfa2a1232c8cde46c588085cf9bcd7f2a64305a2ce5b7` | CHANGES_REQUIRED | 0 |
| 3 | `9c6619aa7dd8a3601f1273c6b8b46b6d632e860eb0b963f0366e858b10e81971` | APPROVED | 1 |
| 4 | `9c6619aa7dd8a3601f1273c6b8b46b6d632e860eb0b963f0366e858b10e81971` | APPROVED | 2, requirement met |

Every reviewer was a fresh instance, one at a time, with the brief, the snapshot, evidence pointers and Frank's
words. Implementation of the approved slices started between rounds, in a local branch; reviewers 2 to 4 read the
base commit, never the working tree.

## Round 2 blocker

**The web's two `/me` rows stayed worship-only and the download row's count had no source.** Verified
(`app/(client)/me/page.tsx`, `DownloadCalendarRow.tsx`): both rows sat behind `inWorship`, so the people this change is
for had no way in, and the count came from worship rows only. **Fixed** in M6, MF9 and MF10. No blocker touched the
access rule, the group boundary, the order or the UIDs in any round.

## Non-blocking, adopted before round 3

A free line's label reads «Programa»; the freshness of a cached Jóvenes result named against R5 and R6; an empty Kids
Sunday and duplicate dates stated; the sign-in page saved as a calendar; the tests that flip; a live check. Later
ones are in the spec's post-approval section.
