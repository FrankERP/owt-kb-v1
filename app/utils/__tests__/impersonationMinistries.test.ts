/**
 * Impersonation must carry the TARGET's ministries, not the admin's.
 *
 * Frank impersonated Naye — a member whose `managesMinistries` is `["kids"]` —
 * and the nav offered no "Planear Kids". The cause: the jwt callback's
 * impersonation branch sets `role`/`sanityId`/`name`/`alias` and then RETURNS
 * EARLY, skipping the refresh block that assigns `ministries` and
 * `managesMinistries`. The token therefore described the admin's ministries
 * beside the target's `sanityId`, and `NavMenu` (which reads the session, not
 * the database) rendered the admin's links.
 *
 * The server guards were never wrong — `requireMinistryManager` re-reads
 * `getMemberAccess` by `sanityId`, so `/kids/admin` was reachable by URL the
 * whole time. Only the way in disappeared. That is the precise shape of the
 * "render-only, therefore tolerable" claim this file now pins: it is tolerable
 * ONLY while the session copy and the sanityId describe the same person.
 *
 * These tests exercise the jwt callback directly, because that is where the
 * defect lived and where a future edit would reintroduce it. The target is read
 * through priv() (ADR-0095) from the shared fake Content Lake, with every case run
 * once per storage shape: all on `teamMembers.<id>`, or moved to `memberPrivate.<id>`.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());
const getMemberAccessMock = vi.fn();
const lake = vi.hoisted(() => ({ ref: null as null | import("./__fixtures__/fakeLake").FakeLake }));

// auth.ts imports memberPrivateWrite, which is server-only.
vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/serverClient", async () => {
  const { createFakeLake } = await import("./__fixtures__/fakeLake");
  lake.ref = createFakeLake();
  const l = lake.ref;
  fetchMock.mockImplementation((q: string, p?: Record<string, unknown>) => l.fetch(q, p));
  return { serverClient: { fetch: fetchMock }, writeClient: l.writeClient };
});
vi.mock("@/app/utils/memberAccess", () => ({
  isMemberActive: vi.fn(async () => true),
  getMemberAccess: (...a: unknown[]) => getMemberAccessMock(...a),
}));
vi.mock("@/app/utils/srVerificationLoginEvent", () => ({
  createLoginEvent: vi.fn(),
  resolveVerificationOwnership: vi.fn(),
}));

const ADMIN = "admin-frank";
const NAYE = "member-naye";

async function jwtCallback() {
  const { authOptions } = await import("@/auth");
  const cb = authOptions.callbacks?.jwt;
  if (!cb) throw new Error("no jwt callback");
  return cb as (args: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

/** A super-admin's token, mid-session, before any impersonation. */
const adminToken = () => ({
  sub: "sub-frank",
  role: "super-admin",
  sanityId: ADMIN,
  name: "Frank",
  alias: "Frank",
  ministries: ["worship"],
  managesMinistries: [] as string[],
});

/** Seed a member the way the lake stores it in the current mode. */
const seed = (doc: Record<string, unknown> & { _id: string }) => {
  const clean = Object.fromEntries(Object.entries(doc).filter(([, v]) => v !== null)) as typeof doc;
  lake.ref!.put({ _type: "teamMembers", ...clean });
};

for (const mode of ["public", "moved"] as const) {
describe(`members stored ${mode}`, () => {
beforeEach(async () => {
  await import("@/sanity/lib/serverClient"); // the lake exists once the mocked module loads
  lake.ref!.reset(mode);
  fetchMock.mockClear();
  getMemberAccessMock.mockReset();
  getMemberAccessMock.mockResolvedValue({
    active: true, role: "super-admin", ministries: ["worship"], managesMinistries: [],
  });
});

describe("a Google sign-in", () => {
  it("carries Backstage's name, not the one on the Google account", async () => {
    const jwt = await jwtCallback();
    seed({ _id: NAYE, member_name: "Naye Pérez", email: "naye@example.org", role: "member" });
    const token = await jwt({
      token: { sub: "google-1", name: "Naye P. ✨", email: "naye@example.org" },
      user: { id: "google-1", name: "Naye P. ✨", email: "naye@example.org" },
    });
    expect(token).toMatchObject({ sanityId: NAYE, name: "Naye Pérez", alias: null });
  });
});

describe("impersonation carries the target's ministries", () => {
  it("adopts the target's managesMinistries, so the Kids link renders", async () => {
    const jwt = await jwtCallback();
    seed({
      _id: NAYE,
      member_name: "Nayeli Contreras",
      alias: "Naye",
      role: "member",
      ministries: ["worship", "kids"],
      managesMinistries: ["kids"],
    });

    const token = await jwt({
      token: adminToken(),
      trigger: "update",
      session: { impersonating: NAYE },
    });

    expect(token.sanityId).toBe(NAYE);
    // The regression: these two used to stay the ADMIN's.
    expect(token.managesMinistries).toEqual(["kids"]);
    expect(token.ministries).toEqual(["worship", "kids"]);
  });

  it("normalizes an absent ministries field on the target to worship", async () => {
    const jwt = await jwtCallback();
    seed({
      _id: "legacy-1", member_name: "Legacy", alias: null, role: "member",
      ministries: null, managesMinistries: null,
    });

    const token = await jwt({
      // The admin fixture here MUST differ from the normalized result, or the
      // assertions cannot fail: with an admin of ["worship"]/[] — which is what
      // normalizeMinistries(null) and the [] fallback produce — "normalized the
      // target's null" and "left the admin's values untouched" are the same
      // bytes, and the test passes with the fix reverted.
      token: { ...adminToken(), ministries: ["worship", "kids"], managesMinistries: ["kids"] },
      trigger: "update",
      session: { impersonating: "legacy-1" },
    });

    expect(token.ministries).toEqual(["worship"]);
    expect(token.managesMinistries).toEqual([]);
  });

  it("does not clobber the admin's snapshot when switching targets", async () => {
    const jwt = await jwtCallback();
    const admin = { ...adminToken(), ministries: ["worship", "kids"], managesMinistries: ["kids"] };

    seed({
      _id: "t1", member_name: "Target One", alias: null, role: "member",
      ministries: ["kids"], managesMinistries: ["kids"],
    });
    const first = await jwt({ token: admin, trigger: "update", session: { impersonating: "t1" } });
    expect(first.managesMinistries).toEqual(["kids"]);

    seed({
      _id: "t2", member_name: "Target Two", alias: null, role: "member",
      ministries: ["worship"], managesMinistries: null,
    });
    const second = await jwt({ token: first, trigger: "update", session: { impersonating: "t2" } });
    expect(second.ministries).toEqual(["worship"]);
    expect(second.managesMinistries).toEqual([]);

    // The snapshot must still hold the ADMIN's own values, not target one's.
    // Move the snapshot assignment outside `if (!token.__realAdmin)` and this is
    // the assertion that catches it — the admin would otherwise walk away from a
    // two-target session wearing target one's Kids rights.
    const stopped = await jwt({
      token: second, trigger: "update", session: { stopImpersonating: true },
    });
    expect(stopped.sanityId).toBe(ADMIN);
    expect(stopped.role).toBe("super-admin");
    expect(stopped.ministries).toEqual(["worship", "kids"]);
    expect(stopped.managesMinistries).toEqual(["kids"]);
  });

  it("restores the admin's OWN ministries when impersonation stops", async () => {
    const jwt = await jwtCallback();
    seed({
      _id: NAYE, member_name: "Nayeli Contreras", alias: "Naye", role: "member",
      ministries: ["worship", "kids"], managesMinistries: ["kids"],
    });

    const impersonating = await jwt({
      token: adminToken(), trigger: "update", session: { impersonating: NAYE },
    });
    expect(impersonating.managesMinistries).toEqual(["kids"]);

    const stopped = await jwt({
      token: impersonating, trigger: "update", session: { stopImpersonating: true },
    });

    expect(stopped.sanityId).toBe(ADMIN);
    // Without the __realAdmin snapshot the admin would keep the target's Kids
    // rights in their nav after stopping.
    expect(stopped.managesMinistries).toEqual([]);
    expect(stopped.ministries).toEqual(["worship"]);
  });

  it("refuses to impersonate for a non-super-admin, ministries untouched", async () => {
    const jwt = await jwtCallback();
    const token = await jwt({
      token: { ...adminToken(), role: "admin" },
      trigger: "update",
      session: { impersonating: NAYE },
    });

    expect(token.sanityId).toBe(ADMIN);
    expect(token.managesMinistries).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
});
}
