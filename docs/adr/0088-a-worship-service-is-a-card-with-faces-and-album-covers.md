# ADR-0088: A worship service is a card, with faces and album covers

**Date:** 2026-11-12 · **Status:** Accepted, amended by [ADR-0111](0111-a-day-is-a-solid-block-with-its-light-and-inicio-shows-one-service.md) (2026-12-29: on a weekend with two services Inicio shows one at a time, changed by two tabs; the card's day is a solid block with its light, not a band and a rail) · **Amends:** ADR-0070 (the frameless sheet), ADR-0059 (where the day's colour may sit), ADR-0086 (the lit card's one site)

## Context

ADR-0070 (2026-10-23) took every frame off the member's worship screens: Inicio became a title, a
lede and a run sheet on the page; the other services, the Calendario's agenda and `/me` became
hairline rows. ADR-0086 kept that for worship when it gave Jóvenes cards, on the argument that
worship shows ONE thing per screen.

Frank, the day he approved the Jóvenes cards (2026-11-12): «Me gustaría un rediseño también para
la parte de la alabanza. Creo que el problema de que es puro texto también aplica ahí y se ve un
poco plano el diseño al intentar hacerlo simple. Me gustaría hacer uso de más diseño visual con
elementos, gráficos y animaciones».

Looking at the screens with that in mind, the argument of ADR-0086 did not hold:

- **Inicio is not one thing.** It is the next service and one to three more under «Después», each
  a line of grey text between two hairlines. `/me` is the same list for one person, and the
  agenda is every service of two months as rows that spell the whole team out («Lead Lia, Jaime ·
  Keys Mely · Drums Iker · EG Frank · EG Poncho · AG Omar · 5 canciones»).
- **Everything was a word.** The date, the seat, who leads, what is played. The app already had
  faces and did not show them on these screens: 31 of 45 members have a photo (measured on
  production, 2026-11-12). Songs had no picture at all.
- **Mid-week the next service has a team and no songs** (the weekend's roles are published before
  its setlists). The frameless sheet then opened straight on «Equipo», a list of names.

## Decision

**A worship service is one object with an edge**, drawn with the pieces ADR-0086 made for a
meeting, on the three screens a member sees services on. No read or write path changes: the song
schema gains one optional image (`post.albumArt`) and the three service reads project its URL
(`cover`).

- **The next service is a framed card** (`DayCard` with `hero`, on `.brand-surface`): the date as a
  calendar leaf (`DateTile`, large), the day as an uppercase display title, the clock, the
  countdown and «Tú · EG» as chips, the one «Ensayar el setlist», then the sheet's body. `framed`
  is `hero && identity`: a host that already names the service (the Calendario's day sheet on a
  day with one service, an open «Después» card) gets the body alone, with no second frame. The
  one exception is a day with two or more services: the day sheet draws each as a whole framed
  card, head included, because the clock in the head is what tells two same-day sets apart.
  Whatever the host, an open body still says «Diriges: …» to the member who leads a song and
  gives an admin «Mensajes»; only «Ensayar el setlist» is the hero's alone.
- **Every other service is a folded card** (`DayCardDisclosure`; `AgendaView`'s rows): leaf, title,
  clock, chips, and `ServiceFacts` — who leads as faces beside their names, the set as its songs'
  pictures beside the count, or «Setlist pendiente» — said only of a service still to come (a
  past one with no songs stored has nothing pending), and in the row's `aria-label` too. The
  whole team is one tap away; the agenda's full sentence stays in the row's `aria-label`.
- **People are photos** (`app/components/service/Face.tsx`, `FaceStack`): the circle
  `TeamSections` already drew, lifted out. A closed section shows its people overlapped; on the
  card a band or booth face wears its seat's glyph (`SeatIcon`: microphone, keys, drum, guitar,
  sliders), and each section header has its glyph on a tile.
- **Songs have a picture: their album's cover** (`SongCover`, `app/utils/songCover.ts`). It is
  stored on the song (`albumArt`, a Sanity image; `SONG_COVER_GROQ` projects its URL and
  `songCoverUrl` sizes it to a 160 px square and always asks for a JPEG, `fm=jpg` — the Studio
  field takes whatever an editor drags in, and a WebP or AVIF does not decode in the iOS app's
  web view, the rule `avatarSrc` follows), with the song's
  place in the set on its corner. A song without one gets a neutral tile, never a stand-in. An
  editor replaces a cover in the Studio. A medley is a tinted panel labelled «Medley · N canciones
  seguidas» instead of a spine and a «+».
- **The day's colour is the rail and the leaf's band, nothing else** (`SERVICE_TONE`,
  `app/utils/serviceToneStyle.ts`: Saturday amber, Sunday cyan, a special the info blue — the hues
  `TONE_RAIL` already had, spelled as the `AudienceTone` a `DateTile` reads). This widens
  ADR-0059's «only on its rail» by one small part, the leaf's weekday band, and keeps its reason:
  the head's wash is neutral ink, never the hue. Keys stay ink (ADR-0071), «tú» stays the one
  green, cyan stays on what can be pressed.
- **Motion uses what exists**: the route reveal's stagger per card, `rail-draw` on each rail,
  `Collapse` for the fold (the facts close as the body opens), `scale-in` staggered on faces and
  covers, `NumberRoll` on the countdown. **The lit pass gets a second site**: Inicio's next
  service (`<DayCard … lit />`, one host, `app/(client)/page.tsx`). It is never a second lit card
  on one screen: the other site is `/jovenes`. `litCard.test.ts` pins both sites and the one host.
- **Inicio's greeting keeps the title and gives its facts to the card** when the member's own next
  service IS the card under it (`greetingService`): «Te toca el sábado» above a card that says
  «EG · 18:00 · en 3 días» in chips no longer says it twice.
- **`/me`'s «Tu cuenta» rows carry a glyph on a tile** (`AccountRowBody`'s `icon`), and «Después»
  there is the same card stack as Inicio's.

## Rejected

- **Keeping the sheet and adding icons to the text.** That is decoration on a list; the complaint
  is that services are not objects. An icon beside «Lead Lia, Jaime · Keys Mely…» is still that
  sentence.
- **The Jóvenes `PersonAvatar` for worship faces.** It is initials only by design: a meeting's
  people reach the page through one security-bounded reader that carries no photos (ADR-0081,
  ADR-0086 «Rejected»). Worship's reads already carry `photos`, and a photo needs `onError`
  state, which would make `PersonAvatar` a client component for a screen that has no use for it.
- **The still of the song's YouTube video as its picture.** It was the first version, because it
  needed no data: 126 of 148 songs carry a link and `i.ytimg.com` was already an allowed host.
  Frank on the screenshots (2026-11-12): «Me gustaría más bien poner la imagen del álbum de la
  canción». A still is a 16:9 frame with the lyric video's title painted on it; cropped square it
  reads as a clipping, and an album's cover is the picture people already know the song by.
- **The video still as a fallback for a song with no cover.** A set would be half covers and half
  clippings, which is the look that was just rejected. One neutral tile is quieter than a second
  style of picture.
- **Storing a link to the cover on a music service's CDN** instead of the image. The link can rot
  without anyone noticing, the host would have to be allowed in `next.config.mjs`, and nobody
  could fix a wrong cover without knowing where the next URL comes from. A Sanity image is
  replaced by dragging another one onto the field.
- **Overlapped song pictures** (a stack, like the faces). Three busy covers on top of each other
  read as a smudge; side by side at 28 px they read as a set. Built, looked at, replaced.
- **The day's hue as a wash behind the card's head.** Built and looked at: behind a Saturday it is
  a beige band in light and a brown one in dark — the «warning» reading ADR-0059 removed.
- **Lighting every card, or the folded ones on hover.** One pass on one card is what makes the eye
  land on «next»; a list of passes is noise (ADR-0086's own rule for its list).
- **Moving `DateTile` and friends to `app/components/ui/` in this change.** They are generic now
  that two ministries draw with them, but the Jóvenes change that created them was landing on
  `main` the same day; moving files under an open PR buys a conflict for no behaviour. It is a
  follow-up, and `app/components/service/` holds only what worship added.
- **Redrawing Biblioteca and the song page in the same pass.** Different screens with a different
  problem (a 148-row index, a reader); proposed to Frank as a second part — see «Part 2» below.

## Consequences

- ADR-0070's type scale, small-caps rule and greeting stand; its «no frame» does not, on the three
  screens above. `/admin`, Servicios and the planner are untouched (`MonthGenerator`'s preview
  still renders the plain `DayCard`, which keeps its old header).
- The plain (non-`sheet`) `DayCard` no longer has a two-column `wide` rendering: its only `wide`
  caller was the hero, which is a sheet. `layout="wide"` now means the framed card's body.
- A song's cover is DATA someone has to supply, and its source is **MultiTracks first**. The
  first load (2026-11-12, 03:29Z) matched the catalog against Deezer's public search: 138 of 148
  songs. Frank, the same day, on seeing them: «si puedes hacer que la fuente principal de las
  imágenes sea multitracks.com, estaría mejor». In practice MultiTracks lists the Spanish release of a
  translated song, where Deezer's search had answered with the English album for many. The list is now all 148 songs: 127 take the
  cover MultiTracks shows for their album (82 images, 568 px, the largest it serves; the app draws
  them at 160 px), the Spanish release when there is one; the 21 MultiTracks does not carry
  (Conquistando Fronteras, Caminodevida, most of En Espíritu y En Verdad, a few carols) keep the
  Deezer cover. Every image is a Sanity image asset, and the song → asset links are written by
  `scripts/set-album-art.mjs` from `scripts/data/album-art-2026-11-12.json` (dry-run by default,
  `--apply` with Frank's consent). The loader gives a cover to a song that has none and CHANGES
  one only when the row names the exact asset the song has now (`replaces`, the cover the first
  load wrote): a cover an editor chose in the Studio is never replaced
  (`scripts/lib/album-art-plan.mjs`, pinned by its test). It is a script and not a connector patch
  because the connector validates against the deployed schema, which does not know `albumArt`
  until this change's schema is deployed. A song with no cover draws the neutral tile. A new song has no cover until an
  editor uploads one, in the Studio or in /admin › Canciones (the «Portada» field of `SongForm withCover`,
  2026-12-10: the song is saved first, then the image goes to `POST /api/content/posts/[id]/cover`, `songCoverCommit.ts`).
  Since the same day a new song also looks its own cover up (Frank: «Quiero que cada que se agregue
  una canción se busque su imagen automáticamente»): `createSong` schedules `songCoverLookup.ts` in
  `after()`, so /admin, the iPhone and the chat's `create_song` all get it and none waits for it.
  MultiTracks is asked first (Frank, 2026-12-11: «MultiTracks primero»), because the covers chosen by
  hand came from there: it has no public API, so the lookup reads its song search page
  (`/songs/?s=<title> <artist>`, the list a visitor sees) and takes the album id from each row's
  picture, then downloads `…/images/albums/568/<id>.jpg` (520 if not). That page can change without
  notice; when its rows stop parsing, or the site errors, Deezer's public search answers instead. Both
  search by the Spanish part of the title first and then the English one, and a hit counts only when
  it is the same title (a «(En Vivo)» aside) by one of the song's artists; no match leaves no cover. The
  image is stored with `setIfMissing` after a fresh read (`setSongCoverIfMissing`), so a cover a
  person picked, even one that lands while the lookup runs, is never replaced (if it lands between
  that read and the write, the downloaded image stays as an unused asset). At most two MultiTracks and three Deezer
  searches inside 40 s in all, a download only from MultiTracks' or Deezer's image hosts with no
  redirect, 5 MB at most. A cover found moves the
  song's revision once, so an edit pinned to the revision read just before it gets the usual 409 and
  re-reads. Skipped inside a verification run. An image that fails to load falls back to the neutral tile
  (`onError`); the picture is `alt=""` decoration and nothing else on the row depends on it.
- `songSaveCommit` writes a song by `set`/`unset` of the fields it edits, so a save from the app
  or the chat keeps `albumArt`. A future writer that replaces the whole document would drop it.
- A folded card no longer says who plays what in words; that is one tap away. If that proves to
  be what people opened the agenda for, the change is in `ServiceFacts` alone, which all three
  screens share.
- The weekend's standing hour now shows on a folded card (18:00, 11:00), by the feed's one rule
  (`serviceStartTime`); before, only a special carried its clock there.
- Undoing the second `data-lit` site means removing `lit` from Inicio's hero and the site from
  `litCard.test.ts`, not editing the guard to pass.

## Part 2 (2026-11-17): the Biblioteca and the song page wear the same covers

Frank, on the before/after of both screens: «Me encanta». The cover a song wears on a service
card is now the picture it wears everywhere a member meets it. No write path changed; four more
reads project `cover`: the Biblioteca's catalogue, the song page and `/api/song/[id]` for the sheet
(`POST_COVER_GROQ`, the same field read from the song document itself), and the song page's
history query for the songs each past set held (`SONG_COVER_GROQ`).

- **A Biblioteca row leads with the cover** (`LibraryRow`, `SongCover` at 52 px). The key moved
  to the right edge, still in the display face and the key's own colour (ADR-0071), still one
  column down the page with the BPM under it. The first theme shows from `md` only: on a phone
  the cover took its width.
- **A shelf above the list** (`LibraryShelf`, «Recién agregadas»): the eight songs that joined
  the catalogue last (`recentSongs`, by `_createdAt`), as covers that scroll sideways. Only while
  nothing filters. The list is for a song whose name you know; the shelf is for one you don't.
- **The song page's hero has the cover** (`SongHeroCover`, 124 px, 208 px from `md`) and a faint
  blurred wash of the same image behind the title (10 % in light, 30 % in dark, masked out toward
  the bottom). While one of that song's tracks plays, the cover carries the app's `Equalizer`.
  Section titles carry a glyph on a tile, and «Última vez tocada» is a card per service with the
  day's `DateTile` and the covers of the songs it shared the set with.
- **The song sheet shows the cover beside its artist line** (`SongCover size="lg"`, 76 px) when
  the song has one (a stored cover that fails to load falls back to `SongCover`'s neutral tile,
  so the line does not jump; the song page's cover removes itself instead). The key, tempo and compás pills keep the sheet's full width under it: beside
  the cover they wrapped to three rows on a 320 px phone (built, looked at, moved).
- **Three named sizes, never a free number** (`COVER_SIZE`: tile 160, shelf 400, hero 640 — each
  the drawn side at 3×). Every distinct `w`/`h` is a distinct image the CDN renders and a phone
  caches. The sheet reuses `shelf` rather than adding a fourth for its 76 px. The MultiTracks
  images are 568 px, so `hero` asks the CDN to enlarge those by an eighth; at 208 CSS px that is
  not visible, and an editor's larger cover is served at its full 640.
- **The letter rail centres by `top`, not a transform.** `top: 50vh` plus `-translate-y-1/2`
  moved the box after sticky had placed it, so at the top of the page the rail rose half its
  height over «Filtros» and, with the shelf there, over the covers. Half the rail's height now
  lives in `top`, and sticky keeps it inside the list. The height is MEASURED (`ResizeObserver`),
  with `RAIL_STEP_PX` × letters as the first paint's estimate: the app's text zoom makes the
  letters taller, and a rail centred on the estimate hung its last letters under the tab bar.
- **Both loading skeletons carry the new shapes** (the song page's cover, the Biblioteca's shelf
  and cover rows), so the page that replaces them does not jump.

Rejected in this part:

- **A grid of covers instead of the list.** 148 squares cannot be scanned by key, and the key is
  what a musician looks for first; the title would have to truncate under a 100 px tile. The list
  stays the index, and the shelf is the one picture-first surface.
- **The shelf during a search.** Somebody typing is looking for one song; eight other songs above
  the results would be in the way.
- **A neutral tile in the sheet or the song hero for a song with no cover.** In a list the tile
  keeps the rows aligned. Beside a title it is an empty square that says something is missing;
  the sheet and the hero simply fall back to their text.
- **The cover's dominant colour as the hero's background.** It would be a hue per song on a page
  where every hue already means something (cyan presses, rose is the key). A faint blurred wash
  of the image itself gives each page its own air without minting a colour.
- **`SwipeStrip` for the shelf.** It pages a strip that fits the width; the shelf is longer than
  the width on purpose, so the half cover at the edge says «there is more». Native overflow scroll
  with snap points does that with no script.
