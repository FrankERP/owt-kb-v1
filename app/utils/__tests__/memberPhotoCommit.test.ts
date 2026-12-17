// N-PF1 D1/A6 — the member's own photo writer, moved out of `POST /api/me/photo` (the web route had no
// tests): 5 MB by the claimed size AND the bytes, the MIME list AND the magic bytes, then the store.
// ADR-0095 I8: the bytes go through sharp (≤ 512 px JPEG) onto `memberPhoto.<id>` and the profile's
// `photo`; a member not moved yet is refused («paused»). Runs on the shared fake Content Lake.
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/app/utils/revalidate", () => ({ revalidateServiceViews: vi.fn() }));
const lake = vi.hoisted(() => ({ ref: null as null | import("./__fixtures__/fakeLake").FakeLake }));
vi.mock("@/sanity/lib/serverClient", async () => {
  const { createFakeLake } = await import("./__fixtures__/fakeLake");
  lake.ref = createFakeLake();
  return { serverClient: lake.ref.readClient, writeClient: lake.ref.writeClient };
});

import { signedPhotoUrl } from "../memberPhotoUrl";
import {
  PHOTO_MAX_BYTES,
  PHOTO_MAX_SIDE,
  PHOTO_PAUSED_MESSAGE,
  hasImageMagicBytes,
  setMemberPhoto,
  setOwnPhoto,
} from "../memberPhotoCommit";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const file = (bytes: Uint8Array, type: string, name = "f") => new File([bytes as Uint8Array<ArrayBuffer>], name, { type });
/** A real PNG, wider than the stored maximum so the resize shows. */
const realPng = () =>
  sharp({ create: { width: 1024, height: 600, channels: 3, background: "#f00" } }).png().toBuffer();

const L = () => lake.ref!;

beforeEach(() => {
  vi.stubEnv("MEMBER_PHOTO_URL_SECRET", "x".repeat(40));
  vi.stubEnv("VERCEL_ENV", "production");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

for (const mode of ["public", "moved"] as const) {
  describe(`setOwnPhoto — member stored ${mode}`, () => {
    beforeEach(() => {
      L().reset(mode);
      L().put({ _id: "m1", member_name: "Anel", email: "anel@x.test" });
    });

    it("refuses a missing part", async () => {
      expect(await setOwnPhoto("m1", null)).toEqual({ status: 400, body: { error: "No file provided" } });
    });

    it("refuses a claimed size over 5 MB", async () => {
      const big = new File([new Uint8Array(PHOTO_MAX_BYTES + 1)], "big.jpg", { type: "image/jpeg" });
      expect((await setOwnPhoto("m1", big)).status).toBe(413);
      expect(L().writes).toEqual([]);
    });

    it("refuses a MIME type outside the list, HEIC included", async () => {
      expect((await setOwnPhoto("m1", file(JPEG, "image/heic"))).status).toBe(415);
      expect(L().writes).toEqual([]);
    });

    it("refuses bytes that are not an image whatever the MIME says", async () => {
      const res = await setOwnPhoto("m1", file(new TextEncoder().encode("<svg onload=x>"), "image/png"));
      expect(res).toEqual({ status: 415, body: { error: "El archivo no es una imagen válida." } });
      expect(L().writes).toEqual([]);
    });

    it("refuses magic bytes that sharp cannot decode", async () => {
      const res = await setOwnPhoto("m1", file(JPEG, "image/jpeg", "me.jpg"));
      expect(res).toEqual({ status: 415, body: { error: "El archivo no es una imagen válida." } });
      expect(L().writes).toEqual([]);
    });

    it("answers 404 for a member that is gone", async () => {
      const res = await setOwnPhoto("ghost", file(new Uint8Array(await realPng()), "image/png", "me.png"));
      expect(res).toEqual({ status: 404, body: { error: "Not found" } });
      expect(L().writes).toEqual([]);
    });

    if (mode === "public") {
      it("refuses a member not moved yet («paused») and writes nothing", async () => {
        const before = structuredClone(L().dataDoc("m1"));
        const res = await setOwnPhoto("m1", file(new Uint8Array(await realPng()), "image/png", "me.png"));
        expect(res).toEqual({ status: 409, body: { error: PHOTO_PAUSED_MESSAGE, code: "photo_paused" } });
        expect(L().writes).toEqual([]);
        expect(L().docs.has("memberPhoto.m1")).toBe(false);
        expect(L().dataDoc("m1")).toEqual(before);
      });
    } else {
      it("stores a ≤ 512 px JPEG on memberPhoto and points the profile's photo at it", async () => {
        const res = await setOwnPhoto("m1", file(new Uint8Array(await realPng()), "image/png", "me.png"));
        const stored = L().docs.get("memberPhoto.m1") as Record<string, unknown> | undefined;
        expect(stored).toMatchObject({ _type: "memberPhoto", memberId: "m1", contentType: "image/jpeg" });
        const bytes = Buffer.from(String(stored!.data), "base64");
        const meta = await sharp(bytes).metadata();
        expect(meta.format).toBe("jpeg");
        expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(PHOTO_MAX_SIDE);
        expect(meta.width).toBe(PHOTO_MAX_SIDE);
        const photo = L().dataDoc("m1")!.photo as { key: string; sha256: string; updatedAt: string };
        expect(photo).toEqual({ key: stored!.key, sha256: stored!.sha256, updatedAt: stored!.updatedAt });
        expect(res).toEqual({ status: 200, body: { photoUrl: signedPhotoUrl(photo.key, photo.sha256) } });
        expect(res.body.photoUrl).toMatch(/^https:\/\/owt-backstage\.vercel\.app\/api\/member-photo\//);
        // The stub stays bare: nothing of the photo lands on the public document.
        expect(L().docs.get("m1")).not.toHaveProperty("photo");
        expect(L().docs.get("m1")).not.toHaveProperty("profilePhoto");
      });

      it("stores a tiny image as is (no enlargement), still a JPEG", async () => {
        const tiny = await sharp({ create: { width: 4, height: 4, channels: 3, background: "#f00" } }).png().toBuffer();
        expect((await setOwnPhoto("m1", file(new Uint8Array(tiny), "image/png", "t.png"))).status).toBe(200);
        const meta = await sharp(Buffer.from(String(L().docs.get("memberPhoto.m1")!.data), "base64")).metadata();
        expect(meta).toMatchObject({ format: "jpeg", width: 4, height: 4 });
      });

      it("retries on a conflict and stores against the fresh revision", async () => {
        L().hooks.beforeCommit = () => {
          const p = L().docs.get("memberPrivate.m1")!;
          L().docs.set("memberPrivate.m1", { ...p, member_name: "Anel B", _rev: "raced" });
        };
        const res = await setOwnPhoto("m1", file(new Uint8Array(await realPng()), "image/png", "me.png"));
        expect(res.status).toBe(200);
        expect(L().dataDoc("m1")).toMatchObject({ member_name: "Anel B", photo: { key: expect.any(String) } });
      });
    }
  });

  describe(`setMemberPhoto (admin) — member stored ${mode}`, () => {
    beforeEach(() => {
      L().reset(mode);
      L().put({ _id: "m2", member_name: "Beto" });
    });

    it(mode === "public" ? "refuses a not-moved member with «paused»" : "stores the photo", async () => {
      const res = await setMemberPhoto("m2", file(new Uint8Array(await realPng()), "image/png", "b.png"));
      if (mode === "public") {
        expect(res).toEqual({ ok: false, code: "paused" });
        expect(L().writes).toEqual([]);
      } else {
        const photo = L().dataDoc("m2")!.photo as { key: string; sha256: string };
        expect(res).toEqual({ ok: true, photoUrl: signedPhotoUrl(photo.key, photo.sha256) });
      }
    });

    it("answers gone for a missing member", async () => {
      expect(await setMemberPhoto("ghost", file(new Uint8Array(await realPng()), "image/png"))).toEqual({ ok: false, code: "gone" });
    });

    // AD1 D4: a deleted account's photo is never set again; refused before the file is even read.
    it("refuses a deleted account and writes nothing", async () => {
      L().put({ _id: "m3", member_name: "Exmiembro", disabled: true, accountDeletedAt: "2026-12-15T10:00:00Z" });
      expect(await setMemberPhoto("m3", file(new Uint8Array(await realPng()), "image/png"))).toEqual({ ok: false, code: "member_deleted" });
      expect(L().writes).toEqual([]);
    });
  });
}

describe("hasImageMagicBytes", () => {
  it("recognises the four formats by their magic bytes", () => {
    expect(hasImageMagicBytes(Buffer.from(JPEG))).toBe(true);
    expect(hasImageMagicBytes(Buffer.from(PNG))).toBe(true);
    expect(hasImageMagicBytes(Buffer.from("GIF89a"))).toBe(true);
    expect(hasImageMagicBytes(Buffer.from("RIFF0000WEBP"))).toBe(true);
    expect(hasImageMagicBytes(Buffer.from("RIFF0000WAVE"))).toBe(false);
    expect(hasImageMagicBytes(Buffer.from([0xff]))).toBe(false);
  });
});
