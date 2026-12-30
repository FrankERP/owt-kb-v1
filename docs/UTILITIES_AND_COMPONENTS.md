# Utilities, Context & Components

### `themeColour(rgbVar, alpha?)` — `app/utils/themeColour.ts`

Builds a complete CSS colour from a token's RGB triplet: `themeColour("--accent-rgb", 0.2)`
→ `rgb(var(--accent-rgb) / 0.2)`. **Not for a `<canvas>`**: a `fillStyle` never substitutes
`var()`, the assignment is dropped and the context keeps black — the rehearsal waveform shipped
that way until 2026-10-23. A canvas uses `resolvedThemeColour(el, rgbVar, alpha?)`, which reads
the triplet from `el`'s computed style and builds the literal colour through `colourFromTriplet`,
or returns null so the caller skips the draw; `themeColour.test.ts` keeps `Waveform` off
`themeColour(`.

**It deliberately cannot return a fragment.** Before Child B, components built colours by
concatenating a two-hex-digit alpha onto a bare hex — `` `${accentHex}55` ``. A token cannot
survive that: `rgb(var(--accent-rgb) / 0.2)55` is not a valid `<color>`, so the browser drops
the entire declaration silently, with nothing in the console. That was live at 24 call sites
across four files.

**Not for SVG presentation attributes.** `var()` is not substituted inside `fill=`/`stroke=`.
Set `color` on an ancestor and inherit `currentColor` instead.


The shared logic layer. **Before writing new logic, check here — these helpers are the
single source of truth for their concern, and several encode invariants you'd otherwise get
wrong.** Utils live in [`app/utils/`](../app/utils/); **most** have a matching test in
`app/utils/__tests__/` (a few — `revalidate`, `native`, `firebaseAdmin`,
`interface`, `Provider` — do not).

---

## `app/utils/` — reusable helpers

### Search & text
- **`normalizeText(s)`** ([normalizeText.ts](../app/utils/normalizeText.ts)) — accent- and
  case-insensitive folding (NFD → strip combining diacritics → lowercase). `"Adoración"` →
  `"adoracion"`. Does **not** strip punctuation/whitespace. Use for all Spanish search matching.
- **`slugifyAuthor(name)`** ([slugifyAuthor.mjs](../app/utils/slugifyAuthor.mjs)) — `.mjs`,
  shared with build scripts. Diacritic-strip + lowercase + slugify (non-alnum → `-`), cap 96.
  **Distinct from `normalizeText`** (that one doesn't slugify).
- **`splitSongTitle(title)`** ([songTitle.ts](../app/utils/songTitle.ts)) — neutral. `{ main, original }`:
  a title that ENDS in one parenthetical («Cordero y León (Lion and the Lamb)») splits into the name
  the hero paints large and the original the authors' line carries after a «·» (ADR-0070, Canción);
  a parenthetical that does not close the title, or a title that is only one, stays whole with
  `original: null`. Only the song hero calls it — the library, the setlists and the `<title>` keep the
  stored title.
- **`formatClock(seconds)`** ([formatClock.ts](../app/utils/formatClock.ts)) — `m:ss`, «0:00» for
  null / NaN / negative. The ONE clock format: `AudioTransport`'s readout and the loaded mix row's
  «1:42 / 4:36».

### Notifications & targeting
- **`assignedMemberRefsQuery(roleFilter)`**, **`addedAssignees(prev, next)`**,
  **`setlistRecipientIds(members, assignedIds)`**, **`tomorrowDateStr(tz, now?)`**
  ([notifyTargets.ts](../app/utils/notifyTargets.ts)) — the notification targeting layer.
  `assignedMemberRefsQuery` builds the GROQ covering all **five seats** (unique member ids);
  `roleFilter` is a **trusted code-owned** predicate — never pass user input. `setlistRecipientIds`
  treats an unset `setlist` pref as `"all"` (opted-in).
- **`sendPush(memberIds, category, payload)`** ([push.ts](../app/utils/push.ts)) — FCM multicast,
  filtered by per-category `notifPrefs`, **self-healing** (prunes dead tokens). Never throws.
  Categories: `assignments`/`setlist`/`proposals`/`reminders`. Since N-P1 (2026-12-09) it also sends to
  the native app's devices: active members only, a device only while its grant is live on this origin
  (`judgeNativeDevices`, pure), Production only, FCM bounded at 10 s, one `[push]` log line per send.
  **`sendTestPush(memberId)`** is «Probar notificación»: the same path, the caller's own native devices,
  no preference filter. `docs/NOTIFICATIONS.md` «Native push» lists every push and its audience.
- **`registerPushDevice`/`unregisterPushDevice`/`prunePushDevices`/`readPushDevices`**
  ([appPushDeviceCommit.ts](../app/utils/appPushDeviceCommit.ts)) — the ONE writer (and fail-closed
  reader) of the private `appPushDevice.<sha256(token)>` documents (N-P1 D3); its doors are
  `appPushDeviceDoor.ts` and `appPushTestDoor.ts`.
- **`runPushBlock`/`pushBlockBound`** ([serviceMutationSideEffects.ts](../app/utils/serviceMutationSideEffects.ts))
  — every post-commit push block: one bound `min(8 s, 50 s − (now − committedAt))`, skipped under 2 s,
  always after the emails of the same moment (D12). `planSetlistPush`/`setlistPushAudience` (the two
  setlist pushes, D9), `assignmentPushPayload` (one per member per write), `registerApprovalPushes`
  ([approvalPush.ts](../app/utils/approvalPush.ts), the approval's folded push),
  `notifyServiceTeamMessage` ([serviceThreadNotify.ts](../app/utils/serviceThreadNotify.ts), «Mensaje del
  pastor»/«para el equipo» to the team), `runReminderPushStep` ([reminderPushStep.ts](../app/utils/reminderPushStep.ts),
  the daily cron's one push step after its emails) and `runFlushPushStage`
  ([outboxFlushPush.ts](../app/utils/outboxFlushPush.ts), the sweep's stage 9: removed/moved people,
  the admins' «Cambió el equipo», key-only setlist changes) — reuse these; never a bare `sendPush` after a commit.
- **`sendEmail({to, subject, html})`** ([email.ts](../app/utils/email.ts)) — low-level transport:
  SMTP (preferred, pooled single connection) or Resend fallback. **No-ops if neither is
  configured** (feature stays inert). `EMAIL_FROM` required.
- **assignment emails** ([assignmentEmail.ts](../app/utils/assignmentEmail.ts)) —
  `getAllowlist`/`isEmailAllowed` (default `"*"` = whole team), `wantsEmail` (opt-out: only
  explicit `false` = no), `buildAssignmentEmail`/`buildBatchAssignmentEmail` (Spanish HTML;
  batch collapses N services into one email), `sendAssignmentEmails`/`sendAssignmentEmailsBatch`,
  `appBaseUrl` (NEXTAUTH_URL → Vercel var → localhost). All best-effort. Honors `EMAIL_REDIRECT_TO`.
  A special is named by `serviceLabel` (below), no longer «Servicio especial 3 oct»; a weekend
  keeps its own `SERVICE_LABEL` + date. A batch lists same-day specials in clock order.
- **`serviceLabel`/`serviceIdentity`/`formatServiceDate`**
  ([emailServiceLabel.ts](../app/utils/emailServiceLabel.ts)) — names a special in every
  notification email (outbox, publish, «Nueva propuesta»), «Sábado 3 oct · CAMP - Set 2 · 09:00»
  (name and time from `service_name`/`time`; «Servicio especial» when the name is unreadable),
  and every outbox header's date («Sábado 3 oct»). Plain text — callers escape it. Neutral.
- **`notifyProposalSubmitted(...)`**, **`buildProposalEmail(...)`**
  ([proposalNotify.ts](../app/utils/proposalNotify.ts)) — on proposal submit, fans out push to
  admins + co-leads and email to admins. The admin email includes the proposed setlist (same
  table as "Setlist listo", no Mov. column) and lead notes when present; push stays one-line.
- **`sendLeadSongReminders()`**, **`planLeadReminders(...)`**, **`buildLeadSongReminderEmail(...)`**,
  **`leadReminderWindow(...)`**, **`reminderStateOf(...)`**
  ([leadSongReminder.ts](../app/utils/leadSongReminder.ts)) — the Sunday «Te toca dirigir» email to
  the coming week's leads, run only by the daily cron (ADR-0080); `sweepOptionsAfterReminders`
  derates that cron's sweep deadline by the time it spent (`null` = skip it); `pushTargetsOf` picks the push audience.
- **`sendServiceEveReminders(day, { spentMs })`**, **`planServiceEveEmails(...)`**,
  **`buildServiceEveEmail(...)`**, **`SERVICE_EVE_QUERY`**
  ([serviceEveReminder.ts](../app/utils/serviceEveReminder.ts)) — the «Sirves mañana» email the
  evening before a service, run only by the daily cron (ADR-0080, addendum of 2026-11-19): the same
  five seats as the push, one email per person per day, gated by «Nuevas asignaciones».
- **`notifyLeadsAboutServiceMessage(...)`**, **`buildServiceThreadEmail(...)`**
  ([serviceThreadNotify.ts](../app/utils/serviceThreadNotify.ts)) — an admin's message from a service
  card (ADR-0065): push AND email to that service's Lead seat, never the author; «Mensaje del
  pastor» wording when `pastor`; email gated like `proposalNotify`'s (`emailProposals`, allowlist,
  `EMAIL_REDIRECT_TO`).
  A special is named by `serviceLabel` from the canonical role the notify already reads
  («Nueva propuesta — Sábado 3 oct · CAMP - Set 2 · 09:00», no longer «Especial 3 oct»); a
  weekend keeps «Domingo 5 jul». Every step swallowed so a notify never fails the write.
- **`firebaseAdmin.getMessaging()`** ([firebaseAdmin.ts](../app/utils/firebaseAdmin.ts)) — lazy
  singleton FCM init from `FIREBASE_SERVICE_ACCOUNT`.

### Caching
- **`revalidateServiceViews()`**, **`revalidateSongViews()`** ([revalidate.ts](../app/utils/revalidate.ts))
  — call after mutations or ISR pages stay stale. See [ARCHITECTURE §5](ARCHITECTURE.md#5-rendering--caching-model).

### Setlists & participation
- **`buildRuns(items)`**, **`normalizeMedleyTags(items, newTag)`** ([medley.ts](../app/utils/medley.ts))
  — medley grouping (positional/adjacency-based). Re-normalize after any reorder/remove.
- **`computeParticipation(roles)`** ([computeParticipation.ts](../app/utils/computeParticipation.ts))
  — per-member tally. Vocals counted per occurrence (Sun/Sat split); instruments/FOH counted as
  distinct **weeks** (Saturday normalized to the following Sunday). **Skips `special_role`.**
- **`summarizeUnfilledSeats(seats)`** ([unfilledSeats.ts](../app/utils/unfilledSeats.ts)) — parses
  solver `unfilled_seats` strings ("W2 Sunday Sun.Choir #2") into Spanish short-staffing labels,
  sorted by degradation severity (Lead → BGV → Choir).
- **`songSections(post, historyCount)`** ([songSections.ts](../app/utils/songSections.ts)) —
  which of the five sections a song page paints (audio / tutoriales / referencia / letra /
  historial), in page order. One list decides three things: whether `SectionNav` renders
  (more than one), which `<section>`s render, and whether the "aún no tiene contenido" state
  does (none). **Count lengths, never truthiness** — `post.body` is an array, so `!![]` is
  true, and `[]` is exactly what clearing the "Letra" field stores.
- **`transposeKey`, `transposeChord(chord, semitones, soundingKey)`, `transposeBracket`, `isChordBracket`, `sameKey`, `keyRootAt`, `rootIndex`,
  `semitonesBetween`, `capoSuggestion`, `isChordPro`** ([transpose.ts](../app/utils/transpose.ts)) — moving
  chords and keys, in a neutral module with no imports. A moved chord is SPELLED by the key that sounds
  (ADR-0101): `G♯m` in E, `D♭` in A♭, and the bass from the chord above it (`A/C♯`, also in F). Always pass
  the sounding key; without one each pitch takes its single name from `DISPLAY_NOTES`. At rest nothing is
  renamed. A chart's bracket goes through `transposeBracket`: it moves when one of its pieces is a
  chord and every other is one too or stands beside one («G D x2», «Am - G», «G | D», «D (add9)»), so «Coro»,
  «G Coro», «Final» or «x2» never do; `♭` and `♯` are read as typed. `sameKey` compares by pitch, so `C#` and `Db` are one key. The iPhone's `Transpose`
  (`API/Songs.swift`) and Android's (`core/Songs.kt`) are copies: the table in `transpose.test.ts` is
  repeated in theirs, so change the three together.
- **`formatKey(key)`, `formatChord(chord)`** ([formatKey.ts](../app/utils/formatKey.ts)) — how a key and a
  chord are SHOWN: `B♭`, `C♯m7♭5`. A key by the name it goes by: stored `C#` reads `D♭`, `Abm` reads `G♯m`,
  `Gb` reads `F♯`. Display only; what is stored and compared stays as it was typed. `spokenKey(key)` is the same
  name in words, for a label a screen reader reads: «si bemol».
- **`openingChart(charts, serviceKey)`, `songSeat({…})`, `parseKeyParam(raw)`, `songPageHref(slug, key?)`**
  ([songOpening.ts](../app/utils/songOpening.ts)) — which chart a song opens on, and in which key,
  when it is opened from a service: the version WRITTEN in that key (enharmonics equal), else the
  first ChordPro one transposed, else as written. The reference rule the native apps port.
- **`songReading.ts` + `useSongReading.ts`** ([songReading.ts](../app/utils/songReading.ts)) — how THIS
  device reads a song: the size of its lyrics and chords (six steps shared with the native apps,
  0.9 to 1.75) and whether the chords show. The size is `--song-text` on `<html>` and hidden chords
  are `data-song-chords="off"`, both set by `SONG_READING_SCRIPT` before the first paint (client
  layout), so nothing jumps at hydration. The control is `song/SongTextSize` («A−»/«A+»).
- **`sectionAt(tops, line, atEnd)`** (`app/utils/sectionAt.ts`) [N]: which part of a page is being read, for the menu over
  it: the last that starts above the line, and the last of all at the end of the page. **`songParts(text)`**
  (`app/utils/songParts.ts`) [N]: the parts of a song's words with their first line, a chorus that comes back as
  «Coro (2)»; none under two. Both have copies in the apps (`API/SongParts.swift`, `core/SongParts.kt`) with the same
  tables of cases: a change goes to the three.
- **`tempoPeriodMs(bpm)`, `beatsPerBar(timeSig)`, `autoscrollPxPerSecond(heightPx, lines, bpm)`,
  `countLyricLines(text)`** ([practice.ts](../app/utils/practice.ts)) — practice-mode maths for
  the song page's tempo pill and autoscroll: `tempoPeriodMs` is the CSS `--tempo-period` for one
  beat, falling back to `DEFAULT_BPM` (80) on a falsy/non-positive bpm; `beatsPerBar` is the
  numerator of a written compás (`"6/8"` → 6) and falls back to 4 on anything it cannot parse,
  which is what tells the metronome where the accent goes; `autoscrollPxPerSecond`
  clamps to `[AUTOSCROLL_MIN, AUTOSCROLL_MAX]` (8–160 px/s); `countLyricLines` counts non-blank,
  non-heading (`# `) lines. Tested in `app/utils/__tests__/practice.test.ts`.
- **`isWorshipNightFormat`, `isWorshipNight`, `WORSHIP_NIGHT_FORMAT`**
  ([serviceFormat.ts](../app/utils/serviceFormat.ts)) — the ONE definition of a special's
  `format`; neutral, so both server writers and client components share it (ADR-0036).
- **`leadSeatIds`, `songItemLeadIds`, `validateSongLeads`, `carryOverSongLeads`,
  `unassignedLeads`, `leadRosterOf`, `formatLeadNames`, `sortedLeadIds`, `SONG_LEADS_MAX`**
  ([songLeads.ts](../app/utils/songLeads.ts)) — the ONE set of rules for who may lead a
  worship night's song, shared by the setlist writer, proposal approval, the setlist editor,
  the member cards and the outbox snapshot. `validateSongLeads` refuses the setlist PUT's
  `leadIds`; `carryOverSongLeads` filters (never refuses) a proposal approval's carried-over
  leaders to the current Lead; `sortedLeadIds` is the one snapshot-id normalizer shared by
  the outbox queue and flush sides.

### Year in review («Tu año» and «El equipo en el año», 2026-12-14)
- **`teamYear(input)`, `memberYears(input)`, `memberYear(input, person)`, `countedServices`,
  `longestWeekStreak`, `breakdownWords`, `shareText`** ([yearInReview.ts](../app/utils/yearInReview.ts))
  — PURE counts for both pages. A service is one published role document dated in the year and on or
  before today; two seats on one service are one service; seat counts are one per person per category
  per service; the team's songs are every setlist of the year, a member's only those of the services
  they served; month ties go to the earlier month. Weeks group through `serviceWeekKey`.
- **`readYearInput(year, today)`, `yearInputFrom(raw, year, today)`, `cdmxToday(now)`**
  ([yearInReviewRead.ts](../app/utils/yearInReviewRead.ts), server-only) — ONE published read of the
  year's roles and weekend setlists; `yearInputFrom` is the pure mapping (BGVs and Chorus → «Voces»,
  newest setlist per type and week).
- **`teamAppFacts(rows, today)`, `waitWords(min)`** ([yearInReviewApp.ts](../app/utils/yearInReviewApp.ts))
  — the team card's «La app» facts from `readMemberActivity`'s rows (no new private read).
- **`MemberYearCards`** (neutral; `preview` hides the share button), **`TeamYearView`** [C],
  **`ShareYearButton`** [C] (`app/components/yearInReview/`). Both pages gate on `rolloutAllows`
  (`yearInReviewTeam` at `admins` since 2026-12-15, `yearInReviewMember` at `superAdmin` until Frank
  opens it); `TeamYearView` leaves out «Ver a cada persona» when `members` is empty, which it is for
  anyone `yearInReviewMember` does not reach.
  Tested in `app/utils/__tests__/yearInReview.test.ts`.
- **`presentAppYearSummary(team, app)`, `readAppYearSummary(session)`**
  ([appYearSummaryDoor.ts](../app/utils/appYearSummaryDoor.ts), server-only) — the iPhone's team summary
  (2026-12-15): the same `teamYear` and `teamAppFacts`, turned into the app's body with the Spanish words
  built here and 16-hex digests for songs and people. Gated on `yearInReviewTeam` like the page. Tested in
  `app/utils/__tests__/appYearSummaryDoor.test.ts`, which also writes `native/contract/year-summary-bodies.json`.

### Solver fairness history (MCP P2, cut over 2026-09-28 — ADR-0042)
- **`historyWindow(target)`, `DERIVED_HISTORY_ROLE_KEYS`, `deriveSolverHistory({ target, roles,
  members })`** ([solverHistory.ts](../app/utils/solverHistory.ts)) — the ONE derivation:
  three calendar months before `target`, oldest first (empty entries allowed), summed from
  **stored** seats on canonical `sunday_role`/`saturday_role` documents (a `special_role`
  never counts, ADR-0010 Decision 3). Neutral module, no imports beyond a type-only pull from
  `plannerModel.ts` and `serviceReadSelect.ts`'s `indexUniqueByKey`/`serviceDayKey` — a source
  scan pins that. Returns `{ entries, months, diagnostics }`: `diagnostics` reports (never
  silently drops) two in-window documents that target one `type:day` — whatever their seats —
  plus, only when a **counted** window seat is affected, a dangling seat reference, an unnamed
  member, and two members sharing one name. That last one, `duplicateNames[].memberIds`, can
  include the id of a member seated NOWHERE in the window — only their `member_name` collided
  with a member who was counted — so a consumer only ever sees that other member's id, never
  their name, on the strength of a name collision alone. `historyEntryFromDrafts` (`plannerModel.ts`) is the
  pre-existing, per-browser equivalent this is proven equal to (R12); it still feeds the
  dual-write (below) and is deleted at the dual-write stop point (D3).
- **`SolverHistoryResult`, `SolverHistoryEvidence`, …** ([solverHistoryTypes.ts](../app/utils/solverHistoryTypes.ts))
  — neutral, type-only exports shared by the loader and its evidence, kept out of
  `solverHistory.ts` so that module's source never has to name `published`.
- **`storedRoleCreatePayload`, `documentEvidence`, `outOfWindowReceiptRoleIds`,
  `buildSolverHistoryEvidence`** ([solverHistoryEvidence.ts](../app/utils/solverHistoryEvidence.ts),
  `server-only`, pure) — the R11 diff gate's evidence: rebuilds each stored role's creation
  payload and compares its fingerprint under both `published` values against the matching
  `roleCreationReceipt`, so a diff can tell "unchanged since creation" from "cannot be proven."
- **`loadSolverHistory(target, { evidence? })`, `SolverHistoryUnavailableError`**
  ([solverHistoryRead.ts](../app/utils/solverHistoryRead.ts), `server-only`) — the ONE
  server-callable builder (R8): reads through `operationalClient` **directly** (never a
  passed-in client, which the audit could not see), runs the window's role and member reads in
  parallel, derives, and optionally attaches the evidence above. **Never returns empty entries
  on a failed read** — it throws a fixed, Sanity-text-free error instead, so a transient read
  failure can never be mistaken for "this month has no history." This is what
  `GET /api/admin/solver-history` calls (see [API_REFERENCE.md](API_REFERENCE.md#solver)), and
  what P4's `solve_month` would call directly (bearer auth, never the admin route) if history is
  ever sent again — P4 is blocked on a v3 re-baseline (ADR-0056). **Since 2026-09-30 Auto sends
  no history** (`SOLVER_SENDS_HISTORY = false`, ADR-0046). With the switch back on, the planner's
  history is derived for the target month at solve time, never read from `localStorage` and never cached across a solve — the display's
  copy is for drawing only.
- **`canonicalWeekendRolesInRangeQuery`, `canonicalMemberNamesQuery`,
  `weekendRoleCreationReceiptsQuery`, `ROLE_CREATION_RECEIPT_EVIDENCE_PROJECTION`** (additions
  to [serviceReadQueries.ts](../app/utils/serviceReadQueries.ts)) — the three **new** read
  builders. `loadSolverHistory` also calls the pre-existing `canonicalRolesByIdsQuery` in
  evidence mode, for the "moved out of the month" arm. **No `published` filter on any of the
  three new ones** — a prior month's drafts
  must count toward fairness (R3) — which is why they carry no `MAY_SEE_DRAFTS` change: the
  file is already exempt. Purely additive; every prior export is byte-identical.
- **`SOLVER_HISTORY_SOURCE: "local" | "derived"`**
  ([solverHistorySource.ts](../app/components/admin/solverHistorySource.ts)) — the
  deployment-wide cutover switch, one constant in every bundle, now **`"derived"`** (Delivery 2:
  Frank's Gate C decision, 2026-09-28). Flipping it back to `"local"` is the rollback, through
  the normal pipeline, until D3 deletes the local path and the switch module.
- **`fetchDerivedHistory(year, month, signal?)`**
  ([derivedHistoryClient.ts](../app/components/admin/derivedHistoryClient.ts)) — a checked,
  never-throwing client for the route above: validates the response has exactly three entries
  matching `historyWindow`, resolves `{ ok: false }` on any failure (including an aborted
  signal), and is what a hung route cannot leave pending.
- **`useDerivedSolverHistory(year, month, enabled)`**
  ([useDerivedSolverHistory.ts](../app/components/admin/useDerivedSolverHistory.ts),
  `"use client"`) — the display-side load behind the switch: `idle` (switch is `"local"`, the
  rollback value) / `loading` / `ready{data}` / `error`, plus `reload`. Keyed by `(year, month)` with an
  `AbortController`, a request counter and a result stored with its own key, so a month switch
  reads `loading` on the very render that switches rather than showing stale data.
- **`appendLocalHistoryEntry`** (module-level in `MonthGenerator.tsx`, beside `HISTORY_KEY`) —
  the shipped (derived) mode's dual-write: `handleConfirm` calls this instead of
  `saveHistoryEntry`, so the browser key is still WRITTEN (the rollback target) but never read. It reads
  `localStorage` **fresh**, merges the new entry into what is already there, and never touches
  the `solverHistory` React state — which in derived mode stays `[]` for the life of the mount
  (the load effect that hydrates it from `localStorage` returns early on the switch), never a
  mirror of the derived entries. Those live in `useDerivedSolverHistory`'s own state instead.
  R15 requires the rollback target to be built from `localStorage`'s own contents, never from
  `solverHistory`, which is why `saveHistoryEntry`/`removeHistoryEntry` — the local-mode
  writers — both also open with `if (SOLVER_HISTORY_SOURCE !== "local") return;`: neither is
  reachable from derived mode's UI, but either would stamp `HISTORY_KEY` back to `[]` or
  a strict subset of it if it ran against that always-empty state.
- The diff tool that consumes all of the above — `scripts/solver-history-diff.ts` +
  `scripts/lib/solverHistoryDiff.ts` (the pure R11 classifier) — is documented in
  [SOLVER_AND_INFRA.md §3](SOLVER_AND_INFRA.md#3-scripts--one-off-migrations-imports--ops), not
  here, because it is tooling Frank runs by hand, never app code.

**The switch is `"derived"`.** The planner (`MonthGenerator`, `LeadPoolHistoryPanel`,
`PlannerGrid`'s Historial diagnostics) runs on the derived history; the pre-cutover per-browser
paths stay compiled, and tested (`MonthGenerator.create.test.tsx` pins `"local"`), only as the
rollback until D3 deletes them. The Historial chips are **read-only** — the derivation is a
fact about the stored services, so there is no manual month exclusion (no ×); an empty month
reads «· sin servicios». See [ADR-0042](adr/0042-the-fairness-history-is-derived-from-stored-services.md).

### Fairness toggle (solver v3 C1)

- **`COUNTS_FOR_FAIRNESS_GROQ`, `countsForFairnessDefault(roleType)`, `countsForFairness(doc)`**
  ([countsForFairness.ts](../app/utils/countsForFairness.ts)) — the ONE read rule for a role's
  «Cuenta para equidad»: the GROQ fragment (a plain quoted string, never a template literal —
  `draftGatingCoverage` scans those), its TypeScript twin and the type default (weekends
  count, specials do not). Neutral, no imports; no other file spells the fragment or the
  default (`countsForFairness.test.ts` evaluates both with `groq-js` and sweeps `app/` and
  `sanity/` for a second spelling). `ROLE_PROJECTION` does not carry the field.
- **`SOLVER_ENGINE: "v2" | "v3"`** ([solverEngine.ts](../app/components/admin/solverEngine.ts)) —
  the engine constant and nothing else (parent A1), `"v3"` since the C7 cutover (`"v2"` is the
  rollback, ADR-0056); neutral, no imports, pinned by `solverEngine.test.ts`. C2's
  effective-engine resolver (`resolveSolverEngine`) lives apart, in
  `app/utils/solverDeployment.ts`.
- **`fairnessToggleModel.ts`** ([source](../app/components/admin/fairnessToggleModel.ts)) — the
  four copy strings, the past-month rule (`isPastServiceMonth`, CDMX via `serviceTodayIso`)
  and the effective-value helpers every surface and every request body go through
  (`effectiveCreateCounts`, `applyCreateCountsEdits`, `effectiveStoredCounts`,
  `effectiveColumnCounts`, `isFairnessColumnPast`). Each takes `todayIso` (default: now), so
  the rule is evaluated at render and again at body build.
- **`isNoticeNeutralEdit`** (in [serviceMutationSideEffects.ts](../app/utils/serviceMutationSideEffects.ts))
  — the toggle-only PATCH predicate; see [NOTIFICATIONS](NOTIFICATIONS.md#a-toggle-only-patch-queues-nothing-solver-v3-c1).

### Solver rule set — «Mes por medio» and exact counts (solver v3 C3, ADR-0049)
- **`SOLVER_CONFIG_VERSION`, `exactCapOverlaps(config)`, `SUNDAY_CADENCE_VALUES`/`FAIRNESS_VALUES`/`CAP_OPS`**
  ([solverConfigWriteRequest.ts](../app/utils/solverConfigWriteRequest.ts), neutral) — the rules
  POST refuses any other `configVersion`; `exactCapOverlaps` is the ONE check that a person has at
  most one `==` count per role key, run by the parser, the rule form, the panel and the client's
  refusal mapping. `parseSolverConfigWrite`/`solverConfigFields`/`solverConfigFromDocument` are the
  only way any writer sets or restores a rule value.
- **`rulePeopleToNames(doc, roster)` / `rulePeopleToIds(config, stored, roster, setMarker?)`**
  (`solverConfigWriteRequest.ts`, neutral; ADR-0092) — the ONLY translation between stored rule people
  (member ids once `personTokens: "id"`) and the names every reader, form and MCP tool works on. The
  roster is always `rulePeopleRosterQuery()` (`serviceReadQueries.ts`). `solverConfigGetBody(doc, roster)`
  (`solverConfigRead.ts`) is the read boundary; `prepareSolverConfigWrite`/`writeSolverConfig`/
  `losslessRules` (`app/utils/solverConfigWrite.ts`, no `server-only`) the one write core, imported only
  by `solverConfigCommit.ts` and `scripts/lib/rekeySolverRulePeople.ts` (the migration's core).
- **`instrumentRules.ts`** ([app/components/admin/instrumentRules.ts](../app/components/admin/instrumentRules.ts),
  pure; ADR-0103) — the lookups for an instrument's rule on a weekend day: `instrumentRuleFor`,
  `instrumentSeatsFor`, `INSTRUMENT_SEATS_MIN`/`MAX`, `isEmptyInstrumentRule`, and `instrumentRuleWarnings` (what
  the rule asks for that the people cannot give; the form, the card and the chat print it).
  `InstrumentRuleForm.tsx` is its form in Reglas. The words are `instrumentSentence` and its siblings in
  `ruleCopy.ts`.
- **`ruleCopy.ts`** ([app/components/admin/ruleCopy.ts](../app/components/admin/ruleCopy.ts), pure;
  diseño para admins bloque 2, 2026-10-22) — the ONE Spanish wording of a rule: `restrictionChips`
  (one chip per clause of a person restriction, with its tone and the notation it replaced),
  `exclusionSentence`/`weekSentence`/`capSentence`/`capSubject`/`CAP_OP_WORD`, `conflictSentence`/
  `presenceSentence` (sentences in parts, connectives dimmed), `restrictionText` (a person rule as one
  line, «Vane: Nunca en sábado», for the MCP and the rename lines) and `patternLabel`/`patternPill` (the
  forms' pickers). The rules card, its forms, `EXACT_ROLE_LABEL` and the MCP's `get_solver_rules`
  all read it, so a rule reads the same on `/admin` and in the chat. The notation stays on every
  chip's `title` and behind «Mostrar notación del solver», because the solver's notices and the v3
  rule table still name a rule by `capCardLabel` (`v3RuleIds.ts`, unchanged). Display only: the
  writer (`solverConfigWriteRequest.ts`) and the v3 request (`v3Rules.ts`) never read it. A
  «Holgura N» renders struck through with «quitar» (an on-screen edit, saved only by «Guardar
  reglas»), and the form offers «Holgura» only on a card that already carries one.
- **`resolveRulePersonId`, `cadenceMembers`, `cadenceOutsideSundayPool`, `RosterMember`**
  ([sundayCadence.ts](../app/utils/sundayCadence.ts), neutral) — exactly one worship member per
  rule name or a named refusal (`unresolved`/`ambiguous`), over the unfiltered roster minus
  non-worship members (the functions apply `normalizeMinistries` themselves). v2 keeps its
  first-match `resolveToMemberName`. Copy: `CADENCE_OUTSIDE_HEADING`,
  `CADENCE_OUTSIDE_SENTENCE` (C3's v2-only `CADENCE_V2_NOTE` went at the cutover, ADR-0056; a
  flip-back restores it).
- **`v2View(config)`** ([plannerModel.ts](../app/components/admin/plannerModel.ts)) — the config
  v2 sees: `sundayCadence` stripped and cadence-only restrictions removed; applied in
  `solverPools` and `isExcludedFromLead`. `cadenceV2Inert.test.ts` is the guard.

### Fairness ledger and the eligibility record (solver v3 C2, ADR-0050)
- **`computeFairnessLedger`, `keepVoiceSeats`, `cadenceStates`** ([fairnessLedger.ts](../app/utils/fairnessLedger.ts), neutral) —
  the ONE TypeScript definition of F2–F7 and X1: the record-free seat step (duplicate weekend
  targets dropped, uncounted services out, one kept seat per person per service), populations,
  presence sub-lines, set-asides and the floor seat, in exact BigInt rationals rounded once.
  `fixtures/fairness/golden.json` is its contract with the v3 solver (C5): both suites assert it.
  `balanceStart` cuts every balance at a month (ADR-0055); **`FAIRNESS_BALANCE_START`**
  ([fairnessVocabulary.ts](../app/utils/fairnessVocabulary.ts), `"2026-11"`) is the ONE value, passed
  only by the ledger GET's reader, and **`countsTowardBalance`** the ONE boundary rule (the ledger and
  the panel's chips both read it).
- **`formatFairnessTenths`, `saldoWords`** ([fairnessFormat.ts](../app/utils/fairnessFormat.ts)) — the ONLY
  fairness-figure formatter: one decimal from a tenths figure computed from the exact value, never
  from hundredths (a sweep refuses code that divides a figure by 10 or 100).
- **`resolveMonthEligibility`** ([fairnessEligibility.ts](../app/utils/fairnessEligibility.ts), neutral,
  client-callable) — the ONE v3 eligibility resolver: on-screen rules and members → one month's
  record body, or a named refusal; an `ok` body always passes the validator (RES-8).
- **`rolesOfPatternV3`** ([plannerModel.ts](../app/components/admin/plannerModel.ts)) and
  **`capValueForMonth`** ([serviceRuleContext.ts](../app/components/admin/serviceRuleContext.ts)) — the
  ONE v3 six-key pattern map (equal to `rolesOfPattern` on v2's five keys, plus `Sat.Choir`;
  `patternRolesV3Sync.test.ts`) and the ONE per-month count resolution over `resolvedCapValue`.
  `memberFitsRoleKey` (plannerModel) is the one Tipo-fits-role predicate.
- **`seatsClash`** ([seatModel.ts](../app/components/admin/seatModel.ts)) — the ONE answer to «may one
  person hold both seats on one service»: same category never; voz + instrumento only for a member
  marked «Canta y toca a la vez» (`singsAndPlays`); FOH beside either, yes. `rankCandidates`' C2 is
  built on it (picker, drag gate, both fillers, the v3 pre-fill, the MCP judges) and `PlannerGrid`'s ⚠
  reads it (ADR-0078), both through `clashingPairs` (every clashing pair of one member's seats).
  `SINGS_AND_PLAYS_HINT` is the ONE wording of the way out (C2's `clashReason` and the server's sentence).
- **`seatClashGuard.ts`** ([source](../app/utils/seatClashGuard.ts), pure) — the server half of
  ADR-0078: `addedSeatClashes(before, after, marked)` (the pairs a write ADDS; `before = null` for a
  create), `seatClashSentence` (the ONE Spanish sentence), `seatClashErrorDetails` (the writers' 400
  detail), `seatClashSentencesOf` (every client's reader of that detail — sentences only, never ids),
  `memberDisplayName` and `clashInputsOf`. The four seat writers call it; `draftSeatClashSentences`
  (`monthDraftCreate.ts`) runs it on a confirm's drafts, on the exact body the server receives.
- **`roleSeats.ts`** ([source](../app/utils/roleSeats.ts), pure, client-safe) — `normalizeSeats` and
  `NormalizedSeats`, the server's reading of a request's five seat paths (re-exported by
  `roleWriteRequest.ts`, which reaches `node:crypto` and must stay out of client bundles). The
  planner's confirm pre-check imports it from here; `roleSeatsClientSafe.test.ts` bundles the client
  entry points for the browser and fails on any Node built-in.
- **`fairnessMonthWriteRequest.ts`** ([source](../app/utils/fairnessMonthWriteRequest.ts), neutral, never
  client-imported) — the record's id and keys, `validateFairnessMonthWrite`, `contentHashOfWrite` /
  `contentHashOfStored`, `parseStoredFairnessMonth` (the ONE record-schema check), `decideFairnessMonth`
  and `executeFairnessMonthWrites` — the ONLY mutation path of `fairnessMonth` (clients injected;
  callers pinned over `app/` and `scripts/`; a site of the audit's executor rule).
- **`resolveSolverEngine`, `fairnessRecordEnvironment`** ([solverDeployment.ts](../app/utils/solverDeployment.ts)) —
  the ONE reader of `OWT_SOLVER_ENGINE` and the record's `environment` stamp; never imported by a
  client module.
- **`FairnessPreviewPanel`** ([source](../app/components/admin/FairnessPreviewPanel.tsx)) with its
  view-model [fairnessPreviewModel.ts](../app/components/admin/fairnessPreviewModel.ts) — the read-only
  «Equidad · vista previa» beside «sin Lead en …», loading on first open, and «Registrar» (v3 only).

### Dates & schedule
- **`daysUntil(dateStr, now?)`**, **`formatCountdown(days)`** ([daysUntil.ts](../app/utils/daysUntil.ts))
  — the service countdown, in a neutral module with no imports/hooks so a Server Component may
  call it. `daysUntil` pins "today" to America/Mexico_City (`toLocaleDateString("sv", …)`), not
  the runtime's local date — Vercel is UTC, so reading the bare local date would misreport the
  team's evening as still a day away. `formatCountdown` reads a negative diff as "Hace N días"
  rather than "En -N días". **`serviceCountdown(dateStr, time, now?)`** is the same label plus the day
  itself: «Empieza en 2 h», «Empieza en 1 h 25 min», «Empieza en 40 min», «En curso» for two hours from the
  start, then «Hoy» (also with no usable time). It compares minutes of the CDMX day and never joins the
  time to the date. Drawn by **`ServiceCountdown`** / `useServiceCountdown`
  (`app/components/service/ServiceCountdown.tsx`), which refresh through **`useMinute()`**
  (`app/utils/useMinute.ts`): one timer for the page, stopped while the tab is hidden, `null` on the server
  and in the first client render so the HTML never disagrees. A card or row with its own `aria-label` keeps
  the day there («hoy»), so the refresh is never spoken. The navbar's `CueStrip` keeps «HOY»: its one line is
  a third of a phone wide. Consumers: `MeHeader`'s seat line (the countdown ends the sentence,
  lowercase, since the «millones» pass), `DayCard`'s header pill (`isNext` only — `/me`'s hero
  card omits it, since `MeHeader` already carries the countdown), `DayCardDisclosure`'s collapsed
  line, `AgendaView`'s rows and the calendar's day sheet.
- **`nextWeekends(todayIso, count)`**, **`weekendLabel(weekend)`** — **retired in F3
  (2026-09-12)**, deleted with `app/utils/weekends.ts` and `WeekendList.tsx`: the ten
  weekend pill rows they backed (R3, Fridays added F1) went with the pills. History
  only — the calendar (`AvailabilityGrid` on `/me/disponibilidad`) is now the one way
  to mark availability.
- **`seatLabel(doc)`**, **`nextSeatLine(assignments)`** ([myWeek.ts](../app/utils/myWeek.ts)) —
  the one line `/me`'s header leads with (R3). `seatLabel` is the page's old `myRoleLabel`
  (Lead · instrument · FOH: role · BGV · Coro, always in that order), now shared with the
  `.ics` event body so the two can no longer name a seat differently. `nextSeatLine` reduces
  to the EARLIEST `dateKey`, not `[0]` — the header is the page's one claim about what is
  next, so it re-derives rather than trusting the caller's sort. Both are neutral (no
  imports) because `app/(client)/me/page.tsx` is a Server Component and calls them directly
  (ADR-0028); `MeHeader` ("use client") only renders the result.
- **`MEMBER_AVAILABILITY_QUERY`, `MEMBER_PROFILE_QUERY`, `SERVICE_DATES_QUERY`, `horizon()`**
  ([queries.ts](../app/\(client\)/me/queries.ts)) — the three `/me` pages' shared reads (F3,
  2026-09-12). NEUTRAL (no `"use client"` and no import that pulls one in), so every Server
  Component under `app/(client)/me/**` may import AND CALL what is here (ADR-0028).
  `MEMBER_AVAILABILITY_QUERY` (`/me/disponibilidad`) carries `_rev` — LOAD-BEARING, the
  `ifRevisionId` precondition `PATCH /api/me/availability` requires. `MEMBER_PROFILE_QUERY`
  (`/me/ajustes`) carries no `_rev` — no profile write takes `ifRevisionId`, dropped in the
  Task 2 fix round. `SERVICE_DATES_QUERY` — every published service day in the horizon,
  deliberately not ministry-scoped: a kids volunteer marking a Saturday should still see the
  team has a service that day. `horizon()` — the CDMX `{ today, limit }` window (today → +365
  days) the calendar's twelve months need. One copy of each so a projection edit cannot drift
  between the pages that share it.
- **`MEMBER_TYPES`**, **`MEMBER_TYPE_LABEL`** ([memberTypes.ts](../app/utils/memberTypes.ts))
  — "Tipo" (`memberType`), the ONLY worship eligibility axis. Mirrors
  `sanity/schemas/worshipTeam.ts`'s `memberType.options.list` exactly, pinned by
  `memberTypes.test.ts`, which reads the schema source and checks both against it. This
  used to be three independent copies — `MeHeader`'s chip labels, `/admin`'s abbreviated
  table labels, and the admin PATCH route's write allowlist — with nothing to stop them
  drifting apart; `/admin` still keeps its own `TYPE_ABBR` (dense abbreviations for a
  table row, not a second source of the values or the full-word labels).

### Library (R1)
- **`plural.ts`** ([plural.ts](../app/utils/plural.ts)) — neutral. `plural(n, one, many)` → «1 canción» /
  «3 canciones»: the ONE Spanish count rule. The library's count line, its results line and the drawer's
  «Ver N canciones» spell their counts through it, and so do the admin command summary
  (`serviceCardModel`), the Inicio greeting, the agenda line, `DayCardDisclosure`, `ContentPanel` and
  `ServiceReadinessCard` — the inline «canción/canciones» spellings went with the Biblioteca pass.
- **`historyDate.ts`** ([historyDate.ts](../app/utils/historyDate.ts)) — neutral. `formatHistoryDate(week)` →
  «11 de octubre de 2026», the long Spanish day of a history row, pinned to local noon; the song page and
  `SongSheet` both import it, so the two surfaces can never disagree on locale or form. `ledByLine(names)` /
  `ledVerb(n)` → «Dirigió Gali», «Dirigieron Gali y Hans», or null with nobody recorded (the row then says
  only its date).
- **`libraryThemes(tags)`** (in `libraryIndex.ts`) — the themes: every tag that is not a Tipo and has at least
  one song. The drawer's chip cloud and the title line's «N temas» both derive from it.
- **`libraryIndex.ts`** ([libraryIndex.ts](../app/utils/libraryIndex.ts)) — pure `/biblioteca`
  logic, neutral (no React) so the Server Component page and the client index share one truth:
  **`recentSongs(posts, n = 8)`** (ADR-0088 part 2 — the shelf's songs: newest `_createdAt` first,
  a tie by title, a song with no date left out, the input never mutated),
  `parseLibraryParams`/`serializeLibraryParams` (the `?q=`/`?tag=`/`?author=`/`?key=` URL
  contract), `searchPosts` (≤2 chars → accent-folded substring with a per-word artist-prefix
  narrowing, prefix-first; 3+ chars → Fuse, prefix-first — the former `SongSearchList`
  algorithm, moved here with that one narrowing), `artistOf` (the legacy `author` string
  plus every `authors[].name`, joined — the ONE flat field both branches search, since Fuse's
  `getFn` reads only `path[0]` and a nested `authors.name` key would read nothing),
  `applyLibraryFilters` (query first when
  present since it carries a relevance order, filters first and A–Z last otherwise; the
  `?tag=` list holds two axes, Tipo and themes, and a song needs ANY chosen slug within an
  axis while the axes — Tipo, themes, artist, key — must ALL hold),
  `groupRowsByLetter` (THE letter rule, generic: rows, `nameOf`, `sortDir`; Biblioteca, Personas and Canciones all read it),
  `groupByLetter` (its `Post` form, sorted by `compareByTitle` within a letter), `compareByTitle`, `libraryKeys`, `TIPO_SLUGS`,
  `isTipoSlug` (which axis a tag slug belongs to).
- **`scheduleMonths.ts`** — pure `YYYY-MM` month arithmetic (leaf module, no clock/React/Sanity):
  `parseMonthParam`, `addMonths`, `monthBounds`, `monthLabel`, `windowMonths`, `windowBounds`,
  `monthRangeLabel`, `scheduleHref`, `MONTH_NAMES_ES`, `WINDOW_MONTHS=3`. Reads via `Date.UTC` for
  TZ stability.
- **`agenda.ts`** ([agenda.ts](../app/utils/agenda.ts)) — pure `/schedule` logic (R2, neutral, no
  React): **`findDuplicates(names)`** (moved here from `DayCard`, which still imports it) is the
  ONE same-section-repeat check, so `DayCard`'s ⚠ marks and the agenda's conflict count can never
  disagree; **`serviceConflicts(entry)`** sums it over voces/instrumentos/foh separately (a person
  seated in two different sections is not a conflict, only a repeat within one), with
  **`conflictLabel(n)`** as the one "N conflicto"/"N conflictos" plural rule the row's chip and its
  `aria-label` both read. `serviceTone`, **`TONE_RAIL`** (the tone → rail-colour map: the agenda's row rail and `DayCard`/`DayCardDisclosure`'s left edge, the card's ONE day-colour device — ADR-0059; since ADR-0088 the date leaf's weekday band is the second half of that one device, through **`SERVICE_TONE`** in [serviceToneStyle.ts](../app/utils/serviceToneStyle.ts) — the same three hues spelled as the `AudienceTone` a `DateTile` reads, plus `MINE_CHIP` and `COUNTDOWN_CHIP`, the head's two chips), `summarizeService`, `agendaRows` (ordering + month breaks
  + the summary/conflict fields, sorted Sábado → Domingo → especial within a date) back
  `AgendaView`; `mondayOf`/`addDays`/`weekStripDays`/`monthStripDays` are the day-strip's UTC date
  arithmetic (`monthStripDays` is unused by any component since the strip became week-only, but
  keeps its tests). **`myNameFromSession(user)`** (F1) is the ONE reader of `session.user.alias`/
  `.name` — `DayCard` calls it too, so the two surfaces can never disagree on who "you" is;
  **`mySeats(entry, myName)`** returns the seat labels a member holds in one service, in
  `DayCard`'s own order (Lead, BGVs, Coro, each instrument, each FOH seat), and
  **`seatSectionOf(entry, seat)`** (ADR-0088) says which team section one of those labels belongs to
  (`voces` / `banda` / `cabina`), so «Tú · Stream» wears the booth's glyph instead of the unknown-seat
  note — `mySeats` backs `AgendaView`'s
  `Tú · Lead, Keys` line and `weekStripDays`/`monthStripDays`'s optional `myName` argument, which
  flags `StripDay.mine` for the green dot (`DayDots mine`) in `DayStrip` and the month grid.
  **`serviceClock(entry)`** is the clock a row or sheet shows — `serviceStartTime` by the entry's kind
  (a weekend at the standing hour, a special at its own `time`, else none), so the agenda, `/me` and
  the `.ics` agree. **`calendarCounts(activeDays, todayStr, myName, viewMonth)`** (rolling: from today across the fetch; browsing: that month alone, past days included — the number sits under the month's name), **`dayTitle`** (the visible «Domingo 25 de octubre», no locale comma; the accessible names keep it) / **`calendarCountLine`**
  (the «millones» pass, 2026-10-24) feed `ScheduleHeader`'s line under the month — «8 servicios por
  venir · te toca en 3»: from today on in the rolling view, the whole window while browsing; the second
  part is `null` rather than «te toca en 0». `StripDay.tones`
  (one `Tone` per service, `activeDays` order) feeds `DayDots` and `StripDay.lit` (any service) makes the
  cell pressable — there is no single winning tone since ADR-0067; `DOW_SHORT` is the weekday vocabulary
  and **`dayCellLabel(day, entries)`** the one accessible name («sábado, 12 de septiembre, Sábado, te toca»)
  both calendar views give a cell. **Oasis Kids (2026-10-29):** an entry carrying `kids` (the four
  seats, `KidsDaySeat`) takes the neutral `kids` tone (ADR-0067 amendment), sorts after the day's
  worship services, runs at the Sunday hour, summarizes its filled seats («Enseñanza: Anel y Luis · …»),
  and `mySeats` reads its server-decided `mine` flags instead of comparing names.
- **`serviceLink.ts`** ([serviceLink.ts](../app/utils/serviceLink.ts), neutral, 2026-12-26) — the ONE address
  of a service, the same its push carries: `servicePath(roleId)` (`/?service=`), `kidsSundayPath(day)`
  (`/kids?d=`), `meetingPath` for a Jóvenes meeting; `entryPath(entry)` picks one for a calendar entry.
  `parseServiceParam` refuses a draft's id; `isPlainPress` tells a press meant for this page from a new-tab one.
  `serviceLinkRead.ts` finds a published service's day.
- **`adminNextStep.ts`** ([adminNextStep.ts](../app/utils/adminNextStep.ts), neutral, 2026-12-26) — the one
  sentence over Servicios: a draft in the next 14 days (that decides WHEN; the number is every draft still to
  come of its month, or of the two months), proposals waiting, an empty next month from the 15th, «Todo al día».
  This last one only with no draft of any date and nothing else pending on the screen (`otherPending`: conflicts,
  integrity); in between, null. Null too while a read it needs is missing; `ServicesPanel` also drops it when its
  oldest read passes `READ_MAX_AGE_MS` (10 min) and reads the board again. The apps' `AdminNextStep` follows the
  same order and words.
- **`useExpired(at, maxAge)`** · **`useTabVisible()`** ([useExpired.ts](../app/utils/useExpired.ts), client,
  2026-12-26) — whether something read at `at` is too old by now, looked at again when the tab returns; and whether
  the tab is the one in view.
- **`calendarMinistry.ts`** ([calendarMinistry.ts](../app/utils/calendarMinistry.ts), neutral — the
  `/schedule` Server Component calls it) — the Calendario's ministry filter (ADR-0075, 2026-10-29):
  `CalendarView` type `all | worship | kids | jovenes`, `parseCalendarView(value, extras)` (anything
  unknown, or a ministry the reader no longer has, is «Todos»), `calendarViewOptions(extras)` (Todos,
  Alabanza, then the reader's other ministries by registry name), `CALENDAR_VIEW_COOKIE`/
  `CALENDAR_VIEW_MAX_AGE` (the per-device memory), `filterActiveDays` (drops a day left empty),
  `entryMinistry`, `kidsActiveDay(row)` — a published `kidsSchedule` row as a calendar entry, `null`
  on a bad date — and `jovenesActiveDay(event)` (PR D) — a meeting from `readMinistryEvents` (member
  mode) as a calendar entry, «mine» from the server's flag.
- **`homeGreeting(services, user, myName, now?)`** ([homeGreeting.ts](../app/utils/homeGreeting.ts),
  neutral — the home Server Component calls it) — home's opening line since the Inicio redesign
  (2026-10-21): «Hola, Frank / Te toca el sábado / Lead con Gali · en 3 días · 5 canciones». Picks
  the EARLIEST upcoming service the member holds a seat in (`mySeats`, by date then a special's
  clock), not the hero; «hoy»/«mañana» replace the weekday; a co-lead is the one partner named.
  Nothing to serve → «Esta semana / Esta vez no te toca servir.». Since ADR-0070 a weekend's line
  carries the standing hour after the seat («Bajo · 11:00 · en 4 días · 6 canciones»,
  `serviceStartTime`) because the hero has no countdown pill any more. Also exports `joinNames`
  («A, B y C», reused by `DayCardDisclosure`'s summary) and `firstName`. **`greetingService(services, myName, now)`** (ADR-0088) returns the service the greeting is about — the same object it was handed — so Inicio can tell that it IS the card under the greeting and leave the seat, hour and distance to the card's chips instead of saying them twice.
- **`songCover.ts`** ([songCover.ts](../app/utils/songCover.ts), neutral — ADR-0088) — **`SONG_COVER_GROQ`** (`song->albumArt.asset->url`, the projection the three service reads add as `cover`), **`POST_COVER_GROQ`** (`albumArt.asset->url`, the same field read from the song document itself: the Biblioteca's catalogue, the song page, `/api/song/[id]` for the sheet — part 2, 2026-11-17) and **`songCoverUrl(assetUrl, size = "tile")`**: the square of a stored album cover at one of the three named sizes in **`COVER_SIZE`** (tile 160 for a row, shelf 400 for the Biblioteca's shelf and the song sheet, hero 640 for the song page — each the drawn side at 3×; named, never a free number, because every distinct size is a distinct image the CDN renders and a phone caches), ALWAYS a JPEG (`fm=jpg`, never `auto=format` nor the original's own format: the Studio field takes whatever an editor drags in, and a WebP or AVIF does not decode in the iOS web view — `avatarSrc`'s rule), or null for anything that is not a Sanity image. The covers are loaded by the one-off `scripts/set-album-art.mjs` (dry-run by default, `--apply` with consent, `--file=` for another list; it never replaces a cover a song already has). A song with no `albumArt` has no picture; the YouTube still is never a stand-in.
- **`homeHero.ts`** ([homeHero.ts](../app/utils/homeHero.ts), neutral — ADR-0070) — Inicio's team
  photo and the sheet's title: `heroPhotoSrc(url, crop?)` caps a Sanity asset at 1800 px, ALWAYS as
  JPEG (never WebP: the iOS WKWebView rule; no transparent PNG under the scrim), with the Studio
  crop as a pixel `rect` (from the size every Sanity URL carries); `heroPhotoPosition(hotspot, crop?)`
  turns the hotspot — which Sanity stores against the UNCROPPED image — into an `object-position`
  inside the crop (clamped per axis, default `50% 35%`); `HomeHero` is the page's projection of the
  one `homeSettings` document (`_id` "homeSettings", published); `SHEET_TITLE` is the run sheet's one
  small-caps class, here so the Server Component page and the client `DayCard` read the same string.
  Guard: `homeHero.test.ts`.
- **`teamSections.ts`** ([teamSections.ts](../app/utils/teamSections.ts), neutral) — the pure half
  of `TeamSections`: `teamSections(team)` (Voces = Lead/BGV/Coro, Banda, Cabina; empty seats and
  empty sections dropped), `defaultOpenSections(sections, myName, viewerTypes)` (THIS service's
  seat wins, else the Tipo map — voz/leaders → Voces, instrumento → Banda, foh → Cabina; support
  opens nothing; a section with a ⚠ double booking always opens), `hasDuplicate`, `initialsOf` (the first two letters, the `MeHeader`/`NavMenu` rule),
  `avatarSrc` (a Sanity URL asks for a 96 px square JPEG crop, `fm=jpg`, never `auto=format` — WebP breaks the
  iOS WKWebView; Google's URL passes through) and `seatPhotos(roles)` (display name → photo, from
  projections that carry `"photo": coalesce(profilePhoto.asset->url, googlePhotoUrl)` per seat).
- **`ics.buildICS(events, calName?, options?)`** ([ics.ts](../app/utils/ics.ts)) — the ONE `.ics`
  builder: all-day events, and (since ADR-0057) timed events from a `"HH:mm"` string with
  `TZID=America/Mexico_City` + a fixed-offset `VTIMEZONE` (never a JS `Date`), RFC 5545 folding at
  75 octets on code-point boundaries (`foldLine`), CR/LF escaping, `url`, and `options.uidDomain` /
  `options.refreshMinutes` for the subscription feed, and `location`. Callers: `DayCardDisclosure`
  and `readFeedICS` (the subscription and both whole-calendar downloads).
- **Member calendar feed** (ADR-0057) — [calendarFeed.ts](../app/utils/calendarFeed.ts) (neutral,
  pure: `calendarFeedQuery(scope)`, `buildFeedEvents(data, origin)`, `feedWindow()`,
  `isCanonicalFeedSearch`, `WEEKEND_SERVICE_TIME` — the weekend start times, Sáb 18:00 / Dom 11:00, and
  `serviceStartTime(kind, day, time)` — the ONE start-time rule the feed and both `.ics` downloads share,
  the feed's only source for them — the `FeedUrls`/`CalendarFeedState` types),
  [calendarFeedToken.ts](../app/utils/calendarFeedToken.ts) (server-only: `signFeedToken`,
  `verifyFeedToken` — constant-time, `feedSecret`, `hasReadToken`, `feedUrls`, the generation
  parsers) and [calendarFeedState.ts](../app/utils/calendarFeedState.ts) (server-only:
  `loadCalendarFeedState(user)` for `/me/ajustes`). The seat test is by member id in GROQ, never
  `mySeats`' name match. The other two ministries (2026-12-26):
  [calendarFeedMinistries.ts](../app/utils/calendarFeedMinistries.ts) (neutral, pure: `feedMinistries(access)`, THE
  rule for which ministries a person's calendar carries; `KIDS_FEED_QUERY`, `kidsFeedEvents`,
  `jovenesFeedEvents`; `feedCalendarName`, `feedIntro`) and
  [calendarFeedRead.ts](../app/utils/calendarFeedRead.ts) (server-only: `readFeedEvents` and `readFeedICS`, the one
  read behind the subscription and both downloads; its importers are pinned in
  `ministryEventCoverage.test.ts`).
- **Timezone convention** (local-noon rendering, Mexico_City) is applied inline across
  utils/components; there is no single dateUtils module — see [ARCHITECTURE §10](ARCHITECTURE.md#11-timezone--dates).

- **Admin assistant** (ADR-0060) — [adminChat.ts](../app/utils/adminChat.ts) (neutral, pure: who
  may use it `canUseAdminChat`, the request parser `parseChatRequest` and the page context it
  carries per user turn `parsePageContext`/`pageContextNote` (ids and labels, never screen text), the price table
  `costMicroUsd`, the cap `ADMIN_CHAT_MONTHLY_BUDGET_USD`, the CDMX `chatMonthKey`, the counter id
  `adminChatUsageDocId`, and the NDJSON wire `encodeChatEvent`/`decodeChatEvents`),
  [adminChatViews.ts](../app/utils/adminChatViews.ts) (neutral, pure: what each tool hands the model —
  the MCP payloads minus write-tool bookkeeping, and `chatLyricsView`, the lyrics/chart choice the
  song page makes, ADR-0018) and [adminChatServer.ts](../app/utils/adminChatServer.ts) (server-only:
  the system prompt, the five read-only tools and `runAdminChatTool`, which calls the MCP read
  handlers in process and never throws; `readMonthSpend`/`recordSpend` on `adminChatUsage`).

### Content conversion
- **`textToBody(text)`**, **`bodyToLyrics(body)`**, **`groupBySections(blocks)`**
  ([lyrics.ts](../app/utils/lyrics.ts)) — plain-text ⇄ Portable Text (`# ` → h3, `**bold**`,
  `*italic*`, blank line → stanza break). Used by the song form and SongSheet.
- **`pickPracticeVideoUrl(song, mode)`**, **`practicePlaylist(songs, ids, mode)`** (`{url, count}` or null, in `ids` order), **`extractYouTubeId(url)`** ([practiceVideo.ts](../app/utils/practiceVideo.ts))
  — practice-playlist video selection; robust 11-char YouTube id extraction.
- **`LYRIC_EYEBROW`**, **`LYRIC_EYEBROW_BLOCK`**, **`dimRepeatMarkers(node)`**
  ([lyricMarkers.tsx](../app/utils/lyricMarkers.tsx), R6) — the lyric block's two typographic
  rules, as a NEUTRAL module (no `"use client"`, no hooks) so the song page, a Server
  Component, may call them directly (ADR-0028). `LYRIC_EYEBROW` restyles the section headings
  a sheet ALREADY has (and `ChordChart`'s `# ` labels) as rail eyebrows — it never ADDS a
  label, since decision N's budget would be spent here in one page. `LYRIC_EYEBROW_BLOCK` is
  that token plus `!mt-6 !mb-1`, carried by a bare `div`: a `p` loses the equally-`!important`
  tie to the prose wrapper's `prose-p:!mt-0` on Tailwind's emission order, and every section
  name ships flush. It carries **no `first:`** — `groupBySections` starts every group with its
  heading, so `:first-child` matched them all; the page's wrapper owns that with
  `[&>div:first-child>div:first-child]:!mt-0`, and the gallery fixture repeats the wrapper
  byte-identically. `dimRepeatMarkers` wraps `//` in a `text-ink-dim` span (full alpha — the
  `/70` modifier measures 3.60:1 in dark) with `aria-label="repetir"`, walking strings only.
  `lyricMarkers.test.tsx` guards the behaviour and all three source shapes.

### Write normalisation
- **`linkRowWrite.ts`** — server-side normalisation for the song editors' link rows
  (`referenceLinks` on both write routes, `tutorials2` on PATCH). A row with neither
  label nor URL is DROPPED, following `normalizeChordCharts`'s precedent for a blank
  chart; a row with a label but no usable URL still fails, with the label quoted in the
  error. Before this, the blank «Agregar» row made `isSafeHttpUrl("")` false and 400'd
  the ENTIRE request, so an admin lost the lyrics, charts and tags edited in the same
  form. `rowsToPayload` (`songFormRows.ts`) drops the same rows client-side, so the
  common case never reaches the route.
- **`writeError.ts`** — `writeErrorMessage(res)`: the message a write route sent, when it
  sent one worth showing. Returns `undefined` for anything that is not a short single-line
  string, so a caller always falls back to its own copy and a stack trace or an HTML error
  page can never reach a toast. The three song-editor save handlers use it — before, they
  discarded the body and printed «Error al actualizar.» over a 400 that knew exactly which
  link was wrong.

### Proposals
- **`saveProposal({ leadId, raw })`** ([proposalSaveCommit.ts](../app/utils/proposalSaveCommit.ts))
  — the ONE writer of a Lead's shared `setlistProposal` (A2 §6): parses the raw body, authorizes
  against the canonical role, resolves the shared proposal through both indexes, one guarded
  transaction, then the pending notice and the lead-note queue. Answers `{ status, body }`; a
  route adds only its own authorization and the JSON read. Callers pinned in
  `serviceCommitCallers.test.ts`.
- **`postProposalMessage({ leadId, authorName, proposalId, raw })`** ([proposalMessageCommit.ts](../app/utils/proposalMessageCommit.ts))
  — the ONE writer of a Lead's message in a saved proposal's thread: parses `{ body }`, the
  canonical proposal, the Lead/published check, `isThreadOpen`, one `setIfMissing` + `append` with
  no `ifRevisionId`, the PRE-COMMIT lead-notes notice and the approved-only admin push. Answers
  `{ status, body }`; called by the web route and the native app's door (W1b), pinned in
  `serviceCommitCallers.test.ts`. `appMessageAnswer` ([appProposalEditor.ts](../app/utils/appProposalEditor.ts))
  is the app door's answer: the thread by name and `mine`, `rev`, `observedRev`, no member id.
  **`postAdminProposalMessage({ adminId, proposalId, raw })`** in the same module is the admin's
  side (A-W1): the same shape, `admin_change_request`, never `admin_notes`, the lead push; called by
  `/admin`'s route and the app's admin door.
- **`readAdminProposals()` / `readAdminProposalsForApp(today)` / `readApprovedHistoryForApp(month, today)`** ([adminProposalsRead.ts](../app/utils/adminProposalsRead.ts))
  — `/admin`'s «Propuestas» list read (`ADMIN_PROPOSAL_PROJECTION`), and the app's: the queue
  whatever its date plus the rest from `today` on, with the special's name; and the app's «Anteriores»
  page: one CDMX month's `approved` proposals dated before `today`, newest first (`HISTORY_MONTH`
  validates the `YYYY-MM`, `monthAfter` is its end). All on `operationalClient`.
- **`buildAppAdminProposals(rows, me, today)`**, **`appRefusal`**, **`appReviewAnswer`** ([appAdminProposals.ts](../app/utils/appAdminProposals.ts))
  — the app's admin list (names and `mine`, no member ids, `/admin`'s order, `threadOpen`), the ONE
  refusal shape of the app's admin write doors (A-W1's two, A-W2's four, A-W3's two), and the decision's answer.
- **`buildAppPublication(sources, roleId, assembled, refusal)`** ([appPublication.ts](../app/utils/appPublication.ts))
  — the iPhone's «Publicación» answer (A-W3): header, team by seat (names only), setlist state, the
  role `rev` and the verdict, all from the ONE readiness snapshot the door loaded; `canPublish`/
  `canOverride`/`canUnpublish` are display gating only (the writers decide). **`appPublishBody`**,
  **`appUnpublishBody`** ([appPublicationDoor.ts](../app/utils/appPublicationDoor.ts)) — the two write
  doors' writer bodies, built from `{rev}` (+ `acknowledgedBlockers`), never forwarded from the client.
- **`teamEditCheckIssues(args, roleId)`**, **`teamEditSaveIssues(args, roleId)`**, **`appTeamEditAnswer(result, roleId, kind)`**
  ([appTeamEdit.ts](../app/utils/appTeamEdit.ts)) — the iPhone's «Editar equipo» (A-W4): the door's
  one-service narrowing (place/clear/exchange inside it, at most `TEAM_EDIT_MAX_EDITS`; one change with
  `unit: [roleId]`), and the ONE translation of the server editor's answer for the phone (no `lines`,
  board and warnings narrowed, a refusal's sentence only for the planner's own reasons, `noticesUnconfirmed`
  by the copy constant, a throw → 503 / `outcome_unknown`). **`openTeamEditDoor`** ([appTeamEditDoor.ts](../app/utils/appTeamEditDoor.ts))
  — the two doors' shared opening: id 404, fresh access, JSON, the editor's zod schema, the narrowing,
  and the principal whose `allMembers` is the LIVE role's.
- **`readSetlistEditor({type, week, specialRole})`**, **`readSpecialRoleForEditor(roleId, date)`**
  ([setlistEditorRead.ts](../app/utils/setlistEditorRead.ts)) — `/admin`'s live-setlist editor read
  (recent history, the canonical target(s), the raw drafts → `buildSetlistRead`, plus a special's
  `format` and `leadRoster`), moved out of `GET /api/admin/setlists` so the native app's door answers
  from the very same read. Both throw on a failed read.
- **`buildAppSetlistEditor`**, **`appSetlistAnswer`**, **`setlistWriterBody`**, **`APP_SETLIST_SAVE_BODY`**,
  **`keyTooLongPosition`** ([appSetlistEdit.ts](../app/utils/appSetlistEdit.ts)) — the iPhone's
  «Editar setlist» (A-W5): the read under the web editor's own gate (`canEditSetlistResponse`; not
  editable = no rows, no observation), the strict save body, the web editor's writer body with the
  identity from the role, and the ONE translation of the writer's outcome (`{ok, created}` or
  `{refused, code, detail?, position?}`, a row's `leadIds` 400 → `lead_changed`). **`readAppSetlistEditor`**,
  **`saveAppSetlistEdit`** ([appSetlistEditDoor.ts](../app/utils/appSetlistEditDoor.ts)) — the two
  doors after their guard: id 404, fresh access, the ONE role, the date check, the writer's own
  loader, E1, E4, leaders, `saveSetlist` (a throw → 503 `outcome_unknown`).
- **`appMonthSolveAnswer`**, **`appMonthApplyAnswer`** ([appMonthPlan.ts](../app/utils/appMonthPlan.ts)) — the
  iPhone's «Generar mes» (A-M1): the ONE translation of `solve_month`'s and `apply_schedule`'s
  `CallToolResult` into the doors' JSON. Structured fields copied by name, never the tools' text, never a
  spread of `structuredContent`, never a row's `detail` (the chat's copy can name tools); a refused row
  carries `code` and `clash` instead. **`openMonthPlanDoor`** ([appMonthPlanDoor.ts](../app/utils/appMonthPlanDoor.ts))
  — the doors after their guard: fresh access, JSON, and the principal from the LIVE role (the apply
  door parses with the tool's own `APPLY_SCHEDULE_INPUT`, A-M2).
- **`proposalCheckIssues`**, **`proposalSaveIssues`**, **`proposalSaveId`**, **`proposalChanges`**,
  **`proposalCheckAnswer`**, **`saveRefusalAnswer`**, **`freshSaveAnswer`**, **`replayedSaveAnswer`**
  ([appProposalEdit.ts](../app/utils/appProposalEdit.ts), pure) — the iPhone's «Editar la propuesta»
  (A-M2): the narrowing to one service (`place`/`clear`/`exchange`, ≤ 40, never `move`), the
  body-derived `saveId`, the check's `changes` measured against the proposal as saved, and the
  editor's answers in A-W4's wire (never `successor`, `next`, lineage or rule keys; an unknown store
  outcome is `outcome_unknown`). **`runProposalCheck`**, **`runProposalSave`**,
  **`APP_PROPOSAL_CHECK_INPUT`**, **`APP_PROPOSAL_SAVE_INPUT`** ([appProposalEditDoor.ts](../app/utils/appProposalEditDoor.ts))
  — the two doors' editor calls: the base call, the save's one re-ask on `superseded`, the replay
  completion on the child.
- **`monthCheckIssues`**, **`inPhoneRange`**, **`createIssues`**, **`swapIssues`**, **`appMonthEditAnswer`**,
  **`appSwapAnswer`**, **`appCreateAnswer`**, **`appDeletesAnswer`**, **`appRegisterAnswer`**,
  **`fairnessProjection`**, **`registerBody`** ([appMonthEdit.ts](../app/utils/appMonthEdit.ts), pure) — the
  iPhone's «Editar mes» (A-M3): the doors' narrowings (one lookup at most; `incoming` only with its own
  header date; create in this CDMX month to +3 from today; swap between two stored dates of the body's
  month, not past), the ONE translation of the editor's,
  `create_service`'s, `swap_assignment`'s, the delete tools' and the register commit's answers (never the
  tools' text; a refusal's sentence only for `MONTH_HUMAN_REFUSAL_CODES`), and the fairness rows with the
  month's member tokens instead of ids. **`openMonthEditDoor`**, **`monthFairnessView`**, **`registerMonth`**
  ([appMonthEditDoor.ts](../app/utils/appMonthEditDoor.ts)) — the doors after their guard: fresh access, JSON,
  the door's schema and issues, the principal from the LIVE role; the fairness read; the register body built
  on the server over fresh reads.
- **`rulesView`**, **`personKey`**, **`personWho`**, **`wirePatternOf`**, **`PATTERN_WIRE`**, the answer
  translations **`refusalAnswer`**, **`unchangedCheckBody`**, **`changedCheckBody`**, **`saveBody`**
  ([appRules.ts](../app/utils/appRules.ts), pure apart from `node:crypto`) — the iPhone's «Reglas del planeador»
  (A-M4): the rules as the phone draws them (server chips and sentences, clauses in wire words, people as
  `send` strings and opaque `pkey`s, never ids; cards locked or keyless where the ops cannot express them).
  **`getRules`**, **`checkRules`**, **`saveRules`** ([appRulesDoor.ts](../app/utils/appRulesDoor.ts)) — the three
  doors after their guard. **`readRulesForApp`** (`solverConfigCommit.ts`) — the GET's read, the same three
  reads and lossless gate as the chat's plan. **`addableRulePerson`**, **`poolNameVerdict`**,
  **`cardsNamingSamePerson`**, **`RuleLineItem`**/**`lineText`** (`ruleEdits.ts`) — the server's own verdicts
  on who an op can name, and the lines typed (`lines = items.map(lineText)`).
- **`projectAvailability`**, **`overviewWindow`**, **`seatsOf`**, **`panelMemberIds`**,
  **`AVAILABILITY_TOKEN_ROOT`** ([appAvailability.ts](../app/utils/appAvailability.ts), pure apart from
  `node:crypto`) — the iPhone's «Disponibilidad» (A-M5): the web panel and the next 14 services as the phone
  draws them, people as `"app-availability"` tokens, never ids; each option's `replacements` the exact body
  slice the phone echoes; each fallback's break keys sealed into `waive`. **`sealWaive`**, **`openWaive`**,
  **`appliedId`** ([availabilitySeal.ts](../app/appAuth/availabilitySeal.ts)) — the seal (AES-256-GCM under a
  key HMAC-derived from `MCP_OAUTH_SECRET`, ≤ 12 KB; confidentiality only, the writer re-judges the keys) and the
  applied list's opaque id. **`getAvailability`**, **`applyAvailability`**, **`keepAvailability`**,
  **`sweepAvailability`** ([appAvailabilityDoor.ts](../app/utils/appAvailabilityDoor.ts)) — the four doors
  after their guard: token reversal over the fresh roster plus the role's seated ids, then the web's own
  writers in `availabilityFixCommit.ts`. **`NONE_COPY`**, **`NONE_COPY_PHONE`**, **`BLOCKED_COPY`**,
  **`CONFLICT_COPY`**, **`SWEEP_COPY`** ([availabilityCopy.ts](../app/utils/availabilityCopy.ts)) — the ONE home of
  the availability panel's Spanish, imported by the web tab and the doors (the phone's «no one» sentences are
  the web's minus «en Servicios»).
- **`buildAppServiceMessages(read, me, today?)`**, **`appPastorMessage`**, **`appServiceMessagesAnswer`**,
  **`appPastorAnswer`**, **`appTeamNotesAnswer`** ([appServiceMessages.ts](../app/utils/appServiceMessages.ts))
  — the iPhone's «Mensajes del servicio» wire (A-W2): the read with the two threads APART, names and
  `mine`/`editable` (decided on the stored `_key`), never a member id; and each write's answer (the
  service thread only, the pastor's message with its stamp, the team note with its target).
  **`buildAppDraftServices(rows)`** (same file) shapes `upcomingDraftRolesQuery`'s rows
  ([serviceReadQueries.ts](../app/utils/serviceReadQueries.ts)) into the Admin tab's «Servicios sin publicar»
  (A-W2 amendment A11): id, kind, day, a special's time, title, and the names of who leads, sings BGV and sings Coro.
- **`buildAppMonthRoles(rows, { viewerId, today })`** ([appMonthRoles.ts](../app/utils/appMonthRoles.ts)) — «Roles del
  mes» for the apps: `monthRolesQuery(from, to)`'s rows as one month's services, unpublished ones marked
  (`published`), each with its voices, band and booth: a name and its marks (`mine`, `away`), never a member id. The band comes in the board's
  seat order; a day's services by weekend kind, then a special's time.
- **`refuseUnlessFreshAdmin(memberId)`** / **`freshAdminAccess(memberId)`** ([freshAdmin.ts](../app/appAuth/freshAdmin.ts)) (the latter also hands back the fresh access, for A-W4's member-read scope; **`freshManagerAccess`** is the same read admitting a content-editor, for the song doors, N-S1), **`readJsonBody`**,
  **`actorNameOf`** ([appServiceMessagesDoor.ts](../app/utils/appServiceMessagesDoor.ts)) — the A-W2 doors'
  fresh access read (401 / 403 / 503), JSON read (400 `["json"]`) and the author's live name (`""` on a
  failed read, which the leads' mail words as «Un admin»).
- **`appServiceTitle(kind, serviceName?)`** ([appServices.ts](../app/utils/appServices.ts)) — the ONE
  title the app gives a service («Domingo», «Sábado», a special's name); the services list and A-W2 use it.
- **`offeredProposalPastorMessage(data)`**, **`comparablePastor(text)`** ([serviceMessageEdit.ts](../app/utils/serviceMessageEdit.ts))
  — «Usar como mensaje del pastor»'s rule (a submitted proposal's text, only when it differs), shared by
  the web dialog and the app's read; moved out of the `"use client"` dialog so a server module may call it.
- **`readProposalEditor(roleId, leadId)`** ([proposalEditorRead.ts](../app/utils/proposalEditorRead.ts))
  — the setlist-proposal editor's reads: the role (caller in `Lead[]`, `published != false`, a valid
  `serviceDayKey`), its ONE shared proposal (`service_ref`, oldest first) and the service
  conversation; `null` when the caller may not edit. Shared by the web page and the native app's
  editor read; imports `operationalClient` itself so the protected-read audit sees its reads.
- **`buildAppProposalEditor(read, me, previousKeys)`** ([appProposalEditor.ts](../app/utils/appProposalEditor.ts))
  — the app's editor answer: `observed` from the same document the fields come from, song rows in
  the save body's spelling (`songId`, `play_key`, `medley_tag` — `null`, never `""`), no member ids.
  `parsePreviousKeysIds` is its `?ids=` parser (≤ 50 canonical ids).
- **`previousKeysFor(songIds, today)`** ([songPreviousKeys.ts](../app/utils/songPreviousKeys.ts)) —
  «Tonos anteriores»: the keys each song was played in at past services, newest first. Called by
  `/api/me/songs`, the app's editor read and `/api/app/v1/songs/previous-keys`.
- **`songKeyHistoriesFor(songIds, roleId, me, today)`** ([songKeyHistoryRead.ts](../app/utils/songKeyHistoryRead.ts)),
  **`buildSongKeyHistories(...)`**, **`songKeyHistoryCopy`** ([songKeyHistory.ts](../app/utils/songKeyHistory.ts))
  — «Ver tonos» (ADR-0107): the first reads (null unless `me` leads that published service), the second
  counts, the third holds the words the three apps say. Called by `/api/me/song-keys` and
  `/api/app/v1/songs/key-history`; the count and the words are checked by the Swift and Kotlin suites
  against `native/contract/song-key-history.json` (regenerate with `UPDATE_KEY_HISTORY_CONTRACT=1`).
  `useKeyHistories` and `SongKeysSheet` beside `ProposalEditor` are its web screen.
- **`mergeContributor(existing, editorId, newKey)`**, **`describeContributors(contributors, myId)`**
  ([proposalContributors.ts](../app/utils/proposalContributors.ts)) — preserve contributor `_key`s
  + append the current editor once; "con Anel, Beto" label.
- **`parseProposalMessageRequest`**, **`buildProposalMessage`**, **`isLeadNote`**,
  **`LEAD_NOTE_MESSAGES`**, `PROPOSAL_MESSAGE_KINDS`, `PROPOSAL_MESSAGES_MAX`
  ([proposalMessageWrite.ts](../app/utils/proposalMessageWrite.ts)) — the thread's write side, pure.
  `isLeadNote` and the `LEAD_NOTE_MESSAGES` GROQ fragment are the SAME predicate on the two sides
  of the debounced email, cross-pinned by executing the fragment against the function
  (`__tests__/leadNoteProjection.test.ts`) — do not add a third copy.
- **`THREAD_MESSAGES`**, **`THREAD_AFTER_APPEND_QUERY`**
  ([proposalMessageRead.ts](../app/utils/proposalMessageRead.ts)) — the thread as the surfaces read
  it, with author names joined. `author` is optional: two migrated `admin_notes` have nobody to
  attribute them to.
- **`isThreadOpen({serviceDate})`** ([proposalThread.ts](../app/utils/proposalThread.ts)) — the
  conversation closes when the SERVICE passes, not on approval. Enforced server-side in both
  message routes; a hidden composer is not a guard. The transition is deliberately exempt.
- **`serviceThreadId`**, **`serviceThreadMessagesOf`**, **`SERVICE_THREAD_BY_ID_QUERY`**
  ([serviceThread.ts](../app/utils/serviceThread.ts)) — what admins write about a service from its
  card (ADR-0065), `serviceThread.<roleId>`, with or without a proposal. Readers concatenate it with
  the proposal's own thread; nothing copies it into the proposal. The dialog's read is
  `serviceConversationQuery` ([serviceReadQueries.ts](../app/utils/serviceReadQueries.ts)): the
  service and its leads, this thread, its pastor's message, the week's setlist (for the team-note
  target) and the proposal's thread when there is one.
- **`PASTOR_MESSAGE`**, **`pastorMessageBodyOf(roleExpr)`** ([serviceThread.ts](../app/utils/serviceThread.ts))
  — the service's ONE «Mensaje del pastor» (`serviceThread.<roleId>.pastor_message`, ADR-0065
  amended 2026-10-24). `pastorMessageBodyOf("^._id")` inside a role projection is how every DayCard
  reader (Inicio, Mi perfil, Calendario) gets the body; the read must carry the token (dotted id).
- **`parsePastorMessageEdit`**, **`parseTeamNotesEdit`**, **`parseMessageEdit`**, **`isMessageKey`**,
  **`pastorMessageStamp`**, **`fieldText`** (the ONE normalisation of a pastor's-message body, also used by
  the approval's copy, ADR-0087) ([serviceMessageEdit.ts](../app/utils/serviceMessageEdit.ts)) — request
  parsing for the three edit writers (`…/pastor-message`, `…/team-notes`, `…/messages/[key]`). An empty
  text on the two field writers means "remove it"; `pastorMessageStamp` (`edited_at ?? at`) is what the
  client observes and the pastor PUT compares.
- **`PROPOSAL_NOTES_MAX`** ([proposalNotesLimit.ts](../app/utils/proposalNotesLimit.ts)) — 4000
  chars per message. A leaf so both the client and the pure write path can read it.

- **`reviewProposal` / `planProposalReview`** ([proposalReviewCommit.ts](../app/utils/proposalReviewCommit.ts))
  — the ONLY writer that decides a setlist proposal (approve, request changes, reopen, retarget),
  called by `PATCH /api/admin/proposals/[id]` and the MCP's `review_setlist_proposal` (ADR-0076).
  `planProposalReview(id, request, "peek")` is its prefix for a read-only check: the `_rev` reported,
  the weekend lock bootstrap reported (`peekWeekendCoordination` / `peekOwnedCoordination`), never run.
- **`setlistNoticeEligible`** ([setlistNoticeEligibility.ts](../app/utils/setlistNoticeEligibility.ts))
  — the ONE rule for whether a setlist write queues the setlist notice (published, a role, a service
  date, songs); `setlistUpsert` and the MCP's forecast both call it. A past date is judged apart
  (`isPastNoticeDate`, `outboxClassify.ts`): the flush drops it, and the forecast says so.

### Song library writer (shared by `/admin`'s song editors and the MCP song tools, admin parity phase 3)
- **`songSaveCommit.ts`** ([songSaveCommit.ts](../app/utils/songSaveCommit.ts)) — the ONLY song
  writer, after authorization (ADR-0043 shape, ADR-0077): `createSong(raw, opts?)`,
  `patchSong(id, raw, opts?)` and the authors route's `ensureAuthors(raw)` (route only). Without
  `opts` the routes' own statements; with `opts` (the chat) one transaction holding the new artists
  (`createIfNotExists`) and the song (`createIfNotExists` under the token's id, or the patch under
  `ifRevisionId`). `buildSongCreate`/`buildSongPatch` are its pure halves (the chat's check renders
  from them); `resolveSongAuthors` is the one author-name resolution; a cleared URL is an `unset`.
  N-S1 added `deleteSong(id, { ifRevisionId? })` (the song DELETE's body: songs only, pinned to the
  revision read, 409 `in_use` confirmed by a references read) and `ensureTag(raw)` (the tags POST's
  body: idempotent by slug, a new tag `tag-<slug>` through `createIfNotExists`, the row read back),
  each called by its web route and the app's door.
- **`appSongEdit.ts`** ([appSongEdit.ts](../app/utils/appSongEdit.ts)) — the PURE half of the app's song
  doors (N-S1): the wire schemas (`APP_SONG_PATCH_BODY`, `APP_SONG_CREATE_BODY`, one op per field),
  `appSongCreateId`, `unchangedAgainstStored` (the structural «nothing would change»; never
  `songChangeLines`), `buildAppSongEditor`/`buildAppSongCatalog`, `songRefusal`. The I/O half is
  **`appSongEditDoor.ts`** (the six doors' flows, over `songSaveCommit.ts`).
- **`readMemberActivity({ all }, deps?)`** ([memberActivityRead.ts](../app/utils/memberActivityRead.ts)) — the
  ONE «Actividad» read (N-A1): members with access (worship scope unless `all`), every `loginEvent`, and the
  app grants on this origin through **`readAppGrantsForActivity(origin)`** (`app/appAuth/grantStore.ts`, the
  grant store's own reader, write token, `{ok:false}` fail closed). Builds the rows (`buildActivityRows`:
  `lastAppUse` from grants, `lastActive` the newest instant, latest 20 events) and throws
  `ActivityUnavailable` on a missing token, a null origin or any failed read. Used by
  `GET /api/admin/login-events` and the app door (`appActivityDoor.ts`, which presents it with digest keys).
  MA1 adds, in the same `Promise.all` and under the same fail-closed rules, the `memberActivity` records
  (`serverClient`) and the last 90 days of `serviceThread` and `setlistProposal` messages and last edits
  (`operationalClient`), then a second read of the roles they name for the labels (`serviceLabel`). Each row
  gains `webDays30`/`appDays30`/`activeDays30` (`daysInLast30`, the last one the union), `countingSince` (the
  record's `_createdAt`), `availabilityChangedAt` and `history` (newest first, ≤ 30, `{id, kind, at, text}`,
  the Spanish line built here once for both apps, `id` = `historyId`, 16 hex). The pure halves are exported
  (`collectActivityExtras`, `roleIdsOf`, `roleLabels`, `activityExtrasFor`).
- **`recordMemberActivity(memberId, input, deps?)`** ([memberActivityCommit.ts](../app/utils/memberActivityCommit.ts))
  is the ONLY writer of `memberActivity` (MA1 D2; `memberActivityCoverage.test.ts`). `input` = `{surface}` plus
  at most one of `opened` (a role id, checked as a published `ROLE_TYPES` document through `operationalClient`),
  `availabilityChanged`, `noticeSeen`. Reads with the write-token client, computes the next fields with the
  PURE `nextMemberActivity` (`memberActivityModel.ts`: caps, the 30-minute view window, `null` when nothing
  changes), then `create` or `patch` under `ifRevisionId`, one re-apply on a 409. Never throws; answers
  `written`/`unchanged`/`ignored`/`unavailable` (no `SANITY_WRITE_TOKEN`)/`failed`, logging only the kind. The
  same module holds `deleteMemberActivity` (the member delete's best-effort cleanup). (`readActivityNoticeShown`
  went with the notice card on 2026-12-15: the notice's GET now always answers `{ show: false }`.)
- **`recordWebActivityIfWorship(session, event?)` / `recordAppActivityIfWorship(memberId, access, event?)`**
  ([memberActivityGate.ts](../app/utils/memberActivityGate.ts)) decide who gets recorded: worship members only
  (`isMinistryMember`, super-admins included), never an impersonated web session, always the session's own
  member, surface fixed per side. Called after their own work by the ping, both availability routes'
  `after()` and the web service-view route, so those routes' answers do not change. Never throw. The doors'
  parsing and answers live in `memberActivityDoor.ts`.
- **`readServiceViews(ids, deps?)` / `readServiceViewPeople(roleId, deps?)`**
  ([serviceViewsRead.ts](../app/utils/serviceViewsRead.ts)): «Visto por servicio» (MA1 D6). The web read
  answers `{views: {roleId: {memberId: {lastAt}}}}` for ≤ 40 ids (`parseServiceViewIds`), each role's views
  filtered to that role's own seat holders (`assignedSeatsByRoleQuery`, never the union); the app read answers
  one role's seat holders as `{key, name, seat, seenAt}` (`serviceViewKey`, a 16-hex digest, never a member
  id), or `null` when the id is not a service. Both check `SANITY_API_READ_TOKEN` before any read and throw
  `ServiceViewsUnavailable` on a missing token, a failed read or a non-array answer.
- **`readIntegrityQueue(deps?)`** ([integrityQueueRead.ts](../app/utils/integrityQueueRead.ts)) — the
  integrity queue /admin → Servicios builds, read on the server (admin roles rows, one service snapshot,
  `integrityQueueFor`), shared by the MCP `get_integrity_queue` and the app's «Datos de servicios»
  (N-SV1). Throws `IntegrityReadFailed` when the snapshot's roles or members read failed (the queue does
  not judge those two). The app's presentation is **`appServiceIntegrityDoor.ts`** (`presentAppIntegrity`:
  hashed keys, no missing-member ids, `clean` over every entry).
- **`appBandCopyDoor.ts`** ([appBandCopyDoor.ts](../app/utils/appBandCopyDoor.ts)) — the app's «Copiar la
  banda» (N-SV1): `buildBandCopyListing` (pure: range, weekend duplicates, seat states, `bandLineup`),
  `translateBandCopyOutcome` (the copy writer's outcome without member ids), and the two doors' flows over
  `copyInstrumentsCommit.ts`.
- **`appPeopleDoor.ts`** ([appPeopleDoor.ts](../app/utils/appPeopleDoor.ts)) — the app's «Personas»
  (N-PE1) helper, imports NO writer (each route file imports its own): `freshSuperAdmin`, the people tokens
  (`peopleTokenKey`, `peopleTokens`, `resolvePersonToken`, reversed over a fresh id read, optionally plus
  `deletedMemberPoolIds`), `readPeopleRows`/`projectPerson`/`rereadPerson` (no id, hash or day away),
  `peopleOptions` (the form's lists), `translatePeopleBody` (the allowlist → the web body), `carriesAccess`
  (D7's step-up fields), `PEOPLE_WORDS`/`PHOTO_WORDS`/`writerRefusal` (Spanish), `unknownOutcome`.
- **`setMemberPhoto(id, file)` / `setMemberPasswordAsAdmin(id, password)`**
  ([memberPhotoCommit.ts](../app/utils/memberPhotoCommit.ts), [memberPasswordCommit.ts](../app/utils/memberPasswordCommit.ts))
  — an admin changing SOMEONE ELSE's photo (codes `no_file`/`too_large`/`bad_type`/`bad_content`, then
  revalidation) or password (type pin, bcrypt 12, no attempt counter); the web's admin routes and the app's
  people doors. A member's own are `setOwnPhoto` / the counted password writer.
- **`EMAIL_PREF_ROWS`** ([emailPrefRows.ts](../app/utils/emailPrefRows.ts)) — the email switch rows (field,
  label, hint, adminOnly), a plain module so a server door can read them; `EmailPrefToggles` re-exports them.
- **`deleteMember(id)` / `deletedMemberPoolIds()`** ([memberCommit.ts](../app/utils/memberCommit.ts)) — the
  member DELETE's body, called by the web route and the app's people door: refused while a fairness record of
  this month or a later one lists the person, then ONE transaction with their sign-ins, data documents and stub,
  the references refusal (its message names what was found, `memberDeleteBlockers` in
  [memberDelete.ts](../app/utils/memberDelete.ts)), the pool cleanup, `cleanup_failed`; the pool ids let the app's door reach a deleted id still in a pool.
- **`applySongEdits(song, edits, catalog)`** ([songEdits.ts](../app/utils/songEdits.ts)) — the chat's
  edits by parts on the fresh song (passages with `all`/`nth`, charts by `_key`, tags and artists by
  name, links by label), returning only the fields they touch. Also `lyricsGate(body)` (lossless and
  NFC), `lyricsRoundTrips`, `resolveAuthor(s)`, `parsesAsKey` + `KEY_HINT`, `validBpm`.

### People writer (shared by Personas, `/me` and the MCP people tools, admin parity phase 4)
- **`memberCommit.ts`** ([memberCommit.ts](../app/utils/memberCommit.ts)) — the one writer for what
  Personas and `/me`'s profile PATCH change (name, alias, email, role, Tipo, instruments, ministries,
  management, access), after authorization (ADR-0043 shape, ADR-0082). Not every `teamMembers`
  write: `/api/me/*` (photo, password, preferences), the member DELETE and `auth.ts` (`lastSeen`,
  the Google photo) write people too. Its functions:
  `createMember(raw)`, `patchMember(id, raw, actorId)`, `setMemberDisabled(id, disabled, opts)`,
  `patchOwnProfile(sessionId, raw)` (routes) and `checkMemberEdits`/`saveMemberEdits`/
  `planNewMembers`/`createMembers` (the chat). Refuses a taken email or name on change; a rename
  writes the person and its renamed rules in ONE transaction, each under `ifRevisionId`.
- **`applyMemberEdits(stored, edits)`** ([memberEdits.ts](../app/utils/memberEdits.ts), pure) — the
  chat's edits by parts on the fresh person, returning only the fields they change (Jóvenes edits
  always carry `ministries`). Also `memberView`, `memberChangeLines` (the Spanish before/after),
  `resolveTipo`/`resolveMinistry`/`resolveJovenesGroup`, `resolveJovenesLevel` (the chat's Jóvenes
  level as a request item: a leader names `leaderOf`, ADR-0085), `jovenesText` (the one wording of a
  person's Jóvenes standing, also `personSummary`'s), `holdsManagement`, and the chat's access
  table `chatAccessRefusal`/`chatAccessToggleRefusal` (grants, never revokes, management).
- **`planRuleRename(...)`** ([memberRuleRename.ts](../app/utils/memberRuleRename.ts), pure) — the
  targeted person-path `set` a rename needs, refusing a keyless item, a raw value written unlike its
  reading, or a NEW parse issue; also `namesChanged`, `nameTakenBy`, `orphanRuleWarnings`.

### Solver rules writer (shared by «Generar mes» → Reglas and the MCP rule tools, admin parity phase 4)
- **`solverConfigCommit.ts`** ([solverConfigCommit.ts](../app/utils/solverConfigCommit.ts)) — the one
  writer of `solverConfig` after authorization (ADR-0084): `saveSolverConfig(body, actorId)` (the rules
  POST's body, verbatim) and `checkRuleEdits`/`saveRuleEdits` (the chat: read, `losslessRules` gate,
  apply, judge, then ONE six-field `set` under `ifRevisionId`, only when the save's `verify` accepts
  the fresh rev and lines). Both judge the names view and write through `solverConfigWrite.ts` (ADR-0092).
- **`applyRuleEdits(stored, edits, roster, newId)`** ([ruleEdits.ts](../app/utils/ruleEdits.ts), pure) —
  the chat's rule edits by parts (pools, never/allowAgain, week off/on, counts, «Mes por medio»,
  «Fuera del balance total», pairs and groups), people matched as the solver matches them, only
  `RULE_PATTERNS`; answers the before/after lines (pool lines say what the person can do after), the
  no-ops and the notes. `judgeRuleEdits(stored, edited, roster, month)` refuses only a contradiction or
  a v3 eligibility problem the edit ADDS, and returns the ones already stored.
- **`RULE_PATTERNS`/`EXCLUSION_PATTERN_ORDER`/`isRulePattern`** (`ruleCopy.ts`) — the eleven patterns the
  rules panel offers, ONE list read by `MonthGenerator`'s pickers and by the chat.

### Oasis Kids planner (shared by `/api/kids/*` and the MCP Kids tools, admin parity phase 3)
- **`kidsCommit.ts`** ([kidsCommit.ts](../app/utils/kidsCommit.ts)) — the ONLY Kids writers, after
  authorization (ADR-0043 shape, `CommitOutcome`): `saveKidsSunday(raw)` (one Sunday, WHOLE: an
  omitted seat is cleared; one seat per pair, room seats take their own room's active pairs),
  `createKidsPair(raw)` (201), `patchKidsPair(id, raw)` (`_type` guard first, field by field) and
  `setKidsAvailability(id, raw)` (`_rev` mandatory, `ifRevisionId`, 409 with the fresh lists).
  `KIDS_ERROR` names every refusal string the routes always answered with.
- **`proposeKidsMonth(month, seed, exclude)`** ([kidsMonthPlan.ts](../app/utils/kidsMonthPlan.ts)) —
  «Generar mes»: the reads (active pairs, absences, 16 published prior Sundays, the worship roster
  for warnings) and the seed search over `planKidsMonth`. Read-only. Also `readKidsSeed`,
  `sundaysOfMonth` (UTC-noon), `MAX_SEED`/`MAX_SEED_ATTEMPTS`.
- **`readKidsMonthSchedules(month)`** ([kidsScheduleReads.ts](../app/utils/kidsScheduleReads.ts)) —
  the planner's month, drafts included: the ONE file ADR-0022 lets read `kidsSchedule` drafts.
  `PUBLISHED_PERSPECTIVE` is what every Kids planner read passes (`serverClient` is raw otherwise).

### Jóvenes meetings (ADR-0081)
- **`readMinistryEvents(access, { me, ministry, from, to, mode })`**, **`mayRead(access, event, mode)`**,
  **`buildMinistryEventQuery`** ([ministryEventReads.ts](../app/utils/ministryEventReads.ts)) — THE
  one reader of `ministryEvent`, `server-only`: the id prefix, the ministry and the reader's groups
  as a PARAMETER are in every query, so one group never receives another's meetings. `member` mode
  for pastors' pages, `editor` for the planner (admins everything, leaders their groups' drafts).
  Throws `MinistryEventReadUnavailable` without the read token. `mayRead` is the same rule in
  TypeScript for a server decision on one stored event; never post-filter a wider read.
  `ministryEventCoverage.test.ts` fails on any other file that names the type.
  **`readAnnouncedMeetings(ministry, dates)`**/**`buildAnnouncedMeetingsQuery`** — the one read
  with no person behind it, for the reminder cron only: the published whole-ministry meetings of
  exact days (what every member reads), never a group's meeting or a draft; its one importer is
  pinned by `ministryEventCoverage.test.ts`.
- **`createMinistryEvent`**, **`updateMinistryEvent`**, **`updateMinistryEventProgram`**,
  **`updateMinistryEventPart`**, **`deleteMinistryEvent`**
  ([ministryEventCommit.ts](../app/utils/ministryEventCommit.ts)) — THE one writer of
  `ministryEvent` (W1–W10), called only by the six route files under
  `app/api/ministries/[ministry]/events` (`serviceCommitCallers.test.ts`). Fresh access read
  (`fetchMemberAccessFresh`, `memberAccess.ts`), stored revision authorized and written under
  `ifRevisionId`, weak references, `EVENT_ERROR` for every refusal. Its matrix is
  `ministryEventCommit.test.ts` (G4, groq-js); the parts, «Mi parte» and the notices are
  `ministryEventParts.test.ts`. A write's `effects.notices` is what the route sends in `after()`.
- **A Jóvenes meeting's fixed parts (ADR-0089).** **`MEETING_PARTS`**/**`partSpec`**/
  **`PART_LIMITS`**/**`PLATICA_SEAT`**/**`hasFixedProgram`**/**`musicChip`**/**`MUSIC_WORDS`**/
  **`PART_ASK`** ([ministryParts.ts](../app/utils/ministryParts.ts)) — THE one table of the parts
  (label, how many people, whether it takes music and helpers), neutral: the writer, the reader, the
  emails and the screens all read it, and nothing else spells a part id or a limit.
  **`partViews`**/**`writableParts`**/**`partPending`**/**`partGaps`**/**`freeLines`**/**`meetingPath`**/
  **`meetingToken`**/**`meetingPageOpens`**/**`joinNames`**
  ([jovenesPartView.ts](../app/utils/jovenesPartView.ts)) — a meeting's parts as
  its screens read them (who answers, what they wrote, whether it is the reader's), neutral, so the
  card, the day sheet and the meeting's page agree; `writableParts` mirrors W10 and decides nothing;
  `meetingPageOpens` is how far back the meeting's page opens (`MEETING_PAGE_BACK_DAYS`), asked by
  a screen that can show an older meeting before it links there; `joinNames` is «Pau, Mau y Luli»
  for screens and emails alike; `partGaps` is THE rule for what a part still lacks (the cards'
  «pendiente» and the reminder emails both read it). The planner's pure half
  ([jovenesPlannerModel.ts](../app/utils/jovenesPlannerModel.ts)) gained `SATURDAY_PICKS`/`pickRole`
  (the second «Comparte»), `programForm`/`programBody` for part lines (a stored part goes with its
  people only) and `PROGRAM_MAX_LINES`.
  **`orderSteps`** ([programOrder.ts](../app/utils/programOrder.ts), ADR-0104) — THE order of a
  meeting's steps; every screen that draws a program goes through it (`jovenesDayEntry`,
  `whatsappRoster`, `programSteps`). `parseOrder`/`storedOrder` are the writer's half,
  `moveStep`/`addLineStep`/`removeLineStep` the editors' (repeated by both phones over
  `jovenes-planner-cases.json`), and `programSteps`/`programSave` (`jovenesPlannerModel.ts`) list an
  editor's steps and build its body. `ProgramOrder` (`components/jovenes/`) is the web's list.
  **`readSaturdaySets(dates)`**/**`saturdaySetsFrom`**
  ([jovenesWorshipSet.ts](../app/utils/jovenesWorshipSet.ts), `server-only`) — Alabanza's songs for
  a Jóvenes Saturday: titles and keys of that date's worship setlist, only when its role is
  published and neither document is duplicated; the one place Jóvenes reads worship data.
  **`meetingNotices`**/**`snapshotOf`**
  ([ministryEventNotices.ts](../app/utils/ministryEventNotices.ts), pure) — what a write owes by
  email, from the row read BEFORE the commit and what the write stores; called only by the writer.
  **`sendMinistryEventNotices`**/**`planEventEmails`**
  ([ministryEventNotify.ts](../app/utils/ministryEventNotify.ts), `server-only`) — the audience and
  the send, awaited by the four meeting routes inside `after()`; it only narrows who the writer
  named; **`assignedAddress`** is THE narrowing of an email about one's own place on a meeting
  (active member, email, allowlist, «Nuevas asignaciones»), shared with the reminders.
  **`sendMinistryEventReminders`**/**`meetingReminders`**/**`planReminderEmails`**/
  **`reminderDates`**
  ([ministryEventReminder.ts](../app/utils/ministryEventReminder.ts), `server-only`) — the
  reminders 14 and 7 days before a meeting, awaited by the daily cron: who still owes something
  on a part of theirs, and the encargado of a Saturday with a part nobody holds.
  **`buildAssignedEmail`**/**`buildMusicEmail`**/**`buildPartReminderEmail`**
  ([ministryEventEmail.ts](../app/utils/ministryEventEmail.ts)) — the three templates, on the light
  shell with Jóvenes' own eyebrow and footer. Component **`PartForm`** [C]
  (`app/components/jovenes/PartForm.tsx`) — «Mi parte»: description (300, counted), music where the
  part takes it, «Jóvenes que apoyan»; it saves through `partUrl` and keeps what the reader typed
  when the page refreshes under it.
- **`storedRevisionOfType(id, type)`** ([typePin.ts](../app/utils/typePin.ts)) — the stored `_rev`
  of an id only when it is of that type, else `null`. The writers that take a client-supplied id
  read it first and answer 404 (W9): the song DELETE, the member PATCH/DELETE, photo, set-password.
- **`saturdayRows`**, **`saturdayForm`**/**`saturdayBody`**/**`saturdayProblem`** (a clock that is
  neither empty nor `HH:mm`, in words), **`programForm`**/**`programBody`**,
  **`showsProgramEditor`**, **`whatsappRoster`**, **`monthRange`**/**`shiftMonth`**/**`parseMonth`**,
  **`monthTitle`** (the month as the page title: name and year apart) and **`plannerLede`** (the
  page's count line: Saturdays, how many of them have a meeting, drafts, group meetings),
  and the groups' calendars (PR D): **`groupEvents`**, **`canEditGroupEvent`**/**`canCreateGroupEvent`**
  (the writer's W3 as buttons), **`groupEventForm`**/**`groupEventProblem`**/**`groupEventBody`**,
  **`editLosesAccess`** (a leader about to share someone else's meeting is told first)
  ([jovenesPlannerModel.ts](../app/utils/jovenesPlannerModel.ts)) — Planear Jóvenes' pure half: the
  month's rows, the bodies the editors send, which buttons to SHOW (cosmetic), the WhatsApp text.
  **`readJovenesPeople`** ([jovenesPeople.ts](../app/utils/jovenesPeople.ts)) — the seat picker's
  list (ids, names and each person's Jóvenes `groups`, so a class's responsable is picked from its
  group). Bare it projects no availability; `readJovenesPeople({ awayFor: access, today })`, the
  PLANNER page's call alone, adds `away` (the upcoming days a person marked, dates only) on the
  people **`awayVisibleTo`** lets that reader see ([jovenesAway.ts](../app/utils/jovenesAway.ts),
  ADR-0090: an admin everyone, a leader the members of a group they lead), with **`isAway`**,
  **`awayNames`** and **`awayLine`** for the screen: `PersonSelect`'s optional `date` («Anel · no
  disponible», «No disponible ese día.») and **`AwayNote`** on a planner card. **A group's classes** (2026-11-12): **`parseLesson`**/**`lessonOf`**/**`singleGroup`**/
  **`shiftedDate`**/**`plusDays`**, `TRACK_LABEL`, `CORAZON_HELP`
  ([ministryLesson.ts](../app/utils/ministryLesson.ts) — the ONE validity rule of a `lesson`, shared
  by the writer and the reader, and «Recorrer»'s date rule); **`shiftMinistryLesson`**/
  **`swapMinistryLessons`** in the writer; **`groupRosters`**/**`splitRoster`**/**`shiftPreview`**/
  **`swapCandidates`**/**`classForm`**/**`classBody`**/**`bookForm`**/**`bookRows`**
  ([jovenesClassesModel.ts](../app/utils/jovenesClassesModel.ts)) and the component
  **`GroupClasses`** [C] («Clases del grupo» in Planear Jóvenes). `BookIcon` in `icons.tsx`. **`sendEventWrite`**/**`writeMessage`**
  ([eventWrite.ts](../app/components/jovenes/eventWrite.ts)) — the one client caller of the event
  routes (`eventsUrl`, `eventUrl`, `programUrl`, `partUrl`). **`publishWords.ts`** — what a save or a publish says it did
  and who is told, pinned against the server's notice modules; **`PublishButton`** [C] publishes a draft from its card after
  asking, and ends in the shared `PublishResult`; `publishTells` is the set of people it counts. The four editors ask before losing a changed form (`useUnsavedGuard`). Components (`app/components/jovenes/`): `SaturdayPlanner`, `GroupCalendar`, `ProgramEditor`
  (`compact` = the quiet «Programa» beside a row's «Editar»), `PersonSelect` (its «Escribir un
  nombre…» typed mode is OPT-IN via `onTypedName`, passed only by the meeting's seats — never by the
  program editor, whose lines keep members only). **Since ADR-0086 (2026-11-12) these screens are
  CARDS**, built from: **`jovenesMeetingItems`**/**`anyProgramEditor`** [N]
  ([meetingItems.tsx](../app/components/jovenes/meetingItems.tsx) — THE one builder of a card's item
  for both member pages, so a meeting never reads differently on Inicio and the Calendario; the
  program editor only on a meeting still to come), **`JovenesHome`** [N] (`JovenesHome.tsx` —
  `/jovenes`, «Inicio» since 2026-11-17: next meeting, «Te toca», «Lo que sigue», the door to the
  Calendario, «Reunión anterior»; what lands where is **`homeSections`** in
  [jovenesHomeModel.ts](../app/utils/jovenesHomeModel.ts), with `HOME_UPCOMING`, `HOME_TURNS`,
  `HOME_LOOKBACK_DAYS`, **`JOVENES_HORIZON_DAYS`** (the ONE window both member pages read, so «N
  reuniones más» is what the Calendario lists) and **`homeCards`** (the meetings Inicio draws as
  cards: the page reads the roster only when one of THOSE carries the program editor)), **`JovenesMeetingList`** [C] (`MeetingList.tsx` — `/jovenes/calendario`: the
  «Lista · Mes» control, the filter pills over both, and the list itself, month labels and folded
  cards through `AnimatedList`; the rules are
  [jovenesMeetingList.ts](../app/utils/jovenesMeetingList.ts): `filterOptions`, `applyFilter`,
  `listRows`, `FILTER_MIN_MEETINGS`), **`JovenesMonthBoard`** [C] (`MonthBoard.tsx` — the «Mes» view:
  a month grid with the day circles of `DayDots.tsx`, group-colour dots, a pressed day's cards; the
  rules are [jovenesCalendarModel.ts](../app/utils/jovenesCalendarModel.ts): `calendarMonths`,
  `monthCells`, `dayMarks`, `monthLegend`, `calendarMonthTitle`), **`PlannerSections`** [C]
  (Planear's «Sábados · Clases · Grupos» on a phone: one section at a time, hidden by CSS and never
  unmounted; `initial` is where this viewer has something to do — «Sábados» for an admin, «Clases»
  for a leader), **`JovenesMeetingCard`** [C] (`MeetingCard.tsx` — one meeting:
  folded to a summary or open, the `featured` one open and the lit pass's only Jóvenes site;
  `defaultOpen` opens without that look, `held` shows «Hace N días»; `children` is the program
  editor) and the neutral pieces **`DateTile`** (a date as a calendar leaf; `empty` for a
  free Saturday), **`AudienceChips`** (who it is for, one chip per group with its monogram),
  **`CardLight`** (`app/components/CardLight.tsx`: the light in a card's top left corner, in its day's or audience's colour; it replaced `AudienceRail` and the 3 px rail with «Bloque con luz», 2.0, when `DateTile`'s head became solid, `AudienceTone.band`/`glow`), **`PersonAvatar`** (the member's profile
  `photo` painted as a background over the initials of `initialsOf`, so a photo that fails leaves
  the initials; green ring = the reader, dashed = nobody; hook-free on purpose, ADR-0086 addendum), **`MeetingMeta`** (clock · llegada · place
  with icons), **`SectionHead`** (the planner's section title with an icon tile and its actions),
  **`MonthMap`** (the planner's month at a glance: a dot per meeting in its audience's colour, hollow
  for a draft; one `role="img"`), **`JovenesMeetingBody`** (`MeetingBody.tsx` — seats as faces, the
  program as a numbered timeline where every step lists its people under its name, a part's or a free
  line's, the notes; `columns` sets team and program side by side from `md`;
  on a Saturday the five fixed steps with Alabanza's songs, and under a part that is the reader's a
  link to the meeting's page — `partLinks={false}` on that page itself;
  THE body of the Jóvenes cards and of the worship Calendario's `JovenesDayCard`, so a seat is never worded or
  coloured differently between them) and **`MeetingState`** («Publicada» / «Borrador» as a pill).
  **A group's colour comes only from [jovenesGroupStyle.ts](../app/utils/jovenesGroupStyle.ts)**:
  `groupTone(id)`, `audienceBadges`/`audienceTone`/`audienceRail`, `groupMonogram`,
  `MINISTRY_TONE` (all of Jóvenes = the accent), `UNKNOWN_TONE` — never a `group-*` class written
  anywhere else, and never `bg-group-${id}` (Tailwind reads classes as text). The editors' clocks are `DateField kind="time"
  size="lg"`, never a text input; before sending they ask **`halfTypedClock(ids)`** (`eventWrite.ts`),
  because a native clock left at «18:--» reports `""` and would be saved as «no time».
- **`eventHeading`**, **`eventName`** (the name under a DATE: `null` for the plain Saturday meeting),
  **`eventLine`** (name · clock · arrival · place · audience), **`audienceLabel`**, **`seatRoleLabel`**,
  **`eventDayLabel`**, **`dayWords`** («sábado 14 de noviembre» inside a sentence; a heading uses
  `dayTitle` from `agenda.ts`, and neither is ever CSS `capitalize`, which writes «14 De Noviembre»),
  **`meetingsLede`** (the count line and the reader's next date, on Inicio and the Calendario), **`addDaysIso`**
  ([jovenesEventView.ts](../app/utils/jovenesEventView.ts)) — a meeting's words, pure; never decides
  access. What is the READER's on a meeting is the agenda's `mySeats` over **`jovenesDayEntry`**
  (`calendarMinistry.ts`, the one shape of a meeting's people for the list and the day sheet); the
  Calendario names the plain Saturday meeting **`JOVENES_DAY_LABEL`** («Jóvenes»).
- **`rolloutAllows(feature, access)`**, **`navRolloutAllows(feature, isSuper)`**, **`ROLLOUT`**
  ([rollout.ts](../app/utils/rollout.ts)) — THE rollout registry (`hidden → superAdmin → admins →
  all`), keyed by feature name. The server gate is what pages and routes call; the nav copy is
  cosmetic (the session carries no ministry level, so at `admins` the nav shows the super-admin only).

### Availability proposals (ADR-0079)
- **`availabilityConflicts.ts`** ([availabilityConflicts.ts](../app/utils/availabilityConflicts.ts)) —
  the pure core: `findRoleConflicts` (a person seated in any of the five seats on a date in their
  `unavailableDates`, from CDMX today through `horizonMonths`), `proposeReplacement` (one seat at a
  time, all or nothing — an instrument or FOH seat nobody passes is proposed EMPTY (`to: null`,
  stored as `empty: true`), a voice seat needs a person, and when nobody free fits one, `moveUp`
  moves a singer of the same service into it and fills the seat they leave (three people, one
  service; the panel and email say «(pasa de BGV)»): the fillers' pool via `seatCandidates` → `serverPickCandidates`, their order —
  `orderByEffectiveLoad` for voices, `orderForFill` for the rows `fillInstruments` fills — and at most
  `MAX_TRIED_PER_SEAT` = 8 candidates through the weekend-voice eligibility check, `judgeTarget` and
  the month gate `compareVerdicts` over `monthCheckVerdict`), and `proposeFallbacks` (when a voice
  seat has nobody: up to `MAX_FALLBACK_OPTIONS` = 4 options that break the fewest rules, each with
  `breaks` — a stable key «Aplicar de todos modos» sends back as `waive`, and the Spanish line from
  `v3Copy.ts`/`ruleCopy.ts`). Never writes; never calls the solver.
- **`availabilityFixCommit.ts`** ([availabilityFixCommit.ts](../app/utils/availabilityFixCommit.ts)) —
  the ONE writer of `availabilityConflict` records, `server-only`: `sweepAvailabilityConflicts`
  (Production acts, elsewhere dry), its triggers `memberTick` / `availabilityTick`,
  `applyAvailabilityFix` («Aplicar»: re-judge, then `editRole`; with `waive`, «Aplicar de todos
  modos»: the option re-derived with exactly those breaks), `setConflictKept`
  («Mantener»/«Deshacer») and `readConflictPanel` (the panel's GET); the iPhone's four doors
  (`appAvailabilityDoor.ts`, A-M5) call the same functions. Every I/O is an injectable
  `AvailabilityDeps`. `transition` is the record table (plan §5.2).
- **`readOwnAvailability`**, **`normalizeOwnAvailability`**, **`commitOwnAvailability`**,
  **`availabilityDelta`** ([memberAvailabilityCommit.ts](../app/utils/memberAvailabilityCommit.ts)) — the ONE
  writer of a member's own days, `server-only`: the read (`OWN_AVAILABILITY_QUERY`), the date-keyed
  normalisation, the commit under `ifRevisionId` (a conflict re-reads and returns the winner; anything
  else rethrows) and the added/removed delta `memberTick` takes. Called by `PATCH /api/me/availability`
  and the app door. **`getMyAvailability`**, **`saveMyAvailability`**
  ([myAvailabilityDoor.ts](../app/utils/myAvailabilityDoor.ts)) — the iPhone's «Mi disponibilidad» (M-D1)
  after its guard: the calendar read, and the changes applied to a fresh read (one re-apply on a
  conflict), returning `{response, delta}` so the route schedules the trigger. Every I/O is an injectable
  `MyAvailabilityDoorDeps`. **`jovenesMeetingDays`**, **`serviceDayTones`**
  ([availabilityCalendar.ts](../app/utils/availabilityCalendar.ts)) — the calendar's service dots and Jóvenes
  meeting days, shared by `/me/disponibilidad` and the door so the two cannot drift.
- **`buildConflictEmail(lines)`** ([availabilityConflictEmail.ts](../app/utils/availabilityConflictEmail.ts))
  — the admins' «Conflictos de disponibilidad (N)» email, pure, light palette.
- **`assignedSeatsByRoleQuery(roleFilter)`** ([notifyTargets.ts](../app/utils/notifyTargets.ts)) —
  per service, the members in the five seats (the sweep's cheap pre-check).
- **`monthCheckVerdict(input)`** ([monthCheck.ts](../app/mcp/monthProposals/monthCheck.ts)) — the raw
  core verdict (instances, missed protections, the v3 eligibility, the rule table) the month gate
  compares; `entryFromRecord` ([storedEntries.ts](../app/mcp/monthProposals/storedEntries.ts)) is the
  stored month's fairness entry, shared with the saved-month editor.

### Auth & access (also see [AUTH_AND_SECURITY.md](AUTH_AND_SECURITY.md))
- **`getMemberAccess(sanityId)`**, **`isMemberActive(sanityId)`** ([memberAccess.ts](../app/utils/memberAccess.ts))
  — 30s-TTL live access/role snapshot. **`accessFromDoc(doc)`** (same file) is its pure
  normalization (active, `normalizeMinistries`, `managesMinistries`, `ministryRoles`) — the ONE
  place a stored member becomes an access snapshot; the equivalence test feeds it raw documents.
- **`isMinistryMember(access, id)`**, **`isMinistryManager(access, id)`**, **`levelIn`**,
  **`groupsIn`** ([ministryAccess.ts](../app/utils/ministryAccess.ts), ADR-0075) — the pure answers
  the ministry guards wrap; never open-code `access.role === "super-admin" || …` again.
- **`ledGroupsIn(access, ministry)`** ([ministryAccess.ts](../app/utils/ministryAccess.ts),
  ADR-0085) — THE answer to «which groups does this person lead»: `[]` unless a member whose level
  there is `leader`, then the normalized `leaderOf` (a subset of `groupsIn`). No admin or
  super-admin arm — test `isMinistryManager` first. Never compare a level with `"leader"` to decide
  access (`ledGroupsCoverage.test.ts`).
- **`plansInMinistry(access, ministry)`** ([ministryAccess.ts](../app/utils/ministryAccess.ts),
  ADR-0091) — «may plan in a leveled ministry»: its manager (an `admin` level, or super-admin) or a
  leader of at least one group (`ledGroupsIn` non-empty). The `/jovenes/admin` gate and «Planear» on
  the other three Jóvenes pages, and the native app's `{ ministry: "jovenes", as: "planner" }`
  level. A caller then narrows a non-manager to `ledGroupsIn`.
- **`requireAppSession(request, { needs })`** ([app/appAuth/requireAppSession.ts](../app/appAuth/requireAppSession.ts),
  ADR-0091) — THE guard of every `/api/app/v1/*` route, first statement, literal level: bearer
  token → grant → LIVE access → `meetsNeeds` ([levels.ts](../app/appAuth/levels.ts), the cookie
  guards' own predicates). Returns `{ ok: true, session: { sanityId, access, platform, grantId,
  origin } }` or a ready `Response` (401 `invalid_token`/`account_disabled`, 403, 404, 503).
- **`requireRecentSignIn(session)`** / **`recentSignInState(session)`** ([recentSignIn.ts](../app/appAuth/recentSignIn.ts),
  N-PF1 D3) — the step-up before the app's email and password changes: the grant's `createdAt` within
  `RECENT_SIGN_IN_MS` (10 min), read FRESH, null = not recent → 403 `REAUTH_REQUIRED`
  (`code: "reauth_required"`); the state twin never refuses (it feeds `/settings`' `recentSignIn`,
  `recentUntil`). Required by `recentSignInCoverage.test.ts` wherever an app route reaches `memberCommit`
  or `memberPasswordCommit`.
- **The member's own settings writers** (N-PF1; each shared by its `/api/me/*` route and the app door):
  `setOwnNotifPrefs` ([notifPrefsCommit.ts](../app/utils/notifPrefsCommit.ts), `EMAIL_PREF_FIELDS`),
  `setOwnTheme` ([themePrefCommit.ts](../app/utils/themePrefCommit.ts)), `rotateOwnFeed`
  ([calendarFeedCommit.ts](../app/utils/calendarFeedCommit.ts)), `setOwnPhoto`
  ([memberPhotoCommit.ts](../app/utils/memberPhotoCommit.ts), `PHOTO_MAX_BYTES`, `hasImageMagicBytes`),
  `setOwnPassword` ([memberPasswordCommit.ts](../app/utils/memberPasswordCommit.ts): 5 attempts per 15 min,
  reserved before the compare; `nextReservation` is the pure step, `reserveOn` the one implementation, shared with
  the unknown-email counters of [signInLimit.ts](../app/utils/signInLimit.ts), whose `checkSignIn` is the only
  password sign-in; a new password goes through `checkLeakedPassword`, [leakedPassword.ts](../app/utils/leakedPassword.ts)), `revokeOwnGrant`
  ([appGrantRevoke.ts](../app/appAuth/appGrantRevoke.ts)), and `resolvedEmailPrefs`
  ([notifyPrefs.ts](../app/utils/notifyPrefs.ts), the five switches through `wantsNotification`).
- **`normalizeMinistryRoles(raw, ministries)`**, **`isGroupId(ministry, x)`**,
  **`ASSIGNABLE_MINISTRY_IDS`**, **`LEVELED_MINISTRY_IDS`**, **`MINISTRY_LEVELS`**
  ([ministries.ts](../app/ministries.ts)) — the one reading of `teamMembers.ministryRoles` (fails
  closed; step 5 reads `leaderOf` — an absent or unusable one on a leader leads nothing,
  ADR-0085), the prototype-safe group check, and the readable-vs-writable split
  (`ALL_MINISTRY_IDS` reads, `ASSIGNABLE_MINISTRY_IDS` writes and offers). A request item is a
  whole `MinistryRole` (`leaderOf` always, `[]` unless a leader).
- **`validateMinistryRolesWrite(value, ministries)`**, **`ministryRolesForStorage(items)`**,
  **`droppedMinistryRolePaths(ministries)`**, **`worshipRoleWithoutWorship(role, ministries)`**
  ([ministries.ts](../app/ministries.ts)) — the members routes' write side of a level (strict,
  against the SAME request's `ministries`), its stored shape, the stale levels a ministries
  write clears, and the worship-role rule the API and the Studio `role` validation share.
- **`requireActiveSession()`**, **`requireActiveManager()`** ([authGuards.ts](../app/utils/authGuards.ts)).
- **`MIDDLEWARE_MATCHER`**, **`middlewareRuns(pathname)`** ([routeMatcher.ts](../app/utils/routeMatcher.ts))
  — the tested mirror of the `proxy.ts` matcher (keep in sync).
- **`ROLE_LABEL`**, **`roleLabel(role)`** ([roleLabel.ts](../app/utils/roleLabel.ts)) — the ONE Spanish
  wording of an app role (Super Admin / Admin / Editor / Miembro), read by the Personas chips and
  the member's own Perfil line (the «millones» pass, 2026-10-26; it was a map private to `MembersPanel`).

### Gating
- **`publishedSetlist(role, setlist)`** ([draftGating.ts](../app/utils/draftGating.ts)) — returns
  the setlist only if the (published-filtered) role exists (prevents draft song-list leaks).
- **`computePublishTransitions(current, target)`** ([publishTransitions.ts](../app/utils/publishTransitions.ts))
  — `{ toPatch, toNotify }`; only `false → published` notifies.
- **`draftToDayCardProps`** ([draftToDayCardProps.ts](../app/utils/draftToDayCardProps.ts)) — maps
  a solver-generated draft service into `DayCard` props for preview.
- **`paintsDayCard(card)`** ([paintsDayCard.ts](../app/utils/paintsDayCard.ts)) — whether a
  `DayCard` will render anything or return `null`. `DayCard` guards on it and the home
  page asks it before choosing between the "Esta semana" grid and an empty state, so the
  two can never disagree. Every key is required, so a call site that forgets one fails to
  compile. **It lives in `utils/`, not in `DayCard.tsx`, and must stay there:**
  `DayCard.tsx` is `"use client"` and the home page is a Server Component, so importing
  the predicate from the component hands back a client reference rather than the
  function. That took `/` down in production on 2026-09-02 — see
  [ADR-0028](adr/0028-shared-predicates-live-outside-client-modules.md).

### Unsaved-work fingerprints
Two editors warn before discarding work, and each compares a stable fingerprint of the
state a save actually persists against the last saved one.
- **`snapshot(dates, notes)`** ([useAvailability.ts](../app/components/availability/useAvailability.ts))
  — feeds `dirty`, the "Cambios sin guardar" marker and the `beforeunload` guard. It lives in
  the hook that owns the availability edits and the revision-guarded save, not in the view
  that draws them: `MyAvailabilityPanel` (on `/me/disponibilidad`, F3) calls `useAvailability`
  ONCE and hands that state down to `AvailabilityGrid`, which only renders — a second hook call
  would be a second revision racing the first into the same document. The hook's
  `applyRange(startIso, endIso, add)` (F1, Frank's look) is the same shape as `applyRecurring`
  but for a contiguous inclusive span rather than a weekday pattern — a special service mid-week
  the old ten weekend rows could not express. It skips days before `todayIso` at either end,
  caps the span at 366 days, and no-ops on a reversed range; its one caller since F3 is the
  grid's drag-select release (the Desde/Hasta `DateField`s F2 added were retired with the grid's
  «Rango por fechas» disclosure).
- **`proposalSnapshot(songs, teamNotes, leadNotes, proposalId, pastorMessage?)`**
  ([ProposalEditor.tsx](../app/\(client\)/me/propose/[roleId]/ProposalEditor.tsx)) — the same
  job for the setlist proposal editor. Takes the proposal id because `lead_notes` is only
  sent while no proposal document exists, so it must leave the fingerprint at exactly the
  moment it leaves the payload. While it differs, leaving asks in the page's own dialog: «Volver», any
  link, and the browser's Back, for which the first change adds one history entry for the same page.
  Closing the tab or reloading gets only the browser's own question.

### Popover placement
- **`popoverPosition(rect, viewportW, viewportH)`**
  ([NotePopover.tsx](../app/components/availability/NotePopover.tsx)) — placement for the
  availability note popover, pure so the flip and the clamps are testable (jsdom reports
  every rect as zero). The popover recomputes from its anchor (a weekend toggle's «Razón»
  button or a grid day) on scroll; it must NOT close on scroll, because the mobile keyboard
  fires scroll and resize. `y` is clamped to a minimum of 8px so flipping above a day near
  the top of a short viewport — including a drag-select range (F2) anchored to the first
  mounted day after a page flip — cannot push the popover negative.

### Mobile / accessibility
- **`textZoom.ts`** — text-scale presets (`auto`/1.0/1.2/1.4/1.6), `getStoredMode`/`setStoredMode`
  (localStorage), `applyScale`, which writes `-webkit-text-size-adjust` (phones and tablets only; a computer ignores it). Only TEXT scales;
  px/rem boxes do not, which is what `textZoomLayout.test.ts` guards after the «Máximo» layout
  breakage of 2026-09-13. Font-relative lengths (`em`, `ch`) DO follow the adjustment in WebKit,
  verified in the iOS Simulator.
- **`useTransientValue.ts`** — `[value, show, reset, hold] = useTransientValue(idle, ms)`. A
  value that reverts to `idle` after `ms`: an inline, in-place flash next to the control
  that produced it, e.g. `MonthGenerator`'s swap toast — never the fixed `useToast` stack
  ("Guardado ✓" on `/me` is a `useToast` toast now, not this). **Use it instead of
  `setTimeout(() => setToast(null), …)`** — eight sites had
  hand-rolled that and all eight leaked the timer, so a second toast inside the window
  inherited the first one's clock. The costly pair is success-then-error: the error is the
  message that flashes and disappears, and the toast is often the only signal a mutation
  failed. A ninth, `MonthGenerator`'s swap toast, was not ONLY that pattern — it mixes transient
  and persistent messages through one slot, and briefly lost its persistent ones to a blanket
  conversion (caught in review).
  - `reset` returns to idle now and cancels the timer, for invalidation that is not time-based.
  - `hold` shows a value that must PERSIST until something replaces it, cancelling any pending
    timer. Reach for it when dismissing the message would destroy information — a report that a
    write landed but could not be verified, or a recovery control rendered inside the message.
  - NOTE: all three callbacks are `useCallback`s, not `useState` setters — ESLint cannot assume
    they are stable, so name them in an effect's dependency array.
- **`focusTrap.ts`** (`trapTabTarget` pure tab math) + **`useFocusTrap.ts`** (retired
  2026-09-09 — no production consumer since M0b-1; kept because `app/utils/__tests__/
  dialogSemantics.test.ts` accepts `useFocusTrap` or `trapTabTarget` as proof of focus
  management). **Any overlay with a dismissable scrim must be focus-managed** — use
  `CueDialog`; a bespoke overlay may call `trapTabTarget` directly. A clickable full-bleed
  `bg-scrim` means content is stacked over a still-interactive page, so the overlay also
  needs `role="dialog"`, `aria-modal`, a name, and Escape. `dialogSemantics.test.ts`
  enumerates every overlay drawn with a clickable `bg-scrim` and fails on one that skips
  this (per file, and keyed to that token — see its header for what it cannot see);
  `NOT_A_DIALOG` there holds the justified exemptions (none today — `BottomNav`'s sheet
  became a `CueDialog` in M1 and its exemption went with it).

### Colour inventory & token guards (light-mode migration, Child A1)
- **`scripts/colour-inventory.mjs`** — emits every colour decision in `app/**` (plus
  `tailwind.config.ts`, a named out-of-glob input) as stable, sorted JSON, each row
  dispositioned to the child that owns it: `B`, `C`, `D`, `keep` or `exempt`. Run
  `node scripts/colour-inventory.mjs`; `--stdout` prints without writing. **Importing the
  module is pure** — side effects run only when it is the entry point, because the guard
  imports it and an import that wrote the artifact would make the comparison vacuous.
  **This output supersedes every hand-count in the planning documents.**
- **`scripts/lib/strip-comments.mjs`** — blanks comments while preserving byte offsets, so a
  colour named in prose is never counted. Takes `{ syntax: "js" | "css" }`: `//` is a comment
  in JS/TS and is **not** one in CSS, where blanking to end-of-line would corrupt any
  `url(https://…)`. `protectedReadAudit.ts` re-exports it, so there is one implementation.
- **`__tests__/colourInventory.test.ts`** — fails when a live scan diverges from the committed
  artifact. Keyed on file + normalised utility + value, **never line numbers**, so an
  unrelated commit that shifts a line leaves it green by design. Also proves the scanner
  detects each category against a synthetic source.
- **`__tests__/brandCss.test.ts`** — structural guard for the token file. (a) every colour
  `var()` referenced across `app/**` + `tailwind.config.ts` is declared **in `brand.css`
  only** — `tailwind.config.ts` declares zero custom properties, so treating it as a
  declaration source would make the guard permanently green. (b) theme parity, **dormant**
  until `.light` declares its first custom property in Child D. Note `brand.css` is outside
  *lint* but not ungated: `admin/__tests__/participationAlongside.test.tsx` also pins it.

### Types & providers
- **`interface.tsx`** — shared domain TS interfaces (no runtime): `Post`, `Tag`, `Author`,
  `TeamMember`, `SundayRole`/`SaturdayRole`/`SpecialRole`, `SetlistProposal`, etc.
- **`Provider.tsx`** — client root provider: `SessionProvider` → `ThemeProvider`
  (`defaultTheme="system"`, `enableSystem={true}`) → **`ThemeBootstrap`**
  → `PlayerProvider` → `CueDialogProvider`.
  **`defaultTheme="system"` and `enableSystem={true}` are ONE change, in both directions.**
  With `enableSystem` false, next-themes resolves nothing for a `"system"` theme: it strips
  `light`/`dark` and adds a literal `system` class, leaving no theme class at all and no
  error. The default also exists in **three** places that cannot share a constant —
  here, `ThemeBootstrap`'s unset-with-a-mirror repair, and `THEME_MIGRATION_SCRIPT`'s
  `catch` — and `themeWiring.test.ts` asserts all three as a set.
- **`ThemeBootstrap.tsx`** — reads the member's `themePref` from `GET /api/me`, calls
  `setTheme` with it, and exposes the **literal** value (never the resolved theme) to
  `ThemeControl` via context. Wraps `children` rather than rendering beside them, because the
  control sits several layers below `Provider` and props cannot reach it. Skips the fetch
  entirely while impersonating, and gates on `useSession().status === "authenticated"`.
  Also swaps `<meta name="theme-color">` on the resolved theme, null-guarded because
  `(admin)/layout.tsx` exports no `viewport`.
- **`themePref.ts`** — the fetch/validate helper, `clearThemeMirror()`, and
  `THEME_MIGRATION_SCRIPT`. **Carries no `"use client"`** (both root layouts import the script
  constant as Server Components) and wraps every `localStorage` access, because
  `clearThemeMirror()` runs inside four sign-out `onClick` handlers where a throw would abort
  the handler before `signOut()`.

- **`ui/ThemeControl.tsx`** — the `/me` theme picker. **Three states:** Oscuro, Claro, and
  *never chosen* (neither button pressed) — an unset `themePref` is Child F's cohort signal
  and no route can restore it, so the control must not write on mount. Binds to the literal
  `themePref` from `ThemeBootstrap`'s context, never to `resolvedTheme` (which is `"dark"` for
  an explicit-Dark member and an unset one alike). **PATCHes first and paints only on
  `res.ok`** — an optimistic paint whose write failed would strand the member in a theme they
  never persisted, with no later load able to correct it. Hidden while impersonating (returns
  `null`). **A section in the page's own type since the «millones» pass (2026-10-26):** the
  `SHEET_TITLE` «Tema» (`h2#tema-h`), a 15 px hint and the house `SegmentedControl` `filled` and
  full width (`[&>button]:flex-1`), the options reading «Dispositivo / Oscuro / Claro» («Seguir
  sistema» wrapped its third of the bar at «Máximo» text size); the `bare` prop and the card
  chrome it removed are gone with `SettingsCard`'s card. `id="tema"` still renders, so the
  avatar menu's `/me/ajustes#tema` anchor lands on something.

**Two PWA remnants, recorded together.** `appleWebApp.statusBarStyle` stays
`black-translucent`: it is what makes the WebView extend under the iOS status bar, and every
light-appropriate value is non-translucent, so swapping it would collapse
`env(safe-area-inset-top)` and move `Navbar`/`CueDialog`/`PlannerGrid` on every toggle —
geometry, not colour. And `manifest.webmanifest`'s `theme_color` is read at install time and
cannot follow a runtime theme. **So an installed iOS PWA keeps dark chrome in light mode.**
Both are fixed by the iOS work, not by a colour change.

**Two client-side storage keys**, neither a secret, both persistent state worth not
"cleaning up": **`theme`** is next-themes' own mirror — a paint cache, not the source of
truth (`themePref` on the member document is), cleared at sign-out so a shared device does
not show one member's theme to the next; and **`owt-theme-migrated`** is the one-time flag for
the legacy-mirror reconciliation that runs before the seed in both root layouts.

A third key, **`owt-theme-announced`**, was Child F's per-device dismissal flag for the `/me`
theme banner. Nothing reads or writes it since 2026-09-13: the banner was retired because a
per-storage-jar flag kept re-showing it to members who had dismissed it ([ADR-0033](adr/0033-the-theme-announcement-is-retired.md)).
**Do not reuse the name** — dismissed jars still hold `"1"`, so a future banner on that key
would be invisible to exactly the members who saw the old one.

---

## `app/context/` — the single global context

**`PlayerContext.tsx`** ([PlayerContext.tsx](../app/context/PlayerContext.tsx)) — exposed via
`PlayerProvider` + `usePlayer()` (throws outside the provider). Holds two feature areas:
- **Audio player** — one shared `HTMLAudioElement`; `player: {track, isPlaying, loading}` +
  `playTrack`/`togglePlay`/`closePlayer`/`seek`/`getAudio`. A refused `play()` (iOS outside a
  gesture, a failed load) flips `isPlaying` back to false, so the transport never shows ‖ over silence.
  `loading` («Cargando…») runs from the tap to the first sound, and on a stall. A failed load moves a run on in
  silence; with no next track it raises `loadFailures`, which `AudioPlayer` turns into the toast, and the next tap loads it again.
- **Runs** (2026-10-22, «Ensayar el setlist») — `queue: {tracks, index} | null` +
  `playQueue(tracks, index?)` / `skip(±1)`. A run advances by itself on `ended` through the SAME
  element (a locked phone keeps playing), stops after its last track, and is ended by `playTrack`
  (a song's own list) and `closePlayer`. `skip(-1)` restarts the current track past 3 s. While a
  run exists, the Media Session ⏭/⏮ (lock screen, headphones) call `skip`.
- **Song sheet overlay** — `sheet`/`sheetLoading`/`sheetError`/`sheetPlayKey` +
  `sheetPlace` + `openSheet(songId, playKey?, at?)` (fetches `/api/song/{id}`; `at` is its place in the set
  it was opened from) / `retrySheet` / `closeSheet`.

**Performance note:** the value is `useMemo`'d over state + stable callbacks so the ~140 song
rows don't all re-render on every provider render. Consumers: `AudioPlayer`, `DayCard`,
`SongSheet`, `LibraryRow`, `SongAudioSection`.

---

## `app/components/` — inventory (157 `.tsx` files: 42 top-level + 31 admin + 7 kids + 30 ui + 11 song + 4 availability + 4 assistant + 4 service + 22 jovenes + 2 account; recounted 2026-11-17 for `LibraryShelf` and `SongHeroCover`, ADR-0088 part 2)

Legend: **[C]** client, **[S]** server.

### Songs (browse / play / sheet)
| Component | Purpose |
|-----------|---------|
| `SongSheet` [C] | Full lyrics + chords overlay (PortableText, focus-trapped, play-history) — driven by `PlayerContext`. **ADR-0088 part 2 (2026-11-17):** the album's cover stands beside the «original · artista» line, the pills full width under it (`SongCover size="lg"`, 76 px, `songCoverUrl(sheet.cover, "shelf")`; `/api/song/[id]` projects `cover` with `POST_COVER_GROQ`) — only for a song that has one, never an empty tile. **ADR-0070's Biblioteca pass (2026-10-24):** the song page's system at sheet size. CueDialog's own head keeps the ONE heading — the Spanish name alone (`splitSongTitle(...).main`, as the song page heads; the catalogue string would repeat the original a line above the next line); under it «original · artista» at 17 px, then the key / BPM / compás as 48 px rings — the key pill in the display face and the SECOND brand colour (`text-key-fg`, ADR-0071) with «orig. A» INSIDE it when the set's `sheetPlayKey` differs from the written key, the BPM a real `TempoPill` (`enabled={isOpen}`) when `bpm` parses to a positive number and the same ring as static text when it does not («libre»), the compás the same ring. Sections are `SHEET_TITLE` over hairline rows (`divide-y divide-ink/[0.10] border-y`): «Ensayo» (`RehearsalPlayer`), «Audio» (one row per track, `Button round` / `roundCta` for the LOADED one with `PlayPauseGlyph`, the tone under the name through `formatKey`), «Acordes» (the chord PDFs, a 44 px disc with the PDF glyph, «PDF · tono G»), «Últimas veces tocada» (the day in full — «Domingo 11 de octubre de 2026», `formatHistoryDate`, the song page's own — a row with a set tints on hover, since every span in it sets its own colour, «Dirigió»/«Dirigieron» + the leaders with 20 px photos or initials (nothing when nobody is recorded), the key played as a rose hairline pill, a chevron and the `SetlistPopover` when the entry carries its set) and «Ver la página completa» as the LAST row with an arrow. The lyric labels are `LYRIC_EYEBROW`, the body 17 px. The sticky `AudioTransport` keeps its place under the Audio rows with a hairline top. From a set, «‹ 2 de 5 ›» stands beside the title and a swipe changes the song (ADR-0113); while the next one loads its name, its key and the sheet's height stay. Tested (`songSheet.test.tsx`). |
| `ChordChart` [C] | A song's charts on its page and its sheet: the version tabs, the one row of controls (`KeyStepper`, or `ChordsHidden` while the chords are off) and the chart through `ChartLines`. Which chart is on screen and how far it is moved come from `useOpenChart`, the hook Atril uses too: the page's `TransposeProvider` when there is one, else a seat of its own; with `place` (`keyPlace`) that seat is the pick shared with Atril. A key change remounts nothing: only the chords move, each with its CSS step (`animate-chord-up`/`-down`). Tested. |
| `TransposeProvider` / `useTransposeOptional` [C] | `app/components/song/` — the ONE transposition seat for a song page, `useSongSeat` (`app/utils/`) in a context: `nativeKey`, `semitones` (always wrapped into 0..11 by `setSemitones`), `soundingKey` (null when the song has no key), `chart` (the version on screen, null for the opening one) and `openChart`. With `place` the value is not the provider's but the pick kept in `songKeys.ts`, so Atril and the page read and write one key. `useTransposeOptional()` returns null outside a provider, and `ChordChart` then takes a seat of its own (the sheet from the library, the gallery). The song page seats `nativeKey` on the key of the chart `ChordChart` opens on when that chart is ChordPro (`songSeat`: the first one, or the one a `?tono=` service key picks, which also sets `initialSemitones`), falling back to `post.key` — a chart may be written in another key than the song, and the dial, the drawer's «(original)» hint and the chart's own readout all have to name the same one. Tested. |
| `songKeys.ts`, `useSongSeat.ts` | `app/utils/` — the chart and key a person left a song in, in memory, filed by the song and the service's key by pitch (`keyPlace`): the iPhone's `SongKeyMemory`. `soundingKeyOf` answers the key a song sounds in on Atril's head and foot. Tested. |
| `SongAudioSection` [C] | A song's audio tracks (the legacy `audioTracks`, not the rehearsal mixes), wired to the player. Since ADR-0070's Canción pass it draws the same hairline rows as `RehearsalPlayer`: `Button variant="roundCta"` on the loaded row (toggles), `round` on the others (loads), the `Equalizer` while it sounds, an icon-only «Descargar <track>» link. |
| `SeekBar` [C] | `app/components/song/SeekBar.tsx` — `{ progress, label, onSeek? }` (no `className`: the row indents a wrapper, see `RehearsalPlayer`): the loaded row's seek control when the mix carries NO envelope (the full-band mix — abletonnl renders peaks for the isolated instruments only). It takes the slot `Waveform` takes on an isolated row, same 40 px height, the same seek maths as `Waveform` (`seekFractionAt` / `seekStep` in `rehearsalMixes.ts`: a synthetic `detail === 0` click never seeks to 0, ←/→ step 5 %); the played fill and the playhead paint in the accent only once `progress > 0`. With `onSeek` a `<button>`, without it a `role="img"` — never both. Tested. |
| `SongHeroPills` [C] | `app/components/song/` — the song hero's key / BPM / compás row AND the transposer drawer under it. The compás is said inside the BPM pill (2026-12-26: alone, it took a phone's second row), and has its own only for a song with no usable tempo. The key is a `KeyDial` only when the drawer has something to move — `transposable` (the song carries a ChordPro chart) or `mixTones` with more than one key (rehearsal mixes the `RehearsalPlayer` will switch between) — and the written key parses; otherwise it stays a static badge in the SAME 48 px ring the dial wears (ADR-0070, Canción — not the sheet's `.brand-key-dial` chip), because a drawer with nothing to move is a control that lies. A key that has a mix carries a dot at the pill's bottom edge (the control's `mark` — placed from inside the label it sat on the glyph, 2026-10-24) and «con mix de ensayo» in its accessible name. The drawer is a `Collapse` holding the ONE 12-key `SegmentedControl` — `KeyStepper`'s ± pair steps the same provider value, so hero and chart can never disagree. `originalKey` reads «orig. G» beside the sounding key while the two differ. `trailing` (play) keeps the trailing edge on a phone, and the pills wrap beside it. Each option's visible label is wrapped in `normal-case` — the control uppercases its options for CALENDARIO / LISTA, and a flat left alone reads "EB". A BPM the page could not parse into a number arrives as `bpmText` and renders as the static pill it always was: a tapable tempo needs a number, legacy text still deserves to be shown. Tested. |
| `ChartLines` [C] | `app/components/song/` — the ONE drawing of a ChordPro chart (page, sheet, Atril): `{ content, semitones, soundingKey, showChords, step? }`. `data-line` on every line is what Atril pages by. What is a chord (`isChordBracket`) wears `text-chord-fg`, a colour nothing else uses, and moves; «[Coro]» or «[x2]» stays as typed, muted. |
| `KeyStepper` [C] | `app/components/song/` — − key +, the capo always under it; once moved, a ↺ beside the key and the key itself is the way back: `home`, the key the service plays the song in, or the written one outside of a service. The row never changes size. |
| `ChordsHidden` [C] | `app/components/song/` — «Acordes ocultos · Mostrar», in the key row's place while the chords are off, on the page, the sheet and Atril. |
| `SongReadingHeader` [C] | `app/components/song/` — the head of a song's words: the title (hidden by `named` where the menu right above already says it), the caller's controls («Atril») and «Aa», which opens the letter size, the chords' switch and what is used now and then (`folded`: the autoscroll). |
| `useSongParts` [C] | `app/components/song/` — the parts of the words on screen (Verso, Coro, Puente) and the way to each, for the «Letra» tab of the song's menu. The names come from the text (`songParts`, of the open chart or of the lyric through `bodyToLyrics`); where each stands, from its heading's `data-part`. A chart in plain text has none. |
| `StageMode`, `StageButton`/`StageSetButton`, `NextInSet` [C] | `app/components/song/` — Atril, the one «Atril» pill (a song's, a whole set's) and «Sigue: …». The set comes from `StageContext` (`useStage`), remembered per tab by `utils/stage.ts`. A song belongs to that set only at the PLACE it was opened from (`at`: `openSheet`'s third argument, `?lugar=` on the page), with its slug and key as the check. `nextPageTop`/`prevPageTop`/`lastPageTop` cut pages on whole lines, and the stand keeps the top line when the letters or the screen change (ADR-0102). Opening pushes one history entry, so the browser's Back closes it. |
| `SetStepper`, `useSongTurn`, `SongTurnProvider`/`SongTurnPages`/`NavbarSongSteps` [C] | `app/components/song/` — changing songs inside a set (ADR-0113): «‹ 2 de 5 ›» and, on touch, a sideways swipe. `stepsInRun` (`utils/stage.ts`) says what is at the sides; null (no set, a set of one, the Biblioteca) means no arrows and no swipe. The arrows stay out of what moves: beside the title in the sheet's head (`CueDialog` `headAction`), and in the top bar on the page, in the place of the author and the next service (`NavbarSongSteps`, a context the page provides). An end's arrow is `aria-disabled`, never `disabled`, so it keeps the focus. The sheet opens the next song with `openSheet` in place; the page with `router.replace`, so Back goes to the service («Sigue» still pushes). `arrivingSong.ts` carries the name, the key and the pressed arrow over the page change, for `loading.tsx` (`ArrivingSongPage`) and the page after it. A control dragged sideways carries `data-keeps-swipe` (`useScrub` gives it, `AudioTransport` has it). |
| `SongPageAhead` [N], `SongSheetAhead` [C] | `app/components/song/` — the head of a song before it loads, at its page's size and its sheet's: with its name and key when the set knows them, all grey when nothing does. Also what comes in under the finger. |
| `useSongAudio` | `app/components/song/` — what «play» means on a song's page: the member's own mix in the sounding key, else the full band, else the first track. Hero and `PracticeCluster` share it. |
| `useScrub`, `ScrubMarks`, `PracticeControls` | `app/components/song/` — dragging along a mix (the sound moves once, on release), the time under the finger and the repeated part, and the speed and «Repetir una parte» (`PlayerContext` `rate`, `loop`, `markLoop`). The speed lasts while the SAME song is practised (by slug) and the transport says it («0.75×»); only a complete part is ended by leaving it. |
| `KeepAwake`, `useWakeLock` | the screen stays on while a song's words are open. |
| `KeyDial` [C] | `app/components/song/` — the hero key as a disclosure button. Same chrome as the static badge — a 48 px ring, the key in the display face at `text-2xl` (ADR-0070, Canción; `.brand-key-dial` stays the sheet's and the library's chip) — (R4 ruling 8: a transposable song does not get a different-looking key, it gets one you can press), a `NumberRoll` readout of the SOUNDING key from `useTransposeOptional()` and a chevron that rotates when open. `keyLabel` is what it reads when there is no provider value to read — `SongHeroPills` passes the key the page seated the provider on (the first chart's key on a transposable song), so the dial never paints a different key from the chart. Tested. |
| `TempoPill` [C] | `app/components/song/` — the BPM pill, tapped to beat AND click the song's tempo (`{ bpm, timeSig?, enabled? }`). The ONE tempo control on two surfaces (F2, ruling 14) with ONE chrome since ADR-0070's Biblioteca pass (2026-10-24; `size` retired with the sheet's old meta row): the song hero and `SongSheet`'s hero row both render the 48 px ring the key and the compás wear — body face, an accent dot before «N BPM», no console skin and no uppercase — same ring, same click. TWO CLOCKS (F1, ruling 11): the RING is CSS and has no timer (R4 ruling 7) — `.brand-tempo-pill::after` in `brand.css` scales and fades once per beat at the pill's own `--tempo-period` (`tempoPeriodMs(bpm)`), so nothing drifts and the global reduced-motion rule collapses it with everything else — while the CLICK is a `createMetronome` (`metronome.ts`) built on the FIRST tap, from `bpm` + `beatsPerBar(timeSig)`, and stopped on the second tap, on a hidden tab (through its `onStop`), on unmount and whenever `bpm`/`timeSig` change underneath a running beat (the metronome is built from the props of the tap, so a changed tempo drops it rather than beating the old one). `enabled={false}` (F2, ruling 16 — `SongSheet` passes `enabled={isOpen}`) stops it and drops the pressed state without waiting for an unmount, for a surface that is dismissed but kept mounted, and the handler takes no tap while it is false (never `disabled`, so the chrome and focus behaviour are unchanged). ONE metronome sounds app-wide (ruling 15): a second pill's tap takes the floor and this one un-presses through its `onStop`. Tap = ring + click, no separate silent mode (ruling 13); on iOS the click obeys the silent switch, because Web Audio does. `data-active` is absent while idle. Tested — including that the timer count is zero before the first tap, after the second, after a dismissal and after unmount, and that it wears the hero's ring. |
| `metronome.ts` (`createMetronome`, `CLICK`) | `app/components/song/` — the click under the tempo ring (R4 ruling 11), `TempoPill`'s only import. Browser-only but React-free and `motion`-free. A "tale of two clocks" LOOKAHEAD SCHEDULER: a self-rescheduling `setTimeout` every `CLICK.lookaheadMs` (25 ms) books every beat falling inside the next `CLICK.scheduleAheadMs` (100 ms) on `ctx.currentTime`, each one an `OscillatorNode` (sine; `accentHz` 1000 on beat 1 of the bar, `beatHz` 800 otherwise) through a `GainNode` ramped to silence over `CLICK.lengthMs`. Never a `setInterval` — a stop must never race a queued tick. A tick that ran LATE skips the beats already behind the clock and keeps the bar's accent phase, because `osc.start(pastTime)` fires immediately and a stall would otherwise flam every missed click at once. `stop()` clears the loop, stops every oscillator it had already booked BY HAND — suspending only freezes the clock those clicks are pinned to, so they would sound off-phase on the next resume — and then suspends the context, never closes it (a closed context cannot be resumed). The booked list is pruned on every tick, so a rehearsal-long run holds at most one scheduling window of nodes. The `AudioContext` is created LAZILY on the first `start()`, which therefore has to be called from a user gesture, and is reused across starts; where none exists (prefixed or not) `start()` is a silent no-op and the pill still rings. A `visibilitychange` to hidden stops and reports through `onStop`. ONE metronome sounds at a time, APP-WIDE (F2, ruling 15): the module holds a "current" and a `start()` takes the floor from whoever had it, stopping that instance and reporting through ITS `onStop` so its pill un-presses instead of ringing over silence — two pills can be on screen together (the song hero under a `SongSheet` opened over it) and two tempos at once is noise. A pill that cannot sound at all (no Web Audio) never silences the one that can, and a late `stop()` from the loser's own cleanup does not release the new holder's floor. `stopCurrentMetronome()` silences whatever is sounding from outside any instance. Tested in `app/components/song/__tests__/metronome.test.ts` — including the stalled-clock catch-up, the hand-stop and the hand-over. |
| `LyricsAutoscroll` [C] | `app/components/song/` — the «Autoscroll» row of «Aa»'s panel, «Empezar» / «Detener» (R4 ruling 6; folded there 2026-12-27, Frank: «puede ser una opción secundaria»): hands-free lyrics at the song's own tempo. While it is on, a fixed bar (portalled to `body`, so it outlives the panel) holds slower / pause / faster / stop (`AUTOSCROLL_RATES`, `stepAutoscrollRate` in `practice.ts`). Drives the WINDOW (`window.scrollTo(0, y)` per frame), never a transform on the section — a transformed ancestor becomes the containing block for every `position: fixed` descendant (ADR-0031), and the audio transport, toasts and song FAB all live on this route. `requestAnimationFrame` only, never `setInterval`: `dt` is the gap between two real frame timestamps, clamped to 50 ms so a backgrounded tab cannot leap. Speed is `autoscrollPxPerSecond(el.offsetHeight, lines, bpm)` measured once at start (`bpm: null` → `DEFAULT_BPM`); `lines` is the ChordPro chart's `countLyricLines` or, for PortableText, one block ≈ one line (an approximation the clamped speed absorbs). Stops itself when the section's `bottom <= window.innerHeight - bottomInset`, where `bottomInset` is the phone tab bar's published `--bottom-nav-h` plus the audio transport's measured height (`.audio-player`) — the last line has to clear the furniture over the bottom of the viewport, not the viewport's edge. Re-measured at every resume, since the transport appears the moment someone taps play. A `touchstart` / non-mouse `pointerdown` pauses; `touchend`, `touchcancel` and `pointerup` lift it (a promoted drag fires `touchcancel`, never `touchend` — miss it and the pill sits on «Detener» for good). **Never `pointercancel`:** Chrome Android and iOS Safari fire it the moment a touch becomes a pan, with the finger still down, so binding it as a lift resumes the loop under the drag and fights the momentum; a genuinely cancelled touch reports `touchcancel` anyway. A lift that actually scrolled waits for `scrollend` rather than resuming into iOS momentum, arming a 400 ms (`SCROLLEND_FALLBACK_MS`) `setTimeout` backstop that resumes on its own if `scrollend` never arrives — cleared on `scrollend`, toggle-off, unmount, at the TOP of every lift (one gesture lifts twice, `pointerup` then `touchend`, and re-arming over the handle would orphan the first timer into a resume with no listeners left) and on the next `down()` — a finger back on the glass inside the 400 ms window must beat the timer, which `resume()` also enforces by returning early while `touching`; a lift that scrolled nothing resumes at once. Resume re-seeds `y` from `window.scrollY` and keeps re-seeding for the next 3 frames, but never every frame — at low speeds a sub-pixel advance rounds back to the same scroll offset and the loop would stall. A `wheel` ends the run outright, because a mouse has no lift event to resume on and a control reading «Detener» over a still page lies (scrollbar and keyboard scrolls are not intercepted — phone-first by design). The pill carries `min-h-[44px]`. Every listener is `{ passive: true }`; the teardown cancels the frame, clears the timer and sets `finished`, so no late callback can resume a run that is over. **Not offered at all when the section already fits the viewport (F3):** on mount and on `resize` it compares `el.offsetHeight` against `window.innerHeight` minus the same bottom inset and the section's resolved `scroll-margin-top`, and renders `null` when there is nothing to scroll — the run's end check is true on its first frame for a short lyric, so the pill used to toggle itself off the instant it was tapped. Tested. |
| `AudioPlayer` [C] | Global bottom audio bar (scrub/time). Inside a run (`queue`) its `AudioTransport` adds ⏮/⏭ and «2/3» (`queue`/`onSkip` props, also passed by `SongSheet`). Publishes its MEASURED height as `--audio-player-h` on `<html>` while it shows, so the assistant bubble sits above it. |
| `PracticePlaylistButton` [C] | «Ensayar el setlist» (2026-10-22): `{ songs, mySeat?, accentVar, variant? }`. Its menu plays the set's **rehearsal mixes** in setlist order as ONE run (`buildRehearsalQueue` → `playQueue`): «Banda completa», plus the viewer's instrument «al frente» when `mySeat` (their instrument seat in THIS service, from `DayCard`) maps through `SEAT_TO_FAMILY`. The mixes are read from `/api/rehearsal-queue` when the menu OPENS (cached per id list, a failed read forgotten), so a tap that lands after the read starts the audio inside the gesture iOS requires; a song with no mixes is skipped and named in a toast (needs `ToastProvider`). Below a `MenuSeparator` the YouTube playlist stays — «Video con letra» (`letras`, what the voices rehearse with) and «Referencia» (`musica`) — through the popup reserved inside the tap. `variant?: "inline" \| "hero"` is chrome only — the menu, popup reservation and failure states are shared; `inline` is the accent pill on the Setlist rail, `hero` is the run sheet's one call to action: `Button variant="cta"`, full width, «Ensayar el setlist» (the Inicio redesign, 2026-10-21; the `Menu` takes `className="block w-full"` so the trigger can span the card). |
| `TutorialPoster` [C] | `app/components/song/` — **a tutorial embed that costs nothing until it is asked for (R6, spec §19.5 row "Tutorial embeds", decision P)**. Three YouTube iframes used to boot on every song-page load; each one now paints YouTube's own still (`i.ytimg.com/vi/<id>/hqdefault.jpg` through `next/image`, allow-listed in `next.config.mjs`) under a centred `Button variant="primary" size="lg"` «Reproducir», and mounts the player inside a `Presence variant="fade"` on press. The id comes from `extractYouTubeId`; a url it cannot parse (a Vimeo link, a bare embed URL) renders today's raw iframe unchanged — the poster is an enhancement for YouTube, never a gate. `url` is OPTIONAL because the Sanity `tutorial` object requires neither field, and a row with no url renders nothing rather than an iframe with no `src`. The image's `alt` is empty: the button carries the accessible name. |

### Rehearsal (`app/components/song/`, pure logic in `app/utils/rehearsalMixes.ts`)
| Component | Purpose |
|-----------|---------|
| `rehearsalQueue.ts` | `app/utils/` — «Ensayar el setlist»'s pure half, neutral. `pickQueueMix(mixes, key, family)` — per song, the key is the set's `play_key` (else the song's key) resolved by `mixesForKey` (nearest rendered key); `family` null = the full band, else that family's first track, falling back to the full band. `buildRehearsalQueue(songs, mixesBySong, family)` → `{ tracks, skipped }` in setlist order, every URL `mixUrl(songId, key)` = `/api/audio/[song]/[key]`; songs with no mixes land in `skipped`. `pickRehearsalRun(songs, mixesBySong, family)` → `{ picked: { song, mix, position }[], skipped }` is the choice alone, shared with the apps' door. |
| `appRehearsal.ts` | `app/utils/` — «Ensayar el setlist» for the native apps, neutral. `buildAppRehearsal(service, rows)` → the wire shape of `/api/app/v1/services/[roleId]/rehearsal`; `rehearsalFamily(service)` the caller's instrument; `rehearsalPeakKeys` / `withRehearsalBars` add the waveform of the chosen instrument mixes only. |
| `rehearsalMixes.ts` | `app/utils/` — the rehearsal player's pure half, neutral (no `"use client"`, no client imports) so the song page, a Server Component, may call `preselectMix` (ADR-0028). `groupMixes(mixes)` buckets `full` mixes first, then `up` mixes by `family` in `FAMILY_ORDER` (bass, keys, organ, synth, drums, electric, acoustic), each group sorted by `track` with an `es` collator. `preselectMix(mixes, instruments?)` — the mix highlighted on arrival: the first track of the family the member's FIRST declared instrument maps to (`SEAT_TO_FAMILY`), else the full mix, else the first mix; highlight only, nothing autoplays. `waveformBars(peaks, bars)` collapses the 600-value 0–255 envelope to `bars` values in 0..1 (max per slice) for the canvas. `isActiveAt(active, seconds)` reads the `[[s,e]…]` spans. `mixTones(mixes)` — the keys a song has mixes in, one spelling per pitch, in pitch order. `mixesForKey(mixes, key)` → `{ tone, exact, mixes }`: the rows in that key (enharmonic, via `rootIndex`), else the NEAREST key's with `exact: false` (a tie goes to the lower key); a null key or no parseable tone shows everything. `seekFractionAt(clientX, detail, rect)` / `seekStep(progress, key)` / `SEEK_STEP` — the ONE seek maths of `Waveform` and `SeekBar` (click → fraction of the control's own box, clamped, null on a keyboard-synthesised click; ←/→ → ±5 %, clamped, null on any other key). |
| `Waveform` [C] | `app/components/song/Waveform.tsx` — one `<canvas>` per row: the isolated instrument's 600-peak envelope as bars, `active` spans painted in `--accent-rgb`, the rest in `--mono-400-rgb`; the PLAYED part reads in the accent whichever span it is in (the members' cyan-bar reading, ADR-0070), plus a playhead once `progress > 0`. Colours come from `resolvedThemeColour` on every draw (a canvas can't read Tailwind classes, and it can't read `var()` either — `themeColour`'s string is an invalid `fillStyle` and the wave painted black until 2026-10-23); grey (`--mono-400-rgb` at 0.45) ahead of the playhead, the accent behind it. Redraws via a `ResizeObserver` created once ([] deps) that calls through a ref holding the latest `draw`, so a resize is never missed while progress ticks don't tear it down. With `onSeek` it renders as a `<button>` (click = fraction of width, ←/→ = 5%) and the canvas is `aria-hidden`; without `onSeek` the canvas alone carries `role="img"`/`aria-label` — never both, which would give assistive tech two nodes announcing the same label. |
| `RehearsalPlayer` [C] | `app/components/song/RehearsalPlayer.tsx` — `{ mixes, songId, songTitle, songSlug, preselect? }`, presentational so the song page (Server Component) can render it and the theme-gallery fixture can host it with inline data. **One `<audio>` rule:** it drives the app's single player through `PlayerContext` (`usePlayer`), never a second element — the fixed `AudioTransport` keeps working unchanged, and switching mixes reads the current position before the src changes and restores it once the new file's `loadedmetadata` fires (a `pendingRestore` ref cancels a still-in-flight restore from an earlier switch, or a third switch's listener would apply the stale second value). **URLs are always `/api/audio/[songId]/[key]`, never `cdn.sanity.io`** — `urlFor(m)` is the only place a track URL is built, so the session gate on that route is the only path to the file. **The key is the hero dial's** (`useTransposeOptional` — `SongHeroPills` is the one picker, so the player has no strip): rows are `mixesForKey(mixes, soundingKey)`, a caption above them says which key is shown and, when the sounding key has none, which key stands in, and the keys the song has mixes in are a `SegmentedControl` («Tono del mix») on the SAME seat, so the key can be changed from the mixes without scrolling back to the hero (Frank, 2026-10-24); turning the dial while a row PLAYS re-plays the same track in the new key at the same position, a paused row is left alone; without a provider every key's rows show. Groups render via `groupMixes`; row labels via `mixLabel`, which drops Ableton's leading track number («12-Keys 1» → «Keys 1», `trackDisplayName`) while the raw `track` keeps the session's order in the sort. **Design pass E (2026-10-22):** rows are compact (~56 px: an icon play `Button` and an icon-only download link — `DownloadIcon` inside `buttonClass("icon","lg")`, still named «Descargar <mix>» — both keeping the 44 px hit box every playback control has, the name over key · BPM, and the `Equalizer` only while that row sounds; eight rows each saying «Descargar» was the same word eight times); ONE `Waveform` on the page, the row loaded in the player's (its playhead is what the canvas is for, and it seeks) — an idle row's envelope cannot place the «where my part sounds» spans, which need the loaded track's duration, so it would be a picture at the cost the pass set out to cut. **ADR-0070's Canción pass (2026-10-23)** makes the rows hairlines (`divide-y` on a `border-y` list, 17 px name, 14 px muted «Tono · BPM») and the LOADED row the one that differs, the way the members' before/after card drew it: the play control is `Button variant="roundCta"` (the accent fill, 44 px) while idle rows keep `round` (a ring), the sub line adds « · 1:42 / 4:36» from the `<audio>`'s `timeupdate` (`formatClock`), the `Waveform` paints its played bars in the accent, and a loaded mix WITHOUT peaks (the full band) gets a `SeekBar` in the waveform's slot so the row keeps one shape. The seek control's `pl-14` indent sits on a WRAPPER, never on the control: both controls map a click over their own box (`seekFractionAt`), so padding inside would seek ahead of the pointer. Download is a plain `<a href="{urlFor}?download=1" download>` — best-effort across the cross-origin CDN redirect, with the route's own `?dl=` doing the real work. |

### Library (`/biblioteca`, R1 — pure logic in `libraryIndex.ts`, above)
| Component | Purpose |
|-----------|---------|
| `LibraryIndex` [C] | The `/biblioteca` client index (ADR-0070's Biblioteca pass, 2026-10-24): «Biblioteca» as the page's display-face title over one body-type count line («147 canciones · 43 temas · 82 artistas» — songs, non-Tipo themes with a song, artists with a song; `plural` from `plural.ts`; the themes through `libraryThemes`), a HAIRLINE search line (a `<label>` with the glass, `min-w-0` + `size={1}` so it shrinks under its own placeholder) beside `LibraryFilters`'s round trigger, a results line that is EMPTY while idle and «N resultados» + «Limpiar» once something filters, then A–Z sections of `LibraryRow`s via `AnimatedList` (hairline rows, `divide-y divide-ink/[0.10] border-y`) under sticky letter headings set large in the display face and the ACCENT (an index, not a label — the same cyan as the rail's active letter), and the `LibraryLetterRail` after the sections. **Since ADR-0088 part 2 (2026-11-17)** `LibraryShelf` («Recién agregadas», `recentSongs(posts)`) sits between the results line and the list while NOTHING filters, and steps aside for a search. Owns the ONE `IntersectionObserver` over the `h2#letra-*` headings that tells the rail which letter is in view (band from 64 px to 30 % of the viewport; the last heading above it wins when none intersects), and mirrors its own filter state into the URL with `history.replaceState` (never the router — a `router.replace` would re-run the Server Component's fetch on every keystroke). The page passes `Navbar title="Backstage"` (was «OWT» until 2026-11-10), as Inicio does, so the bar and the heading never say the same word a line apart; replaced `SongSearchList`/`PostComponent`. |
| `LibraryLetterRail` [C] | The A–Z rail as an iOS-style **index bar** (F3): `active` (from the index's observer) is accent + `font-semibold` + `aria-current`, and a pointer drag SCRUBS — the letter under the finger by arithmetic on the rail's box, `behavior: "auto"` while moving and `"smooth"` on a plain tap, `touch-none`, and a `data-scrubbing` pill for the finger to hold. Plain `<button>`s by the recorded row exemption. Centred in the scrollport by its `top` alone (`calc(50vh - half its height)`: the height MEASURED by a `ResizeObserver`, since text zoom makes the letters taller, with `RAIL_STEP_PX` × letters as the first paint's estimate), never `top: 50vh` plus a `-translate-y-1/2`: a transform moves the box after sticky placed it, and the rail rose over «Filtros» and the shelf (ADR-0088 part 2; pinned in `libraryLetterRail.test.tsx`). |
| `LibraryShelf` [C] | **The Biblioteca's shelf (ADR-0088 part 2, 2026-11-17)** — `<LibraryShelf title posts />`: a `section` named by its `SHEET_TITLE` heading over a row of cover cards (132 px, 156 px from `md`) that scrolls sideways in its own box with snap points and bleeds to the screen's edges, so the half cover at the right says «there is more». A card is a plain `<button>` (the row exemption: the cover IS the affordance) that opens the same `openSheet(_id)` a row does: the cover at `songCoverUrl(cover, "shelf")` or a neutral tile with a note, the key on a plate in the cover's corner (`text-key-fg`), the Spanish title and the artist under it, `animate-scale-in` staggered. Renders nothing for an empty list. Native overflow scroll, not `SwipeStrip` (that one pages a strip that fits the width). |
| `LibraryRow` [C] | **Since ADR-0088 part 2 (2026-11-17) the row LEADS with the album's cover** (`SongCover size="md"`, `songCoverUrl(post.cover)`; a neutral tile when the song has none), the key moved to the right edge over the BPM («72 BPM») in one 54 px column, and the first theme shows from `md` only. What follows is the row as ADR-0070 set it, and still holds for the type and the colours. One song row (ADR-0070's Biblioteca pass): the key in the display face at 23 px in the SECOND brand colour (`text-key-fg`, ADR-0071 — a musician scans by key first; `text-ink-dim` «—» when there is none), the title at 17 px (`splitSongTitle`'s `main`, the song page's split) over «original · artista» at 14 px muted, and on the right the BPM plus the FIRST theme as the song page sets its tags (lowercase, `text-accent/70`) — the rest live in the sheet and the drawer. A plain `<button>` in an `<li>`, not the `Button` primitive — the recorded row exemption (`DayCard`'s setlist rows precedent): the row IS the affordance. Memoized (~140 rows). **R7:** a long press (`useLongPress`) reports the row through `onQuickActions(post)` — the row opens NO sheet of its own; `LibraryIndex` owns ONE `QuickActions` for the page, since a mounted sheet subscribes to the CueDialog layer context and ~140 closed ones re-rendered every row on any dialog open or close. The callback must be stable (`useCallback`) or the `memo` above buys nothing. The sheet offers «Abrir» (the same `openSheet` the tap calls) and «Copiar enlace» (`/posts/<slug>` to the clipboard, confirmed or refused by a `useToast` toast); the tap itself is unchanged and the press swallows its own click. Tested (`libraryRow.test.tsx`). |
| `LibraryFilters` [C] | The filter drawer (`CueDialog` sheet; ADR-0070's Biblioteca pass): its trigger is a round `disclosure` `Button` with a sliders glyph on the search line («Filtros · 2», ARMED through `data-active` while a filter is active — not the `pill` variant, whose `aria-pressed` beside the trigger's `aria-expanded` would announce a toggle); inside, `SHEET_TITLE` section titles over Tipo as three `SegmentedControl` tiles plus a «Todos» clear tile, then **searchable** chip clouds for Temas (multi-select, any of them — choosing more widens the list) and Artista (single-select, the twelve busiest shown before a query, `Select` retired in F3) — each search a hairline line with a glass, both clouds sized by `postCount`, both pinning a selected chip to the front when it does not match the query. Tonalidad keeps its `Select`. The footer's button is a `primary` that says what it will show — «Ver 61 canciones» from the required `resultCount` prop (`plural`) — so the drawer answers its own question before it closes. Replaced `AuthorSearchList`/`TagSearchList`. |

### Services / setlists (member-facing)
| Component | Purpose |
|-----------|---------|
| `DayCard` [C] | **Since ADR-0088 (2026-11-12) the member's service is a framed CARD:** with `hero` (and `identity`, the default) it draws `article.brand-surface` with its own head — `DateTile` (large), the day as an uppercase display title, the clock, the countdown chip (`isNext`) and «Tú · EG» (`MINE_CHIP` + `SeatIcon`), the one «Ensayar el setlist» — then the sheet's body: notes with an icon tile, the setlist as `SongCover` rows (album cover, number on the corner, tempo with a metronome glyph, the key as an ink pill), a medley as a tinted panel, «Setlist pendiente» on any `sheet` whose service is still to come and has no songs (never a past one, never the plain card), and `TeamSections sheet`. Every `sheet` — the hero and an open «Después» card alike — says «Diriges: …» to the member who leads a song and gives a worship admin «Mensajes»; only «Ensayar el setlist» is the hero's alone. A `sheet` song row reads «Canción N: título» to a screen reader (the number on the cover's corner is decoration). `lit` wraps it in the one-shot border pass (ONE host: Inicio's next service; `litCard.test.ts`). `hero identity={false}` (the Calendario's day sheet on a day with one service) and `sheet` without `hero` (an open `DayCardDisclosure`) draw the body alone, no frame. The plain card below is what `MonthGenerator`'s preview still renders, and it no longer has a `wide` rendering. **The core service card / R1 run-sheet card** — day · date header, countdown pill, setlist (medley-grouped via `buildRuns`) + all five seats; embeds `SetlistEditor` for admins + `PracticePlaylistButton`. `layout?: "card" \| "wide"` — `wide` puts setlist and team side by side from `lg` (only when both a setlist AND a team are present); `hero?: boolean` makes the card the page's one call to action, `PracticePlaylistButton variant="hero"` («Ensayar el setlist», full width under the header row since 2026-10-21), dropping the inline pill from the Setlist rail so the affordance never repeats. The team renders through `TeamSections` (2026-10-21; it replaced the always-open voices columns and «BATERÍA \| Ramón» chips); the card forwards `photos`, `viewerTypes` and `viewerName` (a server-known display name that stands in for the client session on first paint). Its ⚠ duplicate-seat marks read `findDuplicates` from `app/utils/agenda.ts` (R2 — so the schedule agenda's conflict count can never disagree with the card's own marks). **F3:** a long press on a setlist row reports it through `onQuickActions(song)` — the ROW opens nothing; the CARD owns ONE `QuickActions` (`open={actionsOpen}`), the `LibraryIndex` rule, because a mounted sheet subscribes to the CueDialog layer context. Two actions, the library's: «Abrir» (`openSheet(_id, play_key)`, what the tap already does) and «Copiar enlace» (`/posts/<slug>`, confirmed or refused by a `useToast` toast, offered only when the row carries a slug). Rows carry `select-none` — before this a hold selected the row's text on iOS. `DayCard` therefore needs `ToastProvider`, which `app/utils/Provider.tsx` mounts app-wide. **Design pass D (2026-10-22):** the countdown pill carries the start time («En 3 días · 11:00») — WEEKENDS only, at the standing hour by the feed's rule (`serviceStartTime`); a special's own `time` already sits in its heading, or it is all-day; `TeamNote` is keyed by its text so a card instance `CalendarView` reuses by index never hands the next day's note over unfolded; «Mensaje para el equipo» is `TeamNote`, folded to three lines (`line-clamp-3`) with a «Leer todo / Leer menos» ghost `Button` that appears only when the clamped paragraph really overflows (`scrollHeight > clientHeight`, re-measured by a `ResizeObserver`); the hero «Ensayar» is capped at `md:max-w-md` so it stops reading as a banner on a desktop card. On the home run sheet (`layout="wide"`, from `lg`) the left column holds «Mensaje para el equipo» AND the setlist (`data-run-sheet-main`) and the rail (22rem, 24rem from `xl`) holds the team laid out open, no disclosures (`TeamSections openAllFrom="lg"`, a CSS-switched second rendering) — Frank, 2026-10-22: the message spanning both columns pushed the whole sheet down, and a desktop has room for the faces. A phone keeps the folding sections. **ADR-0070 (2026-10-23; its «no frame» and its hairline rows were superseded by ADR-0088, above — kept as history):** `hero` is now a run SHEET straight on the page — no panel, no tone rail, no `h3` header and no countdown pill; ONE identity line in muted body («Domingo · 25 oct · 11:00»: the greeting band names the member's OWN next service, which is not always the hero), then «Ensayar», then «Diriges» / «Mensajes» on one row when present. `sheet` is the same rendering without that head — what a `DayCardDisclosure sheet` row opens onto (the row names the service). `SHEET_TITLE` (`app/utils/homeHero.ts`, a NEUTRAL module because the page is a Server Component — ADR-0028; 12 px Jura, tracked, muted) titles «Setlist» and a new «Equipo», the setlist is hairline rows (`SongRow sheet`: display-face number, 17 px title, the artist always on its own line, the key as a hairline pill) and `TeamSections sheet` sets its labels in body type. The default card is unchanged. `identity={false}` (2026-10-24) drops the hero's identity line when the host already names the service — the calendar's day sheet, titled by the date. Guard: `dayCard.test.tsx`. |
| `TeamSections` [C] | **On the service card (`sheet`, ADR-0088):** each section header carries its glyph on a tile (`SectionIcon`: microphone, guitar, sliders), a CLOSED section shows its people overlapped as faces beside the names line (`FaceStack`, hidden under 360 px), and a Banda/Cabina face wears its seat's glyph (`SeatIcon`) on its corner. The face itself is `service/Face`. **A service card's team as folding sections of faces** (the Inicio redesign, 2026-10-21) — Voces / Banda / Cabina, each a raw disclosure `<button>` (`aria-expanded`/`aria-controls`) over a `Collapse`. Closed, a section still lists its names (two lines at most; yours green, a same-section duplicate ⚠ amber), and its header carries «⚠ repetido» so a conflict survives a close; open, a reflowing grid (`auto-fit`, `minmax(min(100%,7.5em),1fr)`, `textZoomLayout.test.ts`) of 36 px faces — the photo from `photos` (`next/image unoptimized`), initials on none or on a load error — with the seat under the name («Bajo · tú»). Open Voces is three softly shaded panels, Lead / BGV / Coro, each labelled with its seat and count, so a face there carries only its name (Frank, 2026-10-21: separate the groups before reading — shading, not a hue per role, since every hue on the card already means something). Which sections start open is `defaultOpenSections` — or ALL of them for an admin (`openAll`: `DayCard` passes it for super-admin/admin, from the client session once it exists, else the server-read `viewerIsAdmin`; Frank, 2026-10-21: admins read the whole team); a tap stores an OVERRIDE, never the open set, so the default can still follow a session that arrives after first paint. «+ foto» (→ `/me/ajustes`) appears only on your own face and only when the surface passed a `photos` map — without one, a missing photo and an unknown one look the same. Pure rules: `app/utils/teamSections.ts`. `openAllFrom="lg"` adds a SECOND rendering with no disclosures (`data-team-open`, `hidden lg:block`) beside the folding one (`lg:hidden`) — the run sheet's rail. CSS, not a media query in JS: a server render does not know the width, and a desktop that hydrates folded and then tweens three sections open is a layout shift on every visit (`Collapse` animates on a tap only). `sheet` (ADR-0070, the home hero): section labels in the page's body type — «Voces · 8» at 17 px semibold, a Voces group as «Lead · 2» in muted body — instead of the tracked small caps; the faces are the same. Guard: `teamSections.test.tsx`. |
| `DayCardDisclosure` [C] | **A folded CARD since ADR-0088 (2026-11-12), no longer a row (the `sheet` prop is gone):** `article.brand-surface` with the day's rail drawn once, a head button (`aria-label` says day, date, clock, countdown, leads, songs, seats) holding a decorative `DateTile`, the uppercase title, the clock by `serviceStartTime` (a weekend's standing hour too), the countdown and «Tú · EG» chips, and `ServiceFacts` (in a `Collapse as="span"`, since a `<button>` may hold only phrasing content), which closes as the body (`DayCard sheet`) opens; a coming service with no songs says «Setlist pendiente» there and in the label. A non-next service on `/` or `/me`, collapsed to a row (day · date · countdown, then «Lead Gali y Pau · 5 canciones» and — when the member serves — the agenda's `Tú · Lead, Keys` chip, class for class, via `mySeats`; 2026-10-21) that opens a `Collapse` onto its `DayCard`. **R7:** a long press opens its `QuickActions` — «Ver en calendario» (`router.push("/schedule")`) and «Añadir a mi calendario» (this ONE service as an `.ics` through `buildICS`, the same blob download `AddToCalendarButton` does for the member's whole list). The UID is `serviceId ?? roleId ?? normalizeText(`${date}-${day}`)` — the Sanity id goes in RAW (a `_id` may carry uppercase, and `/me` exports it untouched, so folding it here would mint a SECOND UID for the same service); only the day/date fallback is `normalizeText`ed, because `day` is a Spanish label. `serviceId` is the service document's own `_id`, set at both `/` and `/me` call sites, so a weekend service gets the SAME UID `/me`'s own export uses (`<_id>@owt`). History: under ADR-0070 a `sheet` prop drew it as a hairline row with no card chrome (home's «Después», then `/me`'s); ADR-0088 retired that prop and that rendering. |
| `ScheduleHeader` [C] | **The `/schedule` month header (R2; month sheet 2026-10-22, ADR-0067; the «millones» pass 2026-10-24)** — the month name as the PAGE TITLE in the display face (46 px, 76 px from `md`, the scale Inicio and Biblioteca set; `clamp(40px, 11.8vw, 46px)` under 390 px because a month name cannot wrap and «Septiembre» measures 194 px at 46 — 2026-10-24) in a truncating `min-w-0` `h2` that is the route's own heading, two round ring arrows on its right (`Button variant="round"` with `href`, so paging is a `?m=` navigation carried by the route reveal, one month per press), and ONE 17 px line under it — `counts` from `calendarCountLine`: «2026 · 8 servicios por venir · te toca en 3» (the year rides in the heading from `md`, the second part in the app's one green). «Próximos» is gone; «por venir» says it. The month name inside the `h2` is a button that opens a `CueDialog` sheet («Ir a un mes»): one year's twelve months as `pill` links to `?m=` (`yearMonths`, `shortMonthLabel`), the month on screen pressed, ‹ › «Año anterior»/«Año siguiente» to change the year within `MIN_YEAR`–`MAX_YEAR` (the bounds `parseMonthParam` accepts, so no pill links to a month the route drops), and NO one-month steppers (the arrows already own «Mes anterior»/«Mes siguiente»). The native `DateField kind="month"` row it replaced is gone. While browsing, a ghost «Hoy» is the way back to the rolling view, rendered twice and chosen by CSS: beside the arrows from `sm`, at the end of the count line on a phone (next to two 44 px arrows it pushed the long month names into an ellipsis). The month button names itself in full (`aria-label`, «Septiembre 2026») because the split year span would collapse to «Septiembre2026» in a computed name. |
| `DayStrip` [C] | **The `/schedule` WEEK strip (R2)** — seven columns (`grid-cols-7`), every day of the visible week rendered but only service days pressable; opens on today's week (or the anchor month's first day's week, `mondayOf(anchorMonth + "-01")`, when today falls outside that month). A `SwipeStrip` drag pages the week client-side (`onWeekChange` scrolls the agenda to it); the header's arrows page the month instead — two axes, two gestures. **A day is text since the «millones» pass (2026-10-24), neutral since ADR-0067:** the weekday in the label face above a round 40 px button holding the number in the display face, and one tone dot per service UNDER the button, outside it (`DayDots`, `StripDay.tones`) — the same circle and classes the month grid uses (`DAY_CELL_*` in `DayDots.tsx`, a lit day before `todayStr` taking `DAY_CELL_LIT_PAST` here too), so the two views can't disagree about what a colour means; no card around a lit day any more; today is an inset ink ring (`DAY_CELL_TODAY`); weekday labels are `DOW_SHORT` («Lun», «Mar»…); the week caption («7 – 13 sep») is body text. **F1:** an optional `myName` prop (from `CalendarView`'s `myNameFromSession`) adds the green «tú» dot to a seated day (`StripDay.mine`, `DayDots mine`) and «te toca» to its label — the number itself stays ink. |
| `AgendaView` [C] | **«Bloque con luz» (2.0): no rail; the date leaf's head is the day's solid colour and `CardLight` puts its light in the corner (the same on `DayCardDisclosure`, `MeetingCard` and «Roles del mes»).** **Each row is a CARD since ADR-0088 (2026-11-12):** `brand-surface` button with the tone rail (green glow when the reader is seated), a decorative `DateTile` in the day's tone (`SERVICE_TONE`), the uppercase title, the clock, the countdown and «Tú» chips, then `ServiceFacts` for a worship row (lead faces, album covers, and «Setlist pendiente» only for a row still to come — the label says it too) or the summary line for a Kids/Jóvenes row; the month title carries a hairline and the month's count (decorative). The whole team's sentence stays in the row's `aria-label`. New prop `photos`. **The `/schedule` agenda (R2, default view)** — service days only, one row each, under a month section title (`SHEET_TITLE`). **History — a hairline row in the page's own type under the «millones» pass (2026-10-24), replaced by the card above:** the day NUMBER in the display face on the left (the library's key), the day word or the special's name at 17 px with the clock beside it (`serviceClock`: a weekend at the standing hour, a special at its own `time`), who leads and how many songs at 14 px, the countdown as plain muted text on the right (upcoming rows only), `Tú · Lead, Keys` in the app's one green under it, `⚠ N conflicto(s)` under that; the 3 px tone rail stays (ADR-0067). No chips: the uppercase `DOM 13 SEP`, the bordered countdown pill and the bordered «TÚ» badge are gone. All ordering/summary/conflict arithmetic lives in `app/utils/agenda.ts`'s `agendaRows`. Rows open the same day `CueDialog` sheet as the month grid. **F1:** its own `useSession` (same pattern as `DayCard`) plus `mySeats` paint the green line and glow the tone rail on a row where the signed-in member is seated; `aria-label` gains `, te toca: Lead, Keys`. **Since 2026-12-26 each row is a LINK** (`next/link`, `prefetch={false}`) to `entryPath(entry)`: a plain press calls `onSelect(date, key, keyboard)`, ⌘/Ctrl + click is the browser's. ↑/↓/Home/End walk the rows (`rowAfter`), `selectedKey` marks the one drawn beside the list (`aria-current`). |
| `service/Face` · `FaceStack` [C] | **A worship member as a face (ADR-0088)** — `<Face name photo me dashed size badge />`: the photo (`avatarSrc`, `unoptimized`), initials when there is none or it fails (`onError`), the app's one green ring for «tú» (dashed while there is no photo), `badge` = a seat glyph on the corner. `<FaceStack names photos myName max size />`: one face per PERSON (`personKey`), overlapped, then «+N», each entering with `animate-scale-in` on a staggered delay. Both are `aria-hidden` decoration: the names beside them are what is read. Not the Jóvenes `PersonAvatar`, which is initials only on purpose (ADR-0081/0086). |
| `song/SongHeroCover` [C] | **The song page's own cover (ADR-0088 part 2)** — `<SongHeroCover src songSlug />`: `songCoverUrl(cover, "hero")` at 124 px (208 px from `md`), entering with `animate-scale-in`; while one of THIS song's tracks plays (`player.isPlaying` and `player.track.songSlug === songSlug`) it carries the `Equalizer` on a plate. A client component for that reason alone. Returns null when the image fails, so the hero falls back to its text. The page (`app/(client)/posts/[slug]/page.tsx`) draws a faint blurred wash of the tile-sized cover behind the hero (10 % light, 30 % dark, masked toward the bottom), gives each section title a glyph on a tile, and sets «Última vez tocada» as a card per service: `DateTile` in the day's tone, «Tono X» in the key's colour, and the set's other songs as `SongCover size="xs"` links. Guard: `songHeroCover.test.tsx`. |
| `service/SongCover` · `CoverRow` [C] | **A song's album cover on a setlist row (ADR-0088)** — sizes `xs` 28, `sm` 40, `md` 52 (a setlist row, a Biblioteca row), `lg` 76 (the song sheet). `<SongCover src n size />`: `songCoverUrl`'s square Sanity image, or a neutral tile with a note when the song has none or it fails; `n` = the song's place in the set on the corner. `<CoverRow covers max />`: a set's covers side by side at 28 px (never overlapped), staggered `scale-in`. Decoration (`alt=""`). |
| `service/ServiceFacts` [C] | **What a folded service says without a sentence (ADR-0088)** — `<ServiceFacts leads songs pending? photos myName />`: `FaceStack` + «Lead X y Y», then `CoverRow` + «N canciones», or «Setlist pendiente» when `pending` (default true; a host passes false for a service that already happened, and with nothing to say it renders nothing). `leads` and `songs` may be `null` (GROQ projects an absent field as null). The ONE summary of Inicio's «Después» cards, `/me` and the agenda. |
| `service/SeatIcon` · `SectionIcon` [N] | **A seat's glyph (ADR-0088)** — `seatIconKind(seat, section?)` maps a seat through `normalizeSeatName` to mic / keys / drum / guitar / sliders / note (an unknown seat falls back to its section, then the note — a host that shows one of `mySeats`' labels passes `seatSectionOf`'s answer); `<SeatIcon seat section size />` and `<SectionIcon id />` draw it. Always beside the seat's word, never instead of it (EG, AG and Bass share one guitar). |
| `CalendarMonth` [C] | «Mes» on a wide window (2026-12-26): ONE month, each service written in its day (name, hour, «Tú · Lead» in green; two lines rather than a cut one) as the same link a row of the agenda is. With `ministries` (a reader in more than one) a weekend service reads «Alabanza» instead of its day. A phone keeps `MonthGrid`'s three grids of dots. |
| `CopyLinkButton` [C] | «Copiar enlace» (`app/components/service/CopyLinkButton.tsx`): `path` whole with the origin, toast on success and on failure. On every `DayCard` sheet, `KidsDayCard` and `JovenesDayCard`. |
| `KeyboardShortcuts` [C] | The keyboard on a computer, mounted once in the layout (2026-12-26). It presses what is already on the page (`[data-key-step]`, `#buscar`, the player); which key means what is `shortcuts.ts` (`shortcutFor`, `shortcutList`), pure. The «?» sheet names ⌘ K or Ctrl K by the platform, and neither it nor the menu's «Atajos de teclado» is there for someone outside Alabanza. Only with a mouse (`COMPUTER`), never while typing, over a dialog that is not a song, or in Atril. |
| `CalendarView` [C] | **The `/schedule` host, composition only (R2)** — `ScheduleHeader` (fed `calendarCountLine(calendarCounts(…))`), `DayStrip`, an Agenda\|Mes `SegmentedControl` (agenda default), then `AgendaView` or the three-month grid, and the shared day-sheet `CueDialog`. **The day sheet (the «millones» pass, 2026-10-24; drawn with ADR-0088's body):** titled by the long date («Domingo 25 de octubre», `dayTitle`), one line under it with the clock and the countdown (`serviceClock`, one service on the day), then `DayCard hero identity={false}` — the service's body alone: cover rows, the folding team as faces, «Ensayar el setlist» — never the default card with its own uppercase header. A day with two or more services draws each as a whole framed card with its head (`identity`), because the clock in the head tells two same-day sets apart: cards inside the sheet, on purpose. Keys stay ink there (ADR-0071). The grid's `MonthGrid` derives its cells from `monthStripDays` (the strip's own helper, so tone priority, today and «tú» are decided once in `app/utils/agenda.ts`) and draws them with `DayDots`/`DAY_CELL_*` (ADR-0067): a `SHEET_TITLE` month name, label-face column headers, the number alone in a round 36 px button (no cell surface), the dots under it outside the button, the selected day an accent fill on the circle, today an inset ink ring, a browsed month's past days quieter (`DAY_CELL_LIT_PAST`); its legend, under the months, is four dots (Sábado, Domingo, Especial, Te toca — the green one only when a `myName` exists, a second service is a second dot, not a «varios servicios» entry); column headers are `DOW_SHORT` rotated Monday-first. The mode switch is a plain keyed `Presence` fade (no stacked panels — neither view has a fixed height), `appear` only after the reader actually flips the control so first paint renders at rest. The retired «Lista» mode (full `DayCard`s stacked per weekend) is gone; the agenda replaces it. **F1:** derives `myName` once via `myNameFromSession(session?.user) || viewerName` and passes it to `ScheduleHeader`'s count, `DayStrip`, `MonthGrid` AND `AgendaView` (`myName` prop), so the four surfaces agree on who «tú» is from the first paint. **Ministry filter (2026-10-29):** with a `ministryView` prop (set by the page only for a member of Alabanza and Oasis Kids) a second `SegmentedControl` «Todos · Alabanza · Oasis Kids» sits beside Agenda\|Mes; every surface — the count line, the strip, the agenda, the grid, the legend — reads `filterActiveDays(activeDays, view)`, and a switch writes the `owt_calendar_view` cookie. A Kids entry opens `KidsDayCard` in the day sheet instead of `DayCard`; the legend's «Oasis Kids» dot appears only while one is shown. Since PR D the options come from `ministryExtras` (`calendarViewOptions`), so a member of Jóvenes also gets «Jóvenes»; a Jóvenes entry opens `JovenesDayCard` and adds its own «Jóvenes» legend dot (`TONE_RAIL.jovenes`, a second neutral). **From `lg` (2026-12-26) it is a list and a detail:** the agenda on the left, the chosen service (`chosenRow`: the one pressed, else the next) in a sticky pane with Inicio's card; Enter moves the focus there, Esc back to the row. «Mes» there is `CalendarMonth`, and a service opened from it is the dialog, alone. Only the wide window mounts the card, so `recordServiceView` never counts a service a phone did not open; a service nobody chose counts only as the next one of the rolling view (`DayCard`'s `seen`), never in a browsed month. A `?d=` that arrives with the page already open goes to its day (the navbar's cue), and choosing another service takes it off the address. |
| `JovenesDayCard` [N] | **A Jóvenes meeting in the Calendario's day sheet (PR D, ADR-0081)** — `<JovenesDayCard title entry />`: the meeting as a `SHEET_TITLE` («Jóvenes» for the plain Saturday meeting since 2026-11-10), who it is for (and the arrival), then `JovenesMeetingBody` (`app/components/jovenes/MeetingBody.tsx`: the seats as faces and the program as a numbered timeline since ADR-0086, with «Tú» in green where the server marked the reader, the notes — the same body `/jovenes` renders), and a «Ver Jóvenes» `Button` to `/jovenes`. No hooks. |
| `KidsDayCard` [N] | **An Oasis Kids Sunday in the Calendario's day sheet (2026-10-29)** — `<KidsDayCard seats />`: a `SHEET_TITLE` «Oasis Kids», the four seats as hairline rows (seat, then the pair, «Sin asignar» in italics when empty, «Tú · pair» in the app's one green on the reader's pair), and a «Ver Oasis Kids» `Button` to that Sunday on `/kids` beside «Copiar enlace»; `past`: a Sunday gone by has no address there, so only the page's. No hooks. |
| `DayDots` [N] | **Since «Bloque con luz» (2.0) a mark has a SHAPE too: round for a worship service, square for another ministry's day (`DOT_SHAPE`), a short bar for «te toca» (`MINE_MARK`); the legend draws the same shapes.** **The calendar's one colour device (ADR-0067)** — `<DayDots tones mine? />`: a 5 px dot per service (at most three) in `TONE_RAIL`'s vocabulary, plus a green one (`data-mine`) for a day the signed-in member serves (the «millones» pass: «tú» is a dot in the legend, not a green number). The dots sit under the number's circle, outside it, so a fill never recolours them (`onFill` is gone). Exports the shared circle classes `DAY_CELL_BASE`/`LIT`/`LIT_PAST`/`EMPTY`/`TODAY` (an inset ink ring)/`TODAY_ON_FILL` (base on the selected accent fill)/`SELECTED` that `DayStrip` and `MonthGrid` compose, so a day is one design in both views. |
| `availability/MyAvailabilityPanel` [C] | **`/me/disponibilidad`'s only body, alone since F3 (2026-09-12)** — renamed off `AvailabilityPanel` in fix round 1, which shared its name with the unrelated admin `AvailabilityPanel` below (different directory, different job): calls `useAvailability` once and renders the top row — `MarkDaysButton` («Marcar días» ⇄ «Listo», the page's primary action, full width on a phone; the host OWNS `selecting` since design pass C, 2026-10-22, and hands it to the grid) beside «Repetir…» (the recurring panel's disclosure) — `AvailabilityGrid` (mounted OPEN, no disclosure), the one `NotePopover` it opens (the toggle closes it in the same update it flips the mode), and the **sticky save bar**: `N cambios sin guardar · Guardar` (`changeCount` from the hook, whose `dirty` is that count being non-zero; `busy`/`busyLabel`; success is the same button saying «✓ Guardado» for `DONE_MS`, `done={saved}`, then the bar goes; no toast), rendered while `dirty \|\| saving \|\| saved \|\| conflict` — the held-conflict notice reads in the bar too (`role="status"`), where the member is looking after a 409 adopted the server's dates, with no «Guardar» beside it since nothing is dirty — `sticky bottom-[var(--bottom-nav-h,0px)]` so it clears the phone tab bar (`bottomNavOffsetSync.test.ts`) and padded right for the assistant bubble; a save error reads in the bar next to the button that retries it. The top-row «Guardar» and the amber «Cambios sin guardar» eyebrow it replaced are gone. **F3 retired `WeekendList`** (the ten weekend pill rows) and the panel's «Ver calendario» `Collapse` with it: the grid is the one surface, always visible, not a fallback behind a toggle. `openNote(iso, anchor, isos?)` forwards an optional `isos` (a dragged range, F2) into the `NoteAnchor`. «Quitar serie» calls `closeNote()` before dropping its dates, so a popover pinned to one of them cannot outlive it. **The «millones» pass (2026-10-26):** the panel's first line is the page's LEDE — «5 días marcados · el viernes es ensayo», 17 px, the live `upcomingCount` in the availability colour — replacing the uppercase eyebrow and the page's own explanatory sentence; the mode hint («Toca «Marcar días»…» ⇄ «Arrastra sobre los días…») moved here from the grid, under the buttons that flip it; «Repetir…» is a `ghost` beside the primary and its panel a hairline block (`border-t border-ink/[0.10]`); the save bar's rule is the hairline too. `rehearsal` (default true, 2026-11-17): the lede's « · el viernes es ensayo» is Alabanza's week, so the page passes `false` for someone outside it (a Jóvenes pastor, a kids-only volunteer). |
| `WeekendList` | **Retired in F3 (2026-09-12), file deleted.** `/me`'s original default availability surface (R3; Fridays added F1) — the next ten weekends as `VIE`/`SÁB`/`DOM` pill toggles. Frank's ask ("too many buttons that select the unavailable dates … remove the pills with the calendar") replaced it with the grid alone; `tone="availability"` on `Button` survived for `AvailabilityGrid`'s «Seleccionar fechas» pill until design pass C (2026-10-22) made the toggle a primary `MarkDaysButton`; the tone now has no consumer (`Button.test.tsx`, `lightContrast.test.ts` keep its contrast rule). |
| `AvailabilityGrid` [C] | **The twelve-month grid — the ONE way to mark availability since F3 (2026-09-12)**, moved to `app/components/availability/AvailabilityGrid.tsx` in fix round 1 (was `app/components/AvailabilityCalendar.tsx`) — a controlled view (`state`, `selecting`, `services`, `openNote`, `closeNote`, `noteIso`), mounted open on `/me/disponibilidad` with no disclosure around it (F3 retired the panel's «Ver calendario» `Collapse` along with `WeekendList`). Owns paging and the F2 drag-select gesture; **the mode is a prop since design pass C (2026-10-22)** — the host's `MarkDaysButton` arms it, and an effect here closes the note, drops a half-finished drag and the shadow on every flip (on a change only, never on mount). While armed: a TAP marks one day; on a touch screen a drag starts with a PRESS-AND-HOLD (`HOLD_MS` = 300 ms still, `HOLD_SLOP` = 10 px; Frank 2026-10-26: with `touch-action: none` every swipe was a range and the page scrolled only from the gutter) — the container is `touch-action: pan-y` so a finger that moves at once is the browser's scroll (it cancels the pointer; the hold clears), and a non-passive `touchmove` listener on the container cancels the page's scroll only while a drag is live (React's `onTouchMove` is passive; the `PullToRefresh` precedent); a mouse drags from the first move. Pointer-capture drag over the months container once armed (`user-select`/`-webkit-user-select: none`, `-webkit-touch-callout: none`, `onContextMenu` cancelled); the in-mode hint lives on the host («Toca un día para marcarlo. Mantén presionado y arrastra para marcar varios.»); `isoFromPoint` (`dragSelect.ts`) resolves the day under a captured pointer via `elementFromPoint`; one pointer (`isPrimary`/`pointerId`) owns the gesture and a `dragRef` mirror lets `pointerup` read the live span rather than a possibly-stale render closure. The pager is two `Button variant="round"` arrows (`icon size="lg"` until the «millones» pass; `aria-label` «Anterior»/«Siguiente», `ChevronLeftIcon`/`ChevronRightIcon`) around a `min-w-0 flex-1` range heading that may wrap — the words they replaced made three unbreakable words that floored at ~450px at «Máximo» text size (`textZoomLayout.test.ts`). The next month fades in as an absolutely-positioned OVERLAY inside the last visible tile's own bounds (`shadowOpacity` over a 120px reach from the tile's bottom) — never a fourth tile that would grow the page — `pointer-events-none`/`aria-hidden` while fading, and solidity LATCHES for the rest of the drag once the finger first reaches the tile's bottom edge (the overlay's own cells sit inside the host's padding/border and never reach that edge themselves). Release calls `applyRange`, flips the page if the end landed in the shadow month, and opens the range's `NotePopover` from a post-commit effect anchored to the first still-mounted day (`scrollIntoView({ block: "nearest" })`). **F3 retired the Desde/Hasta `DateField`s under «Rango por fechas»** — four ways to express one range (grid tap, «Repetir…», drag, Desde/Hasta) was the accretion Frank asked to undo; a range is a drag, a single day is a per-day tap, a pattern is «Repetir…» on the host. **Read-only outside the mode (Frank's look, 2026-09-13):** `handleDateClick` is gone — every day cell carries no `onClick`, `aria-disabled="true"` and `tabIndex={-1}` when the mode is off, so a casual look at the calendar can no longer mark or open a day by accident; inside the mode a tap is a one-day drag through the same `onPointerDown`/`onPointerUp` flow as a real range, which already marks the day and opens its note. **The «millones» pass (2026-10-26):** a month is a text block, not a card — the `SHEET_TITLE` month name, the Calendario's Monday-first `DOW_SHORT` row, and each day the Calendario's own circle (`DAY_CELL_BASE`, `h-10 w-10` on a phone, `h-9` from `sm`) with the services as `DayDots` UNDER it: the prop is `services: Record<string, Tone[]>` now (the page's `SERVICE_DATES_QUERY` returns `{ date, tone }`), so a Sunday with a special shows two dots here as it does there. A marked day is a faint availability fill in a thin inset ring (`bg-availability-fg/15 … ring-availability-fg/60` — the `bg-availability-fg/` prefix is what `availabilityCalendarConflict.test.tsx` reads), the open-note day a stronger one, today the ink ring (`DAY_CELL_TODAY`), a note a dot in the circle's corner; today keeps a ring whatever the day carries (ink on a plain day, the strong availability ring on a marked one). `data-iso` sits on the cell WRAPPER as well as the circle, so the gap beside a circle and the dots row still resolve to their day under a finger. The pager is two `Button variant="round"` ring arrows around a `SHEET_TITLE` range heading; the legend («No puedo» swatch + the three tone dots) closes the block. The shadow overlay is the ONE tile that keeps a card's radius, padding and shadow — it must read as a sheet sliding over the month under it. The hint line left for the host. Since 2026-11-17 `services` may carry the `"jovenes"` tone (a pastor's own meetings, one a day): the legend gains «Jóvenes» only on a calendar that draws one, and the day's spoken label says «hay reunión de Jóvenes» beside or instead of «hay servicio» (`dayHolds`). |
| `NotePopover` [C] | **The «Razón» note editor (R3; range-aware F2)** — one non-modal positioned field per panel (never a `CueDialog`: nothing underneath goes inert), owned by `MyAvailabilityPanel` so `useAvailability`'s `onAdopt` can close it in the same update a conflict adopts the server's dates. `NoteAnchor` gained `isos?: string[]` (F2) — the whole dragged range, ascending; when present, one «Razón» edits every day in `isos` (`setNote` called per day) and «Quitar estas fechas» removes every day, with the title from `dragSelect.ts`'s `rangeLabel`. `iso` stays the anchor/first day and the popover's positioning key either way. Exports `popoverPosition` and re-exports `fmtDayLabel` (moved to `dragSelect.ts` in F2 to avoid an import cycle — `rangeLabel` needs it and `NotePopover` needs `rangeLabel`). **Portalled to `document.body` (Frank's look, 2026-09-13):** it renders `position: fixed`, and on `/me/disponibilidad` it used to mount inside the route-reveal host (`[data-reveal]`, an animated `transform`), which is the containing block for a `fixed` descendant — reproduced on dev at 1440×900, day cell at ~(503,615), popover rendering at ~(785,845). `createPortal` to `document.body` (the `Toast.tsx`/`CueDialog.tsx` pattern, SSR-safe `useState` set in an effect) escapes it. **The «millones» pass (2026-10-26):** a small anchored sheet — the date as a 17 px sentence (first letter upper-cased), the reason as a hairline 17 px field (`aria-label="Razón"`, placeholder «Razón (opcional)…»), «Quitar esta(s) fecha(s)» (`danger`, sm) and «Cerrar» (`secondary`, sm — NOT «Listo», which the mode button already reads while the sheet is open) on one row; `role="dialog"` labelled by the date. 300 px wide, clamped to the viewport. |
| `availability/dragSelect.ts` | **The F2 drag-select model** — pure and neutral (no hooks, no DOM writes) because jsdom performs no layout, so the arithmetic is tested here rather than through a rendered grid: `isoRange(a, b, todayIso)` (every day inclusive, either order, days before `todayIso` dropped, capped at 366), `shadowOpacity(distancePx, reach = 120)` (0 at/beyond `reach`, 1 at 0, linear between, `NaN`/negative → 1), `isoFromPoint(x, y, doc?)` (`elementFromPoint(x,y)?.closest("[data-iso]")`, refusing a shadow-month host whose `data-shadow="true"` ancestor is still `data-solid="false"`), `rangeLabel(first, last)` (the popover's Spanish range title), and `fmtDayLabel` (moved here from `NotePopover.tsx`, re-exported from there for existing importers). |
| `account/DownloadCalendarRow` [C] | **Was `AddToCalendarButton` until design pass C (2026-10-22)** — the «Tu cuenta» row on `/me` that downloads `.ics` of the member's upcoming assignments (one-shot; does not update; `saveICS` from `icsDownload.ts`, beside `DayCardDisclosure`'s single-service `downloadICS`). **Since 2026-12-26 it fetches `GET /api/me/calendar.ics`** (every ministry, the subscription's own events) instead of exporting the worship rows `/me` read, so it is busy while it reads, saves only a body that starts with `BEGIN:VCALENDAR` (an expired session answers the sign-in page with a 200) and shows no count. Frank kept it on `/me` beside the subscription under Ajustes. Timed like the feed since 2026-10-22 (`serviceStartTime`: Sáb 18:00 / Dom 11:00, a special at its own time) — before that it exported every service all-day while the subscription said 18:00. Renders `AccountList`'s `AccountRowBody` inside a `<button>`, so it matches its link neighbours; its trailing glyph is a `DownloadIcon` where a link row shows a chevron. |
| `account/AccountList` [N] | **«Tu cuenta», the list at the foot of `/me` (design pass C, 2026-10-22; hairline rows since the «millones» pass, 2026-10-24)** — `AccountList` (hairline rows with a hairline above and below — the raised card is gone, `aria-labelledby` the section's `SHEET_TITLE`), `AccountLinkRow` (`Link` + body) and `AccountRowBody` (a 17 px title with a one-line 14 px status stacked UNDER it in a `min-w-0 flex-1` column, so «Disponibilidad» and «3 fechas marcadas» never share a line — `textZoomLayout.test.ts` · a `trailing` glyph, the chevron by default; the tinted icon squares are gone), with `ACCOUNT_ROW_CLASS` shared by the link and button hosts. Neutral, so the Server Component renders it (ADR-0028). Rows on `/me`: Disponibilidad (count), the download (`DownloadCalendarRow`), Calendario (`/me/ajustes#calendario`), Ajustes. It replaced the lone bordered «Disponibilidad» link; settings were only in the avatar menu before. |
| `availability/MarkDaysButton` [C] | **The one door into an availability edit (design pass C, 2026-10-22)** — `Button variant="primary"` «Marcar días» (with `CalendarOffIcon`) ⇄ «Listo», `aria-pressed` for the state a primary has no look for; `selecting`/`onToggle` from the host, which owns the mode. Replaced the grid's own `pill tone="availability"` «Seleccionar fechas», which left `Button`'s availability tone without a consumer. Since the «millones» pass (2026-10-26) it is `size="lg"` and flips to the ring `secondary` while the mode is ON («Listo»): the fill is the call to act, the way out should not shout; `aria-pressed` unchanged. |
| `CalendarFeedPanel` [C] | «Calendario» in `/me/ajustes` (ADR-0057). **Design pass D (2026-10-22):** ONE «Todos / Solo los míos» `SegmentedControl` (`filled`, full width through `[&>button]:flex-1`) drives ONE row — Google Calendar (primary), iPhone / Mac (secondary), «Copiar enlace» (ghost, `CopyIcon`) — through `feedLinks(urls, scope)` (neutral, in `calendarFeed.ts`, so a Server Component may call it too — ADR-0028), where there were two rows of the same three buttons; the how-it-works paragraph folds behind a «¿Cómo funciona?» ghost `Button` + `Collapse` (only the dev warning stays in the open, because it says a button will NOT work there); «Descargar una sola vez (.ics)» is a link to `/me#tu-cuenta` drawn as a way on (trailing `ArrowRightIcon`, never a download glyph — this page is ministry-neutral and reads no assignments, so the export lives in `account/DownloadCalendarRow`); «Generar un enlace nuevo» stays behind its `CueDialog` (`POST /api/me/calendar-feed`, client-mutation rule). Receives signed URLs as strings — never the secret; impersonation and a missing secret render one line instead. Its first line is the state's `intro` (`feedIntro`: the reader's own ministries). **The «millones» pass (2026-10-26):** the three buttons are three hairline rows in `AccountList`'s vocabulary (`ACCOUNT_ROW_CLASS` + `AccountRowBody`: a 17 px title, a status line, the glyph for what the row does — `ExternalLinkIcon` on the two subscription anchors, `CopyIcon` on the clipboard button); «iPhone / Mac» reads «Apple Calendar» with the devices in its status line; the hint is 15 px `ink-muted`. The fold, the dev warning, the `.ics` link and the rotate dialog are unchanged. |
| `ChainLinkIcon` [S] | Medley-link row icon. |
| `recordServiceView.ts` [C] | **«Visto por servicio» (MA1 D4):** `recordServiceView(roleId)`: a fire-and-forget POST `/api/activity/service-view` from the hero `DayCard` mount and a `DayCardDisclosure`'s first open (`serviceId` on a weekend card, `roleId` on a special). One per role per 30 min per tab (`sessionStorage` `owt_seen_<roleId>`); the answer is never read. `SERVICE_VIEW_OFF_KEY` (`owt_seen_off`) turns it off for the tab; `scripts/dev-verify.ts` seeds it. |

### Members / profile / navigation
| Component | Purpose |
|-----------|---------|
| `MeHeader` [C] | **`/me`'s identity header (R3; the «millones» pass 2026-10-24)** — IS the page's heading, replacing the two `h2`s ("Mis próximos servicios" / "Próximos servicios"). A 72 px (104 from `md`) photo or initials beside the name as the page title in the display face (46 px / 76 px), ONE muted line under it with the alias and the Tipo labels («Ani · Voz · Líder Domingo», `MEMBER_TYPE_LABEL`, worship-gated — a kids-only member gets none; the uppercase chips are gone), and ONE 17 px line in priority order: the next worship service («Te toca **el domingo 13** · Lead · 11:00 · en 3 días» — the date in ink, the seat in the app's one green, the `NumberRoll` countdown lowercase at the end of the sentence, no pill), (on the day itself, how long is left: `ServiceCountdown inline`), else the next Kids Sunday, else — worship members only — «Sin servicios asignados próximamente» with a «Ver calendario» button. Receives everything as plain data (`next`, `kidsNext`, `inWorship`) because the page is a Server Component (ADR-0028); since design pass D (2026-10-22) `next.time` (`SeatAssignment.time` = the page's one `start` per assignment, by `serviceStartTime`, which the same-day SORT also keys on — a weekend doc has no raw `time`, and sorting on it put Sunday 11:00 behind a 17:00 special) sits in the line before the countdown — «· 11:00 · en 3 días» — and a Kids Sunday carries none. F3 removed «Editar perfil»: settings are `/me/ajustes`, one tap away in the avatar menu. |
| `SettingsCard` [S] | **The whole of `/me/ajustes` under its title (R3 F3; the «millones» pass, 2026-10-26)** — `section#ajustes`, six sections in the page's own type (a `SHEET_TITLE`, a 15 px hint, the control): `ThemeControl`, `TextSizeControl` and `section#calendario` (`UNDER_NAVBAR_SCROLL_MT`, `CalendarFeedPanel`) in the left column; `ProfilePanel`'s Perfil, Contraseña and Correos in the right (`md:grid md:grid-cols-2`, two `space-y-12` stacks — never one grid of six, whose shared row heights would push a gap under Tema). The bordered card with `divide-y` rails and bold subsection headings is gone, and with it every `bare` prop. NEUTRAL (no hooks, no `"use client"`) so this Server Component renders its client children as JSX rather than calling them (ADR-0028); `member` is nullable on purpose — a failed profile read still shows the left column. `ThemeControl` returns `null` while impersonating and nothing wraps it, so no empty slot is left. |
| `ProfilePanel` [C] | **The member's own profile on `/me/ajustes`, three inline sections since the «millones» pass (2026-10-26)** — rendered as a FRAGMENT so `SettingsCard` stacks them: **Perfil** (a 72 px `Avatar` that opens the photo picker, the name at 20 px, «Nombre · Rol» via `roleLabel`, a ghost «Cambiar foto», Alias/Email as hairline 17 px fields with `font-label` labels, «Guardar perfil» `secondary`; `PATCH /api/me`, `POST /api/me/photo`), **Contraseña** (ONE `AccountRowBody` row — «Cambiar contraseña» / «Establecer contraseña» — opening a `CueDialog` sheet with the password form, `restoreFocusRef` on the row; `POST /api/me/password`, success closes the sheet) and **Correos** (`EmailPrefToggles layout="list"`, `PATCH /api/me/notif-prefs`, optimistic with revert). It was a compact card whose «Editar perfil» opened a sheet holding all of it — a member changing one switch went through a dialog to reach it. Re-seeds on `_id` only (never the object: a `router.refresh()` must not wipe a half-typed alias). |
| `ImpersonationBanner` [C] | Banner + "stop impersonating" when `session.user.isImpersonating`. |
| `ActivityPing` [C] | "Last seen" ping, ≤ once / 30 min. Since MA1 the ping also marks a worship member's web day (server side). |
| `Navbar` [S] | Top navbar shell; deliberately **non-async** (session resolved client-side) so pages stay ISR-renderable. Props: `title`, `author?`, `cue?`; on a song opened from a set «‹ 2 de 5 ›» takes the place of the author and the cue (`NavbarSongSteps`) — the `tags`/`schedule` flags were removed in R5 (ruling 9). |
| `NavMenu` [C] | Account menu (Mi semana, Disponibilidad, Ajustes, Super admin for the super-admin only, Cerrar sesión) + notification badge (the badge pops in on `Presence appear variant="scale"`). |
| `BottomNav` [C] | Mobile bottom tab bar — one ministry at a time (`navSections.ts`): three worship tabs (Inicio · Calendario · Biblioteca), under `/kids…` the kids set, or under `/jovenes…` Jóvenes' two (Inicio · Calendario since 2026-11-17, so a pastor only in Jóvenes has a bar; «Planear» is a button on those pages, never a tab, and on the planner no tab is lit); «Más» only when the switch to the other ministry or (in worship) Admin applies; hidden when fewer than two items; «Más» is a `CueDialog` sheet. Publishes its measured height as `--bottom-nav-h` + a `has-bottom-nav` class on `<html>` while on screen; hidden ≥ `lg` and on `/auth*`/`/studio*`. **Since R6 it is the STATEFUL half only** — the session, the pathname, the tab/row derivation and the measurement effect — and it renders `BottomNavBar` for everything that paints, forwarding its `barRef`. |
| `BottomNavBar` [C] | **The tab bar's presentational half (R6 Task 7)** — `app/components/BottomNavBar.tsx`, props only: `tabs`, `activeHref`, `moreRows`, `moreOpen`, `onMore`, `onNavigate?`, `barRef?` (it also exports the tab glyphs). Draws the `<nav>`, the `SlidingIndicator` and the «Más» `CueDialog` sheet; the rendered DOM is exactly what `BottomNav` drew before the split. The split exists so the theme gallery's `nav` fixture can host the bar — a public, prerendered route cannot call `useSession` (ADR-0017) — and it is the general shape: **a gallery fixture hosts the presentational half, never the component that reads a session.** `bottomNavOffsetSync.test.ts` and `textZoomLayout.test.ts` read this file now. |
| `NavLinks` [C] | Desktop nav link row, rendered in the navbar's centred title block at `lg`+ (the title itself goes `lg:hidden` there); one shared `SlidingIndicator` underline. **Takes no props:** ministry membership and the page's ministry alone gate the links (the old `schedule`/`tags` flags were passed inconsistently and dropped both links on `/kids`). Since 2026-10-29 it shows ONE ministry's links — the page's — behind an «Alabanza ▾ / Oasis Kids ▾ / Jóvenes ▾» `Menu` switcher when the person has more than one (Admin with worship, Planear Kids with Kids, Inicio · Calendario with Jóvenes; Super admin is in `NavMenu`). |
| `navSections.ts` | The ONE derivation of the nav's ministry sections, shared by `NavLinks` and `BottomNav` (no `"use client"`): `navAccess(user)`, `availableSections`, `currentSection(pathname)` (`/kids…` is Kids, `/jovenes…` is Jóvenes once its rollout reaches the person, any other page the person's first section), `sectionHome` (a Kids manager outside Kids lands on the planner), `SECTION_LABEL`, `JOVENES_CALENDAR_HREF` (`/jovenes/calendario`, one spelling for both navs and Inicio's button). Cosmetic like every nav filter — pages enforce (ADR-0020). Guard: `navSections.test.ts`. `JOVENES_AVAILABILITY_HREF` (`/me/disponibilidad?de=jovenes`) is how Jóvenes' two pages link to the member's own availability calendar. |
| `useScrollableRight` / `SCROLL_FADE_RIGHT` (`app/components/ui/useScrollableRight.ts`) [C] | The ONE "there is more to the right" hint for a horizontal strip (lifted out of `AdminRail` in design pass E, 2026-10-22): the hook reads whether the scroller can still scroll right (mount, scroll, resize, a change of `count`); the constant is a `mask-image` fade the strip wears only while it can — never a colour painted over it, which shipped broken once over `.brand-atmosphere` (the module records why). Consumers: `AdminRail`'s phone tab strip (adds `md:` unmasking), `SectionNav`. |
| `SectionStrip` / `useActiveSection` / `useActiveIndex` (`app/components/ui/`) [C] | The sliding row with the parts of a page, the one being read marked: the song page's sticky bar (`SectionNav`) and the song's sheet draw the same one. `parts` (`StripParts`) turns one tab into «Letra \| Coro (2) ▾»: it says the part being read and, once in that section, opens a `Menu` with all of them; from another section the first tap only comes back (Frank, 2026-12-27: «Con saltos»). The hooks measure on scroll with `sectionAt`; a tapped one keeps the mark while the page travels. |
| `SectionNav` [C] | In-page section anchors, plus — since R4 — the song page's practice cluster. One `IntersectionObserver` on `#song-hero` (threshold 0) flips `heroGone`, inset by a `rootMargin` of `-<sticky top + bar height>px 0px 0px 0px` — the bar's STUCK position, read at observer creation from `getComputedStyle(bar).top` (which resolves the navbar height plus the safe-area inset) plus its own rect height. **Never the rect's `bottom`:** at mount the page is at scrollY 0 and the bar is still in flow BELOW the hero, so that bottom is most of the hero's height and the shrunken root would latch `heroGone` true from load — the cluster would show over a hero still on screen and never hide — otherwise the hand-off waits for the viewport's top edge and the hero's controls are already hidden behind the chrome while the bar still shows nothing, and the optional `practice` prop then fades in through a `Presence variant="fade"`. The right-hand slot (`ml-auto … shrink-0 … min-h-[44px]`) is ALWAYS rendered, empty or not, so the bar's height never changes when the cluster arrives; the links keep their own scroll box and scroll behind it on a phone — and since design pass E (2026-10-22) that box is MASKED at its right edge (`SCROLL_FADE_RIGHT`, the strip carries `data-section-nav-fade` while masked) only while it can still scroll right — `useScrollableRight` (`ui/useScrollableRight.ts`, the hook `AdminRail`'s phone strip already used; measured on scroll, resize and a sections change, never assumed), so a desktop strip that fits never dims its last tab. |
| `PracticeCluster` [C] | `app/components/song/` — what the hero was carrying, once the hero is gone (R4 ruling 1): the title (desktop only, `hidden lg:block`), the SOUNDING key from `useTransposeOptional()` in `brand-key-dial` chrome with a `NumberRoll`, the BPM, and one 44 px play/pause `Button variant="icon" size="lg"` over `usePlayer()` (`playTrack` when the track is not the loaded one, `togglePlay` when it is). It rides the song page's own sticky section bar, NOT the navbar — the navbar centre is already the song title on phones and the nav links at `lg`. Tested (`sectionNavPractice.test.tsx`). |
| `CmsNavbar` [S], `icons.tsx` [S] | Studio navbar / SVG icons. (`Header` [S], the old page-header component with a `/tag` link, was deleted in R1 — zero importers since `Navbar` replaced it.) |
| `SignOutButton` [C] | Sign out. Clears the theme mirror first — see `themePref.ts`. (`ThemeSwitch` was deleted in `33c6e15`; the theme picker is now `ui/ThemeControl.tsx` at `/me`.) |
| `TextScaleBootstrap` [C] / `TextSizeControl` [C] | Apply stored text scale / segmented size control. Since the «millones» pass (2026-10-26) `TextSizeControl` is a section in the page's own type — `SHEET_TITLE` «Tamaño de texto», a 15 px hint, the house bar `filled` and full width, a 17 px sample line («Así se lee el setlist del domingo.») — with no card and no `bare` prop; on a computer (`pointer: fine`) it says how to use the browser's zoom instead, since the property does nothing there and a root `zoom` breaks the dialogs' `svh` caps, the breakpoints and the measured popovers; the theme gallery's `SwatchesFixture` renders the same component. |

### Motion primitives (`app/components/ui/`, see [MOTION.md](MOTION.md))
| Component | Purpose |
|-----------|---------|
| `MotionProvider` [C] | Loads `motion`'s DOM features (`domMax`) as an async chunk after hydration (not inline); `reducedMotion="user"`. |
| `Presence` [C] | Mount/unmount with an exit animation; variants `fade` `rise` `scale` `sheet` `drop`. `sheet` enters on `SPRINGS.sheet` (every other variant, and every exit, stays on the ordinary duration/ease). `onEntered?: () => void` fires once the enter animation completes — never on an already-shown mount without `appear`. |
| `ui/Keycap` [N] | A key of the keyboard, drawn as one: the «?» sheet, the text-size hint on a computer and the «/» in the library's search. |
| `QuietState` [N] / `RetryRead` [C] | Nothing yet, no match and a failed read: a small icon, one sentence, one action (`app/components/ui/QuietState.tsx`). `RetryRead` (`app/components/RetryRead.tsx`) is that action on a page the server renders: `router.refresh()`, `busy` while it runs, with the focus still on it. The action is the outlined `Button` at `lg`; only a whole-page error fills it (`houseLook.test.ts`). |
| `useReorder` [C] | The ONE drag to reorder a list of songs (`app/components/ui/useReorder.ts`); see [MOTION.md](MOTION.md). Consumers: `ProposalEditor`, `SetlistEditor`. |
| `Skeleton` / `SkeletonGroup` [N] | Shimmer placeholders; one `aria-busy` status region per loading surface. |
| `PanelSkeleton` (`app/components/admin/PanelSkeleton.tsx`) [N] | The `loading` component for every admin panel gated behind `next/dynamic` (R5 Task 6): a `SkeletonGroup` of six `Skeleton` rows, and NOTHING else. In the App Router `next/dynamic` renders `loading` only as a Suspense fallback — it passes `{ isLoading: true, pastDelay: true, error: null }` and never an `error` or a `retry` (`next/dist/shared/lib/lazy-dynamic/loadable.js`), so a failure branch here is unreachable. A failed chunk is `PanelBoundary`'s. |
| `PanelBoundary` (`app/components/admin/PanelBoundary.tsx`) | The error boundary every dynamically imported admin panel renders inside — the ONE place a chunk-load failure surfaces on `/admin`. A rejected `import()` throws through `React.lazy`, and without this it reaches `app/(client)/error.tsx` and takes the whole page down for one bad chunk; here it stays in the panel's own column as «No se pudo cargar esta sección» + a `Button variant="ghost"` «Reintentar». That button RELOADS the page (the copy says so): `React.lazy` caches the rejection, so re-rendering the same dynamic component re-throws without re-running the import, and rebuilding the `dynamic()` instance per render is what `react-hooks/static-components` forbids as an eslint error. An optional `onRetry` replaces the reload for a caller that can recover in place. Guard: `panelBoundary.test.tsx`. |
| `Button` [N] | The house button, **sentence case in the body face since 2026-10-27** (semibold, `leading-tight`, `text-xs`/`text-sm`/`text-sm` by size; it was Jura uppercase `tracking-widest` — a caller's `normal-case tracking-normal` is now a no-op; ADR-0070): nine variants (`disclosure` since ADR-0070's Biblioteca pass, 2026-10-24 — a round ink pill that OPENS something and can look ARMED through `data-active`, Biblioteca's «Filtros · 2»; not `pill`, whose `aria-pressed` beside a trigger's `aria-expanded` would announce a toggle; `primary` is the brand's cyan with dark ink in both themes since 2026-12-26, when `cta` became the same thing and went; `round` / `roundCta` since ADR-0070's Canción pass — the 44 px round playback control of a hairline track row, a ring on an idle row and the accent fill on the LOADED one, fixed `h-11 w-11 p-0` and therefore taking no `size` classes, so no caller fights `SIZE.lg`'s padding from `className`), three sizes, press physics, primary sheen, `busy`, `href`. The `pill` variant takes a `tone` (`"accent"` default, `"availability"` — `AvailabilityGrid`'s «Seleccionar fechas» pill since F3 retired its original consumer, `WeekendList`'s weekend toggles; pressed text is `soft`, not `strong`, to clear 4.5:1 in light). The `icon` variant takes the same prop with one value, `"danger"` — the destructive hover for a row action (`hover:text-negative-fg hover:bg-negative-surface/40`, Contenido's «Eliminar»); it is in the primitive, never in a caller's `className`, or two `hover:` pairs race on one element. **Disabled + `title` (bloque 7, 2026-10-23):** a disabled Button drops `disabled:pointer-events-none` when it carries a non-empty `title`, because the title is the reason it is disabled («Faltan propuestas», the swap topology) and `pointer-events: none` is exactly what stops the browser showing it (`Button.test.tsx`). |
| `revealProps()` (`app/utils/reveal.ts`) [N] | CSS route reveal; `app/(client)/template.tsx` replays it per navigation. |
| `NAVBAR_H_CLASS` (`app/utils/navbarHeight.ts`) [N] | The ONE spelling of the top bar's height (`"h-20 lg:h-16"`) — `Navbar` and `Skeleton.tsx`'s `NavbarSkeleton` both import it so a `loading.tsx` placeholder can never drift from the real navbar's height; `navbarHeightSync.test.ts` is the guard (see [MOTION.md](MOTION.md)). It pins **those two files only**: `SectionNav`'s sticky `top-[calc(5rem…)]` and the song page's `scroll-mt-*` still hard-code their own offsets in Tailwind arbitrary values. Since design pass D (2026-10-22) the same module exports `UNDER_NAVBAR_SCROLL_MT`, the one navbar-clearing scroll margin: `LibraryIndex`'s letter sections, `/me`'s `#tu-cuenta` and `SettingsCard`'s `#calendario` compose from it (`impersonationOffsetSync.test.ts` still sweeps the literal). |
| `CueDialog` [C] | The ONE dialog shell — never a hand-rolled `fixed inset-0` scrim. `mode="modal"` \| `"sheet"` (a sheet is only a sheet below 640px); drag-to-dismiss from the sheet's head (handle + title bar — on a phone it is the only visible close control, the × is `sr-only` there; 150 px of travel or a 0.5 px/ms flick — `SHEET_DISMISS`); `onDismiss(reason)` where `reason` is `"escape" \| "backdrop" \| "drag"`. Traps focus, stacks layers, supports a portalled focus "satellite". **Its focus effects depend on the presence edge only** — entry focus is `[open, top]` and skips when focus is already inside the shell; layer registration is `[id, mounted, registerLayer]`. Adding `onDismiss` (an inline arrow in most consumers, and guaranteed stable in none) back to either one re-runs it on every keystroke and throws the caret onto the close button — the bug that stopped members editing their profile ([ADR-0034](adr/0034-dialog-focus-effects-depend-on-edges-only.md)). Always render `<CueDialog open={x}>`, never `{x && <CueDialog open>}` — see `cueDialogMount.test.ts`. |
| `Toast` / `useToast` [C] | The ONE fixed toast stack. `toast({ message, tone, hold?, action? })`: 4 s, 6 with an action; the tone is required and draws the icon; `hold` persists until `dismiss(id)`. It stands 16 px above what is at the foot of the screen, which a bar or a floating button declares with `data-screen-foot`. `useTransientValue` stays for an inline flash next to the control that produced it. |
| `Menu` / `MenuItem` / `MenuSeparator` / `MenuHeader` [C] | The ONE anchored dropdown. `role="menu"`, roving focus, merges the trigger's own ref. Inside a `CueDialog` the menu owns Escape (first Escape closes the menu, the second the dialog) — M0b-2. **The panel is PORTALLED to `document.body`** and positioned `fixed` from the trigger's `getBoundingClientRect()` when it opens (R5 Task 7 fix round 1): `absolute` inside the wrapper was clipped by any scrolling or `overflow-hidden` ancestor — `/biblioteca` → Filtros → Tonalidad showed two of ten rows inside `CueDialog`'s `overflow-y-auto` body — and a `fixed` fallback would still be trapped by the transformed route-reveal host, so a portal is the house answer (`Toast`, `NotePopover`). It flips above the trigger when there is no room below, repositions on `resize`, closes on any ancestor `scroll` (capture phase; the panel's own scroll is exempt), sits at `z-[92]` (above a dialog's `z-[90]`, below the toast stack's `z-[95]`), carries `data-pull-ignore`, and its outside-click test treats the panel as inside even though it is no longer a DOM descendant. Fix round 2: Tab from an item closes with `close(true)` — the panel is the last child of `<body>` and every item is `tabIndex={-1}`, so closing without refocusing dropped focus out of the document; the panel is sized to the room it HAS (inline `maxHeight`, the CSS `max-h` staying the cap) because the 240 px flip threshold is below the 320 px height and a panel could hang off the bottom edge; item focus is `preventScroll` + `scrollIntoView({ block: "nearest" })`, so moving focus can never scroll the document into closing the menu; measurement reads `documentElement.clientWidth/clientHeight` (not `innerWidth/innerHeight`, which include a classic scrollbar's gutter), with a window fallback for jsdom; a start-aligned panel near the right edge is clamped back after its width is known; and the surface is the opaque `bg-surface-raised` plus `backdrop-blur-sm` — over a dialog the previous one let the text underneath read through. `CueDialog`'s Escape yield still matches it (`event.target.closest('[role="menu"]')`). The panel is `max-h-[min(20rem,60vh)] overflow-y-auto` — a 30-option `Select` scrolls instead of running off the viewport. `className` sets the root wrapper's classes on top of `relative` (default `inline-block`; `Select`'s desktop trigger passes `block w-full`). `MenuItem selected` marks the current row (`aria-current="true"` + the accent tone) and takes keyboard entry focus ahead of the first item. |
| `PublishResult` [C] | How a publish ends in Alabanza (`ServicesPanel`), Kids (`KidsPlanner`) and Jóvenes (`PublishButton`): inside the dialog that asked, a check, what was published (`title`, then `what`, its day) and, with a bell, how many people are told (`toldLine`: «Se avisa a 12 personas» / «a 1 persona» / «No se avisa a nadie», the three apps' words), and «Listo», which takes the focus and is described by the result. `told` is `null`, and nothing is said, when the app does not know or when somebody it cannot count hears it too (a setlist tells all of Alabanza; a Jóvenes meeting that asks for music tells whoever arranges it). The count is of people ASSIGNED, so a number carries «Según los avisos que tenga prendidos cada quien.». Drawn only after the server confirmed: with no answer (30 s, a dropped connection, the platform's 504) Kids and Jóvenes say `PUBLISH_LOST` and let go of the dialog. |
| `ApprovedStamp` [C] | «Aprobada» as a green stamp, on `/me` and in the proposal editor. One light crosses it the first time this device has the whole stamp in view, 300 ms later (`IntersectionObserver`; `localStorage`, `owt_approved_seen:<proposalId>`), and never again. |
| `Collapse` [C] | The ONE disclosure. Real height animation (the one exception to transform/opacity-only); children stay mounted while closed, `inert` + `aria-hidden`. `as="span"` (ADR-0088) draws both elements as block-level spans, for a Collapse INSIDE a `<button>` (a folded card's summary). |
| `SegmentedControl` [C] | The ONE segmented control, sentence case in the body face since 2026-10-27 like `Button` (`text-xs`/`text-sm` by size) — `role="radiogroup"`, arrow keys move the selection with wrap, the checked option is the sole tab stop; `value={null}` means nothing chosen yet. One `layoutId` thumb. Sizes `sm`/`md`; tones `outline`/`filled`; `badge`/`busy` per option. Never `aria-pressed` toggles for a one-of-N choice. |
| `FiltersPill` [C] | The round «Filtros» pill that opens a filter sheet (`Button variant="disclosure"` with the sliders glyph, «Filtros · N» and armed when `count > 0`, `aria-haspopup="dialog"` / `aria-expanded`): ONE spelling for Biblioteca's drawer and Personas' sheet (the Admin pass PR B, 2026-10-27). Never a `pill` — it opens a dialog, so no `aria-pressed`. |
| `HairlineField` | The text field of sign-in and Mi perfil: a hairline, a label that floats out of the way and the rule drawn from the left on focus (`docs/MOTION.md`, «The ten transitions»). |
| `SearchLine` [C] | A search box as a hairline with a glass: `type="search"` (the browser's own clear control, never a second «×»), 16 px on a phone, `size={1}` so a pill beside it survives 320 px. The filter drawer's chip clouds (`ChipSearch`) and the Personas list share it; `LibraryIndex`'s page-level search keeps its own taller spelling. |
| `SlidingIndicator` / `useActiveIntoView` [C] | The active marker for tab bars (`AdminRail`, `SectionNav`, `BottomNavBar`). Semantics stay on the items (`aria-current`); the hook scrolls the active item into view. |
| `Switch` [C] | The ONE switch — `role="switch"`, `aria-checked`, a `<button>`; knob springs with `initial={false}`. Sizes `sm`/`md`. `EmailPrefToggles` (`ui/`) draws the five per-type email switches, resolved through `wantsNotification` (never the raw field); `layout="compact"` (default) is the admin form's stack, `layout="list"` the member's «Correos» section — hairline rows, a 17 px label and a 14 px hint (the «millones» pass, 2026-10-26). |
| `Checkbox` [N] | The ONE checkbox — native input stays (`sr-only peer`) and does the work; the box is drawn, the mark scales in. `tone="negative"` is the destructive tone (the theme gallery demonstrates it; the kill switch, its former consumer, is a menu item behind a confirm since R5 Task 3). `align?: "center" \| "start"` (default `center`; `start` for a two-line label) is a prop, not a `className` — a same-property utility passed through `className` cannot beat one the primitive already sets, since stylesheet order (not specificity) decides which of two same-specificity classes wins. |
| `Select` [C] | The ONE select — two renders of one control (R5 ruling 8). Touch keeps the native `<select>` under tokenised chrome plus a drawn chevron; on a fine pointer (`(hover: hover) and (pointer: fine)`) the native element goes `sr-only` — still the form value, still labelled, still tab-reachable — behind a `Button variant="secondary"` trigger that opens a `Menu` of the `<option>`s, with a first-letter jump (bound on the control's own wrapper, so it also works from the trigger after a click-open). Detection is `useMediaQuery` (`useSyncExternalStore` over the media query, server snapshot `false`), so SSR/jsdom stay native and a mouse attached mid-session switches without a remount. Choosing sets the native `value` and dispatches a real bubbling `change`, so every consumer's `onChange`/`e.target.value` is untouched — except when the picked option is ALREADY the value, which dispatches nothing (a native select fires no `change` there, and the spurious one sent a `PairRoster` PATCH). Fix round 1 also: `Menu className="block w-full"` + a `truncate` label span, so a capped wrapper (`MonthGenerator`'s `w-24 max-w-[96px]`) truncates instead of spilling; `tabIndex={-1}` on the `sr-only` native element, which was an invisible tab stop in front of the trigger (it keeps `htmlFor`, so the `<label>` and AT still name it); `MenuItem selected` on the current option (`aria-current`, and keyboard entry focus lands there); and a controlled value matching NO option leaves the trigger blank rather than naming the first. `popover={false}` forces native. Sizes `sm`/`md`/`lg` (`lg` = `md` plus a 44 px minimum height on the element itself). `label` + `id`, or `aria-label`. |
| `useMediaQuery` [C] | The ONE media-query hook (`app/components/ui/useMediaQuery.ts`): `useSyncExternalStore` over `window.matchMedia(query)` with one stable subscribe/snapshot pair per query, `false` on the server and wherever `matchMedia` is absent (jsdom, `installMotionTestEnv`'s stub). A consumer puts its phone-, touch- or narrow-only path behind `true`, so SSR, hydration and every existing test render the plain path. `Select`'s `useFinePointer` and `PlannerGrid`'s candidates sheet (`(max-width: 1279.98px)`, below `xl`) read through it; a `matchMedia` call in RENDER by hand is what it replaces (stale on rotation, different on the server). A one-shot read at event time (`prefers-reduced-motion` as a pull, a slide or a blackout starts — `PullToRefresh`, `SlidingIndicator`, `Blackout`, the Integridad and Propuestas panels) is not a render input and stays a plain read. A test that wants the other path stubs `window.matchMedia` the `selectPopover.test.tsx` way. |
| `DateField` [N] | The ONE date/month/time input — native under tokenised chrome; `kind="month"` with `onStep` draws the prev/next month buttons. Sizes: `sm` (admin density, 11 px), `md`, and `lg` (2026-11-10: 44 px in the body face, the twin of `Select size="lg"`, for a field in a «millones» sheet — the Jóvenes editors' Fecha / Hora / Llegada). **`disabled` reaches the arrows too (R6 Task 1 fix round):** a composite field is ONE control, and the Kids planner's month arrows stayed live mid-generate and mid-save, so a press started a second month load underneath the first. |
| `NumberRoll` [C] | A value that changes in place: old rises out, new rises in, one grid cell. `initial={false}`. |
| `SwipeStrip` [C] | The ONE drag-with-snap host (R2) — `<SwipeStrip onSwipe={(dir: -1 \| 1) => void} threshold={64}>`; `/schedule`'s `DayStrip` is its one consumer, paging the visible week. `drag="x"` locked to the horizontal axis, pinned at the origin with elastic give and a spring snap-back; `touch-action: pan-y` keeps vertical page scroll alive, which is also why wrapped content must fit the width rather than scroll horizontally inside it. The exported `swipeDirection(offsetX, velocityX, threshold?)` is the pure decision, tested directly since jsdom can't drive `motion`'s drag gesture. |
| `useLongPress(onLongPress, { ms?, move? })` [C] | The ONE long-press gesture (R7, spec §12.8) — 450 ms of a still primary pointer, cancelled by a lift, a cancel, the pointer leaving the row, a move past 8 px, or ANY `scroll` (capture phase, so a scrolling container counts): a touch scroll must never open a sheet. The `scroll` listener is armed lazily inside `pointerdown` and removed by `cancel()`/on fire/on unmount, not always-on — `addEventListener` is synchronous, so a listener added the instant the press starts still catches the first scroll frame of a fast flick, at the cost of one active listener per mounted row (~140 on a long list) only while a press is actually down. Nothing is drawn while the timer runs; the feedback is whatever the callback opens. The fired press swallows the row's next `click` once through a capture-phase handler on the same element (the `SwipeStrip` precedent), cleared by the following `pointerdown` OR by any `onKeyDownCapture` — a keydown can never be the tail of a pointer-driven press, so it resets the flag rather than risk eating a keyboard Enter/Space activation. A MOUSE `contextmenu` (`pointerType === "mouse"` read off `e.nativeEvent` — React's SyntheticEvent never proxies that non-standard MouseEvent extension onto `e` itself — or `button === 2` where the browser sends no `pointerType`) fires it immediately — desktop right-click opens the same sheet. A `contextmenu` with NO mouse signal is only `preventDefault`ed: that covers Safari's touch `contextmenu` (the press itself already fired or will) and, indistinguishably, a keyboard-invoked menu (Shift+F10 / the Menu key arrive as `button 0` with no `pointerType`). Keyboard-invoked menus on rows are therefore NOT supported — the row's own Enter/Space tap is the affordance. Spread the whole return on the row, `style` included (it kills the iOS callout and text selection) — `onKeyDownCapture` rides along with the same spread. |
| `QuickActions` [C] | What a long press opens — a `CueDialog mode="sheet"` with one full-width, left-aligned `Button variant="ghost" size="lg"` per action and «Cancelar» last. `actions: { label, onSelect?, href?, tone?, icon? }[]`; an `href` action renders `Button href`. Every action closes the sheet. Mounted with `open={open}`, never behind a conditional with a literal `open`. Consumers: `LibraryIndex` (ONE for the whole `/biblioteca` list, driven by `LibraryRow`'s `onQuickActions`), `DayCard` (ONE per card, driven by its `SongRow`s' `onQuickActions` — F3) and `DayCardDisclosure` (per row — there are a handful). |
| `CueStrip` [C] | The navbar cue (R7, spec §12.8) — the member's next service under the title on every route except `/` and `/me` (already carry their own countdown). Fetched client-side after paint (`/api/cue`), like the notification badge, so `Navbar` stays sync and its pages stay static/ISR. A shared in-flight promise dedupes the phone/desktop pair that both mount per page; `sessionStorage` caches `{c, t, id}` keyed by the signed-in member's `sanityId`, 60 s TTL — a stale-identity hit (shared machine, impersonation switch) is a miss, not a leak. Reserves the line's height whenever armed (not just once the label paints), since `Navbar` remounts every route change. |
| `Blackout` (`blackout()`) [C] | The stage vocabulary's exit (spec §12.8), used once: sign-out. A plain CSS opacity transition on a `div` appended to `document.body` — deliberately not `motion`, since it fires from a synchronous click handler and outlives the component that rendered the trigger. Returns `{ done, cancel }`; `cancel()` removes the overlay so a `signOut` that throws never leaves the page permanently black. Idempotent while live (a second call returns the same handle). Instant (no transition) under reduced motion. |
| `PlayPauseGlyph` [C] | The play/pause morph (R4, spec §5.3) — a `Presence variant="scale"` pair of glyphs in one `inline-grid` cell, `{ playing, size? }`. `aria-hidden`; the accessible name stays on the hosting button (`SongAudioSection`, `AudioTransport`, `PracticeCluster`). |
| `Equalizer` [C] | The playing track's tell (R4, spec §5.3) — three `.brand-eq-bar` bars (`brand.css`, beside `.brand-tempo-pill`), `{ playing, className? }`, `data-playing` on the host span. CSS-only: static at `scaleY(0.3)` idle, animating only under `[data-playing="true"]` — the one ambient animation in the app, and it stops with the audio. Rendered always on `SongAudioSection`'s card title row (`ml-auto`) so the row never shifts when it arrives. |
| `PullToRefresh` (+ `pullModel.ts`) [C] | Pull-to-refresh on the phone (R7, spec §12.8), mounted once in `app/(client)/layout.tsx`. THE CONTENT IS NEVER TRANSLATED — the indicator is a sibling `fixed` rail at the viewport top, never a transform on `<main>` (ADR-0031: a transformed ancestor becomes the containing block for every `position: fixed` descendant). Arms only where the tab bar is (`BottomNav`'s `has-bottom-nav` class + a coarse pointer, re-checked via `MutationObserver`) and while no `CueDialog` layer is open. Window `touchstart` is passive and always attached while armed; the `{ passive: false }` `touchmove`/`touchend`/`touchcancel` trio is attached per-gesture, only once `touchstart`'s checks pass, and removed again on end/cancel. `touchstart` clears the travel refs FIRST, before its multi-finger bail — a second finger landing mid-pull (a `touchstart` that already carries two touches) must not leave the first pull's travel sitting for that touch's own lift to commit. `preventDefault()` fires only past 8 px of downward travel at `window.scrollY <= 0` (`<=`, never `===` — the iOS rubber band drives `scrollY` negative). The axis locks once, on the first move past the slop; a horizontal decision hands the touch back for good. `[data-pull-ignore]` on a touch's ancestor opts the surface out (`SwipeStrip`'s drag host; `AvailabilityGrid`'s months while «Seleccionar fechas» is armed). `pullModel.ts` is the neutral arithmetic (`THRESHOLD`, `MAX`, `pullProgress`, `shouldRefresh`, `railHeight`) — the gesture can't be driven with fidelity in jsdom, so the numbers are what's actually tested. A committed pull calls `router.refresh()` once, with a 600 ms floor on the rail's "refreshing" state so a fast, already-warm route doesn't flash and vanish. `brand.css`'s `overscroll-behavior-y: contain` moves to the root element under `html.has-bottom-nav` so Chrome Android's own pull-to-refresh doesn't fire underneath this one. |
| `GalleryMotion` (`app/(gallery)/theme-gallery/[theme]/`) [C] | The theme gallery's own `LazyMotion` — the gallery mounts no `Provider`/`MotionProvider`, so this wrapper loads `domMax` synchronously and honours `data-motion="off"` so a baseline capture is deterministic. |
| `SongPracticeFixture` (`app/(gallery)/theme-gallery/[theme]/[fixture]/fixtures/`) [C] | The `song` gallery fixture — the song hero (pills + transposer drawer), a `ChordChart` and two `SongAudioSection` cards, on a hermetic page. Mounts its own `PlayerProvider` (`usePlayer()` throws without one) and `TransposeProvider nativeKey="G"`; its track URL is an inline data-URL silent WAV, since the route has no network. Since R6 it also renders the lyric block inside the song page's OWN prose wrapper class string, byte-identically, so the fixture shows the real cascade — and a `TutorialPoster`, which is the ONE thing in the gallery that reaches the network (`i.ytimg.com` via `next/image`, hard-coded in the production component); `gallery.spec.ts` stubs that route. This is what dev-verify screenshots for the transposer. |
| `NavFixture` (same directory) [C] | The `nav` gallery fixture (R6 Task 7) — `SectionNav` plus a `BottomNavBar` with its «Más» sheet OPEN from first render (a baseline needs the sheet present, not a button a harness must click before every capture). Hermetic: props only, and it hosts `BottomNavBar`, never `BottomNav`, which reads the session. Mounts `CueDialogProvider` directly, as `DialogFixture` does. The bar is `fixed bottom-0 … lg:hidden`, so it is the phone project's subject; the desktop capture shows the section nav, and the root's `pb-24` keeps the bar off it. |

See [MOTION.md](MOTION.md) for the full primitive reference, the load-failure
behaviour of each, and the guards that pin them.

[N] = neutral module (no `"use client"`, no hooks) — renderable from either side (ADR-0028).

### Admin panels (`app/components/admin/`, all [C])
| Component | Purpose |
|-----------|---------|
| `AdminPanel` | The Control Room's one tree: ONE `AdminRail` plus one body `key={tab}`/`animate-fade-in` (a tab change remounts the incoming panel). It owns the tab reducer, `?tab=` and the integrity hook — and NO panel's contents: Miembros left for `MembersPanel` in R5 Task 3, so nothing member-shaped (Fuse index, dialogs, member writes) is built on the five tabs that never show it. No `brand-surface` box around a panel and no `.brand-admin-shell` around the panel — the page is the workspace ([ADR-0035](adr/0035-the-admin-shell-is-gone.md)); `adminShell.test.tsx` is the guard. `?tab=` behaviour is unchanged (`adminTabUrl.test.tsx`, whose queries are scoped to the strip because both nav layouts are in the DOM). Calls `useIntegrityQueue()` once, at the top level, and feeds the queue to `IntegrityQueuePanel` and the tone/count to `AdminRail`. `ActivityPanel`/`ContentPanel`/`AvailabilityPanel`/`ProposalsPanel` load through `next/dynamic({ ssr: false, loading: PanelSkeleton })` (R5 Task 6; `MembersPanel` the same way, from `SuperAdminPanel` on `/super-admin` since 2026-10-29) — only `ServicesPanel` and `IntegrityQueuePanel` stay eager, since Servicios is the default tab for most roles and the integrity fetch feeds the rail's dot on every tab. Guard: `adminDynamic.test.ts` (source scan — each panel is imported via `next/dynamic` here and nowhere else statically). |
| `MembersPanel` | «Personas» on `/super-admin` (mounted by `SuperAdminPanel` through `next/dynamic`; it was `/admin`'s Miembros tab until 2026-10-29, ADR-0075): the member list (each row says in words when they last entered, from «Actividad»'s own `GET /api/admin/login-events`, and whether they have a password), its ministry/type/role filters and Fuse search, the five member dialogs (after adding someone, how they enter and a WhatsApp message to copy) and every member write (add, edit, password, photo, delete, access). Since bloque 5 (2026-10-22) its buttons are the house ones: «Agregar» primary with `PlusIcon`, the form's Tipo / Instrumentos / Ministerios / Administra toggles `Button variant="pill"` (`aria-pressed`), Cancelar / Guardar secondary / primary (`busy` while saving); below `sm` the filter row's dropdown takes its own full line under the two segmented controls instead of wrapping between them. Row actions are ONE `Menu` (R5 ruling 6) behind a `Button variant="icon" size="lg"` ⋯ labelled «Acciones de {alias}»: Editar · Contraseña and, for a `super-admin`, Ver como este miembro · Deshabilitar/Habilitar acceso · Eliminar — nothing depends on hover, so touch reaches every action. Taking access away opens a confirm `CueDialog` first (decision O) and writes through the same `PATCH /api/admin/members/:id/disable`; restoring it does not, and a REFUSED write keeps the confirm open with its own `CueDialogStatus` (`handleDisableAccess` returns `res.ok`). All five dialogs are mounted always and opened by a boolean, with the payload (kind + member) held in state that outlives the close so no body blanks during the exit; the bodies are keyed on an open counter so a reopen starts fresh. Exports `MemberForm`, `MinistryScopeBar` and `resolveMinistryScope` (absent `ministries` means worship — read through `normalizeMinistries`, never raw). Guards: `membersPanelMenu.test.tsx`, `memberListMinistryScope.test.tsx`, `MemberForm.test.tsx`. Since the Admin pass PR B (2026-10-27, ADR-0070): the search is a `SearchLine` beside a `FiltersPill` that opens a `CueDialog` sheet — Tipo and Rol as pills with a «Todos» each (they filter TOGETHER now; the Tipo/Rol key picker and the `Select` are gone), Orden as a `SegmentedControl`, «Limpiar filtros» and a `primary` that says «Ver N miembros» — while the ministry scope stays its own `SegmentedControl` above. The list is LETTER SECTIONS over hairline rows (`groupMembersByLetter`, exported for its test: the letter of the shown name, following the sort, «#» last; one unlettered group while a query orders by relevance): the letter in the display face, muted; a 44 px `Avatar`, the alias at 17 px with the full name muted beside it from `sm`, «Voz · Líder Dom · Guitarra» at 14 px (`TYPE_ABBR` full words now) with the email from `md`, the role as a muted word from `sm` (no word for a plain member), «Sin acceso» in red, the password dot, and the same one `Menu`. The row is `data-member-row`; `.brand-member-row` stays in `brand.css` for the gallery's swatch fixture only. |
| `AdminRail` | The Control Room's section nav — the ONLY one. Two layouts of one control: a sticky vertical rail at `lg+` (icon + label, `SlidingIndicator id="admin-rail" variant="pill"`) and the horizontal underline strip below it (`id="admin-strip"`, `useActiveIntoView(active, true)` — the URL seeds the tab, so the strip centres its active item on MOUNT as well as on a change), both in the DOM with CSS picking one. The strip's phone scroll-fade is a `mask-image` on the scroller, not a colour overlay — the page is `.brand-atmosphere`, which no flat token can match — and it is applied only while there is more to the right, so it never eats the last tab. `ADMIN_TAB_ICON` is the one glyph-per-tab map. The Servicios item carries the integrity dot (`data-integrity`), and every item carries an explicit `aria-label` because `brand.css` hides the labels while the planner is open. At `lg+` a toggle collapses the rail to those same 56 px icons and back (ADR-0044) — persisted per browser in `localStorage` `owt_admin_rail_collapsed`, read after mount, every access in `try/catch`; while the planner forces the collapse the planner wins and the toggle is hidden. The strip has no toggle. `adminRail.test.tsx` is the guard. Since the «millones» Admin pass (2026-10-27, ADR-0070) the rail is titled «Control Room» in `SHEET_TITLE` (`data-rail-label`, hidden with the labels when collapsed) and its items are sentence case in the body face at 15 px — the TAB is the page's title (`PAGE_TITLE` in every panel's `h1`), so the rail no longer shouts; below `lg` the page header carries the same small «Control Room» label. |
| `useIntegrityQueue` | The ONLY place the three `/api/admin/service-integrity/*` inventories are fetched. `useIntegrityQueue({ enabled, onResolved, cards })` returns `{ queue, tone, sources, loading, reload, resolve }`; the three domains load independently and a failed, in-flight or DISABLED one reads `unknown`, never `clean`. `enabled: false` (a role with no Servicios tab) fetches nothing and makes `reload` a no-op. Loaded once per mount, plus on entering Servicios; «Recargar» is the manual refresh. `resolve` has a stable identity (it is the panel's focus-effect dependency). `useIntegrityQueue.test.tsx` is the guard — and where the fetch mocks live. |
| `ServicesPanel` | Service-readiness cards plus card-owned delete/copy/publish/setlist/proposal flows. Owns the canonical roles/integrity source bundle and opens `MonthGenerator` for **Editar mes**, card roster edits, and **Nuevo**. Takes `AdminPanel`'s `IntegrityQueuePanel` as `integritySlot` and renders it under the board's heading on the board only (bloque 4, 2026-10-22) — never over «Editar mes», «Editar servicio» or «Generar mes». The editor replaces the tab with a full-width panel rather than a dialog. Since [ADR-0044](adr/0044-the-servicios-board-scrolls-vertically.md) (2026-09-28) the cards are a vertical grid and the PAGE scrolls — ONE column at every width since 2026-10-22 (the compact card splits «Equipo» | «Setlist» inside itself via a container query, so two 400 px cards side by side would have stacked them again; ADR-0044, amended); the toolbar's publish button and its menu twin are ALWAYS there and open the plan whenever either commit could publish: «Publicar listos (N)» with ready drafts, «Publicar todos (M)» when only the bulk override reaches something (teams assigned, setlists missing), both read from the very plan the button opens (`buildPublishConfirmation` over the visible UPCOMING cards — a past month is never bulk-published), disabled with the reason line when drafts exist and none can go (since 2026-10-27; between 10-22 and 10-27 it rendered only with a READY draft, which cut off «Publicar todos» in the very state it exists for, and Frank reported it as gone), and the toolbar's «Generar mes»/«Roles del mes» lead with a `currentColor` line icon from `ui/icons.tsx` (`CalendarIcon`, `ExpandIcon` — the rail's Servicios item and the planner's toggle draw the same two), not an emoji; R5's `lg:` horizontal snap track of 380 px cards is gone, and nothing here scrolls sideways. At `lg+` it opts `ParticipationSidebar` into its sticky, viewport-capped mode. Every control is a primitive (`Button`, `Skeleton`, `Collapse`); the month pills are `Button variant="pill"` and stay MULTI-select via `aria-pressed` (a `past` pill dims with `opacity-60`, never a second `border-…`/`text-…` beside the variant's own — that override lost to Tailwind's emission order) — since 2026-09-22 the offered months are the ones with a service PLUS the current month and the next two even when empty (`upcomingMonthPills`, `monthPills.ts`), so an empty upcoming month (a camp weekend) can be opened without generating it first; a closed toolbar gate states its reason as a LINE under the buttons rather than a `title`, which `disabled:pointer-events-none` makes unreachable; the local `Modal` takes an `open` prop, so all five dialogs are mounted always with their payload outliving the close. Guard: `servicesBoard.test.tsx`. Since 2026-10-27 (ADR-0070): «Servicios» is the `PAGE_TITLE`, the counters are one `PAGE_LEDE` line («6 por venir · 2 borradores · …», `commandSummarySegments`), the month multi-select is a row of TEXT TABS (`MonthTab`, a deliberate raw `aria-pressed` button under `MONTH_TAB` — the house pill is a label-styled uppercase control — counted by `houseButtonSweep.test.ts`, labelled by `formatMonthTab` — «Noviembre», «Enero 2027» only when the year differs) with «Roles previos» as a muted tab of the same row and «Roles del mes» (until 2026-12-27 «Pantalla completa») a ghost button at its end, and the desktop board keeps `ParticipationSidebar placement="board"` as its first column. |
| `ServicesRolesSheet` | «Roles del mes» as cards (2026-12-27, after Frank preferred them to the first version, a table of voices with the band behind a switch): one card per service, the day on its left, Líderes, BGVs and Coro as pills by seat, the band along the foot (Batería, Bajo, Eléctrica, Acústica, Keys, then any other seat or booth that has someone) and «Falta» where nobody is; a service with no band at all says it once. The viewer's own name in the green of «tú»; a ring and a sign on whoever marked that day as unavailable. A Saturday has no Coro row. The month's heading says how many are unpublished, and a draft carries «Borrador» only in a mixed month. One under another on a phone, as many across as fit elsewhere. A card closes the layer, scrolls the board to that service and gives it the focus. The apps draw the same cards. Guard: `servicesOverview.test.tsx`. |
| `ServicesOverview` / `buildServicesOverview` | The board's **⛶ Roles del mes** (2026-10-20 as «Pantalla completa»; cards since 2026-12-27): the services the month filter is showing — «Próximos», one month or several — on the whole screen, READ ONLY, opened from a button on the filter's line. It opens on the cards (`ServicesRolesSheet`); a wide screen can switch to «Cuadrícula», the month editor's grid (dates across, seats down, a month band when there is more than one). `servicesOverviewModel.ts` shapes it from the board's already-loaded roles with the editor's own rows (`buildRows`, `instrumentSeatDef`/`fohSeatDef`, `rowAppliesTo` — no Coro on a Saturday) and alias-first names (`displayMemberName`), and `people()` adds who is «tú» and who marked that day as unavailable; unpublished services carry «Borrador». Not a `CueDialog` (it tops out at `max-w-4xl`): it follows `PlannerGrid`'s full-screen layer — portal to `body`, safe-area padding, body scroll lock, `inert` on the rest of `<body>` except the dialog and toast roots, Escape and a visible exit, focus back to `[data-services-overview-opener]`. Unlike the editor's full screen, the date track keeps a 96 px floor and scrolls past it, because «Próximos» can hold two or three months. Not `PlannerGrid` in a read-only mode on purpose: that is a one-month controlled editor whose cells are write affordances. Guard: `servicesOverview.test.tsx` (no non-GET request while open). |
| `seatModel` | Canonical seat names and categories; one spelling per seat. Pure. |
| `candidateRanking` | Seat candidates ordered by availability, existing assignment and recent load. Pure; never calls the solver. |
| `plannerModel` | Pure month-grid rows/columns/cells plus create-solver translations (`buildSolveRequest`/`applySolveResponse`) and participant/draft projections. Stored columns use role-ID `columnId` and keyed occupants; stored admission/translation lives in `storedRoleReadModel`. Owns Saturday↔week adjacency (never position) and the Sunday-only Coro row. `trailingSaturday` is the ONE definition of the Saturday after the last Sunday: the last Sunday + 6 days if that date is still in the month, else `null`. It is solver week `weeks + 1`, and `saturdayForWeek`, `weekForColumn` and `weekendWeekIndexes` resolve it through that definition (ADR-0048). `rolesOfPattern` maps a rule pattern to solver roles. It mirrors the solver's `expand_pattern` and `LEGACY_PATTERN_ALIASES` (the latter exported only for the guard, `patternRolesSync.test.ts`). `buildSolveRequest` sends the trailing Saturday only if some lead can take it and still has a Saturday left under their maximums (T5, ruling Q17; its ok result carries `trailing`, and a withheld week sends no exclusion for itself). Its `withholdTrailing: true` input is Auto's retry after the solver refused a month with that Saturday (ruling Q19): the same withhold path, with `trailing.reason` `"infeasible"`, and no effect, byte for byte, on a request that would not send it. It judges Saturday minimums (`isSaturdayFloor`) per person, first by reach (T3), then against the seats with the module-private max-flow seat assignment `floorsFitSeats` (T4). Each minimum it leaves out comes back in `omittedCaps` with a `reason` (`noSaturday`, `unreachable`, `combined` — every reachable Saturday floor after a person's first reachable one, since one per person is judged (rulings Q16, Q18) — or `capacity`). `omittedCapsNotices` turns them into one line per reason, and `trailingNotice` writes the line for a withheld trailing Saturday (`noLead`, or `infeasible`, which is Spanish only and never quotes the solver's reason, ruling Q20). `dayLabel` lives here, re-exported by `pinModel`. `unaddressableDates` and the singular `omittedCapsNotice` are removed. `solverRefusalMessage` is the ONE refusal line under Auto. `solverPools` is the ONE computation of the request's pool names (the board's pin conflicts read it); `applySolveResponse({ pinnedCellKeys })` keeps origin and waivers on cells that sent a pin. |
| `pinModel` | «Solo llenar vacíos»'s pure half: board → `pinned` (`collectPins`, one seat per person per service, Lead → BGV → Coro), the Spanish pre-fetch refusals (`pinRefusal`), the exact-name handshake (`pinHandshakeHolds`), board conflicts (`pinConflicts`), the notices for seats left out as duplicates (`droppedPinNotices`), `emptyVoiceSeats`, and the `seatLabel`/`serviceDayLabel` wording. `collectPins` and `emptyVoiceSeats` take the request's `weekendsWithSaturday` and skip any Saturday whose week it does not send, so a trailing Saturday T5 withheld is neither pinned nor counted (ruling Q1, ADR-0048). |
| `pinViolations` | Parses the six `pin_violations` forms and names each as the rules card does (`pinViolationNotices`); unmatched entries render one generic line. The forms' grammar is in [`SOLVER_AND_INFRA.md`](SOLVER_AND_INFRA.md) (the solver's output, `pin_violations`); ADR-0041 names the six constraint families they report. |
| `clearCells` | «Borrar»: `planClear` (scope × Voces/Instrumentos, live counts, approximate hand-placed), `applyClear`, `restoreCleared` (onto live cells, columns still on the grid only), `dropClearedMarkers`. FOH never; a month-scope clear also leaves a special service's Coro and instruments (nothing refills them), while a service-scope clear on a special clears them. |
| `FairnessSwitch` / `FairnessEngineNote` | The ONE «Cuenta para equidad» control (solver v3 C1): the house `Switch` (`size="sm"`), its visible label, an optional help line and — for a service of a past month — «Mes pasado: ya no se cambia.» as its `aria-describedby`; and the once-per-surface v2 note, shown only while the server-resolved `engine` prop is `"v2"` (a flip-back, or dev with a `v2` override). Used by both `PlannerGrid` header modes, `MonthCalendar`'s special composer and «+ Nuevo servicio». `PlannerGrid` renders neither unless it is given the optional `fairness` prop, so the theme-gallery fixture is unchanged. |
| `FairnessPreviewPanel` | The «Equidad · vista previa» disclosure (solver v3 C2 UI-1…UI-7): a READ-ONLY view of the fairness ledger for the month on screen, mounted by `MonthGenerator` at the planner's config step and in the stored editor (beside «sin Lead en …», `LeadPoolHistoryPanel`, only under v2, the one engine that mounts it). A closed `Collapse` that reads `GET /api/admin/fairness` on FIRST open only, so an admin who never opens it costs no read, and a failed read never blocks Auto or a save. Reading it changes nothing; its «Registrar» (below) writes the month's eligibility record, which v3 Auto then reads (a bound month's eligibility, a lookback month's denominator). Tabs are a `SegmentedControl`; every figure is the GET's tenths through one formatter and every string lives in `fairnessPreviewModel.ts` (including the Dom Lead tab's «Mes por medio» line, `cadenceLine`). Its one write is «Registrar elegibilidad de {mes}» (UI-6), offered only when the GET's effective engine is v3 and the month is from the current one to 12 months ahead: a confirm `CueDialog` that builds the body from the on-screen state through `resolveMonthEligibility`, sends `source: "manual"` to `PUT /api/admin/fairness/months` asserting the revision it READ, re-reads the GET on any 409 and stays open on every refusal. Guards: `FairnessPreviewPanel.test.tsx`, `FairnessPreviewPanel.registrar.test.tsx`, `fairnessPreviewModel.test.ts`. |
| `PlannerGrid` | Renders the month grid `plannerModel` computes — dates across and seats down. Applicable admitted cells are editable; integrity-defective stored columns stay visible and read-only. An occupant whose «Tipo» no longer fits the seat is tinted amber and named under the cell, and the picker gives them a removal-only row — `rankCandidates` filters them out, so that row is their only exit (ADR-0029). `MonthGenerator` owns `cells`/`counts` and mutations. Owns the **three-column workspace**: Participaciones (300px since 2026-10-21, a sticky column from `xl`), grid, and candidate picker (240px while a cell is active). The chart width sits above a content floor (282px) derived from `ParticipationSidebar`. `highlightMemberId` outlines one member's chips (Participaciones' tapped name; display only). Stored mode folds each column header's fields behind ✎ and puts a ✕ beside instrument/FOH row labels (create mode keeps its «asignación manual» line); in both modes «Copiar a todo el mes» is offered on the active cell only and the add-row forms fold under «+ Agregar fila». **Pantalla completa** manages focus, traps Tab, locks body scroll, `inert`s the rest of `<body>` EXCEPT the `CueDialog` root and the toast stack (so a dialog raised from full screen, and a «Borrar» toast's «Deshacer», stay clickable), applies safe-area padding, and portals to `document.body` for Safari. The grid scrolls horizontally rather than squeezing its `minmax(150px, 1fr)` date columns; row labels remain sticky. Its `planner-wide` root lets `app/brand.css` lift the admin frame cap through `:has()`. In create mode it also renders, from props and still provider-free, the «Solo llenar vacíos» switch and its confirm copy, the Auto notice list (`AutoState.notices`), the pin-conflict chips, and the «Borrar» menus — one on the toolbar, one per column header. **Bloque 7 (2026-10-23):** its dialogs and bars («Auto-asignar», «Confirmar»/«Cancelar», «Pantalla completa»/«Salir», «Desistir», «Cancelar el movimiento», the picker's «Cerrar», the add-row «Añadir») are the house `Button`; the warning-toned confirmations («… de todos modos», the stranded «Quitar») stay hand-rolled because `Button` has no warning tone  **Phase 7 of the Admin pass (2026-10-29, ADR-0070):** the toolbar's «Pantalla completa» is a ghost at the row's end, the hint reads «Toca un lugar para ver sus candidatos; arrastra un nombre para moverlo de lugar.», the Auto confirmation is a `border-l-2` warning strip; a column header is the day in the display face at 30 px over the month, the service type a dot + word (`CARD_RAIL` from `serviceCardModel`, the Servicios cards' rail: accent / warning / info for Sunday / Saturday / special — the calendar's cells and legend draw the same three since this pass; its Saturday was the recency tone before), «Publicado» / «Borrador» / «Guardado» as words, «No cuenta para equidad» in warning; row labels 15 px semibold, seat chips pills, «Sin asignar» / «Sin cubrir» 13 px. The picker is titled `SHEET_TITLE` «Candidatos» over hairline rows (the check at the left, `data-selected`, «No disponible» / «Sin declarar» / «Ya asignado» as words) — a 240 px column from `xl`, and **below `xl` a `CueDialog` sheet** (`pickerAsSheet`, `useMediaQuery`, never in full screen; mounted after the first open and kept mounted with `open={openCell !== null}` over `sheetSeat`, the last seat as payload that outlives the close, and the last list it drew (`sheetLast`, frozen order and stranded rows included) so it animates out with its body — `cueDialogMount.test.ts` stays at 5; `restoreFocusRef` hands the post-exit focus to the seat's action; leaving full screen on a narrow viewport, or narrowing under an open column, closes the picker rather than mounting the sheet open) with a `SearchLine` («Buscar candidato», `normalizeText`, keyed to the open cell so a seat switch starts it empty), the same `role="region"` label, and a «Listo» primary; the sheet and the column render ONE list (`pickerList`). One service alone narrows the label track to `minmax(96px, 9rem)`. Guard: `PlannerGrid.test.tsx` (a `matchMedia` stub for the sheet). |
| `MonthGenerator` | Owns create-planning and stored editing in the shared three-part `PlannerGrid`. Create mode retains solver preview/Auto; the fairness history it solves with is **derived from the stored weekend services** (`SOLVER_HISTORY_SOURCE === "derived"`, ADR-0042): the display reads it through `useDerivedSolverHistory`, and — only while `SOLVER_SENDS_HISTORY` is true — **every Auto re-reads it for its own month at solve time** through `fetchDerivedHistory` (never the display copy, never cached across a solve), a failed read refusing the solve («No se pudo leer el historial de equidad. Auto no corrió; reintenta.»). **Since 2026-09-30 the switch is `false` (ADR-0046): Auto sends `history: []`, reads nothing and never refuses over the history.** The Historial block's chips are **read-only** (no × month exclusion any more); diagnostics are always shown. `localStorage`'s `owt_solver_history_v2` is only WRITTEN on confirm (the rollback target), never read. Stored mode owns create-one, explicit full-roster save, date/name edits, team/seat swaps, frozen attempts, and roles/integrity readback reconciliation. Since 2026-10-21 stored mode's month tools are one header row — «+ Nuevo servicio», the «⇄ Intercambiar ▾» menu (whole team / one section) and «⋯» («Llenar especiales…» when the month has specials, Equidad, «Limpiar mes…») — with one sticky Cerrar · cambios · Guardar bar at the bottom (see `docs/MONTH_GRID_EDITING.md`). Since 2026-09-22, stored mode also offers **«Llenar especiales…»**: an inline picker over the month's approved specials (ticked by default, published ones marked «· publicado») whose «Llenar vacíos» fills the ticked group's empty Lead/BGV/instrument seats locally with load scoped to the group alone (`groupFill.ts`) — never the solver, nothing written before «Guardar». On a worship night the fill leaves **Lead** to the admin: `hasTarget` gives that row no target there (the block's Lead holds every song's leaders instead), and `fillColumn` only fills rows that have one — BGV and instruments still fill normally. `ServicesPanel` loads it through `next/dynamic({ ssr: false, loading: PanelSkeleton })` (R5 Task 6) — it already only mounted once `showGenerator`/`monthEditor` went true (D10's full-width panel replaces the whole tab rather than opening in a dialog), so `dynamic` turns that existing on-open MOUNT into an on-open FETCH: the planner/solver code never reaches the initial Servicios chunk. Create mode's «Solo llenar vacíos» switch (off by default, never persisted) is its state: both Auto paths go through one seam (`prepareSolve`/`runSolve`) that sends the board's voice seats as pins and completes instruments without re-seating on every exit. When the solver itself refuses a request that sent the trailing Saturday (a 422 without `transport_error`), `runSolve` rebuilds it once through `prepareSolve`'s `retry` (`withholdTrailing`, ruling Q19, ADR-0048) and solves again inside the same `autoPending`; a retry is never retried. It owns the «Borrar» handlers, the month-clear confirm `CueDialog`, the Auto notice list, and the service-clear toast with «Deshacer» (withdrawn when Auto runs, or the month or step changes). **Bloque 7 (2026-10-23):** the create and stored footers, the composer, the swap strip (date pills = `Button variant="pill"`), «Limpiar mes», the save bar, the discard dialog and the error «Reintentar»/«Recargar» are the house `Button`, and the Editar/Vista toggle is the house `SegmentedControl` (`tone="filled"`); the rules builder keeps its hand-rolled, per-rule-type coloured buttons for a later block — `houseButtonSweep.test.ts` ratchets the count. **Phase 7 of the Admin pass (2026-10-29, ADR-0070):** the editor owns its page head (`editorHead`: a «← Servicios» ghost that runs the same close guard as Cerrar, the `PAGE_TITLE` — «Generar mes» / «Editar mes» / «Editar servicio» — and a `PAGE_LEDE` of the step or the month's counts, the actions at its right; `ServicesPanel` renders no h1 over it any more). Step 1 is `SHEET_TITLE` sections — «Fechas», `SolverConfigPanel`'s «Grupos del solver» (the three `MemberPool`s as open checkbox clouds with a `SearchLine` and Todos / Ninguno ghosts; `data-member-pool`, `data-pool-count`) and `RuleBuilder`'s «Reglas · N» (a rule is a hairline row, `data-rule-card`, with `RuleRowActions` — the 44 px pencil and «×»; the kind badges are gone; «Añadir regla» as a sentence before the three pills) — with the save bar's «Recargar reglas» / «Guardar reglas» as house secondaries and every warning (Tipo, cadence, coherence, discard, clear, invalid stored) a `border-l-2` strip. The unavailable list is a ghost fold (`data-unavailable`, `Collapse`), the composer and «Llenar especiales» hairline blocks with a `SHEET_TITLE`, the create footer «Cancelar» · «Nada se guarda hasta crear los borradores.» · «Crear y publicar» · «Crear N borradores», the stored save bar a hairline. `FairnessPreviewPanel` is a hairline fold of the same shape. Tests: the `MonthGenerator.*` suites find a card by `[data-rule-card]` and the back control by `aria-label="Volver a fechas y reglas"`. |
| `SetlistEditor` | Inline setlist builder (reorder/remove, play-key, medley via `normalizeMedleyTags`). **Bloque 6 (2026-10-23), the phone pass:** every row carries 44 px house icon `Button`s «Subir / Bajar / Quitar» (`move()` and the drag share `moveEntry`, which re-derives medley tags; 36 px from `sm` via `ROW_ICON` so a desktop row keeps its height; the end buttons are `aria-disabled`, never `disabled`, so focus survives the row reaching the end). The grip drags with `useReorder` under a mouse and a finger alike (2026-12-26; it was HTML5 drag, for a mouse only). The Tono, search and add-key fields and the «Dirige» `Select`s are 16 px on a phone (`sm:` back to the dense sizes); the medley pill keeps its size and answers 44 px like every `Button` (`.brand-hit`). «Guardar setlist» is `primary` with `busy`. Guards: `SetlistEditor.test.tsx` (reorder PUT order, «Quitar», the 44/36 px and 16 px classes, the drag). |
| `SongFormModal` | Song create/edit form. Exports `SongForm`, `blankForm`, `songToForm`, `buildPayload`. With `withCover` (only /admin › Canciones passes it) it adds «Portada»: a picked image stays in the form as `coverFile` and never enters `buildPayload`; the caller saves the song, then sends the file with `uploadSongCover` (`songCoverUpload.ts`, client-neutral: `COVER_ACCEPT`, `COVER_MAX_BYTES`, `coverFileProblem`) to `setSongCover` (`songCoverCommit.ts`, server-only, reusing `memberPhotoCommit`'s `isAllowedImageType`, `hasImageMagicBytes`, `PHOTO_MAX_BYTES`). SetlistEditor's quick «Nueva canción» does not offer it. With no image picked, the cover is looked up by the server: **`songCoverLookup.ts`** (server-only) — `scheduleSongCoverLookup(id)`, called by `createSong` after a create that wrote, runs `findSongCover` in `after()` (skipped in a verification run): MultiTracks first, reading its song search page (`parseMultitracksRows` takes each row's title, artist and album id; `pickMultitracksAlbum`; `multitracksImageUrls` gives the 568 and 520 px pictures), then Deezer's public search when MultiTracks has no match, errors or its page changed. Both search by `titleCandidates` (Spanish part, then English) and take only the same `baseTitle` by one of the song's artists (`sameSong`, `foldForMatch`); Deezer's pick (`pickCover`) comes only from a Deezer image host (`isDeezerImageUrl`). At most two MultiTracks and three Deezer searches inside 40 s; then `setSongCoverIfMissing` (`songCoverCommit.ts`) stores it unless the song got a cover meanwhile. No match, no cover; it never throws. With nothing typed, «Artista» and «Tags» show only the song's own entries as `Button variant="pill"` chips plus «Ver todos (N)» / «Ver menos» (`ChipFold`, bloque 5 — the 44-artist catalogue used to render whole on every open); typing filters the full list as before, with «+ Crear» at its end. Its own `Modal` wrapper was removed in M0b-1 — dead export, no JSX caller (`AdminPanel`/`ServicesPanel` each own a local `Modal`); every caller mounts `SongForm` inside its own `CueDialog`. Charts are edited via `ChordChartsFields` ([ADR-0018](adr/0018-lyrics-and-charts-are-independent.md)). Repeatable rows (reference links here, links **and** tutorials in `EditSongButton`) hold a client `id` from `app/utils/songFormRows.ts` and are keyed by it, never by array position — deleting a middle row otherwise hands its DOM node, and the caret, to the row that slides up (issue #69). `rowsToPayload` strips the id, DROPS a row with neither label nor URL (the blank «Agregar» row used to 400 the whole save — see `linkRowWrite.ts`), and passes a stored `_key` through defensively — both write routes re-mint a key for every row on every save and no projection reads these arrays' keys back, unlike chords. The artist and tag catalogues are props (`allAuthors`/`canCreateAuthor` are REQUIRED — `SetlistEditor` once mounted the form without them and the picker was empty); only what the form itself created is state, merged by `_id` because the create routes are idempotent by slug and can answer with an existing doc (for authors, whenever the typed name differs from an existing one only in accents, case or punctuation, because `slugifyAuthor` folds them; for tags only when the typed name slugs the same — the tags route drops accented letters instead of folding them). Both pickers filter through `normalizeText`, so «un corazon» finds «Un Corazón». Guard: `songFormCatalog.test.tsx`. |
| `ContentPanel` | **The «Canciones» tab (the Admin pass, phase 6, 2026-10-29; the tab is named after its page, ADR-0070).** Song-library CRUD (via `SongForm`): `PAGE_TITLE` «Canciones» over a lede of counts («147 canciones · 41 artistas · 12 sin letra» — songs with no `body`), «Agregar» primary, the search as a `SearchLine` («Buscar canción o artista…», title and every artist name through `normalizeText`, matching the form's pickers) beside a `FiltersPill` whose sheet holds Tags (any-match pills, as Biblioteca reads them) and Artista (one, from the names the songs carry); the primary says what the FILTERS show, without the search's narrowing. The list is hairline rows under a display-face letter (`groupRowsByLetter` on the title after `compareByTitle`, so «Él» files before «eterno» — the API's `order(title asc)` is code-point order; a query renders one unlettered group): title 17 px, artist and tags as one quiet line (two tags on a phone, four from `md`, the rest «+N» — pure CSS, so 147 rows cost no state), tempo and compás from `md`, the key in the display face and the KEY colour (`text-key-fg`, `formatKey` — never `uppercase`, which turns «B♭» into «BB»), folded tags `sr-only` so a reader hears them all, a deleted author's `null` ref tolerated, «sin letra» = `!hasSongLyrics` (a chart-only song has a Letra section, ADR-0018), and ONE `Menu` per row (Editar, Eliminar when `canDelete`) — nothing on the row depends on hover, so a phone reaches every action. Both dialogs (the shared add/edit song sheet and the delete confirm) are mounted always and opened by `modalOpen` + `modalKind`, with the song and the kind held in state that outlives the close so nothing blanks during the exit, and each body keyed on `modalSeq` so a reopen starts from a fresh form. Guards: `adminPanelsPolish.test.tsx`, `cueDialogMount.test.ts` (baseline 8→6), `songFormRowIdentity.test.tsx`; the accent-insensitive search is in `adminPanelsPolish.test.tsx` too. |
| `ProposalsPanel` | Admin review of lead proposals (approve / request changes / reopen). Order and date window come from `proposalListView.ts`: buckets stay `pending → changes_requested → approved → draft`, `approved` reads newest-first (archive) and every other status soonest-first (queue); `approved`/`draft` older than the current month are hidden behind `Ver N meses más`, while `pending`/`changes_requested` are never windowed out. A handoff to an older proposal widens the window before the card is scrolled to, as does approving a past-dated one (the card would otherwise vanish under the admin). Widening jumps to the newest hidden row rather than a blind +3 months, so every press reveals something. Every action is a house `Button` (bloque 5): «Aprobar»/«Reabrir» primary and `busy` while the write runs, «Solicitar cambios» (the submit) `danger`, the rest secondary. **The window is client-side only:** `GET /api/admin/proposals` still returns the entire history with its full song joins, so the payload is unbounded and only the render is windowed — server-side windowing was deliberately deferred out of Release 1. Loading draws `Skeleton` (R5 Task 5). Since the Admin pass PR B (2026-10-27, ADR-0070) a proposal is a HAIRLINE ROW, not a boxed card: the day in the display face (`dayBlock`) on the left, «Domingo 1 de noviembre» at 17 px, «Propuesta de Gali · 4 canciones · Pendiente» at 14 px (`proposalSublineMiddle` + `PROPOSAL_STATUS_WORD`, `adminRowCopy.ts`; the lead's name and the status word are their own nodes) and a chevron; the header is one raw `<button>` (`aria-expanded`, counted by `houseButtonSweep.test.ts`); a handoff scrolls the row to `start` under `UNDER_NAVBAR_SCROLL_MT` (a folded row opens in the same commit, so centring would measure its header alone) and the body — the numbered setlist with the key in the display face, «Mensaje para el equipo» under a `SHEET_TITLE`, the thread, the actions — folds under it with `Collapse`: `pending` / `changes_requested` (and a handoff target) open on arrival, history stays folded. «Aprobar» is primary `lg`, «Solicitar cambios» / Cancelar / «Reabrir para ajustes» ghost; «Setlist publicado» is a green dot + words; the archive line is text + a ghost button. Shows the leads' «Mensaje del pastor» above «Mensaje para el equipo» (ADR-0087), and the approve toast names what the copy did (`copied` / `kept_existing` / `failed`). |
| `ProposalThread` | The private lead ↔ admin conversation on a proposal, shared by the lead editor and the admin card. The composer's «Enviar» is a `Button variant="primary" size="sm"` at the END of its line (bloque 5), `busy` while posting; the error reads before it. Without `onPost` it is read-only (the lead's view of messages written before the proposal existed, ADR-0065), showing `readOnlyHint` where the composer would be. `canModify` + `onEdit`/`onDelete` offer «Editar»/«Borrar» (with an inline «¿Borrar?») on the messages the viewer may change — the admin's service dialog passes its OWN service-thread messages only; an edited message shows «· editado». A legacy `pastor_note` is labelled «Mensaje del pastor · vía <admin>» (the pastor's message is no longer posted as a chat message). **Renders unconditionally** — it replaced blocks gated on `lead_notes` being present and on `changes_requested`, and inheriting either condition would hide the thread on a `pending` proposal, which is where the conversation happens. Four rules that look cosmetic and are not: the author label is keyed on `author_role`, never on a missing name (two migrated messages have no author, and falling back to "Admin" would misattribute an author-less lead note); timestamps convert the ISO datetime to a local calendar day *first* and compare day strings, never elapsed hours; the composer closes when the **service** passes, not on approval, and both routes enforce that server-side because a hidden composer is not a guard; and the composer clears **only on success**, since the channel's whole promise is that nothing written is lost. `landOnReview` (the lead's editor, opened with changes requested) scrolls to the admins' newest message on the proposal on mount, focuses it and gives it the amber edge; it never moves the page again. Posting patches one record in place — never `load()`, which unmounts every card and wipes in-progress change-request notes. |
| `AvailabilityPanel` | Team availability vs. scheduled services (admin; not the `/me` panel above). Loading draws `Skeleton`, the failure retry is a `Button`; the Conflictos / Matriz switch is a `SegmentedControl` (`tone="filled"`, bloque 5 — it was a hand-rolled pair), and a date with a note carries `NoteIcon` from `ui/icons.tsx`, not the ✎ emoji. The matrix view's sticky first column gains an edge once it DETACHES from the scroller's left edge: a 1 px `aria-hidden` sentinel at `left: 0` is observed by an `IntersectionObserver` **rooted on the scroll box**, and when it stops intersecting the box takes `data-scrolled`, which `brand.css`'s `.availability-matrix[data-scrolled] .sticky-col` turns into a box-shadow over `--motion-fast`. No scroll listener, and the observer disconnects on unmount. Guard: `adminPanelsPolish.test.tsx` (mocked observer), `availabilityPanelFailure.test.tsx`. Since the Admin pass PR B (2026-10-27, ADR-0070) the lede carries the verdict («Sin conflictos» green / «N conflictos» red, «en los próximos servicios»), a clean month says «Nadie asignado tiene marcada una fecha en la que le toca servir.» instead of a «Todo bien» box, and both lists are hairline rows: a conflict is the name at 17 px, «marcó 7 nov como no disponible» with the date in red, the note after `NoteIcon`, the service as a muted word; «No disponible en próximas fechas» (`SHEET_TITLE`) is one row per member with the dates as one Spanish run — «20, 21 y 22 de noviembre; 24 de diciembre» (`formatDateRun`, `adminRowCopy.ts`), in date order with a conflicting day red where it falls (`dateRunParts`). The matrix is untouched. **Since ADR-0079 (2026-10-30)** the Conflictos view's first list is `AvailabilityProposals`; the client-side conflict list above is now its `fallback`, shown only when the proposals' read fails or cannot judge (so a failure still never reads as «sin conflictos»); a write there refreshes this panel quietly (`fetchData({ quiet: true })`, no skeleton). |
| `AvailabilityProposals` [C] | **The availability proposals (ADR-0079)** — `GET /api/admin/availability-conflicts` (the server recomputes each proposal on that read; the card only shows): per open conflict «Persona no puede el dom 29 nov · publicado/borrador», «Propuesta: Coro → Anel» (a seat left empty reads «Bass → queda vacío» and posts `to: null`) and «Aplicar» (primary), a `Menu` «⋯» with «Elegir otro» (up to three alternatives, computed on the server: they vary the voice seats and keep the instrument/FOH pick, so the one other bassist is not dropped to «queda vacío») and «Mantener así»; a conflict with no pick says why (`NONE_COPY`: nadie pasa las reglas / dirige canciones / no se pudo revisar), except a voice seat nobody passes for which the server found options that break rules (`fallbacks`, `proposeFallbacks`): then `FALLBACK_INTRO` and a numbered list, each option its seat run, its broken rules as bullets (`v3Copy.ts`/`ruleCopy.ts` lines) and a secondary «Aplicar de todos modos» that posts the same body plus `waive` (the option's break keys; the writer applies it only if a fresh read re-derives exactly those). «Se quedan así» lists kept ones with «Deshacer»; «Aplicados en los últimos 30 días (servicios por venir)» closes it (the records read starts today, so an applied conflict on a past service leaves the list). Past a 30 s budget the server stops computing alternatives, then picks («sin revisar»). «Revisar ahora» posts the sweep (dry outside Production, and says so). Every handler is try/catch/finally, checks `res.ok`, resets `busy`, and reloads; a 409 reads «El servicio cambió; vuelve a revisar.» and never retries the stale option. A failed or blocked read renders `role="alert"` plus the parent's `fallback`. Tests: `availabilityProposals.test.tsx`. |
| `ActivityPanel` | **The «Actividad» tab (the Admin pass, phase 6, 2026-10-29).** Member activity / last-login: the three counts ARE the lede («21 activos esta semana · 28 este mes · 4 sin entrar», each a `NumberRoll` so a reload moves it in place; the stat tiles are gone), a 14 px line says what counts as active, and a `SegmentedControl` Todos / Activos (≤ 7 days) / Inactivos (> 30 days, the never-seen included) filters the list — it exists to find who has not come in. Each person with access (the route drops `disabled == true`: «De N personas con acceso») is a hairline row — a button only when it has detail — with the member's photo (`photoUrl` from `/api/admin/login-events`, initials when none), alias at 17 px with the full name from `sm`, «Hoy 9:14 · 42 accesos» («Ayer», «Hace N días», then the date — calendar-day labels), the state as dot + WORD at every width (Activo / Reciente / Inactivo / Sin actividad, so no `sr-only` stand-in), and a chevron when there is detail. The open row (`Collapse`) shows Última visita en la web / Último inicio de sesión / Último uso de la app (N-A1: the native app's use, from its grants; a row with only app use still opens; the status and counts are by calendar day, as the iPhone's) and the history as hairline rows with the provider as a quiet word (Google, Email, «Google (app anterior)» for the retired wrap), the first `HISTORY_PREVIEW` (4) then «Ver los N» («Ver los últimos 20» when the route's cap is under `loginCount`); one `LOCALE` for every clock. Loading draws `Skeleton`; the failure state carries a `Button variant="ghost" size="sm"` «Reintentar» wired to the same loader the mount effect calls. Guards: `adminPanelsPolish.test.tsx`, `activityPanelFailure.test.tsx`. |
| `useServiceViews` | **«Visto por servicio» on the Servicios board (MA1 D7):** `useServiceViews(roleIds)` → `roleId → memberId → lastAt`, or `null`. `ServicesPanel` passes only the published cards shown; one read per id set, chunked at 40, ids filtered by the route's id rule first. Any failure (a content-editor's 403, a 500, the network) is `null`, so the cards show no mark at all, never «nobody has seen it»; an answer is kept with its ids, so a changed set reads `null` until its own answer arrives. It feeds `ServiceReadinessCard`'s `views`: an eye (`SeenMark`) after each seat holder who opened it, and «Lo vieron N de M» (`SeenLine`) that lists «Lo abrió el …» / «Aún no lo abre». |
| `ParticipationSidebar` | Participation bar chart (`computeParticipation`); Voces/Instrumentos toggle — a `SegmentedControl size="sm" tone="filled"` since M0b-2, never a `<select>`, and the counts are `NumberRoll`s. The header is a STACKED block, and that is load-bearing rather than styling: side by side it demanded the title's ~131 px PLUS the control's intrinsic width, which printed the control 47 px past the (then 216 px) chart column and over the planner grid. Stacked, each row asks for the wider of the two, and the control's own `max-w-full` caps it at the header's content box so a longer future option cannot reopen the same overflow. `size="sm"` is deliberately under the 44 px target — this rail is narrow. `participationAlongside.test.tsx` pins the structure, because `CHART_COLUMN_WIDTH` in `PlannerGrid.tsx` derives its floor from this file's rows and no arithmetic can see the header half. On the Servicios board only (an opt-in from `ServicesPanel`, ADR-0044) it is sticky at `lg+` at the admin rail's own offset (`BOARD_STICKY`: navbar height + safe-area inset + `--impersonation-offset`), and capped to the viewport by the same offset with the rows list as its one scroller. The planner's copy (default placement) is capped the same way from `xl` (its COLUMN in `PlannerGrid` is what sticks) and has no inner scroller below `xl`. Since 2026-10-21 each row's caption omits zeros («2 Líder · 2 BGV · 1 en sábado» — Saturday services counted locally, not in `computeParticipation`, whose shape is also the MCP's), an average marker shows with two rows or more, and the planner passes `selectedId`/`onSelect` (a name toggles the grid highlight) and `pool` («Sin participar este mes», judged on every service including specials). A `Switch` «Incluir especiales» sits in the header under the Voces/Instrumentos control, in every placement (one component, so the board and both planner copies share it), **OFF by default**: the panel filters the `special_role` roles out BEFORE `computeParticipation`, so a special's seats, its «Especial» segment, legend entry and row caption, and its instrument/FOH week counts all leave together — the solver balances weekend services only, and a camp set would skew who looks like they served. ON is the unfiltered count. The choice is remembered per browser in `localStorage` `owt_participation_include_specials` (`"true"`/`"false"`), read after mount through `useSyncExternalStore` (an «off» server snapshot, like `AdminRail`'s flag), every access in `try/catch`. It is a per-panel store with one rule — the value moves only on the user's flip here and on a `storage` event for that key (or a `clear()`) from another tab, last write wins; a render never re-reads storage, so another tab's change shows up at once or not at all, never on the next unrelated re-render — and a flip whose write fails (quota) still holds for the visit. The MCP `get_participation` tool is unaffected and always counts specials. `ParticipationSidebar.test.tsx` is the guard. On the Servicios board (`placement="board"`) it is UNBOXED since 2026-10-27 (ADR-0070): `BOARD_BASE` (`self-start`) replaces the planner's `ASIDE_BASE` box, the title is `SHEET_TITLE` over the month in small body text, and the rows are hairlines with the name at 15 px and the count in the display face — the planner keeps the boxed aside and its width floor. |

- **`V3RunPanel`** (solver v3 C6) — a v3 run's line, stage summary and «Ver etapas», with the run's name-free rule reference table (wire id · kind · config ordinal) headed by its `request_id`.
- **`V3IncompleteDialog`** (solver v3 C6) — CF-10's «El plan quedó incompleto» `CueDialog`, opened when leaving after a partial v3 confirm.
- **`v3*.ts` (solver v3 C6, neutral)** — `v3Wire` (the `contract: 3` types), `v3Horizon`, `v3Copy`, `v3RuleIds`, `v3MonthSources`, `v3Services`, `v3People`, `v3Rules`, `v3Prefill`, `v3SolveRequest`, `v3SolveResponse`, `v3RunReport`, `v3AutoRun`, `v3Equidad`, `v3Confirm`, `v3ConfirmRun`; and `app/utils/solverV3Upstream.ts` (`server-only`, the solve route's v3 transport).

### Admin assistant (`app/components/assistant/`, all [C]; ADR-0060)
| Component / module | Purpose |
|-----------|---------|
| `AssistantBubble` | The floating assistant, mounted ONCE by the client layout (inside `Provider`, after `BottomNav`) so the conversation survives navigation; held only in state, a reload starts fresh. Shown to `super-admin` and worship `admin` (`canUseAdminChat` on the session — cosmetic; the route re-checks the live record), never while impersonating, never on `/auth`, `/studio`, `/oauth`. A 56 px `Button variant="primary"` inside a FIXED wrapper (the primary sheen's `position: relative` beats a `fixed` utility on the button itself) at `z-40`, `bottom: calc(1.5rem + var(--bottom-nav-h, 0px) + var(--audio-player-h, 0px))`; it publishes `--assistant-fab-w` while mounted so the song page's «Editar» FAB steps left. Opens a `Presence as="aside"` card above it at `sm+` (the page stays usable beside it) and the whole screen on a phone. Header «Asistente» + «Viendo: {page}», «Nueva conversación», close; starter questions fitted to the page (`suggestionsFor`); «Cupo del mes: X de 15 USD»; the input is blocked when not configured or the cap is spent. Escape closes and refocuses the bubble; entry focus moves on the `[open]` edge only (ADR-0034). Textarea 16 px on a phone, border `edge-control`; Enter sends, Shift+Enter breaks the line. Guard: `AssistantBubble.test.tsx`, `bottomNavOffsetSync.test.ts`. |
| `AssistantTopButton` | The assistant's button below `lg`: in the top bar, beside the avatar (`Navbar`), because floating it sat on the setlist's keys. While one is mounted `AssistantBubble` does not float below `lg`; a page without a top bar keeps the bubble. |
| `assistantDock.ts` | What the two buttons share: `open`, how many top bars hold the button (`holdTopBar`), who opened the panel (the focus goes back there), and `useAssistantEligible`. |
| `useAssistantChat` | The bubble's conversation: the status GET waits for the FIRST open (an admin who never opens it costs no Sanity read); each question is POSTed with the whole conversation, every user turn carrying the page it was asked from; streams `text`/`status`/`error`/`done`; a failed question is greyed, left out of the next request, and `send` resolves `false` so the bubble restores it to the input (client-mutation rule). |
| `assistantPage.ts` | Neutral: `describePath` (a page's label from its path), `currentPage` (a page's own description wins only on its own path), `suggestionsFor`, and the one-slot store `setPageOverride`/`usePageOverride`. |
| `AssistantPageContext` | Renders nothing; a page that knows more than its path registers `{path, label, refs}` while mounted. Used by the song page (`Canción: {title}` + the song ref) and `AdminPanel` (the tab's name). A Server Component renders it as JSX with plain props, never calls into it (ADR-0028). |

#### Service-readiness card layer

Rendered inside `ServicesPanel`. These decide **nothing** — every decision is made by the pure
modules beside them. See [`SERVICE_READINESS_UI.md`](SERVICE_READINESS_UI.md).

| Component | Purpose |
|-----------|---------|
| `ServiceMessagesDialog` | «Mensajes» of one service (ADR-0065), opened from a Servicios card's menu or a DayCard (worship admin, upcoming service). Reads `GET /api/admin/service-threads/[roleId]/messages` when it OPENS, never before; shows the leads, then three parts (amended 2026-10-24): **Mensaje del pastor** (add/edit/«Quitar», `PUT …/pastor-message` with the observed stamp; a 409 offers «Recargar»), **Mensaje para el equipo** (edit after publishing, `PUT …/team-notes` against the loaded target, adopting the returned revision; «Mover a mensaje del pastor» writes the pastor's message FIRST, then clears the note, and only while no pastor's message exists; «no setlist» when there is none, the Studio-duplicate reason when the setlist is ambiguous), and the conversation — the service thread plus the proposal's own in one `ProposalThread`, where the admin edits or deletes only their own service-thread messages. Reads afresh on EVERY opening; each draft carries the stamp/target it was started on. `onChanged` (the DayCard's `router.refresh()`) runs on close after a save. Always posts to the service thread, and replaces only that half from the response. Since ADR-0087 the «Mensaje del pastor» section also offers a submitted proposal's differing `pastor_message` («Los líderes mandaron este mensaje del pastor con su propuesta» → «Usar como mensaje del pastor», through the same PUT; replacing asks first; `offeredProposalPastorMessage`). |
| `ServiceReadinessCard` | One service card — the compact card since 2026-10-22: one header row (`cardIdentity().headline` «Dom 25 oct», the countdown, the state as a dot + word — «Borrador» (amber ring) / «Publicado» (green dot), never a chip since 2026-10-27 —, the ONE primary action as a normal-width button (or, for a review kind, `ServiceReviewFlag` in the icon cluster), the «Editar equipo»/«Editar setlist» icons minus the one the primary action duplicates, the kebab), then «Equipo» (Lead/BGVs/Coro always three columns, «—» when empty; the instrument + FOH band as running text, «Batería **Juan** · Bajo **Anel**», since 2026-10-27) beside «Setlist» (one row per song, key at the end, «orig.» badge when transposed, neutral medley spine) when the card is ≥36 rem wide (`.brand-service-card` / `.brand-service-card-body`, a container query in `brand.css`). Its day colour is the solid block behind the date and its light in the corner (`CARD_DAY`, ADR-0111); the ground is `bg-surface-card`. Maps over `CARD_SECTIONS` (the constant *is* the render order). «Más acciones» offers «Mensajes a los líderes» (`onMessages`, upcoming services) → `ServiceMessagesDialog`. Takes `className` (additive LAYOUT utilities only — the board sizes and snaps the root; colour stays here) and `revealAttrs` (`{...revealProps(i)}`). |
| `ServiceIssueList` | Blocking-issue lines, truncated to 4 + "y N problema(s) más". |
| `ServicePrimaryAction` | The single primary-action button — a house `Button` that still emits `data-action-kind`/`-rule`/`-route` and keeps `CARD_STYLE.primaryAction`'s 44 px target (full-width below `sm`, its own width from `sm`, inside the card's header row — wrapper `data-card-primary-action`, `basis-full order-last sm:basis-auto sm:order-none sm:ml-auto`). The tone is the VARIANT (danger for an integrity/conflict blocker, secondary for a retry, primary otherwise), never a colour override on `className`. Since 2026-10-27 the four REVIEW kinds (`isReviewKind`: `review_data`, `review_duplicate_roles`, `review_setlist_data`, `resolve_conflict`) are not a button at all but `ServiceReviewFlag` from the same module — a 44 px amber icon in the icon cluster with the action's label as `aria-label`, its reason as `title`, the same `data-*` attributes and `data-tone="danger"`; the card renders one or the other, never both. A raw `<button>` on purpose (counted by `houseButtonSweep.test.ts`): the house icon variant hovers to the accent and a blocker must never read as the cyan «go». Its reason lives on `title` only — the card's issue lines still print what is wrong in words. |
| `IntegrityQueuePanel` | The "Integridad de datos" panel. Fetches NOTHING since R5: props in (`queue`, `tone`, `loading`, `firstLoad`, `sources`, `reload`, `target`, `onResolved`) from `useIntegrityQueue`, which `AdminPanel` owns. Two shapes since 2026-10-22 (bloque 4): when the inventory is proven clean it is ONE status line (since 2026-10-27 a green dot + «Sin problemas de integridad» + «Recargar», with «Integridad de datos» as `sr-only` text; «Comprobando los datos» behind a hollow dot while the FIRST load is in flight (`firstLoad`), so a page never opens on a full panel that folds away; a reload keeps the held reading — the ✓ line with «Recargar» busy, or the full section — because `tone` is the hook's held one and the live queue would say «incompleto» for the length of three requests on every visit), and the full section — `Collapse` open, badge, per-domain retry — renders only when there are issues or the inventory could not be proven clean. `AdminPanel` passes it to `ServicesPanel` as `integritySlot`, rendered under the board's heading and on the board ONLY: not over «Editar mes»/«Editar servicio» (which read the same inventory for their edit admission and refuse in their own words) nor «Generar mes»; the queue itself keeps running and the rail's dot still shows it. Entries render through `AnimatedList` (R5 Task 5) so a RESOLVED entry fades out and the survivors slide up instead of the row blinking away; `AnimatedList` owns the `<li>`, so each entry is the `tabIndex={-1}` div inside it that the explicit-id reveal still scrolls to and focuses. Each entry keeps its own `Collapse`, and the queue derivation is untouched — it lives in `useIntegrityQueue`. Guards: `useIntegrityQueue.test.tsx`, `adminPanelsPolish.test.tsx`. |

Their pure counterparts, also in `app/components/admin/`: `serviceReadiness.ts` (the dimensions,
the 15-rule ladder, per-control gating), `serviceCardModel.ts` (card assembly + Spanish copy),
`serviceIntegrityQueue.ts`, `serviceSourceState.ts`, `publishSelection.ts`, `proposalHandoff.ts`,
`applyRefreshedRole.ts`, and the `serviceHandoffContext.tsx` context.

`EditSongButton` [C] (top-level) — inline "edit song" affordance on song pages; role-gated.
Shares `songToForm` / chart helpers with `SongFormModal`. Lyrics and charts are independent
([ADR-0018](adr/0018-lyrics-and-charts-are-independent.md)). Its artist and tag filters fold
accents through `normalizeText`, like `SongForm`'s (guard: `editSongButtonTyping.test.tsx`).

---

## Tests

**320 test files / 5,526 tests** (284 under `app/` + 27 under `scripts/` + 9 harness unit
tests under `e2e/service-readiness/__tests__/`), counted 2026-09-18 (R6 tip `66cb7192`).
Separately, **13 Playwright specs** are **not** part of `npm test`: 11 under
`e2e/service-readiness/`, which run only against the isolated verification deployment (see
[`VERIFICATION_HARNESS.md`](VERIFICATION_HARNESS.md)), and 2 under `e2e/theme-gallery/`
(R6) — the visual-regression baseline, `npm run test:vr`, opt-in through
`THEME_GALLERY_VR_ENABLED`/`THEME_GALLERY_VR_BASE_URL`, darwin-only and never in CI
(ADR-0014). Its 28 committed PNGs (8.5 MB) live under
`e2e/theme-gallery/__screenshots__/{desktop,phone}/darwin/`; see [`MOTION.md`](MOTION.md). Vitest (`environment: "node"`) covers
`app/**/*.test.{ts,tsx,mjs}`, `scripts/**` and those `e2e/**/*.test.ts` harness units. Highlights: `notifyTargets` (all five seats), `medley`, `computeParticipation`,
`unfilledSeats`, `assignmentEmail`, `push`, `memberAccess` (TTL), `draftGating`,
`publishTransitions`, `lyrics` round-trip, `ics`, `scheduleMonths`, `routeMatcher` (login-gate
bypass), `focusTrap`/`useFocusTrap` (jsdom), plus `daysUntil` in `app/components/__tests__/` and
`transpose`/`practice` in `app/utils/__tests__/`. A `.test.tsx` needing a DOM sets up jsdom itself
(the default env is `node`). Run with `npm test`.
