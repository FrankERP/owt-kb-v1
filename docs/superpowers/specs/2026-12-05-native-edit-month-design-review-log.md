# Review log: native «Editar mes» (A-M3)

Spec: `2026-12-05-native-edit-month-design.md`. Process: `.agents/skills/adversarial-plan-review/SKILL.md`,
one fresh reviewer at a time (Fable 5.2), none shown the ledger, earlier reviews or this log. Frank's
standing go-ahead (2026-12-05): as many rounds as needed, no card per round.

**Tier: critical, derived from the ladder.** New doors onto five production writers (`editRole` through
the saved-month editor's save, `createRole` through `create_service`, the role DELETE through
`delete_services`, `swapRoles` through `swap_assignment`'s function, `commitFairnessMonths`) and changes
inside the saved-month editor's judge and save (a header date, a new row, a canonical diff). Two fresh
approvals on identical bytes.

## Rounds

| Round | Reviewed digest (SHA-256, prefix) | Verdict | Streak |
| --- | --- | --- | --- |
| 1 | `7a2166db` | CHANGES_REQUIRED (3) | 0 |
| 2 | `41afafcd` | CHANGES_REQUIRED (3) | 0 |
| 3 | `104298cb` | CHANGES_REQUIRED (2) | 0 |
| 4 | `cbe1f0d7` | CHANGES_REQUIRED (1) | 0 |
| 5 | `901b19a3` | APPROVED | 1 |
| 6 | `901b19a3` | ABORTED before a verdict (scope change by Frank) | 0 |
| 7 | `f455e3d5` | CHANGES_REQUIRED (1) | 0 |
| 8 | `4e536fc2` | APPROVED | 1 |
| 9 | `4e536fc2` | APPROVED | 2 (done) |

Rounds 8 and 9 reviewed the same immutable snapshot; its digest and the canonical file's matched before
and after each verdict. The post-approval amendments (A1–A14 in the spec) were added after round 9 and
are not reviewed.

## Round 1: CHANGES_REQUIRED (3, all verified)
- **New rows at the save.** The save's fresh board lacks a row that exists only in an edit list
  (`unknown_row`), and `diffTargets` is order-sensitive. Fixed: rows implied by the targets on both
  boards; a canonical diff at mint and compare.
- **A date move without a line or a force path.** Fixed: the `S.date` line; every occupant judged at the
  new date; `unconfirmed` as data for the forcing sheet.
- **A-W4's door would admit a new op.** Fixed: an exhaustive default in `teamEditCheckIssues`.

## Round 2: CHANGES_REQUIRED (3, all verified)
- **Swaps are an atomic writer on the web** (`swapRoles`), not draft edits. Fixed: an immediate swap door
  onto `swapAssignmentResult`; the board carries `rev`.
- **Chained date moves** passed the replay and failed at `editRole`'s stored occupancy. Fixed: a
  destination held by any stored role is refused at the check.
- **`HEADER` is shared with the chat's schema; the date rules would refuse unmoved past services.**
  Fixed: date rules only when the date changes; `allowDateMove` only for the phone.

## Round 3: CHANGES_REQUIRED (2, both verified)
- **The phone replayed the list after a save may have written** (ADR-0066's rejected class). Fixed: the
  «may have written» mark; later refusals drop the steps.
- **A forced header was a blanket waiver.** Fixed: a header's `confirms` names each finding.

## Round 4: CHANGES_REQUIRED (1, verified)
- **Per-occupant marks** (Tipo mismatch, «no declara») had no data on the wire. Fixed: flags from the web
  grid's own predicates. Also: a door-only schema so no registered tool (and no digest) changes.

## Round 5: APPROVED. Round 6: aborted
Frank chose (card, 22:10Z) to include «Registrar elegibilidad» and moves into another month. The spec
gained D11, D4l and D12; round 6, already running on the old bytes, was stopped.

## Round 7: CHANGES_REQUIRED (1, verified)
- **The Equidad sheet dropped the panel's «Motivo» column and the people outside the line.** Fixed: the
  full `PreviewRow` per tab, with tokens in place of member ids.

## Rounds 8 and 9: APPROVED
No blocker survived refutation. Their non-blocking notes became the amendments below where adopted.

## Declined, with reasons
- A dev rehearsal of the writers by an agent: the project's standing rule is that agents do not write
  on dev (`preview` writes the real dataset); Frank tests through TestFlight.
