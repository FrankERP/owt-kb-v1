// GET /api/me/avatar (plan 2026-12-16-member-private-data §5 R1 step 6): the signed-in member's own
// photo at a stable path, against a real GROQ fake in both storage shapes.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeLake, LAKE_MODES } from "@/app/utils/__tests__/__fixtures__/fakeLake";

const lake = vi.hoisted(() => ({ current: null as null | ReturnType<typeof import("@/app/utils/__tests__/__fixtures__/fakeLake").createFakeLake> }));
const sessionMock = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/serverClient", () => ({
  serverClient: { fetch: (q: string, p?: Record<string, unknown>) => lake.current!.fetch(q, p) },
  writeClient: {},
}));
vi.mock("@/app/utils/authGuards", () => ({ requireActiveSession: sessionMock }));

import { GET } from "../route";
import { sha256Hex } from "@/app/utils/memberPhotoUrl";

const BYTES = Buffer.from([0xff, 0xd8, 9, 8, 7, 0xff, 0xd9]);
const SHA = sha256Hex(BYTES);
const ASSET = "https://cdn.sanity.io/images/ebb8vcnk/production/abc-64x64.jpg";

beforeEach(() => {
  lake.current = createFakeLake();
  sessionMock.mockReset();
  sessionMock.mockResolvedValue({ user: { sanityId: "m1" } });
});
afterEach(() => vi.restoreAllMocks());

describe("GET /api/me/avatar", () => {
  it("answers 401 without a session", async () => {
    sessionMock.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("serves a moved member's own photo, never cached", async () => {
    const l = lake.current!;
    l.reset("moved");
    l.put({ _id: "m1", _type: "teamMembers", member_name: "Anel", photo: { key: "AbCdEfGhIjKlMnOpQrStUv", sha256: SHA } });
    l.putDoc({ _id: "memberPhoto.m1", _type: "memberPhoto", memberId: "m1", key: "AbCdEfGhIjKlMnOpQrStUv", data: BYTES.toString("base64"), sha256: SHA });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(BYTES);
  });

  it("does not serve someone else's photo document", async () => {
    const l = lake.current!;
    l.reset("moved");
    l.put({ _id: "m1", _type: "teamMembers", member_name: "Anel", photo: { key: "AbCdEfGhIjKlMnOpQrStUv", sha256: SHA } });
    l.putDoc({ _id: "memberPhoto.m2", _type: "memberPhoto", memberId: "m2", key: "AbCdEfGhIjKlMnOpQrStUv", data: BYTES.toString("base64"), sha256: SHA });
    expect((await GET()).status).toBe(404);
  });

  it("redirects a not-moved member to their public asset until the move", async () => {
    const l = lake.current!;
    l.reset("public");
    l.putDoc({ _id: "image-abc-64x64-jpg", _type: "sanity.imageAsset", url: ASSET });
    l.put({ _id: "m1", _type: "teamMembers", member_name: "Anel", profilePhoto: { asset: { _ref: "image-abc-64x64-jpg" } } });
    const res = await GET();
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(ASSET);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  for (const mode of LAKE_MODES) {
    it(`answers 404 for a member with no uploaded photo (${mode})`, async () => {
      const l = lake.current!;
      l.reset(mode);
      l.put({ _id: "m1", _type: "teamMembers", member_name: "Anel", googlePhotoUrl: "https://lh3.googleusercontent.com/a" });
      const res = await GET();
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    });
  }

  it("answers 404 when the stored bytes do not match the profile's hash", async () => {
    const l = lake.current!;
    l.reset("moved");
    l.put({ _id: "m1", _type: "teamMembers", member_name: "Anel", photo: { key: "AbCdEfGhIjKlMnOpQrStUv", sha256: SHA } });
    l.putDoc({ _id: "memberPhoto.m1", _type: "memberPhoto", memberId: "m1", key: "AbCdEfGhIjKlMnOpQrStUv", data: Buffer.from("x").toString("base64"), sha256: SHA });
    expect((await GET()).status).toBe(404);
  });
});
