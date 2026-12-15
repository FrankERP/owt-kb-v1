// Native-app sign-in — the Android Digital Asset Links file (ADR-0091, docs/MOBILE.md).
//
// Chrome's Auth Tab hands the verified `https` callback `<origin>/app/callback/android`
// back to our app only when this file, served by our own origin, names the app's
// package AND the SHA-256 of the certificate the APK is signed with. The same
// statement lets a tapped callback link open the app (the manifest's
// autoVerify filter covers that one path only).
//
// The package name and the certificate fingerprint are public (anyone holding the
// APK can read both), so they are code, not configuration. The list starts empty:
// the release key is made on Frank's Mac (native/android/scripts/make-release-key.sh),
// which prints the fingerprint to add here. Until then the file says "no app", which
// is the truth: no signed release exists, and debug builds use the local callback.

export const ANDROID_PACKAGE = "com.owtBackstage.app";

/** SHA-256 of the release signing certificate, as `AA:BB:…` (uppercase hex, colons). */
export const ANDROID_RELEASE_CERT_SHA256: readonly string[] = [];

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
