# Review log: N-SV1 native band copy and «Datos de servicios»

Artifact: `2026-12-10-native-services-extras-design.md`. Process: `.agents/skills/adversarial-plan-review`.
Approval is not authorization to implement; implementation gets its own code review.

## Tier

**Critical**, derived from the ladder (not raised or lowered): the slice adds a native-app client of
`copyInstrumentsCommit.ts`, a registered protected writer that overwrites a service's instrument lineup
and notifies people. The integrity half is read-only and would be standard alone.

## Rounds

| Round | Digest reviewed | Spec commit | Verdict | Streak |
|---|---|---|---|---|
| 1 | `c325b1bb…f456` | b6aaa4f3 | CHANGES_REQUIRED (3) | 0 |
| 2 | `42770b81…324d` | (round-1 fix commit) | CHANGES_REQUIRED (1) | 0 |
| 3 | `ea9b4522…cf87` | (round-2 fix commit) | CHANGES_REQUIRED (1) | 0 |
| 4 | `02217546…ff74e` | bc7e6e3c | APPROVED | 1 |
| 5 | `02217546…ff74e` | bc7e6e3c | APPROVED | 2 — done |

Each round was a fresh Fable 5.2 reviewer, one at a time, given only the brief, the immutable snapshot
under /tmp, its digest, the evidence pointers and the requirement.

## Blockers and dispositions (each verified against the code before acting)

Round 1:
1. D2's wire could not tell an empty seat from a reference to nobody, and its name-null rule was not the
   writer's dangling rule. FIXED: explicit seat state; `missing` = a `person._ref` not returned by the
   writer's member query (checked copyInstrumentsCommit.ts:120-126, roleWriteOps.ts:269).
2. «Clean» and «N» were undefined; `integrityQueueSummary` counts global entries only
   (serviceIntegrityQueue.ts:731), so the phone could show «Todo en orden» above a listed problem.
   FIXED: server-built summary over all entries, explicit `clean`, general/in-service split, four states.
3. The web copies FROM a past service (ServiceReadinessCard.tsx:324 has no date gate); the plan dropped it.
   FIXED: «Traer de otro día» reaches five weeks back; a past TARGET is declared non-scope.

Round 2:
1. `Entry.key` is `domain|kind|sorted ids` and a dangling entry's ids are missing members' ids
   (serviceIntegrityQueue.ts:424, 476-482), contradicting «no member ids». FIXED: D9a hashes the key; a
   no-member-id test over the whole answer.

Round 3:
1. The queue judges only three sources, so a failed snapshot roles or members read gave a false clean or
   invented dangling entries (serviceSnapshot.ts:93, 195-207; reproduced by the reviewer with the real
   functions). FIXED: D8a, `readIntegrityQueue` fails closed on those two reads (the MCP tool had the same
   hole and gets the fix).

No blocker was refuted; none was accepted without the check above.

## Non-blocking items

Adopted during the loop (reviewed by later rounds): reuse of the MCP integrity reads instead of moving
the web routes; real source keys; MCP `presentEntry` withholding; `compareServiceTime`; `maxDuration`;
`protectedReadAudit` and `draftGatingCoverage`; 401/403/503 copy; `published != false`; strict member read;
unknown-outcome catch-all with a same-read landed test; 75 s timeout; Inicio teardown; `stuck`; day-key
range; door module path. Declined: an undo for a copy (the web has none).

## Author-side process notes

- The churn cap (two substantive CHANGES_REQUIRED rounds) was reached after round 2. Round 3 ran under
  Frank's standing advance go-ahead of 2026-12-05 («No me preguntes por más rondas, usa las necesarias»),
  recorded in the ledger before round 3. Defect class across rounds 1–3: what crosses the wire about
  members, and what «clean» means when a read fails; consolidated in D2, D9a and D8a.
- The round-1 draft carried wrong premises the reviewer caught: the writer refusing a duplicate weekend
  target with `ambiguous_target`, and the web letting an empty source erase a target. Both corrected.

## Post-approval changes (UN-REVIEWED)

Amendments A1–A12 in the spec, from rounds 4 and 5's non-blocking notes. A1 REMOVES a planned edit
(D8a's change to the pinned snapshot mirror); the rest add states, copy and notes. None changes the write
door's contract.
