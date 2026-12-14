// MA1 D1–D2: the pure model of the private activity record and its one writer.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() }, writeClient: { fetch: vi.fn() } }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() } }));

import {
  ACTIVITY_AVAILABILITY_CAP,
  ACTIVITY_DAYS_CAP,
  ACTIVITY_VIEWS_CAP,
  cdmxDay,
  daysInLast30,
  memberActivityId,
  nextMemberActivity,
  viewKey,
} from "../memberActivityModel";
import { deleteMemberActivity, recordMemberActivity, type ActivityStore } from "../memberActivityCommit";

const M = "member-1";
const NOW = "2026-12-13T18:00:00.000Z"; // 12:00 in CDMX

describe("memberActivityModel", () => {
  it("names the record by a sha256 of the member id (dotted, private)", () => {
    expect(memberActivityId(M)).toMatch(/^memberActivity\.[0-9a-f]{64}$/);
    expect(viewKey("role-1")).toMatch(/^[0-9a-f]{12}$/);
  });

  it("reads the CDMX day, not the UTC one", () => {
    expect(cdmxDay("2026-12-14T05:30:00.000Z")).toBe("2026-12-13"); // 23:30 CDMX
    expect(cdmxDay("2026-12-14T06:30:00.000Z")).toBe("2026-12-14"); // 00:30 CDMX
  });

  it("creates a first record with today on the surface", () => {
    const next = nextMemberActivity(M, null, { surface: "web" }, NOW);
    expect(next).toMatchObject({ member: M, webDays: ["2026-12-13"], appDays: [], views: [], noticeSeenAt: null });
  });

  it("writes nothing when the day is already listed", () => {
    const prev = { webDays: ["2026-12-13"], appDays: [], views: [] };
    expect(nextMemberActivity(M, prev, { surface: "web" }, NOW)).toBeNull();
    expect(nextMemberActivity(M, prev, { surface: "app" }, NOW)?.appDays).toEqual(["2026-12-13"]);
  });

  it("adds a view, and refreshes it only after 30 min or on a new surface", () => {
    const first = nextMemberActivity(M, { webDays: ["2026-12-13"] }, { surface: "web", opened: "r1" }, NOW)!;
    expect(first.views).toEqual([{ _key: viewKey("r1"), role: "r1", firstAt: NOW, lastAt: NOW, web: true, app: false }]);
    const soon = "2026-12-13T18:10:00.000Z";
    expect(nextMemberActivity(M, first, { surface: "web", opened: "r1" }, soon)).toBeNull();
    const onApp = nextMemberActivity(M, first, { surface: "app", opened: "r1" }, soon)!;
    expect(onApp.views[0]).toMatchObject({ firstAt: NOW, lastAt: soon, web: true, app: true });
    const later = "2026-12-13T18:31:00.000Z";
    const again = nextMemberActivity(M, first, { surface: "web", opened: "r1" }, later)!;
    expect(again.views[0]).toMatchObject({ firstAt: NOW, lastAt: later });
  });

  it("caps days, views and availability changes, dropping the oldest", () => {
    const day0 = Date.parse("2025-01-01T12:00:00.000Z");
    const days = Array.from({ length: ACTIVITY_DAYS_CAP }, (_, i) => new Date(day0 + i * 86_400_000).toISOString().slice(0, 10));
    const views = Array.from({ length: ACTIVITY_VIEWS_CAP }, (_, i) => ({
      role: `old${i}`,
      firstAt: new Date(day0 + i * 60_000).toISOString(),
      lastAt: new Date(day0 + i * 60_000).toISOString(),
      web: true,
      app: false,
    }));
    const changes = Array.from({ length: ACTIVITY_AVAILABILITY_CAP }, (_, i) => `2026-01-0${(i % 9) + 1}T00:00:00.000Z`);
    const next = nextMemberActivity(M, { webDays: days, views, availabilityChanges: changes }, { surface: "web", opened: "new" }, NOW)!;
    expect(next.webDays).toHaveLength(ACTIVITY_DAYS_CAP);
    expect(next.webDays[0]).toBe("2026-12-13");
    expect(next.views).toHaveLength(ACTIVITY_VIEWS_CAP);
    expect(next.views[0].role).toBe("new");
    expect(next.views.some((v) => v.role === "old0")).toBe(false);
    const avail = nextMemberActivity(M, { availabilityChanges: changes }, { surface: "web", availabilityChanged: true }, NOW)!;
    expect(avail.availabilityChanges).toHaveLength(ACTIVITY_AVAILABILITY_CAP);
    expect(avail.availabilityChanges[0]).toBe(NOW);
  });

  it("sets the notice once", () => {
    const seen = nextMemberActivity(M, { webDays: ["2026-12-13"] }, { surface: "web", noticeSeen: true }, NOW)!;
    expect(seen.noticeSeenAt).toBe(NOW);
    expect(nextMemberActivity(M, seen, { surface: "web", noticeSeen: true }, "2026-12-13T19:00:00.000Z")).toBeNull();
  });

  it("ignores malformed stored entries without throwing", () => {
    const next = nextMemberActivity(M, { webDays: ["nope", 3], views: [{ role: "drafts.x", firstAt: NOW, lastAt: NOW }, "x"] }, { surface: "web" }, NOW)!;
    expect(next.webDays).toEqual(["2026-12-13"]);
    expect(next.views).toEqual([]);
  });

  it("counts days in the last 30 CDMX days, today included", () => {
    expect(daysInLast30(["2026-12-13", "2026-11-14", "2026-11-13", "2027-01-01"], "2026-12-13")).toBe(2);
  });
});

function fakeStore(initial: Record<string, unknown> | null) {
  let doc: Record<string, unknown> | null = initial ? { ...initial, _rev: "r0" } : null;
  const calls: string[] = [];
  let conflicts = 0;
  const store: ActivityStore & { conflictNext: (n: number) => void } = {
    conflictNext: (n) => {
      conflicts = n;
    },
    fetch: async () => doc,
    create: async (d) => {
      calls.push("create");
      if (conflicts > 0) {
        conflicts--;
        throw { statusCode: 409, details: { type: "mutationError", items: [{ error: { type: "documentAlreadyExistsError" } }] } };
      }
      doc = { ...d, _rev: "r1" };
    },
    patch: () => ({
      ifRevisionId: (rev: string) => ({
        set: (attrs: Record<string, unknown>) => ({
          commit: async () => {
            calls.push(`patch:${rev}`);
            if (conflicts > 0) {
              conflicts--;
              throw { statusCode: 409, details: { type: "mutationError", items: [{ error: { type: "documentRevisionIDDoesNotMatchError" } }] } };
            }
            doc = { ...doc, ...attrs, _rev: "r2" };
          },
        }),
      }),
    }),
    delete: async () => {
      calls.push("delete");
    },
  };
  return { store, calls, current: () => doc };
}

const roles = (found: string | null) => ({ fetch: vi.fn(async () => found) });
const deps = (store: ActivityStore, roleFound: string | null = null) => ({
  store,
  roles: roles(roleFound),
  now: () => new Date(NOW),
  hasWriteToken: () => true,
});

describe("recordMemberActivity", () => {
  it("creates the record, then reports unchanged for the same day", async () => {
    const { store, calls } = fakeStore(null);
    expect(await recordMemberActivity(M, { surface: "app" }, deps(store))).toBe("written");
    expect(calls).toEqual(["create"]);
    expect(await recordMemberActivity(M, { surface: "app" }, deps(store))).toBe("unchanged");
  });

  it("is unavailable without a write token and writes nothing", async () => {
    const { store, calls } = fakeStore(null);
    expect(await recordMemberActivity(M, { surface: "web" }, { ...deps(store), hasWriteToken: () => false })).toBe("unavailable");
    expect(calls).toEqual([]);
  });

  it("ignores a role id that is malformed or not a published role, before any write", async () => {
    const { store, calls } = fakeStore(null);
    const r = roles(null);
    expect(await recordMemberActivity(M, { surface: "web", opened: "drafts.abc" }, { ...deps(store), roles: r })).toBe("ignored");
    expect(r.fetch).not.toHaveBeenCalled();
    expect(await recordMemberActivity(M, { surface: "web", opened: "abc" }, { ...deps(store), roles: r })).toBe("ignored");
    expect(calls).toEqual([]);
  });

  it("records a published role's view", async () => {
    const { store, current } = fakeStore({ webDays: [] });
    expect(await recordMemberActivity(M, { surface: "web", opened: "abc" }, deps(store, "abc"))).toBe("written");
    expect((current() as unknown as { views: { role: string }[] }).views[0].role).toBe("abc");
  });

  it("patches under the read _rev and re-applies once on a conflict", async () => {
    const { store, calls } = fakeStore({ webDays: [] });
    store.conflictNext(1);
    expect(await recordMemberActivity(M, { surface: "web" }, deps(store))).toBe("written");
    expect(calls).toEqual(["patch:r0", "patch:r0"]);
  });

  it("re-reads after a concurrent create", async () => {
    const { store, calls } = fakeStore(null);
    store.conflictNext(1);
    expect(await recordMemberActivity(M, { surface: "web" }, deps(store))).toBe("written");
    expect(calls).toEqual(["create", "create"]);
  });

  it("fails after a second conflict, and on any other error, without throwing", async () => {
    const { store } = fakeStore({ webDays: [] });
    store.conflictNext(2);
    expect(await recordMemberActivity(M, { surface: "web" }, deps(store))).toBe("failed");
    const broken: ActivityStore = { ...store, fetch: async () => { throw new Error("down"); } };
    expect(await recordMemberActivity(M, { surface: "web" }, deps(broken))).toBe("failed");
  });

  it("deletes best-effort", async () => {
    const { store, calls } = fakeStore(null);
    expect(await deleteMemberActivity(M, deps(store))).toBe(true);
    expect(calls).toEqual(["delete"]);
    const broken: ActivityStore = { ...store, delete: async () => { throw new Error("x"); } };
    expect(await deleteMemberActivity(M, deps(broken))).toBe(false);
  });
});
