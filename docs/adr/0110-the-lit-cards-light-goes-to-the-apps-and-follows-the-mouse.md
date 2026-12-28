# ADR-0110: The lit card's light goes to the apps and, on a computer, follows the mouse

**Date:** 2026-12-28 · **Status:** Accepted · **Amends:** ADR-0086 and ADR-0088 (the lit card's two sites and its «once, then rests»)

## Context

Frank sent the cover of a post with ten named transitions (2026-12-28): «Quiero usar estas
animaciones», and one of them is the spotlight border: a light along a card's edge, following the
cursor. The app already had a light along an edge, the lit card, as the fifth place of the beam's
closed list (`docs/MOTION.md`): one pass around the NEXT service on Inicio and the NEXT meeting on
Jóvenes, on the web only, and then nothing.

The list is closed because the light says something: «this is the one that comes next». As the post
draws it, every card lights under the cursor, and then none of them says anything.

## Decision

- **The sites stay two.** The same two cards, one on each screen, on the three platforms. The web's
  guard is `litCard.test.ts`, the iPhone's `MotionTests`, Android's `GrammarTest`.
- **The iPhone and Android give the same pass**: 0.9 s, 0.48 s after the card, once per card while the
  app stays open (`litOnce`). It draws the card's own hairline and takes no touch.
- **On a computer the light then follows the mouse** along the edge of those two cards
  (`ui/LitFollow`): a round spot under the card, moved by its `transform`, seen only through the
  wrapper's 1 px gap. It comes in over 200 ms and leaves in 120.
- **A finger moves nothing.** It covers the edge it would light and it is there to scroll.
- **Under reduced motion there is no light**, neither the pass nor the one that follows.

## Rejected

**The light on every card that has a hover.** It is what the post shows. With four cards on Inicio,
the light would be wherever the mouse happens to be and would stop meaning «next».

**A third lit card** (the Calendario's day, the song in the player). Nothing there is «the next one».

**Following the finger, or the phone's tilt.** The first fights the scroll; the second asks for a
permission and moves the screen of someone standing still.

**A gradient whose position moves** (`background-position`, `--x`/`--y` in a `radial-gradient`). It
paints the whole card on every frame. The spot is one layer and only its transform changes.

## Consequences

- Another lit site is still an ADR first, now on three platforms.
- The light on the iPhone and Android depends on what the app remembers since it opened: it is not
  stored, so closing the app brings it back once.
- Undoing the part that follows means removing `LitFollow` and its rule in `brand.css`; the pass does
  not depend on either.
