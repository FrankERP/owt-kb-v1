// N-N1 D6 — the contract fixture `native/contract/notices-bodies.json` the XCTests decode: the three
// «Avisos» doors' own answers over a mocked dataset, through the REAL reader and marker
// (`memberNoticeCommit.ts`; only the Sanity client is a stand-in), and the read door's refusal.
//
// Regenerate after a deliberate change with
// `UPDATE_NOTICES_CONTRACT=1 npx vitest run app/appAuth/__tests__/noticesContract.test.ts`.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

const loadAppGrant = vi.hoisted(() => vi.fn());
vi.mock("@/app/appAuth/grantStore", () => ({
  APP_REVOKE_REASON: { signOut: "app_sign_out", member: "member_revoked", admin: "admin_revoked" },
  loadAppGrant,
  listLiveAppGrants: vi.fn(),
  revokeAppGrant: vi.fn(),
}));
vi.mock("@/app/utils/memberAccess", () => ({
  getMemberAccess: async () => ({ active: true, role: "member", ministries: ["worship"], managesMinistries: [], ministryRoles: [] }),
}));

/** What the tokened client answers for the caller's state and avisos (recipients already projected away). */
const world = vi.hoisted(() => ({ value: { state: null as unknown, notices: [] as unknown[] } }));
vi.mock("@/sanity/lib/serverClient", () => {
  const patch = () => {
    const p = { ifRevisionId: () => p, set: () => p, commit: async () => ({}) };
    return p;
  };
  return {
    serverClient: { fetch: async () => null },
    writeClient: {
      fetch: async () => world.value,
      create: async () => ({}),
      createIfNotExists: async () => ({}),
      patch,
      transaction: () => ({ delete() { return this; }, commit: async () => ({}) }),
    },
  };
});

// MA2 D2: the read door records the mark for «Actividad» in `after()`; nothing of it is in the fixture.
vi.mock("next/server", async (importOriginal) => {
  const mod = await importOriginal<typeof import("next/server")>();
  return { ...mod, after: () => undefined };
});

import { GET as LIST } from "@/app/api/app/v1/me/notices/route";
import { GET as COUNT } from "@/app/api/app/v1/me/notices/count/route";
import { POST as READ } from "@/app/api/app/v1/me/notices/read/route";
import { signAppAccessToken } from "../tokens";

const FIXTURE = path.join(process.cwd(), "native/contract/notices-bodies.json");
const SECRET = "s".repeat(40);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";

const N1 = "memberNotice.6f1c2a9e-4b7d-4c1e-9a3f-2d8b5e7c1a04";
const N2 = "memberNotice.0b7e3d52-9c1a-4f6e-8d2b-5a4c3e1f7b90";
const N3 = "memberNotice.a3d9f1c4-2e5b-4a7c-b6d8-9f0e1c2b3a45";

/** Three avisos, newest first: one unread, one opened one by one, one under «Marcar todo»'s cursor. */
const NOTICES = [
  {
    _id: N1,
    ministry: "worship",
    kind: "setlist",
    title: "Setlist de la semana",
    body: "Ya están las canciones de este servicio.",
    path: "/?service=role-1",
    createdAt: "2026-12-13T17:00:00.000Z",
  },
  {
    _id: N2,
    ministry: "worship",
    kind: "assignments",
    title: "Nueva asignación",
    body: "Te asignaron a Coro el domingo 14 de diciembre.",
    path: "/?service=role-1",
    createdAt: "2026-12-12T15:30:00.000Z",
  },
  {
    _id: N3,
    ministry: "worship",
    kind: "reminders",
    title: "Mañana sirves",
    body: "Coro, domingo 14 de diciembre.",
    path: "/?service=role-1",
    createdAt: "2026-12-10T01:00:00.000Z",
  },
];
const STATE = {
  _rev: "rev-1",
  readBefore: "2026-12-11T00:00:00.000Z",
  readIds: [{ _key: "0b7e3d52-9c1a-4f6e-8d2b-5a4c3e1f7b90", id: N2, createdAt: "2026-12-12T15:30:00.000Z" }],
};

const saved: Record<string, string | undefined> = {};
beforeAll(() => {
  for (const k of ["APP_AUTH_SECRET", "APP_AUTH_DISABLED", "VERCEL_ENV", "SANITY_WRITE_TOKEN"]) saved[k] = process.env[k];
  process.env.APP_AUTH_SECRET = SECRET;
  process.env.SANITY_WRITE_TOKEN = "token";
  delete process.env.APP_AUTH_DISABLED;
  delete process.env.VERCEL_ENV;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-13T18:00:00.000Z"));
});
afterAll(() => {
  vi.useRealTimers();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

async function headers(): Promise<Record<string, string>> {
  const { token } = await signAppAccessToken({ key: new TextEncoder().encode(SECRET), origin: ORIGIN, sub: "m1", grantId: GRANT_ID });
  return { host: "localhost:3000", authorization: `Bearer ${token}`, "content-type": "application/json" };
}
const answer = async (res: Response) => ({ status: res.status, body: await res.json() });
const get = async (h: (r: Request) => Promise<Response>, p: string) =>
  answer(await h(new Request(`${ORIGIN}${p}`, { headers: await headers() })));
const read = async (body: unknown) =>
  answer(await READ(new Request(`${ORIGIN}/api/app/v1/me/notices/read`, { method: "POST", headers: await headers(), body: JSON.stringify(body) })));

async function buildContract() {
  loadAppGrant.mockResolvedValue({
    ok: true,
    grant: { _id: GRANT_ID, _rev: "r1", sub: "m1", clientId: "backstage-ios", platform: "ios", origin: ORIGIN, revoked: false, createdAt: "2026-12-01T00:00:00.000Z" },
  });

  world.value = { state: STATE, notices: NOTICES };
  const list = await get(LIST, "/api/app/v1/me/notices");
  const count = await get(COUNT, "/api/app/v1/me/notices/count");
  // Opening the unread one: the state is patched under its revision and the answer counts what is left.
  const marked = await read({ ids: [N1] });

  world.value = { state: null, notices: [] };
  const listEmpty = await get(LIST, "/api/app/v1/me/notices");

  const refused = await read({ ids: [] });
  if (refused.status !== 400) throw new Error("notices/read: expected a 400 for an empty id list");

  return {
    answers: { list, listEmpty, count, read: marked },
    refusals: { read: refused.body },
  };
}

describe("notices contract fixture (N-N1 D6)", () => {
  it("matches the committed fixture", async () => {
    const built = await buildContract();
    if (process.env.UPDATE_NOTICES_CONTRACT === "1") writeFileSync(FIXTURE, JSON.stringify(built, null, 2) + "\n");
    expect(JSON.parse(readFileSync(FIXTURE, "utf8"))).toEqual(built);
  });
});
