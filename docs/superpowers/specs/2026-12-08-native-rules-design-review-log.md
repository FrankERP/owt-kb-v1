# Review log: native «Reglas del planeador» (A-M4)

Spec: `2026-12-08-native-rules-design.md`. Process: `.agents/skills/adversarial-plan-review/SKILL.md`,
one fresh reviewer at a time (Fable 5.2), none shown the ledger, earlier reviews or this log. Frank's
standing go-ahead (2026-12-05): as many rounds as needed, no card per round.

**Tier: critical, derived from the ladder.** New mutation doors onto the production writer of the
`solverConfig` document (`saveRuleEdits` → `commitSolverConfigFields` under `ifRevisionId`), a widening
of who reaches the by-parts writer (worship admins, as the web panel), and a change inside the shared
pure module `ruleEdits.ts` whose text the save's token binds. Two fresh approvals on identical bytes.

## Rounds

| Round | Reviewed digest (SHA-256, prefix) | Commit | Verdict | Streak |
| --- | --- | --- | --- | --- |
| 1 | `b9cace1b` | 54339c46 | CHANGES_REQUIRED (1) | 0 |
| 2 | `7ae721d9` | 9125fb4b | APPROVED | 1, then reset by the author's edits |
| 3 | `12567a6b` | 524f41da | APPROVED | 1 |
| 4 | `12567a6b` | 524f41da | APPROVED | 2 (done) |

Rounds 3 and 4 reviewed the same immutable snapshot; its digest and the canonical file's matched before
and after each verdict.

## Round 1 — blocker

1. **The draft's rebase was specified two contradictory ways, and the emptied-card shortcut overwrote a
   concurrent admin's clause.** Verified: D6b/D6c dropped base-equal keys while D6g and the tests kept a
   clause removal for a vanished card as an op (which `existingCard`, `removeCount`,
   `removeNotTogether`, `removeTogether` in `ruleEdits.ts` refuse, failing the whole check); and a
   stored `card(person) = absent` key would derive `removePerson` over a clause another admin added.
   **Fixed:** a base value for every key kind when the thing is absent (such keys drop), no card-level
   key, `removePerson` derived against the CURRENT base only when the card would be empty, a refusal
   strip for refusals that follow no «Listo», tests for each case.

Non-blocking items adopted in the same edit: all handlers wrapped in `withVerificationRunContext` with
`appRulesDoor` in `DELIVERY_CAPABLE_IMPORTS` (checked the fixture: `solverConfigCommit` and
`appSetlistEditDoor` are there); the GET's read placed in `solverConfigCommit.ts` so ADR-0092's read
scan covers it; a toggle verdict per list row; D9 gaps (identical pairs, weeks above 5, two cards); the
registered-month note's real scope; chat-worded sentences made unreachable; the proposal note in S4;
`docs/SECRETS.md`; a bound on rereads; 503 for a failed read in the check. The author also corrected
its own new claim that a locked card could be removed whole (it has no keys, so no op can be derived).

## Round 2 — approved, then edited

Approved with seven non-blocking items. The author adopted them, which reset the streak: stable person
keys (`pkey`, an HMAC of the member id or the stored token) so a rename, an alias mismatch or the
renumbering of id-mode orphan labels never moves a draft key; a Proof section (no agent writes the
rules on dev or production; Frank's first write on TestFlight); more D9 gaps; zero ops never sent; the
30 cap after a rebase; the vocabulary's codes; views only from the read; the `ruleTokens.ts` header.

## Rounds 3 and 4 — approved

No blockers. Their non-blocking items were merged into post-approval amendments A1–A18 (not reviewed):
test wording leftovers, the sheet's base, the orphan-key fold, `twoCards` by the server's predicate,
locked pairs and groups, list-row strings, keyless clauses, status codes and the 40-name pool limit,
in-place edits of rules naming a non-addable person, a silent reread before a refusal strip, the
`present: false` copy, refusal codes, the CLAUDE.md reader sentence, rollback, and the D2 decision put
to Frank on a card.

## Author-side process notes

- Round 4's reviewer ran `get_solver_rules` and a no-op `check_rule_edits` against production through
  the chat connector (read-only; nothing written, no token kept). Recorded in A17.
- No churn cap was hit: one round with a verified blocker.
