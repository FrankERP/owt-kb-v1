// Native-app sign-in — the Android Digital Asset Links file (ADR-0091, docs/MOBILE.md).
//
// Chrome's Auth Tab hands the verified `https` callback `<origin>/app/callback/android`
// back to our app only when this file, served by our own origin, names the app's
// package AND the SHA-256 of the certificate the APK is signed with. The same
// statement lets a tapped callback link open the app (the manifest's
// autoVerify filter covers that one path only).
//
// The package name and the certificate fingerprint are public (anyone holding the
// APK can read both), so they are code, not configuration. The release key was made
// on Frank's Mac on 2026-12-16 (native/android/scripts/make-release-key.sh), which
// printed this fingerprint. Debug builds are not listed: they use the local callback.

export const ANDROID_PACKAGE = "com.owtBackstage.app";

/** SHA-256 of the release signing certificate, as `AA:BB:…` (uppercase hex, colons). */
export const ANDROID_RELEASE_CERT_SHA256: readonly string[] = [
  "9B:BA:04:76:9E:92:0B:CA:32:CA:3D:3E:4C:13:8D:F8:03:23:DD:D8:F4:67:FC:A7:6B:2D:37:E0:8D:5F:22:E2",
];

/** The Android sign-in callback path the statement exists for. */
export const ANDROID_CALLBACK_PATH = "/app/callback/android";

export function androidAssetLinks() {
  if (ANDROID_RELEASE_CERT_SHA256.length === 0) return [];
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: ANDROID_PACKAGE,
        sha256_cert_fingerprints: [...ANDROID_RELEASE_CERT_SHA256],
      },
    },
  ];
}
