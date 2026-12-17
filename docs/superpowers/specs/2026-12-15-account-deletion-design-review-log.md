# Review log: «Eliminar mi cuenta» (AD1)

Artifact: `docs/superpowers/specs/2026-12-15-account-deletion-design.md`.
Process: `.agents/skills/adversarial-plan-review` (sequential fresh reviewers, cold packet: the reviewer brief,
an immutable snapshot with its SHA-256, a read-only worktree of the target commit, Frank's requirement words).
Written 2026-12-17, after the loop ended. No reviewer saw this log, the private ledger, or an earlier review.

**Approval is not authorization to implement.** Implementation still needs gates, a fresh code review of the
diff and the release order in CLAUDE.md. Frank asked for the feature («Seguir», 2026-12-17 06:35Z).

## Risk tier

Critical, derived from the ladder (not raised or lowered): the design adds a production writer of member data
and of the private records that name a member, behind the app's auth boundary, with a multi-document
transaction and an irreversible delete.

## Rounds

| Round | Digest (SHA-256) | Commit | Verdict | Streak |
|---|---|---|---|---|
| R1 | `927b4444…e38e2e` | `aa1d32a` | CHANGES_REQUIRED (substantive 1) | 0 |
| R2 | `f53051b6…717c` | `457cf99` | CHANGES_REQUIRED (substantive 2, churn cap reached) | 0 |
| R3 | `4a8d6984…a2eb` | `88928ed` | CHANGES_REQUIRED (substantive, Frank's go-ahead «Sí, sigue» 2026-12-15 23:35Z) | 0 |
| R4 | `cd9d5e5b…1300` | `f175569` | CHANGES_REQUIRED (substantive, Frank's go-ahead «Sigue» 2026-12-16 00:06Z) | 0 |
| (rebase) | — | `fcceac9` | not reviewed as such; rebased on `main` `cfb726f` after ADR-0095 | — |
| R5 | `86e9dce6…132f` | `fcceac9` | CHANGES_REQUIRED (substantive, go-ahead «Seguir» 2026-12-17 06:35Z) | 0 |
| R6 | `f70886901d6eab4dcaecc1c5a6c93b9fcee96648aacaafc9db20541c4283a02e` | `5861755` | APPROVED (go-ahead «Sigue hasta que pase» 2026-12-17 07:01Z) | 1 |
| R7 | `f70886901d6eab4dcaecc1c5a6c93b9fcee96648aacaafc9db20541c4283a02e` | `5861755` | APPROVED | 2, loop complete |

The draft `eb0dab2` (round 5 draft before the rebase) was never reviewed: ADR-0095 landed first and moved
every member's data, so it was rebased and re-checked before R5.

## Blockers and dispositions

### R1
- Step B as one transaction across private records broke the single-writer invariants (CLAUDE.md «Single
  writers», the coverage tests). Verified in CLAUDE.md and the guard tests. Fixed: each record type is erased
  by a new function of its owner module.
- Filtering placeholders out of `adminMembersQuery` would break the planner (a seat renders the raw id,
  `PlannerGrid.tsx:706-710`). Verified. Fixed: only the browse lists filter.
- `fairnessMonth` kept the name and blocks while the copy said everything was erased. Verified (schema, hash
  excludes `name`). Fixed: scrub the name, keep blocks as history, the copy says so.

### R2
- Emptying the Tipo or hard deleting a person named in id-mode rules makes every Auto refuse (`no_tipo`,
  `RULE_PERSON_GONE`). Verified (`fairnessEligibility.ts:134-143`, `ruleEdits.ts:12-14`). Fixed: a targeted
  rules cleanup in the same transaction.
- The iPhone sent the request before the confirmation alert. Verified against the spec's own D5. Fixed.

### R3
- The copy promised dates were erased while `fairnessMonth` blocks and `availabilityConflict` keep them.
  Verified. Fixed: honest copy.
- A hard delete of someone listed in a `fairnessMonth` (weak reference) lets Auto seat a missing id.
  Verified (`v3SolveRequest.ts:203-212`). Fixed: no hard delete while a record lists the person.

### R4
- A presence left with one person is refused by Auto (`presenceMembersMin` 2). Verified. Fixed: drop it whole.
- `account_deleted` did not reach every refusal site, and a revoked grant hides it. Verified (11 sites). Fixed:
  one helper, a phone-side «delete sent» mark, grants not revoked.
- Erasing the limiter, spend cap and audit before the commit let a live account reset them by forcing
  conflicts. Verified. Fixed: nothing is erased before the commit.

### R5
- The unset list was schema-only, but the migration copied every stored key and `assertMemberOps` refuses
  roots outside `MEMBER_FIELDS` (`memberPrivateWrite.ts:69`; the reviewer cited 65-66, which was wrong).
  Verified in code. Fixed: key-driven erasure in a dedicated writer path. Production's count of non-schema
  keys was not checked: GROQ cannot list a document's keys without reading their values.

### R6, R7
No blockers. Both reviewers re-verified the premises against `cfb726f` and listed what they could not verify
(production state, which was then read: P13 in the spec).

## Non-blocking items

Adopted after the approval, listed in the spec's «Post-approval changes» (P1 to P13) and NOT covered by it:
E14 corrected; line drift; the writer refuses a deleted location; `accessFromDoc` checks `accountDeletedAt`;
hard delete only after every cleanup step succeeded; the sweep's queries in the writer module plus an
undated leftover check; the sessions wording and the grant classes in the records test; two more limits
named; the duplicate «Exmiembro» history warning; older clients' fallback documented; a rules race test; the
super-admin note in the ADR; the production release check.

Not adopted: the reviewer's suggestion to get Frank's explicit yes on the list of what is kept (it goes in the
report to him, not in the spec); `updatedBy: "account-deletion"` shown as a raw string (checked at
implementation).

## Process failures on the author's side

- The churn cap was reached after R2. Every later round had Frank's go-ahead before it started, recorded in
  the ledger (R3, R4, R5 individually; R6 and R7 under «Sigue hasta que pase»).
- Rounds 1 to 5 kept finding the same class of defect: side effects of changing the member on other readers
  and writers (rosters, rules, fairness, Kids, the private records). The remedy that worked was enumerating
  every reader and writer before a round, not another round.
- The R5 draft before the rebase carried about 20 citations that had drifted with ADR-0095; they were found by
  an independent check before R5, not by a reviewer.
