# The member calendar feed carries every ministry — design

**Date:** 2026-12-26 · **Risk tier: critical** (it widens what a public, signature-gated route
serves, and one of the ministries it adds is a security boundary: ADR-0057, ADR-0075 «The phone
subscription is a separate change», ADR-0081) · Review log:
[`2026-12-26-calendar-feed-ministries-design-review-log.md`](2026-12-26-calendar-feed-ministries-design-review-log.md)

Extends [`2026-10-15-member-calendar-feed-design.md`](2026-10-15-member-calendar-feed-design.md):
its URL, signature, generation counter, one-spelling rule, zero-I/O order, edge cache and middleware
exclusion (D1, D2, D5, D6 and its post-approval changes) are unchanged.

## Original requirement

> Frank (2026-12-26), of the «Calendario» block in the profile: «Una duda, esto del calendario
> también agrega las cosas de jóvenes? O es solo de alabanza?» — told it was only Alabanza, and that
> people who serve only in Jóvenes or Oasis Kids could not subscribe: «Agrega Jóvenes y Kids».

## What exists today

- The feed (`GET /api/calendar/<memberId>/<generation>/<token>.ics[?solo=mios]`), the native app's
  one-shot `GET /api/app/v1/me/calendar.ics`, the rotation and the panel's state all refuse anyone
  whose `ministries` do not include `worship`; the read is worship's three role types.
- The in-app Calendario already joins the three ministries (`app/(client)/schedule/page.tsx`): Kids
  Sundays for `isMinistryMember(access, "kids")`, published only; Jóvenes for
  `rolloutAllows("jovenesEvents", access) && isMinistryMember(access, "jovenes")`, through
  `readMinistryEvents` in `member` mode, which is published AND (whole ministry OR one of the
  reader's groups), decided in GROQ. **That page is the reference: the feed shows a person no
  ministry, meeting or name that page does not.**
- The web's own download (`/me`, `DownloadCalendarRow`) is built in the browser from the worship
  assignments that page read.

## Design

### M1 — Who gets what: one function, the Calendario's rule

`feedMinistries(access)` (`app/utils/calendarFeedMinistries.ts`, pure) answers which ministries a
person's feed carries, from ONE `MemberAccess` snapshot:

- `[]` when `access.active` is not true;
- `worship` when `ministries` includes it (today's feed rule, unchanged: a super-admin outside
  Alabanza does not start receiving it here);
- `kids` when `isMinistryMember(access, "kids")`;
- `jovenes` when `rolloutAllows("jovenesEvents", access) && isMinistryMember(access, "jovenes")`.

`isMinistryMember` has its super-admin arm, exactly as on the Calendario. Managing Kids is not
membership (ADR-0075). The feed route, the app download, the web download, the rotation and the
panel's state all call it; an empty answer is today's refusal in each (404, 403, 403, 403,
«unavailable»). `normalizeMinistries` never answers an empty list for a stored member, so in practice
every active person can subscribe.

### M2 — The route's order does not change

Configuration → shapes → HMAC → raw path (all zero I/O) → ONE combined read (member + generation) →
schedule reads. The combined read projects the member through the access projection `memberAccess.ts`
already owns (exported) and runs `accessFromDoc` over it, so level, groups, `disabled` and
`accountDeletedAt` mean here what they mean to every guard. `getMemberAccess` is still not used (its
cache is keyed by the caller's id and never evicted), nor `fetchMemberAccessFresh` (a second request).
The access is therefore read fresh on every uncached fetch: a person moved out of a group, or out of
the ministry, stops receiving its meetings at the next one.

**Freshness, against the access plan of 2026-10-30.** Its R5 («at most 30 s stale») and R6 («no cache
holds the output») are about pages; the subscription is the one place a person's Jóvenes meetings are
cached, for up to an hour, at the edge, under that person's own signed URL (D5). Nobody else's request
can hit that entry. A page or a second route may not cache it: the importers of `calendarFeedRead` are
pinned by a test, since `ministryEventCoverage.test.ts` cannot see a header. ADR-0057, 0075 and 0081
get the addendum.

### M3 — One read module for every calendar file

`readFeedEvents(access, memberId, scope, window)` (`app/utils/calendarFeedRead.ts`, server only)
runs, in parallel, only the reads of the person's own ministries and answers one list of `ICSEvent`
by date and time:

- worship: `calendarFeedQuery(scope)`, unchanged;
- kids: `KIDS_FEED_QUERY` — `published == true` (ADR-0022), the window, each seat's pair NAME and
  whether the reader is in it by member id; no `memberIds`, no days away, nothing else;
- jovenes: `readMinistryEvents(access, { mode: "member" })`, for everyone, planners and admins
  included, so a draft can never leave the app. No new GROQ names the type (G1).

**Any failed read fails the whole answer (503).** A calendar app keeps its last copy on an error; a
200 without a ministry would DELETE that ministry's events from the phone and bring them back later.
`MinistryEventReadUnavailable` is the same 503.

`scope: "mine"` keeps worship's query-side filter and, for the two others, drops the events with no
seat of the reader after the read. That narrows what a person may already see; it decides no access.
For Jóvenes «mine» is a seat, a part (one or two responsables, or whoever shares) or a program line
(any of its people), by member id — `mySeats` over `jovenesDayEntry`, the one rule the cards use.

A Kids Sunday with no seat filled is no event (worship's own «paints nothing» rule), and two Kids
documents on one date answer none, as on the Calendario (`indexUniqueByKey`).

### M4 — What an event says outside the app

The link is a secret, but the copy it makes lives in Google's and Apple's servers, on lock screens
and in calendars people share at home. Worship's events keep their songs and team (Frank asked for
that detail, 2026-10-15). The two new kinds say what is needed to show up, and the app has the rest:

- **Oasis Kids:** `Oasis Kids`, or `⭐ Oasis Kids · RG Chiquitos`; Sunday 11:00 (the hour the
  Calendario already gives it, `serviceClock`); the filled seats with their pair's name; a link to
  `/kids`. Only volunteers: the app stores no child, and nothing else of the pair is read.
- **Jóvenes:** the meeting's name (`eventName`; «Jóvenes» alone for the plain Saturday), then
  «· Jóvenes»; with a seat, `⭐ … · Encargado · Oración · Jóvenes`; its own `time` (all-day without a
  valid one); `LOCATION` from `place`; who it is for, the arrival, and Encargado/Apoyo/Comparte with
  the names of MEMBERS; a link to the meeting's page while that page opens (30 days back), else
  `/jovenes`.
  - Never: `notes`, a line's `note` (a talk's topic, a game's description), `helpers` («Jóvenes que
    apoyan»: those are the youths, minors), music, the program's other lines. The program's order
    decides nothing but the order of the reader's own places.
  - A free program line of the reader's reads «Programa», never its label: that is free text and may
    name a youth («Testimonio de …»), and this lands in a title on a lock screen.
  - A seat with a typed name (no account) says «ver en la app»: it is free text about somebody who
    has no account here, and may be a minor.
    (Sometimes the typed name is a group that hosts; it is hidden too, since text cannot tell.)
  - A class whose track is `sin_clase` is not an event: nobody meets.
  - `title` and `place` do leave the app: without them the event says nothing. They are the planner's
    own words, seen by every reader of the meeting (accepted residual).

Rejected: the whole program in the event (it is the part that changes most, a subscribed calendar
lags by hours, and it is where the youths' names are).

### M5 — Existing links

- No URL changes and nobody has to subscribe again: the same link starts carrying the person's other
  ministries at the next refresh. Worship's events keep their UID (`<roleId>@owt-backstage`), titles
  and text byte for byte. New UIDs are the stored ids (`kidsSchedule-<date>`, the meeting's id) on the
  same domain, so a moved meeting moves instead of doubling.
- **On by default, no per-ministry switch.** Frank asked for them to be added, «Solo los míos» is the
  smaller calendar, and a switch would be a third thing in the URL (every spelling is an edge-cache
  key, D5) or a stored preference with its own writer. A person who shared their link shares more than
  before: the panel says whose data the link opens, beside «Generar un enlace nuevo».
- Calendar name: one ministry keeps its own («Oasis Worship», unchanged; «Oasis Kids»; «Jóvenes»);
  several, «Oasis Backstage»; «Solo los míos» adds «· mis servicios» to either. Apps read it when
  subscribing.
- Frank is told, before the release reaches anyone, that existing links start carrying this.

### M6 — Downloads

- Native: `GET /api/app/v1/me/calendar.ics` answers `readFeedEvents(…, "mine")`.
- Web: `GET /api/me/calendar.ics` (new, session-gated by `requireActiveSession` and the middleware,
  `no-store`) answers the same from today on; `/me`'s row fetches it instead of building the file from
  the worship rows that page happened to read. Its UID domain stays `owt`, the one the web's download
  always used, so importing again updates instead of doubling. While impersonating it answers the
  member shown on the page, as the page and today's download do (it is that page's data, not a
  credential; the links and the rotation keep refusing).
- `/me` shows BOTH its rows, «Descargar mis servicios» and «Calendario», to everyone with a ministry in
  `feedMinistries` — today both sit behind «is in Alabanza», which would leave a Kids-only or
  Jóvenes-only member with no way in and the panel's «Descargar una sola vez» pointing at nothing. The
  row no longer counts services nor hides at zero: the page does not read Jóvenes, so it cannot know.
  Its status is «Archivo .ics, una sola vez». It is busy while it fetches; a failed answer, a sign-in
  page (the body must start with `BEGIN:VCALENDAR`) and a network error say so and save nothing; a file
  with no event says there is nothing to download.
- Android has no download today; not added here.

### M7 — Words

`feedIntro(ministries)` is the panel's first sentence, worded on the server and sent as `intro` in the
ready state (web prop, `/api/app/v1/me/settings`, the app's rotation answer), so the three apps say
the same and only name the person's own ministries. An app that receives no `intro` keeps a generic
sentence. The web panel keeps the intro it had after a rotation. iOS and Android stop asking «is this
person in Alabanza?» before showing the block, and «¿Cómo funciona?» speaks of every ministry.

## Requirements

| ID | Requirement | Test |
|---|---|---|
| MF1 | For every person in the matrix (each ministry alone, two groups, no groups, admin, leader, worship admin, Kids manager who is not a member, super-admin, disabled, deleted), the feed's events are exactly a hand-written list, over REAL GROQ on groq-js: the published ones that person reads in the app, minus the named exceptions (`sin_clase`, an empty Sunday, worship for a super-admin outside Alabanza). | route test on a dataset |
| MF2 | A draft of any ministry, another group's meeting and a malformed audience never appear, for anyone, admins and leaders included. | same |
| MF3 | Every refusal before the HMAC still costs zero requests; a person with no ministry in the feed, disabled or deleted → 404 before any schedule read; only the person's ministries are read. | route tests with spies |
| MF4 | A failure of any one read → 503, never a 200 with less. | route tests |
| MF5 | No event carries `notes`, a line's `note`, `helpers`, a typed name, a free line's label, a member id or a photo URL. | sentinel strings in the dataset |
| MF6 | Worship's events for a worship-only member are byte-identical (UID, title, text, order, calendar name). | `calendarFeed.test.ts` unchanged |
| MF7 | `?solo=mios` carries the reader's seats in the three ministries, any program line included, and nothing else. | route test |
| MF8 | The app and web downloads carry the same events as `?solo=mios` in their window. | door tests |
| MF9 | A Jóvenes-only or Kids-only member gets a ready panel, can rotate, and sees both rows on `/me`. | state, rotation and `/me` tests |
| MF10 | The web row saves nothing and says so on a failure, a sign-in page or an empty file. | row test |

Tests that flip on purpose: `calendarFeedRoute.test.ts` (404 for a Kids-only and a Jóvenes-only member,
403 for a Kids-only rotation) and `mePage.test.tsx` (no calendar rows outside Alabanza).

## Verification beyond unit tests

1. The feed of a fixture with the three ministries, `LOCATION` included, is read by an independent
   iCalendar parser (Python `icalendar`).
2. On dev, with the bypass header: one member of each ministry and a member of another group, read
   only. Content Lake and groq-js differ on `path()`, and the reader's own live probe (G6) already
   covers that arm. No rotation with a real member: dev and production share the counter (ADR-0057).
3. In production, Frank's own calendar after the next refresh.

## Request budget

One more request per uncached fetch for a Kids member and one for a Jóvenes member (at most four
instead of two), still at most 24 uncached fetches a day per URL. Junk still costs none.

## Accepted residuals

- A leaked link now opens a group's published meetings (names, dates, place), which the public
  dataset does not serve. Same mitigations as before (rotation, environment kill switch), and M4 keeps
  the rest in the app.
- A person who leaves a group keeps seeing its meetings for up to an hour at the edge (D5) plus their
  calendar's own refresh; what a phone already copied goes at its next refresh. A disabled person's
  calendar app may keep its last copy, as today.

## Rollback

Revert. Links go back to worship; the added events leave subscribed calendars at their next refresh,
and Kids-only or Jóvenes-only subscribers get a 404. No stored data changes.

## Post-approval changes (UN-REVIEWED by the plan loop; covered by the code review of the diff)

Approval covers digest `9c6619aa…1971` only. Adopted from the reviewers' notes, except 1.

1. **Android gets the download too** (Frank, 2026-12-27: «Agrega estos nuevos cambios también a Android»): «Descargar
   mis servicios (.ics)» reads the same door as the iPhone and asks the phone where to save it
   (`ActivityResultContracts.CreateDocument`): no permission, no file provider and no copy left in the app. The
   bytes wait in `ProfileStore` and go with the session. The three apps say the same of a calendar with nothing in it.
2. The exact Jóvenes titles: «Jóvenes» (the plain Saturday), «Reunión de grupo · Jóvenes», «⭐ Encargado · Jóvenes»,
   «⭐ Campamento · Apoyo · Jóvenes». A class's `lesson` (book, track, done) never appears; its title does.
3. A whole-file comparison for a worship-only member (`calendarFeedMinistries.test.ts`), run against the code
   before this change too: identical.
4. `/privacidad` says that a subscribed or downloaded calendar keeps a copy with the names of who serves. True since
   ADR-0057 and never written there.
5. MF1's third exception: two worship documents on one weekend date are both events (the Calendario shows neither),
   as before; MF6 keeps worship byte for byte.
6. Installed apps show the block to a Kids-only or Jóvenes-only member as soon as the server ships, with the old
   sentence («con canciones, tonos y equipo») until they update. Accepted.
7. The dev check of `scope=all` for another group's member needs a URL signed with dev's secret; it is done with
   «Verificador (bot)»'s own link after giving it, on dev, only what the check needs, or skipped and said so.
