// POST /api/content/posts/[id]/cover: a manager only, a SONG only (W9, ADR-0081 — any other id is a
// 404 before anything is uploaded), the writer's refusal codes mapped to Spanish sentences.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({
  requireActiveManager: vi.fn(),
  storedRevisionOfType: vi.fn(),
  setSongCover: vi.fn(),
}));

vi.mock("@/app/utils/authGuards", () => ({ requireActiveManager: () => h.requireActiveManager() }));
vi.mock("@/app/utils/typePin", () => ({
  storedRevisionOfType: (...a: unknown[]) => h.storedRevisionOfType(...a),
}));
vi.mock("@/app/utils/songCoverCommit", async (orig) => ({
  ...(await orig<typeof import("@/app/utils/songCoverCommit")>()),
  setSongCover: (...a: unknown[]) => h.setSongCover(...a),
}));
vi.mock("@/sanity/lib/serverClient", () => ({ writeClient: {}, serverClient: {} }));

const { POST } = await import("@/app/api/content/posts/[id]/cover/route");

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
function req(file?: File): NextRequest {
  const body = new FormData();
  if (file) body.append("cover", file);
  return new Request("http://x/api/content/posts/s/cover", { method: "POST", body }) as unknown as NextRequest;
}
const file = () => new File([new Uint8Array([0xff, 0xd8, 0xff])], "c.jpg", { type: "image/jpeg" });

beforeEach(() => {
  h.requireActiveManager.mockReset().mockResolvedValue({ user: { role: "content-editor" } });
  h.storedRevisionOfType.mockReset().mockResolvedValue("rev-1");
  h.setSongCover.mockReset().mockResolvedValue({ ok: true, coverUrl: "https://cdn.sanity.io/images/p/d/c.jpg" });
});

describe("POST /api/content/posts/[id]/cover", () => {
  it("answers 403 to a non-manager and touches nothing", async () => {
    h.requireActiveManager.mockResolvedValue(null);
    const res = await POST(req(file()), ctx("song-1"));
    expect(res.status).toBe(403);
    expect(h.storedRevisionOfType).not.toHaveBeenCalled();
    expect(h.setSongCover).not.toHaveBeenCalled();
  });

  it("answers 404 for an id that is not a song, before the writer runs", async () => {
    h.storedRevisionOfType.mockResolvedValue(null);
    const res = await POST(req(file()), ctx("ministryEvent.abc"));
    expect(res.status).toBe(404);
    expect(h.storedRevisionOfType).toHaveBeenCalledWith("ministryEvent.abc", "post");
    expect(h.setSongCover).not.toHaveBeenCalled();
  });

  it("passes the `cover` part to the writer and answers its URL (content-editor included)", async () => {
    const res = await POST(req(file()), ctx("song-1"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ coverUrl: "https://cdn.sanity.io/images/p/d/c.jpg" });
    expect(h.setSongCover).toHaveBeenCalledWith("song-1", expect.any(File));
  });

  it("maps a refusal to its status and sentence", async () => {
    h.setSongCover.mockResolvedValue({ ok: false, code: "too_large" });
    const res = await POST(req(file()), ctx("song-1"));
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "La portada no puede superar 5 MB." });
  });
});
