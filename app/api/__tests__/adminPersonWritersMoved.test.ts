// app/api/__tests__/adminPersonWritersMoved.test.ts — N-PE1 D8/D9: the super-admin's photo and password
// writes moved into `memberPhotoCommit.ts` / `memberPasswordCommit.ts`. The web routes keep their answers
// byte for byte (the English photo refusals and statuses, the password route's 404 and `{ok:true}`); the
// one deliberate change is that an admin photo now revalidates the views that draw an avatar.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({
  requireActiveManager: vi.fn(),
  typeRev: vi.fn(),
  patchSets: [] as Array<[string, unknown]>,
  upload: vi.fn(),
  revalidateServiceViews: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/app/utils/authGuards", () => ({ requireActiveManager: () => h.requireActiveManager() }));
vi.mock("@/app/utils/typePin", () => ({ storedRevisionOfType: (...a: unknown[]) => h.typeRev(...a) }));
vi.mock("@/sanity/lib/serverClient", () => ({
  serverClient: { fetch: vi.fn() },
  writeClient: {
    patch: (id: string) => {
      const chain = {
        set: (v: unknown) => { h.patchSets.push([id, v]); return chain; },
        commit: async () => ({ _id: id }),
      };
      return chain;
    },
    assets: { upload: (...a: unknown[]) => h.upload(...a) },
  },
}));
vi.mock("@/app/utils/revalidate", () => ({
  revalidateServiceViews: () => h.revalidateServiceViews(),
  revalidateSongViews: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => h.revalidatePath(...a) }));

const { POST: PHOTO_POST } = await import("@/app/api/admin/members/[id]/photo/route");
const { POST: SET_PASSWORD } = await import("@/app/api/admin/set-password/route");

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const JPEG = [0xff, 0xd8, 0xff, 0xe0];

function photoRequest(file: File | null): NextRequest {
  const form = new FormData();
  if (file) form.append("photo", file);
  return { formData: async () => form, headers: new Headers() } as unknown as NextRequest;
}

beforeEach(() => {
  h.requireActiveManager.mockReset().mockResolvedValue({ user: { role: "super-admin", sanityId: "m-admin" } });
  h.typeRev.mockReset().mockResolvedValue("rev");
  h.patchSets.length = 0;
  h.upload.mockReset().mockResolvedValue({ _id: "image-1", url: "https://cdn.sanity.io/images/p/d/x.jpg" });
  h.revalidateServiceViews.mockReset();
  h.revalidatePath.mockReset();
});

describe("POST /api/admin/members/[id]/photo — answers unchanged", () => {
  it.each([
    ["no file", null, 400, "No file provided"],
    ["too large", new File([new Uint8Array(5 * 1024 * 1024 + 1)], "a.jpg", { type: "image/jpeg" }), 413, "File exceeds 5 MB limit"],
    ["a bad type", new File([new Uint8Array(JPEG)], "a.txt", { type: "text/plain" }), 415, "Only JPEG, PNG, WebP, and GIF are allowed"],
    ["lying bytes", new File([new Uint8Array([1, 2, 3, 4])], "a.jpg", { type: "image/jpeg" }), 415, "File content does not match an image format"],
  ])("%s → %i in English", async (_label, file, status, error) => {
    const res = await PHOTO_POST(photoRequest(file), ctx("m-anel"));
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error });
    expect(h.patchSets).toEqual([]);
  });

  it("writes the photo, answers the url, and now revalidates the avatar views", async () => {
    const res = await PHOTO_POST(photoRequest(new File([new Uint8Array(JPEG)], "a.jpg", { type: "image/jpeg" })), ctx("m-anel"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ photoUrl: "https://cdn.sanity.io/images/p/d/x.jpg" });
    expect(h.patchSets).toEqual([["m-anel", { profilePhoto: { _type: "image", asset: { _type: "reference", _ref: "image-1" } } }]]);
    expect(h.revalidateServiceViews).toHaveBeenCalledTimes(1);
    expect(h.revalidatePath).toHaveBeenCalledWith("/me");
  });
});

describe("POST /api/admin/set-password — answers unchanged", () => {
  const req = (body: unknown) => ({ json: async () => body, headers: new Headers() }) as unknown as NextRequest;

  it("a short password is 400 and nothing is read", async () => {
    const res = await SET_PASSWORD(req({ sanityMemberId: "m-anel", password: "short" }));
    expect(res.status).toBe(400);
    expect(h.typeRev).not.toHaveBeenCalled();
  });

  it("a non-member id is 404 and nothing is written", async () => {
    h.typeRev.mockResolvedValue(null);
    const res = await SET_PASSWORD(req({ sanityMemberId: "song-1", password: "longenough" }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Miembro no encontrado." });
    expect(h.patchSets).toEqual([]);
  });

  it("hashes with bcrypt and answers ok", async () => {
    const res = await SET_PASSWORD(req({ sanityMemberId: "m-anel", password: "longenough" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const [[id, set]] = h.patchSets as [[string, { passwordHash: string }]];
    expect(id).toBe("m-anel");
    expect(set.passwordHash).toMatch(/^\$2[aby]\$12\$/);
  });
});
