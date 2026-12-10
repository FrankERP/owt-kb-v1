# Review log: J2a native «Planear Jóvenes» and the program editor

Tier: CRITICAL, derived from the ladder: a new client of four production writers (`ministryEventCommit.ts`: create,
update, delete, program; whole-array writes that owe emails), a second surface on the Jóvenes group-isolation read
(ADR-0081) in editor mode, and a second reader of the days a pastor marked (ADR-0090). Two sequential fresh approvals
on unchanged bytes required. Reviewers: fresh Fable 5.2 agents, one at a time, each given an immutable snapshot and its
SHA-256, the reviewer brief, the repository at the spec's commit and Frank's requirement.

| Round | Spec commit | Snapshot SHA-256 | Verdict | Streak |
|---|---|---|---|---|
| 1 | `f4aff511` | `d06a718fd5acafd1104baca8ef93440921c2c86da8770ae2e17aeab2f489d121` | CHANGES_REQUIRED | 0 |

## Round 1 — five blockers, all FIXED in `e69ebe80`

1. A stored person who left Jóvenes or was deleted: the write door reversed only over the roster. FIXED: D4 step 2
   reverses over roster ∪ the stored meeting's people read by this reader (`seenDate`), the module's own rule
   (`memberTokens.ts` header, A-M5's `reverser`); stored names cross beside each slot (D2); `createdByMe` on the card.
2. Outcome translation contradicted J1's client rules (a writer 403 would sign a person out of Jóvenes; D3's 404 looked
   like the rollout's). FIXED: D5's one answer table (`gone`, `stale`, `account_disabled`, `not_allowed`, `unknown`),
   messages from the web's `writeMessage`.
3. `away` trimmed to the month made a moved meeting's people look available. FIXED: the read's full window.
4. Leaders received away days with no screen that uses them (ADR-0090's «exposure without use»). FIXED: J2a asks for
   days only for an admin; J2b widens with «Clases».
5. `already_created` mapped to success could report a changed form as saved. FIXED: the web's words, close, reload;
   the form freezes after an unknown outcome.

Non-blocking adopted: pins named exactly (door module in `serviceCommitCallers` and `DELIVERY_CAPABLE_IMPORTS`, every
handler wrapped, read module apart), `jovenesAwayCoverage` (b) tree widened, `meetingToken` instead of spelling the type,
E6 corrected (`MCP_OAUTH_SECRET`, 503 without it, SECRETS.md note), `programEditable` without the date cut for the
meeting screen, a `kind`/form mismatch refused, `Card.rev` null handled, `viewer.led` from `ledGroupsIn`.
