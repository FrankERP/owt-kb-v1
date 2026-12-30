# ADR-0111: A day is a solid block with its light, and Inicio shows one service at a time

**Date:** 2026-12-29 · **Status:** Accepted · **Amends:** ADR-0059 (the rail), ADR-0067 (the calendar's marks), ADR-0071 (the key as a block), ADR-0088 (the next service's card)

## Context

Frank asked for «una app premium» with more colour (2026-12-28: «Me gustaría incluir más colores en
toda la app», «no quiero que todo parezca AI slop y del mismo color», «que piensen principalmente en
la app de iOS»). Four rounds of samples on the real iOS app followed. On 2026-12-29 he chose the
mix of two of them, «Bloque con luz»: «Creo que me gusta más la opción 1». In the same message:
«me gusta mucho que cuando hay servicio sábado y domingo, haya una forma sencilla de cambiar entre
ver cómo tarjeta principal ya sea el sábado o el domingo, porque verlos los dos al mismo tiempo se
me hace muy apretado».

The page was a dark navy, so every colour on it sat on a hue. A day owned a 3 px rail and a thin band
(ADR-0059, ADR-0088) in amber, cyan-blue or violet: amber also meant «falta», and the Sunday's blue
sat one step from the cyan of a button.

## Decision

The same four rules on the web, iOS and Android.

- **The page is almost black and carries no hue.** `9 11 15` in dark, `245 246 248` in light; cards
  `20 24 31` and white. Every colour on it is therefore a role (`app/brand.css`, `BS` in
  `native/ios/Backstage/Views/Theme.swift`, `Theme.kt` on Android).
- **A day is a solid block, and the block throws light.** The head of a date leaf and the band of
  a service's page are filled with the day's colour (coral the Saturday, blue the Sunday, orchid a
  special service; yellow a Jóvenes meeting, mint an Oasis Kids Sunday), the same value in both
  themes, with one dark ink on it (`onDay`, 5.1:1 or more). The card under it is lit from that
  corner by a radial light that dies out in 290 pt (`DayLight`, `CardSurface`). No rail on any
  edge, for a day or for anything else: a warning is a soft wash of its own colour, an unsaved or
  clashing card takes its colour on its whole edge.
- **One colour, one job.** Cyan: what is touched and where you are. Green: «tú». Amber:
  something is missing. Red: what a tap takes away. Orange: «no puedo». Rose: the musical key,
  a solid block where the song is the protagonist. Sky: a chord. Lime: the tempo. Lilac, teal
  and sand: voices, band and booth. Nothing is told by colour alone: a block has its weekday
  written on it, and the calendar's marks differ in shape (round for Alabanza, square for
  another ministry, a short bar for «te toca»).
- **Inicio shows one service at a time.** When the next service is a Saturday with its Sunday the
  day after, both take turns on the one big card and two tabs above it change between them («SÁB 2»,
  «DOM 3», with «Tú» on the day the reader serves). It opens on the reader's day; with both or
  neither, on the nearest. The other day leaves «Después» (`HomeHead`, `HomePick`, `WeekendTabs`;
  the same logic and tests on the three platforms). A special service before the weekend is the
  next one, alone as before.
- **«Quién ya lo vio» counts what was looked at.** The day the card opens on by itself counts as
  opened at once, as the next service always did. The other day counts only after 4 seconds on it
  or a touch inside it (`HomeHead.seenAfter`, `recordsServiceOpen(_:after:)`).

## Rejected

- **Both days whole, one under the other.** What Inicio did. Frank: «verlos los dos al mismo
  tiempo se me hace muy apretado».
- **Counting the other day as seen the moment its tab is touched.** Changing day to look is not
  having read it, and an admin reads «Quién ya lo vio» to decide whom to remind.
- **Keeping the navy page and adding colours to it.** Rounds 1 and 2: on a hued page a new colour
  is one more tint, and no pair kept 4.5:1 in both themes without muddying one of them.
- **A stronger rail instead of a block.** Round 3, «Cartelera». A rail tells the day only to
  someone who already knows the code; a block has room for the weekday in words.
- **Light from the top of the screen and a coloured Roles del mes.** Frank on round 2: without the
  light from above, and less colour in the month. A month of cards takes 62 % of the light.

## Consequences

- A day's colour may not be reused for a state, and amber may not mean Saturday again: the two
  would be told apart only by where they sit.
- The block's value is the same in light, so its words are always `onDay`, never the page's ink.
- A new ministry or kind of service needs a fill, a glow and a shape of its own before it ships.
- Undoing the 4 seconds makes every reader who glances at the other day a «visto» on it.
- The tabs' choice lives while the app stays open and is not saved: after a restart Inicio opens
  on the reader's day again.
