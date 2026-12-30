# Routes & Rendering — App Router pages

The app uses **five route groups**, each with its own root `<html>`/`<body>` layout:
- **`app/(client)/`** — the member-facing app.
- **`app/(admin)/`** — only the embedded Sanity Studio.
- **`app/(gallery)/`** — the theme gallery, a **public** (ADR-0017) review surface for the light-mode
  migration. Its root layout sits **at** the `[theme]` dynamic segment rather than at the
  group root, which is unusual and deliberate — see [ADR-0015](adr/0015-gallery-root-layout.md).
- **`app/(appauth)/`** — the native apps' sign-in pages (ADR-0091): `/app/authorize` (the
  confirmation screen, session-gated, `force-dynamic`), its POST `/app/authorize/submit` (a route
  handler that mints the code on the person's tap) and the two inert callback pages
  `/app/callback/ios` and `/app/callback/android` (public, `force-dynamic`, render a fixed sentence
  and nothing from the query). Its root layout imports nothing that reads a session, cookie,
  network or env (`appAuthStatic.test.ts`), carries none of the `(client)` chrome, and is dark only.
  Beside it, `/.well-known/apple-app-site-association` is a `beforeFiles` rewrite to the static
  route `/api/app/association/apple` (which app may receive the iOS callback; `wellKnownRewrites.test.ts`).
- **`app/(public)/`** — the signed-out pages the App Store listing links to: `/privacidad` (the privacy
  notice) and `/soporte` (support and contact). Both `force-static`; the root layout imports the brand
  fonts and CSS only, no session, cookie, network or env (`publicPagesStatic.test.ts`). The contact
  address lives in `app/(public)/publicContact.ts`. Also `/android` (the Android APK's download page) and
  `/android/latest.json` (what the app reads to offer an update), ADR-0105: their one read is the latest GitHub
  release's public `backstage.json`, through Next's data cache every five minutes (`android/androidRelease.ts`, the
  only fetch the guard allows). The matcher opens these four exact paths only.

Route groups in parentheses **do not** contribute to the URL. There is no top-level
`app/layout.tsx` or `app/page.tsx`; each group supplies its own root layout. Access control is
enforced at **two layers**: the `proxy.ts` middleware (must be logged in, except the public
allow-list — auth pages, cron, the A3 identity route, the theme gallery and the two `(public)` pages;
Studio needs admin+)
and per-page guards (`requireActiveSession` / `requireActiveManager`).

---

## Layouts

- **`app/(client)/layout.tsx`** (server) — root `<html lang="es">` for the whole member app.
  Loads Google fonts (Advent Pro / Urbanist / Jura), exports `metadata` (title, PWA manifest,
  icons, Apple web-app config) and `viewport` (`viewportFit: "cover"`, themeColor `#010b17`).
  Wraps children in [`<Provider>`](../app/utils/Provider.tsx) (SessionProvider → ThemeProvider
  system-default, `enableSystem` → `ThemeBootstrap` → PlayerProvider) and mounts persistent chrome: `ImpersonationBanner`,
  `ActivityPing`, `TextScaleBootstrap`, `AudioPlayer`, `SongSheet`, `BottomNav`.
  `BottomNav` is mounted on every `(client)` route for signed-in members (hidden ≥ `lg`, and on
  `/auth*`/`/studio*`); see "Safe area and the tab bar" in [MOBILE.md](MOBILE.md).
- **`app/(admin)/layout.tsx`** (server) — separate root used only for Studio (Orbitron font,
  `CmsNavbar`, its own metadata). Studio does **not** inherit the client chrome.

No nested sub-tree layouts beyond these group roots. The `(gallery)` root layout is the one
exception to "at the group root": it must receive the `[theme]` param, and Next passes a
layout only the params from the root segment down to that layout.

---

## Page routes

Legend: **S** = server component (async unless noted; e.g. the Studio page is synchronous),
**C** = client component.

| URL | File | Type | Access | Rendering | Description |
|-----|------|------|--------|-----------|-------------|
| `/theme-gallery/[theme]/[fixture]` | `(gallery)/theme-gallery/[theme]/[fixture]/page.tsx` | S | **Public** (ADR-0017) | SSG (14 static) | Theme gallery. `[theme]` ∈ `dark\|light`, `[fixture]` ∈ `swatches\|dialog\|planner\|kids-planner\|controls\|song\|nav`; `dynamicParams=false` 404s anything else. Renders real components from hardcoded fixtures — no session read, no fetch. Review surface for the light-mode migration, and since R6 the **visual-regression baseline** every fixture is captured from (`npm run test:vr`, `e2e/theme-gallery/`). The `nav` fixture hosts `BottomNavBar`, the tab bar's presentational half, with its «Más» sheet open — never `BottomNav`, which reads the session a public prerendered route cannot have (ADR-0017). `#motion` on any gallery URL strips `data-motion="off"` for that hard load, which is how `motion-on.spec.ts` watches a dialog actually enter. |
| `/` | `(client)/page.tsx` | S | Worship | **Dynamic, per member** (`requireWorshipPage`, ADR-0020) | Home. Opens on the member's own line («Hola, Frank / Te toca el sábado …», `homeGreeting`), then this weekend's Sat/Sun/special services: the next one in full, the rest as summary rows. Never make it static: the greeting, the open team sections and the «tú» marks are per viewer. `?service=<role id>` is a service's one address (`servicePath`, the path its push carries): it is kept through the sign-in and sent on to `/schedule?d=…&s=…`; one that is not published reads like one that does not exist («Ese servicio ya no está en el calendario.»). |
| `/schedule` | `(client)/schedule/page.tsx` | S | Worship | **Dynamic, per member** (session read; no `revalidate` since PR D — ADR-0081 R6) | Upcoming services. Agenda (one row per service) is the default view, `Mes` the month grid; `?m=YYYY-MM` browses one month per header-arrow press, still fetching a `WINDOW_MONTHS`-wide window (default: rolling today → +95 days). A member of Alabanza AND Oasis Kids (or the super-admin) also receives the published Kids Sundays and a «Todos · Alabanza · Oasis Kids» filter, remembered per device in the `owt_calendar_view` cookie (ADR-0075, 2026-10-29). Since PR D (ADR-0081) a member of Alabanza AND Jóvenes whom the `jovenesEvents` rollout reaches also receives the published Jóvenes meetings they may see (`readMinistryEvents`, member mode, the page's window) and «Jóvenes» in the filter — since ADR-0089 a Saturday meeting's day sheet shows its five fixed steps, Alabanza with that date's published worship songs (`readSaturdaySets`), and a part of the reader's links to the meeting's page while that page still opens the date (`meetingPageOpens`, 30 days back); a remembered view of a ministry the reader no longer has reads as «Todos». A Jóvenes-only pastor never reaches this page (the worship gate sends them to `/jovenes`, their calendar). `?d=` opens on a day and `&s=` on one of its services. Since 2026-12-26 the rolling view READS from the month's first day too: what the agenda leaves out travels apart (`earlierDays`), for the desktop's one big month. |
| `/biblioteca` | `(client)/biblioteca/page.tsx` | S | Worship | ISR 60s fetch, dynamic by `searchParams` | The song library (R1): one fetch (catalogue + tags + authors), A–Z index with a search console, letter rail and a filter drawer (Tipo, tema, artista, tonalidad). `?q=`/`?tag=`/`?author=` seed initial state; the index mirrors its own state back into the URL without a round-trip. |
| `/posts/[slug]` | `(client)/posts/[slug]/page.tsx` | S | Worship | **Dynamic, per member** (`requireWorshipPage`, ADR-0020); no `generateStaticParams` since 2026-10-27 | Song practice surface: lyrics/chords with a transposer, tap tempo, lyrics autoscroll, audio, tutorials, references, play history. `notFound()` for unknown slugs. `?tono=G` (from «Ver la página completa» in a service's song sheet; only a real key, else ignored) opens the page in the service's key. `?lugar=2` beside it is the song's place in that set, for «Sigue» and Atril: a number and no more, checked against the set the tab remembers. Since 2026-12-26 (ADR-0102) the words are the first section, play stands at the end of the hero's pills, and on a phone the tags close the page; «Sigue» names the next song of the set it was opened from and «Atril» opens the set full screen. A swipe or the arrows in the top bar change the song with `replace`, so Back returns to the service (ADR-0112). |
| `/me` | `(client)/me/page.tsx` | S | Member | ISR 60s | "Mi semana" (R3 F3): the identity header (next service + seat + countdown, or the next Kids Sunday), upcoming assignments and proposal CTAs, the Kids block, and ONE link line to `/me/disponibilidad` carrying the count of upcoming marked dates. No calendar and no settings — both are their own pages now. |
| `/me/disponibilidad` | `(client)/me/disponibilidad/page.tsx` | S | Member (**ministry-neutral**) | **Dynamic, per member** (session read; no `revalidate` since 2026-11-17: it imports the Jóvenes reader — ADR-0081 R6) | The availability calendar, alone (R3 F3): `MyAvailabilityPanel` with the month grid always open, «Seleccionar fechas», «Repetir…» and the per-day note. A kids-only volunteer reaches it. Since 2026-11-17 it also reads the member's ministries (`getMemberAccess`), to DRAW and never to gate: a Jóvenes pastor the `jovenesEvents` rollout reaches sees their own meetings as one neutral dot a day (`readMinistryEvents`, member mode, the same year; no read token = no dots) with a «Jóvenes» legend entry, and «el viernes es ensayo» is said only to a worship member. `?de=jovenes` (the link on Jóvenes' Inicio and Calendario, `JOVENES_AVAILABILITY_HREF`) turns the back link into «Jóvenes» for someone who may open it; the value is compared, never echoed. A Jóvenes member is also told, under the lede, «Quien planea en Jóvenes ve estos días, sin tu nota.» (ADR-0090). |
| `/me/ajustes` | `(client)/me/ajustes/page.tsx` | S | Member (**ministry-neutral**) | dynamic (session read; `revalidate = 60` is inert) — per-member signed calendar URLs depend on it | Ajustes, alone (R3 F3): the one `SettingsCard` — Tema, Tamaño de texto, Perfil, Calendario (the member's signed calendar-feed links, ADR-0057; every ministry). Reached from the avatar menu («Ajustes») and from `ThemeAnnouncement` on `/me` (`#tema`). |
| `/me/resumen` | `(client)/me/resumen/page.tsx` | S | Worship, **behind the `yearInReviewMember` rollout** (super-admin only until Frank opens it; anyone else 404) | dynamic (session read) | «Tu año» (2026-12-14): the signed-in member's own year-end summary as cards (`MemberYearCards`): services served with the Sunday/Saturday/special split, the songs that sounded most in their services, who they served with most, their busiest month and longest weekly streak, and «Compartir mi año» (text only, no link). Takes no person in the address. Reached from «Tu cuenta» on `/me` once the rollout reaches the member. Spec `docs/superpowers/specs/2026-12-14-year-in-review-design.md`. |
| `/me/propose/[roleId]` | `(client)/me/propose/[roleId]/page.tsx` | S | **Lead-only** | dynamic (`revalidate=0`) | Setlist proposal editor for a service the user Leads. |
| `/jovenes` | `(client)/jovenes/page.tsx` | S | Jóvenes member, **and** the `jovenesEvents` rollout stage (`rollout.ts`; `all` since 2026-11-12, so every pastor) | **Dynamic, per member** (session read; no `revalidate`, nothing cached — ADR-0081 R6) | «Inicio» de Jóvenes (since 2026-11-17; until then this page was the whole list; since ADR-0089 a Saturday card's program is its five fixed steps — Alabanza with that date's published worship songs, read by `readSaturdaySets` — and a part that is the reader's links to `/jovenes/reunion/[token]`): a GLANCE, read through `readMinistryEvents` in member mode from 21 days back (`HOME_LOOKBACK_DAYS`) to 365 ahead and split by `homeSections` (`jovenesHomeModel.ts`). Top to bottom: «Próxima reunión» (the next meeting, open and lit once), «Te toca» (the reader's next three turns in one green-railed card, absent when their only turn is that next meeting), «Lo que sigue» (the next three, folded), a button to the Calendario that counts what Inicio leaves out, and «Reunión anterior» (the last one held, folded, «Hace N días»). Each meeting is the CARD of ADR-0086 (`JovenesMeetingBody` inside, «Tú» in green on what is theirs). The lede counts every meeting to come and names the reader's next date. A failed token read says so, never «no meetings». «Editar programa» shows for a Jóvenes admin and for the encargado or apoyo of a whole-ministry meeting, never on a meeting already held; «Planear» links to `/jovenes/admin` for admins and for leaders who lead at least one group (`ledGroupsIn`, ADR-0085). The header carries «Disponibilidad» for every pastor (→ `/me/disponibilidad?de=jovenes`, 2026-11-17) beside «Planear». |
| `/jovenes/calendario` | `(client)/jovenes/calendario/page.tsx` | S | Same as `/jovenes` (the gate is copied line for line, never shared through a helper: it is an auth boundary) | **Dynamic, per member** (session read; nothing cached — ADR-0081 R6) | «Calendario» de Jóvenes (2026-11-17): every published meeting the reader may see for the next 365 days, the same member-mode read and the same card items as Inicio (`jovenesMeetingItems`), two ways behind a «Lista · Mes» control. «Lista»: folded cards under month labels with their counts (none is opened here; the open one is Inicio's). «Mes»: a month grid (`JovenesMonthBoard`) with a dot per meeting in its audience's colour and a green one on the reader's days; a day with meetings is a toggle that shows that day's cards, the whole month otherwise; arrows page from today's month to the last meeting's, on the client. Over both, from four meetings up, the filter row («Todas», «Me toca», each audience) — it only hides what the read already returned, and it survives a change of view. «Planear» as on Inicio. The header carries «Disponibilidad» for every pastor (→ `/me/disponibilidad?de=jovenes`, 2026-11-17) beside «Planear». |
| `/jovenes/reunion/[token]` | `(client)/jovenes/reunion/[token]/page.tsx` | S | Jóvenes member, **and** the `jovenesEvents` rollout stage | **Dynamic, per member** (session read; nothing cached — ADR-0081 R6) | ONE meeting (ADR-0089), where «Llenar mi parte» lands — from the «Te toca» email, from a part of the reader's on any card, from the program editor. The meeting is picked by its token from what THIS person may read (`readMinistryEvents`: editor mode for a Jóvenes admin or a leader of a group, member mode for everyone else; today − 30 days onward, no upper bound), so another group's meeting or a draft a member cannot see answers 404 like one that never existed. Head (date leaf, title, time, place, audience chips, «Borrador», countdown, «Tú · …»), then «Tu parte» (the reader's own parts as open `PartForm`s; on a draft only for whoever edits the program), «La reunión» (`JovenesMeetingBody`; on a Saturday the five steps with Alabanza's songs; the program editor for whoever edits the program) and «Llenar por alguien más» (every other part, for whoever edits the program). Which forms show is cosmetic: the part PATCH decides again on the stored meeting. |
| `/jovenes/admin` | `(client)/jovenes/admin/page.tsx` | S | Jóvenes admin, or a leader of at least one group (`ledGroupsIn`; super-admin included), **and** the `jovenesEvents` rollout stage | **Dynamic, per member** (session read; nothing cached — ADR-0081 R6) | «Planear Jóvenes»: the MONTH is the page title, with round arrows (`?mes=YYYY-MM`) and a lede of counts; under it the roster as cards since ADR-0086 («Rol del sábado»: the date as a leaf, Encargado, Apoyo and Comparte as faces, Lugar, Notas, each card with its state as a pill; a month map beside the sections from `lg`, a dot per meeting in its audience's colour; every Saturday has a card (an outlined empty one until its meeting exists), and «Nueva reunión» creates a whole-ministry meeting on ANY date — a Friday study gets its own card; a seat holds a pastor or a typed name for someone without an account; 2026-11-10), read through `readMinistryEvents` in EDITOR mode. A Jóvenes admin creates, edits, publishes and deletes meetings and edits their program; a leader sees the cards without their buttons. Below it, «Calendario de grupos» (PR D): the month's meetings of one group or shared by several; a leader creates them for the groups they LEAD (`leaderOf`; a group they are only in is read, published, as a member) and edits a one-group meeting of a group they lead, a shared one only its creator and the admins (the buttons mirror the writer's W3; the writer decides). «Copiar para WhatsApp» copies the month as text (it replaces the image the team sent), the parts that already have someone included. Since ADR-0089 a Saturday card has a second «Comparte» (the Plática sometimes has two), and its program editor opens with the fixed parts first — Oración (one person), Dinámica 1 and 2 (up to two each) — then the free lines, 20 lines in all (`PROGRAM_MAX_LINES`, the writer's cap). On a phone the three sections («Sábados · Clases · Grupos») show ONE at a time behind a control (`PlannerSections`, 2026-11-17: hidden by CSS, never unmounted, so an open sheet or a half-filled form survives a peek at another section) with the month map under the section; it opens on «Sábados» for an admin and on «Clases» for a leader, who only reads the Saturdays. From `lg` all three stack beside the map as before. Since ADR-0090 (2026-11-17) it is the ONE page that asks for the days a pastor marked as «no disponible» (`readJovenesPeople({ awayFor: access, today })`: an admin is told about everyone, a leader about the members of the groups they lead; the date, never the note): the pickers say «Anel · no disponible» on the meeting's day and a card names who marked it (`AwayNote`; a Saturday card only for an admin). It informs, it never refuses. The iPhone's native planner (J2a) is the one other surface that receives the days, and only for a Jóvenes admin (ADR-0090 addendum). |
| `/admin/resumen` | `(client)/admin/resumen/page.tsx` | S | Admin or super-admin (never content-editor), **behind the `yearInReviewTeam` rollout** (Alabanza's admins since 2026-12-15; anyone else 404) | dynamic (session read) | «El equipo en el año» (2026-12-14): Alabanza's year-end summary (`TeamYearView`): services, distinct songs and people who served; the year's most sung songs (every setlist of the year, January included); people per seat, each opening its people; services per month; «La app» folded from «Actividad»'s own read (`readMemberActivity`, worship scope; a failed read says so); and, for the super-admin only (whom `yearInReviewMember` reaches; an admin's page carries no member years), «Ver a cada persona», any member's year exactly as `/me/resumen` will show it. Reached from Actividad's «Resumen del año». The iPhone's twin (2026-12-15) is the Admin row «Resumen del año», read through `GET /api/app/v1/admin/year-summary` (`appYearSummaryDoor.ts`). Spec `docs/superpowers/specs/2026-12-14-year-in-review-design.md`. |
| `/admin` | `(client)/admin/page.tsx` | S | **Manager** | dynamic | Control Room; data fetched client-side from `/api/admin/*`. `?tab=` opens a specific tab, filtered by role. **No shell — the page is the workspace** (R5, [ADR-0035](adr/0035-the-admin-shell-is-gone.md)): one section nav (`AdminRail` — a vertical rail at `lg+` the member can collapse to icons (per browser; the planner's forced collapse wins), the underline strip below, the Servicios item carrying the integrity dot), one keyed body that fades in on a tab change, no panel boxes, and **no page-level horizontal scroll** — the planner grid and the availability matrix are the only horizontal scrollers, each in its own `overflow-x-auto` box. Servicios (one column of compact cards the page scrolls vertically, beside a sticky Participaciones — [ADR-0044](adr/0044-the-servicios-board-scrolls-vertically.md), amended 2026-10-22) and the integrity queue load eagerly; the other four tabs and `MonthGenerator` load on demand as their own `next/dynamic` chunks, which is why `/admin`'s first load fell from 358.6 to 150.8 kB gz (R5 Task 6, see [MOTION.md](MOTION.md)). |
| `/auth/signin` | `(client)/auth/signin/page.tsx` | C | Public | — | Google SSO (web + native) + email/password. |
| `/privacidad` | `(public)/privacidad/page.tsx` | S | **Public** | SSG (force-static) | Aviso de privacidad, the App Store listing's privacy policy URL (docs/MOBILE.md «Native apps — App Store»). Own root layout, fixed text, nothing that reads a session, env or Sanity (`publicPagesStatic.test.ts`). |
| `/soporte` | `(public)/soporte/page.tsx` | S | **Public** | SSG (force-static) | Soporte, the App Store listing's support URL. Same rules as `/privacidad`. |
| `/android` | `(public)/android/page.tsx` | S | **Public** | ISR (force-static, revalidate 300) | Backstage para Android: the APK's download button, steps and hashes (ADR-0105). Not indexed. Reads only GitHub's public `backstage.json`. |
| `/android/latest.json` | `(public)/android/latest.json/route.ts` | S | **Public** | ISR (force-static, revalidate 300) | `{versionCode, versionName, url}` of the latest APK, or 204; read by the Android app once a day (ADR-0105). |
| `/auth/not-a-member` | `(client)/auth/not-a-member/page.tsx` | C | Public | — | For authenticated Google users not in `teamMembers`. |
| `/super-admin` | `(client)/super-admin/page.tsx` | S | **super-admin** (session role; closed while impersonating) | dynamic | «Personas»: every member of every ministry, their ministries and Jóvenes level (`SuperAdminPanel` → `MembersPanel` behind `next/dynamic`). Moved out of `/admin` (Alabanza's admin) on 2026-10-29, ADR-0075; `/admin?tab=members` redirects a super-admin here. |
| `/studio`, `/studio/*` | `(admin)/studio/[[...tool]]/page.tsx` | S | **admin+** | `force-static` | Embedded Sanity Studio (`NextStudio`). |

**Access column.** `proxy.ts` requires an authenticated session for everything except the
auth pages, the cron routes, the A3 identity route, the theme gallery (ADR-0017) and static
assets. "Public" therefore means "no page-level guard": the two `/auth/*` pages are reachable
signed-out by design, and **the theme gallery is the one route the anonymous internet can
open**, deliberately, because it is prerendered and reads nothing. "Worship" means the page
calls `requireWorshipPage()` on top of the session (ministry-scoped, see the enforcement table).

### Dynamic segments
- `posts/[slug]` → `post.slug.current` (no `generateStaticParams()` since 2026-10-27; dynamic, ADR-0020).
- `me/propose/[roleId]` → a role doc `_id` where the current user is in `Lead[]`; else `notFound()`.
- `studio/[[...tool]]` → optional catch-all for Studio's internal router.

### Redirects
`next.config.mjs`'s `redirects()` (R1, spec §12.2, decision H): the tag and author pages folded
into the library, permanent (308) so bookmarks and the old nav keep working.

| Source | Destination |
|--------|-------------|
| `/tag` | `/biblioteca` |
| `/tag/:slug` | `/biblioteca?tag=:slug` |
| `/author` | `/biblioteca` |
| `/author/:slug` | `/biblioteca?author=:slug` |

### Access-control enforcement (page level)
| Route | Guard |
|-------|-------|
| `/`, `/schedule`, `/posts/[slug]`, `/biblioteca` | `requireWorshipPage()` → ministry-scoped, redirects a kids-only member to `/kids`, a Jóvenes-only one to `/jovenes` once its rollout reaches them, anyone else to `/me` |
| `/me` | `requireActiveSession()` → redirect `/auth/signin?callbackUrl=/me` |
| `/me/disponibilidad`, `/me/ajustes` | `requireActiveSession()` → redirect with that route's own `callbackUrl`. Ministry-neutral by design: neither gates on a ministry. (`/me/disponibilidad` reads the member's ministries only to draw a pastor's Jóvenes meetings and the rehearsal line; `/me/ajustes` reads one only to decide its «Calendario» block — `loadCalendarFeedState`; the page renders for every active member.) |
| `/me/resumen` | `requireWorshipPage()`; anyone the `yearInReviewMember` rollout does not reach → `notFound()` |
| `/me/propose/[roleId]` | `requireWorshipPage()` + GROQ requires user in `Lead[]`, else `notFound()` |
| `/jovenes`, `/jovenes/calendario` | `requireActiveSession()` → sign-in; `rolloutAllows("jovenesEvents", access)` false → `notFound()` (the rollout holds on the server, not only in the nav, and it is asked FIRST: a non-member gets the same 404 as a member, no redirect hint); `requireMinistryMember("jovenes")` → `redirect("/")` |
| `/jovenes/reunion/[token]` | `requireActiveSession()` → sign-in with this meeting as `callbackUrl` (only for a token shaped like one the writer mints; otherwise `/jovenes`); `rolloutAllows("jovenesEvents", access)` false → `notFound()`; `requireMinistryMember("jovenes")` → `redirect("/")`; a malformed token, or a meeting this reader may not read → `notFound()` |
| `/jovenes/admin` | `requireActiveSession()` → sign-in; `rolloutAllows("jovenesEvents", access)` false → `notFound()`; not an active Jóvenes member → `redirect("/")`; a member who is neither an admin nor leads at least one group (`ledGroupsIn`, ADR-0085) → `redirect("/jovenes")` |
| `/admin` | `requireActiveManager()` → `redirect("/")` |
| `/admin/resumen` | `requireActiveManager()` → `redirect("/")`; a content-editor or anyone the `yearInReviewTeam` rollout does not reach → `notFound()` |
| `/super-admin` | `requireActiveSession()` → sign-in; `role !== "super-admin"` → `redirect("/")` |
| `/studio/*` | `proxy.ts` role check (admin/super-admin) + Sanity Studio's own auth |

---

## Data fetching per page (high level)

- **`/`** — a combined weekend query pulling `featuredSongs`/`saturdarSongs`/`sunday_role`/
  `saturday_role`/`special_role`; applies `publishedSetlist()`.
- **`/schedule`** — combined query over role + setlist docs across a date window derived from
  `?m=` via `scheduleMonths.ts`.
- **`/biblioteca`** — one combined query: the catalogue (former home `POSTS_QUERY`, plus author
  refs), tags with counts (former `/tag` query) and authors with counts (former `/author`
  query). Filtering is client-side, so one cached fetch serves every `?q=`/`?tag=`/`?author=`.
- **`/me`** — `requireActiveSession()` and the cached `getMemberAccess`, then ONE `Promise.all`:
  the member read (`serverClient`: `_id`, `member_name`, `alias`, `memberType`,
  `unavailableDates`, `photoUrl`), for a worship member the assignments + shared proposals
  (`operationalClient`), for a kids member `KIDS_ME_QUERY` (`operationalClient`,
  `published == true`); uses `describeContributors`. Sent together because each read crosses
  the Atlantic (ADR-0074).
- **`/me/disponibilidad`** — `requireActiveSession()` and the cached `getMemberAccess`, then
  `Promise.all` of `MEMBER_AVAILABILITY_QUERY` (`serverClient` — `_rev` is the save
  precondition), `SERVICE_DATES_QUERY` over `horizon()` (`operationalClient`) and, for a Jóvenes
  member the rollout reaches, `readMinistryEvents` in member mode over the same window (dates
  only reach the client, as `"jovenes"` dots). The two queries live in
  `(client)/me/queries.ts`, a neutral module the three `/me` pages share.
- **`/me/ajustes`** — `requireActiveSession()`, then one `MEMBER_PROFILE_QUERY` read
  (`serverClient`) — the fields `ProfilePanel` edits — and `loadCalendarFeedState` (the member's
  `calendarFeed.<id>` generation, tokened, to sign the «Calendario» links; nothing secret reaches
  the client but the member's own URLs).
- **`/posts/[slug]`** — full `post` projection + last-3 past plays (bounded `week < today`),
  both keyed by the slug and started before `requireWorshipPage` settles (the gate is still
  awaited first, so its redirect wins); then the member's instruments only when the song has
  rehearsal mixes. ADR-0074.
- **`/admin`** — only `requireActiveManager()`; panels fetch client-side.
- **`/super-admin`** — only the session-role gate; «Personas» fetches `/api/admin/members` client-side.

Two clients: `client` (CDN read, `useCdn:false`) for cacheable page data; `serverClient` (read
token) for private/fresh data.

---

## Notable components per page

`Navbar` carries `CueStrip` (the next-service cue, fetched client-side from `/api/cue` — see
[API_REFERENCE.md](API_REFERENCE.md)) on every route except `/` and `/me`, which pass `cue={false}`
because their own headers already show the countdown. In the desktop bar it is a link to that day
(`calendarDayPath`, or `kidsSundayPath` for Oasis Kids).

- **`/`** — `Navbar`, `DayCard` (the next service as a framed card, ADR-0088: `layout="wide"` + `hero` + `lit`; its countdown chip carries the start time and «Mensaje para el equipo» folds to three lines since design pass D, 2026-10-22), `DayCardDisclosure` (every other service, a folded card: date leaf, title, who leads as faces and the set as album covers). When the member has no service left this week, their next published date and seat (`homeNextSeat.ts`, in the same read), linked to that day in the Calendario.
- **`/schedule`** — `Navbar`, `CalendarView` (composition only: `ScheduleHeader`, `DayStrip`, the
  Agenda|Mes `SegmentedControl`, `AgendaView` or the month grid, the day sheet `CueDialog`). `?m=YYYY-MM` browses from a month; `?d=YYYY-MM-DD` opens on that day's sheet, bringing its month when it is outside the rolling window.
- **`/biblioteca`** — `Navbar`, `LibraryIndex`.
- **`/me`** — `Navbar`, `MeHeader` (the identity header: name, Tipo chips, and the one
  countdown line), `DayCard` (the next service as a framed card, `hero`, no `isNext` — the header
  already carries the countdown), `DayCardDisclosure` (every other service, a folded card), each lead
  service's proposal CTA (a house `Button`), and «Tu cuenta» (`account/AccountList`, 2026-10-22):
  Disponibilidad with its count, the one-shot `.ics` download (`account/DownloadCalendarRow`,
  from `GET /api/me/calendar.ics`), Calendario (`/me/ajustes#calendario`), both for whoever has a ministry in
  `feedMinistries`, and Ajustes. `MeHeader` carries no
  «Editar perfil» since F3 — the list and the avatar menu are the ways into settings.
- **`/me/disponibilidad`** — `Navbar`, `availability/MyAvailabilityPanel` (the month
  `AvailabilityGrid` always open; no weekend pills, no Desde/Hasta fields).
- **`/me/ajustes`** — `Navbar`, `SettingsCard` (one card holding `ThemeControl`,
  `TextSizeControl`, `ProfilePanel` `bare` and `CalendarFeedPanel` — no longer separate cards;
  since design pass D the calendar block is one «Todos / Solo los míos» switch over one row of
  links, «¿Cómo funciona?» folded, and a link to `/me#tu-cuenta` for the one-shot `.ics`).
  Both anchors other pages link to (`#calendario` here, `#tu-cuenta` on `/me`) carry the
  navbar-clearing `UNDER_NAVBAR_SCROLL_MT` (`app/utils/navbarHeight.ts`, beside `NAVBAR_H_CLASS`;
  `LibraryIndex` composes its sticky offset from it too).
- **`/me/propose/[roleId]`** — `Navbar`, `ProposalEditor` (co-located client component). Since the member design pass (2026-10-22, item 12) every control in it is the house `Button`, keys are shown through `formatKey` («B♭») and stored as typed, and «Agregar canción» opens a `CueDialog` sheet that lists the catalogue and stays open after an add (the row's + becomes a ✓ in place and the footer counts the set). Opened with changes requested, it starts with «Te pidieron cambios» (`reviewComment`: the admins' newest message in the proposal's own thread since `reviewed_at`, so neither a message about the service nor a reopen that said nothing), which takes the focus.
- **`/posts/[slug]`** — `Navbar`, `TransposeProvider` (the page's one transposition seat),
  `SongHeroPills` (`KeyDial` + the 12-key drawer, `TempoPill`), `SectionNav` (whose
  `practice` prop renders `PracticeCluster` once the hero scrolls away, and whose `words` prop makes «Letra» say and
  open the parts of the song), `LyricsAutoscroll` (inside «Aa»),
  `ChordChart`, `SongAudioSection`, `EditSongButton`, `PortableText`.
- **`/admin`** — `Navbar`, an `h1`, `AdminPanel` composing the `app/components/admin/*` panels inside `brand-admin-frame` (kept only as the planner's `:has(.planner-wide)` hook — the bordered `.brand-admin-shell` is gone, ADR-0035).
- **Always mounted (client layout)** — `ImpersonationBanner`, `ActivityPing`, `AudioPlayer`,
  `SongSheet`, `TextScaleBootstrap`, `BottomNav`.

See [UTILITIES_AND_COMPONENTS.md](UTILITIES_AND_COMPONENTS.md) for the full component inventory.

---

## Special files

- `(client)/loading.tsx` — home run-sheet skeleton: the wide hero card plus two collapsed lines (group-level suspense).
- `(client)/error.tsx` (C) — branded Spanish error boundary with retry.
- `(client)/me/loading.tsx`, `(client)/me/disponibilidad/loading.tsx`,
  `(client)/me/ajustes/loading.tsx`, `(client)/schedule/loading.tsx`,
  `(client)/posts/[slug]/loading.tsx`, `(client)/biblioteca/loading.tsx` — per-route skeletons.
- `(client)/posts/not-found.tsx` — "Canción no encontrada."
- `(client)/not-found.tsx` — "Página no encontrada": the fallback for every other `notFound()` in the `(client)` group
  (`/me/propose/[roleId]`); `(gallery)` has none.
- No `error.tsx`/`not-found.tsx` in the `(admin)` group.

---

## ISR / dynamic settings (exact)

| File | Setting |
|------|---------|
| `/`, `/biblioteca`, `/me`, `/me/ajustes` | `export const revalidate = 60` |
| `/schedule`, `/me/disponibilidad`, `/jovenes`, `/jovenes/calendario`, `/jovenes/reunion/[token]`, `/jovenes/admin` | none — they read the session and Jóvenes meetings, one person's view (ADR-0081 R6) |
| `/posts/[slug]` | `revalidate = 3600` (bounds the fetch cache; the page is dynamic, ADR-0020) |
| `/me/propose/[roleId]` | `revalidate = 0` (always dynamic) |
| `/studio/[[...tool]]` | `export const dynamic = 'force-static'` |
| `/admin`, `/super-admin`, `/auth/*` | none (implicitly dynamic / client) |

**Reminder:** mutations that change data behind these ISR pages must call the matching
`revalidate*` helper — see [ARCHITECTURE.md §5](ARCHITECTURE.md#5-rendering--caching-model).
