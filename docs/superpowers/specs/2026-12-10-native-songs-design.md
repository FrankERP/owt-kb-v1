# Native «Canciones»: create, edit and delete songs on the iPhone (N-S1)

Status: APPROVED (rounds 7 + 8 on `15974e74`; amendments A1–A12 below are NOT covered). Author: the native-app thread, 2026-12-10.
Plan: native app plan (ADR-0091). Follows N-PF1 (Tu perfil). Parity rule (Frank 2026-12-05): each
native slice has the web's full functionality and an equal-or-better design.

## Requirement

Frank, 2026-12-10 01:15Z: «Pero faltan cosas en el perfil, no? Y en admin también? Aún faltan muchas
cosas que hay en la web». The order he accepted at 01:18Z («Ese orden está bien»): 1 Perfil (done,
N-PF1), **2 Canciones** (`/admin` › Canciones: create, edit and delete songs, tags, artist; also for
content-editors), 3 the rest of Servicios, 4 Actividad, 5 Personas; then Jóvenes, Kids, Android.

What the web gives and the iPhone does not:

| Web (where) | What it does | iPhone today |
|---|---|---|
| `/admin` › Canciones (`ContentPanel`) | list with search, «Filtros» (Tags, Artista), «N canciones · M artistas · K sin letra», «Agregar», per-row «Editar» / «Eliminar» (admin and super-admin only) | Biblioteca: read-only list with search |
| «Nueva canción» / «Editar canción» (`SongFormModal`) | title, artists (pick or «+ Crear»), key, bpm, compás, lyrics with section and bold/italic buttons, chord charts per key, reference links, musical reference URL, lyrics-video URL, tags (pick or «+ Crear») | — |
| Song page «Editar» (`EditSongButton`, roles super-admin, admin, content-editor) | the same form plus «Tutoriales» | — |
| Biblioteca «Filtros» (`LibraryFilters`) | Tipo (Up beat / Down beat / Transición), Temas, Artista, Tonalidad | search only |

## Risk tier

**Critical.** The slice adds the phone as a second client of a production writer (`songSaveCommit.ts`:
create, edit, and — moved into it here — delete), from a 90-day bearer-token client, and adds a
destructive door (delete). Deleting a song is irreversible. So: two sequential fresh approvals on
unchanged bytes, review log beside this file.

## Non-scope

- Rehearsal mixes, audio tracks, album art, the Spanish/original title split's storage: Studio-only on
  the web too (the web editors do not edit them).
- Renaming or deleting a tag or an artist (Studio-only on the web too).
- Changing a song's slug (no web editor changes it; the writer never touches it on edit).
- Android.

## Evidence (repository premises, verified 2026-12-10 on `2ac86613`)

- E1. `app/utils/songSaveCommit.ts`: `createSong(raw, opts?)` and `patchSong(id, raw, opts?)`. Without
  `opts` (the web routes) last writer wins and a create takes a random id. With `opts` (the chat) a
  create takes a deterministic id through `createIfNotExists` (answer `created: true|false`) and a
  patch asserts `ifRevisionId` (409 `SONG_ERROR.staleRevision`); `newAuthors` are created in the SAME
  transaction (`createIfNotExists` each). Every array is written WHOLE (`body` re-derived by
  `textToBody`, `chords`, `tags`, `authors`, `referenceLinks`, `tutorials2`); a field is written only
  when its raw value is present. `patchSong` refuses a non-`post` id (404/400). Nobody is notified;
  `revalidateSongViews()` runs after each write. `ensureAuthors` (the authors POST) is idempotent by slug.
- E2. `app/utils/songEdits.ts` (pure): `applySongEdits(song, edits, catalog)` applies by-part edits to
  the FRESH document and returns the writer's raw input with ONLY the touched fields, plus
  `newAuthors`. `lyricsGate(body)` → `{text, structural, nfc}`: a lyrics edit is allowed only when the
  stored body survives the editor's round trip (`structural`); `lyricsRoundTrips(text)` refuses a new
  text whose markers would not survive. Ops today: set (title, key, bpm, timeSig, musicalReferenceUrl,
  lyricsVideoUrl), lyrics, lyricsAll, chart, chartAll, addChart, removeChart (charts by `_key`),
  addTag/removeTag (by name), authors (names, resolved by `resolveAuthors`: current, then all, then
  slug; a new name → `author-<slug>`), addLink/removeLink, addTutorial/removeTutorial (by label).
  `parsesAsKey`, `validBpm`, `KEY_HINT` live there.
- E3. `app/mcp/tools/songEdits.ts`: the chat's four tools. The save re-reads, refuses `song._rev !==
  args.rev` before any write, re-plans, and calls `patchSong(id, raw, { ifRevisionId, newAuthors })`.
  The create derives `post-mcp-<24 hex>` from its token, answers «Ya estaba creada» when the id exists,
  refuses a slug another song has (`planNewSong`, D6 of the S3 plan), and maps `created === false`.
- E4. `app/mcp/reads/songEditReads.ts`: `loadSongForEdit(id)` (published, `_type == "post"`, raw
  `tagRefs`/`authorRefs`), `loadSongCatalog()`, `hasStudioDraft(id)` (raw perspective, `drafts.<id>`),
  `loadSongTitleIndex()`, `songIdExists(id)`.
- E5. Web routes: `POST /api/content/posts` → `createSong(body)`; `PATCH /api/content/posts/[id]` →
  `patchSong(id, body)` (whole form, last writer wins); `DELETE /api/content/posts/[id]`: content-editor
  refused (403), W9 guard (a `post` only, 404 otherwise), then ONE transaction = an `ifRevisionId`
  no-op patch on the revision it read + `delete`; `revision_mismatch` → 409 «Alguien más cambió esta
  canción; recarga.»; any other error (a setlist still referencing the song) is re-thrown (a 500).
  `POST /api/content/tags`: idempotent by slug (`name.trim().toLowerCase()`, spaces → `-`, anything
  outside `[a-z0-9-]` dropped), `writeClient.create` with a random id, written in the route.
- E6. Strong references to `post`: `setList` and `satSongs` songs, `setlistProposal` songs,
  `specialRole` songs (`sanity/schemas/*.ts`). Content Lake refuses to delete a document a strong
  reference points at, with a 409 whose item is not a revision mismatch (`sanityConflictKind` →
  `"conflict"`).
- E7. App guard: `requireAppSession(request, { needs })`; `"manager"` = role ∈ {super-admin, admin,
  content-editor} on the token's access, up to 30 s old; `freshAdminAccess` / `refuseUnlessFreshAdmin`
  (`app/appAuth/freshAdmin.ts`) re-read access fresh and refuse a content-editor. App sessions never
  impersonate. `GET /api/app/v1/songs` (worship member) lists the catalogue (`app/utils/appSongs.ts`,
  rows carry `id` = the song's `_id`, `slug`, `artist` joined text, `tags[{slug,name}]`, `key`).
- E8. Static guards that see a new caller: `serviceCommitCallers.test.ts` pins `songSaveCommit`'s
  importers (the two posts routes, the authors route, `app/mcp/tools/songEdits.ts`);
  `deliveryCapableImports.ts` lists `songSaveCommit`, so a route importing it (or a module that does)
  is wrapped in `withVerificationRunContext`; `appAuthStatic.test.ts` requires the guard as the first
  statement with a literal `needs`.
- E9. iPhone: `RootView.swift` shows the Biblioteca to a worship member or a super-admin and the Admin
  tab only to admin/super-admin (`me.reviewsProposals`): a content-editor has no Admin tab.
  `LibraryViews.swift` (`LibraryScreen`, `SongView`/`SongPage`), `Songs.swift` (`LibrarySong` by `id`
  and `slug`). Deployment target iOS 17.4 (no `TextEditor(selection:)`, which is iOS 18).

## Decisions

### D1. Where it lives on the iPhone: the Biblioteca, not the Admin tab

Editing lives where the songs are. A manager (super-admin, admin, content-editor; the phone reads
`me.role`) sees:

- a «+» in the Biblioteca's header → «Nueva canción»;
- «Editar» on the song page (top-right) → the same editor, filled;
- inside the editor, at the bottom, «Eliminar canción» — admin and super-admin only (`canDelete` from
  the server, D7), as the web.

Why not an Admin-tab «Canciones» list like `/admin`: the Biblioteca already IS the catalogue (same
rows, search, letters); a second list of the same ~150 songs would be two places to keep in step, and
a content-editor — who edits songs on the web — has no Admin tab on the phone (E9). The web needs two
places only because its member Biblioteca and its admin panel are separate pages with different
shells; the phone does not.

The manager's Biblioteca lede reads «N canciones · M artistas · K sin letra» (the web admin's lede), and the
Filtros sheet (D11) gains a «Sin letra» switch for managers — the web only counts them; the phone lets
you find them.

### D2. The doors

All under `/api/app/v1/admin/songs`. Each handler's first statement is `requireAppSession(request,
{ needs: "manager" })`; then, on a door that names a song, the id check (below; a 404 before any read,
as the publication doors); then ONE fresh access read (`freshManagerAccess`, new in `freshAdmin.ts`: active
and `meetsNeeds(fresh, "manager")`; not active → 401 `account_disabled`, not a manager → 403, a failed
read → 503). The delete door uses `freshAdminAccess` as its one fresh read (it also refuses a content-editor). Every route
that imports the door module is wrapped in `withVerificationRunContext` (E8), and the door module joins
`songSaveCommit`'s pinned callers and the delivery-capable list.

| Door | Body / query | Calls | Answer |
|---|---|---|---|
| `GET …/admin/songs/catalog` | — | `loadSongCatalog` + one list read | `{ tags: [{id,name,slug}], authors: [{id,name}], withoutLyrics: [songId] }` |
| `GET …/admin/songs/[songId]` | — | `loadSongForEdit`, `loadSongCatalog`, `hasStudioDraft` | the editor (D7) |
| `POST …/admin/songs` | `{ createKey, edits }` | `createSong(raw, { id, newAuthors })` | `{ songId, slug, created }` (D5) |
| `PATCH …/admin/songs/[songId]` | `{ rev, edits }` | `patchSong(id, raw, { ifRevisionId: rev, newAuthors })` | `{ songId, slug, rev }` (D4) |
| `DELETE …/admin/songs/[songId]?rev=` | — | `deleteSong(id, { ifRevisionId: rev })` (moved, D6) | `{ ok: true }` |
| `POST …/admin/songs/tags` | `{ name }` | `ensureTag(raw)` (moved, D8) | `{ tag: {id,name,slug} }`, 200 existing / 201 new |

`songId` must pass `isCanonicalDocumentId` (404 before any read, the fresh access read included;
`drafts.*` refused). Songs are
addressed by `_id`, never by slug: a slug can repeat (`APP_SONG_QUERY` orders duplicates by `_id`), a
write needs exact identity.

Refusal shape (all doors): `{ error: <code>, message: <Spanish> }` with codes `invalid_request` (400;
`message` is the plan's own sentence, e.g. «Cambio 2: «H» no es un tono…»), `not_found` (404),
`stale_revision` (409), `slug_taken` (409), `in_use` (409), `catalog_changed` (400: an edit names a tag
id or an `{id}` artist the fresh catalog no longer has — the phone re-reads the catalog and rebases),
`tag_invalid` (400: the tag door's empty slug or over-long name), `tag_taken` (409: the tag door's id
collision), `outcome_unknown` (503: the writer threw, the commit may have landed), plus the guard's
401/403/503. The phone decides on `error` (the code), never on `message`. Door logs carry the timing
and fixed tags only — never an id, a title, a lyric, a name or a key (the chat tools' rule).

### D3. What the phone sends: whole fields, only the ones that changed

The phone holds the whole song (D7) and sends a list of edits, ONE per field the person changed,
each a whole value:

| Op (app wire) | Meaning | Server |
|---|---|---|
| `set {field, value}` | title, key, bpm, timeSig, musicalReferenceUrl, lyricsVideoUrl | existing op (E2) |
| `lyricsAll {text}` | the whole lyrics text (whitespace-only is sent as `""`, so the song still counts as «sin letra», as the chat's create does) | existing op; the lossless gate applies |
| `charts {list: [{chartKey?, key, content}]}` | the whole chart list, in order | NEW op (below) |
| `artists {list: [{id} \| {name}]}` | the whole artist list, in order | NEW op |
| `tags {ids}` | the whole tag list | NEW op |
| `links {rows: [{label, url}]}` | the whole reference-link list | NEW op |
| `tutorials {rows: [{title, url}]}` | the whole tutorial list | NEW op |

The five NEW ops are added to `SongEdit` in `songEdits.ts` (pure) and handled by `applySongEdits`. The
chat's wire schema (`EDIT` in `app/mcp/tools/songEdits.ts`) does NOT accept them — the chat keeps its
by-part ops; the app's own zod schema (`APP_SONG_EDIT`) accepts only the seven rows above. An op
appears at most once per request — `set` once per `field`, every other op once (a duplicate is
`invalid_request`) — so a request carries 1…12 edits (six `set` fields plus six list/text ops) on a
PATCH and 1…11 on a create (no `tutorials`). A pure test and a contract fixture change all twelve
fields in one request (eleven on a create).

Every text the phone sends is cleaned on entry exactly as the chat's (`cleanEdits`, moved from the MCP
tool module to `app/utils/songEdits.ts` so a door never imports a tool, and extended to the new ops): NFC, no `\r`, labels, names and URLs trimmed — so a pasted NFD lyric is stored NFC and never
blocks a later chat passage edit.

Rules of the new ops (applied to the fresh read, in the request's order):

- `charts`: a row with `chartKey` must name exactly one stored chart (`_key`), at most once in the list;
  it keeps that `_key`. Its tone is validated (`parsesAsKey`) only when it differs from the stored
  tone after the same cleaning (`cleanEdits`' trim and NFC applied to the stored value too), and its content must be non-blank only when it differs from the stored content — so a legacy
  chart the person did not touch never blocks a save. A row without `chartKey` is new: tone must parse,
  content non-blank. Two rows with the same tone (trimmed, case-folded) are refused when at least one
  of them is new or re-toned. A stored chart absent from the list is removed. ≤ 12 rows, content
  ≤ 20 000 chars. As on the web, the writer's `normalizeChordCharts` drops a chart with blank content
  and refuses a stored `_key` outside its pattern whenever the charts are written; production has
  neither (0 blank charts, 0 charts at all today), and the refusal's sentence names the chart.
- `artists`: `{id}` must be an author in the catalog; `{name}` goes through `resolveAuthor` (E2: an
  existing author by name or slug, else a NEW `author-<slug>`, created in the save's transaction;
  the existing refusals for an ambiguous name or a taken id stand). The same author twice is refused.
  ≤ 10. The result sets `authorIds` (the writer derives `author` text and `authors` refs, E1).
- `tags`: every id must be a tag in the catalog; duplicates refused; ≤ 30. A stored dangling tag
  reference (a deleted tag) is dropped when, and only when, the person changes the tags.
- `links` / `tutorials`: label (title) non-blank, URL `isSafeHttpUrl`; ≤ 20 each; the existing final
  `normalizeLinkRows` check names any row the writer would refuse. A legacy stored row with a blank
  title blocks a save of that list until the person types one; the phone's client check marks that
  row.

Why whole fields and not the web's whole form: the web's PATCH sends every field on every save, so a
title fix re-writes the lyrics through `textToBody(bodyToLyrics(body))` and silently loses any
Studio-only formatting (list, link, image) and last writer wins (E5). The phone writes only what the
person changed, under the revision it showed (D4), and a lyrics change still passes the lossless gate.

Why not the chat's by-part ops (passages, add/remove by label): those exist because a language model
should not re-type a whole song; the phone holds the exact text, so a whole value per field is exact,
and idempotent — the property D4's «unknown outcome» recovery relies on. Labels can repeat (two links
called «YouTube»), so by-label removal would refuse; a whole list cannot be ambiguous.

### D4. Edit: one save under the revision the phone showed

`PATCH { rev, edits }`, `edits` 1…12 (D3). The body is read as text and refused above 2 MB before
parsing (413 `invalid_request`): the field caps count UTF-16 units, so the largest valid body (lyrics
20 000 plus 12 charts of 20 000) can reach ~1 MB as UTF-8 or JSON escapes; 2 MB leaves room and still
bounds the parse. The same cap applies to the create. Wire caps of `set` values: title 200, key and
timeSig 40, bpm 10, the two URLs 2 000 (the chat's link-URL cap). Order: guard → id check → fresh
access → body schema → read song + catalog (a failed read → 503) → not a song → 404 → `song._rev !==
rev` → 409 `stale_revision` (nothing written) → `applySongEdits` (its message → 400) →
`buildSongPatch` (its error → 400) → nothing would change → 200 `{ songId, slug, rev, unchanged: true }` without a write → `patchSong(id, raw, { ifRevisionId: rev, newAuthors })` → its 409 → `stale_revision`;
its throw → 503 `outcome_unknown`. Success: `{ songId, slug, rev }` (`rev` = the transaction id the
writer reports, E1; it can be `null` when the answer carries none — the phone never reuses it, it
re-reads the song after every save).

«Nothing would change» is a STRUCTURAL comparison, `unchangedAgainstStored(song, set, unset)` (pure, in
`appSongEdit.ts`), never the chat's human-readable `songChangeLines` (which ignores a chart's tone, the
order of charts, tags, links and tutorials, and duplicate rows): each field in `set` is compared with
the stored field — `body` by `bodyToLyrics` text (the gate already proved the stored body is exactly
that text's blocks), `chords` as the ordered list of `{key, content}`, `authors` and `tags` as the
ordered list of `_ref`, `referenceLinks`/`tutorials2` as the ordered list of `{label|title, url}`, `bpm`
as a number (`set bpm: null` against an absent stored bpm is unchanged), strings as stored; `_key`s
are ignored everywhere. Each field in `unset` counts as a
change when the stored field is present. Any difference → the write goes ahead. Tests: a tone-only,
an order-only and a duplicate-row change are each written; the same values in a new order of `_key`s
are not.

On the phone:
- `unchanged: true` is a success («Sin cambios que guardar», or after an unknown outcome «Ya está
  guardado»): the editor closes and the page reloads. Because the comparison is exact on what the
  writer would store, a form that still differs from the fresh song can never get this answer, so it
  cannot loop.
- `stale_revision`: the editor reads the song again and REBASES field by field: a field the person did
  not touch takes the new value; a touched field keeps the person's value; a field both the person and
  the other edit changed, to different values, is listed («También cambió en otro lado: Letra,
  Etiquetas») and marked. Nothing is sent again until the person presses «Guardar» again, on the new
  rev. Never a silent overwrite.
- `outcome_unknown` or a network failure: «No se pudo confirmar si se guardó.»; the editor re-reads and
  runs the SAME three-way rebase as `stale_revision` (never a two-way diff of the form against the
  fresh song, which would send back the form's old copy of a field someone else changed meanwhile).
  Baseline = the song as the editor first showed it; a field is «touched» when the form differs from
  the baseline. Untouched fields take the fresh value. A touched field whose fresh value equals the
  form (compared with the server's normalisation: trimmed title, labels and URLs, blank rows dropped,
  bpm as a number) counts as saved and becomes untouched. A touched field the fresh song changed to a
  third value is listed as in the stale case. Then: nothing left touched → «Ya está guardado» and the
  editor closes; otherwise the editor stays open on the new rev with only the still-touched fields,
  and «Guardar» sends only those. If a normalisation the phone does not mirror leaves a field touched,
  the server answers `unchanged: true` (a success). XCTest: unknown outcome + a foreign change to an
  untouched field → no op for that field.
- The rebase (both cases) repairs what the other edit removed: a chart row whose `chartKey` no longer
  exists becomes a new row (no `chartKey`), and an `{id}` artist whose author no longer exists becomes
  `{name}` with its last-known name; both are listed in the notice. A tag id no longer in the catalog is
  dropped from the selection and listed.
- Success: the editor closes, the song page and the Biblioteca reload (`force`), a toast «Canción
  guardada».
- A `tags` save racing a tag's deletion in Studio fails with a non-revision 409 that `patchSong` maps to
  `stale_revision`; the rebase re-reads the catalog, the deleted tag disappears from the choices, and
  the next «Guardar» succeeds.

### D5. Create: one key per form, idempotent

`POST { createKey, edits }`. `createKey`: the phone mints a UUID when the «Nueva canción» form opens
and keeps it for every retry of that form. The id is `post-app-` + the first 24 hex of
`sha256(memberId + ":" + createKey)`. Why not the chat's HMAC token: the chat's token also proves the
body was checked by a person; here the person's own tap is the check, and the id is not a capability
(knowing it only yields «ya estaba creada» on a song everyone can read). Why the member id inside: two
people's keys can never map to one id.

A create carries six of the seven ops: a `tutorials` op is refused (400 «Los tutoriales se agregan
después de crear la canción.»), and the phone hides «Tutoriales» on «Nueva canción». Why: the writer's
create (`buildSongCreate`) writes no `tutorials2` (E1), the web's «Nueva canción» form has no
Tutoriales either, and changing the create writer for a field the web never sends there is a wider
change than this slice needs; the song page's «Editar» adds them right after.

Order: guard → fresh access → body schema → if a document with that id exists → 200 `{ songId, slug,
created: false }` (the slug read with it) → read catalog + title index → `applySongEdits(EMPTY_SONG,
edits, catalog)` (title required: «El título es obligatorio.») → `buildSongCreate` → a slug another
song has → 409 `slug_taken` naming that song («Ya hay una canción con la misma dirección («X» de Y):
cambia el título o el artista, o edita esa.») → `createSong(raw, { id, newAuthors })` → `created:
false` (a concurrent retry won) → 200 as above; `created: true` → 201 `{ songId, slug, created: true }`;
a throw → 503 `outcome_unknown` (the phone retries with the same key).

The web's create does not refuse a taken slug (it makes a duplicate); the phone does, as the chat.
`EMPTY_SONG` is a `StoredSong` with every field null and `body: []` (the gate is `structural` for an
empty body). The blank-field fill and the taken-slug check move out of the chat's module-private
`planNewSong` into one pure helper (`newSongWriteInput(raw)` and `takenSlug(index, slug, exceptId)` in
`songEdits.ts`) that the chat's create and the app's create both call, so the two creates cannot drift. `exceptId` is the create's own derived id: a retry whose
first attempt landed between this retry's existence read and its title-index read is not told its own
new song took the slug (the chat passes its id too).

`createSong`'s `created: undefined` (the transaction answer carried no readable operation) is
answered as created (201), as the chat does: the id did not exist at the existence read.

A retry with the same key after the person changed the form answers «ya estaba creada» with the FIRST
values; the phone's note says so: «La canción ya estaba creada; si cambiaste algo después, edítala.»

On the phone: success opens the new song's page; «Ya estaba creada» does the same with a quiet note.

### D6. Delete: moved into the writer, pinned to what the phone showed, admin only

The DELETE route's body moves verbatim into `deleteSong(id, opts?: { ifRevisionId?: string })` in
`songSaveCommit.ts`; the web route keeps its guard (manager, content-editor 403) and calls
`deleteSong(id)`. The writer: reads `*[_type == "post" && _id == $id][0]{ _rev, title }` (404 when
none); with `opts.ifRevisionId` and a stored `_rev` that differs → 409 `stale_revision` before writing;
then the existing ONE transaction (the `ifRevisionId` no-op patch on the revision it read + `delete`);
`revision_mismatch` → 409 (the existing Spanish line); a 409 of any other kind (`sanityConflictKind`
→ `"conflict"`, E6) is confirmed by ONE read, `count(*[references($id)]) > 0`, on `rawIntegrityClient` (tokened, raw
perspective, so drafts and private documents count): when true → 409 `in_use` «No se puede borrar: un servicio o una propuesta
todavía la usa. Quítala de ahí primero.»; when false (or the read fails), and anything else,
re-thrown as before. `revalidateSongViews()` on success.

Behaviour change on the web, on purpose: a song still in a setlist answered 500 (a thrown error) and
now answers 409 with that sentence; `ContentPanel`'s delete dialog, which today prints «Error al
eliminar.» for every failure, prints the route's `error` text through `writeErrorMessage` (the helper
the song forms already use), falling back to «Error al eliminar.».

`deleteSong`'s refusals carry a code beside the Spanish: `{ error: <Spanish sentence>, code:
"not_found" | "stale_revision" | "in_use" }`. The web route returns that body as is (so
`writeErrorMessage` prints the sentence, never a code); the app door maps on `code`, never on text.

The app door: guard → id check → ONE fresh access read (`freshAdminAccess`, which also refuses a
content-editor → 403) → `rev` query parameter
required (400 when absent) → `deleteSong(id, { ifRevisionId: rev })` → its answer; a throw → 503
`outcome_unknown` (the phone re-reads: a 404 then means it was deleted).

On the phone: «Eliminar canción» → a destructive confirmation («¿Eliminar «X»? Esta acción no se puede
deshacer.», plus «Queda un borrador en Studio que alguien podría volver a publicar.» when `studioDraft`) → on success the editor and the song page close, the Biblioteca reloads, toast «Canción
eliminada». `in_use` shows its sentence. `stale_revision` («Alguien cambió esta canción mientras tanto.») re-reads the
editor and asks for the confirmation again on the new revision.

### D7. The editor's reads

`GET …/admin/songs/[songId]` answers:

```
{ song: { id, rev, slug, title, artists: [{id, name}], key, bpm, timeSig,
          lyrics, lyricsEditable, charts: [{chartKey, key, content}],
          links: [{label, url}], tutorials: [{title, url}],
          musicalReferenceUrl, lyricsVideoUrl, tagIds },
  studioDraft, canDelete, rehearsal }
```

The door reads `loadSongForEdit` plus ONE small read of the song's `slug.current` and whether it has
`rehearsalMixes` or `audioTracks` (the edit projection carries neither), on the same published client.

- Strings are `""` when absent; `bpm` is the stored number as text (`""` when none).
- `artists`: the song's author references the catalog resolves, in order (a dangling one is left out;
  it is dropped only if the person changes the artists). A song with only the legacy free-text
  `author` shows no chips and the text as a hint («Artista (texto antiguo): X»); choosing artists
  replaces it, as on the web.
- `lyrics` = `lyricsGate(body).text`; `lyricsEditable` = `structural`. When false the phone shows the
  lyrics read-only with «Esta letra tiene formato que solo se edita en Studio.» and never sends
  `lyricsAll`.
- `charts` carry `chartKey` = the stored `_key`; a stored chart without `_key` is shown read-only and
  kept (the `charts` op then refuses — «Un acorde guardado sin identificador; arréglalo en Studio» —
  only if the person changes the charts).
- `tagIds`: only the song's tag references the catalog resolves, in stored order (a dangling one is
  left out, as for artists), so the phone's selection and its baseline are the same list and «Guardar»
  stays off until the person changes something.
- `studioDraft` (E4): the phone shows «Hay un borrador de esta canción en Studio; si alguien lo
  publica, sobrescribe tus cambios.»
- `canDelete`: the FRESH role is admin or super-admin.
- `rehearsal`: whether the song carries rehearsal mixes or audio tracks; the delete confirmation then
  adds «También se borran sus pistas de ensayo.» (the assets stay in the media library, as on the web).

The phone's answers to other refusals: a 400 that names a tag or artist missing from the catalog
re-reads the catalog and runs the rebase (D4); a 404 on save, rebase or delete re-read («Esta canción
ya no existe») closes the editor and the song page and reloads the Biblioteca. «Editar» on a song page
uses the id of the song that page shows (its detail read), never the id of the row that opened it.
A link or tutorial saved as `http://` is valid (the web accepts it), but the phone's song page shows
only `https` links; the client check says «Solo los enlaces https se ven en la app.» beside such a row.

`GET …/admin/songs/catalog`: every tag (`{id, name, slug}`) and author (`{id, name}`) by name
(`localeCompare("es")` on the server), and `withoutLyrics`: the ids of songs with no `body` and no
`chords` (`count(body) == 0` or undefined, same for `chords` — `hasSongLyrics`'s rule, computed in the
query, so no lyrics travel).

### D8. Tags: «+ Crear» as on the web

The tags POST's body moves verbatim into `ensureTag(raw)` in `songSaveCommit.ts` (idempotent by slug,
E5), with two fixes both surfaces get: the new tag's id is `tag-<slug>` written with `createIfNotExists`
(two taps of «+ Crear» on the same name from two devices make one tag, not two; an existing tag is
still found by its slug first, whatever its id), a name longer than 60 characters is refused 400 (so `tag-<slug>` stays far below the 128-character id
limit); if `tag-<slug>` is already taken by a tag whose slug is now different (renamed in Studio), the
create is refused 409 («Esa etiqueta chocaría con «X»; usa ese nombre.»), as `resolveAuthor` does for
authors, and the answer of a create is always the row read back by id, never the request's name; and
a name whose slug comes out empty («¡!», «🎵») is refused 400
(«Ese nombre no da una etiqueta válida; usa letras o números.») instead of creating a tag with an empty
slug. The web route (now wrapped in `withVerificationRunContext`, since it imports the writer) and the app
door call it. The phone's tag picker offers «+ Crear «x»» when the
search matches no tag; the created tag joins the form's selection and is saved with the song on
«Guardar». A tag created and then abandoned stays, as on the web (tags are a shared list; an unused
tag is harmless and Studio can delete it).

Artists are NOT created ahead: a typed new artist travels as `{name}` and is created in the song's
own transaction (D3) — better than the web, which creates the author at «+ Crear» time.

### D9. The editor on the iPhone

A full-screen sheet with its own navigation bar: «Cancelar» (asks «¿Descartar los cambios?» when the
form changed) and «Guardar» (`Crear` for a new song; disabled until something changed and the form is
valid). Sections, in the web's order:

1. Studio-draft notice and rebase notice (D4), when present.
2. **Título** (required).
3. **Artistas**: the chosen artists as chips (×), «Agregar artista» opens a searchable list (accents and
   case ignored) with «+ Crear «x»» when nothing matches.
4. **Tono · BPM · Compás** in one row. Tono opens a picker: the root in every spelling the server's
   `parsesAsKey` reads and the web's songs use — C, C#, Db, D, D#, Eb, E, F, F#, Gb, G, G#, Ab, A, A#, Bb,
   B — with «Mayor / Menor», plus «Sin tono», the stored key when it is none of those (production has
   «E-A»), and «Otro…», a text field checked on the phone with the server's own rule (`rootIndex` of
   `NOTE_INDEX`, app/utils/transpose.ts, mirrored in Swift) so B#, Cb or a compound like «E-A» stay
   reachable. Every key the shared `set` rule (`parsesAsKey`) accepts can be picked or typed; a text
   the web's writer would store but that rule refuses (lowercase «am») cannot — a deliberate narrowing,
   since the app's transposer cannot read it. «Otro…» also refuses a root followed by a lowercase letter
   other than «m» («Do», «Fa», «Sol»), which the shared rule would wrongly read as D, F, S…: solfège
   names must be written as letters (KEY_HINT says so). The same picker sets a chart's tone. BPM: a
   decimal pad (13 of 148 songs carry a half, «72.5»); a decimal comma is turned into a point before
   sending; the client check mirrors `validBpm` (up to three integer digits, an optional fraction,
   > 0, ≤ 400). The editor shows the stored number as is («72.5»), while the Biblioteca row keeps its
   rounded value; an untouched «72.5» stays out of the diff, and the XCTest pins that. Compás: a menu (4/4, 3/4, 6/8, 2/4, 12/8, «Sin compás», the stored value) plus
   «Otro…», a text field — the web's free text stays reachable (5/4, 7/8).
5. **Letra**: a preview of the first lines; tapping opens the lyrics editor: a `UITextView` wrapper
   (iOS 17.4 has no selection-aware `TextEditor`) with a bar above the keyboard — «Intro, Verso,
   Pre-Coro, Coro, Puente, Outro» insert `# X` on its own line at the cursor, **B** and *I* wrap the
   selection in `**`/`*` — and a «Vista previa» toggle that renders it with the song page's
   `LyricsView`. The hint under it: «# Sección · **negrita** · *cursiva* · los cifrados van en Acordes».
6. **Acordes**: one row per chart (tone + first line), «Agregar acorde»; a chart opens its editor (tone
   menu, monospaced text view, «Quitar acorde»). The note «Con acordes, la página muestra los acordes y
   no la letra.» when both exist (ADR-0018).
7. **Tutoriales** and **Links de referencia**: rows (title/label + URL), add, edit, swipe to remove.
8. **Referencia musical (URL)** and **Video con letra en español (URL)**: URL keyboard.
9. **Etiquetas**: a flow of chips (selected ones first) with a search line and «+ Crear «x»».
10. **Eliminar canción** (only when `canDelete`, never on a new song).

Client-side checks mirror the server's (title, key, bpm, URLs, a label for every link, non-blank chart
content) so a refusal from the server is the exception; the server's sentence is shown as is when it
comes.

### D10. Unsaved work

The form lives in memory while the sheet is open. Closing the app or the sheet without «Guardar»
loses it (after the «Descartar» confirmation for the sheet) — same as the web's dialog. No local
drafts: a stored draft of someone else's song would go stale under the revision check anyway.

### D11. Biblioteca «Filtros» (every reader)

A «Filtros» pill beside the search line (armed with a count when active) opens a sheet like the web's
`LibraryFilters`: **Tipo** as a segmented control (Todas · Up beat · Down beat · Transición, the
`TIPO_SLUGS` tags), **Temas** (the other tags, searchable chips with their song count), **Artista**
(searchable chips with counts, the busiest 12 shown before typing), **Tonalidad** (a menu of the keys
present), «Limpiar filtros» and «Ver N canciones». For managers, a «Sin letra» switch (D1). Filters and
search combine as on the web (filters first, then the search). Filter state lives with the Biblioteca
tab while the app runs.

The list rows need each song's artists one by one (today `artist` is joined text): `AppLibrarySong`
gains `artists: [string]` (the author names, else the legacy `author`), additive — an older app ignores
it, and the phone decodes it with a fallback of `[]`.

### D12. Contract

A golden `native/contract/song-edit-bodies.json` (regenerated with `UPDATE_SONG_EDIT_CONTRACT=1`): the
editor read, the catalog read, a PATCH request and answers (saved, unchanged, each refusal), a create
request and answers (created, already, slug_taken), the delete answers, the tag answers. Vitest builds
them from the server's builders; XCTest decodes and encodes against the same file.

## What is NOT protected, said plainly

- Studio. Publishing a Studio draft of the song overwrites the phone's save (the notice says so).
- The web's own «Editar canción» stays last-writer-wins with the whole form: a web save after a phone
  save can overwrite it (the phone, in the other direction, refuses and rebases).
- Deleting a song leaves its Studio draft (if any) and its audio assets behind, as on the web; the
  confirmation names a draft when there is one.
- Tags created and abandoned stay (as on the web).
- Two people creating songs with the same title and artist at the same moment can both pass the
  slug check (read, then write): the slug is not unique in the Content Lake. Same as the chat's create.
  The song page is addressed by slug (`order(_id asc)[0]`), so only one of the two opens until Studio
  renames the other; «Editar» always edits the song the page shows (D7), so no save ever lands on a
  song other than the one on screen. Right after a create the phone opens the new song's page by the
  slug the create answered (the member reads are by slug); in that race it can show the other song
  (A13).
- `createKey` must be a UUID (`/^[0-9a-f-]{36}$/i`); a phone that reused a key for a different song
  would get «ya estaba creada» for the first one — the phone mints a new key per opened form.

## Rollout and rollback

Additive doors plus two moves (delete and tags into the writer) with deliberate web changes: the
DELETE answers 409 with a sentence instead of a 500 for a referenced song and `ContentPanel` prints it
(D6); the tags POST (called by `ContentPanel` and `SetlistEditor`'s «+ Crear») gets a `tag-<slug>` id,
a 60-character cap, the id-collision 409 and the empty-slug 400 (D8) — both callers already treat any
non-ok answer as a failure. `ensureTag`'s slug read moves to the published client (the route's
`serverClient` read could return a `drafts.*` tag). Songs without a slug or a title (0 today) stay
web-only: the Biblioteca does not list them. A deleted song is restored, if ever needed, from the
Content Lake's document history (Studio's history pane), as for the web's delete. Rollback = revert the PR; no data migration, no new
document type, no new secret or env var. The usual release order (CLAUDE.md), then TestFlight.

## Acceptance on a real phone (Frank, after TestFlight)

Agents never press write buttons on dev or prod. Frank's steps: create a test song «Prueba N-S1» from
the iPhone, edit it (title, a tag, lyrics with a section), see it on the web; edit it on the web, then
save an older edit from the phone → «Alguien más cambió…» and the rebase; delete it from the phone;
try to delete a song a past setlist uses → «No se puede borrar…». Then the slice is done.

## Docs (same delivery)

CLAUDE.md + AGENTS.md (the writers clause: the song library's writer also has `deleteSong` and
`ensureTag` and is called by the app's doors under `/api/app/v1/admin/songs`, N-S1), `project-rules.md`,
an ADR-0091 addendum (N-S1: whole-field edits under a revision on the phone vs the web's whole form;
the Biblioteca as the place; delete admin-only), `docs/API_REFERENCE.md` (six doors; the web DELETE's
409 and the tags POST's 400), `docs/UTILITIES_AND_COMPONENTS.md` (`ensureTag`, `deleteSong`,
`freshManagerAccess`, `appSongEdit.ts`), `docs/MOBILE.md` (a «Canciones (N-S1)» row).

## Tests

- `songEdits.test.ts`: each new op — order kept, `_key` kept, untouched legacy chart/key not
  re-validated, re-toned duplicate refused, unknown chartKey/tag/author id refused, new artist via
  `{name}`, dangling tag dropped only when tags change, links/tutorials validation.
- `appSongEdit.test.ts` (pure): wire schema (one op per field, caps), create id derivation, editor body
  builder, answers.
- Door tests (mocked reads/writer): guard first; fresh access (401/403/503); content-editor may edit and
  create but not delete; stale before write; unchanged → no write; writer 409 → stale; throw →
  `outcome_unknown`; create existing → `created: false`; slug taken; `created: false` from the writer;
  delete `rev` required, stale, `in_use`.
- `songSaveCommit.test.ts`: `deleteSong` (moved body, pinned rev, `in_use`), `ensureTag` (idempotent,
  empty slug). `contentPostsWriteRoute.test.ts` keeps passing (route behaviour) plus the 409 `in_use`.
- Static pins updated: `serviceCommitCallers` (the door module; the tags route now imports the writer),
  `deliveryCapableImports` (the door module), wrapped routes, `routeMatcher.test.ts`'s inventory of
  `/api/app/v1` paths (the new ones), `typePinnedWriters.test.ts` (the DELETE's clients move into the
  writer), and the songs list route's test for the additive `artists`.
- `appSongEdit.test.ts` also: `unchangedAgainstStored` per field (tone-only, order-only, duplicate
  row, `_key`-only, unset of a present/absent field); a create with `tutorials` refused; `cleanEdits` on
  the new ops.
- The chat's `planNewSong` keeps its tests after the helper extraction (`songEdits.test.ts` in
  `app/mcp/tools/__tests__/`).
- XCTest (run by `.github/workflows/ios.yml`, outside `gates`; its green run on the final tree is a
  required check for this slice, as for every native slice): contract decode/encode; the diff builder (only changed fields, one op each; charts keep
  `chartKey`); the rebase (untouched → new value, touched kept, both changed → listed); client checks;
  key menu includes a stored odd key; filters (tipo/themes/artist/key/sin letra combine).

## Amendments after approval (A1–A12, NOT covered by the approval of `15974e74…`)

Adopted from the reviewers' non-blocking notes after the second approval; the merge-range code review
covers them.

- A1. Deleting is mostly refused: 143 of 148 production songs are referenced by a setlist, proposal or
  special. The editor read carries `usedBy` (`count(*[references($id)])` on `rawIntegrityClient`); when
  it is above 0 the phone shows «Eliminar canción» disabled with «Está en N servicios o propuestas; no se
  puede eliminar.» instead of offering a confirmation that always fails. `deleteSong` runs its confirming
  `references()` read after ANY non-revision throw of the delete commit (not only kind `"conflict"`), so
  an unexpected error shape still answers `in_use`.
- A2. `applySongEdits`' refusal gains an optional machine code (`code: "catalog_changed"` for an unknown
  tag id or `{id}` artist); the door maps on it, never on the sentence.
- A3. The phone's client validity check applies to TOUCHED fields only: an untouched legacy row the
  server would refuse (one production song has a tutorial with a blank title) never disables «Guardar»
  for another field. XCTest for it.
- A4. The lyrics and chart `UITextView`s turn off autocorrection, smart quotes, smart dashes and
  autocapitalisation, so «--», quotes and chord names reach the server as typed.
- A5. The app's create refuses a title + artist whose slug comes out empty (400 `invalid_request`
  «El título necesita letras o números.»): such a song would be invisible on the phone (the list drops a
  slug-less row).
- A6. Modules: `app/utils/appSongEdit.ts` (pure: wire schemas, create id, editor body, structural
  comparison, answers) and `app/utils/appSongEditDoor.ts` (the doors' I/O; joins the
  `serviceCommitCallers` and `deliveryCapableImports` pins).
- A7. The PATCH door and the editor GET both do D7's small slug/rehearsal read; the three GET doors answer
  `jsonNoStore`, as the precedent doors.
- A8. `ensureTag`: a read-back by id that finds nothing answers 503 `outcome_unknown`; an id held by a
  document of another type answers 409 `tag_taken`.
- A9. Tests added to the list: the delete door's `outcome_unknown`; the confirming read failing →
  re-thrown; the chat's create passing `exceptId` (a behaviour change to a chat tool, with its own test);
  `TOOL_LIST_VERSIONS` unchanged by the `cleanEdits`/helper moves.
- A10. D10: iOS can end a backgrounded app mid-edit, a likelier loss than closing a web dialog; accepted
  for this slice (no local drafts), and said to Frank.
- A11. Rollback also leaves any `tag-<slug>` tags created meanwhile (harmless), and a TestFlight build
  with the editor then gets 404 from the removed doors (the editor shows its failure line).
- A12. D7's stray empty code fence removed.
- A13 (merge-range code review). The create's page opens by slug, not by `songId` (the sentence in «What
  is NOT protected» corrected); the rebase repairs only the fields it keeps from the person, and a failed
  catalog re-read repairs nothing; the form is disabled while a save is in flight; `deleteSong`'s
  references read asks for the raw perspective explicitly.
