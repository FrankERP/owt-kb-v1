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
      leadPushTargets: [{ title: "Te toca dirigir", path: "/me/propose/role-1", memberIds: ["m-lead"] }],
      routeStarted: Date.now(),
    });
    expect(out).toMatchObject({ ran: true, tomorrow: 2, leads: 1 });
    expect(operationalFetch.mock.calls[0][1]).toEqual({ day: "2026-12-10" });
    expect(sendPushMock.mock.calls.map((c) => [c[0], (c[2] as { title: string }).title])).toEqual([
      [["m-lead"], "Te toca dirigir"],
      [["m-1", "m-2"], "Recordatorio de servicio"],
    ]);
    expect(sendPushMock.mock.calls[1][2]).toMatchObject({ body: "Sirves mañana, jueves 10 dic. ¡Prepárate!" });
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

  it("2026-12-22: the stale alarm's push rides the step, to the super-admins, category proposals", async () => {
    const payload = { title: "Los correos no están saliendo", body: "Hay 3 avisos sin enviar; el más antiguo lleva 7 h esperando.", path: "/admin" };
    const out = await runReminderPushStep({
      day: "2026-12-10",
      leadPushTargets: [],
      alarm: { payloads: [payload], readRecipients: async () => ["sa-1"] },
      routeStarted: Date.now(),
    });
    expect(out).toMatchObject({ ran: true, alarm: true });
    expect(sendPushMock.mock.calls.find((c) => c[1] === "proposals")).toEqual([["sa-1"], "proposals", payload]);
  });

  it("no alarm: no alarm push and no alarm field", async () => {
    const out = await runReminderPushStep({ day: "2026-12-10", leadPushTargets: [], alarm: null, routeStarted: Date.now() });
    expect(out).not.toHaveProperty("alarm");
    expect(sendPushMock.mock.calls.some((c) => c[1] === "proposals")).toBe(false);
  });

  it("a failed alarm audience read is caught and the other pushes still go", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await runReminderPushStep({
      day: "2026-12-10",
      leadPushTargets: [{ title: "Te toca dirigir", path: "/me/propose/role-1", memberIds: ["m-lead"] }],
      alarm: { payloads: [{ title: "t", body: "b", path: "/admin" }], readRecipients: async () => { throw new Error("down"); } },
      routeStarted: Date.now(),
    });
    expect(out).toMatchObject({ ran: true, alarm: true });
    expect(sendPushMock.mock.calls.some((c) => c[1] === "proposals")).toBe(false);
    expect(sendPushMock.mock.calls.some((c) => c[1] === "reminders")).toBe(true);
    expect(error.mock.calls.map((c) => String(c[0])).join(" ")).toContain("notify_alarm_push_failed");
  });

  it("a late step skips the alarm push too, and says so", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const read = vi.fn(async () => ["sa-1"]);
    const out = await runReminderPushStep({
      day: "2026-12-10",
      leadPushTargets: [],
      alarm: { payloads: [{ title: "t", body: "b", path: "/admin" }], readRecipients: read },
      routeStarted: Date.now() - 57_000,
    });
    expect(out).toMatchObject({ ran: false, alarm: false });
    expect(read).not.toHaveBeenCalled();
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
      leadPushTargets: [{ title: "Te toca dirigir", path: "/me/propose/role-1", memberIds: ["m-lead"] }],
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
