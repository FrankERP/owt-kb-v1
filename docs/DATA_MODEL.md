# Data Model — Sanity Content Lake

Everything the app stores lives in **Sanity** (project `ebb8vcnk`, dataset `production`,
API version default `2024-07-23`). Schemas are in [`sanity/schemas/`](../sanity/schemas/) and
registered in [`sanity/schema.ts`](../sanity/schema.ts). The type `name` values below are the
exact strings used in GROQ `_type` filters.

> **Read this before any query or write.** The two most error-prone quirks — the deliberate
> `saturdarSongs` typo and the split between role docs (assignments + publish flag) and setlist
> docs (songs) — are explained here.

---

## Registered document types (33)

`post`, `tag`, `author`, `featuredSongs`, `saturdarSongs`, `saturday_role`, `sunday_role`,
`teamMembers`, `special_role`, `loginEvent`, `setlistProposal`, `serviceThread` (ADR-0065),
`homeSettings` (ADR-0070), the two Oasis Kids types `kidsPair` and `kidsSchedule`, and eighteen
**internal** types never authored by hand:
`roleTargetLock`, `roleCreationReceipt`, `notificationOutbox`, `specialIdentityCoordinator`,
`solverConfig`, `fairnessMonth`, `mcpOauthGrant`, `mcpOauthCodeRedemption`, `calendarFeed`,
`adminChatUsage`, `mcpProposal`, `availabilityConflict` (ADR-0079), `ministryEvent` (ADR-0081),
`appAuthGrant`, `appAuthCodeRedemption` (ADR-0091), `appPushDevice` (N-P1), `passwordAttempts` (N-PF1),
`memberActivity` (MA1).

**Not registered** (present but intentionally unused — do not wire in):
- `sanity/schemas/youtubeType/youtubeType.ts` — object type `youtube`.
- `sanity/schemas/[deprecated]roleSat.ts` — an old `saturday_role` shape (`DepreciatedSaturdayRole`).

**Not a stored type:** there is **no play-history document.** "Recent plays" are derived at
query time via GROQ `references($id)` over setlist docs (see `app/api/song/[id]/route.ts`).

---

## `post` — Song (the core content type)

File: [`sanity/schemas/post.ts`](../sanity/schemas/post.ts). Despite the generic name "Post,"
this is a **song**.

| Field | Type | Notes |
|-------|------|-------|
| `title` | string | **Required.** |
| `author` | string | Free-text author (legacy/simple). Used by the slug source and previews. Coexists with `authors[]`. |
| `slug` | slug | **Required.** Source: `${title}-${author}`, maxLength 96. |
| `publishDate` | datetime | `initialValue`: now. |
| `timeSig` | string | Time signature. |
| `bpm` | number | Tempo. |
| `key` | string | Native/original key. |
| `musicalReferenceUrl` | url | YouTube reference mix musicians rehearse with. |
| `lyricsVideoUrl` | url | YouTube video with the Spanish lyrics the team sings. |
| `albumArt` | image | Optional. The cover of the album the song comes from, square — the song's picture on a setlist row ([ADR-0088](adr/0088-a-worship-service-is-a-card-with-faces-and-album-covers.md); read through `SONG_COVER_GROQ`, sized by `songCoverUrl`, never the YouTube still). Absent = a neutral tile. First load: `scripts/set-album-art.mjs`; afterwards an editor sets or replaces it in the Studio or in /admin › Canciones (`setSongCover`). |
| `body` | array (Portable Text) | `block` + `image` (image has an `alt` text field). Lyrics live here. |
| `tutorials2` | array of `tutorial` | `{ title, url }`. |
| `audioTracks` | array of `audioTrack` | `{ title, tone, audioFile (.mp3 file) }`. |
| `lyrics` | file | Lyrics PDF (`.pdf`). |
| `chordsPDF` | array of `chordsPDF` | `{ title, key, chordsPDF (.pdf file) }`. |
| `chords` | array of `chord_chart` | `{ key, content (text, chords written above lyric lines) }`. Independent of `body` — [ADR-0018](adr/0018-lyrics-and-charts-are-independent.md). |
| `referenceLinks` | array of `referenceLink` | `{ label, url }`. |
| `tags` | array of reference → `tag` | Taxonomy. |
| `authors` | array of reference → `author` | Structured authors (parallel to the `author` string). |

- `rehearsalMixes[]` — rehearsal mixes written ONLY by `scripts/ingest-rehearsal-mixes.mjs`
  (`docs/REHEARSAL_MIXES.md`): `{ _key, kind: "full"|"up", track?, family?, tone, bpm?, audioFile,
  peaks?: uint8[600], active?: [{ _key, s, e }…], sourceHash }`. `_key = sha1(set.sha1 + file name)`.
  `active` is an array of OBJECTS, not an array of arrays — Sanity has no nested-array support;
  `s`/`e` are seconds, inclusive start / exclusive end. Separate from `audioTracks` on purpose
  (spec 2026-09-20 §6). `peaks` is projected only by the two single-song reads —
  `postPeaksProjection.test.ts` guards it, and the same test asserts neither read ships the raw
  CDN `asset->url` (decision D2 — every URL the client sees is `/api/audio/[songId]/[key]`).
  **Since ADR-0097 the post's items carry no `audioFile`**: the full items (with `audioFile` and the
  file's real name `filename`) are on the hidden `rehearsalMixAudio.<postId>` (`mixes[]`, and
  `audioTracks[]` for the older field), read only through `app/utils/mixAudioPrivate.ts`.

**Lyrics and charts are independent fields.** `body` is the lyrics textarea;
`chords` is the repeatable chart editor. Do not classify one from the other with
`CHORD_MARKER_RE`. See [ADR-0018](adr/0018-lyrics-and-charts-are-independent.md).

---

## `teamMembers` — Member / person

File: [`sanity/schemas/worshipTeam.ts`](../sanity/schemas/worshipTeam.ts). The person type
referenced by every seat, proposal, and login event. **A member's identity in auth is their
`_id` (the `sanityId`).**

> **Where a member's data lives (ADR-0095).** The dataset is public, so every field below moves, member
> by member, to **`memberPrivate.<_id>`** (same field names, plus `memberId`; `profilePhoto` becomes
> `photo: {key, sha256, updatedAt}`), and `teamMembers` becomes a stub (`_id`, `_type`, system fields,
> `privateSince`) that the seats keep referencing. A member is *moved* if and only if its profile
> exists; readers pick the whole document by existence with `priv()` / `memberFields()`
> (`app/utils/memberPrivateGroq.ts`), never a per-field `coalesce`, and every write goes through
> `app/utils/memberPrivateWrite.ts`, pinned to the data revision (`priv("_rev")`). Uploaded photos live
> in **`memberPhoto.<_id>`** (`{memberId, key, contentType, data (base64 JPEG ≤ 512 px), sha256,
> updatedAt}`), served by signed URL; **`memberPrivateBackup.<_id>`** holds the member document as the
> copy read it (`{memberId, takenAt, sourceRev, snapshot}`), archived as `.restored.<stamp>` by
> `restore`. All three ids are dotted, so only a tokened read sees them. The table below lists the
> fields; on a moved member they are on the profile.

| Field | Type | Notes |
|-------|------|-------|
| `member_name` | string | Display name. |
| `slug` | slug | Source `member_name`. |
| `alias` | string | Nickname; preferred in most previews/labels. |
| `email` | string | `Rule.email()`. **Must match the SSO email exactly** (case-insensitive lookup). |
| `role` | string (radio) | **Authorization role:** `super-admin` / `admin` / `content-editor` / `member`. Default `member`. |
| `disabled` | boolean | **Kill switch.** `true` revokes access within ~30s (reversible). Default `false`. |
| `deviceTokens` | array (hidden) | `{ token, platform, updatedAt }`: legacy Capacitor FCM tokens. Nothing reads or writes it since R1 (2026-12-16); native devices live in `appPushDevice`. |
| `themePref` | string (hidden) | `"dark"` \| `"light"` \| `"system"`, member-set via `PATCH /api/me/theme`. **Deliberately has NO `initialValue`** — an *unset* field means "has never chosen", which since Child F resolves the same way as `"system"` — both follow the device. The distinction is kept because an explicit choice is worth recording as one. Guarded by `themePrefSchema.test.ts`. Hidden and never in `MemberForm` (D11): a theme is a client preference, not something an admin sets on someone's behalf. |
| `notifPrefs` | object | `assignments` (bool, def true), `email` (bool, def true — assignment emails), `setlist` (string: `all`/`assigned`/`off`, def `all`), `proposals` (bool, def true), `reminders` (bool, def true). |
| `memberType` | array of string | Multi-select: `voz`, `instrumento`, `foh`, `sunday_lead`, `saturday_lead`, `support`. Governs sections + solver pools. |
| `instruments` | array of string | Declared instrument seats, closed to `DEFAULT_INSTRUMENT_SEATS` (`Bass`, `Keys`, `Drums`, `EG`, `AG`). **Absent or `[]` = declares nothing**: the instrument filler never seats them; the planner still lists them «sin declarar». A refinement of the `instrumento` Tipo, not a second axis (ADR-0029). Hidden in Studio unless Tipo has `instrumento`. Seeded once from seat history by `scripts/backfill-member-instruments.mjs`. |
| `singsAndPlays` | boolean | «Canta y toca a la vez». **Absent or `false` = never a voice and an instrument on the same service** (`seatsClash`, ADR-0078): the picker, the drag, both fillers and the MCP judges refuse it and the planner grid flags it. Set for those who lead while they play (Frank, Mau). Edited in Personas (`/super-admin`; PATCH absent = untouched) and in Studio, hidden there unless Tipo has both `voz` and `instrumento`. |
| `profilePhoto` | image | `hotspot: true`. |
| `googlePhotoUrl` | string (hidden) | Synced from Google OAuth each sign-in; fallback photo. |
| `lastSeen` | datetime (hidden) | Auto-updated by the activity ping. |
| `passwordHash` | string (hidden) | bcrypt. Set via admin API / CLI. Never edit manually. |
| `unavailableDates` | array of string | ISO `YYYY-MM-DD` the member can't serve. Set from `/me`. |
| `unavailabilityNotes` | array (hidden) | `{ date, note }` optional reasons per unavailable date. |
| `ministryRoles` | array of `ministryRole` (read-only in the Studio) | Level per LEVELED ministry (today Jóvenes, ADR-0075): `{ _key = ministry, _type: "ministryRole", ministry, level: member\|leader\|admin, groups: string[], leaderOf?: string[] }`. `groups` = the groups the person BELONGS to; `leaderOf` = the groups they LEAD, a subset of `groups`, stored on a `leader` only ([ADR-0085](adr/0085-a-jovenes-leader-leads-named-groups.md)). Read only through `normalizeMinistryRoles` and `ledGroupsIn`; an absent or unusable `leaderOf` on a leader leads nothing (L2). Written only by `memberCommit.ts`, as the request sends it: every request item carries exactly `{ ministry, level, groups, leaderOf }` (`leaderOf` `[]` unless a leader; a leader leads at least one group). |

**Auth note:** `role` and `disabled` are read live (bypassing CDN) through the 30s-TTL cache in
`memberAccess.ts`, so role changes and the kill switch take effect within ~30 seconds instead
of waiting for the 7-day JWT to expire. See [AUTH_AND_SECURITY.md](AUTH_AND_SECURITY.md).

---

## Services: the role/setlist split

Sunday and Saturday services store data in **two documents paired by matching `week`**:
a **role** doc (assignments + `published` flag) and a **setlist** doc (songs). "Special"
services combine both in one doc.

### `sunday_role` / `saturday_role` — Role (assignments)

Files: [`sunRole.ts`](../sanity/schemas/sunRole.ts), [`satRole.ts`](../sanity/schemas/satRole.ts).
Structurally identical.

| Field | Type | Notes |
|-------|------|-------|
| `creationReceiptId` | string (hidden, readOnly) | The `roleCreationReceipt._id` that minted this role. **Internal** — written only by the guarded create. |
| `creationFingerprint` | string (hidden, readOnly) | The canonical create-payload fingerprint. **Internal.** The receipt stays authoritative; this is the forward link. |
| `published` | boolean | Default `true`. `false` = draft (managers only). **The gate.** |
| `countsForFairness` | boolean | «Cuenta para equidad» (solver v3 C1). **Absent on documents created before C1** and read through the ONE rule `coalesce(countsForFairness, _type != "special_role")` ([`countsForFairness.ts`](../app/utils/countsForFairness.ts)) — a weekend role counts by default. Every create since C1 stores the explicit effective boolean; a `PATCH` sets it only when the body carries it and never unsets it (every planner save carries it); never `null`. **Not in `ROLE_PROJECTION`** — `GET /api/admin/roles` and the v3 ledger read it through their own projections, so R11's history-diff evidence is toggle-blind (C1 §10). Read by v3 Auto since the 2026-10-15 cutover (ADR-0056); inert under v2, the rollback engine. Visible and read-only in Studio, no `initialValue`. |
| `week` | date | The week this service is valid for. |
| `Lead` | array of reference → `teamMembers` | "Leaders." **Seat 1.** |
| `BGVs` | array of reference → `teamMembers` | Background Vocals. **Seat 2.** |
| `Chorus` | array of reference → `teamMembers` | Coro. **Seat 3.** |
| `instruments` | array of `instrument_slot` | `{ instrument (string), person (ref → teamMembers) }`. **Seat 4** = `instruments[].person`. |
| `foh_team` | array of `foh_slot` | `{ role (string), person (ref → teamMembers) }`. **Seat 5** = `foh_team[].person`. |

### `special_role` — Special service (combined)

File: [`specialRole.ts`](../sanity/schemas/specialRole.ts). Combines setlist + assignments,
keyed on **`date`** (not `week`).

| Field | Type | Notes |
|-------|------|-------|
| `creationReceiptId`, `creationFingerprint` | string (hidden, readOnly) | Same internal create-receipt link as the weekend role docs. |
| `published` | boolean | Default `true`. Draft gate. |
| `countsForFairness` | boolean | Same field and rules as on the weekend roles — but a special **does not count by default** (absent reads `false`). Set by the special composer or «+ Nuevo servicio» at creation and by the stored-mode header after it. |
| `date` | date | Date of the special service. |
| `service_name` | string | e.g. "Viernes Santo," "Nochebuena." |
| `time` | string | `"HH:mm"`, local (America/Mexico_City). Optional. Display/sort only for same-day sets — never identity (ADR-0011, PR #90). Validated by the `serviceTime.ts` regex, mirrored in the schema. |
| `format` | string | Optional, only value `"worship_night"`. Set at creation (`POST /api/admin/roles`); never patched — absent from `buildRoleEditPatch`'s `set`/`unset`, so a stored-mode save cannot erase it (ADR-0036). |
| `songs` | array of `setlist_song` | `{ song → post, play_key, medley_tag (hidden), leads (worship night only) }`. |
| `Lead`, `BGVs`, `Chorus` | arrays of reference → `teamMembers` | Same three vocal seats. |
| `instruments`, `foh_team` | arrays of slots | Same as above. |
| `team_notes` | text | "Mensaje para el equipo." |

### The five member-referencing seats

Any "who serves?" query must cover all five. Two array-of-reference seats expose `_ref`
directly; the two object-array seats nest it under `person`:

```
Lead[]._ref   BGVs[]._ref   Chorus[]._ref   instruments[].person._ref   foh_team[].person._ref
```

Use `assignedMemberRefsQuery(roleFilter)` in [`app/utils/notifyTargets.ts`](../app/utils/notifyTargets.ts).
Keep it in sync with these schemas if seats ever change.

### `featuredSongs` (Sunday) / `saturdarSongs` (Saturday) — Setlists

Files: [`setList.ts`](../sanity/schemas/setList.ts), [`satSongs.ts`](../sanity/schemas/satSongs.ts).

> **⚠️ `saturdarSongs` is a deliberate typo of "Saturday Songs." Do NOT rename it.** GROQ across
> `app/(client)/page.tsx`, `schedule/page.tsx`, `api/song/[id]/route.ts`, and
> `api/admin/setlists/route.ts` filters `_type == "saturdarSongs"`. Renaming orphans all
> Saturday setlist data. Sunday's setlist type is `featuredSongs`.

Both have identical fields:

| Field | Type | Notes |
|-------|------|-------|
| `songs` | array of `setlist_song` | `{ song (ref → post), play_key (string), medley_tag (string, hidden) }`. |
| `week` | date | Pairs with the role doc's `week`. |
| `team_notes` | text | "Mensaje para el equipo." |

**Setlist docs have no `published` flag.** Their visibility is gated by the paired role doc via
`publishedSetlist(role, setlist)` — see [Draft/publish gating](#draftpublish-gating).

---

## `setlistProposal` — Shared setlist proposal

File: [`setlistProposal.ts`](../sanity/schemas/setlistProposal.ts). **One shared, co-edited
proposal per service.** Every Lead on the service edits the same doc; on admin approval its
songs/notes are written to the real setlist. See the design spec
[`superpowers/specs/2026-07-03-shared-setlist-proposals-design.md`](superpowers/specs/2026-07-03-shared-setlist-proposals-design.md).

| Field | Type | Notes |
|-------|------|-------|
| `service_type` | string (radio) | `sunday` / `saturday` / `special`. |
| `service_ref` | reference → `sunday_role`\|`saturday_role`\|`special_role` | The target service. |
| `service_date` | date | |
| `lead` | reference → `teamMembers` | Creator. |
| `contributors` | array of `contributor` | `{ person → teamMembers }` — every Lead who saved an edit. |
| `submitted_by`, `last_edited_by` | reference → `teamMembers` (readOnly) | Audit. |
| `last_edited_at` | datetime (readOnly) | |
| `songs` | array of `proposal_song` | `{ song → post, play_key, medley_tag (hidden) }`. |
| `status` | string (radio) | `draft` (init) / `pending` / `approved` / `changes_requested`. |
| `messages` | array of `proposal_message` | **The private lead ↔ admin thread.** `{_key, _type, author → teamMembers (OPTIONAL), author_role, kind, body, at}`. Append-only — this delivery ships no edit or delete path. `author_role` is a snapshot taken at post time, never joined at read time, so an admin who later becomes a member does not have their history re-render as a lead note; `author` is optional because two migrated `admin_notes` had nobody to attribute them to. `kind` and `author_role` reserve `pastor_note` / `system`, unminted, so routing pastor notes here later needs no migration. |
| `lead_notes` | text | **FROZEN LEGACY ARCHIVE — nothing writes it.** It holds whatever the newest lead message was at the moment Child B removed the mirror, and it is never updated or blanked again. One reader uses the STORED field's value: production's OLD sweep compares the notice's `beforeNotes` snapshot against it during a release window or after a revert. The snapshot itself has a second consumer in this tree — the sweep's legacy-tolerance branch, which reads `before.beforeNotes` for any notice minted before the cutover. Four projections still SELECT it and hand it to callers who ignore it — `PROPOSAL_PROJECTION`, the member and admin proposal GETs, and the propose page — and the editor seeds state from it behind a `!proposalId` gate that can only ever see an empty value. Nothing renders it. Do not "clean it up" — the rollback leans on it. |
| `pastor_message` | text | The lead's copy of the pastor's message (ADR-0087). Written by the lead's POST (absent = unchanged). On approval it is copied into `serviceThread.pastor_message` **only when that field is empty**, after the commit, with no notification; never shown to the team from here. |
| `team_notes` | text | Published to the team on approval. **Not** part of the thread — it is the message to the whole team, and it stayed a field deliberately. |
| `admin_notes` | text | **FROZEN LEGACY ARCHIVE — nothing writes it.** The transition was its last writer and Child B stopped that too, so a `reopen` with an empty note can no longer BLANK it, which is what writing the request verbatim used to do. No notification consumer and nothing that renders it; the same four projections still select it and every caller ignores it. A rollback restores the transition's write, and the e2e fixtures move back with it. |
| `submitted_at`, `reviewed_at` | datetime (readOnly) | |
| `approval_receipt` | object (hidden, readOnly) | **Internal.** `{v, marker, fingerprint, serviceType, serviceDate, serviceRef, setlistTargetKey, setlistId, songCount, approvedAt, approvedBy}` — written atomically with the live setlist on approval. |
| `last_transition` | object (hidden, readOnly) | **Internal.** `{v, marker, action, fingerprint, toStatus, at, by}` — the receipt for `request_changes` / `reopen` / `reconcile_target`. |

**Concurrency:** the write path uses a **deterministic `_id`** (`setlistProposal.<roleId>`) as a
create-mutex and `ifRevisionId` optimistic locking — co-lead collisions return **409**. Resolution
goes through A1's **two** indexes (`service_ref` and target key), never an arbitrary `[0]`, so a
duplicate or disagreeing group is refused rather than guessed. Admin transitions submit the
revision the admin **actually reviewed**, and approval is one atomic transaction that also writes
the live setlist and records `approval_receipt`. A matching receipt makes a retry a **no-write
success**; an `approved` proposal with no valid receipt is `409 legacy_approval_unverified`.
**Sibling proposals are no longer deleted on approval** — a duplicate group is refused instead. See
[API_REFERENCE](API_REFERENCE.md#the-protected-mutation-contract).

---

## Internal coordination types — target lock, creation receipt, special coordinator

Files: [`roleTargetLock.ts`](../sanity/schemas/roleTargetLock.ts),
[`roleCreationReceipt.ts`](../sanity/schemas/roleCreationReceipt.ts), and
[`specialIdentityCoordinator.ts`](../sanity/schemas/specialIdentityCoordinator.ts). All are declared
**`hidden: true` and `readOnly: true`** at the type level and are written **only** by the guarded
mutation routes (never in Studio, never by a script). They carry no member-facing content; they
exist so two concurrent writers cannot both win.

### `roleTargetLock` — one weekend target, serialized

Deterministic `_id`: **`roleTarget.<roleType>.<date>`** (e.g. `roleTarget.sunday_role.2026-08-02`),
derived from the target key `<roleType>:<date>`.

| Field | Type | Notes |
|-------|------|-------|
| `targetKey` | string | `sunday_role:<YYYY-MM-DD>` \| `saturday_role:<YYYY-MM-DD>`. |
| `state` | string | `claimed` \| `vacant`. |
| `roleId` | **string** | **A plain string, never a reference** — see below. Absent while `vacant`. |
| `roleType` | string | `sunday_role` \| `saturday_role`. |
| `date` | date | |
| `claimNonce` | string | Per-claim nonce; cleared on vacate. |
| `generation` | number | Starts at `0`; **advances on every vacate**. |
| `createdAt`, `updatedAt` | datetime | `updatedAt` is the heartbeat every weekend writer sets. |

> **Why `roleId` is a plain string, not a reference:** deleting a role must **not** cascade into the
> lock, and a lock must never keep a deleted role alive. A strong reference would do both. Deletion
> therefore *vacates* the lock (clears `roleId`, advances `generation`) instead of removing it, and a
> recreation claims the same lock with a fresh, non-reused role id.

**`special_role` never gets a weekend lock.** Its target key is its own `_id`, which is not a weekend
key, so lock derivation returns `null`. Its own document revision serializes ordinary writes; the
global coordinator below additionally serializes creates and date/name identity changes that may
involve different document IDs.
`claimed` must have exactly one `roleId` owning the same target; wrong-owner and orphan locks are
integrity issues, surfaced by `GET /api/admin/service-integrity/roles` and **never reclaimed
implicitly**.

### `specialIdentityCoordinator` — one global special-identity mutex

Deterministic `_id`: **`specialIdentityCoordinator.global`**. There is exactly one document because
every special create or date/name identity change must share a target-independent assertion. Its
identity and claim planner live in
[`app/utils/specialIdentityCoordinator.ts`](../app/utils/specialIdentityCoordinator.ts).

| Field | Type | Notes |
|-------|------|-------|
| `version` | number | Starts at `1` and advances by exactly one on every later claim. |
| `claimNonce` | string | Fresh for every claim, so an assertion necessarily changes stored state. |
| `updatedAt` | datetime | Claim timestamp. |

The first authorized identity transaction lazily `create`s version 1; there is no migration or
pre-created production document. Later claims patch under the coordinator `_rev`, advance version,
and replace the nonce in the **same transaction** as the special business write. Malformed state is
an integrity refusal, never repaired implicitly. A transaction conflict requires new occupancy and
coordinator evidence, not a blind retry. The global contention and rejected per-special-lock design
are recorded in [ADR-0011](adr/0011-serialize-special-identities-globally.md).

### `roleCreationReceipt` — the create-request mutex and idempotency tombstone

Deterministic `_id`: **`roleCreate.<sha256(requestId)>`**. It is the global mutex for
`creationRequestId` across *every* role type and target (the weekend lock only serializes one
weekend target), and it outlives the role it minted.

| Field | Type | Notes |
|-------|------|-------|
| `requestId` | string | The **exact** client `creationRequestId`. Equality is checked against this value, never the digest. Immutable. |
| `fingerprint` | string | Canonical create-payload hash. Same id + different fingerprint → `409 idempotency_mismatch`. Immutable. |
| `roleId` | **string** | Pre-generated role id. **Plain string** — the receipt must outlive the role it retired. Immutable. |
| `roleType` | string | `sunday_role` \| `saturday_role` \| `special_role`. |
| `targetIdentity` | string | `<roleType>:<date>`, or `special_role:<date>:<service name>`. Immutable. |
| `state` | string | `committed` \| `role_deleted`. |
| `createdAt`, `updatedAt` | datetime | |

Deleting a receipt-backed role flips `state` to `role_deleted` in the **same** transaction that
deletes the role and vacates the lock. Both states are durable idempotency tombstones: ordinary
cleanup never deletes them, and a retried key returns `409 idempotency_key_retired` rather than
recreating the service. Full replay semantics:
[API_REFERENCE](API_REFERENCE.md#creationrequestid--deterministic-creation-receipts).

---

## `mcpOauthGrant` / `mcpOauthCodeRedemption` — MCP OAuth state

Files: [`documentTypes.ts`](../app/mcp/oauth/documentTypes.ts) (the import-free source of the type
names, `_id` prefixes and field lists — both Sanity schema files import it directly, never mirror
it, controller ruling R10) and [`grantDocument.ts`](../app/mcp/oauth/grantDocument.ts) (the pure
builders every write goes through). Both types are declared **`hidden: true` and `readOnly: true`**
at the schema level and are written **only** by `/api/oauth/token` (grant creation, refresh
rotation) and `scripts/revoke-mcp-grant.mjs` (revocation) — never in Studio, never by any other
script. Full operator runbook: [`docs/MCP.md`](MCP.md).

### `mcpOauthGrant` — one document per authorized connection

`_id`: **`mcpOauthGrant.<uuid>`** — a RANDOM uuid (`newGrantId`), minted fresh for every grant;
unlike the redemption receipt below, nothing about the id is derived from its content.

| Field | Type | Notes |
|-------|------|-------|
| `sub` | string | The authorizing member's `teamMembers` `_id`. |
| `clientHash` | string | `sha256(client_id)` — the RAW client id (a signed DCR token) is never stored. |
| `origin` | string | The canonical origin that issued the grant (`app/mcp/oauth/origin.ts`) — checked against the token's `iss` on every request (R13). |
| `client` | string | Which agent holds the grant: `"claude"`, `"chatgpt"` or `"loopback"`, from the code's redirect URI (`redirectTargetKind`), set once at the code exchange and never changed by a refresh (ADR-0083). Decides whether the five app-only tools are listed (only `"claude"`). Absent on grants made before ADR-0083: read as `"claude"` only on production before `LEGACY_GRANT_CUTOFF`, otherwise `"loopback"` (`effectiveGrantClient`); any other value reads as revoked. The member's TIER is never stored here. |
| `createdAt` | datetime | |
| `lastRefreshAt` | datetime | Absent until the first refresh. |
| `currentRefreshJti` | string | The refresh token's single valid `jti`. A refresh presenting any other `jti` is a reuse and revokes the WHOLE grant (spec O4). |
| `revoked` | boolean | Read back as `true` unless the stored flag is exactly `false` — a missing or malformed document therefore reads as revoked, so deleting one can only ever shut access, never grant it. |
| `revokedAt`, `revokedReason` | datetime, string | Absent until revoked. |

### `mcpOauthCodeRedemption` — the authorization-code replay guard

Deterministic `_id`: **`mcpOauthCode.<sha256 hex of the code's jti>`**. `create()` on this
deterministic id IS the replay guard — a second redemption attempt for the same code is a
document-conflict, refused as `invalid_grant` at the token endpoint, same pattern as
`roleCreationReceipt` above.

| Field | Type | Notes |
|-------|------|-------|
| `redeemedAt` | datetime | The only field besides `_id`/`_type`. |

**Everything in both types is safe to be world-readable** (the dataset answers unauthenticated
published reads): a member id is already public elsewhere in the dataset, and neither a client
hash nor a refresh `jti` is usable without `MCP_OAUTH_SECRET`. See
[AUTH_AND_SECURITY → MCP / OAuth](AUTH_AND_SECURITY.md#mcp--oauth) and
[ADR-0039](adr/0039-mcp-client-registration-is-stateless-dcr.md) for why registration itself
writes nothing at all.

---

## `appAuthGrant` / `appAuthCodeRedemption` — native-app sign-in state (ADR-0091)

Files: [`documentTypes.ts`](../app/appAuth/documentTypes.ts) (import-free names, prefixes and field
lists, imported by both schema files) and [`grantDocument.ts`](../app/appAuth/grantDocument.ts) (the
pure builders). Hidden and read-only in the Studio; written **only** by
[`app/appAuth/grantStore.ts`](../app/appAuth/grantStore.ts), an instance of the protocol shared with
the MCP store ([`app/oauthCore/grantStoreProtocol.ts`](../app/oauthCore/grantStoreProtocol.ts)),
called by the app token and revoke routes and the two «Apps conectadas» revocations. Read (never
written) by «Actividad» through `readAppGrantsForActivity` (N-A1: each member's «último uso de la app»,
revoked grants included, this origin only; it fails closed without the write token).

**`appAuthGrant.<uuid>`** — one per signed-in phone, tablet or computer: `sub` (the member's `_id`),
`clientId` (`backstage-ios` / `backstage-android`), `platform` (`ios` / `android`, derived from the
client; a mismatch reads as revoked), `origin` (the issuing deployment; one deployment never
rotates or lists another's grant), `createdAt`, `lastRefreshAt` (absent until the first refresh),
`currentRefreshJti` (a refresh with any other `jti` revokes the whole grant), `revoked` (`true`
unless exactly `false`), `revokedAt`, `revokedReason` (`app_sign_out`, `member_revoked`,
`admin_revoked`, `refresh_token_reuse`). No token, code, device name or IP. A grant is **live**
while not revoked and `coalesce(lastRefreshAt, createdAt)` is within 90 days; the `/me` list and
the admin revoke-all act on live grants only.

**`appAuthCode.<sha256 of the code's jti>`** (`appAuthCodeRedemption`) — the replay guard,
`redeemedAt` only: `create()` on the deterministic id refuses a second redemption.

**Dotted ids**: every read carries the write token, and the store refuses to run without it (503) —
an untokened read would answer «no record», which reads as revoked and would sign every phone out.
Everything in them is safe to be world-readable: a member id is already public, and a refresh `jti`
is useless without `APP_AUTH_SECRET`. They live in the dataset preview shares with production;
`origin` keeps the deployments apart.

---

## `calendarFeed` — a member's calendar-feed generation (ADR-0057)

One document per member who ever pressed «Generar un enlace nuevo», `_id` `calendarFeed.<memberId>`
(**dotted** — never served untokened; every reader requires `SANITY_API_READ_TOKEN` and fails
closed, because an untokened read answers «absent» = generation 0 and would resurrect revoked
URLs). Fields: `member` (weak reference to `teamMembers`), `generation` (number; absent document =
0), `rotatedAt` (datetime). **Nothing secret:** the feed URL is an HMAC under
`CALENDAR_FEED_SECRET` (Vercel only) over the member id and this counter. One writer:
`POST /api/me/calendar-feed` (`createIfNotExists` + `inc` in one transaction). Hidden, read-only
and protected in Studio. Lives in the dataset `preview` shares with production, so a rotation on
dev also revokes the production link. Not deleted with the member (inert once the member is gone).

## `adminChatUsage` — an admin's monthly assistant spend (ADR-0060)

One document per admin per CDMX month they asked the assistant anything, `_id`
`adminChatUsage.<memberId>.<YYYY-MM>` (**dotted** — every reader requires `SANITY_API_READ_TOKEN`
and fails closed, because an untokened read answers «absent» = nothing spent and would lift the
cap). Fields: `member` (weak reference to `teamMembers`), `month` (`YYYY-MM`), `spentMicroUsd`
(integer, millionths of a dollar, priced by `costMicroUsd` from the API's own token counts),
`questions` (integer), `updatedAt`. One writer: `POST /api/admin/chat`, one transaction of
`createIfNotExists` + `inc`, so two answers finishing together both count. Nothing is stored about
the conversation itself. The cap (`ADMIN_CHAT_MONTHLY_BUDGET_USD`) is compared with this number
before each question; a new month is a new document, so it resets on the 1st. Hidden, read-only
and protected in Studio. Shared with `preview` (same dataset), so questions asked on dev count
toward the same admin's production cap.

## `memberActivity`: what one worship member did in Backstage (MA1, MA2)

File: [`memberActivity.ts`](../sanity/schemas/memberActivity.ts). One document per worship member,
`_id` `memberActivity.<sha256hex(memberId)>` (**dotted**, so private; the hash keeps the id shape
fixed). Fields, each list newest first and capped (the oldest drops):

| Field | Type | Notes |
|-------|------|-------|
| `member` | string | The member `_id`, a plain string (not a reference), so it never blocks a member delete |
| `webDays`, `appDays` | string[] | CDMX days `YYYY-MM-DD` the web / the iPhone was used, unique, 400 each (MA2: a year, for the year-end summary) |
| `views` | object[] | One per service opened, `{_key, role, firstAt, lastAt, web, app}`, newest `lastAt` first, 400. `_key` = the first 12 hex of sha256(role); `role` matches `^[A-Za-z0-9_-]{1,128}$` (no dot) |
| `availabilityChanges` | string[] | Instants of the member's own availability saves that changed their days, 200 |
| `noticeSeenAt` | datetime | When «Entendido» was pressed on «Tu actividad en Backstage»; set once. The notice was removed on 2026-12-15; only iPhone builds installed before then still set it |
| `noticeSeenVersion` | number | MA2: the notice's words dismissed (2 = the avisos line); absent with `noticeSeenAt` set means 1 |
| `noticeReads` | object[] | MA2: `{_key, notice, at}`, the FIRST time each aviso was opened one by one on the iPhone. `notice` is a `memberNotice.<uuid>` id (by regex), `_key` the first 12 hex of sha256(id); newest first, 1000, nothing older than 400 days |
| `noticeMarks` | object[] | MA2: `{_key, origin, through, at}`, each «Marcar todo como leído» (`through` clamped to `at`); 400 per origin, nothing older than 400 days; a repeat within a minute that adds nothing writes nothing |
| `noticeTrackingSince` | object[] | MA2: `{_key, origin, at}`, `_key` = the origin key; when this origin's reads began to be recorded (set once, on any event) |
| `updatedAt` | datetime | The last write |

Instants are the server clock; days are its CDMX day. A repeat that changes nothing writes nothing:
a day already listed for that surface, a view of that service on that surface less than 30 minutes
old, a notice already seen (for that version), an aviso already opened. **One writer:** `app/utils/memberActivityCommit.ts`
(`recordMemberActivity`, and `deleteMemberActivity`, called best-effort by `deleteMember` after the
member's delete commits); `create` when absent, else `patch` under `ifRevisionId`, one re-apply on
a 409. It records only worship members (super-admins included), never an impersonated session, and
an opened role only when it is a published worship role. Readers: `readMemberActivity` (the counts,
`countingSince` = `_createdAt`, and «Movimientos») and `serviceViewsRead.ts` («Visto por servicio»)
with `SANITY_API_READ_TOKEN`; the writer and the notice's GET read with the write-token client. Every
reader checks its token first and fails closed (an untokened read answers «nothing»). Never served
to the member or anyone but admins. Hidden, read-only and protected in Studio. Shared with
`preview` (same dataset), so activity on dev lands on the same record.

## `mcpProposal` — a stored month plan of the connector (MCP P4, ADR-0061, ADR-0062)

One document per `solve_month` that stored a plan, and one per saved version of it (the proposal
editor, ADR-0062, in production since 2026-10-21), `_id` **`mcpProposal.<handle>`**, the handle 26
lowercase Crockford base32 characters (130 random bits) that the connector hands the model.
**Dotted**, so never served untokened. Files:
[`documentTypes.ts`](../app/mcp/monthProposals/documentTypes.ts) (import-free names and fields),
[`proposalDocument.ts`](../app/mcp/monthProposals/proposalDocument.ts) (build, strict parse,
digest, merge), [`proposalStore.ts`](../app/mcp/monthProposals/proposalStore.ts) (the only
writer). Hidden, read-only and protected in Studio. In production since 2026-10-20 (P4).

| Field | Type | Notes |
|-------|------|-------|
| `origin` | string | The canonical origin of the deployment that authenticated the solve. |
| `principal` | string | The super-admin's `teamMembers` `_id` (the grant's `sub`). Apply refuses any other origin or member with the same answer as an unknown handle. |
| `createdAt`, `expiresAt` | datetime | `expiresAt` = `createdAt` + 7 days. |
| `engine` | string | Always `"v3"`. |
| `rulesRev` | string | The stored `solverConfig` `_rev` the plan used; absent = the defaults. Apply refuses when it changed. |
| `months` | string[] | 1 or 2 consecutive `YYYY-MM`. |
| `requestId` | string | The solve's (or the version's own) request id. |
| `parent`, `revision`, `root` | string, number, string | A saved version only: the handle it was made from, its number (2–30) and the lineage's revision-1 handle (which keys the member tokens). A solve's record has none and reads as revision 1. |
| `payload` | string (JSON) | `{ v: 1, entries, drafts, storedServiceIds }`: the frozen eligibility entries apply will PUT (with their rule keys, as the `fairnessMonth` records they become), each draft with its solve-time preflight state, and the horizon's stored role ids at solve. ≤ 1 MB, ≤ 40 drafts. A version's is `v: 2`: the same plus `waivers` (each forced seat's finding key and rule sentence, ≤ 200), `baseline` (the solve's own findings, ≤ 500), `checked` (false = «sin revisar») and `saveId`. The parser pairs them strictly: v1 with no `parent`/`revision`/`root`, v2 with all three. |
| `digest` | string | SHA-256 over every field above in one fixed order. A mismatch reads as no record. |
| `state` | string (JSON) | `{ recordsDone, created: { localId → roleId }, supersededBy? }`, the only mutable field: facts that only grow, written under `ifRevisionId` and merged by union on a conflict (≤ 3 retries). `supersededBy` is the version that replaced this record, written once, in the same transaction that creates that version, and kept by every later merge. |

Writes: `create` at solve (never `createOrReplace`), a version's `create` together with its base's `supersededBy` patch in one transaction, the `state` patch at apply, and a sweep
after each solve and after an apply's confirm (not on its refusals) that deletes up to 25 records more than 24 h past their expiry. Nothing reads
it but `apply_schedule` and the editor's three tools, and nothing in it is ever returned to the
model (members cross the wire as tokens, never ids).

## `homeSettings` — Inicio's team photo (ADR-0070)

ONE hand-authored document with the FIXED id `homeSettings` — a singleton pane in
`sanity/structure.ts` (`S.document().documentId('homeSettings')`), and the global «Create» menu
does not offer the type (`sanity.config.ts`), so a second document cannot exist to be picked at
random. Fields: `heroPhoto` (image with hotspot and crop) and `heroAlt` (string).
`app/(client)/page.tsx` reads `*[_id == "homeSettings"][0]` in its weekend query, through the
PUBLISHED perspective — the admin has to press Publish, a saved draft shows nothing — and paints the
photo behind the greeting (`heroPhotoSrc`/`heroPhotoPosition`, `app/utils/homeHero.ts`: JPEG
≤ 1800 px, the crop as a `rect`, the hotspot as `object-position` inside it). Absent, or without a
photo, the band is text only — the designed fallback. Not a member-content type (no `published`
field of its own), not protected (it is meant to be edited), shared with `preview` like everything
else.

---

## `solverConfig` — the shared planner rule set (singleton)

One document, at `_id: "solverConfig.rules"` from R1 of ADR-0095 (its rules name members, so it
lives under a dotted id, readable only with a token), or at the legacy `_id: "solverConfig"` until the
migration route moves it ([`solverConfig.ts`](../sanity/schemas/solverConfig.ts)). Every reader picks
`*[_id in ["solverConfig.rules", "solverConfig"]] | order((_id == "solverConfig.rules") desc)[0]`
(`solverConfigPickGroq()` in `solverConfigWriteRequest.ts`; the dotted one wins when both exist; the comparison stays in parentheses, because the Content Lake refuses `order(_id == "…" desc)` although groq-js parses it) and
every writer writes to the `_id` that read returned, under its `_rev`. The seed refuses when either id
exists and creates only `solverConfig.rules`. It holds the rules the planner
enforces — the pools (`sundayLeads`, `saturdayLeads`, `support`), `restrictions[]` (with nested
`weekExclusions[]` and `caps[]`), `conflicts[]`, `presence[]` and the optional `instrumentRules[]` — plus
`updatedAt` / `updatedBy`.
Shape mirrors `SolverConfig` in `app/components/admin/plannerModel.ts`.

The `_id` is fixed and deterministic because two rules depend on there being exactly one document:

- **`app/api/admin/solver-config` may only UPDATE it, never create it.** A POST against an absent
  document is `404 not_found`. Otherwise the first save from a browser holding no rules would mint
  the shared document out of the client's built-in defaults.
- **`scripts/seed-solver-config.ts` is the only writer that may create it, and it refuses if the
  document already exists**, printing a diff instead of overwriting.

Every array-of-object item carries a `_key` **equal to the rule's own `id`** — the `id` the UI's
`uid()` already assigned, not a second identifier. Minting happens in
[`app/utils/solverConfigWriteRequest.ts`](../app/utils/solverConfigWriteRequest.ts), which both the
route and the seed script go through so the two cannot drift.

**«Mes por medio» (`restrictions[].sundayCadence`, solver v3 C3).** Absent means «Normal»;
`"alternate"` means «Mes por medio»; nothing else is ever stored — never `null`, never `"normal"`,
so a document with no cadence is byte-identical to what pre-C3 code wrote, and no migration exists.
It is the setting only, keyed by the restriction's `person` like every rule; the cadence STATE is
never stored. v2 ignores it: `v2View` (`plannerModel.ts`) removes it, and every restriction that
carried only it, wherever v2 reads restriction persons. It resolves to a member id only through
`app/utils/sundayCadence.ts` (exactly one worship member, or a named refusal).

**Instrument rules (`instrumentRules[]`, ADR-0103).** One item per (instrument, weekend day): how many
people Auto seats there (`seats`, 1–4), who goes `first` and who `never` plays it that day. The two solvers
never read it; `instrumentFill.ts` and `ruleEnforcement.ts` do. An absent field stays absent on every save, so
a document without rules keeps its bytes; removing the last one writes `[]`. A second item for the same
instrument and day, or a person in both lists, is refused by the parser. Its people
are member ids in id mode, like every rule person (ADR-0092).

**The config version guard.** The POST replaces the whole document and the reader keeps only the
fields it knows, so a client that predates a field would read it away and erase it on its next
save. Every save therefore carries `configVersion`, and the route refuses anything but exactly
`SOLVER_CONFIG_VERSION` (3 since ADR-0103) with `400 invalid_request` after auth and the body's JSON/shape check,
before the stored document is read or `config` is parsed; GET and POST echo the version. **Bump
rule:** a change that adds a field, or an allowed value, that an older client would drop or rewrite
bumps `SOLVER_CONFIG_VERSION` in the same change —
`solverConfigVersion.test.ts` pins the key set at every level and the accepted values of
`sundayCadence`, `fairness` and cap `op`.

**One exact count per person per role (parent A38).** A save holding two `==` caps whose roles
(`rolesOfPattern`) intersect, for one `person` text (case-insensitive, trimmed) — on one
restriction or across two — is refused at the later cap
(`restrictions[i].caps[j]:exact_overlap`), by `exactCapOverlaps`, which the rule form and panel
also run. Two spellings of one member are refused by v3's build, by member id (C2).

**Any other writer of rule values** reads through `solverConfigFromDocument`, changes only its
paths, runs `parseSolverConfigWrite` and writes only what `solverConfigFields` produced, under
`ifRevisionId` (and with `configVersion` if it POSTs) — never an `insert`/`append` of caps or
restrictions around the parser. The member DELETE's pool-array patch and the rule-name repair
script's single-`person` patch are the only targeted writers. See
[ADR-0049](adr/0049-mes-por-medio-is-a-restriction-setting-behind-a-version-guard.md).

Hidden and read-only in the Studio, **and** in `PROTECTED_STUDIO_TYPES` / `INTERNAL_STUDIO_TYPES`.
`hidden` only removes the affordance and `readOnly` only freezes the form, so a hand-typed
`/studio/structure/...` or intent URL still offered `delete`, `duplicate`, `restore` and
`unpublish` — a second write path around the `_rev`-checked route. `document.actions` is what
applies however the pane was reached, and it applies only to a governed type. Unlike
`notificationOutbox` nothing here is prunable by hand: its inspection pane is for diagnosis only.

**Status:** LIVE. Seeded to production 2026-08-02 from the rules captured out of the one
browser that held them (they differed from the shipped defaults in two material ways — three
deleted restrictions and three non-empty pools), and authoritative since the cutover. The
browser key `owt_solver_config_v3` is no longer read or written; the stale values still in
admins' browsers are inert. **The solver's fairness history is no longer per-browser:** since the
MCP P2 cutover (2026-09-28) the planner derives it from the stored weekend services — and since
2026-09-30 Auto sends none of it to the solver (`SOLVER_SENDS_HISTORY = false`, ADR-0046); with the
switch back on it is derived at solve time, so every admin solves against the same history
([ADR-0042](adr/0042-the-fairness-history-is-derived-from-stored-services.md), which amends
[ADR-0010](adr/0010-specials-fill-locally-not-in-the-solver.md)). The browser key
`owt_solver_history_v2` is still **written** on every confirm — only as the rollback target,
until the dual-write is removed — and never read; the values in admins' browsers are inert.

**Reading it from the client:** `useSolverConfig` (`app/components/admin/useSolverConfig.ts`),
mounted once by `ServicesPanel`, which threads the one controller to `MonthGenerator` for both
create-planning and stored-service month editing. Its four states — `loading` / `error` /
`absent` / `ready` — are the reason
a failed read cannot be mistaken for an empty document: only `ready` carries the `_rev` a save
needs, and only an enforceable state enables mutable grid operations
(`app/components/admin/solverConfigSource.ts`).

---

## `fairnessMonth` — the monthly eligibility record (solver v3)

One document per calendar month at `_id: "fairnessMonth.YYYY-MM"`
([`fairnessMonth.ts`](../sanity/schemas/fairnessMonth.ts); spec
`docs/superpowers/specs/2026-10-05-solver-v3-c2-ledger-and-record-design.md`, REC-1 … REC-9;
[ADR-0050](adr/0050-the-fairness-balance-is-measured-against-recorded-eligibility.md)). The id is
**dotted on purpose**: Sanity never serves an id containing a dot to an unauthenticated read, and
the record holds members' unavailable dates. Every reader must therefore carry
`SANITY_API_READ_TOKEN` — without it a read answers «no record» with no error — and the ledger
reader and the write executor refuse to read without it.

| Field | Meaning |
|---|---|
| `schemaVersion` | `1` |
| `month` | `YYYY-MM`, equal to the id's month |
| `source` | `auto` (Auto's confirm, C6), `manual` («Registrar»), `reconstructed` (C4's script) |
| `engine`, `environment` | `v2`/`v3`; `production`/`preview`/`local` — server-stamped |
| `recordedAt`, `recordedBy` | the server clock; the session's effective member id, or the script's marker |
| `contentHash` | `sha256:` + hex over the canonical content (REC-6); a record is *intact* iff it recomputes |
| `people[]` | `fairnessPerson`: `member` (weak reference), `name` (display only), `roles` (`sunLead`, `satLead`, `sunBgv`, `satBgv`, `sunChoir`, `satChoir`: `in`/`out`/`exact`), `exactRules[]`, `sundayCadence?` (`"alternate"`), `exempt`, `blocks[]` |
| `presence[]` | `fairnessPresence`: `ruleKey`, `roles`, `members` (ids), `exclusive` |

It never stores seats, shares, balances, the cadence state, rule strings or names inside
`presence`; seats are read from the role documents. **Written only** by the write executor in
[`fairnessMonthWriteRequest.ts`](../app/utils/fairnessMonthWriteRequest.ts) — through
`PUT /api/admin/fairness/months` (engine v3 only) or C4's consented reconstruction script — which
mints every `_key`, the hash and the stamps; Studio governs it read-only like `solverConfig`.

---

## `ministryEvent` — a Jóvenes meeting (ADR-0081)

One document per meeting of a leveled ministry (today Jóvenes): the Saturday roster, a group's own
meeting, or a joint meeting of two or three groups
([`ministryEvent.ts`](../sanity/schemas/ministryEvent.ts); plan
`docs/superpowers/plans/2026-10-30-jovenes-events-access.md`). The id is
**`ministryEvent.<uuid>`, dotted on purpose**: the dataset answers anyone without a token, and the
groups must stay closed to each other («No me gustaría que los pastores de Emprendedores vean el
calendario de los de Otro Nivel», Frank). Read **only** through
[`ministryEventReads.ts`](../app/utils/ministryEventReads.ts), which throws without
`SANITY_API_READ_TOKEN`, carries the id prefix in every query and passes the reader's groups as a
PARAMETER; `ministryEventCoverage.test.ts` fails on any other file that names the type, and
`ministryEventReads.test.ts` runs the real GROQ on `groq-js` over a people × events matrix. Written
only by [`ministryEventCommit.ts`](../app/utils/ministryEventCommit.ts), called by the
`/api/ministries/[ministry]/events*` routes (API_REFERENCE «Jóvenes meetings»): a fresh access read,
the stored revision authorized and written under `ifRevisionId`, weak references, a client create
token for the id. The routes that write a client-supplied id of another type (the song DELETE, the
member PATCH/DELETE, photo and set-password) answer 404 for it (W9, `typePin.ts`), so nothing else
writes an event.

| Field | Meaning |
|---|---|
| `ministry` | `"jovenes"` — an id in `LEVELED_MINISTRY_IDS` |
| `audience` | **Decides who reads it, read CLOSED.** `{ kind: "ministry" }` = every member of the ministry; `{ kind: "groups", groups: [id…] }` = members of at least one of those groups. Absent, malformed, an unknown `kind` or no valid group = no member's (admins still see it, to repair it). |
| `kind` | `saturday` / `ministry` / `group` / `joint` — display only, never read for access |
| `date` | `YYYY-MM-DD`, rendered at local noon |
| `time`, `arrival` | `HH:mm`, display only |
| `title`, `notes` | free text |
| `place` | one line, ≤120 — where it happens («Oasis Tlalpan»), display only (2026-11-10) |
| `seats[]` | `ministryEventSeat`: `role` (`encargado` / `apoyo` / `comparte`), and EITHER `member` (**weak** reference) OR `name` (one line, ≤60: someone without an account, or the hosting group — text, never validated, never «Tú», no program right; 2026-11-10), never both |
| `program[]` | `ministryEventProgramLine`: `label`, `member?` (weak), `note?` (≤300). A **free line** may also carry `others` (2026-12-10): up to 5 more weak member references, keyed by member id, each person once; `member` is always the first person, so a reader that knows one person per line still shows someone. A **part line** (ADR-0089) also carries `part` (`oracion` / `dinamica1` / `dinamica2` / `platica` — `app/utils/ministryParts.ts` is the one table), and may carry `member2` (weak; a dinámica's second responsable), `music` (`track` / `alabanza`; Oración and Plática) and `helpers` (one line ≤120, «Jóvenes que apoyan»; a dinámica). Its `label` is the table's, its `note` is the description its responsable writes, and there is at most one line per part. Plática's line never holds a person: its people are the `comparte` seats. «Alabanza» is not stored: it is that date's published Saturday setlist (`jovenesWorshipSet.ts`). |
| `programOrder[]` | strings (ADR-0104): the program's steps, first to last, when somebody gave it an order: `part-alabanza`, `part-oracion`, `part-dinamica1`, `part-dinamica2`, `part-platica`, or a free line's `_key`. Absent: Alabanza, the parts, the free lines. Read only through `orderSteps` (`app/utils/programOrder.ts`); written only by the program PATCH and kept in step by the meeting PATCH |
| `published` | boolean, written on every create; members read `published == true` only |
| `createdBy` | weak reference to the creator, written once at create (a joint meeting is edited only by its creator and the admins) |

Who reads what (`readMinistryEvents`, `mayRead` — the same rule twice, held equal by the test):
a pastor reads published meetings whose audience is the ministry or includes one of their groups;
in editor mode a leader also reads the drafts that include a group they lead, and a Jóvenes admin
or the super-admin reads every meeting of the ministry. Inactive people and non-members read
nothing, with no query at all. Every member reference is stored **weak** so removing a pastor never
fails on an old meeting; a dangling seat reads as «Sin asignar». Studio shows the type read-only.

---

## `tag`, `author` — Taxonomies

- **`tag`** ([`tag.ts`](../sanity/schemas/tag.ts)): `{ name, slug }`. Referenced by `post.tags[]`.
- **`author`** ([`author.ts`](../sanity/schemas/author.ts)): `{ name, slug }`. Referenced by
  `post.authors[]`. Author docs power the Artista filter on `/biblioteca` (R1 folded the
  standalone `/author`, `/author/[slug]` index pages into it, `?author=:slug`-addressable).
  Created idempotently by slug via `/api/content/authors`.

---

## `loginEvent` — Auth audit log

File: [`loginEvent.ts`](../sanity/schemas/loginEvent.ts). Never edited; deleted only with its person. `{ member → teamMembers,
email, provider, timestamp }`. Created programmatically by the app on every
sign-in (never through the Studio UI). New events have a private dotted id (`loginEvent.<uuid>`,
minted by `buildLoginEventDocument` in `app/utils/srVerificationLoginEvent.ts`), so they are never
served without a token; readers use `SANITY_API_READ_TOKEN`. Powers «Actividad» (`readMemberActivity`, behind `/api/admin/login-events` and the iPhone's
`/api/app/v1/admin/activity`; N-A1), which fails closed (`500 activity_unavailable` / 503) without that
token, without `SANITY_WRITE_TOKEN` (the grant read), without a canonical origin, or on any failed read. The same read takes each member's «último uso de la app» from their app grants on this origin
(`lastRefreshAt`, else `createdAt`); an app sign-in itself already wrote a `loginEvent`. Studio governs it delete-only through `app/utils/studioProtection.ts` and `readOnly: true` on
the schema (see [Studio](#studio)). `member` is a STRONG reference, so a person with sign-ins cannot be
deleted under them: `deleteMember` («Eliminar» in Personas, web and iPhone) deletes the person's sign-ins in the
SAME transaction as the person, through `addMemberLoginEventsDelete`
([`loginEventCommit.ts`](../app/utils/loginEventCommit.ts), the only runtime deleter), so a delete refused by real
history keeps them. The strong references that do refuse it: role documents, `setlistProposal`, `serviceThread`
and `kidsPair`.

---

## `serverError` — a production error, counted (ADR-0099)

`serverError.<fingerprint>` (dotted: private), one per distinct error: `message` (emails, links and
long ids already removed), `route` (empty for a logged one), `count`, `firstAt`, `lastAt`, `notifiedAt`,
`countAtNotice` (the last mail) and `attempts` (tries since). Written only by `app/utils/serverErrorCapture.ts` and
`serverErrorSweep.ts`, which deletes it 60 days after `lastAt`. Hidden and read-only in the Studio.

---

## `signInAttempts` — the sign-in counters (ADR-0108)

A fixed set of at most 640 documents, reused for ever, never deleted (dotted: private):
`signInAttempts.net-<0-255>-<0|1>` (`window`, `failed`, `pending`: one 15-minute window of a share of the
networks) and `signInAttempts.none-<0-127>` (`count`, `windowStart`: tries at emails nobody has). No address, no
email, no member. Written only by `app/utils/signInLimit.ts`. Hidden and read-only in the Studio.

---

## Inline object types (get a `_type` when written)

| `_type` | Shape | Used in |
|---------|-------|---------|
| `setlist_song` | `{ song→post, play_key, medley_tag, leads }` | `featuredSongs`, `saturdarSongs`, `special_role` — `leads` (1–2 keyed references → `teamMembers`) only appears on a worship night's own song items, drawn from the set's `Lead` when written (ADR-0036) |
| `proposal_song` | same shape | `setlistProposal.songs` |
| `instrument_slot` | `{ instrument, person→teamMembers }` | all role docs |
| `foh_slot` | `{ role, person→teamMembers }` | all role docs |
| `chord_chart` | `{ key, content }` | `post.chords` |
| `chordsPDF` | `{ title, key, chordsPDF (file) }` | `post.chordsPDF` |
| `audioTrack` | `{ title, tone, audioFile (file) }` | `post.audioTracks` |
| `tutorial` | `{ title, url }` | `post.tutorials2` |
| `referenceLink` | `{ label, url }` | `post.referenceLinks` |
| `contributor` | `{ person→teamMembers }` | `setlistProposal.contributors` |
| `solverRestriction` | `{ id, person, excludedPatterns[], fairness, fairnessSlack, weekExclusions[], caps[], sundayCadence? }` — `sundayCadence` is `"alternate"` («Mes por medio») or absent («Normal») | `solverConfig.restrictions` |
| `solverWeekExclusion` | `{ id, week, pattern }` | `solverConfig.restrictions[].weekExclusions` |
| `solverCap` | `{ id, pattern, op, value, relative, relOffset }` | `solverConfig.restrictions[].caps` |
| `solverConflict` | `{ id, personA, personB, pattern }` | `solverConfig.conflicts` |
| `solverPresence` | `{ id, persons[], pattern }` | `solverConfig.presence` |
| `solverInstrumentRule` | `{ id, instrument, day: "Sun" \| "Sat", seats 1–4, first[], never[] }` | `solverConfig.instrumentRules` |
| `fairnessPerson` | `{ member (weak ref), name, roles{six}, exactRules[], sundayCadence?, exempt, blocks[] }` — `_key` = `p` + 24 hex of SHA-256(member id) | `fairnessMonth.people` |
| `fairnessExactRule` | `{ roles[], count }` — `_key` = `x` + 24 hex of SHA-256(canonical role list) | `fairnessMonth.people[].exactRules` |
| `fairnessBlock` | `{ date, unavailable, excludedRoles[] }` — `_key` = `d` + YYYYMMDD | `fairnessMonth.people[].blocks` |
| `fairnessPresence` | `{ ruleKey, roles[], members[], exclusive }` — `_key` = `r` + 24 hex of SHA-256(ruleKey) | `fairnessMonth.presence` |

**Every array-of-object write must include a unique `_key` per item and the correct `_type`.**
The API routes generate keys with `Math.random().toString(36).slice(2,9)` and attach the right
`_type` (`instrument_slot`, `foh_slot`, `reference` for reference arrays, etc.).

---

## Draft/publish gating

The `published` boolean lives on the three **role docs** (`sunday_role`/`saturday_role`/
`special_role`, `initialValue: true`) and on **`kidsSchedule`** — where it is written by the
schedules route, defaults to `false`, and is read with a **stricter operator**. The two spellings
are not interchangeable; see "Kids gates on `published == true`" below. The pattern:

- **Member-facing GROQ filters `published != false`.** The `!= false` form treats a **missing**
  `published` as published ("grandfathered"), while explicit `false` is a draft. Used in
  `app/(client)/page.tsx`, `schedule/page.tsx`, `api/song/[id]/route.ts`, and more (9 files under `app/`).
  **Enforced, not just documented:** [`draftGatingCoverage.test.ts`](../app/utils/__tests__/draftGatingCoverage.test.ts)
  scans every `*[…]` filter group in `app/**` — and, separately, every bare filter-predicate
  string such as the one `assignedMemberRefsQuery()` takes — and fails on one that selects a role
  type without the filter. The scan is inverted (everything is checked unless exempt), so a new
  member-facing surface is covered by default; see the file's header for the two shapes it still
  cannot see. `MAY_SEE_DRAFTS` there holds the two reads that
  legitimately see drafts (`api/admin/**`, manager-gated; and `serviceReadQueries.ts`, the
  admin/write read model), each with its reason. **Do not add a member-facing query to either.**
- **Setlists have no flag**, so [`app/utils/draftGating.ts`](../app/utils/draftGating.ts)
  `publishedSetlist(role, setlist)` returns the setlist only when the (already
  `published != false`-filtered) role exists — otherwise a draft service would leak its song
  list before publish.
- **Transitions:** [`app/utils/publishTransitions.ts`](../app/utils/publishTransitions.ts)
  `computePublishTransitions(current, target)` returns `{ toPatch, toNotify }`. Only a genuine
  `false → published` transition triggers notifications.
- **New docs default to draft:** `/api/admin/roles` sets `published: body.published === true`.

### Kids gates on `published == true` — a different operator, on purpose

`kidsSchedule` is **minted with the field** by `PUT /api/kids/schedules` (`published: false`), so a
document without it is a bug rather than a legacy row. The worship `!= false` spelling exists to
grandfather documents that predate the field, and applied here it would wave that bug through —
so kids reads use `published == true`. `draftGatingCoverage.test.ts` scans `kidsSchedule`
separately for exactly this spelling; the two exemption maps beside it (`KIDS_MAY_SEE_DRAFTS`,
keyed by file, and `KIDS_LABELS_MAY_SEE_DRAFTS`, keyed by file **and** projection name) hold the
editor-side reads.

The gate is not only about visibility. Two reads feed the **fairness clock** — the generator's
history in `api/kids/generate` and the `"history"` projection on the planner page — and both filter
`published == true` because an unpublished Sunday is a proposal nobody was asked to serve
([ADR-0022](adr/0022-unpublished-kids-sundays-do-not-count-as-served.md)). `KidsPlanner` re-applies
the same filter client-side, which is **not** redundant: `loadMonth` refills that state from the
editor's endpoint, which returns drafts by design.

Deliberately ungated, both editor-side: the `"schedules"` projection on the planner page, and all of
`api/kids/schedules` — the month being edited and its writer, which must read a draft to publish it.

### Canonical vs member-visible — two different gates

The `published` field above is an **application** flag. Sanity's own draft mechanism
(`drafts.*` documents, created by Studio edits) is a **separate** layer. Never conflate them:

| Term | Definition |
|------|------------|
| **canonical** | a non-`drafts.*` document, as returned by the **published perspective** — *regardless of the app's `published` field value* |
| **member-visible** | canonical **and** passing the app-level `published != false` gate above |

So a service saved as an app-level draft (`published: false`) is still **canonical**: it exists
once, at one target, and counts as one. **Canonical counts, duplicate detection, and target
grouping never apply the app-level gate** — publish state is reported alongside
(`memberVisibleCount`), never folded in.

Why the distinction had to be made explicit: `sanity/lib/client.ts` sets no `perspective`, and
the default for this repo's `apiVersion` (`2024-07-23`, pre-`2025-02-19`) is **`raw`** — so
`drafts.*` overlays previously leaked into member-facing reads. See
[Sanity client setup](#sanity-client-setup) and
[ARCHITECTURE §8](ARCHITECTURE.md#8-canonical-operational-reads).

---

## Canonical target keys & content state

The pure, I/O-free rules that turn stored documents into a trustworthy read live in
[`app/utils/serviceReadModel.ts`](../app/utils/serviceReadModel.ts) (validation/grouping) and
[`app/utils/serviceReadSelect.ts`](../app/utils/serviceReadSelect.ts) (selection). They encode
the role/setlist split described above.

**Target keys** — what "the same service" means when documents are paired by `week`, not by ref:

| Kind | Key |
|------|-----|
| `sunday_role` / `saturday_role` | `<type>:<week>` |
| `special_role` | its own `_id` (it *is* the target) |
| Sunday / Saturday setlist | `featuredSongs:<week>` / `saturdarSongs:<week>` |
| `special_role` songs | the role `_id` (songs are embedded) |
| Proposal | `sunday:<date>` / `saturday:<date>` / `special:<service_ref>` |

Cardinality at a target is `none` (0) / `single` (1) / `duplicate` (>1); a relevant `drafts.*`
overlay makes the public-facing state **`draft_conflict`**.

**Deterministic ids derived from those keys** — every one of these is computed, never stored as a
free choice, so two writers racing for the same thing collide on the same document id:

| Document | Deterministic `_id` |
|----------|---------------------|
| Sunday / Saturday setlist | `featuredSongs.<week>` / `saturdarSongs.<week>` |
| Shared proposal | `setlistProposal.<roleId>` |
| Weekend target lock | `roleTarget.<roleType>.<date>` |
| Creation receipt | `roleCreate.<sha256(creationRequestId)>` |

Role documents themselves keep random ids — their uniqueness at a target is enforced by the lock and
the canonical grouping, not by the id.

**`setlistContentState(songs)`** → `empty` / `incomplete` / `ready` / `invalid`:
- `empty` — zero songs; `incomplete` — a well-formed row with a blank `play_key`;
- `ready` — every row well-formed, resolvable, and carrying a `play_key`;
- **`invalid`** — malformed structure, missing/duplicate `_key`, or a missing/**dangling** song
  reference. Malformed data is **`invalid`, never ordinary `incomplete`.**

**Role validity** is checked across all five seat paths (§ above): each seat must be an array of
well-formed items with unique `_key`s and the right `_type` (`reference` / `instrument_slot` /
`foh_slot`) — a missing or non-array seat is invalid, an empty array is valid-with-zero.
`resolveMembers()` then reports refs with no canonical `teamMembers` document as **dangling**
(never dropped, never treated as empty). Proposals are validated the same way and indexed twice
(by `service_ref` and by target key), so a grouping conflict is visible in either dimension.

**Selection fails closed.** `pickUnique()` returns the document only when the canonical group
holds exactly one — a duplicate target yields **nothing**, never an arbitrary `[0]`.
`indexUniqueByKey()` omits any key claimed twice; `canonicalizePlayHistory()` contributes no
rows for an ambiguous target (so play history is never double-counted); `serviceDayKey()`
returns `null` for a malformed stored date so the row is dropped as an integrity issue instead
of reaching `.slice()` / `new Date()` / a `localeCompare` sort.

---

## Medley grouping

`setlist_song` / `proposal_song` carry a hidden `medley_tag`. **Consecutive** songs sharing the
same non-empty tag render as one grouped medley. Managed by
[`app/utils/medley.ts`](../app/utils/medley.ts):
- `buildRuns(items)` groups a flat list into single/medley "runs" (positional — adjacency
  matters).
- `normalizeMedleyTags(items, newTag)` re-derives tags after reorder/remove: runs of length ≥2
  get a fresh unique tag; orphaned singles are cleared. Call it after any order/membership change.

---

## Sanity client setup

- **[`sanity/env.ts`](../sanity/env.ts)** (one level above `lib/`) — `projectId`/`dataset`
  (asserted, throw if missing), `apiVersion` (default `2024-07-23`). The three `lib/` clients
  import it as `'../env'`.

The clients live in [`sanity/lib/`](../sanity/lib/):
- **`client.ts`** — anonymous read client, `useCdn: false` (ISR pages must read live after
  `revalidatePath`; no token).
- **`serverClient.ts`** — `serverClient` (read token `SANITY_API_READ_TOKEN`, for server
  components + auth callbacks) and `writeClient` (write token `SANITY_WRITE_TOKEN`, admin
  mutations only). Both `useCdn: false`.
- **`operationalClient.ts`** — `server-only`. Two explicitly-perspectived clients:
  - **`operationalClient`** (`perspective: "published"`, `useCdn: false`) — the **only** runtime
    read source for the six protected types (`sunday_role`, `saturday_role`, `special_role`,
    `featuredSongs`, `saturdarSongs`, `setlistProposal`). The read token is optional: it widens
    document access, never the perspective.
  - **`rawIntegrityClient`** (`perspective: "raw"`, tokened) — exists **solely to inventory
    `drafts.*` documents as integrity evidence**; never a runtime content source. Its queries
    are scoped with `_id in path("drafts.**")`.
- **`image.ts`** — `@sanity/image-url`. `urlFor(source)` and `urlForImage(source)` (the latter
  adds `.auto('format').fit('max')`).

> **Perspective is the load-bearing setting.** `client.ts` / `serverClient.ts` set **no**
> `perspective`, and the default for `apiVersion` `2024-07-23` (pre-`2025-02-19`) is **`raw`** —
> unpublished Studio drafts were overlaid onto member reads. That is why the protected types now
> read through `operationalClient` only, and why a static audit
> ([`app/utils/protectedReadAudit.ts`](../app/utils/protectedReadAudit.ts)) fails any new query
> site that bypasses it without an exact `file + operation` exemption.
> → [ARCHITECTURE §8](ARCHITECTURE.md#8-canonical-operational-reads).

## GROQ conventions

There is **no central query module** — GROQ lives inline in pages/routes as template strings,
often with per-file reusable fragments (`SONG_PROJ`, `SETLIST_SONGS`, `ROLE_FIELDS`, etc.).
Rules of thumb:
- Always use bound `$params`; never interpolate user input (the only two audited exceptions are
  the trusted `roleFilter` and opaque FCM tokens).
- **Protected types read through `operationalClient`**, ideally via the bound query builders in
  [`app/utils/serviceReadQueries.ts`](../app/utils/serviceReadQueries.ts) (they return
  `{ query, params }` and share the canonical projections). A `serviceReadQueries` helper
  executed by a *non*-canonical client is exactly the bypass the audit catches.
- Member-facing reads: filter `published != false` (the *member-visible* gate — canonical
  grouping and counts must not use it).
- "Who serves?": reuse `assignedMemberRefsQuery()`.
- Recent plays / song history: `*[_type in ["featuredSongs","saturdarSongs"] && references($id)] | order(week desc)`,
  then collapse with `canonicalizePlayHistory()` so a duplicate target can't double-count a play.

## Studio

`sanity.config.ts` mounts the Studio at `basePath: '/studio'` with `structureTool()` +
`visionTool()` (GROQ playground). It's embedded at
[`app/(admin)/studio/[[...tool]]/page.tsx`](../app/(admin)/studio/[[...tool]]/page.tsx) via
`NextStudio`, and access is restricted to `admin`/`super-admin` by `proxy.ts`. Schema changes
require a Studio deploy to appear in the Studio UI (the app reads/writes via GROQ regardless).

### Protected types in the Studio — read-only, no mutating path

The Studio is a *second* writer into the same dataset, so it would otherwise bypass every guard in
[API_REFERENCE → the protected mutation contract](API_REFERENCE.md#the-protected-mutation-contract).
**Twenty-two** types are closed to it — the six protected service types, the thirteen internal
types (`notificationOutbox` keeps `delete` alone, so an operator can prune a stray entry), the two
Oasis Kids types, whose writer is the app (`/api/kids/pairs`, `/api/kids/schedules`), **plus**
`serviceThread`, written by its four routes (ADR-0073) and the proposal approval's post-commit
copy of the leads' pastor's message (ADR-0087):

`sunday_role`, `saturday_role`, `special_role`, `featuredSongs`, `saturdarSongs`, `setlistProposal`,
`roleTargetLock`, `roleCreationReceipt`, `notificationOutbox`, `specialIdentityCoordinator`,
`solverConfig`, `fairnessMonth`, `kidsPair`, `kidsSchedule`, `mcpOauthGrant`, `mcpOauthCodeRedemption`,
`calendarFeed`, `adminChatUsage`, `mcpProposal`, `serviceThread`, `availabilityConflict`,
`ministryEvent`, `appAuthGrant`, `appAuthCodeRedemption`, `memberActivity` (MA1, «Actividad de
miembros (solo lectura)»).

`calendarFeed` and `adminChatUsage` are per-member counters, and `mcpProposal` a stored month plan (see their sections above). `mcpOauthGrant` and
`mcpOauthCodeRedemption` hold OAuth state for the MCP connector (P0 auth): `mcpOauthGrant` is one document per
authorized connection (member id, a HASH of the client id, origin, timestamps, the current refresh
`jti`, the revocation flag); `mcpOauthCodeRedemption` is a replay guard, `redeemedAt` only, keyed by
the hashed authorization-code `jti`. Both are hidden, read-only, and never authored by hand — see
[`app/mcp/oauth/documentTypes.ts`](../app/mcp/oauth/documentTypes.ts). Everything in them is safe to
be world-readable (the dataset answers unauthenticated published reads): a member id is already
public, and neither a refresh `jti` nor a client hash is usable without the signing secret.

The kids pair is protected but **not** internal: unlike the coordination types it is a
human-meaningful document, so it stays visible (read-only) rather than `hidden: true`. What
protection buys there is the create affordance — a Studio-created `kidsSchedule` gets a RANDOM
`_id` instead of `kidsSchedule-<YYYY-MM-DD>`, forking a Sunday that already exists.

Since R1 of ADR-0095 a new pair is created as `kidsPair.<randomUUID()>` (`createKidsPair`), because a pair
holds a free-text name and two member ids and a root id would be world-readable. The native Kids door
accepts `^(?:kidsPair\.)?[A-Za-z0-9_-]{1,200}$` and still refuses `drafts.`/`versions.` ids. Kids Sunday
documents keep their `kidsSchedule-<date>` ids and stay public like the worship schedules.

The rules are pure and unit-tested in
[`app/utils/studioProtection.ts`](../app/utils/studioProtection.ts) (`PROTECTED_STUDIO_TYPES`,
`studioCapability()`), and wired in `sanity.config.ts` + [`sanity/structure.ts`](../sanity/structure.ts)
through **four Sanity v5 mechanisms**:

1. **`document.actions` → `[]`** — every action is filtered out for a protected type, built-in or
   plugin, including `delete`, `duplicate`, `publish`, `unpublish`, `discardChanges`,
   `discardVersion`, `unpublishVersion`, `restore`, `schedule`, and the Canvas trio
   (`linkToCanvas` / `editInCanvas` / `unlinkFromCanvas`). An action with no identifier is dropped
   too — **fail closed**. This is what closes the direct-URL path.
2. **`document.newDocumentOptions`** — protected types are removed from every create affordance.
3. **schema `readOnly: true`** on the document type — the whole form is non-editable.
4. **`structureTool({structure})`** — protected types are removed from the default document-type list
   and re-offered under a read-only group *"Servicios (solo lectura)"*, so an operator can still
   inspect, diff, and read history. Read-only capabilities (`read`, `inspect`, `history`, `preview`,
   `structure-list`) stay allowed on purpose; any unknown capability on a protected type is denied.

The internal types are additionally `hidden: true`, and the internal *fields*
(`creationReceiptId`, `creationFingerprint`, the lock/receipt bodies, `approval_receipt`,
`last_transition`, and the special coordinator body) are `hidden` + `readOnly` individually.

> **⚠️ `__experimental_actions` is NOT the mechanism.** It was removed in Sanity v5 and is **inert**
> — a test asserts no protected schema file contains it. Do not "fix" protection by adding it.

**Deploy note:** the Studio protection lives in app code and is active as soon as the app deploys,
but internal schema *types* only appear in a deployed Studio after a Sanity schema deploy — see
[DEVELOPMENT.md](DEVELOPMENT.md).
