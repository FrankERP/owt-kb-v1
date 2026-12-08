# Review log — Native «Mi disponibilidad» (M-D1)

Tier: critical (a new mutation door onto the member's own whole-array `unavailableDates`/`unavailabilityNotes`,
three writers; a post-commit trigger that may email admins; a writer move out of a route). Two fresh approvals
on identical bytes required. Reviewers: one fresh Fable 5.2 reviewer per round,
`.agents/skills/adversarial-plan-review/reviewer-brief.md`. Frank's standing go-ahead (2026-12-05): «No me
preguntes por más rondas, usa las necesarias».

| Round | Snapshot digest (SHA-256, first 16) | Verdict | Blockers | Disposition |
|---|---|---|---|---|
| 1 | a25a68fe7500bea2 | CHANGES_REQUIRED | 1 phone pruning lost an edit made during a flight; 2 the trigger delta's «before» undefined; 3 apply/equality undefined on non-normalized stored arrays | all verified and fixed: reference = base ⊕ sent, delta from the RAW read of the successful attempt, set-and-map model with sorted writes |
| 2 | e47dcb195b181e28 | CHANGES_REQUIRED | 1 a 13-month window vs a today+366 cap made one day block the whole save; 2 the note value had three meanings and two representations | verified and fixed: twelve months, beyond-window marks dropped and counted, removals valid for any date; `cleared` / `marked(.keep)` / `marked(.set)` |
| 3 | 15f1b2ccc5aebc68 | CHANGES_REQUIRED | 1 the unconfirmed window counted from send (the door's 60 s counts from arrival) and any 200 cleared it | verified and fixed: an expiry after the last abandoned attempt + 90 s; a different body refused locally until then |
| 4 | f871bfabb41c1652 | CHANGES_REQUIRED | 1 a 200 to a same-body retry lifted the lock; 502/504 counted as known; 2 a read inside the lock could prune a re-mark | verified and fixed: outcome classes (only the door's JSON is known), the lock lifts only by a read started at expiry, nothing prunes during the lock |
| 5 | 5349ed71d57ea02d | CHANGES_REQUIRED | 1 the shared store was not reset at sign-out (one person's pending days written to another); 2 E6 claimed live access per request (it is a 30 s cache) | verified and fixed: reset on all three AppModel paths + owner check; a fresh access read in the POST door |
| 6 | e057628dda828cea | CHANGES_REQUIRED | 1 an unwrapped GET in a route file with a delivery-capable import fails `srVerificationRunContext.test.ts` | verified and fixed: GET wrapped as A-M5's |
| 7 | 2ebefd60404a7b00 | APPROVED | none (8 non-blocking notes, held as post-approval amendments) | approval 1 of 2 |
| 8 | 2ebefd60404a7b00 | APPROVED | none (8 non-blocking notes) | approval 2 of 2 on identical bytes: the spec is APPROVED; notes of rounds 7 and 8 applied as amendments A1–A13 |

Non-blocking notes adopted along the way: the null-note hardening pinned by a web test; `addCdmxDays` with test
dates; dropped dates returned and excluded from the merge notice; the conflict's re-read state reused; 401/404
handling; the phone's 75 s timeout; the app's one 503 body; known refusals pinned in the golden; the confirming
read retries; the JS trim set on the phone; real days only for a mark; late duplicates against another writer
named in «What is NOT protected»; files named (route + `myAvailabilityDoor.ts`).
