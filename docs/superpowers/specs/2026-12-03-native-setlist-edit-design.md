# Native «Editar setlist» for admins (A-W5)

Status: APPROVED (critical tier: rounds 3 and 4 on digest `a6b43b77…0e23`, review log beside this file). The amendments A1–A5 at the end came after that approval and were not reviewed.
Branch: `claude/project-thread-714bbm`. Base: `main` 685c003b (A-W4 «Editar equipo» and its A7 preview in production).

## Requirement

Frank set the weekly admin order for the native iPhone app on 2026-11-27 («Dale, no te detengas»):

1. Revisar propuestas (A-W1, in production)
2. Mensajes del servicio (A-W2, in production)
3. Publicar/despublicar (A-W3, in production)
4. Editar equipo (A-W4, in production)
5. **Editar setlist**

On 2026-12-03 he wrote «Vamos con lo que sigue» after the A-W4 build. His standing goal is «como mínimo igual que la web app, pero apunta a ser mejor».

So: an admin changes ONE service's live setlist from the iPhone. They can add a song from the catalog, remove one, reorder, set the key it is played in, link songs into a medley and, on a «Noche de alabanza», name each song's leaders. This is what `/admin`'s setlist editor does today (`PUT /api/admin/setlists`), through the same writer and with the same notices.

## Risk tier

**Critical.** The new save door is another mutation door onto a production writer:

- `saveSetlist` (`app/utils/setlistSaveCommit.ts`) is a full-array serializer. Every save replaces `songs` wholesale, under the target's `_rev` (`ifRevisionId`), and heartbeats the weekend lock in the same transaction.
- On a published service it pushes (`notifySetlistSaved`) and queues the «El setlist cambió» outbox notice (`queueSetlistNotice`, ADR-0054).
- The phone adds a lost-answer protocol.

Two fresh approvals on identical bytes are required (`.agents/skills/adversarial-plan-review/`).

## Non-scope

- **No team notes and no pastor's message.** Those belong to proposals (A-W1) and the service conversation (A-W2). The web's live setlist editor does not write them either.
- **No past services.** The phone offers «Editar setlist» only for a service dated today or later in Mexico City. This is a UI narrowing, as in A-W4. The doors keep the web's reach, because the web route has no date floor.
- **No repair of a broken target.** A Studio draft overlay, a duplicate weekend setlist, a malformed record or INVALID stored content is shown read-only with a line sending the admin to the web (Studio), exactly where the web's editor refuses (`canEditSetlistResponse`).
- **No interplay with proposals.** A direct edit does not touch the service's shared proposal, exactly as on the web. An approval later replaces the live setlist through its own writer under its own observation (ADR-0076).
- **No new song.** Only catalog songs (published `post`s). Creating a song stays on the web and in the chat.
- No iPad- or Mac-specific layout.

## Evidence (repository premises)

1. **The web save.** `PUT /api/admin/setlists` is `withVerificationRunContext(putHandler)`. The handler authorizes with `requireActiveManager`, refuses a content-editor with 403, parses JSON and passes the raw body to `saveSetlist(raw)`. It sends `outcome.body` with `outcome.status` (`app/api/admin/setlists/route.ts`).
2. **The writer.** `saveSetlist` (`app/utils/setlistSaveCommit.ts`):
   - parses `{ week, type, roleId?, observed, songs }` with `parseSetlistWriteRequest` (`app/utils/setlistWriteRequest.ts`);
   - loads the target with `loadWeekendSetlistTarget` / `loadSpecialSetlistTarget`, and for a weekend `loadWeekendCoordination` (the lock and the owning role);
   - compares `observed` to the server with `compareObservedTarget`; a mismatch is `stale_revision` (409);
   - validates per-song leaders with `validateSongLeads` (only a special that is a worship night may carry any, and only ids in its `Lead`);
   - builds every row anew with fresh `_key`s (`buildSetlistSongDocs`). A `none` weekend target is a deterministic create at `featuredSongs.<week>` / `saturdarSongs.<week>`; otherwise it is a patch under `ifRevisionId`, plus the lock heartbeat under the lock's own `ifRevisionId`;
   - after the commit it revalidates, pushes when `published !== false`, and calls `queueSetlistNotice`, whose outbox upsert runs in `after()`;
   - a commit conflict is returned as `stale_revision` or `bootstrap_completed_reload` (409). Any other commit failure THROWS.
3. **Row rules.** `parseSongRows`:
   - at most `SETLIST_SONGS_MAX` = 60 rows;
   - `songId` must be canonical;
   - `play_key` is a string normalized to ≤24 characters, and a LONGER one is stored blank (no refusal);
   - `medley_tag` is null or 1–64 characters;
   - `leadIds` is 0–`SONG_LEADS_MAX` distinct canonical ids.

   Nothing in the writer checks that a `songId` names an existing song.
4. **The web read.** `GET /api/admin/setlists?week&type&roleId` validates identity before any target read. It reads the recent setlists (8 weeks), the canonical target(s) and the raw drafts, and answers `buildSetlistRead(records, draftIds, recentSongs)` (`app/utils/setlistReadContract.ts`). A special also gets `format` and `leadRoster` (`leadRosterOf`). `targetState` is one of `none | single | draft_conflict | duplicate | invalid`, and a `single` also carries `contentState` (`contentStateFromProjectedSongs`).

   The web editor opens editable ONLY through `canEditSetlistResponse` (`setlistReadContract.ts`): a `none` target, or a `single` whose `contentState` is `empty | incomplete | ready`. A `single` with `invalid` content (a missing or duplicate `_key`, a row with no song reference, a dangling reference) is refused with «El setlist guardado tiene canciones inválidas. Revísalo en Studio antes de editar.» (`SETLIST_READ_ISSUE_COPY.invalid_content`). `saveSetlist` itself has NO such gate: it lives in its clients (the web editor, and the MCP tool's E1).

   Each stored row comes through `EDITOR_SETLIST_SONGS_PROJECTION` (`serviceReadQueries.ts`): `_key`, `play_key`, `medley_tag`, `leadIds`, `songRef`, and `song->{ _id, title, author, key, slug }`.
5. **Notices.** `setlistNoticeEligible` (`app/utils/setlistNoticeEligibility.ts`) mints the setlist notice only for a role that is not a draft (`published !== false`), has a date, and has songs after the save. The audience and the subject («Setlist listo» / «El setlist cambió») are decided at flush time from `before.beforeSongs` (ADR-0054, `docs/NOTIFICATIONS.md`). Repeated saves within the debounce window coalesce into one notice.
6. **Leaders who left Lead.** The role writer does not prune `songs[].leads` when someone leaves a worship night's Lead (A-W4 spec, D7 note), so a stored leader can stop being in Lead. The web editor marks such a row «Ya no está en Lead», keeps an option for that leader so it can be cleared, disables «Guardar» until every row is clean, and words the writer's 400 (`issues: ["songs[i].leadIds"]`) as «Cambió quién está en Lead mientras editabas. Recarga el setlist.» (`SetlistEditor.tsx`, `refusesLeaders`, `staleRows`). On a worship night with no saved songs a Lead change has no revision to go stale, so it arrives as that 400, not as a 409.
7. **The model's client.** The MCP `edit_setlist` tool (`app/mcp/tools/editSetlist.ts`) calls the same `saveSetlist`. It adds model-oriented gates: rows named by `rowKey`, the role `_rev` (because it derives the week from the role), E4 «every new songId is a published `post`» through `loadSongTitles`, and lead membership.
8. **The phone's existing pieces.**
   - W1's proposal editor already edits a song list with keys, medleys and drag-to-reorder: `ProposalDraftState`, `DraftSong`, `MedleyTags` (`native/ios/Backstage/API/Proposals.swift`), and `ProposalSongRow`, `MedleyLink`, `SongReorder`, `SongPicker` (`native/ios/Backstage/Views/ProposalViews.swift`).
   - It reads the catalog through `GET /api/app/v1/songs` and key history through `previousKeysFor` (`app/utils/songPreviousKeys.ts`).
   - A-W4's doors use `freshAdminAccess` (`app/appAuth/freshAdmin.ts`) for the live admin re-read.
9. **Guards that will see the new code:**
   - `serviceCommitCallers.test.ts` pins `saveSetlist`'s importers;
   - the protected-read audit (`app/utils/protectedReadAudit.ts`) flags any protected-type read that does NOT go through the canonical operational clients;
   - `appAuthStatic.test.ts` requires the guard as the first statement, or the `withVerificationRunContext(<local function>)` form;
   - `routeMatcher.test.ts` lists the public route set;
   - the SR verification scan (`srVerificationRunContext.test.ts`) requires every handler of a route file that names a delivery-capable module to be wrapped, and follows no import: a module in `app/utils` that imports `saveSetlist` must join `DELIVERY_CAPABLE_IMPORTS` (`app/utils/__tests__/__fixtures__/deliveryCapableImports.ts`).
10. **No delete of a referenced song.** `setlist_song.song` is a strong reference (`sanity/schemas/setList.ts`, `satSongs.ts`, `specialRole.ts`), so a song a stored row names cannot be deleted while it is named; only a NEW row's song can vanish before the save.

## Decisions

### D1. The web's writer, with the door building the body; not the model's tool

The phone is a deterministic editor that holds the whole list, exactly like `/admin`'s editor. So the save door builds the web's body and calls `saveSetlist`, as A-W1 and A-W3 did for their writers.

**Rejected: `editSetlistResult`.**
- Its input names stored rows by `rowKey` so that a model cannot rewrite a row it did not mean to touch. Its refusals are worded for a model («usa get_service…»).
- It needs the role `_rev`, so any team edit between the read and the save would refuse a setlist save. The web does not refuse in that case, and the phone should not.

**Adopted from it:** E4 (D6). The phone is a third client. A song deleted between the read and the save would otherwise be stored as a dangling reference, and no other gate catches it.

### D2. Two doors

- `GET /api/app/v1/admin/setlists/[roleId]`: the editor's read.
- `PUT /api/app/v1/admin/setlists/[roleId]`: the save. The save can send mail and the outbox upsert runs in `after()`.

Both live in one `route.ts`, and BOTH are exported as `withVerificationRunContext(<local async function>)` whose first statement is the guard, as the web route wraps its GET too (premise 9). `maxDuration` is 60, as on the web route. The door logic lives in `app/utils/appSetlistEditDoor.ts`, which imports `saveSetlist` and so joins `DELIVERY_CAPABLE_IMPORTS` and `serviceCommitCallers.test.ts`'s pin.

Both answer with `jsonNoStore`. Neither takes a `week` or `type` from the client.

### D3. Who may call

**Order of checks:**
1. `requireAppSession(request, { needs: "manager" })`, as the first statement of each handler.
2. A content-editor gets 403, matching the web.
3. A malformed `roleId` (not `isCanonicalDocumentId`) gets 404 before any read.
4. `freshAdminAccess` re-reads the live role. Someone no longer an admin or super-admin gets 403; a disabled account gets its 401 `account_disabled`; a failed read 503. Its answers pass through as they are.

**Ministry.** A worship admin and a super-admin may edit, as on the web: `requireActiveManager` has no ministry axis. The door is under `/admin/` like A-W1..A-W4.

### D4. The service names the target; the phone's `date` must still be the service's date

The door resolves `roleId` with `loadCanonicalRole`. It must be exactly one canonical `sunday_role`, `saturday_role` or `special_role`; otherwise 404.

From the role it derives:
- `type`: sunday, saturday or special;
- `week`: `storedRoleDate(role)`. A role with no valid date is 409 `integrity_conflict`, detail `date`;
- `roleId`, for a special only.

**Why the date check.** A weekend's target is per week. If the role's date moved after the phone read it, an `observed: none` save would CREATE a setlist at the new week that the admin never saw.

So the PUT body carries the `date` the phone read. If it differs from `storedRoleDate(role)`, the door answers 409 `date_changed` before any write.

A `single` observation would be caught anyway by `compareObservedTarget`, because the deterministic id differs. The check covers `none`, and gives one clear answer for both.

### D5. The read: the web GET's body, moved, plus what a phone needs to draw it

**The move.** The body of `getHandler` after identity validation moves verbatim into `app/utils/setlistEditorRead.ts`, as `readSetlistEditor({ type, week, specialRole })`. The web route keeps identity validation and calls it.

- This follows ADR-0043: a route cannot export helpers.
- The module imports `operationalClient`/`rawIntegrityClient` itself, the canonical clients, so the protected-read audit has nothing to list and its test must keep passing.
- The web route's existing tests must pass unchanged.

**The door.** After D3 and D4, the door:
- reads the special role the way the web route does (`editorSpecialRoleQuery`, `pickUnique`, same date check);
- calls `readSetlistEditor`;
- answers:

```
{
  role: { id, kind: "sunday"|"saturday"|"special", date, title, published: boolean, worshipNight: boolean },
  editable: boolean,                    // canEditSetlistResponse(read).editable, the web's own gate
  issue: "duplicate"|"draft_conflict"|"invalid_target"|"invalid_content"|"malformed"|null,
  observed: { state: "none" } | { state: "single", id, rev },   // only when editable
  songs: [{ songId, title, author, originalKey, playKey, medleyTag,
            leads: [{ id, name, inLead: boolean }] }],          // [] when not editable
  leadRoster: [{ id, name }],          // a worship night only; [] otherwise
  recentSongs: { [songId]: "YYYY-MM-DD" },
  previousKeys: { [songId]: [string] } // previousKeysFor over the listed songs, as W1
}
```

**Field sources:**
- **Editability is the web's.** The door runs `canEditSetlistResponse` over exactly what `readSetlistEditor` built (the web's body). Not editable: `editable: false`, its `issue`, no `observed`, no songs; the phone draws the read-only state with `SETLIST_READ_ISSUE_COPY`'s meaning in its own words (D10). Editable: every row resolved, by the gate's own definition.
- `title`, `author` and `originalKey` come from each row's projected `song->{ title, author, key }` (premise 4), so no second read can disagree with the rows.
- **Leaders.** On a worship night each row's `leads` names every stored leader id. `name` comes from `leadRoster` when the id is in Lead; otherwise from `loadMemberNamesByIds` (`app/utils/roleWriteOps.ts`, alias first, over `fairnessMembersByIdsQuery`: `_type == "teamMembers"`, canonical, no ministry filter) over the ids outside the roster, and `inLead: false`. No query is hand-written for it. A member who left Lead still exists (`leads[]` are strong references to `teamMembers`), so a name is expected; an id no read names gets `name: null` (the phone shows «Alguien que ya no está en Lead»).
- `published` is `derivePublishState(role.published) === "published"`.
- `worshipNight` is `isWorshipNight(role)` for a special, and false otherwise.

**Member ids.** Members are ids here, as in the web admin editor's `leadRoster`. This is an admin-only door, and the MCP «tokens» rule governs the chat's editors, not `/admin`'s.

**Failures.** A read throw is 503 (`appUnavailableResponse`).

**One special-role read.** The web route's special-role read (`editorSpecialRoleQuery`, `pickUnique`, the `special_role` type check and the date check) moves into `setlistEditorRead.ts` too, as `readSpecialRoleForEditor(roleId, date)`, called by the web route and the door, so the two cannot drift. The web route's answers stay byte-identical.

**Audit.** `setlistEditorRead.ts` reads only through the canonical clients, so the protected-read audit needs no entry (its test passes unchanged); `loadMemberNamesByIds` is an existing site in `roleWriteOps.ts`.

### D6. The save body and the door's gates

**Body**, parsed with a strict zod schema:

```
{ date: "YYYY-MM-DD",
  observed: { state: "none" } | { state: "single", id, rev },
  songs: [{ songId, play_key: string, medley_tag?: string, leadIds?: [id] }] }
```

**Row limits:**
- at most 60 rows;
- `play_key` at most 24 characters counted RAW. The door refuses a longer one with 400 `key_too_long` and its row, rather than letting the writer store it blank. The phone's key field caps at 24 anyway, and the phone sends the key already NORMALIZED as the writer normalizes it (NFC, trimmed, inner whitespace collapsed to one space), so what is stored is byte for byte what was sent (D8 compares on it). A LANDED key is normalized when the read lands, and the working list's «changed» test compares against that normalized landed list, so normalization alone never marks the list changed. A landed key over 24 characters (entered in Studio) is shown on its row as «Tono demasiado largo (máximo 24)» and blocks «Guardar» until the admin shortens it, so the phone never resends it into `key_too_long`;
- `medley_tag` 1–64 characters;
- `leadIds` at most 2, distinct and canonical.

**Gates, in order:**
1. D3.
2. The strict zod parse of the body, before any read (as `openTeamEditDoor` orders it): a failure is 400 `invalid_request`.
3. D4, including `date_changed`.
4. **The stored content, through the writer's own loader** (`loadWeekendSetlistTarget` / `loadSpecialSetlistTarget`, as the MCP tool's step 3). Its failure is the writer's own refusal code. Then, as the MCP tool orders it, the observation first: `compareObservedTarget(observed, server)`, a mismatch being the writer's own `stale_revision` (409), so a stale phone is told «stale» before anything else. Then E1: `setlistContentState(record?.songs ?? [], resolver)`, with the resolver answered by the same `loadSongTitles` read as step 5. `invalid` is 409 `invalid_content`, nothing written: the writer has no such gate (premise 4), so without it a phone holding an old editable read could overwrite content that went invalid since (an invalidating write moves the `_rev`, so the observation check above usually answers first; E1 covers the rest).
5. **E4.** Every `songId` the body sends must be a published `post`, through that ONE `loadSongTitles` read over the stored and the sent ids. A miss is 409 `unknown_song` with its position. A failed lookup is 503 with nothing written.
6. **Leaders.** Off a worship night, any row with leaders is 400 `leads_not_allowed` (the writer would refuse it too; the door words it; the phone never sends leaders there). On a worship night, every sent leader id must be in `leadSeatIds(role.Lead)` of the role the door loaded in D4: otherwise 409 `lead_changed` with its position. A Lead change between this check and the writer's own load reaches the writer's 400 with `issues: ["songs[i].leadIds"]`, which the door also answers as 409 `lead_changed` (premise 6).
7. `saveSetlist({ week, type, ...(special ? { roleId } : {}), observed, songs })`.

### D7. Answers

| Writer outcome | Door answer |
|---|---|
| `ok` | 200 `{ ok: true, created }` |
| refusal | the writer's status, with `{ refused: true, code, detail }`. `code` is the `serviceError` code. `detail` is `details.detail` when it is a string, so a weekend's `revision_moved` / `concurrent_creation` can be told apart. A 400 naming `songs[i].leadIds` is 409 `lead_changed` instead (D6 step 6). `bootstrap_outcome_unknown` is passed as it is and the phone treats it as unknown. |
| throw | 503 `{ refused: true, code: "outcome_unknown" }` |

**The wire shape** is A-W4's `{ refused, code, detail }`, not A-W1's `appRefusal` (`{ error, conflict, details.issues }`): the phone words every screen from the code (D10), and a code is a closed list the tests can pin, where `issues` are writer paths. The ADR addendum says so.

**Why a throw is «unknown».** A throw from the commit may have landed.

**No echo.** The door never forwards the writer's `error` text, `issues` or `details` beyond `detail`.

**Read-back.** After 200, the phone re-reads with the GET (D8). The door does not read back itself, because the GET is the one source of «what is stored» for the phone.

### D8. The phone's protocol

**State.** `SetlistEditState` (its own type; W1's `DraftSong`, `MedleyTags`, `ProposalSongRow`, `MedleyLink` reused, and `SongReorder`/`SongPicker` widened from `private`) holds:
- the landed read;
- the admin's working list, as `DraftSong` rows reused from W1, plus leads;
- whether the list differs from the landed rows;
- the save in flight;
- the last save's result.

**Editing is local.** Add, remove, reorder, key, medley link and leaders are all local, like W1's editor. «Guardar» is enabled only when:
- the list differs from the landed rows;
- there is at least one row OR the landed list had rows (an empty save clears the setlist; the confirmation says so);
- nothing is in flight;
- the read was `editable`;
- no row names a leader with `inLead: false` (the web's rule, premise 6). Such a row says «Ya no está en Lead» and its leader picker keeps that leader as a choice to clear;
- no row has a key over 24 characters (D6).

The song picker disables a song already in the list, as the web editor does.

**Confirmation.** «¿Guardar el setlist?», listing what changes in plain words (added, removed, moved, key changes) and one notice line:
- published: «Se avisará al equipo.» (a push on every save, and the debounced email when the list has songs; the line names neither audience nor channel);
- draft: «Es un borrador: no se avisa a nadie todavía.»
- clearing: «El setlist quedará vacío.» in addition.

**Save table:**

| Answer | Screen | Next |
|---|---|---|
| 200 | re-read; toast «Setlist guardado»; the sheet closes; the service page re-reads | none |
| 409 `stale_revision`, `bootstrap_completed_reload` | «Alguien cambió este servicio o su setlist mientras editabas. Tus cambios no se guardaron.» (a special's observation is the role `_rev`, so a team edit also lands here) | «Volver a cargar» drops the list and re-reads |
| 409 `date_changed` | «La fecha del servicio cambió. Tus cambios no se guardaron.» | «Volver a cargar» |
| 409 `unknown_song` | «Una de las canciones ya no está en el catálogo.» The row is marked | the admin removes it and saves again |
| 409 `lead_changed` | «Cambió quién está en Lead mientras editabas. Tus cambios no se guardaron.» | «Volver a cargar» drops the list and re-reads; the re-read marks the stale leader (gating above) |
| 409 `invalid_content`, `integrity_conflict`, `ambiguous_target` | «Este setlist tiene un problema; arréglalo en la web.» | «Volver a cargar» |
| 409 `bootstrap_outcome_unknown` | as unknown | the unknown protocol below |
| 400 any | «No se pudo guardar (la app envió algo que el servidor no acepta).» | «Volver a cargar» |
| 401 | the app's sign-in, as every door | — |
| 403 | «Ya no tienes permiso para editar setlists.» | closes |
| 404 | «Este servicio ya no existe.» | closes |
| 503 `outcome_unknown`, a network loss, or an unreadable answer | «No sabemos si se guardó.» | the unknown protocol below |
| 503 `unavailable` from a gate (nothing written) | «No se pudo guardar; intenta de nuevo.» | «Intentar de nuevo» sends the same body |
| any other code | «No se pudo guardar.» | «Volver a cargar» |

**The unknown protocol.** The phone re-reads once with the GET. Then:
- **The re-read is editable and the stored list equals the sent list** (row for row: `songId`, `playKey` as the writer normalizes it, medley grouping, leader ids): it is treated as saved («Guardado») and goes on as 200.
- **The observation is unchanged since the phone's read:** nothing has landed YET. The save is sent with a client timeout of 75 s, above the door's `maxDuration` of 60 s (as A-W4), so a lost answer usually means the server is done; still, the phone says «Todavía no aparece guardado» (never «No se guardó»), with «Revisar de nuevo» (another re-read and the same tests) and «Guardar de nuevo», which sends the SAME body. This is safe: the body carries the same observation, so if an earlier attempt had landed in between, the writer refuses it as `stale_revision` and never writes twice.
- **The re-read is not editable** (a draft overlay or a duplicate appeared): the phone cannot compare, so «No sabemos si se guardó» stays (A2).
- **Otherwise** someone else wrote: the stale row above.
- **Any save answered `stale_revision` or `bootstrap_completed_reload`**, a first attempt included (A1), first re-reads and applies the «stored equals sent» test again: a first attempt still in flight when the phone re-read may have landed after it. Only a list that differs shows «Tus cambios no se guardaron».
- **The re-read fails:** «No sabemos si se guardó» stays, with «Revisar de nuevo» (another re-read) and «Descartar y volver a cargar».

**Never the same tap twice.** Every resend is the SAME stored body. The phone never rebuilds it from the list, and never edits the list while a body is unsettled.

### D9. Entry points

- **A published service's page:** a row «Editar setlist» under the songs, shown to admins (the same admin check that shows «Editar equipo» there, lifted from its `private` var where needed), only when `TeamEditState.offered(date:today:)` holds (today or later in Mexico City).
- **A draft service's page** (`DraftServiceDetail`): the same row.

Each opens a sheet with the editor. A save that lands re-reads the page (`publicationChanged()`, as A-W4).

### D10. The phone words every screen itself

The door's codes are data. `SetlistEditCopy` maps every code the doors can answer, and an XCTest pins the list against the contract fixture's code list. No server text reaches the screen.

## What is NOT protected, said plainly

- **Two admins.** One on the web and one on the phone, editing at once: the second save refuses as stale, and its list is dropped with the line above. Nothing merges. This is the web's behaviour.
- **A key over 24 characters.** It is refused by the door. On the web it is silently stored blank (premise 3). That stays as is.
- **A proposal approved later replaces this edit.** This is the web's behaviour (non-scope).
- **The notice audience.** It is decided at flush time. The phone's line says only whether a notice is sent, never to whom or by which channel.
- **A weekend's date moving between the door's date check and the writer's load.** The save can still land at the old week, as on the web, which sends `week` itself (A4).
- **A weekend role whose stored `week` is not a bare date.** `storedRoleDate` normalizes it, while the writer finds the owning role by an exact `week == $week`, so such a week saves as role-less (no notice). Existing behaviour, shared with the MCP tool.

## Tests

**vitest** (doors):
- auth order: manager guard first, content-editor 403, malformed id 404, `freshAdminAccess` 403;
- identity from the role, never the client; `date_changed`; a role with no date;
- the body built for each kind, exactly as the web editor builds it (special with `roleId`, weekend without);
- E1 (`invalid_content`, including content that went invalid after an editable read), E4, `key_too_long`, `leads_not_allowed`, `lead_changed` from the door's check AND from the writer's 400;
- the GET's `editable`/`issue` equal `canEditSetlistResponse` over the web route's body for every target state, and a stale leader's `inLead: false` with its name;
- the answer table, including a throw → `outcome_unknown`;
- the web route still answers byte-identically after the move (its existing tests, unchanged).

**Guards:**
- `serviceCommitCallers.test.ts` gains the door module;
- the protected-read audit keeps passing with no new entry (the moved GET body and the special-role read use the canonical clients); the member names come through the existing `loadMemberNamesByIds` site, and a vitest asserts the names read is `fairnessMembersByIdsQuery` (`teamMembers`), never a hand-written query;
- `appAuthStatic.test.ts`, `routeMatcher.test.ts` and the SR scan cover the new route (both handlers wrapped; the door module in `DELIVERY_CAPABLE_IMPORTS`).

**Contract fixture** `native/contract/setlist-edit-bodies.json`: a GET answer for a weekend, a worship night with a stale leader, and a non-editable target; the PUT bodies the phone builds from given lists, including a key the phone must normalize; and every code the doors answer. The vitest pins that code list against the writer's `ServiceErrorCode` union plus the door's own codes (`Record<…, true>`), so a code the writer can answer cannot be missing from the phone's words. The vitest checks the bodies against the door's schema; the XCTest builds them and decodes the answers.

**XCTests** (`SetlistEditState`):
- local edits mark dirty, and undoing back to the landed list is clean;
- «Guardar» gating;
- the save body comes from the list exactly once and is kept for resends;
- every row of D8's table;
- the unknown protocol's three outcomes, including «equal list = saved»;
- leaders offered only on a worship night; a stale leader blocks «Guardar» until cleared;
- the key normalization matches the fixture, normalization on load leaves the list unchanged, and a landed key over 24 blocks «Guardar»;
- a resend answered `stale_revision` whose re-read equals the sent list is «Guardado»;
- an empty list's confirmation line.

**Snapshots:** the editor on a weekend, the editor on a worship night with a stale leader, and the read-only state.

## Docs in the same delivery

- `docs/API_REFERENCE.md`: two rows.
- `docs/MOBILE.md`: one row.
- `docs/UTILITIES_AND_COMPONENTS.md`: `setlistEditorRead`.
- An ADR-0091 addendum: the phone is a third client of `saveSetlist`.
- CLAUDE.md, AGENTS.md and `docs/agents/project-rules.md`: the admin write paths line names the new door.
- `docs/SECRETS.md`: nothing new.

## Post-approval amendments (not reviewed)

Adopted from the non-blocking notes of rounds 3 and 4 and the code review, after the approval of digest `a6b43b77…0e23`:

- **A1.** Every `stale_revision` / `bootstrap_completed_reload` answer settles by one re-read before the phone says «no se guardaron», not only a resend's: a request the network layer sent twice could otherwise report a landed save as lost. Cost: one GET.
- **A2.** «Stored equals sent» counts only on an editable re-read (a non-editable GET answers `songs: []`, so a clearing save would otherwise read as saved); a non-editable re-read keeps «No sabemos si se guardó».
- **A3.** Once a save is known stored, the sheet takes no edit, no second «Guardar» and no «¿Salir sin guardar?» while it re-reads the page and closes (code review).
- **A4.** «What is NOT protected» names the weekend date window, a web parity.
- **A5.** Text: D7 cites D6 step 6; the gate's 503 is `unavailable`; `medley_tag` is sent as `null` for none and the door accepts `null` or absent.
