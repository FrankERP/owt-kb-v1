# Review log: native «Editar setlist» (A-W5)

Artifact: `2026-12-03-native-setlist-edit-design.md`.
Process: `.agents/skills/adversarial-plan-review/`: sequential fresh reviewers, each given only
the brief, the immutable snapshot and evidence pointers.

## Tier

**Critical**, derived from the ladder, not judged: the slice adds another mutation door onto a
production writer (`saveSetlist`, a full-array serializer under the target's `_rev` and the weekend
lock, which pushes and queues the «El setlist cambió» notice), plus a lost-answer protocol. Two fresh
approvals on identical bytes are required.

## Rounds

| Round | Reviewed digest | Verdict | Streak |
| --- | --- | --- | --- |
| 1 | `86d00eff…8341` | CHANGES_REQUIRED | 0 |
| 2 | `c02728bc…f6fc` | CHANGES_REQUIRED | 0 |
| 3 | `a6b43b77…0e23` | APPROVED | 1 |
| 4 | `a6b43b77…0e23` | APPROVED | 2 |

**Churn cap reached** after round 2: two rounds with verified blockers. A third round needs Frank's
go-ahead in advance; it was asked for on 2026-12-03 by a decision card. Meanwhile the implementation
goes ahead on the branch only (reversible), on the plan as fixed after round 2 (digest
`83ef4e7d…deea1`).

Defect class of rounds 1–2: what the phone may save over. The web editor's gates live in its client,
not in the writer, so a third client has to carry them itself.

## Round 1 — CHANGES_REQUIRED

Blockers (both verified against the code):

1. **Invalid stored content was editable and overwritable.** The web editor refuses a target whose
   content is invalid (`canEditSetlistResponse`), and `saveSetlist` has no such gate. Fixed: D5's
   `editable`/`issue` are the web gate's over the web GET's own body; D6 adds E1 on save.
2. **A stale song leader on a worship night looped on a 400.** The role writer does not prune
   `songs[].leads` when someone leaves Lead, and the writer answers it as a 400 no retry clears. Fixed:
   premise 6, D5's `inLead` and names, D6's `lead_changed`, D8's gating and row.

Non-blocking adopted: the default table row plus `ambiguous_target`, `bootstrap_outcome_unknown` and
401; the re-check after a resend answered stale; key normalization; the SR scan and
`DELIVERY_CAPABLE_IMPORTS`; the wire shape justified; the row projection instead of a second read;
the audit sites; the confirmation copy; the `storedRoleDate` note.

## Round 2 — CHANGES_REQUIRED

Blocker (verified): **the names of leaders outside Lead came from a hand-written query on
`_type == "member"`**; the member type is `teamMembers`, so every such leader would read unnamed.
Fixed: D5 uses `loadMemberNamesByIds` (`fairnessMembersByIdsQuery`), and a vitest asserts no member
query is hand-written in the door.

Non-blocking adopted: the 75 s client timeout and «Todavía no aparece guardado»; a landed key over 24
blocks «Guardar» and keys normalize on load; the special's stale wording; the audit list; the
special-role read moved into `setlistEditorRead.ts`; where the zod parse sits; the admin check on the
page; the private views widened; the observation checked before E1; the picker disabling duplicates.

## Frank's go-ahead for round 3

2026-12-03 23:13Z, by the decision card («Tercera revisión»). Between round 2 and round 3 the plan
changed only by the code review's correction of the protected-read audit lines (the module reads
through the canonical clients, so the audit needs no entry), giving digest `a6b43b77…0e23`. Round 3
reviewed a fresh immutable snapshot of those bytes; round 4 confirmed the same snapshot. Both digests
(snapshot and canonical) were checked equal after each verdict.

## Round 3 — APPROVED

No blockers. Non-blocking: the non-editable re-read in D8 (adopted, A2); D7's step citation and
`medley_tag` null (A5); «no past services» is a declared narrowing (Frank's call, unchanged); the
weekend date window (A4); medley adjacency is the phone's `MedleyTags.normalize` only, as on the web
(declined: parity).

## Round 4 — APPROVED

No blockers. Non-blocking: «stored equals sent» on an editable read only (A2); a first attempt
answered stale re-reads too (adopted, A1); `bootstrap_completed_reload` offering the same body again
(declined: the writer never returns it in a business write, verified in `roleWriteOps.ts`); a
non-bare stored `week` refused rather than disclosed (declined: existing behaviour shared with the MCP
tool, disclosed); leaving the sheet while «Todavía no aparece guardado» (declined: the leave dialog
already asks, and the wording is honest); Studio-only stored data looping on a 400 (declined: the
web's same behaviour); text slips (A5).

**Approved digest:** `a6b43b779734afa473830ea1e1695bc9131b3b645e41f067765b3c1973ef0e23`.
Approval is not authorization to implement or release; production still needs Frank's OK.

## Post-approval amendments (outside the approval)

A1–A5, listed at the end of the spec. A1 and A3 change phone code (`SetlistEdit.swift`), covered by
XCTests and the merge-range code review; A2 was already in the code; A4 and A5 are text.
