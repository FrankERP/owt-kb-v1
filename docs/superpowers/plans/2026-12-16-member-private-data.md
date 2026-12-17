# Members' profiles move to hidden documents (plan)

**Status:** approved (two consecutive APPROVED reviews); R1 implemented in PR #340 (not released yet), ADR-0095. Approval of this plan is not authorization to
implement; each release below still needs gates, one fresh code review, a dev check and a prod check.

**Requirement (Frank, verbatim).**
- 2026-12-16 01:31Z: «Cómo le haríamos para mover los datos privados a documentos ocultos?»
- 2026-12-16 16:25Z, after hearing that a private dataset needs Sanity's Growth plan: «No puedo pagar
  15 dólares al mes / Vamos a mover los datos / Prueba que la solución funcione, planea la "migración" y
  luego ejecútala».
- 2026-12-16 17:14Z, widening the scope: «Nombres, fotos y quién sirve también debe ser oculto».
- 2026-12-16 17:31Z, choosing between hiding whole schedules and leaving them with nameless ids:
  «Códigos sin nombre».

«luego ejecútala» is his yes to run the production data steps of §7 once the tests and the dev check
pass. It is not a yes to anything outside this plan.

**Risk tier: critical**, derived from the ladder, not raised or lowered: a schema and data migration on
production; it moves an ACL boundary (what an untokened reader can see); it changes every production
reader and writer of member data; it deletes stored fields and image assets (rollback-sensitive).

---

## 1. Goal, non-goals, what stays public

**Goal.** After this plan, an untokened read of the dataset learns nothing about any member except that
an opaque id exists: no name, alias, slug, photo, email, password hash, ministries, groups, roles,
instruments, availability, notes, settings or activity, and no solver rules. The schedules still name
who serves only by that opaque id (Frank's choice, «Códigos sin nombre»). Every screen, the iPhone and
Android apps, the MCP connector, the planner and every email give the same answers they give today.

**Non-goals.** Changing the plan (Growth); a second dataset; moving the schedules' seats into hidden
documents (the option Frank did not choose); the account-deletion feature (AD1, revised after this
lands, §10); any new feature.

**Still public after this plan, on purpose, and disclosed in `/privacidad` (PR #336):**
- `teamMembers` stubs: `_id`, `_type`, system fields, `privateSince`. Member ids are random (tokened
  check 2026-12-16: 43 of 45 are UUIDs or 22-character random ids; the other two are
  `member-dev-verify` and `service-account-claude`, which name no person);
- the schedules (`sunday_role`, `saturday_role`, `special_role`): date, time, service name, songs,
  instruments, and the opaque member ids in each seat;
- the song catalog (`post`, `author` = song artists, `tag`, `featuredSongs`, `saturdaySongs`,
  `saturdarSongs`) and its cover images; `homeSettings`, including `heroPhoto` (a team photo, ADR-0070,
  which may show members' faces with no names; `/privacidad` says so, and Frank can replace it);
- `team_notes` on schedules, setlists and proposals (`specialRole.ts`, `setList.ts`, `satSongs.ts`,
  `setlistProposal.ts`; `sunRole.ts` has none): free text that leaders type and that may name people.
  Before the data steps the implementer counts, with a tokened read, how many string values in any
  root-id document (every field, not only `team_notes`), how many `service_name` values (free text too, for example a wedding or a funeral), contain any member's name or
  alias (counts, no text), and the report gives Frank those numbers with the choice to keep notes
  public (disclosed in `/privacidad`) or to move them in a follow-up. This plan does not move them;
- the 9 current original photo files, listed publicly until Frank approves `purge` (§7). They keep the
  file name the uploader's device gave them (`memberPhotoCommit.ts:62, 106`), which can contain a name,
  so the report gives Frank a tokened count of image and file assets (`sanity.imageAsset`,
  `sanity.fileAsset`) whose `originalFilename` contains any member's name or alias (a count, no text);
- older, replaced member photos: today a new photo never deletes the old asset
  (`memberPhotoCommit.ts:61-69, 103-118`), so earlier photos stay listed publicly. `purge` finds them
  only when a backup snapshot names them; the rest are counted and reported, and Frank can choose to
  delete every image asset that no document references (song covers are always referenced).
  `/privacidad` says both until they are gone.

A reader can still see that the same opaque id plays drums most Sundays. Tying an id to a person needs
something outside the dataset (for example knowing one person's schedule). Frank accepted that by
choosing «Códigos sin nombre».

## 2. Evidence

All checks below printed counts or shapes, never a member's value, except where noted as tokened.

- **The dataset is public.** Sanity MCP `list_datasets` for project `ebb8vcnk` answers `aclMode:
  public` for `production`. The Free plan offers «2 datasets (public only)»; a private dataset needs
  Growth (15 USD per seat per month), which Frank declined.
- **Proof that dotted ids hide documents** (2026-12-16, GitHub Actions run 49846155290 of
  `.github/workflows/public-exposure.yml`, untokened curl, success): `fairnessMonth` 0, `ministryEvent`
  0, `memberActivity` 0, `loginEvent` 0, `count(*[!(_id in path("*"))])` 0. The same counts with a token
  (Sanity MCP): 5, 18, 21, 442, 703. Untokened, the run also read `teamMembers` 45 (45 with `email`, 1
  with `passwordHash`, 21 with `unavailableDates`, 14 with `unavailabilityNotes`, 2 with `notifPrefs`,
  33 with `lastSeen`), `solverConfig` 1, root-id `setlistProposal` 4. Sanity documents this rule: an id
  with a dot is readable only with a token (sanity.io/docs/content-lake/ids). ADR-0050 and ADR-0081
  already rely on it.
- **Root-id types today** (tokened, `array::unique(*[_id in path("*")]._type)`): `author`,
  `featuredSongs`, `post`, `sanity.fileAsset`, `sanity.imageAsset`, `saturdarSongs`, `saturdaySongs`,
  `saturday_role`, `setlistProposal`, `solverConfig`, `special_role`, `sunday_role`, `tag`,
  `teamMembers`. Drafts 0, release versions 0, `teamMembers` with `deviceTokens` 0, with `themePref` 6.
  (`homeSettings` is offered as a singleton by `sanity/structure.ts:41` and does not exist yet.)
- **Schedules carry only references** (tokened sample of each role type, 2026-12-16): seats are
  `Lead`/`BGVs`/`Chorus` reference arrays, `instruments[].person` references and `foh_team`; no name
  string. Role documents: 12 `saturday_role`, 36 `sunday_role`, 7 `special_role`. Song schedule
  documents (`featuredSongs`, `saturdaySongs`) hold only song references.
- **Photos.** 9 members have an uploaded `profilePhoto` (a Sanity image asset), 31 have a
  `googlePhotoUrl`; there are 115 `sanity.imageAsset` documents in all (song covers included). Asset
  documents have root ids, so an untokened query lists them with their CDN URL and original file name;
  the CDN serves any asset to anyone with the URL. A member photo cannot be hidden while it is a Sanity
  asset.
- **Preview and production share the dataset** (Vercel: `NEXT_PUBLIC_SANITY_DATASET` is one value for
  production, preview and development). So during a release the old production code and the new preview
  code read and write the same documents. §5 is built around that.
- **Where the migration can run.** The Sanity MCP edits only drafts of non-liveEdit types
  (`patch_documents`: «never directly to published content»), so it cannot move published fields. GitHub
  holds no Sanity token. The only place with `SANITY_WRITE_TOKEN` is Vercel (preview and production).
  `CRON_SECRET` exists only for production. So the migration runs as a server route on production,
  called by a `workflow_dispatch` workflow (the `flush-notifications.yml` pattern); dispatching from
  this environment works (tested 2026-12-16).
- **The repository is public** (`gh api repos/FrankERP/owt-kb-v1` → `visibility: public`), so workflow
  logs and artifacts are public. A dataset export cannot be stored as an artifact, and a dataset copy
  would be public too (Free plan). §6 is the backup that respects both.
- **GROQ checked 2026-12-16** (Sanity MCP, production):
  - `^` inside a subquery resolves to the projected member at top level, after a dereference
    (`Lead[0]->{ "same": *[_id == ^._id][0]._id }` returned the member's own id) and inside a filter
    (`count(*[_type=="teamMembers" && count(*[_id == ^._id]) == 1])` = 45 of 45);
  - `select(defined(*[_id == "x." + ^._id][0]._id) => …, field)` inside a filter returned the same 21
    members as the plain `count(unavailableDates) > 0`;
  - inside `order()`, `^` binds to the member being sorted: with a lookup that resolves,
    `order(*[_id == ^._id][0].member_name asc)` and `order(select(defined(*[_id == "memberPrivate." +
    ^._id][0]._id) => …, member_name) asc)` return the same 45 ids in the same order as
    `order(member_name asc)` (tokened, 2026-12-16; compared as id lists outside GROQ, because GROQ's
    `==` on arrays is not a deep comparison and returns false even for equal lists). Ordering a
    dereferenced array by such a projected field works too (`Lead[]->{ "n": select(…) } | order(n asc)`).
- **Clients.** Only five Sanity clients exist (`grep -rn "createClient(" app sanity auth.ts`):
  `client` (untokened, `sanity/lib/client.ts`), `serverClient` and `writeClient`
  (`sanity/lib/serverClient.ts`), `operationalClient` and `rawIntegrityClient`
  (`sanity/lib/operationalClient.ts`). `serverClient` and `operationalClient` treat
  `SANITY_API_READ_TOKEN` as optional. The untokened `client` is imported only by
  `app/(client)/biblioteca/page.tsx`, `app/(client)/posts/[slug]/page.tsx` and
  `app/api/practice-playlist/route.ts`, and none of them reads a member through it (`posts/[slug]`
  reads the viewer's instruments through `serverClient`, line 229).
- **App routes are signed-in only.** `proxy.ts` gates every path except auth, cron, the HMAC calendar
  feed, MCP/OAuth endpoints, `/api/app/v1` (its own bearer guard) and static assets.
- **`sharp` is already a dependency** (`package.json`), so photos can be resized on the server.
- **Photo writers.** `app/utils/memberPhotoCommit.ts` (`setOwnPhoto`, `setMemberPhoto`), called by
  `POST /api/me/photo`, `POST /api/app/v1/me/photo`, `app/api/admin/members/[id]/photo/route.ts` and
  `app/api/app/v1/admin/people/[token]/photo/route.ts`; and `auth.ts:117` (sets `googlePhotoUrl` at
  each Google sign-in). `app/utils/appEditorPhotos.ts` only reads: its `photoLookup` takes `photoUrl`
  from rows of `adminMembersQuery`, which is built in `serviceReadQueries.ts` and also run by
  `/api/admin/members`. Photo readers today project
  `coalesce(profilePhoto.asset->url, googlePhotoUrl)`, and `appAvatarUrl` (`app/utils/appServices.ts:153`)
  passes any URL that is not a Sanity CDN URL through unchanged, so the apps take whatever URL the
  server sends.

## 3. Stored shapes

**`memberPrivate`** (the member's profile) — one per member, `_id = "memberPrivate." + <member _id>`.
`memberId` (string, never a reference, so it can never block deleting the member) plus **every
non-system field the member document holds**, copied generically (every key except `_id`, `_type`,
`_rev`, `_createdAt`, `_updatedAt`, `privateSince`), so a stored field missing from the schema moves
too. Same names and value shapes as on `teamMembers`, with one exception: `profilePhoto` (an asset
reference) becomes `photo: { key, sha256, updatedAt }`, pointing at `memberPhoto.<id>`; `key` is the
photo's random URL key (§5 step 6), stored here so readers can build the URL without the member id.
`deviceTokens` is not carried: no member has any (count 0), `appPushDevice` replaced it, and R1 removes
its last writer and reader (`app/api/me/push-token/route.ts`, the `deviceTokens` branch of
`app/utils/push.ts`). The copy aborts a member that has any.

**`memberPhoto`** — one per member with an uploaded photo, `_id = "memberPhoto." + <member _id>`.
`memberId`, `key` (the same random URL key as `profile.photo.key`, §5 step 6), `contentType: "image/jpeg"`, `data` (base64 of a JPEG at most 512 px on its long side,
quality 80, EXIF orientation applied, metadata stripped by `sharp`), `sha256` (of the JPEG bytes),
`updatedAt`. Kept apart from the profile so no member read ever carries image bytes. Only the photo
route and the photo writer read it.

**`memberPrivateBackup`** — one per member, `_id = "memberPrivateBackup." + <member _id>`.
`memberId`, `takenAt`, `sourceRev` (the member `_rev` the copy read), `snapshot` (the whole
`teamMembers` document as read, `JSON.stringify`, every field). Written once by the copy, never edited.

**`teamMembers`** becomes a stub: `_id`, `_type`, system fields, `privateSince` (datetime, set by the
copy). It stays a document because 55 schedules, proposals, events and notices hold strong references
to it. In R1 every field of its schema is `hidden: true, readOnly: true` and Studio create and duplicate
are removed for the type; R2 leaves only `privateSince` in the schema.

**`solverConfig`** moves from `_id = "solverConfig"` to `_id = "solverConfig.rules"` (same type, same
fields; its rules name members). **The four root-id `setlistProposal` documents** (July and August 2026;
nothing references them, checked) move to `_id = "setlistProposal.legacy." + <old _id>`. The move
creates each with its original `_createdAt` set explicitly, because readers pick a role's first proposal
with `order(_createdAt asc)[0]` (`proposalEditorRead.ts:87`, `serviceReadQueries.ts:695`,
`appServices.ts:319`); `verify` checks the four kept it. If Sanity does not keep a `_createdAt` given on create, `verify` reports it, and the implementer confirms with a tokened read that none of those four roles has a second proposal, in which case the order does not matter.

**Studio.** `memberPrivate` joins `PROTECTED_STUDIO_TYPES` as a read-only inspection type with
`passwordHash` hidden. `memberPhoto` and `memberPrivateBackup` join both `INTERNAL_STUDIO_TYPES` and
`PROTECTED_STUDIO_TYPES`, because `studioProtection.test.ts:145-149` requires every internal type to be
protected; in their read-only panes `data` and `snapshot` are hidden. That covers the panes only: the
Vision tool (`sanity.config.ts:45`) lets any Studio project member query these documents, including the
backup's copy of the password hash, as it can query `teamMembers` today; Studio members are Frank and
his token holders, so this is no change.

## 4. Invariants

- **I1 (where a member's data lives).** A member is *moved* if and only if `memberPrivate.<id>` exists.
  For a moved member the profile is the only source of truth; any field still on `teamMembers` other
  than `privateSince` is a leftover that readers ignore and the seal removes.
- **I2 (readers pick by existence, never per field).** A reader takes every profile field from the
  profile when it exists, otherwise from `teamMembers`. Never `coalesce(profile.f, member.f)`: clearing a
  value in the profile would bring back the stale public one.
- **I3 (the data revision).** Several writers commit under a revision the caller read earlier,
  sometimes from a page loaded hours before: `/me` availability (`app/api/me/availability/route.ts`
  hands `_rev` to the browser, `memberAvailabilityCommit.ts` commits under `ifRevisionId(input.rev)`),
  the Kids manager (`kidsCommit.ts:355-421`, with the `target._rev !== rev` pre-check at line 393 and the
  lost-absence incident this guard prevents), `appKidsDoor.ts`, `myAvailabilityDoor.ts`,
  `app/mcp/tools/kids.ts`, the admin editor in `memberCommit.ts`, and publish readiness
  (`publishReadyTransaction.ts`, `publishReadyBundle.ts`, asserting the member `_rev` from
  `CANONICAL_MEMBER_PROJECTION` in `serviceReadQueries.ts:64`). Once the data lives in the profile, an
  edit no longer changes the stub's `_rev`. Therefore:
  - the *data revision* of a member is `${priv("_rev")}`: the profile's `_rev` when moved, otherwise the
    member's. Every reader whose revision later guards a write projects it as
    `"_dataRev": ${priv("_rev")}`; where today's wire field `_rev` exists only to guard a member write
    (the availability payloads of `/api/me/availability`, the app doors, the Kids manager, the MCP Kids
    tool), that field carries the data revision instead. Clients only echo it back (checked for the
    native apps: the doors read the current `_rev` on the server and re-apply,
    `myAvailabilityDoor.ts:15, 310-314`, `appKidsDoor.ts:407-425`), so iPhone and Android builds need no
    change. The implementer confirms with `grep -rn "_rev"` in each listed file and its web client that
    no client reads that value for anything else; a client that does keeps `_rev` and gets `_dataRev`;
  - the helper (I4) takes the caller's expected data revision and pins the patch to it on the doc it
    picks: moved, the profile under `ifRevisionId(expected)`; not moved, `teamMembers` under
    `ifRevisionId(expected)`. A revision taken before a move is a member `_rev`; against the profile it
    fails, and the caller takes its existing conflict path (re-read, 409 to the client). The copy sets
    `privateSince`, which changes the member's `_rev`, so a revision taken before the copy fails on
    `teamMembers` too;
  - since every field moves, an edit of one member never spans two documents (the photo writer is the
    one exception: profile and `memberPhoto` in one transaction, the profile under its revision). Some
    commits touch several members in one transaction: `commitDisable` (`memberCommit.ts:669-679`)
    asserts every other enabled super-admin under its revision. The helper therefore adds any number of
    member ops to one transaction, each pinned to that member's own data revision on the doc it picks;
  - writers with no guard today (`setMemberPasswordAsAdmin` at `memberPasswordCommit.ts:216`,
    `notifPrefsCommit.ts`, `themePrefCommit.ts`, the ping route, the photo writers, `auth.ts:117`) get
    their expected revision from the helper's own location read and re-decide on a conflict up to three
    times (a `lastSeen` ping landing between the read and the write is the usual cause, and these writes
    always land today), then: the ping and the Google photo sync drop the write, the others return their
    existing error;
  - tests: a stale revision taken before a move gets a conflict, for each listed writer; the revision
    returned in that conflict answer lets the retry land. The production `writecheck` (§7) proves the
    same against real Sanity before more than one member is sealed.
- **I4 (one helper).** All member writes go through `app/utils/memberPrivateWrite.ts`, which owns the
  location read and both guarded branches and can add its ops to a caller's existing transaction. It is
  the only runtime module that mutates a `memberPrivate.` or `memberPhoto.` id, or any field of a
  `teamMembers` document (the migration route excepted).
- **I5 (no member read without a token, enforced where queries run).** An untokened read of a dotted id
  answers «no record» with no error (ADR-0050; CLAUDE.md requires every dotted-id reader to carry
  `SANITY_API_READ_TOKEN` or fail closed). Queries are often built in one module and run in another
  (`adminMembersQuery` is built in `serviceReadQueries.ts:783-795` and run in
  `app/api/admin/members/route.ts:27`), so the check lives in the executors, not the builders:
  - `serverClient`, `operationalClient` and `rawIntegrityClient` throw a named error at fetch time when
    `SANITY_API_READ_TOKEN` is empty and `VERCEL_ENV` is `production` or `preview`; `writeClient` does
    the same for `SANITY_WRITE_TOKEN`. Locally and in CI (no `VERCEL_ENV`) they behave as today, so
    tests and scripts keep working;
  - a static test fails when any file in `app/**`, `sanity/**` or `auth.ts` outside `sanity/lib/` calls
    `createClient(` (scripts make their own clients with explicit tokens and are out of this rule), when any file calls
    `.withConfig(` or `.config(` with a `token` key, or when a file other than the three listed in §2
    imports `sanity/lib/client` (test files under `__tests__/`, such as
    `app/mcp/__tests__/mcpSanityClients.test.ts`, are excluded);
  - a test builds each guarded client with an empty token under `VERCEL_ENV=production` and asserts the
    throw, including through a query built in one module and run in another.
  `docs/SECRETS.md` records the read token's new blast radius: without it nobody can sign in and every
  page that shows a person fails.
- **I5b (a missing token stops the app, on purpose).** With every profile hidden, sign-in itself reads
  the profile, so a missing read token means nobody can sign in and pages that read members fail with
  the named error. A page that loads with every member blank does more harm than a page that does not
  load.
- **I6 (create and delete).** From R1, creating a member writes the stub (`privateSince` set) and its
  profile in one transaction with an id the app mints (`randomUUID()`), replacing
  `writeClient.create(doc)` at `memberCommit.ts:626`, whose id the server assigned; the 201 body comes
  from a projected re-read. The MCP batch create (`memberCommit.ts:646`, `createIfNotExists`) does the
  same and stays idempotent: both the stub and the profile use `createIfNotExists` at ids derived from the
  batch's token ids, so a retried chat call writes nothing new. `deleteMember` deletes the profile, the photo, the backup and any archived backups (found with
  `string::startsWith(_id, "memberPrivateBackup." + $id + ".restored.")`, not `path()`, whose `groq-js`
  behaviour differs from the Content Lake, ADR-0081:55-57) in the same transaction as the
  member.
- **I7 (nothing new is public).** Every new document id has a dot. The exposure workflow (§8) checks it.
  This covers live writers that create documents carrying member data, not only this plan's types.
  `createKidsPair` (`kidsCommit.ts:241-247`, reached from `/api/kids/pairs`, `appKidsDoor.ts:276` and the
  MCP `save_kids_pair` tool) today lets Sanity assign a root id, so the first Kids pair would publicly
  show a free-text name and two member ids in Kids. From R1 it creates `kidsPair.<randomUUID()>`. Pair
  reads go by `_type` with `serverClient` (the seat check passes `PUBLISHED_PERSPECTIVE` explicitly,
  `kidsCommit.ts:112-117`, which drops only `drafts.` and `versions.` ids), and no pair exists yet
  (tokened 2026-12-16: `kidsPair` 0, `kidsSchedule` 0). One check does change: the native Kids door
  validates pair ids with `PAIR_ID = /^[A-Za-z0-9_-]{1,200}$/` (`appKidsDoor.ts:165`), used by the pair
  edit (`:295`) and by `parseSeats` for a Sunday's `seats` and its `seen` echo (`:175`, `:193`, `:201`),
  so a dotted id would make a new pair uneditable from the phone and any Sunday that seats it unsavable.
  R1 changes it to `/^(?:kidsPair\.)?[A-Za-z0-9_-]{1,200}$/`: the new prefix passes and `drafts.` /
  `versions.` ids are still refused (the existing refusal tests at `kidsDoors.test.ts:261,333` stay).
  New tests: a `kidsPair.<uuid>` id passes the pair edit, the Sunday save and the `seen` echo, and
  `drafts.kidsPair.<uuid>` is refused by all three, run through the real door functions (`editPair`,
  `saveSunday`) and the native contract built from them (`native/contract/kids-bodies.json`), plus a
  `groq-js` test that the seat check's published read keeps a `kidsPair.<uuid>` document and drops its
  `drafts.` copy. These checks write nothing: the R1 dev check does **not** create a pair or a Sunday,
  because preview writes to the production dataset, production has no Kids data yet, and the app has no
  way to delete a pair or a Sunday, so a test pair would stay in the real Kids planner. The first real
  pair, made by the Kids team, is the live proof, and the R2 strict exposure check (§8) then confirms it
  is hidden. The web route
  (`/api/kids/pairs/[id]`) and the MCP tool take any string and check `_type` (`kidsCommit.ts:266-270`),
  so they need no change; the iPhone builds the path with `APIClient.segment` (`APIClient.swift:673`),
  which keeps a dot as is.
  Kids Sunday documents (`kidsSchedule-<date>`) stay public like the worship schedules: a date, a
  published flag and references to pairs that are now hidden. A source-scan test fails on any
  `create(`, `createIfNotExists(` or `createOrReplace(` in `app/**` or `auth.ts` whose document has no
  `_id` or an `_id` without a dot, unless its `_type` is on an allow-list of public types with a reason
  (songs, artists, tags, the three worship schedules, `kidsSchedule`, song cover assets, and the
  `teamMembers` stub, whose root UUID id carries only the fields the writer guard allows, I6), so the next
  writer of this kind fails in `gates`.
- **I8 (photos never become assets again).** From R1 no code uploads a member photo as a Sanity asset;
  a moved member's photo goes to `memberPhoto`. A not-moved member's upload during R1 is refused with a
  short Spanish message that promises no time («El cambio de foto está en pausa por mantenimiento»), web
  and apps, because copying a
  member on demand would move real members before A1 and step 2 of §7. Every member is moved by step 4,
  and members created in R1 are created moved, so the refusal lasts only until step 4 (hours, or days if
  Frank's answers between steps take longer).

## 5. Releases

Each release goes: implement, gates, one fresh code review, PR to `preview`, dev check, PR to `main`,
prod check (CLAUDE.md release order).

### R1 — read both places, write where the data lives, create private (code only)

1. **Readers.** `app/utils/memberPrivateGroq.ts` exports `MEMBER_FIELDS` (every field of the
   `teamMembers` schema, read from the schema at test time and checked equal), `priv(field)`, which
   returns `select(defined(*[_id == "memberPrivate." + ^._id][0]._id) => *[_id == "memberPrivate." +
   ^._id][0].<field>, <field>)`, and `memberFields(fields)`, which returns `"f": ${priv("f")}` for each.
   Valid wherever the current object is a member, at top level or after `->` (§2). Every runtime member
   read becomes one of:
   - a projection built with `memberFields([...])` (or `"f": ${priv("f")}` for single fields), so the
     result shape is unchanged;
   - a filter or `order()` term written with `${priv("f")}` (for example
     `${priv("ministries")}`, `${priv("slug")}.current == $slug`, `order(${priv("member_name")} asc)`);
   - the photo fragment `MEMBER_PHOTO`, which projects `"_photoKey": select(moved => profile.photo.key,
     null)`, `"_photoSha": select(moved => profile.photo.sha256, null)`, `"_photoAssetUrl": select(moved
     => null, profilePhoto.asset->url)` and `"googlePhotoUrl": ${priv("googlePhotoUrl")}`; code turns
     these into `photoUrl` with `memberPhotoUrl(row)` (below), which needs no member id, so rows bound
     for the native wire carry none. This replaces every `coalesce(profilePhoto.asset->url,
     googlePhotoUrl)` (today in `auth.ts`, the `me` routes, `serviceReadQueries.ts`, `appServices.ts`,
     `appPeopleDoor.ts`, `appAvailabilityDoor.ts`, `ministryEventReads.ts`, `memberActivityRead.ts`,
     `yearInReviewRead.ts`, `app/api/song/[id]/route.ts`, the client pages that list photos, and
     whatever the guard below finds).
   **Sorting** by a member field stays an `order(${priv("f")} asc)` term (binding checked, §2); a reader
   that sorts many rows may instead project `"_s": ${priv("f")}` and pipe `| order(_s asc)`. The guard
   allows `order(${priv("f")} …)` only where the rows are still whole member documents (before any
   projection that could drop `_id`); after a projection only `| order(_s …)` on a projected `_s` is
   allowed, because in R2 `priv()` has no fallback and would sort every row as null. One R2 test asserts
   the order of a sorted member list against sealed fixtures.
   A member read with no projection (`*[_id == $id][0]`) or with `{...}` whose code then uses a member
   field gets `{..., ${memberFields([...])}}` for the fields it uses.
   **Shared fragments are converted by name**, because they carry member fields into queries built
   elsewhere: `ACCESS_PROJECTION` (`memberAccess.ts:32`, read by `getMemberAccess` at lines 84 and 100:
   role, disabled, ministries, managed ministries, groups), `WORSHIP_AUDIENCE_GROQ_FILTER` and
   `WORSHIP_MEMBER_GROQ_FILTER` (`app/ministries.ts:140-143`, used by the setlist listeners in
   `outboxSweep.ts:279`, `outboxFlushPush.ts:46`, `availabilityFixCommit.ts:221`,
   `serviceReadQueries.ts:576/785`, `memberActivityRead.ts:200`), `STORED_MEMBER_PROJECTION`
   (`memberEdits.ts:57`, `memberCommit.ts:119/682`), `CANONICAL_MEMBER_PROJECTION`
   (`serviceReadQueries.ts:64`) and `adminMembersQuery`. After the seal a missed one does not fail
   loudly: `disabled`, `role` and `ministries` read as absent, so disabled members would come back,
   admins would drop to members, and a Kids-only or Jóvenes-only member would match
   `!defined(ministries)` and start getting worship setlists. The guard below and the access and
   audience checks of §7 exist for exactly this.
2. **The reader guard** (a source-scan test in the style of `solverConfigReadCoverage.test.ts`, over
   `app/**`, `auth.ts`, `scripts/**` and `e2e/**`, tests excluded). A *member context* is any GROQ text
   (string, template, projection constant, `fetch(` argument) that:
   - filters on `_type == "teamMembers"` (any spacing, or `in [...]` with it), or `_id == $<param>` /
     `_id in $<param>` in a file that also names `teamMembers` or a member reference field; or
   - dereferences a **member reference field**: the list is built by the test from `sanity/schemas/**`
     (every `reference` whose `to` includes `teamMembers`, 31 declarations today), so a new reference
     field is covered without editing the test.
   In a member context, the test fails on: a member field name (from `MEMBER_FIELDS`) that is not inside
   `${priv(`, `${memberFields(` or `${MEMBER_PHOTO}`; **any `${...}` interpolated into a member
   context**, whatever expression it holds (a bare name, `FIELDS.join(", ")`, a call), unless it is a
   call to `priv` or `memberFields`, `MEMBER_PHOTO`, or a constant on an allow-list
   whose entry says why it holds no member field or is itself built from those helpers; a bare `->` with no projection on a member field
   (`Lead[]->`), unless followed by `._id`; any `{...}` spread in a member context, unless it is on the
   allow-list with a reason (a source scan cannot tell which fields a spread's result is used for);
   `profilePhoto` anywhere outside the helper and the route; a member `_rev` projected outside
   `${priv("_rev")}`. An allow-list, each entry naming the exact file and the exact string (never a bare
   field name, since `role`, `slug`, `instruments` and `email` also appear in role, song, outbox and
   login-event GROQ) with a reason, holds reads that are not member reads
   (`loginEvent.email`, outbox fields named `email`, `notifPrefs.email` as a toggle key, role documents'
   own `instruments`, the helper's and the route's own reads).
   **The fragment scan.** Separately from member contexts, every string or template constant in
   `app/**`, `auth.ts`, `scripts/**` and `e2e/**` that looks like GROQ (it contains `*[`, `->`,
   `defined(`, `count(`, `select(`, `" in `, `==`, or starts with `{` or `(`) and names a member field
   as a bare token fails unless it is built from `priv`/`memberFields`/`MEMBER_PHOTO` or is on the
   allow-list with a reason. This catches fragments like `ACCESS_PROJECTION` wherever they are later
   interpolated. The member reference field list and `MEMBER_FIELDS` come from the built schema objects
   (imported, not text-scanned), because `ministryEvent.ts` declares its references through a spread
   constant. **Photo rule.** No GROQ text may project a member photo under any key (`photoUrl`, `photo`
   in seat projections such as `teamSections.ts:115-118`, or any other key that carried the
   `coalesce`); the photo can only be made in code, and no file outside `memberPhotoUrl.ts` may read `_photoKey`, `_photoSha` or `_photoAssetUrl`.
   Because a query built in one module can be run in another, the rule follows the rows, not the file:
   `MEMBER_PHOTO` rows have the type `RawMemberPhoto` (no `photoUrl`), and every consumer that sends a
   photo out converts them, named here so none is missed: the services read, `/api/admin/members`,
   `appEditorPhotos.ts` `photoLookup`, the `me` routes, the app doors, `app/api/song/[id]`,
   `ministryEventReads.ts`, `app/(appauth)/app/authorize/page.tsx`, `appRules.ts:212-278`,
   `appActivityDoor.ts:115`, `appYearSummaryDoor.ts:82`, `appAvailability.ts:160`, the activity and
   year-in-review reads
   and the client pages, plus any other file the guard's member-context scan finds projecting a photo. A route test per consumer seeds a fixture member with
   an uploaded photo and asserts a non-null `photoUrl`, so a consumer that skipped the conversion fails
   instead of quietly showing initials.
   **Scope.** The guards also scan `e2e/**`, whose fixtures write member fields directly
   (`e2e/service-readiness/lib/dataset.ts:199-205` injects `passwordHash`); flagged fixtures create
   profiles, as the scripts do (step 4).
   **A faster form, decided now.** If the R1 dev check shows `priv()` too slow, the helper module adds
   `privObject(fields)`, which projects one `"_p": select(defined(<lookup>._id) => <lookup>{fields},
   {fields})` per member; the guard accepts `${privObject(` as a sanctioned builder like `memberFields`;
   filters and `order()` terms keep `priv()`.
3. **Writers.** `memberPrivateWrite.ts` (I3, I4). Converted: `memberCommit.ts` (create, edit, access,
   ministries, groups, `notifPrefs`, email, MCP batch), `notifPrefsCommit.ts`,
   `memberPasswordCommit.ts` (both lines), `memberAvailabilityCommit.ts`, `kidsCommit.ts`,
   `appKidsDoor.ts`, `myAvailabilityDoor.ts`, `themePrefCommit.ts`, `app/api/activity/ping/route.ts`,
   `memberPhotoCommit.ts` (resize with `sharp`, mint a new random `key`, write `memberPhoto` and
   `profile.photo`), `auth.ts:117`, `publishReadyTransaction.ts` and `publishReadyBundle.ts` (their member
   op re-sets the observed `unavailableDates` under the data revision), `app/mcp/tools/members.ts`,
   `app/mcp/tools/kids.ts`, and every other file the writer guard flags. `availabilityFixCommit.ts:268`
   only reads. Write responses keep today's shapes: every commit that returns «the stored document»
   (`memberCommit.ts:363-364, 405-410, 446`, and the re-enable path of `setMemberDisabled` at
   `memberCommit.ts:714-716`, which returns the raw patch result) returns a projected re-read of the
   member through `memberFields` (no dotted `_id`, no `memberId`, no `passwordHash`), not the mutation
   result. A test runs every member write path with a fixture member and fails if any response body
   contains `memberPrivate.` or `memberPhoto.`, a `passwordHash` key anywhere, or a `memberId` key on
   an object that is a member document (other paths, such as Kids and ministry events, return
   `memberId` legitimately).
   **The writer guard** (same style): no file except the helper and the migration route sets, unsets,
   inserts into, `create`s, `createOrReplace`s or `createIfNotExists`es a `teamMembers` document with
   any field other than `_id`, `_type`, `privateSince`, or mutates a `memberPrivate.`, `memberPhoto.` or
   `memberPrivateBackup.` id, or uploads an image asset outside `songCover*` modules (I8). The test
   recognises a member target by the same member-context rule plus `patch(<anything>)` in files that
   import a member id source; an allow-list with reasons covers the rest.
   **The solver guard.** `solverConfigReadCoverage.test.ts` (CLAUDE.md:170-179: every rules write goes
   through `solverConfigWrite.ts`) gains the migration route's move and restore as its two named
   exceptions; ADR-0049 and ADR-0092 get a line each.
4. **Scripts.** The guards run over `scripts/` too. Today the grep for member fields lists, among others,
   `set-password.ts`, `grant-kids-manager.mjs` (reads and writes `email`), `seed-kids-roster.mjs`,
   `merge-kids-duplicates.mjs`, `remove-seeded-kids-roster.mjs`, `dev-verify-seed.mjs`,
   `dev-verify-rotate.mjs`, `service-readiness-verification-seed.mjs` and `-reset.mjs`,
   `scripts/lib/sr-verification.mjs`, `sr-verification-runtime.mjs`, `requeue-role-notices.mjs`,
   `mcp-dev-smoke.mjs`, the `measure-*` scripts and `scripts/lib/dev-verify/*`. Each flagged script is
   converted to `priv()` reads and the helper's write rules, made to refuse to run, or marked in its
   header as targeting only the isolated verification dataset. A script that creates members creates the
   profile in the same transaction.
5. **Clients** as I5.
6. **Photos.** `app/utils/memberPhotoUrl.ts`: `memberPhotoUrl(row)` returns, in order, the signed URL of
   `memberPhoto` when `_photoSha` is set, `_photoAssetUrl` (R1 only, not-moved members), then
   `googlePhotoUrl`, then null.
   - **No member id in the URL** (ADR-0091 keeps member ids off the native wire, 0091:148). Each time a
     photo is written, the writer mints `key` = 22 characters of base64url from `randomBytes(16)` and
     stores it on both `memberPhoto` and `profile.photo`; a new photo gets a new key, so an old URL stops
     working when the photo changes. The key comes from no secret, so a photo uploaded on dev works on
     production and the reverse, though both deployments share the dataset with different secrets.
   - **Signing.** The URL is `<canonicalOrigin()>/api/member-photo/<key>?v=<first 12 hex of
     sha256>&e=<expiry>&s=<HMAC-SHA256(Kphoto, key|v|e)>`, with `Kphoto = HMAC-SHA256(MEMBER_PHOTO_URL_SECRET, "photo-url-key")`. `MEMBER_PHOTO_URL_SECRET` is a
     new secret with its own value, never `NEXTAUTH_SECRET` (the rule of `docs/SECRETS.md:572, 610`:
     rotating one must not break the other), different per environment, at least 32 bytes, set in Vercel
     for production and preview before R1 reaches `preview`, with a `docs/SECRETS.md` entry. Each
     deployment signs and verifies only its own URLs. If it is missing, `memberPhotoUrl` skips the
     uploaded photo (falling back to `googlePhotoUrl`, then initials) and the route answers 503. Rotating
     it voids photo URLs only until pages render again (at most 3600 s of ISR) and the apps reload.
   - The URL is **absolute**, on the canonical origin (`canonicalOrigin()`, as
     `app/api/app/v1/me/calendar.ics/route.ts:39` does), because the iPhone app builds it with
     `URL(string:)` and no base (`RemoteImage.swift:57`) and Android hands it to Coil as is
     (`Components.kt:180`). Expiry = the end of the next fixed 7-day bucket counted from the Unix epoch,
     so a URL stays the same for a week (browsers and apps fetch each face about once a week) and always
     has at least 7 days left; the longest ISR period in the app is 3600 s, so no cached page outlives
     it. The §10 quota check counts photo route calls too.
   - `GET /api/member-photo/[key]` is added to the `proxy.ts` matcher exclusions and to
     `MIDDLEWARE_MATCHER` (byte-identical, `routeMatcher.test.ts`), like the calendar feed (ADR-0057). It
     checks the signature and expiry first (constant-time compare), then reads
     `*[_type == "memberPhoto" && key == $key][0]` with `serverClient`, checks `v` against its sha256, and
     answers the bytes with `Content-Type: image/jpeg`, `Cache-Control: private, max-age=<seconds until
     e>`, `X-Content-Type-Options: nosniff`; anything else answers 404 with no detail. It never goes
     through `next/image`'s optimizer. An app offline for more than 7 days shows initials until it
     loads fresh data.
   - **The signed-in member's own avatar** (navbar, `NavMenu.tsx:81-108`, which has no error fallback)
     must not carry an expiring URL, because `auth.ts:69` puts `image` into the session once at sign-in
     and sessions roll for 7 days. So `authorize` and, for Google, the `jwt` callback on `token.picture`
     (not `user.image`, which `events.signIn` parses with `new URL(...)` to sync `googlePhotoUrl`,
     `auth.ts:111-117`, and a relative path would throw and stop that sync) set the picture to the stable path
     `/api/me/avatar` when the member has an uploaded photo (a session-gated route that answers the
     signed-in member's own `memberPhoto` bytes; for a member not moved yet, whose photo is still the
     public asset until step 4, it answers a 302 to that asset's CDN URL, so the 9 uploaded-photo members
     keep their navbar face between R1 and step 4; otherwise 404; R2 removes the 302 branch; every answer
     carries `Cache-Control: private, no-store`, so a new upload shows in the navbar on the next page
     load), and to `googlePhotoUrl` otherwise. This changes one behaviour: today a Google sign-in shows
     the Google photo even when the member uploaded one; from R1 the uploaded photo wins, as it already
     does everywhere else in the app. Sessions
     made before R1 hold a `cdn.sanity.io` asset URL that `purge` will remove, so the `jwt` callback
     rewrites a `token.picture` on `cdn.sanity.io` to `/api/me/avatar`, and `NavMenu` gains an `onError`
     fallback to initials.
   - Tests: every photo URL in `/api/app/v1` payloads is absolute https and contains no member id (the
     test searches each payload for every fixture member id as a substring, so an id inside a URL
     fails); the web renders the absolute URL with `<Image unoptimized>` as today (the implementer
     checks Next 16's `images` config accepts it, and adds the canonical host to `localPatterns` or
     `remotePatterns` if it does not).
7. **`solverConfig`.** Every user of `SOLVER_CONFIG_DOC_ID` or the literal `"solverConfig"` id, found
   by `grep -rn 'SOLVER_CONFIG_DOC_ID\|"solverConfig"' app scripts` (today: `solverConfigRead.ts`,
   `serviceReadQueries.ts`, `memberCommit.ts`, `solverConfigCommit.ts`, `solverConfigWrite.ts`,
   `solverConfigWriteRequest.ts`, `studioProtection.ts`, `scripts/lib/rekeySolverRulePeople.ts`
   (ADR-0092's pre-rollback step), `scripts/lib/reconstructRun.ts`, `scripts/fix-vane-sandoval-rule.mjs`,
   `scripts/seed-solver-config.ts`), reads `*[_id in ["solverConfig.rules", "solverConfig"]] |
   order(_id == "solverConfig.rules" desc)[0]` and writes to whichever id that returned, under its `_rev`.
   The seed refuses when either id exists and creates only `solverConfig.rules`.
8. **Legacy proposals:** readers select by `_type`; no code change. Nothing points at the four
   (tokened 2026-12-16: `references($ids)` 0, `notificationOutbox.proposalId in $ids` 0).
9. **Studio** as §3.
10. **The migration route and its workflow** (§7), present but unused until the prod check.
11. **A new ADR** («member profiles live in dotted documents; schedules name members by opaque id;
    photos are served by signed URL») lands with R1, since R1 already carries those decisions; R2 only
    amends it. **CLAUDE.md** gains the rollback rule of this section and a gotcha line («member data lives in
    `memberPrivate.<id>`; read it with `priv()`; write it with `memberPrivateWrite`»), in R1, because
    the window where they matter starts with the first data step.
12. **Tests** (vitest, run by `gates`): the helper's two branches and its conflict path; `priv()`,
    `memberFields()`, `MEMBER_PHOTO` output; `memberPhotoUrl` and the photo route (good signature,
    tampered signature, expired, wrong `v`, missing doc, all 404 but the first); photo resize (size,
    orientation, no metadata); create and delete transactions; every route mode with a fake client,
    including every abort; the three guards; I5's client tests; the updated single-writer, solver,
    `protectedReadAudit`, `studioProtection` and `routeMatcher` tests; `devVerifySeedDoc.test.ts` keeps
    the member id undotted and allows the profile's dotted id. **The same answers after the seal:** the
    route suites that already evaluate GROQ with `groq-js` run a second time with every fixture member
    moved and sealed (a profile plus a bare stub), and must give the same answers; and a `groq-js` parse
    test covers every exported query constant and builder output, so rarely used paths (crons, native
    admin doors, MCP) are checked before production, not only by `selfcheck`.

**Why R1 must reach `main` before any real member moves.** Old `main` code reads only `teamMembers`. If a
member moved and was sealed while old `main` served production, nobody could see that member's name and
they could not sign in; and old writers would put new values back on the public document. So the data
steps wait for R1 on `main`. While R1 is only on `preview`, the one gap is a member created on dev: it
would be created private and old `main` would not see it. No member is created on dev during that window
(the dev check uses existing members only), and R1 goes to `main` the same day. A photo upload by a
not-moved member is refused in R1 (I8), so it cannot move anyone early.

**Assumption A1 (old instances).** The plan assumes no old deployment keeps serving after a new one is
promoted (no Skew Protection). The implementer checks the project's Skew Protection setting with Vercel
`get_project` before the first data step and records the answer in the PR; if it is on, the data steps
wait its maximum age after R1 is promoted.

**R1 dev check.** Before R1 ships, the implementer times the planner month and readiness queries on
production with a tokened read written so the second lookup resolves (the prefix `""` + `^._id`, which
finds the member itself, as §2 did for `order()`), against today's form; if the resolving form is more
than twice as slow, those readers use `privObject` from the start. The signed-in part of this check
needs the dev-verify credentials, which live only in the Mac's `.env.local` (`docs/DEV_VERIFY.md:77-99`),
so it runs from the Mac (Frank, or a session on his Mac); from the cloud the implementer covers the
signed-out pages, the unit and `groq-js` suites, and, right after R1 is promoted, a read-only
`selfcheck` with `pick = synthetic` in its `baseline` form, which is allowed before the move and compares
each read path's answer through the R1 code with the member document itself. Nothing is moved, so every answer on `dev-owt-backstage.vercel.app` must equal
production's: `/me`, `/me/disponibilidad`, `/admin` members, the planner month, Kids, Jóvenes and the
schedule pages load with no new errors in Vercel runtime logs. The Vercel request durations of the
planner month and readiness reads are compared with production's; if `priv()` (one correlated lookup per
field) makes them clearly slower, those readers switch to one `"_p": *[_id == "memberPrivate." +
^._id][0]{…}` subquery per member (`privObject`, step 2), before R1 goes to `main`. Because nothing is
moved yet, `select` never evaluates its second lookup during this check; the same durations are measured
again on production after step 4 of §7, and `privObject` is adopted then if they doubled.

### Data steps (between R1 and R2) — §7

### R2 — read and write only the profile

After §7 ends with zero members not moved, zero leftovers, and the exposure workflow green twice, at
least two hours apart:
- `priv(field)` becomes `*[_id == "memberPrivate." + ^._id][0].<field>`; `MEMBER_PHOTO` drops the asset
  branch; the helper drops the «not moved» branch and refuses a member with no profile; the solver
  readers read only `solverConfig.rules`. A stub with no profile reads as inactive everywhere:
  `accessFromDoc` (`memberAccess.ts:49-57`) returns disabled with no role and no ministries when the
  profile is absent (today an empty document reads as an active worship member), with a test; this also
  covers AD1's empty stub.
- The `teamMembers` schema keeps only `privateSince`. A test fails if any other field is declared on it.
  `MEMBER_FIELDS` stops being read from the `teamMembers` schema (it would shrink to `privateSince` and
  the guards would quietly catch nothing): from R2 it is checked equal to the `memberPrivate` schema's
  fields minus `memberId`, and a test fails if it has fewer entries than it had in R1.
- The migration route's write modes are removed (retired-writer pattern,
  `scripts/lib/sr-retired-writer.mjs`); `plan`, `verify` and `selfcheck` stay, read-only, and `selfcheck`
  runs on production right after R2 lands. The `purge` mode (§7) stays until it has run.
- The exposure workflow becomes strict (§8) and scheduled.
- Docs: `docs/DATA_MODEL.md`, `docs/AUTH_AND_SECURITY.md`, `docs/ARCHITECTURE.md`, `docs/SECRETS.md`, the R1 ADR updated to say the move is done, amendments
  to ADR-0081 (line 61: group membership is no longer public), ADR-0090 and ADR-0057 and
  `docs/agents/project-rules.md:1164-1165`, `docs/adr/README.md` and the comment in
  `app/utils/jovenesAway.ts` (each called its behaviour «not a confidentiality boundary until
  DEF-A-16»; this plan is DEF-A-16, and ADR-0090's away-day audience now is one, since availability is
  private).

R2's dev check: the same pages as R1. Sign-in cannot be tried on dev from here (no credentials), so it is
covered by the unit tests and by `selfcheck` on production right after R2.

**Rollback rule.** Once any `memberPrivate` document exists (a moved member, or a member created
through /admin or the MCP since R1, which is created private), `plan` reports that count and no deployment that reads the production dataset,
production or preview (a revert merged to `preview`, or promoting or redeploying an older deployment),
runs code below R1 unless
`restore` with `confirm: "all"` has run first (members, rules, legacy proposals; photos as §6), and then
ADR-0092's own rollback order (`--to-names` before any revert) still applies. R1 is the safe rollback
target for R2. Kids pairs created since R1 keep their `kidsPair.<uuid>` ids, which code below R1's door
refuses (`appKidsDoor.ts:165`), so after such a rollback those pairs cannot be edited from the phones
(the web still can); `restore … all` reports how many there are.

## 6. Backup and restore

The backup is `memberPrivateBackup.<id>`: the whole member document as it was, written in the same
transaction as the copy, readable only with a token, inside the same dataset. It covers every field the
migration touches, so a mapping bug cannot lose data. The photo's original asset stays in the dataset
until `purge` (§7), which runs only after every member is sealed and only with Frank's yes. Sanity's document history keeps earlier
revisions as a second net, but the plan does not rely on its retention. A full dataset export is not
taken by this plan: it needs a token, the workflow logs and artifacts are public (§2), and wiring an
export into the private `FrankERP/owt-agent-logs` repository is more machinery than the in-dataset backup
needs. Frank can take one on his Mac with `npx sanity dataset export production`; the report
offers it, the plan does not wait on it.

`restore` (§7) puts a member's values back on `teamMembers` and deletes the profile, for each member of
a `pick` group or of all (paged, §7), one transaction per member under both revisions; "has run" in the
rollback rule means the loop reported 0 members still moved. In the same transaction it archives the backup: it creates
`memberPrivateBackup.<id>.restored.<stamp>`, where `<stamp>` is the restore time in digits only
(`YYYYMMDDHHmmssSSS`, because Sanity ids allow only letters, digits, `.`, `_` and `-`, so an ISO time with
`:` would be rejected), with the same content plus `restoredAt`, and deletes `memberPrivateBackup.<id>`
under its `_rev`, so a later `copy` can write a fresh backup and the old snapshot is still kept. It keeps
`memberPhoto.<id>` (after `purge` it may be the only copy of the photo). The restored member shows the
snapshot's photo, so a photo uploaded after the copy is not what they see after a restore; it is still
in `memberPhoto` and returns with the next `copy`. The report says so whenever `restore` runs; a later `copy` replaces it under
its revision or keeps it (§7). The values come from the
profile, which holds any edit made after the copy; a field that is absent from the profile and still
present as a leftover on `teamMembers` is unset, so a value cleared after the copy does not come back; the snapshot is used only for a member whose profile is
missing. The photo goes back as the snapshot's `profilePhoto` asset reference while that asset still
exists; after `purge` it cannot come back as an asset, and the member falls back to the Google photo or
initials. `restore` re-exposes that member and is for an emergency only. It exists only while R1 is
deployed; R2 removes it. Backups are deleted after R2 has run in production for 30 days, with Frank's
yes at that time; `deleteMember` deletes a member's backup, archived backups
(`memberPrivateBackup.<id>.*`) and photo immediately (I6). A fixture test runs the round trip copy, seal,
restore, copy, verify, seal for a member with a photo and one without, before and after a simulated
`purge`, and expects «not moved 0» and «leftover differs 0» at the end. A unit test asserts that every
id the route and the helper mint (`memberPrivate.`, `memberPhoto.`, `memberPrivateBackup.`, the archived
form, `setlistProposal.legacy.`, `solverConfig.rules`) matches `^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$`,
since the fake client would not reject a bad id. A member created private has no backup: `restore` still
writes its profile values onto `teamMembers` and deletes the profile, with nothing to archive.
`restore` acts on a `pick` group (`synthetic`, `batch3`, `everyone`), never on a member id typed into the
public workflow.

## 7. The migration route

`POST /api/cron/member-private-migration`, `Authorization: Bearer $CRON_SECRET` (production only),
`maxDuration = 60`. Body: `{ "mode": "plan" | "copy" | "verify" | "writecheck" | "seal" | "selfcheck" |
"purge" | "restore" | "sharpcheck", "pick"?: "synthetic" | "batch3" | "everyone", "limit"?: number, "offset"?: number,
"apply"?: boolean, "allowMissingPhoto"?: boolean, "confirm"?: "all", "baseline"?: boolean }`. Called by `.github/workflows/member-private-migration.yml`
(`workflow_dispatch`, same inputs, with a `concurrency:` group like `flush-notifications.yml`, so two
dispatches never run at once), which prints the route's JSON. **No member id is ever an input**,
because Actions history is public: `pick` names a group that the route resolves with a tokened read
(`synthetic` is `member-dev-verify`; `everyone` is every member; `batch3` is step 3's batch).
**`batch3` names the same members on every call**, so the dry run, the apply and every later check act on
one set. It is drawn over all members except `member-dev-verify`, `service-account-claude` and members
created private, whatever their moved state (kinds are read from the profile or the member, by I2),
ordered by `HMAC-SHA256(K, _id)`, where `K = HMAC-SHA256(MEMBER_PHOTO_URL_SECRET, "batch3-draw-key")`
is a key derived only for this draw (one stored secret, two separate purposes; photo URLs sign with their
own derived key, `HMAC-SHA256(MEMBER_PHOTO_URL_SECRET, "photo-url-key")`): for each kind of step 3 the first
member of that kind in this order, then the first four others. The order cannot be recomputed from public
data (the key is secret), so nobody can tell the four kinds from the four others. If a member is removed
between calls the draw can change; every mode after `copy` then refuses, because a member of the group is
not moved, and the run stops for a look. `MEMBER_PHOTO_URL_SECRET` is not rotated between R1 and R2,
since that would also change the draw. **Every writing mode (`copy`,
`writecheck`, `seal`, `purge`, `restore`) is a dry run unless `apply: true`**: without it, it reports the
counts it would write and writes nothing (CLAUDE.md: dry run first, then apply). **The JSON holds counts and booleans only**, never an id, name, email, URL or
value, because the logs are public; per-member problems are counted by reason.

Member reads that copy or seal use `perspective: "published"`. Draft counts use `rawIntegrityClient`
(raw perspective), because a published-perspective count of drafts is always 0.

- **sharpcheck** (read-only): resizes a small test image bundled with the route through the same
  `sharp` call the photo writer uses, and returns the output size and type. Run on production right
  after R1 is promoted and before step 2, so a `sharp` that fails to load in a Vercel function shows up
  before any real photo moves.
- **plan** (read-only): members total; moved; not moved; created private; `teamMembers` drafts (raw);
  leftovers (moved members whose `teamMembers` holds any field other than `privateSince`); profiles
  whose member is gone (orphans); members with `deviceTokens`; members with an uploaded photo, moved
  and not; image assets referenced by no document (and how many of those a backup snapshot names as a
  member photo); whether `solverConfig` and `solverConfig.rules` exist; root-id proposals.
- **copy**: for each not-moved member of the `pick` group, taking the first `limit` not-moved members in
  `_id` order each call (always from the start, because the set shrinks as members move): read the
  member with `_rev`; if it has `profilePhoto`, fetch the asset's bytes, resize with `sharp` (§3); one
  transaction: `create(memberPrivate.<id>)` with every non-system field (absent stays absent,
  `profilePhoto` replaced by `photo`); the photo, as `create(memberPhoto.<id>)`, or, when that document
  already exists (a member restored earlier), a patch of it under its observed `_rev` with the new bytes
  and a new key; when the member has no `profilePhoto` but a `memberPhoto` exists (restored after
  `purge`), that photo is kept and `profile.photo` is set from it; `create(memberPrivateBackup.<id>)`;
  `patch(<id>).ifRevisionId(_rev).set({ privateSince })`. `create` fails if the profile or the current
  backup exists, so a rerun never overwrites. A conflict or a failed photo fetch is counted and the
  member is left for the next run; nothing partial is written. When a run reports «photo not fetchable»
  members, a later run with `allowMissingPhoto: true` copies them without the photo (the snapshot keeps
  the asset reference, so `restore` can still return it) and counts them, so «not moved 0» can always be
  reached with no stored attempt counter; the report names the count. The workflow loops `copy` until a
  call moves 0 members, then stops and prints the counts by reason; failures that stay at the head of the
  `_id` order are what a run with `allowMissingPhoto`, or a look, resolves.
  Only with `pick = everyone`, it also copies `solverConfig` to
  `solverConfig.rules` and deletes the old id in one transaction under its `_rev`, and does the same for
  each legacy proposal. A member created private in R1 has no backup; `copy` skips it and `verify`,
  `seal` count it as «created private».
- **verify** (read-only): for each moved member, compare every profile field with the current backup
  snapshot (`memberPrivateBackup.<id>`, never an archived one)
  (deep equality on the JSON value; `photo` is compared by checking that `memberPhoto` exists with the
  same `sha256` when the snapshot had `profilePhoto`), then compare every leftover on `teamMembers` with
  the snapshot. Counts: equal; profile differs (expected only after an edit since the copy, reported by
  the profile's `_updatedAt` after `takenAt`); leftover differs (a write landed on the public doc after
  the copy, an I3 violation; must be 0 before `seal`).
- **writecheck** (`pick` required, each member must be moved; writes the values it already holds, so it
  changes no data, only revisions; pages by `limit`/`offset` over the group in `_id` order and answers
  `nextOffset`, the member after the last one it checked, with `moreAfter` and `last`, because eight
  members with their probes outlast one call's time budget, as the first production run of `batch3`
  showed with 7 of 8 checked; the workflow loops from `nextOffset` until `last`; an `offset` at or past the end is refused with
  `offset_past_end`, since that call would check nobody and still answer ok; the group is assumed
  stable across the pages, which holds while nobody adds or deletes members during the run): `getMemberAccess` returns role, disabled, ministries, managed
  ministries and groups equal to the profile; for each guarded reader — the `/me` availability read, the Kids
  availability read, readiness's member projection, the admin editor read, the MCP member read — the
  projected data revision equals the profile's `_rev`; then, through the real helper: re-set the
  observed `unavailableDates` under that revision (as readiness does), re-set the observed `lastSeen`
  (the ping's write, with the value already stored), and force a write of the observed `member_name`
  through the helper call that the admin editor uses (the editor itself skips unchanged fields, so it
  would write nothing; a unit test checks the editor reaches that same helper call); each write must be
  accepted under the profile's data revision, leave the profile's values unchanged and the stub's `_rev`
  unchanged. Whether Sanity gives a new `_rev` for a patch that sets identical values is not relied on:
  for the synthetic member only, `writecheck` also writes a changed `member_name` and then the original
  back, and requires the profile's `_rev` to change on each and the final value to equal the snapshot; a write with the stub's `_rev` as the expected revision gets a conflict,
  and the revision in that conflict answer lets the retry land; if the member has a photo, the signed
  URL from `memberPhotoUrl` answers 200 `image/jpeg` with the same sha256 and a tampered signature
  answers 404 (the route calls the photo route's handler in-process with a built `Request`, so no base URL is needed). Booleans only.
- **seal**: refuses while `plan` counts any `teamMembers` draft (raw), and refuses when any member of
  the `pick` group is not moved (as do `verify` and `writecheck`). For each moved member with
  leftovers that all equal the snapshot: `patch(<id>).ifRevisionId(<current _rev>).unset([<every
  leftover field>])`. A member whose leftover differs, or who has `deviceTokens`, is skipped and counted.
- **selfcheck** (read-only, `pick` required; with `everyone` it pages by `limit`/`offset` over moved
  members in `_id` order, a set that does not change while it runs, so each call fits `maxDuration`, and
  the workflow loops over pages; it refuses when any member of the group is not moved, except with
  `baseline: true`, allowed only with `pick = synthetic`, which runs the same comparisons on the
  not-moved bot right after R1 is promoted and writes nothing): runs the real read paths for
  the member and returns booleans comparing each answer with the profile: the sign-in lookup by stored
  email returns the member and a hash is present where the snapshot had one; email uniqueness sees the
  email; the `me` profile payload (name, alias, email, `notifPrefs`, photo URL); availability through
  the `/me` reader, the planner and solver month read, the Kids roster, the fairness roster and the MCP
  availability presenter; the people list and admin member list name the member; a schedule that seats
  the member names them through the schedule read; the notification audience read and the outbox
  recipient resolver resolve the email; **access**: `getMemberAccess` equals the profile (role,
  disabled, ministries, managed ministries, groups); **audiences, both ways**: the member is in the
  worship-audience read, the setlist-listener read (`outboxSweep.ts:279`) and the Jóvenes and Kids
  rosters exactly when the rule applied in code to the profile says so (worship rule of
  `app/ministries.ts:129-143`, not disabled), so a member who must be excluded is checked to be
  absent. It returns, per check, how many members of the group pass and how many fail.
- **purge** (after step 6 of the order below, and only with Frank's yes; dry run unless `apply: true`): deletes every `sanity.imageAsset`
  that no document references and that a backup snapshot names as a member's `profilePhoto`, except
  for a member who has no `memberPhoto` (copied with `allowMissingPhoto`), whose asset is kept and
  counted apart, since it is that member's only photo (old
  replaced photos of members are found the same way only if a snapshot names them, so the dry run also
  counts unreferenced image assets no snapshot names; those are left alone and reported for Frank to
  decide). After deleting, it fetches each deleted asset's CDN URL server-side and counts 404 and other
  answers (the CDN may keep a cached copy for a while; the count is rerun until all are 404 or the
  report says how many are still served).
- **restore**: §6. Requires `pick`, or `confirm: "all"`; each call takes the first `limit` members of
  the group that are still moved, always from the start like `copy` (the moved set shrinks as it works,
  so an offset would skip members), one transaction per member so each call fits `maxDuration`; the
  workflow loops until the call reports 0 still moved, and stops if a call restores 0 while some remain.
  «All» also moves `solverConfig.rules` back to
  `solverConfig` and each `setlistProposal.legacy.<id>` back to `<id>`, each in one transaction under its
  `_rev`, because code below R1 reads only the old ids. Until R2 removes them, anyone holding
  `CRON_SECRET` (GitHub, Vercel, Google Cloud Scheduler) can trigger `restore` and `purge`;
  `docs/SECRETS.md` records both next to the secret, and records `MEMBER_PHOTO_URL_SECRET` (step 6). A
  separate secret for these modes was weighed and not taken: setting a new GitHub secret needs Frank's
  hands, both modes still need `apply`, and both are gone after R2.

**Order in production** (after R1 is on `main`, the R1 prod check passed, and A1 is checked):
1. `sharpcheck`, then `plan`; record the counts. Before step 2 the report asks Frank to close or reload any open Studio
   tab, since a tab opened before R1 keeps the old schema and could write member fields onto a sealed
   stub (`verify` and the R2 workflow would catch it later; a reload closes the gap now).
2. **Synthetic member first.** The bot has no uploaded photo (`scripts/lib/dev-verify/seedDoc.ts`), so
   `writecheck` with `apply` on `synthetic` also sets a small generated test JPEG through the moved-member
   photo writer before the probes run (so `memberPhoto.member-dev-verify` exists, the signed URL is
   checked and the photo pipeline runs on a bot first) and removes it at the end of step 2.
   `copy`, `verify`, `writecheck`, `seal`, `selfcheck` with `pick =
   synthetic` (the «Verificador (bot)»; no person), each writing mode first without `apply`, then with
   it. All must pass.
3. **One real member of each kind, hidden in a batch.** The same five steps with `pick = batch3`: a
   batch of eight that the route picks with a tokened read, holding one of each kind (a worship member
   with an email, availability and a photo; a member in Kids or Jóvenes and not in worship; the disabled
   member; an admin who is not a super-admin, resolved as `role == "admin"` by the tokened read, so no
   member id is written in the public repository; left out and reported if none exists) plus four other members
   picked at random. The batch is copied in random order with one `privateSince` value, so the public
   stubs' timestamps do not single out the disabled member or the admin, and no id or kind appears in
   the logs. All checks must pass for every member of the batch, so access, exclusion from worship
   audiences and staying disabled are proven against real sealed members before anyone else is sealed. Then the untokened exposure workflow shows their fields gone (members with
   `email` and with `member_name` each drop by the number sealed).
4. **Everyone.** `copy`, `verify` (leftover differs 0), `seal`, `verify`, `selfcheck` with `everyone`,
   `plan` (not
   moved 0, leftovers 0, orphans 0, `solverConfig` root gone, root proposals 0).
5. The exposure workflow untokened: `teamMembers` with any field besides `privateSince` 0;
   `solverConfig` 0; root `setlistProposal` 0; `memberPrivate`, `memberPhoto`, `memberPrivateBackup` 0;
   the after-step-4 probes of §8 pass (the before-step-2, during-step-2 and after-step-2 probes are
   conditions of step 2 itself).
6. Vercel runtime logs for production show no new errors for one hour.
7. `purge` dry run right after step 6, then a message to Frank: `purge` deletes the 9 original photos
   for good (only the 512 px copies stay), so it waits for his yes, and the message asks him first to
   take the dataset export on his Mac (`npx sanity dataset export production`), which keeps the
   originals. Until `purge` runs, those 9 assets stay listed publicly with their file names, but no
   longer tied to any name; the report says so. Then `purge` with `apply`, then the exposure workflow.

If any step shows a count that is not as expected, stop, do not seal, and report to Frank with the
counts; `restore` is used only on his yes, except when members cannot sign in: then only the smallest
`pick` group that holds the affected members is restored, and Frank is told at once.

## 8. Exposure workflow

`.github/workflows/public-exposure.yml` (already on this branch, counts only, no secret). R1 keeps it
manual, adds counts for every profile field and `privateSince`-only stubs, and adds untokened probes,
each printing an HTTP status and a document count only. `<id>` is `member-dev-verify`, the synthetic
member (public and nameless), because it is the only member that has a profile and a photo document
early enough for a probe to mean something:
- **before step 2 (a precondition: any failure stops the migration before anyone is sealed):** the
  history probes, the GraphQL probe, and the untokened export, which must contain zero ids with a dot
  (703 dotted documents exist today, so a leak there fails this check before anyone is moved);
- **during step 2:** two untokened listens, run by `member-private-migration.yml` in the same job that
  calls the route, which dispatches `copy` and `writecheck` with `apply` only after both listeners have
  received Sanity's `welcome` event: one on `*[_id in ["memberPrivate.<id>", "memberPhoto.<id>"]]`, which
  must receive no event, and one on the public stub `*[_id == "<id>"]`, touched by the same transactions,
  which fails if any event names a dotted id or carries a member field (so a listener that leaked the rest
  of a mixed transaction is caught on the bot before any real member moves); either failure fails the step
  and stops the migration;
- **after step 2:** the document endpoint for `memberPrivate.<id>`, `memberPhoto.<id>` and
  `memberPrivateBackup.<id>`, which now exist, must answer no document;
- **after step 4:** the same document probes for every member id an untokened query returns (member ids
  are public), printing only how many documents were found in total, which must be 0, and the export
  endpoint again.
The document and export probes must find no profile, photo or backup. The history probes (`/history/…/documents/<id>` for the stub itself, whose older revisions
still hold every field, and `/history/…/transactions/<ids>`) and the GraphQL endpoint, if one is
deployed, must answer 401 or 403 untokened; any other answer fails the workflow. Sanity documents
that history requests must be authenticated (sanity.io/docs/http-reference/history); the probes check it
rather than trusting it. R2 makes the workflow run daily and on push to `main`, and fail when any of
these untokened counts is not 0: `teamMembers` with any field besides `privateSince` (GROQ cannot list
an object's keys, so the workflow fetches the stubs untokened and counts keys with `jq` against the
allowed set: `_id`, `_type`, `_rev`, `_createdAt`, `_updatedAt`, `privateSince`); `kidsPair`; `_id ==
"solverConfig"`; root-id `setlistProposal`; `memberPrivate`; `memberPhoto`; `memberPrivateBackup`; any
root-id document whose `_type` is not in §2's root list plus `homeSettings` and I7's public create
allow-list (so `kidsSchedule-<date>` Sundays, which stay public by design, do not turn it red; the stub
`teamMembers` is covered by its own key count above).

## 9. Concurrency summary

| Actor during the window | What protects the data |
|---|---|
| R1 writer vs. copy | I3: copy bumps `teamMembers._rev`; the writer's guarded patch fails and re-decides |
| R1 writer vs. seal | seal unsets only values equal to the snapshot, under the current `_rev` |
| Photo upload vs. copy | I8: a not-moved member's upload is refused in R1; a moved member's upload commits under the profile's data revision |
| Two copies at once | `create` of the profile fails for the second |
| Old `main` code | R1 on `main` before any real member moves; A1 checked |
| Studio | `teamMembers` protected (no mutating action, history restore included), fields hidden; new types read-only, with bytes and snapshots hidden |
| `solverConfig` writer vs. move | move deletes the old id under its `_rev`; a writer holding it fails and re-reads |

## 10. Effect on other work

- **AD1 (account deletion)**: its spec is revised after R2: erasing a member becomes deleting the
  profile, photo and backup and leaving an empty stub (or deleting the stub where nothing references
  it); the strong-reference limits (`loginEvent`, `kidsPair`) stay AD1's problem.
- **PR #336 (`/privacidad`)**: its text is updated after the data steps to say what stays public (§1),
  then released.
- The member whose password hash was publicly readable should change their password; Frank decides how
  to tell them.
- Old email links that point at the four July and August proposals stop opening once their ids move, and
  old in-app notices about them may open nothing.
- The iPhone reads faces from its cache first only for `cdn.sanity.io` (`RemoteImage.swift:34`); faces on
  the photo route follow `max-age`, and the URL changes each week, so an offline phone can lose a face
  sooner than 7 days after its last load. Initials show instead.
- The helper's location read adds one Sanity read per member write, including each `lastSeen` ping, and
  `priv()` adds lookups to member reads; the R1 prod check compares the Sanity request count with the
  week before against the plan's quota. Faces now come from a function as 512 px JPEGs instead of CDN
  crops, so the check after step 4 also counts photo route bytes; a smaller stored variant can follow if
  they matter.
- The service-readiness verification dataset (isolated, SECRETS.md:1017-1022) uses the same code, so its
  seed and reset scripts (`service-readiness-verification-seed.mjs`, `-reset.mjs`, `sr-verification*`)
  create profiles from R1 on; otherwise R2's profile-only reads would see empty members there.
- Studio no longer shows member names in its `teamMembers` list (the stubs are empty), and the previews
  that select a person's name go blank (`sunRole.ts:80,108`, `satRole.ts:75,103`, `specialRole.ts:132,153`,
  `setlistProposal.ts:63,307`, and the `calendarFeed`, `passwordAttempts` and `adminChatUsage` previews):
  R1 changes them to show the date or type without a name. R1 adds `teamMembers` to
  `PROTECTED_STUDIO_TYPES`, whose empty `document.actions` (`sanity.config.ts:31-35`) removes every
  mutating action at once: create, duplicate, delete, unpublish, discard and history restore. Restoring
  an old revision would otherwise republish every field on the public stub, and deleting a stub would
  orphan its profile, photo and backup; members are managed and deleted in `/admin`, as today. Joining the protected list also needs a `PROTECTED_STUDIO_TITLES` entry, puts the stubs in the read-only group of `sanity/structure.ts`, and takes `teamMembers` out of the editable list there.
- `e2e/` fixtures that write member fields create profiles from R1 on (step 2 scope), or the
  service-readiness harness cannot sign in after R2.
- The service-readiness verification deployment runs with `VERCEL_ENV=preview`, so `canonicalOrigin()`
  points its photo URLs at the dev host, which reads the production dataset; uploaded photos therefore do
  not show on that deployment (initials instead). Its checks do not use photos; this is recorded in its
  runbook rather than fixed.
