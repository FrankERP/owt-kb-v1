import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({
  upload: vi.fn(),
  patched: [] as Array<{ id: string; set?: unknown; setIfMissing?: unknown }>,
  fetch: vi.fn(),
  commit: vi.fn(),
  songViews: vi.fn(),
  serviceViews: vi.fn(),
}));

vi.mock("@/sanity/lib/serverClient", () => ({
  writeClient: {
    assets: { upload: (...a: unknown[]) => h.upload(...a) },
    fetch: (...a: unknown[]) => h.fetch(...a),
    patch: (id: string) => ({
      set: (v: unknown) => {
        h.patched.push({ id, set: v });
        return { commit: () => h.commit() };
      },
      setIfMissing: (v: unknown) => {
        h.patched.push({ id, setIfMissing: v });
        return { commit: () => h.commit() };
      },
    }),
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/app/utils/revalidate", () => ({
  revalidateSongViews: () => h.songViews(),
  revalidateServiceViews: () => h.serviceViews(),
}));

const { setSongCover, setSongCoverIfMissing } = await import("@/app/utils/songCoverCommit");

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

beforeEach(() => {
  h.upload.mockReset().mockResolvedValue({ _id: "image-abc-600x600-jpg", url: "https://cdn.sanity.io/images/p/d/abc.jpg" });
  h.patched.length = 0;
  h.fetch.mockReset().mockResolvedValue({ hasCover: false });
  h.commit.mockReset().mockResolvedValue({});
  h.songViews.mockReset();
  h.serviceViews.mockReset();
});

describe("setSongCover", () => {
  it("uploads the image and sets ONLY albumArt on that song, then revalidates song and service views", async () => {
    const out = await setSongCover("song-1", new File([JPEG], "cover.jpg", { type: "image/jpeg" }));
    expect(out).toEqual({ ok: true, coverUrl: "https://cdn.sanity.io/images/p/d/abc.jpg" });
    expect(h.upload).toHaveBeenCalledWith("image", expect.any(Buffer), { filename: "cover.jpg", contentType: "image/jpeg" });
    expect(h.patched).toEqual([
      { id: "song-1", set: { albumArt: { _type: "image", asset: { _type: "reference", _ref: "image-abc-600x600-jpg" } } } },
    ]);
    expect(h.songViews).toHaveBeenCalledOnce();
    expect(h.serviceViews).toHaveBeenCalledOnce();
  });

  it.each([
    ["no file", null, "no_file"],
    ["a string part", "x" as unknown as File, "no_file"],
    ["another type", new File([JPEG], "a.pdf", { type: "application/pdf" }), "bad_type"],
    ["bytes that are not an image", new File([new Uint8Array([1, 2, 3, 4, 5])], "a.jpg", { type: "image/jpeg" }), "bad_content"],
    ["over 5 MB", new File([new Uint8Array(5 * 1024 * 1024 + 1)], "a.jpg", { type: "image/jpeg" }), "too_large"],
  ])("refuses %s and writes nothing", async (_label, file, code) => {
    expect(await setSongCover("song-1", file as File | null)).toEqual({ ok: false, code });
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.patched).toEqual([]);
  });
});

describe("setSongCoverIfMissing (the automatic cover)", () => {
  const buf = Buffer.from(JPEG);

  it("stores the image with setIfMissing, so a cover picked by a person is never replaced", async () => {
    expect(await setSongCoverIfMissing("song-1", buf, "cover.jpg", "image/jpeg")).toBe("set");
    expect(h.patched).toEqual([
      { id: "song-1", setIfMissing: { albumArt: { _type: "image", asset: { _type: "reference", _ref: "image-abc-600x600-jpg" } } } },
    ]);
    expect(h.songViews).toHaveBeenCalledOnce();
  });

  it("uploads nothing when the song got a cover while the lookup ran", async () => {
    h.fetch.mockResolvedValue({ hasCover: true });
    expect(await setSongCoverIfMissing("song-1", buf, "cover.jpg", "image/jpeg")).toBe("has_cover");
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.patched).toEqual([]);
  });

  it.each([
    ["the song is gone", Buffer.from(JPEG), "image/jpeg", null],
    ["bytes that are not an image", Buffer.from([1, 2, 3, 4]), "image/jpeg", { hasCover: false }],
    ["a type outside the four", Buffer.from(JPEG), "image/svg+xml", { hasCover: false }],
  ])("writes nothing when %s", async (_l, b, type, read) => {
    h.fetch.mockResolvedValue(read);
    expect(await setSongCoverIfMissing("song-1", b, "cover.jpg", type)).toBe("failed");
    expect(h.upload).not.toHaveBeenCalled();
  });
});
