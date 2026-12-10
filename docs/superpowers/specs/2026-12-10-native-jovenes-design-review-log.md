# Review log: J1 native «Jóvenes» for the pastors

Tier: CRITICAL, derived from the ladder: a second surface on the Jóvenes group-isolation read (ADR-0081, an ACL
boundary) for a 90-day bearer-token client, and a new client of a production writer (`updateMinistryEventPart`,
which rewrites a meeting's `program` and owes emails). Two sequential fresh approvals on unchanged bytes required.
Reviewers: fresh Fable 5.2 agents, one at a time, each given an immutable snapshot and its SHA-256, the reviewer
brief, the repository at the spec's commit and Frank's requirement.

| Round | Spec commit | Snapshot SHA-256 | Verdict | Streak |
|---|---|---|---|---|
| 1 | `f9b9eac5` | `8fbbb4b024043e1d73922195c8c48adfa42caa970df1c8563783320978747f9b` | CHANGES_REQUIRED | 0 |
| 2 | `f4ed8e81` | `d843b601f691c89ac0bd1a31f5c1dba67cbdc0af1ac7f8f8d4626e0af7406503` | APPROVED | 1 |
| 3 | `2fb02042` | `99707b6395ea7869dfba79add14d9597fbdc204e9314b85adf591ec275b9afc1` | APPROVED | 1 (reset: the author edited after round 2) |
| 4 | `2fb02042` | `99707b6395ea7869dfba79add14d9597fbdc204e9314b85adf591ec275b9afc1` | APPROVED | 2 — done |

## Round 1 — blocker

1. **D5 left a person in neither Alabanza nor Jóvenes with no screen.** FIXED. Checked: `authorizePerson.ts`
   admits any active member; `MainTabs` (RootView.swift) gives such a person `HomeView` as the one destination, their
   way to «Mi disponibilidad» (needs "self") and the profile; D5 as written dropped Inicio for every non-worship
   person. D5 now has a destination table (Inicio dropped ONLY for Jóvenes-and-not-Alabanza), the Jóvenes screen
   carries the top bar with the profile and starts the availability load, and a Swift test covers five people.

Non-blocking adopted from round 1: the `serviceCommitCallers.test.ts` pin (D10, D11); D1's rationale corrected
(the meeting page reads editor mode for planners) and the draft case moved to Non-scope; the program-editor
narrowing named in Non-scope (and put to Frank on a card); UTF-16 lengths, one-line helpers and trimmed compares;
«Llenar/Editar mi parte» from the step's `pending` and forms' `owes` (never `partGaps` ported); `rev: null`
handling and applying the answered `rev`; E1's premise about the dotted id corrected; the form's remaining
inline words moved to the shared table; midnight reload and the Calendario's `date >= today` cut; the
403-before-404 note for the ADR.

## Round 2 — approved, then the author edited

Round 2 approved `d843b601`. Its notes included a real hole in D4 (after an unknown outcome, adopting the reloaded
revision could overwrite a co-responsable's save without the look the web forces), so the author adopted it and
other notes (window narrowing and the admin's other-group meetings in Non-scope; 403/404 on the Jóvenes tab; the
destination fallback for a notice; the writer's «inactive» 403 → `account_disabled`; the lede rule; fixtures under
`__tests__`; a shared case file for the Swift ports). That edit reset the streak; rounds 3 and 4 ran on the new bytes.

## Rounds 3 and 4 — approved on `99707b63`

No blockers. Their non-blocking notes became amendments A1–A17 in the spec (A18–A20 came later, from the build and its code review), NOT covered by the approval.

## Process notes

- Round 1's reviewer and the brief asked for a WORKLOG trailer; the project retired it (CLAUDE.md), so later
  packets said to omit it.
- Rounds 1 → 2 had verified blockers only in round 1, so the churn cap was not reached. Frank's standing go-ahead
  for as many rounds as needed («No me preguntes por más rondas, usa las necesarias», 2026-12-05) stands anyway.
- Two reviewers asked that the program-editor narrowing (D9) get Frank's yes before the build. It was put to him
  on a decision card (recommended: J2), and the build proceeds on the recommended option while he decides; the
  phone side of D9 is a link, so either answer changes no server contract of this slice.
