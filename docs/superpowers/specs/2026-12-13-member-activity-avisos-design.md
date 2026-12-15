# MA2: avisos in «Actividad», read times, and a year of activity (2026-12-13)

## Requirement (Frank's words)

- 06:39Z, on the three activity options (the second was «Historial por persona», whose last item was «avisos
  leídos, cuando exista la sección de notificaciones»): «Quiero la 1, la 2 y la 3».
- 21:27Z, answering «¿Cuánto de los avisos de cada persona quieres ver en Actividad?» (options: only the
  unread count; each aviso, read or not; leave it out): «Quiero poder ver resúmenes y desgloses a mucho
  detalle. Me gustaría hacer al final del año una especia de wrapped hahahaha».
- 21:30Z, on who the year summary is for: «Las dos cosas» (a team summary for the admins and each member's
  own). The year summary itself is a later spec (MA3); this one only keeps the data it will need.

MA1 (`2026-12-13-member-activity-detail-design.md`, in production since 2026-12-13, PR #325) left the avisos
item out (its Non-scope). The avisos section (N-N1, `2026-12-11-member-notices-design.md`, ADR-0093/0094) is
now in production too (PR #323).

## Existing facts this depends on

- E1. `memberNotice.<uuid>` (`MEMBER_NOTICE_ID_PREFIX` + `randomUUID()`, `memberNoticeCommit.ts`
  `recordNotice`): `origin`, `ministry`, `kind` (`assignments` | `setlist` | `proposals` | `reminders`,
  `NotifCategory` in `pushPrefs.ts`), `title`, `body`, `path`, `createdAt`, `recipients` (member id strings,
  ≤300). Pruned after 60 days (`NOTICE_RETENTION_DAYS`, `pruneNotices`, the daily cron).
- E2. Read state `memberNoticeState.<originKey>.<memberId>`: `readBefore` (the «Marcar todo» cursor) and
  `readIds` `{ _key, id, createdAt }` (the aviso's createdAt, not the read time). Entries covered by the cursor or
  older than 60 days are DROPPED on every write (`nextReadState`), so a per-aviso time stored there would not
  survive a «Marcar todo». No read time is stored anywhere today.
- E3. The only mark-read door is the iPhone's `POST /api/app/v1/me/notices/read` (`needs: "self"`, wrapped):
  `{ ids }` (1–50, ids the caller did not receive are ignored) when a row is tapped (`RootView.openNotice`), or
  `{ all: true, through }` from «Marcar todo como leído» (`NoticesStore.markAllRead`). The web has no avisos.
- E4. ADR-0093: «Visibility is the recipient list alone. Every read filters `$member in recipients` with the
  session's member id … Recipients never leave the server.» Reads go through `readNotices` (write-token client,
  fail closed).
- E5. «Actividad» is ONE read for every listed member at once (`readMemberActivity` in `memberActivityRead.ts`,
  fail closed, `ActivityUnavailable`), served to the web tab (`GET /api/admin/login-events`) and the iPhone
  (`GET /api/app/v1/admin/activity`, `presentAppActivity` in `appActivityDoor.ts`, no Sanity id crosses). Both
  doors require a worship manager on a fresh access read. The list is the worship members for a worship admin,
  but EVERY member for a super-admin (`deps.members(all)`, `all = role === "super-admin"`,
  `WORSHIP_MEMBER_GROQ_FILTER` starts with `$all ||`).
- E6. `memberActivity.<sha256(memberId)>` (`memberActivityModel.ts`, writer `memberActivityCommit.ts`): caps
  `ACTIVITY_DAYS_CAP = 60` days per surface, `ACTIVITY_VIEWS_CAP = 60` services, `ACTIVITY_AVAILABILITY_CAP = 10`
  changes. Writes only through `recordMemberActivity` via `memberActivityGate.ts` (worship members only, never
  impersonating, never throws).
- E7. The one-time notice (`noticeSeenAt`, set once) and the Ajustes line say admins see «cuándo entras, qué
  servicios abres y cuándo cambias tu disponibilidad». Both apps show them only to worship members (`isMinistryMember(access, "worship")`; the
  iPhone's `Me.sharesActivity`). The iPhone's words are constants in `MemberActivity.swift`; the server answers only
  `{ show }` (`activityNoticeAnswer`). The shipped iPhone dismissal POSTs the body `{}`
  (`MemberActivity.swift`, `Data("{}".utf8)`); the web's POSTs no body (`ActivityNotice.tsx`).
  (2026-12-15: the notice was removed at Frank's request; the GET doors answer `{ show: false }`, see the detail spec's D8.)
- E8. An aviso is recorded for every recipient `sendPush` is given, whether or not they have the app or a device
  (`push.ts`, ADR-0094). Avisos can be read only on the iPhone (E3), and the app is not on the App Store yet, so
  many members have no way to read one. `readMemberActivity` already reads each member's app grants on this origin
  (`deps.grants`, `{ sub, createdAt, lastRefreshAt }`).
- E9. Avisos and their read state are per origin (ADR-0093); `memberActivity` is one record for every origin (a
  preview iPhone build writes the same dataset).

## Risk tier

Critical for D1–D4: the activity writer gains a field fed by member requests, its caps change, the avisos'
prune keeps documents longer, and a new admin read of other members' avisos crosses ADR-0093's boundary. D5–D7 (UI and copy over those) are standard.

## Non-scope

- The year summary (MA3: «Resumen del año», a team view for admins and each member's own). Only its data
  retention is decided here (D1).
- Avisos on the web for members (none exist), Jóvenes avisos (N-N2), push open tracking (a tapped push that never
  opens the sheet does not mark the aviso read today, and still will not).
- Changing `memberNotice`, `memberNoticeState`, `markNoticesRead` or `nextReadState`: untouched. The one change on the
  avisos' side is the prune's age (D1).

## Decisions

### D1. Keep a year of activity (for the year summary)

The caps were sized for 30-day counts. The year summary needs the whole year, and what is not kept now is gone
by December 2027. New caps: `ACTIVITY_DAYS_CAP = 400` per surface, `ACTIVITY_VIEWS_CAP = 400`,
`ACTIVITY_AVAILABILITY_CAP = 200`. Worst case ≈ 2×400 days (11 B) + 400 views (~140 B) + 200 instants (25 B)
≈ 70 KB per record, ~45 records. `normalizeDays`/`normalizeViews`/`normalizeInstants` only ever cut to the cap, so
raising it loses nothing and needs no migration. The «Actividad» read already slices what it shows (30-day counts,
90-day history, 30 items), so nothing larger reaches a client; its records query changes (today it projects whole lists) to project only the
windows it uses: `webDays`/`appDays` from 30 days back (the counts), `views[lastAt > $since]`,
`noticeTrackingSince`, and `noticeReads[at > $avisoSince]`, `noticeMarks[at > $avisoSince]` (`$since` = the
90-day history window; `$avisoSince` = the 150-day aviso window of D3, because `readAt`'s earliest-wins rule runs
over avisos up to 150 days old, and every tap or mark that can cover one of them has `at ≥ createdAt`, so it is
inside those 150 days). `availabilityChanges` stays whole (at most 200 instants, about 5 KB), because MA1's «Disponibilidad
actualizada» line shows the newest change of all time (`activityExtrasFor`: `availabilityChanges[0]`), not one
inside the window. Worst-case record size with D2's fields is about 220 KB; «Actividad» reads only those slices. The
writer still reads and rewrites the whole record on each event (as today, MA1); at about 45 records and a handful
of events per member per day that stays small, and the caps bound it.

The year summary also needs the avisos themselves (how many arrived, of which kind, how many were read and how
fast), and today they are deleted at 60 days (E1). So the daily cron prunes avisos older than **400 days**
(`NOTICE_KEEP_DAYS = 400`, a new constant passed by `app/api/cron/service-reminders/route.ts` instead of
`NOTICE_RETENTION_MS`). `NOTICE_RETENTION_DAYS` (60) stays the window of everything a person sees and every read
state (the list, the counts, `nextReadState`, the bell): every read of `memberNotice` under `app/**` already
filters `createdAt > $since` with that window (`noticesQuery`, the only read besides `PRUNE_QUERY`; the
implementation adds a guard test that no other `memberNotice` read exists outside `memberNoticeCommit.ts`). An aviso
between 60 and 400 days old is invisible to its recipient and to «Actividad», and is kept only for the year summary
(MA3), which will read it under its own approved spec. ADR-0093's addendum says so, and that someone who leaves
Alabanza no longer sees its avisos after 60 days, as today, though they are kept.

A deleted member's id now stays in the `recipients` of their avisos for 400 days instead of 60 (`deleteMember` does
not touch avisos today); the addendum says so beside the «left Alabanza» case.

Write frequency: MA1 bounded writes per surface and day; a member can now cause one write per mark-read request
(each new UUID-shaped id is recorded, each «Marcar todo» adds a mark). The caps bound the size, not the number of
writes, and the harm stays inside that member's own record, behind their own session; the route is a member's own
door like `/me/activity`. A mark whose `through` is not later than the newest stored mark's for that origin and that
arrives within a minute of it is not stored (a double tap writes once).

Origin keys: `verify/service-readiness` also reports `preview`, but it uses its own dataset (`docs/CI.md`), so its
records never mix with the shared one.

Rollback note (MA3): the documented avisos rollback script (`scripts/cleanup-member-notices.mjs`) now also deletes
the year of avisos kept for MA3; the addendum says so. With at most 200 marks, MA3 treats an aviso older than the
oldest stored mark as unknown (a later mark that also covers it does not take over).

Rollback note (MA3): `noticeTrackingSince` never moves, so after a rollback and a new release it still claims
coverage across the gap, when no marks were recorded; a mark-derived time there is still only «read by then».

Before any revert or rollback of this change, export the `memberActivity` records and the avisos older than 60 days
(a read-only dry run), because the older code cuts and prunes them for good; the addendum says so, as ADR-0092 does
for its own rollback. MA3 keeps the Alabanza-only join: once Jóvenes avisos exist, a member's taps on them are stored
in `noticeReads` too and are never shown.

Rollback note: any older build (a revert included) cuts each activity record back to 60/60/10 on its next write and
prunes avisos at 60 days again; the year is lost from that day. The addendum states it.

### D2. Record when each aviso is read, in the activity record

Not in `memberNoticeState` (E2 would drop the time on the next «Marcar todo»; the avisos writer stays untouched).
Three new fields on `memberActivity` here (a fourth, `noticeSeenVersion`, in D4), all through `nextMemberActivity`:

| field | value |
|---|---|
| `noticeReads` | `{ _key, notice, at }[]`: the FIRST time each aviso was opened one by one. `notice` is the aviso id, kept only when it matches `^memberNotice\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`; `_key` = the first 12 hex of sha256(id). One entry per aviso (a second open writes nothing). Aviso ids never repeat across origins (UUIDs), so no origin is stored; the read joins by id against its own origin's avisos. «First opened» means the first tap while the row was still unread: the phone sends nothing for a row already read (`NoticesStore`). Newest first, at most 1000, and nothing older than 400 days. |
| `noticeTrackingSince` | `{ _key, origin, at }[]` (at most 3, one per origin key; `_key` = the origin key): the first time this writer wrote this record on that origin, whatever the event (a day, a service, a notice dismissal, a read). Set once per origin and never moved. An older build's writer never sets it, and its `set` leaves it alone. |
| `noticeMarks` | `{ _key, origin, through, at }[]`: each «Marcar todo» (`through` = the mark's cursor, clamped to `at`; `origin` = `originKey(canonicalOrigin())` of the deployment that recorded it; no key, no entry). `_key` = 12 hex of sha256(`origin` + `\0` + `through` + `\0` + `at`). Newest first, at most 400 per origin, nothing older than 400 days. |

New `ActivityEvent` members: `noticeRead?: { ids: string[] } | { through: string }` and `at?: Date` (the instant
the entries carry; absent, the writer's clock) (ids already parsed by
`parseMarkRead`, ≤50). The event also marks today on the app surface, as every event does.

Ids the caller did not receive are not filtered at write time: `markNoticesRead` does not return which ids it
accepted, and changing it is non-scope. A stranger's id in a member's own record is inert, because the read (D3)
only joins avisos whose `recipients` contain that member; the regex and the caps bound the space a member can
fill in their own record.

Caller: `POST /api/app/v1/me/notices/read`, AFTER `markNoticesRead` answered `ok`, in `after()` (the phone's
answer does not wait for it), through `recordAppActivityIfWorship(auth.session.sanityId, auth.session.access,
{ noticeRead, at })`. `at` is an instant the route takes right after `markNoticesRead` answered, before `after()`,
and the writer uses it for the entries (and the mark's clamp) instead of its own clock, so the recorded coverage
matches the cursor. A member who is not in Alabanza is not recorded (E6). A failed or skipped record changes
nothing the phone sees. A mark that failed records nothing. The route stays wrapped (it already is).

### D3. Admins see each member's avisos in «Actividad»

An addendum to ADR-0093: a worship manager's «Actividad» reads the Alabanza avisos (`ministry == "worship"`) of
every worship member on this deployment's origin, their read state and their read times. Nothing else may. A
member's Kids or Jóvenes avisos never reach it (ministry isolation is two-way, ADR-0075): today every aviso is
Alabanza's, but N-N2 will add Jóvenes ones to the same documents, and a worship admin is not a Jóvenes reader.

One new read in `memberNoticeCommit.ts` (the avisos' one module, its write-token client, fail closed):
`readNoticeDigests(memberIds, now)`. `memberIds` are only the listed rows that are worship members by
`isMinistryMember(access, "worship")` (the members query gains `role, ministries`, and the row's access comes from
`accessFromDoc`); every other row (a super-admin's view of a Kids-only or Jóvenes-only person, or of someone an
Alabanza push reached without being in Alabanza) gets no `notices` at all and no notice history lines. Those people
were never told (E7). One query:

```
{
  "notices": *[_type == "memberNotice" && origin == $origin && ministry == "worship" && createdAt > $since
             && count(recipients[@ in $members]) > 0] | order(createdAt desc) [0...2001]
             { _id, kind, title, body, createdAt, "recipients": recipients[@ in $members] },
  "states":  *[_id in $stateIds]{ _id, readBefore, readIds }
}
```

with `$stateIds` = `noticeStateId(originKey(origin), id)` for each member. It returns, per member id, that member's
avisos (`$member in recipients`, matched in server code) with `unread` from `isUnread`, newest first. Recipients
never leave the function. A missing token, a null origin key, a throw, a malformed answer, or 2001 avisos (the cap reached, so
counts would be short) is `{ ok: false }`.

`$since` is 150 days back: the 90-day history window plus the 60 days an aviso can already be old when a mark
covers it (the phone lists 60 days). Avisos are kept 400 days (D1), so every aviso a history line can name is still
there. The function returns each member's avisos of those 150 days, with `unread` filled only for the avisos of
the last 60 days (`readIds` older than 60 days are dropped, E2, so older read state is not trusted); for an older
aviso `unread` is absent.

`readMemberActivity` (`memberActivityRead.ts`) calls it once with the worship members it already lists, and also
projects `noticeReads, noticeMarks` from the records over the 150-day aviso window (D1); only the history
lines are limited to the 90 days. Only marks whose `origin` is this
deployment's key count. Per row, `notices`:

- `total` and `read`: over every aviso of the last 60 days; `byKind`: the same two numbers per kind (Asignaciones,
  Setlist, Propuestas, Recordatorios).
- `items`: the newest 20 of the last 60 days, each `{ id, kind, title, body, createdAt, read, readAt }`. `id` = 16 hex of sha256(aviso
  id), stable, never the Sanity id. `readAt` (one rule for items and history) = the earliest of: that aviso's `noticeReads` entry, and the `at` of
  each `noticeMarks` entry with `through ≥ createdAt`, `at ≥ createdAt` and `createdAt > at − 60 days`
  (`NOTICE_RETENTION_MS`: the phone lists only the last 60 days, so a mark never reached an older aviso on screen,
  even though the cursor covers it in the read state now that avisos are kept 400 days); null for an item whose `read` is false, and null
  when no entry matches (by a cursor compaction that no person did, or a mark that fell off the cap: an aviso older than the oldest stored mark of that origin gets no
  mark-derived time, so a later mark never takes over; or a tap lost to a concurrent write, since a tap also opens the
  aviso's page and the writer retries a conflict once).
  A mark-derived time counts only for an aviso created at or after that origin's `noticeTrackingSince`
  (no entry for the origin: none counts). From that instant on, every read on that origin goes through this code,
  so a covering mark is the first mark; an earlier aviso may have been read before anything was recorded, so it
  has no mark-derived time and counts in no mark's N. A `noticeReads` entry is always a real recorded tap and always
  counts. This needs no constant set at release time.
  Even after that instant, a read can go unrecorded (the record step is best-effort, in `after()`), so a mark-derived
  time means «read by then», not «read then». Both apps say it so: «Leído el 14 dic, 10:02» for a tap,
  «Marcado como leído el 14 dic, 10:02» for a mark. MA3 treats a mark-derived time as an upper bound and a missing
  covering mark (one fallen off the 200 cap) as unknown, never a later time.
  «Actividad» shows the newest 20; the full 60 days (and the 400 kept) are the year summary's.
- History (MA1's merged list, same 90 days and cap 30, judged by the time of the event): `kind: "notice"`, «Leyó el
  aviso: <title>» at each `noticeReads` time inside the 90 days, its aviso among the 150 days returned; and «Marcó N
  avisos como leídos» once per `noticeMarks` entry inside the 90 days, N = the returned Alabanza avisos whose
  `readAt` came from that mark (a mark with N = 0 is not shown). An aviso a mark covers was read by that mark, so N
  needs no read state, and it does not shrink as the avisos age: a mark 89 days old is credited only with avisos
  younger than 60 days at the mark, so at most 149 days old today, all returned. Within those 60 days a mark can also
  credit avisos past the phone's 50-row list (`NOTICE_LIST_LIMIT`), as the read state does; at today's volume (10 to
  20 sends a week) the list holds them all, and the addendum says so. A tap whose aviso is no longer returned (pruned, or another origin's) shows no line, and neither does a tap
  whose aviso's `readAt` came from an earlier mark (a stale list on a second phone): the earlier mark already
  counts it. A worship row with `{ app: false }` still shows any notice lines its record holds. At most 10 of the 30
  history lines are notice lines (the newest), so a member who opens many avisos one by one does not push logins,
  services and availability changes out of the list. A «Marcar
  todo» covers every ministry's avisos (one list on the phone); only Alabanza's are counted and shown.

A worship member with no app grant on this origin (none in `deps.grants`) gets `notices: { app: false }` and no
counts or items: both apps say «No usa la app. Los avisos solo se leen en el iPhone.», so an admin never reads «0
de M leídos» for someone who had no way to read them. A grant cannot tell a build without the avisos sheet from one
with it; the addendum says so. With a grant, `notices: { app: true, total, read, byKind, items }`.

When the digests read fails, `notices` is null for every row and both apps say «No se pudieron leer los avisos. El
historial no incluye las lecturas de avisos.»; the rest of the tab still shows. The history also carries
`historyMissesNotices: true`, and both apps show that same second sentence over the history, so the shorter list is
never read as complete.

Payload bound: 20 items × ~45 members, titles and bodies as pushed (short). The iPhone body carries the same
`notices` (all fields optional in Swift, so an older build ignores it and a newer build tolerates an older server).

### D4. Tell the members again

The notice and the Ajustes line now say: «Los admins pueden ver cuándo entras, qué servicios abres, cuándo cambias
tu disponibilidad y qué avisos lees y cuándo.» (No duration: nothing enforces one for every part, login events included, so
the copy promises none.) Because the members were told less, the notice shows once more,
but only by a client that shows the new words (the iPhone's are constants, E7, and an older build would show the
old sentence and spend the second notice):

- A new field `noticeSeenVersion` (number) on `memberActivity`; `ACTIVITY_NOTICE_VERSION = 2`. The stored version is
  `noticeSeenVersion`, or 1 when absent and `noticeSeenAt` is set, or 0.
- The client says which words it shows: `GET …/activity-notice?version=2` and `POST …/activity-notice` with body
  `{ "version": 2 }`, on both the web and the iPhone routes. No version (an older build: no query; a POST with no
  body or the body `{}`) means 1: `show` is true
  only when the stored version is 0, and the dismissal sets only `noticeSeenAt` (as today), never
  `noticeSeenVersion`. Version 2: `show` when the stored version is below 2; the dismissal sets
  `noticeSeenVersion = 2` and `noticeSeenAt` only when absent. Any other version or body is a 400.
- `readActivityNoticeShown(memberId, version)` reads both fields, token first, false on any failure (as today).
  The new ActivityEvent field is `noticeSeen: true | 2` (true = version 1).
- As with MA1 (its D8: the notice informs, it does not gate), read times are recorded and shown from the release on,
  also for a member on an older iPhone build who has not seen the v2 words yet. The ADR addendum says so.

### D5. Web «Actividad»

The member detail in `ActivityPanel` gains «Avisos»: «N de M leídos (últimos 60 días)», then the items: title,
the kind in words (Asignaciones, Setlist, Propuestas, Recordatorios), «Llegó el 14 dic, 9:30» and «Leído el 14 dic,
10:02» (a tap) / «Marcado como leído el 14 dic, 10:02» (a mark) / «Leído (sin hora)» / «Sin leer». 5 shown, «Ver todos» for the rest. Times in America/Mexico_City.

### D6. iPhone «Actividad»

The same section in the admin's member detail (`ActivityViews.swift`), the same words (`ActivityCopy`).
`APIClient`'s activity body decodes `notices` and `historyMissesNotices` as optional. An older admin
build ignores both, so on a failed digests read it shows the shorter history with no warning; accepted, because
the admin builds come by TestFlight, which offers each new build, and the web shows the warning. The notice sheet and the profile footer take D4's text.

### D7. Docs

ADR-0093 addendum (D3), ADR-0091's MA addendum (D2 caller), CLAUDE.md + AGENTS.md (the `memberActivityCommit`
line gains the notices read door; the `memberNoticeCommit` line gains `readNoticeDigests`, read only by
`memberActivityRead.ts`), `docs/agents/project-rules.md`, `docs/DATA_MODEL.md`, `docs/API_REFERENCE.md`,
`docs/MOBILE.md`, `docs/NOTIFICATIONS.md` (its retention bullet), `sanity/schemas/memberNotice.ts`'s description
and `memberNoticeCommit.ts`'s header (each says avisos are deleted at 60 days), `sanity/schemas/memberActivity.ts` (the four new fields, read-only in the Studio) and `INTERNAL_STUDIO_FIELDS.memberActivity` in
`studioProtection.ts`, plus a test that pins that list to the schema's field names. The
`memberNoticeCommit` import allowlist in `serviceCommitCallers.test.ts` gains `memberActivityRead.ts`; a guard test:
`readNoticeDigests` is imported only by `memberActivityRead.ts`, and no `memberNotice` read exists under `app/**` outside
`memberNoticeCommit.ts` (`scripts/cleanup-member-notices.mjs` is the documented rollback script, outside `app/**`). If the model imports `MEMBER_NOTICE_ID_PREFIX`, `memberNoticeWriters.test.ts`'s importer
list changes with it. The shared fixtures `native/contract/activity-bodies.json` (vitest and `ActivityTests.swift`)
gain `notices` (both shapes) and a `kind: "notice"` history line.

## Tests

- Model: `noticeTrackingSince` set once per origin on any event, never moved, no key no entry; the new caps; `noticeRead` ids (regex, first time only, 1000 cap, 400-day cut); marks (clamp, origin, no
  key no entry, cap, cut); `noticeSeenVersion` (true sets only `noticeSeenAt`; 2 sets both, keeps the first
  `noticeSeenAt`).
- Notice doors: an old-shape GET (no version) is false for a v1 dismisser; an old-shape POST (no body, and `{}`)
  answers 200 and never sets version 2;
  a v2 GET is true for a v1 dismisser and false after a v2 dismissal; a bad version is 400.
- Read: an availability change older than 90 days still sets `availabilityChangedAt`.
- Prune: the cron passes 400 days; an aviso 61 days old is kept and appears in no list, count, item or unread state
  (the digest still returns it for history, up to 150 days).
- Writer and gate: the notices read route records only after `ok`, in `after()`, never for a non-member, never on a
  400 or 503.
- `readNoticeDigests`: fail closed on each cause; recipients matched; another member's avisos never in a row;
  a Jóvenes or Kids aviso never in a row; a super-admin read gives no `notices` and no notice history to a
  Kids-only or Jóvenes-only row; a worship row with no grant gets `{ app: false }` only; 2001 avisos is a failure;
  `unread` agrees with `isUnread`; the state ids per origin.
- A mark covering an aviso already 61 days old at the mark gives it no time and leaves it out of N; N stays the same
  until the mark leaves the 90-day window; a tap after a covering mark shows no tap line.
- A mark 85 days old, an earlier mark 95 days old, and an aviso 100 days old covered by both: the 85-day mark's N
  excludes that aviso. The writer stores the route's `at`, not its own clock. At most 10 notice lines.
- History near the 60-day line: a mark 70 days old covering avisos 100 days old still shows «Marcó N» with the same N
  as on its first day; a failed digests read sets `historyMissesNotices`.
- `readAt` resolution: per-aviso read, mark covering, earliest wins, mark before the aviso ignored, a mark from the
  other origin ignored, an aviso before the origin's `noticeTrackingSince` (or with no entry) → no mark-derived time
  and out of N, a tap entry counts whatever its aviso's date, tap and mark labelled apart, read without entry → null, unread → null. History lines and N.
- Both doors: the iPhone body carries hashed ids only (no `memberNotice.` substring anywhere in the body).
- UI: web panel section, notice v2 shown to a v1 dismisser; Swift decode with and without `notices`.

## Post-approval changes (not reviewed)

After two fresh approvals of `a8cb7f1a…`, these non-blocking items were adopted: marks capped at 400 per origin and
an aviso older than the oldest stored mark of its origin gets no mark-derived time; the digest projects only the
matching recipients; `noticeTrackingSince`'s `_key` is the origin key; items come from the last 60 days; the records
query change stated plainly; the docs that say «60 days»; a concurrent-write null case; an export before any revert;
MA3's Alabanza-only join. See the review log.
