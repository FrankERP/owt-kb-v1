# Backstage for Android (`native/android`)

The native Android app: Kotlin and Jetpack Compose over the server API (`/api/app/v1/*`), signed in
through the first-party OAuth door (ADR-0091, client `backstage-android`). It replaces the
never-published Capacitor wrap (removed 2026-12-13) and keeps its application id, `com.owtBackstage.app`.

Phase 1 is the member screens, ported from the iPhone app (`native/ios`) so both look like one
product: sign in, Inicio (next service, the months after it, «Todos / Los míos»), the service page
(notes, setlist with medleys, team), the profile sheet, and opening without signal on the copy kept
from the last launch. Then, toward the iPhone's whole app: Calendario, Mi disponibilidad and the tablet's
side rail; the Biblioteca (song pages, chords, transpose) and the rehearsal mixes (Media3, lock-screen
controls); and «Avisos» (the bell with its count and the list, `Notices.kt` / `NoticesStore.kt`). Push,
the service's messages, the ministry switch, Kids/Jóvenes and admin come in later slices.

## Layout

| Module | What | Builds where |
|---|---|---|
| `core` | Plain Kotlin on the JVM: PKCE and the sign-in callback, tokens and the single-flight refresh (`SessionAuthority`), the API client and models, the launch cache, and `AppController`, the app's whole state machine | anywhere with a JDK |
| `app` | The Android app: Compose screens, theme and icons, the Keystore token store, Chrome's Auth Tab, connectivity and lifecycle wiring | needs the Android SDK and Google's Maven repository |

All logic lives in `core`, so it is tested as fast JVM tests; `app` only draws state and wires Android
pieces to it.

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

## Distribution

Planned as a signed APK outside the Play Store, delivered with Firebase App Distribution; the Play
Store stays optional with the same code.

- **Release key:** made once on Frank's Mac with `scripts/make-release-key.sh`. It generates a random
  password that goes straight into the macOS Keychain and GitHub's secrets (never printed), keeps the
  key in `~/Documents/Backstage llave Android` as the backup, creates the `android-release`
  environment (only `main`) and prints the certificate SHA-256. Made on the Mac, not in a cloud
  session, so the password never passes through a chat or a shared folder.
- **Signed APK:** Actions -> «Android release» (`.github/workflows/android-release.yml`), from `main`.
- **App Link:** `/.well-known/assetlinks.json` comes from `app/appAuth/androidAssetLinks.ts`, whose
  `ANDROID_RELEASE_CERT_SHA256` holds the release key's SHA-256 (made 2026-12-16). Only APKs signed
  with that key get the production callback; debug builds use the local one.

Still to do:
- The Android app in the Firebase project (`google-services.json`) for push and App Distribution.
