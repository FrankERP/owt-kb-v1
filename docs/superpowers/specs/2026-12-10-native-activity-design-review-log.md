# Review log: N-A1 native «Actividad»

Artifact: `2026-12-10-native-activity-design.md`. Process: `.agents/skills/adversarial-plan-review`.
Approval is not authorization to implement; implementation gets its own code review.

## Tier

**Critical**, derived from the ladder (auth/ACL boundary): a new native-app door serves data read only with
the Sanity tokens (private `loginEvent`s, app grants), and the web route's read moves into a shared module.
No writer is added.

## Rounds

| Round | Digest reviewed | Spec commit | Verdict | Streak |
|---|---|---|---|---|
| 1 | `f4d1f38a…8d8f` | 1e817ab1 | CHANGES_REQUIRED (3) | 0 |

Each round is a fresh Fable 5.2 reviewer, one at a time, given only the brief, the immutable snapshot under
/tmp, its digest, the evidence pointers and the requirement.

## Blockers and dispositions (each verified before acting)

Round 1:
1. D3 counted every app sign-in twice: the app signs in through an ephemeral browser session, so each sign-in
   already writes a `loginEvent`. VERIFIED on prod (read-only): both grants have a «google» event 7–8 s
   before `createdAt`. FIXED: grants feed only `lastAppUse`/`lastActive`; no history rows, no count.
2. The grant read's owner and fail-closed rule were undefined (grantStore uses the WRITE token and answers
   `{ok:false}`). FIXED: one reader `readAppGrantsForActivity` in grantStore; `readMemberActivity` throws on
   `{ok:false}` and a null origin; SECRETS.md in D7.
3. The web panel change was promised but unspecified. FIXED: D5b (fields, labels, hasDetail, calendar-day
   status on the web too, a test). Non-blocking notes taken: acceptance 1 reworded, the visibility test and
   DATA_MODEL/UTILITIES named, the unsalted-key wording, device-local «Hoy/Ayer» in the ADR.
