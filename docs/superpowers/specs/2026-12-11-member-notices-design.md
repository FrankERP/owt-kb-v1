# «Avisos»: a member's notification history on the iPhone (N-N1)

Status: draft for review (2026-12-11). Owner: Frank. Design consulted with Fable; decisions below are final
unless marked **Frank**.

## Why

Frank (2026-12-11): «… mostrarte con algún ícono si tienes notificaciones pendientes de Jóvenes o de Alabanza
(Eso nos falta, una parte donde puedas revisar tus notificaciones)». Today a notice is an email or a push and
then it is gone: nothing stores what a member was told, so nothing can be read again or counted as unread.
Slice 1 (`claude/selector-ministerio`) shows one ministry at a time with a dot on the switch; this slice gives
the dot a real source and adds the inbox.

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
- Out: the web's bell, Kids (it sends nothing today), per-kind mute in the inbox.

## Decisions

**D1 — One chokepoint.** `sendPush` (`app/utils/push.ts`) is the ONE push sender, called by 14 sites. It records
the aviso itself, so no call site changes and a new push is recorded without anyone remembering to. The test
push (`sendTestPush`) does not record. Recording runs **in parallel** with delivery (`Promise.all`), under its own
bound `NOTICE_RECORD_TIMEOUT_MS = 2500`, so it never adds to a push block's `min(8 s, …)` budget and a slow
Sanity never costs a push (or the reverse). It never throws; a failure logs one line `[notice] record failed
reason=<kind>` (no ids).

**D2 — Recorded before the preference filter and before the Production gate, after the firewall.** The inbox is
passive: a member who muted pushes for a category still finds the aviso there (an email preference never
silences it either, the N-P1 rule). The recipients are the ids the caller passed, minus none; inactive members
are not filtered at write time (they cannot sign in to read). The `fcm` delivery firewall (`blockDelivery`) gates
the record too: a verification run records nothing.

**D3 — One private document per send, stamped with its origin.** `memberNotice.<uuid>` (dotted id → private;
the dataset is public), type `memberNotice`:

| field | value |
|---|---|
| `origin` | `canonicalOrigin()` of the deployment that sent it |
| `ministry` | `"worship"` for every push today; `"jovenes"` in N-N2 |
| `kind` | the push category (`assignments`, `setlist`, `proposals`, `reminders`) |
| `title`, `body`, `path` | the push payload, as sent |
| `createdAt` | server ISO time |
| `recipients` | member ids, deduplicated, at most 300 (a longer list is cut and logged) |

A random id, not a content hash: two identical pushes a minute apart are two avisos, as they were two buzzes.
`preview` writes the production dataset, so every read filters `origin == canonicalOrigin()`: a phone signed in
to production never sees a rehearsal on dev, and dev shows its own (testable without Production's push).

**D4 — Read state per member, one cursor plus a short list.** `memberNoticeState.<memberId>` (private):
`readBefore` (ISO; «Marcar todo como leído» moves it to now) and `readIds` (avisos opened one by one since, at
most 100, newest kept). An aviso is unread when `createdAt > readBefore` and its id is not in `readIds`. A member
with no state document has read nothing; a first state write uses `createIfNotExists` then a patch under
`ifRevisionId`, one re-read and retry on a conflict (two phones marking at once), as `memberAvailabilityCommit`.

**D5 — One writer.** `app/utils/memberNoticeCommit.ts` is the only module that writes either type:
`recordNotice(input)` (D1/D3), `markNoticesRead(memberId, {ids} | {all: true})` (D4) and
`pruneNotices(before)` (D7). `sendPush` and, in N-N2, the Jóvenes senders call `recordNotice`. A guard test
(`memberNoticeWriters.test.ts`) fails if any other file writes `memberNotice` or `memberNoticeState`.
Reads go through `readNotices` in the same module with the write-token client, fail closed (an untokened read of
a dotted id answers «nothing» with no error, the `appPushDevice` lesson).

**D6 — Three app doors** under `app/api/app/v1/me/notices/`, each `requireAppSession(request, { needs: "self" })`
first:

- `GET /api/app/v1/me/notices` → `{ items: [{ id, ministry, kind, title, body, path, createdAt, unread }],
  unread: { worship, jovenes, kids } }`: this origin's avisos of the last 60 days that list the caller, newest
  first, at most 50. Items of a ministry the caller no longer belongs to (live access) are left out and not
  counted. A failed read is 503, never an empty list.
- `GET /api/app/v1/me/notices/count` → `{ unread }` only, the same query projecting ids and dates: called on
  launch, on returning to the foreground, after a push arrives and on pull-to-refresh.
- `POST /api/app/v1/me/notices/read` with `{ ids: string[] }` (1–50, each an id the caller is a recipient of;
  others ignored) or `{ all: true }`; answers `{ unread }`. Idempotent: a repeat changes nothing.

No member id crosses: recipients never leave the server.

**D7 — Retention.** 60 days. The daily cron (`/api/cron/service-reminders`) prunes `memberNotice` older than 60
days (every origin), at most 200 per run, as its last bounded step after the reminders and their pushes. State
documents are kept (one per member, small); a `readIds` entry for a pruned aviso is harmless and ages out.

**D8 — The iPhone.**
- `TopBar` gains a bell left of the avatar, with the total unread as a small badge (none at 0, «9+» past 9). It
  opens «Avisos», a sheet: one list, newest first; each row the ministry's tag, title, body, «hace 2 h», an
  unread dot. A tap marks it read (optimistic, back on failure), closes the sheet, switches to the aviso's
  ministry and opens its `path` through the existing `PushRoute` (the same as a tapped push). The toolbar holds
  «Marcar todo como leído». Pull to refresh. Empty: «No tienes avisos». A failed read keeps the last list with a
  line «No se pudieron cargar los avisos».
- `NoticesStore` on `AppModel` (like `ProfileStore`) holds the list and the per-ministry unread; cleared on
  sign-out.
- The switch's dot (slice 1) reads `unread[ministry]` for every ministry, plus Alabanza's pending proposals for
  an admin, so nothing it shows today is lost.
- **Frank:** the bell lists every ministry together with a tag per row (recommended), or only the ministry
  showing. Default built: together.

## Risks and how they are closed

- **A slow or failed record delays or drops a push.** Parallel with its own bound (D1); a test drives a record
  that never answers and asserts the push still goes and `sendPush` returns within the block's bound.
- **A rehearsal on dev reaches production phones.** Origin stamp and filter on every read (D3); test.
- **A member reads another member's avisos.** Every read filters `$member in recipients` with the session's
  member id; mark-read ignores ids the caller is not a recipient of; test with two members.
- **Unbounded growth.** 60-day prune (D7), ~10–20 sends a week today.
- **Volume of writes.** One document per send, not per recipient: a setlist push to the whole team is one write.

## Tests

- `memberNoticeCommit.test.ts`: record shape and origin, recipients deduplicated and capped, firewall gate,
  never throws; mark one / all / repeat / conflict retry; unread math; prune bound.
- `push.test.ts`: `sendPush` records once per call with the pre-filter ids, in parallel; the test push does not
  record; a hung record does not hold the push.
- Door tests for the three routes (auth first, origin and recipient filter, 503 on a failed read, ministry
  filter on live access); `appAuthStatic.test.ts` already covers the guard.
- iOS: `NoticesTests` (decode, unread per ministry, optimistic read and rollback, the switch's dot from both
  sources), snapshots of the bell and the sheet.

## Rollout

Server first (records start on the next production deploy; the app's doors answer before any app reads them),
then TestFlight. Kill switch: none needed for safety (records are passive); to stop recording, one env flag
`MEMBER_NOTICES_RECORD=off` read by `recordNotice` (documented in `docs/SECRETS.md`).
