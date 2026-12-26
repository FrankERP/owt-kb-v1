# ADR-0001: Pin transitive dependencies with npm `overrides`

**Date:** 2026-07-29 (block accumulated 2026-05-19 → 2026-11-23) · **Status:** Accepted

## Context

Most security advisories in this tree land on transitive dependencies whose
parents have no patched release — or whose parent upgrade is a breaking major.
`npm audit fix` either can't reach them or wants to downgrade Next.js to do it.

## Decision

Pin them in the `overrides` block in `package.json`. Current entries and why
each exists:

| Override | Reason |
|---|---|
| `nodemailer: ~10.6.1` | **Load-bearing — see below.** Dedupes next-auth's copy onto the app's own. Raised 9.0.3 → 10.2.1 on 2026-11-19 and 10.2.1 → 10.6.1 on 2026-11-23 together with the direct dependency (the two must match or `npm install` refuses with `EOVERRIDE`): four advisories patch at 10.1.4+ (address-parser DoS, two recipient-domain bypasses, `resolveContent` file access). 10.0.0's declared breaking change is Node ≥ 20 (we run 22); it also became a TypeScript ESM + CJS build with an `exports` map and its own types, so deep imports (`nodemailer/lib/*`, none here) stop resolving and `@types/nodemailer` was dropped. `~` keeps it on 10.6.x until someone moves it on purpose. |
| `minimatch: ^11.0.26` + `brace-expansion: ^5.0.12` | Move **together**. brace-expansion 2.x has no patched release for the ReDoS advisory, and minimatch 9 crashes at runtime with brace-expansion 5 (`brace_expansion_1.default is not a function`). Raised 5.0.8 → 5.0.9 on 2026-08-07 for CVE-2026-69152; minimatch floor raised 10.2.2 → 10.2.6 on 2026-08-14 for GHSA-7r86 / GHSA-23c5. On 2026-11-23, raised `minimatch` `^10.2.6` → `^11.0.1` (closes GHSA-g3hv-75wg-m249 across `eslint` and `@sanity/cli` chains) together with `brace-expansion` `^5.0.9` → `^5.0.12` (which `minimatch@11` requires and closes GHSA-q2hr / GHSA-qhr7 / GHSA-6j4f). |
| `glob: ^10.5.0` | Stays on glob 10 (glob 11+ is a different major). Floor raised 10.4.6 → 10.5.0 on 2026-08-14 for GHSA-5j98 (`>= 10.2.0, < 10.5.0`). |
| `postcss: ^8.5.33` | Next ships a bundled postcss; an override is the only way to pin it without downgrading Next. Floor raised 8.5.10 → 8.5.26 on 2026-08-14 (GHSA-6g55 / GHSA-r28c / GHSA-fxqj) and synced to `^8.5.33` on 2026-11-23 alongside `devDependencies.postcss`. |
| `postcss-selector-parser: ^6.1.5` | Added 2026-11-23 for GHSA-rj75-hqrm-r3gf (`< 6.1.5`). `@tailwindcss/typography@0.5.20` pins exact `6.0.10`, while `tailwindcss@3.4.19` already uses `6.1.6`; keeping 6.x satisfies Tailwind 3 without crossing to major 7. |
| `js-yaml@3: ^3.15.2`, `js-yaml@4: ^4.3.2` and `@vercel/frameworks: { js-yaml: ^3.15.2 }` | Version-scoped on purpose — the tree holds a 3.x copy (under `@vercel/frameworks → @sanity/cli`) and a 4.x copy (under `@eslint/eslintrc`), and a blanket pin would drag one across a major. Raised to 3.15.1 / 4.3.1 on 2026-08-07 (CVE-2026-59870) and to `^3.15.2` / `^4.3.2` on 2026-11-23 (GHSA-2883-xcg3-v3hh). |
| `dompurify: ^3.4.17` | XSS advisories (`<= 3.4.16`). Blanket is right here: both copies (`isomorphic-dompurify` under `sanity` and `@sanity/cli`) declare `^3.x` ranges that accept it. Added `^3.4.13` on 2026-08-07; raised to `^3.4.17` on 2026-11-23. |
| `sharp: ^0.35.5` | libvips / libheif / librsvg CVEs (`<= 0.35.5-rc.1`); the vulnerable copy sits under Next. Raised `^0.35.0` → `^0.35.5` on 2026-11-23. |
| `adm-zip: ^0.6.1` | Under the Sanity CLI chain. Raised `^0.6.0` → `^0.6.1` on 2026-11-23 (seven advisories `<= 0.6.0`). |
| `undici@6: ^6.29.1` and `undici@7: ^7.30.1` | Version-scoped on purpose, like `js-yaml@3` — the tree holds **two** undici majors and a blanket pin would force `@actions/http-client` (which declares `^6.23.0`) across a major. The 6.x line sits under `@sanity/cli → @sanity/template-validator → @actions/*`, the 7.x under `@sanity/cli` / `jsdom`. Each replacement stays **inside** its consumer's declared range. Added 2026-08-07; raised to `^6.29.1` / `^7.30.1` on 2026-11-23 (`<= 6.29.0 || 7.0.0 - 7.30.0`). |
| `nanoid@3: ^3.3.18` and `nanoid@5: ^5.1.16` | Version-scoped like `js-yaml` and `undici` — the tree holds a 3.x copy (under `postcss`, `@sanity/client`, `sanity`) and a 5.x copy (under `@sanity/mutate`, `@sanity/cli`, `@sanity/bifur-client`), and the two advisories patch the lines separately. A blanket pin would drag the 3.x consumers across two majors. The 3.x floor moved 3.3.17 → 3.3.18 on 2026-08-14: GHSA-2v37's range is `< 3.3.18`, so the 2026-08-07 pin of `^3.3.17` still admitted the vulnerable release. No 4.x copy exists, which matters because the 5.x advisory's range starts at 4.0.0 and there is no 4.x patch. |
| `protobufjs: ^7.6.5` | Stays on protobufjs 7 (8.x is a different major). Floor raised 7.5.8 → 7.6.5 on 2026-08-14 for GHSA-j3f2 (`>= 7.5.0, <= 7.6.4`). |
| `ws: ^8.23.4` | Floor raised 8.20.1 → 8.21.3 on 2026-08-14 for GHSA-96hv (`>= 8.0.0, < 8.21.0`), and to 8.23.4 on 2026-12-26 for GHSA-37g9 (`<= 8.22.2`). |
| `esbuild: ^0.28.1` | **Deliberately outside a declared range — do not "correct" it.** `vite@7.3.5` (Sanity CLI chain) declares `esbuild ^0.27.0`, which excludes the patched 0.28.1; `vite@8` (vitest) already accepts `^0.27.0 \|\| ^0.28.0` as an optional peer, and `tsx` shipped 0.28.1 before this. Verified functional rather than assumed: `vite@7.3.5`'s `transformWithEsbuild` runs correctly against 0.28.1, and `sanity schema validate` passes (traced to confirm it really loads the overridden esbuild through the CLI's vite). That exercises the config-load path — `schema validate`/`schema deploy` — **not** vite's full bundling pipeline. The durable reason that gap is safe: this app never bundles through the Sanity CLI. The Studio is embedded with `next-sanity`'s `<NextStudio>` and built by Next itself (`app/(admin)/studio/[[...tool]]/page.tsx`), so `sanity build` / `sanity dev` are not part of any workflow here. If someone does start running `sanity dev` locally, re-verify this pin. Drop the entry once the Sanity CLI's vite moves to 0.28. |

## Rejected

**Upgrading the parents instead.** `npm audit fix --force` proposes
`next@14.2.35` — a downgrade across two majors to resolve a `sharp` advisory.

**Making `nodemailer` a plain direct dependency with no override.** This was
tried and reverted once already (`a295e9e` → `a0e78b0`, 2026-07-10): next-auth 4
declares `peerOptional nodemailer@^7.0.7`, so without the override `npm ci` —
and therefore Vercel's install step — fails with `ERESOLVE`. **Deleting that one
line is a deploy-breaker, not a cleanup.** It is safe only because next-auth's
email provider is unused here (Google SSO + credentials only).

## Consequences

Overrides are invisible to `npm outdated` and silently keep applying after the
parent ships its own fix, so the block only grows unless someone prunes it.
Revisit when a parent's patched release lands; drop the entry and re-run
`npm audit` to confirm before removing.

`@types/nodemailer` is gone since 2026-11-19: nodemailer 10 ships its own types,
which TypeScript reads through the package's `exports` (until then it sat on `^8`
because there was no v9 release).

**State at 2026-08-14: `npm audit` reports 0 vulnerabilities.** The lockfile
already sat on patched releases after the 2026-08-07 sweep; Dependabot was
still matching **declared ranges** in `package.json` (direct deps and this
overrides block) that intersected later GHSA floors. A `^8.5.10` postcss pin
resolves to 8.5.25 in the lockfile and still alerts, because 8.5.10–8.5.22
remain installable. Raise the floor to `first_patched_version`, not to a
version the lockfile happens to have resolved past. Direct floors moved the
same way: `next` `^16.2.6` → `^16.2.12` (nine App Router GHSAs patch at
16.2.11) and `next-auth` `^4.24.14` → `^4.24.15`.

**Read an advisory's `first_patched_version`, not its title.** The js-yaml
advisory is titled "CVE-2026-59870 fix **not backported**", which reads as "no
patched release exists on this line". It is not what it means: both lines were
patched separately (3.15.1 and 4.3.1), and this tree was sitting exactly one
patch below each. `npm audit`'s vulnerable-range output (`3.0.0 - 3.15.0 ||
4.0.0 - 4.3.0`) says so too, if read as an upper bound rather than a verdict.
The same mistake was nearly made for `dompurify` (`<= 3.4.12`, patched 3.4.13).
Before concluding that any advisory here is unreachable, check the patched
version — `gh api repos/OWNER/REPO/dependabot/alerts` prints it per alert.

**Do not raise a floor across a major to chase a withdrawn duplicate.**
GHSA-qmq6 (`uuid < 14`) is withdrawn; the live advisory (GHSA-w5hq) is already
satisfied by `uuid@11.1.1` / `13.0.1`. Jumping the override to 14 would drag
every `^9`/`^10`/`^11` consumer across three majors for a duplicate row.

Four audit lines naming `@vercel/frameworks`, `@sanity/cli`, `sanity` and
`next-sanity` were only the js-yaml issue propagating up the chain, not four
separate problems — worth remembering when the next chain lights up.

**2026-11-19 sweep.** `npm audit --omit=dev` had found 36 (1 critical, 19 high). Raised: `next`
and `eslint-config-next` `^16.2.12` → `^16.4.6` (the critical: three RCE advisories through
16.4.4 — AVIF image optimisation, `next/og`, Windows hosts — none of which this app uses, plus
an ISR cache-poisoning one) and `nodemailer` (above).

**Deliberately NOT raised in that sweep: the exact MCP pins (`@modelcontextprotocol/*` 2.1.0) and
`zod` 4.3.6** (ADR-0039), although 2.4.0 and 4.6.7 patch highs. Their advisories need a caller who
already holds a valid connector token (shared transports, which `mcp-handler`'s per-request server
never has; one oversized request; a bearer check this app does not use — `verifyAccessToken` is
ours), so they are not reachable anonymously. And both bumps rebuild the proposal card: the bundle
grows from ~640 000 to ~816 000 characters (past `proposalCard.test.tsx`'s 800 000 guard) and its
URI and the full tool-list digest change (zod 4.6 writes a nullable string as
`type: ["string","null"]`), and the card can only be seen working in production (claude.ai cannot
reach dev). They go in their own release, with someone opening a card right after it.

**2026-11-23 sweep.** `npm audit` dropped from **54 vulnerabilities (2 low, 32 moderate, 20 high)** to **6 vulnerabilities (3 moderate, 3 high)**. Raised override floors: `adm-zip` (`^0.6.1`), `js-yaml@3` and `@vercel/frameworks.js-yaml` (`^3.15.2`), `js-yaml@4` (`^4.3.2`), `dompurify` (`^3.4.17`), `brace-expansion` (`^5.0.12`), `undici@6` (`^6.29.1`), `undici@7` (`^7.30.1`), `sharp` (`^0.35.5`), `postcss` (`^8.5.33`), `nodemailer` (`~10.6.1` with direct dep), plus `minimatch` (`^11.0.1`) and new override `postcss-selector-parser` (`^6.1.5`). Remaining 6 advisories and why they stay open:
- **MCP SDK (`@modelcontextprotocol/client`, `@modelcontextprotocol/server`) and `zod` (3 high):** same decision as the 2026-11-19 sweep above.
- **`glob` 10 via `rimraf` under `@capacitor/cli` (3 moderate):** closing GHSA-3g3m-2fjr-6pw4 requires `glob` 14+, a major bump.
- **`react` / `react-dom` (kept at 19.2.7) and `esbuild` (`^0.28.1`):** bumping either changes the committed `mcp-app/generated/proposalCardHtml.ts` bundle (digest/URI, ADR-0069), which needs its own release with production card verification.

`npm 10.9.8` crashes (`TypeError: Cannot read properties of null (reading 'edgesOut')` in Arborist `#loadPeerSet`) when resolving `vitest >= 4.1.10`, so `package-lock.json` was generated with `npm 11` and verified clean with `rm -rf node_modules && npm ci` under `npm 10.9.8`.

**2026-12-26 sweep, part 1 (lockfile and two floors).** `npm audit --omit=dev` had 19 (2 critical, 11 high)
and has 14 (none critical) after it: `cross-spawn` 7.1.2 and `websocket-driver` 0.8.3 (the two criticals; the first
only matters on Windows, the second is a WebSocket *server* `firebase-admin` carries and this app never
starts), `ws` 8.23.4, `minimatch` 11.0.26 (GHSA-3924), `semver` 7.8.6 / 6.3.2 / 5.7.3 and `parse5` 8.1.1.
None crosses a major and none reaches the proposal card's bundle. What stays, and why:
- **MCP SDK and `zod`:** part 2, in its own release (ADR-0039).
- **`tar` 7, `css-what`, `domutils`, `parse5` 7 (all under `sanity`):** the patched releases are majors and the
  parents that accept them are `sanity` 7 and `next-sanity` 13. The first three run only in Sanity's command
  line, on a developer's machine, over files we make; `parse5` 7 sits under the Studio's sanitizer, where only
  super-admins paste. Two majors of the Studio to close that is a project of its own, with the Studio opened
  and used after it, not a line in a security sweep. An override across the major was rejected for `tar`:
  Sanity's export and import (the restore path, ADR-0098) depend on it.

**2026-12-26 sweep, part 2 (the MCP SDK and `zod`, held back since 2026-11-19).** `@modelcontextprotocol/*`
2.1.0 → 2.6.0, `mcp-handler` 2.2.0 → 2.6.0, `zod` 4.3.6 → 4.6.7, still exact pins; `ext-apps` stays at 2.0.3 (no
advisory). `npm audit --omit=dev`: 14 → 12. The reasons they were not urgent still hold (nothing reaches the
SDK before our own token check, `app/api/mcp/route.ts` steps 1 to 6), but holding them any longer only grows
the jump. The feared cost did not come: the card is 725 064 characters, under the 800 000 guard. What did
change: zod writes a nullable text as `type: ["string","null"]`, so four of the five tool-list digests
moved (ADR-0069) and an open connection gets the refresh note once; the read-only list kept its digest.
**After this release someone opens a month proposal card on claude.ai**, the one thing no test here sees.
