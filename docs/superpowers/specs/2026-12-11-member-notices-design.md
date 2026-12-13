# «Avisos»: a member's notification history on the iPhone (N-N1)

Status: draft for review (2026-12-11). Owner: Frank. Design consulted with Fable; decisions below are final
unless marked **Frank**.

## Why

Frank (2026-12-11): «… mostrarte con algún ícono si tienes notificaciones pendientes de Jóvenes o de Alabanza
(Eso nos falta, una parte donde puedas revisar tus notificaciones)». Today a notice is an email or a push and
then it is gone: nothing stores what a member was told, so nothing can be read again or counted as unread.
Slice 1 (`claude/selector-ministerio`, on main since 2026-12-12) shows one ministry at a time with a dot on the
switch; this slice gives the dot a real source and adds the inbox.

## Scope

- In: every native push the server sends today (all Alabanza, N-P1's table) is also kept as an «aviso» for its
  recipients; three app doors (list, count, mark read); the bell and the «Avisos» sheet on the iPhone; the
  switch's dot fed by unread avisos per ministry.
- Next slice (N-N2): Jóvenes' email-only moments («Te toca», date change, class change, reminders, music
  request) recorded with `ministry: "jovenes"` AND pushed. Frank 2026-12-11: «Quiero que los avisos puedan ser
  push para todo, pero completamente configurables. Por default que estén encendidos». So every Jóvenes moment
  pushes through `sendPush` (which records it, D1) under new push categories, each its own switch in the
  profile's «Notificaciones», all on unless turned off: `jovenesAssigned` («Te toca»), `jovenesDates` (a meeting
  moved), `jovenesClasses` (a group's classes), `jovenesReminders` (14 and 7 days), `jovenesMusic` (the music
  request). Unset = on, as the existing push categories. A muted category still records the aviso (D2).
- Out: the web's bell, Kids (it sends nothing today), per-kind mute in the inbox. Alabanza moments that are
  email-only today (NOTIFICATIONS.md's «Not pushed» list, such as a service's date, time or name moving) do not
  become avisos in this slice: an aviso is born where a push is sent. This narrows Frank's «una parte donde puedas
  revisar tus notificaciones» to what reaches the phone. **Frank:** his «push para todo» was said about Jóvenes;
  whether Alabanza's email-only moments also become pushes (and so avisos) is put to him as an open question
  when this plan is shown, and a yes becomes its own slice beside N-N2. This slice does not depend on the answer.

## Decisions

**D1 — One chokepoint.** `sendPush` (`app/utils/push.ts`) is the ONE push sender, called by 15 sites. It records
the aviso itself, so a new push is recorded without anyone remembering to. Its signature gains one optional
argument, `sendPush(memberIds, category, payload, { noticeRecipients? })`: the aviso's audience when it is wider
than the push's (only the setlist block passes it, D2); absent, the aviso's audience is `memberIds`. No other call
site changes. The test
push (`sendTestPush`, `category: null`) does not record. Recording runs **in parallel** with delivery
(`Promise.all`), under its own bound `NOTICE_RECORD_TIMEOUT_MS = 1500`. `sendPush` then takes max(delivery,
record): recording adds at most 1500 ms to a call, and only when delivery finished sooner. The race follows
`withTimeout` in push.ts: the abandoned create is guarded so it can never become an unhandled rejection on a shared
instance, and the timer is cleared. The create is sent with
`visibility: "async"` (the write is acknowledged on commit, without waiting for query visibility), which keeps it
well inside the bound; the phone's 3 s re-ask (D6) covers the visibility lag. A slow Sanity never costs a push (or
the reverse). It never throws; a failure logs one line `[notice] record failed reason=<kind>` (no ids). A timeout
logs `reason=timeout` and means «not known to be written»: the create may still commit after the bound, which is
harmless (the aviso simply appears).

Where `sendPush` sits inside a caller's bound, the record is not always guaranteed to settle inside it.
`runPushBlock` (`serviceMutationSideEffects.ts`, floor `PUSH_BLOCK_FLOOR_MS` = 2000 ms) starts every send at
once, so there the record's 1500 ms settles inside the block. Stage 9 (`outboxFlushPush.ts`, floor 4 s) and the
reminder step (`reminderPushStep.ts`, floor 2 s) read their audience inside their bound before calling
`sendPush`, so a late read can leave less than 1500 ms; when that bound fires, the push and the record are both
abandoned together, as the push alone is today, and the record may or may not land (an instance frozen after
`after()` drops it). An aviso is best effort in exactly the cases a push already is; it never holds a caller past
the bound the caller already has. When `canonicalOrigin()` is null (unknown `VERCEL_ENV`), or
`MEMBER_NOTICES_RECORD=off`, `recordNotice` writes nothing and logs `[notice] record skipped reason=<kind>`.

**D2 — Recorded before `sendPush`'s preference filter and before the Production gate, after the firewall.** One
rule for every category: **a push switch decides whether the phone buzzes, never whether the aviso is kept.** The
recipients are the ids the caller passed (or `noticeRecipients`, below), minus none; inactive members are not
filtered at write time (they cannot sign in to read). So a push switch that `sendPush` applies itself (`optedIn`:
`assignments`, `proposals`, `reminders`, and `setlist`'s `off`) never narrows the aviso: a member who turned off
that push still finds the aviso in the inbox, and an email preference never silences it either (the N-P1 rule).

`setlist` needs one more step because its push audience is narrowed before `sendPush` is called.
`notifPrefs.setlist` is the setlist PUSH switch (the app writes `"all"` or `"off"`, `notifPrefsCommit.ts`; a
legacy `"assigned"` can remain), separate from the setlist email's `emailSetlist` (`notifyPrefs.ts`). On the PUT,
approval and publish paths, `setlistPushAudiences` (`serviceMutationSideEffects.ts`) → `setlistRecipientIds`
(`notifyTargets.ts`) drops `off` members, and `assigned` members without a seat that day, before `sendPush`;
stage 9's «Cambió el setlist» (`outboxFlushPush.ts`) passes the line's members unfiltered and lets `optedIn`
drop `off`. Left alone, the same switch would hide the aviso on one path and keep it on the other. So
`setlistPushAudiences` returns two lists per day from the same reads: `push` (exactly today's audience,
unchanged, so no production push audience moves) and `notice` (the same members with every `setlist` pref read as
`"all"`, i.e. the whole worship audience plus that day's seated members). The setlist block passes `push` as
`memberIds` and `notice` as `noticeRecipients`. Stage 9 needs nothing: its recipients are already pre-preference.
Result on every path: a member with the setlist push off, or on `assigned` without a seat, gets the setlist aviso
and no buzz, exactly as `assignments`, `proposals` and `reminders` behave. A test drives a setlist-`off` member
through a PUT setlist push and a stage-9 setlist push and asserts an aviso and no push on both.

In N-N2 every Jóvenes sender passes its full audience and leaves the on/off to `sendPush`'s new categories, so a
muted Jóvenes push still records its aviso, the same rule. The delivery firewall gates the record too: a
verification run records nothing (this is what keeps a `verify/service-readiness` deployment, whose
`canonicalOrigin()` is `PREVIEW_ORIGIN`, out of dev's inbox: its env firewall). `recordNotice` checks `isDeliveryBlocked()` (which emits no line), not
`blockDelivery`, because `deliver()` already emits the one fcm `delivery_blocked` line for that send; it never
calls `recordDeliveryAttempt` (a record is not a delivery).

**D3 — One private document per send, stamped with its origin.** `memberNotice.<uuid>` (dotted id → private;
the dataset is public), type `memberNotice`:

| field | value |
|---|---|
| `origin` | `canonicalOrigin()` of the deployment that sent it |
| `ministry` | `"worship"` for every push today; `"jovenes"` in N-N2 |
| `kind` | the push category (`assignments`, `setlist`, `proposals`, `reminders`) |
| `title`, `body`, `path` | the push payload, as sent |
| `createdAt` | server ISO time |
| `recipients` | member ids as plain strings (never `_ref`, so a member delete is never blocked by referential integrity), deduplicated, at most 300 (a longer list is cut and logged) |

A random id, not a content hash: two identical pushes a minute apart are two avisos, as they were two buzzes.
`preview` writes the production dataset, so every read filters `origin == canonicalOrigin()`: a phone signed in
to production never sees a rehearsal on dev, and dev shows its own (testable without Production's push).

A publish or an approval can start several `sendPush` calls at once (one per payload group), so several creates
run in parallel. A create Sanity refuses (a 429 included) is logged as `[notice] record failed` and that group's
aviso is lost, while its push still goes; at today's volume (a month publish is a handful of groups) this is
accepted, and it is the same best effort as D1's bound.

**D4 — Read state per member and per origin, one cursor plus a list bounded by the window.**
`memberNoticeState.<originKey>.<memberId>` (private). `canonicalOrigin()` returns a URL, which a Sanity id cannot
hold, so one pure function `originKey(origin)` in `memberNoticeCommit.ts` maps it: `PRODUCTION_ORIGIN` →
`production`, `PREVIEW_ORIGIN` → `preview`, `LOCAL_ORIGIN` → `local`, anything else (null included) → no key and
no write. Only the state id uses the key; the `origin` field of D3 keeps the URL. Marking read on dev or on a local
Debug build (both write the production dataset) never touches production's state. Fields: `readBefore` (ISO; «Marcar todo como leído» moves it forward, see D6)
and `readIds`: entries `{ _key, id, createdAt }` for avisos opened one by one (`_key` = the aviso id's uuid part,
without the `memberNotice.` prefix, so the key holds no dot; `id` keeps the full document id; the repo's
array-of-object rule). An aviso is unread when
`createdAt > readBefore` and its id is not in `readIds`.

`readIds` is bounded by the retention window, not by a count: every write drops entries whose `createdAt` is
older than 60 days (D7) or not after `readBefore` (already covered by the cursor). At today's volume (~10–20 sends
a week, so at most ~170 avisos in the window, fewer per member) the list stays under 200. A hard cap of 500 guards
a burst: when a write would pass it, the writer compacts instead of dropping: it reads the member's unread avisos
on this origin, moves `readBefore` to just before the oldest of them (or to the newest entry when none is
unread), and then drops the entries the cursor now covers. If more than 500 read entries are still newer than
the oldest unread aviso, the list is allowed past 500 (it is bounded by the 60-day window anyway); nothing is
dropped that would make a read aviso unread. A read aviso is never shown as unread again.

A member with no state document on an origin has read nothing there; the first write uses `createIfNotExists`,
then every write is a patch under `ifRevisionId` with one re-read and retry on a conflict (two phones marking at
once), the retry pattern of `memberAvailabilityCommit`.

**D5 — One writer.** A `recordNotice` whose recipient list is empty after deduplication writes nothing. `app/utils/memberNoticeCommit.ts` is the only module that writes either type:
`recordNotice(input)` (D1/D3), `markNoticesRead(memberId, {ids} | {all: true, through})` (D4) and
`pruneNotices(before)` (D7). Only `sendPush` calls `recordNotice`; in N-N2 the Jóvenes moments push through
`sendPush`, so they are recorded once, there, and never by their own senders. A guard test
(`memberNoticeWriters.test.ts`) fails if any other file writes `memberNotice` or `memberNoticeState`.
Reads go through `readNotices` in the same module with the write-token client, fail closed (an untokened read of
a dotted id answers «nothing» with no error, the `appPushDevice` lesson). Both types are registered in
`sanity/schema.ts`, hidden and read-only in Studio like `appPushDevice`, with their id prefixes beside the others
in `app/appAuth/documentTypes.ts`.

**D6 — Three app doors** under `app/api/app/v1/me/notices/`, each `requireAppSession(request, { needs: "self" })`
first:

- `GET /api/app/v1/me/notices` → `{ items: [{ id, ministry, kind, title, body, path, createdAt, unread }],
  unread: { worship, jovenes, kids } }`: this origin's avisos of the last 60 days that list the caller, newest
  first, at most 50. Items of a ministry the caller no longer has a part in are left out and not counted. That
  test matches who the pushes go to, on the session's live access: a ministry is current for the caller when
  `isMinistryMember(access, ministry)` (`app/utils/ministryAccess.ts`, which passes a super-admin), and, for
  `worship` only, also when `role` is `admin` or `super-admin`. The second half exists because worship's admin
  pushes (`proposals`: «Nueva propuesta», a lead's «Nuevo mensaje») go to `ADMIN_RECIPIENTS_QUERY`
  (`app/utils/proposalNotifyQueries.ts`), which has no ministry filter, and the iPhone gives an admin outside
  Alabanza the Admin tab in every ministry (`MainDestinations.of`, `Jovenes.swift`); without it that admin's
  phone would buzz while their bell read 0. The rule lives in one exported function, `noticeMinistryVisible(access,
  ministry)` in `memberNoticeCommit.ts`, used by all three doors. The doors turn it into the list of visible
  ministries first and pass it to the GROQ query (`ministry in $visible`), so the filter runs before the
  `[0...50]` slice and hidden items never shorten the list. A failed read is 503, never an empty list.
- `GET /api/app/v1/me/notices/count` → `{ unread }` only, the same query projecting ids and dates: called on
  launch, on returning to the foreground, after a push arrives and on pull-to-refresh. A push can arrive before
  its record commits (they run in parallel), so after a push the phone asks once more about 3 s later; a badge
  that lags by one aviso until then is accepted.
- `POST /api/app/v1/me/notices/read` with `{ ids: string[] }` (1–50, each an id the caller is a recipient of on
  this origin; others ignored) or `{ all: true, through: iso }`, where `through` is the newest `createdAt` the
  phone showed, so an aviso recorded while the sheet was open stays unread. `readBefore` moves to
  `min(through, now)` and never backwards. Answers `{ unread }`. Idempotent: a repeat changes nothing. A record
  whose `createdAt` is before `through` but that commits after the phone loaded its list (a window of at most
  the 1500 ms record bound) is marked read unseen; that is accepted.

No member id crosses: recipients never leave the server.

**D7 — Retention.** 60 days. The daily cron (`/api/cron/service-reminders`) prunes `memberNotice` older than 60
days (every origin), at most 200 per run, as its very last step: after `reportDestroyedMail`, so it never takes
time the sweep's admission counted. It runs only when `Date.now() - routeStarted` is under 50 s, with its own
bound to the route's 55 s; otherwise it is skipped and logs `[notice] prune skipped reason=late` (the next day
catches up). The prune never throws: like the sweep, it is wrapped so a failed fetch or delete logs `[notice]
prune failed reason=<kind>` and the cron still answers as before. State documents are kept (one per member and origin, small); `readIds` entries age out on the next
write (D4). A deleted member's state documents are left as harmless orphans: private, a few hundred bytes, never
read once the member cannot sign in; `deleteMember` is not taught to remove them in this slice.

**D8 — The iPhone.**
- `TopBar` gains a bell left of the avatar, with the total unread as a small badge (none at 0, «9+» past 9). It
  opens «Avisos», a sheet: one list, newest first; each row the ministry's tag, title, body, «hace 2 h», an
  unread dot. A tap marks it read (optimistic, back on failure), closes the sheet, switches to the aviso's
  ministry and opens its `path` through the existing `PushRoute` (the same as a tapped push). For someone whose
  switch has no Alabanza (an admin outside it, D6), a worship aviso stays in the ministry showing, as a tapped push
  does today (`openPushMinistry`), and its path opens the Admin tab they already have there. The toolbar holds
  «Marcar todo como leído». Pull to refresh. Empty: «No tienes avisos». A failed read keeps the last list with a
  line «No se pudieron cargar los avisos».
- `NoticesStore` on `AppModel` (like `ProfileStore`) holds the list and the per-ministry unread; cleared on
  sign-out.
- The bell's badge counts every unread aviso the doors return, so an admin outside Alabanza sees worship avisos
  there even though their switch has no Alabanza row.
- The switch's dot (slice 1) shows for a ministry when `unread[ministry] > 0` OR (Alabanza, admin) pending
  proposals > 0, a boolean. The row text names both counts, each with its own word, and leaves out a part at
  zero: «Alabanza · 2 avisos · 3 propuestas», «Alabanza · 3 propuestas» (today's information, now worded), or
  «Alabanza · 1 aviso». The two count different things (avisos not yet opened, proposals still to review), so
  the proposal count shown today is never lost and a number never mixes the two.
- `NoticesStore` lives in `native/ios/Backstage/App/` beside `AppModel.swift`.
- **Frank:** the bell lists every ministry together with a tag per row (recommended), or only the ministry
  showing. Default built: together.

## Risks and how they are closed

- **One setlist switch behaves differently by path.** Closed by `noticeRecipients` (D2); test on both paths.
- **A slow or failed record delays or drops a push.** Parallel with its own 1500 ms bound (D1); a test drives a
  record that never answers and asserts the push still goes and `sendPush` returns within 2000 ms
  (`PUSH_BLOCK_FLOOR_MS`), the shortest block.
- **A rehearsal on dev reaches production phones.** Origin stamp and filter on every read (D3); test.
- **Marking read on dev clears production's unread.** Read state is per origin (D4); a test marks all read on
  `preview` and asserts `production`'s unread count is unchanged.
- **A read aviso comes back as unread.** `readIds` is bounded by the window, and the cap compacts into the cursor
  instead of dropping (D4); a test opens more than 500 avisos one by one and asserts none returns to unread.
- **A member reads another member's avisos.** Every read filters `$member in recipients` with the session's
  member id; mark-read ignores ids the caller is not a recipient of; test with two members.
- **A sweep on Preview takes production's notices (NOTIFICATIONS.md, known gap A2).** Its stage 9 now also
  records those avisos under the preview origin, so production phones miss the aviso as they already miss the
  push, and dev phones show avisos for production changes. Not new risk, the same gap seen in one more place;
  NOTIFICATIONS.md's A2 entry gains one line saying so, and closing A2 closes it here too.
- **An admin outside Alabanza misses worship avisos they were pushed.** D6's visibility rule counts worship
  admins; a door test covers it.
- **Unbounded growth.** 60-day prune (D7), ~10–20 sends a week today.
- **Volume of writes.** One document per send, not per recipient: a setlist push to the whole team is one write.

## Tests

- `memberNoticeCommit.test.ts`: record shape and origin, null origin and the kill switch write nothing,
  recipients deduplicated and capped, firewall gate with no extra `delivery_blocked` line, never throws; mark
  one / all with `through` / repeat / conflict retry; state per origin; window trim and cap compaction; unread
  math; prune bound.
- `service-reminders` route test: the prune runs after `reportDestroyedMail`, is skipped when late, and a failing
  prune does not change the route's answer.
- `serviceMutationSideEffects` tests: `setlistPushAudiences` returns `push` unchanged from today and `notice` with
  `off` and unseated `assigned` members included; a setlist-`off` member gets an aviso and no push on a PUT setlist
  push and on a stage-9 setlist push.
- `push.test.ts`: `sendPush` records once per call with the pre-filter ids (or `noticeRecipients` when given),
  in parallel; the test push does not
  record; a hung record does not hold the push. Every existing test that runs the real `push.ts` mocks
  `recordNotice` (or uses fake timers), so no test starts a real 1500 ms timer or a Sanity write.
- Door tests for the three routes (auth first, origin and recipient filter, 503 on a failed read, ministry
  filter on live access, including an `admin` whose `ministries` is `["jovenes"]` who sees a `proposals` aviso and
  a former Alabanza member with no admin role who does not); `appAuthStatic.test.ts` already covers the guard.
- iOS: `NoticesTests` (decode, unread per ministry, optimistic read and rollback, the switch's dot from both
  sources), snapshots of the bell and the sheet.

## Rollout

Slice 1 (`claude/selector-ministerio`) is already on main (2026-12-12, TestFlight 56); this slice builds on it.
Jóvenes unread
stays 0 until N-N2, so the TestFlight note for this slice says the bell shows Alabanza avisos for now. Same
delivery docs: `memberNoticeCommit.ts` joins CLAUDE.md's list of single writers beside `appPushDeviceCommit.ts`,
and docs/NOTIFICATIONS.md's native push section says every push is also kept as an aviso. Then server
(records start on the next production deploy; the app's doors answer before any app reads them), then
TestFlight. Kill switch: none needed for safety (records are passive); to stop recording, one env flag
`MEMBER_NOTICES_RECORD=off` read by `recordNotice` (documented in `docs/SECRETS.md`). Rollback: reverting the code
leaves `memberNotice` and `memberNoticeState` documents with no pruner, so the delivery ships
`scripts/cleanup-member-notices.mjs` (dry run by default, `--apply` to delete; private ids, write token), run only
with Frank's yes, since it writes production.
