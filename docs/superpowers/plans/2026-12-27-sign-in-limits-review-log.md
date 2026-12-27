# Sign-in limits: adversarial review log

Companion to `2026-12-27-sign-in-limits.md`. Each reviewer was a fresh subagent with only `reviewer-brief.md`, an
immutable snapshot and its SHA-256, a read-only repository, code pointers and the requirement. None saw another
review or this log. One at a time.

**Risk tier: CRITICAL**, from the ladder: an auth boundary and a concurrent counter.

**Outcome: the churn cap was reached.** Rounds 1 and 3 had verified blockers, all fixed. A fourth round needs
Frank's go-ahead, so the final text does NOT carry two approvals on the same bytes. The fix after round 3 is
small (one read before the reservation) and the fresh code review of the diff was asked to attack exactly it.

| Round | Reviewed digest | Verdict |
|---|---|---|
| 1 | `6f173b2e…f0398788` | `CHANGES_REQUIRED` ×2 |
| 2 | `1e6b8dad…06ae0bba` | `APPROVED`, streak 1 |
| 3 | `1e6b8dad…06ae0bba` | `CHANGES_REQUIRED` ×1, streak reset |

- **R1.1 One document per made-up email could fill the dataset** (10,000 on the free plan, about 6,700 used; 2,976
  a day from one address against 500 deleted). Verified by arithmetic on the plan. **Fixed:** a fixed set of at
  most 640 counters, reused; nothing to delete, and no address stored even coded.
- **R1.2 Good sign-ins in flight counted as wrong ones,** so the 31st of a team arriving together was refused
  for 15 minutes. Verified on the plan's A3 and A4. **Fixed:** `2 × failed + pending ≤ 60`.
- **R3.1 Insisting on a locked account wrote twice per try, without limit,** and filled `pending` for the whole
  network. Verified: A4 gives that attempt back. **Fixed:** the lock is read first (A3b), tested with 100
  parallel tries and zero writes.

Non-blocking, adopted: strings only; `finally`; the two admin routes branch on the code; module without
`server-only`; retries only on 409 and 429, with jitter; a 429 case in the tests; a scheduled check that the leak
service still answers; the accepted leaks written down in ADR-0108; `/privacidad`. Not adopted: more buckets (the
document cap), excluding the type from the nightly copy (it holds nothing personal).

## Code review of the diff (2026-12-27)

`CHANGES REQUIRED`, one finding to fix before the merge: reading the account's lock before the network's let a
used-up network ask for free which emails lock (reproduced on the fake lake). **Fixed:** both read at once, the
network's answer first, with that test. Also fixed: longer waits on a 429 and the measured numbers in the ADR, the
type in the Studio's protected lists, retries in the weekly check, cost 12 in `dev-verify-rotate.mjs`.

**Scoped re-review of that fix:** the same question was still open while the network had no place free
(`pending` full, `failed` under 30), reproduced. **Fixed:** that answers first too, with its test, and the ADR now says
plainly what can still be learned with a burst. No further review: a third round needs Frank; the author re-read the
fix and every gate ran again.
