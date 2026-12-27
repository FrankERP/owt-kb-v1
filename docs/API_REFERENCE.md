# API Reference — `app/api/`

61 route handlers (`route.ts` files). Most talk to Sanity through `serverClient` (read) /
`writeClient` (write). Exceptions: `/api/practice-playlist` uses the CDN `client`, and
`/api/admin/solve` touches no Sanity at all (it calls the external solver / spawns a subprocess).

**Reads of the six protected service types** (`sunday_role`, `saturday_role`, `special_role`,
`featuredSongs`, `saturdarSongs`, `setlistProposal`) go through **`operationalClient`**
(published perspective) — `rawIntegrityClient` (raw) only inventories `drafts.*` as evidence.
A static audit fails any route that bypasses this without an exact `file + operation` exemption.
**No route is exempt from the read rule any more:** the temporary A1 handoff allowlist is empty,
and the guarded mutation routes are licensed to *write* only — a non-canonical read in one of them
still fails the audit. → [ARCHITECTURE §8](ARCHITECTURE.md#8-canonical-operational-reads).

## Authorization primitives

Defined in [`app/utils/authGuards.ts`](../app/utils/authGuards.ts):

- **`requireActiveSession()`** — requires a session with a `sanityId` **and** an active member
  (`isMemberActive`, 30s TTL). Returns the session or `null`. Any authenticated active member.
- **`requireActiveManager()`** — the above **plus** role ∈ `{super-admin, admin, content-editor}`.

Both resolve the **effective** `sanityId` (honors impersonation; a disabled impersonation target
is blocked). Roles: `super-admin` > `admin` > `content-editor` > `member`. Many routes call
`requireActiveManager()` then **narrow inline** — e.g. exclude `content-editor`, or require
`super-admin`. There is no dedicated super-admin guard function; it's an inline string check.

## Shared side-effect helpers

- `revalidateServiceViews()` → revalidates `/`, `/schedule`, `/posts/[slug]`.
- `revalidateSongViews()` → `/`, `/posts/[slug]`, `/biblioteca` (R1 — `/tag*`/`/author*` are now redirects with no cache of their own).
- `sendPush(memberIds, category, payload)` — FCM, category-gated by `notifPrefs`.
- `sendAssignmentEmails(...)` / `sendAssignmentEmailsBatch(...)` — allowlist + opt-out gated.
- `notifyProposalSubmitted(...)` — push/email fan-out for proposals. **Fail-closed on identity:**
  it resolves the role through the canonical contract and sends **nothing at all** when that
  identity is missing, ambiguous (duplicate), structurally invalid, or draft-conflicted. The
  admin email includes the proposed setlist table (no Mov. column) and lead notes when present.

> **Convention for new mutating routes:** validate → check auth → write → **revalidate the
> affected ISR pages** → fire best-effort notifications (never let a notify failure fail the
> write) → return `res.ok`-friendly JSON.

Every side effect for the protected service mutations is centralized in
[`app/utils/serviceMutationSideEffects.ts`](../app/utils/serviceMutationSideEffects.ts) — routes
build a *notice* and hand it over; they never assemble a recipient list themselves. Recipients are
derived from **committed server state across all five seat paths** through `operationalClient`, so a
`drafts.*` overlay can never widen an audience, and a client-supplied list is never trusted.
Delivery is **best-effort at-most-once**: one deferred attempt (`after()`) per committed request,
every failure logged and swallowed (`[sideEffects] <label> failed:`), never rolled back. Nothing
fires unless a business commit succeeded — prevalidation rejections, transaction conflicts, no-op
idempotent retries, unpublishes, removals, and draft edits are silent by construction. **No
exactly-once claim is made; that would need an outbox.**

---

## The protected mutation contract

Every writer of a protected service type (`sunday_role`, `saturday_role`, `special_role`,
`featuredSongs`, `saturdarSongs`, `setlistProposal`) obeys one contract: reject stale or ambiguous
state, serialize against every competing writer, and commit all business changes or none. Shared
helpers: [`serviceMutation.ts`](../app/utils/serviceMutation.ts) (error model),
[`roleWriteRequest.ts`](../app/utils/roleWriteRequest.ts),
[`setlistWriteRequest.ts`](../app/utils/setlistWriteRequest.ts),
[`proposalWriteRequest.ts`](../app/utils/proposalWriteRequest.ts),
[`roleTargetLock.ts`](../app/utils/roleTargetLock.ts),
[`roleCreationReceipt.ts`](../app/utils/roleCreationReceipt.ts),
[`specialIdentityCoordinator.ts`](../app/utils/specialIdentityCoordinator.ts),
[`roleDependencies.ts`](../app/utils/roleDependencies.ts).

### Error envelope

Every rejection (other than the auth denials, which stay `{error:"Forbidden"}` / `{error:"Unauthorized"}`):

```ts
{ error: ServiceErrorCode, message: string, conflict: boolean, details?: Record<string, unknown> }
```

`conflict: true` ⇔ the code is a conflict code ⇔ **409**. `serviceErrorStatus` **fails closed to
409** for an unregistered code. `details.issues[]` carries parse-issue tags on `invalid_request`;
`details.detail` carries a discriminator string on conflicts.

| Code | Status | Meaning |
|------|--------|---------|
| `invalid_request` | 400 | Rejected before any write (bad JSON, parse issue, non-canonical id, wrong stored `_type`). The four seat writers (roles POST and PATCH, swap, copy-instruments) also answer it for a seat clash the write would ADD (ADR-0078): `details: { issues: ["seat_clash"], seatClashes: [{ memberId, name, seats: [a, b], sentence }] }` — `sentence` is the Spanish line every client prints. |
| `forbidden` | 403 | Registered but unused — routes emit the raw `{error:"Forbidden"}` body. |
| `not_found` | 404 | The id resolves to **zero** canonical documents. |
| `stale_revision` | 409 | A client-observed document/lock revision no longer matches stored state (or the commit lost the race). |
| `ambiguous_target` | 409 | The target resolves to zero-or-many canonical documents, or a duplicate group / index disagreement. |
| `integrity_conflict` | 409 | Malformed, dangling, wrong-owner, or draft-conflicted stored state that must **never** be repaired implicitly. |
| `idempotency_mismatch` | 409 | Same `creationRequestId`, **different** canonical payload fingerprint. |
| `idempotency_key_retired` | 409 | The `creationRequestId` belongs to a receipt whose role was deleted. |
| `bootstrap_completed_reload` | 409 | Legacy lock maintenance **committed**, then the business step conflicted. Reload and retry. |
| `target_has_orphaned_dependencies` | 409 | Create target already carries orphaned setlist/proposal history. |
| `role_date_has_dependencies` | 409 | The old or destination date of a move carries dependent history. |
| `role_has_dependencies` | 409 | The deletion target carries dependent history. |
| `legacy_approval_unverified` | 409 | An `approved` proposal with no verifiable approval receipt. |

A **non-conflict** Sanity error is rethrown (→ 500), never converted into a business code.

### Client-observed revisions

A mutation never trusts a freshly fetched server revision — the client submits the revision **it
actually loaded/reviewed**, and a mismatch is `409 stale_revision` with the modal/card left open.

| Operation | Required revision fields |
|-----------|--------------------------|
| `PATCH`/`DELETE /api/admin/roles/[id]` | `rev` (role `_rev`), optional `lockRev` (the owned `roleTargetLock._rev`) |
| `POST /api/admin/roles/publish` | `roles[].rev` per `roles[].id` |
| `POST /api/admin/roles/swap` | `source.rev` + `target.rev` (seat), or `roles[0..1].rev` (team) |
| `POST /api/admin/roles/copy-instruments` | `source.rev` + `target.rev` |
| `PUT /api/admin/setlists` | `observed: {state:"single", id, rev}` or `observed: {state:"none"}` |
| `POST /api/me/proposals` | `observed` (same shape, the proposal's id/rev) |
| `PATCH /api/admin/proposals/[id]` | `rev` — the proposal revision the admin reviewed |
| `POST /api/admin/roles` (create) | none — idempotency is the `creationRequestId` receipt |

Revision strings: non-empty, ≤200 chars, no whitespace. Ids: non-empty, ≤200 chars, no whitespace,
**never** prefixed `drafts.`.

### `creationRequestId` + deterministic creation receipts

`POST /api/admin/roles` requires one bounded opaque **`creationRequestId`** per logical create
(8–128 chars, `/^[A-Za-z0-9._:-]+$/`). The server canonicalizes the *complete* create payload and
hashes it:

- **included** in the fingerprint — `roleType`, normalized `date` day key, `targetIdentity`,
  normalized `serviceName` (special only), effective `published`, `countsForFairness` **only when it
  differs from the type default** (a weekend `false`, a special `true` — so a body without it, or with
  the default, hashes exactly as before solver v3 C1, and the version marker stays 1), and the ordered/normalized
  `leads`/`bgvs`/`chorus`/`instruments`/`foh` inputs, plus a version marker;
- **excluded** — the request id itself, the role `_id`, generated `_key`s, and all timestamps.
  Ordering is codepoint, never `localeCompare`.

The **`roleCreationReceipt`** is the global create-request mutex across *every* role type and
target. Its `_id` is `roleCreate.<sha256(requestId)>`; it stores the exact `requestId` (equality is
checked against the stored value, never the digest), the `fingerprint`, the pre-generated `roleId`,
`roleType`, `targetIdentity`, and `state: committed | role_deleted`. One transaction `create`s
(never `createIfNotExists`) the receipt, creates the role, and claims/reclaims the weekend lock.

| Replay outcome | Result |
|----------------|--------|
| Same id, same fingerprint, live role carries the receipt | **200** with the committed role + `replay: true` — **no writes, no notifications, no revalidation** |
| Same id, different fingerprint (incl. a different date, role type, or special name) | **409 `idempotency_mismatch`** |
| Receipt `state: role_deleted` | **409 `idempotency_key_retired`** — the role is never recreated |
| Receipt present, result role missing/wrong type | **409 `integrity_conflict`** — never recreated implicitly |

Deleting a receipt-backed role flips its receipt to `role_deleted` **in the same transaction** that
deletes the role and vacates the lock: a durable idempotency tombstone. A later recreation is a new
logical create and needs a new request id. `MonthGenerator` mints one id per preview `DraftCard`
(distinct from the UI `localId`) and reuses it byte-for-byte across edits, partial-batch retries,
and lost responses; `ServicesPanel` mints one per add-modal logical submission.

### Weekend `roleTargetLock`

A hidden `roleTargetLock` serializes **one weekend target** (never the create-request mutex — that
is the receipt). Deterministic `_id` `roleTarget.<roleType>.<date>` from the target key
`<roleType>:<date>`; fields `targetKey`, `state: claimed | vacant`, `roleId` (a **plain string**),
`roleType`, `date`, `claimNonce`, `generation`, `createdAt`, `updatedAt`.

- `claimed` has exactly one non-empty `roleId` owning the same target; `vacate` clears `roleId` /
  `claimNonce` and **advances `generation`**. Deletion **vacates**, never deletes the lock.
- **`special_role` takes no weekend lock** — its target key is its own `_id`, so weekend lock
  derivation returns `null`. Its revision serializes ordinary same-document changes; the global
  coordinator below serializes identity claims that can involve different documents.
- Every Sunday/Saturday writer asserts or heartbeats (`set updatedAt` under `ifRevisionId`) the
  owned lock **in the same business transaction**. Wrong-owner and orphan locks are integrity
  issues, never reclaimed implicitly.

**Legacy bootstrap:** when exactly one canonical legacy weekend role has no lock, a *separate*
maintenance transaction revision-guards a no-op write of that role's own unchanged date field and
creates the claimed lock; the writer then continues only from the produced revisions. If the
business step then conflicts, the response is **`409 bootstrap_completed_reload`** — business
fields are unchanged and no notification/revalidation ran, but the lock and the advanced role
revision intentionally persist. All body/id/type/cardinality, revision, raw-draft, ambiguity, and
dependency validation runs **before** bootstrap, so an invalid request writes nothing at all.

### Global `specialIdentityCoordinator`

Special identity is the normalized `{date, service_name}` pair, so a role's own `_rev` cannot
serialize two distinct documents trying to claim the same destination. Every special create and
every date/name identity-changing PATCH therefore claims the deterministic internal document
`specialIdentityCoordinator.global` in the same transaction as the business write.

- The published-perspective operational loader accepts exactly zero or one row and refuses malformed
  ID/type/revision/version/nonce/timestamp state as `integrity_conflict`; it never repairs state.
- An absent coordinator is lazily `create`d at `version: 1` with a fresh `claimNonce`. There is no
  migration or implementation-time production write.
- A present coordinator is patched under its observed `_rev`; the claim advances `version` and writes
  a fresh nonce/timestamp so the assertion cannot be a no-op.
- A coordination conflict triggers new receipt, normalized-occupancy, and coordinator evidence. The
  business transaction is never blindly replayed. An inert coordinator may remain after code rollback.

The schema is hidden/read-only and the Studio removes every create, mutate, and delete affordance.
See [DATA_MODEL](DATA_MODEL.md#specialidentitycoordinator--one-global-special-identity-mutex) and
[ADR-0011](adr/0011-serialize-special-identities-globally.md).

### Dependency refusal policy

Normal create / date-move / delete **never** cascades, adopts, migrates, archives, or deletes
service history. Before any coordination maintenance, the writer inventories date-keyed canonical
**and** raw-draft setlists (`references(roleId)` cannot find them — they are paired by `week`),
proposals through **both** indexes (`service_ref` and target key, every status, malformed/dangling
records, raw drafts), unknown strong references, and a special service's embedded `songs`. A
destination proposal blocks even when it references another or a missing role; approved proposal
history makes ordinary date/history mutation immutable. Refusal returns the exact ids/types in
`details.dependencies[] = {id, type, kind, scope}` (`kind` ∈ `canonical_setlist`,
`raw_setlist_draft`, `proposal`, `raw_proposal_draft`, `malformed_proposal`, `special_songs`,
`unknown_reference`) under one of the three dependency codes above, and leaves every business
document byte-for-byte unchanged.

---

## Auth

### `GET|POST /api/auth/[...nextauth]`
`app/api/auth/[...nextauth]/route.ts` re-exports `GET, POST` from [`auth.ts`](../auth.ts).
NextAuth handler with two providers (Google web OAuth, email/password bcrypt). **Public** (this *is* the auth endpoint), but
each provider rejects non-members / disabled members. Side effects: writes a `loginEvent` (private
dotted id) on every sign-in; patches `googlePhotoUrl` on Google sign-in; the `jwt` callback enforces
super-admin-only impersonation and live role/revocation refresh. Full detail in
[AUTH_AND_SECURITY.md](AUTH_AND_SECURITY.md).

---

## MCP / OAuth — the AI-agent connector (super-admins: every tool; worship admins: read-only, ADR-0083; no session cookie outside consent)

Full detail — the endpoints, the [tools](MCP.md#tools), adding/revoking the connector, the kill
switch, the dev smoke procedure — is [`docs/MCP.md`](MCP.md); why client registration is stateless
is [ADR-0039](adr/0039-mcp-client-registration-is-stateless-dcr.md). **P0 status: released to
production 2026-09-24** (PR #95, `main` `c2ca5f7c`; see `docs/MCP.md`'s
[release record](MCP.md#release-record-p0-2026-09-24)). **P1 status (seven read tools —
`get_service`, `list_services`, `search_songs`, `get_song`, `get_member_availability`,
`get_participation`, `list_proposals`): released to production 2026-09-25** (PR #98, `main`
`a04edb43`; acceptance complete 7/7 on 2026-09-28 — see `docs/MCP.md`'s
[P1 release record](MCP.md#release-record-p1-2026-09-25)) — see `docs/MCP.md`'s
[P1 release checklist](MCP.md#p1-release-checklist-released-2026-09-25). **P3 status (four write
tools — `edit_setlist`, `swap_assignment`, `publish_service`, `unpublish_service`): released to
production 2026-09-28** (PR #106, `main` `7c65f2eb`; live proof on production passed the same day —
see `docs/MCP.md`'s [P3 release record](MCP.md#release-record-p3-2026-09-28) and its
[write tools](MCP.md#write-tools-p3-released-2026-09-28)). Every route here is excluded from `proxy.ts`
except the two marked **gated**. None of the excluded ones reads a session cookie; what enforces
each is named in its Auth cell — the discovery documents are **public by design**, registration
is bounded by the **redirect-URI allowlist** and hands out a **signed client id**, the token
endpoint needs a **signed code plus its PKCE verifier** (or a signed refresh token), and
`/api/mcp` checks its own **bearer token**.

| Route | Methods | Auth | Purpose |
|-------|---------|------|---------|
| `/.well-known/oauth-authorization-server` | GET | none — public by design | RFC 8414 AS metadata; `beforeFiles` rewrite to `app/api/oauth/discovery/authorization-server/route.ts` |
| `/.well-known/oauth-protected-resource`, `/.well-known/oauth-protected-resource/api/mcp` | GET | none — public by design | RFC 9728 protected-resource metadata; rewrites to `app/api/oauth/discovery/protected-resource/route.ts` |
| `/.well-known/apple-app-site-association` | GET | none — public by design | Native apps (ADR-0091): static JSON naming the one iOS app (`2NM4872N5S.com.owtBackstage.app`) that may receive `/app/callback/ios`; `beforeFiles` rewrite to `app/api/app/association/apple/route.ts`, no I/O |
| `/api/oauth/register` | POST | public — the redirect-URI allowlist; returns a signed client id (stateless, ADR-0039) | RFC 7591 DCR. The `client_id` returned IS a signed token; nothing is written to Sanity. A `client_name` that is empty after trimming (spaces, U+3000, …) is treated as absent. |
| `/oauth/authorize` | GET | **gated** — `requireActiveSession` + a live `super-admin` or worship `admin` (`mcpTierOf`) | The consent screen. Streams (`app/(client)/loading.tsx`); a foreign host or refused request never redirects the caller anywhere it didn't come from. |
| `/api/oauth/authorize` | POST, GET | **gated**, same as above, plus same-origin check | The ONLY thing that mints an authorization code (303 to the verified `redirect_uri`). GET is 405 — a code is never minted by a link, prefetch or redirect. |
| `/api/oauth/token` | POST | public — the signed code plus its PKCE verifier (or a signed refresh token and its live grant), and the signed client id | `authorization_code` and `refresh_token` grants. Public clients only (`token_endpoint_auth_method: "none"`), so client authentication is `invalid_client`: a `client_secret` in the body is a **400**; an `Authorization: Basic` header is a **401** with `WWW-Authenticate: Basic realm="owt-backstage"` (RFC 6749 §5.2). Creates the `mcpOauthGrant` and rotates its refresh `jti` on every use; a reused refresh token revokes the whole grant. |
| `/api/mcp` | GET, POST, DELETE | public — its own bearer-token check | The MCP endpoint (Streamable HTTP via `mcp-handler`). Six ordered checks — the preflight (kill switch, host, secret), the bearer token, its signature/`aud`/`iss`, its grant (30 s cache), the grant's subject/origin match, and a live tier lookup (`mcpTierOf`: super-admin or worship admin) — gate every request before it reaches the MCP server, which is one of five (`full` for a super-admin on a claude.ai grant, `fullNoApps` for a super-admin on another agent; for a worship admin `admin` = `ADMIN_TIER_TOOLS` on a claude.ai grant made at or after `ADMIN_WRITES_CUTOFF`, `adminNoApps` = the same minus the five app-only tools on another agent, `adminRead` = `READ_TIER_TOOLS` on an older grant; people and Oasis Kids tools are `SUPER_ADMIN_ONLY_TOOLS`; ADR-0083 and its addendum); see `app/api/mcp/route.ts`'s header comment. The MCP server then gets a copy carrying only an allowlist of headers — no `Authorization`, cookie or Vercel bypass header reaches a tool. Released to production: twelve tools, `ping` (P0, 2026-09-24), seven read tools (P1, 2026-09-25 — see [`docs/MCP.md`](MCP.md#tools)), each declaring `readOnlyHint: true, openWorldHint: false`, and four write tools after them (P3, 2026-09-28), each declaring `readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false` and calling the admin route's own `*Commit` module (ADR-0043). P4 (in production since 2026-10-20, PR #156) registers two more after the writes: `solve_month` (`destructiveHint: false`; stores only its private `mcpProposal` record) and `apply_schedule` (the write annotations; the v3 confirm through `commitFairnessMonths` and `createRole`, ADR-0061). The proposal editor (in production since 2026-10-21, PR #160; ADR-0062) registers three after `apply_schedule`: `check_proposal_edits` (app-only, `readOnlyHint: true`), `save_proposal_edits` (app-only) and `revise_proposal` (both annotated as `solve_month`: they store only a new private proposal version). Every tool has a strict input schema, which the SDK validates before the tool runs. Every SSE response is read to its end before the route returns, so a tool's revalidation and `after()` work finish inside the handler. |

---

## Native apps — sign-in and the app API (ADR-0091)

The native iPhone/iPad/Mac and Android apps' own door: its own secret (`APP_AUTH_SECRET`), tokens and
documents, nothing shared with the MCP routes above but the primitives. Every route answers 404 on
a foreign host and 503 with the kill switch `APP_AUTH_DISABLED` set, without the secret, or on a
Sanity failure (never a sign-out). `/api/app/v1*` and the two callback pages are excluded from
`proxy.ts`; `/app/authorize` and its POST are **gated**. Runbook: [MOBILE.md](MOBILE.md).

| Route | Methods | Auth | Purpose |
|-------|---------|------|---------|
| `/app/authorize` | GET | **gated** — `requireActiveSession`, live-active, not impersonating, not Android ≤ 11 | The confirmation screen «Entrar a la app» / «Cancelar». Validates `client_id` (`backstage-ios`/`backstage-android`), the client's ONE exact redirect (an error page otherwise), `response_type=code`, S256 PKCE, `state` (16–256 visible ASCII); `scope`/`resource` → `invalid_scope`. Mints nothing; never submits itself. |
| `/app/authorize/submit` | POST, GET | **gated**, same as above, plus same-origin (`Sec-Fetch-Site`, else exact `Origin`) | The ONLY thing that mints an app code (60 s), on `decision=allow`; `deny` → `access_denied`. 303 to the redirect with `code`, `state`, `iss`. GET is 405 with a page. |
| `/app/callback/ios`, `/app/callback/android` | GET | none — renders a fixed sentence, nothing from the query | Where a verified redirect lands outside the app. `no-referrer`, `no-store`, `noindex`. |
| `/android/latest.json` | GET | none — public, ISR every 300 s, `app/(public)` | `{versionCode, versionName, url}` of the latest Android APK on GitHub Releases, or 204 when there is none; `X-Robots-Tag: noindex, nofollow`. The Android app asks it once a day (ADR-0105). |
| `/privacidad`, `/soporte` | GET | none — fixed text, force-static, `app/(public)` | The App Store listing's privacy policy and support pages (docs/MOBILE.md «Native apps — App Store»). Excluded from `proxy.ts`; nothing in their import closure reads a session, env or Sanity (`app/(public)/__tests__/publicPagesStatic.test.ts`). |
| `/api/app/v1/auth/token` | POST | public — the signed code plus its PKCE verifier and exact redirect, or a signed refresh token and its live grant | `authorization_code` and `refresh_token` (form body). Public clients: a `client_secret` or `Authorization: Basic` is `invalid_client`. Creates the `appAuthGrant` and rotates its refresh `jti` on every use; a reused refresh token revokes the grant; a lost race is `503 temporarily_unavailable`, not revoked. An inactive member: `invalid_grant` with `error_description: account_disabled`. |
| `/api/app/v1/auth/revoke` | POST | public — the refresh token | RFC 7009 shape (`token`, `client_id`): revokes that token's grant (`app_sign_out`). 200 whatever the token; 503 only when a valid token's revocation write failed. |
| `/api/app/v1/me` | GET | bearer — `requireAppSession({ needs: "self" })` | `{id, name, alias, photoUrl, role, ministries, managesMinistries, platform}`. The proof endpoint. `managesMinistries` (K, from the live access) lets the phone give the Kids tab to a Kids manager who is not a member. |
| `/api/app/v1/services` | GET | bearer — `requireAppSession({ needs: { ministry: "worship", as: "member" } })` | «Próximos servicios»: `{today, services[]}` from today (CDMX) through +95 days. Each service: `id, kind (sunday/saturday/special), date, time, title, worshipNight, seated, mySeats, sections (voces/banda/cabina → people {name, seat, photo, mine}; no member ids), songs {id, slug, title, author, key, songKey, bpm, timeSig, cover, coverLarge, medley, leads}, teamNotes, pastorMessage`. Same rules as the web's member reads (`published != false`, published perspective, a duplicate weekend role or setlist fails closed); `mine`/`seated`/`mySeats` decided by the token's member id, never a display name; a service with no one seated and no songs is left out (`paintsDayCard`'s rule). 503 on a Sanity failure (`app/utils/appServices.ts`). N-C1: an optional `?month=YYYY-MM` (`appCalendarMonth.ts`: `parseMonthParam`, `windowBounds(month, WINDOW_MONTHS)`, the `/schedule` page's rule) reads that window instead and answers `{today, month, from, to, services}`; malformed → 400 `invalid_request` `{issues: ["month"]}` before any read. With a month, a service before today answers `canPropose: false` (the window reaches back). |
| `/api/app/v1/services/[roleId]/rehearsal` | GET | bearer — the same level | «Ensayar el setlist»: `?date=YYYY-MM-DD` (the service's own). `{rehearsal: {songs, full, mine, letras, musica}}`. `full` is the whole band's run in setlist order: `{tracks: [{slug, key, title, label, artist, cover, tone, wanted, bars}], skipped: [title]}`; `mine` the same with the `label` of the caller's instrument that day, or null; `wanted` is the service's key, only when no mix sounds in it; `skipped` the songs with no mix. `letras` and `musica` are `{url, count}` YouTube lists, or null. The web's own rules pick the mix (`pickRehearsalRun`) and the videos (`practicePlaylist`). A track names its mix; its address is asked for at play time through `/songs/[slug]/mixes/[key]`. The service is re-read with the list's own query, so a draft, another day or an unknown id is a 404. 400 for a malformed id or date; 503 on a Sanity failure (`app/utils/appRehearsal.ts`). |
| `/api/app/v1/songs` | GET | bearer — `requireAppSession({ needs: { ministry: "worship", as: "member" } })` | The Biblioteca: `{songs[]}`, the whole catalogue by title. Each song: `id, slug, title, original (the parenthetical the stored title closes with), artist, key, bpm, timeSig, cover, coverLarge, tags {slug, name}, addedAt`. A cover only from Sanity, at the web's sizes. 503 on a Sanity failure (`app/utils/appSongs.ts`). |
| `/api/app/v1/songs/[slug]` | GET | bearer — the same level | One song: `{song}` = the catalogue row plus `lyrics` (the editor's plain format: `# Coro` a heading, a blank line a stanza; null when empty), `charts {key, content, chordPro}` (as written; `chordPro` = bracketed chords the app can transpose) and `links {kind (reference/video/tutorial), label, url}` (`https` only, each URL once). Lyrics and charts stay independent (ADR-0018). `mixes {key, label, family, familyLabel, tone, bars}` are the rehearsal mixes that have a file, in the web player's order (`groupMixes`: «Banda completa» first, then families, tracks by number) and wording (`mixLabel`); `bars` is the waveform as 60 heights 0–100 (`[]` for a mix with no envelope) and `tone` may be null; a mix carries its `key`, never an address. `preferredFamily` is the family of the reader's first instrument (the token's member), or null. `history {date, day (sunday/saturday), key, leaders[]}` is «Últimas veces tocada», newest first, at most 5: past Sunday and Saturday setlists by the web sheet's rule; `leaders` is empty when no published role document names them. Each play also carries `leads` (the same people as faces: `{name, seat, photo, mine}`) and `songs`, the whole set that day in its order and in the services door's song shape, for «Set completo» (2026-12-24). 404 `not_found` for a slug with no song; 503 on a Sanity failure. |
| `/api/app/v1/songs/key-history` | GET | bearer — the same level | «Ver tonos» in the app's proposal editor (ADR-0107): `?role=&ids=`, the web door's own answer (`/api/me/song-keys`) from the same helper. 400 for malformed ids or role, 404 unless the caller leads that published service, 503 when a read fails. |
| `/api/app/v1/songs/[slug]/mixes/[key]` | GET | bearer — the same level | Where one rehearsal mix's audio lives: `{url}`, an `https://cdn.sanity.io` file, `no-store`. The app twin of `/api/audio/[songId]/[key]`: JSON instead of a 302, because the app's player cannot carry the bearer token through a redirect. Same protection and the same limit (spec 2026-09-20-rehearsal-mixes §8.1): the address is handed only to a worship member, at play time. 404 `not_found` for no such mix, a mix with no file, or a stored address that is not Sanity's CDN over `https`; 503 on a Sanity failure. |
| `/api/app/v1/admin/service-threads/[roleId]` (+ `/messages`, `/messages/[key]`, `/pastor-message`, `/team-notes`) | GET; POST; PATCH, DELETE; PUT; PUT | bearer — `requireAppSession({ needs: "manager" })`, not a content-editor, then a fresh access read | «Mensajes del servicio» on the iPhone (A-W2, ADR-0091 addendum 2026-11-28): the web dialog's read and its four writers in `app/utils/serviceThreadCommit.ts`, unchanged. The GET answers `{service, open, pastorMessage, teamNotes, proposal, serviceMessages, proposalMessages}` (the pastor's message carries its `stamp`; `teamNotes` is null, `{unavailable}` or `{text, observed}`) with names and `mine`/`editable`, never a member id (`app/utils/appServiceMessages.ts`). A write answers the SERVICE thread only (`{serviceMessages}`, null = keep what you show), `{pastorMessage}` or `{teamNotes, observed}`; refusals are `appRefusal`'s `{error, conflict, details?.issues}`. POST and the pastor PUT notify the leads exactly as on the web; the POST has no idempotency, so the app reads the thread before any resend. Bodies: `native/contract/service-message-bodies.json`. |
| `/api/app/v1/admin/publication/[roleId]` | GET | bearer — `requireAppSession({ needs: "manager" })`, not a content-editor, then a fresh access read | The iPhone's «Publicación» (A-W3, ADR-0091 addendum 2026-11-30): `{service {id, kind, date, time, title, leads}, team [{seat, names}], setlist (none/incomplete/ready/other), state (draft/published), rev, ready, canPublish, canOverride, canUnpublish, workflow, hard, refusals ([{code, label}]), assignees}`, every field from ONE `loadServiceReadinessSources()` snapshot (`buildAppPublication`, verdict by `publishRefusalFor`). Names only. 404 for an unknown id; 503 when the snapshot throws or its `roles` source failed. Sends nothing. |
| `/api/app/v1/admin/publication/[roleId]/publish` | POST | the same, wrapped in `withVerificationRunContext` | `{rev}` → `publishReady({mode: "ready", roles: [{id, rev}]})`; `{rev, acknowledgedBlockers}` → the override mode. The door builds the body (`appPublishBody`); any other client field is ignored. `200 {published: true}`; a refusal through `appRefusal`; a throw 503. Notices as the web's publish. `maxDuration = 60`. |
| `/api/app/v1/admin/publication/[roleId]/unpublish` | POST | the same, wrapped | `{rev}` → `unpublishRoles({roles: [{id, rev}]})` (`appUnpublishBody`). `200 {unpublished: true}` (an already-draft service included); a refusal through `appRefusal`; a throw 503. Notifies nobody. `maxDuration = 60`. |
| `/api/app/v1/admin/team-edits/[roleId]/check` | POST | bearer — `requireAppSession({ needs: "manager" })`, not a content-editor, a malformed id 404, then a fresh access read | The iPhone's «Editar equipo» check (A-W4, ADR-0091 addendum 2026-12-02): `{month, edits, seat?}` in `check_service_edits_app`'s schema, narrowed to ONE service at the door (`teamEditCheckIssues`: only `place`, `clear` and `exchange` of this service, at most 40 edits, a `seat` of this service; anything else 400 `invalid_request` before the editor). The chat card's server editor judges it (`checkServiceEditsAppResult`, label `app_check_team_edit`) with the member read bound to the LIVE role. The answer is `appTeamEditAnswer`'s: the editor's structured answer without its model text (`lines`), the board and `warnings` narrowed to this service, a refusal's `sentence` kept only for the planner's reasons about a person or rule, `monthCheck` as `{checked, rules}`; 404 when the month's board has no such service; 503 when the editor threw. Members are month tokens, never ids. Writes and sends nothing. `maxDuration = 60`. N-C1: the answer's board members and `candidates` carry `photo` (the app's 144 px face, looked up by token, https only); the chat card's check answers without it. |
| `/api/app/v1/admin/team-edits/[roleId]/save` | POST | the same, wrapped in `withVerificationRunContext` | `{month, changes}` with exactly ONE change of this service, `unit: [roleId]` (`teamEditSaveIssues`), as the check answered it. The editor's save (`saveServiceEditsResult`, label `app_save_team_edit`) re-reads, sorts already/changed/to-save and writes through `editRole` with the notices inline, as the chat's save. Answers `{ok, month, services: [{service, status}]}` (+ `noticesUnconfirmed` when the notices could not be confirmed), or the editor's refusal (`{refused, code, detail?, retry?}`); an editor throw is `200 {refused: true, code: "outcome_unknown"}`, and the same body again is idempotent («ya estaba»). `maxDuration = 60`. Bodies: `native/contract/team-edit-bodies.json`. |
| `/api/app/v1/admin/setlists/[roleId]` | GET | bearer — `requireAppSession({ needs: "manager" })`, not a content-editor, a malformed id 404, then a fresh access read; wrapped in `withVerificationRunContext` | The iPhone's «Editar setlist» read (A-W5, ADR-0091 addendum 2026-12-03): the service the id names (exactly one canonical role, else 404; no valid date 409 `integrity_conflict`), read through `/admin`'s own editor read (`readSetlistEditor`, `setlistEditorRead.ts`) for the week and kind the ROLE says. Answers `{role: {id, kind, date, title, published, worshipNight}, editable, issue, observed?, songs: [{songId, title, author, originalKey, playKey, medleyTag, leads: [{id, name, inLead}]}], leadRoster, recentSongs, previousKeys}`; `editable`/`issue` are the web editor's `canEditSetlistResponse` over the web's body, and a non-editable answer carries no rows and no `observed`. A worship night's leaders outside Lead are named through `loadMemberNamesByIds` and marked `inLead: false`. 503 on a failed read. Sends nothing. |
| `/api/app/v1/admin/setlists/[roleId]` | PUT | the same, wrapped in `withVerificationRunContext` | `{date, observed, songs: [{songId, play_key, medley_tag?, leadIds?}]}` (strict, at most 60 rows). Gates in order: the body (400 `invalid_request`; a key over 24 characters 400 `key_too_long` with its `position`), the role, `date` equal to the role's (else 409 `date_changed`: a moved weekend would create a setlist the admin never saw), the writer's own loader and `compareObservedTarget` (409 `stale_revision`), E1 (409 `invalid_content`), E4 over ONE `loadSongTitles` read (409 `unknown_song` with its `position`; a failed read 503 `unavailable`), leaders (400 `leads_not_allowed` off a worship night; 409 `lead_changed` for one no longer in Lead, also when the writer's own load refuses a row's `leadIds`). Then `saveSetlist` with the web editor's body, its push and its debounced notice. Answers `{ok: true, created}` or `{refused: true, code, detail?, position?}` with the writer's status, never its text; a writer throw is 503 `outcome_unknown` (the commit may have landed). `maxDuration = 60`. Bodies and codes: `native/contract/setlist-edit-bodies.json`. |
| `/api/app/v1/admin/month-plans` | POST | bearer — `requireAppSession({ needs: "manager" })`, not a content-editor, then a fresh access read (`freshAdminAccess`, which also binds the principal: a super-admin's member read spans every ministry, an admin's worship only) | The iPhone's «Generar mes» solve (A-M1, ADR-0091 addendum 2026-12-04): body = `solve_month`'s input (`SOLVE_MONTH_INPUT`); calls `solveMonthResult` in process (label `app_solve_month`) and answers `appMonthSolveAnswer`: `{ok, outcome: "stored"\|"store_failed"\|"nothing_to_create", proposal, expiresAt, months, runLine, stages, notices, services, unfilled, refusedSpecials, leftOut, unavailability, fairness}` or `{refused, code, detail?, retry?, reasons?}`; a tool throw is 503 `{error: "unavailable"}`. Never the tool's text. Writes no service and no record; `maxDuration` 60. |
| `/api/app/v1/admin/month-plans/apply` | POST | the same (not wrapped: the drafts are `published: false`, so it sends no mail) | `{proposal, waivers?}` strict (`APPLY_SCHEDULE_INPUT`, the tool's own schema; A-M2). Calls `applyScheduleResult({ proposal, waivers? })` (label `app_apply_month`); a version with waivers is refused before any write unless they are repeated, `{refused, code: "invalid_request", detail: "waivers", expectedWaivers}`: the records, then the drafts, by receipt, safe to repeat. Answers `appMonthApplyAnswer`: `{ok, complete, months, services: [{month, service, date, status, code?, clash?}], recordsSaved?, next?, retry?}` or `{refused, code, detail?, retry?, next?}`; a tool throw is `{refused: true, code: "outcome_unknown"}` (repeat with the same proposal). A row's `detail` is never forwarded. |
| `/api/app/v1/admin/month-plans/edits/check` | POST | the same as `/month-plans` | The iPhone's «Editar la propuesta» check (A-M2, ADR-0091 addendum 2026-12-05): `{proposal, service, edits ≤ 40, seat?}` strict; edits are `place`/`clear`/`exchange` inside `service` (never `move`), else 400 `invalid_request` with `details.issues`. Calls `checkProposalEditsResult` (label `app_check_proposal_edits`): with edits, a no-edit call first (the base), then the request. Answers A-W4's shape `{ok, board (the one service), changes, warnings, candidates?, refusal?, monthCheck?}`; `changes` is `[]` for no edits or no net change, else one `{service, lines, diff, edits, confirms}`; `warnings` are `{service, sentence, confirm?}`, `confirm: true` on what the save confirms. A refusal is `{refused, code, detail?, retry?}` (never `successor`/`next`); the service absent or not editable is 404; a throw is 503. Stores nothing; `maxDuration` 60. N-C1: the answer's board members and `candidates` carry `photo` (the app's 144 px face, looked up by token, https only); the chat card's check answers without it. |
| `/api/app/v1/admin/month-plans/edits/save` | POST | the same | `{proposal, service, changes}` strict, `changes` = the check's one change sent back as it came (`lines` ≤ 40 × 4000 chars and `diff` bounded and ignored). Calls `saveProposalEditsResult` (label `app_save_proposal_edits`) with `saveId` = `app-` + 40 hex of sha256 of the body; `superseded` is asked once more; a replayed answer is completed by a no-edit check on the child. Answers `{ok, proposal, revision, expiresAt, checked, services (the solve's shape + id), waivers}` or `{refused, code, detail?, retry?, diff?}`; an unknown store outcome or a throw is `{refused: true, code: "outcome_unknown"}` (repeat the same body). Writes a new proposal version only; no service, record or mail. |
| `/api/app/v1/admin/month-edits/check` | POST | bearer — `requireAppSession({ needs: "manager" })`, not a content-editor, then a fresh access read that binds the member read to the LIVE role (`openMonthEditDoor`) | The iPhone's «Editar mes» check over a SAVED month (A-M3, ADR-0091 addendum 2026-12-06): `{month, edits ≤ 200, seat? \| targets? \| fill? \| copy?, incoming?}` (`APP_MONTH_CHECK_INPUT`, the month door's own schema; one lookup at most; `incoming` = one service of another month moving in, only with exactly its own header date edit, else 400 `invalid_request` with `details.issues`). Edits are `place`/`clear`/`exchange`/`move` (members as month tokens, `force` per edit), `header` (`date`, `name`, `time`, `countsForFairness`, `confirms`) and `row` (`kind: instrument\|foh`, `label`). Calls `checkServiceEditsAppResult(…, "app_check_month_edit", { month: true })`: the whole list replayed on the stored month, every changed service judged as a diff, signed, a waiver minted per forced rule or confirmed finding. Answers `{ok, board, verdicts, changes, groups, warnings, monthCheck, participation, seatFindings, needsCard?, unconfirmed?, maxGroup?, refusal?}` or a lookup's `candidates`/`targets`/`fill`/`copy`; each board service carries `published`, `rev`, `dateLocked`, `storedDate`, `countsForFairness` and a special's `name`/`time`. The editor's `lines` never reach the phone; a refusal keeps its sentence only for `MONTH_HUMAN_REFUSAL_CODES`. Read-only; 503 on a throw; `maxDuration` 60. Bodies and answers: `native/contract/month-edit-bodies.json`. N-C1: the answer's board members and `candidates` carry `photo` (the app's 144 px face, looked up by token, https only); the chat card's check answers without it. |
| `/api/app/v1/admin/month-edits/save` | POST | the same, wrapped in `withVerificationRunContext` | `{month, changes}` (`SAVE_SERVICE_EDITS_INPUT`), `changes` exactly as the check answered them. Calls `saveServiceEditsResult(…, "app_save_month_edit", { allowDateMove: true })`: fresh read, every signed change verified and re-judged, a waiver required for every rule it breaks, then one service at a time through `editRole` with its inline notices; a signed target may carry a new date, which `editRole` moves (lock, identity, dependencies). Answers `{ok, month, services: [{service, status}], next?, noticesUnconfirmed?}` or `{refused, code, detail?, retry?, services?}`; a throw or an unstructured answer is `{refused: true, code: "outcome_unknown"}` (the phone repeats the SAME body: what landed reads «ya estaba»). |
| `/api/app/v1/admin/month-services` | POST | the same, wrapped | «+ Nuevo servicio»: `create_service`'s input (`CREATE_SERVICE_INPUT`), the date in this CDMX month to +3 and not before today (else 400). Calls `createServiceResult` (label `app_create_service`): one EMPTY, UNPUBLISHED service through `createRole`, idempotent by receipt. Answers `{status: "created"\|"already", service?}` or `{refused, code, detail?}`; unknown is `outcome_unknown` (repeat the same body). |
| `/api/app/v1/admin/month-swaps` | POST | the same, wrapped | «Intercambiar»: `{month, kind: "team"\|"section", path?, services: [{serviceId, rev}, {serviceId, rev}]}`; `month` is taken off and the rest parsed with `SWAP_ASSIGNMENT_INPUT`; both STORED dates in `month` and today or later (else 400; a failed read 503). Calls `swapAssignmentResult` (label `app_swap_month_services`): `swapRoles` asserts both revisions and both locks in ONE transaction, judges no rule, queues each published service's notices. Answers `{ok, services: [{service, rev}]}` or `{refused, code, detail?, service?}`; anything else `outcome_unknown`, which the phone settles by re-reading the month, never by a resend. |
| `/api/app/v1/admin/month-deletes/check` | POST | the same (not wrapped: read-only) | «Limpiar mes…»: `{month, include: "drafts"\|"all"}` strict (no `services`). Calls `checkServiceDeletesResult` (label `app_check_month_deletes`) and answers its structured content without `lines`: `{ok, month, deletes: [{service, baseRev, line}], token, kept, publishedSkipped, overflow}`. 503 on a throw. |
| `/api/app/v1/admin/month-deletes/delete` | POST | the same, wrapped | `{month, deletes, token}` = the check's list and token echoed untouched (`DELETE_SERVICES_INPUT`). Calls `deleteServicesResult` (label `app_delete_month_services`): one role DELETE at a time through `/admin`'s writer, never a past service; a published service's team is told. Answers `{ok, month, services: [{service, status}], next?}` or a refusal; unknown is `outcome_unknown` (repeat the same body: what is gone reads «ya no existe»). |
| `/api/app/v1/admin/fairness` | GET | bearer — `requireAppSession({ needs: "manager" })`, not a content-editor, a valid `?month=` (else 400), then a fresh access read | «Equidad · saldo acumulado» (A-M3 D5): the web GET's own ledger call (horizon 1) projected by `fairnessProjection`: `{month, engine, environment, registrable, recordBinds, record?, storedServices, recordsSince, balanceStart, span, chips, diagnostics, tabs: [{tab, label, rows (each `tabRows` row with the month's member TOKEN for its id, «Motivo» included), out}]}`. No member id anywhere. Read-only; 503 on a failed read; `maxDuration` 30. |
| `/api/app/v1/admin/fairness/register` | POST | the same as the month doors, wrapped (a delivery-capable import; it sends nothing) | «Registrar elegibilidad de {mes}» (A-M3 D11): `{month, expectedRev: string\|null}` strict. The door builds the record ON THE SERVER, as the web panel does in the browser: `resolveMonthEligibility` over fresh reads of the saved rules (`readRules`) and the members, `source: "manual"`, `recordedBy` the principal, then the web route's own `commitFairnessMonths` (engine gate, validation, `executeFairnessMonthWrites`; a stale `expectedRev` refused). Answers `{status: "created"\|"replaced"\|"unchanged"}`, `{refused: "eligibility", lines}` (the resolver's own lines), `{refused: true, code, detail}`, or `outcome_unknown`; a read that failed before the commit is 503. |
| `/api/app/v1/admin/rules` | GET | bearer — `requireAppSession({ needs: "manager" })` as the first statement of a function wrapped in `withVerificationRunContext` (like the two below), not a content-editor, then a fresh access read | «Reglas del planeador» (A-M4, ADR-0091 addendum 2026-12-08): `readRulesForApp` (the raw rules, the planner roster and the rule-people roster; the chat plan's lossless gate) projected by `rulesView`. Answers `{present: false}`, or `{present: true, editable, message? (when not editable), rev, view}` with `view = {vocabulary, lists, voices, cards, pairs, groups, instruments, warnings}`: the server's chips and sentences, clauses in wire words, people as `send` strings and opaque `pkey`s (no member id), each list row's and voice's own verdict on whether an op can name them. 503 without `MCP_OAUTH_SECRET` or on a failed read. |
| `/api/app/v1/admin/rules/check` | POST | the same, wrapped in `withVerificationRunContext` | `{edits}` (`CHECK_RULE_EDITS_INPUT`, the chat's: ≤ 30 ops, strict; `cleanRuleEdits` first). Calls `checkRuleEdits` (ADR-0084). Answers `{ok: true, unchanged: true, rev, noops, notes, existing}`, `{ok: true, unchanged: false, rev, items, noops, notes, existing, token, after}` (`items` typed `RuleLineItem`s; `after` the rules as they would read; a token over `{rev, edits, lines}`, 30 min), or `{ok: false, code, message}` with 404 `absent`, 422 `lossy`/`edit`, 409 `changed`; 400 `invalid_request` for a body the schema refuses. Read-only; 503 without `MCP_OAUTH_SECRET` or on a throw. Bodies: `native/contract/rules-bodies.json`. |
| `/api/app/v1/admin/rules/save` | POST | the same, wrapped | `{edits, token}` (`SAVE_RULE_EDITS_INPUT`). Calls `saveRuleEdits` with the session's member as `updatedBy`; the token must match the fresh `{rev, edits, lines}`. Answers `{ok: true, saved: true, items}`, `{ok: true, saved: false}`, or `{ok: false, code, message}` (`not_the_checked`/`expired`/`changed` 409, `edit`/`lossy` 422, `absent` 404); 400 `invalid_request` for a body the schema refuses; 503 without `MCP_OAUTH_SECRET` (before any write). A throw after the token key is 500 `{error: "unknown"}`: only a reread can tell whether the one write landed. |
| `/api/app/v1/admin/availability` | GET | bearer — `requireAppSession({ needs: "manager" })` as the first statement of a function wrapped in `withVerificationRunContext` (like the three below), not a content-editor, then a fresh access read | «Disponibilidad» (A-M5, ADR-0079 and ADR-0091 addenda 2026-12-08): the web tab's panel read (`readConflictPanel`) and a new overview (`appAvailabilityRolesQuery`: the next 14 worship services from CDMX today, drafts included, all five seat kinds) read in parallel and projected by `projectAvailability`: `{readAt, blocked: null\|"incoherent"\|"engine", blockedMessage?, counts: {toResolve, kept}, people: {[token]: {name, photo}}, open: [{key: {roleId, date, person}, roleRev, recordRev, serviceKind, published, service, note, options: [{replacements, seats}], none?, fallbacks?: [{replacements, seats, waive, breaks: [{line}]}]}], kept, applied, overview: {services, people, unassignedUnmarked}}`. People are tokens (`memberToken(key, "app-availability", id)`), never ids; a fallback's break keys cross only inside `waive`, sealed with AES-256-GCM (`availabilitySeal.ts`). The member scope is the web tab's (a live super-admin reads every ministry). 503 without `MCP_OAUTH_SECRET`, on a failed read, or when the panel answers `no_token`/`sources`. Bodies: `native/contract/availability-bodies.json`. |
| `/api/app/v1/admin/availability/apply` | POST | the same, wrapped | «Aplicar», «Aplicar esta», «Aplicar de todos modos»: `{key, rev, replacements: [{rowId, to: token\|null}], waive?}` echoed from the read (zod strict; 1–12 replacements; `waive` ≤ 12 KB). Reverses every token over the fresh roster plus the role's seated ids, opens the seal (it must name the same role, rev and person), then calls `applyAvailabilityFix` (ADR-0079) with the session's member as actor. Answers `{ok: true, recorded}`; 409 `{ok: false, code: "changed"}` for any writer 409, a stale token or seal, or a 400 `seats`; 409 `unjudgeable` («No se pudo revisar: …»); a seat clash `{code: "clash", message}` with its status; any other refusal `{code: "refused"}`; 400 `invalid_request` for a body the schema refuses; 503 without `MCP_OAUTH_SECRET` or on the door's own failed read (nothing written). A throw or a writer 5xx is 500 `{error: "unknown"}`: only a reread can tell. |
| `/api/app/v1/admin/availability/keep` | POST | the same, wrapped | «Mantener así» and «Deshacer»: `{key, serviceKind, published, kept, rev?}` (`rev` = the RECORD revision, absent when no record exists). Reads the role: missing, another day or type, or the person not seated on it → 409 `changed`; `published` is the role's as read (the body's is ignored). Then `setConflictKept`. Answers `{ok: true}`, 409 `changed`/`unjudgeable`, 400 `invalid_request`, 503 as above, 500 `{error: "unknown"}` on a throw. |
| `/api/app/v1/admin/availability/sweep` | POST | the same, wrapped (no body) | «Revisar ahora»: the web route's sweep (`startedAt` right after the guard, `acts` only on Production and when the sweep is not disabled). Answers `{ok, mode: "act"\|"dry", message}` with the web's sentences, 200 or 503 as the web; 500 on a throw. Emails go to admins as from the web. |
| `/api/app/v1/me/availability` | GET | bearer — `requireAppSession({ needs: "self" })` as the first statement of a function wrapped in `withVerificationRunContext` (like the POST); any active member | «Mi disponibilidad» (M-D1, ADR-0091 addendum 2026-12-08): the member's own days and the calendar around them, read in parallel (the member, the services from today to `horizon().limit`, and the Jóvenes meetings when the page would show them): `{readAt, today, until, days: [{date, note: string\|null}], services: [{date, tones}], rehearsal, jovenesNotice, upcoming}`. `tones` come from `serviceDayTones` (`availabilityCalendar.ts`), the page's own. 503 on any failed read or a missing member. Sends nothing; `force-dynamic`, `maxDuration` 60. Bodies: `native/contract/my-availability-bodies.json`. |
| `/api/app/v1/me/availability` | POST | the same, wrapped (its `after()` trigger can mail admins) | `{changes: [{date, marked, note?}]}` (zod strict; 1–800 changes, unique dates; a mark needs a real day; a note only with a mark, ≤ 2000 after trim). A fresh access read first (inactive → 401 `account_disabled`, failed → 503), then the changes apply to a FRESH read (`memberAvailabilityCommit.ts`, the web PATCH's writer): days before today land in `droppedPast`, marks past today + 366 in `droppedOutside`; a result equal to the stored state writes nothing (a repeat is harmless). The commit runs under `ifRevisionId`; a conflict re-applies the changes once on the winner's state, a second is 409 `{ok: false, code: "busy", message}`. Answers `{ok: true, days, upcoming, droppedPast, droppedOutside}`; 400 `invalid_request`; 503 on a failed read; 500 `{error: "unknown"}` on a throw at the commit (only a read can tell). A landed write schedules `memberTick` in `after()` with the added/removed days, as the web PATCH does. In the same `after()`, first, a worship member's «Cambió su disponibilidad» goes on their private `memberActivity` record (MA1, `recordAppActivityIfWorship`), only when the stored days changed; the door stays ministry-neutral and its answer is unchanged. |
| `/api/app/v1/jovenes` | GET | bearer — `requireAppSession({ needs: { ministry: "jovenes", as: "member" } })` first, then `rolloutAllows("jovenesEvents")` (404 `not_found`) | J1 (ADR-0091 addendum 2026-12-10): one `readMinistryEvents` read in MEMBER mode for everyone, today − 21 … today + 365, plus `readSaturdaySets`. `{today, plans, lede: {count, mine}, groups, parts (the form's words, D6), filters, home: {next, upcoming, later, turns, turnsTotal, previous}, meetings: [{token, rev, date, time, arrival, place, heading, published, audience, seats, program, notes, mine, editsProgram, forms}]}`; no dotted id, member id, creator or lesson. 503 on a failed read. `force-dynamic`, no `revalidate` (G1). Bodies: `native/contract/jovenes-bodies.json`. N-C1: `?month=YYYY-MM` reads that three-month window (same reader, member mode); malformed → 400. |
| `/api/app/v1/jovenes/meetings/[token]/parts/[part]` | PATCH | the same guard and rollout, as the first statement of a function wrapped in `withVerificationRunContext` (its notices can mail) | «Mi parte» from the app: only `_rev`, `note`, `music`, `helpers` reach `updateMinistryEventPart(actor, "jovenes", token, part, body)` (a non-object body → `null` → the writer's 400). `{ok: true, rev}`; notices in `after()` only on success. 404 `gone`, 409 `stale`, 403 `part_forbidden` + `message` (an inactive actor → 401 `account_disabled`), 400 `{error: code, message}` in Spanish, a throw → 503. `maxDuration` 60. |
| `/api/app/v1/jovenes/planner` | GET | bearer — `requireAppSession({ needs: { ministry: "jovenes", as: "planner" } })` first, then `rolloutAllows("jovenesEvents")` | J2a (ADR-0091 addendum 2026-12-10): «Planear Jóvenes»'s month (`?month=YYYY-MM`, else the CDMX month), one `readMinistryEvents` read in EDITOR mode for the month plus `readJovenesPeople({ awayFor, today })` for a Jóvenes admin (bare `readJovenesPeople()` for anyone else, so no marked day is read). `{month, title, lede, today, prev, next, viewer: {isManager, canCreateGroup, led, groups: [{id, name, monogram}]}, saturdays: [{date, meetings: [card]}], groupMeetings, map, whatsapp, people: [{token, name, groups, away?}], newSaturday, newGroup, classesHref}`; a card is `{token, rev, date, heading, published, time, arrival, place, notes, audience, kind, columns, awayNames, createdByName, createdByMe, canEdit, form}` with the web's form (people as `app-jovenes` tokens). `away` and `awayNames` only for a Jóvenes admin. 503 without the token key or on a failed read. Bodies: `native/contract/jovenes-planner-bodies.json`. |
| `/api/app/v1/jovenes/meetings` | POST | the planner guard and rollout, as the first statement of a function wrapped in `withVerificationRunContext` | Create: `{token (lower-case UUID v4), kind: "saturday"|"group", form}` exact keys; the door reverses the tokens, runs the web's `saturdayProblem`/`groupEventProblem`, builds the body with `saturdayBody`/`groupEventBody` and calls the writer. `{ok: true, rev}`; notices in `after()`. 409 `already_created` (a repeat of the same token), 403 `not_allowed` + message, 400 `invalid_body`/`invalid_member`/`invalid_form`/the writer's code + message, an inactive actor → 401 `account_disabled`, a throw → 503 `unknown`. |
| `/api/app/v1/jovenes/meetings/[token]` | GET, PATCH, DELETE | GET: the guard `as: "member"` (D3b); PATCH and DELETE: `as: "planner"`; all wrapped, then the rollout | GET `?date=YYYY-MM-DD`: one meeting as J1's body (`{…, meetings: [one]}`), read in the page's mode, so a planner opens a draft; 404 `gone` when the reader does not see it on that date. PATCH `{rev, seenDate, kind, form}`: 409 `stale` first when the stored revision moved, then the create's checks; a class row or a kind/audience mismatch → 400. DELETE `{rev}`. Same answers as the create (409 `stale`, 404 `gone`). |
| `/api/app/v1/jovenes/meetings/[token]/program` | GET, PATCH | the guard `as: "member"`, wrapped, then the rollout | GET `?date=`: `{token, rev, date, dayTitle, name, lines (the web's program form, people as tokens), parts: [{part, people, filled}], steps: [{ref, label}] (every step in the meeting's order, ADR-0104), speakers, people, max}`; 403 `not_allowed` unless `showsProgramEditor` (no date cut). PATCH `{rev, seenDate, lines, order?}` (`order`: the steps' refs; an app from before sends none and the stored order stays): built with `programSave` or `programBody` (a part line's `note`/`music`/`helpers` ride along untouched), the writer decides who may. Answers as above. |
| `/api/app/v1/jovenes/classes` | GET, POST | the planner guard (`as: "planner"`) as the first statement of a function wrapped in `withVerificationRunContext`, then the rollout | J2b (ADR-0091 addendum 2026-12-10): GET `?group=` one group's class rosters (the first plannable group when absent; 403 `not_allowed` «No planeas las clases de este grupo.» for one the reader does not plan): `{today, group, groups, rosters: [{series, held, total, past, months: [{month, label, classes}]}], people (the group's members, `away` per `awayVisibleTo`), newClass, newBook}`; a card carries `token, rev, date, title, time, place, notes, published, track, done, open, responsable {name, photo, mine}, awayNames, form`. POST `{token, form}` creates one class (the web's `ClassForm` with `app-jovenes` tokens; `classProblem`; `classBody`). |
| `/api/app/v1/jovenes/classes/[token]` | PATCH | the same, wrapped | `{rev, seenDate, form}`: edits a class (stale → 409 before any token is reversed; another group → 400; the stored responsable's key kept). |
| `/api/app/v1/jovenes/classes/[token]/done` | POST | the same, wrapped | `{rev, seenDate, done}`: «Hecho», the stored lesson with `done` replaced (a «No hubo clase» row → 400). |
| `/api/app/v1/jovenes/classes/book` | POST | the same, wrapped | «Nuevo libro»: `{form (BookForm), tokens (one lower-case UUID per row), from}` creates rows `from ..< from+10` with `announce: false`; `{ok: true, created}`, `{ok: false, created, error, message}` (a writer refusal mid-chunk), a refusal with no `created` (before any write), 503 `unknown` / `temporarily_unavailable`. A 409 `already_created` counts as done. |
| `/api/app/v1/jovenes/classes/[token]/shift` | GET, POST | the same, wrapped | GET: «Recorrer»'s preview `{rev, moves: [{token, title, from, to}], collisions, marker}` (400 `invalid_shift` with the writer's words for a held or «No hubo clase» anchor). POST `{rev, seenDate, marker, moves}` → `shiftMinistryLesson`; 409 `shift_done` (a held later class, the writer's words) or `shift_changed`. |
| `/api/app/v1/jovenes/classes/[token]/swap` | POST | the same, wrapped | «Cambiar con…»: `{rev, seenDate, with: {token, rev, seenDate}}` → `swapMinistryLessons`; both classes read by token and date and both groups checked plannable first. |
| `/api/app/v1/kids` | GET | bearer — `requireAppSession({ needs: {ministry: "kids", as: "member"} })` (super-admin passes) | K1 (ADR-0091 addendum, Kids): the next 8 PUBLISHED Sundays from today (CDMX), from `KIDS_MEMBER_SUNDAYS_QUERY` (`kidsMemberSundays.ts`, the `/kids` page's own): `{today, canPlan, sundays: [{date, mine: [label], seats: [{seat, label, pair: name\|null, mine}]}]}`. No member or pair id crosses. 503 on a failed read. Bodies: `native/contract/kids-bodies.json`. N-C1: `?month=YYYY-MM` answers that three-month window's published Sundays (`KIDS_MEMBER_WINDOW_QUERY`, no cap) instead of the next 8; malformed → 400. |
| `/api/app/v1/kids/planner` | GET | bearer — `needs: {ministry: "kids", as: "manager"}` | `?month=YYYY-MM` (else 400 `invalid_month`): `{month, today, sundays, saved: [{date, published, seats}] (drafts included, `readKidsMonthSchedules`), history: [{date, seats}] (published, the 3 prior months), pairs: [{id, name, room, active, order, members: [token\|null]}], people: [{token, name, away}]}`. Members are `app-kids` tokens; `order` is the pair's `localeCompare` rank. 503 `temporarily_unavailable` without `MCP_OAUTH_SECRET` or on a failed read. |
| `/api/app/v1/kids/generate` | POST | the same | `{month, seed, exclude (≤ 50 fingerprints of ≤ 4000 chars)}` → `proposeKidsMonth`: `{proposal: [{date, seats}], warnings: [{date, seat, pairId, member: token\|null}], unfillable: [{date, seat}], seed, fingerprint, exhausted}`. Writes nothing. |
| `/api/app/v1/kids/sundays/[date]` | PUT | the same, the first statement of a function wrapped in `withVerificationRunContext`; then a FRESH access read (inactive → 401, no longer a Kids manager → 403) | `{seats: {seat: pairId\|null}, published?, seen: {seats, published}\|null}`. A real Sunday only (400 `not_sunday`). The door reads that Sunday (`readKidsSunday`): two rows → 409 `duplicate`; a stored state other than `seen` → 409 `changed` with `current`; then `saveKidsSunday`. `{ok, saved: {seats, published}}`; a writer refusal (an unknown or retired pair included) → 400 `invalid` with Spanish words; a throw → 503 `unknown`. |
| `/api/app/v1/kids/pairs` | POST | the same, wrapped | `{name, room, members: [token, token]}` → `createKidsPair`; an unknown or repeated token → 400 `bad_member` before the writer. 201 `{ok, id}`. No idempotency key: a lost answer may have created it (the phone re-reads). |
| `/api/app/v1/kids/pairs/[pairId]` | PATCH | the same, wrapped | any of `{name, room, members, active}` → `patchKidsPair` (each a plain `set`, last write wins). `{ok: true}`; a dotted or unknown id → 404 `gone`. |
| `/api/app/v1/kids/people/[token]/availability` | POST | the same, wrapped | `{changes: [{date, away}]}` (≤ 800, real dates) as end states on a fresh read of that volunteer's days under its `_rev` (`setKidsAvailability`); stored notes kept; equal → no write; a conflict re-applies once, a second → 409 `busy`. `{ok, away}`; an unknown token → 404. |
| `/api/app/v1/me/push-device` | POST | bearer — `requireAppSession({ needs: "self" })` as the first statement; any active member. Sends nothing, so not wrapped | N-P1 (ADR-0091 addendum 2026-12-09): this install's FCM token, `{token}` (zod strict; `PUSH_TOKEN_RE`). `appPushDeviceDoor.ts` → `appPushDeviceCommit.ts`, the ONE device writer: one private `appPushDevice.<sha256(token)>` per token bound to the session's member, grant and origin; a token held by another member is CLAIMED (the phone posts at every sign-in), the same grant's older token is replaced, at most 10 devices per member per origin. `{ok: true}`; 400 `invalid_request`; 503 on a writer failure. |
| `/api/app/v1/me/push-device` | DELETE | the same | `{token}`: forgets this install's device when it is the caller's (another member's is left alone, still `{ok: true}`). Called by «Cerrar sesión» before its revoke, 5 s, result ignored by the phone. 400, 503 as above. |
| `/api/app/v1/me/push-test` | POST | bearer, `needs: "self"`, the first statement of a function wrapped in `withVerificationRunContext` (it sends) | «Probar notificación» (N-P1 D4), no body: one push «Prueba» to the CALLER's own live native devices through `sendTestPush` (the same path as `sendPush`: active check, grant liveness, firewall, Production-only, 10 s bound, prune, the `[push]` log line), no preference filter. Always 200: `{ok: true, sent, failures: {<FCM code>: n}}` or `{ok: false, problem: "no_device" \| "not_configured" \| "not_production" \| "blocked"}`. |
| `/api/app/v1/me/activity` | POST | bearer: `requireAppSession({ needs: {ministry: "worship", as: "member"} })` (super-admin passes; anyone else 403, which the app reads as «nothing to do»). Sends nothing, so not wrapped | MA1: `{}` marks today's iPhone day (on foreground, once per CDMX day per launch); `{opened: roleId}` (the role id rule, `^[A-Za-z0-9_-]{1,128}$`) marks a service opened and today. Zod strict; an empty body reads as `{}`; anything else 400 `invalid_request`. The member is the session's, the surface always `"app"` (`appRecordActivity` → `recordMemberActivity`). 204 whether the view was written, unchanged, ignored (not a published worship role) or failed, so the answer never says whether an id is a published role. |
| `/api/app/v1/me/activity-notice` | GET, POST | the same | MA1 one-time notice «Tu actividad en Backstage», **removed from the app 2026-12-15 (Frank)**. GET always answers `{show: false}` (the version is still checked: `?version=2`, none, or 400 `invalid_request`), so builds installed before the removal stop showing the sheet. POST still stores a dismissal from those builds (`noticeSeenAt`, set once): `{ok: true}` when written or already set, 503 when it did not save. |
| `/api/app/v1/me/settings` | GET | bearer — `requireAppSession({ needs: "self" })` as the first statement of a function wrapped in `withVerificationRunContext` | N-PF1 (ADR-0091 addendum 2026-12-10): everything «Tu perfil» shows, `no-store`: `{name, alias, email, photoUrl, hasPassword, themePref (absent = "system"), emailPrefs (the five resolved booleans), calendar: {kind: "ready", urls, preview, intro (what the person's calendar carries, in words)} \| {kind: "unavailable", message}, devices: [{id, platform, createdAt, lastUsedAt, current}] \| null (a failed list, never «none»), recentSignIn, recentUntil}`. Reads the member with its own query (no `memberCommit` import). 503 on a failed read. |
| `/api/app/v1/me/profile` | POST | the same, wrapped | `{alias?, email?}` → `patchOwnProfile` (`memberCommit.ts`, the web's writer). An email that DIFFERS from the stored one needs `requireRecentSignIn` (403 `{error, code: "reauth_required"}`, nothing written); an unchanged one is stripped. Answers only `{alias, email}`; the writer's refusals (400, 409) unchanged. |
| `/api/app/v1/me/password` | POST | the same, wrapped; ALWAYS `requireRecentSignIn` first | `{current?, next}` → `setOwnPassword` (`memberPasswordCommit.ts`): 8+ characters and in no known leak (400 with the reason, ADR-0109), the current password when one is stored, 5 attempts per 15 min (429), 503 fail-closed. `{ok: true}`. |
| `/api/app/v1/me/photo` | POST | the same, wrapped | multipart `photo` → `setOwnPhoto` (`memberPhotoCommit.ts`): the web route's limits (413/415). `{photoUrl}`. |
| `/api/app/v1/me/email-prefs` | POST | the same, wrapped | Only the five booleans (`emailAssigned`, `emailRemoved`, `emailRoleChanged`, `emailSetlist`, `emailProposals`), at least one, else 400 «Preferencia no válida.» → `setOwnNotifPrefs` (`notifPrefsCommit.ts`). Answers all five as stored. |
| `/api/app/v1/me/theme` | POST | the same, wrapped | `{theme}` → `setOwnTheme` (`themePrefCommit.ts`). `{themePref}`. |
| `/api/app/v1/me/calendar-feed` | POST | the same, wrapped | «Generar un enlace nuevo» → `rotateOwnFeed` (`calendarFeedCommit.ts`). `{kind: "ready", urls, preview, intro}`. |
| `/api/app/v1/me/calendar.ics` | GET | the same, wrapped; 403 when `feedMinistries` is empty | The member's «Solo los míos» feed events in every ministry of theirs as a download (`mis-servicios.ics`, `no-store`): `readFeedICS`, the subscription's own file. 503 when any read fails. |
| `/api/app/v1/me/app-sessions/[grantId]/revoke` | POST | the same, wrapped | Closes ONE of the caller's other app sessions → `revokeOwnGrant` (`appGrantRevoke.ts`, shared with the web). The calling session's own grant → 400 `{code: "use_sign_out"}`; another person's or another origin's → 404. |
| `/api/app/v1/admin/band-copy/[roleId]` | GET | bearer — `requireAppSession({ needs: "manager" })` as the first statement of a function wrapped in `withVerificationRunContext` (its module holds the delivery-capable copy, as A-W5's GET); then `freshAdminAccess` (admin/super-admin; content-editor 403), then the id check | N-SV1 (ADR-0091 addendum 2026-12-10): `{here: Side, others: Side[]}` over every copyable role from today − 35 to + 95 days (drafts included; a weekend day with two roles of one type left out); `Side = {id, rev, kind, date, time, title, published, past, band: [{instrument, state: "empty"\|"person"\|"missing", name}], people, missing, lineup}`. No member id. 404 for a past, unknown or non-document id (past wins over a duplicate); 409 `ambiguous` for a weekend duplicate; 503 `{error: "temporarily_unavailable"}` on a failed or non-array read. Bodies: `native/contract/band-copy-bodies.json`. |
| `/api/app/v1/admin/band-copy` | POST | the same guard as the first statement of a function wrapped in `withVerificationRunContext`; then `freshAdminAccess` | `{source: {id, rev}, target: {id, rev}}` passed unchanged to `copyInstruments` (the web route's writer, deferred notices). `200 {status: "copied", copied}`; 409 `changed` (stale revision, or a legacy lock repaired), 409 `stuck` (`bootstrap_outcome_unknown`), 409 `clash` `{sentences}`, 409 `dangling` `{count}`, 409 `blocked` (any other conflict), 400 `invalid`, 404 `not_found`, 500 `failed` (the writer threw: outcome unknown); the guard's own 503 is `{error: "temporarily_unavailable"}` (nothing written). |
| `/api/app/v1/admin/activity` | GET | bearer — `requireAppSession({ needs: "manager" })` first (not wrapped: it can deliver nothing); then `freshAdminAccess` | N-A1: «Actividad», `{people: [{key, name, fullName, photoUrl, lastSeen, lastLogin, lastAppUse, lastActive, loginCount, events: [{key, at, via}]}]}` from `readMemberActivity` (every ministry only for a fresh super-admin); keys are 16-hex digests, `photoUrl` the 144 px avatar (`appAvatarUrl`, as every app door), `via` the stored provider; no member id, email, grant id or event id. MA1 adds per person `webDays30`, `appDays30`, `activeDays30` (days used in the last 30 CDMX days, today included; the last one counts a day on both surfaces once), `countingSince` (the private record's `_createdAt`, null with no record), `availabilityChangedAt` (the newest recorded change, or null) and `history` (newest first, at most 30 of the last 90 days: `[{id, kind, at, text}]`, `kind` ∈ `login`\|`service`\|`availability`\|`message`\|`proposal`, `id` a 16-hex digest, `text` the Spanish line built on the server, e.g. «Abrió el servicio: Domingo 15 dic»). MA2 adds `kind: "notice"` lines («Leyó el aviso: …», «Marcó N avisos como leídos», at most 10), and, for an Alabanza member only, `notices`: `{app: false}` without an app grant on this origin, else `{app: true, total, read, byKind: [{kind, total, read}], items: [{id, kind, title, body, createdAt, read, readAt, readBy}]}` over the last 60 days (newest 20 items; `id` a 16-hex digest, never the Sanity id; `readBy` `tap`\|`mark`\|null), or `null` when the avisos read failed, with `historyMissesNotices: true`; that failure never fails the answer. The extra reads (the `memberActivity` records, the service conversations, the proposals, then the roles they name) fail closed with the rest: any one failing is 503. Bodies: `native/contract/activity-bodies.json`. |
| `/api/app/v1/admin/year-summary` | GET | bearer — `requireAppSession({ needs: "manager" })` first (not wrapped: it can deliver nothing); then `freshAdminAccess` | 2026-12-15: the team's «Resumen del año» for the iPhone (`readAppYearSummary` in `appYearSummaryDoor.ts`). 404 `not_found` unless `rolloutAllows("yearInReviewTeam", access)`. `{year, services, distinctSongs, peopleServed, breakdown, countingNote, songs: [{key, title, coverUrl, count}], seats: [{seat, label, people: [{key, name, photoUrl, count}]}], servicesByMonth: [12], app: {members, activeThisMonth, avisos: {total, read}\|null, medianReadWords}\|null}` from `readYearInput` + `teamYear` and `readMemberActivity` (worship scope). Keys are 16-hex digests (a song's of `song:<id>`), `coverUrl` the 160 px tile, `photoUrl` the 144 px avatar; every Spanish word is built on the server. A failed year read is 503; a failed activity read only makes `app` null. No member years and no member id. Bodies: `native/contract/year-summary-bodies.json`. |
| `/api/app/v1/admin/service-views/[roleId]` | GET | bearer: `requireAppSession({ needs: "manager" })` first (not wrapped: it can deliver nothing); then `freshAdminAccess` | MA1 «Quién ya lo vio»: `{people: [{key, name, seat, seenAt}]}`, one row per person on the role's five seats (seats joined in the order Lead, instruments, FOH, BGV, Coro, e.g. «Lead · BGV»), `seenAt` the instant they last opened it or null. `key` is a 16-hex digest of the service and the member, never a member id. 404 `not_found` for an id that is not a `ROLE_TYPES` document (or fails the role id rule); 503 without `SANITY_API_READ_TOKEN` (checked before any read) or on any failed read (`readServiceViewPeople`). Bodies: `native/contract/service-views-bodies.json`. |
| `/api/app/v1/admin/people` | GET | bearer — `requireAppSession({ needs: "super-admin" })` as the first statement of a function wrapped in `withVerificationRunContext` (every handler of the six people files); then `freshSuperAdmin` (a live access read) | N-PE1 (ADR-0091 addendum 2026-12-10): «Personas». `{people: Person[], options}`; `Person = {token, name, alias, email, role, memberType, instruments, singsAndPlays, hasPassword, photoUrl (144 px), disabled, ministries, managesMinistries, ministryRoles: [{ministry, level, groups, leaderOf}], emailPrefs: {emailAssigned…emailProposals}, self}`; `options = {roles, roleWords, types, instruments, ministries, manageable, leveled (with groups), levels, emailPrefs (the web's switch rows)}`. `token` = `memberToken(MCP_OAUTH_SECRET, "app-people", id)`; no id, hash or day away. 503 without the key or on a failed read. Bodies: `native/contract/people-bodies.json`. |
| `/api/app/v1/admin/people` | POST | the same; then `requireRecentSignIn` (403 `reauth_required`) | «Agregar» → `createMember`. Body: the allowlist `member_name, alias, email, role, memberType, instruments, singsAndPlays, ministries, ministryRoles, managesMinistries, emailPrefs` (any other key 400). `201 {person}`. The writer's refusals as `{error (Spanish), code?}` with its status; a throw → 500 `unknown`. |
| `/api/app/v1/admin/people/[token]` | PATCH | the same; `requireRecentSignIn` only when the body carries `email`, `role`, `ministries`, `ministryRoles` or `managesMinistries` | Only the changed fields (the allowlist above; `{}` → 400 `no_changes`) → `patchMember`. 404 `gone` for an unknown token; 409 `self` for taking super-admin away from yourself. `{person, ruleLines, ruleNotes}` (a rename's rule changes). |
| `/api/app/v1/admin/people/[token]` | DELETE | the same; `requireRecentSignIn` always | → `deleteMember` (the web DELETE's body). The token reverses over the roster plus the ids still in a solver pool (the failed-cleanup retry). 409 `self`; 409 `has_references` `{offerRetire}` (services, proposals, service messages or Kids pairs, named in the message; or a fairness record of this month on; sign-ins never refuse, they go with the person); 409 `cleanup_failed` `{deleted: true}`; 503 when a read fails (nothing written). `{ok: true}`. |
| `/api/app/v1/admin/people/[token]/access` | PATCH | the same; `requireRecentSignIn` always | Body exactly `{disabled: boolean}` → `setMemberDisabled` with the caller as the operator (its own refusals: yourself, the last super-admin). `{person}`. |
| `/api/app/v1/admin/people/[token]/password` | POST | the same; the shape first (a string ≥ 8, else 400 `bad_request`), then `requireRecentSignIn` | `{password}` → `setMemberPasswordAsAdmin` (bcrypt 12); 400 `leaked_password` for one in a known leak (ADR-0109). `{ok: true}`. |
| `/api/app/v1/admin/people/[token]/photo` | POST | the same | The type pin (`storedRevisionOfType`) before the body; multipart `photo` → `setMemberPhoto` (≤ 5 MB, JPEG/PNG/WebP/GIF by MIME and magic bytes; the web route's checks). Refusals in `setOwnPhoto`'s Spanish (400/413/415). `{photoUrl}` (144 px). |
| `/api/app/v1/admin/people/[token]/app-sessions/revoke` | POST | `requireAppSession({ needs: "super-admin" })` first (not wrapped: no writer that can send mail); then `freshSuperAdmin` | Closes every app session of that person → `revokeAllAppGrants(id, origin, "admin_revoked")`. 409 `self` for your own (Perfil's «Dispositivos conectados»); 503 without a canonical origin. `{ok, revoked}`. |
| `/api/app/v1/admin/service-integrity` | GET | bearer — `requireAppSession({ needs: "manager" })` first (not wrapped: it can deliver nothing); then `freshAdminAccess` | N-SV1: the integrity queue /admin builds (`readIntegrityQueue`, shared with the MCP `get_integrity_queue`): `{clean, incomplete, summary, general: Entry[], inServices: [{service: {id, date, title}, entries}]}`, `Entry = {key (hashed), kind, reasons, action, blocking, ids, brokenRefs}` (a dangling assignment: the records that hold it and a count, never the missing members' ids). 503 `{error: "temporarily_unavailable"}` when any read failed, the snapshot's roles or members read included. Bodies: `native/contract/service-integrity-bodies.json`. |
| `/api/app/v1/admin/songs/catalog` | GET | bearer — `requireAppSession({ needs: "manager" })` as the first statement of a function wrapped in `withVerificationRunContext` (like the three below); content-editor ALLOWED; then a fresh access read (`freshManagerAccess`) | N-S1 (ADR-0091 addendum 2026-12-10): the song editor's `{tags: [{id, name, slug}], authors: [{id, name}], withoutLyrics: [id]}` (drafts and blank names left out, by name in Spanish; `withoutLyrics` = no `body` and no `chords`). 503 on a failed read. |
| `/api/app/v1/admin/songs/[songId]` | GET | the same, wrapped | The editor's read: `{song: {id, rev, slug, title, artists, legacyArtist, key, bpm (text), timeSig, lyrics, lyricsEditable, charts: [{chartKey, key, content}], links, tutorials, musicalReferenceUrl, lyricsVideoUrl, tagIds}, studioDraft, canDelete (fresh role admin/super-admin), rehearsal, usedBy}` (`usedBy` = documents referencing it). 404 for a non-canonical id or no song. |
| `/api/app/v1/admin/songs/[songId]` | PATCH | the same, wrapped | `{rev, edits}`: 1…12 ops, one per field (`set` per field, `lyricsAll`, `charts`, `artists`, `tags`, `links`, `tutorials`; zod strict, field caps), the body refused above 2 MB before parsing (413). Order: fresh access → body → read → 404 → `rev` ≠ stored → 409 `stale_revision` → `applySongEdits` (400 `invalid_request`, or 400 `catalog_changed` for a vanished tag/author id) → «nothing would change» → `{songId, slug, rev, unchanged: true}` without a write → `patchSong` under `rev` (its 409 → `stale_revision`; a throw → 503 `outcome_unknown`). `{songId, slug, rev}`. Refusals are `{error: code, message}`. |
| `/api/app/v1/admin/songs/[songId]?rev=` | DELETE | the same, wrapped; then `freshAdminAccess` (admin/super-admin; a content-editor 403) | `deleteSong(id, {ifRevisionId: rev})`: `rev` required (400); 404 `not_found`, 409 `stale_revision`, 409 `in_use` (referenced, confirmed by a read), a throw → 503 `outcome_unknown`. `{ok: true}`. |
| `/api/app/v1/admin/songs` | POST | the same as the catalog, wrapped | `{createKey (UUID), edits}` (1…11 ops; `tutorials` refused). The id is `post-app-` + 24 hex of sha256(member id + ":" + createKey): an existing id answers `{songId, slug, created: false}` without a write; title required, an empty slug 400, a slug another song has 409 `slug_taken`; `createSong(raw, {id, newAuthors})` → 201 `{songId, slug, created: true}` (or `created: false` when a concurrent retry won); a throw → 503 `outcome_unknown`. Bodies: `native/contract/song-edit-bodies.json`. |
| `/api/app/v1/admin/songs/tags` | POST | the same, wrapped | «+ Crear» in the tag picker: `{name}` → `ensureTag` (the web route's writer). `{tag: {id, name, slug}}` (200 existing, 201 created); 400 `tag_invalid`, 409 `tag_taken`, 503 `outcome_unknown`. |
| `/api/app/v1/admin/draft-services` | GET | bearer — `requireAppSession({ needs: "manager" })`, not a content-editor, then a fresh access read | The iPhone Admin tab's «Servicios sin publicar» (A-W2 amendment A11): `{today, services: [{id, kind, date, time, title, leads, bgvs, chorus}]}` (`bgvs` and `chorus` since 2026-12-26: the card names every voice), every role with `published == false` from today (CDMX) to +95 days (`upcomingDraftRolesQuery` in the admin read model, `buildAppDraftServices`), names only. Each row opens that service's page (A-W3: publish, team, «Mensajes del servicio»). Sends nothing. |
| `/api/app/v1/admin/month-roles` | GET | the same guard | «Roles del mes» (2026-12-26): `?month=YYYY-MM` (absent = this CDMX month; malformed = 400 before any read) answers `{today, month, services: [{id, kind, date, time, title, published, leads, bgvs, chorus, voices, band, booth}]}`, every worship service of that month, drafts included and marked by `published`, in the board's order. `voices` is `{lead, bgv, coro}` of `{name, mine, away}` and `band` and `booth` are `{seat, name, mine, away}` in the planner's row order: `mine` is the admin asking, `away` somebody who marked that day as unavailable (never said of a past day). `leads`, `bgvs` and `chorus` repeat the names alone for the 1.2.0 apps. Names and marks, never an id (`monthRolesQuery`, `buildAppMonthRoles`). Sends nothing. |
| `/api/app/v1/admin/proposals` | GET | bearer — `requireAppSession({ needs: "manager" })`, not a content-editor | The iPhone's «Revisar propuestas» (A-W1): `{proposals}` through `buildAppAdminProposals` (names, `mine`, `threadOpen`, no member ids), from `readAdminProposalsForApp(today)`: the queue whatever its date plus the rest from today (CDMX) on. With `?month=YYYY-MM` (2026-12-01) it answers one month of «Anteriores» instead, `readApprovedHistoryForApp(month, today)`: only `approved` proposals dated in that month and before today, newest first, same shape; a malformed `month` is `400 {error: "invalid_request", details: {issues: ["month"]}}` before any read. 503 on a Sanity failure. Sends nothing. |

Every later `/api/app/v1/*` route calls `requireAppSession(request, { needs })` as its first
statement with a literal level (`appAuthStatic.test.ts`): 401 `invalid_token` (no, bad or revoked
token, a grant of another person or deployment), 401 `account_disabled` (inactive), 403 (level not
met), 503 (a read failed).

---

## Me — self-service (any active member; `requireActiveSession`, 401 otherwise)

| Route | Methods | Purpose & side effects |
|-------|---------|------------------------|
| `/api/me` | GET, PATCH | GET own member doc (incl. `hasPassword`). PATCH `{alias?, email?}` (email regex-validated) → `revalidateServiceViews()` + `revalidatePath("/me")`. |
| `/api/me/availability` | GET, PATCH | Its read and commit are `memberAvailabilityCommit.ts` (since M-D1, 2026-12-08), shared with the app's `POST /api/app/v1/me/availability`; bodies and statuses unchanged. GET returns `{_rev, unavailableDates[], unavailabilityNotes[]}`. PATCH **requires `_rev`** (400 if missing — never a fallback to an unconditional write) and commits under `ifRevisionId`; **409 `{error:"stale_revision", _rev, …}` means the write did NOT land** and carries the winner's state, 200 returns the new `_rev`. Validates ISO dates, unique per date (`_key`=date). No revalidation. **`unavailableDates` has two member-facing writers — this route's `memberAvailabilityCommit.ts` (also the app door's) and `setKidsAvailability` (`/api/kids/members/[id]/availability` and the MCP `set_kids_absences`, which edits by parts on the fresh `_rev`) — and both are now revision-guarded;** before that, whichever saved second silently deleted the other's dates. The client rebases **once** when the conflicting state's base is byte-identical (a sibling `/api/me*` write from the same page, where re-issuing cannot delete anything) and discards on any further conflict. MA1: when the stored days changed, the PATCH's `after()` first records «Cambió su disponibilidad» on the member's private `memberActivity` record (`recordWebActivityIfWorship`: worship members only, never while impersonating); a note alone records nothing, and the answer is unchanged. |
| `/api/me/activity-notice` | GET, POST | MA1 one-time notice «Tu actividad en Backstage», **removed from `/` 2026-12-15 (Frank)**; no page calls it now. **Worship members only** (`requireMinistryMember("worship")`; 403 otherwise). GET always answers `{show: false}` (a bad `version` is still 400). POST still stores a dismissal: `{ok: true}`, 503 when it did not save; while impersonating it answers `{ok: true}` and writes nothing. |
| `/api/me/notif-prefs` | PATCH | `{email?, assignments?, proposals?, reminders?, setlist?}` (booleans; `setlist` bool → `"all"`/`"off"`). Writes `notifPrefs.*`. Its writer is `notifPrefsCommit.ts` (since N-PF1, 2026-12-10), shared with the app's `POST /api/app/v1/me/email-prefs`. A `null` JSON body now answers 400 (the old route threw). Since R1 of ADR-0095 the write goes through `memberPrivateWrite` (profile when moved); a member that no document holds answers 404 `{error: "Not found"}` instead of creating nothing silently. |
| `/api/me/theme` | PATCH | `{theme: "dark" \| "light" \| "system"}` → writes `themePref`. **403 while impersonating — deliberately stricter than `PATCH /api/me`, do not "harmonise" it:** impersonation rewrites `session.user.sanityId` to the target, so without the guard a super-admin would persist their theme onto someone else's record from a UI action that looks local. A name correction is plausibly made on a member's behalf; a theme is not. `"system"` became legal at Child F, together with the `enableSystem` flip that makes it resolvable — the two are one change, and the 400 body is derived from the accepted set so it cannot drift. No `revalidate*` — per-member chrome, no ISR page renders it. Its writer is `themePrefCommit.ts` (N-PF1), shared with the app's `POST /api/app/v1/me/theme`. Since R1 of ADR-0095 it writes through `memberPrivateWrite`, and an unknown member answers 404 `{error: "Not found"}`. |
| `/api/me/app-sessions/[grantId]/revoke` | POST | «Cerrar sesión en ese dispositivo» in «Apps conectadas» (ADR-0091): revokes ONE of the caller's own native-app grants on THIS deployment (`member_revoked`), read fresh. The same 404 «Sesión no encontrada.» for an id that is not an app grant id, someone else's grant, another deployment's or an already revoked one. **403 while impersonating.** 503 on a failed read or write. Its body is `revokeOwnGrant` (`appGrantRevoke.ts`, N-PF1), shared with the app's door of the same path under `/api/app/v1/me`. |
| `/api/me/calendar-feed` | POST | «Generar un enlace nuevo» (ADR-0057): increments the member's `calendarFeed.<id>` generation (`createIfNotExists` + `inc`, one transaction, `returnDocuments`) and returns `{urls, intro}` signed with the generation the transaction returned. **403 while impersonating** (a super-admin never resets or receives a member's private link) and for a member whose `feedMinistries` is empty; 503 without `CALENDAR_FEED_SECRET`, the read token or a canonical origin. No `revalidate*` (credential state, no ISR page renders it). Its writer is `calendarFeedCommit.ts` (N-PF1), shared with the app's `POST /api/app/v1/me/calendar-feed`; this route stays requestless. |
| `/api/me/calendar.ics` | GET | `/me`'s «Descargar mis servicios» (2026-12-26): the member's own places from today on, in every ministry of theirs (`readFeedICS`, scope "mine"), `no-store`. UID domain `owt`, the one the web's download always had, so importing again updates. Answers for the impersonated member, like `/me` itself. 403 when `feedMinistries` is empty; 503 when any read fails. |
| `/api/me/password` | POST | `{currentPassword?, newPassword}` (≥8 chars, and in no known leak: 400, ADR-0109). Verifies current via bcrypt if a hash exists; sets `passwordHash` (cost 12). Its writer is `memberPasswordCommit.ts` (N-PF1), shared with the app's `POST /api/app/v1/me/password`: **5 attempts per 15 minutes per member** (429 «Demasiados intentos. Espera unos minutos.»), counted in a private `passwordAttempts.<memberId>` document BEFORE the compare; 503 without the read token; a success resets the count. Also 409 «Tu cuenta cambió mientras guardabas. Intenta de nuevo.» on a hash-write conflict (re-compared once against the re-read hash), 404 «Miembro no encontrado.» for a vanished member, and a non-string `currentPassword` reads as missing (400). |
| `/api/me/photo` | POST | multipart `photo`. 5 MB max, MIME whitelist + **magic-byte** check (413/415). Since R1 of ADR-0095 the photo is no longer a Sanity asset: a moved member's upload is resized with `sharp` (512 px, JPEG, metadata stripped) into `memberPhoto.<id>` and the profile's `photo {key, sha256, updatedAt}` in one transaction; a member not moved yet gets 409 `{error: "El cambio de foto está en pausa por mantenimiento.", code: "photo_paused"}` until the copy → `revalidateServiceViews()` + `revalidatePath("/me")`. Its writer is `memberPhotoCommit.ts` (N-PF1), shared with the app's `POST /api/app/v1/me/photo` and both admin photo routes. |
| `/api/me/avatar` | GET | Session-gated. The signed-in member's own photo, for the session picture (a session lives 7 days, so it cannot carry a signed URL): the `memberPhoto` bytes when moved, a 302 to the public asset for a member not moved yet (R2 removes it), else 404 (the navbar shows initials). Always `Cache-Control: private, no-store`. While impersonating it shows the impersonated member. |
| `/api/member-photo/[key]` | GET | Public, by signed URL only (`?v=&e=&s=`, HMAC with a key derived from `MEMBER_PHOTO_URL_SECRET`, `docs/SECRETS.md`). Shape, signature (constant time) and expiry are checked before any read; every refusal is the same plain 404, and 503 only when the secret is missing or the Sanity read fails. The URL holds a random photo key, never a member id. |
| `/api/me/proposals` | GET, POST | GET proposals for every service the user Leads (incl. `_rev`). POST creates/updates the **one shared proposal** (Leads only): `{roleId, observed, songs, leadNotes?, teamNotes?, pastorMessage?, status: "draft"\|"pending"}`. The route keeps worship membership and the JSON read; everything after is `saveProposal` (`app/utils/proposalSaveCommit.ts`), which the native app's `POST /api/app/v1/proposals` calls too (docs/MOBILE.md). Resolution uses A1's **two** indexes (`service_ref` + target key), never an arbitrary `[0]`; deterministic `_id` `setlistProposal.<roleId>` is the first-create mutex (`tx.create`, so a co-lead race is a real conflict); `observed` gates every update; the weekend lock or the special-role revision is asserted in the same transaction; `service_type`/`service_date` are **refreshed from the authorized canonical role**, never accepted from the client. Fires `notifyProposalSubmitted` when `status="pending"`. **A proposal save refuses `leadIds`** — a
`songs[]` row naming any leader 400s (`invalid_request`, `issues: ["songs[i].leadIds"]`) regardless
of format; proposals never carry per-song leaders (ADR-0036). **`leadNotes` becomes a thread message, under a two-part rule:** appended only when it is non-empty AND differs (trimmed) from the **newest `lead_note` message**. Nothing is mirrored — `lead_notes` is never written by this route. Both halves matter: the client re-sends that field verbatim on every save, so an unconditional append mints duplicate bubbles permanently (there is no delete path), and the non-empty half is what stops a pre-Child-A client's cleared textarea appending an empty message. **The comparison target moved from the stored `lead_notes` to the thread** when the mirror was removed — that field is frozen now, so comparing against it would let a lead who posts in the thread and then saves duplicate their own message. The response carries `messages` (or `null`, meaning the write landed and the read-back did not — the client keeps what it has). |
| `/api/me/proposals/[id]/messages` | POST | `{body}` → appends one `lead_note` to the thread. Guard: `requireMinistryMember("worship")`, caller ∈ the role's Leads, `published !== false`, **and `isThreadOpen(service_date)` server-side** — the conversation closes when the SERVICE passes, not on approval, and a hidden composer is not a guard. `setIfMissing` + `append`, **no `ifRevisionId`**: two co-leads posting at once must both land. **Mirrors nothing** — `lead_notes` is a frozen archive — and queues the existing debounced admin notice with a PRE-COMMIT snapshot (`beforeNotes` plus the pre-commit `lead_note` count). **Pushes ADMINS on `approved` only** (`Nuevo mensaje`, `/admin`, author excluded) — the status the debounced email does not cover, so one message yields one signal and never both. Returns `{message, messages, rev, observedRev}`. The route keeps worship membership and the JSON read; everything after is `postProposalMessage` (`app/utils/proposalMessageCommit.ts`), which the native app's `POST /api/app/v1/proposal-messages/[proposalId]` calls too (W1b). |
| `/api/admin/proposals/[id]/messages` | POST | Same shape for an `admin_change_request`. `requireActiveManager`, not `content-editor`. **Does NOT touch `admin_notes`** — that field is the change-request archive the rollback leans on, and **nothing mirrors it any more** — the transition was its last writer and Child B stopped that too. **Pushes the LEAD + contributors** via `notifyProposalReview` with NEW copy (`Nuevo mensaje`), the posting admin excluded through its optional third parameter — applied BEFORE the empty-audience guard, or a proposal whose only recipient is the author would push them. No ministry check, inherited from the transition route beside it (`FrankERP/owt-kb-v1#8`). The route keeps authorization and the JSON read; everything after is `postAdminProposalMessage` (`app/utils/proposalMessageCommit.ts`), which the native app's `POST /api/app/v1/admin/proposal-messages/[proposalId]` calls too (A-W1). |
| `/api/me/songs` | GET | `?q=` search of `post` by title/author (prefix); up to 30/50 results. |
| `/api/me/song-keys` | GET | «Ver tonos» in the proposal editor (ADR-0107): `?role=<serviceId>&ids=a,b,…` (at most 50 canonical ids, else 400). `requireMinistryMember("worship")`; 404 unless the caller is in that published service's `Lead[]`. Answers `{ [songId]: SongKeyHistory }`: `total`, `unkeyed`, `known` (plays that say who led: only since April 2026), `keys[{key, count, run}]` most played first, `mine` and `partners[]` (up to 4 plays each with `key`, `date`, `with`, the older ones as `more`), `apart`. Names only, no member ids. Same helper as `/api/app/v1/songs/key-history`. Not under `/api/me/songs`, whose prefix the editor's tests and searches already claim. |

---

## Calendar feed (public; HMAC-gated)

### `GET /api/calendar/<memberId>/<generation>/<token>.ics[?solo=mios]`

A member's calendar subscription (ADR-0057; specs `docs/superpowers/specs/2026-10-15-member-calendar-feed-design.md`
and, for Oasis Kids and Jóvenes, `2026-12-26-calendar-feed-ministries-design.md`).
Excluded from the `proxy.ts` matcher: calendar apps fetch it with no session. Order: 503 without
`CALENDAR_FEED_SECRET` (≥ 32 bytes) or `SANITY_API_READ_TOKEN` → 404 for any non-canonical spelling
(the `.ics` suffix is required, the query is empty or exactly `?solo=mios`, generation canonical
decimal, token 43 base64url chars) → 404 unless the HMAC verifies, and unless the RAW path equals
the one spelling `feedUrls` mints (Next decodes params, so `%2Eics` would otherwise verify too; a
bare trailing `?` is refused as well) — **no Sanity request before this** → one tokened read of the member and the stored generation → 404 unless the member exists,
is active, has a ministry the feed carries (`feedMinistries`) and the generation is current (503 if the read throws or the counter
is corrupt) → `readFeedICS`: one read per ministry of theirs, CDMX today − 60 d … + 365 d; any of them
failing is a 503, never a shorter calendar. 200 `text/calendar`: every published event they see in the
Calendario (or only their own with `?solo=mios`). **Alabanza** (`published != false`):
the member's own marked «⭐ <servicio> · <lugar>», songs with key and the team by section in the
description, weekends timed at the standing times (Sáb 18:00, Dom 11:00 — `WEEKEND_SERVICE_TIME`),
specials with a valid time timed at it, both `TZID=America/Mexico_City`, PT2H; a special without
one is all-day. No `team_notes`. **Oasis Kids** (`published == true`): «Oasis Kids · <salón>», Sunday 11:00, the
seats with their pair's name. **Jóvenes** (`readMinistryEvents`, `member` mode: published, and the whole
ministry's or one of the person's groups'): the meeting's name, its time, `LOCATION`, who it is for, the
arrival and the seats' members; never notes, a part's text, helpers, music, a free line's label or a typed
name. `Cache-Control: private, max-age=300`, `Vercel-CDN-Cache-Control:
max-age=3600`.

---

## Oasis Kids

Every route below is gated by `requireMinistryManager("kids")` → **403** when it
returns null. That guard passes for `super-admin` or a member whose
`managesMinistries` includes `"kids"` — **plain `admin` does NOT pass**, which is the
two-way isolation rule (see `CLAUDE.md` § Auth). All mutating routes call
`revalidateKidsViews()`. Since admin parity phase 3 (2026-10-27) the writes delegate everything after
authorization to `app/utils/kidsCommit.ts`, the generator to `proposeKidsMonth`
(`kidsMonthPlan.ts`) and the schedules GET to `readKidsMonthSchedules` (`kidsScheduleReads.ts`); the
MCP Kids tools call the same functions ([MCP.md](MCP.md#oasis-kids-admin-parity-phase-3)). Every
planner read passes `perspective: "published"`, so a Studio draft never shows up as a second pair,
volunteer or Sunday. The write routes are wrapped in `withVerificationRunContext`.

| Route | Methods | Purpose & side effects |
|-------|---------|------------------------|
| `/api/kids/pairs` | GET, POST | GET every pair (`active` coalesced, so a field-less doc is not silently dropped from rotations). POST `{name, room, memberIds:[a,b]}` — `members[]` written with `_key = _ref`; `memberIds` must resolve to `teamMembers` whose normalized `ministries` include `kids` (shared `validatePairMembers`). |
| `/api/kids/pairs/[id]` | PATCH | `{name?, room?, memberIds?, active?}`, each applied only when present (the field is `memberIds`, matching POST — a body sending `members` matches no arm and 400s as "Nothing to update"). **Fetches the target's `_type` first and 404s anything that is not a `kidsPair`** — without it the route patched whatever id the path named, and `tag`/`author` both have a real `name` field. A non-existent id is a 404, not a 500. |
| `/api/kids/schedules` | GET, PUT | GET `?month=YYYY-MM` (string bounds, no `Date` math; `published` projected through `coalesce(…, false)` because GROQ has no boolean default). PUT `{date, seats, published?}` upserts at the deterministic `_id` `kidsSchedule-<YYYY-MM-DD>` via `createIfNotExists` + `patch`, so a re-generate updates in place and two concurrent saves cannot fork a Sunday. Re-validates room-vs-seat, retired pairs and one-seat-per-pair server-side rather than trusting the dropdown. `.unset()` is skipped when nothing is being cleared. |
| `/api/kids/generate` | POST | `{month, seed?, exclude?}` → `RotationResult & {seed, fingerprint, exhausted}`. **Read-only, writes nothing** — under a seed too. Reads the month's worship assignments through `operationalClient` with `published != false` (a Kids planner must never be the surface that reveals a draft worship roster) purely to emit overlap **warnings** — never a block. Its own **history read filters `published == true`** — an unpublished Sunday is a proposal, not a served turn, so it never feeds the fairness clock (ADR-0022). The two spellings on this one route are deliberate and not a typo: `!= false` for the worship types that predate the field, `== true` for `kidsSchedule`, which is minted with it. **`seed: 0` (or absent) is always the strictly fairest month** and is returned even when `exclude` already contains it, because that is what «Generar mes» means. A **non-zero seed is «Otra opción»**: the route walks forward from that seed, up to `MAX_SEED_ATTEMPTS`, for the first plan whose `fingerprint` is not in `exclude` — the search runs on the already-fetched data (`planKidsMonth` is pure), so it costs no extra Sanity reads and no extra round trips. When every reachable arrangement is already in `exclude` it answers `{exhausted:true, proposal:[], fingerprint:null}` and the planner **leaves the board untouched** rather than redrawing a month the admin just rejected. See ADR-0021 for why alternatives spend a bounded amount of fairness instead of only breaking ties. |
| `/api/kids/members` | GET | Members whose `ministries` include `kids`, with `_rev`, `unavailableDates` and `unavailabilityNotes`. `_rev` is **contract, not debug clutter** — the availability PATCH requires it. |
| `/api/kids/members/[id]/availability` | PATCH | `{_rev, unavailableDates[], unavailabilityNotes[]}` — the admin-side override for volunteers who never sign in, writing the **same fields the member's own `/me` calendar writes**. 404 unless the target's normalized ministries include `kids` (checked before any validation or write, so a Kids manager learns nothing about a worship member; a body that is not JSON fails before that, revealing nothing either). **`_rev` is mandatory — a missing one is 400, never an unconditional write**, because the fallback would preserve the lost-update bug for any stale client bundle. The commit runs under `ifRevisionId`; a **409 `{error:"stale_revision", …}` means the write did NOT land** and carries the winner's current arrays. The client adopts that state and holds (not flashes) a Spanish message telling the manager to re-mark and save. |

---

## Activity / Notifications

| Route | Methods | Auth | Purpose |
|-------|---------|------|---------|
| `/api/activity/ping` | POST | active session | Heartbeat — patches own `lastSeen`. Failure swallowed. Returns `{ok:true}`. MA1: then, in `after()`, marks today's web day on the member's private `memberActivity` record (`recordWebActivityIfWorship`: worship members only, never while impersonating); the answer is unchanged for everyone. |
| `/api/activity/service-view` | POST | active session (401), then worship member (`requireMinistryMember("worship")`, 403) | MA1: `{roleId}` (zod strict, the role id rule `^[A-Za-z0-9_-]{1,128}$`, else 400 `invalid_request`) from the hero `DayCard` mount and a `DayCardDisclosure`'s first open (`recordServiceView`, one per role per 30 min per tab). Records the view and today's web day; nothing while impersonating. 204 whether written, unchanged or ignored (not a published worship role), so the answer never says whether an id is one. |
| `/api/notifications/count` | GET | active session (returns `{count:0}` if none) | Nav badge. Admins: count of `pending` proposals. Members/leads: own `changes_requested` proposals. |
| `/api/cue` | GET | active session (401 otherwise — the strip treats any non-ok as "no strip") | Navbar cue strip: `{cue: {dateKey, kind, day} | null}`, the member's next service. **Ministry-scoped by SKIPPED QUERY, not by filter** — a worship member never causes a `kidsSchedule` read and a kids-only volunteer never causes a worship one. Worship side is the min of `sunday_role.week` / `saturday_role.week` / `special_role.date` with `published != false`; kids side is the next `kidsSchedule` with the stricter `published == true`. `Cache-Control: private, max-age=60`; `CueStrip` caches the same 60 s in `sessionStorage`. |

---

## Practice / Song (active member)

| Route | Methods | Purpose |
|-------|---------|---------|
| `/api/practice-playlist` | POST | `{ids[], mode?: "musica"\|"letras"}` → builds a `youtube.com/watch_videos` playlist URL (≤50). Uses CDN `client`. |
| `/api/rehearsal-queue` | POST | `{ids[]}` (1–40) → `{ mixes: { [songId]: [{_key, kind, family, track, tone}] } }` — a setlist's rehearsal mixes for «Ensayar el setlist», read on the press. Worship members only (`requireMinistryMember("worship")`); `serverClient`; no peaks, no asset URL (the client plays through `/api/audio/[songId]/[key]`); `400` on a bad body, `Cache-Control: private, no-store`. |
| `/api/song/[id]` | GET | Full song detail + last-5 play history (Sun/Sat setlists referencing it, with play key + that week's leaders). 404 if missing. |

### `GET /api/audio/[songId]/[key]`
Worship members only (`requireMinistryMember("worship")`, same as `/api/song/[id]`). Answers
`302` to the mix's `cdn.sanity.io` URL with `Cache-Control: private, no-store`; `?download=1`
appends Sanity's `?dl=<original filename>`. `403` without membership, `404` for an unknown key or
a non-CDN asset URL. Bytes never pass through Vercel — this is a discovery gate, not file
protection (spec 2026-09-20 decision D2).

---

## Jóvenes meetings (ADR-0081)

Every route below answers **401** without an active session, then **404** unless the path's
ministry is `jovenes` AND the `jovenesEvents` rollout reaches the caller (`eventRouteGate`,
`app/api/ministries/[ministry]/eventRoute.ts`), then hands the body to
[`ministryEventCommit.ts`](../app/utils/ministryEventCommit.ts), the type's ONE writer, which decides
everything else on a FRESH read of the caller's access and of the stored event. A body that is not
JSON reaches it as `null` (400). Refusal order, for every write: the body's shape (400; a missing
`_rev` is `rev_required`) → inactive (403) → an event the caller may not read in either mode (404
«Ese evento no existe.», the same as a missing id, so a refusal never confirms one exists) → not
allowed (403) → stale `_rev` (409 «Alguien más cambió este evento; recarga.»). Success is
`{ok, id, rev}` and calls `revalidateMinistryViews`. Wrapped in `withVerificationRunContext`. The
writer sends nothing itself: create, PATCH, the program PATCH and the part PATCH answer (inside
`effects`, never in the body) the emails the write owes, computed from the row read BEFORE the
commit, and the route sends them in `after()` (`ministryEventNotify.ts`, `maxDuration = 60`;
ADR-0089, `docs/NOTIFICATIONS.md` «Jóvenes meetings»). MCP and the admin assistant never import it
(`ministryEventCoverage.test.ts`).

**A program line** is `{_key?, label, member?, others?, note?}` (a free line) or, since ADR-0089, a PART
line `{_key?, part, member?, member2?, note?, music?, helpers?}`: `part` is `oracion` (one person),
`dinamica1` / `dinamica2` (up to two) or `platica` (none on the line: its people are the
`comparte` seats); the stored label is the table's (`ministryParts.ts`), `music` is `track` |
`alabanza` on Oración and Plática only, `helpers` is one line ≤120 on a dinámica only, `note` ≤300
is the description. One line per part; anything else is 400 `invalid_program`. On a line whose
`_key` names a stored part line the body must carry that same `part` (else 400) and the STORED
`note`, `music` and `helpers` are written back whatever the body says: once a part line exists,
only the part route below changes them. A free line's `others` (2026-12-10) is up to 5 more member
ids beside `member`, each person once (else 400); the writer stores the first person in `member`.
A line that leaves `others` out (or sends `null`) keeps the ones the stored line with its `_key`
holds, so an editor that knows one person per line (an older iPhone build) never empties a line;
`[]` clears them. A part line never carries `others`.

| Route | Methods | Purpose & rules |
|-------|---------|-----------------|
| `/api/ministries/[ministry]/events` | POST | Create. `{token, audience, kind?, date, time?, arrival?, title?, place?, notes?, published?, seats?, program?}` (`place`: one line ≤120, else `invalid_place`; a seat is `{_key?, role, member}`, `{_key?, role, name}` — a typed name, one line ≤60, never with a member, else `invalid_seats` — or `{_key?, role}`, an empty seat). `token` is a v4 UUID the client mints when the editor opens (lowercased; the id becomes `ministryEvent.<token>`), so a retry names the same meeting: a second create answers 409 `already_created` only to someone who may read it, else 404. A Jóvenes admin creates anything; a leader only a `groups` audience that includes a group they lead (a joint meeting of up to three groups). `createdBy` is the caller, never the body. Every seat and program person must be an active member of the ministry (and, for groups, of one of them) — `invalid_member`; a seat's typed `name` is text and is not checked. |
| `/api/ministries/[ministry]/events/[token]` | PATCH, DELETE | PATCH `{_rev, …any editable field}` edits or publishes; arrays are written whole, a stored item keeps its `_key`, an unchanged kept item is not re-validated. DELETE `{_rev}`: a guarded delete (one transaction, an `ifRevisionId` no-op patch then the delete). Who: a Jóvenes admin any meeting; a leader a one-group meeting of a group they lead; a joint meeting only its creator (while leading one of its groups) and the admins. |
| `/api/ministries/[ministry]/events/[token]/program` | PATCH | `{_rev, program, order?}` — writes ONLY `program` and `programOrder`, whatever else the body says. `order` (ADR-0104): every step once, `part-<id>` (`alabanza` included) or `line-<i>`, the place of a FREE line in this `program`; absent, the stored order stays; anything else 400 `invalid_program`. Who: anyone who may edit the meeting, plus the encargado or apoyo of a whole-ministry meeting who may still read it. |
| `/api/ministries/[ministry]/events/[token]/parts/[part]` | PATCH | «Mi parte» (ADR-0089, W10). `{_rev, note?, music?, helpers?}` — a key that is present is a change (`null` clears it), at least one is required (`nothing_to_update`), a bad value is 400 `invalid_part`, an unknown `part` is 404. Who: anyone who may edit the meeting or its program, plus the part's RESPONSABLE while they can read the meeting as a member (a person on that part's line; for `platica`, a member in a `comparte` seat; never a typed name, never on a draft), else 403 «No puedes editar esta parte.». Writes ONLY `program`: the stored array with that one line's three fields changed, or — when the part has no line yet and there is something to store — a new part line appended (400 `invalid_program` on a full program; nothing to store ⇒ `ok` with the current revision and no write). Never a person, a label, a seat or `published`. |

---

## Content editing — `requireActiveManager` (content-editor **allowed**)

| Route | Methods | Notes |
|-------|---------|-------|
| `/api/content/posts` | GET, POST | GET all songs (each with `coverUrl`, `POST_COVER_GROQ`). After a create, the song's cover is looked up past the response (`scheduleSongCoverLookup`, every door that calls `createSong`). When it finds one, the song's revision moves once, a few seconds after the create: an edit pinned to the revision read before that (the iPhone, the chat's `save_song_edits`) answers its usual stale-revision 409 and is re-read. POST create song (title required; all URLs must be http(s); resolves `authorIds`→names; `textToBody(lyrics)`; builds slug) → `revalidateSongViews()`, 201. **Link rows (`referenceLinks`) go through `normalizeLinkRows`**: a row with neither label nor URL is DROPPED, the way `normalizeChordCharts` drops a blank chart — it used to 400 the whole request and lose every other edit in the form. A row WITH a label and no usable URL still 400s, and the error names the label. |
| `/api/content/posts/[id]` | PATCH, DELETE | PATCH partial song update (URL validation; **type-guards target is a `post`**). Same `normalizeLinkRows` contract as POST, for `referenceLinks` **and** `tutorials`. **DELETE requires admin/super-admin** (content-editor excluded), and deletes a `post` ONLY: it reads the stored type first (404 «Canción no encontrada.» for any other id, and for a song already deleted — before ADR-0081 W9 it deleted any document and a repeat answered 200) and deletes under the revision it read, its guard setting `title` to the stored value in the same transaction (409 if the revision moved; a song still referenced answers 409 `{error, code: "in_use"}` with «No se puede borrar: un servicio o una propuesta todavía la usa…», confirmed by a references read — it answered a 500 before N-S1). Its body is `deleteSong` (`songSaveCommit.ts`), shared with the app's DELETE. Both → `revalidateSongViews()`. |
| `/api/content/posts/[id]/cover` | POST | Sets a song's album cover (`albumArt`, [ADR-0088](adr/0088-a-worship-service-is-a-card-with-faces-and-album-covers.md)). Manager-gated (`requireActiveManager`, 403 otherwise); 404 «Canción no encontrada.» unless the id is a stored `post`. Multipart field `cover`: JPEG, PNG, WebP or GIF, ≤ 5 MB, bytes checked by magic number (400 no file, 413 too large, 415 wrong type or not an image). Uploads the asset, then `set`s `albumArt` only, so no other field moves → `revalidateSongViews()` + `revalidateServiceViews()`, 200 `{coverUrl}`. Its body is `setSongCover` (`songCoverCommit.ts`). A separate request from the JSON save so a refused image never loses the song's other edits, and no asset is uploaded for a save that fails. |
| `/api/content/tags` | GET, POST | POST → `ensureTag` (`songSaveCommit.ts`, N-S1): **idempotent by slug** — returns the existing published doc (200) or creates `tag-<slug>` through `createIfNotExists` (201), always the row read back. 400 for a blank name, a name over 60 characters or one whose slug comes out empty; 409 when `tag-<slug>` is held by another slug or type. Wrapped in `withVerificationRunContext`. |
| `/api/content/authors` | GET, POST | POST idempotent by slug (via `slugifyAuthor`) — existing (200) or created (201). |

---

## Admin — `requireActiveManager` **excluding content-editor** (admin/super-admin)

### Songs
- **`GET /api/admin/songs`** — `?q=` prefix search on song title, ≤25 results.

### Setlists & services (roles)

**Five of these routes are authorization plus one call.** `PUT /api/admin/setlists`,
`POST /api/admin/roles` (create), `POST /api/admin/roles/swap`,
`POST /api/admin/roles/publish-ready` and `POST /api/admin/roles/unpublish` check the session and
parse the JSON, then hand the raw body to their domain module — `app/utils/setlistSaveCommit.ts`,
`roleCreateCommit.ts`, `roleSwapCommit.ts`, `publishReadyCommit.ts`, `roleUnpublishCommit.ts` —
and send back exactly what it returns. The MCP write tools call the same modules with the same
bodies, after `/api/mcp`'s bearer check, so the responses, refusals, notices and revalidations
below are theirs too; `apply_schedule` (MCP P4, in production since 2026-10-20) calls `createRole` for each draft,
always `published: false`
([ADR-0043](adr/0043-admin-writes-delegate-to-commit-modules.md),
[ADR-0061](adr/0061-the-connector-plans-months-only-on-v3-through-the-browsers-own-auto-and-confirm.md);
`serviceCommitCallers.test.ts` pins every caller).

| Route | Methods | Notes |
|-------|---------|-------|
| `/api/admin/setlists` | GET, PUT | GET `?week=&type=sunday\|saturday\|special&roleId=` → additive canonical read: always `{setlistId, songs, recentSongs}` (recentSongs = songId→most-recent past use, 8-week window) **plus** `targetState: none\|single\|duplicate\|draft_conflict\|invalid`. `single` adds `contentState` (`empty\|incomplete\|ready\|invalid`) + `observed {state,id,rev}` (special uses the special-role id/rev); conflict branches add `conflictingIds`/`draftIds`/`canonicalIds`/`reason`+`recordIds` and return `setlistId: null`, `songs: []`. For `type=special` the response also carries `format` (`"worship_night"` or `null`) and `leadRoster` (`{id,name}[]`, the role's own `Lead`), and each `songs[]` row carries `leadIds` (`leads[]._ref`). Request identity (`type`, valid `YYYY-MM-DD` `week`, special `roleId` resolving to one `special_role` on that date) is validated **before** any target read → 400, never `targetState: "none"`. Read failure → 500, never an empty clean result. **PUT** submits the unchanged `observed` state from that GET (see below) → one guarded transaction → `revalidateServiceViews()` + push to setlist subscribers **only when the service is published** (`subject.published !== false`); a draft save is silent, matching the debounced email. Rows may carry `leadIds` (0–2 distinct canonical member ids) — see below. |
| `/api/admin/roles` | GET, POST | GET all role docs (incl. `_rev`) with resolved seats + joined setlist; each row also carries `countsForFairness`, the effective boolean through `COUNTS_FOR_FAIRNESS_GROQ` (a legacy weekend row reads `true`, a legacy special `false`). **POST** create a service: requires `creationRequestId`; whitelists `_type`; `published` only on exact `true`; accepts `format` (only `"worship_night"`, only for `special_role` — silently dropped for a weekend role) at creation, never patchable afterward; one transaction creates the receipt + role + weekend lock claim. Accepts optional `countsForFairness` on any type: `true`/`false`, absent = the type default; anything else, `null` included, is `400 invalid_request` (issue `countsForFairness`) before any read. The role always stores the effective boolean. **201** on create, **200 `{…role, replay:true}`** on an exact replay. Then `revalidateServiceViews()` + `revalidatePath("/me")`; if published, `after()` fires push (`assignments`) + assignment emails. `maxDuration=60`. |
| `/api/admin/roles/[id]` | PATCH, DELETE | Both require the client-observed `rev` (+ optional `lockRev`) in the JSON body — **DELETE has a required body**. PATCH updates date/name/assignments and — only when the body carries it — `countsForFairness` (absent = unchanged, never unset; a non-boolean is `400` before any read). A PATCH that carries `countsForFairness` and changes nothing a notice could report (same date; for a special the same name and time; every member keeps the same seat labels) queues no outbox notice and sends no push, but still revalidates; a PATCH without the field behaves exactly as before (see [NOTIFICATIONS](NOTIFICATIONS.md#a-toggle-only-patch-queues-nothing-solver-v3-c1)); a permitted date move atomically vacates the old lock and claims the new one; request `_type` is a cross-check and **never converts a document** (the old type/target is derived from storage). Diffs `addedAssignees`; if `published !== false` (published **or** grandfathered), `after()` notifies newly added (drafts stay silent). DELETE applies the dependency policy, vacates the owned lock, retires a receipt-backed key, and deletes the role in one transaction. Both revalidate. `maxDuration=60`. |
| `/api/admin/roles/publish` | POST | **CHANGED contract: `{ roles: [{id, rev}], published: boolean }`** — the old `{ids[], published}` shape is **no longer accepted** (it fails `invalid_request`, `issues:["roles"]`). Exact boolean required; non-empty batch ≤100; canonical ids, no duplicates, no `drafts.*`. Fetches only `sunday_role\|saturday_role\|special_role` and requires exact one-to-one cardinality/type/revision — a single missing / wrong-type / stale / raw-draft / duplicate-target entry **rejects the whole batch during prevalidation**. Then one transaction patches every publication state and heartbeats every coordination token. `{ok:true, published, unpublished}`. Only genuine `false → true` transitions notify (`computePublishTransitions`); newly-published → `after()` push + **one consolidated batch email per member**. Revalidates `/`, `/schedule`, `/me`. `maxDuration=60`. |
| `/api/admin/roles/publish-ready` | POST | **New.** Server-authoritative bulk publish. The client's "Publicar listos" selection is a **hint, never an authorization**: this route reloads all five read domains and re-derives readiness with the same pure predicates the UI uses, then commits one transaction whose ops assert the exact revisions readiness was computed over. Modes: `ready` \| `override` \| `recover`. An `override` may acknowledge only the four **workflow** blockers (availability conflict, active proposal, incomplete setlist, empty team); the eighteen **hard** blockers are never override-eligible, because no acknowledgement makes a publish over unproven state safe. Two ops asserting different revisions of one shared document are an explicit refusal, never a silent last-one-wins. See [SERVICE_READINESS_UI](SERVICE_READINESS_UI.md#7-bulk-publish). |
| `/api/admin/roles/unpublish` | POST | **New.** Hides a published service. Deliberately gated on fewer sources than any other control (`roles` + `roleTargets` only) — pulling a service back must stay available *precisely when* setlist, proposal or member data is unsafe or unavailable. |
| `/api/admin/roles/swap` | POST | **New.** Atomic seat/team swap, replacing the old two-PATCH client handler. Discriminated union: `{kind:"seat", source:{roleId,rev,path,itemKey}, target:{…}}` where `path` ∈ `Lead\|BGVs\|Chorus\|instruments\|foh_team`, or `{kind:"team", roles:[{id,rev},{id,rev}]}`. Assignments are derived from the **current stored roles** — a replacement team payload is never accepted. Seat swaps key off the stored `_key` (never a rendered index) and preserve the destination `_key`, instrument label, and FOH label; team swaps exchange exactly the five seats and preserve identity/date/name/publication/songs/team notes. Same-role, weekend↔weekend, weekend↔special and special↔special all assert every involved role + coordination token in **one** transaction. `{ok:true, kind, roleIds[]}`. Notifies newly added assignees **per destination role**. |
| `/api/admin/roles/copy-instruments` | POST | **New.** `{source:{id,rev}, target:{id,rev}}`. Reads both current singleton roles and **never** accepts a cached client instrument payload; asserts/heartbeats both coordination tokens in one transaction while patching only `target.instruments`. `{ok:true, sourceId, targetId, copied}`. A stale/deleted source, stale target, dangling assignment, invalid target, or conflict leaves target assignments unchanged (`details.side: "source"\|"target"`). |

#### `PUT /api/admin/setlists` — the observed-state contract

The client sends back the **unchanged** `observed` object from the GET it edited. Only two shapes
are expressible (the `duplicate` / `draft_conflict` / `invalid` GET branches carry no `observed` at
all, so a non-editable target cannot be saved):

| `observed` | Permits |
|-----------|---------|
| `{state:"single", id, rev}` | patching **that** target only — the same id at the same revision |
| `{state:"none"}` | deterministic **creation** at `featuredSongs.<week>` / `saturdarSongs.<week>` |

Body: `{week, type: "sunday"\|"saturday"\|"special", roleId?, observed, songs[]}` (≤60 songs;
`roleId` required for `special`). Creation uses `tx.create` (never `createIfNotExists`), so a lost
race surfaces as a conflict rather than a silent merge. Weekend saves heartbeat the owned lock in
the same transaction; special saves revision-guard the `special_role` itself (the role *is* the
setlist target). Mismatch → **409 `stale_revision`** with `details.detail` ∈ `concurrent_creation`,
`target_vanished`, `identity_mismatch`, `revision_mismatch` (or `revision_moved` from the commit).
`{ok:true, setlistId, created}`. The editor retains its observed state until success or reload and
**never closes on failure**.

**Song-row `leadIds`.** Each row of `songs[]` may carry `leadIds`, 0–2 distinct canonical
`teamMembers` ids. The route refuses any row naming a leader — **400 `invalid_request`,
`details.issues: ["songs[i].leadIds"]`** — unless the target is a worship night
(`special_role.format === "worship_night"`) and every id is in that role's own `Lead`, as
loaded for this write. This check runs **after** the observed-target comparison above: a
Lead change that has already moved the role's `_rev` surfaces as the 409 instead, so the
admin always gets the same reload path rather than a 400 a retry cannot clear.

### Proposals
| Route | Methods | Notes |
|-------|---------|-------|
| `/api/admin/proposals` | GET | Its query is `readAdminProposals` (`app/utils/adminProposalsRead.ts`, shared with the native app's list, A-W1). List all `setlistProposal` docs — now including **`_rev`** and the approval-input fingerprint fields (`approval_receipt`, `last_transition`, `service_type`, `service_date`, `team_notes`, ordered `songs[]{_key, play_key, medley_tag, song_id, …}`), so an admin can submit the revision they actually reviewed — and `service_published` (`null` when the service is gone), so a card on a draft service never reads «Setlist publicado». An approval's PATCH body also answers `servicePublished` and `teamNotified` for the toast. |
| `/api/admin/proposals/[id]` | PATCH | `{action, rev, adminNotes?}` — **`rev` is required for every action** and must be the revision the admin reviewed; a freshly fetched server revision is not a substitute. Actions: `approve` (from `pending`\|`changes_requested`), `request_changes` (same sources), `reopen` (from `approved` only), `reconcile_target` (from `draft`\|`pending`\|`changes_requested`, refreshes `service_type`/`service_date` without changing status). **Sibling/competing proposals are no longer deleted** — a duplicate group is *refused* (`ambiguous_target`, `detail:"not_shared_proposal"`). 409 preserves the reviewed card/modal and requires a reload. `approve`/`request_changes`/`reopen` push `proposals`; `reconcile_target` is silent. The writer (`reviewProposal`) is also called by the native app's `PATCH /api/app/v1/admin/proposals/[proposalId]`, which lets only the first three actions through (A-W1). |

#### Atomic approval + approval receipt

`approve` requires proposal `contentState === "ready"`, a canonical role/target, the owned
coordination token, a safe setlist observation, no raw draft, and no duplicate group. **One**
transaction then asserts the proposal at the reviewed `rev`, writes the live setlist (patch the
observed singleton, patch `special_role.songs`, or `create` the deterministic weekend setlist),
heartbeats the weekend lock, and records `approval_receipt` — then `revalidateServiceViews()`.

The receipt fingerprints the normalized target (`serviceType`, `serviceDate`, `serviceRef`,
`setlistTargetKey`), the **ordered** song rows (`songId`, `playKey`, `medleyTag`), the team notes,
and an app/version marker (`owt-kb-v1/a2-approval-1`, v1). The **approval timestamp is deliberately
excluded** so a recomputation after a lost response matches; order *is* significant.

| Retry against an already-`approved` proposal | Result |
|---|---|
| Receipt present, marker/version/target match, fingerprint matches | **200 `{ok:true, status:"approved", idempotent:true}`** — no write, no push, no revalidation |
| Receipt present but fingerprint differs | **409 `integrity_conflict`**, `detail:"approval_fingerprint_mismatch"` |
| Missing / malformed / foreign / old-version receipt | **409 `legacy_approval_unverified`**, `detail:"no_valid_receipt"` |

`request_changes`, `reopen`, and `reconcile_target` work the same way through `last_transition`: a
matching already-committed transition (same action, target status, and transition fingerprint over
`action`/`proposalId`/`toStatus`/`adminNotes`/`targetIdentity` — source status and timestamps
excluded) is an explicit **no-write retry** (`200 {…, idempotent:true}`); a mismatch is a 409.

### Service integrity (read-only)

Three GET summaries over the canonical read contract. Each calls `requireActiveManager()` and
then rejects `content-editor` (**admin + super-admin only**, 403) — the same boundary as the
other service-admin routes, not an access expansion. All three are pure reads: no writes, no
revalidation, no notifications. Canonical data comes from `operationalClient`, `drafts.*`
evidence from `rawIntegrityClient`; assembly is the pure builders in
[`app/utils/serviceReadSummary.ts`](../app/utils/serviceReadSummary.ts).

| Route | Reports |
|-------|---------|
| `GET /api/admin/service-integrity/roles` | `targets[]` keyed by canonical target (`<type>:<week>`, or a `special_role` id): `canonicalCount` / `canonicalIds` / `canonicalState`, `publicState` (`draft_conflict` when a `drafts.*` overlay exists), `memberVisibleCount`, `draftIds`, and per-record `{id, rev, type, serviceDate, published, assignedRefs, members, danglingRefs}` — refs collected across **all five seat paths** and resolved against canonical members. `recordIssues[]` carries `invalid_role` (with its validation issue tags) and `draft_only` records. **Plus weekend lock state:** per target `expectsLock` (weekend only — a `special_role` never expects one), `lock: {id, rev, state, roleId, generation} \| null`, and `lockIssues[]`; plus a flat top-level `lockIssues[]` that also catches locks belonging to no canonical target. Issue kinds: `missing_lock`, `malformed_lock`, `id_mismatch`, `claimed_without_role`, `vacant_with_role`, `wrong_owner`, `orphan_lock`. One malformed lock stays a record-level issue and never fails unrelated targets; when no lock inventory was supplied the array is empty rather than inventing issues. |
| `GET /api/admin/service-integrity/setlists` | Same target shape for `featuredSongs` / `saturdarSongs` **plus** `special_role` documents that carry `songs`: `contentState` (`empty\|incomplete\|ready\|invalid`; `invalid` for an ambiguous/duplicate target), `songCount`, `songKeys`, `invalidEntries`, `draftIds`, `records[]`, and `recordIssues[]` (`invalid_setlist` / `draft_only`). |
| `GET /api/admin/service-integrity/proposals` | Per-proposal `records[]` (`status`, `serviceRef`, `targetKey`, `contentState`, `valid`, `issues`, and the resolved `referencedRole`), plus grouping conflicts through **both** indexes — `serviceRefConflicts[]` and `targetKeyConflicts[]` — `recordIssues[]`, and `draftIds[]`. |

**Contract:** the three domains load **independently**; **one malformed record never fails a
domain** (it becomes a record issue); and a **read failure is a domain error — `500`, never an
empty "clean" result**. `memberVisibleCount` appears on roles only — setlist documents carry no
`published` flag (see [DATA_MODEL](DATA_MODEL.md#draftpublish-gating)).

### Members — mostly **super-admin only**
| Route | Methods | Auth | Notes |
|-------|---------|------|-------|
| `/api/admin/members` | GET, POST | GET admin/super-admin; **POST super-admin** | GET is **ministry-scoped**: `admin`/`content-editor` receive worship members only (`WORSHIP_MEMBER_GROQ_FILTER`), while `super-admin` binds `$all` and receives everyone — they are the only role that can edit `ministries`, so filtering them would make a Kids-only member uneditable through the UI. The «Personas» list (`/super-admin`; the `/admin` Miembros tab until 2026-10-29) then offers an Alabanza/Oasis Kids/Todos control, defaulting to Alabanza, filtering client-side. Absent `ministries` counts as worship, so no legacy member is ever hidden. POST create (name+email required), 201; a `ministryRoles` item is stored as sent and follows the PATCH's rules (exactly `{ministry, level, groups, leaderOf}`; without `leaderOf` it is 400; ADR-0085). POST and PATCH accept `instruments` (array of strings closed to `DEFAULT_INSTRUMENT_SEATS` after `normalizeSeatName`; duplicates collapse; `[]` stored; absent = untouched) and answer **400** `Instrumento no reconocido: <name>` on any other value. |
| `/api/admin/members/[id]` | PATCH, DELETE | **super-admin** | PATCH validates role/`memberType`/`instruments`/`ministries`/`managesMinistries` (each applied only when present, so an unrelated edit cannot wipe a privilege); `ministryRoles` items carry exactly `{ministry, level, groups, leaderOf}` (ADR-0085; a body without `leaderOf` is 400): `leaderOf` ⊆ `groups`, no repeats («Solo puede liderar un grupo al que pertenece.»), at least one for a `leader` («Un líder necesita liderar al menos un grupo.»), none for a member or admin («Solo un líder lidera grupos; un admin ya administra todos.»); stored as sent (`leaderOf` on a leader only, as on POST), the write pinned to the person's read, sets `notifPrefs.email` → `revalidateServiceViews()` + `revalidatePath("/me")`. DELETE removes the person with their sign-ins and data documents in one transaction; 409 `member_has_references` when real history or a fairness record of this month on refuses it (the message names it), with nothing deleted; 409 `member_is_self` for the caller's own id. **Both answer 404 «Miembro no encontrado.» for an id held by another type** (ADR-0081 W9: before it, a PATCH without `role`/`ministries` and the DELETE wrote any id). The PATCH also 404s a missing id (it reads the stored member on every request); the DELETE does not — an id no document holds skips the delete and still runs the solver-pool cleanup, so «Reintenta la eliminación» after a failed cleanup finishes it. |
| `/api/admin/members/[id]/app-sessions/revoke` | POST | **super-admin** on the LIVE role (a fresh read, not the JWT), refused while impersonating | «Cerrar sesiones de la app» (ADR-0091): revokes every live `appAuthGrant` of that member on THIS deployment (`admin_revoked`) in ONE transaction, all or none; answers `{ok, revoked}`, 503 «No se pudo cerrar; intenta de nuevo.» on a failure. Writes only grant documents whose `sub` is the id, so an id that is not a member's matches none. |
| `/api/admin/members/[id]/photo` | POST | **super-admin** | Same photo validation as `/api/me/photo`; sets target's `profilePhoto`. (No revalidation.) 404 for an id that is not a `teamMembers`, before any upload (W9). |
| `/api/admin/set-password` | POST | **super-admin** | `{sanityMemberId, password}` (≥8) → sets `passwordHash` (cost 12). 400 `leaked_password` for one in a known leak (ADR-0109). 404 for an id that is not a `teamMembers` (W9). |
| `/api/admin/login-events` | GET | admin/super-admin | «Actividad» (`readMemberActivity`, shared with the app door; N-A1): per member `{_id, member_name, alias, photoUrl, lastSeen, lastLogin, lastAppUse, lastActive, loginCount, events: [{_id, timestamp, provider}]}` (latest 20). `lastAppUse` = the newest native-app use on this deployment (app grants' `lastRefreshAt`, else `createdAt`), joined into `lastActive`; no email, member ref or grant field. MA1 adds `webDays30`, `appDays30`, `activeDays30`, `countingSince`, `availabilityChangedAt` and `history` (as the app door's, see `/api/app/v1/admin/activity`); MA2 adds `notices` and `historyMissesNotices`, as there. 500 `activity_unavailable` without `SANITY_API_READ_TOKEN` or `SANITY_WRITE_TOKEN`, with a null canonical origin, or on any failed read (the MA1 reads included). |
| `/api/admin/service-views` | GET | admin/super-admin (content-editor 403) | MA1 «Visto por servicio» for the Servicios board (`useServiceViews`): `?ids=` a comma list of 1 to 40 role ids, each matching the role id rule (else 400 `invalid_ids`; the client chunks at 40). `{views: {[roleId]: {[memberId]: {lastAt}}}}`, only the people seated on THAT service (`assignedSeatsByRoleQuery`, per role); an id that is not a service is left out. 500 `activity_unavailable` without `SANITY_API_READ_TOKEN` (checked before any read) or on any failed or non-array read (`readServiceViews`). |

### Solver
- **`POST /api/admin/solve`** (`maxDuration=60`) — the auto-scheduler. It runs the deployment's effective engine: v3 since the 2026-10-15
  cutover (ADR-0056; «Engine» below), with v2, described first, as the rollback engine. Under v2, if
  `OWT_SOLVER_URL` is set, it calls the remote solver with `X-Api-Key`; else spawns the local Python subprocess
  (`gcf/owt_solver_v2.py --json-mode`, 120s hard kill). Body is a `SolveRequest`; requires
  `sunday_leads`. Returns a `SolveResponse` — **200 if `ok`, else 422**. An `ok: false` the route
  made itself (the service's HTTP status, the local timeout, a failed start, no output, output
  that is not JSON) carries `transport_error: true`; the solver's own refusals never do, and only
  those may make Auto retry without the trailing Saturday (ADR-0048, ruling Q19). No Sanity
  writes. See [SOLVER_AND_INFRA.md](SOLVER_AND_INFRA.md).
  **Engine (solver v3 C6).** After auth and the JSON parse the route resolves the deployment's
  effective engine (`resolveSolverEngine`); a body of the other contract (`contract: 3` under v2, or
  anything else under v3) answers `409 { ok: false, error: "solver_version_mismatch", engine }`
  before any other check. Under v3 a `contract: 3` body goes to `OWT_SOLVER_V3_URL` with `X-Api-Key`
  (or, off Vercel and only under `next dev`, `gcf_v3/owt_solver_v3.py --json-mode`; a production build answers `not_configured` instead of spawning), aborted at 55 s: a success is forwarded
  verbatim (200); the solver's coded failure (`ok: false, contract: 3, engine: "v3", code`) at any
  status is forwarded as 422; everything else is `{ ok: false, transport_error: true, transport }`
  (422) with `transport` ∈ `timeout`, `unreachable`, `http_status`, `not_json`, `not_configured`,
  `contract_echo` — never a 500, and the log line carries only engine, outcome, status and timing.
  The v2 path above is unchanged.
- **`GET /api/admin/solver-config`** — the shared planner rule set (`_id: solverConfig.rules`,
  or the legacy `solverConfig` until the ADR-0095 migration moves it; the dotted one wins when both exist,
  and a POST writes to whichever id it read).
  Returns `{ present, rev, config, configVersion }` — `configVersion` is the document shape this
  deployment speaks (`SOLVER_CONFIG_VERSION`); a client that speaks another disables its save.
  **`present: false` with `config: null` means the document
  does not exist**, which is a different answer from a failed read (an HTTP error, no body):
  absent ⇒ the client may fall back to its built-in defaults **in memory only**; failed ⇒ it must
  refuse to save. Collapsing the two into one `?? DEFAULT` is how a transient failure overwrites
  the real rules.
- **`POST /api/admin/solver-config`** — replace the rule set. Body `{ rev, config, configVersion }`.
  **A `configVersion` that is not exactly `SOLVER_CONFIG_VERSION`** (absent, `null`, a string, an
  older or newer number) is `400 invalid_request` with `details: { issues: ["configVersion"],
  expected, received }`, checked after auth and the body's JSON/shape check, before the stored
  document is read or `config` is parsed — a client that predates a field would otherwise erase it
  (ADR-0049). A config holding two `==` caps that fix a common role for one `person` text is
  `400 invalid_request` at `restrictions[i].caps[j]:exact_overlap` (the later cap; parent A38).
  Success echoes `{ present, rev, config, configVersion }`.
  **UPDATE only: it can never create the document** — a POST while it is absent is `404 not_found`
  with `details.detail = "create_not_allowed_here"`, because only `scripts/seed-solver-config.ts`
  may mint it. A `rev` that is missing is `400 invalid_request`; one that does not match is
  `409 stale_revision` (checked before the patch and again by `ifRevisionId`). Every array item is
  written with a `_key` minted from the rule's own `id` by
  `app/utils/solverConfigWriteRequest.ts` — the same module the seed script uses. **No
  `revalidate*` call applies**: the document backs no ISR surface, it is read only through this
  route inside the dynamic admin tree.
- **`GET /api/admin/solver-history?month=YYYY-MM[&evidence=1]`** — the server-derived
  fairness history (MCP P2): three calendar months before `month`, oldest first, from
  canonical `sunday_role`/`saturday_role` documents — a `special_role` is never counted
  (ADR-0010 Decision 3; ADR-0042). Gated **exactly like `solver-config`**: no session or a
  **content-editor** → `403`; a missing or malformed `month` (not `^\d{4}-(0[1-9]|1[0-2])$`)
  → `400 { error: "invalid_request" }`. **`evidence=1` is super-admin only** — a plain
  worship admin asking for it gets `403` before the builder runs — because the evidence
  payload's `members` list names every team member, kids-only members included; without
  `evidence`, the response names only members seated in the window's weekend roles. `200`
  carries `Cache-Control: no-store`. Any failure to read (including one that could not
  complete) is `500 { error: "history_unavailable", message: "No se pudo leer el historial
  de equidad." }` with **no `entries` key**, so a client can never read a failed read as an
  empty history. **The planner calls it** since the cutover (2026-09-28,
  `SOLVER_HISTORY_SOURCE === "derived"`): once for the display of the month on screen, and —
  **only while `SOLVER_SENDS_HISTORY` is true** (it is `false` since 2026-09-30, ADR-0046, and Auto
  then sends `history: []` with no read of its own) — again at the start of every Auto run for
  that run's own month (`cache: "no-store"`, a 20 s ceiling); the solve never reuses the display's copy, and `owt_solver_history_v2` in
  `localStorage` is no longer read. See [ADR-0042](adr/0042-the-fairness-history-is-derived-from-stored-services.md) and
  [SOLVER_AND_INFRA.md](SOLVER_AND_INFRA.md).

- **`GET /api/admin/fairness?month=YYYY-MM[&horizon=1|2]`** — the solver v3 fairness ledger
  (C2 RD-1 … RD-5; [ADR-0050](adr/0050-the-fairness-balance-is-measured-against-recorded-eligibility.md)):
  for the 3 months before `month`, each person's per-line share, received seats and balance (all
  integer hundredths, positive = owed, `balance = share − received`, plus display `tenths` and the
  seat count), the cumulative balance since the earliest counted record, per-month notes and
  set-asides, `countedSundayLeads` and `firstRecordedIn`. Balances count only from `balanceStart`
  (`FAIRNESS_BALANCE_START`, `"2026-11"`; [ADR-0055](adr/0055-the-fairness-balance-starts-in-november-2026.md)):
  an earlier month adds to no figure and lists no set-aside, an earlier *recorded* month carries the
  `before_balance_start` note (an unrecorded one keeps `unrecorded_month`), and `recordsSince` is the
  first counted recorded month; the horizon month(s) with their full logical record
  (or `null`), freezing-service count and `recordBinds`; the effective `engine` and this
  deployment's `environment`. Gated **exactly like `solver-history`** (no session or a
  content-editor → `403`); a malformed `month` or a `horizon` other than `1`/`2` → `400
  { error: "invalid_request" }`; `200` carries `Cache-Control: no-store`. Any failure — no
  `SANITY_API_READ_TOKEN` (the records' dotted ids are private; checked before any read), a rejected
  read, a non-list answer, a stored record that fails the record-schema check — is `500
  { error: "fairness_unavailable", message: "No se pudo leer el saldo de equidad." }` with **no
  `people` key**. A month without a record is not a failure. Read by the planner's «Equidad · vista
  previa» panel, on first open only.

- **`PUT /api/admin/fairness/months`** — record 1–2 consecutive months of the eligibility record
  (`fairnessMonth`; C2 WR-1 … WR-17). **admin and super-admin only** (content-editor → `403
  forbidden`). Body `{ months: [{ month, source: "auto"|"manual", expectedRev, people, presence }] }`,
  strict: unknown fields, server stamps, `_key`, `name` and `contentHash` are refused (`400
  invalid_request`, `details.issues` naming each path by field and index only). Under engine v2 —
  only after a flip-back (ADR-0056), or with `OWT_SOLVER_ENGINE=v2` on the `preview` branch or
  locally (docs/SECRETS.md) — refused with a 409 whose `details.detail` is `engine_not_v3`, before
  anything is read. **The wire `error` of a refusal is not, in general, the refusal's own name
  (only `stale_revision` carries its own):** it is `stale_revision` for `details.detail`
  `record_exists` / `record_missing` / `stale_revision` and `integrity_conflict` for every other
  detail (`engine_not_v3`, `past_month`, `month_has_services`, `member_*`, `tipo_mismatch`);
  clients branch on `details.detail` (C2 IF2-5, IF2-6), never on `error` or `message`. Per month: an identical intact record → `unchanged` (200, no
  transaction); a past month → refused, `details.detail` `past_month`; no record and
  `expectedRev: null` → created; a record and a matching `expectedRev` and no freezing service →
  replaced (revision-asserted, whole); otherwise `details.detail` is `record_exists` /
  `record_missing` / `stale_revision` or `month_has_services`, and for a written month the live
  members must exist, be worship and fit the roles by current Tipo (`member_unknown` /
  `member_not_worship` / `tipo_mismatch`, `integrity_conflict` with `details.memberIds`). All
  or nothing: one refused month writes nothing, `details.detail` is the earliest month's refusal and
  `details.months` every month's own verdict; a commit 409 is reported on every written month. `200`
  answers `{ months: [{ month, outcome, rev, contentHash, recordedAt }] }`. Any other failure — no
  `SANITY_API_READ_TOKEN`, a rejected read, a commit error that is not a 409 mutation conflict — is
  an opaque `500`: the handler throws `FairnessMonthWriteFailedError` (fixed message, no `cause`),
  and the server log carries only the original error's class, status and stack frames, never its
  message, which can hold the request URL and member ids. No notification, no revalidation, and
  never a delete. The handler's domain body is `commitFairnessMonths`
  (`app/utils/fairnessMonthCommit.ts`); its other caller is the MCP's `apply_schedule` (P4, not
  released), with the same body the browser's confirm sends, actor `route` and `recordedBy` the
  grant's member id.

### Assistant (ADR-0060) — narrower than this section's header

| Route | Methods | Notes |
|-------|---------|-------|
| `/api/admin/chat` | GET, POST | **Who:** an active session, not impersonating, whose stored access passes `canUseAdminChat` (`app/utils/adminChat.ts`): `super-admin`, or `admin` with the `worship` ministry. A content-editor, a member and a kids-only admin get `403` («El asistente es solo para los admins del equipo de alabanza.»); an impersonating super-admin gets `403` too, so the spend is never charged to someone else. **GET** → `{configured, spentUsd, budgetUsd}` (`no-store`); `configured` is false without `ANTHROPIC_API_KEY` or without both Sanity tokens; a failed spend read is `503`, never a zero. **POST** `{messages: [{role, text, page?}]}` — plain text only; a user turn may carry `page` `{path, label, refs≤4 [{kind: song|service|month, id, label}]}` (`parsePageContext`; malformed → dropped, never `400`), which the route sends before that question as its own text block (`pageContextNote`); alternating, starting and ending with `user`, ≤40 messages, ≤4 000 chars per question, ≤40 000 per answer resent, ≤100 000 in all (`parseChatRequest`), else `400`; not configured → `503`; month's spend ≥ the cap (`ADMIN_CHAT_MONTHLY_BUDGET_USD`, 15 USD per admin per CDMX month) → `429`. Otherwise `200` `application/x-ndjson`: `status` / `text` / `error` lines (a refusal fallback mid-answer continues the words already sent; only the answering model's tool calls run) and one final `done {spentUsd, budgetUsd}` (`encodeChatEvent`/`decodeChatEvents`). The route runs the model (`claude-opus-5-5`, server-side fallback) in a manual tool loop of at most six calls over five **read-only** tools that call the MCP read handlers in process (`app/utils/adminChatServer.ts`), and records the answer's cost in `adminChatUsage.<memberId>.<YYYY-MM>` (`createIfNotExists` + `inc`, retried once) in `finally`, failed answers included: every attempt in `usage.iterations` is priced; a client disconnect never aborts the call in flight (the route only starts no further call); at its own 50 s deadline the route aborts the call and charges it with its full `max_tokens` of output, and so it charges a call that fails after it started streaming; tool reads share that deadline. No revalidation (nothing public changes). `maxDuration=60` (Hobby without Fluid compute). |

---

## Cron / Webhook

- **`GET /api/cron/service-reminders`** — **secret-based auth** (`Authorization: Bearer
  <CRON_SECRET>` header (no `?secret=` since 2026-12-23), compared to `process.env.CRON_SECRET`; 403 otherwise —
  **not** session-based). Finds members assigned to **tomorrow's** published services
  (America/Mexico_City), pushes them a `reminders` notification ("Sirves mañana") and, since
  2026-11-19, emails it too: one email per person with their seat(s), the hour and the setlist
  (`eveReminders` in the JSON; ADR-0080's addendum, `docs/NOTIFICATIONS.md` §«Sirves mañana»). **On a CDMX
  Sunday** it also emails «Te toca dirigir» to the leads of next week's published services that
  still need songs (`leadReminders` in the JSON; ADR-0080, `docs/NOTIFICATIONS.md`). **Every
  day** it also emails the reminders of the Jóvenes meetings dated exactly 14 and 7 days ahead, to
  whoever still owes something on a part of theirs (`meetingReminders` in the JSON; ADR-0089's
  addendum). Scheduled by
  `vercel.json` at `0 1 * * *` (01:00 UTC daily), like the nightly backup below. Vercel Hobby runs a
  cron at most once a day, so the other two are driven from outside Vercel — the flush by a Google Cloud Scheduler job plus GitHub Actions (ADR-0032), the probe by hand.

- **`GET /api/cron/flush-notifications`** — same secret-based auth (401 otherwise). Runs one
  `sweepOutbox()` at full budget: the notification outbox's primary flush trigger. Driven by
  `.github/workflows/flush-notifications.yml`, never by `vercel.json` — that workflow DECLARES
  every five minutes and is measurably starved by this repo's CI volume, ranging 0.09–2.03 runs/h (issue #25). See
  `docs/NOTIFICATIONS.md`. After its answer it also mails new production errors (ADR-0099).

- **`GET /api/cron/smtp-probe`** — same secret-based auth (401 otherwise). Diagnostic: times each
  SMTP command against the configured mail server and reports whether `EMAIL_REDIRECT_TO` is
  diverting mail. **Sends no mail** unless `?data=1`, which submits one message and is refused for
  any recipient but our own sending mailbox. Query: `to`, `repeat` (1–5), `data`, `bytes`. Driven
  manually by the *Probe the SMTP path* workflow.

- **`GET /api/cron/sanity-backup`** — `Authorization: Bearer <CRON_SECRET>` (401 otherwise), production
  only (403). The nightly copy of the dataset to the private Blob store (ADR-0098,
  [`BACKUPS.md`](BACKUPS.md)). Scheduled by `vercel.json` at `0 9 * * *`; by hand with the *Sanity backup*
  workflow. Answers counts, sizes and the copy's name; a failure is a 500 `{ok:false, error:<reason>}` and
  an email and push to the super-admins. `maxDuration=300`.

- **`GET /api/health`**, **`GET /api/health/backup`** — **no session**: for an outside uptime monitor
  (ADR-0100, [`MONITORING.md`](MONITORING.md)). `200 {"ok":true}` or `503 {"ok":false,"failed":…}`,
  nothing else. The first reads one hidden document count (reused 20 s per instance), the second the last
  good backup's date (reused one hour by all).

- **`POST /api/cron/member-private-migration`** — `Authorization: Bearer <CRON_SECRET>` header only
  (no `?secret=`; 401 otherwise), **production only** (`VERCEL_ENV !== "production"` → 403
  `production_only`, before the body is read). The member private data migration (plan
  `docs/superpowers/plans/2026-12-16-member-private-data.md` §7; logic in
  `app/utils/memberPrivateMigration.ts`). Strict JSON body `{mode, pick?, limit?, offset?, apply?,
  allowMissingPhoto?, confirm?, baseline?}`: an option the mode does not use is a `400` with a code
  (`pick_required`, `apply_not_used`, …). Modes: `sharpcheck`, `plan`, `verify` (read-only); `copy`,
  `seal`, `purge`, `restore`, `writecheck` (**dry runs unless `apply: true`**); `selfcheck` (read-only,
  paged by `limit`/`offset`, answers `pageMembers`, `moreAfter`, `last`). `writecheck` pages the same
  way and answers `nextOffset` (the member after the last one checked, so a call cut short by the time
  budget skips nobody), `moreAfter` and `last`; an `offset` at or past the end of the group is a `409`
  `offset_past_end`. `writecheck` and `selfcheck`
  (`app/utils/memberPrivateChecks.ts`) run the app's real read paths and writer helper and count, per
  check, the members that pass, fail or do not apply. `pick` is a group (`synthetic`, `batch3`, `everyone`), never a member
  id; `restore` takes `pick` or `confirm: "all"`. The answer holds **counts and booleans only**
  (per-member problems counted by reason), because the workflow's logs are public; a refusal
  (`group_not_moved`, `member_drafts`, `not_sealed`) is a `409`. `maxDuration=60`. Driven manually by
  the *Member private data migration* workflow (`.github/workflows/member-private-migration.yml`),
  which loops `copy` and `restore` with `apply` and pages `selfcheck` with `everyone`.

- **`POST /api/cron/mix-audio-migration`** — same bearer and production-only rules as above. Moves
  rehearsal-mix audio references off the public posts (ADR-0097; logic in
  `app/utils/mixAudioMigration.ts`). Strict JSON body `{mode, apply?, limit?}`. Modes: `plan`,
  `verify` (read-only); `move`, `names`, `restore`, `unnames` (**dry runs unless `apply: true`**;
  `limit` 1–25 songs for `move`/`restore`, 1–200 assets for `names`/`unnames`). Answers counts only
  (`songs`, `files`, `failed`, `songsLeft`, `assets`, `withoutKeptName`, `assetsLeft`, and `plan`'s
  `postsWithFiles`, `postFiles`, `hiddenDocs`, `hiddenFiles`, `namedAssets`, `missingAssets`,
  `mixesWithoutAudio`); a failed song is a `500`, an asset whose real name no hidden item kept is a
  `409` from `names`. `maxDuration=60`. Driven manually by the *Mix audio migration* workflow
  (`.github/workflows/mix-audio-migration.yml`), which loops the writing modes with `apply`.

---

## Verification-only

- **`GET /api/service-readiness-verification/identity`** — **no session.** Reports the
  deployment's own Sanity project/dataset, marker, delivery mode, `e2eWritesEnabled`, deployment
  id and commit SHA, so a verification run can prove *before mutating anything* that it is
  pointed at the isolated deployment and the commit it intended to test.

  It **fails closed to 404 in every deployment that is not the isolated verification
  deployment** — including production. A 404 here is the correct, expected response in normal
  operation, not a routing bug. See [`VERIFICATION_HARNESS.md`](VERIFICATION_HARNESS.md#5-run-identity--proving-you-tested-the-commit-you-meant-to).

---

## Cross-cutting notes

- **Content-editor boundary:** allowed on `/api/content/*` (except `posts/[id]` DELETE) and
  `/api/notifications/count`; excluded from all `/api/admin/*`. Member mutations, photo upload,
  and password-set are **super-admin only**.
- **Revalidation coverage:** every mutating route that affects a public ISR page revalidates.
  Mutating routes that deliberately skip it (none touch a cached public page): member POST,
  member photo, set-password, `me/proposals` POST, `activity/ping`, and self-service
  availability/notif-prefs/password.
- **Canonical reads fail closed:** an ambiguous (duplicate) or draft-conflicted service target
  yields **no** data rather than an arbitrary `[0]` pick — `/api/admin/setlists` GET reports it
  as a non-editable `targetState`, `/api/song/[id]` and `/api/me/songs` drop it from play
  history, and `notifyProposalSubmitted` sends nothing.
- **Protected mutations have no alternate path:** the API routes above are the only writers. The
  embedded Studio strips every mutating action from all eighteen protected types, and the seven historical
  one-shot scripts fail closed before constructing a client — see
  [DATA_MODEL → Studio](DATA_MODEL.md#studio) and
  [SOLVER_AND_INFRA §3](SOLVER_AND_INFRA.md#3-scripts--one-off-migrations-imports--ops).
- **Push categories:** `assignments`, `setlist`, `proposals`, `reminders` — each gated by
  `notifPrefs` inside `sendPush`.
- **`app/api/__tests__/proposalWriteRoutes.test.ts`** is a test, not a route.
