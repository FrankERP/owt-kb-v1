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
| 2 | `ab531d08` | `66ef91d3c8ba066c53d300d5d5ff2f71f10523d5bd955554adb8addfbfd3369e` | CHANGES_REQUIRED | 0 |

## Round 2 — two blockers, both FIXED

1. «Nuevo libro» froze before anything validated the form, with no D5 row for a pre-write refusal. FIXED: Swift
   twins of `bookProblem` and `classProblem` in the cases file; mint and freeze only after the local check; a refusal
   with no `created` on a first chunk unfreezes and discards the tokens; after an `unknown` or `created > 0` it stays
   frozen.
2. Shift and swap could not run the promised plannable-group check (`storedRow` needs `seenDate`). FIXED: e and f
   carry `seenDate` (f for both classes), both rows read by `storedRow`, tests assert the writer was not called.

Non-blocking adopted: the four book answer shapes (incl. a deadline stop's `created`, 503 `unknown`, A14's
`temporarily_unavailable`); `series` prefilled from the picked roster with suggestions; the web's factual details
(«clases hechas», the roster picker only with >1 roster, the two empty states, «No hubo clase: recorrer», the shift
dialog's two sentences, delete is one tap on the web and two on the phone on purpose); null `rev` → A14's disabled
state; `awayNames` over all people before the group filter; one leader-start sentence; the new read names `awayFor`
itself so ADR-0090's scan sees it. The leader widening is named to Frank with the result.
| 3 | `313808ce` | `17e5cb0d2bf79889286cdb01ec3a9d837842edac1910af519d07b0d7f43b699b` | APPROVED | 1 |
| 4 | `313808ce` | `17e5cb0d2bf79889286cdb01ec3a9d837842edac1910af519d07b0d7f43b699b` | APPROVED | 2 |

## Rounds 3 and 4 — APPROVED twice on the same bytes

No blockers. Their non-blocking notes became amendments A1–A15 (rollout in every write door, a Swift reducer test for
the book, no zero-progress chunk, unfreeze after a refusal on row 0, the pins, parser bounds, `invalid_shift` in place,
`swapWith` dropped, wording, the 12-month window disclosed, cold-start exposure, date-edge cases, drafts in acceptance,
ADR-0091's Rejected line, and the leader away days put to Frank).
