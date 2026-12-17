// Signed member photo URLs (plan 2026-12-16-member-private-data §5 R1 step 6).

import { describe, expect, it } from "vitest";

import {
  PHOTO_BUCKET_SECONDS,
  memberPhotoUrl,
  photoExpiry,
  resolveMemberPhotos,
  signedPhotoUrl,
  verifyPhotoRequest,
  withPhotoUrl,
} from "../memberPhotoUrl";

const ENV = { VERCEL_ENV: "production", MEMBER_PHOTO_URL_SECRET: "s".repeat(40) };
const KEY = "AbCdEfGhIjKlMnOpQrStUv";
const SHA = "0123456789abcdef".repeat(4);
const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);

function parts(url: string) {
  const u = new URL(url);
  return { u, key: u.pathname.split("/").pop()!, params: u.searchParams };
}

describe("signedPhotoUrl", () => {
  it("is absolute, on the canonical origin, and carries no member id", () => {
    const url = signedPhotoUrl(KEY, SHA, ENV, NOW)!;
    expect(url.startsWith("https://owt-backstage.vercel.app/api/member-photo/" + KEY + "?v=0123456789ab&e=")).toBe(true);
  });

  it("stays the same for a whole bucket and always has at least 7 days left", () => {
    const e1 = photoExpiry(NOW);
    const e2 = photoExpiry(NOW + 3 * 24 * 3600 * 1000);
    const bucketStart = Math.floor(NOW / 1000 / PHOTO_BUCKET_SECONDS) * PHOTO_BUCKET_SECONDS;
    expect(e2).toBe(e1);
    expect(e1 - Math.floor(NOW / 1000)).toBeGreaterThanOrEqual(PHOTO_BUCKET_SECONDS);
    expect(e1).toBe(bucketStart + 2 * PHOTO_BUCKET_SECONDS);
  });

  it("is null without the secret or with a short one", () => {
    expect(signedPhotoUrl(KEY, SHA, { VERCEL_ENV: "production" }, NOW)).toBeNull();
    expect(signedPhotoUrl(KEY, SHA, { VERCEL_ENV: "production", MEMBER_PHOTO_URL_SECRET: "short" }, NOW)).toBeNull();
  });
});

describe("verifyPhotoRequest", () => {
  it("accepts its own URL", () => {
    const { key, params } = parts(signedPhotoUrl(KEY, SHA, ENV, NOW)!);
    expect(verifyPhotoRequest(key, params, ENV, NOW)).toEqual({ ok: true, v: "0123456789ab" });
  });

  it("refuses a tampered signature, key, version or expiry", () => {
    const { key, params } = parts(signedPhotoUrl(KEY, SHA, ENV, NOW)!);
    const tamper = (name: string, value: string) => {
      const p = new URLSearchParams(params);
      p.set(name, value);
      return p;
    };
    const s = params.get("s")!;
    expect(verifyPhotoRequest(key, tamper("s", (s[0] === "A" ? "B" : "A") + s.slice(1)), ENV, NOW).ok).toBe(false);
    expect(verifyPhotoRequest("Z" + key.slice(1), params, ENV, NOW).ok).toBe(false);
    expect(verifyPhotoRequest(key, tamper("v", "ffffffffffff"), ENV, NOW).ok).toBe(false);
    expect(verifyPhotoRequest(key, tamper("e", String(Number(params.get("e")) + 1)), ENV, NOW).ok).toBe(false);
  });

  it("refuses an expired URL", () => {
    const { key, params } = parts(signedPhotoUrl(KEY, SHA, ENV, NOW)!);
    const later = Number(params.get("e")) * 1000 + 1;
    expect(verifyPhotoRequest(key, params, ENV, later).ok).toBe(false);
  });

  it("refuses everything when the secret is missing, and another deployment's URL", () => {
    const { key, params } = parts(signedPhotoUrl(KEY, SHA, ENV, NOW)!);
    expect(verifyPhotoRequest(key, params, { VERCEL_ENV: "production" }, NOW).ok).toBe(false);
    expect(verifyPhotoRequest(key, params, { ...ENV, MEMBER_PHOTO_URL_SECRET: "t".repeat(40) }, NOW).ok).toBe(false);
  });
});

describe("memberPhotoUrl", () => {
  it("prefers the uploaded photo, then the public asset, then Google, then null", () => {
    expect(memberPhotoUrl({ _photoKey: KEY, _photoSha: SHA, googlePhotoUrl: "https://g/x" }, ENV)).toMatch(/\/api\/member-photo\//);
    expect(memberPhotoUrl({ _photoAssetUrl: "https://cdn.sanity.io/a.jpg", googlePhotoUrl: "https://g/x" }, ENV)).toBe("https://cdn.sanity.io/a.jpg");
    expect(memberPhotoUrl({ googlePhotoUrl: "https://g/x" }, ENV)).toBe("https://g/x");
    expect(memberPhotoUrl({}, ENV)).toBeNull();
    expect(memberPhotoUrl(null, ENV)).toBeNull();
  });

  it("falls back to Google when the secret is missing", () => {
    expect(memberPhotoUrl({ _photoKey: KEY, _photoSha: SHA, googlePhotoUrl: "https://g/x" }, { VERCEL_ENV: "production" })).toBe("https://g/x");
  });

  it("withPhotoUrl drops the raw keys", () => {
    const out = withPhotoUrl({ _id: "x", name: "A", _photoKey: KEY, _photoSha: SHA, _photoAssetUrl: null, googlePhotoUrl: null }, ENV);
    expect(Object.keys(out).sort()).toEqual(["_id", "googlePhotoUrl", "name", "photoUrl"]);
  });
});

describe("resolveMemberPhotos", () => {
  it("replaces every photo object at any depth with its URL", () => {
    const data = {
      a: [{ name: "x", photo: { _photoValue: true, _photoKey: KEY, _photoSha: SHA, _photoAssetUrl: null, _photoGoogle: null } }],
      b: { photo: { _photoValue: true, _photoKey: null, _photoSha: null, _photoAssetUrl: null, _photoGoogle: "https://g/y" } },
      c: { photo: { _photoValue: true } },
      keep: { _photoValue: false, n: 1 },
    };
    const out = resolveMemberPhotos(data, ENV);
    expect(out.a[0].photo).toMatch(/^https:\/\/owt-backstage\.vercel\.app\/api\/member-photo\//);
    expect(out.b.photo).toBe("https://g/y");
    expect(out.c.photo).toBeNull();
    expect(out.keep).toEqual({ _photoValue: false, n: 1 });
  });
});

describe("sessionPicture and isLegacyAssetPicture", () => {
  it("gives the stable avatar path for any uploaded photo, moved or not", async () => {
    const { sessionPicture, ME_AVATAR_PATH } = await import("../memberPhotoUrl");
    expect(sessionPicture({ _photoKey: KEY, _photoSha: SHA })).toBe(ME_AVATAR_PATH);
    expect(sessionPicture({ _photoAssetUrl: "https://cdn.sanity.io/images/x/y/a.jpg", googlePhotoUrl: "https://lh3.googleusercontent.com/a" })).toBe(ME_AVATAR_PATH);
  });

  it("falls back to the Google photo, then null, and never returns a signed URL", async () => {
    const { sessionPicture } = await import("../memberPhotoUrl");
    expect(sessionPicture({ googlePhotoUrl: "https://lh3.googleusercontent.com/a" })).toBe("https://lh3.googleusercontent.com/a");
    expect(sessionPicture({})).toBeNull();
    expect(sessionPicture(null)).toBeNull();
  });

  it("recognises only a cdn.sanity.io picture as legacy", async () => {
    const { isLegacyAssetPicture } = await import("../memberPhotoUrl");
    expect(isLegacyAssetPicture("https://cdn.sanity.io/images/x/y/a.jpg")).toBe(true);
    expect(isLegacyAssetPicture("https://lh3.googleusercontent.com/a")).toBe(false);
    expect(isLegacyAssetPicture("/api/me/avatar")).toBe(false);
    expect(isLegacyAssetPicture(undefined)).toBe(false);
  });
});
