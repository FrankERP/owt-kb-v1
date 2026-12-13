# Review log: MA1 member activity detail (2026-12-13)

Artifact: `2026-12-13-member-activity-detail-design.md`. Skill: `.agents/skills/adversarial-plan-review/`.

## Tier

Critical for D1–D6 and D9: a new production server writer of private per-member records fed by member
requests, and new admin reads of an audit trail served to the web and to a 90-day bearer-token client. D7, D8
and D10 (UI over the approved writer and reads) are standard and were reviewed as context only.

## Rounds

| Round | Snapshot digest (SHA-256) | Verdict | Blockers | Disposition |
|---|---|---|---|---|
| 1 | `3cac747f…` | CHANGES_REQUIRED | 3 | all fixed |
| 2 | `f2b04932…` | CHANGES_REQUIRED | 1 | fixed |
| 3 | `abf3d9f0645fca4b5ffdb7db2206d4106c839c35918c7077a5467b123fda88e2` | APPROVED | none | — |
| 4 | `abf3d9f0645fca4b5ffdb7db2206d4106c839c35918c7077a5467b123fda88e2` | APPROVED | none | — |

Each round ran one fresh reviewer at a time, given only the reviewer brief and the cold packet (snapshot path
and digest, repository, evidence pointers, Frank's requirement verbatim). The churn cap was reached after round
2 (two rounds with verified blockers); Frank gave the go-ahead for round 3 on 2026-12-13 07:01Z
(«Sí, otra revisión»). Rounds 3 and 4 approved the same immutable snapshot.

## Blockers and dispositions

- R1-1 (fixed): the Leads' messages live in `setlistProposal.messages[]`, not only `serviceThread`; the history
  read missed them. D5 now reads both.
- R1-2 (fixed): weekend roles store their date in `week`, not `date`. D5 projects `coalesce(date, week)` and
  labels through `serviceLabel`.
- R1-3 (fixed): non-worship people would have been recorded without ever seeing the notice, which lives on
  worship pages. D3 records worship members only.
- R2-1 (fixed): the round-1 fix gated the availability routes on worship, which would have broken their
  ministry-neutral contract (Kids-only and Jóvenes-only people mark days there). D3 keeps every existing route's
  guard and answer byte for byte and gates only the added recording.

## Process failures

None. No invalid or ambiguous verdicts.

## Post-approval changes (un-reviewed; the merge-range code review covers their implementation)

Adopted from rounds 3 and 4's NON-BLOCKING notes after the second approval, so the canonical file's digest
differs from the approved snapshot:

1. D2.1 / D5 / D6: protected types (roles, proposals) read through `operationalClient` (the
   `protectedReadAudit.ts` contract); the record through the write client (writer) or `serverClient` (read).
2. D6 web: per-role seat filter through `assignedSeatsByRoleQuery`, not the union `assignedMemberRefsQuery`;
   ids regex-checked and passed only as params.
3. D2.2 / D3: removed stale wording that the ping answers 204 or parses a body; the ping stays byte for byte;
   the service-view route answers 204 for a written or ignored view and 400 for a bad body; the «needs: self»
   line is scoped to the availability POST.
4. D5: the second read is fail closed; the widened failure surface of «Actividad» is stated; proposal messages
   exclude `kind == "system"`; `pastor_message` reads «Puso el mensaje del pastor»; the «last edit per proposal
   only» limit is stated; the history `id` input is defined; «Disponibilidad actualizada» shows «desde …» when
   empty; a no-change web save and a Kids override are stated.
5. D7: the seen date is shown on tap, not only in a tooltip.
6. D8: both notice doors check the write token first; the notice and the profile line are shown to worship
   members only.

Declined: the 60-entry `views` cap can drop an old view of an upcoming service for a heavy browser (kept;
unlikely at 44 members, revisit if seen).

## Implementation notes (2026-12-13, after approval)

Small departures found while building, none of which changes a decision's contract:

1. D4: the availability change is recorded inside each availability route's existing `after()` that already
   runs only when the stored DAYS changed, first in that callback. So a save that only edits a note records
   nothing, the same way the «Ajustar» proposals ignore it. This REPLACES D5's line that a web save changing
   nothing still records. The spec's «after a successful commit» still holds.
2. D7: «Visto por servicio» on the web card is an eye beside each seat holder who opened the service, and one
   line under «Equipo», «Lo vieron N de M», that opens the list with «Lo abrió el …» / «Aún no lo abre». The date
   is in the list itself, so it reads on a phone with no tooltip (round 3's note 5).
3. D4 web: a weekend card names its role by `serviceId`, a special by `roleId`; the client sends whichever the
   card has. The hero records on mount, a folded card on its first open; `sessionStorage` per role, 30 min.
4. Member delete: `deleteMember` removes the person's `memberActivity.<id>` record after the member delete
   succeeds (best effort; a leftover record names no one and is never read without its member).
5. D2.5 / D4: the web does NOT wait for the day ping before sending a view. The ping records inside `after()`,
   so its response says nothing about the write; the two writes may race on a first load, and the writer's one
   re-read retry covers the usual case. A rare third concurrent write can be dropped (a lost view, re-sent on
   the next open after 30 min).
6. D5: «con la versión nueva» on the iPhone count is not built. Instead, both apps show «Contando desde el …»
   while the record is under 30 days old, and «Días activos: sin registro todavía» when there is no record, so
   zeros never read as «never came» (the review's MEDIUM 2).
7. `scripts/dev-verify.ts` seeds `owt_seen_off`, which turns the web's view call off, so the read-only runner
   still never posts (the review's MEDIUM 1; pinned in `devVerifyPingKey.test.ts`).
8. Known and left: an in-flight iPhone record from a signed-out person may touch the next person's throttle
   (harmless), and the notice sheet sits beside other sheets on Inicio (cosmetic).
