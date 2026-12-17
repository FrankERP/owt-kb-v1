// The member's own-days writer (M-D1 D1): the web PATCH's validation, commit and delta, moved verbatim.
// The route-level lost-update cases stay in `app/api/__tests__/meAvailabilityConflict.test.ts`.

import { beforeEach, describe, expect, it, vi } from "vitest";

import { LAKE_MODES } from "./__fixtures__/fakeLake";

const L = vi.hoisted(() => ({ ref: null as null | import("./__fixtures__/fakeLake").FakeLake, fetch: null as null | ReturnType<typeof vi.fn> }));

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/serverClient", async () => {
  const { vi: v } = await import("vitest");
  const { createFakeLake } = await import("./__fixtures__/fakeLake");
  L.ref = createFakeLake();
  const lake = L.ref;
  // A spy over the real GROQ reader, so a test can tell whether the conflict re-read ran.
  L.fetch = v.fn((q: string, p?: Record<string, unknown>) => lake.fetch(q, p));
  return { serverClient: { fetch: L.fetch }, writeClient: lake.writeClient };
});

import {
  availabilityDelta,
  commitOwnAvailability,
  normalizeOwnAvailability,
  OWN_AVAILABILITY_QUERY,
  readOwnAvailability,
} from "@/app/utils/memberAvailabilityCommit";

const lake = () => L.ref!;
const ownReads = () => L.fetch!.mock.calls.filter(([q]) => q === OWN_AVAILABILITY_QUERY);

beforeEach(() => {
  vi.clearAllMocks();
  lake().reset();
});

describe("normalizeOwnAvailability", () => {
  it("keeps the web's rules: order kept, no dedupe, bad dates dropped", () => {
    expect(normalizeOwnAvailability(["2026-10-11", "x", "2026-10-04", "2026-10-11"], []).dates).toEqual([
      "2026-10-11",
      "2026-10-04",
      "2026-10-11",
    ]);
  });

  it("keeps a note only for a kept date, trimmed, non-empty, first per date, keyed by date", () => {
    const { notes } = normalizeOwnAvailability(["2026-10-04", "2026-10-05"], [
      { date: "2026-10-04", note: "  Viaje " },
      { date: "2026-10-04", note: "otra" },
      { date: "2026-10-05", note: "   " },
      { date: "2026-10-06", note: "sin fecha" },
    ]);
    expect(notes).toEqual([{ _key: "2026-10-04", date: "2026-10-04", note: "Viaje" }]);
  });

  it("skips a null or non-object note entry instead of throwing (the hardening)", () => {
    const notes = [null, undefined, "texto", { date: "2026-10-04", note: "Viaje" }] as unknown as { date: string; note: string }[];
    expect(normalizeOwnAvailability(["2026-10-04"], notes).notes).toEqual([{ _key: "2026-10-04", date: "2026-10-04", note: "Viaje" }]);
    expect(normalizeOwnAvailability(["2026-10-04"], null).notes).toEqual([]);
  });
});

describe("availabilityDelta", () => {
  it("is the web route's lines: added from the written, removed from the raw before (deduped)", () => {
    expect(availabilityDelta(["2026-10-04", "2026-10-04", "bad"], ["2026-10-11"])).toEqual({
      added: ["2026-10-11"],
      removed: ["2026-10-04", "bad"],
    });
    expect(availabilityDelta(["2026-10-04"], ["2026-10-04"])).toEqual({ added: [], removed: [] });
  });
});

// The writer runs twice: the member's data on their own document (before the copy) and on the hidden
// profile behind a bare stub (after it, ADR-0095). Same answers and the same stored arrays either way.
for (const mode of LAKE_MODES) {
  describe(`commitOwnAvailability (members stored ${mode})`, () => {
    const input = { memberId: "m1", rev: "r1", dates: ["2026-10-04"], notes: [] };

    beforeEach(() => {
      lake().reset(mode);
      lake().put({ _id: "m1", _rev: "r1", member_name: "Uno", unavailableDates: ["2026-09-20"], unavailabilityNotes: [] });
    });

    it("commits both arrays under the given revision, on the document that holds the data", async () => {
      const out = await commitOwnAvailability(input);
      const stored = lake().dataDoc("m1")!;
      expect(stored._rev).not.toBe("r1");
      expect(out).toEqual({
        ok: true,
        state: expect.objectContaining({ _id: "m1", _rev: stored._rev, unavailableDates: ["2026-10-04"], unavailabilityNotes: [] }),
      });
      expect(stored.unavailableDates).toEqual(["2026-10-04"]);
      expect(stored.unavailabilityNotes).toEqual([]);
      expect(lake().writes).toEqual(["m1"]);
      if (mode === "moved") {
        // Never back on the public stub.
        expect(lake().docs.get("m1")).toEqual({ _id: "m1", _type: "teamMembers", _rev: "seed-m1", privateSince: "2026-12-16T00:00:00Z" });
      }
    });

    it("a Content Lake 409 re-reads and hands back that state, writing nothing", async () => {
      lake().hooks.beforeCommit = () => {
        const doc = lake().dataDoc("m1")!;
        doc.unavailableDates = ["2026-12-01"];
        doc._rev = "r9";
      };
      expect(await commitOwnAvailability(input)).toEqual({
        ok: false,
        conflict: { _rev: "r9", unavailableDates: ["2026-12-01"], unavailabilityNotes: [] },
      });
      expect(lake().writes).toEqual([]);
      expect(ownReads()).toEqual([[OWN_AVAILABILITY_QUERY, { id: "m1" }]]);
    });

    it("a stale revision is a 409 too, and the stored arrays stay", async () => {
      const out = await commitOwnAvailability({ ...input, rev: "r0" });
      expect(out).toEqual({ ok: false, conflict: { _rev: "r1", unavailableDates: ["2026-09-20"], unavailabilityNotes: [] } });
      expect(lake().dataDoc("m1")!.unavailableDates).toEqual(["2026-09-20"]);
      expect(lake().writes).toEqual([]);
    });

    it("any other failure propagates as itself", async () => {
      lake().hooks.failCommit = new Error("no token");
      await expect(commitOwnAvailability(input)).rejects.toThrow("no token");
      expect(ownReads()).toHaveLength(0);
      expect(lake().writes).toEqual([]);
    });

    it("reads the member's data with its data revision", async () => {
      expect(await readOwnAvailability("m1")).toEqual({ _rev: "r1", unavailableDates: ["2026-09-20"], unavailabilityNotes: [] });
    });

    it("reads a missing member as null", async () => {
      expect(await readOwnAvailability("nobody")).toBeNull();
    });
  });
}
