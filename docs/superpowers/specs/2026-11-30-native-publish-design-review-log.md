# Review log: native «Publicar / despublicar» (A-W3)

Artifact: `2026-11-30-native-publish-design.md`.
Process: `.agents/skills/adversarial-plan-review/`: sequential fresh reviewers, each given only
the brief, the immutable snapshot and evidence pointers.

## Tier

**Critical**, derived from the ladder, not judged: the slice adds a second mutation door onto two
production writers (`publishReadyCommit.ts`, `roleUnpublishCommit.ts`). Publishing notifies every
assignee and, when the service has songs, sends «Setlist listo» to the whole worship team. Two
fresh approvals on identical bytes were required.

## Rounds

| Round | Reviewed digest | Commit | Verdict | Streak |
| --- | --- | --- | --- | --- |
| 1 | `04ed14dd…0a644ef6` | d6742454 | CHANGES_REQUIRED | 0 |
| 2 | `876dae3f…1ca481565` | 3cbd50ef | APPROVED | 1 |
| 3 | `876dae3f…1ca481565` (same snapshot) | 3cbd50ef | APPROVED | 2, done |

The canonical file's digest was checked unchanged after round 3 before any amendment was added.

## Round 1 blocker

- **The confirmation named a service from the list while the write asserted a revision from a
  fresh read.** The list row (A-W2's `DraftService`) has no `rev` and its age is unbounded, so an
  admin could confirm «Domingo 7» and publish a role that had since been moved or re-staffed.
  **Verified:** `DraftService` carries no revision (`ServiceMessages.swift`); the web binds the
  label and the rev to one `card.role`. **Fixed:** D2 returns the header, team and setlist state
  from the same snapshot as `rev`; the confirmation renders only from that answer; a newer read
  closes it when `rev`, `service`, `team`, the publish flags or the workflow codes differ.

Round 1 non-blocking notes, all checked against the code and adopted before round 2: any
unlisted status read as unknown; the no-action card falls back to the refusal labels; copy for
`ambiguous_target`; the post-commit throw sentence; `maxDuration = 60`; a D2 read on the
«Despublicar» tap; the real-parser wiring test; `canOverride` named display-only; the 401 resume
note; the drafts list's reach.

## Rounds 2 and 3

No blockers. Their non-blocking notes were adopted AFTER the confirming approval, as the spec's
«Post-approval amendments» A1–A9, **un-reviewed by a plan round**: the merge-range code review
checks them in the diff. In particular, round 3 found D2's rationale for `canUnpublish` without an
observation false (`loadRoleForWrite` always refuses a non-groupable role), so A1 narrows it.

## Process note

The server half was drafted while round 3 was running, before the second approval. It was
checked against the approved bytes afterwards and adjusted to the amendments; nothing was
committed before the approval.
