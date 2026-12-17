# Member private data: adversarial review log

Companion to `2026-12-16-member-private-data.md`.

Every reviewer was a fresh, cold subagent that got only `reviewer-brief.md`, the immutable snapshot
path and its SHA-256, the repository path (read-only), code pointers, and Frank's requirement verbatim.
No reviewer saw an earlier review, a rebuttal, this log or the round count. Reviewers ran one at a time.
This log was written after the loop ended and was never shown to a reviewer.

**Risk tier: CRITICAL**, derived from the ladder, not raised or lowered: a schema and data migration on
the production dataset, an ACL/secret boundary (what an untokened reader sees), about 16 production
writers re-pinned to new revisions, multi-document transactions, and field removal. Two sequential
fresh `APPROVED` verdicts on byte-identical text were required.

**Churn cap.** Rounds 1 and 2 each had verified blockers, so the loop stopped after round 2 and asked
Frank. He answered «Sí, sigue» (2026-12-16 17:14Z) for round 3, then widened the scope («Nombres, fotos
y quién sirve también debe ser oculto», 17:14Z), picked «Códigos sin nombre» (17:31Z) and gave a standing
go-ahead, «Sigue hasta que pase» (17:32Z), to keep running rounds until two consecutive approvals.
Rounds 4 to 15 ran under that go-ahead.

**Outcome:** 15 rounds. 10 `CHANGES_REQUIRED` with 18 blockers (all verified; 17 fixed, 1 superseded by Frank's scope change, none refuted),
5 `APPROVED`, the last two (rounds 14 and 15) on the same digest.

**Approved digest:** `8cae9988820697d5412a179743cccd57ca906b7d6e68afeedf8c9c2c84dd517e` (commit `fccee96`).

| Round | Reviewed digest | Commit | Verdict |
|---|---|---|---|
| 1 | `bb104af3…a9c184c` | `02e6eb1` | `CHANGES_REQUIRED` ×3 |
| 2 | `bd9fdf58…d66a20b4` | `462c0c8` | `CHANGES_REQUIRED` ×3, churn cap reached |
| 3 | `0c35032a…cd2ed9f` | `0b3a1e8` | `CHANGES_REQUIRED` ×3 (Frank's go-ahead first) |
| 4 | `9d2a53ba…21f0b3f` | `e93d9ad` | `CHANGES_REQUIRED` ×2 (rewritten for the wider scope) |
| 5 | `f6349855…edf5fe0f` | `9fcc7df` | `APPROVED`, streak 1 |
| 6 | `f6349855…edf5fe0f` | `9fcc7df` | `CHANGES_REQUIRED` ×1, **streak reset** |
| 7 | `e3602f6f…cd9221156` | `13673a2` | `CHANGES_REQUIRED` ×2 |
| 8 | `5133ece5…1f7148f` | `98b620e` | `CHANGES_REQUIRED` ×1 |
| 9 | `5d0046c5…23e11833` | `5e8813b` | `APPROVED`, streak 1 |
| 10 | `5d0046c5…23e11833` | `5e8813b` | `CHANGES_REQUIRED` ×1, **streak reset** |
| 11 | `fff2978e…77f3071` | `ff3a55a` | `CHANGES_REQUIRED` ×1 |
| 12 | `588a0f17…dcf90` | `e051ca9` | `CHANGES_REQUIRED` ×1 |
| 13 | `3b2242a8…ddbcc3` | `a8d2664` | `APPROVED`, streak 1 |
| 14 | `8cae9988…dd517e` | `fccee96` | `APPROVED`, streak 1 (text edited after 13: **streak reset**) |
| 15 | `8cae9988…dd517e` | `fccee96` | `APPROVED`, **streak 2, tier satisfied** |

---

## Blockers by round

**Round 1.**
1. Caller-held revisions lose their guard once the member moves. Evidence: `memberAvailabilityCommit.ts:94-97`
   (`ifRevisionId(input.rev)`), the Kids `_rev` pre-check (`kidsCommit.ts:355-365`). Fixed: I3, the private
   revision `priv("_rev")`, helper pins to the expected revision, stale-revision tests.
2. Private reads are not fail-closed: the read token is optional (`operationalClient.ts`, CLAUDE.md:186-187).
   Fixed: I5, clients throw in production without a token, static test, SECRETS.md entry.
3. `solverConfig` users missed (`rekeySolverRulePeople.ts:266`, the seed, `reconstructRun.ts`,
   `fix-vane-sandoval-rule.mjs`). Fixed: grep-based enumeration; the seed refuses.

**Round 2.**
1. Reader coverage was a hand list; a missed reader fails silently after the seal. Fixed: reader guard test.
2. Writer guard one-directional; `grant-kids-manager.mjs:56,68,95` reads and writes `email` on the member
   (read). Fixed: scripts in scope, writer guard test.
3. `restore` all omitted moving `solverConfig` back while code below R1 reads only the root id
   (`solverConfigRead.ts:27-31`). Fixed: `restore confirm:"all"` moves rules and proposals back.

**Round 3.**
1. The token guard checked builder files, not executors (`adminMembersQuery` built in
   `serviceReadQueries.ts`, run in `app/api/admin/members/route.ts:27`). Fixed: clients throw in production.
2. No real-Sanity write and revision check before sealing more than one member. Fixed: `writecheck` mode.
3. Group membership kept public against ADR-0081:61. Superseded by Frank's scope change (whole profile moves).

**Round 4.**
1. Interpolated member-field constants invisible to the guard (`ACCESS_PROJECTION` `memberAccess.ts:32`,
   `WORSHIP_*_GROQ_FILTER` `ministries.ts:140-143`, `STORED_MEMBER_PROJECTION` `memberEdits.ts:57`).
   Fixed: guard on interpolations and a fragment scan; selfcheck covers access and audience exclusion.
2. Relative photo URL carrying a member id: iOS builds with `URL(string:)` and no base (`RemoteImage.swift`),
   ADR-0091:148 forbids member ids on the wire, the session image is fixed at sign-in (`auth.ts:69`).
   Fixed: absolute opaque signed URL; stable `/api/me/avatar`.

**Round 6.** Photo key derived from `NEXTAUTH_SECRET` and recomputed per deployment over a shared dataset;
reusing that secret breaks SECRETS.md:572/610. Fixed: random key stored on the profile and `memberPhoto`,
own `MEMBER_PHOTO_URL_SECRET`.

**Round 7.**
1. Restore then copy failed: create conflicted with the leftover backup and photo. Fixed: restore archives
   the backup, keeps `memberPhoto`; copy reuses it.
2. `batch3` redrawn on every call. Fixed: deterministic HMAC-ordered draw; later modes refuse if a group
   member is not moved.

**Round 8.** Archived backup id contained `:` (ISO time); Sanity ids allow only `a-zA-Z0-9._-`.
Fixed: digits-only stamp, id-regex test over every minted id.

**Round 10.** Live `createKidsPair` writes a root-id `kidsPair` with a name and two member refs
(`kidsCommit.ts:241-247`; tokened live count 0). Fixed: `kidsPair.<uuid>`, create guard with a public
allow-list, `kidsPair` in the strict exposure list.

**Round 11.** `PAIR_ID` in `appKidsDoor.ts:165` refuses dotted ids (pair edit `:295`, `parseSeats`
`:175/:193/:201`). Fixed: optional `kidsPair.` prefix, `drafts.`/`versions.` still refused, door tests.

**Round 12.** The round-11 fix added a dev check that would create a Kids pair and Sunday through preview,
which writes to the production dataset, with no delete path (no DELETE under `app/api/kids`). Fixed:
checks through the real door functions, the native contract and a `groq-js` test; no writes.

## Non-blocking items

Adopted before the next round in each case (each such edit made a new digest), including: draft handling,
Studio protection of internal types, write-response leak test, `groq-js` reruns on sealed fixtures, public
logs with counts only and group picks instead of ids, purge only on Frank's yes after a Mac export,
history/GraphQL 401/403 probes, stub key count with `jq`, `_createdAt` fallback for legacy proposals,
photo consumers named, `priv()` timing before R1, perspective wording, up to three re-decides for
writers that never conflicted, 302 to the public asset for not-moved members on `/api/me/avatar`,
separate derived keys, idempotent MCP batch create, probes on the synthetic member, rollback trigger on
any profile, restore paged from the start, Google avatar on `token.picture`, flat spread rule.

Round 13 approved r11 with seven notes. One was a real bug in the emergency path (restore paged by
offset over a shrinking set, introduced in r10), so all seven were adopted before more rounds rather
than carried into an approved digest.

Not adopted: a smaller stored photo variant for faces (rounds 12 and 15). It is a size optimization, not
a correctness issue; the quota check counts photo route bytes, and a variant can follow.

## Process failures on the author's side

- Rounds 6, 7, 8, 11 and 12: each blocker was introduced by the previous fix round. A new mechanism
  (photo key, restore archive, archive id, Kids id prefix, Kids dev check) was written without checking it
  against platform rules (Sanity id charset, shared dataset, existing id validators, consent for
  production writes). Same defect class throughout: a fix not traced through every consumer and rule.
- Round 1 to 3 defect class: coverage completeness (hand lists of readers, writers and id users).
  Remedy applied: mechanical source-scan guards.
- While checking the `order()` binding live, the author first misread GROQ's array `==` (not a deep
  comparison) as a failure; it was redone by comparing id lists outside GROQ.
- The churn cap was reached after round 2; round 3 started only after Frank's «Sí, sigue».

## Post-approval changes (un-reviewed)

Made after rounds 14 and 15 approved `8cae9988…dd517e`; they fall outside that approval. Taken from the
two approving rounds' non-blocking notes; they tighten checks and wording, and change no design:

- the before-step-2 export probe asserts zero dotted ids (so it can fail);
- the step-2 listeners run in the migration job, start before the writes (Sanity `welcome` event), and
  one listens on the public stub for any dotted id or member field;
- the bot gets a generated test photo in step 2 so the photo probes and the signed URL are exercised;
- the signed-in R1 dev check is run from the Mac (dev-verify credentials), plus a read-only
  `selfcheck` `baseline` on the not-moved bot right after R1 is promoted;
- `concurrency:` group on `member-private-migration.yml`;
- emergency restore without Frank's yes only for the smallest group that holds the affected members;
- guard: `order(priv())` only before projection, R2 sort test; allow-list entries by exact file and string;
- `batch3` admin resolved by role, no member id in the repository;
- rollback note on Kids pairs with dotted ids; `homeSettings.heroPhoto` disclosed; photo route bytes in
  the quota check.

## Authorization

Review approval is not authorization to implement or to write to production. Frank's «luego ejecútala»
covers the §7 data steps after tests pass; `purge`, deleting backups and a non-emergency `restore` each
wait for his own yes. Each phase (R1, R2) still needs gates, one fresh code review, and the dev and prod
checks of CLAUDE.md.
