# The widget: your next service

A Home Screen widget (small) and two for the Lock Screen (the line over the clock, the rectangle under it): how long until
your next service, its day, its hour (and its title when it is not the weekday again), and your seat. A tap opens that service. The iPhone and the iPad only.

**It is written and switched off.** An app that carries a widget cannot be signed until the Apple account has the things
below, and only the account's owner can make them. Until then `project.yml` does not name the widget: the generated project,
its signing and its entitlements are what they were.

## The switch

One line near the top of `project.yml`:

```yaml
# include: [widget.yml]
```

Uncommented, `xcodegen generate` adds the target `BackstageWidget`, puts it inside the iPhone and iPad app (not the Mac's)
and gives the app the App Group. Commented again, all of it is gone.

## What it shares, and for how long

The app writes one file, `next-service.json`, in the App Group `group.com.owtBackstage.app` each time it reads the services
(`NextServicePlan`): up to three of the person's own published services, each with its id, date, title, hour and their seat,
and the words to say from each moment on. No names, songs or messages, and nobody else's service. The widget asks no server
and holds no session.

- With no service of theirs ahead, or once out of Alabanza, the file holds no service and it says «No tienes servicios
  próximos».
- Signing out and a disabled or deleted account take the file away: «Abre Backstage para ver tu próximo servicio».
- After 14 days without opening the app it says that too, not something old. A change
  made meanwhile (a service moved or unpublished) shows when the app is next opened.
- With no App Group there is no place to write, so today the app writes nothing.
- The seat hides on a locked phone whose owner turned off widgets' content there (`privacySensitive`).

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

## Where it lives

| File | What |
|---|---|
| `widget.yml` | The target, and what the app's target needs for it. |
| `Widget/NextServiceWidget.swift` | The widget: it reads the plan and draws it. |
| `Backstage/API/NextServicePlan.swift` | The plan, its file and the tap's address. Compiled into both. |
| `Backstage/API/NextServiceShare.swift` | The app's side: which services, which words from when. `NextServiceTests`. |
| `Support/WidgetSigning.xcconfig` | Its release signing, automatic until the workflow writes the profile. |

CI: `ios.yml`'s `widget` job flips the switch on a throwaway checkout and compiles the app with the widget inside, unsigned.
When it fails, that check shows red on the pull request but the workflow still passes, so it holds back neither a merge nor
an upload.
