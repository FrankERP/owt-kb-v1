import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() }, writeClient: {} }));
vi.mock("@/app/utils/songCoverCommit", () => ({ setSongCoverIfMissing: vi.fn() }));
const h = vi.hoisted(() => ({ after: vi.fn(), run: null as unknown }));
vi.mock("next/server", () => ({ after: (fn: () => unknown) => h.after(fn) }));
vi.mock("@/app/utils/srVerificationRunContext", () => ({ currentVerificationRun: () => h.run }));

const {
  titleCandidates,
  foldForMatch,
  isDeezerImageUrl,
  pickCover,
  decodeHtml,
  parseMultitracksRows,
  pickMultitracksAlbum,
  multitracksImageUrls,
  findSongCover,
  scheduleSongCoverLookup,
  searchPairs,
  readCapped,
  sniffImageType,
} = await import("@/app/utils/songCoverLookup");

/** One row of MultiTracks' song search page, as the site writes it (trimmed). */
const mtRow = (title: string, artist: string, albumId: string | number) => `
<li class="song-list--item mod-browse media-player--row">
  <div class="song-list--item--player-img media-player">
    <img class="song-list--item--player-img--img" srcset="https://multitracks.blob.core.windows.net/public/images/albums/100/${albumId}.jpg 2x" src="https://multitracks.blob.core.windows.net/public/images/albums/40/${albumId}.jpg" alt="${title}">
  </div>
  <div class="song-list--item--right">
    <div class="song-list--item--text--primary u-ellipsis">
      <a class="song-list--item--title" href="/songs/x/y/z/">${title}</a>
      <a class="song-list--item--artist" href="/artists/x/">${artist}</a>
    </div>
  </div>
</li>`;
const mtPage = (...rows: string[]) => `<html><body><ul id="playlist" class="song-list">${rows.join("")}</ul></body></html>`;
const MT_568 = "https://multitracks.blob.core.windows.net/public/images/albums/568/2796.jpg";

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

describe("MultiTracks search page", () => {
  it("reads each row's title, artist and album id, and skips a row missing one", () => {
    const html = mtPage(
      mtRow("Me Rindo", "Christ for the Nations Worship", 13701),
      mtRow("A Ti Me Rindo", "Hillsong Worship", 2796),
      `<li class="song-list--item mod-browse"><a class="song-list--item--title">Sin Foto</a><a class="song-list--item--artist">X</a></li>`,
    );
    expect(parseMultitracksRows(html)).toEqual([
      { title: "Me Rindo", artist: "Christ for the Nations Worship", albumId: "13701" },
      { title: "A Ti Me Rindo", artist: "Hillsong Worship", albumId: "2796" },
    ]);
    expect(parseMultitracksRows("<html>page changed</html>")).toEqual([]);
  });

  it("decodes the entities a title can carry", () => {
    expect(decodeHtml("Hillsong &amp; Friends &#39;Live&#x27; &quot;x&quot; &bogus;")).toBe(`Hillsong & Friends 'Live' "x" &bogus;`);
    expect(decodeHtml("T&uacute; y T&#250; &Aacute;ngeles")).toBe("Tú y Tú Ángeles");
    expect(parseMultitracksRows(mtPage(mtRow("Tú &amp; Yo", "Kari Jobe", 5)))[0].title).toBe("Tú & Yo");
  });

  it("takes the row that is this song by its artist, not the first one with a similar title", () => {
    const rows = parseMultitracksRows(mtPage(mtRow("A Ti Me Rindo", "CBC Worship en Español", 576), mtRow("A Ti Me Rindo", "Hillsong Worship", 2796)));
    expect(pickMultitracksAlbum(rows, "A Ti Me Rindo", ["Hillsong Worship"])).toBe("2796");
    expect(pickMultitracksAlbum(rows, "A Ti Me Rindo", ["Otro"])).toBeNull();
  });

  it("keeps a row whole when an element inside it reuses the row's class name", () => {
    const row = mtRow("A Ti Me Rindo", "Hillsong Worship", 2796).replace("<div class=\"song-list--item--right\">", '<li class="song-list--item--menu">x</li><div class="song-list--item--right">');
    expect(parseMultitracksRows(mtPage(row))).toEqual([{ title: "A Ti Me Rindo", artist: "Hillsong Worship", albumId: "2796" }]);
  });

  it("builds picture addresses only from digits, largest first", () => {
    expect(multitracksImageUrls("2796")).toEqual([MT_568, MT_568.replace("/568/", "/520/")]);
    expect(multitracksImageUrls("../x")).toEqual([]);
  });
});

describe("search order and reading", () => {
  it("tries both titles with the first artist before the next artist", () => {
    expect(searchPairs(["Uno", "One"], ["A", "B"])).toEqual([["Uno", "A"], ["One", "A"], ["Uno", "B"], ["One", "B"]]);
  });

  it("stops reading a body with no length once it passes the cap", async () => {
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        c.enqueue(new Uint8Array(1024));
      },
    });
    expect(await readCapped(new Response(stream), 4096)).toBeNull();
    expect(await readCapped(new Response("hola"), 4096)).toEqual(new TextEncoder().encode("hola"));
  });

  it("names the picture's type from its bytes, not a storage host's label", () => {
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "application/octet-stream")).toBe("image/jpeg");
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), null)).toBe("image/png");
    expect(sniffImageType(new Uint8Array([1, 2, 3]), "image/webp; x=1")).toBe("image/webp");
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

  /** Answers by host: MultiTracks' page, Deezer's search, then each picture. */
  const route = (r: { mt?: () => unknown; deezer?: () => unknown; image?: (url: string) => unknown }) =>
    deps.fetch.mockImplementation(async (input: string) => {
      const u = new URL(input);
      if (u.hostname === "www.multitracks.com") return r.mt ? r.mt() : html(mtPage());
      if (u.hostname === "api.deezer.com") return r.deezer ? r.deezer() : json([]);
      return r.image ? r.image(input) : image;
    });
  const html = (body: string) => new Response(body, { headers: { "content-type": "text/html" } });
  const calls = () => deps.fetch.mock.calls.map((c) => c[0] as string);

  it("takes MultiTracks' largest picture first, searching by title and artist", async () => {
    deps.readSong.mockResolvedValueOnce({ title: "A Ti Me Rindo", artists: ["Hillsong Worship"], hasCover: false });
    route({ mt: () => html(mtPage(mtRow("A Ti Me Rindo", "CBC Worship en Español", 576), mtRow("A Ti Me Rindo", "Hillsong Worship", 2796))) });
    expect(await findSongCover("s1", deps as never)).toBe("set");
    const search = new URL(calls()[0]);
    expect(search.pathname).toBe("/songs/");
    expect(search.searchParams.get("s")).toBe("A Ti Me Rindo Hillsong Worship");
    expect(calls()[1]).toBe(MT_568);
    expect(deps.fetch.mock.calls[1][1]).toMatchObject({ redirect: "error" });
    expect(calls().some((c) => c.includes("deezer"))).toBe(false);
    expect(deps.store).toHaveBeenCalledWith("s1", expect.any(Buffer), "cover.jpg", "image/jpeg");
  });

  it("falls back to MultiTracks' smaller picture when the largest is missing", async () => {
    deps.readSong.mockResolvedValueOnce({ title: "A Ti Me Rindo", artists: ["Hillsong Worship"], hasCover: false });
    route({ mt: () => html(mtPage(mtRow("A Ti Me Rindo", "Hillsong Worship", 2796))), image: (u) => (u.includes("/568/") ? { ok: false } : image) });
    expect(await findSongCover("s1", deps as never)).toBe("set");
    expect(calls()).toContain(MT_568.replace("/568/", "/520/"));
  });

  it("asks Deezer when MultiTracks has no match, falling back to the English title", async () => {
    route({
      deezer: () => (deps.fetch.mock.calls.filter((c) => (c[0] as string).includes("deezer")).length === 1 ? json([]) : json([track("Oh Come All Ye Faithful", "North Point Worship")])),
    });
    expect(await findSongCover("s1", deps as never)).toBe("set");
    const dz = calls().filter((c) => c.includes("api.deezer.com")).map((c) => new URL(c).searchParams.get("q"));
    expect(dz).toEqual(['artist:"North Point Worship" track:"Venid Fieles Todos"', 'artist:"North Point Worship" track:"Oh Come All Ye Faithful"']);
    expect(calls().filter((c) => c.includes("multitracks.com/songs")).length).toBe(2);
    expect(calls().at(-1)).toBe(XL);
  });

  it("asks Deezer when MultiTracks errors or its page changed", async () => {
    route({ mt: () => Promise.reject(new Error("403")), deezer: () => json([track("Venid Fieles Todos", "North Point Worship")]) });
    expect(await findSongCover("s1", deps as never)).toBe("set");
    expect(calls().at(-1)).toBe(XL);

    deps.fetch.mockReset();
    route({ mt: () => html("<html>new layout</html>"), deezer: () => json([track("Venid Fieles Todos", "North Point Worship")]) });
    expect(await findSongCover("s1", deps as never)).toBe("set");
  });

  it("reads a MultiTracks picture labelled as a plain file, and hands a refused picture to Deezer", async () => {
    deps.readSong.mockResolvedValue({ title: "A Ti Me Rindo", artists: ["Hillsong Worship"], hasCover: false });
    const octet = () => new Response(JPEG, { headers: { "content-type": "application/octet-stream" } });
    route({ mt: () => html(mtPage(mtRow("A Ti Me Rindo", "Hillsong Worship", 2796))), image: octet });
    expect(await findSongCover("s1", deps as never)).toBe("set");
    expect(deps.store).toHaveBeenLastCalledWith("s1", expect.any(Buffer), "cover.jpg", "image/jpeg");

    deps.fetch.mockReset();
    deps.store.mockReset().mockResolvedValueOnce("failed").mockResolvedValueOnce("failed").mockResolvedValueOnce("has_cover");
    route({ mt: () => html(mtPage(mtRow("A Ti Me Rindo", "Hillsong Worship", 2796))), deezer: () => json([track("A Ti Me Rindo", "Hillsong Worship")]) });
    expect(await findSongCover("s1", deps as never)).toBe("has_cover");
    expect(deps.store).toHaveBeenCalledTimes(3);
    expect(calls().at(-1)).toBe(XL);
  });

  it("moves to the next search when one fails, and ignores a page that ends off MultiTracks", async () => {
    deps.readSong.mockResolvedValueOnce({ title: "A Ti Me Rindo", artists: ["Otro", "Hillsong Worship"], hasCover: false });
    let n = 0;
    route({ mt: () => (n++ === 0 ? Promise.reject(new Error("timeout")) : html(mtPage(mtRow("A Ti Me Rindo", "Hillsong Worship", 2796)))) });
    expect(await findSongCover("s1", deps as never)).toBe("set");
    expect(calls()).toContain(MT_568);

    deps.fetch.mockReset();
    const moved = html(mtPage(mtRow("Venid Fieles Todos", "North Point Worship", 9)));
    Object.defineProperty(moved, "url", { value: "https://elsewhere.example/songs/" });
    route({ mt: () => moved });
    expect(await findSongCover("s1", deps as never)).toBe("no_match");
  });

  it("caps the searches of each source, and refuses a picture announced over 5 MB", async () => {
    deps.readSong.mockResolvedValueOnce({ title: "Uno (One)", artists: ["A", "B", "C"], hasCover: false });
    route({});
    expect(await findSongCover("s1", deps as never)).toBe("no_match");
    expect(calls().filter((c) => c.includes("multitracks.com"))).toHaveLength(2);
    expect(calls().filter((c) => c.includes("deezer.com"))).toHaveLength(3);

    deps.fetch.mockReset();
    const huge = { ok: true, headers: new Headers({ "content-length": String(6 * 1024 * 1024) }), arrayBuffer: async () => JPEG.buffer } as unknown as Response;
    route({ deezer: () => json([track("Venid Fieles Todos", "North Point Worship")]), image: () => huge });
    expect(await findSongCover("s1", deps as never)).toBe("failed");
    expect(deps.store).not.toHaveBeenCalled();
  });

  it("stops searching once the lookup's time is up", async () => {
    route({});
    expect(await findSongCover("s1", deps as never, 0)).toBe("no_match");
    expect(deps.fetch).not.toHaveBeenCalled();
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
    route({ deezer: () => json([track("Otra", "North Point Worship")]) });
    expect(await findSongCover("s1", deps as never)).toBe("no_match");
    deps.fetch.mockReset();
    deps.fetch.mockRejectedValue(new Error("timeout"));
    expect(await findSongCover("s1", deps as never)).toBe("failed");
    deps.readSong.mockRejectedValueOnce(new Error("sanity down"));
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
