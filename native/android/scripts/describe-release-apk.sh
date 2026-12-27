#!/usr/bin/env bash
# Checks a signed release APK and writes what GitHub Releases hands out (ADR-0105).
#
#   describe-release-apk.sh <app-release.apk> <expected versionCode> [out-dir]
#
# Fails unless:
#   - the APK's signature verifies and exactly one certificate signed it;
#   - that signer's certificate SHA-256 is one the server already trusts, i.e. one listed in
#     app/appAuth/androidAssetLinks.ts (the same value /.well-known/assetlinks.json serves). An APK signed with any
#     other key would not get the sign-in back from Chrome, and must never reach the download page;
#   - the package is com.owtBackstage.app and its versionCode is the one given (the workflow's run number).
# With out-dir, writes out-dir/backstage.apk (a copy) and out-dir/backstage.json:
#   {versionCode, versionName, sha256, size, certSha256, publishedAt}
# and prints `version_name=…` and `version_code=…` lines (for $GITHUB_OUTPUT).
#
# Run by .github/workflows/android-release.yml twice: in the build job (so a wrong key fails before anything is
# uploaded) and in the publish job (which holds the write token and so trusts nothing it did not check itself).
# Needs the Android SDK's build-tools (apksigner, aapt2), jq and sha256sum: all on GitHub's ubuntu-latest.
set -euo pipefail

apk="${1:?usage: describe-release-apk.sh <apk> <versionCode> [out-dir]}"
expected_code="${2:?usage: describe-release-apk.sh <apk> <versionCode> [out-dir]}"
out="${3:-}"
repo_root="$(cd "$(dirname "$0")/../../.." && pwd)"
links="$repo_root/app/appAuth/androidAssetLinks.ts"
package="com.owtBackstage.app"

die() { echo "::error::$*" >&2; exit 1; }

[ -f "$apk" ] || die "No APK at $apk"
[ -f "$links" ] || die "No $links"
build_tools="$(ls -d "${ANDROID_HOME:?ANDROID_HOME is not set}"/build-tools/*/ | sort -V | tail -n 1)"

# 1. The signature and its one certificate. apksigner prints the digest as lowercase hex without colons, on a line whose
# start depends on its version: «Signer #1 certificate …» up to build-tools 36, «V2 Signer: certificate …» after (the
# first release run failed on that, 2026-12-27), once per signature scheme. So what is counted is the certificates.
certs="$("${build_tools}apksigner" verify --print-certs "$apk")" || die "The APK's signature does not verify"
cert="$(printf '%s\n' "$certs" |
  sed -nE 's/^(V[0-9.]+ )?Signer( #[0-9]+| \([^)]*\))?:? certificate SHA-256 digest: *([0-9a-fA-F]{64})$/\3/p' |
  tr 'A-F' 'a-f' | sort -u)"
signers="$(printf '%s' "$cert" | grep -c . || true)"
[ "$signers" = "1" ] || die "Expected exactly one signing certificate, found $signers"

# 2. The fingerprints the server trusts: every "AA:BB:…" (32 bytes) in androidAssetLinks.ts.
trusted="$(grep -oE '"([0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}"' "$links" | tr -d '":' | tr 'A-F' 'a-f')"
[ -n "$trusted" ] || die "androidAssetLinks.ts lists no certificate"
printf '%s\n' "$trusted" | grep -qx "$cert" ||
  die "The APK is signed with certificate $cert, which app/appAuth/androidAssetLinks.ts does not list. Not publishing it."

# 3. Package and version, read from the APK itself.
# Whole output first: `| head` would close the pipe early, and with pipefail aapt2's SIGPIPE fails the script.
badging="$("${build_tools}aapt2" dump badging "$apk")" || die "aapt2 could not read the APK"
badging="$(printf '%s\n' "$badging" | sed -n '1p')"
got_package="$(printf '%s' "$badging" | sed -n "s/^package: name='\([^']*\)'.*/\1/p")"
version_code="$(printf '%s' "$badging" | sed -n "s/.* versionCode='\([0-9]*\)'.*/\1/p")"
version_name="$(printf '%s' "$badging" | sed -n "s/.* versionName='\([^']*\)'.*/\1/p")"
[ "$got_package" = "$package" ] || die "The APK's package is '$got_package', not $package"
[ "$version_code" = "$expected_code" ] || die "The APK's versionCode is '$version_code', expected $expected_code"
printf '%s' "$version_name" | grep -qE '^[0-9]+(\.[0-9]+){0,3}$' || die "Unexpected versionName '$version_name'"

colon_cert="$(printf '%s' "$cert" | tr 'a-f' 'A-F' | sed 's/../&:/g; s/:$//')"
echo "Certificate $colon_cert is trusted; $package $version_name ($version_code)." >&2

if [ -n "$out" ]; then
  mkdir -p "$out"
  cp "$apk" "$out/backstage.apk"
  sha="$(sha256sum "$out/backstage.apk" | cut -d' ' -f1)"
  size="$(wc -c < "$out/backstage.apk" | tr -d ' ')"
  jq -n \
    --argjson versionCode "$version_code" \
    --arg versionName "$version_name" \
    --arg sha256 "$sha" \
    --argjson size "$size" \
    --arg certSha256 "$colon_cert" \
    --arg publishedAt "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    '{versionCode: $versionCode, versionName: $versionName, sha256: $sha256, size: $size, certSha256: $certSha256, publishedAt: $publishedAt}' \
    > "$out/backstage.json"
  cat "$out/backstage.json" >&2
fi

echo "version_name=$version_name"
echo "version_code=$version_code"
