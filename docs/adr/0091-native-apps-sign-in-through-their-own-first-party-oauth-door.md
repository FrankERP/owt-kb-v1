# ADR-0091: Native apps sign in through their own first-party OAuth door, verified redirects only

**Date:** 2026-11-20 · **Status:** Accepted (Frank: «Solo entrada verificada» 2026-11-19, «Bloquear
Android 11 o anterior» 2026-11-20, «Empieza» 2026-11-20). Spec:
[`docs/superpowers/specs/2026-11-19-native-app-auth-design.md`](../superpowers/specs/2026-11-19-native-app-auth-design.md)
(critical-tier adversarial review, approved twice; its §10 amendments were not reviewed and are
covered by the implementation's code review).

## Context

Frank wants native iPhone (SwiftUI) and Android (Compose) apps with the whole app, admin included,
in v1. A native app must never read Sanity directly: it calls server routes that authenticate the
person and re-read their LIVE access, and every write still goes through the `*Commit.ts` writers.
So the first slice is only this: how a native app proves who the person is, and the one guard every
later `/api/app/v1/*` endpoint runs first.

The repo already runs an OAuth server for the MCP connector (ADR-0039, ADR-0083). Three of its
properties are wrong for a member app: only a super-admin or worship admin may hold a grant, its
tokens are audience-bound to `/api/mcp`, and its registration is open while its redirect list is
closed to claude.ai, ChatGPT and loopback. Widening any of the three weakens the connector.

## Decision

**A separate door** (`app/appAuth/*`, `app/api/app/v1/auth/*`, `app/(appauth)/app/*`), sharing only
the proven primitives: PKCE (`app/mcp/oauth/pkce.ts`), the capped body reader, the RFC 6749 error
responses, the canonical-origin check, and the grant-store PROTOCOL, extracted to
`app/oauthCore/grantStoreProtocol.ts` (`createGrantStore`); the MCP store is now its first instance,
with every export and every MCP test unchanged, and `app/appAuth/grantStore.ts` the second.

- **Its own secret, `APP_AUTH_SECRET`** (HS256, ≥ 32 bytes; never `MCP_OAUTH_SECRET` or
  `NEXTAUTH_SECRET`), its own token kinds (`app-code` 60 s, `app-at` 1 h with
  `aud = <origin>/api/app`, `app-rt` 90 d) and its own documents (`appAuthGrant.<uuid>`,
  `appAuthCode.<sha256(jti)>`, hidden and read-only in the Studio). Missing secret, or the kill
  switch `APP_AUTH_DISABLED` set → 503 everywhere in the door. A missing `SANITY_WRITE_TOKEN` is a
  503 too, never «revoked»: an untokened read of a dotted id answers «no record», which would sign
  every phone out.
- **Two static public clients** (`app/appAuth/clients.ts`): `backstage-ios` (iPhone, iPad and Mac)
  and `backstage-android`. On production and preview each has exactly ONE redirect, its verified
  `https` callback `<origin>/app/callback/{ios,android}`, compared as an exact string. The
  private-use scheme `app.vercel.owt-backstage:/oauth/callback/*` exists only on the local origin,
  for the Simulator and the emulator.
- **Every session carries the person's live role.** No channel, no cap, no reduced-power session:
  each endpoint declares a `needs` level and `requireAppSession` checks it against the LIVE access
  with the web's own predicates (`meetsNeeds` over `isMinistryMember`, `isMinistryManager`,
  `plansInMinistry`, `MANAGER_ROLES`). `plansInMinistry` is the one Jóvenes planner predicate the
  four Jóvenes pages now share with the app's `planner` level. A Jóvenes endpoint (a later slice)
  also calls `rolloutAllows` first, like the pages.
- **One visible tap before any code.** `/app/authorize` shows who is signing in and two buttons;
  only the tap's same-origin POST to `/app/authorize/submit` mints a code (`Sec-Fetch-Site`, else
  an exact `Origin`; `null` refused). The page never submits itself (tested). A GET of the submit
  URL answers a page, never a code.
- **Android 11 and older are refused at sign-in**, for every client id (`androidGate.ts`): the
  pages ask for `Sec-CH-UA-Platform-Version` (`Accept-CH` + `Critical-CH`; Chrome's reduced
  User-Agent freezes at «Android 10») and an Android request passes only with a major ≥ 12. No
  hint → refused.
- **Revocation.** The app's «Cerrar sesión» (RFC 7009 shape, 200 whatever the token, 503 only when a
  valid token's revocation write fails); «Apps conectadas» in `/me/ajustes` (the person's own live
  grants on this deployment, one at a time; hidden while impersonating); «Cerrar sesiones de la app»
  for a super-admin in «Personas» (every live grant of that member on this deployment, in one
  transaction, on the LIVE role). A grant is live while not revoked and used in the last 90 days.
  Refresh tokens rotate; a superseded one revokes the whole grant; a lost revision race is a 503
  `refresh_in_progress` without `Retry-After` (the apps refresh single-flight and never resend a
  token a concurrent refresh superseded, `docs/MOBILE.md`),
  never a revocation.

## Rejected

- **Reusing the MCP routes**, with a client-kind branch at every gate. See Context: each change opens
  the connector wider, and one missed branch would hand a member an MCP token.
- **A private-scheme channel on production with sessions capped at member level.** The cap does not
  hold here: a member can change their own email or set a password (and sign-in resolves by email),
  and several writers re-read the person's live access and widen by role (`updateMinistryEventPart`
  via `canWriteStored`). A reduced-power session layered over code that derives power from the
  person is fragile by construction.
- **A read-only scheme channel.** Smaller, but a second kind of session every future endpoint must
  remember. Frank chose not to carry it («Solo entrada verificada»).
- **Exchanging a Google ID token from the app** (the Capacitor wrap's `google-native` provider). It
  covers Google accounts only (a member who signs in with email and password could not use the
  app), yields a cookie session rather than a revocable grant «Apps conectadas» can show and close,
  and ties both apps to Google's SDK for every sign-in. It stays as it is for the wrap.
- **Minting the code without a tap.** On Android ≤ 11, or after a manual «Abrir de forma
  predeterminada» approval, another app can start our flow in its own tab and receive the redirect
  with a verifier it made itself; PKCE cannot tell. The tap costs one touch per 90 days.
- **Accepting the Android ≤ 11 residual** (Frank, 2026-11-20): blocked instead.

## Consequences

- **Devices.** iPhone/iPad iOS 17.4+ (XS/XR or newer), Mac macOS 14.4+, Android 12+ with Chrome 137+
  (Auth Tab). The Apple association is served since 2026-11-24 (Team ID `2NM4872N5S`,
  `/.well-known/apple-app-site-association`); a physical iPhone signs in through it once a signed
  build of `native/ios` is installed. The Android association is not published yet. Without the app
  (or before the OS has the file) a production redirect lands on the inert callback page.
- **Residuals Frank accepted.** (1) Android 12+: another app receives our redirect only if the person
  approved our domain for it in settings — «No, as far as Android's link rules go; Chrome's Custom
  Tab handling not device-tested». (2) iOS: an unassociated app should not receive an `https`
  callback for our domain (iOS 17.4 `webcredentials`); the older `callbackURLScheme: "https"`
  initializer is not device-tested (spec premise P8). In both cases the visible tap stops a flow
  the person did not start.
- **Rotation.** Rotating `APP_AUTH_SECRET` signs every app user out; nothing else breaks.
- **Undoing it.** Adding the scheme, any auto-submit or any reduced-power session to a deployed
  origin reopens exactly the attacks above. Dropping the Android gate reopens the ≤ 11 chooser case.
  Guards: `app/appAuth/__tests__/*` (the token matrix, the guard, «every `/api/app/v1` route calls
  `requireAppSession` first with a literal level», the `(appauth)` pages' import closure, the
  headers' order in `next.config.mjs`, the sanity-client guard), `routeMatcher.test.ts`.

## Addendum 2026-11-26: the app's first write door (W1)

A Lead proposes a service's setlist from the iPhone (spec
`docs/superpowers/specs/2026-11-26-native-proposal-save-design.md`, review log beside it).

- **One writer, two doors.** The web route's domain body moved verbatim into
  `app/utils/proposalSaveCommit.ts` (`saveProposal`, step 1, PR #280). `POST /api/me/proposals` and
  `POST /api/app/v1/proposals` both call it, so validation, the co-lead concurrency protocol and the
  notifications cannot drift. A second copy of a 400-line protocol was the rejected alternative.
- **What the app door adds.** After `requireAppSession` (worship member), a FRESH access read
  (`fetchMemberAccessFresh`): inactive → 401 `account_disabled`, out of Alabanza → 403, a failed read
  → 503 and no write. Any throw from the writer answers 503, never a bare 500.
- **The grant window.** The grant itself is not re-read fresh: a revoked grant can still write for up
  to 30 s per instance (the grant cache), the same window the MCP write door accepts.
- **The wrapped handler form.** The SR-verification scan requires
  `export const POST = withVerificationRunContext(…)` for any route importing a delivery-capable
  module, which the first-statement rule forbade. `appAuthStatic.test.ts` now accepts exactly that
  form around an `async function` declared in the same file whose first statement is the guard, with
  `withVerificationRunContext` imported from `@/app/utils/srVerificationRunContext`; any other
  `export const` handler is refused (fixtures for each refusal). An unauthenticated caller that sends
  verification headers gets a harmless reason-code warn line from the wrapper before the 401.
- **No member id on the wire.** The editor read (`proposalEditorRead.ts` → `appProposalEditor.ts`)
  answers contributors and thread messages with a name and a server-computed `mine`.
- **The client is the only place a co-lead's work is protected.** The writer compares id + revision
  only, so the app's `ProposalDraftState` never discards the lead's draft and never adopts a revision
  it did not see land; only «Recargar» does. The app never retries a save by itself.
- **Bound to the parser.** `native/contract/proposal-save-body.json` and `medley-normalize.json` are
  read by vitest (through `parseProposalSaveRequest` and `normalizeMedleyTags`) and by the XCTest.
- **Guards:** `appAuthStatic.test.ts` (the wrapped form), `serviceCommitCallers.test.ts`
  (`proposalSaveCommit`'s two callers; no `/api/app/v1` route imports the write client),
  `protectedReadAudit.test.ts` (the moved reads), `nativeProposalContract.test.ts`,
  `proposalsRoute.test.ts`.

## Addendum 2026-11-27: a Lead writes in a saved proposal's conversation (W1b)

Spec `docs/superpowers/specs/2026-11-27-native-proposal-message-design.md`, review log beside it.

- **One writer, two doors, as W1.** The body of `POST /api/me/proposals/[id]/messages` moved into
  `app/utils/proposalMessageCommit.ts` (`postProposalMessage`); the app's door is
  `POST /api/app/v1/proposal-messages/[proposalId]`, a top-level path because the writer keys by
  proposal id and a `proposals/[roleId]` segment would carry an id the door would have to cross-check.
- **The door adds what W1's adds:** the guard first, a malformed id 404 before any read, a fresh
  access read (401 / 403 / 503), any writer throw 503, no member id on the wire.
- **The author's name is read live on the app** (one guarded read of `coalesce(alias, member_name)`,
  `""` on failure, which is the push's nameless wording); the web keeps the session's snapshot. The
  same person's push can therefore be worded from a newer alias on the app. Cosmetic, accepted.
- **The app follows the append's revision only when `observedRev` is the one it holds** (the web's
  rule), so the lead's own message never makes their next save a 409, and a co-lead's change that
  landed first is never adopted silently. Saving and «Recargar» wait while a message is in flight,
  and the composer waits while a reload is (a late reload would erase the sent message on screen).
- **Guards:** `proposalMessagesRoute.test.ts`, `serviceCommitCallers.test.ts`,
  `protectedReadAudit.test.ts`, `routeMatcher.test.ts`, the XCTest of `ProposalDraftState`.

## Addendum 2026-11-27: an admin reviews proposals from the app (A-W1)

Spec `docs/superpowers/specs/2026-11-27-native-admin-proposal-review-design.md`, review log beside it.

- **The same writers, three doors.** `GET /api/app/v1/admin/proposals` reads `/admin`'s projection
  (`adminProposalsRead.ts`); `PATCH /api/app/v1/admin/proposals/[proposalId]` calls `reviewProposal`;
  `POST /api/app/v1/admin/proposal-messages/[proposalId]` calls `postAdminProposalMessage`, the admin
  thread writer moved out of its route into `proposalMessageCommit.ts`.
- **Who: the web's rule exactly** — an active manager who is not a content-editor, no ministry check
  (FrankERP/owt-kb-v1#8). A door stricter than the route beside it would give two answers to «can this
  admin act on this proposal». The writes re-read access fresh first. The 30-second window in which a
  revoked grant still opens the door (accepted for the lead's save in W1) is accepted again here,
  for a door that publishes and notifies: the fresh access read closes it for a demoted or disabled
  account, which is the case that matters.
- **Only `/admin`'s three actions reach the writer.** `reconcile_target` is metadata repair the panel
  never sends; it stays on the web route and the MCP.
- **A refusal crosses reduced** to `{ error, conflict, details?: { issues } }`: the writer's details
  carry revisions and target ids the app does not need, and a coordination refusal's are not audited
  for member ids.
- **Rejected: following a message's read-back `rev`** (the W1b rule, and what `/admin` does). The read
  follows an append that asserts no revision, so a lead's save landing in between is folded into it
  while the screen still shows the old songs; adopting it would let the next approval publish content
  the admin never saw. The app's held revision comes only from a list read, every list read that lands
  on an open proposal compares its content, and a change holds every decision until the admin says
  they looked again. The one exception is the admin's own decision: the next landed read compares
  the status with the status that decision reported, not with the one on screen, so another admin's
  decision in between still raises the notice. `/admin`'s twin of this hole is left as it is in this
  slice (the owner's call).
- **Bound to the parser.** `native/contract/proposal-decision-bodies.json` holds the three bodies the
  phone sends: a dropped `adminNotes` would parse as an empty note and «Pedir cambios» would commit
  with none.
- **Rejected: the archive on the phone.** Approved and draft proposals of past services (this
  month's included, which `/admin` shows by default), the web's «Ver N meses más» and «Todas» stay on
  the web; the queue is never filtered.
- **Guards:** `adminProposalDoors.test.ts`, `appAdminProposals.test.ts`, `adminProposalsRead.test.ts`,
  `serviceCommitCallers.test.ts`, `protectedReadAudit.test.ts`, `routeMatcher.test.ts`,
  `nativeProposalContract.test.ts`, the XCTest of `ProposalReviewState` and of the decision bodies.

## Addendum 2026-11-28: an admin's «Mensajes del servicio» from the app (A-W2)

Spec `docs/superpowers/specs/2026-11-28-native-service-messages-design.md`, review log beside it.

- **The same five writers, behind a read and four write routes.** Under `/api/app/v1/admin/service-threads/[roleId]`:
  the read (`serviceConversationQuery`, the web dialog's), and the message POST, own-message
  PATCH/DELETE, pastor's-message PUT and team-note PUT onto `serviceThreadCommit.ts`, unchanged. No
  writer moved: they already served the web and the MCP.
- **Who: the web's rule exactly**, as in A-W1, decided again on a fresh access read
  (`refuseUnlessFreshAdmin`, `app/appAuth/freshAdmin.ts`).
- **The two threads travel apart.** A write answer carries the service thread only; merging the
  threads on the server would drop the leads' rows from the screen after every admin write, and a
  chat that changes under the admin invites the retype that duplicates an email.
- **No idempotency key.** The message POST keeps the outbox's verify-before-resend rule (two reads
  must miss it). The pastor's-message and team-note PUTs need none: a resend after a landed write
  meets a moved stamp or `_rev` (409) before any write or notice, and the app re-reads.
- **Drafts are reached from a list of their own** (Frank, 2026-11-28: «No, también borradores
  ya»): `GET /api/app/v1/admin/draft-services` (same guard, no id) lists the unpublished services
  today to +95 days from the admin read model (`upcomingDraftRolesQuery`, `serviceReadQueries.ts`),
  names only, and the Admin tab's «Servicios sin publicar» opens each one's sheet. The doors already took any
  canonical role id and the writers already notify nobody while unpublished, so no writer changed.
  A draft list was chosen over letting the member-facing services list carry drafts for admins:
  that list keeps `published != false` like every member read (`draftGatingCoverage.test.ts`), and
  one query serving two audiences is how a draft leaks.
- **Still unreachable: past services and the rest of what the services list leaves out**
  (beyond +95 days, a duplicated PUBLISHED weekend role, an empty published service). Two draft roles for one weekend both show on the draft list, on purpose: an admin should see and fix the duplicate.
- **Guards:** `serviceMessageDoors.test.ts` (the draft list's door too), `appServiceMessages.test.ts` (with the contract
  fixture `native/contract/service-message-bodies.json`), `serviceCommitCallers.test.ts`,
  `routeMatcher.test.ts`, the XCTests of the sheet's rules and request bodies.

## Addendum 2026-11-30: an admin publishes and unpublishes from the app (A-W3)

Spec `docs/superpowers/specs/2026-11-30-native-publish-design.md`, review log beside it.

- **The same two writers, behind a read and two write doors.** Under
  `/api/app/v1/admin/publication/[roleId]`: a read, `POST …/publish` onto `publishReady`
  (`publishReadyCommit.ts`) and `POST …/unpublish` onto `unpublishRoles`
  (`roleUnpublishCommit.ts`), unchanged. The phone gets the web's refusals and the web's notices
  (every assignee on a publish, «Setlist listo» to the team when the service has songs), because it
  is the web's code that runs.
- **The door builds the writer body.** The phone sends `{rev}` (plus `acknowledgedBlockers` for
  «Publicar de todos modos»); the door turns it into one role's ready or override body. A client can
  never ask for `recover`, a batch or another role: those stay on the web.
- **The confirmation names only what its own read returned.** The read answers the header, the team
  and the verdict from the ONE readiness snapshot the role `_rev` comes from, so the phone never
  confirms «Domingo 7» from a list row and publishes a role that moved since (review round 1). A
  newer read that differs closes the confirmation.
- **Never resent; a lost answer is settled by a read.** A resend after a landed publish meets
  `already_published` / `stale_revision` before any write or notice, but the phone does not lean on
  that: any lost answer, `503` or unlisted status is «maybe», and one read decides.
- **Unpublish only where the writer can.** A role with no observation (a non-groupable record) is
  one `loadRoleForWrite` always refuses, so the phone does not offer it (amendment A1).
- **Guards:** `publicationDoors.test.ts`, `appPublication.test.ts` (with the contract fixture
  `native/contract/publication-bodies.json` and the writers' real parsers),
  `serviceCommitCallers.test.ts`, `routeMatcher.test.ts`, the XCTests of `PublicationState`.

## Addendum 2026-12-02: an admin edits a service's team from the app (A-W4)

Spec `docs/superpowers/specs/2026-12-02-native-team-edit-design.md`, review log beside it.

- **The phone is the chat card's server editor's third client**, not a port of `/admin`'s browser
  planner. Two doors under `/api/app/v1/admin/team-edits/[roleId]`: `check` onto
  `checkServiceEditsAppResult` and `save` onto `saveServiceEditsResult` (`serviceEditor.ts`), which
  replay the edit list on the stored month, judge the target as a diff (`storedJudge.ts`), sign it,
  mint a waiver per forced rule, and write through `editRole` with its notices. Rejected: a new
  phone-only judge, because a second judge drifts from the web's and the chat's.
- **The door narrows to ONE service** before the editor reads anything: `place`, `clear` and
  `exchange` of this service, one change with `unit: [roleId]`. No moves between services, no header
  edits, no new instrument row: those stay on the web. The header narrowing lives at the check door
  and in what the phone builds; the save door takes any one-service change a check signed (an admin
  who could sign a header change in the chat could save it there too, so this is no escalation).
- **The member read is bound to the LIVE role** (a fresh access read on every call): a super-admin's
  token whose live role is admin reads worship only.
- **The phone never shows the editor's model text.** `appTeamEditAnswer` drops `lines` and keeps a
  refusal's sentence only for the planner's reasons about a person or a rule; the phone words
  everything else itself (`TeamEditCopy`). The editor's baseline and song-leader lines reach it as
  data (`warnings`), the one additive change to the editor besides the log labels.
- **A forced rule is always the admin's tap** («¿Asignar de todos modos?»); a seat clash is never
  forceable; «no disponible» is information.
- **A lost save answer is settled by the SAME body**, which the editor answers «ya estaba» for what
  landed. Offered only for today or later (a UI narrowing; the doors keep the web's reach).
- **Guards:** `teamEditDoors.test.ts` (with the save door's wrap pinned), `appTeamEdit.test.ts` (with
  the contract fixture `native/contract/team-edit-bodies.json` and the code lists typed against the
  unions), `serviceCommitCallers.test.ts` (who may import `serviceEditor.ts`), the XCTests of
  `TeamEditState`.

## Addendum 2026-12-03: an admin edits a service's setlist from the app (A-W5)

Spec `docs/superpowers/specs/2026-12-03-native-setlist-edit-design.md`, review log beside it.

- **The phone is the third client of `/admin`'s live-setlist writer** (`saveSetlist`), after the web
  editor and the chat's `edit_setlist`. `GET` and `PUT /api/app/v1/admin/setlists/[roleId]`, both
  wrapped in `withVerificationRunContext`; the door logic is `appSetlistEditDoor.ts`. Rejected: the
  chat tool's `editSetlistResult`, whose rows are named by `rowKey` and whose save needs the role
  `_rev` (a team edit between the read and the save would refuse a setlist save the web accepts).
- **The service names the target.** Kind and week come from the stored role; the phone sends the
  `date` it read, and a different one is `date_changed`, because a weekend's `none` would otherwise
  create a setlist at a week the admin never saw.
- **The web editor's gates travel with the third client**, because the writer has none of them: the
  read is `/admin`'s own (moved into `setlistEditorRead.ts`) under `canEditSetlistResponse`, and the
  save re-checks content that went invalid (E1), a song deleted since the read (E4, adopted from the
  chat's tool) and a worship night's leaders against its Lead.
- **The wire is A-W4's** `{refused, code, detail?}` (plus `position`), not A-W1's `appRefusal`: the
  phone words every screen from a closed list of codes, pinned against the writer's
  `ServiceErrorCode` union by the contract fixture `native/contract/setlist-edit-bodies.json`. The
  writer's text, `issues` and `details` never reach the phone.
- **A lost answer is settled by a read, never by guessing**: a writer throw is `outcome_unknown`; the
  phone calls it saved only when the stored list equals the sent one, and «Guardar de nuevo» sends
  the SAME body, which the writer refuses as stale if the first attempt had landed. Offered only for
  today or later (a UI narrowing; the doors keep the web's reach).
- **Guards:** `setlistEditDoors.test.ts`, `appSetlistEdit.test.ts` (with the fixture),
  `serviceCommitCallers.test.ts` (the door module imports `setlistSaveCommit`),
  `DELIVERY_CAPABLE_IMPORTS` (`appSetlistEditDoor`), `routeMatcher.test.ts`, the XCTests of
  `SetlistEditState`.

## Addendum 2026-12-04: an admin generates a month from the app (A-M1)

Spec `docs/superpowers/specs/2026-12-04-native-generate-month-design.md`, review log beside it.

- **The phone is the second client of the chat's month tools** (`solveMonthResult`,
  `applyScheduleResult`), called in process by `POST /api/app/v1/admin/month-plans` and
  `POST /api/app/v1/admin/month-plans/apply`, with their own timing labels (`app_solve_month`,
  `app_apply_month`). Rejected: a Swift port of `/admin`'s browser planner (a second planner kept in
  step by hand) and a phone door that posts the records and drafts itself (a second copy of the
  confirm's ordering, receipts and recovery, the critical contract). The tools already run the
  planner's own functions and the browser's own `runV3ConfirmAttempt` on the server.
- **Who may generate is the web's rule, not the chat's tier**: an active admin or super-admin,
  never a content-editor, re-read fresh on every call (`freshAdminAccess`); the member read binds to
  the LIVE role (`allMembers` only for a super-admin), as in A-W4. The chat additionally requires
  worship membership (ADR-0083); the phone follows the writers it reaches.
- **The doors are not wrapped in `withVerificationRunContext`** because they cannot send mail: the
  drafts are `published: false` and the records write notifies nobody. The apply door builds
  `{ proposal }` itself and never forwards `waivers` (a waived chat edit is refused before any
  write). *A-M2 (2026-12-05) changed this: it forwards exactly `{ proposal, waivers? }`.* A later slice that publishes through these doors must wrap them.
- **The tools' text never reaches the phone.** It is written for a model and names tools.
  `appMonthPlan.ts` copies structured fields by name; a refused row's `detail` (the chat's copy) is
  replaced by its `code` and seat-clash sentences. The phone words its own screens and shows the
  browser's own lines (`runLine`, `stages`, `notices`, `reasons`). The tools gained only additive
  fields (a service's date, type and seats as fields; a refusal's `reasons`; a row's `date`, `code`,
  `clash`), so the chat's answers are unchanged.
- **A lost answer is a repeat**: the apply is safe to call again with the same proposal (receipts);
  the phone continues a «pendiente» answer by itself up to three calls, then offers «Continuar».
- **Guards:** `monthPlanDoors.test.ts`, `appMonthPlan.test.ts` (with the contract fixture
  `native/contract/month-plan-bodies.json` and the wording guards), `serviceCommitCallers.test.ts`
  (`applySchedule.ts`'s importers: the tool list and the apply door), `routeMatcher.test.ts`, the
  XCTests of `MonthPlanState`.

## Addendum 2026-12-05: an admin edits the month proposal before creating it (A-M2)

Spec `docs/superpowers/specs/2026-12-05-native-edit-month-proposal-design.md`, review log beside it.

- **The phone is the second client of the card's proposal editor** (`checkProposalEditsResult`,
  `saveProposalEditsResult`, ADR-0062), called in process by
  `POST /api/app/v1/admin/month-plans/edits/check` and `…/edits/save` under their own labels
  (`app_check_proposal_edits`, `app_save_proposal_edits`). Same guard order as A-M1. Rejected:
  the model-visible `revise_proposal` (names, no check, no candidates, no «Asignar de todos
  modos»), and editing only after creating (each change a separate service edit once the drafts
  exist; Frank asked for the opposite).
- **One service per call, narrowed before the editor runs** (`appProposalEdit.ts`): `place`,
  `clear` and `exchange` inside the one service, at most 40; never `move`. The check door measures
  `changes` against a no-edit call on the proposal as saved (`seat` = the first edit's row), so
  «Guardar» stays off for a list that changes nothing and no revision is spent.
- **The save is idempotent by its body**: `saveId` = `app-` + 40 hex of
  `sha256([proposal, service, edits, confirms])`. A `superseded` answer is asked once more (an
  overlapping resend may have won the transaction; only the second ask reaches the lost-answer
  branch); a replayed answer is completed by a no-edit check on the child. A lost answer on the
  phone is «Guardar de nuevo» with the same body, and a sheet closed over one keeps it as the plan's
  «Confirmar cambio», which «Crear» waits behind: creating over a save that landed unseen would
  apply a superseded version.
- **The apply door now forwards `waivers`** (`{ proposal, waivers? }`, the tool's own schema), and
  its refusal copies `expectedWaivers`. A forced seat reaches production only with its rule in the
  arguments of every create call, as from the chat (ADR-0062's guarantee 2); the phone sends them on
  every call of that version, and re-confirms the list when a rename changed it.
- **The phone never adopts another version**: `successor`, `next`, lineage and rule keys never reach
  it. A version that ended (edited elsewhere, started, expired, at its limit) closes the sheet and
  offers only «Generar de nuevo».
- **Guards:** `proposalEditDoors.test.ts`, `appProposalEdit.test.ts` (with the contract fixture
  `native/contract/proposal-edit-bodies.json`), `appProposalEditWorld.test.ts` (the real editor and
  `apply_schedule` end to end), `monthPlanDoors.test.ts`, `routeMatcher.test.ts`, the XCTests of
  `TeamEditState` on a proposal target and `MonthPlanState`'s edited version.

## Addendum 2026-12-06: an admin edits a saved month from the app (A-M3)

Spec `docs/superpowers/specs/2026-12-05-native-edit-month-design.md`, screens
`2026-12-05-native-edit-month-ux.md`, review log beside the spec.

- **Eight doors, each the web's or the chat's own function, called in process** under its own label:
  the saved-month editor in month mode (`…/month-edits/check|save`, ADR-0066 addendum 2026-12-06),
  `create_service` (`…/month-services`), `swap_assignment` (`…/month-swaps`), `check_service_deletes` and
  `delete_services` (`…/month-deletes/check|delete`), the ledger GET's read (`GET …/fairness`) and the
  fairness PUT's writer (`…/fairness/register`). Same guard order as A-W4: `requireAppSession` (a manager),
  not a content-editor, a fresh access read binding the member read to the LIVE role, the door's schema,
  then D3's narrowings. Every door that can write is wrapped in `withVerificationRunContext`.
- **D3, the phone's reach:** the phone offers this CDMX month to +3, and a past service is read-only
  (A-W4's rule). The doors add only what a write needs beyond the editor's own tests: create on a date of
  this month to +3, not before today; swap only between two STORED dates of the body's month, not past; a
  delete only of the check's echoed set (`delete_services` never deletes a past service); `incoming` only
  with exactly its own header date. The check, save, delete and register doors take any `YYYY-MM`, as the
  web does: the editor refuses a move from or onto a past date, and a month the phone never offers is not a
  new power.
- **The phone never sends a model's words or receives them.** `appMonthEdit.ts` copies structured fields by
  name; the editor's `lines`, the tools' text and rule keys never reach it; a refusal keeps its sentence
  only for `MONTH_HUMAN_REFUSAL_CODES`.
- **«Registrar elegibilidad» builds its record on the server** (D11): the resolver needs the full roster
  with ids and unavailable dates, which the phone never holds. The door runs `resolveMonthEligibility`
  over fresh reads of the SAVED rules and calls `commitFairnessMonths`, a third caller beside the web PUT
  and `apply_schedule`; `recordedBy` is the principal. The fairness read projects rows with the month's
  member tokens: no member id on the wire.
- **The draft is one state machine on the phone, apart from A-W4's and A-M2's** (`MonthEditState`, spec
  amendment A15): it carries steps (a step may hold several edits, a date or a new row), lookups that never
  land on the board, a «may have written» mark across resends, and D6's save table. Rejected: generalising
  `TeamEditState`, which would have changed two shipped slices' behaviour for this one.
- **Immediate writes never mix with a draft** (D7): create, swap, delete, register and a move to another
  month are offered only with no steps, so a save never signs a board a write already changed. A swap's
  lost answer is settled by a re-read, never a resend (it asserts the board's revisions).
- **Guards:** `monthEditDoors.test.ts`, `appMonthEdit.test.ts` (with the contract golden
  `native/contract/month-edit-bodies.json`, which it rebuilds from real editor output),
  `serviceEditorMonth.test.ts`, `serviceCommitCallers.test.ts` (the new importers), `routeMatcher.test.ts`,
  and the XCTests of `MonthEditState` and the month bodies (`MonthEditTests.swift`).


## Addendum 2026-12-08: an admin edits the planner rules from the app (A-M4)

Spec `docs/superpowers/specs/2026-12-08-native-rules-design.md`, screens `2026-12-08-native-rules-ux.md`,
review log beside the spec.

- **Three doors, the chat's own by-parts pair called in process** (ADR-0084 addendum 2026-12-08):
  `GET /api/app/v1/admin/rules` (`readRulesForApp` → `rulesView`), `POST …/rules/check` (`checkRuleEdits`,
  the chat's `CHECK_RULE_EDITS_INPUT` and `cleanRuleEdits`, a token over `{rev, edits, lines}`) and
  `POST …/rules/save` (`saveRuleEdits` with that token). Same guard order as A-M3: `requireAppSession`
  (a manager), not a content-editor, a fresh access read, then the token key (`MCP_OAUTH_SECRET`; 503
  without it), the body schema, the call. All three are wrapped in `withVerificationRunContext`.
- **Not the web's whole-document POST.** It refuses any `SOLVER_CONFIG_VERSION` but the server's, so a
  version bump would break every installed phone, and the phone would have to carry the panel's
  serializer: a second writer of a destructive full-document contract.
- **People on the wire are `send` strings and opaque `pkey`s** (16 chars of HMAC over the member, or an
  orphan's folded text), never a member id. The phone's draft is a per-clause intent map keyed by `pkey`;
  it derives the ops against the rules as READ each time it checks, so a draft replays on rules another
  admin changed and a key someone else already applied drops.
- **The phone words no rule.** The view ships the server's chips and sentences, the check ships typed line
  items (`RuleLineItem`) and the rules as they would read (`after`); the phone only labels and lays them
  out. `ruleCopy.ts` stays the one wording.
- **Guards:** `rulesDoors.test.ts`, `appRules.test.ts`, `appRulesContract.test.ts` (the contract golden
  `native/contract/rules-bodies.json`: the op list a draft must derive, proven to parse and apply),
  `solverConfigCommit.test.ts`, `ruleEdits.test.ts`, `routeMatcher.test.ts`, `serviceCommitCallers.test.ts`,
  and the XCTests of the draft and the controller (`RulesTests.swift`).


## Addendum 2026-12-08: an admin resolves availability conflicts from the app (A-M5)

Spec `docs/superpowers/specs/2026-12-08-native-availability-design.md`, screens
`2026-12-08-native-availability-ux.md`, review log beside the spec.

- **Four doors, the web tab's own writers and read called in process** (ADR-0079 addendum 2026-12-08):
  `GET /api/app/v1/admin/availability` (the panel read plus a 14-service overview, projected by
  `projectAvailability`), `POST …/apply` (`applyAvailabilityFix`), `POST …/keep` (`setConflictKept`) and
  `POST …/sweep` (the web route's sweep). Same guard order as A-M4: `requireAppSession` (a manager), not a
  content-editor, a fresh access read, then the token key (`MCP_OAUTH_SECRET`; 503 without it, except the
  sweep, which names nobody), the body schema, the call. All four are wrapped in `withVerificationRunContext`
  (apply and sweep can send mail).
- **No member id on the wire.** People are `"app-availability"` tokens, reversed on each write over the
  fresh roster (the web tab's scope: every ministry for a LIVE super-admin) plus the ids seated on the named
  role; a token that maps to nobody is 409 «El servicio cambió». A fallback's break keys contain member ids,
  so they cross only inside `waive`, sealed with AES-256-GCM under a key derived from the token secret; the
  seal is for confidentiality, not authority: the writer re-judges the keys exactly as for the web.
- **Every write sends what the read gave.** Each option's `replacements` is the exact body slice; the
  phone builds nothing. «Mantener así» is checked against the role as read (day, type, person seated) and
  takes `published` from the role, stricter than the web route. A throw is 500 `unknown`; the phone never
  retries a write and settles an unknown only on a reread that could judge.
- **Guards:** `availabilityDoors.test.ts`, `availabilitySeal.test.ts`, `appAvailability.test.ts`,
  `appAvailabilityHygiene.test.ts` (no id or record id in any serialized answer), `availabilityCopy.test.ts`,
  `appAvailabilityContract.test.ts` (the golden `native/contract/availability-bodies.json`),
  `routeMatcher.test.ts`, `serviceCommitCallers.test.ts`, and the XCTests of the bodies and the controller
  (`AvailabilityTests.swift`).

## Addendum 2026-12-08: a member marks their own days from the app (M-D1)

Spec `docs/superpowers/specs/2026-12-08-native-my-availability-design.md`, screens
`2026-12-08-native-my-availability-ux.md`, review log beside the spec.

- **One writer for a member's own days.** The web PATCH's read, normalisation and `ifRevisionId` commit
  moved verbatim into `memberAvailabilityCommit.ts`; the web route keeps its bodies and statuses byte for
  byte, and the app's `POST /api/app/v1/me/availability` (`myAvailabilityDoor.ts`) is its second caller.
- **The app sends changes, not arrays.** `{changes: [{date, marked, note?}]}` is applied to a FRESH read,
  so a phone that read an hour ago cannot erase what another device (or `setKidsAvailability`) wrote since;
  a whole-array PUT from the phone was rejected for exactly that reason. A conflict at the commit re-applies
  the same changes once on the winner's state; a second is 409 `busy`. A result equal to the stored state
  writes nothing, so repeating a body whose answer was lost is harmless; that is what lets the phone repeat
  it once by itself and hold only that body for 90 s until a later read settles it.
- **`needs: "self"`, a fresh access read before the body.** Any active member; inactive is 401
  `account_disabled`. Both handlers are wrapped in `withVerificationRunContext`: the POST schedules
  `memberTick` in `after()` with the write's added/removed days, as the web PATCH does, and that trigger can
  mail admins.
- **Known limits, kept on purpose.** A commit that lands but throws answers 500 `unknown` and schedules no
  `memberTick` (the web PATCH has the same gap); the flush cron's `availabilityTick` sweep catches the
  conflict later. The phone's 90 s lock lives in memory: killing the app ends it, like the unsaved changes
  (the spec keeps offline persistence out of scope).
- **The calendar's dots have one source.** `availabilityCalendar.ts` (`jovenesMeetingDays`,
  `serviceDayTones`) is called by `/me/disponibilidad` and the GET.
- **Guards:** `memberAvailabilityCommit.test.ts`, `myAvailabilityDoor.test.ts`,
  `myAvailabilityContract.test.ts` (the golden `native/contract/my-availability-bodies.json`),
  `meAvailabilityConflict.test.ts` (the web route on the shared writer), `routeMatcher.test.ts`,
  `serviceCommitCallers.test.ts`, the delivery-capable import list, and `MyAvailabilityTests.swift`.

## Addendum 2026-12-09: notifications on the iPhone (N-P1)

Spec `docs/superpowers/specs/2026-12-09-native-push-design.md` (critical; approved after 13 review rounds,
log beside it; amendments A1–A16). Every push and its audience: `docs/NOTIFICATIONS.md` «Native push».

- **A device is its own private document, never a field on `teamMembers`.** `appPushDevice.<sha256(token)>`
  (dotted, so unreadable without a token) holds the member, the GRANT and the origin it was registered
  under. One writer, `appPushDeviceCommit.ts`; doors `POST|DELETE /api/app/v1/me/push-device` (`needs:
  "self"`) and `POST /api/app/v1/me/push-test`. Rejected: appending to `teamMembers.deviceTokens` (the
  Capacitor path): no `_key`, no tie to a session, a token outlives sign-out, and every member write would
  race it.
- **A push follows the SESSION, not only the person.** `sendPush` sends to a native device only while its
  grant is live (not revoked, this origin, refreshed within the refresh lifetime) and the member is active;
  a grant that ended on this origin prunes the device; another origin's device (a Debug build against
  localhost, which reads the real dataset) is skipped and never pruned. A sign-out that never reached the
  server is handled on the phone: every session end unregisters from APNs (local, so a signed-out phone
  shows nothing at once) and deletes the FCM token, kept pending while offline, which blocks registering
  again until it succeeds. The phone posts its token at every sign-in and the server CLAIMS it from whoever
  held it, so a shared phone never shows the previous person's notices.
- **Production only.** `sendPush` returns before Firebase on any non-production deployment;
  `FIREBASE_SERVICE_ACCOUNT` exists only on Production (`docs/SECRETS.md`). Dev writes the real dataset and
  push has no redirect: a save on dev would otherwise buzz the team. Removing the variable is the kill switch.
- **The phone asks only on a tap, and only worship people.** Never at launch; «Ahora no» hides Inicio's row
  for 30 days and the profile keeps a way in. The per-category switches come with «Mi perfil y Ajustes»;
  until then iOS Settings is the only off switch.
- **Release signing moved to an xcconfig of the app target.** Command-line build settings reach every
  target, and the Firebase package targets refuse a provisioning profile; `ios.yml` proves before the merge
  that the xcconfig reaches the app target and that Release compiles.
- **Guards:** `appPushDeviceCommit.test.ts`, `pushDeviceDoor.test.ts`, `push.test.ts`,
  `outboxFlushPush.test.ts`, `appAuthStatic.test.ts`, and `PushTests.swift` (the tap table, the registrar's
  gate, session end and pending delete).

## Addendum 2026-12-10: «Tu perfil» complete on the iPhone (N-PF1)

Spec `docs/superpowers/specs/2026-12-10-native-profile-design.md` (critical; approved in rounds 4+5, log
beside it; amendments A1–A12). The phone's profile sheet now holds what the web's `/me` and `/me/ajustes`
hold: photo, alias, email, password, email switches, the calendar feed, theme, text size, connected devices.

- **One writer per setting, shared with the web.** `notifPrefsCommit.ts`, `themePrefCommit.ts`,
  `calendarFeedCommit.ts`, `memberPhotoCommit.ts`, `memberPasswordCommit.ts` were moved verbatim out of
  the `/api/me/*` routes; alias and email stay `patchOwnProfile`. The app's doors live under
  `/api/app/v1/me/*` (`needs: "self"`, wrapped where they import a `*Commit`). Rejected: a second, app-only
  writer per setting (two writers drift; the web's checks would have to be copied).
  The moves keep every web body and status except three, all on input the web form never sends or on a
  vanished member: the password writer answers 404 «Miembro no encontrado.» for a member that disappeared
  (the old route failed at the patch) and 409 «Tu cuenta cambió mientras guardabas.» on a hash-write
  conflict, and treats a non-string `currentPassword` as missing (400) instead of a bcrypt throw;
  `setOwnNotifPrefs` answers 400 for a `null` JSON body where the old route threw.
- **Email and password need a recent sign-in on the phone, and only there.** A web session is a cookie on a
  browser the person sits at; a phone grant is a 90-day bearer token that refreshes silently, so a copied
  refresh token could otherwise change the login email and own the account everywhere. The app's email door
  (only when the email DIFFERS) and password door call `requireRecentSignIn` first: the grant's `createdAt`
  within 10 minutes, read fresh (null = not recent), else 403 `reauth_required`. **This is not a
  «reduced-power session»:** every grant keeps the same power; the check is a step-up that asks for proof of
  the person before the two changes that hand over the account, and a fresh sign-in is an ordinary grant. A
  static guard (`recentSignInCoverage.test.ts`) refuses any app route, or app door module it imports, that
  reaches `memberCommit`/`memberPasswordCommit` without the helper. (Amended by N-PE1: the «Personas»
  doors reach those writers too; the guard proves each file calls the helper, and the PATCH's call is
  CONDITIONAL on an access field, which `peopleDoors.test.ts` proves per field and per method.)
- **«Volver a entrar» never changes the phase.** The visible-tap sign-in runs in an ephemeral browser
  session; the code is exchanged WITHOUT storing the pair (`exchangeCandidate`); `GET /me` with the
  candidate's token says who signed in. The same member: the pair is adopted in one step, the push token is
  re-posted (so the device binds to the new grant), then the old grant is revoked (retried through
  `POST /me/app-sessions/[grantId]/revoke` when `/auth/revoke` fails). Another person, a cancel, or any
  failure: the candidate is revoked best effort and nothing changes. A refresh of the old pair that lands
  after the adoption now answers with the adopted pair instead of signing out (it still throws when signed
  out).
- **Password attempts are counted before the compare.** 5 per 15 minutes per member, in a private
  `passwordAttempts.<memberId>` document (hidden and read-only in the Studio), reserved by a plain `create`
  or an `ifRevisionId` patch BEFORE bcrypt runs, so parallel guesses cannot exceed 5 compares. Fail-closed
  without the read token. Applies to the web route too.
- **Theme is the person's; text size is the device's.** `themePref` is one value shared with the web,
  applied at the app's root and on its windows, cached for launch; text size is device-local, as on the web.
  Both are cleared on «Cerrar sesión». The calendar addresses stay in memory.
- **What is NOT protected** (spec «What is NOT protected»): a stolen grant can still read the settings
  (including the feed URLs, which keep working until a new link), change alias, photo, switches and theme,
  rotate the feed and close the person's OTHER sessions; anyone with a session can lock the password change
  for 15 minutes with 5 wrong attempts. All recoverable and visible.
- **Guards:** `memberPasswordCommit.test.ts`, `memberPhotoCommit.test.ts`, `profileDoors.test.ts`,
  `recentSignInCoverage.test.ts`, `profileContract.test.ts` (the golden `native/contract/profile-bodies.json`),
  `appGrantRevokeCallers.test.ts`, `serviceCommitCallers.test.ts`, `studioProtection.test.ts`,
  `routeMatcher.test.ts`, and `ProfileTests.swift` (the golden's decoders, the store's optimistic rules, the
  re-entry at the token layer and in the app model, the photo's shape).

## Addendum 2026-12-10: songs created, edited and deleted from the iPhone (N-S1)

Spec `docs/superpowers/specs/2026-12-10-native-songs-design.md` (critical; approved in rounds 7+8, log
beside it; amendments A1–A12). Managers (super-admin, admin, content-editor) edit songs where the songs
are: «+» in the Biblioteca, «Editar» on a song's page; the delete is admin and super-admin only.

- **The Biblioteca, not an Admin-tab list.** The Biblioteca already is the catalogue; a second list of the
  same ~150 songs would be two places to keep in step, and a content-editor has no Admin tab on the phone.
- **Whole fields under a revision, not the web's whole form.** The web's PATCH sends every field on every
  save (a title fix rewrites the lyrics through the editor's text form and loses Studio-only formatting;
  last writer wins). The phone sends one op per field the person changed, each a whole value, under the
  `rev` it showed; a `stale_revision` or an unknown outcome re-reads and REBASES field by field (untouched
  → the fresh value, touched → kept, both changed → listed), never a silent overwrite. Rejected: the
  chat's by-part ops (passages, add/remove by label) — they exist so a model never re-types a song; the
  phone holds the exact text, and labels can repeat, so by-label removal would refuse.
- **«Nothing would change» is structural** (`unchangedAgainstStored`): each field the writer would set,
  compared with the stored one (order, tone and duplicate rows count; `_key`s do not). The chat's
  `songChangeLines` is for people and ignores order, so it could not decide a no-op.
- **A create is keyed by the member and the form.** `post-app-` + 24 hex of sha256(member id + ":" +
  createKey); a retry of the same form lands on the same song («ya estaba creada»). Not the chat's HMAC
  token: that token also proves a person checked the body; here the person's own tap is the check.
- **The delete and the tag create moved into the writer**, so the web and the phone share them:
  `deleteSong` (a referenced song now answers 409 `in_use` with a sentence, confirmed by a references read,
  instead of a 500) and `ensureTag` (`tag-<slug>` via `createIfNotExists`, so two taps make one tag).
- **What is NOT protected:** Studio (publishing a Studio draft overwrites the phone's save; the editor
  says so), the web's own last-writer-wins form, and two simultaneous creates with the same title and
  artist (the slug is read, then written).
- **Guards:** `appSongEdit.test.ts` (schemas, create id, the structural comparison, the golden
  `native/contract/song-edit-bodies.json`), `songEditDoors.test.ts`, `songSaveCommit.test.ts`,
  `songEdits.test.ts`, `typePinnedWriters.test.ts`, `serviceCommitCallers.test.ts`, `routeMatcher.test.ts`,
  `srVerificationRunContext.test.ts`, and `SongEditTests.swift` (the golden, the diff, the rebase, the
  client checks, the filters).

## Addendum 2026-12-10: the band copied to another day, and «Datos de servicios» (N-SV1)

Spec `docs/superpowers/specs/2026-12-10-native-services-extras-design.md` (critical; approved in rounds 4+5,
log beside it; amendments A1–A12). The rest of the web's admin «Servicios»: Participaciones and Equidad
were already on the phone («Editar mes»), so the slice is two features, both admin-only (a content-editor
is refused, as on the web).

- **«Copiar la banda» in both directions, on the service's page.** The web picks a source card, then
  «Pegar aquí» on another; a phone has no board to paste on. One sheet: «Llevar a otro día» (this service
  is the source; today to +95 days) and «Traer de otro día» (this service is the target; five weeks back
  to +95 days), so «repeat last Sunday's band» works. A past service is never a target on the phone
  (the web allows it; the phone's team edits never touch a past service), and the write door, like the
  web route, does not refuse one itself.
- **The web's writer, its body unchanged.** `POST …/admin/band-copy` passes `{source:{id,rev},
  target:{id,rev}}` to `copyInstruments` as the web route does: both revisions asserted, the source's
  lineup read on the server, notices deferred. The door translates the outcome because the writer's
  refusal body carries member ids (`danglingRefs`, `seatClashes[].memberId`).
- **No member id in the list either.** `GET …/admin/band-copy/[roleId]` sends names and seat states
  (`empty`/`person`/`missing`, the writer's dangling rule, through one STRICT members read: a failed or
  odd read is 503, never «everyone is missing»), and a `lineup` digest of `[instrument, person ref]` so
  the phone can tell «already copied» after an unknown outcome and «Ya tiene esta banda» without ids.
  An unknown outcome re-reads once and never re-sends the old revisions.
- **«Datos de servicios» is the MCP's integrity read, shared.** `readIntegrityQueue`
  (`app/utils/integrityQueueRead.ts`) now serves `get_integrity_queue` and `GET
  …/admin/service-integrity`. It throws when the snapshot's roles or members read failed: the queue judges
  only three sources, so it would otherwise read clean over nothing or invent a missing member for every
  seat (the web's roles route already answers 500 there; the chat tool had the same hole and is fixed by
  the same change). The phone lists every service's integrity problems, not only the web panel's global
  queue (the web shows the rest as card badges), so «clean» is defined over all of them. Like the chat
  tool, a dangling assignment crosses as the records that hold it and a count; the entry key, which holds
  the missing members' ids, crosses hashed.


## Addendum 2026-12-10: «Actividad» on the iPhone, and app use counts as activity (N-A1)

Spec `docs/superpowers/specs/2026-12-10-native-activity-design.md` (critical: a door over private audit
data; approved in rounds 2+3, log beside it; amendments A1–A9).

- **One read for both apps.** `readMemberActivity` (`app/utils/memberActivityRead.ts`) serves the web tab
  (`GET /api/admin/login-events`) and `GET /api/app/v1/admin/activity` (admins, decided on a fresh read;
  every ministry only for a fresh super-admin). The phone gets names, times and the stored provider, keyed
  by 16-hex digests: no member id, email, grant id or event id. The web answer drops `email`, `memberId`
  and `providers`, which the panel never read.
- **App USE counts, from the grants — no new writer.** The iPhone signs in through the web page in an
  ephemeral browser session, so each app sign-in already writes a `loginEvent`; what nothing recorded was
  the daily use in between (90-day refresh tokens). A grant's `lastRefreshAt` (else `createdAt`) is that
  use, to the hour (the access token lives 60 min), so it joins `lastActive` as «Último uso de la app»
  and never adds a row to the sign-in history. Rejected: a ping door stamping `lastSeen` (a second
  `teamMembers` writer that bumps `_rev` on every open and walks into the 409s `memberCommit.ts` already
  retries) and a `loginEvent` per use (one writer by design; it is the sign-in history, not a use log).
  Only this deployment's origin counts (dev's grants are rehearsals); revoked grants count (their use
  happened). The grant read is `readAppGrantsForActivity`, the grant store's own reader (write token).
- **Fail closed on every side.** No read token, no write token, a null canonical origin, a failed or
  odd read: the web answers 500 `activity_unavailable`, the phone 503 — never a list that paints
  everyone «Sin actividad». The read token is checked before any read.
- **Calendar days, the viewer's clock.** «Activo» (≤ 7), «Reciente» (≤ 30), the counts and «Hoy/Ayer»
  are by calendar day in the device's or browser's time zone, on both apps (the web used elapsed days
  for the status until now, so an access 7.9 days old may read «Reciente» where it read «Activo»). These
  are instants, not service dates: the CDMX rule does not apply, and should not be «fixed» to it.
- **Rollback is a revert**; nothing is written. Version skew is benign both ways.

## Addendum 2026-12-10: «Personas» on the iPhone, for the super-admin (N-PE1)

Spec `docs/superpowers/specs/2026-12-10-native-people-design.md` (critical: identity and access writers
behind a new door; approved in rounds 3+4 after two rounds of changes, log beside it; amendments A1–A16).

- **The web's `/super-admin` «Personas», nothing more.** Six route files under `/api/app/v1/admin/people`:
  the list and create (`route.ts`), a person's edit and delete (`[token]/route.ts`), `access`, `password`,
  `photo` and `app-sessions/revoke`. Each imports its writer directly (`memberCommit.ts`,
  `memberPasswordCommit.ts`, `memberPhotoCommit.ts`, `grantStore.ts`); `appPeopleDoor.ts` holds the shared
  read, projection, tokens and Spanish words and imports no writer. «Ver como este miembro» stays on the
  web: impersonation is a NextAuth session feature, and an app session that acts as someone else would be
  the reduced-power-or-other-power session this ADR rules out.
- **A fresh super-admin, every call.** `requireAppSession({ needs: "super-admin" })` then
  `freshSuperAdmin` (a live access read): a demoted super-admin's phone stops at the next call, not at the
  next token. `all` (every ministry's people) is bound from that fresh role.
- **Tokens, not ids.** A person crosses as `memberToken(MCP_OAUTH_SECRET, "app-people", id)`, reversed
  over a fresh id read; no member id, password hash or day away reaches the phone. Without the key: 503.
  The DELETE reverses over the roster PLUS the ids still in a solver pool (`deletedMemberPoolIds`), so a
  delete whose pool cleanup failed can be retried; once clean, 404.
- **Step-up where access moves.** `requireRecentSignIn` (N-PF1) on create, password, access on/off and
  delete always, and on a PATCH whose translated body carries `email`, `role`, `ministries`,
  `ministryRoles` or `managesMinistries`. NOT on renaming, Tipo, instruments, «Canta y toca a la vez», the
  email switches, a photo or closing someone's app sessions: a stolen unlocked phone can do those, and
  nothing that grants or removes access. Rejected: a step-up on every write (the super-admin would sign in
  again for each alias fix) and none (an unlocked phone could make an admin).
- **No client revision.** `_rev` moves on every `lastSeen` ping, so a revision check would refuse most
  saves; the phone sends only the fields the person changed (diffed against the projected values), so a
  concurrent edit of another field survives. Same-field edits: last writer wins, as on the web.
- **Moved writers.** The web member DELETE's body is now `deleteMember` (verbatim); the admin photo and
  set-password are `setMemberPhoto` (answers codes; the web maps them to its English strings) and
  `setMemberPasswordAsAdmin`. The photo route keeps its type pin as a separate first call (before the body
  is read); the set-password route's pin moved inside `setMemberPasswordAsAdmin`, in the same order as
  before (shape, pin, hash).
- **Deliberate differences from the web.** The phone refuses deleting yourself, closing your own app
  sessions (that is Perfil's «Dispositivos conectados») and taking super-admin away from yourself (409,
  `code: "self"`); the admin photo now revalidates the service views and `/me` on both apps (it did not).
  The writers' remaining English refusals reach the phone in Spanish (`writerRefusal`).
- **Not protected, reads.** A copied refresh token of the super-admin reads every member's email and
  `hasPassword` through the GET with no step-up (web parity: the web's session reads the same). Writes that
  move access need the step-up; reads do not.
- **Guards:** `peopleDoors.test.ts` (auth order, step-up per door and per field, the body allowlist, self
  refusals, the delete retry, no id or hash in any answer, the golden), `adminPersonWritersMoved.test.ts`
  (the web photo and set-password answers unchanged), `recentSignInCoverage.test.ts`,
  `serviceCommitCallers.test.ts`, `solverConfigReadCoverage.test.ts`, `routeMatcher.test.ts`, and on the
  phone `PeopleTests.swift` (the golden, the list's rules, the diff builder, the outcomes).
- **Rollback is a revert**; no data migration. Contract: `native/contract/people-bodies.json`.

## Addendum 2026-12-10: «Jóvenes» for the pastors on the iPhone (J1)

Spec `docs/superpowers/specs/2026-12-10-native-jovenes-design.md` (critical: a second client of a production
writer and of the ADR-0081 group boundary; approved in rounds 3+4, log beside it; amendments A1–A19).

- **Two doors.** `GET /api/app/v1/jovenes` reads through `readMinistryEvents` ONCE, in MEMBER mode for everyone
  (managers included: the phone has no planner yet, J2), from today − 21 to today + 365, plus the Saturday
  setlists; the body is built by `appJovenesBody.ts` with the same functions the web's Inicio, Calendario and
  meeting page use. `PATCH /api/app/v1/jovenes/meetings/[token]/parts/[part]` forwards ONLY `_rev`, `note`,
  `music`, `helpers` to `updateMinistryEventPart` (the web «Mi parte» writer, W10) with `"jovenes"`, and sends its
  notices in `after()` only on success. Neither route file names the type token nor exports `revalidate` (G1).
- **What never crosses.** The meeting's dotted id (a UUID token only), any member id, `createdBy`, the class's
  `lesson`. People cross as the web card draws them: name, photo URL, `mine`. `rev` crosses only for a meeting the
  reader has a form on.
- **The level before the rollout.** Both doors run `requireAppSession({ needs: { ministry: "jovenes", as:
  "member" } })` before `rolloutAllows("jovenesEvents")`, so at a rollout stage short of `"all"` a non-member reads
  403 where the web answers 404. Harmless at today's `"all"`; written down so a future stage is set knowing it.
- **Concurrency.** The phone keeps the web form's semantics: the revision it opened with; a 409 keeps the text,
  reloads and asks to look and save again; an unknown outcome (lost answer, 503) reloads and compares the reloaded
  part with the form's base and the typed values (landed → «Guardado»; untouched → save again; other → the stale
  path). The writer's `ifRevisionId` makes a repeat with an old revision a 409, never a double write.
- **The phone's tabs** come from one pure function (`MainDestinations.of`): a person in Jóvenes and not in
  Alabanza gets «Jóvenes» instead of Inicio; anyone else keeps Inicio. Cosmetic: every door decides.
- **Rejected:** a manager-mode read for admins (it would carry drafts and the planner's data to a phone that has
  no planner; J2 brings both), and a phone-side copy of `partGaps` (one rule with the reminder emails: steps
  carry `pending`, forms carry `owes`).
- **Guards:** `jovenesDoors.test.ts` (order guard → rollout → read, 503, the four keys, `after()` only on
  success, the golden `native/contract/jovenes-bodies.json`), `appJovenesBody.test.ts` (no dotted id, member id or
  creator anywhere), `jovenesCalendarCases.test.ts` (the web's Calendario rules over fixed inputs →
  `native/contract/jovenes-calendar-cases.json`, asserted by `JovenesTests.swift`), `serviceCommitCallers.test.ts`
  (the part route joins `ministryEventCommit`'s importers), G1, `appAuthStatic.test.ts`.

## Addendum 2026-12-10: «Planear Jóvenes» and the program editor on the iPhone (J2a)

Spec `docs/superpowers/specs/2026-12-10-native-jovenes-planner-design.md` (critical: a second client of the
`ministryEvent` writer, the ADR-0081 group boundary and the ADR-0090 away days; approved in rounds 3+4, log beside
it; amendments A1–A13).

- **Four new route files (six under `/api/app/v1/jovenes` with J1's two), three read doors, four write doors.** `GET /api/app/v1/jovenes/planner?month=` (`planner`
  level), `GET …/meetings/[token]?date=` and `GET …/meetings/[token]/program?date=` (`member` level; the program read
  answers 403 `not_allowed` unless the web card's rule `showsProgramEditor` says yes, no date cut), `POST
  …/meetings`, `PATCH|DELETE …/meetings/[token]` (`planner`) and `PATCH …/meetings/[token]/program` (`member`; the
  writer decides who). Reads live in `appJovenesPlannerRead.ts` (EDITOR mode for planners, through
  `readMinistryEvents` only, the exact `date` with no floor so past months stay editable); writes in
  `appJovenesPlannerDoor.ts`, the only new importer of `ministryEventCommit.ts`. The by-token meeting read returns
  J1's own body shape, so a DRAFT opens from the planner and «Mi parte» saves through J1's door unchanged.
- **The door builds the body.** The phone sends the web's FORM (`SaturdayForm`, `GroupEventForm`, `LineForm`) with
  people as tokens of the root `app-jovenes` (HMAC under `MCP_OAUTH_SECRET`); the door reverses them over every
  `teamMembers` id ∪ the stored meeting's own people (D4; the writer's `peopleFit` still refuses anyone outside
  Jóvenes or the group) (so a person who left still saves unchanged), runs the web's
  `saturdayProblem`/`groupEventProblem`, builds the writer's body with the web's `saturdayBody`/`groupEventBody`/
  `programBody`, and calls the writer. A revision mismatch answers 409 before any token is reversed (A1); a class
  row and a kind/audience mismatch are refused on the PATCH (A2). The phone's Swift twins of the checks only say
  sooner what the door says anyway (`native/contract/jovenes-planner-cases.json`).
- **What crosses.** The UUID token, never the dotted id; tokens, never member ids; `createdByMe`, never
  `createdById`; never a `lesson`. Marked days (`away`, dates only) cross to a Jóvenes ADMIN only — a leader's
  planner carries none (ADR-0090 addendum). The program read carries each part line's spec (how many people,
  what its responsable already filled, in the web's words) so the phone keeps no copy of the parts table.
- **Answers (D5).** One table: `{ ok, rev }`; 409 `already_created` (a repeated create, never «creada») and
  `stale`; 404 `gone`; the writer's «Tu acceso no está activo.» → 401 `account_disabled` (the app's sign-out path);
  any other writer 403 → `not_allowed` with the web's words; 400 with the web's `writeMessage`; a throw → 503
  `unknown`; the guard's and the door's own read failures → 503 `temporarily_unavailable` (nothing ran). An
  unknown CREATE freezes the form and repeats with the same lower-case token; an unknown edit, delete or program
  save never repeats — it reloads and asks the person to look first.
- **Rejected:** a native-only body builder (two definitions of a meeting's seats would drift), sending member ids
  to planners (the app's tokens exist so a stolen phone answer names nobody outside the app), and away days for
  leaders on this planner read (ADR-0090's audience stays the web's page; J2b's classes read, below, carries them
  for leaders because Frank chose so for that screen on 2026-12-10).
- **Guards:** `jovenesPlannerDoors.test.ts` (each door's guard order, D5 row by row, the reverser over roster ∪
  stored people, `after()` notices, D3b drafts, the golden `native/contract/jovenes-planner-bodies.json` with a scan
  for dotted ids, member ids, creators and lessons), `jovenesPlannerCases.test.ts`, `serviceCommitCallers.test.ts`
  (the door joins `ministryEventCommit`'s importers; its three route files are pinned), `jovenesAwayCoverage.test.ts`
  (the read module is the third file that names `awayFor`), `routeMatcher.test.ts` (PUBLIC_ROUTES), G1,
  `appAuthStatic.test.ts`, `srVerificationRunContext` (the door is delivery-capable).

## Addendum 2026-12-10: «Clases del grupo» on the iPhone (J2b)

Spec `docs/superpowers/specs/2026-12-10-native-jovenes-classes-design.md` (critical: five `ministryEvent` writers, the
ADR-0081 group boundary, the ADR-0090 audience and a resumable bulk create; approved in rounds 3+4, log beside it;
amendments A1–A15).

- **Six new route files under `/api/app/v1/jovenes/classes`, two read doors, six write doors**, all `planner` level,
  then the `jovenesEvents` rollout (A1), then the group check: `GET /classes?group=` (one group's rosters; the first
  plannable group when none is asked; 403 `not_allowed` «No planeas las clases de este grupo.» for one the reader does
  not plan), `GET /classes/[token]/shift` (the «Recorrer» preview computed by the web's own `shiftPreview`, with a
  fresh marker UUID), `POST /classes`, `PATCH /classes/[token]`, `POST /classes/[token]/done`, `POST /classes/book`,
  `POST /classes/[token]/shift`, `POST /classes/[token]/swap`. Delete is J2a's `DELETE /meetings/[token]`. Reads live
  in `appJovenesClassesRead.ts` (one EDITOR-mode `readMinistryEvents` over the web page's window, anchored on today's
  month: the month 12 back to the open end); writes in `appJovenesClassesDoor.ts`, which reuses J2a's reverser,
  `storedRow`, `callWriter` and answers (now exported) and reaches the writer's dotted id only through its exported
  `eventIdOf`.
- **Every stored-class door** reads the class by token and the date the phone showed (`seenDate`), refuses a row
  that is not a one-group class (400), a group the reader does not plan (403, before any write; a leader may READ a
  published class of a group they only belong to) and a stale `rev` (409, before any token is reversed). A class
  never moves between groups. «Hecho» rebuilds the lesson from the STORED one with `done` replaced; the phone never
  sends a lesson.
- **«Nuevo libro» is driven by the phone, ten rows a request.** The phone mints one UUID per row once, freezes the
  form and sends `{form, tokens, from}`; the door re-runs `bookProblem`/`bookRows`, checks the token list (length,
  lower-case, unique) and `from`, and creates rows `from ..< from+10` in order with `announce: false`. A 409
  `already_created` counts as done (a row a lost answer already wrote); the first other refusal stops with
  `{ok: false, created: i}`; a deadline (the route's 60 s minus 10 s) is checked only before the second and later
  rows, so every `{ok: true, created}` moves forward (A3). A refusal before any write has no `created`. The phone's
  `BookRun` is the one place that decides whether a stopped book may unfreeze: only when nothing can have landed (no
  row counted and no lost answer, A4). Rejected: one server loop over the whole book (no forward progress when it
  cannot finish in the budget: each retry restarts at row 0 and an existing row costs an extra round trip).
- **«Recorrer» and «Cambiar con…».** The shift POST sends the preview's marker and its move tokens; the writer's
  handshake (the roster must still be the previewed one) decides. Its two own 409s keep their names
  (`shift_done` with the writer's words stays on the preview; `shift_changed` closes and reads again). A lost
  answer of a shift, swap or «Hecho» is never repeated: the phone reads the roster again (a repeat would answer 409,
  or trade back, or undo the tick).
- **What crosses.** Meeting UUIDs and `app-jovenes` tokens, never ids or creators; `track`/`done` as fields, never a
  raw lesson. Marked days follow `awayVisibleTo` (ADR-0090 J2b addendum, Frank's choice): an admin everyone's, a
  leader their led group's.
- **Guards:** `jovenesClassesDoors.test.ts` (guard order, each refusal before a write with the writer not called,
  the book's chunk, resume, mid-chunk stop, deadline stop and the retry that finishes, the classes translate, the
  shift token → id mapping, a leader's days limited to the led group, the golden
  `native/contract/jovenes-classes-bodies.json` with its leak scan), `jovenesClassesCases.test.ts`
  (`native/contract/jovenes-classes-cases.json`: the Swift twins of `classProblem`, `bookProblem`, `bookRows`),
  `serviceCommitCallers.test.ts`, `jovenesAwayCoverage.test.ts`, `routeMatcher.test.ts`, G1, `appAuthStatic.test.ts`,
  `srVerificationRunContext`; on the phone `JovenesClassesTests.swift` (the goldens, the cases, `BookRun` over every
  D5 row).

## Addendum 2026-12-10: Oasis Kids on the iPhone (K1 + K2)

Spec `docs/superpowers/specs/2026-12-10-native-kids-design.md` (critical: four production writers reached from a new
surface; approved in rounds 2+3, log beside it; amendments A1–A17).

- **Seven new route files under `/api/app/v1/kids`.** `GET /kids` (`needs: {ministry: "kids", as: "member"}`: the
  next 8 published Sundays from `KIDS_MEMBER_SUNDAYS_QUERY`, now in `kidsMemberSundays.ts` so the `/kids` page and the
  door read the same query; `mine` computed on the server; no member or pair id crosses), and six doors at
  `as: "manager"`: `GET /kids/planner?month=` (the month's rows through `readKidsMonthSchedules`, drafts included,
  the three prior months' PUBLISHED history, the pairs with their `order` and the Kids people), `POST /kids/generate`
  (`proposeKidsMonth` as is; read-only), `PUT /kids/sundays/[date]`, `POST /kids/pairs`, `PATCH /kids/pairs/[pairId]`
  and `POST /kids/people/[token]/availability`. Reads in `appKidsRead.ts`, writes in `appKidsDoor.ts`; the four
  writes are wrapped in `withVerificationRunContext`.
- **`me` carries `managesMinistries`** (additive, defaulted to `[]` on the phone): the web shows Kids to a member OR
  a manager (`navSections.ts`), and management never implies membership, so the phone needs it to give a Kids manager
  who is not a member the tab — whose root is then the planner, as `sectionHome` lands them on `/kids/admin`.
- **What crosses.** Pair ids (ordinary, non-dotted ids the web and the MCP already hand out) and members as
  `app-kids` tokens, reversed over the FRESH Kids roster; a member who left Kids crosses as `null` and a generator
  warning about them carries `member: null` (A8), never a token minted for a non-roster id. `order` is each pair's
  rank in the web's `localeCompare` order, so the phone never re-implements ICU collation.
- **The stale check lives in the door, not the writer.** The Sunday PUT carries `seen` (what the phone showed, or
  `null` for no saved Sunday); the door reads that Sunday with `readKidsSunday` (inside `kidsScheduleReads.ts`,
  ADR-0022's one draft-reading module) and answers 409 `changed` with the fresh state when it differs, 409
  `duplicate` for two rows on one date. Rejected: an `ifRevisionId` on `saveKidsSunday` — it would change a writer the
  web and the MCP share, for a race two managers must hit within milliseconds; that window is named as not protected.
- **A volunteer's days cross as changes by day** (M-D1's shape): the door applies end states to a fresh read under
  the stored `_rev`, re-applies once on a conflict and answers 409 `busy` after a second; stored notes are kept and
  malformed ones dropped before the writer (A3). Like the web panel, it does not trigger the worship availability
  sweep; the flush cron sees the days later.
- **The planner's view on the phone is a Swift twin** of `buildPlannerView` + `kidsPlannerLabels`, pinned by
  `native/contract/kids-planner-cases.json` (built by `kidsPlannerCases.test.ts` from the web's own functions).
  Rejected: a server round trip per seat pick. The twin decides only labels and order; `saveKidsSunday` re-checks
  every rule that matters, so a drifted twin shows a wrong label, never a bad write.
- **Guards:** `kidsDoors.test.ts` (each door's refusals before the writer, the stale check equal/changed/null/
  duplicate, token reversal, the absences re-apply) and the golden `native/contract/kids-bodies.json`;
  `serviceCommitCallers.test.ts` pins `appKidsDoor` (only the four write routes) and adds it to `kidsCommit`'s callers;
  `draftGatingCoverage.test.ts` names `appKidsRead.ts` as a fairness-clock reader; `routeMatcher.test.ts` lists the
  seven routes. Kids sends no email or push from any surface. Rollback is a revert of the PR: every change is additive
  and no writer changed.

## Addendum 2026-12-10: «Calendario» on the iPhone, and faces in the team pickers (N-C1)

Frank 2026-12-10: «¿por qué no tenemos una sección de calendario? … al editar el equipo de un servicio, no aparecen las
fotos de las personas». Calendario was not a decision: the first slice folded `/schedule`'s agenda into Inicio and
nothing replaced the month view. Spec `docs/superpowers/specs/2026-12-10-native-calendar-design.md` (standard work:
reads only, no writer touched).

- **`?month=YYYY-MM` on three existing doors, not a new calendar door.** `GET /services`, `/kids` and `/jovenes`
  take it through `appCalendarMonth.ts` (the page's `parseMonthParam` + `windowBounds(month, WINDOW_MONTHS)`) and
  read that window with their own guard, query and rules. Rejected: one `GET /calendar` combining the three — it
  would need the three ministry guards in one route and re-decide per person which reads to attempt, which each door
  already does (a 403/404 on a door the phone then leaves out); and it would put the Jóvenes reader
  (`readMinistryEvents`, ADR-0081) in a fourth importer. Absent, every door answers exactly as before.
- **The Kids window is a new query** (`KIDS_MEMBER_WINDOW_QUERY`, `published == true` with a date range, the member
  projection, no cap) beside the next-8 one; ADR-0022's draft gating holds.
- **Tabs.** A worship person gets Inicio · Calendario · Biblioteca · Admin, then Jóvenes and Kids; past five the
  system's «Más» holds the rest (Frank's super-admin case). A person outside worship keeps J1/K's order. A Jóvenes
  meeting tapped in Calendario opens on the Calendario's own stack through J2a's by-token door (`PlannedMeetingScreen`):
  rejected, bringing the Jóvenes tab forward and pushing there — its page resolves only from that tab's own window
  (21 days back, a year ahead), so a browsed month's meeting would never load, and a tab under «Más» may not exist yet.
- **A browsed month reaches back before today**, which the today-onward window never did: `/services?month=` answers
  `canPropose: false` for a service before today (CDMX), so no past service is offered for a proposal.
- **Faces by token, app doors only.** The team, month and proposal editors' app check doors add `photo` (an
  `https` URL from the members read the check already made, looked up by token) to seated members and candidates
  (`appEditorPhotos.ts`). The chat card's tools (`check_service_edits_app`, the proposal check for the chat) are
  unchanged: their tool lists' digests and the card stay as they are. No id crosses; a non-https URL is dropped.
- **Guards:** `appCalendarMonth.test.ts`, the N-C1 cases in `servicesRoute.test.ts`, `kidsDoors.test.ts` and
  `jovenesDoors.test.ts`; the photo cases in `serviceEditor.test.ts` and `proposalEditor.test.ts` (the hygiene test
  still forbids a member id anywhere in an answer). Rollback is a revert: everything is additive.

## Addendum 2026-12-13: which days, which services and when availability changed (MA1)

Spec `docs/superpowers/specs/2026-12-13-member-activity-detail-design.md` (critical: a new writer of private
data and two admin doors; approved in round 3, log beside it).

- **A different question from N-A1, so a different answer.** N-A1 rejected an app ping that writes on
  every open, because grant times already told WHEN the app was used. MA1 asks which DAYS and which
  SERVICES, which no existing record holds. It adds one private record per member,
  `memberActivity.<sha256(memberId)>` (dotted, so an untokened read sees nothing), written ONLY by
  `app/utils/memberActivityCommit.ts`: at most one write per CDMX day per surface, one per service per
  30 minutes, one when the stored days of availability change, one for the notice. `teamMembers` is not
  touched, so its `_rev` and the 409 retries in `memberCommit.ts` are unaffected.
- **Worship only, never while impersonating.** The gates (`memberActivityGate.ts`) record nothing for
  someone outside Alabanza or for an impersonated session, and never throw into the route that called them.
- **Doors.** The iPhone writes through `POST /api/app/v1/me/activity` (`needs: { ministry: "worship", as:
  "member" }`; an empty body is the day ping) and reads/dismisses the notice at
  `/api/app/v1/me/activity-notice` (the same `needs`; since 2026-12-15 the notice is removed and its GET always
  answers `{ show: false }`, so installed builds stop showing it; the POST still stores their dismissal). Admins read who opened
  a service at `GET /api/app/v1/admin/service-views/[roleId]` (`needs: "manager"` + a fresh admin read),
  tokens and names only, never a member id. The web has the same three on its own routes.
- **Fail closed.** No read token: the admin reads answer 500 (web) or 503 (app), never a list of
  «Aún no lo abre». A person with no record yet reads «Días activos: sin registro todavía», never zeros.
- **Rollback is a revert.** Writes and reads stop; the private records stay, unread. Deleting them is a
  consented script by type. A member delete removes that person's record.

## Addendum 2026-12-13: when each aviso is read, a year of activity, the notice's second version (MA2)

Spec `docs/superpowers/specs/2026-12-13-member-activity-avisos-design.md` (critical; approved in two fresh rounds
in a row, log beside it). ADR-0093's MA2 addendum covers the admins' read of the avisos.

- **The notices read door records, after the mark.** `POST /api/app/v1/me/notices/read` calls
  `recordAppActivityIfWorship` in `after()` only once its mark answered `ok`, with the route's own instant: a tap
  (`{ ids }`) becomes a `noticeReads` entry the first time (aviso ids only, by regex; at most 1000, nothing older
  than 400 days), a «Marcar todo» (`{ through }`) a `noticeMarks` entry with this origin's key (at most 400 per
  origin; a repeat within a minute that adds nothing writes nothing). The first event of each origin sets
  `noticeTrackingSince` for that origin, once. Nothing is recorded on a 400 or a 503, for a non-member, or while
  impersonating. `memberActivityCommit.ts` stays the only writer.
- **A year of activity.** The record keeps 400 days of `webDays` and `appDays`, 400 services and 200 availability
  changes, so the year-end summary (MA3) has a year to read; «Actividad» still reads 30 days of days and 90 days of
  history through windowed projections.
- **When a read time counts.** A tap gives «Leído el …». A mark gives «Marcado como leído el …» (read by then, not
  then), only for an aviso created at or after that origin's `noticeTrackingSince`, never for one already 60 days
  old at the mark, and, once that origin's marks reached their cap, never for one older than the oldest stored
  mark. The earliest wins. An aviso read before anything was recorded shows «Leído (sin hora)».
- **The notice's second version.** `noticeSeenVersion` (`ACTIVITY_NOTICE_VERSION = 2`). The client names the words
  it shows: `GET …/activity-notice?version=2`, `POST` with `{ "version": 2 }`, on the web and iPhone routes. No
  version (an older build) is 1: it shows only to someone who never dismissed, and its dismissal never sets version
  2, so an old build never spends the second showing on the old words. Anything else is a 400. As with MA1, the
  notice informs and does not gate: read times are recorded from the release on, also for a member on an older
  build who has not seen the new words yet.
