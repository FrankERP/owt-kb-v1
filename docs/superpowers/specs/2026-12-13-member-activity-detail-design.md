# Actividad detallada: qué hace cada miembro, no solo cuándo entra (MA1)

Status: APPROVED (adversarial plan review, two sequential approvals on one digest, 2026-12-13; the
post-approval changes are listed in the review log beside this file).
Author: the activity thread, 2026-12-13. Follows N-A1 (`2026-12-10-native-activity-design.md`), whose
fail-closed read this extends. Parity rule (Frank 2026-12-05): each slice ships on the web and the iPhone.

## Requirement

Frank, 2026-12-13 06:22Z: «con la aplicación vamos a poder ser más "granulares" en cómo monitoreamos la
actividad de cada uno de los miembros en la app?»; 06:27Z: «Sí, me gustaría poder tener más granularidad en
ese asunto». Offered three options (06:3xZ): 1 «Visto por servicio» (in each service, which of the assigned
people already opened it and when), 2 «Historial por persona» (each person's list of what they did: opened a
service, marked availability, wrote a message; notices read once the notices section exists), 3 «Mejoras a
Actividad» (web vs iPhone, active days in the last month, when availability was last updated), plus a line
in the member's profile and a one-time notice so nobody is surprised. Frank, 06:39Z: «Quiero la 1, la 2 y la 3».
06:43Z: if it passes the tests, release to production and TestFlight without asking.

## What exists (evidence, verified on `8306abc`, 2026-12-13)

- E1. «Actividad» (web `app/components/admin/ActivityPanel.tsx` over `GET /api/admin/login-events`; iPhone
  `native/ios/Backstage/Views/ActivityViews.swift` over `GET /api/app/v1/admin/activity` →
  `app/utils/appActivityDoor.ts`). One read: `readMemberActivity` (`app/utils/memberActivityRead.ts`),
  fail closed (`ActivityUnavailable` → 500 / 503, never an empty list). Scope: worship members
  (`WORSHIP_MEMBER_GROQ_FILTER`), everyone for a super-admin; admins and super-admins, never content-editors.
- E2. What it knows: `teamMembers.lastSeen` (web `ActivityPing` → `POST /api/activity/ping`, ≤ 1 per 30 min per
  tab; patches the PUBLIC member document), `loginEvent` (private dotted ids, `auth.ts` sign-in),
  `appAuthGrant.lastRefreshAt` (app use, ~1 h grain). It knows nothing a person does inside the app.
- E3. The dataset is public: a non-dotted document is world-readable. Private records use dotted ids
  (`appPushDevice.<sha256>`, `loginEvent.*`), read with a token; an untokened read answers «nothing» with no
  error, which is why every such read checks its token first (N-A1 A3).
- E4. Member service surfaces. Web: every service is a `DayCard` (`app/components/DayCard.tsx`, `serviceId` =
  the role document `_id`); always-open heroes on `/` (`app/(client)/page.tsx`) and `/me`; folded
  `DayCardDisclosure` (`open` state) elsewhere; `/schedule`'s `CueDialog` opens a hero `DayCard`. iPhone:
  `ServiceFullCard` (always-open next service on Inicio) and `ServiceDetailView` (the opened page), both over
  `AppService.id` = raw role `_id` (`app/utils/appServices.ts`). Role types: `ROLE_TYPES` =
  `sunday_role`, `saturday_role`, `special_role` (`app/utils/serviceReadModel.ts`); member reads hide
  `published == false`.
- E5. Admin service surfaces. Web: `ServiceReadinessCard` (`app/components/admin/`) from `ServicesPanel`, names
  per seat through `MemberChip` / `TeamRow` / `VocalCol`, member `_id`s available. iPhone admin: the same
  `ServiceDetailView` plus `ServiceAdminActions`; the app's wires carry names, never member ids.
- E6. Availability writer: `memberAvailabilityCommit.ts`, called by `PATCH /api/me/availability` and
  `POST /api/app/v1/me/availability` (both keep their own `after()` trigger). Messages: admins write
  `serviceThread.messages[]` / `pastor_message` (`author` ref, `at`); members (Leads) write
  `setlistProposal.messages[]` (`author` ref, `author_role`, `kind`, `body`, `at`) through
  `proposalMessageCommit.ts`, which never touches `last_edited_*`. Proposal edits: `setlistProposal.last_edited_by`
  + `last_edited_at`; a proposal names its service by `service_ref` (a role reference).
- E6b. Weekend roles store their date as `week` (`sunRole.ts`, `satRole.ts`); only `special_role` has `date`
  (plus `service_name`, `time`). `serviceLabel` (`app/utils/emailServiceLabel.ts`) is the existing Spanish label
  («Domingo 15 dic»; a special adds its name and time).
- E6c. Ministry guards: `requireMinistryMember("worship")` (web, `authGuards.ts`), `needs: { ministry:
  "worship", as: "member" }` (app, as `GET /api/app/v1/services`). `ActivityPing` runs on every `(client)` page,
  `/kids` and `/jovenes` included, for any active session.
- E7. No one-time notice exists. ADR-0033: a localStorage dismissal failed in production (WhatsApp's web view,
  several devices, the 7-day purge brought the banner back). A dismissal must live on the server.
- E8. Impersonation: `session.user.isImpersonating` (web only); `authorizePerson.ts` and the admin chat
  already refuse to act as the target. App sessions never impersonate.
- E9. Prod, 2026-12-13: 44 active members, 33 with `lastSeen`, 440 `loginEvent`s (34 people, since
  2026-04-28), 2 app grants (1 person), 1 push device. Almost the whole team uses the web.

## Risk tier

**Critical** for D1–D6 and D9 (a new production server writer of private records, fed by member requests,
and new admin reads of a private audit trail served to a 90-day bearer-token client). D7–D8, D10 (UI over
the approved writer and reads) are standard.

## Non-scope

- Notices read (option 2's last item): the notices section (branch `claude/avisos`, another thread) owns
  `memberNoticeState`. MA1 leaves a `notice` history kind unimplemented and names the join for later.
- Screen-by-screen tracking, song views, time spent, location, device details.
- Kids-only and Jóvenes-only people: MA1 records NOTHING for someone who is not a worship member (D3), because
  «Actividad» is a worship screen; the notice and the profile line are shown only to worship members (D8). A super-admin is a
  worship member by `isMinistryMember`, so super-admins are recorded like anyone else.
- Changing `lastSeen`, `loginEvent` or the grant store (untouched).
- MCP tools, the admin chat, emails.

## Decisions

### D1. One private record per member

`memberActivity.<sha256hex(memberId)>` (dotted: private, E3; the hash keeps the id shape fixed), `_type
memberActivity`:

| Field | Shape | Cap |
|---|---|---|
| `member` | string, the member `_id` | — |
| `webDays`, `appDays` | `string[]` of CDMX days `YYYY-MM-DD`, newest first, unique | 60 each |
| `views` | `{_key, role, firstAt, lastAt, web, app}[]`, one per role id, newest `lastAt` first | 60 |
| `availabilityChanges` | `string[]` of instants (ISO), newest first | 10 |
| `noticeSeenAt` | instant, set once | — |
| `updatedAt` | instant | — |

`_key` of a view = first 12 hex of sha256(role). Instants are the server clock (`new Date().toISOString()`);
days are `toLocaleDateString("sv", { timeZone: "America/Mexico_City" })` of that instant (CLAUDE.md invariant).
A Sanity schema type registers it hidden and read-only in the Studio, and `memberActivity` joins
`PROTECTED_STUDIO_TYPES` + `INTERNAL_STUDIO_TYPES` (`app/utils/studioProtection.ts`, «solo lectura» pane), so
delete, duplicate and restore are not reachable by URL either.

### D2. One writer: `app/utils/memberActivityCommit.ts`

`recordMemberActivity(memberId, input, deps?)` is the ONLY writer of `memberActivity` documents (a static
coverage test: outside `memberActivityCommit.ts`, no file under `app/**` passes the id prefix or the type to a
write call; the reads in `memberActivityRead.ts` and the service-views doors are allowed). `input` = `{ surface: "web" | "app" }` plus
at most one of `{ opened: roleId }`, `{ availabilityChanged: true }`, `{ noticeSeen: true }`.

1. Read the record with the WRITE-token client (E3; a missing `SANITY_WRITE_TOKEN` → outcome `unavailable`,
   no write): `*[_id == $id][0]{ _rev, ... }`. When `opened`, the role check is a separate read through
   `operationalClient` (`published` perspective, the protected-type audit's client, `protectedReadAudit.ts`):
   `*[_id == $role && _type in $types && published != false][0]._id` (`$types` = `ROLE_TYPES`). A role id must match `^[A-Za-z0-9_-]{1,128}$` before
   any read: no dot, so no `drafts.*` and no private id ever reaches the query or a view.
2. `opened` with no matching role → outcome `ignored`. The calling route answers the same as for a written
   view (the service-view route: 204), so the answer never tells a member whether an id is a published role.
3. `nextMemberActivity(prev, input, now)` — PURE — returns the whole next field set, or `null` when nothing
   would change. No-op rules (the write budget): the day already listed for that surface; a view of that role
   whose `lastAt` is < 30 min old and already flagged for that surface (a view older than 30 min refreshes
   `lastAt`; `firstAt` never moves); `noticeSeenAt` already set. Every input also adds today to that surface's
   days (so a service open counts as an active day). Caps drop the oldest.
4. No document → `create` (fails on a concurrent create); a document → `patch(id).ifRevisionId(_rev).set(next)`.
   A Content Lake 409 (`sanityConflictKind`) → re-read and re-apply ONCE; a second conflict or any other error →
   outcome `failed`. Never throws; logs only the outcome kind (no id, no member).
5. Outcomes: `written` | `unchanged` | `ignored` | `unavailable` | `failed`. Best-effort by design: three
   writes racing on one record (ping, hero view, a quick disclosure) can lose the third after its one re-apply;
   that event is dropped, never half-written. The web client sends a service view only after its ping settles
   when both fire on one load, which removes the common case.
6. `deleteMemberActivity(memberId)` is the module's second export (D9), so the module stays the only one that
   writes or deletes the type.

### D3. Trust boundary

- The member is ALWAYS the session's: web `requireActiveSession()` (`sanityId`); a session with
  `isImpersonating` records nothing in every web route here, the availability PATCH's `after()` included (the
  new routes answer 204; the existing ones answer as today).
- Only worship members are recorded, and no existing route changes who it serves:
  - NEW routes (the web service view, the web notice GET/POST, the app activity door, the app notice doors) are
    worship-only: web `requireMinistryMember("worship")`, app `needs: { ministry: "worship", as: "member" }`.
    A non-worship caller gets 403 and no write; both clients treat a 403 on these calls as «nothing to do»
    (no error shown, the notice not shown).
  - EXISTING routes keep their guards, statuses and bodies byte for byte: the ping (`requireActiveSession`,
    `lastSeen` for everyone) and both availability routes (ministry-neutral by design: web
    `requireActiveSession`, app `needs: "self"`; Kids-only and Jóvenes-only people mark their own days there).
    Only the recording they add is gated: after the ping's `lastSeen` patch, and inside the availability
    routes' post-commit `after()`, the writer runs only when `isMinistryMember(access, "worship")` holds on the
    live access (web `getMemberAccess(sanityId)`; app `auth.session.access`) and, on the web, the session is not
    impersonating.
  - So a Kids-only or Jóvenes-only person (Jóvenes includes teenagers) never gets a record, and still saves
    availability exactly as today. Tests: a Kids-only member's availability PATCH and POST answer as today (200,
    same body) and record nothing; a Kids-only ping still patches `lastSeen` and records nothing. The app
    availability POST keeps `requireAppSession(request, { needs: "self" })`; the member is its `session.sanityId`.
- `surface` is the route's constant (web routes `"web"`, app doors `"app"`), never the body.
- The body carries at most `opened` (a role id string). Times, days, member, surface are never read from it.
  Any other body shape → 400 on the app door and on the web service-view route (`roleId` must be a string
  matching the D2 id regex). The ping keeps reading no body and answering 200 `{ ok: true }` as today.
- What a member can cause: at most one write per (surface, CDMX day) for days, one per (surface, role, 30 min)
  per published worship service id, one notice write ever. Bounded by the caps; a stranger's role id that is
  not a published worship role writes nothing.

### D4. Who records

| Event | Web | iPhone |
|---|---|---|
| Active day | existing `POST /api/activity/ping` also calls the writer (`lastSeen` patch unchanged, first) | new `POST /api/app/v1/me/activity` `{}` on foreground (`scenePhase == .active`), once per CDMX day per launch |
| Opened a service | new `POST /api/activity/service-view` `{ roleId }` from the hero `DayCard` mount and the first `open` of a `DayCardDisclosure`; client throttle: `sessionStorage` per role, 30 min | `POST /api/app/v1/me/activity` `{ opened }` on `ServiceDetailView` / `ServiceFullCard` appear; in-memory throttle per role, 30 min |
| Changed availability | `PATCH /api/me/availability`, after a successful commit, `after(() => recordMemberActivity(...))` | `POST /api/app/v1/me/availability`, same |
| Saw the notice | `POST /api/me/activity-notice` | `POST /api/app/v1/me/activity-notice` |

Why the service view is its own web route and not a body on the ping: the ping patches the PUBLIC member
document (`lastSeen`), bumping its `_rev`, and the availability commit writes that same document under
`ifRevisionId` (E6); a write per opened card would make those conflicts frequent. The service view touches only
the private record. All member-side calls are fire-and-forget: a failure never shows an error to the member.

### D5. Admin reads (the extension of N-A1's read)

`readMemberActivity` gains, inside the same `Promise.all` and the same fail-closed rules (token checked first;
non-array → `ActivityUnavailable`): every `memberActivity` doc (the read token through `serverClient`, already
required by N-A1), joined to the listed members by `member`; admins' `serviceThread` messages
(`messages[at > $since]{ "author": author._ref, at }` plus `pastor_message` when `at > $since`, with `role_id`);
`setlistProposal`s touched since `$since`, projecting BOTH the Leads' thread messages
(`messages[at > $since && defined(author._ref) && kind != "system"]{ "author": author._ref, at }`) and the last
edit (`last_edited_by._ref`, `last_edited_at`), each with `"role": service_ref._ref` (`$since` = now − 90 days).
The role and proposal reads go through `operationalClient` (the protected-type audit, `protectedReadAudit.ts`;
it carries the read token, so it also reads the dotted `serviceThread` ids); the `memberActivity` records through
`serverClient`. Then, a second read: the role docs those name, `*[_id in $roleIds]{ _id, _type, "date":
coalesce(date, week), service_name, time }`, labelled with `serviceLabel` (E6b; a role id the read does not
return: «un servicio borrado»). The second read is fail closed too: a failed or non-array answer throws
`ActivityUnavailable`, never an empty map. These reads widen what can fail «Actividad»: any one failing
answers 500 / 503 for the whole tab, as N-A1 already does for its reads (intended: a partial history would be
shown as complete).
Each row adds:

- `webDays30`, `appDays30`, `activeDays30`: days in the last 30 CDMX days (today included), the last one the
  union, so a day on both counts once; plus `countingSince` = the record's `_createdAt` (null with no record),
  shown beside the counts («desde el 13 dic») so a count that started at release never reads as a month's
  fact. iPhone days come only from the new door: an older build that never calls it shows iPhone 0 days while
  N-A1's «Último uso de la app» (grants) says today; the detail labels the days «con la versión nueva» on the
  phone line for that reason;
- `availabilityChangedAt`: newest `availabilityChanges` (shown with the same «desde …» as the counts when
  null, «Sin cambios desde el 13 dic», so no record never reads as «never changed»). A web save that changes
  nothing still records (the PATCH commits); a Kids manager's override is not the member's own change and is
  not recorded;
- `history`: newest first, at most 30, each `{ id, kind, at, text }` with `kind` ∈ `login` | `service` |
  `availability` | `message` | `proposal` and `text` the Spanish line built on the server once for both apps
  from `serviceLabel`: «Entró con Google», «Abrió el servicio: Domingo 15 dic», «Cambió su disponibilidad»,
  «Escribió en el servicio: Sábado 14 dic» (an admin's service conversation or a Lead's proposal thread),
  «Editó la propuesta de setlist: Domingo 22 dic», and for `pastor_message` «Puso el mensaje del pastor: Domingo
  15 dic» (its `author` is whoever put it on the service, an approving admin when it came from a proposal,
  `adoptProposalPastorMessage`). `service` uses each view's `firstAt` (one line per service); `proposal` is the
  LAST edit of each proposal only (the document keeps no edit log, so an earlier editor's edit is not in their
  history: a known limit, told to Frank). `id` = the first 16 hex of sha256(`kind` + `\0` + source document id +
  `\0` + entry key or field + `\0` + `at`), unique per entry and stable across reads; no Sanity id crosses to
  the phone (N-A1 D4).

The iPhone body (`presentAppActivity`) carries the same new fields; the old fields are unchanged, so an older
build decodes the new body (unknown keys ignored) and a newer build tolerates an older server (all new
fields optional in Swift).

### D6. «Visto por servicio» reads

- Both doors check the read token BEFORE any read (E3): an untokened read of the dotted records answers
  «nobody has seen it», which would be shown as true. Missing token or a failed / non-array read → fail closed.
- Web: `GET /api/admin/service-views?ids=<comma list, ≤ 40>` — admin or super-admin (content-editor 403, as
  E1); fail closed (500 `activity_unavailable`). Answer
  `{ views: { [roleId]: { [memberId]: { lastAt } } } }` from
  `*[_type == "memberActivity" && count(views[role in $ids]) > 0]{ member, "v": views[role in $ids]{ role, lastAt } }`,
  then filtered on the server to EACH role's own seat holders, read in the same request through
  `assignedSeatsByRoleQuery("_id in $ids && _type in $types")` (`notifyTargets.ts`, the five seats per role; not
  the union `assignedMemberRefsQuery`, which would let a person seated on one service count as a viewer of
  another), so the answer names only people assigned to that service. Each id must match the D2 id regex
  (otherwise 400) and travels only as the `$ids` param, never interpolated into the filter. Role and seat reads
  go through `operationalClient`. Member ids already cross on the web admin (E5). The client
  sends at most 40 ids per call and chunks above that.
- «Visto» means the person opened the service at `lastAt`; the mark says «Lo abrió el …» with that instant, so
  a view from before a later change is shown as what it is, an older look.
- iPhone: `GET /api/app/v1/admin/service-views/[roleId]` — `needs: "manager"` + `freshAdminAccess` (the
  N-A1 door's pair); 404 for a role id that is not a `ROLE_TYPES` document; answers
  `{ people: [{ key, name, seat, seenAt | null }] }` (`seenAt` = the view's `lastAt`) for the people in the role's five seats (CLAUDE.md
  invariant: `Lead`, `BGVs`, `Chorus`, `instruments[].person`, `foh_team[].person`), `key` a 16-hex digest,
  never a member id. 503 on any failed read.

### D7. Web UI (standard)

- «Actividad» row detail: «Días activos (últimos 30): 12 · Web 9 · iPhone 5», «Disponibilidad actualizada:
  …», «Movimientos» (the `history`, 5 shown, «Ver todos»), above the existing accesses.
- `ServiceReadinessCard` (published services only): a small eye mark on each seat chip of a person who opened
  it, with «Lo abrió el …» shown on tap (a touch browser shows no `title` tooltip), the same words on the
  iPhone, and one line «Lo vieron N de M» in the card's facts. `ServicesPanel` fetches the
  views once per load for the published services it shows.

### D8. Telling the members (standard)

> **2026-12-15: the notice is gone.** Frank: «No me gusta el aviso que sale de “Tu actividad en Backstage”» and
> «Quita la tarjeta del aviso». The web card and the iPhone sheet were removed; the profile line in Ajustes stays as
> the one place that says what admins see. Both GET doors now always answer `{ show: false }` (builds installed
> before the removal stop showing the sheet); the POST doors still store a dismissal from those builds.

- One-time notice, web and iPhone, shown until dismissed (server-stored, E7). Web: a card at the top of `/`;
  iPhone: a sheet on Inicio. «Entendido» keeps the card (or sheet) until the POST answers ok; a failure says
  «No se pudo guardar, intenta otra vez» in place and keeps it open (the client mutation invariant). Text: title «Tu actividad en Backstage», body «Para organizar mejor los servicios,
  los admins de tu ministerio pueden ver cuándo entras, qué servicios abres y cuándo cambias tu disponibilidad.»,
  button «Entendido». `GET` answers `{ show }`; both notice doors check the write token BEFORE the read (an
  untokened read of the dotted record would answer «not seen» forever); a missing token or a failed read
  answers `{ show: false }` (never nag on an error). Shown only to worship members (the doors are worship-only,
  D3).
- Profile line: web `/me/ajustes` (the settings card's footer), iPhone `ProfileSheet` (a footer under Perfil),
  ONLY for worship members (the page is ministry-neutral; it decides from the access it already reads, the
  iPhone from `me`'s ministries): «Los admins pueden ver cuándo entras, qué servicios abres y cuándo cambias tu
  disponibilidad.»

### D9. Retention and deletion

Caps in D1 (≈ two months of days and services, the last ten availability changes); history derived over
90 days. A deleted member: `deleteMember` (`memberCommit.ts`), AFTER its delete commits, calls
`deleteMemberActivity` (D2) best-effort (a failure is logged and ignored; reads join records to listed members, so
an orphan is never shown). The member's own record is never served to them or to anyone but admins.

### D10. iPhone (standard)

Swift: `APIClient.recordActivity(opened:)`, `activityNotice()`, `dismissActivityNotice()`, `serviceViews(roleId:)`;
`ActivityPerson` optional fields; the detail sheet's sections; «Quién ya lo vio» in `ServiceDetailView` for
admins; the profile footer; the notice sheet. Contract fixtures in `native/contract/activity-bodies.json` (and a
new `service-views-bodies.json`) shared by vitest and the app's tests.

## Tests

Pure `nextMemberActivity` (each no-op rule, caps, CDMX day at 23:30 and 00:30, first create); the writer's
conflict retry and outcomes with a fake client; route guards (impersonation writes nothing, app door body
validation, content-editor 403, fresh admin); the read's new fields and history merge; fail-closed on each new
read; the service-views answers; static coverage: only `memberActivityCommit.ts` names the type in a write.

## Docs

ADR: an addendum to ADR-0091 records that N-A1 D3 rejected an app ping «a Sanity write per open» for app USE
(grant times answer that), and MA1 adds one for a different question (which days, which services), on a private
record, at most one write per day plus one per service per 30 min. Rollback: a revert stops all writes and reads;
the private records stay, unread (harmless; delete by type with a consented script if wanted).

CLAUDE.md's write-path invariant and `docs/agents/project-rules.md` gain the sole writer and the worship-only
rule; `docs/SECRETS.md` is unchanged (no new secret). Dev check: `preview` writes the real dataset, so a look on
dev adds real days and views to the checker's own record and dismissing the notice there dismisses it in
production for that person.

Exposure: each service-view or app-door call costs one Sanity read even when it writes nothing; a scripted
member can spend reads, the same class as every authenticated read route today.

## Release

One branch, two deliveries in order: web + server (PR → preview → dev check → main), then the iPhone build
(ios.yml green on the PR, TestFlight from `main`). Frank's rule (06:43Z): green gates and the review are the
release condition; he is told the version afterwards.
