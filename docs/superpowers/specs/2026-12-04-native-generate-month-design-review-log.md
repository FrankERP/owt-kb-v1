# Review log: native «Generar mes» (A-M1)

Artifact: `2026-12-04-native-generate-month-design.md`.
Process: `.agents/skills/adversarial-plan-review/`: sequential fresh reviewers, each given only
the brief, the immutable snapshot and evidence pointers.

## Tier

**Critical**, derived from the ladder, not judged: the slice adds a mutation door onto two production
writers one step removed (`createRole` and the fairness records' `commitFairnessMonths`, through
`apply_schedule`'s multi-document confirm with its receipts and recovery), plus a lost-answer
protocol on the phone. Two fresh approvals on identical bytes are required.

## Rounds

| Round | Reviewed digest | Verdict | Streak |
| --- | --- | --- | --- |
| 1 | `7158b0e6…abb9` | CHANGES_REQUIRED | 0 |
| 2 | `d6bbc4eb…7fc7` | CHANGES_REQUIRED | 0 |
| 3 | `a19132d3…f852` | APPROVED | 1 |
| 4 | `a19132d3…f852` | APPROVED | 2 |

**Churn cap reached** after round 2: two rounds with verified blockers. A third round needs Frank's
go-ahead in advance; it was asked for on 2026-12-04 by a decision card, and Frank chose «Sí, tercera
revisión». Meanwhile the implementation went ahead on the branch only (reversible). Rounds 3 and 4
reviewed the plan as committed after the code review (its status line and one paragraph on a failed
«Generar de nuevo» changed since round 2) and approved the identical bytes.

Defect class of rounds 1–2: what text the phone may show. Round 1 mislabelled a refusal's meaning;
round 2 found model-facing copy leaking through a field assumed to be browser copy.

## Round 1 — CHANGES_REQUIRED

Blocker (verified): **`solve_refused` and `solve_failed` had their meanings swapped.** `solve_refused`
is the pre-solve refusal (`runV3Auto`), `solve_failed` a solver outcome that is not a success,
including `no_solution_in_limit` (`v3Board.ts`'s settle). Fixed: the Evidence bullets, neutral
headlines, and «Reintentar» always offered on `solve_refused`.

Non-blocking adopted: the handle moved from the path to the body; `recordsSaved`/`retry` optional
with a fixture answer for phase 2's «nothing pending»; the doors' 400 and 4xx rows; the seat-clash
line pointing to the web; «NOT protected» gained the in-memory handle, the web-worded lines, who may
generate and the missing end-to-end run; the apply route's header says why it is unwrapped.

## Round 2 — CHANGES_REQUIRED

Blocker (verified): **an apply row's `detail` is `serviceRefusalLine`, the chat's copy**, which can
name tools (`STALE_COPY` says «vuelve a leer con get_service», reachable through `createRole`'s
`stale_revision`). Fixed: rows carry `code` and `clash` (D7, additive), `detail` is never forwarded,
and the wording guard scans every shown string for tool names, chat words and any snake_case word.

Non-blocking adopted: the malformed-handle test line removed (D2 wins); undecodable 200 rows for the
solve and the apply; `record_refused` per `detail`; the web's hand controls listed as Non-scope; the
reset of every choice stated; the state held in `AppModel` so reopening shows progress; a backgrounded
solve line; «Generar de nuevo» offered beside «Continuar».

Declined (follow-up): building `appMonthPlan`'s fixtures from real tool runs with fake dependencies.

Process note: implementation started on the branch before approval (reversible, branch-only), as
in A-W5.

## Round 3 — APPROVED

Refuted candidates: a regenerate after a partial create dead-ending on `month_has_services` (the
record answers `unchanged`); two racing applies creating twice (receipt mutex and phase 3); mail
through the unwrapped door (`published: false`); a wider trust boundary (guard order, live role,
origin binding).

Non-blocking adopted: `continueCreate` now refuses during a re-solve in the state machine itself,
not only in the view, with an XCTest. Accepted as stated: `solve_refused` always retryable; a 401
mid-create drops the plan.

## Round 4 — APPROVED

Refuted candidates: the same two as round 3, plus an endless automatic continue (a refused row
leaves no `pending` row; `unknown` stops at three calls), model-facing copy reaching the phone,
`waivers` or a foreign proposal reaching the writer, and a late create by an old proposal.

Non-blocking, follow-ups (the plan's bytes were left as approved): two first applies of one handle
racing the records create can show «No se pudo guardar el registro del mes» while the other call
still creates drafts (recovery through «Generar de nuevo» works; add it to «NOT protected» on the
next revision); a web pointer for a lasting `solve_refused`; the special's date picker could hide
past days and dates that already hold a service (the server refuses them safely).
