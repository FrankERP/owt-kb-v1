# Review log: J2b native «Clases del grupo»

Tier: CRITICAL, derived from the ladder: a new client of five production writers (`ministryEventCommit.ts`: create
incl. a resumable multi-request «Nuevo libro», update with `lesson`, delete, the multi-document shift transaction,
the two-document swap), a second surface on the Jóvenes group-isolation read (ADR-0081) in editor mode, and the
ADR-0090 audience widened to leaders. Two sequential fresh approvals on unchanged bytes required. Reviewers: fresh
Fable 5.2 agents, one at a time, each given an immutable snapshot and its SHA-256, the reviewer brief, the repository
at the spec's commit and Frank's requirement.

| Round | Spec commit | Snapshot SHA-256 | Verdict | Streak |
|---|---|---|---|---|
| 1 | `b2858881` | `8170e902ab22e1ca8e369385e9aedce6ffc9f280a212621b25a7de877c8a0945` | CHANGES_REQUIRED | 0 |

## Round 1 — three blockers, all FIXED

1. One server loop of up to 60 creates had no forward progress past the time budget (a retry restarts at row 0 and an
   already-created row costs one more round trip). FIXED: D4d takes `from` and creates a chunk of 10; the phone drives
   the chunks and resumes at `created`, like the web; cost estimated from ADR-0074, the deadline check stays.
2. J2a's `translate` collapses every non-`already_created` 409 to bare `stale`, so «hay clases hechas después» would
   close the preview. FIXED: the classes door's own translate (`shift_done` + words, `shift_changed`, `stale`); D5 rows;
   `rev`→`_rev` mapping stated for shift and swap.
3. Parity: the web's «Nuevo libro» list of rows to create, marked as they land, was dropped. FIXED: a Swift twin of
   `bookRows` pinned by generated cases; rows marked per chunk.

Non-blocking adopted: the plannable-group check in the preview and every door naming a stored class; strict wire
parsers; J2a helpers exported (not moved) and the caller pin; `appJovenesClassesRead.ts` joins the `awayFor` coverage
list and the J2a read's header is corrected; no «Hecha» field in the sheet (as the web); shift/swap/done `unknown` →
reread, never repeat; the book retry's trust stated under «NOT protected»; D8 adds the writer header and NOTIFICATIONS.
The leader away-days widening is Frank's own audience choice for this page (ADR-0090); it is named to him with the
result.
