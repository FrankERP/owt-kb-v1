// The Android APK's one home (ADR-0105): the public repository's GitHub Releases. The «Android release» workflow
// (.github/workflows/android-release.yml) publishes each signed APK there as the latest release, with two assets:
// `backstage.apk` and `backstage.json` (versionCode, versionName, sha256, size, certSha256, publishedAt). Nothing else
// in the repository makes a release, so GitHub's `/releases/latest/download/<asset>` is always the newest APK.
//
// This file is the ONE place under app/(public) allowed to fetch (publicPagesStatic.test.ts), and it fetches one fixed
// public URL with no cookie, header, env or session: the /android page and /android/latest.json read it through Next's
// data cache, so GitHub is asked at most once every five minutes whatever the traffic. A missing release, a slow or
// failing GitHub, or a file that does not look like ours all end the same way: null, and the page still offers the
// button (the download link does not depend on this file).

export const ANDROID_RELEASES_REPO = "FrankERP/owt-kb-v1";
const LATEST = `https://github.com/${ANDROID_RELEASES_REPO}/releases/latest/download`;

/** The big button: always the newest APK, straight from GitHub. */
export const ANDROID_APK_URL = `${LATEST}/backstage.apk`;
/** What the workflow wrote about that APK. */
export const ANDROID_RELEASE_JSON_URL = `${LATEST}/backstage.json`;

/** The page the app's strip and «Actualiza Backstage» open (`AppUpdate.PAGE_PATH` in native/android core). */
export const ANDROID_PAGE_URL = "https://owt-backstage.vercel.app/android";

/** The iPhone's way in (native/ios APIClient.swift `appStoreURL`). */
export const IOS_APP_STORE_URL = "https://apps.apple.com/mx/app/id6838949445";

/** Five minutes: a new release shows up soon after it is published, and GitHub is asked rarely. */
export const RELEASE_REVALIDATE_SECONDS = 300;

/**
 * SHA-256 of the release signing certificate, the same value as `ANDROID_RELEASE_CERT_SHA256` in
 * app/appAuth/androidAssetLinks.ts (the public pages may not import app/appAuth; a test keeps the two equal). The
 * workflow refuses to publish an APK signed with anything else, and a backstage.json that names another one is ignored.
 */
export const ANDROID_CERT_SHA256 = "9B:BA:04:76:9E:92:0B:CA:32:CA:3D:3E:4C:13:8D:F8:03:23:DD:D8:F4:67:FC:A7:6B:2D:37:E0:8D:5F:22:E2";

export type AndroidRelease = {
  versionCode: number;
  versionName: string;
  /** SHA-256 of backstage.apk, lowercase hex as `sha256sum` prints it. */
  sha256: string;
  /** Bytes. */
  size: number;
  /** The signing certificate, as `AA:BB:…`. */
  certSha256: string;
  /** ISO 8601, UTC. */
  publishedAt: string;
};

/** «9bba04…» or «9B:BA:04:…» → «9B:BA:04:…»; anything that is not 32 bytes of hex → null. */
export function colonHex(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const hex = raw.replace(/:/g, "").trim();
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return null;
  return hex.toUpperCase().match(/../g)!.join(":");
}

/** Pure: backstage.json → a release, or null when anything is missing, odd, or signed by another key. */
export function parseAndroidRelease(raw: unknown): AndroidRelease | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const { versionCode, versionName, sha256, size, certSha256, publishedAt } = o;
  if (typeof versionCode !== "number" || !Number.isInteger(versionCode) || versionCode <= 0) return null;
  if (typeof versionName !== "string" || !/^\d+(\.\d+){0,3}$/.test(versionName.trim())) return null;
  if (typeof sha256 !== "string" || !/^[0-9a-fA-F]{64}$/.test(sha256)) return null;
  if (typeof size !== "number" || !Number.isInteger(size) || size <= 0) return null;
  if (colonHex(certSha256) !== ANDROID_CERT_SHA256) return null;
  if (typeof publishedAt !== "string" || Number.isNaN(Date.parse(publishedAt))) return null;
  return {
    versionCode,
    versionName: versionName.trim(),
    sha256: sha256.toLowerCase(),
    size,
    certSha256: ANDROID_CERT_SHA256,
    publishedAt: new Date(publishedAt).toISOString(),
  };
}

/** «26 de diciembre de 2026», on Mexico City's calendar. */
export function publishedDay(iso: string): string {
  return new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Mexico_City" }).format(
    new Date(iso),
  );
}

/** «24.3 MB». */
export function megabytes(size: number): string {
  return `${(size / 1_000_000).toFixed(1)} MB`;
}

/** «Versión 1.1.1 (13) · 26 de diciembre de 2026 · 24.3 MB»: the same «Versión x (y)» the app shows in Perfil. */
export function versionLine(release: AndroidRelease): string {
  return `Versión ${release.versionName} (${release.versionCode}) · ${publishedDay(release.publishedAt)} · ${megabytes(release.size)}`;
}

/** What /android/latest.json answers: only what the app compares, and where to send people. */
export function latestJson(release: AndroidRelease): { versionCode: number; versionName: string; url: string } {
  return { versionCode: release.versionCode, versionName: release.versionName, url: ANDROID_PAGE_URL };
}

/** The latest release as GitHub has it, through Next's data cache; null on any failure. Never throws. */
export async function readAndroidRelease(): Promise<AndroidRelease | null> {
  try {
    const res = await fetch(ANDROID_RELEASE_JSON_URL, {
      next: { revalidate: RELEASE_REVALIDATE_SECONDS },
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return null;
    return parseAndroidRelease(await res.json());
  } catch {
    return null;
  }
}
