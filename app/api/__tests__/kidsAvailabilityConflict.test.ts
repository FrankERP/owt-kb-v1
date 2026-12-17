// The lost-update race on `unavailableDates`, and the revision guard that stops it.
//
// `/kids/admin`'s availability override made this field a field with TWO
// wholesale writers: the Kids manager's panel and the member's own `/me`
// calendar. The panel holds the member's ENTIRE array from a page-load snapshot,
// so an unconditional `.set()` deletes anything the member marked after that
// snapshot — silently, behind a success toast, leaving the worship solver free
// to seat them on a Sunday they refused.
//
// So this file does NOT assert "`ifRevisionId` was called". It runs the
// interleaving against a fake Content Lake that ENFORCES revisions the way the
// real one does — a stale precondition throws a 409-shaped mutation error and
// the stored document is left untouched — and then asserts the thing that
// actually matters: the member's own absence is still there afterwards.
//
// Every case runs twice (ADR-0095): the member's data on their own document
// (before the copy) and on the hidden `memberPrivate.<id>` profile behind a bare
// stub (after it). The revisions are the DATA revisions in both shapes.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

import { LAKE_MODES } from "@/app/utils/__tests__/__fixtures__/fakeLake";

// The handlers are wrapped in `withVerificationRunContext` (its module is `server-only`).
vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({
  requireMinistryManager: vi.fn(),
  /** The shared fake Content Lake: real GROQ, real revision checks, `writes` = what reached storage. */
  lake: null as null | import("@/app/utils/__tests__/__fixtures__/fakeLake").FakeLake,
  revalidateKidsViews: vi.fn(),
}));

vi.mock("@/app/utils/authGuards", () => ({
  requireMinistryManager: (m: string) => h.requireMinistryManager(m),
}));

vi.mock("@/app/utils/revalidate", () => ({
  revalidateKidsViews: () => h.revalidateKidsViews(),
}));

vi.mock("@/sanity/lib/serverClient", async () => {
  const { createFakeLake } = await import("@/app/utils/__tests__/__fixtures__/fakeLake");
  h.lake = createFakeLake();
  return { serverClient: h.lake.readClient, writeClient: h.lake.writeClient };
});

const lake = () => h.lake!;
/** The document that holds the member's data: their own (public) or the hidden profile (moved). */
const docById = (id: string) => lake().dataDoc(id)!;
/** Member writes that actually reached storage. */
const commits = () => lake().writes;

let revCounter = 0;

/** The other writer: the member's own `/me` calendar, which bumps the data revision. */
function memberWritesFromMe(id: string, unavailableDates: string[]) {
  const doc = docById(id);
  doc.unavailableDates = unavailableDates;
  doc._rev = `other-${++revCounter}`;
}

import { GET as membersGET } from "@/app/api/kids/members/route";
import { PATCH as availabilityPATCH } from "@/app/api/kids/members/[id]/availability/route";

function req(body: unknown): NextRequest {
  return { json: async () => body } as unknown as NextRequest;
}

const params = (id: string) => ({ params: Promise.resolve({ id }) });

interface Snapshot {
  _id: string;
  _rev: string;
  unavailableDates: string[];
  unavailabilityNotes: { date: string; note: string }[];
}

/** What `/kids/admin` reads at page load and then holds, possibly for hours. */
async function managerSnapshot(id: string): Promise<Snapshot> {
  const body = (await (await membersGET()).json()) as Snapshot[];
  return body.find((m) => m._id === id)!;
}

const STUB = { _id: "dual", _type: "teamMembers", _rev: "seed-dual", privateSince: "2026-12-16T00:00:00Z" };

for (const mode of LAKE_MODES) {
describe(`members stored ${mode}`, () => {
beforeEach(() => {
  vi.clearAllMocks();
  h.requireMinistryManager.mockResolvedValue({ user: { sanityId: "kids-boss", role: "member" } });
  revCounter = 0;
  lake().reset(mode);
  lake().put({
    _id: "dual",
    _rev: "seed-rev",
    _type: "teamMembers",
    member_name: "Ambos Ministerios",
    ministries: ["worship", "kids"],
    unavailableDates: [],
    unavailabilityNotes: [],
  });
});

describe("GET /api/kids/members", () => {
  it("projects `_rev` — without it the panel cannot save at all", async () => {
    expect((await managerSnapshot("dual"))._rev).toBe("seed-rev");
  });
});

describe("PATCH /api/kids/members/[id]/availability — the lost update", () => {
  it("refuses a save built on a stale snapshot, and keeps the member's own absence", async () => {
    // 09:30 — the manager opens `/kids/admin`. Nothing is marked yet.
    const snapshot = await managerSnapshot("dual");
    expect(snapshot.unavailableDates).toEqual([]);

    // 10:00 — the member marks a Sunday unavailable from their own `/me`.
    memberWritesFromMe("dual", ["2026-09-20"]);

    // 10:05 — the manager toggles an unrelated October date and saves. The body
    // carries the 09:30 array, which does not know about 2026-09-20.
    const res = await availabilityPATCH(
      req({ _rev: snapshot._rev, unavailableDates: ["2026-10-04"], unavailabilityNotes: [] }),
      params("dual"),
    );

    expect(res.status).toBe(409);
    expect(commits()).toEqual([]);
    expect(h.revalidateKidsViews).not.toHaveBeenCalled();
    // The assertion that matters: the member is still unavailable on the 20th.
    expect(docById("dual").unavailableDates).toEqual(["2026-09-20"]);

    // And the reply carries the state the manager must redo their edit against.
    const body = (await res.json()) as Snapshot & { error: string };
    expect(body.error).toBe("stale_revision");
    expect(body.unavailableDates).toEqual(["2026-09-20"]);
    expect(body._rev).toBe(docById("dual")._rev);
  });

  it("lets the manager redo the edit against the refreshed state, keeping both dates", async () => {
    const snapshot = await managerSnapshot("dual");
    memberWritesFromMe("dual", ["2026-09-20"]);
    const conflict = (await (
      await availabilityPATCH(
        req({ _rev: snapshot._rev, unavailableDates: ["2026-10-04"] }),
        params("dual"),
      )
    ).json()) as Snapshot;

    const redo = await availabilityPATCH(
      req({ _rev: conflict._rev, unavailableDates: ["2026-09-20", "2026-10-04"] }),
      params("dual"),
    );

    expect(redo.status).toBe(200);
    expect(docById("dual").unavailableDates).toEqual(["2026-09-20", "2026-10-04"]);
    expect(h.revalidateKidsViews).toHaveBeenCalled();
  });

  it("loses the race that opens AFTER the pre-check, at commit time", async () => {
    // The pre-check passes — the manager's revision is current when the route
    // reads it — and the member writes in the window before the commit. Only
    // `ifRevisionId` can catch this one.
    const snapshot = await managerSnapshot("dual");
    lake().hooks.beforeCommit = () => memberWritesFromMe("dual", ["2026-09-20"]);

    const res = await availabilityPATCH(
      req({ _rev: snapshot._rev, unavailableDates: ["2026-10-04"] }),
      params("dual"),
    );

    expect(res.status).toBe(409);
    expect(commits()).toEqual([]);
    expect(docById("dual").unavailableDates).toEqual(["2026-09-20"]);
    // The re-read after the failed commit reports the state that actually won.
    expect(((await res.json()) as Snapshot).unavailableDates).toEqual(["2026-09-20"]);
  });

  it("returns the NEW `_rev`, so a second save in the same session is not a false conflict", async () => {
    const snapshot = await managerSnapshot("dual");
    const first = (await (
      await availabilityPATCH(
        req({ _rev: snapshot._rev, unavailableDates: ["2026-10-04"] }),
        params("dual"),
      )
    ).json()) as Snapshot;
    expect(first._rev).not.toBe(snapshot._rev);

    const second = await availabilityPATCH(
      req({ _rev: first._rev, unavailableDates: ["2026-10-04", "2026-10-11"] }),
      params("dual"),
    );
    expect(second.status).toBe(200);
    expect(docById("dual").unavailableDates).toEqual(["2026-10-04", "2026-10-11"]);
    expect(commits()).toEqual(["dual", "dual"]);
    if (mode === "moved") {
      // Both saves landed on the hidden profile; the public stub never got the dates back.
      expect(lake().docs.get("dual")).toEqual(STUB);
    }
  });

  it("rejects a body with NO `_rev` instead of falling back to an unconditional write", async () => {
    // A fallback would preserve the bug for every caller that omits the field —
    // including a client bundle still cached from before this guard shipped.
    memberWritesFromMe("dual", ["2026-09-20"]);
    for (const body of [
      { unavailableDates: ["2026-10-04"] },
      { _rev: "", unavailableDates: ["2026-10-04"] },
      { _rev: 7, unavailableDates: ["2026-10-04"] },
    ]) {
      const res = await availabilityPATCH(req(body), params("dual"));
      expect(res.status).toBe(400);
    }
    expect(commits()).toEqual([]);
    expect(docById("dual").unavailableDates).toEqual(["2026-09-20"]);
  });

  it("does NOT report a token or network failure as a lost race", async () => {
    // Answering "someone else changed it" would send the manager to reload, get
    // the same revision back, retry, and fail identically — forever.
    const snapshot = await managerSnapshot("dual");
    lake().hooks.failCommit = Object.assign(new Error("Unauthorized"), { statusCode: 401 });
    await expect(
      availabilityPATCH(
        req({ _rev: snapshot._rev, unavailableDates: ["2026-10-04"] }),
        params("dual"),
      ),
    ).rejects.toThrow("Unauthorized");
    expect(commits()).toEqual([]);
    expect(docById("dual").unavailableDates).toEqual([]);
  });

  it("still 404s a worship member before any revision talk", async () => {
    lake().put({
      _id: "w1",
      _rev: "seed-rev",
      _type: "teamMembers",
      member_name: "Solo Alabanza",
      ministries: ["worship"],
    });
    const res = await availabilityPATCH(
      req({ _rev: "seed-rev", unavailableDates: ["2026-10-04"] }),
      params("w1"),
    );
    expect(res.status).toBe(404);
    expect(commits()).toEqual([]);
  });
});
});
}
