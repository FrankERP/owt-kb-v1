# ADR-0102: Atril is a reading mode over the whole set

**Date:** 2026-12-26 · **Status:** Accepted

## Context

A song's page put the first chord under the cover, the mixes and four rows of controls. On a stand it had to
be scrolled by hand, and reaching the next song of the set took three taps. Frank asked for the four design
packages (2026-12-26: «Haz todas»); this is the first one, «La canción».

## Decision

- **The words come first** on a song's page, on the three apps. The mixes follow; play stands in the hero.
- **One row of controls** over a chart: − key + with the capo under it, and «Atril». The letter size and the
  chords' switch, set once per person, fold into «Aa».
- **Only the chords move** when the key changes, each a short step in the direction of the change.
- **«Sigue: Casa de luz · G»** closes a song opened from a set.
- **Atril** covers the screen with one song in large letters.
  - A tap on the right two thirds, or a pedal, turns the page; on the left third, goes back. A page starts on
    a whole line. After the last page comes the next song.
  - The set is read when Atril opens, not song by song.
  - The screen stays on. The web now also keeps it on wherever a song's words are open.
- The set a song was opened from lives on the device (the tab's `sessionStorage`, the app's own navigation).
  A song counts as that set's only with the same key, so one opened from the Biblioteca has no «Sigue».

## Rejected

- **A shorter page header alone.** The rows of controls took more room than the cover.
- **Hiding the bars while scrolling.** Still scrolling, with both hands busy.
- **Autoscroll as the live mode.** The band repeats a chorus and the page does not know. It stays for
  practising alone.
- **The set in the address** (`?set=`). It would need a read that checks the service is published for every
  link, for something only the person who opened the set needs.
- **A blur or a fade over the chart when the key changes.** On small letters it reads as a fault.

## Consequences

- `CueDialog` has a third mode, `page`: full screen, its own head, no backdrop.
- Pedals are keyboards. Any new shortcut on the song's page must leave the page, arrow, Space and Enter keys
  to Atril while it is open.

## Amended 2026-12-27: a menu that also jumps

Frank asked for a sliding menu over the song's sections, the autoscroll out of the way («puede ser una opción
secundaria») and, from two samples, chose «Con saltos». On the three apps:

- **One menu stays on top** while the page moves, with only the sections the song has, and marks the one being read.
- **«Letra» says the part** being read («Letra | Coro (2)») and, once there, opens the list of them with their first
  words. A chorus that comes back carries its number.
- **«Atril» stands in the head, beside «Aa»**, and the autoscroll is a row inside «Aa».

Rejected: **a second row of chips** with Verso, Coro and Puente. A long song has ten, they would not fit on a phone,
and the row would cover a line of the words. **Jumping to a chorus straight from another section**: the same tab would
then do two things with one tap.
