# Review log: «Avisos» N-N1 (2026-12-11-member-notices-design.md)

Adversarial plan review per `.agents/skills/adversarial-plan-review/`. Approval is not authorization to
implement: the spec still goes to Frank, and the implementation gets its own fresh code review.

## Tier

**Critical**, derived from the ladder, not raised by judgment: the plan adds a new production server writer
(`memberNoticeCommit.ts`, two new private document types in the production dataset) and a read-state protocol
with concurrent writers (two phones, `ifRevisionId` retry). Two sequential fresh approvals on identical bytes.

## Rounds

| Round | Digest (SHA-256, first 8) | Spec commit | Verdict | Streak |
|---|---|---|---|---|
| R1 | 12f9a3ad | bf78f626 | CHANGES_REQUIRED | 0 |
| R2 | 447277ac | c017a66d | CHANGES_REQUIRED | 0 |
| R3 | dd91ad5a | 86053dbf | CHANGES_REQUIRED | 0 |
| R4 | 5b832a37 | 3c8b993e | CHANGES_REQUIRED | 0 |
| R5 | d889095e | b664510d | CHANGES_REQUIRED | 0 |
| R6 | 7fd9aeb2 | (this log's parent) | APPROVED | 1 |
| R7 | 7fd9aeb2 | same bytes | APPROVED | 2 (done) |

Every round used a brand-new reviewer with only `reviewer-brief.md` and the cold packet (snapshot path and
digest, repository at current main, evidence pointers, Frank's verbatim requirement). Snapshot and canonical
digests were checked equal before each round and after each verdict.

## Blockers and dispositions

- **R1-B1, read state shared across origins** (preview writes the production dataset). Verified from D4's state
  id, which carried no origin. Fixed: state per origin.
- **R1-B2, a 100-entry `readIds` cap would bring read avisos back as unread.** Verified from D4 and the volume
  estimate. Fixed: list bounded by the 60-day window and the cursor; a 500 cap compacts into the cursor and may
  overflow rather than un-read anything.
- **R2-B1, the setlist audience is narrowed before `sendPush`.** Verified at `notifyTargets.ts:59-69`. Fixed by
  stating it.
- **R2-B2, `originKey` vs the URL form of `canonicalOrigin()`.** Verified at `app/mcp/oauth/origin.ts:12-14`.
  Fixed: a pure `originKey()` map.
- **R3-B1, D6's `isMinistryMember` filter hid `proposals` avisos from admins outside Alabanza**, who are pushed
  through `ADMIN_RECIPIENTS_QUERY`. Verified at `ministryAccess.ts:18-20`, `proposalNotifyQueries.ts:34`,
  `native/ios/Backstage/API/Jovenes.swift:604`. Fixed (later simplified in R5's fix to recipients-only
  visibility).
- **R4-B1, D2 called `notifPrefs.setlist` a scope shared with email.** It is the push switch
  (`notifPrefsCommit.ts:40`); email is `emailSetlist` (`notifyPrefs.ts:15`). The PUT/publish paths pre-filter
  (`serviceMutationSideEffects.ts:1460-1490`) and stage 9 does not (`outboxFlushPush.ts:171-181`), so one switch
  behaved two ways. Verified. Fixed with a second aviso audience (`noticeRecipients`).
- **R5-B1, that second audience could not reach approval (per-person folding, `approvalPush.ts:79-93`) or
  publish (day-count payloads, `serviceMutationSideEffects.ts:291-295`), and early returns were keyed on the
  push list.** Verified. Fixed by redesign, not patch: the rule became uniform, «a push switch turned off
  silences that kind, buzz and aviso», applied by a shared `wantsPush` inside `recordNotice`. Every setlist path
  already agreed with it, so no setlist code changes and the second audience was removed. Visibility became the
  recipient list alone.

No blocker was refuted; all seven survived independent verification.

## Process failures on the author's side

- **Churn cap.** R1 and R2 were substantive, which reached the cap. Frank's explicit go-ahead («Seguir
  revisando», 2026-12-13 05:38Z) was obtained before R3. It was read as continuing the loop to approval, not
  as one more round; R3, R4 and R5 were also substantive. Recorded here so the reading is visible.
- **Same defect class every round:** a contract about who receives or sees an aviso, stated without grounding
  in every code path (read-state identity, setlist audience, visibility, the second audience). R4's fix
  introduced R5's blocker. The remedy that converged was removing the second audience, not refining it.

## Non-blocking items

Adopted during the loop (reviewed by later rounds): honest D1 timing for callers that read their audience
inside the bound; `visibility: "async"`; the A2 preview-sweep line; the email-only narrowing named in Out and
marked **Frank**; dot-free `readIds` key; push tests mock `recordNotice`; guarded record race; parallel-create
failures accepted; prune never throws; cleanup script for rollback; plain-string recipients; local-run writes
named; 300 cap stated; sweep-budget risk line.

Declined: adding the types to `protectedReadAudit`'s `PROTECTED_TYPES` (that list covers service and
coordination types read through `operationalClient`; `appPushDevice`, the precedent copied, is not in it).

## Post-approval: carried to implementation, not in the approved bytes (un-reviewed)

From R6 and R7, to be settled in the implementation and checked by its code review:
- Preview recording: no iOS build reads dev (Debug is localhost, Release is production), so preview-origin
  avisos have no reader. Decide at implementation between skipping `preview` in `recordNotice` and keeping it
  with the reason corrected.
- Normalize `through` server-side (`new Date(through).toISOString()`) before comparing ISO strings in GROQ.
- Profile «Notificaciones» copy says a switch also hides those avisos.
- Writer guard test scope allows `scripts/cleanup-member-notices.mjs`.
- A second `ifRevisionId` conflict answers 503 and the phone rolls back; the cap log carries a count only.
- «Ayer» (if shown) follows the CDMX calendar-day rule.
- `memberNoticeCommit.ts` classified for F5 (`DELIVERY_CAPABLE_IMPORTS`, caller pins) or the doors follow the
  `appPushDeviceDoor` precedent.
- `wantsPush` in a leaf module so push.ts and memberNoticeCommit.ts do not import each other.
- On preview, a setlist PUT's layer-2 sweep can start up to 1.5 s later; note it beside the sweep-budget risk.
- More than 50 unread: the badge clears only through «Marcar todo».
- Compaction with no unread can mark a late-committing aviso read unseen (past 500 entries only).
- Isolation exception (a former member reads old avisos for 60 days) gets a line in the docs.
- Watch `[notice] record failed reason=timeout` for a week after release.
