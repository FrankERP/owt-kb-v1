// The Android APK's page and JSON (ADR-0105): what backstage.json must look like, what the page and the route say,
// and that a missing or odd release still leaves the button.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ANDROID_RELEASE_CERT_SHA256 } from "@/app/appAuth/androidAssetLinks";
import {
  ANDROID_APK_URL,
  ANDROID_CERT_SHA256,
  ANDROID_PAGE_URL,
  ANDROID_RELEASE_JSON_URL,
  IOS_APP_STORE_URL,
  RELEASE_REVALIDATE_SECONDS,
  colonHex,
  latestJson,
  megabytes,
  parseAndroidRelease,
  publishedDay,
  readAndroidRelease,
  versionLine,
} from "../android/androidRelease";
import AndroidPage, * as pageModule from "../android/page";
import * as routeModule from "../android/latest.json/route";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "../../..");

const SHA = "a".repeat(64);
const good = {
  versionCode: 13,
  versionName: "1.1.1",
  sha256: SHA.toUpperCase(),
  size: 24_312_345,
  certSha256: ANDROID_CERT_SHA256.replace(/:/g, "").toLowerCase(),
  publishedAt: "2026-12-27T03:10:00Z",
};

function stubFetch(answer: () => Promise<Response>) {
  const fake = vi.fn(answer);
  vi.stubGlobal("fetch", fake);
  return fake;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("backstage.json", () => {
  it("names the certificate the server already trusts", () => {
    expect([ANDROID_CERT_SHA256]).toEqual([...ANDROID_RELEASE_CERT_SHA256]);
  });

  it("reads a good file, normalising the hashes and the date", () => {
    expect(parseAndroidRelease(good)).toEqual({
      versionCode: 13,
      versionName: "1.1.1",
      sha256: SHA,
      size: 24_312_345,
      certSha256: ANDROID_CERT_SHA256,
      publishedAt: "2026-12-27T03:10:00.000Z",
    });
  });

  it("refuses anything missing, odd, or signed with another key", () => {
    const bad: unknown[] = [
      null,
      "x",
      [],
      { ...good, versionCode: 0 },
      { ...good, versionCode: 1.5 },
      { ...good, versionCode: "13" },
      { ...good, versionName: "uno" },
      { ...good, sha256: "abc" },
      { ...good, size: 0 },
      { ...good, certSha256: "b".repeat(64) },
      { ...good, certSha256: undefined },
      { ...good, publishedAt: "ayer" },
    ];
    for (const raw of bad) expect(parseAndroidRelease(raw), JSON.stringify(raw)).toBeNull();
  });

  it("writes hashes as the page shows them", () => {
    expect(colonHex("9bba04769e920bca32ca3d3e4c138df80323ddd8f467fca76b2d37e08d5f22e2")).toBe(ANDROID_CERT_SHA256);
    expect(colonHex(ANDROID_CERT_SHA256)).toBe(ANDROID_CERT_SHA256);
    expect(colonHex("9B:BA")).toBeNull();
    expect(colonHex(42)).toBeNull();
  });

  it("says the version, the day in Mexico City and the size", () => {
    // 03:10 UTC on the 27th is still the 26th in Mexico City.
    expect(publishedDay("2026-12-27T03:10:00Z")).toBe("26 de diciembre de 2026");
    expect(megabytes(24_312_345)).toBe("24.3 MB");
    expect(versionLine(parseAndroidRelease(good)!)).toBe("Versión 1.1.1 (13) · 26 de diciembre de 2026 · 24.3 MB");
  });

  it("the app's JSON carries only what it compares, and the page", () => {
    expect(latestJson(parseAndroidRelease(good)!)).toEqual({ versionCode: 13, versionName: "1.1.1", url: ANDROID_PAGE_URL });
  });

  it("downloads from the public repository's latest release", () => {
    expect(ANDROID_APK_URL).toBe("https://github.com/FrankERP/owt-kb-v1/releases/latest/download/backstage.apk");
    expect(ANDROID_RELEASE_JSON_URL).toBe("https://github.com/FrankERP/owt-kb-v1/releases/latest/download/backstage.json");
  });

  it("the iPhone link is the one the iOS app uses", () => {
    const swift = readFileSync(path.join(REPO, "native/ios/Backstage/API/APIClient.swift"), "utf8");
    expect(swift).toContain(`static let appStoreURL = URL(string: "${IOS_APP_STORE_URL}")!`);
  });

  it("the page the app opens is this one", () => {
    const kotlin = readFileSync(path.join(REPO, "native/android/core/src/main/kotlin/com/owtbackstage/core/AppUpdate.kt"), "utf8");
    expect(kotlin).toContain('const val PAGE_PATH = "/android"');
    expect(kotlin).toContain('const val LATEST_PATH = "/android/latest.json"');
    expect(ANDROID_PAGE_URL).toBe("https://owt-backstage.vercel.app/android");
  });

  it("the workflow publishes the two assets the page reads, with the trusted certificate", () => {
    const yml = readFileSync(path.join(REPO, ".github/workflows/android-release.yml"), "utf8");
    expect(yml).toContain("backstage.apk");
    expect(yml).toContain("backstage.json");
    expect(yml).toContain("app/appAuth/androidAssetLinks.ts");
    expect(yml).toContain("--latest");
  });

  it("the hidden voice test never becomes the release people are offered (docs/VOICE_PROBE.md)", () => {
    const yml = readFileSync(path.join(REPO, ".github/workflows/android-release.yml"), "utf8");
    const probe = yml.split("offered to nobody")[1].split("- name:")[0];
    expect(probe).toContain("if: ${{ inputs.voice_probe }}");
    expect(probe).toContain("--latest=false");
    expect(probe).toContain("--prerelease");
    const release = yml.split("Publish it as the latest release")[1];
    expect(release).toContain("if: ${{ !inputs.voice_probe }}");
    // The iPhone's switch stays off in the repository: only the workflows turn it on, in their own copy.
    expect(readFileSync(path.join(REPO, "native/ios/project.yml"), "utf8")).toMatch(/^# include: \[probe\.yml\]$/m);
  });
});

describe("reading the release", () => {
  it("asks GitHub through the five-minute cache", async () => {
    const fake = stubFetch(async () => Response.json(good));
    expect((await readAndroidRelease())?.versionCode).toBe(13);
    expect(fake).toHaveBeenCalledTimes(1);
    const [url, init] = fake.mock.calls[0] as unknown as [string, { next?: { revalidate?: number } }];
    expect(url).toBe(ANDROID_RELEASE_JSON_URL);
    expect(init.next?.revalidate).toBe(RELEASE_REVALIDATE_SECONDS);
  });

  it("is null when there is no release, GitHub fails, or the file is not JSON", async () => {
    stubFetch(async () => new Response("Not Found", { status: 404 }));
    expect(await readAndroidRelease()).toBeNull();
    stubFetch(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await readAndroidRelease()).toBeNull();
    stubFetch(async () => new Response("<html>", { status: 200 }));
    expect(await readAndroidRelease()).toBeNull();
  });

  it("the page and the route are made again every five minutes", () => {
    expect(RELEASE_REVALIDATE_SECONDS).toBe(300);
    expect(pageModule.revalidate).toBe(RELEASE_REVALIDATE_SECONDS);
    expect(routeModule.revalidate).toBe(RELEASE_REVALIDATE_SECONDS);
    expect(pageModule.dynamic).toBe("force-static");
    expect(routeModule.dynamic).toBe("force-static");
  });
});

describe("the /android page", () => {
  it("is not indexed", () => {
    expect(pageModule.metadata.robots).toEqual({ index: false, follow: false });
  });

  it("shows the button, the version, the steps and both hashes", async () => {
    stubFetch(async () => Response.json(good));
    const html = renderToStaticMarkup(await AndroidPage());
    expect(html).toContain(`href="${ANDROID_APK_URL}"`);
    expect(html).toContain("Descargar Backstage para Android");
    expect(html).toContain("Versión 1.1.1 (13) · 26 de diciembre de 2026 · 24.3 MB");
    expect(html).toContain("Instalar apps desconocidas");
    expect(html).toContain("no pierdes nada");
    expect(html).toContain(`href="${IOS_APP_STORE_URL}"`);
    expect(html).toContain("Para revisar que es la nuestra");
    expect(html).toContain(ANDROID_CERT_SHA256);
    expect(html).toContain(SHA);
  });

  it("without a release still offers the button, with no version line or APK hash", async () => {
    stubFetch(async () => new Response("Not Found", { status: 404 }));
    const html = renderToStaticMarkup(await AndroidPage());
    expect(html).toContain(`href="${ANDROID_APK_URL}"`);
    expect(html).not.toContain("Versión ");
    expect(html).toContain(ANDROID_CERT_SHA256);
    expect(html).not.toContain("Huella del archivo");
  });
});

describe("/android/latest.json", () => {
  it("answers the release for the app, not indexed", async () => {
    stubFetch(async () => Response.json(good));
    const res = await routeModule.GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(await res.json()).toEqual({ versionCode: 13, versionName: "1.1.1", url: ANDROID_PAGE_URL });
  });

  it("answers 204 with no body when there is no release", async () => {
    stubFetch(async () => new Response("Not Found", { status: 404 }));
    const res = await routeModule.GET();
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });
});
