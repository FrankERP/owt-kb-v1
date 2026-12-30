# ADR-0112: Instruments are balanced over the whole month, and by day of the weekend

**Date:** 2026-12-30 · **Status:** Accepted · **Amends** decision D2 of the
[instrument fill spec](../superpowers/specs/2026-09-09-member-instruments-auto-fill-design.md)

## Context

Frank, 2026-12-30: «los pianos no están divididos equitativamente por el solver», with one player on Saturdays
only. The filler (`instrumentFill.ts`) seated one service at a time by «fewest this month, then did not play the
service before, then name». It never looked at which day a service was, and it forgot everything at each new month.

With two players that order cannot come out right. A month reads Saturday, Sunday, Saturday, Sunday, so «take
turns» hands one of them every Saturday. Over 200 simulated months with a service on every Saturday and nobody
away, no month with two players, and none with four, had days within one of each other.

## Decision

- **Two steps.** `fillInstruments` still seats service by service (now with the count of that day after the
  month's total). Then `balanceMonth` (`instrumentBalance.ts`) looks at the whole calendar month and trades
  the seats this run filled, one person for another or two people of a row, while the month gets fairer.
- **Fair, in order**, each line only deciding between plans that tie above it: whoever a rule puts first
  (ADR-0103) has the seat; the month's total per person; nobody on both days of a weekend; the month's
  Saturdays and Sundays per person; the total with the three months before; the days with the three months
  before; no two services in a row.
- **The months before only break ties.** They decide who gets the odd seat or the odd Saturday, never a debt to
  pay off. The window is three whole calendar months, the voices' own (`historyWindow`).
- **Two planned months are two fair months**, the first being history to the second.
- **A trade is judged by the same gate as a pick** (`rankCandidates`): absences, seat clashes, `never`. A seat
  a person filled is not the run's, so it is counted and never traded.
- **The month is filled and evened out until nothing new is seated.** A trade can free somebody who plays two
  instruments on a service whose other seat had stayed empty for want of them.
- **A special is a turn only when it counts for fairness**, on the grid or saved, as in the voices' ledger. Six
  sessions of a camp must not cost somebody the month's Sundays.
- **The replacement for an absence** (ADR-0079) uses the same one-seat order, with the day in it.
- **Groups of specials do not change**: they rotate inside the group.

## Rejected

- **Only adding the day to the one-service order.** It fixes the simple months, but a service filled early
  cannot see an absence later. Simulated with one date in five marked away, the days came within one of each
  other in 69 to 89 % of the months (90 to 97 % with the trades), and the total in 86 to 96 % (99 to 100 %). It
  also paid for the days by putting people on both days of a weekend: with two players, nobody away and half of
  the Saturdays, in 45 % of the months. The trades did it in none.
- **Trying every possible month.** Three players over nine services are twenty thousand plans, four are a
  quarter of a million, per instrument, in the browser. Where every plan could be tried (up to twenty thousand),
  the trades reached the best possible total, weekends and days in 92 to 100 % of the months. What they miss is
  mostly the last mark, services in a row.
- **Teaching the voice solver instruments** (already in ADR-0103): voices would change with the band.
- **Carrying a debt from month to month.** Whoever played four Saturdays would then get a month of Sundays only,
  and someone new, or back from two months away, would play every service until they caught up.
- **A window counted in days** (`savedWindowFor`, 56). It cuts a month in half, and whoever played in the lost
  half looks owed a turn: with real data it gave the odd seat to the wrong person.

## Consequences

- The plan for a month depends on the services saved in the three months before. Change one and press Auto
  again, and the odd seat can move.
- With one player on an instrument, or a rule that fixes a day, there is nothing to trade and nothing changes.
- A person with two instruments is still balanced as one person, not per instrument (D2, unchanged).
- With people who play two instruments a trade never moves somebody from one row to the other, so now and then
  a better total exists that three moves at once would reach. Nothing is left empty for it.
- Dropping `balanceMonth` and keeping the day in the one-seat order puts people on both days of a weekend again,
  and loses the months with absences.
