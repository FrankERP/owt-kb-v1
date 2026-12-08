# Native «Mi disponibilidad» (M-D1)

Status: DRAFT (critical tier: a new mutation door onto the member's own `unavailableDates`/`unavailabilityNotes`,
two whole-array fields with three writers; see the review log beside this file).
Branch: `claude/project-thread-714bbm`. Base: `main` bd31e4c2 (A-M5 in production).
Screen design: `2026-12-08-native-my-availability-ux.md` (Fable 5.2). Where the two differ, this spec wins; D10
lists the differences.

## Requirement

Frank (2026-12-08, after trying A-M5): «Se ve bien, pensé que era el componente que iba a usar el equipo para
registrar su disponibilidad» → «Sí, que siga»: build the MEMBER screen next, before the rest of the admin plan.
Standing rule: every native slice has the web's full functionality and an equal-or-better design.

The web screen is `/me/disponibilidad` (`MyAvailabilityPanel` + `AvailabilityGrid` + `NotePopover` +
`useAvailability`): any active member of any ministry marks the days they cannot serve (12 months), with an
optional reason per day, single days, ranges, a weekly series («Repetir…»), and one save.

## Risk tier

Critical. `unavailableDates` and `unavailabilityNotes` are replaced WHOLE by every writer; a wrong array
silently deletes a stated absence, and the solver then seats the person on a day they refused. The door is a
new mutation trust boundary (bearer session → the caller's own document) whose post-commit trigger may email
admins (ADR-0079 `memberTick`).

## Non-scope

- The Kids manager's override of a volunteer's days (`setKidsAvailability`, `kidsCommit.ts`) and Jóvenes'
  admin view of pastors' days (ADR-0090): unchanged, not on the phone in this slice.
- Offline edits that survive closing the app (UX open question 3: no).
- Android.

## Evidence (repository premises)

- E1. The web write: `PATCH /api/me/availability` (`app/api/me/availability/route.ts`): `requireActiveSession`,
  body `{_rev, unavailableDates, unavailabilityNotes}`, 400 without `_rev`, a pre-read refuses a stale `_rev`
  (409 with the stored arrays), then `writeClient.patch(id).ifRevisionId(_rev).set({...}).commit()`; a Content
  Lake 409 (`sanityConflictKind`) re-reads and answers 409; any other throw propagates (500). Validation: dates
  kept only if `^\d{4}-\d{2}-\d{2}$`; notes kept only for a kept date, non-empty trimmed, first per date,
  `_key = date`. After a 200, `after(memberTick({memberId, addedDates, removedDates, startedAt}))` when the
  sets differ (ADR-0079), wrapped in `withVerificationRunContext`, `maxDuration = 60`.
- E2. Its test, `app/api/__tests__/meAvailabilityConflict.test.ts`, pins the lost-update cases (stale snapshot,
  race at commit, new `_rev` returned, missing `_rev` 400, token failure not a race, validation, sibling write).
- E3. The second whole-array writer: `setKidsAvailability` (`app/utils/kidsCommit.ts:372`), guarded by its own
  revision. Both replace the whole arrays from a snapshot; the web client's `save()` rebases once when the 409's
  arrays equal its base (a sibling write that changed `_rev` only) and otherwise adopts the server's arrays and
  DISCARDS the member's edits with `CONFLICT_MSG` (`useAvailability.ts`).
- E4. The page's read (`app/(client)/me/disponibilidad/page.tsx`): `MEMBER_AVAILABILITY_QUERY` (serverClient),
  `SERVICE_DATES_QUERY` (operationalClient, `published != false`, today…today+365, tones sun/sat/special), and,
  when `rolloutAllows("jovenesEvents", access) && isMinistryMember(access, "jovenes")`, the reader's own meeting
  days through `readMinistryEvents(access, {me, ministry: "jovenes", from, to, mode: "member"})` — one
  `"jovenes"` tone per day, spliced at index `min(len, 2)`; `MinistryEventReadUnavailable` → no dots.
  `rehearsal = isMinistryMember(access, "worship")`; the Jóvenes notice = `inJovenes && levelIn(access,
  "jovenes") !== null`. A null member read shows «No pudimos cargar tu perfil», never an empty calendar.
- E5. The grid: 12 months from the current one; past days (`iso < todayIso`, CDMX) are not editable;
  «Repetir…» expands a weekday every 1/2/4 weeks over the next 365 days, today on; a removal drops the note.
- E6. The app guard: `requireAppSession(request, { needs: "self" })` = any ACTIVE member, live access re-read
  per request (`app/appAuth/levels.ts`); a route that can send mail is
  `export const METHOD = withVerificationRunContext(<local fn>)` whose first statement is the guard
  (`appAuthStatic.test.ts`). `GET /api/app/v1/me` already reads the caller's own `teamMembers` doc.

## Decisions

### D1. One writer, moved out of the route; the web PATCH unchanged

`app/utils/memberAvailabilityCommit.ts` (server-only) takes the route's body verbatim:

- `readOwnAvailability(id) → {rev, dates, notes} | null` (the route's `CURRENT_QUERY`, serverClient);
- `normalizeOwnAvailability(dates, notes)` (E1's validation, unchanged, pure);
- `commitOwnAvailability({memberId, rev, dates, notes}) → {ok: true, state, added, removed} | {ok: false,
  conflict: state|null}` — the `ifRevisionId` commit; a `sanityConflictKind` error → re-read → `conflict`; any
  other throw propagates;
- `availabilityDelta(before, after) → {added, removed}`.

The web route keeps its order, statuses and bodies byte for byte and calls these (E2's tests stay green
unchanged). `serviceCommitCallers.test.ts` pins the callers: the web PATCH and the app door (D4). The
`after(memberTick(...))` stays in each ROUTE (it needs the request scope), fed by the commit's `added/removed`.

### D2. Who

`needs: "self"`, as the web page (ministry-neutral: a Kids-only volunteer or a Jóvenes pastor too). The doors
read and write ONLY `session.sanityId`; no id is accepted from the client. Impersonation does not exist on the
app (ADR-0091).

### D3. `GET /api/app/v1/me/availability`

First statement the guard (read-only, not wrapped). Then, in parallel: the member read (D1), the service dates
(E4's query, same client), and the Jóvenes meeting days under E4's exact condition (same reader, member mode;
unavailable → none). Answer 200:

```
{
  readAt: ISO, today: "YYYY-MM-DD", until: "YYYY-MM-DD",   // CDMX, today+365 as horizon()
  days: [{ date, note: string|null }],                     // ALL stored days, past included, sorted
  services: [{ date, tones: ["sun"|"sat"|"special"|"jovenes"] }],  // today..until, E4's ordering
  rehearsal: bool, jovenesNotice: bool,
  upcoming: number                                         // days >= today
}
```

`days` is the normalized stored state (D1's `normalizeOwnAvailability` over the read, so the phone never sees a
malformed entry the writer would drop). The member read null, or any read but the meetings failing → 503
`{error: "unavailable"}`. No `_rev` crosses (D4 does not need one). Log `[app-my-availability] door=get ms= status=`.

### D4. `POST /api/app/v1/me/availability` — changes, not arrays

`export const POST = withVerificationRunContext(postHandler)`, the guard first, `maxDuration = 60`.

Body (zod, strict): `{ changes: [{ date, marked: boolean, note?: string|null }] }`, 1–800 changes, dates
`YYYY-MM-DD` and a real calendar day, unique; `note` only with `marked: true`, at most 2,000 characters. 400
`{error: "invalid_request"}` otherwise.

Each change is a DAY'S END STATE: `marked: true` → the day is marked and its note is `note` trimmed (absent,
null or blank → no note); `marked: false` → the day is not marked and has no note. Changes for days before
CDMX today are dropped before anything is read and counted (`droppedPast`); if none remain → 200 with the
fresh state (no write).

Then: `readOwnAvailability` (null → 503), apply the changes to the FRESH arrays, normalize (D1), and if the
result equals the fresh state → 200, no write. Otherwise `commitOwnAvailability` under the fresh `rev`. On
`conflict` (another writer between the read and the commit): read again and re-apply ONCE; a second conflict
→ 409 `{ok: false, code: "busy", message: "Alguien más está guardando tus días. Intenta de nuevo."}`. A throw
after the first read → 500 `{error: "unknown"}` (the write may have landed); a throw on the read → 503.

200 `{ok: true, days, upcoming, droppedPast}` (the stored state after the save). Then, as the web,
`after(memberTick({memberId, addedDates, removedDates, startedAt}))` when the commit's delta is non-empty.

Why changes and not the web's whole arrays: the phone cannot lose the member's edits to a conflict (the web
discards them, E3), a concurrent Kids-manager or web edit of OTHER days is kept by construction, and a repeated
request is harmless (end states are idempotent; a repeat finds nothing to change and does not write or
trigger), so a lost answer can be repeated safely. A change to a day someone else touched meanwhile wins: the
person's latest word about their own day. No revision crosses the wire, so a sibling write (photo, alias)
never refuses a save.

Why no rev precondition from the phone at all: the only thing a phone revision would protect is the phone's
own stale view of days it did NOT name, and those are never written (they are re-read fresh). The lost-update
guard that matters, between the door's read and its commit, is the fresh `ifRevisionId`.

### D5. The phone's state (one store, shared)

`MyAvailabilityStore` (`@MainActor @Observable`, owned by `AppModel`, so Inicio's row and the screen read one
truth and one read): `base` (the last answer's days), `pending: [date: End]` (End = marked(note) | cleared),
`phase` (loading / failed / ready), `stale`, `saving`, `saveLine`, `mergeNotice`.

- **Edits** write `pending`; a pending end state equal to `base` is removed (the web's count rule: a day marked
  and unmarked again counts zero). The shown state = `base` ⊕ `pending`.
- **Save** sends `pending` (future days only; a past one is dropped with «1 cambio era de un día que ya
  pasó.»), captured by value. One save at a time. On 200: `base = answer.days`; every pending entry that the
  request carried AND that was not edited again during the flight is removed; then pending entries equal to the
  new base are pruned. `mergeNotice` lists the future days whose answer state differs from `old base ⊕ sent`
  (changed elsewhere) — at most five named, then «y N más».
- **409 busy, 400, 503**: «No se pudo guardar.» + «Reintentar» (pending untouched). **No answer / timeout
  (75 s) / 500 / non-JSON**: the store repeats the SAME body once by itself; a second unknown → «No pudimos
  confirmar el guardado.» + «Reintentar» (pending untouched; a retry is harmless, D4).
- **Reads**: on first open, pull to refresh, foreground (at most once a minute) and «Reintentar». A read
  replaces `base` and prunes pending entries it already matches; days that changed vs the old base (outside
  pending) produce the merge notice without «Guardado.». A failed first read = «SIN DATOS»; a failed refresh
  keeps the content with «No se pudo actualizar. Lo que ves es de las HH:mm.» and saving stays allowed (D4 is
  applied on fresh data).
- A generation counter drops a read answer that a newer read or a save has overtaken.
- Leaving the screen with pending changes asks (UX §9); switching tabs or backgrounding keeps them in memory;
  closing the app loses them.

### D6. Entry points and naming

- The member screen is «Mi disponibilidad» (UX §1). A row on Inicio under the greeting for EVERY signed-in
  person (in every state of Inicio's services read), and a row in «Tu perfil» that closes the sheet and pushes
  the screen on Inicio. The row's subtitle comes from the store (UX §2); before the first read it is the
  neutral «Los días que no puedes servir» — the store reads when Inicio first appears.
- The Admin entry of A-M5 is renamed «Disponibilidad del equipo» (UX open question 1; iOS only).

### D7. Calendar and gestures

As the UX doc §4–§8: 12 months in one vertical scroll from the current CDMX month to `until`'s month; tap opens
the day sheet; press-and-hold (0.35 s) marks and a drag after the hold marks a run of dates (calendar order,
auto-scroll at the edges, past days skipped); «Varios días seguidos» gives the same run without a drag; the
sheet edits a day's or run's reason; «Repetir» (weekday, every 1/2/4 weeks, first date for 2/4, optional
reason applied only to newly marked days, preview counts, undo toast); «Lista» lens with swipe removal and undo.
Every edit is local until «Guardar». `today` for the past rule is the READ's `today`, advanced by the phone's
CDMX clock at midnight (the server drops past changes anyway, D4).

### D8. Colour

`BS.availability` joins `Theme.swift`: the web's `--availability-fg` (dark 249 115 22, light 234 88 12), the
one meaning «no puedo». Never Saturday's `warning`.

### D9. Contract

`native/contract/my-availability-bodies.json`, rebuilt by the server suite (`UPDATE_MY_AVAILABILITY_CONTRACT=1`)
and decoded by the XCTests: `readAnswer`, a `changes` body built from a fixed edit list, and every answer
`{status, body}` (saved, savedMerged, nothingToDo, droppedPast, busy, invalid, unavailable, unknown).

### D10. Differences from the UX doc and the web

- UX §6 caps a reason at 200 characters; the phone uses the server's 2,000 (the web has no cap, so a stored
  longer note must survive a re-save untruncated).
- UX §12 asked for the read's time and the window's end: `readAt` and `until` (D3). Its «days that differ,
  already listed» is computed on the phone (D5), not returned.
- From the web: no conflict that discards edits (D4); no revision on the wire; a lost answer is repeated once
  automatically; the count and pending changes show on Inicio and «Tu perfil».

### D11. Docs, logs

Logs: `[app-my-availability] door=<get|post> ms=<n> status=<n>` — never a date, a note, a name or an id.
Docs in the same delivery: `docs/API_REFERENCE.md` (two rows), `docs/MOBILE.md` (a row), ADR-0091 addendum
(the by-changes door and why), CLAUDE.md + AGENTS.md + `docs/agents/project-rules.md` (the member's own days
have one writer, `memberAvailabilityCommit.ts`, called by the web PATCH and the app door),
`docs/UTILITIES_AND_COMPONENTS.md`.

## Rollout and rollback

- Agents never save availability on dev or production as a test (`preview` writes the real dataset, and the
  trigger may email admins on Production). Frank tries it on TestFlight.
- Rollback is a plain revert: nothing new is stored; the writer move is behaviour-preserving (E2).

## What is NOT protected, said plainly

- A change to a day someone else changed meanwhile overwrites it (D4: the person's own latest word).
- Pending edits live in memory only; force-quitting the app loses them.
- The phone's past-day rule uses the phone's clock between reads; the server's drop is the guarantee.

## Tests

- `memberAvailabilityCommit.test.ts`: normalize (E1's rules), delta, commit ok / conflict / other throw.
- E2's web tests unchanged and green; one more asserting the route calls the moved commit.
- `myAvailabilityDoor.test.ts` (fakes, no network): guard first and `needs: "self"`; strict schema (unknown
  keys, duplicate dates, bad dates, note without `marked`, note length, 0 and 801 changes); past changes
  dropped and counted; nothing to change → no commit, no trigger; changes applied on the FRESH arrays keep an
  unnamed day another writer added; one conflict → re-read and re-apply; two → 409 busy; read null → 503;
  commit throw → 500 unknown; the trigger receives exactly the commit's delta; repeat of the same body →
  no write; GET answer shape (tones order with a Jóvenes splice, meetings unavailable → none, rehearsal and
  notice flags, normalized days, `upcoming`); no id in any answer or log.
- `appAuthStatic.test.ts`, `routeMatcher.test.ts`, `serviceCommitCallers.test.ts`,
  `deliveryCapableImports` updated; the contract golden test.
- XCTests: decode the golden; the body built from the fixed edit list equals the golden's; each answer maps to
  its outcome; the store: pending pruning, a save landing during further edits, merge notice, auto-repeat once
  then «No pudimos confirmar», a failed refresh keeps content and allows saving, the generation counter, past
  pending dropped; the series expansion (1/2/4 weeks, first date) against fixed dates.
