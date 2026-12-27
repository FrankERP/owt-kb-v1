// N-P1 D11.4 — the sweep's stage 9: who a flush pushes, with which words, and
// under which bound. The sweep's side (which notices reach this stage) is pinned
// in `outboxSweep.test.ts`.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() } }));
vi.mock("@/app/utils/push", () => ({ sendPush: vi.fn() }));
vi.mock("@/app/utils/setlistAudience", () => ({ setlistAudiences: vi.fn() }));

import {
  CHANGE_NAMES_QUERY,
  FLUSH_ADMIN_PUSH_QUERY,
  flushPushBound,
  planFlushPushes,
  runFlushPushStage,
  type FlushNotice,
  type FlushPair,
  type FlushPushDeps,
  type SetlistAudience,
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

const names = {
  songs: new Map([["s1", "Río de vida"], ["s2", "Tu bondad"], ["s3", "Cantaré"]]),
  people: new Map([["m1", "Anel"], ["m2", "Beto"], ["m3", "Caro"]]),
};
function plan(
  consumed: FlushNotice[],
  pairs: Record<string, FlushPair[]>,
  admins: string[] = [],
  over: { audiences?: Map<string, SetlistAudience>; setlistLines?: Map<string, Line> } = {},
) {
  return planFlushPushes({ consumed, pairsByNotice: new Map(Object.entries(pairs)), admins, names, ...over });
}
const seats = (before: string[], after: string[] = []) => ({ before, after });

describe("planFlushPushes — members", () => {
  it("pushes a removed member once, with the service's day", () => {
    const sends = plan([roleNotice("n1", "r1")], { n1: [{ recipientId: "m1", line: line("removed", "2026-08-09", seats(["BGV"])) }] });
    expect(sends).toEqual([
      {
        recipients: ["m1"],
        category: "assignments",
        payload: { title: "Cambió tu participación", body: "Domingo 9 ago: ya no estás en el servicio (tu lugar era BGV).", path: "/me" },
      },
    ]);
  });

  it("says from which seat to which for a moved member", () => {
    const sends = plan([roleNotice("n1", "r1")], { n1: [{ recipientId: "m1", line: line("roleChanged", "2026-08-08", seats(["BGV"], ["Líder"])) }] });
    expect(sends[0].payload.body).toBe("Sábado 8 ago: pasaste de BGV a Líder.");
  });

  it("a deleted service says so, and a special goes by its name and time", () => {
    const gone = line("removed", "2026-08-09", { ...seats(["Bajo"]), serviceDeleted: true });
    expect(plan([roleNotice("n1", "r1")], { n1: [{ recipientId: "m1", line: gone }] })[0].payload.body).toBe(
      "Domingo 9 ago: se eliminó el servicio (tu lugar era Bajo).",
    );
    const special = line("roleChanged", "2026-08-08", { ...seats(["BGV"], ["BGV", "EG"]), roleType: "special_role", serviceName: "Campamento", serviceTime: "09:00" });
    expect(plan([roleNotice("n1", "r1")], { n1: [{ recipientId: "m1", line: special }] })[0].payload.body).toBe(
      "Sábado 8 ago · Campamento · 09:00: ahora también estás en EG.",
    );
  });

  it("folds several services into ONE push per member", () => {
    const sends = plan([roleNotice("n1", "r1"), roleNotice("n2", "r2")], {
      n1: [{ recipientId: "m1", line: line("removed", "2026-08-09", seats(["Coro"])) }],
      n2: [{ recipientId: "m1", line: line("roleChanged", "2026-08-16", seats(["Coro"], ["BGV"])) }],
    });
    expect(sends).toHaveLength(1);
    expect(sends[0].payload).toEqual({
      title: "Cambió tu participación",
      body: "Domingo 9 ago: ya no estás en el servicio (tu lugar era Coro); Domingo 16 ago: pasaste de Coro a BGV.",
      detail: "2 servicios:\n• Domingo 9 ago: ya no estás en el servicio (tu lugar era Coro)\n• Domingo 16 ago: pasaste de Coro a BGV",
      path: "/me",
    });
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
    const sends = plan([roleNotice("n1", "r1", ["a2"])], { n1: [{ recipientId: "m1", line: line("assigned", "2026-08-09", seats([], ["BGV"])) }] }, ["a1", "a2"]);
    expect(sends).toEqual([
      {
        recipients: ["a1"],
        category: "proposals",
        payload: { title: "Cambió el equipo", body: "Domingo 9 ago: entró Anel (BGV).", path: "/admin" },
      },
    ]);
  });

  it("counts services, not members, for the N wording", () => {
    const sends = plan(
      [roleNotice("n1", "r1"), roleNotice("n2", "r1"), roleNotice("n3", "r2")],
      {
        n1: [{ recipientId: "m1", line: line("assigned", "2026-08-09", seats([], ["BGV"])) }],
        n2: [{ recipientId: "m2", line: line("removed", "2026-08-09", seats(["Líder"])) }],
        n3: [{ recipientId: "m3", line: line("roleChanged", "2026-08-16", seats(["BGV"], ["Líder"])) }],
      },
      ["a1"],
    );
    const payload = sends.find((s) => s.category === "proposals")?.payload;
    expect(payload?.body).toBe("Domingo 9 ago: entró Anel (BGV); salió Beto (Líder); Domingo 16 ago: Caro pasó de BGV a Líder.");
    expect(payload?.detail).toBe("2 servicios:\n• Domingo 9 ago: entró Anel (BGV); salió Beto (Líder)\n• Domingo 16 ago: Caro pasó de BGV a Líder");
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
          body: "Domingo 9 ago: cambió el tono de «Río de vida» de G a A.",
          path: "/?service=r1",
        },
      },
    ]);
  });

  it("ADR-0106: a song change goes to everyone in the setlist audience, silently to whoever turned it off", () => {
    const changed = line("setlistChanged", "2026-08-09", { songs: [row("s1", "A"), row("s3", "D")], beforeSongs: [row("s1"), row("s2")] });
    const audiences = new Map([["2026-08-09", { push: ["m1", "m9"], muted: ["m8"] }]]);
    const sends = plan([setlistNotice("n1", "r1")], { n1: [{ recipientId: "m1", line: changed }] }, [], { audiences });
    const payload = {
      title: "Cambió el setlist",
      body: "Domingo 9 ago: entró «Cantaré» (tono D) en lugar de «Tu bondad»; cambió el tono de «Río de vida» de G a A.",
      detail: "Domingo 9 ago, 2 cambios:\n• Entró «Cantaré» (tono D) en lugar de «Tu bondad»\n• Cambió el tono de «Río de vida» de G a A",
      path: "/?service=r1",
    };
    expect(sends).toEqual([
      { recipients: ["m1", "m9"], category: "setlist", payload },
      { recipients: ["m8"], category: "setlist", payload, silent: true },
    ]);
  });

  it("a song change «Setlist de la semana» already told is not said again; a key change still is", () => {
    const told = { ...setlistNotice("n1", "r1"), songsAnnounced: true };
    const songs = line("setlistChanged", "2026-08-09", { songs: [row("s1")], beforeSongs: [row("s1"), row("s2")] });
    expect(plan([told], { n1: [{ recipientId: "m1", line: songs }] })).toEqual([]);
    expect(plan([told], { n1: [{ recipientId: "m1", line: keyOnly }] })).toHaveLength(1);
  });

  it("a song change whose audience could not be read still reaches that day's members", () => {
    const changed = line("setlistChanged", "2026-08-09", { songs: [row("s1")], beforeSongs: [row("s1"), row("s2")] });
    const sends = plan([setlistNotice("n1", "r1", ["m3"])], { n1: [{ recipientId: "m1", line: changed }] });
    expect(sends.map((s) => s.recipients)).toEqual([["m1", "m3"]]);
  });

  it("the last of several sweeps, with nobody left to email, still says the song change", () => {
    const changed = line("setlistChanged", "2026-08-09", { songs: [row("s1")], beforeSongs: [row("s1"), row("s2")] });
    const sends = plan([setlistNotice("n1", "r1", ["m3"])], { n1: [] }, [], {
      setlistLines: new Map([["n1", changed]]),
      audiences: new Map([["2026-08-09", { push: ["m1"], muted: [] }]]),
    });
    expect(sends.map((s) => s.recipients)).toEqual([["m1"]]);
  });

  it("pushes nothing for «Setlist listo»: the write that added the songs already did", () => {
    const ready = line("setlistReady", "2026-08-09", { songs: [row("s1")], beforeSongs: [] });
    expect(plan([setlistNotice("n1", "r1")], { n1: [{ recipientId: "m1", line: ready }] }, [], { setlistLines: new Map([["n1", ready]]) })).toEqual([]);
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
      readAudiences: vi.fn(async () => new Map([["2026-08-09", { push: ["m1"], muted: ["m8"] }]])),
      readNames: vi.fn(async () => names),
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

  it("reads the audience and the names only for what it says, and sends the silent aviso as one", async () => {
    const d = deps();
    const changed = line("setlistChanged", "2026-08-09", { songs: [row("s1")], beforeSongs: [row("s1"), row("s2")] });
    await runFlushPushStage(
      { routeDeadlineAt: 60_000, consumed: [setlistNotice("s", "r1")], pairsByNotice: new Map([["s", [{ recipientId: "m1", line: changed }]]]), setlistLines: new Map([["s", changed]]) },
      d,
    );
    expect(d.readAudiences).toHaveBeenCalledWith(["2026-08-09"]);
    expect(d.readNames).toHaveBeenCalledWith({ songs: ["s1", "s2"], people: [] });
    expect(d.push).toHaveBeenCalledWith(["m8"], "setlist", expect.objectContaining({ body: "Domingo 9 ago: salió «Tu bondad»." }), { silent: true });
    expect(d.push).toHaveBeenCalledTimes(2);
  });

  it("a failed names or audience read costs the words, never the push", async () => {
    const down = vi.fn(async () => { throw new Error("down"); });
    const d = deps({ readNames: down, readAudiences: down });
    const changed = line("setlistChanged", "2026-08-09", { songs: [row("s1", "A")], beforeSongs: [row("s1"), row("s2")] });
    await runFlushPushStage(
      { routeDeadlineAt: 60_000, consumed: [setlistNotice("s", "r1")], pairsByNotice: new Map([["s", [{ recipientId: "m1", line: changed }]]]), setlistLines: new Map([["s", changed]]) },
      d,
    );
    expect(d.push).toHaveBeenCalledWith(["m1"], "setlist", expect.objectContaining({ body: "Domingo 9 ago: salió una canción; cambió el tono de una canción de G a A." }));
  });

  it("the names read resolves titles and the shown name", () => {
    expect(CHANGE_NAMES_QUERY).toContain('_type == "post"');
    expect(CHANGE_NAMES_QUERY).toContain("alias");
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
