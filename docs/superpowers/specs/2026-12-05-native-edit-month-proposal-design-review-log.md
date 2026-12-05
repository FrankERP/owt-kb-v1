# Review log: native «Editar la propuesta» (A-M2)

Spec: `2026-12-05-native-edit-month-proposal-design.md` (critical tier: it adds two doors to the
proposal editor's production writer and changes the apply door's body). Process:
`.agents/skills/adversarial-plan-review/SKILL.md`, reviewers one at a time.

## Round 1: CHANGES_REQUIRED (2 substantive, both verified)

- **B1, the phone cannot name a service.** The proposal editor keys a service by the draft's
  `localId`, and the solve answer the phone holds carries only a label. Fixed: an additive `id` in
  the solve report, the app's solve answer and the save's services (`draftId` on the phone).
- **B2, a replayed save has no board and no waivers** (`proposalEditor.ts`, the replay branch).
  Fixed: the door completes a replay with a no-edit check on the child proposal; the waivers come
  from `rules.waivers`; `server_error` or an unknown code answers `outcome_unknown`.

Non-blocking findings adopted: a `ProposalSaveOutcome` type, no top-level prompt, confirms stated as
ordinals, every `rules.diff` line shown as a warning, waivers sent on every apply call, an
`expectedWaivers` answer re-confirmed on the phone, any refusal of the base check handled, row
category read from the row id prefix, the `seatChange` copy reused, A-M1's guards updated.

## Round 2: CHANGES_REQUIRED (1 substantive, verified)

- **B1, the save's `unfilled` would not mean what the solver's does.** Counting empty board targets
  disagrees with the solver's rule (a FOH target is never reported, undeclared instruments are
  dropped, a worship night's Lead, voice entries per missing person). Fixed: the save answers no
  `unfilled`; the phone moves the solve's own `unfilled` by the edit's per-label delta, and a test
  pins that an edit with no net change leaves it equal to the solve's.

Non-blocking findings adopted: a child refusal on replay reads as `.gone`, an unsettled edit blocks
«Crear» until «Confirmar cambio», the full code→copy table, `successor` dropped, helpers exported,
the diff item shape, `maxDuration` 60, warnings plus `appeared`, the apply door's superseded copy.

## Churn cap

Reached after round 2 (two rounds with verified blockers). The defect class of both rounds is what
the phone holds after a save: service identity, replay completeness, and the meaning of «sin
cubrir». A third round needs Frank's go-ahead; asked on 2026-12-05.
