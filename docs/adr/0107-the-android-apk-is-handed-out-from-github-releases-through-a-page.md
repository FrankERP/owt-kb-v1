# ADR-0107: The Android APK is handed out from GitHub Releases, through a page

**Date:** 2026-12-27 · **Status:** Accepted

## Context

The Android app (ADR-0091) is a signed APK outside any store. Until now the «Android release» workflow left it
as an Actions artifact: a zip that only someone signed in to GitHub with access to the run can download, gone after
30 days. So Frank passed each APK by hand, and «Actualiza Backstage» could only say «Pídele a Frank la versión nueva
de la app». Frank asked (2026-12-27) for an easy way to install it, and chose a web page with a download button that
he can share by WhatsApp: anyone with the link may download, but without an Oasis account nothing opens. The app
should also say when a newer APK is out.

## Decision

- **Where the APK lives:** the public repository's GitHub Releases. The workflow's new `publish` job (the only job
  with `contents: write`; the job that holds the signing key still only reads) creates the release
  `android-v<versionName>-<run>`, «Backstage para Android 1.1.1 (13)», marked latest, with `backstage.apk` and
  `backstage.json` = `{versionCode, versionName, sha256, size, certSha256, publishedAt}`. The artifact stays too.
  Nothing else in the repository makes releases, so `/releases/latest/download/backstage.apk` is always the newest.
- **Only our key:** both jobs run `native/android/scripts/describe-release-apk.sh`, which fails unless the APK
  verifies, has one signer, and that signer's certificate SHA-256 is one listed in `app/appAuth/androidAssetLinks.ts`
  (what `/.well-known/assetlinks.json` already serves), and the package and versionCode are the expected ones. The
  page ignores a `backstage.json` that names another certificate.
- **The page:** `/android` (`app/(public)/android/page.tsx`): plain Spanish, the public pages' look, not indexed
  (robots metadata and `X-Robots-Tag`, in no sitemap). The big button links straight to GitHub's latest asset; the
  version line, the four steps (with «Instalar apps desconocidas» explained), the update promise, the App Store link
  for an iPhone, and «Para revisar que es la nuestra» with the certificate and APK SHA-256. It reads `backstage.json`
  through Next's data cache, revalidated every five minutes (`androidRelease.ts`, the one fetch the public pages'
  guard allows); without a release the button still works and the version line is not shown.
- **The app's question:** `/android/latest.json` answers `{versionCode, versionName, url}` from the same file, or
  204. `AppUpdateChecker` (native/android `core/AppUpdate.kt`) asks at most once a day, compares versionCode with its
  own, and the strip «Hay una versión nueva de Backstage» (`ui/AppUpdateViews.kt`) opens the page on the app's own
  origin, never the answer's `url`; «Ahora no» hides that release until a newer one. «Actualiza Backstage» (the
  server's 426) gets «Descargar la versión nueva», which opens the same page. Perfil shows «Versión 1.1.0 (12)».
- Both paths are public by exact path (`MIDDLEWARE_MATCHER`, `routeMatcher.test.ts`).

## Rejected

- **Firebase App Distribution** (the plan in MOBILE.md until now). Each tester must be invited by email, accept,
  install Firebase's tester app or profile, and sign in to Google; a WhatsApp link to a page is one tap. It would
  also need a service-account key in GitHub's secrets, one more long-lived credential, for what a public release
  does with the workflow's own short-lived token.
- **Google Play** (even an internal or closed track). A developer account ($25, in someone's name, with identity
  verification), a listing, Google's review on every version, and testers who must join a list or a group; for
  about 150 people of one church, a store adds a gatekeeper and a delay and no protection the signature does not
  already give. The same code can still go to Play later.
- **Hosting the APK on Vercel** (Blob or `public/`). One more store to pay for or a 25 MB file in every deploy, and
  the web would be serving a binary it did not build. GitHub Releases are free for a public repository, outside the
  Actions minutes, and keep every old version.
- **Leaving it as an Actions artifact.** It needs a GitHub sign-in with access to the run and expires in 30 days.
- **Making the page only for signed-in members.** Frank's choice: the APK is harmless without an account, and a
  sign-in before the download is one more step for people installing on a new phone.

## Consequences

- The APK is public: anyone can download it and read what it contains (it already held nothing secret; the server
  checks every request). The certificate fingerprint shown is public by nature.
- A release is never made by anything else in this repository. If one ever is (an iOS or web release), «latest»
  would no longer be Android's: name the assets on a fixed tag instead, or make Android's release the only one
  marked latest.
- If the release key ever changed, `androidAssetLinks.ts` and the page's `ANDROID_CERT_SHA256` change together (a
  test keeps them equal), and every phone must uninstall before installing.
- The page depends on GitHub answering within five seconds every five minutes; when it does not, only the version
  line and the APK hash disappear.
