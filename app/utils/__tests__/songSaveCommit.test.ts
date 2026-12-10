// The chat's half of the song writer (admin parity phase 3, S3): `createSong` / `patchSong` with
// `opts`. The routes' half (no `opts`) is `contentPostsWriteRoute.test.ts`. Proved here: the chat's
// writes are ONE transaction carrying the new authors beside the song, the create is keyed by the
// token's id (`createIfNotExists`), the edit asserts the checked revision, and a lost race writes no
// author.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Op = { kind: string; doc?: Record<string, unknown>; id?: string; ifRevisionId?: string; set?: unknown; unset?: unknown };

const h = vi.hoisted(() => ({
  fetch: vi.fn(),
  ops: [] as Op[][],
  commit: vi.fn(),
  revalidateSongViews: vi.fn(),
  createIfNotExists: vi.fn(),
  scheduleCover: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/app/utils/songCoverLookup", () => ({ scheduleSongCoverLookup: (id: string) => h.scheduleCover(id) }));
vi.mock("@/app/utils/revalidate", () => ({ revalidateSongViews: () => h.revalidateSongViews() }));
vi.mock("@/sanity/lib/serverClient", () => {
  const transaction = () => {
    const ops: Op[] = [];
    const tx = {
      createIfNotExists: (doc: Record<string, unknown>) => { ops.push({ kind: "createIfNotExists", doc }); return tx; },
      patch: (id: string, build: (p: unknown) => unknown) => {
        const op: Op = { kind: "patch", id };
        const p = {
          ifRevisionId: (rev: string) => { op.ifRevisionId = rev; return p; },
          set: (v: unknown) => { op.set = v; return p; },
          unset: (v: unknown) => { op.unset = v; return p; },
        };
        build(p);
        ops.push(op);
        return tx;
      },
      delete: (id: string) => { ops.push({ kind: "delete", id }); return tx; },
      commit: async () => { h.ops.push(ops); return h.commit(ops); },
    };
    return tx;
  };
  return {
    serverClient: { fetch: (...a: unknown[]) => h.fetch(...a) },
    writeClient: {
      fetch: (...a: unknown[]) => h.fetch(...a),
      transaction,
      createIfNotExists: (doc: Record<string, unknown>) => h.createIfNotExists(doc),
    },
  };
});

const { createSong, patchSong, resolveSongAuthors, deleteSong, ensureTag, tagSlug, SONG_DELETE_ERROR } = await import("@/app/utils/songSaveCommit");

const NEW = { _id: "author-elevation-worship", name: "Elevation Worship", slug: "elevation-worship" };

function conflict() {
  return Object.assign(new Error("Document has been modified"), {
    statusCode: 409,
    details: { type: "mutationError", items: [{ error: { type: "documentRevisionIDDoesNotMatchError" } }] },
  });
}

beforeEach(() => {
  h.ops.length = 0;
  h.fetch.mockReset();
  h.commit.mockReset();
  h.revalidateSongViews.mockReset();
  h.createIfNotExists.mockReset();
  h.scheduleCover.mockReset();
});

describe("createSong with the chat's options", () => {
  it("creates the new authors and the song, under the token's id, in one transaction", async () => {
    h.fetch.mockResolvedValue([{ _id: "author-sinach", name: "Sinach" }]);
    h.commit.mockResolvedValue({ transactionId: "tx-1", results: [{ id: NEW._id, operation: "create" }, { id: "post-mcp-1", operation: "create" }] });
    const out = await createSong(
      { title: "Nueva", authorIds: ["author-sinach", NEW._id], lyrics: "Hola", chords: [], tagIds: [] },
      { id: "post-mcp-1", newAuthors: [NEW] },
    );
    expect(out).toMatchObject({ ok: true, effects: { id: "post-mcp-1", rev: "tx-1", created: true } });
    expect(h.ops).toHaveLength(1);
    const [author, songOp] = h.ops[0]!;
    expect(author).toEqual({ kind: "createIfNotExists", doc: { _id: NEW._id, _type: "author", name: NEW.name, slug: { _type: "slug", current: NEW.slug } } });
    expect(songOp).toMatchObject({ kind: "createIfNotExists", doc: { _id: "post-mcp-1", _type: "post", title: "Nueva" } });
    // The writer's own author read cannot see the author the transaction creates; the name comes from newAuthors.
    expect(songOp!.doc!.author).toBe("Sinach, Elevation Worship");
    expect(songOp!.doc!.authors).toEqual([
      expect.objectContaining({ _type: "reference", _ref: "author-sinach" }),
      expect.objectContaining({ _type: "reference", _ref: NEW._id }),
    ]);
    expect(h.revalidateSongViews).toHaveBeenCalledOnce();
    // Every new song gets its cover looked up after the response (songCoverLookup.ts).
    expect(h.scheduleCover).toHaveBeenCalledWith("post-mcp-1");
  });

  it("reports created: false when the id already existed (a retry that lost the race), and looks up no cover", async () => {
    h.fetch.mockResolvedValue([]);
    h.commit.mockResolvedValue({ transactionId: "tx-2", results: [{ id: "post-mcp-1", operation: "none" }] });
    const out = await createSong({ title: "Nueva" }, { id: "post-mcp-1", newAuthors: [] });
    expect(out).toMatchObject({ ok: true, effects: { created: false } });
    expect(h.scheduleCover).not.toHaveBeenCalled();
  });

  it("refuses a missing title before any write", async () => {
    const out = await createSong({ title: " " }, { id: "post-mcp-1", newAuthors: [] });
    expect(out.ok).toBe(false);
    expect(h.ops).toHaveLength(0);
  });
});

describe("patchSong with the chat's options", () => {
  it("asserts the checked revision on the song, beside the new authors, in one transaction", async () => {
    h.fetch.mockImplementation(async (query: string) => (query.includes("_type }") ? { _type: "post" } : []));
    h.commit.mockResolvedValue({ transactionId: "tx-3", results: [] });
    const out = await patchSong("post-1", { authorIds: [NEW._id], musicalReferenceUrl: "" }, { ifRevisionId: "rev-1", newAuthors: [NEW] });
    expect(out).toMatchObject({ ok: true, effects: { id: "post-1", rev: "tx-3" } });
    const [author, songOp] = h.ops[0]!;
    expect(author).toMatchObject({ kind: "createIfNotExists", doc: { _id: NEW._id } });
    expect(songOp).toMatchObject({ kind: "patch", id: "post-1", ifRevisionId: "rev-1", unset: ["musicalReferenceUrl"] });
    expect(songOp!.set).toMatchObject({ author: "Elevation Worship", authors: [expect.objectContaining({ _ref: NEW._id })] });
  });

  it("answers a Content Lake 409 as stale_revision: the whole transaction failed, so no author was created", async () => {
    h.fetch.mockImplementation(async (query: string) => (query.includes("_type }") ? { _type: "post" } : []));
    h.commit.mockRejectedValue(conflict());
    const out = await patchSong("post-1", { authorIds: [NEW._id] }, { ifRevisionId: "rev-old", newAuthors: [NEW] });
    expect(out).toMatchObject({ ok: false, status: 409 });
    expect(h.revalidateSongViews).not.toHaveBeenCalled();
  });

  it("lets any other commit failure through as itself (the tool then answers an unknown outcome)", async () => {
    h.fetch.mockImplementation(async (query: string) => (query.includes("_type }") ? { _type: "post" } : []));
    h.commit.mockRejectedValue(new Error("socket hang up"));
    await expect(patchSong("post-1", { title: "X" }, { ifRevisionId: "rev-1", newAuthors: [] })).rejects.toThrow(/socket/);
  });

  it("refuses a document that is not a song before any write", async () => {
    h.fetch.mockResolvedValue({ _type: "teamMembers" });
    const out = await patchSong("member-1", { title: "X" }, { ifRevisionId: "rev-1", newAuthors: [] });
    expect(out).toMatchObject({ ok: false, status: 400 });
    expect(h.ops).toHaveLength(0);
  });
});

describe("resolveSongAuthors", () => {
  it("names authors in the order given, from the read rows and the ones being created; drops an id neither knows", () => {
    expect(resolveSongAuthors([{ _id: "author-sinach", name: "Sinach" }], [NEW], [NEW._id, "author-ghost", "author-sinach"], () => "k")).toEqual({
      author: "Elevation Worship, Sinach",
      authors: [
        { _type: "reference", _ref: NEW._id, _key: "k" },
        { _type: "reference", _ref: "author-sinach", _key: "k" },
      ],
    });
  });
});

// N-S1 D6: the delete moved out of the web route, with the app's revision pin and the `in_use` read.
describe("deleteSong", () => {
  it("deletes in ONE transaction pinned to the stored revision, and revalidates", async () => {
    h.fetch.mockResolvedValueOnce({ _rev: "r1", title: "Gracia" });
    const out = await deleteSong("post-1");
    expect(out.ok).toBe(true);
    expect(h.ops).toEqual([[{ kind: "patch", id: "post-1", ifRevisionId: "r1", set: { title: "Gracia" } }, { kind: "delete", id: "post-1" }]]);
    expect(h.revalidateSongViews).toHaveBeenCalledTimes(1);
  });

  it("answers 404 not_found for an id that is not a song", async () => {
    h.fetch.mockResolvedValueOnce(null);
    const out = await deleteSong("role-1");
    expect(out).toMatchObject({ ok: false, status: 404, body: { code: "not_found", error: SONG_DELETE_ERROR.notFound } });
    expect(h.ops).toEqual([]);
  });

  it("refuses before writing when the phone's revision is not the stored one", async () => {
    h.fetch.mockResolvedValueOnce({ _rev: "r2", title: "Gracia" });
    const out = await deleteSong("post-1", { ifRevisionId: "r1" });
    expect(out).toMatchObject({ ok: false, status: 409, body: { code: "stale_revision" } });
    expect(h.ops).toEqual([]);
  });

  it("maps a revision race at commit to stale_revision", async () => {
    h.fetch.mockResolvedValueOnce({ _rev: "r1", title: "Gracia" });
    h.commit.mockRejectedValueOnce(conflict());
    const out = await deleteSong("post-1", { ifRevisionId: "r1" });
    expect(out).toMatchObject({ ok: false, status: 409, body: { code: "stale_revision" } });
  });

  it("confirms a refused delete by a references read: referenced → 409 in_use", async () => {
    h.fetch.mockResolvedValueOnce({ _rev: "r1", title: "Gracia" }).mockResolvedValueOnce(3);
    h.commit.mockRejectedValueOnce(Object.assign(new Error("Document cannot be deleted"), { statusCode: 409 }));
    const out = await deleteSong("post-1");
    expect(out).toMatchObject({ ok: false, status: 409, body: { code: "in_use", error: SONG_DELETE_ERROR.inUse } });
    expect(h.fetch.mock.calls[1]![0]).toContain("references($id)");
    expect(h.revalidateSongViews).not.toHaveBeenCalled();
  });

  it("re-throws the original error when nothing references the song, or the read fails", async () => {
    const boom = new Error("boom");
    h.fetch.mockResolvedValueOnce({ _rev: "r1", title: "Gracia" }).mockResolvedValueOnce(0);
    h.commit.mockRejectedValueOnce(boom);
    await expect(deleteSong("post-1")).rejects.toBe(boom);
    h.fetch.mockResolvedValueOnce({ _rev: "r1", title: "Gracia" }).mockRejectedValueOnce(new Error("read down"));
    h.commit.mockRejectedValueOnce(boom);
    await expect(deleteSong("post-1")).rejects.toBe(boom);
  });
});

// N-S1 D8: the tags POST's writer, shared with the app's «Nuevo tema».
describe("ensureTag", () => {
  it("slugs as the web always did", () => {
    expect(tagSlug("  Adoración Íntima ")).toBe("adoracin-ntima");
    expect(tagSlug("Fe & Esperanza")).toBe("fe--esperanza");
  });

  it("refuses a blank, too long or slug-less name with tag_invalid and writes nothing", async () => {
    expect(await ensureTag({ name: "  " })).toMatchObject({ ok: false, status: 400, body: { code: "tag_invalid" } });
    expect(await ensureTag({ name: "x".repeat(61) })).toMatchObject({ ok: false, status: 400, body: { code: "tag_invalid" } });
    expect(await ensureTag({ name: "¡¿!" })).toMatchObject({ ok: false, status: 400, body: { code: "tag_invalid" } });
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.createIfNotExists).not.toHaveBeenCalled();
  });

  it("returns the published tag with the same slug (200), never a draft", async () => {
    h.fetch.mockResolvedValueOnce({ _id: "tag1", name: "Fe", slug: { current: "fe" } });
    const out = await ensureTag({ name: "FE" });
    expect(out).toMatchObject({ ok: true, status: 200, body: { _id: "tag1", name: "Fe" } });
    expect(h.fetch.mock.calls[0]![0]).toContain('!(_id in path("drafts.**"))');
    expect(h.createIfNotExists).not.toHaveBeenCalled();
  });

  it("creates tag-<slug> with createIfNotExists and answers the row read back (201)", async () => {
    h.fetch.mockResolvedValueOnce(null).mockResolvedValueOnce({ _id: "tag-fe", _type: "tag", name: "Fe", slug: { current: "fe" } });
    const out = await ensureTag({ name: "Fe" });
    expect(h.createIfNotExists).toHaveBeenCalledWith({ _id: "tag-fe", _type: "tag", name: "Fe", slug: { _type: "slug", current: "fe" } });
    expect(out).toMatchObject({ ok: true, status: 201, body: { _id: "tag-fe", name: "Fe", slug: { current: "fe" } } });
    expect((out as { body: Record<string, unknown> }).body._type).toBeUndefined();
  });

  it("answers tag_taken when the id is held by another type or slug", async () => {
    h.fetch.mockResolvedValueOnce(null).mockResolvedValueOnce({ _id: "tag-fe", _type: "author", name: "Fe Viva", slug: { current: "fe-viva" } });
    expect(await ensureTag({ name: "Fe" })).toMatchObject({ ok: false, status: 409, body: { code: "tag_taken" } });
  });

  it("answers outcome_unknown when the read-back finds nothing", async () => {
    h.fetch.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    expect(await ensureTag({ name: "Fe" })).toMatchObject({ ok: false, status: 503, body: { code: "outcome_unknown" } });
  });
});
