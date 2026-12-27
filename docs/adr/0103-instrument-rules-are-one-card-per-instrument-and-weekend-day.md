# ADR-0103: Instrument rules are one card per instrument and weekend day

**Date:** 2026-12-27 · **Status:** Accepted

## Context

Auto chooses voices with the solver and instruments with a small filler of our own
(`instrumentFill.ts`): one person per row, whoever has played least this month. It had no way to be told
anything. Frank asked for Saturdays with two people on EG, chosen by name, and for one bass player who never
plays on a Saturday; until now that was fixed by hand after each month (2026-12-26: «Sí a las dos»).

The rules had to be data, edited where the others are, and must never be skipped quietly when there are not
enough people.

## Decision

- **`solverConfig.instrumentRules[]`: one card per (instrument, day)**, `{id, instrument, day, seats, first,
  never}`. `day` is `Sun` or `Sat`; `seats` is 1–4.
- **`never` is a hard rule.** It is judged in `ruleEnforcement.ts`, so Auto, a drag, the picker, the chat's
  month proposals and the replacements for an absence all refuse it. A person can still force it by hand, as
  with every other rule.
- **`first` is a group, not an order.** It wins over the month's balance and over the thinnest-pool order.
  Inside the group, whoever has played less goes in first. Those seats still count for the balance, so Sundays
  go to the others.
- **When the whole group fits, its order is the order of the seats** (added 2026-12-27; Frank: one player is
  always «EG2»). The app has no EG 1 and EG 2 seats, only a row that lists its people, so the first name of the
  rule is the first name of the row. It never decides who plays.
- **`seats` is a target.** If somebody cannot come, the next person enters. If there is nobody, the seat stays
  empty and is reported once per seat.
- **Specials have no instrument rules**, as `Sat.*` never reaches them.
- **The field is optional.** A document without it keeps its exact bytes, and Auto fills as it always did.
  `SOLVER_CONFIG_VERSION` goes to 3 (ADR-0049), so a tab opened before the deploy has to reload before it saves
  rules it cannot show.
- **Three edits in the chat** (`instrumentSeats`, `instrumentFirst`, `instrumentNever`), one person at a time.
- **The phone apps show the rules and do not edit them** for now.

## Rejected

- **Instruments inside the patterns** (`Sat.Bass`). A pattern is the solver's language. The two Python solvers,
  the eligibility record and `rolesOfPattern` know five voice roles: some would refuse the whole month and
  others would ignore the rule without saying so.
- **Teaching the solver instruments.** Two services to redeploy and a new optimisation, for a choice a list of
  a few people settles. The voices would also start to change with the instruments.
- **Writing it in code.** The next change of band would need a deploy, and the repository is public.
- **Clauses on each person's card**, beside «Nunca». «Two people on EG» belongs to nobody, so half the rule
  would live somewhere else.
- **An order inside `first`.** With one seat, the first name would play every week.
- **Lowering `seats` when someone is missing.** The month would look complete with one guitar fewer.
- **Sending a whole list from the chat.** A name left out by mistake would drop out of the rule in silence.
- **Two lists of checkboxes in the form.** The same person could be ticked in both; one control with three
  positions cannot say two things.

## Consequences

- Barring the only person who plays an instrument leaves that seat empty every week of that day. The form and
  the chat say so before saving.
- A new writer of rule values must carry `instrumentRules` through `parseSolverConfigWrite`, and its people
  through the id ↔ name translation (ADR-0092). Rename and delete already do.
- An older deployment leaves the stored field alone (its save sets only the fields it knows) and ignores it:
  after a rollback, Auto goes back to one person per instrument and the weekly bar stops holding.
