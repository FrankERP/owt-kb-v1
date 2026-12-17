import { describe, it, expect, vi, beforeEach } from "vitest";

const fetchMock = vi.fn();
vi.mock("@/sanity/lib/serverClient", () => ({
  serverClient: { fetch: (...a: unknown[]) => fetchMock(...a) },
}));

import { isMemberActive, getMemberAccess, accessFromDoc, forgetMemberAccess, __clearMemberAccessCache } from "../memberAccess";

beforeEach(() => { fetchMock.mockReset(); __clearMemberAccessCache(); });

describe("isMemberActive", () => {
  it("returns true for an existing, non-disabled member", async () => {
    fetchMock.mockResolvedValueOnce({ _id: "m1", disabled: false });
    expect(await isMemberActive("m1")).toBe(true);
  });

  it("returns false when disabled is true", async () => {
    fetchMock.mockResolvedValueOnce({ _id: "m1", disabled: true });
    expect(await isMemberActive("m1")).toBe(false);
  });

  it("returns false when the member no longer exists", async () => {
    fetchMock.mockResolvedValueOnce(null);
    expect(await isMemberActive("gone")).toBe(false);
  });

  it("caches within the TTL (one fetch for two calls)", async () => {
    fetchMock.mockResolvedValue({ _id: "m1", disabled: false });
    await isMemberActive("m1");
    await isMemberActive("m1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("treats a missing id as inactive without fetching", async () => {
    expect(await isMemberActive("")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("getMemberAccess", () => {
  it("returns the member's current role alongside active", async () => {
    fetchMock.mockResolvedValueOnce({ _id: "m1", disabled: false, role: "admin" });
    expect(await getMemberAccess("m1")).toEqual({
      active: true, deleted: false, role: "admin", ministries: ["worship"], managesMinistries: [], ministryRoles: [],
    });
  });

  it("reflects a demotion: the live role is returned, not a stale one", async () => {
    // Simulates the JWT role-refresh path — a former admin now stored as member.
    fetchMock.mockResolvedValueOnce({ _id: "m1", disabled: false, role: "member" });
    const { role } = await getMemberAccess("m1");
    expect(role).toBe("member");
  });

  it("returns role null when the doc has no role field", async () => {
    fetchMock.mockResolvedValueOnce({ _id: "m1", disabled: false });
    expect(await getMemberAccess("m1")).toEqual({
      active: true, deleted: false, role: null, ministries: ["worship"], managesMinistries: [], ministryRoles: [],
    });
  });

  it("returns inactive + null role when the member is gone", async () => {
    // Fail-closed: a deleted member gets NO ministries, not the legacy
    // ["worship"] default — absence of a document is not legacy membership.
    fetchMock.mockResolvedValueOnce(null);
    expect(await getMemberAccess("gone")).toEqual({
      active: false, deleted: false, role: null, ministries: [], managesMinistries: [], ministryRoles: [],
    });
  });

  it("shares the 30s cache with isMemberActive (one fetch)", async () => {
    fetchMock.mockResolvedValue({
      _id: "m1", disabled: false, role: "content-editor",
      ministries: ["kids"], managesMinistries: ["kids"],
    });
    await getMemberAccess("m1");
    expect(await isMemberActive("m1")).toBe(true);
    expect((await getMemberAccess("m1")).role).toBe("content-editor");
    // The CACHE-HIT path must carry the ministries too: tsc only forces
    // *something* onto that return, not the stored values.
    const cached = await getMemberAccess("m1");
    expect(cached.ministries).toEqual(["kids"]);
    expect(cached.managesMinistries).toEqual(["kids"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("treats a missing id as inactive without fetching", async () => {
    expect(await getMemberAccess("")).toEqual({
      active: false, deleted: false, role: null, ministries: [], managesMinistries: [], ministryRoles: [],
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("normalizes absent ministries to worship (legacy members keep today's access)", async () => {
    fetchMock.mockResolvedValueOnce({ _id: "m1", disabled: false, role: "member" });
    expect((await getMemberAccess("m1")).ministries).toEqual(["worship"]);
  });

  it("normalizes an EMPTY ministries array to worship too", async () => {
    fetchMock.mockResolvedValueOnce({ _id: "m1", disabled: false, role: "member", ministries: [] });
    expect((await getMemberAccess("m1")).ministries).toEqual(["worship"]);
  });

  it("passes stored ministries and managesMinistries through", async () => {
    fetchMock.mockResolvedValueOnce({
      _id: "m2", disabled: false, role: "member",
      ministries: ["kids"], managesMinistries: ["kids"],
    });
    const a = await getMemberAccess("m2");
    expect(a.ministries).toEqual(["kids"]);
    expect(a.managesMinistries).toEqual(["kids"]);
  });

  it("defaults managesMinistries to empty", async () => {
    fetchMock.mockResolvedValueOnce({ _id: "m3", disabled: false, role: "admin" });
    expect((await getMemberAccess("m3")).managesMinistries).toEqual([]);
  });

  it("fetches and normalizes ministryRoles, cache hit included (ADR-0075)", async () => {
    fetchMock.mockResolvedValue({
      _id: "m4", disabled: false, role: "member", ministries: ["jovenes"],
      ministryRoles: [{ _key: "jovenes", ministry: "jovenes", level: "leader", groups: ["invencibles", "bogus"], leaderOf: ["invencibles"] }],
    });
    const expected = [{ ministry: "jovenes", level: "leader", groups: ["invencibles"], leaderOf: ["invencibles"] }];
    expect((await getMemberAccess("m4")).ministryRoles).toEqual(expected);
    const query = String(fetchMock.mock.calls[0][0]);
    for (const f of ["disabled", "role", "ministries", "managesMinistries", "ministryRoles"]) {
      expect(query, f).toMatch(new RegExp(`\\b${f}\\b`));
    }
    expect((await getMemberAccess("m4")).ministryRoles).toEqual(expected);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("accessFromDoc", () => {
  it("is exactly what getMemberAccess returns for the same document", async () => {
    const doc = { _id: "m5", disabled: false, role: "admin", ministries: ["worship", "kids"], managesMinistries: ["kids"] };
    fetchMock.mockResolvedValueOnce(doc);
    expect(await getMemberAccess("m5")).toEqual(accessFromDoc(doc));
  });
  it("carries a stored leaderOf subset, normalized (per-group leadership)", () => {
    const a = accessFromDoc({
      _id: "m6", role: "member", ministries: ["jovenes"],
      ministryRoles: [{ _key: "jovenes", ministry: "jovenes", level: "leader", groups: ["otro-nivel", "invencibles"], leaderOf: ["invencibles", "emprendedores"] }],
    });
    expect(a.ministryRoles).toEqual([{ ministry: "jovenes", level: "leader", groups: ["otro-nivel", "invencibles"], leaderOf: ["invencibles"] }]);
  });
  it("grants nothing for a missing document", () => {
    expect(accessFromDoc(null)).toEqual({
      active: false, deleted: false, role: null, ministries: [], managesMinistries: [], ministryRoles: [],
    });
  });
});

// AD1 (spec 2026-12-15-account-deletion-design.md D2, P4): a self-deleted account.
describe("accessFromDoc — account deletion", () => {
  it("is inactive and deleted with accountDeletedAt even when disabled is false (P4)", () => {
    const a = accessFromDoc({ _id: "m7", disabled: false, accountDeletedAt: "2026-12-17T10:00:00.000Z" });
    expect(a.active).toBe(false);
    expect(a.deleted).toBe(true);
  });
  it("is deleted with accountDeletedAt and disabled true (the placeholder as step B writes it)", () => {
    const a = accessFromDoc({ _id: "m7", disabled: true, accountDeletedAt: "2026-12-17T10:00:00.000Z" });
    expect(a).toMatchObject({ active: false, deleted: true });
  });
  it("plain disabled is inactive but NOT deleted (the app keeps answering account_disabled)", () => {
    expect(accessFromDoc({ _id: "m8", disabled: true })).toMatchObject({ active: false, deleted: false });
  });
  it("an empty or null accountDeletedAt deletes nothing", () => {
    expect(accessFromDoc({ _id: "m9", accountDeletedAt: "" })).toMatchObject({ active: true, deleted: false });
    expect(accessFromDoc({ _id: "m9", accountDeletedAt: null })).toMatchObject({ active: true, deleted: false });
  });
  it("the access read projects accountDeletedAt through priv() (read from the profile)", async () => {
    fetchMock.mockResolvedValueOnce({ _id: "m1", disabled: false });
    await getMemberAccess("m1");
    const query = String(fetchMock.mock.calls[0][0]);
    expect(query).toMatch(/"accountDeletedAt": select\(/);
  });
});

describe("forgetMemberAccess", () => {
  it("drops one member's cached snapshot so the next read is fresh", async () => {
    let m1Deleted = false;
    fetchMock.mockImplementation(async (_q: string, p: { id: string }) =>
      p.id === "m1" && m1Deleted
        ? { _id: "m1", disabled: true, accountDeletedAt: "2026-12-17T10:00:00.000Z" }
        : { _id: p.id, disabled: false });
    expect((await getMemberAccess("m1")).active).toBe(true);
    await getMemberAccess("m2");
    m1Deleted = true;
    // Still cached as active until forgotten.
    expect((await getMemberAccess("m1")).active).toBe(true);
    forgetMemberAccess("m1");
    expect(await getMemberAccess("m1")).toMatchObject({ active: false, deleted: true });
    // Only m1 was forgotten: m2 is still served from the cache.
    await getMemberAccess("m2");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
