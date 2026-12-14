# Review log: MA2 avisos in «Actividad», read times, a year of activity (2026-12-13/14)

Artifact: `2026-12-13-member-activity-avisos-design.md`. Skill: `.agents/skills/adversarial-plan-review/`.

## Tier

Critical, derived from the ladder: the activity writer (a production server writer of private per-member records)
gains fields fed by member requests and new caps, the avisos' prune keeps documents longer, and a new admin read of
other members' avisos crosses ADR-0093's recipient-only boundary. D5 and D6 (UI) are standard and were reviewed as
context.

## Rounds

| Round | Snapshot digest (SHA-256) | Verdict | Blockers | Streak |
|---|---|---|---|---|
| 1 | `f09a97d4…` | CHANGES_REQUIRED | 4 | 0 |
| 2 | `aa45cbd3…` | CHANGES_REQUIRED | 2 | 0 (churn cap reached) |
| 3 | `9a78aa40…` | CHANGES_REQUIRED | 3 | 0 |
| 4 | `90ffe793…` | CHANGES_REQUIRED | 1 | 0 |
| 5 | `e3d35969…` | CHANGES_REQUIRED | 1 | 0 |
| 6 | `42065b71…` | CHANGES_REQUIRED | 1 | 0 |
| 7 | `a8cb7f1a757b83510cb59dbcd35c595554b5e68491fe70e750e9009fc73b89ea` | APPROVED | none | 1 |
| 8 | `a8cb7f1a757b83510cb59dbcd35c595554b5e68491fe70e750e9009fc73b89ea` | APPROVED | none | 2 |

One fresh reviewer at a time, each given only the reviewer brief and the cold packet (snapshot path and digest,
repository, evidence pointers, Frank's requirement verbatim). The churn cap was reached after round 2. Frank gave
the go-ahead for round 3 on 2026-12-13 23:24Z («Otra revisión») and, after round 3 also had blockers, for continuing
until two clean rounds on 23:35Z («Sigue revisando»). Rounds 7 and 8 approved the same immutable snapshot, which
equals the canonical file at that commit.

## Blockers and dispositions (all verified against the code before fixing)

- R1-1 fixed: a super-admin's «Actividad» lists every member (`deps.members(all)`, `$all ||` in
  `WORSHIP_MEMBER_GROQ_FILTER`), so non-Alabanza people's avisos would have shown. Digests only for worship rows.
- R1-2 fixed: the iPhone's notice words are constants and the server answers only `show`; older builds would spend
  the second notice on the old text. The client now sends its version.
- R1-3 fixed: avisos are deleted at 60 days, so the year summary could not count them. Prune at 400 days, every
  visible window stays 60 (`noticesQuery` is the only read besides the prune).
- R1-4 fixed: marks from preview and production mixed in one record. Marks carry their origin.
- R2-1 fixed: avisos are recorded for people without the app (`push.ts`), who would read as ignoring them.
  `{ app: false }` with «No usa la app».
- R2-2 fixed: the shipped iPhone dismissal POSTs `{}` (`MemberActivity.swift:146`), which the new rule would have
  refused. `{}` and no body both mean version 1.
- R3-1 fixed: `availabilityChangedAt` is the newest change of all time (`memberActivityRead.ts:343`); windowing that
  array would have broken it. Kept whole.
- R3-2 fixed: «Se guarda un año» was not enforced for every part (login events have no prune). No duration in the copy.
- R3-3 fixed: a release-instant constant could not be set safely. Replaced by a per-origin `noticeTrackingSince`
  written by the new writer itself.
- R4-1 fixed: history lines and «Marcó N» were cut at aviso age 60 inside a 90-day history. The digest returns 150 days.
- R5-1 fixed: with avisos kept 400 days, a mark was credited with avisos the phone never listed. Credit only avisos
  younger than 60 days at the mark.
- R6-1 fixed: the records projection was 90 days while `readAt`'s earliest-wins rule spans 150. Taps and marks
  projected over 150 days.

## Non-blocking items

Adopted during the loop (reviewed by later rounds): windowed record projection, failure-as-cap for 2001 avisos,
recipient filter in GROQ, schema and Studio field lists with a pin test, the transitional and «first tap» notes,
`historyMissesNotices`, per-kind counts, the write-frequency note and double-mark dedupe, the tap/mark labels and
the «read by then» meaning, guard scoped to `app/**`, the route's own instant on entries, at most 10 notice lines in
the history, older admin builds accepted.

Adopted after the final approval (NOT reviewed): marks capped at 400 per origin, with an aviso older than the oldest
stored mark of its origin getting no mark-derived time (rounds 7 and 8 noted the 200 cap let a later mark take
over); the digest projects only matching recipients (payload); `noticeTrackingSince._key` = the origin key; items
drawn from the last 60 days; the records query change stated plainly; the docs that still say «60 days»; the
concurrent-write null case; an export before any revert; MA3 keeps the Alabanza-only join.

Not adopted: a read-only helper to validate tap ids before recording (a member can cause extra writes to their own
record only; the plan states it); a 2026 summary (Frank was told on 2026-12-13 that this year's would be short).

## Process failures

The churn cap was exceeded with Frank's advance go-ahead, twice. No invalid or ambiguous verdicts. Rounds 3 to 6
each found a defect that an earlier fix created or exposed (the 400-day keep in R1 led to R4, R5 and R6).
