# Backstage for iPhone, iPad and Mac (SwiftUI)

The native app over `/api/app/v1/*` (plan: Frank's «apps nativas» doc; sign-in:
[ADR-0091](../../docs/adr/0091-native-apps-sign-in-through-their-own-first-party-oauth-door.md),
runbook: [`docs/MOBILE.md`](../../docs/MOBILE.md)). iOS/iPadOS 17.4+ (iPhone XS/XR or newer). On an iPad's regular
width the screens keep a column, and Inicio, the Calendario, «Avisos» and the Biblioteca use two sides, under the
system's tabs as the only bar (IP1, `Backstage/Views/AdaptiveLayout.swift`, `PageToolsViews.swift`, MOBILE.md «Native
apps — iPad»). The Mac app is the same target
built for Mac Catalyst (IP2, macOS 14.4+), «Scaled to match iPad», under the same bundle id; its entitlements
are the committed `Support/Backstage-macOS.entitlements`.

## What is here

| Folder | What |
| --- | --- |
| `project.yml` | The XcodeGen spec. `Backstage.xcodeproj`, `Support/Info.plist` and the entitlements are **generated** and git-ignored. |
| `Backstage/App` | `BackstageApp`, `AppModel` (the one state: signed out / in), `AppConfig` (origin, client id, redirect), `AppShortcuts` (the keyboard's commands). |
| `Backstage/Auth` | PKCE, the callback check (state + issuer), the token endpoint's answers, the Keychain store, and `SessionAuthority`: the one owner of the tokens, an actor so refreshes are single-flight. |
| `Backstage/API` | `APIClient` (bearer, one refresh on `401 invalid_token`) and the models. |
| `Backstage/Audio` | `MixPlayer`: the one audio player, app-wide. A rehearsal mix keeps sounding with the screen locked (`UIBackgroundModes: audio` in `project.yml`), with the lock screen's controls; it asks the server where a mix lives every time it plays one. It also slows a mix down in its own key and repeats a part of it. «Ensayar el setlist» plays a service's mixes one after another (`Run`): the next address is asked for 20 seconds before the end, and a background task holds the app awake between two songs, so a locked phone goes on by itself. While a run is loaded the lock screen shows the songs before and after instead of the fifteen seconds. `Metronome`: the click, one for the whole app, worked out sample by sample inside the audio engine (`ClickTrack`). Both share `SoundSession`, which closes the audio session only when neither sounds. |
| `Backstage/Views` | The screens. |
| `Widget`, `widget.yml` | The three Home and Lock Screen widgets, **switched off** until the Apple account has what they need: [`WIDGET.md`](WIDGET.md). What they draw (`Widget/Drawing`) is compiled into the unit tests too, never into the app. |
| `VoiceProbe`, `VoiceProbeTests`, `probe.yml` | The hidden voice test, **in no normal build**: [`VOICE_PROBE.md`](../../docs/VOICE_PROBE.md). |
| `BackstageTests` | Unit tests of everything above that is logic. |

## Build

On a Mac with Xcode 16+: `brew install xcodegen`, then `cd native/ios && xcodegen generate && open Backstage.xcodeproj`.
CI (`.github/workflows/ios.yml`) does the same on a GitHub macOS runner and runs the tests on a
Simulator, on every change under `native/ios/`.

- **Debug** talks to `http://localhost:3000` (`next dev` with `APP_AUTH_SECRET` in `.env.local`) and
  signs in through the private scheme `app.vercel.owt-backstage:` — the only origin where the
  server accepts it.
- **Release** (TestFlight, App Store) talks to production and signs in through the verified
  `https` callback `/app/callback/ios`, which needs the Team ID in the site's
  `apple-app-site-association` and the Associated Domains capability on the App ID.

The app icon (`Resources/Assets.xcassets/AppIcon.appiconset/AppIcon.png`, 1024×1024, opaque) is the
Backstage «B» mark, resized from `public/backstage-mark-v2.png`, the same mark as the web's icons.

## A song's page and Atril ([ADR-0102](../../docs/adr/0102-atril-is-a-reading-mode-over-the-whole-set.md))

- **The words first.** On a compact width the head is a small cover beside the title, then the pills with play on the
  trailing edge; the words come before the mixes, under one row of controls: `KeyStepper` (− key +, always the capo under
  it, an arrow back once moved: it never changes size) and «Atril». «Aa» holds the letter's size and the chords' switch;
  with the chords off that row says «Acordes ocultos · Mostrar». A regular width keeps the big cover and the two columns,
  or a middling cover beside the title when the page is under 900 pt tall (an iPad on its side).
- **One key.** The head's pill, the stepper and Atril's head all ask `ChartOpening`: the key that sounds from the chart on
  screen, «orig.» in the head only. Keys are shown by their usual name (`Transpose.shown`: a stored `C#` reads «D♭»);
  the song's editor alone shows the spelling (`Transpose.typed`). Chords have a colour of their own (`BS.chord`).
- **What a bracket holds** (`Transpose.isChords`): one of its pieces is a chord and every other is one too or stands
  beside one («[G D x2]», «[G | D]», «[D (add9)]» move whole); «[Coro]», «[G Coro]» or «[x2]» never move.
- **↺ goes back to the service's key** (`ChartOpening.home`), or to the written one when the song was not opened from a
  service.
- **Only the chords move** when the key changes (`ChordName`), by the shorter way round (`Transpose.rises`).
- **The set travels inside the seed** (`SongSeed.set`, a `SetRun`, `API/Stage.swift`): it lives as long as the page.
  Another song takes this one's place inside `SongView`, so the stack keeps one page and Back returns to the service. The seed also
  keeps its place there (`spot`), for a set that sings a song twice. A past day's «Set completo» gives its songs no set.
- **A swipe passes to the song beside it** ([ADR-0113](../../docs/adr/0113-a-sets-songs-pass-beside-each-other-under-a-bar-that-stays.md)):
  `SongTurn` (`API/SongTurn.swift`) knows the song in front and the one coming in, `SongSwipe` (`Views/SongTurnViews.swift`)
  is the pan and decides whose the finger is. «Sigue» and the arrows of «‹ 2 de 5 ›» take the same step. A control that is
  dragged sideways inside a song's page wears `.keepsSwipes()`; a horizontal `ScrollView` needs nothing. The pages are
  moved by `SongStrip`, which builds the songs beside the one on screen while nothing moves: what runs or answers by itself
  in a song's page asks `songInFront` first.
- **Atril** (`Views/StageViews.swift`) measures every line it draws and `StagePages` cuts the pages on whole lines,
  leaving blank under the last one so its page starts on a line too. Going back past a song's first page opens the one
  before on its last. Pedals arrive as key presses of a view that holds the keyboard (`KeyCatcher`), once per press.
  The key moved there and the page's are one (`SongKeyMemory`). The set is frozen when it opens, whatever the services
  read underneath; a letter size or a turn of the screen keeps the line on top. It opens at 1.75 from 600 pt wide and at
  1.3 below, until the person chooses, and shows where to tap the first two times on a device (`StageHint`). Opening it
  stops the click and the autoscroll.
- **The song's menu** (`Views/SongMenu.swift`, `API/SongParts.swift`): one in the page and, once it scrolls past, the same
  one held on top (`PinnedSongMenu`). Its first tab says the part of the words being read and jumps to another.
  `SongPlaces` knows where each stands. The page fades under the glass bars (`fadesUnderBars`).
- **Practising** (`Views/SongPracticeViews.swift`): the tempo pill starts the click; the autoscroll (a row of «Aa») moves the page's
  own `UIScrollView` (`ScrollHandle`, iOS 17 has no way to scroll by the point) and waits while a finger is on it. It is not
  offered in two columns. The click sounds over another app's music unless a mix is being heard (`SoundSession`).

## How the app answers

The web, the iPhone and Android answer the same way (the web's side is in [`docs/MOTION.md`](../../docs/MOTION.md)):

| What | How | What it means |
|---|---|---|
| A press | sinks to 0.97, a card, a wide row or a wide button to 0.985; 120 ms in, seen whole even in a quick tap, 200 out; no fade | it was touched |
| Disabled | the whole control at 0.5, from its style, never from the call; `.staysBright` where it is working (its progress is in it) or is something to read | it cannot be pressed now |
| A pointer over it (iPad, Mac) | the system's highlight on the iPad, a light wash on the Mac, in the shape of what it is over; it comes with the press (`Views/Press.swift`), so a new button style does nothing | it can be pressed |
| A colour, a swap of words | 200 ms (120 for a focus) | the same thing, in another state |
| A row that makes room, a small reveal | 200 ms | something came, went or moved over |
| A filter or a search in the Biblioteca | the songs that stay slide to their place, 200 ms, the ones that go are gone at once, the new ones fade in | the same list, shorter |
| A page's cards arriving (Inicio, Jóvenes) | rise 8 with a fade, 200 ms, 40 apart up to the seventh, once per card since the app opened | you arrived |
| The light around the next service or meeting | one pass, 900 ms, 480 after it is there, once each since the app opened | this is the one that comes next |
| A count on the bell or «Filtros» | springs in from 0.6 (`Motion.pop`), goes with a fade | something came |
| The line under a search | drawn from the left, 320 ms; goes with a fade, 120 | you are writing here |
| A field's label (`FloatingField`) | moves up and small, 200 ms, in a box that never changes height | the same label, out of the way |
| A tab's big title | shrinks to 0.9 and fades as it goes under the bar, tied to the finger | the page went on |
| A toast | rises 8 with a fade, 200 ms; goes with a fade, 120 | it happened, or it did not |
| A song held to be moved | the system's own lift, as wide as its row | it is in your hand |
| A song of a set passing to the next | follows the finger; lands in 320 ms, goes back in 200 | another song of the same set |
| A panel, a fold, a segment's highlight | 320 ms | another part of the same screen |
| A light tick (`.pick`) | one per value | one value among several |
| A light tap (`.toggle`) | one | switched on or off, or lifted |
| Success (`.done`) | after the server's answer, never on the press | it is done |
| Warning (`.warn`) | one | refused, failed, or about to delete |
| The light over a grey block | one pass every 1.6 s, one clock for all | loading |

All with the curve (0.22, 1, 0.36, 1), but the count's spring. Under Reduce Motion a press dims a little, whatever would move is simply there, and
the light stands still. Navigating, scrolling and reading again never vibrate. `Views/Motion.swift`, `Views/Haptics.swift`
and `Views/Press.swift` are the only places that write any of it, and `MotionTests` reads the sources to keep it so.

What a screen does by itself (`Views/Entrances.swift`: `arrives`, `litOnce`, `leavesUnderBar`) plays only under
`entrancesPlay`, which `MainTabs` alone turns on. Everywhere else, the snapshots above all, a screen is drawn arrived: the
default is «already there», so nothing can stay hidden. The light has two sites and no third (`MotionTests`). `FloatingField`
is for a form where every field is words; one with dates, menus or chips keeps `ProfileField`.

What a screen costs ([ADR-0114](../../docs/adr/0114-a-page-is-drawn-again-only-for-its-own-change.md)): a tab is drawn
again only when something of its own changed (`TabPage`'s `==` in `RootView.swift`; a new input of a tab goes there too),
`RemoteImage` writes a picture only when it is another, a long page of cards is built a few at a time from the top
(`Gradually`), and a list of hundreds of rows is one `LazyVStack`, never one for each section.

One way for each, so a new screen reuses it:

- **A colour has one job** ([ADR-0111](../../docs/adr/0111-a-day-is-a-solid-block-with-its-light-and-inicio-shows-one-service.md),
  `Views/Theme.swift`): the page is almost black and carries no hue. A DAY is a solid block with its weekday written
  on it in `BS.onDay` (`LeafHead`, `DateLeaf`, `ServiceTone.fill`: coral the Saturday, blue the Sunday, orchid a special
  service; `BS.dayFillJovenes`, `BS.dayFillKids` for the other ministries) and the light that block throws on its card
  (`cardSurface(tone:)`, or `glow:` for a block that is not a service's). Cyan is what is touched and where you are,
  green «tú», amber something missing, red what a tap takes away, orange «no puedo», rose the key.
- **Nothing carries a rail on its edge.** A line that warns is `noticeWash(_:)`; a card that is unsaved or clashes takes
  its colour on its whole edge (`MotionTests.testNothingCarriesARail`).
- **Inicio shows one service at a time**: on a weekend with two, `WeekendTabs` over the one card changes the day
  (`HomeHead`, `HomePick`), and the other day counts in «Quién ya lo vio» only after 4 s or a touch
  (`recordsServiceOpen(_:after:)`).
- **A primary button, a chosen value, a switch that is on** are filled with the brand's cyan in both themes (`BS.brand`,
  words in `BS.onBrand`, `BS.brandEdge` around it, which is what shows it on a light page): `BrandButtonStyle`,
  `BrandSegments`, `.chosen(_:in:)`, `BrandToggleStyle`. `BS.accent` is for words and icons: in light it is a navy.
- **A button that is only words** is a `WordButtonStyle`: 44 pt to touch. A small drawing in a tight place takes `.reach`.
- **A pushed page** goes back with the arrow at its top left (`closablePage()`, `PageCornerButton.back`), and ⌘[ does the
  same (`answersBack`). The ✕ is for what covers a screen (a sheet, Atril, the player) and for the Biblioteca's song shown
  beside its list.
- **A toast** (`ToastView`) is an `AppToast`, and whoever says it names its tone: only `.good` wears the check. Bad news
  is `.bad`; «ya estaba así» or a part still unknown is `.info`. 4 s, 6 with something to press. It is drawn only by
  `ToastSlot`, 16 over whatever is at the bottom of that screen: a page of a tab that fixes a bar there (`safeAreaInset`)
  says so with `.liftsToast()` on it.
- **Nothing to show** (nothing yet, a failed read, no connection, no permission) is a `QuietState`: a small icon, one
  sentence, one action in the quiet outline (never the filled button). A line inside a screen that does show something
  stays a line.
- **Loading** a list is `ServicesSkeleton` or `SkeletonBlock`s in the shape of what comes.
- **«Mantén para borrar»** (`HoldButton`) is only for a finger: VoiceOver and a keyboard get «Borrar …», which asks first.
- **A save** is told by the button that was pressed (`SaveButtonLabel`): progress, then «Guardado» for
  `SaveMoment.hold`, only after the server's answer. Such a save has no toast. The success haptic waits for the answer too.
- **A publish** ends in the sheet that asked for it (`PublishedEndView`), the same in Alabanza, Kids and Jóvenes (a
  meeting or a class): the check comes in on its circle, once. «Se avisa a N personas» only when `PublishedEnd.told` is
  known: not after a lost answer, not for Jóvenes (the server works out its groups).
- **A tapped notice** lands on what changed (`landsOnArrival`, `arrivalPart`), outlined once, on the page showing.
- **The day of a service or a meeting** counts to its hour (`CountdownReader`), on the team's clock.
- **An aviso** takes its icon from its category and its colour from its words (`NoticeTone`).
- **Reduced motion** keeps every state and drops the movement: no shine on «Aprobada», no seats coming in, a still
  outline instead of a pulse.
- **Opening**: the launch screen (`UILaunchScreen` in `project.yml`) is `LaunchBackground` with `LaunchMark` in the
  middle, and `LaunchView` draws the same two. `LaunchBackground` repeats `BS.base` by hand: change both. The system picks
  its light or dark, so someone who pinned the other theme in «Tu perfil» sees the system's for that moment.

## TestFlight

Actions → «iOS TestFlight» → Run workflow on `main` (`.github/workflows/ios-testflight.yml`,
`ExportOptions.plist`). Built with Xcode 27 on the `xcode-27` runner image (ITMS-90725: from April 2027 uploads need the iOS 27 SDK); the version is `MARKETING_VERSION` in `project.yml`, the
build number is `<run number>.<attempt>`. Before the first run:

1. The App ID `com.owtBackstage.app` is registered (Certificates, IDs & Profiles) with Associated Domains.
2. App Store Connect has the app record for that bundle id (Apps → + → New App, iOS).
3. The App Store Connect key, an Apple Distribution certificate (`.p12`) and the App Store
   provisioning profile made for that certificate (`IOS_APPSTORE_PROFILE`) are in the
   `testflight` environment ([`docs/SECRETS.md`](../../docs/SECRETS.md)). Without the certificate
   the run stops at «Install the Apple Distribution certificate»; without the profile, at
   «Install the App Store provisioning profile».

First successful upload: run 4, 2026-11-25 (build 0.1.0 (4.1)). Runs 1–3 failed on signing: run 1
because App Store Connect refused Xcode's cloud signing; run 2 stopped at the identity check; run 3's `.p12` held an Apple
Development identity (the Distribution `.cer` sat in the System keychain, apart from its key).

**Mac:** Actions → «Mac TestFlight» on `main` (`.github/workflows/mac-testflight.yml`). It needs the macOS
platform on the same App Store Connect app record, a Mac Installer Distribution certificate
(`MAC_INSTALLER_P12`) and a Mac Catalyst App Store profile for `com.owtBackstage.app` (`MAC_APPSTORE_PROFILE`)
in the `testflight` environment ([`docs/SECRETS.md`](../../docs/SECRETS.md)), all in place since 2026-12-16
(first upload: build 3.1). It reuses the Apple Distribution certificate and the App Store Connect key. A
missing secret stops the run at «Check every secret is set», naming it.

Signing is manual since 2026-11-26: the archive and the export both sign with the Apple Distribution
certificate and the App Store profile kept as secrets, and a run creates nothing in the Apple
account. Before that the archive used automatic signing, and every fresh runner asked Apple for a
new development certificate: run 13 stopped at «Your account has reached the maximum number of
certificates» and the extras had to be revoked by hand.

## Rules the code keeps (MOBILE.md)

- A callback is redeemed only with the pending `state` AND the server's `iss`.
- One refresh at a time (`SessionAuthority`), no automatic retry of a token POST. A refresh token
  the server says was superseded (`refresh_in_progress`) is never presented again: the app adopts a
  newer stored pair or ends the session. A plain `503` or a lost connection keeps the token for a
  later try (the server did not rotate it; if a lost response had in fact rotated it, that try is a
  reuse and the person signs in again, the documented worst case).
- A sign-out bumps a generation: a token answer still in flight is thrown away, never stored.
- `401 account_disabled` / `invalid_grant account_disabled` → signed out with «Tu acceso está
  desactivado». A `503` or no connection keeps the session and shows «intenta de nuevo»; a
  Keychain that cannot answer yet (before the first unlock) is «try again», never «signed out».
- «Eliminar mi cuenta» (Perfil → Seguridad, AD1 spec D5): the screen's button only opens the alert, and only
  the alert's «Eliminar» sends `POST /api/app/v1/me/delete-account`. Just before it the app sets a «delete
  sent» mark in the Keychain beside the tokens; while it is set, any end of the session (`account_deleted`,
  `account_disabled`, `invalid_token`, `invalid_grant`, on any call or a relaunch) is signed out with «Tu
  cuenta se eliminó.». A refusal (400, 403, 409, 503) or any later 2xx clears it. `401 account_deleted` /
  `invalid_grant account_deleted` say «Tu cuenta se eliminó.» with no mark too.
- If the Keychain refuses a new pair, the old one is cleared so it cannot become a reuse.

## Bundle id

`com.owtBackstage.app`, Team `2NM4872N5S`. The Capacitor wrap reserved the same id but was
never published (removed from the repo 2026-12-13); this app took it over.
