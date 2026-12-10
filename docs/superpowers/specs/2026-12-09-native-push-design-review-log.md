# Review log — Native push notifications on the iPhone (N-P1)

Tier: critical (a new mutation trust boundary binding a phone to a member; a notification audience on the hot
path of every assignment, setlist, proposal and reminder notice; a secret reaching Production; new work in the
outbox sweep). Two fresh approvals on identical bytes required. Reviewers: one fresh Fable 5.2 reviewer per
round, `.agents/skills/adversarial-plan-review/reviewer-brief.md`, no prior findings handed over. The churn cap
(two rounds with verified blockers → stop) was passed under Frank's standing go-ahead (2026-12-05): «No me
preguntes por más rondas, usa las necesarias». Frank widened the scope mid-review (2026-12-09 17:40Z setlist and
team rule, 17:43Z messages and availability conflicts; 18:19Z key/leader push confirmed on a card); rounds 6
onward reviewed the widened plan.

| Round | Snapshot digest (SHA-256, first 16) | Verdict | Blockers | Disposition |
|---|---|---|---|---|
| 1 | 1dbbfd499687068f | CHANGES_REQUIRED | 1 no send-time check that the device's session was still alive; 2 the phone's session end did not cover every cause; 3 a tap that cold-starts the app had nowhere to wait; 4 command-line manual signing breaks with a Swift package | verified and fixed: `readAppGrantsForPush` + `appGrantLive`; one `sessionEnded` from every cause; `pendingPushRoute`; signing moved to the target's Release xcconfig |
| 2 | 27698c3efc7bf42e | CHANGES_REQUIRED | 1 another origin's grant pruned (local dev shares the data); 2 account switch after an offline sign-out kept the old token bound; 3 no delivery proof, non-prune FCM errors unlogged | verified (`origin.ts:27-33`, `grantStoreProtocol.ts:219-228`, `push.ts:73-82`, `NOTIFICATIONS.md:534`) and fixed: other origin skipped never pruned; pending token delete gates registration, explicit token fetch at sign-in; per-code log line, «Probar notificación», acceptance section |
| 3 | c588bc7451e08f28 | CHANGES_REQUIRED | 1 «Setlist listo» had no push on approval or publish; 2 the one setlist push was fire-and-forget outside `after()` | verified (ADR-0054:46, `serviceMutationSideEffects.ts:146-159`) and fixed: D9 |
| 4 | 9cef954b5af57e25 | CHANGES_REQUIRED | 1 a hung FCM would starve the reminder cron's emails; 2 the MCP reports' descriptors went stale | verified (`service-reminders/route.ts:48`, `serviceEveReminder.ts:307`, `reports.ts:1-17`) and fixed: D10 (emails first), D9 descriptors |
| 5 | f989ffbbb32a1b20 | CHANGES_REQUIRED | 1 publish awaited one push per service before its non-retried email batch | verified (`serviceMutationSideEffects.ts:447-455`, `assignmentEmail.ts:188`) and fixed: D12 |
| 6 | 10328b1e3811cd9b | CHANGES_REQUIRED | 1 the CHANGED debounce keyed on the notice's existence (a key-only save swallowed a song change); 2 the team note dropped its leads; 3 the team rule silently covered additions only | verified (`setlistNoticeEligibility.ts:18-28`, `serviceThreadCommit.ts:608`, `serviceMutationSideEffects.ts:333-358`) and fixed: debounce on song refs; leads only out of the pastor kind; removed and moved people + admins |
| 7 | 3158be5210c26b9c | CHANGES_REQUIRED | 1 no past-date gate on team pushes; 2 per-write collapse impossible across multi-role writers; 3 the review pushes opened Inicio | verified (`roleSwapCommit.ts:403`, `serviceDeletes.ts:373`, `serviceEditor.ts:1551`, `serviceMutationSideEffects.ts:1236`) and fixed: team pushes ride the outbox flush (stage 9), past gate on the immediate pushes, `notifyProposalReview` path |
| 8 | 01dbb925672c48fa | CHANGES_REQUIRED | 1 a Lead's message on a pending or changes-requested proposal never reached an admin's phone | verified (`proposalMessageCommit.ts:241-283`, `NOTIFICATIONS.md:436-439`) and fixed |
| 9 | cccd619ca56dafd7 | CHANGES_REQUIRED | 1 stage 9 rested on a false reading of the sweep's control flow (an email preference could silence the push) | verified (`outboxSweep.ts:952,1104-1113,688-691`) and fixed: lines kept outside the `try`, stage 9 after the `finally`, only for notices `consume` deleted |
| 10 | 24306baeaf724a1a | APPROVED | none | approval 1 of 2 |
| 11 | 24306baeaf724a1a | CHANGES_REQUIRED | 1 a Lead's message on a draft stayed silent on a false premise (admins read the thread at any status) | verified (`serviceReadQueries.ts:695-699`, `proposalMessageCommit.ts:164-173`) and fixed: any status, not past |
| 12 | 3a2f9c1108fbe41d | APPROVED | none (10 non-blocking notes) | approval 1 of 2 |
| 13 | 3a2f9c1108fbe41d | APPROVED | none (8 non-blocking notes) | approval 2 of 2 on identical bytes: the spec is APPROVED; notes of rounds 12 and 13 applied as amendments A1–A16 |

Non-blocking notes adopted along the way (rounds 2–11): a 10 s FCM bound with a logged `.catch`; Firebase off
under XCTest; pinned unregister; `canonicalOrigin()` as the origin source; origin-scoped cap; fail-closed device
read; legacy twin of a skipped token dropped; the old Preview credential documented; legacy route justified;
the row shown only to worship members (the app's own predicate); a Release build and an identity assertion in
`ios.yml`; email before push everywhere; one push per member per write; approval folding; service tap paths;
the hosting route's deadline for stage 9; the credential-removal kill switch; the 90-day lapse documented.
