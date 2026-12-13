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
| R6 | 7fd9aeb2 | 4363c776 | APPROVED | 1 |
| R7 | 7fd9aeb2 | same bytes | APPROVED | 2 (done) |
| R8 | 118e7383 | 12a92f8b | APPROVED | 1 |
| R9 | 118e7383 | same bytes | CHANGES_REQUIRED | 0 |
| R10 | ac0113a2 | 9f67932c | APPROVED | 1 |
| R11 | ac0113a2 | same bytes | APPROVED | 2 (done) |

R8 onward reviews a redesign Frank asked for after R7, not a fix: on 2026-12-13 he chose that an aviso stays
when its push switch is off («lo más correcto es que el aviso se quede, aunque su celular ya no suene»), the
opposite of R5's rule. The coordinator relayed his words and asked for the redesign to be reviewed. The loop
restarted from a streak of 0.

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

- **R9-B1, no screen can turn a push category off.** The phone's `email-prefs` door refuses everything but the
  five email fields (`app/api/app/v1/me/email-prefs/route.ts:22-26`) and the web profile sends only email fields
  (`ProfilePanel.tsx`), so D2's rule protected a state nobody could set, and D8's footer described switches that
  do not exist. Verified. Put to Frank as a scope choice; he answered «agregalos ya» (2026-12-13 06:40Z). Fixed:
  D9 adds a `push-prefs` door, `pushPrefs` on the settings read and a «Push» block in the profile.

No blocker was refuted; all eight survived independent verification.

## Process failures on the author's side

- **Churn cap.** R1 and R2 were substantive, which reached the cap. Frank's explicit go-ahead («Seguir
  revisando», 2026-12-13 05:38Z) was obtained before R3. It was read as continuing the loop to approval, not
  as one more round; R3, R4 and R5 were also substantive. Recorded here so the reading is visible.
- **R8 onward** was a user-directed redesign, reviewed at the coordinator's request; R9's blocker was a scope
  question and went to Frank before any edit.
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

From R6 to R11, still open after the redesign, to be settled in the implementation and checked by its code
review. (R6's «profile copy says a switch hides avisos» and the shared `wantsPush` are obsolete since R8's rule.)

- Approval path: `muted` must survive `approvalPush.ts:111`, which nulls the setlist when push recipients are
  empty and so also gates the `after()` block and the `due` check; `changedPushDue` gates the silent group as on
  the PUT; a named approval test where the whole audience is muted.
- `sendPush` composes delivery and record with `Promise.allSettled` (or a record that cannot reject).
- One exported `resolvedPushPrefs` beside `optedIn`, used by push.ts, `setOwnNotifPrefs`' echo, the settings
  read and the `push-prefs` answer.
- Contract fixtures: regenerate `native/contract/profile-bodies.json` (`UPDATE_PROFILE_CONTRACT=1`) for
  `pushPrefs` and the `push-prefs` answer; add fixtures for the three notices doors.
- `serviceCommitCallers.test.ts` pins `memberNoticeCommit`'s importers and the `push-prefs` route under
  `notifPrefsCommit`.
- Writer guard test exempts `scripts/cleanup-member-notices.mjs`; CLAUDE.md and docs/agents/project-rules.md
  name the single writer and that exception together.
- Hints: leads get «Mensaje del pastor» under `proposals`, so the «Asignaciones y mensajes» hint must not
  promise it to them; word the hints by what each category actually carries.
- The «Push» block draws its own failure line (today `prefsLine` is drawn only under «Correos»).
- `MinistryMenu.row` wording («· N pendientes») and its tests change with D8's row text.
- D2 wording: `"off"` is the live value `setOwnNotifPrefs` writes; only `"assigned"` is legacy.
- D6/D4 «marked read unseen» window is not strictly 1500 ms (a timed-out create can commit later); harmless,
  reword in the docs. A non-ISO `through` is a 400; normalize with `new Date(through).toISOString()`.
- D1 cites `PUSH_BLOCK_FLOOR_MS` for the availability push, which has its own `CONFLICT_PUSH_FLOOR_MS` (also
  2000 ms).
- Preview recording: no iOS build reads dev (Debug is localhost, Release is production). Decide between skipping
  `preview` and keeping it with the reason corrected.
- A second `ifRevisionId` conflict answers 503 and the phone rolls back; the cap log carries a count only.
- Row times: «hace N h», then «Hoy/Ayer» by calendar day as Activity.swift does.
- On preview, a setlist PUT's layer-2 sweep can start up to 1.5 s later; note it beside the sweep-budget risk.
- More than 50 unread: the badge clears only through «Marcar todo».
- ADRs for recipients-only visibility and for keeping an aviso on mute; the isolation exception (a former member
  reads old avisos for 60 days) gets a line in the docs.
- Tell Frank: Jóvenes unread stays 0 until N-N2; ask the Alabanza email-only question.
- Watch `[notice] record failed reason=timeout` for a week after release.
