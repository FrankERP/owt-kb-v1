# Review log — Native «Disponibilidad» (A-M5)

Tier: critical (new mutation doors onto the availability writers — `applyAvailabilityFix` through `editRole`,
`setConflictKept` — and a token → member-id trust boundary). Two fresh approvals on identical bytes required.
Reviewers: one fresh Fable 5.2 reviewer per round, `.agents/skills/adversarial-plan-review/reviewer-brief.md`.
Frank's standing go-ahead (2026-12-05): «No me preguntes por más rondas, usa las necesarias».

| Round | Snapshot digest (SHA-256) | Verdict | Blockers | Disposition |
|---|---|---|---|---|
| 1 | 946bb283…627b93 | CHANGES_REQUIRED | 1 break keys (member ids) crossed as `waive`; 2 «Comprobar» settled on a blocked reread; 3 server copy sourced from unexported consts in a `"use client"` module | all verified and fixed: sealed waivers (D3), «Comprobar» only on an unblocked 200, `availabilityCopy.ts` |
| 2 | 62b94ecb…a9e50f | CHANGES_REQUIRED | 1 after a reread the phone could send a fresh sealed waiver for breaks S2 never showed | verified (spec ambiguity) and fixed: a write sends the option captured by value, no pre-write reread, the writer judges staleness (D9) |
| 3 | e89f105f…18e2d89 | CHANGES_REQUIRED | 1 the sweep door's `startedAt` before `requireAppSession` breaks the ADR-0091 first-statement rule (`appAuthStatic.test.ts`) | verified (my round-2 edit) and fixed: `startedAt` right after the guard (D8), sweep added to the guard-order test |
| 4 | 2c6eaf38…577979 | CHANGES_REQUIRED | 1 the spec said the web's member read is worship-only for a super-admin; `/api/admin/members` binds `all` for a super-admin | verified (`members/route.ts:27`, `WORSHIP_MEMBER_GROQ_FILTER`) and fixed: member scope from the live role, as A-W4 (D5, D9) |
| 5 | e8d78351…c5126d2 | APPROVED | none | streak 1 |
| 6 | e8d78351…c5126d2 | APPROVED | none (two candidates refuted by the reviewer) | streak 2 — approved |

Round 1 non-blocking notes adopted: the judge reads every ministry (E13b, D5, D9, D10); `coalesce(week, date)`;
`editRole` 409 → «changed»; header horizon vs 14 services (D10); the keep door checks the role (D7); the sweep
skips the token key; D4 order; `session.sanityId`; record id is a hash; row ids lower-case; hygiene test asserts
revision strings.

Round 2 non-blocking notes adopted: seal cap 12 KB and an over-cap fallback left out; 75 s timeouts and 502/504/non-JSON = unknown; a rollout and rollback section; D7 `dayOf` slice and `published` from the role; every GET failure branch 503; open conflicts are always `date >= today`; sweep `startedAt` first; `deliveryCapableImports` and `draftGatingCoverage`; the seal is confidentiality, not authorization; the five-seat guard named as a test in `appAvailability.test.ts`.

Round 3 non-blocking notes adopted: `assigned`/`marked` keep worship members only and every token has a `people` entry; D7's real order (reverse, then seated check) and `coalesce(published, true)`; `rev` in D6's parse; `applied[].id` (HMAC of the record id) for list identity; «Ya no está pendiente.» instead of «Sí se guardó.»; `person` bound into the seal.

Round 4 non-blocking notes adopted: `open[].recordRev` echoed by «Mantener así» and `rev` defined as the record revision in keep; D7's wording on `unjudgeable`; the unknown-ministries edge as a fixture; E11 line numbers; two parallel reads said plainly. Not adopted: a read-only check of the GET on dev (it needs an app bearer token; the contract golden and the hygiene test cover the projection).

Rounds 5–6 non-blocking notes adopted after approval as amendments A1–A13 (not reviewed). Declined: none.
