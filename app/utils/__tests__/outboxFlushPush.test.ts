// N-P1 D11.4 — the sweep's stage 9: who a flush pushes, with which words, and
// under which bound. The sweep's side (which notices reach this stage) is pinned
// in `outboxSweep.test.ts`.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() } }));
vi.mock("@/app/utils/push", () => ({ sendPush: vi.fn() }));

import {
  FLUSH_ADMIN_PUSH_QUERY,
  flushPushBound,
  planFlushPushes,
  runFlushPushStage,
  type FlushNotice,
  type FlushPair,
  type FlushPushDeps,
} from "@/app/utils/outboxFlushPush";
import type { Line, LineKind } from "@/app/utils/outboxClassify";
import { priv } from "@/app/utils/memberPrivateGroq";

const line = (kind: LineKind, serviceDate: string, over: Partial<Line> = {}): Line => ({
  kind,
  serviceDate,
  roleType: "sunday_role",
  before: [],
  after: [],
  ...over,
});
const row = (ref: string, key = "G") => ({ _key: `k-${ref}`, ref, key, group: null });

const roleNotice = (id: string, roleId: string, actors?: string[] | null): FlushNotice => ({
  _id: id,
  kind: "role",
  roleId,
  ...(actors !== undefined ? { actors } : {}),
});
const setlistNotice = (id: string, roleId: string, servedRecipients: string[] = []): FlushNotice => ({
  _id: id,
  kind: "setlist",
  roleId,
  servedRecipients,
});

function plan(consumed: FlushNotice[], pairs: Record<string, FlushPair[]>, admins: string[] = []) {
  return planFlushPushes({ consumed, pairsByNotice: new Map(Object.entries(pairs)), admins });
}

describe("planFlushPushes — members", () => {
  it("pushes a removed member once, with the service's day", () => {
    const sends = plan([roleNotice("n1", "r1")], { n1: [{ recipientId: "m1", line: line("removed", "2026-08-09") }] });
    expect(sends).toEqual([
      {
        recipients: ["m1"],
        category: "assignments",
        payload: { title: "Cambió tu participación", body: "Ya no estás en el servicio del domingo 9 ago.", path: "/me" },
      },
    ]);
  });

  it("says «Cambió tu lugar» for a moved member", () => {
    const sends = plan([roleNotice("n1", "r1")], { n1: [{ recipientId: "m1", line: line("roleChanged", "2026-08-08") }] });
    expect(sends[0].payload.body).toBe("Cambió tu lugar en el servicio del sábado 8 ago.");
  });

  it("folds several services into ONE push per member", () => {
    const sends = plan([roleNotice("n1", "r1"), roleNotice("n2", "r2")], {
      n1: [{ recipientId: "m1", line: line("removed", "2026-08-09") }],
      n2: [{ recipientId: "m1", line: line("roleChanged", "2026-08-16") }],
    });
    expect(sends).toHaveLength(1);
    expect(sends[0].payload.body).toBe("Cambió tu participación en 2 servicios.");
  });

  it("does not push an ADDED member again (the write's own push told them)", () => {
    expect(plan([roleNotice("n1", "r1")], { n1: [{ recipientId: "m1", line: line("assigned", "2026-08-09") }] })).toEqual([]);
  });

  it("pushes nothing for a flush with no lines", () => {
    expect(plan([roleNotice("n1", "r1")], {}, ["a1"])).toEqual([]);
  });
});

describe("planFlushPushes — admins", () => {
  it("pushes the admins once per flush, on any team line (assigned included)", () => {
    const sends = plan([roleNotice("n1", "r1", ["a2"])], { n1: [{ recipientId: "m1", line: line("assigned", "2026-08-09") }] }, ["a1", "a2"]);
    expect(sends).toEqual([
      {
        recipients: ["a1"],
        category: "proposals",
        payload: { title: "Cambió el equipo", body: "Cambió el equipo del servicio del domingo 9 ago.", path: "/admin" },
      },
    ]);
  });

  it("counts services, not members, for the N wording", () => {
    const sends = plan(
      [roleNotice("n1", "r1"), roleNotice("n2", "r1"), roleNotice("n3", "r2")],
      {
        n1: [{ recipientId: "m1", line: line("assigned", "2026-08-09") }],
        n2: [{ recipientId: "m2", line: line("assigned", "2026-08-09") }],
        n3: [{ recipientId: "m3", line: line("assigned", "2026-08-16") }],
      },
      ["a1"],
    );
    expect(sends.find((s) => s.category === "proposals")?.payload.body).toBe("Cambió el equipo de 2 servicios.");
  });

  it("keeps an admin who made only SOME of the changes", () => {
    const sends = plan(
      [roleNotice("n1", "r1", ["a1"]), roleNotice("n2", "r2", ["a2"])],
      {
        n1: [{ recipientId: "m1", line: line("assigned", "2026-08-09") }],
        n2: [{ recipientId: "m2", line: line("assigned", "2026-08-16") }],
      },
      ["a1", "a2", "a3"],
    );
    expect(sends.find((s) => s.category === "proposals")?.recipients).toEqual(["a1", "a2", "a3"]);
  });

  it("leaves out an admin who made every change, and pushes nobody when that is everyone", () => {
    const pairs = { n1: [{ recipientId: "m1", line: line("assigned", "2026-08-09") }] };
    expect(plan([roleNotice("n1", "r1", ["a1"])], pairs, ["a1", "a2"]).find((s) => s.category === "proposals")?.recipients).toEqual(["a2"]);
    expect(plan([roleNotice("n1", "r1", ["a1"])], pairs, ["a1"])).toEqual([]);
  });

  it("a notice with no actors (a script) leaves nobody out", () => {
    const sends = plan([roleNotice("n1", "r1", ["a1"]), roleNotice("n2", "r2")], {
      n1: [{ recipientId: "m1", line: line("assigned", "2026-08-09") }],
      n2: [{ recipientId: "m2", line: line("assigned", "2026-08-16") }],
    }, ["a1"]);
    expect(sends.find((s) => s.category === "proposals")?.recipients).toEqual(["a1"]);
  });
});

describe("planFlushPushes — key or song-leader changes", () => {
  const keyOnly = line("setlistChanged", "2026-08-09", { songs: [row("s1", "A"), row("s2")], beforeSongs: [row("s1", "G"), row("s2")] });

  it("pushes the line's members plus those an earlier sweep already emailed, once", () => {
    const sends = plan([setlistNotice("n1", "r1", ["m3"])], {
      n1: [
        { recipientId: "m1", line: keyOnly },
        { recipientId: "m2", line: keyOnly },
      ],
    });
    expect(sends).toEqual([
      {
        recipients: ["m1", "m2", "m3"],
        category: "setlist",
        payload: {
          title: "Cambió el setlist",
          body: "Hubo ajustes en el setlist del servicio del domingo 9 ago: tono, quién dirige u orden de un popurrí.",
          path: "/?service=r1",
        },
      },
    ]);
  });

  it("pushes nothing at the flush when the song refs changed (D9's immediate push went)", () => {
    const changed = line("setlistChanged", "2026-08-09", { songs: [row("s1"), row("s3")], beforeSongs: [row("s1"), row("s2")] });
    expect(plan([setlistNotice("n1", "r1")], { n1: [{ recipientId: "m1", line: changed }] })).toEqual([]);
  });

  it("pushes nothing for «Setlist listo» or a reorder", () => {
    const ready = line("setlistReady", "2026-08-09", { songs: [row("s1")], beforeSongs: [] });
    const reorder = line("setlistChanged", "2026-08-09", { songs: [row("s2"), row("s1")], beforeSongs: [row("s1"), row("s2")] });
    expect(plan([setlistNotice("n1", "r1")], { n1: [{ recipientId: "m1", line: ready }] })).toEqual([]);
    expect(plan([setlistNotice("n1", "r1")], { n1: [{ recipientId: "m1", line: reorder }] })).toEqual([]);
  });
});

describe("flushPushBound", () => {
  it("is min(8 s, remaining − 2 s), and null under 4 s", () => {
    expect(flushPushBound(60_000, 0)).toBe(8_000);
    expect(flushPushBound(9_000, 0)).toBe(7_000);
    expect(flushPushBound(4_000, 0)).toBe(2_000);
    expect(flushPushBound(3_999, 0)).toBeNull();
  });
});

describe("runFlushPushStage", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const consumed = [roleNotice("n1", "r1", ["a1"])];
  const pairsByNotice = new Map<string, FlushPair[]>([["n1", [{ recipientId: "m1", line: line("removed", "2026-08-09") }]]]);

  function deps(over: Partial<FlushPushDeps> = {}): FlushPushDeps {
    return {
      push: vi.fn(async () => undefined),
      readAdmins: vi.fn(async () => ["a1", "a2"]),
      now: () => 1_000,
      ...over,
    };
  }

  it("reads the admins and sends the plan", async () => {
    const d = deps();
    const out = await runFlushPushStage({ routeDeadlineAt: 60_000, consumed, pairsByNotice }, d);
    expect(out).toEqual({ ran: true, sends: 2 });
    expect(d.push).toHaveBeenCalledWith(["m1"], "assignments", expect.objectContaining({ title: "Cambió tu participación" }));
    expect(d.push).toHaveBeenCalledWith(["a2"], "proposals", expect.objectContaining({ title: "Cambió el equipo" }));
  });

  it("is skipped under its floor, without reading or sending", async () => {
    const d = deps();
    const out = await runFlushPushStage({ routeDeadlineAt: 4_999, consumed, pairsByNotice }, d);
    expect(out).toEqual({ ran: false, sends: 0 });
    expect(d.readAdmins).not.toHaveBeenCalled();
    expect(d.push).not.toHaveBeenCalled();
  });

  it("does nothing for a sweep that consumed nothing", async () => {
    const d = deps();
    expect(await runFlushPushStage({ routeDeadlineAt: 60_000, consumed: [], pairsByNotice }, d)).toEqual({ ran: false, sends: 0 });
    expect(d.readAdmins).not.toHaveBeenCalled();
  });

  it("does not read the admins when no team line was consumed", async () => {
    const d = deps();
    const keyOnly = line("setlistChanged", "2026-08-09", { songs: [row("s1", "A")], beforeSongs: [row("s1", "G")] });
    await runFlushPushStage(
      { routeDeadlineAt: 60_000, consumed: [setlistNotice("s", "r1")], pairsByNotice: new Map([["s", [{ recipientId: "m1", line: keyOnly }]]]) },
      d,
    );
    expect(d.readAdmins).not.toHaveBeenCalled();
    expect(d.push).toHaveBeenCalledWith(["m1"], "setlist", expect.objectContaining({ path: "/?service=r1" }));
  });

  it("stops waiting at its bound and never throws", async () => {
    vi.useFakeTimers();
    const d = deps({ push: vi.fn(() => new Promise<never>(() => {})) });
    const pending = runFlushPushStage({ routeDeadlineAt: 60_000, consumed, pairsByNotice }, d);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(await pending).toEqual({ ran: true, sends: 2, timedOut: true });
  });

  it("a failed admins read is logged, not thrown", async () => {
    const d = deps({ readAdmins: vi.fn(async () => { throw new Error("down"); }) });
    await expect(runFlushPushStage({ routeDeadlineAt: 60_000, consumed, pairsByNotice }, d)).resolves.toMatchObject({ ran: true });
  });

  it("reads only active worship admins, no system accounts", () => {
    expect(FLUSH_ADMIN_PUSH_QUERY).toContain(`${priv("role")} in ["super-admin", "admin"]`);
    expect(FLUSH_ADMIN_PUSH_QUERY).toContain(`${priv("disabled")} != true`);
    expect(FLUSH_ADMIN_PUSH_QUERY).toContain("service-account-");
  });
});
