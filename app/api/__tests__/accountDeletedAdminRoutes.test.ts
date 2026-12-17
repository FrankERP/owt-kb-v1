// AD1 D4 on the web admin routes. The shared roster read (`GET /api/admin/members`, `adminMembersQuery`)
// keeps returning a deleted account's placeholder with `accountDeletedAt`, because the history and the
// rules still name it; the browse filters run after it (MembersPanel). The admin password and photo routes
// answer the writers' refusal as 409 with the one sentence. The query runs as real GROQ in both storage
// shapes (ADR-0095).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { evaluate, parse } from "groq-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SEAL_MODES, inMode, type SealMode } from "@/app/utils/__tests__/__fixtures__/sealMembers";

const h = vi.hoisted(() => ({
  requireActiveManager: vi.fn(),
  setMemberPasswordAsAdmin: vi.fn(),
  setMemberPhoto: vi.fn(),
  storedRevisionOfType: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));
vi.mock("@/app/utils/authGuards", () => ({ requireActiveManager: () => h.requireActiveManager() }));
vi.mock("@/app/utils/memberPasswordCommit", () => ({ setMemberPasswordAsAdmin: (...a: unknown[]) => h.setMemberPasswordAsAdmin(...a) }));
vi.mock("@/app/utils/memberPhotoCommit", () => ({ setMemberPhoto: (...a: unknown[]) => h.setMemberPhoto(...a) }));
vi.mock("@/app/utils/typePin", () => ({ storedRevisionOfType: (...a: unknown[]) => h.storedRevisionOfType(...a) }));

const seal: { mode: SealMode } = { mode: "public" };
const DATASET = [
  { _id: "m-anel", _type: "teamMembers", member_name: "Anel Ruiz", email: "anel@example.com", role: "member", ministries: ["worship"] },
  {
    _id: "m-gone",
    _type: "teamMembers",
    member_name: "Exmiembro",
    role: "member",
    memberType: [],
    disabled: true,
    ministries: ["worship"],
    accountDeletedAt: "2026-12-15T10:00:00Z",
  },
];
async function groq(query: string, params: Record<string, unknown> = {}) {
  const value = await evaluate(parse(query), { dataset: inMode(seal.mode, DATASET), params });
  return (await value.get()) as unknown;
}
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: (q: string, p?: Record<string, unknown>) => groq(q, p) } }));
vi.mock("@/sanity/lib/serverClient", () => ({
  serverClient: { fetch: (q: string, p?: Record<string, unknown>) => groq(q, p) },
  writeClient: { create: vi.fn(), patch: vi.fn() },
}));

import { NextRequest } from "next/server";
import { GET as membersGET } from "@/app/api/admin/members/route";
import { POST as setPassword } from "@/app/api/admin/set-password/route";
import { POST as photoPOST } from "@/app/api/admin/members/[id]/photo/route";
import { ACCOUNT_DELETED_REFUSAL } from "@/app/utils/accountDeleted";
import { MemberDeletedError } from "@/app/utils/memberPrivateWrite";

const DELETED = { error: ACCOUNT_DELETED_REFUSAL, code: "member_deleted" };

beforeEach(() => {
  vi.clearAllMocks();
  h.requireActiveManager.mockResolvedValue({ user: { sanityId: "boss", role: "super-admin" } });
  h.storedRevisionOfType.mockResolvedValue("rev");
});

describe.each(SEAL_MODES)("%s members", (mode) => {
  beforeEach(() => {
    seal.mode = mode;
  });

  it("the shared roster still returns the placeholder, with accountDeletedAt", async () => {
    const body = (await (await membersGET()).json()) as Array<Record<string, unknown>>;
    expect(body.map((m) => m._id).sort()).toEqual(["m-anel", "m-gone"]);
    expect(body.find((m) => m._id === "m-gone")).toMatchObject({ member_name: "Exmiembro", accountDeletedAt: "2026-12-15T10:00:00Z" });
    expect(body.find((m) => m._id === "m-anel")?.accountDeletedAt ?? null).toBeNull();
  });
});

describe("the admin writers' refusal reaches the browser as 409", () => {
  it("set-password: the writer's MemberDeletedError answers the sentence", async () => {
    h.setMemberPasswordAsAdmin.mockRejectedValue(new MemberDeletedError("m-gone"));
    const res = await setPassword(
      new NextRequest("http://localhost/api/admin/set-password", {
        method: "POST",
        body: JSON.stringify({ sanityMemberId: "m-gone", password: "longenough" }),
      }),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual(DELETED);
  });

  it("set-password: any other failure is not dressed up as a deleted account", async () => {
    h.setMemberPasswordAsAdmin.mockRejectedValue(new Error("network"));
    await expect(
      setPassword(
        new NextRequest("http://localhost/api/admin/set-password", {
          method: "POST",
          body: JSON.stringify({ sanityMemberId: "m-anel", password: "longenough" }),
        }),
      ),
    ).rejects.toThrow("network");
  });

  it("the member photo: `member_deleted` answers the sentence", async () => {
    h.setMemberPhoto.mockResolvedValue({ ok: false, code: "member_deleted" });
    const form = new FormData();
    form.append("photo", new File([new Uint8Array([0xff, 0xd8, 0xff, 0])], "a.jpg", { type: "image/jpeg" }));
    const res = await photoPOST(new NextRequest("http://localhost/api/admin/members/m-gone/photo", { method: "POST", body: form }), {
      params: Promise.resolve({ id: "m-gone" }),
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: ACCOUNT_DELETED_REFUSAL });
  });
});

describe("MembersPanel filters after the shared read", () => {
  // A client component that fetches; the filter is pinned on its source, next to the fetch it follows.
  const source = readFileSync(resolve(__dirname, "../../components/admin/MembersPanel.tsx"), "utf8");
  it("lists the members through withoutDeletedAccounts", () => {
    expect(source).toMatch(/import \{[^}]*withoutDeletedAccounts[^}]*\} from "@\/app\/utils\/accountDeleted"/);
    expect(source).toMatch(/setMembers\(withoutDeletedAccounts\(await res\.json\(\)\)\)/);
  });
});
