import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() }, writeClient: {} }));
vi.mock("@/app/utils/songCoverCommit", () => ({ setSongCoverIfMissing: vi.fn() }));
vi.mock("@/app/utils/memberPhotoCommit", () => ({ PHOTO_MAX_BYTES: 5 * 1024 * 1024 }));
const h = vi.hoisted(() => ({ after: vi.fn(), run: null as unknown }));
vi.mock("next/server", () => ({ after: (fn: () => unknown) => h.after(fn) }));
vi.mock("@/app/utils/srVerificationRunContext", () => ({ currentVerificationRun: () => h.run }));

const { titleCandidates, foldForMatch, isDeezerImageUrl, pickCover, findSongCover, scheduleSongCoverLookup } = await import(
  "@/app/utils/songCoverLookup"
);

const XL = "https://cdn-images.dzcdn.net/images/cover/abc/1000x1000-000000-80-0-0.jpg";
const track = (title: string, artist: string, cover: unknown = XL) => ({ title, artist: { name: artist }, album: { title: "A", cover_xl: cover } });

describe("titleCandidates", () => {
  it("searches the Spanish part first, then the English one", () => {
    expect(titleCandidates("Venid Fieles Todos (Oh Come All Ye Faithful)")).toEqual(["Venid Fieles Todos", "Oh Come All Ye Faithful"]);
    expect(titleCandidates("10,000 Razones (10,000 Reasons [Bless The Lord])")).toEqual(["10,000 Razones", "10,000 Reasons [Bless The Lord]"]);
    expect(titleCandidates("  Es Navidad ")).toEqual(["Es Navidad"]);
  });
});

describe("pickCover", () => {
  it("folds accents, case and punctuation", () => {
    expect(foldForMatch("En Espíritu y En Verdad")).toBe(foldForMatch("En Espiritu Y En Verdad"));
  });

  it("takes the same song by one of its artists, even with «(En Vivo)» or «- Live» after the title", () => {
    expect(pickCover([track("Tú - Live", "Kari Jobe")], "Tú", ["Kari Jobe"])).toBe(XL);
    expect(pickCover([track("A Ti Me Rindo (En Vivo)", "Hillsong Worship")], "A Ti Me Rindo", ["Hillsong Worship"])).toBe(XL);
  });

  it("skips another artist's song with the same title, and a title that only starts alike", () => {
    expect(pickCover([track("A Ti Me Rindo", "Otro Artista")], "A Ti Me Rindo", ["Hillsong Worship"])).toBeNull();
    expect(pickCover([track("A Ti Me Rindo Todo", "Hillsong Worship")], "A Ti Me Rindo", ["Hillsong Worship"])).toBeNull();
  });

  it("never takes an image from outside Deezer's image hosts", () => {
    expect(isDeezerImageUrl("https://evil.example/x.jpg")).toBe(false);
    expect(isDeezerImageUrl("http://cdn-images.dzcdn.net/x.jpg")).toBe(false);
    expect(isDeezerImageUrl("https://dzcdn.net.evil.example/x.jpg")).toBe(false);
    expect(pickCover([track("Tú", "Kari Jobe", "https://evil.example/x.jpg")], "Tú", ["Kari Jobe"])).toBeNull();
  });

  it("refuses Deezer's blank placeholder and falls back to the big cover", () => {
    const blank = "https://cdn-images.dzcdn.net/images/cover//1000x1000-000000-80-0-0.jpg";
    expect(isDeezerImageUrl(blank)).toBe(false);
    const big = "https://cdn-images.dzcdn.net/images/cover/abc/500x500.jpg";
    expect(pickCover([{ title: "Tú", artist: { name: "Kari Jobe" }, album: { cover_xl: "", cover_big: big } }], "Tú", ["Kari Jobe"])).toBe(big);
  });

  it("matches artists by whole words only", () => {
    expect(pickCover([track("Tú", "Hillsong Worship & Brooke Ligertwood")], "Tú", ["Hillsong Worship"])).toBe(XL);
    expect(pickCover([track("Tú", "Kari")], "Tú", ["Karina Smith"])).toBeNull();
  });

  it("finds nothing for a song with no artist", () => {
    expect(pickCover([track("Tú", "Kari Jobe")], "Tú", [])).toBeNull();
  });
});

describe("findSongCover", () => {
  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1]);
  const json = (data: unknown) => ({ ok: true, json: async () => ({ data }) }) as unknown as Response;
  const image = { ok: true, headers: new Headers({ "content-type": "image/jpeg; charset=binary" }), arrayBuffer: async () => JPEG.buffer } as unknown as Response;
  let deps: { fetch: ReturnType<typeof vi.fn>; readSong: ReturnType<typeof vi.fn>; store: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    deps = {
      fetch: vi.fn(),
      readSong: vi.fn().mockResolvedValue({ title: "Venid Fieles Todos (Oh Come All Ye Faithful)", artists: ["North Point Worship"], hasCover: false }),
      store: vi.fn().mockResolvedValue("set"),
    };
  });

  it("falls back to the English title, downloads the match and stores it", async () => {
    deps.fetch
      .mockResolvedValueOnce(json([]))
      .mockResolvedValueOnce(json([track("O Come All Ye Faithful", "North Point Worship"), track("Oh Come All Ye Faithful", "North Point Worship")]))
      .mockResolvedValueOnce(image);
    expect(await findSongCover("s1", deps as never)).toBe("set");
    const first = new URL(deps.fetch.mock.calls[0][0] as string);
    expect(first.hostname).toBe("api.deezer.com");
    expect(first.searchParams.get("q")).toBe('artist:"North Point Worship" track:"Venid Fieles Todos"');
    expect(deps.fetch.mock.calls[2][0]).toBe(XL);
    expect(deps.fetch.mock.calls[2][1]).toMatchObject({ redirect: "error" });
    expect(deps.store).toHaveBeenCalledWith("s1", expect.any(Buffer), "cover.jpg", "image/jpeg");
  });

  it("searches at most four times, and refuses an image announced over 5 MB", async () => {
    deps.readSong.mockResolvedValueOnce({ title: "Uno (One)", artists: ["A", "B", "C"], hasCover: false });
    deps.fetch.mockResolvedValue(json([]));
    expect(await findSongCover("s1", deps as never)).toBe("no_match");
    expect(deps.fetch).toHaveBeenCalledTimes(4);

    deps.fetch.mockReset();
    const huge = { ok: true, headers: new Headers({ "content-length": String(6 * 1024 * 1024) }), arrayBuffer: async () => JPEG.buffer } as unknown as Response;
    deps.fetch.mockResolvedValueOnce(json([track("Venid Fieles Todos", "North Point Worship")])).mockResolvedValueOnce(huge);
    expect(await findSongCover("s1", deps as never)).toBe("failed");
    expect(deps.store).not.toHaveBeenCalled();
  });

  it("stops without a search when the song already has a cover or has no artist", async () => {
    deps.readSong.mockResolvedValueOnce({ title: "T", artists: ["A"], hasCover: true });
    expect(await findSongCover("s1", deps as never)).toBe("has_cover");
    deps.readSong.mockResolvedValueOnce({ title: "T", artists: [null, " "], hasCover: false });
    expect(await findSongCover("s1", deps as never)).toBe("no_artist");
    deps.readSong.mockResolvedValueOnce(null);
    expect(await findSongCover("s1", deps as never)).toBe("no_song");
    expect(deps.fetch).not.toHaveBeenCalled();
  });

  it("leaves the song without a cover when nothing matches or the network fails, and never throws", async () => {
    deps.fetch.mockResolvedValue(json([track("Otra", "North Point Worship")]));
    expect(await findSongCover("s1", deps as never)).toBe("no_match");
    deps.fetch.mockRejectedValue(new Error("timeout"));
    expect(await findSongCover("s1", deps as never)).toBe("failed");
    expect(deps.store).not.toHaveBeenCalled();
  });
});

describe("scheduleSongCoverLookup", () => {
  beforeEach(() => {
    h.after.mockReset();
    h.run = null;
  });

  it("runs after the response", () => {
    scheduleSongCoverLookup("s1");
    expect(h.after).toHaveBeenCalledOnce();
  });

  it("is skipped in a verification run, and is silent outside a request", () => {
    h.run = { runId: "r" };
    scheduleSongCoverLookup("s1");
    expect(h.after).not.toHaveBeenCalled();
    h.run = null;
    h.after.mockImplementation(() => {
      throw new Error("outside a request scope");
    });
    expect(() => scheduleSongCoverLookup("s1")).not.toThrow();
  });
});
