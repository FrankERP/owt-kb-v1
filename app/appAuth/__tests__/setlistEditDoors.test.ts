// app/appAuth/__tests__/setlistEditDoors.test.ts — the native app's «Editar setlist» doors (ADR-0091
// A-W5, spec `2026-12-03-native-setlist-edit-design.md` D2–D7): GET and PUT
// /api/app/v1/admin/setlists/[roleId]. Who may use them is the web's rule (an active manager who is not
// a content-editor), re-read fresh; the service names the target, never the phone; the gates run in
// the spec's order with nothing written before the writer; and the writer is `/admin`'s own.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildSetlistRead } from "@/app/utils/setlistReadContract";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

const loadAppGrant = vi.hoisted(() => vi.fn());
vi.mock("@/app/appAuth/grantStore", () => ({
  APP_REVOKE_REASON: { signOut: "app_sign_out", member: "member_revoked", admin: "admin_revoked" },
  loadAppGrant,
}));

const getMemberAccess = vi.fn();
const fetchMemberAccessFresh = vi.fn();
vi.mock("@/app/utils/memberAccess", () => ({
  getMemberAccess: (...a: unknown[]) => getMemberAccess(...a),
  fetchMemberAccessFresh: (...a: unknown[]) => fetchMemberAccessFresh(...a),
}));

const loadCanonicalRole = vi.hoisted(() => vi.fn());
const loadMemberNamesByIds = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/roleWriteOps", async (original) => ({
  ...(await original<typeof import("@/app/utils/roleWriteOps")>()),
  loadCanonicalRole: (...a: unknown[]) => loadCanonicalRole(...a),
  loadMemberNamesByIds: (...a: unknown[]) => loadMemberNamesByIds(...a),
}));

const loadWeekendSetlistTarget = vi.hoisted(() => vi.fn());
const loadSpecialSetlistTarget = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/serviceWriteTargets", async (original) => ({
  ...(await original<typeof import("@/app/utils/serviceWriteTargets")>()),
  loadWeekendSetlistTarget: (...a: unknown[]) => loadWeekendSetlistTarget(...a),
  loadSpecialSetlistTarget: (...a: unknown[]) => loadSpecialSetlistTarget(...a),
}));

const loadSongTitles = vi.hoisted(() => vi.fn());
vi.mock("@/app/mcp/reads/songTitles", () => ({ loadSongTitles: (...a: unknown[]) => loadSongTitles(...a) }));

const saveSetlist = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/setlistSaveCommit", () => ({ saveSetlist: (...a: unknown[]) => saveSetlist(...a) }));

const readSetlistEditor = vi.hoisted(() => vi.fn());
const readSpecialRoleForEditor = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/setlistEditorRead", () => ({
  readSetlistEditor: (...a: unknown[]) => readSetlistEditor(...a),
  readSpecialRoleForEditor: (...a: unknown[]) => readSpecialRoleForEditor(...a),
}));

const previousKeysFor = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/songPreviousKeys", () => ({ previousKeysFor: (...a: unknown[]) => previousKeysFor(...a) }));

import { GET, PUT } from "@/app/api/app/v1/admin/setlists/[roleId]/route";
import { signAppAccessToken } from "../tokens";

const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";
const ADMIN = { active: true, role: "admin", ministries: ["worship"], managesMinistries: [], ministryRoles: [] };

const SUNDAY = { _id: "sun-8", _rev: "role-r1", _type: "sunday_role", week: "2099-01-04", published: true };
const NIGHT = {
  _id: "sp-1",
  _rev: "rev7",
  _type: "special_role",
  date: "2099-01-10",
  service_name: "Noche de alabanza",
  format: "worship_night",
  published: false,
  Lead: [{ _ref: "m-a" }, { _ref: "m-b" }],
};

const stored = (ref: string, key = `k-${ref}`) => ({ _key: key, play_key: "G", song: { _type: "reference", _ref: ref } });
const WEEKEND_SERVER = { state: "single", id: "featuredSongs.2099-01-04", rev: "rev1" } as const;
const titles = (...ids: string[]) => ({ ok: true, byId: new Map(ids.map((id) => [id, { title: id, author: null }])) });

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
  loadCanonicalRole.mockReset().mockResolvedValue({ role: SUNDAY, state: "single", draftIds: [] });
  loadMemberNamesByIds.mockReset().mockResolvedValue(new Map());
  loadWeekendSetlistTarget.mockReset().mockResolvedValue({
    ok: true,
    target: { server: WEEKEND_SERVER, record: { _id: WEEKEND_SERVER.id, _rev: "rev1", songs: [stored("song-1")] } },
  });
  loadSpecialSetlistTarget.mockReset().mockResolvedValue({
    ok: true,
    target: { role: NIGHT, server: { state: "single", id: "sp-1", rev: "rev7" }, record: { ...NIGHT, songs: [stored("song-1")] } },
  });
  loadSongTitles.mockReset().mockResolvedValue(titles("song-1", "song-2"));
  saveSetlist.mockReset().mockResolvedValue({ ok: true, status: 200, body: { ok: true, setlistId: WEEKEND_SERVER.id, created: false } });
  readSetlistEditor.mockReset().mockResolvedValue(
    buildSetlistRead([{ id: WEEKEND_SERVER.id, rev: "rev1", songs: [] }], [], {}),
  );
  readSpecialRoleForEditor.mockReset().mockResolvedValue({ ok: true, role: { _id: "sp-1", _type: "special_role", date: "2099-01-10" } });
  previousKeysFor.mockReset().mockResolvedValue(new Map());
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

async function bearer(): Promise<Record<string, string>> {
  const { token } = await signAppAccessToken({ key: KEY, origin: ORIGIN, sub: "m1", grantId: GRANT_ID });
  return { host: "localhost:3000", authorization: `Bearer ${token}` };
}

type CallOpts = { id?: string; body?: unknown; headers?: Record<string, string> };
const ctx = (id: string) => ({ params: Promise.resolve({ roleId: id }) });
const url = (id: string) => `${ORIGIN}/api/app/v1/admin/setlists/${encodeURIComponent(id)}`;

const SAVE_BODY = {
  date: "2099-01-04",
  observed: { state: "single", id: WEEKEND_SERVER.id, rev: "rev1" },
  songs: [
    { songId: "song-2", play_key: "A", medley_tag: null, leadIds: [] },
    { songId: "song-1", play_key: "G", medley_tag: null, leadIds: [] },
  ],
};

const read = async (o: CallOpts = {}) =>
  GET(new Request(url(o.id ?? "sun-8"), { method: "GET", headers: o.headers ?? (await bearer()) }), ctx(o.id ?? "sun-8"));
const save = async (o: CallOpts = {}) =>
  PUT(
    new Request(url(o.id ?? "sun-8"), {
      method: "PUT",
      headers: { ...(o.headers ?? (await bearer())), "content-type": "application/json" },
      body: typeof o.body === "string" ? o.body : JSON.stringify(o.body ?? SAVE_BODY),
    }),
    ctx(o.id ?? "sun-8"),
  );

const doors = [
  { name: "GET", call: read },
  { name: "PUT", call: save },
] as const;

describe.each(doors)("$name: who may call (D3)", ({ call }) => {
  it("401s without a token and 403s a member or a content-editor, before any read", async () => {
    expect((await call({ headers: { host: "localhost:3000" } })).status).toBe(401);
    getMemberAccess.mockResolvedValueOnce({ ...ADMIN, role: "member" });
    expect((await call()).status).toBe(403);
    getMemberAccess.mockResolvedValueOnce({ ...ADMIN, role: "content-editor" });
    expect((await call()).status).toBe(403);
    expect(fetchMemberAccessFresh).not.toHaveBeenCalled();
    expect(loadCanonicalRole).not.toHaveBeenCalled();
  });

  it("404s a malformed id before the fresh access read", async () => {
    expect((await call({ id: "drafts.sun-8" })).status).toBe(404);
    expect(fetchMemberAccessFresh).not.toHaveBeenCalled();
    expect(loadCanonicalRole).not.toHaveBeenCalled();
  });

  it("re-reads access fresh: inactive 401, demoted 403, failed 503, and nothing else runs", async () => {
    fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, active: false });
    expect((await call()).status).toBe(401);
    fetchMemberAccessFresh.mockResolvedValueOnce({ ...ADMIN, role: "content-editor" });
    expect((await call()).status).toBe(403);
    fetchMemberAccessFresh.mockRejectedValueOnce(new Error("sanity down"));
    expect((await call()).status).toBe(503);
    expect(loadCanonicalRole).not.toHaveBeenCalled();
    expect(saveSetlist).not.toHaveBeenCalled();
  });

  it("404s an id that is not exactly one service role", async () => {
    loadCanonicalRole.mockResolvedValueOnce({ role: null, state: "none", draftIds: [] });
    expect((await call()).status).toBe(404);
    loadCanonicalRole.mockResolvedValueOnce({ role: { ...SUNDAY, _type: "post" }, state: "single", draftIds: [] });
    expect((await call()).status).toBe(404);
    loadCanonicalRole.mockResolvedValueOnce({ role: null, state: "duplicate", draftIds: [] });
    expect((await call()).status).toBe(404);
    expect(saveSetlist).not.toHaveBeenCalled();
  });

  it("answers a role with no valid date as integrity_conflict, detail date", async () => {
    loadCanonicalRole.mockResolvedValueOnce({ role: { ...SUNDAY, week: "nope" }, state: "single", draftIds: [] });
    const res = await call();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ refused: true, code: "integrity_conflict", detail: "date" });
  });
});

describe("GET: the editor's read (D5)", () => {
  it("reads the target the ROLE names, through the web's read, and answers no-store", async () => {
    const res = await read();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(readSetlistEditor).toHaveBeenCalledWith({ type: "sunday", week: "2099-01-04", specialRole: null });
    expect(readSpecialRoleForEditor).not.toHaveBeenCalled();
    const body = await res.json();
    expect(body.role).toEqual({ id: "sun-8", kind: "sunday", date: "2099-01-04", title: "Domingo", published: true, worshipNight: false });
    expect(body.editable).toBe(true);
    expect(body.observed).toEqual(WEEKEND_SERVER);
  });

  it("a worship night: the special read, its roster, and the name of a leader who left Lead", async () => {
    loadCanonicalRole.mockResolvedValueOnce({ role: NIGHT, state: "single", draftIds: [] });
    const songs = [
      { _key: "k1", play_key: "G", medley_tag: null, leadIds: ["m-a", "m-gone"], songRef: "song-1", song: { _id: "song-1", title: "Uno", author: null, key: "G" } },
    ];
    readSetlistEditor.mockResolvedValueOnce({
      ...buildSetlistRead([{ id: "sp-1", rev: "rev7", songs }], [], {}),
      format: "worship_night",
      leadRoster: [{ id: "m-a", name: "Anel" }, { id: "m-b", name: "Beto" }],
    });
    loadMemberNamesByIds.mockResolvedValueOnce(new Map([["m-gone", "Carla"]]));
    const res = await read({ id: "sp-1" });
    expect(res.status).toBe(200);
    expect(readSpecialRoleForEditor).toHaveBeenCalledWith("sp-1", "2099-01-10");
    expect(loadMemberNamesByIds).toHaveBeenCalledWith(["m-gone"]);
    const body = await res.json();
    expect(body.role).toMatchObject({ kind: "special", worshipNight: true, published: false, title: "Noche de alabanza" });
    expect(body.songs[0].leads).toEqual([
      { id: "m-a", name: "Anel", inLead: true },
      { id: "m-gone", name: "Carla", inLead: false },
    ]);
  });

  it("a target the web refuses to edit answers editable: false, no rows, no observation", async () => {
    readSetlistEditor.mockResolvedValueOnce(buildSetlistRead([{ id: "a", rev: "1", songs: [] }, { id: "b", rev: "1", songs: [] }], [], {}));
    const body = await (await read()).json();
    expect(body).toMatchObject({ editable: false, issue: "duplicate", songs: [] });
    expect(body).not.toHaveProperty("observed");
  });

  it("a failed read is 503", async () => {
    readSetlistEditor.mockRejectedValueOnce(new Error("down"));
    expect((await read()).status).toBe(503);
    loadCanonicalRole.mockRejectedValueOnce(new Error("down"));
    expect((await read()).status).toBe(503);
  });
});

describe("PUT: the gates, in order (D6), and the answers (D7)", () => {
  const refusal = async (res: Response) => ({ status: res.status, body: await res.json() });

  it("saves through /admin's writer with the identity from the role and the web editor's body", async () => {
    const res = await save();
    expect(await refusal(res)).toEqual({ status: 200, body: { ok: true, created: false } });
    expect(saveSetlist).toHaveBeenCalledTimes(1);
    expect(saveSetlist.mock.calls[0][0]).toEqual({
      week: "2099-01-04",
      type: "sunday",
      observed: SAVE_BODY.observed,
      songs: SAVE_BODY.songs,
    });
  });

  it("refuses a malformed body before any role read", async () => {
    expect(await refusal(await save({ body: "{" }))).toEqual({ status: 400, body: { refused: true, code: "invalid_request" } });
    expect(await refusal(await save({ body: { ...SAVE_BODY, week: "2099-01-04" } }))).toEqual({
      status: 400,
      body: { refused: true, code: "invalid_request" },
    });
    expect(loadCanonicalRole).not.toHaveBeenCalled();
  });

  it("refuses a key over 24 characters with its row, before any role read", async () => {
    const body = { ...SAVE_BODY, songs: [SAVE_BODY.songs[0], { ...SAVE_BODY.songs[1], play_key: "x".repeat(25) }] };
    expect(await refusal(await save({ body }))).toEqual({ status: 400, body: { refused: true, code: "key_too_long", position: 2 } });
    expect(loadCanonicalRole).not.toHaveBeenCalled();
  });

  it("refuses a date other than the role's: a moved weekend would create a setlist the admin never saw", async () => {
    expect(await refusal(await save({ body: { ...SAVE_BODY, date: "2099-01-11", observed: { state: "none" } } }))).toEqual({
      status: 409,
      body: { refused: true, code: "date_changed" },
    });
    expect(loadWeekendSetlistTarget).not.toHaveBeenCalled();
    expect(saveSetlist).not.toHaveBeenCalled();
  });

  it("passes the writer's own loader refusal through", async () => {
    loadWeekendSetlistTarget.mockResolvedValueOnce({
      ok: false,
      failure: { code: "integrity_conflict", details: { detail: "setlist_draft_conflict", rawDrafts: ["drafts.x"] } },
    });
    expect(await refusal(await save())).toEqual({
      status: 409,
      body: { refused: true, code: "integrity_conflict", detail: "setlist_draft_conflict" },
    });
    expect(saveSetlist).not.toHaveBeenCalled();
  });

  it("a stale observation is stale_revision BEFORE the song read", async () => {
    loadWeekendSetlistTarget.mockResolvedValueOnce({
      ok: true,
      target: { server: { ...WEEKEND_SERVER, rev: "rev2" }, record: { songs: [stored("song-1")] } },
    });
    expect(await refusal(await save())).toEqual({ status: 409, body: { refused: true, code: "stale_revision", detail: "revision_mismatch" } });
    expect(loadSongTitles).not.toHaveBeenCalled();
    expect(saveSetlist).not.toHaveBeenCalled();
  });

  it("E1: stored content that went invalid since an editable read is invalid_content, nothing written", async () => {
    loadWeekendSetlistTarget.mockResolvedValueOnce({
      ok: true,
      target: { server: WEEKEND_SERVER, record: { songs: [stored("song-1"), stored("song-gone")] } },
    });
    expect(await refusal(await save())).toEqual({ status: 409, body: { refused: true, code: "invalid_content" } });
    expect(loadSongTitles).toHaveBeenCalledTimes(1);
    expect(loadSongTitles.mock.calls[0][0].sort()).toEqual(["song-1", "song-2", "song-gone"]);
    expect(saveSetlist).not.toHaveBeenCalled();
  });

  it("E4: a sent song that is not a published post is unknown_song with its position", async () => {
    loadSongTitles.mockResolvedValueOnce(titles("song-1"));
    expect(await refusal(await save())).toEqual({ status: 409, body: { refused: true, code: "unknown_song", position: 1 } });
    expect(saveSetlist).not.toHaveBeenCalled();
  });

  it("a failed song read is 503 unavailable, nothing written", async () => {
    loadSongTitles.mockResolvedValueOnce({ ok: false, byId: new Map() });
    expect(await refusal(await save())).toEqual({ status: 503, body: { refused: true, code: "unavailable" } });
    loadWeekendSetlistTarget.mockRejectedValueOnce(new Error("down"));
    expect(await refusal(await save())).toEqual({ status: 503, body: { refused: true, code: "unavailable" } });
    expect(saveSetlist).not.toHaveBeenCalled();
  });

  it("leaders off a worship night are leads_not_allowed", async () => {
    const body = { ...SAVE_BODY, songs: [SAVE_BODY.songs[0], { ...SAVE_BODY.songs[1], leadIds: ["m-a"] }] };
    expect(await refusal(await save({ body }))).toEqual({ status: 400, body: { refused: true, code: "leads_not_allowed", position: 2 } });
    expect(saveSetlist).not.toHaveBeenCalled();
  });

  describe("a worship night", () => {
    const nightBody = {
      date: "2099-01-10",
      observed: { state: "single", id: "sp-1", rev: "rev7" },
      songs: [{ songId: "song-1", play_key: "G", medley_tag: null, leadIds: ["m-a", "m-b"] }],
    };
    beforeEach(() => {
      loadCanonicalRole.mockResolvedValue({ role: NIGHT, state: "single", draftIds: [] });
    });

    it("saves with roleId, through the special loader", async () => {
      const res = await save({ id: "sp-1", body: nightBody });
      expect(res.status).toBe(200);
      expect(loadSpecialSetlistTarget).toHaveBeenCalledWith("sp-1", "2099-01-10");
      expect(saveSetlist.mock.calls[0][0]).toMatchObject({ type: "special", roleId: "sp-1", week: "2099-01-10" });
    });

    it("a leader no longer in Lead is lead_changed with its position", async () => {
      const body = { ...nightBody, songs: [nightBody.songs[0], { songId: "song-1", play_key: "G", medley_tag: null, leadIds: ["m-gone"] }] };
      expect(await refusal(await save({ id: "sp-1", body }))).toEqual({ status: 409, body: { refused: true, code: "lead_changed", position: 2 } });
      expect(saveSetlist).not.toHaveBeenCalled();
    });

    it("the writer's 400 on a row's leaders (Lead moved after the check) is lead_changed too", async () => {
      saveSetlist.mockResolvedValueOnce({
        ok: false,
        status: 400,
        body: { error: "invalid_request", message: "m", conflict: false, details: { issues: ["songs[0].leadIds"] } },
      });
      expect(await refusal(await save({ id: "sp-1", body: nightBody }))).toEqual({
        status: 409,
        body: { refused: true, code: "lead_changed", position: 1 },
      });
    });
  });

  it("a writer refusal keeps its status, code and detail, and never its text", async () => {
    saveSetlist.mockResolvedValueOnce({
      ok: false,
      status: 409,
      body: { error: "stale_revision", message: "Someone else changed this first.", conflict: true, details: { detail: "revision_moved", week: "x" } },
    });
    expect(await refusal(await save())).toEqual({ status: 409, body: { refused: true, code: "stale_revision", detail: "revision_moved" } });
  });

  it("a writer throw is 503 outcome_unknown: the commit may have landed", async () => {
    saveSetlist.mockRejectedValueOnce(new Error("socket hang up"));
    expect(await refusal(await save())).toEqual({ status: 503, body: { refused: true, code: "outcome_unknown" } });
  });
});

describe("the door module's reads", () => {
  it("names leaders through loadMemberNamesByIds (teamMembers), never a hand-written member query", () => {
    const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../utils/appSetlistEditDoor.ts");
    const source = readFileSync(file, "utf8");
    expect(source).toContain("loadMemberNamesByIds");
    expect(source).not.toMatch(/_type\s*==/);
    expect(source).not.toMatch(/operationalClient|rawIntegrityClient|writeClient/);
  });
});
