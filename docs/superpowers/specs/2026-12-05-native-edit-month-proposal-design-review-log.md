# Review log: native «Editar la propuesta» (A-M2)

Spec: `2026-12-05-native-edit-month-proposal-design.md`. Process:
`.agents/skills/adversarial-plan-review/SKILL.md`, one fresh reviewer at a time, none shown the
ledger, earlier reviews or this log.

**Tier: critical, derived from the ladder.** The slice adds two doors onto the proposal editor's
revision writer (`saveRevision`, a two-document transaction that marks the base `supersededBy`) and
changes the apply door's trust boundary (it forwards `waivers` to `apply_schedule`, the writer of the
month's records and drafts). Two fresh approvals on identical bytes.

## Rounds

| Round | Reviewed digest (SHA-256, prefix) | Verdict | Streak |
| --- | --- | --- | --- |
| 1 | `e308fe65` | CHANGES_REQUIRED (2) | 0 |
| 2 | `be36b277` | CHANGES_REQUIRED (1) | 0 |
| 3 | `1d2c1c27` | CHANGES_REQUIRED (2) | 0 |
| 4 | `ad7b27dc` | CHANGES_REQUIRED (1) | 0 |
| 5 | `82800cf2` | APPROVED | 1 |
| 6 | `82800cf2` | APPROVED | 2 (done) |

Rounds 5 and 6 reviewed the same immutable snapshot; its digest and the canonical file's matched
before and after each verdict. The post-approval amendments (A1–A10 in the spec) were added after
round 6 and are not reviewed.

## Round 1: CHANGES_REQUIRED (2 substantive, both verified)

- **B1, the phone cannot name a service.** The proposal editor keys a service by the draft's
  `localId`; the solve answer carries only a label (`reports.ts`). Fixed: an additive `id` in the
  solve report, the app's solve answer and the save's services (`draftId` on the phone).
- **B2, a replayed save has no board and no waivers** (`proposalEditor.ts`, the lost-answer branch).
  Fixed: the door completes a replay with a no-edit check on the child; waivers from `rules.waivers`;
  `server_error` or an unknown code answers `outcome_unknown`.

## Round 2: CHANGES_REQUIRED (1 substantive, verified)

- **B1, the save's `unfilled` would not mean what the solver's does** (board targets: FOH rows never
  reported, undeclared instruments dropped, a worship night's Lead, one entry per missing person).
  Fixed: no `unfilled` in the save; the phone derives «Sin cubrir» from the solve.

## Round 3: CHANGES_REQUIRED (2 substantive, both verified)

- **B1, an overlapping resend of the same body is answered `superseded`.** Both sends carry one
  `saveId` but mint different child handles; `saveRevision` recognises only its own child
  (`proposalStore.ts`), so the loser never reaches the `saveId` comparison, and the phone would say
  «cambió en otro lado» about its own landed save. Also «Editar» was offered while a save was
  unsettled. Fixed: the door asks the save once more on `superseded`; «Editar» only with a handle,
  no create started, no `unsettledEdit`; a test pins the overlapping resend.
- **B2, the spec contradicted itself on `unfilled`** (still in the replay bullet, D7 and the tests).
  Fixed everywhere; «Sin cubrir» computed from the solve's baseline, never the previous card.

## Round 4: CHANGES_REQUIRED (1 substantive, verified)

- **B1, A-W4's «Descartar y volver a cargar»** (`TeamEditViews.swift`, `discardPending` in
  `TeamEdit.swift`) on a proposal: the empty check on a base the landed save superseded answers
  `superseded`, losing the body and every earlier edit. Fixed: hidden for a proposal target,
  `discardPending` refuses there, unknown and network loss map to `.unknown`; an XCTest pins it.

## Rounds 5 and 6: APPROVED

No blocker. Non-blocking notes adopted as amendments A1–A10 (refusal keying by code and detail,
confirmed findings listed at «Guardar», the replay completion's seat row, no base call for a
candidate check, release order and rollback, the `id` in the chat's structured answer,
`unsettledEdit` cleared when a new solve lands, two more «not protected» lines, the full list of
tool-side exports, the saved services' order).

Non-blocking notes adopted during rounds 1–4 are in the spec itself (changes `[]` for no change,
the save body narrowed like the check, a check refusal that closes the sheet, the near-limit line,
the fairness records wording, `CreateEnd.waiversChanged` mid-create, the end-to-end test on the
in-memory editor fixtures, the ADR-0062 pointer, the save schema's bounds).

## Process notes (author side)

- **Churn cap exceeded with Frank's go-ahead.** After round 2 Frank chose a third round by card
  (2026-12-05 18:59Z, «dos revisores nuevos»); after round 4 he wrote «No me preguntes por más
  rondas, usa las necesarias» (19:19Z), which covered rounds 5 and 6.
- The defect class across rounds 1–4 was one: what the phone holds after a save (the service's
  identity, the replay's completeness, the meaning of «Sin cubrir», a resend's race, a reused A-W4
  control that assumes a stored service). Each round found a different face of it.
- An early draft of the spec was committed in the card-redesign PR (#297) by a broad `git add`;
  harmless (docs only), named in that PR.
- This log was kept out of the working tree while rounds 3–6 ran, so no reviewer could read it.
