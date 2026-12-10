# Review log: J2a native «Planear Jóvenes» and the program editor

Tier: CRITICAL, derived from the ladder: a new client of four production writers (`ministryEventCommit.ts`: create,
update, delete, program; whole-array writes that owe emails), a second surface on the Jóvenes group-isolation read
(ADR-0081) in editor mode, and a second reader of the days a pastor marked (ADR-0090). Two sequential fresh approvals
on unchanged bytes required. Reviewers: fresh Fable 5.2 agents, one at a time, each given an immutable snapshot and its
SHA-256, the reviewer brief, the repository at the spec's commit and Frank's requirement.

| Round | Spec commit | Snapshot SHA-256 | Verdict | Streak |
|---|---|---|---|---|
| 1 | `f4aff511` | `d06a718fd5acafd1104baca8ef93440921c2c86da8770ae2e17aeab2f489d121` | CHANGES_REQUIRED | 0 |

## Round 1 — five blockers, all FIXED in `e69ebe80`

1. A stored person who left Jóvenes or was deleted: the write door reversed only over the roster. FIXED: D4 step 2
   reverses over roster ∪ the stored meeting's people read by this reader (`seenDate`), the module's own rule
   (`memberTokens.ts` header, A-M5's `reverser`); stored names cross beside each slot (D2); `createdByMe` on the card.
2. Outcome translation contradicted J1's client rules (a writer 403 would sign a person out of Jóvenes; D3's 404 looked
   like the rollout's). FIXED: D5's one answer table (`gone`, `stale`, `account_disabled`, `not_allowed`, `unknown`),
   messages from the web's `writeMessage`.
3. `away` trimmed to the month made a moved meeting's people look available. FIXED: the read's full window.
4. Leaders received away days with no screen that uses them (ADR-0090's «exposure without use»). FIXED: J2a asks for
   days only for an admin; J2b widens with «Clases».
5. `already_created` mapped to success could report a changed form as saved. FIXED: the web's words, close, reload;
   the form freezes after an unknown outcome.

Non-blocking adopted: pins named exactly (door module in `serviceCommitCallers` and `DELIVERY_CAPABLE_IMPORTS`, every
handler wrapped, read module apart), `jovenesAwayCoverage` (b) tree widened, `meetingToken` instead of spelling the type,
E6 corrected (`MCP_OAUTH_SECRET`, 503 without it, SECRETS.md note), `programEditable` without the date cut for the
meeting screen, a `kind`/form mismatch refused, `Card.rev` null handled, `viewer.led` from `ledGroupsIn`.
| 2 | `bea31b1c` | `db4d845efdba67c3639c8489904afd9e94843f586e6f2e36b861eeaa171bc35f` | CHANGES_REQUIRED | 0 |

## Round 2 — one blocker, FIXED

1. «Llenar una parte por alguien más» opened J1's meeting screen, which cannot hold a draft or a meeting outside J1's
   window — the case the web's meeting page serves in editor mode and J1's Non-scope deferred to J2. FIXED: D3b, a
   by-token read in the page's mode answering J1's own body shape for that one meeting.

Non-blocking adopted: the read module copies the program-forbidden words (no writer import) and the door's route files
join `PINNED_BEYOND_COMMIT`; Non-scope no longer says class fields are forwarded; the PATCH refuses a class row and a
kind/audience mismatch; D7 uses `programEditable`; the create token is lower-case; reloads named for the meeting screen;
D3's shape 404 is `gone`, D1's 503 is J1's response; the guard's own 503 has its own row; acceptance gained a draft and
an away-days step.

Churn cap: two rounds with verified blockers. A third round proceeds under Frank's standing go-ahead given in advance
(2026-12-05: «No me preguntes por más rondas, usa las necesarias»).
| 3 | `fb92e7fc` | `b74d5ad258841e3c14e6d5755ffd4a0c349691fa5935ff70014dafc2908a8f43` | APPROVED | 1 |
| 4 | `fb92e7fc` | `b74d5ad258841e3c14e6d5755ffd4a0c349691fa5935ff70014dafc2908a8f43` | APPROVED | 2 — done |

## Rounds 3 and 4 — no blockers

Both approved the same bytes. Their non-blocking notes became amendments A1–A12 in the spec (not covered by the
approval): 409 before reversal, the class-row wording, a catch-all `unknown`, refusal shapes, the phone's own words for
stale/gone/already_created, the GETs' 503s, exact-date reads, «Programa» keyed on admins, the «Persona anterior»
fallback, caps after trimming and stored part fields ignored, `awayNames` on Saturday cards only, no month menu.
