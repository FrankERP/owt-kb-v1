// Spec §3 — the three flush triggers and the liveness alarm.
//
// Layer 1 (`/api/cron/flush-notifications`, driven by Cloud Scheduler and
// GitHub Actions on a five-minute schedule) and layer 3 (the existing daily Vercel cron) are asserted here; layer
// 2 — the opportunistic sweep inside a committed write — lives with the writers
// and is asserted in `app/utils/__tests__/serviceMutationSideEffects.test.ts`.
//
// The sweep itself is one function with three thin callers, so nothing here
// re-tests the pipeline: these tests only ask "is it authorized, is it called,
// and does the alarm see the whole outbox and reach a person?".

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

// `outboxSweep`/`outboxLiveness`/`operationalClient` are `import "server-only"`
// guarded; neutralize the marker so they load under vitest's node environment.
vi.mock("server-only", () => ({}));

import type { SweepReport } from "@/app/utils/outboxSweep";

const sweepOutboxMock = vi.fn();
const sendEmailMock = vi.fn();
const sendPushMock = vi.fn();
const operationalFetch = vi.fn();

vi.mock("@/app/utils/outboxSweep", () => ({
  sweepOutbox: (...a: unknown[]) => sweepOutboxMock(...a),
  EMAIL_LIMIT: 40,
  SEND_BUDGET_MS: 40_000,
  SWEEP_DEADLINE_MS: 45_000,
}));
vi.mock("@/app/utils/email", () => ({
  sendEmail: (...a: unknown[]) => sendEmailMock(...a),
  SEND_CONCURRENCY: 8, SEND_TIMEOUT_MS: 20_000,
}));
vi.mock("@/app/utils/push", () => ({ sendPush: (...a: unknown[]) => sendPushMock(...a) }));
vi.mock("@/sanity/lib/operationalClient", () => ({
  operationalClient: { fetch: (...a: unknown[]) => operationalFetch(...a) },
  rawIntegrityClient: { fetch: vi.fn() },
}));
// `assignmentEmail` (the allowlist helpers the alarm reuses) imports the write
// client, which asserts Sanity env at module load. Nothing here writes.
vi.mock("@/sanity/lib/serverClient", () => ({
  serverClient: { fetch: vi.fn() },
  writeClient: { transaction: vi.fn(), patch: vi.fn() },
}));

// N-N1 D7: the daily cron's last step prunes avisos older than 400 days (MA2; it was 60 under N-N1).
const pruneNoticesMock = vi.fn();
vi.mock("@/app/utils/memberNoticeCommit", () => ({
  pruneNotices: (...a: unknown[]) => pruneNoticesMock(...a),
  NOTICE_RETENTION_MS: 60 * 24 * 60 * 60 * 1000,
  NOTICE_KEEP_MS: 400 * 24 * 60 * 60 * 1000,
}));

// The availability proposals ride layer 1 after the response (ADR-0079); this file asserts only
// that the tick is queued and that the drain's answer never depends on it.
const availabilityTickMock = vi.fn();
const serverErrorTickMock = vi.fn();
const afterCallbacks: Array<() => unknown> = [];
vi.mock("@/app/utils/availabilityFixCommit", () => ({
  availabilityTick: (...a: unknown[]) => availabilityTickMock(...a),
}));
// So does the production-error mail (ADR-0099), tested in `serverErrors.test.ts`.
vi.mock("@/app/utils/serverErrorSweep", () => ({ serverErrorTick: (...a: unknown[]) => serverErrorTickMock(...a) }));
vi.mock("next/server", async (importOriginal) => {
  const mod = await importOriginal<typeof import("next/server")>();
  return { ...mod, after: (fn: () => unknown) => void afterCallbacks.push(fn) };
});

const SECRET = "cron-secret-for-tests";

/** A minimal `NextRequest` — the two cron routes read headers and search params. */
function req(headers: Record<string, string> = {}): NextRequest {
  return {
    headers: new Headers(headers),
    nextUrl: { searchParams: new URLSearchParams() },
  } as unknown as NextRequest;
}

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

/** A clean sweep report; each test names only the counters it is about. */
function sweepReport(over: Partial<SweepReport> = {}): SweepReport {
  return {
    claimed: 0, emailed: 0, consumed: 0, deferred: 0,
    unserved: 0, repended: 0, lost: 0, failed: 0, skipped: 0,
    ...over,
  };
}

/** One field out of the route's JSON body. */
async function bodyField(res: Response, field: string): Promise<unknown> {
  return (await res.json())[field];
}

/** Route the daily cron's two reads by the query they issue. */
function serveReminderFetches(stale: { count: number; oldest: string | null }) {
  operationalFetch.mockImplementation(async (query: string) => {
    if (query.includes("notificationOutbox")) return stale;
    // The alarm push's audience read (2026-12-22) answers ids; the email's answers rows.
    if (query.includes("super-admin") && query.endsWith("]._id")) return ["sa-1"];
    if (query.includes("super-admin")) {
      return [{ _id: "sa-1", email: "boss@example.org" }];
    }
    return [];
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  process.env.CRON_SECRET = SECRET;
  // The Jóvenes reads refuse without it, and a failed reminder is an alarm of its own (2026-12-23).
  process.env.SANITY_API_READ_TOKEN = "read-token-for-tests";
  sweepOutboxMock.mockResolvedValue({ claimed: 0, emailed: 0, consumed: 0, deferred: 0, unserved: 0, repended: 0, lost: 0, failed: 0, skipped: 0 });
  sendEmailMock.mockResolvedValue({ ok: true });
  sendPushMock.mockResolvedValue({ sent: 0 });
  operationalFetch.mockResolvedValue([]);
  pruneNoticesMock.mockResolvedValue({ ok: true, deleted: 0 });
});

afterEach(() => {
  delete process.env.CRON_SECRET;
  delete process.env.SANITY_API_READ_TOKEN;
  delete process.env.NOTIFY_STALE_ALERT_HOURS;
  delete process.env.EMAIL_ALLOWLIST;
  vi.restoreAllMocks();
});

async function flushRoute() {
  return (await import("@/app/api/cron/flush-notifications/route")).GET;
}

async function remindersRoute() {
  return (await import("@/app/api/cron/service-reminders/route")).GET;
}

describe("layer 1 — /api/cron/flush-notifications", () => {
  it("rejects a request without the cron secret", async () => {
    const GET = await flushRoute();
    expect((await GET(req({}))).status).toBe(401);
    expect(sweepOutboxMock).not.toHaveBeenCalled();
  });

  it("rejects a request carrying the wrong secret", async () => {
    const GET = await flushRoute();
    expect((await GET(req({ authorization: "Bearer nope" }))).status).toBe(401);
    expect(sweepOutboxMock).not.toHaveBeenCalled();
  });

  it("refuses when no secret is configured, rather than authorizing everyone", async () => {
    delete process.env.CRON_SECRET;
    const GET = await flushRoute();
    expect((await GET(req({}))).status).toBe(401);
    expect(sweepOutboxMock).not.toHaveBeenCalled();
  });

  it("runs the sweep with the secret", async () => {
    const GET = await flushRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(200);
    expect(sweepOutboxMock).toHaveBeenCalled();
  });

  it("queues the availability tick after the drain, and survives its failure", async () => {
    afterCallbacks.length = 0;
    const GET = await flushRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(200);
    expect(availabilityTickMock).not.toHaveBeenCalled();
    expect(serverErrorTickMock).not.toHaveBeenCalled();
    expect(afterCallbacks).toHaveLength(2);
    await afterCallbacks[1]();
    expect(serverErrorTickMock).toHaveBeenCalledWith({ startedAt: expect.any(Number) });
    availabilityTickMock.mockRejectedValueOnce(new Error("boom"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(afterCallbacks[0]()).resolves.toBeUndefined();
    expect(availabilityTickMock).toHaveBeenCalledWith({ startedAt: expect.any(Number) });
    err.mockRestore();
  });

  it("does not queue the availability tick for an unauthorized call", async () => {
    afterCallbacks.length = 0;
    const GET = await flushRoute();
    await GET(req({}));
    expect(afterCallbacks).toHaveLength(0);
  });

  it("sweeps at the FULL budget — the derating belongs to layer 2 alone", async () => {
    const GET = await flushRoute();
    const before = Date.now();
    await GET(req({ authorization: `Bearer ${SECRET}` }));
    // Full budget: the only option is the route's deadline (N-P1 D11.4), start + 55 s.
    expect(sweepOutboxMock).toHaveBeenCalledWith({ routeDeadlineAt: expect.any(Number) });
    const { routeDeadlineAt } = sweepOutboxMock.mock.calls[0][0] as { routeDeadlineAt: number };
    expect(routeDeadlineAt - before).toBeGreaterThanOrEqual(55_000);
    expect(routeDeadlineAt - Date.now()).toBeLessThanOrEqual(55_000);
  });

  it("drains multiple rounds when a sweep re-pends work", async () => {
    sweepOutboxMock
      .mockResolvedValueOnce({ claimed: 1, emailed: 2, consumed: 0, deferred: 0, unserved: 8, repended: 1, lost: 0, failed: 0, skipped: 0 })
      .mockResolvedValueOnce({ claimed: 1, emailed: 2, consumed: 0, deferred: 0, unserved: 6, repended: 1, lost: 0, failed: 0, skipped: 0 })
      .mockResolvedValueOnce({ claimed: 1, emailed: 2, consumed: 0, deferred: 0, unserved: 4, repended: 1, lost: 0, failed: 0, skipped: 0 })
      .mockResolvedValueOnce({ claimed: 1, emailed: 2, consumed: 0, deferred: 0, unserved: 2, repended: 1, lost: 0, failed: 0, skipped: 0 })
      .mockResolvedValueOnce({ claimed: 1, emailed: 2, consumed: 1, deferred: 0, unserved: 0, repended: 0, lost: 0, failed: 0, skipped: 0 });

    const GET = await flushRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));
    const body = await res.json();

    expect(sweepOutboxMock).toHaveBeenCalledTimes(5);
    expect(body).toMatchObject({ rounds: 5, emailed: 10, repended: 0, lost: 0, failed: 0, skipped: 0 });
  });

  it("stops draining after loss", async () => {
    sweepOutboxMock
      .mockResolvedValueOnce({ claimed: 1, emailed: 2, consumed: 0, deferred: 0, unserved: 8, repended: 1, lost: 0, failed: 0, skipped: 0 })
      .mockResolvedValueOnce({ claimed: 1, emailed: 0, consumed: 1, deferred: 0, unserved: 8, repended: 0, lost: 8, failed: 0, skipped: 0 });

    const GET = await flushRoute();
    const body = await GET(req({ authorization: `Bearer ${SECRET}` })).then((r) => r.json());

    expect(sweepOutboxMock).toHaveBeenCalledTimes(2);
    expect(body.lost).toBe(8);
    expect(body.repended).toBe(0);
  });

  it("stops draining when the wall-clock budget runs out", async () => {
    let tick = 0;
    const started = 1_000_000;
    sweepOutboxMock.mockImplementation(async () => {
      tick++;
      return { claimed: 1, emailed: 2, consumed: 0, deferred: 0, unserved: 8, repended: 1, lost: 0, failed: 0, skipped: 0 };
    });

    const mod = await import("@/app/api/cron/flush-notifications/route");
    const report = await mod.drainOutbox({
      sweep: sweepOutboxMock,
      now: () => started + tick * 25_000,
    });

    expect(sweepOutboxMock.mock.calls.length).toBeGreaterThan(1);
    expect(sweepOutboxMock.mock.calls.length).toBeLessThan(5);
    expect(report.repended).toBe(1);
    expect(report.emailed).toBe(2 * sweepOutboxMock.mock.calls.length);
  });

  it("declares a maxDuration that can host a whole fan-out", async () => {
    const mod = await import("@/app/api/cron/flush-notifications/route");
    expect(mod.maxDuration).toBe(60);
  });

  it("lets a throwing sweep fail the request — the red run IS layer 1's signal", async () => {
    // Deliberately the OPPOSITE of layer 3's handling. Here the caller is
    // `curl --fail` in GitHub Actions, so a 500 becomes a red run somebody sees;
    // swallowing it would make a broken sweep indistinguishable from a healthy one.
    sweepOutboxMock.mockRejectedValue(new Error("outbox unreadable"));
    const GET = await flushRoute();
    await expect(GET(req({ authorization: `Bearer ${SECRET}` }))).rejects.toThrow("outbox unreadable");
  });
});

describe("layer 3 — the daily cron also sweeps", () => {
  it("runs the same sweep", async () => {
    serveReminderFetches({ count: 0, oldest: null });
    const GET = await remindersRoute();
    await GET(req({ authorization: `Bearer ${SECRET}` }));
    expect(sweepOutboxMock).toHaveBeenCalled();
  });

  it("still refuses an unauthorized request", async () => {
    const GET = await remindersRoute();
    const res = await GET(req({}));
    expect(res.status).toBe(403);
    expect(sweepOutboxMock).not.toHaveBeenCalled();
  });

  it("refuses when no secret is configured, rather than authorizing everyone", async () => {
    // This route is now reachable without a session (the middleware matcher
    // excludes /api/cron/*), so its own guard is the ONLY guard. Fail closed.
    delete process.env.CRON_SECRET;
    const GET = await remindersRoute();
    expect((await GET(req({}))).status).toBe(403);
    expect((await GET(req({ authorization: "Bearer undefined" }))).status).toBe(403);
    expect(sweepOutboxMock).not.toHaveBeenCalled();
  });

  // Layer 3's ONLY reporter. The JSON this route returns goes to Vercel's
  // scheduler, which reads none of it, so an alarm that is not wired in is
  // indistinguishable from one that never fires — which is how a destroyed
  // sweep looked before it existed.
  it("alarms a super-admin on mail the sweep destroyed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    serveReminderFetches({ count: 0, oldest: null });
    sweepOutboxMock.mockResolvedValue(sweepReport({ failed: 2 }));
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));

    expect(await bodyField(res, "destroyed")).toEqual({ destroyed: 2, alerted: true, crossed: true });
    const alert = sendEmailMock.mock.calls.find((c) => /descartaron/.test(String(c[0].subject)));
    expect(alert?.[0].to).toBe("boss@example.org");
    // 2026-12-22: and a push to the active super-admins, after that email.
    const pushIndex = sendPushMock.mock.calls.findIndex((c) => (c[2] as { title: string }).title === "Se perdieron correos");
    expect(sendPushMock.mock.calls[pushIndex]?.slice(0, 2)).toEqual([["sa-1"], "proposals"]);
    const emailIndex = sendEmailMock.mock.calls.indexOf(alert!);
    expect(sendPushMock.mock.invocationCallOrder[pushIndex]).toBeGreaterThan(sendEmailMock.mock.invocationCallOrder[emailIndex]);
  });

  it("stays silent when the sweep destroyed nothing", async () => {
    serveReminderFetches({ count: 0, oldest: null });
    sweepOutboxMock.mockResolvedValue(sweepReport({ emailed: 3 }));
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));

    expect(await bodyField(res, "destroyed")).toEqual({ destroyed: 0, alerted: false, crossed: false });
    expect(sendEmailMock.mock.calls.some((c) => /descartaron/.test(String(c[0].subject)))).toBe(false);
  });

  // The sweep's own failure must not be read as a clean run. `{error}` carries
  // no counters, and the alarm narrows on that rather than casting.
  it("reports nothing destroyed when the sweep itself threw", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    serveReminderFetches({ count: 0, oldest: null });
    sweepOutboxMock.mockRejectedValue(new Error("sweep exploded"));
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));

    expect(res.status).toBe(200);
    expect(await bodyField(res, "destroyed")).toEqual({ destroyed: 0, alerted: false, crossed: false });
  });
});

describe("layer 3 — the avisos prune, the very last step (N-N1 D7)", () => {
  const DAY = 24 * 60 * 60 * 1000;

  it("runs after the sweep and its destroyed-mail report, with a 400-day cutoff (MA2 D1), and leaves the answer as it was", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    serveReminderFetches({ count: 0, oldest: null });
    const order: string[] = [];
    sweepOutboxMock.mockImplementation(async () => {
      order.push("sweep");
      return sweepReport({ failed: 2 });
    });
    sendEmailMock.mockImplementation(async (msg: { subject?: string }) => {
      if (/descartaron/.test(String(msg.subject))) order.push("destroyed-mail");
      return { ok: true };
    });
    pruneNoticesMock.mockImplementation(async () => {
      order.push("prune");
      return { ok: true, deleted: 3 };
    });
    const GET = await remindersRoute();
    const before = Date.now();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(200);
    expect(order).toEqual(["sweep", "destroyed-mail", "prune"]);
    const cutoff = (pruneNoticesMock.mock.calls[0][0] as Date).getTime();
    expect(cutoff).toBeGreaterThanOrEqual(before - 400 * DAY);
    expect(cutoff).toBeLessThanOrEqual(Date.now() - 400 * DAY);
    expect(Object.keys(await res.json()).sort()).toEqual(
      ["day", "destroyed", "eveReminders", "leadReminders", "liveness", "meetingReminders", "push", "reminderAlarm", "sweep"],
    );
  });

  it("is skipped, with one line, when the route is already 50 s in", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    serveReminderFetches({ count: 0, oldest: null });
    const base = Date.now();
    let offset = 0;
    vi.spyOn(Date, "now").mockImplementation(() => base + offset);
    sweepOutboxMock.mockImplementation(async () => {
      offset = 51_000; // the sweep took the route past 50 s
      return sweepReport();
    });
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(200);
    expect(pruneNoticesMock).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith("[notice] prune skipped reason=late");
  });

  it("a failed prune is logged and the cron still answers as before", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    serveReminderFetches({ count: 0, oldest: null });
    pruneNoticesMock.mockRejectedValue(new Error("sanity down"));
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(200);
    expect(await bodyField(res, "destroyed")).toEqual({ destroyed: 0, alerted: false, crossed: false });
    expect(warn).toHaveBeenCalledWith("[notice] prune failed reason=error");
  });
});

describe("layer 3 — the Sunday «Te toca dirigir» reminder (ADR-0080)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const isLeadQuery = (q: unknown) => String(q).includes("setlistProposal");

  it("reads nothing and leaves the sweep's clocks alone on a weekday", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-05T01:30:00Z")); // Wednesday 19:30 CDMX
    serveReminderFetches({ count: 0, oldest: null });
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));

    expect(await bodyField(res, "leadReminders")).toEqual({ ran: false });
    expect(operationalFetch.mock.calls.some((c) => isLeadQuery(c[0]))).toBe(false);
    expect(sweepOutboxMock).toHaveBeenCalledWith({ routeDeadlineAt: expect.any(Number) });
  });

  it("emails next week's leads on Sunday evening, before the sweep", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-09T01:30:00Z")); // Sunday 8 nov, 19:30 CDMX
    operationalFetch.mockImplementation(async (query: string, params: Record<string, unknown>) => {
      if (isLeadQuery(query)) {
        expect(params).toMatchObject({ from: "2026-11-09", to: "2026-11-15" });
        return [{
          _id: "sun15", _type: "sunday_role", date: "2026-11-15",
          leads: [{ _id: "m1", name: "Pau", email: "pau@mail.com" }],
          setlistSongs: 0, proposal: null, pastorMessage: null,
        }];
      }
      if (query.includes("notificationOutbox")) return { count: 0, oldest: null };
      return [];
    });
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));

    expect(await bodyField(res, "leadReminders")).toMatchObject({ ran: true, planned: 1, emailed: 1, failed: 0 });
    const reminder = sendEmailMock.mock.calls.find((c) => /Te toca dirigir/.test(String(c[0].subject)));
    expect(reminder?.[0].to).toBe("pau@mail.com");
    expect(sendEmailMock.mock.invocationCallOrder[0]).toBeLessThan(sweepOutboxMock.mock.invocationCallOrder[0]);
  });

  it("skips the sweep (layer 1 drains it) when the reminders left too little time", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-09T01:30:00Z"));
    operationalFetch.mockImplementation(async (query: string) => {
      if (isLeadQuery(query)) {
        vi.setSystemTime(new Date("2026-11-09T01:30:30Z")); // a 30 s read
        return [];
      }
      if (query.includes("notificationOutbox")) return { count: 0, oldest: null };
      return [];
    });
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));

    expect(res.status).toBe(200);
    expect(sweepOutboxMock).not.toHaveBeenCalled();
    expect(await bodyField(res, "sweep")).toEqual({ error: "sweep_skipped_after_lead_reminders" });
  });

  it("still sweeps when the reminder's read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-09T01:30:00Z"));
    operationalFetch.mockImplementation(async (query: string) => {
      if (isLeadQuery(query)) throw new Error("sanity down");
      if (query.includes("notificationOutbox")) return { count: 0, oldest: null };
      return [];
    });
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));

    expect(res.status).toBe(200);
    expect(await bodyField(res, "leadReminders")).toMatchObject({ ran: true, error: "lead_reminder_failed" });
    expect(sweepOutboxMock).toHaveBeenCalled();
  });
});

describe("layer 3 — the Jóvenes meeting reminders, 14 and 7 days ahead (ADR-0089, addendum)", () => {
  beforeEach(() => {
    vi.stubEnv("SANITY_API_READ_TOKEN", "test-read-token");
    vi.stubEnv("EMAIL_ALLOWLIST", "*");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  const isMeetingQuery = (q: unknown) => String(q).includes("date in $dates");
  const isPeopleQuery = (q: unknown) => String(q).includes("_id in $ids");
  const MEETING = {
    _id: "ministryEvent.00000000-0000-4000-8000-000000000001",
    ministry: "jovenes",
    audience: { kind: "ministry" },
    kind: "saturday",
    date: "2026-11-21",
    time: "18:10",
    published: true,
    seats: [{ _key: "s1", role: "comparte", memberId: "gali", name: "Gali" }],
    program: [
      { _key: "l1", part: "oracion", label: "Oración", memberId: "jacinto", music: "track" },
      { _key: "l2", part: "dinamica1", label: "Dinámica 1", memberId: "ange", note: "Sillas" },
      { _key: "l3", part: "dinamica2", label: "Dinámica 2", memberId: "leo", note: "Trivia" },
    ],
  };
  const GALI = { _id: "gali", ministries: ["jovenes"], email: "gali@mail.com", name: "Gali" };

  it("every day: asks for the two exact dates and mails who still owes something, before the sweep", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-08T01:30:00Z")); // Saturday 7 nov, 19:30 CDMX
    operationalFetch.mockImplementation(async (query: string, params: Record<string, unknown>) => {
      if (isMeetingQuery(query)) {
        expect(params).toMatchObject({ ministry: "jovenes", dates: ["2026-11-21", "2026-11-14"] });
        return [MEETING];
      }
      if (isPeopleQuery(query)) {
        expect(params).toEqual({ ids: ["gali"] });
        return [GALI];
      }
      if (query.includes("notificationOutbox")) return { count: 0, oldest: null };
      return [];
    });
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));

    expect(await bodyField(res, "meetingReminders")).toMatchObject({ ran: true, meetings: 1, planned: 1, emailed: 1, failed: 0, skipped: 0 });
    const reminder = sendEmailMock.mock.calls.find((c) => /^Recordatorio: /.test(String(c[0].subject)));
    expect(reminder?.[0]).toMatchObject({ to: "gali@mail.com", subject: "Recordatorio: falta llenar Plática — sábado 21 de noviembre" });
    expect(sendEmailMock.mock.invocationCallOrder[0]).toBeLessThan(sweepOutboxMock.mock.invocationCallOrder[0]);
  });

  it("a day with no meeting reads no people, mails nobody and leaves the sweep alone", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-05T01:30:00Z"));
    serveReminderFetches({ count: 0, oldest: null });
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));

    expect(await bodyField(res, "meetingReminders")).toMatchObject({ ran: true, meetings: 0, planned: 0, emailed: 0 });
    expect(operationalFetch.mock.calls.some((c) => isPeopleQuery(c[0]))).toBe(false);
    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(sweepOutboxMock).toHaveBeenCalledWith({ routeDeadlineAt: expect.any(Number) });
  });

  it("still sweeps and still measures liveness when the meetings' read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    operationalFetch.mockImplementation(async (query: string) => {
      if (isMeetingQuery(query)) throw new Error("sanity down");
      if (query.includes("notificationOutbox")) return { count: 0, oldest: null };
      return [];
    });
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.meetingReminders).toMatchObject({ ran: true, error: "ministry_reminder_failed" });
    expect(body.liveness).toBeDefined();
    expect(sweepOutboxMock).toHaveBeenCalled();
  });

  it("without the read token it fails closed as a report, never as «no meetings»", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("SANITY_API_READ_TOKEN", "");
    serveReminderFetches({ count: 0, oldest: null });
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));

    expect(await bodyField(res, "meetingReminders")).toMatchObject({ ran: true, error: "ministry_reminder_failed" });
    expect(operationalFetch.mock.calls.some((c) => isMeetingQuery(c[0]))).toBe(false);
  });

  it("the sweep's deadline is derated by BOTH reminder steps: on a Sunday, the leads' time plus the meetings'", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-09T01:30:00Z")); // Sunday 8 nov, 19:30 CDMX: the leads' step runs
    operationalFetch.mockImplementation(async (query: string) => {
      if (String(query).includes("setlistProposal")) {
        vi.setSystemTime(new Date("2026-11-09T01:30:10Z")); // the leads' read: 10 s
        return [];
      }
      if (isMeetingQuery(query)) {
        vi.setSystemTime(new Date("2026-11-09T01:30:15Z")); // the meetings' read: 5 s more
        return [];
      }
      if (query.includes("notificationOutbox")) return { count: 0, oldest: null };
      return [];
    });
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));

    const body = await res.json();
    expect(body.leadReminders).toMatchObject({ ran: true, elapsedMs: 10_000 });
    expect(body.meetingReminders).toMatchObject({ ran: true, elapsedMs: 5_000 });
    // 45 s minus BOTH: dropping either term would answer 35 000 or 40 000.
    expect(sweepOutboxMock).toHaveBeenCalledWith({ sweepDeadlineMs: 30_000, routeDeadlineAt: expect.any(Number) });
  });

  it("the sweep is skipped when the meetings' step alone left too little", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-08T01:30:00Z")); // a Saturday: no leads' step
    operationalFetch.mockImplementation(async (query: string) => {
      if (isMeetingQuery(query)) {
        vi.setSystemTime(new Date("2026-11-08T01:30:30Z")); // a 30 s read
        return [];
      }
      if (query.includes("notificationOutbox")) return { count: 0, oldest: null };
      return [];
    });
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));
    expect(sweepOutboxMock).not.toHaveBeenCalled();
    expect(await bodyField(res, "sweep")).toEqual({ error: "sweep_skipped_after_lead_reminders" });
  });

  it("the step is told what the ROUTE already spent: after a slow leads' step it starts no send", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-09T01:30:00Z")); // Sunday 8 nov CDMX
    operationalFetch.mockImplementation(async (query: string, params: Record<string, unknown>) => {
      if (String(query).includes("setlistProposal")) {
        vi.setSystemTime(new Date("2026-11-09T01:30:20Z")); // the leads' step: 20 s
        return [];
      }
      if (isMeetingQuery(query)) return [{ ...MEETING, date: (params.dates as string[])[0] }];
      if (isPeopleQuery(query)) return [GALI];
      if (query.includes("notificationOutbox")) return { count: 0, oldest: null };
      return [];
    });
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));

    // 20 s spent + one 20 s send timeout would end past the step's 35 s: nothing is started.
    expect(await bodyField(res, "meetingReminders")).toMatchObject({ planned: 1, emailed: 0, skipped: 1 });
    expect(sendEmailMock.mock.calls.some((c) => /^Recordatorio: /.test(String(c[0].subject)))).toBe(false);
  });

  it("N-P1 D10: the push step runs AFTER the reminder emails and the alarm; its time derates the sweep", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-08T01:30:00Z")); // Saturday 7 nov CDMX
    sendPushMock.mockImplementation(async (_ids: string[], category: string) => {
      // The step's sends run side by side: only «Sirves mañana» stands for the step's 5 s.
      if (category === "reminders") vi.setSystemTime(new Date(Date.now() + 5_000));
      return { sent: 0 };
    });
    operationalFetch.mockImplementation(async (query: string) => {
      if (isMeetingQuery(query)) return [MEETING];
      if (isPeopleQuery(query)) return [GALI];
      if (query.includes("notificationOutbox")) return { count: 0, oldest: null };
      if (query.includes("array::unique")) return ["m-tomorrow"];
      return [];
    });
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));

    // The push no longer opens the route: the meetings' step had its whole budget.
    expect(await bodyField(res, "meetingReminders")).toMatchObject({ planned: 1, emailed: 1 });
    const firstPush = sendPushMock.mock.invocationCallOrder[0];
    for (const order of sendEmailMock.mock.invocationCallOrder) expect(order).toBeLessThan(firstPush);
    expect(firstPush).toBeLessThan(sweepOutboxMock.mock.invocationCallOrder[0]);
    // 45 s minus the push step's 5 s.
    expect(sweepOutboxMock).toHaveBeenCalledWith({ sweepDeadlineMs: 40_000, routeDeadlineAt: expect.any(Number) });
    // N-N2: the meeting reminder that was emailed is pushed in the same step, as a Jóvenes reminder.
    expect(sendPushMock.mock.calls.some((c) => c[1] === "jovenesReminders" && (c[0] as string[]).includes(GALI._id))).toBe(true);
  });

  it("N-P1 D10: the push step is skipped, never killed, when the route has too little left", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-08T01:30:00Z"));
    operationalFetch.mockImplementation(async (query: string) => {
      if (query.includes("notificationOutbox")) {
        vi.setSystemTime(new Date("2026-11-08T01:30:57Z")); // the route has spent 57 s
        return { count: 0, oldest: null };
      }
      return [];
    });
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));
    expect(await bodyField(res, "push")).toMatchObject({ ran: false });
    expect(sendPushMock).not.toHaveBeenCalled();
  });
});

describe("the liveness alarm", () => {
  /** The query the alarm issued against the outbox. */
  function staleQuery(): string {
    const call = operationalFetch.mock.calls.find(
      (c) => typeof c[0] === "string" && c[0].includes("notificationOutbox"),
    );
    return String(call?.[0] ?? "");
  }

  it("reports the oldest entry in EITHER status", async () => {
    // A notice stuck mid-fan-out sits in `sending`; reporting only `pending`
    // would blind the alarm to exactly the failure that spams the team.
    serveReminderFetches({ count: 1, oldest: hoursAgo(1) });
    const GET = await remindersRoute();
    await GET(req({ authorization: `Bearer ${SECRET}` }));
    expect(staleQuery()).toContain('status in ["pending","sending"]');
  });

  it("emails super-admins when the outbox is stale", async () => {
    // console.error has no consumer: no log drain, no alerting on Hobby.
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    serveReminderFetches({ count: 4, oldest: hoursAgo(9) });
    const GET = await remindersRoute();
    await GET(req({ authorization: `Bearer ${SECRET}` }));
    expect(sendEmailMock).toHaveBeenCalled();
    expect(sendEmailMock.mock.calls[0][0]).toMatchObject({ to: "boss@example.org" });
    expect(error).toHaveBeenCalled();
    const logged = error.mock.calls.map((c) => String(c[0])).join(" ");
    expect(logged).toContain("notify_outbox_stale");
  });

  it("stays silent while the oldest entry is inside the window", async () => {
    serveReminderFetches({ count: 2, oldest: hoursAgo(1) });
    const GET = await remindersRoute();
    await GET(req({ authorization: `Bearer ${SECRET}` }));
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("stays silent on an empty outbox", async () => {
    serveReminderFetches({ count: 0, oldest: null });
    const GET = await remindersRoute();
    await GET(req({ authorization: `Bearer ${SECRET}` }));
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("honours NOTIFY_STALE_ALERT_HOURS", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    process.env.NOTIFY_STALE_ALERT_HOURS = "2";
    serveReminderFetches({ count: 1, oldest: hoursAgo(3) });
    const GET = await remindersRoute();
    await GET(req({ authorization: `Bearer ${SECRET}` }));
    expect(sendEmailMock).toHaveBeenCalled();
  });

  it("2026-12-23: a reminder step that fails is mailed to the super-admins, then pushed, before the sweep", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    delete process.env.SANITY_API_READ_TOKEN;                       // the Jóvenes step refuses to read
    serveReminderFetches({ count: 0, oldest: null });
    const order: string[] = [];
    sendEmailMock.mockImplementation(async (m: { subject: string }) => { order.push(m.subject); return { ok: true }; });
    sendPushMock.mockImplementation(async (_ids: string[], _category: string, p: { title: string }) => { order.push(p.title); return { sent: 0 }; });
    sweepOutboxMock.mockImplementation(async () => { order.push("sweep"); return { failed: 0, lost: 0, skipped: 0 }; });
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(200);
    expect(order).toEqual(["Alerta: fallaron recordatorios de hoy", "Fallaron recordatorios", "sweep"]);
    expect(await bodyField(res, "reminderAlarm")).toMatchObject({ alerted: true, lines: [expect.stringContaining("Recordatorios de Jóvenes")] });
  });

  it("measures the age as an INSTANT, not a calendar day", async () => {
    // 30 minutes before local midnight is a different calendar day from "now"
    // and must still read as 0.5 h old, well inside the window.
    vi.spyOn(console, "error").mockImplementation(() => {});
    serveReminderFetches({ count: 1, oldest: hoursAgo(0.5) });
    const GET = await remindersRoute();
    await GET(req({ authorization: `Bearer ${SECRET}` }));
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("MEASURES BEFORE THE SWEEP — a backlog this run drains still fires", async () => {
    // The regression this alarm is for: layer 1 is dead, notices queued all day,
    // every one past its 1 h ceiling — and then THIS request's own sweep sends
    // and DELETES them. A sweep-then-measure order reads an empty outbox, reports
    // idle, and leaves 24-hour-late mail permanently silent.
    //
    // So the sweep here really consumes the fixture the liveness query reads,
    // rather than being the inert no-op every other test uses. Under the wrong
    // order this expectation fails.
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const outbox: { count: number; oldest: string | null } = { count: 7, oldest: hoursAgo(11) };
    operationalFetch.mockImplementation(async (query: string) => {
      if (query.includes("notificationOutbox")) return { ...outbox };
      if (query.includes("super-admin") && query.endsWith("]._id")) return ["sa-1"];
      if (query.includes("super-admin")) return [{ _id: "sa-1", email: "boss@example.org" }];
      return [];
    });
    sweepOutboxMock.mockImplementation(async () => {
      outbox.count = 0;
      outbox.oldest = null;
      return { claimed: 7, emailed: 7, consumed: 7, deferred: 0, unserved: 0, repended: 0, lost: 0, failed: 0, skipped: 0 };
    });

    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));

    expect(sweepOutboxMock).toHaveBeenCalled();
    expect(sendEmailMock).toHaveBeenCalled();
    expect(error.mock.calls.map((c) => String(c[0])).join(" ")).toContain("notify_outbox_stale");
    expect((await res.json()).liveness).toMatchObject({ count: 7, alerted: true, crossed: true });
    // 2026-12-22: the stale alarm's push rides the one push step: after its email, before the sweep.
    const pushIndex = sendPushMock.mock.calls.findIndex((c) => (c[2] as { title: string }).title === "Los correos no están saliendo");
    expect(sendPushMock.mock.calls[pushIndex]?.slice(0, 2)).toEqual([["sa-1"], "proposals"]);
    const pushOrder = sendPushMock.mock.invocationCallOrder[pushIndex];
    expect(pushOrder).toBeGreaterThan(sendEmailMock.mock.invocationCallOrder[0]);
    expect(pushOrder).toBeLessThan(sweepOutboxMock.mock.invocationCallOrder[0]);
  });

  it("still runs when the sweep throws — the alarm is not suppressed by it", async () => {
    // Parts of the sweep run outside its internal try (the due-notices fetch,
    // `resolveRecipients`), so a GROQ or transport failure there propagates. An
    // unwrapped call would 500 the route on exactly the run where the pipeline is
    // broken in the way the alarm exists to report.
    vi.spyOn(console, "error").mockImplementation(() => {});
    serveReminderFetches({ count: 3, oldest: hoursAgo(9) });
    sweepOutboxMock.mockRejectedValue(new Error("groq down"));

    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));

    expect(res.status).toBe(200);
    expect(sendEmailMock).toHaveBeenCalled();
  });

  it("does not claim it alerted when a narrowed allowlist excludes every super-admin", async () => {
    // A narrowed EMAIL_ALLOWLIST is a supported configuration. The email IS the
    // mitigation here — no log drain, no alerting — so reaching nobody while
    // reporting `alerted: true` is the worst outcome available.
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    process.env.EMAIL_ALLOWLIST = "solo-frank@example.org";
    serveReminderFetches({ count: 4, oldest: hoursAgo(9) });

    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));

    expect(sendEmailMock).not.toHaveBeenCalled();
    const logged = error.mock.calls.map((c) => String(c[0])).join(" ");
    expect(logged).toContain("notify_outbox_stale_unreachable");
    expect(logged).toContain("not_allowlisted");
    expect((await res.json()).liveness).toMatchObject({ alerted: false });
  });

  it("does not claim it alerted when the super-admin has no email address", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    operationalFetch.mockImplementation(async (query: string) => {
      if (query.includes("notificationOutbox")) return { count: 2, oldest: hoursAgo(9) };
      if (query.includes("super-admin")) return [{ _id: "sa-1" }];
      return [];
    });

    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));

    expect(sendEmailMock).not.toHaveBeenCalled();
    expect(error.mock.calls.map((c) => String(c[0])).join(" ")).toContain("no_email_address");
    expect((await res.json()).liveness).toMatchObject({ alerted: false });
  });

  it("does not claim it alerted when every send fails", async () => {
    // The one super-admin provisioned by scripts/create-service-account.mjs
    // carries an undeliverable address, so this is the live shape of the problem.
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    sendEmailMock.mockResolvedValue({ ok: false, error: "no mailbox" });
    serveReminderFetches({ count: 4, oldest: hoursAgo(9) });

    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));

    expect(sendEmailMock).toHaveBeenCalled();
    const logged = error.mock.calls.map((c) => String(c[0])).join(" ");
    expect(logged).toContain("notify_outbox_stale_email_failed");
    expect(logged).toContain("all_sends_failed");
    expect((await res.json()).liveness).toMatchObject({ alerted: false });
  });

  it("reports alerted when the mail actually lands", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    serveReminderFetches({ count: 4, oldest: hoursAgo(9) });
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));
    expect((await res.json()).liveness).toMatchObject({ alerted: true });
  });

  it("never fails the cron when the alarm itself throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    operationalFetch.mockImplementation(async (query: string) => {
      if (query.includes("notificationOutbox")) throw new Error("outbox unreadable");
      return [];
    });
    const GET = await remindersRoute();
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(200);
  });
});

describe("aggregateFlushReports", () => {
  const round = (over: Record<string, number> = {}) => ({
    claimed: 0, emailed: 0, consumed: 0, deferred: 0,
    unserved: 0, repended: 0, lost: 0, failed: 0, skipped: 0,
    ...over,
  });

  it("SUMS the loss counters across rounds instead of taking the last", async () => {
    // The property the code comment defends and nothing tested: a wave throttled
    // in round 1 and a clean round 2 must not net out to zero. Taking `failed`
    // from the last round — the way `deferred` and `repended` are taken — would
    // report 0 here, the flush workflow would stay green, and eight destroyed
    // notifications would leave no trace anywhere.
    const { aggregateFlushReports } = await import("@/app/api/cron/flush-notifications/route");
    const out = aggregateFlushReports([
      round({ emailed: 2, failed: 3, skipped: 1, lost: 1, unserved: 4 }),
      round({ emailed: 5, failed: 0, skipped: 2, lost: 0, unserved: 0, deferred: 7, repended: 9 }),
    ]);
    expect(out.failed).toBe(3);
    expect(out.skipped).toBe(3);
    // The existing split, asserted alongside so a future edit cannot quietly move
    // a counter from one side to the other.
    expect(out.emailed).toBe(7);
    expect(out.lost).toBe(1);
    expect(out.unserved).toBe(4);
    expect(out.deferred).toBe(7);
    expect(out.repended).toBe(9);
    expect(out.rounds).toBe(2);
  });

  it("initialises the new counters on an empty drain", async () => {
    // `undefined` here would serialise as `"failed":null`, which the workflow's
    // numeric `sed` gate does not match — a silent fail-open on the one signal
    // this delivery added.
    const { aggregateFlushReports } = await import("@/app/api/cron/flush-notifications/route");
    const out = aggregateFlushReports([]);
    expect(out.failed).toBe(0);
    expect(out.skipped).toBe(0);
    expect(JSON.stringify(out)).toContain('"failed":0');
    expect(JSON.stringify(out)).toContain('"skipped":0');
  });

  it("never emits null for a counter, whatever the rounds carry", async () => {
    // A reducer-internal typo, which is what this row actually covers — the
    // helper below always supplies both fields, so it cannot reproduce a CALLER
    // passing the old shape. That regression (every mock returning the old
    // report, making `failed += r.failed` NaN and the route answer
    // `"failed":null`) is caught by the eleven updated fixtures plus the exact
    // `failed: 0` assertion on the drain body, where `null !== 0` fails.
    const { aggregateFlushReports } = await import("@/app/api/cron/flush-notifications/route");
    const out = aggregateFlushReports([round({ emailed: 1 })]);
    for (const [k, v] of Object.entries(out)) {
      expect(Number.isFinite(v), `${k} is ${v}`).toBe(true);
    }
  });
});
