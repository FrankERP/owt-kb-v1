# ADR-0114: A page is drawn again only for its own change

**Date:** 2026-12-31 · **Status:** Accepted

## Context

Frank, 2026-12-31, on an iPhone 18 Pro Max: «no se siente nada fluido», and it was «en toda la app». The Release build
was walked by itself over a month of invented services and 170 songs, on a simulator, counting the main thread's own CPU
time in each turn of its loop. The build before the redesign (`32127c06`) gave the same numbers, so the redesign was not
the cause. What was:

- **A tap on the tab bar built every tab already opened again**, in the very frame the new one had to appear: `MainTabs`
  hands each one closures, and SwiftUI cannot tell that a closure is the same, so each looked changed.
- **The Biblioteca was some twenty lazy lists, one for each letter**, and each worked out what it shows again on every
  frame of a scroll.
- **The Calendario built three months of cards in one piece** before it showed the first.
- **Every picture was written again each time its page came back**, and drawn again with all that was under it.
- **Each row of a list paid for a pointer's highlight**, on a phone, which has no pointer.

The 60 frames a second that iOS holds an app to by default were the other half, and the song page's swipe; both went in
with PR #396.

## Decision

- What `MainTabs` hands down says itself whether it changed: `TabPage`, `MinistrySwitch`, `NoticesBell` and `PageTools`
  are `Equatable` and leave their closures out, since each one always does the same thing (`RootView.swift`,
  `PageToolsViews.swift`).
- The Biblioteca is one `LazyVStack` for all its letters, and its order folds each title once, not at each comparison.
- The Calendario's agenda goes through `Gradually` (`Entrances.swift`): the first four cards at once (ten on an iPad), the rest in the
  frames behind them. Each month says its whole count from the first one.
- The day of the weekend on Inicio's card is `NextServiceChoice`, read by its own column alone.
- `RemoteImage` writes a picture only when it is another, and does not build the placeholder behind a kept picture that
  hides it.
- `HoverFeel` leaves the highlight out on an iPhone.

Main thread, in milliseconds, before and after. Both builds took turns on the same machine, a shared virtual M1 several
times slower than a phone, so only the two columns against each other mean something:

| Step | Whole step | Longest freeze |
|---|---|---|
| Going back to a tab | 165 → 74 | 110 → 41 |
| Inicio for the first time | 287 → 141 | 201 → 85 |
| Biblioteca for the first time | 1,055 → 805 | 449 → 295 |
| Admin for the first time | 570 → 424 | 405 → 290 |
| Calendario for the first time | 888 → 933 | 383 → 310 |
| Another day on Inicio's card | 222 → 177 | 98 → 58 |
| Opening a service | 313 → 278 | 163 → 142 |
| A fling in the Biblioteca | 631 → 521 | 32 → 31 |

The Calendario does the same work in more, shorter pieces, which is the point of `Gradually`. Scrolling Inicio, a service
and the Calendario was light already and stayed as it was.

## Rejected

- **Changing how anything looks.** The pictures compared before and after are the same.
- **Lazy stacks in Inicio and the Calendario.** The first visit was as quick, but each card was then built under the moving
  finger: Inicio went from half a dropped frame in each fling to almost three, the Calendario from none to one and a half.
  They hold some twenty cards; the Biblioteca holds hundreds of rows, and there a lazy list is the cheaper one.
- **A card's shadow thrown by its shape instead of by the whole view.** The usual advice, and it was tried and measured: no
  gain in a scroll, and changing the day on Inicio cost a third more, because a card that changes height has its shape
  drawn again on every frame.
- **`EquatableView` everywhere.** A comparison that leaves out something that did change shows old data. Only what crosses
  from `MainTabs` to a whole tab wears it, where one tap was multiplied by every tab opened.
- **Trusting two runs on two machines.** GitHub's runners differ by about two to one, and a quiet one looked like a great
  gain.

## Consequences

- A new input of a tab goes in `TabPage`'s `==`, or the tab will not follow it. A closure handed down there must keep
  doing the same thing for the life of the app.
- What scrolls to a card of the agenda has to wait until it is built, a few frames after the page appears. Nothing does
  today.
- A simulator says how much work there is, not how it feels: the phone is the judge.
