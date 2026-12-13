# ADR-0094: An aviso is kept when its push is muted

**Date:** 2026-12-13 · **Status:** Accepted

## Context

N-N1 records every push as an aviso (ADR-0093). `sendPush` filters each member by `notifPrefs.<category>`
(`optedIn`), and the phone now offers one switch per push category (`POST /api/app/v1/me/push-prefs`).
Frank, 2026-12-13: «lo más correcto es que el aviso se quede, aunque su celular ya no suene». Three of the four
setlist send sites (PUT, publish, approval) drop `setlist: "off"` members before `sendPush` is called, so
recording inside `sendPush` alone would still lose their aviso.

## Decision

- **Record before the preference filter and the Production gate, after the delivery firewall.** The
  recipients are exactly the ids the caller passed. A switch turned off stops the buzz only; preview records
  though it pushes nothing; a verification run records nothing.
- **A silent call for the setlist «off» members.** `setlistAudiences` returns, per day, `{ push, muted }`
  (muted = «off» members placed as if «all»); the three sites add
  `sendPush(muted, "setlist", samePayload, { silent: true })` in the same `runPushBlock`, gated by the same
  CHANGED debounce. A silent call records and returns before `deliver()`. Push audiences, payloads and counts
  are unchanged, and `setlistPushAudiences` still names the push alone (the MCP report text is unchanged).
- **The record never costs a push.** It runs in parallel with delivery (`Promise.allSettled`), bounded at
  1500 ms, and never throws.

## Rejected

- **Respecting the push switch for the aviso too.** Frank chose the opposite; it would also make the inbox
  silently incomplete for anyone who mutes a category.
- **Dropping the pre-filter at the three setlist sites** and letting `optedIn` decide. Would change the
  push code paths and their counts on three sites for no buzz difference; the silent call changes none.
- **Recording before the push, in series.** A slow Sanity would delay every push.
- **A separate recorder beside `sendPush`.** Two places to keep in step with 15 call sites.

## Consequences

- `[notice] record failed reason=timeout` is the line to watch after release: each one is an aviso lost.
- The reminder cron's push step can take up to 1500 ms longer, which shrinks the daily sweep's derived
  budget by at most that.
- The legacy `"assigned"` keeps narrowing both buzz and aviso to seated days (no member has it).
