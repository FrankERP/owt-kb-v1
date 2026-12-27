// W9 (ADR-0081; plan `docs/superpowers/plans/2026-10-30-jovenes-events-access.md` §5 W9): the
// routes that write a client-supplied id refuse an id of any other type with a 404, before any
// write. Before the pin, the song DELETE deleted ANY document for a worship admin and the member
// photo / set-password routes patched any id — writers outside `ministryEventCommit.ts` for a
// private Jóvenes event. (The member PATCH/DELETE rows live with their own route tests.)
// ADR-0095: set-password now writes through memberPrivateWrite, whose location read is the member pin
// (`*[_id in $ids]{_id, _type, _rev}`, the member id and its hidden profile id), so a member's hash
// lands on whichever document holds its data, pinned to that document's revision.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));
vi.mock("@/app/utils/leakedPassword", () => ({ LEAKED_PASSWORD_ERROR: "leaked", checkLeakedPassword: vi.fn(async () => "clear") }));

const EVENT_ID = "ministryEvent.0f8e6a52-1c1b-4d7e-9a43-6a2b1c0d9e11";

const h = vi.hoisted(() => ({
  requireActiveManager: vi.fn(),
  storedFetch: vi.fn(),
  // The writer's location read: the rows `*[_id in $ids]{_id, _type, _rev}` answers.
  locate: vi.fn(),
  txOps: [] as Array<[string, string, string | undefined]>,
  guardOps: [] as Array<[string, unknown]>,
  txCommit: vi.fn(),
  patchedIds: [] as string[],
  patchCommit: vi.fn(),
  revalidateSongViews: vi.fn(),
}));

vi.mock("@/app/utils/authGuards", () => ({
  requireActiveManager: () => h.requireActiveManager(),
}));

vi.mock("@/sanity/lib/serverClient", () => {
  const patchChain: Record<string, unknown> = {};
  patchChain.set = () => patchChain;
  patchChain.commit = () => h.patchCommit();
  const tx: Record<string, unknown> = {};
  tx.patch = (id: string, build: (p: { ifRevisionId: (r: string) => unknown; set: (v: unknown) => unknown; unset: (v: unknown) => unknown }) => unknown) => {
    let rev: string | undefined;
    const p = {
      ifRevisionId: (r: string) => { rev = r; return p; },
      set: (v: unknown) => { h.guardOps.push(["set", v]); return p; },
      unset: (v: unknown) => { h.guardOps.push(["unset", v]); return p; },
    };
    build(p);
    h.txOps.push(["patch", id, rev]);
    return tx;
  };
  tx.delete = (id: string) => { h.txOps.push(["delete", id, undefined]); return tx; };
  tx.commit = () => h.txCommit();
  return {
    serverClient: {
      fetch: (q: string, p?: { ids?: unknown }) => (Array.isArray(p?.ids) ? h.locate(q, p) : h.storedFetch(q, p)),
    },
    writeClient: {
      transaction: () => tx,
      patch: (id: string) => { h.patchedIds.push(id); return patchChain; },
    },
  };
});

vi.mock("@/app/utils/revalidate", () => ({
  revalidateSongViews: () => h.revalidateSongViews(),
}));

const { DELETE: SONG_DELETE } = await import("@/app/api/content/posts/[id]/route");
const { POST: PHOTO_POST } = await import("@/app/api/admin/members/[id]/photo/route");
const { POST: SET_PASSWORD } = await import("@/app/api/admin/set-password/route");
const { storedRevisionOfType, storedTypeOf } = await import("@/app/utils/typePin");

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  h.txOps.length = 0;
  h.guardOps.length = 0;
  h.patchedIds.length = 0;
  h.requireActiveManager.mockReset().mockResolvedValue({ user: { role: "super-admin" } });
  h.storedFetch.mockReset().mockResolvedValue("rev-1");
  h.txCommit.mockReset().mockResolvedValue({});
  h.patchCommit.mockReset().mockResolvedValue({});
  h.locate.mockReset().mockResolvedValue([{ _id: "member-1", _type: "teamMembers", _rev: "rev-1" }]);
  h.revalidateSongViews.mockReset();
});

describe("storedRevisionOfType", () => {
  it("asks for the id AND the type, and answers the revision", async () => {
    expect(await storedRevisionOfType("song-1", "post")).toBe("rev-1");
    expect(h.storedFetch).toHaveBeenCalledWith("*[_type == $type && _id == $id][0]._rev", { id: "song-1", type: "post" });
  });

  it.each([[null], [undefined], [{ _rev: "x" }], [42]])("answers null for a stored %j", async (stored) => {
    h.storedFetch.mockResolvedValue(stored);
    expect(await storedRevisionOfType("song-1", "post")).toBeNull();
  });

  it("storedTypeOf answers the stored type, or null when no document has the id", async () => {
    h.storedFetch.mockResolvedValueOnce("teamMembers").mockResolvedValueOnce(null);
    expect(await storedTypeOf("m1")).toBe("teamMembers");
    expect(await storedTypeOf("gone")).toBeNull();
    expect(h.storedFetch.mock.calls[0]).toEqual(["*[_id == $id][0]._type", { id: "m1" }]);
  });

  it.each([[""], [undefined], [7]])("reads nothing for an id of %j", async (id) => {
    expect(await storedRevisionOfType(id, "post")).toBeNull();
    expect(h.storedFetch).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/content/posts/[id] deletes songs only", () => {
  const SONG = { _rev: "rev-1", title: "Grande" };

  it("refuses a Jóvenes event id with 404 and writes nothing", async () => {
    h.storedFetch.mockResolvedValue(null);
    const res = await SONG_DELETE({} as NextRequest, ctx(EVENT_ID));
    expect(res.status).toBe(404);
    expect(String(h.storedFetch.mock.calls[0][0])).toContain('_type == "post" && _id == $id');
    expect(h.storedFetch.mock.calls[0][1]).toEqual({ id: EVENT_ID });
    expect(h.txOps).toEqual([]);
    expect(h.revalidateSongViews).not.toHaveBeenCalled();
  });

  it("deletes a song under the revision it read, its guard setting a real field to its stored value", async () => {
    h.storedFetch.mockResolvedValue(SONG);
    const res = await SONG_DELETE({} as NextRequest, ctx("song-1"));
    expect(res.status).toBe(200);
    expect(h.txOps).toEqual([["patch", "song-1", "rev-1"], ["delete", "song-1", undefined]]);
    expect(h.guardOps).toEqual([["set", { title: "Grande" }]]);
    expect(h.revalidateSongViews).toHaveBeenCalledTimes(1);
  });

  it("a song with no title still gets a real guard (an unset of the absent field)", async () => {
    h.storedFetch.mockResolvedValue({ _rev: "rev-1" });
    await SONG_DELETE({} as NextRequest, ctx("song-1"));
    expect(h.guardOps).toEqual([["unset", ["title"]]]);
  });

  it("answers 409 when the song changed between the read and the delete", async () => {
    h.storedFetch.mockResolvedValue(SONG);
    h.txCommit.mockRejectedValue({
      statusCode: 409,
      details: { type: "mutationError", items: [{ error: { type: "documentRevisionIDDoesNotMatchError" } }] },
    });
    const res = await SONG_DELETE({} as NextRequest, ctx("song-1"));
    expect(res.status).toBe(409);
    expect(h.revalidateSongViews).not.toHaveBeenCalled();
  });

  // N-S1 D6/A1: a refused delete is confirmed by ONE references read. Referenced → 409 with the
  // sentence ContentPanel prints, never «someone changed it»; unreferenced → the original error.
  it("a referenced song answers 409 in_use, confirmed by a references read", async () => {
    h.storedFetch.mockResolvedValueOnce(SONG).mockResolvedValueOnce(2);
    h.txCommit.mockRejectedValue({ statusCode: 409, details: { type: "mutationError", items: [{ error: { type: "documentHasExistingReferencesError" } }] } });
    const res = await SONG_DELETE({} as NextRequest, ctx("song-1"));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "in_use" });
    expect(String(h.storedFetch.mock.calls[1][0])).toContain("references($id)");
    expect(h.revalidateSongViews).not.toHaveBeenCalled();
  });

  it("any other refusal with no reference stays an error, never «someone changed it»", async () => {
    h.storedFetch.mockResolvedValueOnce(SONG).mockResolvedValueOnce(0);
    h.txCommit.mockRejectedValue({ statusCode: 409, details: { type: "mutationError", items: [{ error: { type: "somethingElse" } }] } });
    await expect(SONG_DELETE({} as NextRequest, ctx("song-1"))).rejects.toMatchObject({ statusCode: 409 });
  });

  it("still refuses a content-editor before reading anything", async () => {
    h.requireActiveManager.mockResolvedValue({ user: { role: "content-editor" } });
    const res = await SONG_DELETE({} as NextRequest, ctx("song-1"));
    expect(res.status).toBe(403);
    expect(h.storedFetch).not.toHaveBeenCalled();
  });
});

describe("the member photo and set-password routes write members only", () => {
  it("photo: an id that is not a member answers 404 before any upload", async () => {
    h.storedFetch.mockResolvedValue(null);
    const formData = vi.fn();
    const res = await PHOTO_POST({ formData } as unknown as NextRequest, ctx(EVENT_ID));
    expect(res.status).toBe(404);
    expect(h.storedFetch.mock.calls[0][1]).toEqual({ id: EVENT_ID, type: "teamMembers" });
    expect(formData).not.toHaveBeenCalled();
    expect(h.locate).not.toHaveBeenCalled();
    expect(h.txOps).toEqual([]);
    expect(h.patchedIds).toEqual([]);
  });

  it("set-password: an id that is not a member answers 404 and patches nothing", async () => {
    h.locate.mockResolvedValue([{ _id: EVENT_ID, _type: "ministryEvent", _rev: "ev-1" }]);
    const res = await SET_PASSWORD({ json: async () => ({ sanityMemberId: EVENT_ID, password: "longenough" }) } as unknown as NextRequest);
    expect(res.status).toBe(404);
    expect(h.locate.mock.calls[0][1]).toEqual({ ids: [EVENT_ID, `memberPrivate.${EVENT_ID}`] });
    expect(h.txOps).toEqual([]);
    expect(h.txCommit).not.toHaveBeenCalled();
    expect(h.patchedIds).toEqual([]);
  });

  it("set-password: a member still gets the hash, on its own document before the move", async () => {
    const res = await SET_PASSWORD({ json: async () => ({ sanityMemberId: "member-1", password: "longenough" }) } as unknown as NextRequest);
    expect(res.status).toBe(200);
    expect(h.txOps).toEqual([["patch", "member-1", "rev-1"]]);
    expect(h.guardOps).toEqual([["set", { passwordHash: expect.stringMatching(/^\$2[aby]\$12\$/) }]]);
    expect(h.txCommit).toHaveBeenCalledTimes(1);
    expect(h.patchedIds).toEqual([]);
  });

  it("set-password: a moved member gets the hash on the hidden profile, pinned to its revision", async () => {
    h.locate.mockResolvedValue([
      { _id: "member-1", _type: "teamMembers", _rev: "stub-1" },
      { _id: "memberPrivate.member-1", _type: "memberPrivate", _rev: "data-7" },
    ]);
    const res = await SET_PASSWORD({ json: async () => ({ sanityMemberId: "member-1", password: "longenough" }) } as unknown as NextRequest);
    expect(res.status).toBe(200);
    expect(h.txOps).toEqual([["patch", "memberPrivate.member-1", "data-7"]]);
    expect(h.guardOps).toEqual([["set", { passwordHash: expect.stringMatching(/^\$2[aby]\$12\$/) }]]);
    expect(h.patchedIds).toEqual([]);
  });
});
