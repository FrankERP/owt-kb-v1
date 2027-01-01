# The widgets: your next service, its setlist, your dates

Three widgets in one extension, for the iPhone and the iPad only
([ADR-0115](../../docs/adr/0115-the-widgets-are-a-poster-and-a-desk-of-faders-drawn-from-a-file.md)):

| Widget | Sizes | What it says |
|---|---|---|
| Tu próximo servicio | small, medium; on the Lock Screen the line over the clock, the rectangle and the circle | The day as a poster, how long until it, its hour, «Tú · EG», the title of a special service. The medium adds what comes after. |
| Setlist | medium, large; extra large on the iPad | That service's songs in order with their key; the large one, artist and tempo. On a weekend with two services, SÁB and DOM change the day in place. |
| Tus fechas | medium (three), large (up to six) | Each date is a fader: the higher, the nearer. The top line is today, each line under it a week, or more when the dates are far. |

A tap opens that service, or that song inside it.

**It is written and switched off.** An app that carries a widget cannot be signed until the Apple account has the things
below, and only the account's owner can make them. Until then `project.yml` does not name the extension: the generated app,
its signing and its entitlements are what they were. Only the unit tests compile what the widgets draw (`Widget/Drawing`).

## The switch

One line near the top of `project.yml`:

```yaml
# include: [widget.yml]
```

Uncommented, `xcodegen generate` adds the target `BackstageWidget`, puts it inside the iPhone and iPad app (not the Mac's)
and gives the app the App Group. Commented again, all of it is gone.

A YAML file has one `include`, and the hidden voice test (`probe.yml`, [VOICE_PROBE.md](../../docs/VOICE_PROBE.md)) has its own
commented line. So with the widget on, `ios.yml` and `ios-testflight.yml` put the two in the widget's line
(`include: [widget.yml, probe.yml]`) when a build carries the test. By hand, do the same.

## What it shares, and for how long

The app writes one file, `next-service.json`, in the App Group `group.com.owtBackstage.app` each time it reads the services
(`NextServicePlan`): up to six of the person's own published services, each with its id, date, hour, their seats and a
special one's title; the songs (title, artist, key, tempo, medley) of the ones the Setlist can come to show before the app
reads again; and the words to say from each moment on. Nobody's name, no notes, no messages, and nobody else's service:
`NextServiceTests.testOnlyWhatIsDrawnIsShared` pins every field of the file. The widgets ask no server and hold no session.

- With no service of theirs ahead, or once out of Alabanza, the file holds no service and it says «No tienes servicios
  próximos».
- Signing out and a disabled or deleted account take the file away: «Abre Backstage para ver tu próximo servicio».
- After 14 days without opening the app it says that too, not something old. A change
  made meanwhile (a service moved or unpublished) shows when the app is next opened.
- With no App Group there is no place to write, so today the app writes nothing.
- The seat and the songs hide on a locked phone whose owner turned off widgets' content there (`privacySensitive`; the line
  over the clock leaves the seat out), and VoiceOver does not say them either.
- The day chosen with SÁB or DOM and the day it was chosen are two numbers in the App Group's defaults, which only the widget
  reads and writes. The choice lasts that day, as Inicio's does; then, or signed out, it is taken away.
- A phone just turned on does not let the file be read until it is unlocked once: until then «Abre Backstage», asked for again
  every 15 minutes.
- All the days and hours are Mexico City's. Up to 48 moments are drawn ahead, and more are asked for before they run out.

## Turning it on

In [developer.apple.com](https://developer.apple.com/account/resources), with the account's owner:

1. **Identifiers → + → App Groups:** `group.com.owtBackstage.app`.
2. **Identifiers → `com.owtBackstage.app`:** tick **App Groups**, «Configure», choose that group, save. Apple then marks the
   app's profiles invalid, the Mac's too, so do step 4 in the same sitting.
3. **Identifiers → + → App IDs → App:** `com.owtBackstage.app.widget` (explicit), with **App Groups** and the same group.
4. **Profiles**, all «App Store Connect» and all with the Apple Distribution certificate in use:
   - generate the app's again and download it (iOS);
   - generate the Mac's again and download it (Mac Catalyst), so the next Mac upload still signs;
   - a new one for `com.owtBackstage.app.widget` (iOS).

In GitHub → Settings → Environments → `testflight` → secrets, each as one line of base64 (`base64 -i X.mobileprovision`):

5. replace `IOS_APPSTORE_PROFILE` and `MAC_APPSTORE_PROFILE`; add `IOS_WIDGET_PROFILE`.

In the repo, one pull request:

6. uncomment the `include` line in `project.yml`;
7. make the four changes below in `.github/workflows/ios-testflight.yml`;
8. add `IOS_WIDGET_PROFILE` to `docs/SECRETS.md`, and remove `continue-on-error` and the step that flips the switch from the
   `widget` job in `ios.yml`, or the job itself: the main build then compiles it.

Then «iOS TestFlight» as always. Nothing changes in App Store Connect: the widget travels inside the app.

### `ios-testflight.yml`

After «Install the App Store provisioning profile»:

```yaml
      - name: Install the widget's provisioning profile
        env:
          IOS_WIDGET_PROFILE: ${{ secrets.IOS_WIDGET_PROFILE }}
        run: |
          if [ -z "$IOS_WIDGET_PROFILE" ]; then
            echo "::error::IOS_WIDGET_PROFILE must be a secret of the testflight environment (native/ios/WIDGET.md)."
            exit 1
          fi
          profile="$RUNNER_TEMP/widget.mobileprovision"
          plist="$RUNNER_TEMP/widget-profile.plist"
          printf '%s' "$IOS_WIDGET_PROFILE" | base64 --decode > "$profile" || true
          if ! security cms -D -i "$profile" -o "$plist" 2> /dev/null; then
            echo "::error::IOS_WIDGET_PROFILE is not a provisioning profile."
            exit 1
          fi
          read_key() { /usr/libexec/PlistBuddy -c "Print :$1" "$plist" 2> /dev/null; }
          uuid=$(read_key UUID || true)
          if ! printf '%s' "$uuid" | grep -qE '^[0-9A-Fa-f-]{36}$'; then
            echo "::error::The widget's profile has no UUID."
            exit 1
          fi
          if [ "$(read_key Entitlements:application-identifier || true)" != "2NM4872N5S.com.owtBackstage.app.widget" ]; then
            echo "::error::IOS_WIDGET_PROFILE must be made for com.owtBackstage.app.widget."
            exit 1
          fi
          if ! read_key Entitlements:com.apple.security.application-groups | grep -q "group.com.owtBackstage.app"; then
            echo "::error::The widget's profile lacks the App Group."
            exit 1
          fi
          echo "WIDGET_PROFILE_UUID=$uuid" >> "$GITHUB_ENV"
          for dir in "$HOME/Library/MobileDevice/Provisioning Profiles" "$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"; do
            mkdir -p "$dir"
            cp "$profile" "$dir/$uuid.mobileprovision"
          done
          rm -f "$profile" "$plist"
```

At the end of «Sign the app target manually», the same file for the widget's target:

```bash
          printf '%s\n' \
            "// Written by ios-testflight.yml for this run only." \
            "CODE_SIGN_STYLE = Manual" \
            "CODE_SIGN_IDENTITY = Apple Distribution" \
            "PROVISIONING_PROFILE_SPECIFIER = $WIDGET_PROFILE_UUID" > Support/WidgetSigning.xcconfig
```

In «Sign and upload to TestFlight», a third entry in the same `PlistBuddy` call:

```bash
            -c "Add :provisioningProfiles:com.owtBackstage.app string $PROFILE_UUID" \
            -c "Add :provisioningProfiles:com.owtBackstage.app.widget string $WIDGET_PROFILE_UUID" "$options" || exit 1
```

In «Remove the key, the certificate and the profile»:

```bash
          rm -f "$RUNNER_TEMP/widget.mobileprovision" "$RUNNER_TEMP/widget-profile.plist"
          if [ -n "${WIDGET_PROFILE_UUID:-}" ]; then
            rm -f "$HOME/Library/MobileDevice/Provisioning Profiles/$WIDGET_PROFILE_UUID.mobileprovision" \
              "$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles/$WIDGET_PROFILE_UUID.mobileprovision"
          fi
```

## How it is drawn

- **The sizes.** It was drawn for an iPhone Pro Max (`WidgetDrawn`); `WidgetPen` brings it down or up to any other, and no
  word goes under 11 points. Text grows with the person's up to «xxLarge» (1.2 times) and stops there, accessibility sizes
  included: past it a setlist loses its titles. The poster's figures never grow, nor the words of a desk of four dates or more.
- **What gives way.** The day, the hour and the key are never cut: a long weekday or count is set smaller, a long key widens its
  block, and titles and seats end in «…». The poster's face has no «♭» or «♯», so a key's sign is the system's, set close to its letter. On the
  small one a count as long as «Empieza en 2 h» takes the hour's place. «Después» has room for the day with its hour and a
  short seat, for the seat without the hour, or for the hour alone when the seat is long. The large «Tus fechas» shows one date
  less on the narrowest iPads when a seat needs the room (`FaderDesk`).
- **Colours.** The app's own (`BS`), written again in `WidgetPaint` because `Theme.swift` is not compiled here; `WidgetPaintTests`
  keeps the two equal and every word at 4.5:1. On a day's light the quietest word is `muted`, never `dim`.
- **Out of full colour.** On a tinted or clear Home Screen (`.accented`) and on the Lock Screen (`.vibrant`) all is white and a
  block is a veil at 26 %, which takes the tint. With no card behind (StandBy, an iPad's Lock Screen) the words are the dark
  appearance's and the blocks get corners of their own.

## Where it lives

| File | What |
|---|---|
| `widget.yml` | The target, and what the app's target needs for it. |
| `Widget/BackstageWidgets.swift` | The three widgets, their timeline and how the system wants them drawn. |
| `Widget/Drawing/` | What they draw, with no `@main` and nothing of the app but the plan: compiled into the widget and, for CI, into the unit tests. `WidgetTests`, `WidgetSnapshotTests`. |
| `Widget/PrivacyInfo.xcprivacy` | The extension's own privacy manifest: the App Group's defaults, 1C8F.1. |
| `Backstage/API/NextServicePlan.swift` | The plan, its file and the tap's address. Compiled into both. |
| `Backstage/API/NextServiceShare.swift` | The app's side: which services, which songs, which words from when. `NextServiceTests`. |
| `Support/WidgetSigning.xcconfig` | Its release signing, automatic until the workflow writes the profile. |

CI: the main job of `ios.yml` tests `Widget/Drawing` and draws every size from it (`widgets-*.png` among the screens), with
the widget off. Its `widget` job flips the switch on a throwaway checkout and compiles the app with the extension inside,
unsigned. When that one fails, the check shows red on the pull request but the workflow still passes, so it holds back
neither a merge nor an upload.

Not proved by any of it, and to be looked at on a phone the first time it is on: the system's real tint and glass, StandBy, the
Lock Screen, the touch on SÁB and DOM, and that the system reloads them in time.
