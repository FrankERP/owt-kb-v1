import { afterEach, describe, expect, it, vi } from "vitest";
import { COVER_MAX_BYTES, coverFileProblem, uploadSongCover } from "@/app/utils/songCoverUpload";

describe("coverFileProblem", () => {
  it("takes the four image types the writer takes, up to 5 MB", () => {
    for (const type of ["image/jpeg", "image/png", "image/webp", "image/gif"]) {
      expect(coverFileProblem({ type, size: COVER_MAX_BYTES })).toBeNull();
    }
  });

  it("refuses another type and a file over 5 MB before anything is sent", () => {
    expect(coverFileProblem({ type: "image/heic", size: 10 })).toMatch(/JPEG, PNG, WebP o GIF/);
    expect(coverFileProblem({ type: "application/pdf", size: 10 })).toMatch(/JPEG/);
    expect(coverFileProblem({ type: "image/png", size: COVER_MAX_BYTES + 1 })).toMatch(/5 MB/);
  });
});

describe("uploadSongCover", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("posts the file as `cover` to the song's cover route and answers null when stored", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ coverUrl: "u" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], "a.jpg", { type: "image/jpeg" });
    expect(await uploadSongCover("song-1", file)).toBeNull();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/content/posts/song-1/cover");
    expect(init.method).toBe("POST");
    expect((init.body as FormData).get("cover")).toBeInstanceOf(File);
  });

  it("answers the route's own sentence when refused, and a fallback when there is none", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "La portada no puede superar 5 MB." }), { status: 413 })));
    const file = new File(["x"], "a.png", { type: "image/png" });
    expect(await uploadSongCover("s", file)).toBe("La portada no puede superar 5 MB.");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(await uploadSongCover("s", file)).toBe("No se pudo guardar la portada.");
  });
});
