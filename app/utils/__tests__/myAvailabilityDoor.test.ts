// The native «Mi disponibilidad» doors (M-D1, spec 2026-12-08-native-my-availability-design.md D2–D4, A1–A13).
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));
vi.mock("@/app/utils/memberAccess", () => ({ fetchMemberAccessFresh: vi.fn() }));

import type { AppSession } from "@/app/appAuth/requireAppSession";
import { horizon } from "@/app/(client)/me/queries";
import { MAX_NOTE, SAVE_BODY, addCdmxDays, getMyAvailability, isRealDay, saveMyAvailability } from "../myAvailabilityDoor";
import { LIMIT, PASTOR, TODAY, WORSHIP, otherWriter, world } from "./__fixtures__/myAvailabilityWorld";

const SESSION = { sanityId: "m1", access: WORSHIP } as unknown as AppSession;
const post = (b: unknown) => new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: typeof b === "string" ? b : JSON.stringify(b) });
const run = async (w: ReturnType<typeof world>, body: unknown, session = SESSION) => {
  const out = await saveMyAvailability(session, post(body), w.deps);
  return { status: out.response.status, body: await out.response.json(), delta: out.delta };
};
const get = async (w: ReturnType<typeof world>, session = SESSION) => {
  const res = await getMyAvailability(session, w.deps);
  return { status: res.status, body: await res.json() };
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("addCdmxDays (A12)", () => {
  it("adds calendar days, leap years included", () => {
    expect(addCdmxDays("2026-12-08", 366)).toBe("2027-12-09");
    expect(addCdmxDays("2027-02-28", 366)).toBe("2028-02-29");
  });

  it("agrees with the web page's horizon() for a fixed clock", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-08T18:00:00Z"));
    try {
      const { today, limit } = horizon();
      expect(addCdmxDays(today, 365)).toBe(limit);
    } finally {
      vi.useRealTimers();
    }
  });

  it("knows a real day", () => {
    expect(isRealDay("2028-02-29")).toBe(true);
    expect(isRealDay("2026-02-30")).toBe(false);
  });
});

describe("the body (D4)", () => {
  const ok = (changes: unknown) => SAVE_BODY.safeParse({ changes }).success;
  it("refuses unknown keys, duplicates, bad dates, a note without a mark, 0 and 801 changes", () => {
    expect(SAVE_BODY.safeParse({ changes: [{ date: "2026-12-10", marked: true }], extra: 1 }).success).toBe(false);
    expect(ok([{ date: "2026-12-10", marked: true, x: 1 }])).toBe(false);
    expect(ok([{ date: "2026-12-10", marked: true }, { date: "2026-12-10", marked: false }])).toBe(false);
    expect(ok([{ date: "10/12/2026", marked: true }])).toBe(false);
    expect(ok([{ date: "2026-12-10", marked: false, note: "x" }])).toBe(false);
    expect(ok([])).toBe(false);
    expect(ok(Array.from({ length: 801 }, (_, i) => ({ date: addCdmxDays("2026-01-01", i), marked: false })))).toBe(false);
    expect(ok(Array.from({ length: 800 }, (_, i) => ({ date: addCdmxDays("2026-01-01", i), marked: false })))).toBe(true);
  });

  it("a mark must be a real day; a removal need only match the pattern", () => {
    expect(ok([{ date: "2026-02-30", marked: true }])).toBe(false);
    expect(ok([{ date: "2026-02-30", marked: false }])).toBe(true);
  });

  it("counts a note's length in UTF-16 units after trimming", () => {
    expect(ok([{ date: "2026-12-10", marked: true, note: `  ${"a".repeat(MAX_NOTE)}  ` }])).toBe(true);
    expect(ok([{ date: "2026-12-10", marked: true, note: "a".repeat(MAX_NOTE + 1) }])).toBe(false);
    expect(ok([{ date: "2026-12-10", marked: true, note: "😀".repeat(MAX_NOTE / 2 + 1) }])).toBe(false);
  });
});

describe("POST — who (D2)", () => {
  it("re-reads access fresh before the body: not active → 401 account_disabled, nothing read or written", async () => {
    const w = world({}, { freshAccess: vi.fn(async () => ({ ...WORSHIP, active: false })) });
    const out = await run(w, "{not json");
    expect(out).toMatchObject({ status: 401, body: { error: "account_disabled" }, delta: null });
    expect(w.deps.read).not.toHaveBeenCalled();
  });

  it("a failed fresh read → 503, nothing written", async () => {
    const w = world({}, { freshAccess: vi.fn(async () => { throw new Error("down"); }) });
    expect(await run(w, { changes: [{ date: "2026-12-10", marked: true }] })).toMatchObject({ status: 503, body: { error: "temporarily_unavailable" } });
    expect(w.deps.commit).not.toHaveBeenCalled();
  });

  it("bad JSON and a bad body are 400 invalid_request", async () => {
    expect((await run(world(), "{nope")).body).toEqual({ error: "invalid_request" });
    expect((await run(world(), { changes: [] })).status).toBe(400);
  });
});

describe("POST — the changes (D4)", () => {
  it("applies end states, writes sorted arrays keyed by date, and returns the trigger's delta", async () => {
    const w = world({ dates: ["2026-12-20", "2026-12-13"], notes: [{ date: "2026-12-13", note: "Viaje" }] });
    const out = await run(w, {
      changes: [
        { date: "2026-12-10", marked: true, note: "  Boda  " },
        { date: "2026-12-20", marked: false },
      ],
    });
    expect(out.status).toBe(200);
    expect(w.commits).toEqual([
      {
        rev: "r1",
        dates: ["2026-12-10", "2026-12-13"],
        notes: [
          { _key: "2026-12-10", date: "2026-12-10", note: "Boda" },
          { _key: "2026-12-13", date: "2026-12-13", note: "Viaje" },
        ],
      },
    ]);
    expect(out.body).toEqual({
      ok: true,
      days: [{ date: "2026-12-10", note: "Boda" }, { date: "2026-12-13", note: "Viaje" }],
      upcoming: 2,
      droppedPast: [],
      droppedOutside: [],
    });
    expect(out.delta).toEqual({ added: ["2026-12-10"], removed: ["2026-12-20"] });
  });

  it("a mark with note absent keeps a stored reason; a blank note removes it", async () => {
    const w = world({ dates: ["2026-12-13", "2026-12-14"], notes: [{ date: "2026-12-13", note: "Viaje" }, { date: "2026-12-14", note: "Cita" }] });
    const out = await run(w, { changes: [{ date: "2026-12-13", marked: true }, { date: "2026-12-14", marked: true, note: "   " }] });
    expect(out.body.days).toEqual([{ date: "2026-12-13", note: "Viaje" }, { date: "2026-12-14", note: null }]);
    expect(out.delta).toEqual({ added: [], removed: [] });
  });

  it("nothing to change → no commit, no trigger (a repeat of a landed request writes nothing)", async () => {
    const w = world({ dates: ["2026-12-13"] });
    const body = { changes: [{ date: "2026-12-10", marked: true }] };
    expect((await run(w, body)).delta).toEqual({ added: ["2026-12-10"], removed: [] });
    const again = await run(w, body);
    expect(again).toMatchObject({ status: 200, delta: null });
    expect(w.commits).toHaveLength(1);
  });

  it("a non-normalized stored array: a removal clears the day entirely; a no-op does not write to clean it", async () => {
    const stored = { dates: ["2026-12-13", "2026-12-13", "bad", 7, "2026-12-20"], notes: [null, { date: "2026-12-13", note: "A" }, { date: "2026-12-30", note: "huérfana" }] };
    const noop = world(stored);
    const n = await run(noop, { changes: [{ date: "2026-12-20", marked: true }] });
    expect(n).toMatchObject({ status: 200, delta: null });
    expect(noop.commits).toHaveLength(0);
    expect(n.body.days).toEqual([{ date: "2026-12-13", note: "A" }, { date: "2026-12-20", note: null }]);

    const w = world(stored);
    const out = await run(w, { changes: [{ date: "2026-12-13", marked: false }] });
    expect(w.commits[0].dates).toEqual(["2026-12-20"]);
    expect(w.commits[0].notes).toEqual([]);
    expect(out.delta).toEqual({ added: [], removed: ["2026-12-13", "bad"] });
  });

  it("drops past changes and marks beyond today+366, counting them, while the rest saves", async () => {
    const w = world({ dates: ["2026-12-01"] });
    const out = await run(w, {
      changes: [
        { date: "2026-12-01", marked: false },
        { date: "2027-12-10", marked: true },
        { date: "2027-12-09", marked: true },
        { date: "2026-12-08", marked: true },
      ],
    });
    expect(out.body.droppedPast).toEqual(["2026-12-01"]);
    expect(out.body.droppedOutside).toEqual(["2027-12-10"]);
    expect(w.commits[0].dates).toEqual(["2026-12-01", "2026-12-08", "2027-12-09"]);
    expect(out.body.upcoming).toBe(2);
  });

  it("a stored day beyond the window can still be removed", async () => {
    const w = world({ dates: ["2028-06-01"] });
    await run(w, { changes: [{ date: "2028-06-01", marked: false }] });
    expect(w.commits[0].dates).toEqual([]);
  });

  it("changes apply to the FRESH arrays: a day another writer added is kept", async () => {
    const w = world({ dates: ["2026-12-13", "2026-12-27"] });
    const out = await run(w, { changes: [{ date: "2026-12-10", marked: true }] });
    expect(out.body.days.map((d: { date: string }) => d.date)).toEqual(["2026-12-10", "2026-12-13", "2026-12-27"]);
  });

  it("one conflict → re-apply on the conflict's state (no extra read), delta against that state", async () => {
    const w = world({ dates: ["2026-12-13"] });
    w.beforeCommit.push(otherWriter(w, ["2026-12-13", "2026-12-27"]));
    const out = await run(w, { changes: [{ date: "2026-12-10", marked: true }, { date: "2026-12-13", marked: false }] });
    expect(out.status).toBe(200);
    expect(w.deps.read).toHaveBeenCalledTimes(1);
    expect(w.commits).toEqual([{ rev: "r1x", dates: ["2026-12-10", "2026-12-27"], notes: [] }]);
    expect(out.delta).toEqual({ added: ["2026-12-10"], removed: ["2026-12-13"] });
  });

  it("a conflict whose state already holds the changes → 200, no write", async () => {
    const w = world();
    w.beforeCommit.push(otherWriter(w, ["2026-12-10"]));
    const out = await run(w, { changes: [{ date: "2026-12-10", marked: true }] });
    expect(out).toMatchObject({ status: 200, delta: null });
    expect(w.commits).toHaveLength(0);
  });

  it("two conflicts → 409 busy, nothing written", async () => {
    const w = world();
    w.beforeCommit.push(otherWriter(w, ["2026-12-13"]), otherWriter(w, ["2026-12-14"]));
    const out = await run(w, { changes: [{ date: "2026-12-10", marked: true }] });
    expect(out).toMatchObject({ status: 409, body: { ok: false, code: "busy" }, delta: null });
    expect(w.commits).toHaveLength(0);
  });

  it("a conflict whose re-read is null → 503", async () => {
    const w = world({}, {});
    w.deps.commit = vi.fn(async () => ({ ok: false as const, conflict: null }));
    expect((await run(w, { changes: [{ date: "2026-12-10", marked: true }] })).status).toBe(503);
  });

  it("read null or failing → 503; a throw at the commit → 500 unknown", async () => {
    const gone = world();
    gone.doc = null;
    expect((await run(gone, { changes: [{ date: "2026-12-10", marked: true }] })).body).toEqual({ error: "temporarily_unavailable" });
    const down = world({}, { read: vi.fn(async () => { throw new Error("x"); }) });
    expect((await run(down, { changes: [{ date: "2026-12-10", marked: true }] })).status).toBe(503);
    const boom = world({}, { commit: vi.fn(async () => { throw new Error("socket"); }) });
    expect(await run(boom, { changes: [{ date: "2026-12-10", marked: true }] })).toMatchObject({ status: 500, body: { error: "unknown" }, delta: null });
  });

  it("logs no date, note or id", async () => {
    const w = world();
    await run(w, { changes: [{ date: "2026-12-10", marked: true, note: "Boda de Anel" }] });
    const lines = (w.deps.log as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(lines).toEqual([expect.stringMatching(/^\[app-my-availability\] door=post ms=\d+ status=200$/)]);
  });
});

describe("GET (D3)", () => {
  it("answers the normalized days, the services with tones, flags and the window", async () => {
    const w = world({ dates: ["2026-12-13", "2026-11-01", "2026-12-13", "bad"], notes: [{ date: "2026-12-13", note: "Viaje" }] });
    const out = await get(w);
    expect(out.status).toBe(200);
    expect(out.body).toEqual({
      readAt: "2026-12-08T18:00:00.000Z",
      today: TODAY,
      until: LIMIT,
      days: [{ date: "2026-11-01", note: null }, { date: "2026-12-13", note: "Viaje" }],
      services: [
        { date: "2026-12-12", tones: ["sat"] },
        { date: "2026-12-13", tones: ["sun"] },
        { date: "2026-12-24", tones: ["special"] },
      ],
      rehearsal: true,
      jovenesNotice: false,
      upcoming: 1,
    });
    expect(w.deps.meetings).not.toHaveBeenCalled();
  });

  it("a Jóvenes pastor gets their meetings spliced as one dot a day, and the notice", async () => {
    const w = world({}, { meetings: vi.fn(async () => ["2026-12-12", "2026-12-12", "2026-12-19"]) });
    const out = await get(w, { sanityId: "m1", access: PASTOR } as unknown as AppSession);
    expect(out.body.services).toEqual([
      { date: "2026-12-12", tones: ["sat", "jovenes"] },
      { date: "2026-12-13", tones: ["sun"] },
      { date: "2026-12-19", tones: ["jovenes"] },
      { date: "2026-12-24", tones: ["special"] },
    ]);
    expect(out.body.rehearsal).toBe(false);
    expect(out.body.jovenesNotice).toBe(true);
    expect(w.deps.meetings).toHaveBeenCalledWith(PASTOR, "m1", TODAY, LIMIT);
  });

  it("a failing read or a missing member → 503", async () => {
    const gone = world();
    gone.doc = null;
    expect((await get(gone)).status).toBe(503);
    expect((await get(world({}, { services: vi.fn(async () => { throw new Error("x"); }) })))).toMatchObject({ status: 503 });
    const pastor = { sanityId: "m1", access: PASTOR } as unknown as AppSession;
    expect((await get(world({}, { meetings: vi.fn(async () => { throw new Error("x"); }) }), pastor)).status).toBe(503);
  });
});

describe("the route (D2, D3)", () => {
  const route = readFileSync(new URL("../../api/app/v1/me/availability/route.ts", import.meta.url), "utf8");
  it("guards both handlers with needs: \"self\", wraps them, and reads no id from the client", () => {
    expect(route.match(/requireAppSession\(request, \{ needs: "self" \}\)/g)).toHaveLength(2);
    expect(route).toMatch(/export const GET = withVerificationRunContext\(getHandler\)/);
    expect(route).toMatch(/export const POST = withVerificationRunContext\(postHandler\)/);
    expect(route).toMatch(/export const dynamic = "force-dynamic"/);
    expect(route).not.toMatch(/searchParams|params\b/);
  });
});
