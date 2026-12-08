// The member's own-days writer (M-D1 D1): the web PATCH's validation, commit and delta, moved verbatim.
// The route-level lost-update cases stay in `app/api/__tests__/meAvailabilityConflict.test.ts`.

import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  fetch: vi.fn(),
  commit: vi.fn(),
  calls: [] as Array<{ id: string; rev: string | null; set: Record<string, unknown> }>,
}));

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/serverClient", () => ({
  serverClient: { fetch: (...a: unknown[]) => h.fetch(...a) },
  writeClient: {
    patch: (id: string) => {
      const call = { id, rev: null as string | null, set: {} as Record<string, unknown> };
      const chain = {
        ifRevisionId(rev: string) {
          call.rev = rev;
          return chain;
        },
        set(v: Record<string, unknown>) {
          call.set = v;
          return chain;
        },
        commit: async () => {
          h.calls.push(call);
          return h.commit();
        },
      };
      return chain;
    },
  },
}));

import {
  availabilityDelta,
  commitOwnAvailability,
  normalizeOwnAvailability,
  readOwnAvailability,
} from "@/app/utils/memberAvailabilityCommit";

function conflict() {
  return Object.assign(new Error("Mutation failed"), {
    statusCode: 409,
    details: { type: "mutationError", items: [{ error: { type: "documentRevisionIDDoesNotMatchError" } }] },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.calls.length = 0;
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

describe("commitOwnAvailability", () => {
  const input = { memberId: "m1", rev: "r1", dates: ["2026-10-04"], notes: [] };

  it("commits both arrays under the given revision", async () => {
    h.commit.mockResolvedValue({ _rev: "r2", unavailableDates: ["2026-10-04"], unavailabilityNotes: [] });
    const out = await commitOwnAvailability(input);
    expect(out).toEqual({ ok: true, state: { _rev: "r2", unavailableDates: ["2026-10-04"], unavailabilityNotes: [] } });
    expect(h.calls).toEqual([{ id: "m1", rev: "r1", set: { unavailableDates: ["2026-10-04"], unavailabilityNotes: [] } }]);
  });

  it("a Content Lake 409 re-reads and hands back that state", async () => {
    h.commit.mockRejectedValue(conflict());
    h.fetch.mockResolvedValue({ _rev: "r9", unavailableDates: ["2026-12-01"], unavailabilityNotes: [] });
    expect(await commitOwnAvailability(input)).toEqual({
      ok: false,
      conflict: { _rev: "r9", unavailableDates: ["2026-12-01"], unavailabilityNotes: [] },
    });
    expect(h.fetch).toHaveBeenCalledWith(expect.stringContaining("teamMembers"), { id: "m1" });
  });

  it("any other failure propagates as itself", async () => {
    h.commit.mockRejectedValue(new Error("no token"));
    await expect(commitOwnAvailability(input)).rejects.toThrow("no token");
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it("reads the member's own document", async () => {
    h.fetch.mockResolvedValue(null);
    expect(await readOwnAvailability("m1")).toBeNull();
  });
});
