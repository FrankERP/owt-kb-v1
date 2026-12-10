# Native «Oasis Kids» (K1 + K2)

Status: APPROVED (rounds 2 + 3 on `35040705`; amendments A1–A17 below are NOT covered). Author: the native-app thread, 2026-12-10. Review log: `2026-12-10-native-kids-design-review-log.md`.

**Context**
- Plan: native app plan (ADR-0091), phase 4 «… Jóvenes, Kids». Jóvenes is complete on the phone: J1 PR #310, J2a
  PR #311 and J2b PR #312, all in production 2026-12-10, main `dcdf83d2`.
- The order Frank approved on 2026-12-10 is Perfil/Admin parity, then Jóvenes, then Kids, then Android.
- Kids itself was paused by Frank on 2026-10-29 so Jóvenes could go first. On 2026-12-08 he said to keep it, because
  it has to resume sooner or later.
- The web Kids planner has never saved a month: production had 0 `kidsSchedule` documents on 2026-10-20.

## Requirement

Frank, 2026-12-05: «En general me gustaría que cada parte que vayamos construyendo tenga las funcionalidades de la web y
un diseño igual o mejor.» The web has two Kids pages:

- **`/kids`** (`app/(client)/kids/page.tsx`), for every Kids member. It lists the next 8 PUBLISHED Sundays from today.
  Each Sunday shows four seats with the pair's name or «Sin asignar». The member's own seats are highlighted with the
  chip «Te toca — <seat>». Kids managers also get a «Planear Kids» button.
- **`/kids/admin`** (`app/(client)/kids/admin/page.tsx`), for Kids managers only (`requireMinistryManager("kids")`).
  It has three sections:

| Web | What it does | On the phone |
|---|---|---|
| **Domingos** (`KidsPlanner.tsx`) | A month stepper. «Generar mes» gives the fairest proposal. «Otra opción» gives a different one, labelled «Opción N»; both REPLACE what is on screen, including hand edits. Each Sunday is a card (`KidsSundayCards.tsx`) with «N de 4 lugares asignados», «Publicado/Borrador», and «Publicar/Despublicar» (publishing also saves that Sunday's seats; it is disabled on an empty draft). Tapping a seat opens `SeatPicker`, which lists every pair in that seat's pool, selectable ones first and longest-waiting first, with «hace N semanas»/«nunca», «le toca», the reason a pair is blocked, «También en alabanza: …» and «N domingos este mes», plus «Quitar … — dejar sin asignar». A seat nobody can fill says «Sin parejas disponibles para …», and a seat the generator could not fill says «El generador no pudo llenar este lugar.» «Guardar borradores» saves the month. «Cambios sin guardar» appears while there are unsaved edits. On desktop, a drag board shows each room's bench («Disponibles» with «le toca», and «Colocadas»). | Same month stepper, buttons, cards, picker, words and rules. The bench is shown as a «Por colocar» line per room (the desktop board's information, which the web's phone layout drops). «Guardar» saves only the Sundays that changed (D4a) and says beforehand which of them are already published. |
| **Parejas** (`PairRoster.tsx`) | Create a pair: Nombre, Sala, Integrante 1 and 2 (two different Kids members). The list is grouped by room with «N activa(s)»; each row shows its two names, a room `Select`, and «Retirar» (with a confirmation that says history is kept) or «Reactivar». | Same create sheet and list. Each row opens an edit sheet with Nombre, Sala, the two Integrantes, and Retirar/Reactivar with the same confirmation. The writer accepts name and members (`patchKidsPair`), and the MCP edits them too; the web just never offered them. |
| **Disponibilidad** (`KidsAvailabilityPanel.tsx`) | Pick a volunteer, step through months, tap days to toggle «no disponible», then «Guardar» under the `_rev` the panel read. A 409 adopts the fresh days and holds an error toast. The panel says «N fecha(s) próxima(s) marcada(s)». | Same volunteer picker, month grid, tap-to-toggle and «Guardar», with the same count line. The door sends CHANGES by day on a fresh read (D4d), so a volunteer's own edit of other days is kept instead of being refused. |

**Better on the phone, on purpose:**
- the «Por colocar» line;
- saving only what changed, with a stale check (D4a);
- the published-Sunday warning before «Guardar»;
- name and member edits;
- changes by day for absences.

Everything else is the web's behaviour and words.

## Risk tier

**Critical.** Two reasons:
1. The phone becomes a client of all four Kids production writers in `kidsCommit.ts`:
   - `saveKidsSunday`, which writes a Sunday WHOLE: an omitted seat is cleared, and a published Sunday changes for every volunteer at once with no notice;
   - `createKidsPair`;
   - `patchKidsPair`;
   - `setKidsAvailability`, which replaces two arrays wholesale under `ifRevisionId` on a field the member's own `/me` and M-D1 also write.
2. It adds a new member-token root, and the door adds a stale check in front of a writer that has none.

No writer changes. Every check this spec adds lives in the app door.

## Non-scope

- Kids assignment emails or pushes. The Kids writers notify nobody (`kidsCommit.ts` header), and neither do these doors.
- A drag board on the phone; the picker is the phone's way to move a pair, as on the web's phone layout.
- Deleting a pair. No writer deletes one; «Retirar» is the web's way.
- Notes on absences. The web panel neither shows nor edits them; the door keeps the stored notes of kept dates.
- Android.

## Evidence (verified 2026-12-10 on `dcdf83d2`)

- **Writers.** `app/utils/kidsCommit.ts`:
  - `saveKidsSunday(raw)`:
    - validates `date` as `YYYY-MM-DD` (not that it is a Sunday) and `seats` as an object of known seats;
    - refuses a pair holding two seats, an unknown pair, a retired pair, or a room seat filled from another room, each checked against a `published`-perspective read of the pairs;
    - `createIfNotExists` `kidsSchedule-<date>` with `published: false`, then `set` the seats plus `published` when given, and `unset` the omitted seats;
    - no revision check; it returns `{ _id, date, seats, published? }`.
  - `createKidsPair(raw)`: name, room, and `memberIds` (two different ids resolving to Kids members via `normalizeMinistries`); answers 201.
  - `patchKidsPair(id, raw)`: 404 `notAPair` unless `_type == "kidsPair"`; each of name, room, memberIds and active is set only when present; «Nothing to update» otherwise.
  - `setKidsAvailability(id, raw)`: 404 unless a Kids member; `_rev` mandatory; dates filtered to ISO; a note kept only for a kept date; `ifRevisionId`; 409 `stale_revision` with fresh arrays.
  - Refusal strings are `KIDS_ERROR`.
- **Reads.** `kidsScheduleReads.ts` `readKidsMonthSchedules(month)` reads every saved row of the month, drafts included, with the `published` perspective. `kidsMonthPlan.ts` `proposeKidsMonth(month, seed, exclude)`:
  - is read-only;
  - uses active pairs with exactly two members, Kids members' `unavailableDates`, and the 16 published Sundays before the month;
  - reads worship overlap from published roles only;
  - uses seed 0 for the fairest month, and otherwise searches 12 seeds past `exclude`;
  - when exhausted, returns `{proposal: [], exhausted: true, seed}`.
- **The planner's view.** `kidsPlannerView.ts` `buildPlannerView`:
  - is pure; per (Sunday, seat), every pair in the pool is listed with `weeksSince`/label, `block` (retired, wrong-room, unavailable with names, seated elsewhere) and `worshipOverlap`;
  - sorts selectable pairs first, then longest-waiting (`nunca` first), with an id tie-break;
  - sets `unfillableReason`;
  - builds a per-room bench with `nextUp`, `monthSeats` and `unavailableSundays`, plus `monthLoad`.
  - The labels are in `kidsPlannerLabels.ts` (`blockLabel`, `overlapLabel`, `loadLabel`, `monthSeatsLabel`, `absenceLabel`, `canPlace`, `HISTORY_MONTHS = 3`).
- **The planner page.**
  - It reads all pairs, the month's rows (drafts included), 3 months of PUBLISHED history before the month, and every Kids member with `_rev`, name, alias and arrays.
  - `KidsPlanner` filters `history` to published rows before the month and feeds generator warnings into `worshipAssignments`.
  - `saveDrafts` PUTs every Sunday that has seats or was stored; `setPublished` PUTs that Sunday's on-screen seats with `published`.
- **The member page.** It uses `operationalClient` (published perspective), `published == true && date >= $today`, the first 8 rows, and dereferenced pairs with `memberIds`; «Te toca» marks seats whose pair contains the viewer.
- **Guards.** `levels.ts` has `{ ministry: "kids", as: "member" }` and `{ ministry: "kids", as: "manager" }`. `isMinistryManager` is true for super-admin, and for `kids` (not leveled) it is `managesMinistries`.
- **Tokens.** `memberToken(key, root, id)` and `memberTokens` live in `app/mcp/monthProposals/memberTokens.ts`. J2 uses root `app-jovenes`; N-PE1 uses `app-people`.
- **Tabs.** On the phone, `MainDestinations.of` (`native/ios/Backstage/API/Jovenes.swift`) shows no Kids tab today, and a Kids-only person keeps Inicio (whose services list answers `403` → `.notInWorship`).

## Decisions

### D0 — Who gets the Kids tab: members AND managers

The web shows the Kids section to `inKids || managesKids` (`app/components/navSections.ts:54`) and lands a manager who is not a Kids member on `/kids/admin` (`sectionHome`, :86-91): management never implies membership (`ministryAccess.ts:24-25`). The phone cannot see management today (`GET /api/app/v1/me` returns `role` and `ministries` only). So:
- `GET /api/app/v1/me` gains `managesMinistries: [MinistryId]` from the live access (additive; the contract golden for `me` and `docs/API_REFERENCE.md` follow). `Me` decodes it with a default of `[]`, so an older server answer still decodes.
- `MainDestinations` shows `.kids` for `superAdmin || ministries ∋ kids || managesMinistries ∋ kids`.
- The Kids tab's root is K1 for a Kids member (or super-admin), and the planner (K2) itself for a manager who is not a member, as the web's `sectionHome`.
- Tab tests cover member, manager-not-member, both, neither, super-admin.

### D1 — The member read: `GET /api/app/v1/kids` (K1)

Guard: `requireAppSession(request, { needs: { ministry: "kids", as: "member" } })`. A super-admin passes through `isMinistryMember`'s super-admin arm, as on `/kids`.

The member page's query moves to a new `app/utils/kidsMemberSundays.ts` (exported; the page and the door both import it, so the two reads cannot drift; a non-exempt file, so `draftGatingCoverage.test.ts` still checks its `published == true`): `operationalClient`, `published == true && date >= $today`, `[0...8]`, with CDMX today. It answers:

```
{ today, canPlan,
  sundays: [{ date, mine: [seatLabel],
              seats: [{ seat, label, pair: string|null, mine: bool }] }] }
```

- `canPlan` is `isMinistryManager(access, "kids")` on the session's live access. (A manager who is not a Kids member never calls this door: D0.)
- `pair` is the pair's name, or null for «Sin asignar».
- `mine` is computed on the server against `session.sanityId`.
- No member id, pair id or member list crosses the wire. A row with a malformed date is dropped (`serviceDayKey`), as on the web.

### D2 — The planner read: `GET /api/app/v1/kids/planner?month=YYYY-MM` (K2)

Guard: `{ ministry: "kids", as: "manager" }`. `month` must match `KIDS_MONTH_RE`, else 400. The month's rows come from `readKidsMonthSchedules(month)`: `kidsScheduleReads.ts` is ADR-0022's one draft-reading module, so the door adds NO new draft reader. The history (published only, the page's `published == true` clause), the pairs and the people (the `published` perspective, as `/api/kids/members`) are one more round trip. It answers:

```
{ month, today, sundays: [date],                     // sundaysOfMonth(month)
  saved: [{ date, published, seats: {seat: pairId} }], // the month's rows, drafts included
  history: [{ date, seats }],                         // published, the 3 months before, ascending
  pairs: [{ id, name, room, active, order, members: [token|null] }],
  people: [{ token, name, away: [date] }] }          // every Kids member; name = alias || member_name
```

- **Pair ids cross; member ids never do.** Kids pair ids are ordinary, non-dotted Sanity ids that the web and the MCP already hand to their clients; the phone sends them back in seats and in the pair PATCH path.
- **Member tokens.** Members cross as `memberToken(key, "app-kids", id)`, and the doors reverse them over the fresh Kids roster.
- **What a person carries.** `away` is the whole `unavailableDates` array, as the web panel receives it. Notes are never sent (D4d).
- **Pair members.** `members` has one slot per stored member reference, in stored order: the member's token when the person is still a Kids member, else `null` (shown as «—», the web's `memberName` fallback). A pair with two stored references stays in the pool exactly as on the web (`KidsPlanner.tsx` filters only `memberIds.length === 2`, and the generator seats it); a `null` slot has no away days and the name «—».
- **`order`.** The web's tie-break is `a.pairId.localeCompare(b.pairId)` (ICU collation, not code-point order). The server sends each pair's rank in `[...ids].sort((a, b) => a.localeCompare(b))`, and the Swift twin breaks ties by `order`, so the phone never re-implements a collation. The cases file includes mixed-case ids.
- **Month and history bounds.** The month is free, as on the web's month stepper. History uses `HISTORY_MONTHS` (3) prior months, with the page's noon-UTC month arithmetic.

### D3 — The proposal: `POST /api/app/v1/kids/generate`

Guard: Kids manager. The body is `{ month, seed, exclude }`, validated like the web route: `KIDS_MONTH_RE`, `readKidsSeed`, and string fingerprints, with `exclude` at most 50 entries of at most 4000 characters each (the MCP's bounds; the phone sends its LAST 50 fingerprints, so the 51st «Otra opción» still works). Calls `proposeKidsMonth` as is. D3 lives in `appKidsRead.ts`, beside D1 and D2: it imports no `*Commit`. It answers:

```
{ proposal: [{ date, seats }], warnings: [{ date, seat, pairId, member: token }],
  unfillable: [{ date, seat }], seed, fingerprint, exhausted }
```

Warnings carry tokens. The phone reads the overlap names through `people` and fills `worshipAssignments` as `KidsPlanner` does. It is read-only and writes nothing.

### D4 — The write doors (Kids manager; the door builds every body)

Every write door re-reads access FRESH before parsing the body (M-D1's door does the same, `myAvailabilityDoor.ts:265-271`; the Kids writers re-read nothing): an inactive person gets 401 `account_disabled` as in M-D1, and one who stopped managing Kids gets 403. Every write route is `export const METHOD = withVerificationRunContext(<local fn>)`, and `appKidsDoor` joins `deliveryCapableImports.ts` (the scan follows no import, so the door module needs its own entry, as `appJovenesPlannerDoor` has). The route files are listed in D7.

**D4a. One Sunday: `PUT /api/app/v1/kids/sundays/[date]`**, body `{ seats: {seat: pairId|null}, published?: bool, seen: { seats, published } | null }`.

The `[date]` must be a real Sunday (the MCP's `isSunday`), else 400 `not_sunday`. The writer itself would accept any day, so a hand-crafted request is refused.

**The stale check, which the web lacks.** Immediately before the writer, the door reads that one Sunday through a new `readKidsSunday(date)` in `kidsScheduleReads.ts`. It uses the same filter (`date == $date`), projection and perspective as `readKidsMonthSchedules`, drafts included, so it stays inside ADR-0022's draft-reading module. Every writer uses the deterministic id `kidsSchedule-<date>`, so two rows for one date exist only if someone made one by hand in Studio; if `readKidsSunday` finds more than one row, the door answers 409 `duplicate` («Este domingo tiene dos registros; hay que arreglarlo en Studio.») and writes nothing. The door compares the stored seats and `published` with `seen`:
- `seen: null` means «I saw no saved Sunday».
- A difference answers 409 `changed` with the fresh `{ seats, published } | null`, and nothing is written.

The phone takes the fresh state as that Sunday's saved state, keeps the person's on-screen seats as unsaved changes, and says «Este domingo cambió mientras lo editabas. Revisa y guarda otra vez.»

The residual window between this read and the writer's commit is milliseconds and is named under «NOT protected». The writer is not given a revision precondition: that would change a production writer that the web and the MCP share, for a race two managers would have to hit within the same instant.

Then the door calls `saveKidsSunday({ date, seats, published? })` and translates the outcome:
- 200 → `{ ok, saved: { seats, published } }`, where `published` is the stored value when the body did not send it, read with the stale check.
- 400 `KIDS_ERROR.*` → `{ error, words }`, with the Spanish words in the door's copy table. The table is keyed by `KIDS_ERROR` so `tsc` sees a new error.
- A throw → 500 `unknown`. It may have landed; the phone re-reads the month and never repeats blind.

«Guardar» on the phone loops over the Sundays whose on-screen state differs from their saved state, one PUT each, as the web loops, and like the web it CONTINUES after a failed Sunday. At the end: every saved Sunday adopts its answer; a `changed` Sunday adopts the fresh saved state; any `unknown` triggers one re-read of the SAVED state only (the on-screen seats of every still-dirty Sunday are kept); a summary says «No se guardaron N domingo(s): …» (the web's words) and the screen stays dirty. A test pins that a re-read never discards on-screen seats. «Publicar/Despublicar» is one PUT carrying that Sunday's on-screen seats plus `published`, as the web does.

**D4b. Create a pair: `POST /api/app/v1/kids/pairs`**, body `{ name, room, members: [token, token] }`.
- Tokens are reversed over the fresh Kids roster. An unknown token, or two equal tokens, answers 400 `bad_member` before the writer is called.
- Then `createKidsPair({ name, room, memberIds })`.
- 201 → `{ id }` only (the writer's document, with its member references, never crosses). Refusals are translated as in D4a.
- There is no idempotency key, so a lost answer may have created the pair. The phone re-reads the planner and shows the list, never repeating blind; a duplicate pair is visible and can be retired.

**D4c. Edit a pair: `PATCH /api/app/v1/kids/pairs/[pairId]`**, body with any of `{ name, room, members: [token, token], active }`.
- Members are reversed as in D4b.
- Then `patchKidsPair(pairId, …)` with only the fields present. Its 404 `notAPair` guards the path id.
- The sheet sends only changed fields, as N-PE1's diff builder does.
- Each field is a plain `set`, last write wins, the same as on the web.
- 200 → `{ ok: true }` only (no document, so no member id crosses).

**D4d. A volunteer's absences: `POST /api/app/v1/kids/people/[token]/availability`**, body `{ changes: [{ date, away: bool }] }`. At most 800 changes; each `date` is a real `YYYY-MM-DD`.
1. The token is reversed over the fresh Kids roster; an unknown token answers 404.
2. The door reads `KIDS_MEMBER_AVAILABILITY_QUERY`, applies each change as an END STATE to the read's set, and keeps the stored note of every kept date.
3. An unchanged set writes nothing and answers 200 with the days.
4. Otherwise it calls `setKidsAvailability(id, { _rev: read._rev, unavailableDates, unavailabilityNotes })`.
5. On 409 `stale_revision` the door re-reads and re-applies ONCE; a second 409 answers 409 `busy` («Alguien más está guardando estos días. Intenta de nuevo.»).

This is M-D1's D4 shape: no revision crosses the wire; a repeat finds nothing to change; a concurrent write of other days, for example the volunteer's own M-D1 edit, is kept. The answer is `{ away: [date] }`. A throw answers 500 `unknown`, and the phone may repeat the same body because the changes are idempotent end states. Like the web panel, this does not trigger the worship availability sweep, because the Kids writer never did; that is named under «NOT protected».

### D5 — Answers on the phone

| Answer | Phone |
|---|---|
| any door 401 | the session's usual sign-out path |
| any door 403 | K1: the tab leaves (`MainDestinations` on the next `me`); K2: the planner closes with «Ya no tienes acceso a planear Kids.» and refreshes `me` |
| D2/D3 failure | the board keeps its last state; banner «No se pudo cargar el mes.» with «Reintentar» |
| D3 `exhausted` | the web's toast words; the seed moves on |
| D4a 409 `changed` | D4a's sentence; that Sunday adopts the fresh saved state and keeps the on-screen seats as changes |
| D4a 400 | the door's words under the card; nothing changes on screen |
| D4a/D4b/D4c `unknown` | «No se pudo confirmar si se guardó.», then a planner re-read |
| D4d 409 `busy` | the words; the picked person's days are re-read |
| D4d `unknown` | the same save may be repeated (idempotent) |

### D6 — Screens

- **Tabs.** `MainDestinations.of` gains `.kids` for a Kids member or a super-admin.
  - Inicio stays only for a person in Alabanza, or for one in neither Jóvenes nor Kids. This replaces J1's «Kids-only keeps Inicio» stopgap: a Kids-only person now gets a tab with content.
  - `availabilityTab` becomes: Inicio, else Jóvenes, else Kids. The Kids tab carries the same «Mi disponibilidad» row Jóvenes has, because the Kids rotation reads those same days.
  - A super-admin sees five tabs (Inicio, Jóvenes, Kids, Biblioteca, Admin), which still fits a tab bar. (Since N-C1
    the Calendario tab makes six: Jóvenes and Kids move under «Más».)
- **Kids tab (K1).**
  - Title «Oasis Kids». A «Planear Kids» row appears when `canPlan`.
  - Sunday cards use the brand's day card look: the date as «Domingo 14 de diciembre», and a «Te toca — RG Medianos» capsule in the accent colour for the viewer's seats.
  - Four seat rows show the pair's name or an italic «Sin asignar», with the viewer's seat in the accent colour.
  - Empty state: «Aún no hay domingos publicados». Pull to refresh.
- **Planear Kids (K2).** A screen with three sections in a `BrandSegments` control: «Domingos», «Parejas» and «Disponibilidad».
  - **Domingos:**
    - month stepper ‹ «Diciembre 2026» ›;
    - «Generar mes»; «Otra opción» with «Opción N»; the web's explanatory sentence in small type;
    - «Cambios sin guardar» while dirty, and a sticky «Guardar (N)» button;
    - for each room, «Por colocar: …» (the bench's `disponibles` names, «le toca» on `nextUp`, «No disponible este mes» on away-all-month);
    - Sunday cards as `KidsSundayCards`. Tapping a seat opens the seat picker sheet (`SeatPicker`'s rows, order and words).
    - Before saving, if any changed Sunday is published: «N domingos ya están publicados: los voluntarios verán el cambio al momento, sin aviso.» with «Guardar» / «Cancelar».
    - Leaving, or changing the month, with unsaved changes asks «¿Salir sin guardar?» (the web discards silently on a month change; the phone asks).
  - **Parejas:**
    - a «Nueva pareja» button opens a sheet with Nombre, Sala (a menu), and Integrante 1 and 2 (menus excluding each other);
    - rooms as sections with «N activa(s)»;
    - rows show the name, the two names and «Retirada»;
    - tapping a row opens the edit sheet with Retirar/Reactivar in two steps and the web's sentence; changing Integrantes says «Si la pareja ya está en domingos publicados, los voluntarios verán el cambio al momento, sin aviso.»
  - **Disponibilidad:**
    - a volunteer menu;
    - a single month grid (Mon–Sun) with ‹ › buttons and no scrolling grid, so a slide never marks a day (A15 of M-D1);
    - a tap toggles «no disponible»; «Guardar» sends the changes; «N fecha(s) próxima(s) marcada(s) como no disponible.»;
    - switching volunteers with unsaved days asks first.
- **The planner's view on the phone is a Swift twin of `buildPlannerView` + `kidsPlannerLabels`.** Every seat pick re-derives blocks, waits, `le toca`, `monthLoad` and the bench at once, offline, as the web's `useMemo` does.
  - Alternative rejected: a server round trip per pick, which would add a network wait to each of the ~16 seats of a month for a pure function.
  - The twin is pinned by generated cases (D7), the way J1 pinned the calendar and J2b pinned `bookRows`.
  - The server never trusts it: every rule that matters is re-checked by `saveKidsSunday`.

### D7 — Contract and guards

- **Server modules.** `app/utils/kidsMemberSundays.ts` (the member query, D1), `app/utils/appKidsRead.ts` (D1, D2, D3), `app/utils/appKidsDoor.ts` (D4 and the copy table), and the token root `KIDS_TOKEN_ROOT = "app-kids"`.
- **Route files**, each `force-dynamic`:
  - `app/api/app/v1/kids/route.ts`;
  - `…/kids/planner/route.ts`;
  - `…/kids/generate/route.ts`;
  - `…/kids/sundays/[date]/route.ts`;
  - `…/kids/pairs/route.ts`;
  - `…/kids/pairs/[pairId]/route.ts`;
  - `…/kids/people/[token]/availability/route.ts`.
- **Pins.**
  - `appAuthStatic.test.ts` (the literal `needs` level);
  - `routeMatcher.test.ts`'s reviewed `PUBLIC_ROUTES` (`/api/app/v1` is excluded from the proxy);
  - `srVerificationRunContext.test.ts` via `deliveryCapableImports.ts` gaining `appKidsDoor` (D4);
  - the `me` contract golden and its test (`managesMinistries`, D0);
  - `serviceCommitCallers.test.ts`'s `kidsCommit` list gains `appKidsDoor.ts` (the routes call the door module, as J2's do), and `protectedReadAudit.test.ts` is checked for the same;
  - `draftGatingCoverage.test.ts` stays green with no new exemption: the member read's own query keeps `published == true`, and every draft read is a `kidsScheduleReads.ts` function (`readKidsMonthSchedules`, the new `readKidsSunday`). The module's exemption text is extended to name the app doors.
- **Tests.**
  - `app/appAuth/__tests__/kidsDoors.test.ts` covers each door's refusals, translations, the stale check (equal / changed / null), token reversal, the D4d re-apply, and that a refused request never calls the writer.
  - The golden `native/contract/kids-bodies.json` holds the answer bodies (`UPDATE_KIDS_CONTRACT=1`).
  - The golden `native/contract/kids-planner-cases.json` is generated from `buildPlannerView` + the labels over fixed inputs: blocks of each kind, «nunca» first, ties, bench `nextUp`/away-all-month, `monthLoad`, the fallback of a stored pair outside its pool, and `canPlace` with the from-seat exception.
- **iOS.**
  - Files: `API/Kids.swift` (wire types, the doors, the view twin, the copy), `Views/KidsController.swift`, `Views/KidsViews.swift` (K1), `Views/KidsPlannerViews.swift` (K2); edited: `API/APIClient.swift` (`Me.managesMinistries`), `API/Jovenes.swift` (`MainDestinations`), `Views/RootView.swift` (a `.kids` tab, and its own branch when `.kids` is the only destination: today that branch falls to Inicio for anything but `.jovenes`).
  - Tests: `BackstageTests/KidsTests.swift` (golden decode, the cases file, the stale-check reducer, dirty/save sets, tabs).
  - Snapshots: `45-kids`, `46-planear-kids`.

### D8 — Docs in the same delivery

- ADR-0091 gets a K addendum covering the doors, the token root, the stale check in the door, and why the writer is unchanged.
- CLAUDE.md and AGENTS.md: the Kids writer sentence gains the app's doors; the draft-gating sentence names the new draft reader.
- `docs/agents/project-rules.md`, `docs/MOBILE.md` (K row), `docs/API_REFERENCE.md` (7 rows), and the `kidsCommit.ts` header (the new callers).
- `docs/SECRETS.md`: the new token root on the existing key; there is no new secret.

## What is NOT protected, on purpose

- **The milliseconds between D4a's stale read and the writer's commit.** Two managers saving the same Sunday in that instant: the last one wins, as every web save does today.
- **D4b's lost answer.** It may leave a duplicate pair, which is visible and can be retired.
- **Pair edits are last-write-wins per field**, as on the web.
- **D4d does not trigger the worship availability sweep for a volunteer who also serves in Alabanza.** The web Kids panel never did; the sweep's nightly cron still sees the days.

## Acceptance (Frank, after TestFlight)

1. As a Kids member (or super-admin), the Kids tab shows the same Sundays as `/kids`, with «Te toca».
2. «Planear Kids»: a month with no saved Sundays matches `/kids/admin`. «Generar mes» and «Otra opción» behave as on the web, and the picker shows the same order and labels.
3. Generate a FUTURE month and save it as drafts; the web shows the same seats. Change one seat on the web, then save that Sunday on the phone; the phone says it changed. Publish one Sunday and see it on `/kids`. Despublicar it again.
4. Create a test pair, rename it, change its room, retire it and reactivate it; the web shows each step. Retire it at the end.
5. Mark and unmark a test volunteer's day; the web panel shows it.

Kids sends no emails, so no step notifies anyone. A published Sunday is visible to Kids volunteers until it is despublicado, so step 3 uses a far month.

## Amendments after approval (NOT covered by the approval)

From the approving rounds' non-blocking notes:

- **A1 — D0 governs the tab.** `.kids` goes to a super-admin, a Kids member or a Kids manager (D6's «Tabs» line read
  «member or super-admin»: D0 wins). A manager who is not a member gets the planner (K2) as the tab's root. Acceptance
  gains step 6: a manager who is not a Kids member sees the planner directly (tab tests cover it).
- **A2 — `me` is pinned by tests, not a golden.** There is no `me` file in `native/contract/`; the pins are the exact
  `toEqual` in `app/appAuth/__tests__/routes.test.ts` and the Swift decode tests (`AuthLogicTests.swift`).
  `docs/API_REFERENCE.md`'s `me` row changes. `Me.managesMinistries` has a default in the memberwise initializer so
  existing test call sites still compile, and `AppModel.profileLanded` (which rebuilds `Me` field by field) carries it,
  with a test, so a profile edit never drops the Kids tab.
- **A3 — D4d sanitises stored notes.** `setKidsAvailability` reads `n.date` on every note, so the door drops any
  non-object or malformed stored note before calling it; one bad stored note can never turn every save into `unknown`.
- **A4 — The door module is pinned.** `appKidsDoor` gets its own `PINNED_BEYOND_COMMIT` row and caller list in
  `serviceCommitCallers.test.ts` (only the four Kids write routes import it), like J2's doors.
- **A5 — The fairness-clock pin names the third reader.** `appKidsRead.ts` joins the named «gates the FAIRNESS CLOCK»
  test in `draftGatingCoverage.test.ts` (`published == true` and the `date < $…` bound).
- **A6 — One `isSunday`.** It moves to `app/utils/kidsMonthPlan.ts` as `isKidsSunday` (beside `sundaysOfMonth`); the
  MCP tool imports it; `app/utils` never imports from `app/mcp/tools`.
- **A7 — Unavailable answers match J2.** A missing `MCP_OAUTH_SECRET` or a failed read answers 503
  `temporarily_unavailable` on every Kids door; a write throw answers 503 `unknown` (J2's shape), not 500. D5: a write
  door's 503 `temporarily_unavailable` says «No se pudo guardar. Intenta de nuevo.» (nothing written); a K1 403 makes the
  app refresh `me`.
- **A8 — A pair member who left Kids.** D3's warning carries `member: token | null`: `null` when the id is not on the Kids
  roster (never a token minted for a non-roster id), plus `pairId`. The twin marks such a warning on the pair's `null`
  slot, shown as «—», so «También en alabanza: —» still appears where the web shows the raw id. A case covers it.
- **A9 — An empty never-saved Sunday is not dirty.** `seen: null` with no seats on screen is skipped, as the web skips it
  (`KidsPlanner.tsx` `saveDrafts`), so «Guardar» never mints an empty document.
- **A10 — Release order and rollback.** Server to production before the TestFlight build (an older server lacks
  `managesMinistries`; the phone then defaults to `[]`, which only hides the tab from a manager who is not a member).
  Every change is additive and no writer changes: rollback is a revert of the PR.
- **A11 — Acceptance residue, accepted.** Step 3's drafts are emptied with «Quitar» and «Guardar» (an empty draft is
  invisible to volunteers and to the fairness clock, which reads published rows only); step 4's test pair, «Prueba K»,
  stays retired because no writer deletes a pair. Both are said to Frank with the result.
- **A12 — NOT protected:** sending only the last 50 fingerprints means «Otra opción» may return to an arrangement shown
  more than 50 options ago.
- **A13 — Why a second Spanish table.** The MCP's `WRITER_COPY` speaks to a model and names tools («reactívala con
  save_kids_pair»); the door's table speaks to a person on a phone. Both are keyed by `KIDS_ERROR`, so `tsc` flags a new
  refusal in both.
- **A14 — Wording.** `readKidsSunday` filters `date == $date` (the month read uses a range); the availability sweep runs
  on a later flush-cron tick, not «nightly».
- **A15 — The Kids tab carries the profile button**, so a Kids-only person can reach Perfil and sign out.
- **A16 — Snapshot names** are checked free at build time (`45-kids`, `46-planear-kids`, else the next free numbers).
- **A17 — `exclude` on the phone** is the last 50 fingerprints shown, oldest dropped first.
- **A18 — From the code review (after the build).** The bench is titled «Falta colocar», the web board's own words
  (D6's «Por colocar» was a paraphrase). «Te toca» on the Kids tab is green, the app's one colour for «tú» (Theme.swift),
  not the web's accent. A pair whose stored room is invalid crosses as `room: null` and is left out of every pool and
  list on the phone instead of failing the month's decode. A «Crear pareja» whose answer was lost closes the sheet and
  says so, so the re-read list shows and one more tap cannot make a second pair (D4b). A pair stored with other than two
  members sends `members` only when the sheet's people change. A save whose lost answer turns out to have landed is not
  listed as «no se guardó».
