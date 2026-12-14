// The Android Digital Asset Links file (ADR-0091): names exactly our package with the
// release certificate, is served as plain JSON with no cookie and no I/O, and says
// "no app" until the release key exists.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GET } from "@/app/api/app/association/android/route";
import {
  ANDROID_CALLBACK_PATH,
  ANDROID_PACKAGE,
  ANDROID_RELEASE_CERT_SHA256,
  androidAssetLinks,
} from "@/app/appAuth/androidAssetLinks";
import { verifiedCallbackFor } from "@/app/appAuth/clients";

describe("assetlinks.json", () => {
  it("names the app's release package, the one the Gradle build produces", () => {
    const gradle = readFileSync(join(process.cwd(), "native/android/app/build.gradle.kts"), "utf8");
    expect(gradle).toContain(`applicationId = "${ANDROID_PACKAGE}"`);
  });

  it("the callback it exists for is the Android client's verified callback, filtered in the manifest", () => {
    const origin = "https://owt-backstage.vercel.app";
    expect(`${origin}${ANDROID_CALLBACK_PATH}`).toBe(verifiedCallbackFor("backstage-android", origin));
    const manifest = readFileSync(join(process.cwd(), "native/android/app/src/main/AndroidManifest.xml"), "utf8");
    expect(manifest).toContain(`android:path="${ANDROID_CALLBACK_PATH}"`);
  });

  it("every fingerprint is a SHA-256 written the way Google's verifier compares it", () => {
    for (const fp of ANDROID_RELEASE_CERT_SHA256) expect(fp).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  });

  it("is an empty list while no release certificate is known, one statement once it is", () => {
    const links = androidAssetLinks();
    if (ANDROID_RELEASE_CERT_SHA256.length === 0) {
      expect(links).toEqual([]);
    } else {
      expect(links).toEqual([
        {
          relation: ["delegate_permission/common.handle_all_urls"],
          target: {
            namespace: "android_app",
            package_name: ANDROID_PACKAGE,
            sha256_cert_fingerprints: [...ANDROID_RELEASE_CERT_SHA256],
          },
        },
      ]);
    }
  });

  it("is served as JSON with no cookie", async () => {
    const res = GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await res.json()).toEqual(androidAssetLinks());
  });

  it("the route does no I/O: it imports nothing but the asset links", () => {
    const src = readFileSync(join(process.cwd(), "app/api/app/association/android/route.ts"), "utf8");
    const imports = [...src.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]);
    expect(imports).toEqual(["@/app/appAuth/androidAssetLinks"]);
  });
});
