# ADR-0109: A leaked password is refused when it is set

**Date:** 2026-12-27 · **Status:** Accepted

## Context

A new password only had to be 8 characters long: «password123» was fine. Lists of leaked passwords are what a
guesser tries first. Frank, 2026-12-27: «Agrega lo que falta».

## Decision

`app/utils/leakedPassword.ts` asks Have I Been Pwned's range endpoint, inside the two writers of `passwordHash`
(`memberPasswordCommit.ts`), so the web, the apps and both admin doors have it, and in `scripts/set-password.ts`.
Only the first 5 of the 40 characters of the SHA-1 leave; the match is made here. Free, with no key.

- **Only when a password is set or changed.** Nobody who already has one is asked, signed out or made to change it.
- **No answer in 2 seconds: the password is accepted**, with a `console.warn`.
- The refusal is a 400 whose `error` says why, in Spanish: every installed app already shows that line.

## Rejected

- **A list of common passwords in the repository.** It works offline, but it is a few thousand against hundreds of
  millions, and somebody has to keep it.
- **Refusing when the service is down.** Another company's outage would stop a person from changing a password,
  perhaps because it leaked. The two limits on guessing still stand behind it.
- **Checking at sign-in.** It would have to push people into a change nobody asked for.
- **Rules of symbols and capitals.** They produce «Password1!», which is in the lists.

## Consequences

- The seed and rotate scripts write random passwords and do not ask.
- If the service changed its answer, every password would be accepted in silence, so «Leaked password check»
  (`.github/workflows/leaked-password-check.yml`) runs this code against the real service every week.
- `/privacidad` says it asks, and what it sends.
