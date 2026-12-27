# Authentication, Authorization & Security

Auth is **NextAuth v4** with JWT sessions. Members are Sanity `teamMembers` docs; the member's
`_id` is the `sanityId` carried on the session. Config lives in [`auth.ts`](../auth.ts); the
gate lives in [`proxy.ts`](../proxy.ts); the live-access cache lives in
[`app/utils/memberAccess.ts`](../app/utils/memberAccess.ts).

---

## The role model

```
super-admin  >  admin  >  content-editor  >  member
```

`type OWTRole = "super-admin" | "admin" | "content-editor" | "member"` (declared in
[`types/next-auth.d.ts`](../types/next-auth.d.ts), also augmenting `Session.user` and `JWT`).
A member with no `role` defaults to `"member"` everywhere.

| Role | Can do |
|------|--------|
| `member` | Browse songs/schedule, edit own profile/availability, propose setlists (if a Lead). |
| `content-editor` | + song/tag/author CRUD via `/api/content/*` (but not song DELETE, not `/api/admin/*`). |
| `admin` | + services, setlists, proposals, member list, Studio access. |
| `super-admin` | + create/edit/delete members, set passwords, member photos, **impersonation**. |

Gate server-side with `requireActiveManager()` (content-editor and up) or `requireActiveSession()`
(any active member), then narrow inline for admin-only / super-admin-only actions. See
[API_REFERENCE.md](API_REFERENCE.md).

---

## Providers (two)

1. **`GoogleProvider`** — standard web Google OAuth (`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`).
2. **`CredentialsProvider` "Email y contraseña"** — bcrypt (`bcryptjs`) compare against
   `passwordHash`.

The Capacitor wrap's `"google-native"` provider (a Google ID token from the app) was removed on
2026-12-13 with the wrap; its old `loginEvent`s still read «Google (app anterior)» in Actividad.
The native apps sign in through their own OAuth door ([ADR-0091](adr/0091-native-apps-sign-in-through-their-own-first-party-oauth-door.md)).

**Password sign-in has two limits**, both taken before the compare (`checkSignIn` in
[`signInLimit.ts`](../app/utils/signInLimit.ts)):

| Limit | Allows | Past it, the page says | Record |
|---|---|---|---|
| Per member | 5 wrong per 15 minutes; a right one resets it | «Demasiados intentos con esta cuenta…» | `passwordAttempts.<memberId>`, shared with the change-password form |
| Per network | 30 wrong per 15 minutes; a right one neither spends nor clears it | «Demasiados intentos desde esta conexión…» | `signInAttempts.net-*` ([ADR-0108](adr/0108-wrong-sign-ins-are-limited-per-network-on-a-fixed-set-of-counters.md)) |

No address is stored or logged. An email with no account, or an account with no password, does the same work and
gets the same answers (ADR-0108 says what can still be learned). A counter that fails refuses the sign-in. Google sign-in does not pass through either.

**A new password** has 8 characters or more and must not be in a known leak (`leakedPassword.ts`, asked when it is
set or changed, never at sign-in; accepted when the service does not answer,
[ADR-0109](adr/0109-a-leaked-password-is-refused-when-it-is-set.md)).

Both attach `role`, `sanityId`, `alias` to the user, and reject non-members / disabled
members (`isMemberActive`).

**Sessions:** JWT strategy, **7-day** `maxAge`. Sign-in page `/auth/signin`. Secret from
`NEXTAUTH_SECRET`.

---

## Sign-in side effects (`events.signIn`)

- Writes a `loginEvent` doc with a private dotted id (`loginEvent.<uuid>`) (member ref, email,
  provider, timestamp) — powers the admin activity dashboard.
- On Google sign-in with an image, validates the host is exactly `lh3.googleusercontent.com`,
  then patches `googlePhotoUrl` on the member. All best-effort (try/catch, log-only).

---

## The JWT callback — the security core

Three phases, in [`auth.ts`](../auth.ts):

### (a) Impersonation (super-admin only, server-enforced)
Triggered by `trigger === "update"` with an `impersonating` / `stopImpersonating` payload.
- **Start:** the **real** role is `token.__realAdmin?.role ?? token.role`. If that real role is
  **not `super-admin`**, the token is returned unchanged — a crafted `session.update()` from a
  lesser role **cannot escalate**. Otherwise it snapshots the original admin identity into
  `token.__realAdmin` **once** (guarded so switching targets doesn't clobber it), overwrites
  `role/sanityId/name/alias` **and `ministries`/`managesMinistries`** with the target's
  (normalized through `normalizeMinistries` / `isMinistryId`, so the rules match storage), and
  sets `isImpersonating = true`.
- **Stop:** restores identity **and both ministry fields** from `__realAdmin`, then clears the
  impersonation fields.

> **Why the ministry fields are in this branch at all.** It returns early, before the refresh
> block that normally assigns them, so anything it omits keeps the *admin's* value beside the
> *target's* `sanityId`. That shipped once: impersonating a Kids manager rendered no
> "Planear Kids" link, because `NavMenu` reads the session rather than the database. The guards
> were never affected — they re-read `getMemberAccess` by the effective `sanityId` — so the page
> stayed reachable by URL. **Any claim derived from identity that is added to the token must be
> set in this branch too, or it silently describes the wrong person.**

> **Invariant:** impersonation authority is enforced in exactly this one trusted place. Never
> move it client-side, and never trust `isImpersonating` from the client. Impersonation UI lives
> in `AdminPanel.tsx` / `ImpersonationBanner.tsx` (they call `session.update`, but the server
> decides).

### (b) First sign-in
Copies `role`/`sanityId`/`alias` from the provider's user onto the token. If a pure-SSO user has
no matching member, `sanityId` stays undefined → `proxy.ts` redirects to `/auth/not-a-member`.
(There's also a one-time `alias` backfill for tokens minted before that field existed.)

### (c) Live refresh + revocation (every token read)
Reads the effective member (and, during impersonation, the real admin) via `getMemberAccess`
(30s TTL). If either is disabled/removed (`!active`), returns `{ ...token, sanityId: undefined,
role: undefined }` → the request is treated as unauthenticated. Otherwise it overwrites
`token.role` with the **current live role** so a promotion/demotion takes effect within ~30s
instead of persisting for the 7-day token lifetime.

---

## Token lifecycle: 7 days vs 30 seconds

- **7 days** — JWT session `maxAge`; the outer token lifetime.
- **30 seconds** — `getMemberAccess` cache TTL (`TTL_MS = 30_000`); the window within which the
  **kill switch** (`disabled`) and **role changes** propagate into the live JWT.

`getMemberAccess(sanityId)` reads `{ disabled, role }` via `serverClient` (`useCdn:false`, never
CDN-stale), caches for 30s, and returns `{ active, role }`. `isMemberActive` is the boolean
wrapper. A member is active iff their doc exists and `disabled !== true`.

**Where it is flipped:** `/super-admin` → Personas (the Miembros tab of `/admin` until 2026-10-29) → the row's ⋯ menu → «Deshabilitar acceso»,
which asks for confirmation first and then `PATCH`es `/api/admin/members/:id/disable`
(`MembersPanel`, super-admin only); «Habilitar acceso» restores it with no confirm. It was a
checkbox sitting in the row body until 2026-09-16. It removes app ACCESS only — never
schedulability, which is `memberType` alone.

---

## The middleware gate (`proxy.ts`)

Next.js 16 renamed `middleware.ts` → **`proxy.ts`**. It wraps the app in NextAuth's `withAuth`:

- `authorized: ({ token }) => !!token` — any authenticated token passes; unauthenticated →
  sign-in.
- `token && !token.sanityId` → redirect `/auth/not-a-member` (SSO user not in `teamMembers`, or
  a revoked session per phase (c)).
- `/studio*` with role ∉ `{super-admin, admin}` → redirect `/` (members and content-editors are
  blocked from Studio).

**Matcher** — protects everything except a small public allow-list (`/auth*`, `/api/auth*`,
`/api/cron*`, `/api/calendar*`, `/api/service-readiness-verification/identity`, `/theme-gallery*`, `/api/mcp*`,
`/api/oauth/register`, `/api/oauth/token`, `/.well-known/*`, `/api/app/v1*`, `/app/callback/ios`,
`/app/callback/android`, `/privacidad`, `/soporte`, `/android`, `/android/latest.json` (exact paths only), `_next/static`, `_next/image`,
`favicon.ico`, `LogoOasis.png`, `/icons`, `manifest.webmanifest`).
The two `(public)` pages are `force-static` and import nothing that reads a session, cookie,
network or env (`publicPagesStatic.test.ts`); they exist for the App Store listing. `/android` and
`/android/latest.json` (ADR-0105) follow the same rules except one pinned read: the latest GitHub release's public
`backstage.json`, with no credential. The cron routes authenticate with `Bearer CRON_SECRET` in-handler; the identity route fails
closed with a 404; the theme gallery is prerendered and reads nothing (ADR-0017); the MCP/OAuth
routes read no session — the discovery documents are public by design, registration only signs
allowlisted redirect URIs into a client id, the token endpoint needs a signed code plus its PKCE
verifier (or a signed refresh token), and `/api/mcp` checks its own bearer token — see
[MCP / OAuth](#mcp--oauth) below. Cron, the identity route and the theme gallery had been public for some time without
appearing in this list.
Each excluded prefix is anchored with `(?:/|$)` so `/author` is **not** mistaken for the public
`/auth` route (this was a real login-gate-bypass bug — the anchor is the fix).
The native-app API (`/api/app/v1/*`) reads no cookie: its two door endpoints take a signed code
plus its PKCE verifier, or a signed refresh token, and every other route calls `requireAppSession`
first (ADR-0091, [below](#native-apps)). The two app callback pages render a fixed sentence and
nothing from the query; a signed-out browser must not be bounced through sign-in carrying the code
in `callbackUrl`. `/app/authorize` and its POST stay gated.
The member calendar feed (`/api/calendar/<memberId>/<generation>/<token>.ics`)
is fetched by calendar apps with no session; its handler verifies an HMAC under
`CALENDAR_FEED_SECRET` over the member id and generation with zero I/O before any read, then
checks the member is active, has a ministry the feed carries (`feedMinistries`, the Calendario's own
rule) and that the generation is current (ADR-0057). A Jóvenes meeting reaches it only through
`readMinistryEvents` in `member` mode (ADR-0081). Its rotate route, `POST /api/me/calendar-feed`, and
the download, `GET /api/me/calendar.ics`, stay session-gated.

> **Invariant:** the matcher string is inlined in `proxy.ts` (Next requires a statically
> analyzable literal) but must stay **byte-for-byte equal** to `MIDDLEWARE_MATCHER` in
> [`app/utils/routeMatcher.ts`](../app/utils/routeMatcher.ts), which carries the tested version
> and a sync guard (`routeMatcher.test.ts`). Change both together.

---

## MCP / OAuth

This app is also an MCP server: `GET|POST|DELETE /api/mcp` plus a stateless OAuth 2.1 flow under
`/api/oauth/*` and `/.well-known/*`, gating an AI-agent connector (Claude, ChatGPT, a local program)
to super-admins (every tool) and worship admins (read-only), from the live role (ADR-0083). It is a
separate authentication surface from everything above — its own signed tokens
(`MCP_OAUTH_SECRET`, never `NEXTAUTH_SECRET`), its own origin/audience checks, and its own
revocation path — documented in full in [`docs/MCP.md`](MCP.md) (the operator runbook) and
[ADR-0039](adr/0039-mcp-client-registration-is-stateless-dcr.md) (why client registration is
stateless). **Status: released to production 2026-09-24** (PR #95, `main` `c2ca5f7c`) — see
`docs/MCP.md`'s [release record](MCP.md#release-record-p0-2026-09-24).

The P3 write tools (released to production 2026-09-28, PR #106, `main` `7c65f2eb`) never pass
through the admin guards: `requireActiveManager()` reads a session cookie a bearer caller does not
have. Each admin write route instead keeps only its authorization and hands the rest to an
`app/utils/*Commit.ts` domain module, and the tool calls that module after `/api/mcp`'s own
bearer check, which admits only a live super-admin
([ADR-0043](adr/0043-admin-writes-delegate-to-commit-modules.md)).

The one point of contact with the code above this section: `/oauth/authorize` (the consent
screen) reuses `requireActiveSession()` and `getMemberAccess()` like any other gated page, and
relies on the middleware's `redirect` callback staying NextAuth's default — the invariant in
`CLAUDE.md`, guarded by `authRedirectCallback.test.ts`.

---

## Native apps

The native iPhone/iPad/Mac and Android apps sign in through their OWN first-party OAuth 2.0
authorization-code + PKCE door ([ADR-0091](adr/0091-native-apps-sign-in-through-their-own-first-party-oauth-door.md);
the runbook is in [MOBILE.md](MOBILE.md#native-apps--sign-in-fase-0-slice-a1-adr-0091)) — a third
authentication surface, separate from the cookie session and from MCP:

- **Its own secret and tokens** (`APP_AUTH_SECRET`; `app-code` 60 s, `app-at` 1 h with
  `aud = <origin>/api/app`, `app-rt` 90 d, rotating, reuse revokes the grant) and its own documents
  (`appAuthGrant`, `appAuthCodeRedemption`), written only by `app/appAuth/grantStore.ts`, an
  instance of the protocol it shares with the MCP store (`app/oauthCore/grantStoreProtocol.ts`).
- **Two static public clients**, `backstage-ios` and `backstage-android`, each with ONE verified
  `https` redirect on production and preview (`<origin>/app/callback/{ios,android}`); the private
  scheme exists only on localhost.
- **One visible tap** on `/app/authorize` before any code: only the same-origin POST to
  `/app/authorize/submit` mints one, for a signed-in, active, non-impersonating person, never on
  Android 11 or older (the `Sec-CH-UA-Platform-Version` hint; fails closed).
- **`requireAppSession(request, { needs })`** (`app/appAuth/requireAppSession.ts`) is the one guard
  of every other `/api/app/v1/*` route, first statement, with a literal level (guarded): bearer
  token → grant (not revoked, same person, this deployment) → LIVE access (inactive → 401
  `account_disabled`) → `meetsNeeds` (`self`, a ministry `member`/`manager`, Jóvenes `planner` =
  `plansInMinistry`, `manager`, `super-admin` — the cookie guards' own predicates) → 403. A Sanity
  failure is 503, never 401. Every session carries the person's full live role: there is no
  reduced-power app session.
- **Revocation:** the app's sign-out (`/api/app/v1/auth/revoke`), «Apps conectadas» in
  `/me/ajustes` (`/api/me/app-sessions/[grantId]/revoke`, own grants of this deployment only,
  refused while impersonating), and a super-admin's «Cerrar sesiones de la app» in «Personas»
  (`/api/admin/members/[id]/app-sessions/revoke`, LIVE role, one transaction). Disabling a member
  refuses their app within 30 s (the live-access and grant caches), and a revocation lands within
  30 s the same way.

---

## Server-side guards (`app/utils/authGuards.ts`)

```ts
requireActiveSession(): Promise<Session | null>   // active member (any role)
requireActiveManager(): Promise<Session | null>   // + role in {super-admin, admin, content-editor}
```

Both use the **effective** `sanityId`, so an impersonated-but-disabled target is blocked. There
is **no** `requireActiveSuperAdmin` helper — super-admin gating is an inline `role === "super-admin"`
check in the routes/components that need it.

---

## Security headers (`next.config.mjs`)

Applied to all routes:
- `X-Frame-Options: SAMEORIGIN`
- `X-Content-Type-Options: nosniff`
- `Strict-Transport-Security: max-age=31536000; includeSubDomains; preload`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`

The native-app sign-in pages override some of these, in entries placed AFTER the global one (Next
sends the last entry's value): `/app/authorize` and `/app/authorize/submit` send
`X-Frame-Options: DENY`, `frame-ancestors 'none'`, `Referrer-Policy: same-origin`, `no-store`, and
`Accept-CH`/`Critical-CH: Sec-CH-UA-Platform-Version`; the two callback pages send
`Referrer-Policy: no-referrer`, `no-store`, `X-Robots-Tag: noindex`, `X-Frame-Options: DENY`
(`appAuthHeaders.test.ts`).

`poweredByHeader: false`. Image `remotePatterns` allow only `cdn.sanity.io` and
`lh3.googleusercontent.com`.

---

## Other security notes

- **File uploads** (`/api/me/photo`, `/api/admin/members/[id]/photo`): 5 MB max, MIME whitelist,
  and a **magic-byte** check that rejects spoofed content types (413/415).
- **GROQ injection:** bound `$params` everywhere except two audited string-interpolation sites —
  the trusted code-owned `roleFilter` in `assignedMemberRefsQuery`, and opaque FCM tokens (which
  are validated `/^[A-Za-z0-9_:.-]{1,4096}$/` at the token API before storage).
- **Cron auth** is a shared secret (`CRON_SECRET`), not a session — see
  `/api/cron/service-reminders`.
- **Solver auth** is a shared `X-Api-Key` (`OWT_SOLVER_API_KEY`); the Cloud Function **fails
  closed** (503) if the key is unset.
- **Admin assistant** (`/api/admin/chat`, ADR-0060): stricter than `requireActiveManager` —
  `super-admin`, or `admin` with the `worship` ministry, read from the live access snapshot; never
  while impersonating. The model gets five READ-ONLY tools that call the MCP read handlers in
  process; there is no write path from a conversation, and the MCP connector (OAuth grants, with
  write tools for super-admins) is not used. Requests carry plain text only, so a forged `tool_result` or a
  `system` turn is a `400`. The page context a question carries is ids and labels only, validated
  to a strict shape (`parsePageContext`: a bare pathname, one-line labels, ≤4 refs with plain ids)
  and framed to the model as information, never an instruction — never the screen's text, so
  nothing someone else typed into the app reaches the model as the admin's words. Spend is capped per admin per month (`adminChatUsage`, fail closed on a
  failed read). `ANTHROPIC_API_KEY` lives only in Vercel — see [SECRETS.md](SECRETS.md#anthropic_api_key).
- **Fetch resilience (audited):** every client mutation handler wraps `fetch` in
  try/catch/finally, checks `res.ok`, resets its loading flag, and never closes-as-success on
  failure. Keep this intact for any new mutation handler.

---

## Studio write protection

The embedded Sanity Studio is an **alternate write path into exactly the documents the guarded
mutation routes spend their whole effort protecting**. `app/utils/studioProtection.ts` closes it,
and does so assertably — "we ticked a box in the config" is not testable; this module is.

Sixteen `PROTECTED_STUDIO_TYPES` are read-only in Studio: `sunday_role`, `saturday_role`,
`special_role`, `featuredSongs`, `saturdarSongs`, `setlistProposal`, `roleTargetLock`,
`roleCreationReceipt`, `notificationOutbox`, `specialIdentityCoordinator`, `solverConfig`,
`kidsPair`, `kidsSchedule`, `mcpOauthGrant`, `mcpOauthCodeRedemption`, `fairnessMonth`. Eight of them are
additionally `INTERNAL_STUDIO_TYPES` — machine-owned bookkeeping no operator ever authors by hand.
The two kids types are not: they are app-written but human-meaningful, so they stay visible
read-only (see [DATA_MODEL → Studio](DATA_MODEL.md#studio)).

**Studio is not ministry-scoped.** `proxy.ts` opens `/studio` to `admin` and above, and
`teamMembers` — `managesMinistries` included — is not a protected type, so anyone with Sanity
project write access can edit it. The two-way worship/kids isolation is a property of the app's own
surfaces, not of the dataset.

Three v5-correct mechanisms are used together, because each covers a different way in:

| Mechanism | Blocks |
|---|---|
| `document.newDocumentOptions` | create |
| schema `readOnly: true` | update |
| `document.actions` resolving to `[]` | every mutating action, **however the pane was reached** — including a hand-typed `/studio/structure/...` or intent URL |

> **The regression this closes is real and silent.** `__experimental_actions` — the old way to
> restrict a type to `["read", "delete"]` — **was removed in Sanity v5 and is inert dead config
> there.** `loginEvent` still carried it, so it had quietly lost its restriction and every mutating
> action was available again. Nothing failed; the guard had simply stopped existing. `loginEvent`
> is now governed by `DELETE_ONLY_STUDIO_TYPES`. If you see `__experimental_actions` anywhere,
> it is doing nothing.

## The outbound delivery firewall

`app/utils/deliveryFirewall.ts` gates email and push at the **transport boundary** — in front of
SMTP/Resend/FCM client construction, not in front of any one caller — so a future route, cron or
script that reaches `sendEmail`/`sendPush` directly is covered by the same refusal.

It exists because the deployed verification suite mutates real services, every service mutation
fans out into assignment emails and pushes, and `EMAIL_ALLOWLIST` defaults to `"*"` — the whole
team. Without it a verification run would email and push ~30 real people.

Two invariants: it **fails closed** (any unrecognised mode blocks), and **production is
unchanged** (an absent or explicitly `normal` mode delivers exactly as before the module existed).
`SERVICE_READINESS_DELIVERY_MODE=disabled` arms it. See
[`VERIFICATION_HARNESS.md`](VERIFICATION_HARNESS.md#the-delivery-firewall).

---

## Environment variables

Full list (names only — never print values; `.env.local` is git/claude-ignored). See
[DEVELOPMENT.md](DEVELOPMENT.md) for which are required locally.

| Variable | Purpose |
|----------|---------|
| `NEXTAUTH_SECRET` | JWT signing secret; also keys the session proof and the choice of sign-in counter (rotating it only reshuffles the counters) |
| `NEXTAUTH_URL` | Auth/email base URL (may be unset in prod — Vercel var covers it) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google web OAuth |
| `NEXT_PUBLIC_SANITY_PROJECT_ID` / `NEXT_PUBLIC_SANITY_DATASET` / `NEXT_PUBLIC_SANITY_API_VERSION` | Sanity project |
| `SANITY_API_READ_TOKEN` | `serverClient` read token |
| `SANITY_WRITE_TOKEN` | `writeClient` write token |
| `RESEND_API_KEY` / `EMAIL_FROM` | Resend email |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASS` | SMTP transport (preferred) |
| `EMAIL_ALLOWLIST` | Recipient gate (default `"*"` = whole team) |
| `EMAIL_REDIRECT_TO` | Dev/test: reroute all mail to one inbox |
| `FIREBASE_SERVICE_ACCOUNT` | Firebase Admin JSON (FCM push) |
| `CRON_SECRET` | Auth for the cron route |
| `OWT_SOLVER_URL` / `OWT_SOLVER_API_KEY` / `OWT_SOLVER_PYTHON` | Solver endpoint (v2)/key (both functions)/local python path |
| `OWT_SOLVER_V3_URL` | v3 solver endpoint, required on Production and Preview since the C7 cutover; see [SECRETS.md](SECRETS.md) («`OWT_SOLVER_V3_URL`») |
| `OWT_SOLVER_ENGINE` | Preview-branch/local engine override for rehearsals, ignored on Production; see [SECRETS.md](SECRETS.md) («`OWT_SOLVER_ENGINE`») |
| `VERCEL_PROJECT_PRODUCTION_URL` | Production URL fallback for email links |
| `ANTHROPIC_API_KEY` | The admin assistant's Claude API key (prod and preview each its own workspace); see [SECRETS.md](SECRETS.md#anthropic_api_key) |
| `MCP_OAUTH_SECRET` | Signs every MCP/OAuth client id, code and token; see [SECRETS.md](SECRETS.md#mcp_oauth_secret) |
| `MCP_DISABLED` | MCP/OAuth kill switch, not a secret; see [SECRETS.md](SECRETS.md#mcp_disabled) |
| `APP_AUTH_SECRET` | Signs every native-app code and token (prod and preview each their own); see [SECRETS.md](SECRETS.md#app_auth_secret) |
| `APP_AUTH_DISABLED` | Native-app sign-in kill switch, not a secret; see [SECRETS.md](SECRETS.md#app_auth_disabled) |
| `VERCEL_ENV` / `VERCEL_GIT_COMMIT_SHA` | Vercel system vars (not configured by hand), read by the MCP/OAuth routes to pick this deployment's canonical origin and report its commit — see the matching entry in [SECRETS.md](SECRETS.md) |
| `CATALOG_DIR`, `MEMBER_ID`, `PASSWORD` | One-off script args |

> **Security reminder:** `.env.local` on disk contains real secret values. It is correctly
> git-ignored and claude-ignored — never commit it, never print it, and rotate if the tree was
> ever shared.
