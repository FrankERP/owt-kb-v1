# ADR-0113: A set's songs pass beside each other, under a bar that stays

**Date:** 2026-12-30 · **Status:** Accepted

## Context

Frank, 2026-12-30: «Crees que cuando se abra la tarjeta desde el servicio, se puedan mover entre una canción y otra con
un swipe de izquierda a derecha o al revés». A song opened from a service already knew its set (ADR-0102), but the only
way on was «Sigue», at the foot of the words, and there was no way back to the song before.

Sideways is a busy direction on that page: from the left edge it is the system's way back to the service (from anywhere,
on recent iOS), the section menu and a chart in plain text slide inside it, and so does a mix's timeline.

## Decision

- **The page follows the finger and the neighbour comes in beside it**, 16 apart, with no line or shadow: they are two
  sheets of one set, not one over the other. It lands past a third of the page (200 at most) or with a flick, in 320 ms;
  otherwise it goes back in 200.
- **It is the same step as «Sigue».** The song opens in its key in that set, from the top; the click and the autoscroll
  stop, the mix goes on; Back still returns to the service.
- **«‹ 2 de 5 ›» stands between the page's buttons** and does not move with the pages. It is what says that there are
  songs at the sides, and its arrows are the way for whoever does not swipe (a screen reader, a mouse).
- **The finger has an owner before anything moves.** From the left edge it is the system's. On what slides inside the page
  it is that thing's until it reaches its end; on a mix's timeline, always. Before the first song stands the service, so
  that way is left to the system; past the last one the page gives a little and returns.
- **Only from a set.** A song from the Biblioteca, or from a past day's service, has no neighbours, no bar and no swipe.
- **Atril keeps the tap and the pedal.** It has pages and songs, a swipe would not say which one it turns, and on stage a
  brush of the hand must not change the song.
- **Reduced motion**: nothing follows the finger; a clear swipe (60) changes the song with a fade.

On the iPhone the pan is UIKit's (`SongSwipe`).

**Amended 2026-12-31.** Frank, on an iPhone 18 Pro Max: «Se ve bien, pero no se siente nada fluido». Measured in the
simulator with a chart of 68 lines: building the page that comes, as the finger started, held the main thread for some
480 ms, and moving the pages through SwiftUI's `.offset` cost 11 ms a frame. So:

- **The songs beside the one on screen are built before anybody asks for them**, one at a time and only while nothing
  moves, and each a piece at a time: what a screen shows first, then what is farther down (`SongDrawn`). Whole, a long
  page still took some 400 ms. They wait: nothing of them runs, answers the keyboard or is read aloud, and one that is left goes back to its top.
- **The strip of pages is Core Animation's** (`SongStrip`): a drag moves one layer (moving the *view* made UIKit work out every
  safe area inside it, 10 ms a frame; it is told once, when the strip stops, or a button would answer where it stood
  before), and a slide runs outside the app, at
  the finger's own speed when it let go. A finger that catches the pages on their way takes them from where they are seen.
- **A chart's line is drawn in one piece** (`ChordRow`), not as a stack of texts for each word.
- **The app asks for the screen's 120 frames** (`CADisableMinimumFrameDurationOnPhone`), which an iPhone gives no app
  that does not ask.

Android builds the neighbours ahead too, and lets go at the finger's speed.

## Rejected

- **A paged scroll with every song in it.** It gives the slide for free, but builds the whole set, each song with its own
  buttons, and takes the finger from what slides inside the page.
- **SwiftUI's `DragGesture`.** It cannot say no before it starts, so it held the page's own scroll and the way back.
- **Dots, or the neighbour's edge showing.** Dots do not say which song; an edge takes width from the chords.
- **Going round from the last song to the first.** A set has an order.
- **A first-time hint.** The bar already says it, and touching its arrows shows the slide.
