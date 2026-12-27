# ADR-0108: Wrong sign-ins are limited per network, on a fixed set of counters

**Date:** 2026-12-27 · **Status:** Accepted

## Context

Passwords were limited per member (5 wrong per 15 minutes) and not per address: one computer could try five
passwords on every account, and any number on emails nobody has, which also answered faster and so told who is on
the team. Frank, 2026-12-27: «Agrega lo que falta». The whole team may sign in from one church wifi, or through
one carrier address, at the same time.

## Decision

`app/utils/signInLimit.ts`, called by `authorize` in `auth.ts`:

- **30 wrong answers per network per 15 minutes.** Six people would have to use up their own five first. A right
  password never spends it and never clears it. Past it, the page says it is the connection and offers Google.
- **A place is taken before the compare**, under one rule: `2 × failed + pending ≤ 60`. So 60 people can be
  signing in at once, and guesses sent in parallel get 60 compares at most, not one per request.
- **At most 640 documents, reused** (`signInAttempts.*`). The address, with the window, picks one of 256 counters
  through an HMAC under `NEXTAUTH_SECRET`. No address is stored, not even coded: nothing personal, nothing to expire.
- **An email nobody has does the same work and gets the same answers** as a real one, on 128 shared counters.
- **Both limits are read first, the network's before the account's**, and one already used up answers without
  writing. A network that is used up, or has no place free, hears the same about
  every email.
- The address comes from `x-vercel-forwarded-for` or `x-real-ip`, which Vercel writes over whatever the visitor
  sent. IPv6 counts by its /64.

## Rejected

- **A Vercel firewall rule.** On Hobby: one rule, a window of 10 minutes at most, counted per region, and it
  counts every request, so a team signing in correctly would spend it. Counting only failures needs Pro. It is
  also configuration outside the repository, with no test.
- **One document per address or per unknown email.** Anyone could create them without limit, and the free plan
  stops at 10,000 documents: a way to take the app down, added by the feature meant to protect it.
- **Counting after the compare.** Simpler, but a thousand guesses sent together all pass before the first counts.
- **Clearing the count on a good sign-in.** Whoever holds one real account could reset it for ever.
- **Memory of the running instance.** Vercel runs several, and restarts them.

## Consequences

- Two networks can fall on the same counter for 15 minutes and share its budget. An attacker with hundreds of
  addresses could lock a good part of the counters, and someone on the church wifi can lock its passwords for one
  window. Google sign-in and open sessions do not pass through here.
- Fixed windows: two budgets back to back around a boundary.
- **It is still possible to learn whether one given email has an account,** by locking it and asking about many
  made-up ones at the same instant: the shared counters lock together and a real account locks alone. It costs a
  burst, and a good part of a window, per email. Before, the first answer already told, for free and without limit. Closing it
  would take one document per made-up email (see Rejected).
- A counter that cannot be read or written refuses the sign-in («Intenta de nuevo»), like the member's. A missing
  address on Vercel does not: it is let through under the member's limit, and mails (ADR-0099).
- A good sign-in makes two more writes and two more reads. Sanity takes 25 writes a second from one server, so a
  crowd in the same second waits its turn. Simulated against that limit (2026-12-27, not measured in production):
  40 people at once all get in, the last after 8.5 s; 60, after 12 s; 60 spread over 10 s, 4 s at worst.
