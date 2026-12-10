# Review log: N-PE1 native «Personas»

Tier: CRITICAL (production writers of people incl. login email, password hash, role, access and delete; a
super-admin ACL boundary; three writer moves). Two sequential fresh approvals on unchanged bytes required.
Reviewers: fresh Fable 5.2 agents, one at a time, each given an immutable snapshot and its SHA-256.

| Round | Snapshot SHA-256 | Verdict | Blockers |
|---|---|---|---|
| 1 | `cb05797d68d66c9443fe861efbf28b4ae22ba013fc5b808b63ac821c8c68c714` | CHANGES_REQUIRED | (1) create and the ministry/management fields bypassed the step-up (create a new super-admin with an attacker email, no re-auth); (2) the admin photo writer is not a duplicate of `setOwnPhoto` (English answers, type pin, no revalidation) |
| 2 | `2d63f09a4c228ee359bbff62dd494b4b58de3d1608a560c0de259529d545af5c` | CHANGES_REQUIRED | (1) un-stepped access and delete doors contradicted `recentSignInCoverage.test.ts`'s memberCommit rule; (2) a type pin inside `setMemberPhoto(id, file)` would read the body before the 404, breaking `typePinnedWriters.test.ts` |
| 3 | `55a4c327e81b69a86504e3e8934d5b73b479c817b98d2a22d7228465eeb55807` | APPROVED | none |
| 4 | `55a4c327e81b69a86504e3e8934d5b73b479c817b98d2a22d7228465eeb55807` | APPROVED | none |

Churn cap: rounds 1 and 2 both had verified blockers, which the skill's cap stops at; round 3 ran under
Frank's standing go-ahead for as many review rounds as needed («No me preguntes por más rondas, usa las
necesarias», 2026-12-05). Rounds 3 and 4's non-blocking notes became amendments A1–A16 in the spec, NOT
covered by the approval.
