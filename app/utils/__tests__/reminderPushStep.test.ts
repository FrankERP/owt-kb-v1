// N-P1 D10: the daily cron's one push step, bounded and never throwing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const sendPushMock = vi.fn();
vi.mock("@/app/utils/push", () => ({ sendPush: (...a: unknown[]) => sendPushMock(...a) }));
const operationalFetch = vi.fn();
vi.mock("@/sanity/lib/operationalClient", () => ({
  operationalClient: { fetch: (...a: unknown[]) => operationalFetch(...a) },
}));

import { reminderPushBound, runReminderPushStep } from "@/app/utils/reminderPushStep";

beforeEach(() => {
  vi.clearAllMocks();
  sendPushMock.mockResolvedValue({ sent: 0, pruned: 0 });
  operationalFetch.mockResolvedValue(["m-1", "m-2"]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("reminderPushBound", () => {
  it("min(8 s, 58 s − spent), null under 2 s", () => {
    expect(reminderPushBound(0)).toBe(8_000);
    expect(reminderPushBound(52_000)).toBe(6_000);
    expect(reminderPushBound(56_000)).toBe(2_000);
    expect(reminderPushBound(56_001)).toBeNull();
  });
});

describe("runReminderPushStep", () => {
  it("«Sirves mañana» to tomorrow's people and the leads' pushes, together", async () => {
    const out = await runReminderPushStep({
      day: "2026-12-10",
      leadPushTargets: [{ title: "Te toca dirigir", memberIds: ["m-lead"] }],
      routeStarted: Date.now(),
    });
    expect(out).toMatchObject({ ran: true, tomorrow: 2, leads: 1 });
    expect(operationalFetch.mock.calls[0][1]).toEqual({ day: "2026-12-10" });
    expect(sendPushMock.mock.calls.map((c) => [c[0], (c[2] as { title: string }).title])).toEqual([
      [["m-lead"], "Te toca dirigir"],
      [["m-1", "m-2"], "Recordatorio de servicio"],
    ]);
  });

  it("N-N2: the Jóvenes reminders' pushes go in the same step, one call per distinct payload", async () => {
    const remind = { category: "jovenesReminders" as const, title: "Recordatorio: falta llenar Oración — sábado 2 de enero", body: "Abre la reunión para llenar lo que falta.", path: "/jovenes/reunion/t1" };
    const out = await runReminderPushStep({
      day: "2026-12-10",
      leadPushTargets: [],
      jovenesPushes: [
        { memberId: "j-1", ...remind },
        { memberId: "j-2", ...remind },
        { memberId: "j-3", category: "jovenesReminders", title: "Falta una semana para tu clase — domingo 3 de enero", body: "11:00", path: "/jovenes/reunion/t2" },
      ],
      routeStarted: Date.now(),
    });
    expect(out).toMatchObject({ ran: true, jovenes: 3 });
    const jovenes = sendPushMock.mock.calls.filter((c) => c[1] === "jovenesReminders");
    expect(jovenes.map((c) => c[0])).toEqual([["j-1", "j-2"], ["j-3"]]);
    expect(jovenes[0][2]).toEqual({ title: remind.title, body: remind.body, path: remind.path });
  });

  it("a hung FCM call returns at the bound, never past it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers();
    sendPushMock.mockImplementation(() => new Promise(() => {}));
    const done = runReminderPushStep({ day: "2026-12-10", leadPushTargets: [], routeStarted: Date.now() });
    await vi.advanceTimersByTimeAsync(8_000);
    await expect(done).resolves.toMatchObject({ ran: true, timedOut: true });
  });

  it("a failed read still sends the leads' pushes and never throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    operationalFetch.mockRejectedValueOnce(new Error("sanity down"));
    sendPushMock.mockRejectedValueOnce(new Error("fcm down"));
    const out = await runReminderPushStep({
      day: "2026-12-10",
      leadPushTargets: [{ title: "Te toca dirigir", memberIds: ["m-lead"] }],
      routeStarted: Date.now(),
    });
    expect(out).toMatchObject({ ran: true, tomorrow: 0, leads: 1 });
  });

  it("skipped, and logged, when the route has under 2 s left for it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await runReminderPushStep({ day: "2026-12-10", leadPushTargets: [], routeStarted: Date.now() - 57_000 });
    expect(out).toEqual({ ran: false, tomorrow: 0, leads: 0, jovenes: 0, elapsedMs: 0 });
    expect(operationalFetch).not.toHaveBeenCalled();
    expect(sendPushMock).not.toHaveBeenCalled();
  });
});
