// GET /api/member-photo/<key> (plan 2026-12-16-member-private-data §5 R1 step 6): only a good
// signature, a live expiry and a matching version get the bytes; everything else is the same 404.

import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: fetchMock } }));

import { GET } from "../route";
import { sha256Hex, signedPhotoUrl } from "@/app/utils/memberPhotoUrl";

const SECRET = "s".repeat(40);
const KEY = "AbCdEfGhIjKlMnOpQrStUv";
const BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
const SHA = sha256Hex(BYTES);
const DOC = { data: BYTES.toString("base64"), sha256: SHA, contentType: "image/jpeg" };

function call(url: string) {
  const u = new URL(url);
  const key = decodeURIComponent(u.pathname.split("/").pop()!);
  return GET(new NextRequest(u), { params: Promise.resolve({ key }) });
}

function goodUrl(nowMs = Date.now()) {
  return signedPhotoUrl(KEY, SHA, { VERCEL_ENV: "production", MEMBER_PHOTO_URL_SECRET: SECRET }, nowMs)!;
}

beforeEach(() => {
  vi.stubEnv("MEMBER_PHOTO_URL_SECRET", SECRET);
  vi.stubEnv("VERCEL_ENV", "production");
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(DOC);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("GET /api/member-photo/[key]", () => {
  it("answers the bytes for a good URL, privately cached until the expiry", async () => {
    const res = await call(goodUrl());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const cc = res.headers.get("cache-control")!;
    expect(cc).toMatch(/^private, max-age=\d+$/);
    const maxAge = Number(cc.split("=")[1]);
    expect(maxAge).toBeGreaterThanOrEqual(7 * 24 * 3600 - 5);
    expect(maxAge).toBeLessThanOrEqual(14 * 24 * 3600);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(BYTES);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]).toEqual({ key: KEY });
  });

  it("refuses a tampered signature with no read", async () => {
    const url = new URL(goodUrl());
    const s = url.searchParams.get("s")!;
    url.searchParams.set("s", (s[0] === "A" ? "B" : "A") + s.slice(1));
    const res = await call(url.toString());
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses another key under the same signature with no read", async () => {
    const res = await call(goodUrl().replace(KEY, "ZZZZZZZZZZZZZZZZZZZZZZ"));
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses an expired URL with no read", async () => {
    const url = goodUrl(Date.now() - 30 * 24 * 3600 * 1000);
    const res = await call(url);
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a URL whose version no longer matches the stored photo", async () => {
    fetchMock.mockResolvedValue({ ...DOC, sha256: "f".repeat(64) });
    const res = await call(goodUrl());
    expect(res.status).toBe(404);
  });

  it("refuses a missing document", async () => {
    fetchMock.mockResolvedValue(null);
    const res = await call(goodUrl());
    expect(res.status).toBe(404);
  });

  it("refuses a damaged document whose bytes do not hash to its sha256", async () => {
    fetchMock.mockResolvedValue({ ...DOC, data: Buffer.from("other").toString("base64") });
    const res = await call(goodUrl());
    expect(res.status).toBe(404);
  });

  it("refuses missing or malformed parameters with no read", async () => {
    const base = goodUrl().split("?")[0];
    for (const q of ["", "?v=0123456789ab", "?v=x&e=1&s=y"]) {
      const res = await call(base + q);
      expect(res.status).toBe(404);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers 503 without the secret, before anything else", async () => {
    const url = goodUrl();
    vi.stubEnv("MEMBER_PHOTO_URL_SECRET", "");
    const res = await call(url);
    expect(res.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not sign another deployment's URL", async () => {
    const url = signedPhotoUrl(KEY, SHA, { VERCEL_ENV: "production", MEMBER_PHOTO_URL_SECRET: "t".repeat(40) })!;
    const res = await call(url);
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers 503 when the read fails", async () => {
    fetchMock.mockRejectedValue(new Error("down"));
    const res = await call(goodUrl());
    expect(res.status).toBe(503);
  });
});
