// AD1 D4 on the native app's «Personas» doors and the web admin routes: the list leaves a deleted
// account's placeholder out (the shared read still returns it), and each writer's refusal reaches the
// caller as 409 with the one sentence and code `member_deleted`. Writers are mocked here; their own
// refusals are proved in accountDeletedWriters.test.ts, memberCommit.test.ts and memberPhotoCommit.test.ts.
// The setup mirrors app/appAuth/__tests__/peopleDoors.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

const loadAppGrant = vi.hoisted(() => vi.fn());
const revokeAllAppGrants = vi.hoisted(() => vi.fn());
vi.mock("@/app/appAuth/grantStore", () => ({
  APP_REVOKE_REASON: { signOut: "app_sign_out", member: "member_revoked", admin: "admin_revoked" },
  loadAppGrant,
  revokeAllAppGrants: (...a: unknown[]) => revokeAllAppGrants(...a),
}));

const getMemberAccess = vi.hoisted(() => vi.fn());
const fetchMemberAccessFresh = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/memberAccess", () => ({
  getMemberAccess: (...a: unknown[]) => getMemberAccess(...a),
  fetchMemberAccessFresh: (...a: unknown[]) => fetchMemberAccessFresh(...a),
}));

const opFetch = vi.hoisted(() => vi.fn());
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: (...a: unknown[]) => opFetch(...a) } }));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() }, writeClient: {} }));

const createMember = vi.hoisted(() => vi.fn());
const patchMember = vi.hoisted(() => vi.fn());
const deleteMember = vi.hoisted(() => vi.fn());
const deletedMemberPoolIds = vi.hoisted(() => vi.fn());
const setMemberDisabled = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/memberCommit", () => ({
  createMember: (...a: unknown[]) => createMember(...a),
  patchMember: (...a: unknown[]) => patchMember(...a),
  deleteMember: (...a: unknown[]) => deleteMember(...a),
  deletedMemberPoolIds: (...a: unknown[]) => deletedMemberPoolIds(...a),
  setMemberDisabled: (...a: unknown[]) => setMemberDisabled(...a),
}));
const setMemberPasswordAsAdmin = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/memberPasswordCommit", () => ({ setMemberPasswordAsAdmin: (...a: unknown[]) => setMemberPasswordAsAdmin(...a) }));
const setMemberPhoto = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/memberPhotoCommit", () => ({ setMemberPhoto: (...a: unknown[]) => setMemberPhoto(...a) }));
const storedRevisionOfType = vi.hoisted(() => vi.fn());
vi.mock("@/app/utils/typePin", () => ({ storedRevisionOfType: (...a: unknown[]) => storedRevisionOfType(...a) }));

import { GET as LIST } from "@/app/api/app/v1/admin/people/route";
import { PATCH as EDIT } from "@/app/api/app/v1/admin/people/[token]/route";
import { PATCH as ACCESS } from "@/app/api/app/v1/admin/people/[token]/access/route";
import { POST as PASSWORD } from "@/app/api/app/v1/admin/people/[token]/password/route";
import { POST as PHOTO } from "@/app/api/app/v1/admin/people/[token]/photo/route";
import { memberToken } from "@/app/mcp/monthProposals/memberTokens";
import { PEOPLE_TOKEN_ROOT } from "@/app/utils/appPeopleDoor";
import { signAppAccessToken } from "@/app/appAuth/tokens";

const SECRET = "s".repeat(40);
const KEY = new TextEncoder().encode(SECRET);
const OAUTH = "o".repeat(48);
const OAUTH_KEY = new TextEncoder().encode(OAUTH);
const ORIGIN = "http://localhost:3000";
const GRANT_ID = "appAuthGrant.3b241101-e2bb-4255-8caf-4136c566a962";
const SELF = "m-self";
const access = (role: string) => ({ active: true, role, ministries: ["worship"], managesMinistries: [], ministryRoles: [] });
const tokenOf = (id: string) => memberToken(OAUTH_KEY, PEOPLE_TOKEN_ROOT, id);

const ROWS = [
  {
    _id: "m-anel", member_name: "Anel Ruiz", alias: "Anita", email: "anel@example.com", role: "member", memberType: ["voz"],
    instruments: [], notifPrefs: { emailAssigned: false }, ministries: ["worship", "jovenes"], managesMinistries: [],
    ministryRoles: [{ _key: "k", ministry: "jovenes", level: "leader", groups: ["invencibles"], leaderOf: ["invencibles"] }],
    disabled: false, hasPassword: true, photoUrl: "https://cdn.sanity.io/images/p/d/anel.jpg", passwordHash: "LEAK",
    unavailableDates: ["2026-12-20"], unavailabilityNotes: "LEAKNOTE",
  },
  { _id: SELF, member_name: "Frank", email: "frank@example.com", role: "super-admin", hasPassword: false },
  // AD1: a deleted account's placeholder, as the shared read returns it.
  { _id: "m-gone", member_name: "Exmiembro", role: "member", memberType: [], disabled: true, hasPassword: false, accountDeletedAt: "2026-12-15T10:00:00Z" },
];

const saved: Record<string, string | undefined> = {};
beforeAll(() => {
  for (const k of ["APP_AUTH_SECRET", "APP_AUTH_DISABLED", "VERCEL_ENV", "MCP_OAUTH_SECRET"]) saved[k] = process.env[k];
  process.env.APP_AUTH_SECRET = SECRET;
  process.env.MCP_OAUTH_SECRET = OAUTH;
  delete process.env.APP_AUTH_DISABLED;
  delete process.env.VERCEL_ENV;
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
function grant(createdAt: string) {
  return { ok: true, grant: { _id: GRANT_ID, _rev: "r1", sub: SELF, clientId: "backstage-ios", platform: "ios", origin: ORIGIN, revoked: false, createdAt } };
}
const recent = () => loadAppGrant.mockResolvedValue(grant(minutesAgo(2)));

beforeEach(() => {
  loadAppGrant.mockReset().mockResolvedValue(grant(minutesAgo(60)));
  revokeAllAppGrants.mockReset().mockResolvedValue({ ok: true, revoked: 2 });
  getMemberAccess.mockReset().mockResolvedValue(access("super-admin"));
  fetchMemberAccessFresh.mockReset().mockResolvedValue(access("super-admin"));
  opFetch.mockReset().mockImplementation(async (q: string, params?: { id?: string }) => {
    // The id list (`*[...]._id`); priv() reads carry `^._id` inside, so match the END of the query.
    if (/\]\._id\s*$/.test(q)) return ROWS.map((r) => r._id);
    if (q.includes("_id == $id")) return ROWS.find((r) => r._id === params?.id) ?? null;
    return ROWS;
  });
  createMember.mockReset().mockResolvedValue({ ok: true, status: 201, body: { _id: "m-anel", passwordHash: "LEAK" }, effects: { id: "m-anel" } });
  patchMember.mockReset().mockResolvedValue({ ok: true, status: 200, body: { _id: "m-anel", passwordHash: "LEAK" }, effects: { ruleLines: [], notes: [] } });
  deleteMember.mockReset().mockResolvedValue({ status: 200, body: { ok: true } });
  deletedMemberPoolIds.mockReset().mockResolvedValue([]);
  setMemberDisabled.mockReset().mockResolvedValue({ ok: true, status: 200, body: { _id: "m-anel", passwordHash: "LEAK" }, effects: { changed: true } });
  setMemberPasswordAsAdmin.mockReset().mockResolvedValue({ ok: true });
  setMemberPhoto.mockReset().mockResolvedValue({ ok: true, photoUrl: "https://cdn.sanity.io/images/p/d/new.jpg" });
  storedRevisionOfType.mockReset().mockResolvedValue("rev");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

async function headers(json = true): Promise<Record<string, string>> {
  const { token } = await signAppAccessToken({ key: KEY, origin: ORIGIN, sub: SELF, grantId: GRANT_ID });
  return { host: "localhost:3000", authorization: `Bearer ${token}`, ...(json ? { "content-type": "application/json" } : {}) };
}
type Handler = (r: Request, ctx: { params: Promise<{ token: string }> }) => Promise<Response>;
async function call(handler: Handler, method: string, token: string, body?: unknown, path = ""): Promise<Response> {
  const init: RequestInit = { method, headers: await headers() };
  if (body !== undefined) init.body = JSON.stringify(body);
  return handler(new Request(`${ORIGIN}/api/app/v1/admin/people/${token}${path}`, init), { params: Promise.resolve({ token }) });
}
const list = async () => LIST(new Request(`${ORIGIN}/api/app/v1/admin/people`, { headers: await headers() }));

import { ACCOUNT_DELETED_REFUSAL, accountDeletedBody } from "@/app/utils/accountDeleted";
import { MemberDeletedError } from "@/app/utils/memberPrivateWrite";

const GONE = tokenOf("m-gone");
const DELETED = { error: ACCOUNT_DELETED_REFUSAL, code: "member_deleted" };

describe("AD1 D4: a deleted account on the Personas doors", () => {
  it("the list leaves the placeholder out", async () => {
    const res = await list();
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("Anel Ruiz");
    expect(text).not.toContain("Exmiembro");
    expect(text).not.toContain(GONE);
  });

  it("a token minted before the deletion still resolves, and each writer's refusal answers 409", async () => {
    recent();
    patchMember.mockResolvedValue({ ok: false, status: 409, body: accountDeletedBody() });
    const edit = await call(EDIT, "PATCH", GONE, { alias: "Vuelve" });
    expect(edit.status).toBe(409);
    expect(await edit.json()).toEqual(DELETED);

    setMemberDisabled.mockResolvedValue({ ok: false, status: 409, body: accountDeletedBody() });
    const access = await call(ACCESS, "PATCH", GONE, { disabled: false }, "/access");
    expect(access.status).toBe(409);
    expect(await access.json()).toEqual(DELETED);
  });

  it("the password: the writer's MemberDeletedError answers 409, never «unknown»", async () => {
    recent();
    setMemberPasswordAsAdmin.mockRejectedValue(new MemberDeletedError("m-gone"));
    const res = await call(PASSWORD, "POST", GONE, { password: "longenough" }, "/password");
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(DELETED);
    setMemberPasswordAsAdmin.mockRejectedValue(new Error("network"));
    expect((await call(PASSWORD, "POST", GONE, { password: "longenough" }, "/password")).status).toBe(500);
  });

  it("the photo: `member_deleted` answers 409 with the sentence", async () => {
    setMemberPhoto.mockResolvedValue({ ok: false, code: "member_deleted" });
    const f = new FormData();
    f.append("photo", new File([new Uint8Array([0xff, 0xd8, 0xff, 0])], "a.jpg", { type: "image/jpeg" }));
    const res = await PHOTO(new Request(`${ORIGIN}/api/app/v1/admin/people/${GONE}/photo`, { method: "POST", headers: await headers(false), body: f }), {
      params: Promise.resolve({ token: GONE }),
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: ACCOUNT_DELETED_REFUSAL });
  });
});
