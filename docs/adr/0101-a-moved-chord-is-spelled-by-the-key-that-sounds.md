# ADR-0101: A moved chord is spelled by the key that sounds

**Date:** 2026-12-26 · **Status:** Accepted

## Context

Transposing named every pitch from one list (`DISPLAY_NOTES`): one spelling per pitch, whatever the key. A
song in E then read `Abm` where any musician writes `G♯m`, and a song in A♭ read `C#`. The same list was
copied to the iPhone and Android, so the three apps were wrong in the same way. The apps also showed `Bb`
where the web shows `B♭` (Frank, 2026-10-22: «Prefiero B♭»; the four design packages, 2026-12-26: «Haz
todas»).

## Decision

- `transposeChord` takes the key that sounds and names each chord by what it does in it:
  - the root by its degree in the major scale (a minor key reads in its relative major). Chromatic degrees as
    a chart writes them: ♭III, ♭VI, ♭VII, ♯I, ♯IV. A diminished chord is always the raised note it leads from.
  - the bass by the chord above it: the third of A is C♯ in every key. A bass that is no chord note takes
    its place in the key.
  - never a double accidental, and never `C♭ F♭ E♯ B♯` for a note outside the scale.
- A key moved by the dial takes the name with fewer accidentals: `Db` for major, `C#m` for minor. The two ties
  keep the app's usual names, `F#` and `Ebm`. The leaders' key menu offers the same names.
- Nothing moves, nothing is renamed: a chart at rest keeps what its author typed.
- Stored keys are not migrated. They are compared by pitch (`rootIndex`, `sameKey`), so `C#` and `Db` are one
  key everywhere.
- `formatKey` and `formatChord` put the real ♭ and ♯ on screen; the apps have the same two functions
  (`Transpose.shown`, `shownChord`) and `spoken` for the screen reader.
- Chords wear the brand's body face. Fixed width stays only for plain-text charts, which place their chords
  with spaces.

One table in the web's, Android's and the iPhone's tests: G moved to the eleven other keys.

## Rejected

- **Two lists, flats and sharps, chosen by key.** What most apps do, and simpler. It writes `C♯/F` for the V in
  first inversion in F♯ and `A/D♭` in F, both common in this catalogue's kind of song.
- **Keeping the author's letters and moving them by the interval of the two keys.** Exact when the chart was
  typed well, and it carries a wrong spelling to every key when it was not.
- **Only swapping `b` for `♭`.** `A♭m` in E is still wrong.

## Consequences

- `transposeChord` without a key falls back to the old list. A new caller must pass the key.
- Three copies of one rule. A change goes to the three, and the shared table is what catches a copy left behind.
