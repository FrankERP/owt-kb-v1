// app/api/__tests__/adminPersonWritersMoved.test.ts — N-PE1 D8/D9: the super-admin's photo and password
// writes moved into `memberPhotoCommit.ts` / `memberPasswordCommit.ts`. The web routes keep their answers
// byte for byte (the English photo refusals and statuses, the password route's 404 and `{ok:true}`); the
// one deliberate change is that an admin photo now revalidates the views that draw an avatar.
//
// ADR-0095: both writers go through memberPrivateWrite, so every case runs against the shared fake
// Content Lake once per storage shape. A photo is no longer a Sanity asset: it is a 512 px JPEG on
// `memberPhoto.<id>`, answered as a signed URL, and a member not moved yet is refused («en pausa»).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import sharp from "sharp";
import type { FakeLake } from "@/app/utils/__tests__/__fixtures__/fakeLake";

vi.mock("server-only", () => ({}));
vi.mock("@/app/utils/leakedPassword", () => ({ LEAKED_PASSWORD_ERROR: "leaked", checkLeakedPassword: vi.fn(async () => "clear") }));

const h = vi.hoisted(() => ({
  lake: null as null | FakeLake,
  reads: [] as string[],
  requireActiveManager: vi.fn(),
  revalidateServiceViews: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/app/utils/authGuards", () => ({ requireActiveManager: () => h.requireActiveManager() }));
vi.mock("@/sanity/lib/serverClient", async () => {
  const { createFakeLake } = await import("@/app/utils/__tests__/__fixtures__/fakeLake");
  const lake = createFakeLake();
  h.lake = lake;
  return {
    // Every read is logged, so «nothing is read» stays checkable.
    serverClient: { fetch: (q: string, p?: Record<string, unknown>) => { h.reads.push(q); return lake.fetch(q, p); } },
    writeClient: lake.writeClient,
  };
});
vi.mock("@/app/utils/revalidate", () => ({
  revalidateServiceViews: () => h.revalidateServiceViews(),
  revalidateSongViews: vi.fn(),
}));
vi.mock("@/app/utils/accountStepUp", () => ({ endOtherSessions: vi.fn(async () => null) }));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => h.revalidatePath(...a) }));

const { POST: PHOTO_POST } = await import("@/app/api/admin/members/[id]/photo/route");
const { POST: SET_PASSWORD } = await import("@/app/api/admin/set-password/route");
const { LAKE_MODES } = await import("@/app/utils/__tests__/__fixtures__/fakeLake");
const { PHOTO_ROUTE_PATH, verifyPhotoRequest } = await import("@/app/utils/memberPhotoUrl");

const lake = () => h.lake as FakeLake;
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const REAL_JPEG = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#0a0" } }).jpeg().toBuffer();

function photoRequest(file: File | null): NextRequest {
  const form = new FormData();
  if (file) form.append("photo", file);
  return { formData: async () => form, headers: new Headers() } as unknown as NextRequest;
}

for (const mode of LAKE_MODES) {
describe(`members stored ${mode}`, () => {
beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("MEMBER_PHOTO_URL_SECRET", "x".repeat(40));
  vi.stubEnv("VERCEL_ENV", "production");
  lake().reset(mode);
  lake().put({ _id: "m-anel", member_name: "Anel", email: "anel@example.com", role: "member" });
  lake().putDoc({ _id: "song-1", _type: "post", title: "Grande" });
  h.reads.length = 0;
  h.requireActiveManager.mockReset().mockResolvedValue({ user: { role: "super-admin", sanityId: "m-admin" } });
  h.revalidateServiceViews.mockReset();
  h.revalidatePath.mockReset();
});

describe("POST /api/admin/members/[id]/photo — answers unchanged", () => {
  it.each([
    ["no file", null, 400, "No file provided"],
    ["too large", new File([new Uint8Array(5 * 1024 * 1024 + 1)], "a.jpg", { type: "image/jpeg" }), 413, "File exceeds 5 MB limit"],
    ["a bad type", new File([new Uint8Array(JPEG)], "a.txt", { type: "text/plain" }), 415, "Only JPEG, PNG, WebP, and GIF are allowed"],
    ["lying bytes", new File([new Uint8Array([1, 2, 3, 4])], "a.jpg", { type: "image/jpeg" }), 415, "File content does not match an image format"],
    // Magic bytes alone no longer pass: the bytes must decode (sharp re-encodes every photo).
    ["bytes sharp cannot decode", new File([new Uint8Array(JPEG)], "a.jpg", { type: "image/jpeg" }), 415, "File content does not match an image format"],
  ])("%s → %i in English", async (_label, file, status, error) => {
    const res = await PHOTO_POST(photoRequest(file), ctx("m-anel"));
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error });
    expect(lake().writes).toEqual([]);
  });

  if (mode === "moved") {
    it("writes the photo, answers the url, and now revalidates the avatar views", async () => {
      const stubBefore = structuredClone(lake().docs.get("m-anel"));
      const res = await PHOTO_POST(photoRequest(new File([new Uint8Array(REAL_JPEG)], "a.jpg", { type: "image/jpeg" })), ctx("m-anel"));
      expect(res.status).toBe(200);
      const { photoUrl } = (await res.json()) as { photoUrl: string };
      const url = new URL(photoUrl);
      expect(url.pathname.startsWith(`${PHOTO_ROUTE_PATH}/`)).toBe(true);
      const key = url.pathname.slice(PHOTO_ROUTE_PATH.length + 1);
      expect(verifyPhotoRequest(key, url.searchParams)).toMatchObject({ ok: true });
      // The bytes on the hidden photo document, the marker on the profile, nothing on the public stub.
      const photoDoc = lake().docs.get("memberPhoto.m-anel") as Record<string, unknown>;
      expect(photoDoc).toMatchObject({ _type: "memberPhoto", memberId: "m-anel", key, contentType: "image/jpeg" });
      expect((lake().dataDoc("m-anel") as Record<string, unknown>).photo).toMatchObject({ key, sha256: photoDoc.sha256 });
      expect(lake().docs.get("m-anel")).toEqual(stubBefore);
      expect(h.revalidateServiceViews).toHaveBeenCalledTimes(1);
      expect(h.revalidatePath).toHaveBeenCalledWith("/me");
    });
  } else {
    it("a member not moved yet is refused with the maintenance answer, and nothing is written", async () => {
      const res = await PHOTO_POST(photoRequest(new File([new Uint8Array(REAL_JPEG)], "a.jpg", { type: "image/jpeg" })), ctx("m-anel"));
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "El cambio de foto está en pausa por mantenimiento." });
      expect(lake().writes).toEqual([]);
      expect(lake().docs.has("memberPhoto.m-anel")).toBe(false);
      expect(h.revalidateServiceViews).not.toHaveBeenCalled();
    });
  }
});

describe("POST /api/admin/set-password — answers unchanged", () => {
  const req = (body: unknown) => ({ json: async () => body, headers: new Headers() }) as unknown as NextRequest;

  it("a short password is 400 and nothing is read", async () => {
    const res = await SET_PASSWORD(req({ sanityMemberId: "m-anel", password: "short" }));
    expect(res.status).toBe(400);
    expect(h.reads).toEqual([]);
    expect(lake().writes).toEqual([]);
  });

  it("a password found in a known leak is 400 with its reason, not a 404 (ADR-0109)", async () => {
    const { checkLeakedPassword } = await import("@/app/utils/leakedPassword");
    vi.mocked(checkLeakedPassword).mockResolvedValueOnce("leaked");
    const res = await SET_PASSWORD(req({ sanityMemberId: "m-anel", password: "password123" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "leaked", code: "leaked_password" });
    expect(lake().writes).toEqual([]);
  });

  it("a non-member id is 404 and nothing is written", async () => {
    const res = await SET_PASSWORD(req({ sanityMemberId: "song-1", password: "longenough" }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Miembro no encontrado." });
    expect(lake().writes).toEqual([]);
    expect(lake().docs.get("song-1")).not.toHaveProperty("passwordHash");
  });

  it("hashes with bcrypt and answers ok", async () => {
    const res = await SET_PASSWORD(req({ sanityMemberId: "m-anel", password: "longenough" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(lake().writes).toEqual(["m-anel"]);
    expect(String(lake().dataDoc("m-anel")?.passwordHash)).toMatch(/^\$2[aby]\$12\$/);
    // Never on the public stub once the person moved.
    if (mode === "moved") expect(lake().docs.get("m-anel")).not.toHaveProperty("passwordHash");
  });
});
});
}
