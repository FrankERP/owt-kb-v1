# Native «Mi disponibilidad» (M-D1)

Status: APPROVED (rounds 7 and 8 on identical bytes, 2ebefd60404a7b00; see the review log beside this file),
then amended A1–A15 below (A1–A13 from the two approvals' non-blocking notes, A14 at build, A15 after Frank's look).
BUILT 2026-12-08 (server d7c85089, iOS 66f6358c, fixes after). Where an amendment and the text above it
differ, the amendment wins. Critical tier: a new mutation door onto the member's own
`unavailableDates`/`unavailabilityNotes`, two whole-array fields with three writers.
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
- E6. The app guard: `requireAppSession(request, { needs: "self" })` = any ACTIVE member (`app/appAuth/levels.ts`),
  on access read through `getMemberAccess`'s 30 s cache (`requireAppSession.ts:13-19, 72`); a mail-capable
  writer door adds `fetchMemberAccessFresh` (`app/api/app/v1/proposals/route.ts:37-44`); a route that can send mail is
  `export const METHOD = withVerificationRunContext(<local fn>)` whose first statement is the guard
  (`appAuthStatic.test.ts`). `GET /api/app/v1/me` already reads the caller's own `teamMembers` doc.

## Decisions

### D1. One writer, moved out of the route; the web PATCH unchanged

`app/utils/memberAvailabilityCommit.ts` (server-only) takes the route's body verbatim:

- `readOwnAvailability(id) → {rev, dates, notes} | null` (the route's `CURRENT_QUERY`, serverClient);
- `normalizeOwnAvailability(dates, notes)` (E1's validation, unchanged and pure: it keeps the input's order and
  does NOT deduplicate dates, so the web's written arrays stay byte for byte; one hardening, said plainly: a
  `null` or non-object note entry is skipped instead of throwing). The door builds its set and map FROM this
  output (D4); deduplication and sorting are the door's, never the shared function's;
- `commitOwnAvailability({memberId, rev, dates, notes}) → {ok: true, state} | {ok: false, conflict:
  state|null}` — the `ifRevisionId` commit; a `sanityConflictKind` error → re-read → `conflict`; any other throw
  propagates. It computes no delta. `conflict` is the re-read's state with its `rev` and the RAW stored
  arrays (D4's delta depends on them);
- `availabilityDelta(beforeRawDates, writtenDates) → {added, removed}` — exactly the route's lines 146-148:
  `before` is the RAW stored `unavailableDates` of the read whose `rev` the successful commit ran under (the
  web: its pre-read `current`; the door: the read of the attempt that succeeded, D4), `written` the dates
  written.

The web route keeps its order, statuses and bodies byte for byte and calls these (E2's tests stay green
unchanged). `serviceCommitCallers.test.ts` pins the callers: the web PATCH and the app door (D4), and the app
route joins the `availabilityFixCommit` list (D2's files). The `after(memberTick(...))` stays in each
ROUTE (it needs the request scope), fed by `availabilityDelta`.

### D2. Who

`needs: "self"`, as the web page (ministry-neutral: a Kids-only volunteer or a Jóvenes pastor too). The doors
read and write ONLY `session.sanityId`; no id is accepted from the client. Impersonation does not exist on the
app (ADR-0091). The POST re-reads access FRESH right after the guard (`fetchMemberAccessFresh(sanityId)`;
not active → 401 `{error: "account_disabled"}`, a failed read → 503; performed by the door, before the body is
parsed, as `app/api/app/v1/proposals/route.ts:36-51`), so a member disabled seconds ago cannot
write or fire the trigger (stricter than the web, whose session rides the same 30 s cache). The GET is a read
of the caller's own data and uses the guard's access, also for the Jóvenes condition (E4).

Files: `app/api/app/v1/me/availability/route.ts` (GET and the wrapped POST; it schedules
`after(memberTick(...))` from the delta the door returns) and `app/utils/myAvailabilityDoor.ts` (`getMyAvailability`,
`saveMyAvailability`; injectable deps as `appAvailabilityDoor.ts`). `serviceCommitCallers.test.ts` pins
`memberAvailabilityCommit` callers = the web route and `myAvailabilityDoor.ts`, and adds the app route to the
`availabilityFixCommit` (`memberTick`) list.

### D3. `GET /api/app/v1/me/availability`

`export const GET = withVerificationRunContext(getHandler)` with the guard as `getHandler`'s first statement,
as A-M5 does (`app/api/app/v1/admin/availability/route.ts`): the route file imports `availabilityFixCommit`
(D2), a delivery-capable import, so every request-taking handler in it is wrapped
(`srVerificationRunContext.test.ts`). Then, in parallel: the member read (D1), the service dates
(E4's query, same client), and the Jóvenes meeting days under E4's exact condition (same reader, member mode;
`MinistryEventReadUnavailable` → none; any other throw → 503, as every other read here). Answer 200:

```
{
  readAt: ISO, today: "YYYY-MM-DD", until: "YYYY-MM-DD",   // CDMX, today+365 as horizon()
  days: [{ date, note: string|null }],                     // ALL stored days, past included, sorted
  services: [{ date, tones: ["sun"|"sat"|"special"|"jovenes"] }],  // today..until, E4's ordering
  rehearsal: bool, jovenesNotice: bool,
  upcoming: number                                         // days >= today
}
```

`days` is the door's set-and-map model of the read (D4: well-formed, deduplicated, sorted), so the phone never
sees a duplicate or a malformed entry. The member read null, or any read but the meetings failing → 503
`{error: "temporarily_unavailable"}` (`appUnavailableResponse`, the app's one 503 body). No `_rev` crosses (D4 does not need one). Log `[app-my-availability] door=get ms= status=`.

### D4. `POST /api/app/v1/me/availability` — changes, not arrays

`export const POST = withVerificationRunContext(postHandler)`, the guard first, `maxDuration = 60`.

Body (zod, strict): `{ changes: [{ date, marked: boolean, note?: string }] }`, 1–800 changes, dates
`YYYY-MM-DD` (a `marked: true` date must also be a real calendar day; a `marked: false` date need only match the
pattern, so a stored unreal date such as `2026-02-30` can still be removed), unique; `note` only with `marked: true`, at most
2,000 UTF-16 units AFTER trimming (the phone counts `utf16` after trimming, the same rule). 400
`{error: "invalid_request"}` otherwise.

Each change is a DAY'S END STATE: `marked: false` → the day is not marked and has no note. `marked: true` → the
day is marked; with `note` present its note is `note` trimmed (blank → no note); with `note` ABSENT the stored
note is kept if the day is already marked (a mark the person did not annotate never erases a reason someone
else wrote meanwhile) and there is none otherwise. Changes for days before CDMX today are dropped first and
counted (`droppedPast`); a `marked: true` change after `limit` is dropped, where `limit` = `addCdmxDays(today, 366)`
(one pure function: `today` = CDMX date, plus N calendar days on a noon-anchored UTC date; tested with
2026-12-08 → 2027-12-09 and 2027-02-28 → 2028-02-29; GET's `until` = `addCdmxDays(today, 365)`) is dropped and counted too
(`droppedOutside`) — never a 400, so one odd day cannot block a save. A `marked: false` change is valid for ANY
date from today on, so a stored day beyond the window (nothing caps stored days: route.ts:115, kidsCommit.ts)
can still be removed.

**The model the door applies to.** The fresh read is normalized into a SET of dates and a date→note MAP
(D1's validation: well-formed dates, deduplicated by the door; a note only for a kept date, trimmed, non-empty, first per
date). Changes apply to that set and map. Two states are EQUAL when their sets and maps are equal (the web's
`snapshot()` rule, `useAvailability.ts:44-51`). A write writes the set SORTED ascending and the notes sorted by
date, each with `_key = date`. A stored array that is not normalized (a duplicate or malformed entry, possible
because the field is plain strings) is therefore cleaned by the door's next WRITE, exactly as the web's next
save would; a no-op request does not write just to clean it.

Then: `readOwnAvailability` (null → 503; a throw → 503), apply, and if the result EQUALS the normalized fresh
state → 200 with that state, no write, no trigger (so a repeat of a request that landed writes nothing).
Otherwise `commitOwnAvailability` under the read's `rev`. On `conflict` (another writer between the read and the
commit; e.g. the person on the web, a Kids manager, or `publishReadyTransaction`'s rev-asserted rewrite of a
member's unchanged arrays): take the conflict's re-read state (`commitOwnAvailability` already re-reads; `null`
→ 503), re-apply and re-compare (equal → 200, no write) ONCE; a second conflict → 409 `{ok: false,
code: "busy", message: "Alguien más está guardando tus días. Intenta de nuevo."}`. A throw at or after the commit
→ 500 `{error: "unknown"}` (the write may have landed).

The door calls no `revalidate*`: no cached page reads these fields (the web PATCH calls none either; the page
is dynamic). Trimming is JavaScript's `trim()`; the phone's trim is a convenience, the server's is the truth.

200 `{ok: true, days, upcoming, droppedPast: [date], droppedOutside: [date]}` (the dropped dates themselves) (the normalized state after the save, sorted). Then, as the web,
`after(memberTick({memberId, addedDates, removedDates, startedAt}))` with `availabilityDelta(raw dates of the read
the successful commit ran under, written dates)` when it is non-empty.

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

- **Trim.** The phone trims with JavaScript's `trim()` set (Unicode `White_Space` plus U+FEFF, not U+0085),
  implemented once and tested against contract strings, so its length check and equality match the server's.
- **Real days only.** The phone never emits `marked: true` for a date that is not a real calendar day (a stored
  unreal date can only be removed); an undo removes the pending entry it created.
- **Values.** A pending entry is `cleared` or `marked(.keep)` or `marked(.set(text))`. `.keep` is used ONLY for a
  mark on a day that is UNMARKED in `reference` and not `cleared` in pending, while the person has not touched
  the reason field: it is sent with `note` absent, and is drawn and compared as «marked, no reason». Any edit of
  the field (including to empty), and any mark on a day that is marked in `reference` or was `cleared` in
  pending (unmark → re-mark), is `.set(shown text)` and sent with `note` (possibly `""`, which removes a stored
  reason). Comparisons are BY VALUE over the drawn state: `marked(.keep)` equals a `reference` day «marked, no
  reason»; `.set(t)` equals a day marked with reason `trim(t)` (empty = no reason). The shown state = `base` ⊕
  `pending`.
- **The reference.** `reference` = `base` when nothing is unconfirmed; = `base ⊕ sent` while a save is in flight
  and after an unknown outcome. `sent` is the body's changes, captured by value when the save starts.
- **Known refusals, exactly.** 400 `{error: "invalid_request"}`, 409 `{ok: false, code: "busy"}`, 503
  `{error: "temporarily_unavailable"}`, 401 `{error: …}`, and the guard's 403/404 JSON. Pinned in the D9 golden.
- **Outcomes.** The phone's request timeout is 75 s; an attempt is ABANDONED when it times out or fails. A
  request's outcome is KNOWN only for a 200 with the door's body, the door's own JSON refusals (400
  `invalid_request`, 409 `busy`, 503 `unavailable`, 401), or a token-refresh failure after a 401 (the request was
  not re-sent). Everything else — no answer, a timeout,
  a 500, a 502/504 or any status whose body is not the door's JSON — is UNKNOWN: it may still commit.
- **The lock (unknown attempts).** The moment an attempt's outcome is unknown (before the auto-repeat is sent),
  the store sets `expiry` = now + 90 s, and moves it to now + 90 s again for every later unknown attempt (the
  door's 60 s `maxDuration` counts from ARRIVAL, so an attempt that reaches the server late can still commit up
  to 60 s after the phone gave up; 30 s margin). While `now < expiry` the store is LOCKED: (1) only the SAME
  body may be sent (the auto-repeat, «Reintentar»; idempotent whatever order the attempts land in); a save with
  a different body is refused locally («Confirmando el guardado anterior…», «Guardar» disabled) — a 200 to a
  same-body attempt does NOT lift the lock, because it proves only that attempt landed; (2) nothing is pruned
  (not at an edit, not on a read, not on a 200), so every edit stays pending; (3) `reference` = `base ⊕ sent`.
  A 200 during the lock still sets `base` to its answer. At `expiry` the store starts a confirming read by
  itself (a failed one is retried after 30 s, and «Reintentar» on the strip starts one at once); the lock lifts when a read that STARTED at or after `expiry` lands; that read prunes (the rules below).
- **Edits** set `pending[date]`; marking a day that is already marked in the shown state (a tap's mark, a run or
  drag crossing it, a series) creates NO entry (as the web's `mark`, useAvailability.ts:143-144); an entry equal to `reference` is removed only when no save is in flight and the store is
  not locked (otherwise it stays pending and costs one harmless change).
  The count shown is the number of pending entries that differ from `reference` (the web's rule: a day marked and
  unmarked again counts zero).
- **One owner.** The store holds the member id it was loaded for. All three of `AppModel`'s per-person reset
  paths — `signOut()` and both arms of `show(_:)` (`AppModel.swift`) — reset it entirely (base, pending, sent,
  expiry, notices, phase), bump its generation (an in-flight read or save answer is then dropped) and cancel a
  scheduled auto-repeat or confirming read. A save also refuses locally if the signed-in member id is not the
  store's owner.
- **Save** sends `pending` (days from today on only; a past one is dropped with «1 cambio era de un día que ya
  pasó.»; if nothing remains, no request). One save at a time; starting a save bumps the read generation. On 200: `base = answer.days`; when the store is
  NOT locked, a pending entry is removed if its value EQUALS the value sent for that day (it was not edited during the flight);
  an entry edited during the flight stays; then, if the store is not locked, entries equal to the new `base` are
  pruned. `mergeNotice` lists the days from today on whose answer state differs from `expected` = old `base` ⊕
  `sent` minus the answer's dropped dates, where a sent `.keep` expects «marked, no reason» (so a `.keep` day that came back with someone else's
  reason is named too) — at most five named, then «y N más»: «Guardado. Además cambiaron 2 días desde otro
  lugar: 14 y 21 de diciembre.». Dropped changes get their own line under the toast: «1 cambio no se aplicó
  porque ese día ya pasó.» / «1 cambio no se aplicó porque está fuera de los próximos 12 meses.»
- **400**: «No se pudo enviar. Actualiza la app o avísale a un administrador.» (no auto-repeat; a repeat of the
  same body cannot succeed; the phone validates every note's length, UTF-16 units after trimming, before
  sending, so a 400 means a bug, not the person's input). **409 busy, 503**: «No se pudo guardar.» + «Reintentar» (pending
  untouched; not a lock: nothing was written). **401** (including `account_disabled`): the app's existing sign-out
  path. **Unknown** (see Outcomes; a 404 from a foreign host included): the store repeats the SAME body once by
  itself; a second unknown → «No pudimos confirmar el guardado.» + «Reintentar» (pending untouched; the same-body
  retry is harmless, D4; see the lock).
- **Reads**: on first open, pull to refresh, foreground (at most once a minute) and «Reintentar». A read that
  lands replaces `base`. When the store is not locked (or the read lifts the lock), it prunes pending entries
  equal to the new `base`, and a pending `.keep` whose new base is marked (any reason; D4 makes it a no-op);
  during the lock it prunes nothing. The merge notice (without «Guardado.») lists days from
  today on outside `pending` and outside an unconfirmed `sent` whose state differs from the old `base`. A failed
  first read = «SIN DATOS»; a failed refresh keeps the content with «No se pudo actualizar. Lo que ves es de las
  HH:mm.» and saving stays allowed (D4 is applied on fresh data). A pending day whose base changed on a read is
  drawn with the merge pulse too.
- A generation counter drops a read answer that a newer read or a save has overtaken; no read starts while a
  save is in flight (a foreground or pull waits for it).
- Leaving the screen with pending changes asks (UX §9); switching tabs or backgrounding keeps them in memory;
  closing the app loses them.

### D6. Entry points and naming

- The member screen is «Mi disponibilidad» (UX §1). A row on Inicio under the greeting for EVERY signed-in
  person (in every state of Inicio's services read), and a row in «Tu perfil» that closes the sheet and pushes
  the screen on Inicio. The row's subtitle comes from the store (UX §2); before the first read it is the
  neutral «Los días que no puedes servir» — the store reads when Inicio first appears.
- The Admin entry of A-M5 is renamed «Disponibilidad del equipo» (UX open question 1; iOS only).

### D7. Calendar and gestures

As the UX doc §4–§8: exactly twelve months in one vertical scroll from the current CDMX month (the web's
`TOTAL_MONTHS`); a day is editable when `today <= day <= until` from the READ; tap opens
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
and decoded by the XCTests: `readAnswer`, a `changes` body built from a fixed edit list (it carries a `.keep`
mark with `note` absent, a `.set` with a reason, a `.set("")` that removes a reason, and a removal), and every
answer `{status, body}` (saved, savedMerged, nothingToDo, droppedPast, droppedOutside, busy, invalid,
unavailable, unknown).

### D10. Differences from the UX doc and the web

- The door writes the dates sorted and the notes sorted by date; the web writes them in the client's order. No
  reader depends on the order.
- A stored reason longer than 2,000 units is shown whole; editing it is allowed, and «Listo» stays disabled with
  «Máximo 2 000 caracteres» until it fits.

- UX §9 says a retry «sends the same changes plus any made since»: the phone sends only the same body while
  locked (D5), and the full pending set only when not locked.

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
- Pending edits live in memory only; force-quitting the app loses them. The lock is in memory too: a force-quit
  during the 90 s, a relaunch and a different save for the same day can be overtaken by the late older request;
  so can a save from the person's own web session. A late duplicate (the automatic repeat stretches «meanwhile» to
  about two minutes) can also undo another writer's change to a day the person named in that body (a Kids
  manager re-marking a day the person had just cleared). The next read shows the truth.
- The phone's past-day rule uses the phone's clock between reads; the server's drop is the guarantee.
- A commit that lands just before a 500 loses its trigger (the repeat finds nothing to change). Same as the web,
  but the phone's automatic repeat makes it more frequent; the cron's `availabilityTick` sweeps it later
  (ADR-0079). Said in the ADR-0091 addendum.

## Tests

- `memberAvailabilityCommit.test.ts`: normalize (E1's rules), delta, commit ok / conflict / other throw.
- E2's web tests unchanged and green; one more asserting the route calls the moved commit; one pinning the
  null-note hardening (a stored `null` note entry is skipped, 200).
- `myAvailabilityDoor.test.ts` (fakes, no network): guard first and `needs: "self"`; strict schema (unknown
  keys, duplicate dates, bad dates, note without `marked`, note length after trim in
  UTF-16 units, 0 and 801 changes); `note` absent keeps a stored note, blank removes it; a non-normalized stored
  array (duplicate, malformed, orphan note) + `marked: false` clears the day entirely, and a no-op request on it
  does not write; a mark after today + 366 dropped and counted while the rest saves; a removal of a stored day
  beyond the window saves; a null stored note entry is skipped (web and door); the conflict's re-read state is
  reused and `null` → 503; the trigger's delta against the RAW read of the successful attempt; past changes
  dropped and counted; nothing to change → no commit, no trigger; changes applied on the FRESH arrays keep an
  unnamed day another writer added; one conflict → re-read and re-apply; two → 409 busy; read null → 503;
  commit throw → 500 unknown; the trigger receives exactly the commit's delta; repeat of the same body →
  no write; GET answer shape (tones order with a Jóvenes splice, meetings unavailable → none, rehearsal and
  notice flags, normalized days, `upcoming`); no id in any answer or log.
- `appAuthStatic.test.ts`, `serviceCommitCallers.test.ts`,
  `deliveryCapableImports` updated (add `myAvailabilityDoor`, remove nothing); the contract golden test.
- Door tests also: the fresh access read (not active → 401 `account_disabled`, failed → 503, before any write).
- XCTests: sign-out (and each `show(_:)` arm) during a flight or the lock resets the store and sends no repeat;
  a save under another signed-in member id is refused; decode the golden; the body built from the fixed edit list equals the golden's; each answer maps to
  its outcome; the store: pending pruning; an edit during a flight in BOTH directions (cleared→re-marked,
marked→cleared) survives the 200; after an unknown outcome an edit back to the old base is not pruned; merge
notice excludes sent days; clearing a reason sends `note: ""`; unmark → re-mark sends `.set("")`, never `.keep`;
`.keep` equality with a «marked, no reason» base; a read that started before `expiry` keeps the lost request
unconfirmed; an unknown body X, then an edit and «Guardar» before `expiry` is refused locally and only the same
body can be re-sent; unknown → same-body repeat answers 200 → a different body is still refused until `expiry`; a 504 and a
non-JSON 200 are unknown; a read landing during the lock prunes nothing (X = {14: cleared} unknown, re-mark 14,
pull before `expiry` returns 14 marked → the re-mark stays pending); the confirming read at `expiry` lifts the
lock and prunes; `addCdmxDays` dates; a drag over an
already-marked day creates no entry; all-past pending sends nothing; auto-repeat once
  then «No pudimos confirmar», a failed refresh keeps content and allows saving, the generation counter, past
  pending dropped; the series expansion (1/2/4 weeks, first date) against fixed dates.

## Amendments after approval (A1–A15)

From the non-blocking notes of rounds 7 and 8; none changes the design.

- **A1. Guard list.** `serviceCommitCallers.test.ts`'s `DELIVERY_CAPABLE_IMPORTS` gains BOTH
  `memberAvailabilityCommit` (every `*Commit` module must be listed) and `myAvailabilityDoor`; nothing is removed.
  `routeMatcher.test.ts` needs no change (`/api/app/v1` is already excluded); it is dropped from the Tests list.
- **A2. 403/404 are known.** The guard's own JSON refusals (403 `{error: …}`, 404 `{error: "not_found"}`) are
  KNOWN outcomes (answered before any write): «No se pudo guardar.» with no auto-repeat and no lock. A 404 or 403
  whose body is not that JSON (a foreign host, an HTML page) is UNKNOWN, as every non-door body. The Unknown bullet's
  «a 404 from a foreign host included» means exactly that.
- **A3. «Descartar cambios»** (UX §9, leaving with pending changes) clears `pending` only — never `sent`, never
  `expiry` — and does not lift the lock. One XCTest: discard during the lock, then «Guardar» of a new edit is still
  refused until `expiry`.
- **A4. Undo** restores the pending value the day had before the undone action (or its absence), never just
  deletes the entry, so a reason edited before a swipe-removal survives its undo.
- **A5. One projection.** The Jóvenes meeting-day read and the tone grouping + splice move out of
  `app/(client)/me/disponibilidad/page.tsx` into `app/utils/availabilityCalendar.ts` (`jovenesMeetingDays`,
  `serviceDayTones`), called by the page and the door, so the dots cannot drift. The door reads
  `SERVICE_DATES_QUERY` and `horizon()` from `app/(client)/me/queries.ts` (a neutral module; no second copy).
- **A6. Return shape.** `saveMyAvailability` returns `{ response, delta }` (`delta` = `{added, removed}` or
  `null` when nothing was written); the route schedules `after(memberTick(...))` when `delta` is non-empty.
- **A7. Not protected:** a stored entry that is not `YYYY-MM-DD` (e.g. a datetime string written by hand) is
  invisible to the GET and cannot be removed from the phone (the door's normalization drops it from the model,
  so the door's next write drops it from the document, as the web's next save does). Same as the web.
- **A8. Naming.** The 503 body is `{error: "temporarily_unavailable"}` everywhere (D5's Outcomes said
  `unavailable`); the golden pins the real body (`appUnavailableResponse`).
- **A9. Prune by representation on a 200.** The «not edited during the flight» check on a 200 compares the pending
  entry with the value SENT by representation (`.keep` ≠ `.set("")`), so an explicit empty reason typed during
  the flight over a sent `.keep` stays pending. Every other comparison stays by drawn value.
- **A10.** The route exports `dynamic = "force-dynamic"`, as A-M5's.
- **A11.** `normalizeOwnAvailability` keeps the web's rule as is (`ISO_RE.test(d)`, which coerces a non-string);
  the door's own read model additionally keeps only strings (`typeof d === "string"`, as `kidsCommit.ts`), so a
  non-string stored entry is never a day on the phone.
- **A12. One horizon.** GET's `today`/`until` are `horizon()`'s `today`/`limit` (the web page's); the POST's
  limit is `addCdmxDays(today, 366)`. The two agree because CDMX has no DST (since 2022); a test pins
  `addCdmxDays(today, 365) === horizon().limit` for a fixed clock.
- **A13.** Tests add: A3's discard XCTest, A4's undo XCTest, A9's representation XCTest, and a page test that the
  page still draws the same tones (through `serviceDayTones`).
- **A14. No auto-scroll while dragging (built).** A drag paints only the days on screen: the calendar does not
  scroll under the finger. A range longer than what is visible is a second drag after scrolling, or «Repetir…».
  Recorded as a difference from the web grid, which scrolls the page as the pointer nears an edge; a SwiftUI
  drag inside a `ScrollView` that also scrolls itself fights the scroll gesture and was left out on purpose.
- **A15. No marking by gesture (Frank, 2026-12-08, after TestFlight).** Frank found the scroll bad because a
  slide marked days he did not mean to mark («Marca días sin querer»). The press-and-hold and the drag are
  removed: sliding only scrolls, a tap opens the day's sheet, and «Marcar fechas» (beside «Repetir…» and
  in «···»; «Un día» or «Rango de fechas», Frank's follow-up) marks one date or the days from a start to an end date, with an optional reason, through `markSeries` (only the days it
  marks newly take the reason). A14 is moot. The scroll itself was also smoothed: no per-cell geometry, the
  visible month from `scrollPosition`, and fixed week rows instead of a nested `LazyVGrid`.
