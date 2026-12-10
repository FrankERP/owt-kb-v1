// N-PF1 D1/A6 — the member's own photo writer, moved out of `POST /api/me/photo` (the web route had no
// tests): 5 MB by the claimed size AND the bytes, the MIME list AND the magic bytes, then the upload.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/app/utils/revalidate", () => ({ revalidateServiceViews: vi.fn() }));
const upload = vi.hoisted(() => vi.fn());
const commit = vi.hoisted(() => vi.fn());
const set = vi.hoisted(() => vi.fn());
vi.mock("@/sanity/lib/serverClient", () => ({
  writeClient: { assets: { upload }, patch: () => ({ set: (f: unknown) => (set(f), { commit }) }) },
}));

import { PHOTO_MAX_BYTES, hasImageMagicBytes, setOwnPhoto } from "../memberPhotoCommit";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const file = (bytes: Uint8Array, type: string, name = "f") => new File([bytes as Uint8Array<ArrayBuffer>], name, { type });

beforeEach(() => {
  upload.mockReset().mockResolvedValue({ _id: "image-abc", url: "https://cdn/x.jpg" });
  commit.mockReset().mockResolvedValue({});
  set.mockReset();
});

describe("setOwnPhoto", () => {
  it("refuses a missing part", async () => {
    expect(await setOwnPhoto("m1", null)).toEqual({ status: 400, body: { error: "No file provided" } });
  });

  it("refuses a claimed size over 5 MB", async () => {
    const big = new File([new Uint8Array(PHOTO_MAX_BYTES + 1)], "big.jpg", { type: "image/jpeg" });
    expect((await setOwnPhoto("m1", big)).status).toBe(413);
    expect(upload).not.toHaveBeenCalled();
  });

  it("refuses a MIME type outside the list, HEIC included", async () => {
    expect((await setOwnPhoto("m1", file(JPEG, "image/heic"))).status).toBe(415);
  });

  it("refuses bytes that are not an image whatever the MIME says", async () => {
    const res = await setOwnPhoto("m1", file(new TextEncoder().encode("<svg onload=x>"), "image/png"));
    expect(res).toEqual({ status: 415, body: { error: "El archivo no es una imagen válida." } });
    expect(upload).not.toHaveBeenCalled();
  });

  it("uploads a real image and points profilePhoto at the asset", async () => {
    const res = await setOwnPhoto("m1", file(JPEG, "image/jpeg", "me.jpg"));
    expect(res).toEqual({ status: 200, body: { photoUrl: "https://cdn/x.jpg" } });
    expect(set).toHaveBeenCalledWith({ profilePhoto: { _type: "image", asset: { _type: "reference", _ref: "image-abc" } } });
  });

  it("recognises the four formats by their magic bytes", () => {
    expect(hasImageMagicBytes(Buffer.from(JPEG))).toBe(true);
    expect(hasImageMagicBytes(Buffer.from(PNG))).toBe(true);
    expect(hasImageMagicBytes(Buffer.from("GIF89a"))).toBe(true);
    expect(hasImageMagicBytes(Buffer.from("RIFF0000WEBP"))).toBe(true);
    expect(hasImageMagicBytes(Buffer.from("RIFF0000WAVE"))).toBe(false);
    expect(hasImageMagicBytes(Buffer.from([0xff]))).toBe(false);
  });
});
