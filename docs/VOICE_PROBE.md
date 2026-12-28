# The hidden voice test

Step 0 of «record voices from the app» (Frank, 2026-12-27 and 28). Before writing the recorder, a hidden screen measures on
real phones the four things the plan only knew from a simulation:

1. how far apart two recorded layers land, with a cable and with Bluetooth;
2. whether that lag moves during a song;
3. whether the phone's microphone hears the count that leaks from the headphones when they are worn;
4. how close the ear alone gets when the microphone hears nothing.

It is a tool for that answer, not a feature. **Delete it once the recorder exists** (see the end).

## Who sees it, and what leaves the phone

- **Only a build made for it has it.** The normal app of both platforms carries no screen and no microphone
  permission (on Android, only `:core`'s pure sums, which nothing calls); `ios.yml`, `android.yml` and the two release workflows fail if that stops being true.
- In that build the entry «Prueba de voces» (Admin → options) shows only to a super-admin (`managesPeople`).
- **The recordings never leave memory**: no file, no upload, gone with the screen. Only the numbers are kept, on the phone,
  and shared by hand with «Compartir resultados». The sound is made note by note in the code: no bought track.

Why a separate build and not a switch in the normal one: a switch would put the microphone permission in everybody's app
(Android lists it, Apple's review asks what it is for) for a screen one person opens for a week.

## How it measures

| Step | What happens | What it writes |
| --- | --- | --- |
| 1. Pega el micrófono al audífono | 8 beats of count and a minute of a made band, then a second shorter take | the lag of each take, how far two layers land with each one's own lag and with the saved one, the lag every 5 s |
| 2. Solo el conteo | the count with both headphones worn | whether it was heard, and the room's noise |
| 3. Canta dos capas | two sung layers over the band, played back together | each count's lag, and whether they sound together |
| 4. Elige de oído | five «1 or 2» questions that start up to 120 ms off | the lag the ear chose and how far it is from the measured one |

The headphones stay ON in step 1, with the phone's bottom edge against one of them: AirPods stop the sound of an earbud
that is taken off, so «bring an earbud to the phone», as the first plan said, does not work with them.

- **The count's sound** is a 0.12 s rise from 1.5 to 6.5 kHz instead of a click: under the noise of a room it is found
  where a click is lost. The lag is a cross-correlation in that band with the played sound's own colour taken out, and
  `quality` is how far its peak stands over the next one. Under 1.35 it is not trusted and says «no se oyó».
- **The same clock for both sides.** iPhone: the player starts at a host time and the microphone's buffers carry theirs.
  Android: `getTimestamp` of the track and of the recorder; without it, the time each started («reloj aproximado», and
  then the numbers of two takes are not comparable).
- **Always the phone's own microphone.** A headphone's own drops Bluetooth to the quality of a call.

The sums are the same on both platforms, with the same tests: `VoiceProbe.kt` (`:core`) and `VoiceProbe/ProbeMath.swift`.
Change both.

## Building it

- **iPhone:** Actions → «iOS TestFlight» → tick `voice_probe` (`main` only). It uncomments `include: [probe.yml]` in
  `project.yml`, marks the build **internal only** (Apple refuses it for the App Store) and gives it a number that ends in
  `.9`, which `scripts/asc-submit-review.mjs` skips. Internal testers of the app get it in TestFlight like any other build.
- **Android:** Actions → «Android release» → tick `voice_probe` (`main` only). It builds with `BACKSTAGE_VOICE_PROBE=true`
  and publishes a **pre-release** `android-prueba-voces-<run>` with `backstage-prueba.apk`. «Latest» does not move, so the
  `/android` page and the update notice never offer it. It is signed with the same key and installs over the normal app.
- **Locally:** `BACKSTAGE_VOICE_PROBE=true ./gradlew :app:assembleDebug`; for the iPhone, uncomment the include and run
  `xcodegen generate`. Never commit it uncommented.

The next normal release has a higher number on both platforms, so it installs over the test and takes it away.

## Taking it out

Delete `native/ios/VoiceProbe`, `native/ios/VoiceProbeTests`, `native/ios/probe.yml`, `native/android/app/src/probe`,
`src/noprobe`, `src/testProbe`, `VoiceProbe.kt` and its test (unless the recorder took them over), then follow
`grep -rn "VOICE_PROBE\|voice_probe\|VoiceProbeDoor\|probe.yml"` through `project.yml`, `AdminViews.swift`, `Screens.kt`,
`build.gradle.kts`, `asc-submit-review.mjs`, the four workflows and this page's mentions in `docs/`.
