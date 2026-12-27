# ADR-0104: A Jóvenes program keeps its order apart from its lines

**Date:** 2026-12-27 · **Status:** Accepted

## Context

Frank, 2026-12-27, looking at a Saturday meeting: «Puedes permitir que cambien el orden de las cosas? Por
ejemplo, los puntos 6 y 7 deberían de ir 6 en el 1 y 7 después de la oración». The welcome and the
announcements are free lines, and a program was always drawn the same way: Alabanza, the fixed parts in their
table's order, then the free lines (ADR-0089). The editor could only swap one free line with another.

Two of the steps on screen are not in the stored `program`: Alabanza is that Saturday's setlist and is never
stored, and a part nobody holds yet has no line until someone is assigned or fills it.

## Decision

- **`ministryEvent.programOrder`**: the steps' names, first to last: `part-<id>` for Alabanza and the fixed parts,
  the line's `_key` for a free one, the same keys the screens already draw them with. Absent means the order the
  code always had, so no meeting changes until somebody moves a step, and nothing is migrated.
- **`app/utils/programOrder.ts` is the one definition.** `orderSteps` draws; a step the order does not name still
  shows (a fixed one after the one that runs before it, a line at the end), and a name with no step is passed
  over. So an order can never hide a step. `jovenesDayEntry` is its one caller for every place that shows a
  meeting, on the web and in the apps' body, and the apps draw the steps as they come: a phone that was never
  updated shows the new order too.
- **Who may move steps is who may edit the program** (W3, W3a). The program PATCH takes `order` beside `program`:
  refs, `part-<id>` or `line-<i>`, the place of a free line in THAT body, because a line just added has no key
  yet. The writer turns them into names. The code's own order is stored as none.
- **Without `order` (an app from before this)** the stored one stays: a removed line leaves it, a new one goes
  before the free line that follows it or last, and the free lines take the places free lines had in the sequence
  the body brings, so moving one past another there is still seen and repeating a save moves nothing. «Mi parte» (W10) and the meeting's own PATCH keep it too.
- **The editors move steps in a list of their own** («Orden del programa»), with a grip or a long press and with
  ↑ ↓ for who cannot drag, above the forms.

## Rejected

- **Sorting the stored `program`.** Alabanza and an empty part are not in it; «Mi parte» appends its line at the
  end when the part had none; and an app from before this sends the parts first, so its next save would undo the
  order.
- **Storing Alabanza and the empty parts as lines** so that everything is in one array. An empty part line would
  read as «stored» to the reminders and to `partViews`, and older apps would draw a second Alabanza with a
  «Quién» on it.
- **A number on each line.** The same two steps have no line to carry it, and two people adding lines would leave
  ties.
- **One long list of forms to drag.** A form is taller than half a phone, so a step would be moved without seeing
  where it lands; and Alabanza and Plática have no form in this editor.
- **A bigger change: letting anyone who reads the meeting move steps.** Nobody asked for it, and the order is the
  encargado's to decide.

## Consequences

- Moving a step mails and pushes nothing: a notice is about people and music (ADR-0089), never the order.
- The month's WhatsApp message lists the parts in the meeting's order; it still leaves the free lines out.
- Rolling back: older code ignores the field and draws the old order; nothing is lost, and the order is back when
  this code is.
- Drawing a meeting without `orderSteps` brings the fixed order back on that one screen.
