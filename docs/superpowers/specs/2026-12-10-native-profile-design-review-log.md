# Review log — N-PF1 native «Tu perfil» complete

Artifact: `docs/superpowers/specs/2026-12-10-native-profile-design.md`.
Process: `.agents/skills/adversarial-plan-review/SKILL.md`, reviewers on Fable 5.2, one at a time, each
fresh, given only the brief and the cold packet (snapshot path + digest, evidence pointers, Frank's
requirement). Frank's standing rule (2026-12-05) waives asking before further rounds.

## Tier

**Critical**, derived from the ladder (not raised or lowered): the slice adds a second client to
production writers of the member's own document, including the login email and the password hash
from a 90-day bearer-token client, the calendar-feed secret rotation, grant revocation, and a new
attempt-limiter document.

## Rounds

| Round | Digest (SHA-256, first 8) | Commit | Verdict | Streak |
|---|---|---|---|---|
| 1 | e7b81710 | ed73b328 | CHANGES_REQUIRED | 0 |
| 2 | 8ba66f79 | 0743da15 | CHANGES_REQUIRED | 0 |
| 3 | 598d2e06 | 858430f4 | CHANGES_REQUIRED | 0 |
| 4 | cde94309 | a7eb2709 | APPROVED | 1 |
| 5 | cde94309 | a7eb2709 | APPROVED | 2 — done |

Rounds 1–3 were substantive (each had a blocker that survived verification); the churn cap's
go-ahead is Frank's standing rule of 2026-12-05 («No me preguntes por más rondas, usa las necesarias»).

## Blockers and dispositions

R1-B1 (fixed). The re-entry for a recent sign-in reused `signIn`, which sets `phase = .signingIn`
(tearing down `MainTabs` and the form, `RootView.swift:9-16`) and on cancel calls `enterSignedOut`
(signing out locally while the grant still worked); a different account would have replaced the
session. Checked in `AppModel.swift:1018-1048, 1074-1105`. Fix: a dedicated `reauthenticate` path that
never changes `phase`, a candidate token set compared by member id, adopt or revoke.

R1-B2 (fixed). «Plain export» doors and new `*Commit` modules fail the delivery scan and F5 pins.
Checked `deliveryCapableImports.ts:56` (memberCommit listed) and `serviceCommitCallers.test.ts:350-358`.
Fix: every route importing a `*Commit` is wrapped; the guard-table edits listed in D1.

R2-B1 (fixed). The password limiter read the counter, compared, and incremented after a miss, so a
parallel burst all compared. Checked against the spec's own D4 text. Fix: reserve before compare.

R3-B1 (fixed). The first reservation used `createIfNotExists`, which never conflicts, so a burst from
the absent state (every member's start, and after each success's delete) all compared. Checked
against `calendar-feed/route.ts:51-60` (the precedent relies on that never-conflict). Fix: a plain
`create` for the first reservation, and the counter is never deleted (a success resets it to 0).

Also fixed on the author's own re-read before round 4: the round-2 text said the member DELETE in
`memberCommit.ts` would delete the counter; the member DELETE lives in
`app/api/admin/members/[id]/route.ts` and does not delete `calendarFeed` either, so the counter now
mirrors `calendarFeed` (left behind, no personal data).

## Non-blocking notes

Adopted before approval (reviewed by later rounds): resolved email prefs, email-differs rule with
trim/lower-case, null `createdAt` = not recent, counter fail-closed, exact web answers named, stolen
grant prose, docs list, URL memory-only, `.ics` from the feed's pieces, calendar-feed POST kept
requestless, admin photo/password writers named, unchanged email stripped, candidate revoke on every
non-adopt exit, superseded refresh, push re-post before revoke, one `requireRecentSignIn` helper with
a static guard and the ADR-0091 «not a reduced-power session» wording, admin-only «Propuestas» row,
re-compare on a hash-write conflict, lockout in «NOT protected», reload during re-entry.

Adopted AFTER the final approval, **un-reviewed** (spec A1–A12): Google Calendar row and calendar
texts; device «Desde»; old-grant revoke retry; `/settings` own read + non-refusing helper twin; static
guard scans door modules; photo writer tests; no reservation for a missing `current`, reset after the
hash commit; guard keeps `.signedOut` for nil tokens; `no-store`; theme/text size cleared on sign-out;
two more «NOT protected» lines; email rows mirrored by the generator only.

## Process failures on the author's side

- Round 1's draft claimed «no writer here sends mail, so plain export» without checking the scan's
  list: the scan is by module name, not by what a module sends.
- Round 2's fix for the limiter was itself wrong at the absent state (round 3's blocker): I used the
  calendar feed's `createIfNotExists` shape without asking whether it can conflict.
- Round 2's text invented a member DELETE in `memberCommit.ts`; caught on my own re-read, not by a
  reviewer.

Approval is not authorization to implement beyond what Frank already asked; it covers exactly digest
`cde94309…` and not A1–A12.
