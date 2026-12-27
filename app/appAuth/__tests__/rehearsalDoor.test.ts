// `GET /api/app/v1/services/[roleId]/rehearsal` — «Ensayar el setlist» in the native apps, over a small dataset
// (groq-js, so the queries themselves run). `native/contract/rehearsal.json` is built HERE and read by the Swift and
// Kotlin suites. Regenerate after a deliberate change with
// `UPDATE_REHEARSAL_CONTRACT=1 npx vitest run app/appAuth/__tests__/rehearsalDoor.test.ts`.
import { readFileSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { evaluate, parse } from "groq-js";

vi.mock("server-only", () => ({}));

const loadAppGrant = vi.hoisted(() => vi.fn());
vi.mock("@/app/appAuth/grantStore", () => ({
  APP_REVOKE_REASON: { signOut: "app_sign_out", member: "member_revoked", admin: "admin_revoked" },
  loadAppGrant,
}));
const getMemberAccess = vi.fn();
vi.mock("@/app/utils/memberAccess", () => ({
  getMemberAccess: (...a: unknown[]) => getMemberAccess(...a),
  fetchMemberAccessFresh: vi.fn(),
}));
const operationalFetch = vi.fn();
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: (...a: unknown[]) => operationalFetch(...a) } }));

import { GET } from "@/app/api/app/v1/services/[roleId]/rehearsal/route";
import { signAppAccessToken } from "../tokens";

const FIXTURE = "native/contract/rehearsal.json";
const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";
const WORSHIP = { active: true, role: "member", ministries: ["worship"], managesMinistries: [], ministryRoles: [] };
const DAY = "2099-01-04";

type Doc = Record<string, unknown> & { _id: string };
const video = (n: number) => `https://youtu.be/VIDEO${String(n).padStart(6, "0")}`;
const mix = (key: string, tone: string, up?: { family: string; track: string }, audio = true) => ({
  _key: key, kind: up ? "up" : "full", tone, ...up, ...(up ? { peaks: [0, 128, 255] } : {}),
  ...(audio ? { audioFile: { asset: { _ref: `file-${key}` } } } : {}),
});
const post = (id: string, title: string, key: string, rest: object = {}): Doc => ({ _id: id, _type: "post", title, author: "Banda Prueba", key, slug: { current: `${id}-slug` }, ...rest });
const DOCS: Doc[] = [
  { _id: "m1", _type: "teamMembers", member_name: "Ximena Prueba", alias: "Ximena" },
  { _id: "m2", _type: "teamMembers", member_name: "Toño Prueba", alias: "Toño" },
  post("rio", "Río de gracia (River of Grace)", "C", {
    musicalReferenceUrl: video(1), lyricsVideoUrl: video(2),
    rehearsalMixes: [mix("rio-c", "C"), mix("rio-d", "D"), mix("rio-d-eg2", "D", { family: "electric", track: "9-EG 2" }), mix("rio-d-eg1", "D", { family: "electric", track: "8-EG 1" })],
  }),
  // No mix in the service's key: Bb stands in for B. Its audio already lives in the hidden document.
  post("canto", "Tu nombre es mi canto", "Bb", { musicalReferenceUrl: video(3), rehearsalMixes: [mix("canto-bb", "Bb", undefined, false)] }),
  { _id: "rehearsalMixAudio.canto", _type: "rehearsalMixAudio", mixes: [{ _key: "canto-bb", audioFile: { asset: { _ref: "file-x" } } }] },
  // Rendered but with no file anywhere: it cannot play.
  post("nueva", "Canción nueva", "E", { rehearsalMixes: [mix("nueva-e", "E", undefined, false)] }),
  post("alba", "Alba", "G", { referenceLinks: [{ url: video(4) }], rehearsalMixes: [mix("alba-g", "G"), mix("alba-g-eg", "G", { family: "electric", track: "EG" })] }),
  { _id: "sun", _type: "sunday_role", week: DAY, Lead: [{ _key: "a", _ref: "m2" }], instruments: [{ _key: "b", instrument: "EG", person: { _ref: "m1" } }] },
  {
    _id: "set", _type: "featuredSongs", week: DAY,
    songs: [["rio", "D"], ["canto", "B"], ["nueva", "E"], ["alba", ""]].map(([id, play_key]) => ({ _key: id, play_key, song: { _ref: id } })),
  },
  { _id: "draft", _type: "special_role", date: DAY, published: false, service_name: "Borrador", Lead: [{ _key: "a", _ref: "m1" }] },
  { _id: "empty", _type: "special_role", date: "2099-02-01", service_name: "Sin canciones", Lead: [{ _key: "a", _ref: "m1" }] },
];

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
  getMemberAccess.mockReset().mockResolvedValue(WORSHIP);
  operationalFetch.mockReset().mockImplementation(async (query: string, params: Record<string, unknown>) =>
    (await evaluate(parse(query, { params }), { dataset: DOCS, params })).get());
});

async function call(roleId: string, date = DAY, sub = "m1"): Promise<Response> {
  const { token } = await signAppAccessToken({ key: KEY, origin: ORIGIN, sub, grantId: GRANT_ID });
  loadAppGrant.mockResolvedValue({
    ok: true,
    grant: { _id: GRANT_ID, _rev: "r1", sub, clientId: "backstage-ios", platform: "ios", origin: ORIGIN, revoked: false },
  });
  return GET(
    new Request(`${ORIGIN}/api/app/v1/services/${roleId}/rehearsal?date=${date}`, { headers: { host: "localhost:3000", authorization: `Bearer ${token}` } }),
    { params: Promise.resolve({ roleId }) },
  );
}
const read = async (...a: Parameters<typeof call>) => (await (await call(...a)).json()).rehearsal;

describe("GET /api/app/v1/services/[roleId]/rehearsal", () => {
  it("answers the set in order, each song in the service's key or the nearest, and names what has no mix", async () => {
    const r = await read("sun");
    expect(r.songs).toBe(4);
    expect(r.full.tracks.map((t: { key: string }) => t.key)).toEqual(["rio-d", "canto-bb", "alba-g"]);
    expect(r.full.tracks[0]).toMatchObject({ slug: "rio-slug", title: "Río de gracia", label: "Banda completa", artist: "Banda Prueba", tone: "D", wanted: null, bars: [] });
    expect(r.full.tracks[1]).toMatchObject({ tone: "Bb", wanted: "B" });
    expect(r.full.skipped).toEqual(["Canción nueva"]);
  });

  it("offers the caller's own instrument that day, with its wave, and the whole band where it has no mix", async () => {
    const { mine } = await read("sun");
    expect(mine.label).toBe("Guitarra eléctrica");
    expect(mine.tracks.map((t: { key: string }) => t.key)).toEqual(["rio-d-eg1", "canto-bb", "alba-g-eg"]);
    expect(mine.tracks[0].bars).toHaveLength(60);
    expect(mine.tracks[1].bars).toEqual([]);
  });

  it("offers no instrument to someone who does not play that day", async () => {
    expect((await read("sun", DAY, "m2")).mine).toBeNull();
  });

  it("builds both YouTube lists, the reference standing in for a missing lyrics video", async () => {
    const r = await read("sun");
    expect(r.letras).toEqual({ url: "https://www.youtube.com/watch_videos?video_ids=VIDEO000002,VIDEO000003,VIDEO000004", count: 3 });
    expect(r.musica).toEqual({ url: "https://www.youtube.com/watch_videos?video_ids=VIDEO000001,VIDEO000003,VIDEO000004", count: 3 });
  });

  it("never says where an audio lives", async () => {
    expect(JSON.stringify(await read("sun"))).not.toMatch(/cdn\.sanity|file-/);
  });

  it("answers empty runs and no lists for a service with no songs, without reading any", async () => {
    expect(await read("empty", "2099-02-01")).toEqual({ songs: 0, full: { tracks: [], skipped: [] }, mine: null, letras: null, musica: null });
    expect(operationalFetch).toHaveBeenCalledTimes(1);
  });

  it("404s for a draft, another day's service and one that does not exist; 400 for a malformed ask", async () => {
    expect((await call("draft")).status).toBe(404);
    expect((await call("sun", "2099-01-05")).status).toBe(404);
    expect((await call("nada")).status).toBe(404);
    operationalFetch.mockClear();
    expect((await call("sun", "2099-13-05")).status).toBe(400);
    expect((await call("sun", "")).status).toBe(400);
    expect((await call("drafts.sun")).status).toBe(400);
    expect(operationalFetch).not.toHaveBeenCalled();
  });

  it("refuses someone outside Alabanza before reading, and is a retry when Sanity fails", async () => {
    getMemberAccess.mockResolvedValueOnce({ ...WORSHIP, ministries: ["jovenes"] });
    expect((await call("sun")).status).toBe(403);
    expect(operationalFetch).not.toHaveBeenCalled();
    operationalFetch.mockRejectedValueOnce(new Error("down"));
    expect((await call("sun")).status).toBe(503);
  });

  it("still answers when only the waves could not be read", async () => {
    const real = operationalFetch.getMockImplementation()!;
    operationalFetch.mockImplementation((query: string, params: object) => ("keys" in params ? Promise.reject(new Error("down")) : real(query, params)));
    const { mine } = await read("sun");
    expect(mine.tracks[0]).toMatchObject({ key: "rio-d-eg1", bars: [] });
  });

  it("is the fixture both apps decode", async () => {
    const built = {
      _comment: "«Ensayar el setlist». GET /api/app/v1/services/[roleId]/rehearsal. Built by app/appAuth/__tests__/rehearsalDoor.test.ts. Regenerate with UPDATE_REHEARSAL_CONTRACT=1.",
      answer: { rehearsal: await read("sun") },
      watching: { rehearsal: await read("sun", DAY, "m2") },
    };
    const words = `${JSON.stringify(built, null, 2).replace(/\[\s+((?:\d+,?\s+)+)\]/g, (_, n: string) => `[${n.trim().replace(/\s+/g, " ")}]`)}\n`;
    if (process.env.UPDATE_REHEARSAL_CONTRACT) writeFileSync(FIXTURE, words);
    expect(JSON.parse(readFileSync(FIXTURE, "utf8"))).toEqual(built);
  });
});
