# Review log: native «Editar equipo» (A-W4)

Artifact: `2026-12-02-native-team-edit-design.md`.
Process: `.agents/skills/adversarial-plan-review/`: sequential fresh reviewers, each given only
the brief, the immutable snapshot and evidence pointers.

## Tier

**Critical**, derived from the ladder, not judged: the slice adds another mutation door onto a
production writer (`editRole`, a full-roster serializer under the role `_rev` and the weekend lock,
which queues «Te asignaron» / «El setlist cambió» notices), plus rule overrides (waivers) and a
lost-answer protocol. Two fresh approvals on identical bytes are required.

## Rounds

| Round | Reviewed digest | Verdict | Streak |
| --- | --- | --- | --- |
| 1 | `92ad8165…9b86` | CHANGES_REQUIRED | 0 |
| 2 | `9cb0c2d0…aaa44` | CHANGES_REQUIRED | 0 |
| 3 | `0b5dbf0b…6b54` | APPROVED | 1 |
| 4 | `0b5dbf0b…6b54` (same snapshot) | APPROVED | 2, done |

**Churn cap reached** after round 2: two rounds with verified blockers. A third round needs Frank's
go-ahead in advance; it was asked for on 2026-12-02 by a decision card. Meanwhile the implementation
went ahead on the branch only (reversible), on the plan as fixed after round 2. **Frank chose «Tercera
revisión y luego prod» on 2026-12-03 04:17Z**, which started round 3. The canonical file's digest was
checked unchanged after round 4 before any amendment was added.

Defect class of rounds 1–2: the phone's handling of the editor's answers left partial (unmapped save
refusals, then model-facing text and dropped warnings).

## Round 1 blockers

- **B1. The save's refusals were not all mapped**, so some answers could leave the screen with no
  way forward. **Verified** against `serviceEditor.ts` (the save's refusals return before the first
  `editRole`). **Fixed:** D8's save table is total, every answer settles to one screen and one action.
- **B2. The `hard_rule` refusal override was missing** (an unforced `place` or `exchange` refused
  with a prompt). **Verified** against `revise.ts` and the card's `storedModel.ts`/`useStoredEditor.tsx`.
  **Fixed:** D6 asks «¿Asignar de todos modos?» for a `hard_rule` on the LAST edit and resends it forced.
- **B3. Board-less and index-less answers were undefined.** **Verified** (`openMonth`'s refusals; the
  judge's refusal after a clean replay). **Fixed:** D5 passes a board-less answer through; D8 reverts
  to the landed list on a board-less refusal and keeps «Deshacer» on an index-less one.

Non-blocking notes adopted: `noticesUnconfirmed`; the reach narrowed to today or later (UI only);
«no disponible» is information, never a block; «Guardar de nuevo» sends the same body; the save
door's wrap pinned; `saveServiceEditsResult`'s importers pinned; a separate candidate counter; the
`needsCard` sentence; the save body from the raw JSON bytes; the CLAUDE.md waiver line.

## Round 2 blocker

- **B1. The editor's model-facing text would reach the phone** (it names tools, «la tarjeta», «el
  chat»), and dropping it would also drop the baseline-rule and song-leader warnings. **Verified**
  against `v3Copy.ts`, the card's `storedModel.ts` and `serviceEditor.ts`. **Fixed:** D5 never
  forwards `lines`; D7 adds the warnings to the check's answer as data (`warnings`); D10 makes the
  phone word every screen itself, with two vitests and an XCTest as guards.

Non-blocking notes adopted: «Guardar» gated on the answer being for the list on screen; a failed
check reverts the list; the door's 400/404 rows; the 40-edit cap; the module-level caller pin; the
«en este intento» copy; the rollback, TestFlight backend and bundle-weight notes; project-rules in
the docs list.

## Rounds 3 and 4

No blockers. Their non-blocking notes, with the code review's, became the spec's «Post-approval
amendments» A1–A6 (outside the approval, listed there as not reviewed): the D5 text, an exit after an
unknown save, where the header narrowing lives, the D8 re-judge row, `needsCard`, and the Tests section.
Declined for now: a vitest over a real editor answer (follow-up).
