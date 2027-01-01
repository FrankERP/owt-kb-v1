# ADR-0116: Android's widgets are pictures with places to touch over them

**Date:** 2027-01-01 · **Status:** Accepted

## Context

Frank chose how the home screen's widgets look (2027-01-01): «Me gusta mucho el del cartel, pero para el
de "Tus fechas" me gustaría usar el diseño del Fader». A day is a block of its colour that reaches the
edge, in the app's letters, and a date stands higher the nearer it is.

A widget lives in the launcher's process, which only takes `RemoteViews`: a short list of views, set from
far away. The first «Tu próximo servicio» was made of its `TextView`s, in the phone's own letters.

## Decision

- **Each widget is drawn as a picture** (`WidgetPictures.kt`) on a `Canvas`, with the three faces of
  `res/font`, at the size in dp the launcher names and the phone's density.
- **Light and dark travel together** (`RemoteViews.setIcon` with its night icon, Android 12, our minimum):
  the system shows the phone's one, also with the app closed. One answer holds every size the launcher
  names, so a turned phone needs nothing from the app either.
- **Over the picture stand transparent places to touch**, set in dp from the same numbers that drew it.
  Each has its own sentence for TalkBack and its own `PendingIntent`, told apart by its `identifier`.
- **The pictures weigh 1.2 screens at most** (`PictureBudget`). Android refuses 1.5. The size that shows
  now stays whole, and the others give way, down to half; on a foldable it is the folded one.
- **They are drawn off the app's one worker**, one refresh at a time: that worker also opens the app, and a launch must not
  wait for pictures.
- **The phone's letter size counts**, because a picture does not grow by itself: up to 130 %, on what is
  small to read.

## Rejected

**`RemoteViews` text.** A font in a layout is resolved by the launcher, which may or may not load another
app's; nothing tells us which, and the looks Frank chose are mostly letters. The space over a fader
cannot be computed there, nor the light of a block cut by the day's share of the scale.

**Jetpack Glance.** It writes the same `RemoteViews` with the same limits, and is one more dependency.

**Two `ImageView`s, shown or hidden by a `-night` layout.** It works too; `setIcon` is the platform's own
way to say it, with one view.

**A request code for each tap.** A number made from a path may collide, and then a song opens another
one. The identifier is the path itself.

## Consequences

- A widget says what its places to touch say: whatever is drawn and matters needs its words there.
- A change of letter size or of display size shows at the next redraw, half an hour at most with the app
  closed.
- The looks are tested as data: every word's ink, at every size, inside the card and on nothing else
  (`HomeWidgetsTest`).
- The pictures the launcher shows while choosing are files cut from CI's screens 153 and 154.
