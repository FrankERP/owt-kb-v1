// app/appAuth/__tests__/songEditDoors.test.ts — the native app's song doors (ADR-0091 N-S1, spec
// `2026-12-10-native-songs-design.md` D2–D8): who may call (a manager incl. content-editor, re-read
// fresh; delete admin only), the body checks before any read, the stale revision and «nothing would
// change» before any write, the create id from the member and the key, and the writer's refusals
// mapped to the codes the phone decides on.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { textToBody } from "@/app/utils/lyrics";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

const loadAppGrant = vi.hoisted(() => vi.fn());
vi.mock("@/app/appAuth/grantStore", () => ({
  APP_REVOKE_REASON: { signOut: "app_sign_out", member: "member_revoked", admin: "admin_revoked" },
  loadAppGrant,
}));

const getMemberAccess = vi.hoisted(() => vi.fn());
const fetchMemberAccessFresh = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/memberAccess", () => ({
  getMemberAccess: (...a: unknown[]) => getMemberAccess(...a),
  fetchMemberAccessFresh: (...a: unknown[]) => fetchMemberAccessFresh(...a),
}));

const reads = vi.hoisted(() => ({
  loadSongForEdit: vi.fn(),
  loadSongCatalog: vi.fn(),
  hasStudioDraft: vi.fn(),
  loadSongTitleIndex: vi.fn(),
  songIdExists: vi.fn(),
}));
vi.mock("@/app/mcp/reads/songEditReads", () => ({
  loadSongForEdit: (...a: unknown[]) => reads.loadSongForEdit(...a),
  loadSongCatalog: (...a: unknown[]) => reads.loadSongCatalog(...a),
  hasStudioDraft: (...a: unknown[]) => reads.hasStudioDraft(...a),
  loadSongTitleIndex: (...a: unknown[]) => reads.loadSongTitleIndex(...a),
  songIdExists: (...a: unknown[]) => reads.songIdExists(...a),
}));

const writer = vi.hoisted(() => ({ createSong: vi.fn(), patchSong: vi.fn(), deleteSong: vi.fn(), ensureTag: vi.fn() }));
vi.mock("@/app/utils/songSaveCommit", async (original) => ({
  ...(await original<typeof import("@/app/utils/songSaveCommit")>()),
  createSong: (...a: unknown[]) => writer.createSong(...a),
  patchSong: (...a: unknown[]) => writer.patchSong(...a),
  deleteSong: (...a: unknown[]) => writer.deleteSong(...a),
  ensureTag: (...a: unknown[]) => writer.ensureTag(...a),
}));

const opFetch = vi.hoisted(() => vi.fn());
const rawFetch = vi.hoisted(() => vi.fn());
vi.mock("@/sanity/lib/operationalClient", () => ({
  operationalClient: { fetch: (...a: unknown[]) => opFetch(...a) },
  rawIntegrityClient: { fetch: (...a: unknown[]) => rawFetch(...a) },
}));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() }, writeClient: { fetch: vi.fn() } }));

import { POST as CREATE } from "@/app/api/app/v1/admin/songs/route";
import { GET as CATALOG } from "@/app/api/app/v1/admin/songs/catalog/route";
import { POST as TAG } from "@/app/api/app/v1/admin/songs/tags/route";
import { DELETE, GET, PATCH } from "@/app/api/app/v1/admin/songs/[songId]/route";
import { appSongCreateId } from "@/app/utils/appSongEdit";
import { songSlug } from "@/app/utils/songSaveCommit";
import { signAppAccessToken } from "../tokens";

const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";
const access = (role: string) => ({ active: true, role, ministries: ["worship"], managesMinistries: [], ministryRoles: [] });
const ADMIN = access("admin");
const EDITOR = access("content-editor");

const SONG = {
  _id: "post-1",
  _rev: "rev-1",
  title: "Way Maker",
  key: "G",
  bpm: 68,
  timeSig: "4/4",
  body: textToBody("Tú estás aquí"),
  chords: [],
  tagRefs: ["tag-ador"],
  authorRefs: ["author-sinach"],
  referenceLinks: [],
  tutorials2: [],
  musicalReferenceUrl: null,
  lyricsVideoUrl: null,
  author: "Sinach",
};
const CAT = {
  tags: [{ _id: "tag-ador", name: "Adoración", slug: "adoracion" }],
  authors: [{ _id: "author-sinach", name: "Sinach", slug: "sinach" }],
};
const KEY_UUID = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";

const saved: Record<string, string | undefined> = {};
beforeAll(() => {
  for (const k of ["APP_AUTH_SECRET", "APP_AUTH_DISABLED", "VERCEL_ENV"]) saved[k] = process.env[k];
  process.env.APP_AUTH_SECRET = SECRET;
  delete process.env.APP_AUTH_DISABLED;
  delete process.env.VERCEL_ENV;
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

beforeEach(() => {
  loadAppGrant.mockReset().mockResolvedValue({
    ok: true,
    grant: { _id: GRANT_ID, _rev: "r1", sub: "m1", clientId: "backstage-ios", platform: "ios", origin: ORIGIN, revoked: false },
  });
  getMemberAccess.mockReset().mockResolvedValue(ADMIN);
  fetchMemberAccessFresh.mockReset().mockResolvedValue(ADMIN);
  reads.loadSongForEdit.mockReset().mockResolvedValue(SONG);
  reads.loadSongCatalog.mockReset().mockResolvedValue(CAT);
  reads.hasStudioDraft.mockReset().mockResolvedValue(false);
  reads.loadSongTitleIndex.mockReset().mockResolvedValue([{ _id: "post-1", title: "Way Maker", slug: "way-maker-sinach", author: "Sinach" }]);
  reads.songIdExists.mockReset().mockResolvedValue(false);
  writer.createSong.mockReset().mockResolvedValue({ ok: true, status: 201, body: {}, effects: { id: "x", created: true } });
  writer.patchSong.mockReset().mockResolvedValue({ ok: true, status: 200, body: {}, effects: { rev: "rev-2" } });
  writer.deleteSong.mockReset().mockResolvedValue({ ok: true, status: 200, body: { ok: true }, effects: { id: "post-1" } });
  writer.ensureTag.mockReset().mockResolvedValue({ ok: true, status: 201, body: { _id: "tag-fe", name: "Fe", slug: { current: "fe" } }, effects: { id: "tag-fe" } });
  opFetch.mockReset().mockImplementation(async (q: string) => (q.includes("slug.current") ? { slug: "way-maker-sinach", rehearsal: false } : []));
  rawFetch.mockReset().mockResolvedValue(0);
});

async function headers(): Promise<Record<string, string>> {
  const { token } = await signAppAccessToken({ key: KEY, origin: ORIGIN, sub: "m1", grantId: GRANT_ID });
  return { host: "localhost:3000", authorization: `Bearer ${token}`, "content-type": "application/json" };
}
const ctx = (id = "post-1") => ({ params: Promise.resolve({ songId: id }) });
const url = (p: string) => `${ORIGIN}/api/app/v1/admin/songs${p}`;
const json = async (r: Response) => (await r.json()) as Record<string, unknown>;

const patch = async (body: unknown, id = "post-1") =>
  PATCH(new Request(url(`/${id}`), { method: "PATCH", headers: await headers(), body: typeof body === "string" ? body : JSON.stringify(body) }), ctx(id));
const create = async (body: unknown) =>
  CREATE(new Request(url(""), { method: "POST", headers: await headers(), body: JSON.stringify(body) }));
const del = async (q: string, id = "post-1") => DELETE(new Request(url(`/${id}${q}`), { method: "DELETE", headers: await headers() }), ctx(id));

describe("who may call (D2)", () => {
  it("401 without a token; a member 403s before any read; a content-editor may edit but not delete", async () => {
    const r = await GET(new Request(url("/post-1"), { headers: { host: "localhost:3000" } }), ctx());
    expect(r.status).toBe(401);
    getMemberAccess.mockResolvedValueOnce(access("member"));
    expect((await CATALOG(new Request(url("/catalog"), { headers: await headers() }))).status).toBe(403);
    expect(fetchMemberAccessFresh).not.toHaveBeenCalled();

    getMemberAccess.mockResolvedValue(EDITOR);
    fetchMemberAccessFresh.mockResolvedValue(EDITOR);
    const editor = await GET(new Request(url("/post-1"), { headers: await headers() }), ctx());
    expect(editor.status).toBe(200);
    expect((await json(editor)).canDelete).toBe(false);
    expect((await patch({ rev: "rev-1", edits: [{ op: "set", field: "key", value: "A" }] })).status).toBe(200);
    expect((await del("?rev=rev-1")).status).toBe(403);
    expect(writer.deleteSong).not.toHaveBeenCalled();
  });

  it("the fresh read decides: disabled 401, demoted 403, failed 503", async () => {
    fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, active: false });
    expect((await patch({ rev: "rev-1", edits: [{ op: "set", field: "key", value: "A" }] })).status).toBe(401);
    fetchMemberAccessFresh.mockResolvedValueOnce(access("member"));
    expect((await patch({ rev: "rev-1", edits: [{ op: "set", field: "key", value: "A" }] })).status).toBe(403);
    fetchMemberAccessFresh.mockRejectedValueOnce(new Error("down"));
    expect((await patch({ rev: "rev-1", edits: [{ op: "set", field: "key", value: "A" }] })).status).toBe(503);
    expect(writer.patchSong).not.toHaveBeenCalled();
  });
});

describe("GET editor and catalog (D7)", () => {
  it("answers the editor with usedBy and canDelete, and 404s a non-canonical or missing id", async () => {
    rawFetch.mockResolvedValueOnce(3);
    const r = await GET(new Request(url("/post-1"), { headers: await headers() }), ctx());
    const b = await json(r);
    expect(b).toMatchObject({ usedBy: 3, canDelete: true, studioDraft: false });
    expect((b.song as Record<string, unknown>).slug).toBe("way-maker-sinach");
    expect((await GET(new Request(url("/drafts.post-1"), { headers: await headers() }), ctx("drafts.post-1"))).status).toBe(404);
    reads.loadSongForEdit.mockResolvedValueOnce(null);
    expect((await GET(new Request(url("/post-2"), { headers: await headers() }), ctx("post-2"))).status).toBe(404);
  });

  it("the catalog carries tags, authors and the songs without lyrics", async () => {
    opFetch.mockResolvedValueOnce(["post-9"]);
    const b = await json(await CATALOG(new Request(url("/catalog"), { headers: await headers() })));
    expect(b).toEqual({ tags: [{ id: "tag-ador", name: "Adoración", slug: "adoracion" }], authors: [{ id: "author-sinach", name: "Sinach" }], withoutLyrics: ["post-9"] });
  });
});

describe("PATCH (D4)", () => {
  it("refuses a bad body, two ops on one field, or an oversized body before any song read", async () => {
    expect((await patch("{")).status).toBe(400);
    expect((await patch({ rev: "rev-1", edits: [{ op: "tags", ids: [] }, { op: "tags", ids: [] }] })).status).toBe(400);
    const big = await patch({ rev: "rev-1", edits: [{ op: "lyricsAll", text: "x".repeat(20_000) }], pad: "y".repeat(2 * 1024 * 1024) });
    expect(big.status).toBe(413);
    expect(reads.loadSongForEdit).not.toHaveBeenCalled();
  });

  it("a stale rev is 409 stale_revision, nothing written", async () => {
    const r = await patch({ rev: "rev-0", edits: [{ op: "set", field: "key", value: "A" }] });
    expect(r.status).toBe(409);
    expect((await json(r)).error).toBe("stale_revision");
    expect(writer.patchSong).not.toHaveBeenCalled();
  });

  it("nothing would change → unchanged: true, nothing written", async () => {
    const r = await patch({ rev: "rev-1", edits: [{ op: "set", field: "key", value: "G" }, { op: "lyricsAll", text: "Tú estás aquí" }] });
    expect(r.status).toBe(200);
    expect(await json(r)).toEqual({ songId: "post-1", slug: "way-maker-sinach", rev: "rev-1", unchanged: true });
    expect(writer.patchSong).not.toHaveBeenCalled();
  });

  it("writes through patchSong under the rev and answers the new rev", async () => {
    const r = await patch({ rev: "rev-1", edits: [{ op: "set", field: "bpm", value: "72.5" }] });
    expect(await json(r)).toEqual({ songId: "post-1", slug: "way-maker-sinach", rev: "rev-2" });
    expect(writer.patchSong).toHaveBeenCalledWith("post-1", { bpm: "72.5" }, { ifRevisionId: "rev-1", newAuthors: [] });
  });

  it("maps a vanished tag to catalog_changed, a writer race to stale_revision and a throw to outcome_unknown", async () => {
    const gone = await patch({ rev: "rev-1", edits: [{ op: "tags", ids: ["tag-x"] }] });
    expect([gone.status, (await json(gone)).error]).toEqual([400, "catalog_changed"]);
    writer.patchSong.mockResolvedValueOnce({ ok: false, status: 409, body: { error: "x" } });
    const race = await patch({ rev: "rev-1", edits: [{ op: "set", field: "key", value: "A" }] });
    expect([race.status, (await json(race)).error]).toEqual([409, "stale_revision"]);
    writer.patchSong.mockRejectedValueOnce(new Error("socket"));
    const lost = await patch({ rev: "rev-1", edits: [{ op: "set", field: "key", value: "A" }] });
    expect([lost.status, (await json(lost)).error]).toEqual([503, "outcome_unknown"]);
  });
});

describe("POST create (D5)", () => {
  const body = { createKey: KEY_UUID, edits: [{ op: "set", field: "title", value: "Canción Nueva" }, { op: "artists", list: [{ id: "author-sinach" }] }] };

  it("creates under the id derived from the member and the key", async () => {
    const r = await create(body);
    expect(r.status).toBe(201);
    const id = appSongCreateId("m1", KEY_UUID);
    expect(await json(r)).toEqual({ songId: id, slug: songSlug("Canción Nueva", "Sinach"), created: true });
    expect(writer.createSong.mock.calls[0]![1]).toEqual({ id, newAuthors: [] });
  });

  it("a repeated tap answers the existing song without writing", async () => {
    reads.songIdExists.mockResolvedValueOnce(true);
    const r = await create(body);
    expect(await json(r)).toMatchObject({ songId: appSongCreateId("m1", KEY_UUID), created: false });
    expect(writer.createSong).not.toHaveBeenCalled();
  });

  it("refuses tutorials, a missing title, a slug-less title and a taken slug", async () => {
    expect((await create({ createKey: KEY_UUID, edits: [{ op: "set", field: "title", value: "A" }, { op: "tutorials", rows: [] }] })).status).toBe(400);
    expect((await create({ createKey: KEY_UUID, edits: [{ op: "set", field: "key", value: "G" }] })).status).toBe(400);
    expect((await create({ createKey: KEY_UUID, edits: [{ op: "set", field: "title", value: "¡¿?!" }] })).status).toBe(400);
    const taken = await create({ createKey: KEY_UUID, edits: [{ op: "set", field: "title", value: "Way Maker" }, { op: "artists", list: [{ id: "author-sinach" }] }] });
    expect([taken.status, (await json(taken)).error]).toEqual([409, "slug_taken"]);
    expect(writer.createSong).not.toHaveBeenCalled();
  });
});

describe("DELETE (D6)", () => {
  it("needs ?rev= and passes it to deleteSong", async () => {
    expect((await del("")).status).toBe(400);
    expect((await del("?rev=rev-1")).status).toBe(200);
    expect(writer.deleteSong).toHaveBeenCalledWith("post-1", { ifRevisionId: "rev-1" });
  });

  it("maps the writer's codes, and a throw to outcome_unknown", async () => {
    writer.deleteSong.mockResolvedValueOnce({ ok: false, status: 409, body: { code: "in_use", error: "No se puede borrar" } });
    const inUse = await del("?rev=rev-1");
    expect([inUse.status, (await json(inUse)).error]).toEqual([409, "in_use"]);
    writer.deleteSong.mockResolvedValueOnce({ ok: false, status: 409, body: { code: "stale_revision", error: "x" } });
    expect((await json(await del("?rev=rev-1"))).error).toBe("stale_revision");
    writer.deleteSong.mockResolvedValueOnce({ ok: false, status: 404, body: { code: "not_found", error: "x" } });
    expect((await del("?rev=rev-1")).status).toBe(404);
    writer.deleteSong.mockRejectedValueOnce(new Error("boom"));
    expect((await json(await del("?rev=rev-1"))).error).toBe("outcome_unknown");
  });
});

describe("POST tags (D8)", () => {
  const tag = async (name: unknown) => TAG(new Request(url("/tags"), { method: "POST", headers: await headers(), body: JSON.stringify({ name }) }));

  it("answers the row the writer read back", async () => {
    const r = await tag("Fe");
    expect(r.status).toBe(201);
    expect(await json(r)).toEqual({ tag: { id: "tag-fe", name: "Fe", slug: "fe" } });
  });

  it("maps tag_invalid and tag_taken", async () => {
    writer.ensureTag.mockResolvedValueOnce({ ok: false, status: 400, body: { code: "tag_invalid", error: "name required" } });
    const bad = await tag(" ");
    expect(await json(bad)).toEqual({ error: "tag_invalid", message: "Escribe un nombre." });
    writer.ensureTag.mockResolvedValueOnce({ ok: false, status: 409, body: { code: "tag_taken", error: "Choca" } });
    expect((await tag("Fe")).status).toBe(409);
  });
});
