# ADR-0115: The widgets are a poster and a desk of faders, drawn from a file

**Date:** 2027-01-01 · **Status:** Accepted (written, switched off: `native/ios/WIDGET.md`)

## Context

The iPhone had one small widget written and switched off: the next service in small grey words. Frank, 2027-01-01: «Quiero que
también tengamos widgets», and of the designs he was shown, «Me gusta mucho el del cartel, pero para el de "Tus fechas" me
gustaría usar el diseño del Fader». A widget is looked at for a second from an arm's length, runs outside the app, and the
system decides when it may run again.

## Decision

- **Three widgets**, in one extension: «Tu próximo servicio», «Setlist» and «Tus fechas».
- **Cartel for a service.** The day is ADR-0111's solid block, as big as it can be and up to the widget's own edge, so the
  colour and the number say which day it is before anything is read. The rest is its light on the card, the words and «Tú».
- **Fader for the dates.** Each date stands on a track, the higher the nearer, with today on the top line and a line for each
  week. A list says the dates; this also says how far apart they are, in the one object everybody in the team knows. The
  scale covers three weeks at least and stretches for dates farther away.
- **On a weekend with two services the Setlist shows one**, changed by SÁB and DOM in place: Inicio's own rule (`HomeHead`),
  which Frank chose because two at once «se me hace muy apretado». The choice lasts the day it is made, as on Inicio, so a look at
  Sunday's songs on a Thursday does not hide Saturday's on Saturday.
- **They read a file and not the server** (`NextServicePlan`, in the App Group). The app works out the words when it reads the
  services. So a widget holds no session, makes no request on a locked phone, and goes empty the moment the person signs out.
- **The file is a list of what is drawn and nothing more**: the person's own published services and the songs the Setlist can
  come to show. Never a name, a note or a message, since a Home Screen is seen by whoever is beside it. A test pins its fields.
- **What they draw is apart from the extension** (`Widget/Drawing`), compiled into the unit tests as well. So CI draws every
  size from the real code while the extension is off, and the app that ships carries none of it.

## Rejected

- **A counter of what waits for an admin** (proposals, availability). It would be read hours late and say «3» when there are
  none: a number that asks for action must be right, and the push and the bell already say it at once.
- **Covers in the Setlist.** They are remote pictures: the widget would have to fetch them, or the app keep a second copy of
  each. The key and the order are what a musician looks for.
- **Both days of a weekend side by side.** Half the songs of each, and Frank had already turned it down on Inicio.
- **A session in the widget, reading by itself.** Two processes would refresh one token family, and a reused refresh token ends
  the session (ADR-0091). The price: a change made while the app is closed shows when it is next opened, and after 14 days
  without opening it they say «Abre Backstage» instead of something old.
- **Compiling `Theme.swift` into the widget.** It draws the whole app and brings half of it along. The colours are written twice
  and a test keeps them equal.
- **The system's tabs, or any motion between days.** A widget has neither a control for it nor a promise of when it is redrawn.

## Consequences

- A new word, field or size goes through `NextServicePlan`; a change to what the file means raises `currentVersion`, and an
  older file then reads as nothing until the app is opened.
- A colour changed in `BS` has to be changed in `WidgetPaint`; the test says which.
- A simulator's picture imitates the tint, StandBy and the Lock Screen. They have to be seen on a phone once the switch is on.
