# OWT Backstage (`owt-kb-v1`)

Internal app for the **Oasis Worship Team** (Oasis church music ministry). A single source of
truth for the **song library**, **weekly setlists**, **team role assignments**, **member
availability**, **shared setlist proposals**, and an **OR-Tools auto-scheduler**. Spanish-language
UI, dark and light themes (following the device by default), timezone **America/Mexico_City**. Ships as a web app (Vercel), an embedded
Sanity Studio, and native apps (SwiftUI for iPhone/iPad/Mac, Kotlin/Compose for Android).

> **New here — human or AI agent? Read [`docs/`](docs/README.md) first.** It is the complete,
> AI-agent-ready reference. Also read [`AGENTS.md`](AGENTS.md) / [`CLAUDE.md`](CLAUDE.md) for the
> terse list of load-bearing invariants before touching code.

---

## Stack

Next.js 16 (App Router; `proxy.ts` = middleware) · React 19 · Sanity v5 (`next-sanity`) ·
Tailwind · NextAuth v4 · Fuse.js · Node 22 · Python OR-Tools solver (Google Cloud Function) ·
SwiftUI and Kotlin/Compose native apps. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Quick start

```bash
nvm use            # Node 22 (from .nvmrc)
npm install
# create .env.local (see docs/AUTH_AND_SECURITY.md#environment-variables)
npm run dev        # http://localhost:3000
```

The app is behind a login gate (bar the auth pages, the machine-authenticated cron routes and
the data-free theme gallery — ADR-0017); sign in with Google SSO (your email must exist as a
`teamMembers` doc in Sanity) or email/password. The embedded Sanity Studio is at `/studio`
(admin+ only).

## The "done" gate

Before claiming any change is complete, **all three must pass**:

```bash
npx tsc --noEmit
npm test
npx eslint .
```

`eslint` must report **0 errors**; the warnings are a deliberate backlog (see `eslint.config.mjs`).

### Visual regression (opt-in, not part of the gate)

The theme gallery has committed screenshot baselines. They are **darwin-only and not in
CI**; run them when a change is visual:

```bash
npm run build
npx next start -p 3000
THEME_GALLERY_VR_ENABLED=true THEME_GALLERY_VR_BASE_URL=http://localhost:3000 npm run test:vr
```

Both variables are public configuration, not secrets: the first is the explicit opt-in
(the config refuses to run without it) and the second names the origin to capture. Neither
belongs on Vercel, in CI or in `.env.local`. See
[e2e/theme-gallery/README.md](e2e/theme-gallery/README.md) and
[docs/DEV_VERIFY.md](docs/DEV_VERIFY.md).

## Documentation map

| Doc | Contents |
|-----|----------|
| [docs/README.md](docs/README.md) | Documentation index + the golden rules. |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Stack, request lifecycle, rendering/caching, invariants, diagrams. |
| [docs/DATA_MODEL.md](docs/DATA_MODEL.md) | Every Sanity type, fields, references, draft/publish gating. |
| [docs/ROUTES.md](docs/ROUTES.md) | Page routes, rendering, access control. |
| [docs/API_REFERENCE.md](docs/API_REFERENCE.md) | Every `app/api` endpoint. |
| [docs/AUTH_AND_SECURITY.md](docs/AUTH_AND_SECURITY.md) | Auth, roles, impersonation, middleware, env vars, headers. |
| [docs/UTILITIES_AND_COMPONENTS.md](docs/UTILITIES_AND_COMPONENTS.md) | Reusable helpers, context, component inventory. |
| [docs/SOLVER_AND_INFRA.md](docs/SOLVER_AND_INFRA.md) | OR-Tools solver, CI/CD, scripts, mobile, testing. |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Setup, commands, conventions, data scripts, common tasks. |
| [docs/MOBILE.md](docs/MOBILE.md) | Native iOS/iPad/Mac and Android apps: setup & handoff. |
| [docs/superpowers/](docs/superpowers/) | Dated design specs + plans for every shipped feature. |

## The five things most likely to bite you

1. **Timezone = America/Mexico_City.** Render dates at local noon
   (`new Date(iso.slice(0,10)+"T12:00:00")`), never bare `new Date(iso)`.
2. **`saturdarSongs` is a deliberate typo — never rename it** (Sunday setlist = `featuredSongs`).
3. **Five member-referencing seats** per role doc — use `assignedMemberRefsQuery()`.
4. **Member-facing reads filter `published != false`**; setlists gate via `publishedSetlist()`.
5. **Mutations must revalidate** their ISR pages, and **array-of-object writes need a `_key`**.

Full list in [docs/ARCHITECTURE.md §12](docs/ARCHITECTURE.md#12-the-load-bearing-invariants-do-not-break).

## Conventions

Work on a branch. **`main` is protected and takes NO direct pushes** — it is reached through a
PR whose `gates` check is green. **Push `preview` FIRST** and verify the dev alias moved, then
open the PR; merging it IS the production release. Conventional commits;
the body explains the *why*. **Never** add AI/Claude attribution. Production Sanity writes need
explicit user consent (dry-run scripts first). See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).
