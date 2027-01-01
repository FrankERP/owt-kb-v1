# Backstage for Android (`native/android`)

The native Android app: Kotlin and Jetpack Compose over the server API (`/api/app/v1/*`), signed in
through the first-party OAuth door (ADR-0091, client `backstage-android`). It replaces the
never-published Capacitor wrap (removed 2026-12-13) and keeps its application id, `com.owtBackstage.app`.

Phase 1 is the member screens, ported from the iPhone app (`native/ios`) so both look like one
product: sign in, Inicio (next service, the months after it, «Todos / Los míos»), the service page
(notes, setlist with medleys, team), the profile sheet, and opening without signal on the copy kept
from the last launch. Then, toward the iPhone's whole app: Calendario, Mi disponibilidad and the tablet's
side rail; the Biblioteca (song pages, chords, transpose) and the rehearsal mixes (Media3, lock-screen
controls); «Avisos» (the bell with its count and the list, `Notices.kt` / `NoticesStore.kt`); push
(below); the full profile («Tu perfil»: alias, email, password, photo, switches, theme, calendar, devices,
«Eliminar mi cuenta»); and the ministry switch with Kids and Jóvenes for members (Jóvenes' meetings and
«Mi parte»). Still to come: «Proponer setlist» and admin (part 6).

## Layout

| Module | What | Builds where |
|---|---|---|
| `core` | Plain Kotlin on the JVM: PKCE and the sign-in callback, tokens and the single-flight refresh (`SessionAuthority`), the API client and models, the launch cache, and `AppController`, the app's whole state machine | anywhere with a JDK |
| `app` | The Android app: Compose screens, theme and icons, the Keystore token store, Chrome's Auth Tab, connectivity and lifecycle wiring | needs the Android SDK and Google's Maven repository |

All logic lives in `core`, so it is tested as fast JVM tests; `app` only draws state and wires Android
pieces to it.

`app/src/probe` and `src/testProbe` are the hidden voice test, compiled only with `BACKSTAGE_VOICE_PROBE=true`; every other
build takes the empty `src/noprobe` instead ([`VOICE_PROBE.md`](../../docs/VOICE_PROBE.md)).

## Build and test

```sh
cd native/android
./gradlew :core:test                    # logic, any machine with JDK 17+
./gradlew :app:testDebugUnitTest        # app unit tests (Robolectric)
./gradlew :app:recordRoborazziDebug     # draws the screens to app/build/outputs/roborazzi
./gradlew :app:assembleDebug            # app/build/outputs/apk/debug/app-debug.apk
```

A machine that cannot reach Google's Maven repository (a cloud session) builds only `core`:
`./gradlew -Pbackstage.coreOnly=true :core:test`. CI (`.github/workflows/android.yml`) runs all
four, uploads the screens and the debug APK as artifacts, and prints the screens into the job log
as base64 for sessions that cannot download artifacts.

## Running against a local server

The debug build (`com.owtBackstage.app.debug`, «Backstage Dev») talks to `http://localhost:3000`
and signs in through the private scheme `app.vercel.owt-backstage:/oauth/callback/android`, which
the server accepts only on localhost. From the emulator:

```sh
adb reverse tcp:3000 tcp:3000    # the emulator's 10.0.2.2 host is refused by the sign-in door
```

Another origin: `-Pbackstage.origin=https://…`. The release build talks to production and returns
through the verified App Link `https://owt-backstage.vercel.app/app/callback/android`.

## Sign-in and session

- Chrome's Auth Tab (Chrome 137+), launched in the Chrome package explicitly; without it the app
  says «Para entrar necesitas Chrome actualizado…». minSdk 31 (Android 12).
- The token POST is never retried automatically; refresh is single-flight.
- Tokens are sealed with an AES-GCM key in the Android Keystore, in `noBackupFilesDir`; the launch
  copy sits there too, and `allowBackup` is off, so no session data leaves the phone in a backup.

## The icon

`mipmap-anydpi/ic_launcher*.xml`: the navy, the mark, and the mark in one colour (`ic_launcher_monochrome`) for the phone's
«Iconos con tema» (Android 13+). The last one is traced from the second, so a new mark needs both.

## Songs with no signal

`core/KeptSongs.kt`, in `noBackupFilesDir/launch/songs`: one file per song (the server's bytes) and an index.

- **Which:** every live read of the services plans the songs of three services with a setlist, the ones where
  the person serves first, then by date. They download one at a time in the background, skipping a copy younger
  than 12 hours; no signal ends the round and the next read of the services picks it up. The last songs opened
  stay too, 30 in all; the rest are deleted.
- **When it is used:** a song's page draws the copy at once and the fresh read replaces it; with no signal the
  copy stays. A failed read never deletes one, a 404 does. The mixes' audio is not kept.
- **Whose:** one person's. A sign-out, an ended session, a disabled account, a 403 or another person's sign-in
  clears them, in the same places as the launch copy (`AppController`).

## A song's page and Atril

ADR-0102, the same on the three apps. `ui/SongPage.kt` and `ui/StageScreen.kt` draw it; the rules are in
`core/Stage.kt`, tested there.

- **The words come first**, under one row of controls (− key + with the capo under it, «Atril»); the mixes follow, and
  play stands in the head. The letter size and the «Acordes» switch fold into «Aa» and are the phone's
  (`core/SongReading.kt`), so they outlive a sign-out; with the chords off the row says «Acordes ocultos · Mostrar».
  When the key changes only the chords move. They have a colour of their own (`BS.chord`).
- **The key picked on a song** (`SongPicks`, by song and service key) is one for its page, the pill in its head and Atril,
  while the app stays open. A theme change and a process death keep it. ↺ goes back to the service's key
  (`ServiceTone.home`), or to the written one when the song was not opened from a service.
- **What a bracket holds** (`Transpose.isChords`): one of its pieces is a chord and every other is one too or stands
  beside one («[G D x2]», «[G | D]», «[D (add9)]»); otherwise it is a section's name and is not moved. The same test table is on the three apps. A key is shown by one name (`Transpose.shown`: stored
  `C#`, read «D♭»); only the song editor shows it as written.
- **The set travels with the song:** a song opened from a service's setlist opens in the service's key
  (`core/ServiceTone.kt`) and its `SongSeed` keeps the whole set, so «Sigue» and Atril survive a rotation and a process
  death, with its place in the set (one song may be in it twice). It is that set's song only with the same key.
  Another song replaces the page, so Back returns to the service. A past day's «Set completo» is only read: its songs carry
  no set.
- **A swipe passes to the song beside it** (ADR-0113, `ui/SongSet.kt`, its numbers in `core/SongTurn.kt`): the page follows
  the finger and its neighbour comes in beside it; «‹ 2 de 5 ›» stands in the top bar, and its arrows and «Sigue» take the
  same step. All the songs of a set are one `Page`, so nothing else moves. A row that goes on past the edge of a song's page
  is a `slidesSideways()`: it keeps the finger while it has somewhere to go, and leaves it to the page when it fits.
- **Atril** covers the app in the activity's own window (not a dialog: the system's bars and the pedal's keys belong to
  that window). It reads the whole set when it opens. The right two thirds, or a pedal's Page Down, arrows, Space or
  Enter, turn the page; the left third goes back. A page starts on a whole line (`StagePages`), and the song before opens
  on its last page. Its letter size is its own; until one is picked it is 1.75 from 600 dp wide and 1.3 below. The page is
  kept by its top line, so larger letters, a turned tablet or a new activity open it on the same words. The first two
  times on a phone it says where to tap (`SongReading.stageOpens`).

## Practising

`ui/PracticeViews.kt`, with its numbers in `core/Practice.kt` and the parts' rules in `core/MixPlayer.kt`.

- **The metronome** is the tempo pill. `ClickTrack` writes the sound sample by sample, so every beat stands on its own
  sample of one stream (`MetronomeSound.kt`) and nothing drifts; the pill's light reads the same stream's clock. One
  sounds at a time, it never asks for the audio focus (a mix keeps playing under it), and it stops with the page, in the
  background and when Atril opens.
- **The song's menu** (`ui/SongMenu.kt`, `core/SongParts.kt`) stays on top while the page moves; its first tab says the
  part of the words being read and jumps to another. `SongPlaces` knows where each stands.
- **Autoscroll**, a row of «Aa»'s panel, moves the page at the song's tempo, the web's formula in dp, and waits under a finger.
- **The loaded mix** plays at 1×, 0.75× or 0.5× in its own pitch and repeats a part marked with two taps, on the song's
  page and in the full player. Another mix ends the part, closing the player resets the speed. Leaving a whole part ends
  it, from the app or from the lock screen (`EngineEvents.sought`). The last two minutes heard stay in memory, so a
  repeated part is downloaded once.

«Ensayar el setlist» (`core/Rehearsal.kt`, `ui/RehearsalViews.kt`) hands ExoPlayer the whole run as its playlist, each
song under a `backstage-mix://` name: `MixAudio` asks the server for the address when that song loads. Media3 then goes
on by itself behind a locked screen and gives the lock screen its next and previous. A song that is gone is left out and
marked «No se pudo reproducir»; with no signal the run waits. The rules are `MixPlayer.kt`'s, tested without a device.

## How the app answers

The web, the iPhone and Android answer the same way (the web's side is in [`docs/MOTION.md`](../../docs/MOTION.md)):

| What | How | What it means |
|---|---|---|
| A press | sinks to 0.97, a card or a wide row to 0.985; 120 ms in, 200 out; no fade | it was touched |
| A colour, a focus | 120 ms | the same thing, in another state |
| A small reveal, a toast (up 8 dp), a row that makes room | 200 ms, 120 to leave | something came, went or moved over |
| What is chosen among several (`settling`) | its colours cross in 320 ms | the choice went from one to the other |
| A panel, a sheet, a fold | 320 ms | another part of the same screen |
| The cards of Inicio and of Jóvenes (`arrives`) | up 8 dp one after another, 200 ms each and 40 between them, six at most; the first time only | you arrived |
| The rows a search or a filter leaves (`makesRoom`) | slide to their new place in 200 ms, the new ones appear; past 40 rows, at once | these are the ones that stayed |
| The count on the bell and on «Filtros» | pops with the app's one spring, only when it was not there | something arrived |
| The line under a field (`SweepLine`) | the accent crosses it from the left in 320 ms, and fades in 120 | you are writing here |
| The arrow of something that opens (`turned`) | half a turn in 200 ms | it answered the touch |
| A tab's big title (`leavesUnderBar`) | shrinks to 0.9 and fades with the finger as it goes under the bar, whose line comes out then | the page went under |
| The light around one card (`litOnce`) | one pass, 900 ms, 480 after it is there, once per card while the app stays open | this is what comes next |
| Going back by the gesture | the page shrinks to 0.9 with the finger over the one it uncovers, and fades once let go | this is where it leads |
| A song held to be moved | grows to 1.02 with a shadow, leans 2° at most, settles in 200 ms with no bounce | it is in your hand |
| A light tick (`Haptic.Pick`) | one per value, or per row passed | one value among several |
| A light tap (`Haptic.Toggle`) | one | switched on or off, or lifted |
| Success (`Haptic.Done`) | after the server's answer, never on the press | it is done |
| Warning (`Haptic.Warn`) | one | refused, failed, or about to delete |
| The light over a grey block | one pass every 1.6 s, one clock for all | loading |

All enter with the curve (0.22, 1, 0.36, 1). With the phone's animations off a press dims to 0.8, whatever would move is
simply there, the lights stand still or never come, and a title only scrolls. Navigating, scrolling and reading again never vibrate. `ui/Motion.kt`,
`ui/Haptics.kt` and `ui/Press.kt` are the only places that write any of it, and `GrammarTest` (in `core`, so it runs
without the Android SDK) reads the screens' sources to keep it so.

One way for each, so a new screen reuses it:

- **What moves only draws.** `arrives`, `makesRoom`, `leavesUnderBar`, `turned` and the two lights read their value in the
  layer or in the drawing, so a frame lays nothing out again. Their arithmetic is `core/Moves.kt`, tested there.
- **Nothing waits invisible.** Whatever starts clear asks `areAnimatorsEnabled()` in its first composition and starts whole
  with it off. A wait before a movement is the animation's own `delayMillis`, never a `delay`: Compose's test clock runs an
  animation to its end before a screenshot, and does not wait for a `delay`.
- **The light has two cards**, Inicio's next service and Jóvenes' next meeting (`GrammarTest`); another is an ADR first.
- **The top bar's line** hides only where the page says where it is scrolled to (`PageScrolls`, a tab's own page in one
  column); under any other page it stays. The bar's height and words never change.
- **The press** is the theme's `LocalIndication`: a `clickable` has it with nothing to write. It moves what comes after it
  in the chain, so `clickable` goes before `clip`, `background` and `border`, `brandFill` and `chosen` too.
- **Something that cannot be pressed now** has `Modifier.enabledLook`: all of it at half, never a number of its own. In a row
  that says why it cannot, that line stays whole and the look goes on the rest.
- **A segment** is 44 dp to the finger whatever is drawn in it (`SegmentSpot`), and ticks.
- **A day's colour is a block** («Bloque con luz», `Theme.kt`): a service's band and a date leaf's head are filled with
  the day's colour (`toneFill`, words in `BS.onDay`), and that block throws its light on the card or the page under it
  (`Modifier.dayLight`, `cardSurface(kind)`, `litSurface`). No rail on a card's edge. Jóvenes is yellow and a group its own
  hue (`JovenesTone.fill`, `MeetingLeaf`), Oasis Kids mint (`BS.dayFillKids`). The key is a rose block (`KeyPill`, the
  stepper), the tempo lime, «Roles del mes» plain names with Líderes in the lilac of the voices and «Falta» in amber.
- **Saturday and Sunday on Inicio** (`HomeHead`, `WeekendTabs`): one service big at a time. The chosen day's tab is the top
  of its block, drawn with the band's own paint, and it crosses to the other day and takes its colour (`toneAcrossSettling`;
  with the phone's animations off it is simply there). Drawn in shots 214 to 217.
- **A primary button, a chosen value, a switch that is on** are filled with the brand's cyan in both themes (`BS.brand`,
  words in `BS.onBrand`, `BS.brandEdge` around it, which is what shows it on a light page): `BrandButton`, `Segments`,
  `Modifier.chosen`, `BrandSwitch`. `BS.accent` is for words and icons: in light it is a navy.
- **A toast** (`ToastHost`) is an `AppToast`, and whoever says it names its tone: only `good` wears the check. Bad news is
  `bad`; «ya estaba así» or a part still unknown is `info`. 4 s, 6 with something to press. It stands 16 dp over whatever is
  at the foot of the page: a bar that stays there says so with `Modifier.footBar()`.
- **Nothing to show** (nothing yet, a failed read, no connection, no permission) is a `QuietState`: a small icon, one
  sentence, one action in a `QuietButton` (an outline, so it never outshouts the page's own). A line inside a screen that
  does show something stays a line (`QuietLine`).
- **Loading** a list is `SkeletonCard`s or `SkeletonBlock`s in the shape of what comes.
- **A bottom sheet** is a `BrandSheet`: a step above the page (`BS.sheet`), and inside it `BS.base` is the sheet's own colour,
  so a bar painted «as the page» is painted as the sheet.
- **What Material draws by itself** (a menu, a dialog, a date picker, selected text) takes the app's colours and letters from
  `BackstageTheme`, which gives every role of its scheme a value: a component used as it comes already looks right.
- **«Mantén para borrar»** is only for a finger: TalkBack and a keyboard get «Borrar …», which asks first.
- **Sentence case** for anything read as words (menus, chips, tabs, toasts). Spaced capitals are only for the small section
  titles.

## A tablet, an unfolded phone, half a screen

`core/Panes.kt` says what fits by the window's size, so nothing asks what device it is; a phone upright never gets any of it.

- **From 600 dp wide** the tabs stand on a rail at the left.
- **From about 780 dp, and 480 tall** (a tablet both ways up, not a phone on its side) Calendario and Biblioteca keep their
  list and show what was chosen beside it (`ListAndDetail`), and Inicio has the next service on one side and the ones after
  it on the other (`TwoColumns`). The Biblioteca does it however low the window is, so on a phone lying down too, wherever
  the song keeps 340 dp (`Panes.library`); on a shorter phone a song is a page of its own.
- **What was chosen stays** when the window turns, when it stops fitting (it is then the page over the list) and after
  Android ends the app. The list and the columns are the same composables either way, so their scroll and what was opened
  in them stay too. Back closes the right side first.
- **Words read in full** stop at some 70 characters (`Modifier.readable()`).

## Going back

The system's back and the top bar's arrow do the same thing (`SignedIn.back()`, in `ui/Screens.kt`), one page at a time.

- **The page follows the finger** (`ui/PagePull.kt`): `under` is the page Back uncovers, drawn behind while the finger pulls.
  It is null, and nothing moves until it is let go, where there is nothing to show first: a page that may ask before it
  closes (`ADMIN_ASKS`, the composer, the Kids planner), «Mi disponibilidad» (the bars come back with the page) and a change
  of tab. A new page needs its line there and in `back()`, and counts in `pagesUp`.
- **A page with something to lose** has its own `BackHandler` inside, on only while there is something to lose, and it goes
  first. Atril has its own too: its Back closes it at once.
- **Sheets, dialogs and leaving the app** are the system's and Material's own. `enableOnBackInvokedCallback` in the manifest
  turns all of it on from Android 13; the preview shows from Android 14, on some phones only with the gesture navigation.

## The moments that say how it went

The rules are in `core`, tested there; the screens only draw them.

- **The launch.** `MainActivity` holds the phone's launch screen (the page's own background and the mark: on its navy tile in light) until the phone's own storage has
  been read, two seconds at most. With a kept copy the first page is Inicio; signed in with nothing kept it is
  `LaunchSkeleton` (`Phase.Entering`).
- **The day of the service.** `ServiceDay.countdown`: «Empieza en 3 h», «Empieza en 1 h 20 min», «Empieza en 12 min»,
  «En curso» until two hours after the start, then «Hoy», in Mexico City time, on a Jóvenes meeting too. Its last hour is
  in the accent and «En curso» in green. It moves each minute while in view and is no live region.
- **A day you can't serve.** A tap on an unmarked day marks it and saves it by itself (`MyAvailabilityStore.markNow`), with
  «Deshacer», which also takes it off the server; «Quitar» on one saved day goes the same way (`removeNow`). Several taps
  are one «Deshacer», for six seconds from the answer. A day the person serves asks first, in its sheet
  (`MyAvailabilityTapRule`): the server tells the admins at once. «Quitar» there saves too but offers no «Deshacer», which
  would tell them again. Taps go in one queue, in order; a failed one goes back to how it was and says so. A tap on a
  marked day opens its sheet; ranges, repeats and reasons still wait for «Guardar».
- **«Guardado» in the button** (`BrandButton(done = …)`): only after the server's yes, with the success tap.
- **A proposal.** «Cambios solicitados» is in the warning tone and its page opens on what the reviewer asked for, unless
  they reopened it without a word (`reviewedAt`).
  «Aprobada» shines once per phone and service (`ApprovalSeen`).
- **Publishing** ends in `PublishedContent` in the three ministries. «Se avisa a N personas» only when the app can count
  everyone who is told; nothing is said when somebody it cannot count is told too (a setlist that is ready, a Jóvenes
  meeting) or when a write was only found to have landed.
- **The month's solver** counts its time (`MonthPlanScreen.elapsed`) and its seats then fill the cards of the wait in order
  (`MonthPlanScreen.fill`); with the phone's animations off they are simply there.
- **Admin** opens with one sentence and one button: what to do next (`AdminNextStep`, the same rule on the three apps), from
  the drafts, the proposals and the services already read. A draft in the next two weeks makes it speak, and it counts every
  draft of that month. «Todo al día» needs no draft of any date and nothing flagged in the options, checked too; in between
  there is no sentence. Nothing is said from a read more than ten minutes old: the tab reads again when it or the app comes
  back, and always when a push opens it.
- **Avisos** are grouped by day, with an icon and tone by what they say (`NoticeLook`): only good news is green.
- **From a push or an aviso** the service, or the proposal's review, opens on the part it is about and outlines it once
  (`ServicePart`, `ui/Landing.kt`). The part comes from the notice's kind and title; a push brings both in its `data`
  (`kind`, `title`), so it is the same with the app closed.
- **The team** opens on the sections where the person serves, all of them for an admin (`AppService.openSections`); a tap
  wins while the page is open.

## Push

Firebase Cloud Messaging, through the same Firebase project and server code as the iPhone (the server's
`push.ts` sends one message to both; the Android block names its channel, with high priority).

- **Config:** `app/google-services.json` (in the repo since 2026-12-18), the file the Firebase console
  gives when the Android app (`com.owtBackstage.app`) is added to the project. It names the project and is
  not a secret, like the iPhone's `GoogleService-Info.plist`. `app/build.gradle.kts` reads it into
  `BuildConfig` instead of using Google's services plugin, so a build without it still compiles: that build
  simply has no push and shows no push row (`PushPlatform.configured`).
- **Rules** (`core/Push.kt`, `PushRegistrar`, the iPhone's registrar without APNs): a token is asked for
  only while someone the app asks (anyone in a ministry, Alabanza, Jóvenes or Kids, or a super-admin:
  `Me.asksForNotifications`) is signed in and notifications are allowed;
  it is posted to `POST /api/app/v1/me/push-device` with `platform: "android"` and re-posted when older
  than a day. «Cerrar sesión» first removes it on the server with the still-valid session, then the FCM
  token is deleted, so a signed-out phone gets nothing. Auto-init is off in the manifest.
- **Phone side** (`PushPlatform.kt`, `PushService.kt`): the channels, Android 13's permission
  (asked only by «Activar», never at launch), the foreground notification, and opening the service from a
  tapped push (`data.path`, routed like a tapped notice, on the part `data.kind` and `data.title` name).
- **Channels** (`PushChannel` in `core/Push.kt`): `avisos` «Alabanza» (the first one, renamed: what a person chose for it
  stays), `avisos_kids` «Kids» and `avisos_jovenes` «Jóvenes», made when someone signs in and only for the ministries they
  have; someone outside Alabanza sees `avisos` as «Avisos». A new one starts no louder than `avisos` is
  (`PushChannel.startsAt`): whoever had turned off the only channel there was does not start getting the others. The server names the channel by the push's ministry, and a phone
  without it falls back to `avisos`, the manifest's. «Abrir ajustes» opens the phone's page that lists them. Notifications
  count as off only with every one of them off.
- **Screens** (`ui/PushViews.kt`): «Activa las notificaciones» on Inicio («Ahora no» hides it for 30 days)
  and the profile's rows: «Activar notificaciones», «Notificaciones apagadas» with «Abrir ajustes», and
  «Probar notificación» with the server's answer (or that the channel it lands on, `PushChannel.TEST`, is off), then the
  per-moment push and email switches.

## The widgets

Three, for the home screen ([ADR-0116](../../docs/adr/0116-androids-widgets-are-pictures-with-places-to-touch.md)). What they
say is `core/NextUp.kt`, tested there; how they look is `WidgetPictures.kt`, over `WidgetPen.kt`; `HomeWidgets.kt` gives them
to Android.

| Widget | 4 cells wide, 2 tall | Other sizes |
|---|---|---|
| «Tu próximo servicio» (`NextServiceWidget`) | the day's block, how long until it, the seat, and «Después» with the next one | 2 by 2: without «Después» |
| «Setlist» (`SetlistWidget`) | the next service's songs with their key, «y 5 más» | 4 tall: each with its artist and tempo |
| «Tus fechas» (`DatesWidget`) | three faders, higher the nearer | 4 tall: up to six over the weeks; the top line is today |

- **What they read** is the launch copy, so they keep nothing of their own but the chosen day and ask the network nothing. They
  are redrawn when the app reads the services, when the session changes, when their size does and every half hour, the least
  Android allows: that is why they count days («Hoy», «Mañana», «En 6 días») and never hours. Signed out, or 14 days without a
  read, they say «Abre Backstage para ver tu próximo servicio».
- **Whose:** the person signed in, their own published services in Alabanza. `NextUp.Service` has no field for a name, a note
  or a message of anybody else (`NextUpTest`). Kids and Jóvenes are not kept on the phone, so not here either.
- **Each is a picture**, drawn with the app's letters at the size the launcher gives, light and dark in the same answer: Android
  shows the phone's, not «Apariencia»'s. Over it stand transparent places to touch (`WidgetTap`), each with what TalkBack says.
  The pictures of one widget weigh 1.2 screens at most, Android's limit being 1.5 (`PictureBudget`).
- **A tap** opens that service, by the path a push for it carries, or that song in its set
  (`/?service=…&song=…&place=…`, `NoticeRoute.Song`); a song that is gone opens its service. Android tells two of these apart by
  the intent's `identifier`, which is the path.
- **SÁB and DOM** on «Setlist», when the person serves on both and the Saturday is the next one (Inicio's own rule): a broadcast
  to the widget itself, which nobody outside the app can send. The choice (`WeekendPick`) lasts the day it is made, as
  Inicio's does, and goes with the session.
- **Letters:** the phone's size counts up to 130 %, on what is small to read; nothing is under 11 dp. `HomeWidgetsTest` draws
  every size with long data at 100, 115 and 200 % and fails if a word is cut where it may not be, leaves the card or lands on another.
- **While it is being chosen** the phone shows `drawable-nodpi/*_widget_preview.webp` and its `-night` twin: cut from
  screens 153 and 154 of CI, so a change of looks needs them again.

## Build number and «Actualiza Backstage»

Every API call sends `X-App-Build` with the APK's `versionCode` (the release workflow's run number). When
the server's `APP_MIN_BUILD_ANDROID` is above it, session-gated doors answer `426 upgrade_required` and the
app shows «Actualiza Backstage» over everything, without signing out (`AppUpgrade` in `core/ApiClient.kt`).
Its «Descargar la versión nueva» button opens the web's `/android` page (below, ADR-0105); the new APK installs
over the old one and keeps the session.

**«Hay una versión nueva de Backstage»** is the soft side: `AppUpdateChecker` (`core/AppUpdate.kt`) asks
`/android/latest.json` at most once a day (silent on failure, never on a debug build), compares its `versionCode`
with the APK's own, and the strip under the top bar (`ui/AppUpdateViews.kt`, `AppUpdateStrip`) offers «Descargar»,
which opens the page on the app's own origin (never a link from the answer), or «Ahora no», which hides that release
until a newer one. Perfil's foot says «Versión 1.1.0 (12)» (`LegalBlock`).

## Distribution

A signed APK outside the Play Store, handed out by a web page (ADR-0105): **https://owt-backstage.vercel.app/android**,
the link Frank shares by WhatsApp. Anyone with it may download; nothing opens without an Oasis account.

- **Release key:** made once on Frank's Mac with `scripts/make-release-key.sh`. It generates a random
  password that goes straight into the macOS Keychain and GitHub's secrets (never printed), keeps the
  key in `~/Documents/Backstage llave Android` as the backup, creates the `android-release`
  environment (only `main`) and prints the certificate SHA-256. Made on the Mac, not in a cloud
  session, so the password never passes through a chat or a shared folder.
- **Signed APK:** Actions -> «Android release» (`.github/workflows/android-release.yml`), from `main`. The build
  job tests, signs and uploads the artifact; the `publish` job (the only one that may write) checks the APK again
  and makes it the repository's latest GitHub release, `android-v<versionName>-<run>`, with `backstage.apk` and
  `backstage.json` (versionCode, versionName, sha256, size, certSha256, publishedAt). Both run
  `scripts/describe-release-apk.sh`, which refuses an APK whose certificate is not the one `androidAssetLinks.ts`
  lists, or whose package or versionCode is off. Nothing else in the repository makes releases, so
  `/releases/latest/download/backstage.apk` is always the newest.
- **The page:** `/android` (`app/(public)/android/page.tsx`): the download button (straight to GitHub's latest
  asset), version and date, the four steps with «Instalar apps desconocidas», the update promise, the App Store link
  for an iPhone, and both SHA-256 for anyone who wants to check. It reads `backstage.json` every five minutes at
  most; with no release it still offers the button. Not indexed.
- **The app's question:** `/android/latest.json` (`{versionCode, versionName, url}`, or 204), read by
  `AppUpdateChecker` (above).
- **App Link:** `/.well-known/assetlinks.json` comes from `app/appAuth/androidAssetLinks.ts`, whose
  `ANDROID_RELEASE_CERT_SHA256` holds the release key's SHA-256 (made 2026-12-16). Only APKs signed
  with that key get the production callback; debug builds use the local one. The page's `ANDROID_CERT_SHA256`
  is the same value (a test keeps them equal).

To ship: run «Android release» from `main`; within five minutes the page shows the new version and, within a day,
every phone that opens Backstage shows the strip.
