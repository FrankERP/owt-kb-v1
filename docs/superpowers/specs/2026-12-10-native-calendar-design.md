# Calendario on the iPhone, and faces in the team pickers (N-C1)

Frank 2026-12-10 19:25Z: «En la app por qué no tenemos una sección de calendario? También, al editar el equipo de un
servicio, no aparecen las fotos de las personas al querer seleccionar a alguien». Standard work (reads only; no
writer, auth boundary or serializer changes): spec self-reviewed, decision record in ADR-0091's N-C1 addendum.

## Why it was missing

Not a decision. The first services slice put `/schedule`'s agenda (the next 95 days) inside Inicio and no slice
brought the rest: the month grid, browsing months, the Ministerio filter (Alabanza + Kids + Jóvenes together) and
the day sheet.

## Server

- `?month=YYYY-MM` on `GET /api/app/v1/services`, `/kids`, `/jovenes` (`app/utils/appCalendarMonth.ts`): the page's
  month rule and three-month window. Absent = unchanged. Malformed = 400 `invalid_request` before any read.
- `/services` with a month answers `{today, month, from, to, services}` (same builder, past days included).
- `/kids` with a month reads `KIDS_MEMBER_WINDOW_QUERY` (published only, the window, no cap).
- `/jovenes` with a month reads the window through `readMinistryEvents` in member mode, as Inicio does.
- Editors: the app check doors of «Editar equipo», «Editar mes» and «Editar la propuesta» add `photo` to each
  seated member and candidate (`appEditorPhotos.ts`, by token, https only). The chat card's answers are unchanged.

## Phone

- Tab «Calendario» (icon `calendar`) after Inicio for worship people. Tabs: Inicio, Calendario, Biblioteca, Admin,
  Jóvenes, Kids — past five, «Más». People outside worship keep their order.
- Header: month name (a tap opens the month sheet: year ‹ ›, 12 months, «Ir a hoy»), ‹ › arrows, year + «N
  servicios por venir» (current month, counted from today) or «N servicios» (another month) + «te toca en N» in
  green, «Hoy».
- Ministerio chips (the web's names): Todos / Alabanza / Oasis Kids / Jóvenes, only the ministries the person reads (super-admin all);
  remembered on the device.
- «Agenda»: the window by month, rows as Inicio's cards (services push the service page; Kids Sundays as the Kids
  tab's card; a Jóvenes meeting opens its page on the Calendario's own stack through J2a's by-token door, so any
  month's meeting opens and «Mi parte» saves as on the Jóvenes tab). In the current month, past days fold under «Ver N
  anteriores de este mes».
- «Mes»: three month grids, a dot per entry in its tone (Saturday, Sunday, special, Kids, Jóvenes), your days in green
  (a green wash and dot; the ring is today), a legend. A tap on a day opens the day sheet (full service card + «Abrir el servicio», the Kids
  card, the meeting + «Abrir la reunión»).
- Loading: one window per month, cached; pull-to-refresh clears the cache; returning after 5 minutes or on another
  CDMX day reloads. Services fail → error with «Intentar de nuevo»; Kids or Jóvenes fail → a line, services still shown.
  A Jóvenes 404 (rollout closed) hides Jóvenes quietly.
- Editors: the pickers show `photo` from the answer first, then the board's own photos; a person picked shows
  their face at once (the candidate's photo travels with the optimistic seat).
- The day sheet's full card leaves out «Proponer setlist» (no stack there); «Abrir el servicio» has it. A browsed
  month's past services never offer it: the door answers `canPropose: false` before today.

## Acceptance

1. Calendario shows the same services as `/schedule` for this month and the next two; ‹ › and the month sheet move
   months; «Hoy» comes back.
2. «Mes» shows dots on the same days as the web; a tap opens the day sheet; «Abrir el servicio» opens the page.
3. Ministerio filter: Alabanza only, Kids only, Jóvenes only, Todos; a Jóvenes meeting opens (a past one too).
4. On Frank's phone, Jóvenes and Kids are under «Más».
5. «Editar equipo» → add a person: the candidates show their faces; same in «Editar mes» and «Editar la propuesta».
