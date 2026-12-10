# ADR-0090: Jóvenes planners are told the days a pastor marked, and nothing else

**Date:** 2026-11-17 · **Status:** Accepted (audience chosen by Frank 2026-11-17: admins, and a leader for their group)

## Context

Frank, 2026-11-17: «los pastores de jóvenes también deben poder registrar su disponibilidad». They
could already: `/me/disponibilidad` is ministry-neutral and its save takes any member. But a day
nobody building the roster learns of is a day registered for nothing, and Planear Jóvenes read no
availability at all.

`unavailableDates` and `unavailabilityNotes` are ONE calendar per person, shared by every ministry
(ADR-0075). Until now only a ministry's MANAGERS read other people's: worship's admins in `/admin`,
Kids' managers in `/kids/admin`, dates and notes both. In Jóvenes the people who build a roster are
not only admins: a leader plans the classes of the groups they lead (ADR-0085).

## Decision

Planear Jóvenes (`/jovenes/admin`) shows «no disponible» for a person on a meeting's day. It
informs and never refuses.

- **Who is told** — `awayVisibleTo` (`app/utils/jovenesAway.ts`), on the access snapshot the page's
  gate read: a Jóvenes admin, every Jóvenes member; a leader, only the members of a group they
  LEAD (`ledGroupsIn`), which is exactly who they can assign; anyone else and anyone inactive,
  nobody.
- **What crosses** — the date. Never the note, which is not projected by this read at all. Only
  days from today to a year out.
- **How** — `readJovenesPeople({ awayFor, today })` (`app/utils/jovenesPeople.ts`). Bare, the
  function is what it was: one query with no availability field, so the three member pages that
  call it (`/jovenes`, `/jovenes/calendario`, `/jovenes/reunion/[token]`) cannot receive a day.
  With the option, the same people query runs, the visible ids are computed in TypeScript, and a
  second query reads the days of those ids only. `away` is set only on a person with at least one
  real day; for everyone else the key is absent, so «not told» and «marked nothing» look alike.
  Guard: `jovenesAwayCoverage.test.ts` (only the read and the planner page name `awayFor`; no file
  of the Jóvenes tree names the fields but the read, dates only).
- **Where it shows** — `PersonSelect` given the meeting's `date` («Anel · no disponible» in the
  list, «No disponible ese día.» once picked); `AwayNote` on a Saturday card for an admin and on a
  class row. Never in «Copiar para WhatsApp».
- **The person is told** — `/me/disponibilidad` says «Quien planea en Jóvenes ve estos días, sin
  tu nota.» to a Jóvenes member.

Plan and review log: `docs/superpowers/plans/2026-11-17-jovenes-away-in-planner.md` (two fresh
approvals on one digest) and its `-review-log.md`, which lists what was decided after approval.

## Rejected

- **A second availability calendar under `/jovenes`.** Two calendars are two writers racing into
  two fields with one meaning; `useAvailability` is the only client writer on purpose.
- **Showing the note.** It is free text written for other eyes («cita médica»). The planner needs
  the day, not the reason.
- **Every pastor sees everyone's days** (on the cards of `/jovenes`). Most pastors assign nobody;
  for them it is exposure without use. The same reason keeps the line off a leader's read-only
  Saturday cards.
- **Refusing the assignment on the server.** A marked day is a statement, not a lock; worship's
  planner does not refuse either, and the person may have agreed to come.
- **One query with every member's days, filtered afterwards.** The server would load days the
  reader may not see. Reading the visible ids only costs one round trip to Europe.
- **The group rule in GROQ.** Membership of a group has one definition, `normalizeMinistryRoles`
  (ADR-0085); a GROQ copy would be a second.
- **Saying who marked it** («Marcó este día…»). A Kids manager can record a day for a volunteer
  (`kidsCommit.ts`), so the sentence would sometimes be false.

## Consequences

- This decides what the APP sends and shows. It is not a confidentiality boundary on the field:
  `teamMembers` is undotted in a public dataset until DEF-A-16 (ADR-0057, ADR-0081).
- A leader is the first non-manager who sees anyone's availability, and the days shown first were
  marked before this existed (on 2026-11-17, four people, all in Alabanza and Jóvenes). Frank was
  asked who the audience should be, with the slice held out of production until he answered. He
  chose «Admins y líderes de su grupo» (decision card, 2026-11-17 22:25Z), over «Solo admins de
  Jóvenes» and «Nadie por ahora»: the leader arm is his decision, not a default. Narrowing it
  later to admins only is `awayVisibleTo` ending at the manager check
  (`return isMinistryManager(…)`), the leader cases of `jovenesAway.test.ts` and
  `jovenesPeople.test.ts` flipped to «nobody», and the sentences that name the leader here, in
  CLAUDE.md/AGENTS.md §Auth and in `docs/ROUTES.md` reworded. No read, component or stored field
  changes.
- One calendar: a pastor who blocks a day with Alabanza in mind reads «no disponible» in Jóvenes
  too. There is no «out for one ministry only».
- In the program editor outside Planear (`/jovenes`, the Calendario, a meeting's page) nobody gets
  marks, an admin included: there «no mark» does not mean «available». Widening that to a
  meeting's encargado is a new audience decision, not a prop.
- «Cambiar con…», «Recorrer» and «Nuevo libro» show no mark in their previews; the card's line
  says it after the save.
- Undoing the bare/opt-in split (projecting `away` in the one query) sends every pastor's days to
  any pastor who is a meeting's encargado. `jovenesPeople.test.ts` fails first (its bare case
  refuses any `unavailab…` token in the one query); the source scan would not, since that file may
  name the dates.

## Addendum 2026-12-10: the iPhone's planner (J2a)

The native «Planear Jóvenes» (ADR-0091 J2a addendum) reads the days through the same `readJovenesPeople({ awayFor,
today })`, from a third file, `app/utils/appJovenesPlannerRead.ts` (`jovenesAwayCoverage.test.ts` (a) names it; its
(b) tree now covers `app/api/app/v1/jovenes/` and `app/utils/appJovenes*`). The phone's audience is NARROWER than the
web's on purpose: the planner body carries `away` only when the reader is a Jóvenes ADMIN; a leader's phone gets
none, and a card's «no disponible» line (`awayNames`) is computed for admins on whole-ministry cards only. The
window is the read's own (today to a year out, never trimmed to the month: a meeting edited into another month still
shows its marks). Dates only, never the note, held in memory while the screen is open. The by-token meeting read and
the program read carry no days at all; the program editor opened from a planner card uses the planner's people, so
an admin sees the same marks there as in the web's Planear, and the one opened from a meeting's page shows none, as on
the web. Widening the phone to the web's leader arm is this ADR's audience decision again, not a prop.

## Addendum 2026-12-10: «Clases del grupo» on the iPhone (J2b)

Frank chose it on 2026-12-10 («¿Muestro a los líderes en el iPhone qué días marcaron sus jóvenes como no
disponibles?» → «Sí, igual que en la web»), so this is the audience decision the J2a addendum asked for, taken for one
screen. The native classes read (`app/utils/appJovenesClassesRead.ts`, ADR-0091 J2b addendum) calls
`readJovenesPeople({ awayFor: access, today })` itself and follows `awayVisibleTo` exactly as `/jovenes/admin` does:
an admin gets everyone's days, a leader the days of the members of a group they LEAD. The body's people are the shown
group's members, and a group is shown only when the reader plans it (`plannableGroups`, 403 otherwise), so a leader
sees exactly what the web's «Clases del grupo» shows them. A card's «no disponible» line (`awayNames`) is computed over
every person the read returned, before the group filter, as the web's card does. `jovenesAwayCoverage.test.ts` (a)
names the file. The J2a planner read stays admin-only (its screens still have no use for a leader's days), and the
by-token meeting and program reads still carry none. Dates only, never the note; in memory while the screen is open.
