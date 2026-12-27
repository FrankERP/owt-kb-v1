# ADR-0106: A change notice says what changed, with its before and after, once the change has settled

**Date:** 2026-12-27 · **Status:** Accepted

## Context

«Cambió el setlist» said «Hubo ajustes en el setlist del servicio del domingo: tono, quién dirige u orden de un
medley», which lists what may have changed and not what did. Frank, 2026-12-27, on that aviso: «Este tipo de
notificaciones necesita ser más específico. Tiene que decir "cambió el tono de esta canción de X a Y" y así para
todas». Eight more notices had the same gap: songs changed, a person's seat, the admins' «Cambió el equipo», a moved
service's time and name, a Kids seat moved or lost, a Jóvenes meeting's new date, and a class.

Two facts shaped the answer:

- The setlist push for changed SONGS left with the save, once per window (N-P1 D9.1, leading edge). A second save
  inside the window pushed nothing. «Cambiaron las canciones» stayed true through that; «entró «A»» does not when the
  second save takes «A» out.
- Installed apps read the TITLE to know which part of a screen to open and which colour a row takes
  (`ArrivalPart`, `ServicePart`, `NoticeTone`), and cut a row's body at three lines.

## Decision

- **One module writes the words**, `app/utils/changeWords.ts` (pure): `setlistChanges`, `ownSeatChange`,
  `personSeatChange`, and `composeChange`, which makes the two texts of a notice. The push keeps whole phrases up to 170
  characters and counts the rest («, y 2 cambios más»); the bell has one line per change (`PushPayload.detail`, stored
  as the aviso's body and never sent to FCM). The setlist email lists the same phrases over its table («Qué cambió»).
- **Songs that change push at the flush** (stage 9, `outboxFlushPush.ts`), like keys and seats already did: the
  outbox keeps the first «before» of a burst and reads «after» live, so the notice compares what people last saw with
  what the app shows now. Same audience (`setlistAudiences`, read then), still one per window; a change undone before
  the flush says nothing. Songs that APPEAR still push at once: that is news, not a change.
- **Titles do not change**, except that both setlist changes are now «Cambió el setlist»; a tap goes by its category.
- A key counts as the app shows it. «C#» re-saved as «Db» reads D♭ everywhere, so `sameSetlistSongs` calls it equal. A
  row with no key of its own is shown in its song's, so both sides are filled from the catalogue before they are compared
  (`withShownKeys`): «blank → A» on a song in G is «de G a A», and «blank → G» is nothing.
- «Setlist de la semana» marks the waiting notice (`songsAnnounced`), so an approval or a republish inside the window
  does not tell the same songs twice; a later song change takes the mark off.
- A read the words need (titles, names, the audience) that fails costs the words, never the push: «una canción», «una
  persona», and that day's members when the wider audience cannot be read. A
  setlist that cannot be read at all is re-pended until 15 minutes past its deadline.

## Rejected

- **Details in the immediate push.** Two saves in five minutes would leave a false aviso in the bell with nothing to
  correct it, and a correction would be an extra buzz.
- **Immediate and generic, then rewriting the stored aviso at the flush.** The push, which is what people read, would
  stay as vague as before, and avisos would gain a second writer and a body that changes after being read.
- **The detail in a new field the apps draw.** Installed apps would keep the vague text until everyone updates. The
  words go where every build already looks.
- **A role in «Te asignaron…».** It is sent at once and never corrected, so a second save would make it false. The
  email that follows names the seat.

## Consequences

- A song change is heard 5 to 10 minutes after the LAST save (the debounce plus one tick) instead of at once. Each save
  slides the window, up to an hour from the first.
- It is lost where the flush drops the notice: the service moved to another day, was unpublished, or passed meanwhile,
  as the email already was. A sweep hosted on Preview that consumes it pushes nobody (gap A2 in `NOTIFICATIONS.md`).
- It is also lost when the sweep has no time left for stage 9 (under 4 s) or the outbox write itself failed at the save:
  the push is best effort there, as key and seat changes already were.
- An approval that changes songs AND brings a first message sends that person two pushes, the message at once and the
  change at the flush, where A12 folded them. It takes a reopened proposal; with no songs before, they still fold.
- An older app shows the first three lines of a long list and then «…»; the first line carries the count.
- Undoing the flush and keeping the words brings the false aviso back.
