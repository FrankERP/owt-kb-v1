import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// `assignmentEmail` reaches `sanity/env`, which asserts on real project vars this
// suite has no reason to carry. Stubbed rather than set, so the test declares its
// own independence from the deployment's configuration.
vi.mock("@/sanity/env", () => ({
  apiVersion: "2024-07-23",
  dataset: "test",
  projectId: "test",
}));

const operationalFetch = vi.fn();
const sendEmailMock = vi.fn();

vi.mock("@/sanity/lib/operationalClient", () => ({
  operationalClient: { fetch: (...a: unknown[]) => operationalFetch(...a) },
  rawIntegrityClient: { fetch: vi.fn() },
}));
vi.mock("@/app/utils/email", () => ({
  sendEmail: (...a: unknown[]) => sendEmailMock(...a),
}));
const sendPushMock = vi.fn();
vi.mock("@/app/utils/push", () => ({
  sendPush: (...a: unknown[]) => sendPushMock(...a),
}));

import type { SweepReport } from "../outboxSweep";
import {
  ALARM_PUSH_QUERY,
  alarmPushBound,
  destroyedAlarmPushPayload,
  reminderAlarmPushPayload,
  reminderFailureLines,
  reportReminderFailures,
  reportDestroyedMail,
  reportOutboxLiveness,
  sendAlarmPush,
  staleAlarmPushPayload,
} from "../outboxLiveness";

const SUPER_ADMIN = [{ _id: "m1", email: "owner@example.com" }];

/** A clean report; each test names only the counters it is about. */
const report = (over: Partial<SweepReport> = {}): SweepReport => ({
  claimed: 0,
  emailed: 0,
  consumed: 0,
  deferred: 0,
  unserved: 0,
  repended: 0,
  lost: 0,
  failed: 0,
  skipped: 0,
  ...over,
});

const htmlOf = (call: number = 0) => sendEmailMock.mock.calls[call][0].html as string;

beforeEach(() => {
  vi.restoreAllMocks();
  operationalFetch.mockReset();
  sendEmailMock.mockReset();
  sendPushMock.mockReset();
  sendPushMock.mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
  process.env.EMAIL_ALLOWLIST = "*";
  delete process.env.EMAIL_REDIRECT_TO;
  operationalFetch.mockResolvedValue(SUPER_ADMIN);
  sendEmailMock.mockResolvedValue({ ok: true });
});

describe("the daily reminders' alarm (2026-12-23)", () => {
  const quiet = [
    { label: "«Te toca dirigir»", report: { ran: false } },                                      // not a Sunday
    { label: "«Sirves mañana»", report: { services: 0, planned: 0, emailed: 0, failed: 0, skipped: 0 } },   // nobody serves
    { label: "Recordatorios de Jóvenes", report: { ran: true, planned: 2, emailed: 2, failed: 0, skipped: 0 } },
  ];

  it("an ordinary day says nothing, reads nothing and mails nobody", async () => {
    expect(reminderFailureLines(quiet)).toEqual([]);
    expect(await reportReminderFailures(quiet, { routeStarted: Date.now() })).toEqual({ lines: [], alerted: false, elapsedMs: 0 });
    expect(operationalFetch).not.toHaveBeenCalled();
    expect(reminderAlarmPushPayload([])).toBeNull();
  });

  it("names each step that lost something, and mails the super-admins; the push waits for the push step", async () => {
    const steps = [
      { label: "«Te toca dirigir»", report: { error: "lead_reminder_failed" } },
      { label: "«Sirves mañana»", report: { planned: 9, failed: 1, skipped: 3 } },
      { label: "Recordatorios de Jóvenes", report: { failed: 0, skipped: 0, classesError: "failed" as const } },
    ];
    const r = await reportReminderFailures(steps, { routeStarted: Date.now() });
    expect(r.alerted).toBe(true);
    expect(r.lines).toEqual([
      "«Te toca dirigir»: falló antes de terminar, así que puede que nadie lo haya recibido.",
      "«Sirves mañana»: 1 correo no salió; 3 correos se quedaron sin enviar por falta de tiempo.",
      "Recordatorios de Jóvenes: los de las clases de los grupos no se pudieron revisar completos.",
    ]);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(htmlOf()).toContain("no se vuelven a mandar solos");
    expect(sendPushMock).not.toHaveBeenCalled();
    expect(reminderAlarmPushPayload(r.lines)?.body).toBe("3 recordatorios de las 7 pm fallaron. No se vuelven a mandar: avísale tú al equipo.");
    expect(reminderAlarmPushPayload([r.lines[1]])?.body).toContain("1 correo no salió");
  });

  it("late in the route the email is skipped, but the push still has its words", async () => {
    const r = await reportReminderFailures([{ label: "«Sirves mañana»", report: { failed: 2 } }], { routeStarted: Date.now() - 48_000 });
    expect(r).toMatchObject({ alerted: false, elapsedMs: 0 });
    expect(r.lines).toHaveLength(1);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("a hung email is dropped at the bound; a failed read never throws", async () => {
    vi.useFakeTimers();
    try {
      sendEmailMock.mockReturnValue(new Promise(() => {}));
      const pending = reportReminderFailures([{ label: "x", report: { failed: 1 } }], { routeStarted: Date.now() - 40_000 });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await pending).toMatchObject({ alerted: false, elapsedMs: 10_000 });
    } finally {
      vi.useRealTimers();
    }
    operationalFetch.mockRejectedValue(new Error("down"));
    expect((await reportReminderFailures([{ label: "x", report: { failed: 1 } }], { routeStarted: Date.now() })).alerted).toBe(false);
  });
});

describe("reportDestroyedMail", () => {
  it("stays quiet when the sweep destroyed nothing", async () => {
    const r = await reportDestroyedMail(report({ emailed: 5, consumed: 2 }), "El barrido diario");
    expect(r).toEqual({ destroyed: 0, alerted: false, crossed: false });
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it("alerts a super-admin when a send failed", async () => {
    const r = await reportDestroyedMail(report({ failed: 2 }), "El barrido diario");
    expect(r).toEqual({ destroyed: 2, alerted: true, crossed: true });
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    expect(sendEmailMock.mock.calls[0][0].to).toBe("owner@example.com");
  });

  // `skipped` is the class the first version of this alarm missed entirely. A
  // recipient with no usable address, or one a narrowed EMAIL_ALLOWLIST excludes,
  // is discharged WITHOUT AN ATTEMPT and never retried — destroyed just as surely
  // as a refused send. It COUNTS, so the loss is visible...
  it("counts skipped recipients, which are discharged without any attempt", async () => {
    const r = await reportDestroyedMail(report({ skipped: 4 }), "El barrido diario");
    expect(r.destroyed).toBe(4);
  });

  // ...but it does NOT wake anyone on its own. A member whose `email` is empty is
  // a permanent skipped producer, and layer 1 already decided this exact question
  // in the other direction it could have gone: `skipped` warns, it does not go
  // red. Mailing here would put a chronic data condition on the one channel that
  // is the whole mitigation, every single day, until it stopped being read.
  it("does not email on skipped alone — layer 1's threshold, deliberately", async () => {
    const r = await reportDestroyedMail(report({ skipped: 4 }), "El barrido diario");
    expect(r.alerted).toBe(false);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  // Same reasoning, the other half of layer 1's rule: red starts at two, because
  // one undeliverable address recurs on every sweep carrying a notice for them.
  it("does not email on a single failed send", async () => {
    const r = await reportDestroyedMail(report({ failed: 1 }), "El barrido diario");
    expect(r).toEqual({ destroyed: 1, alerted: false, crossed: false });
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  // Not triggering is not the same as not reporting: once the mail goes out for a
  // reason that DID clear the bar, the skipped recipients ride along in it.
  it("reports skipped in the body when the mail goes out for another reason", async () => {
    await reportDestroyedMail(report({ failed: 2, skipped: 3 }), "El barrido diario");
    expect(htmlOf()).toContain("no tenían dirección utilizable");
  });

  it("sums all three destroyed classes", async () => {
    const r = await reportDestroyedMail(report({ failed: 1, lost: 3, skipped: 2 }), "El barrido diario");
    expect(r.destroyed).toBe(6);
  });

  // The three classes send you to different places, so the mail names each one
  // it actually saw and stays silent about the others.
  it("names only the classes it saw", async () => {
    await reportDestroyedMail(report({ failed: 2 }), "El barrido diario");
    expect(htmlOf()).toContain("no los aceptó");
    expect(htmlOf()).not.toContain("antes de intentarse");
    expect(htmlOf()).not.toContain("dirección utilizable");

    sendEmailMock.mockClear();
    await reportDestroyedMail(report({ failed: 1, lost: 1, skipped: 1 }), "El barrido diario");
    expect(htmlOf()).toContain("no los aceptó");
    expect(htmlOf()).toContain("dirección utilizable");
    expect(htmlOf()).toContain("antes de intentarse");
  });

  // Hobby keeps ~1 h of runtime logs and the API refuses older windows, which is
  // why the 2026-08-28 sweep could not be audited after the fact. The mail has to
  // say that, or it points the reader at evidence that will be gone.
  it("tells the reader the logs expire within the hour", async () => {
    await reportDestroyedMail(report({ failed: 2, skipped: 1 }), "El barrido diario");
    expect(htmlOf()).toContain("dentro de la hora siguiente");
    expect(htmlOf()).toContain("notify_sweep_recipient_skipped");
  });

  // More than one layer sends this mail now, and the body tells the reader to
  // search the logs within the hour. Naming the wrong sweep spends that hour on
  // the wrong window — the exact failure the alarm exists to prevent.
  it("names the sweep that destroyed the mail, not a fixed one", async () => {
    await reportDestroyedMail(report({ failed: 2 }), "Un barrido tras una edición");
    expect(htmlOf()).toContain("Un barrido tras una edición");
    expect(htmlOf()).not.toContain("barrido diario");
  });

  // The `lost` class has NO per-recipient log — the budget records counts, not
  // ids — so promising ids for it would send the reader hunting a one-hour
  // window for lines that were never written.
  it("does not promise member ids for a loss the logs cannot identify", async () => {
    await reportDestroyedMail(report({ lost: 3 }), "El barrido diario");
    expect(htmlOf()).toContain("no se pueden identificar");
    expect(htmlOf()).not.toContain("notify_sweep_send_failed");
  });

  // `alerted` follows the MAILBOX, not the attempt — the same rule the stale
  // alarm uses. A run that logged loudly and reached nobody has not alerted.
  it("reports alerted:false when every send fails", async () => {
    sendEmailMock.mockResolvedValue({ ok: false, error: "boom" });
    const r = await reportDestroyedMail(report({ failed: 3 }), "El barrido diario");
    expect(r).toEqual({ destroyed: 3, alerted: false, crossed: true });
  });

  it("reports alerted:false when there is no super-admin to reach", async () => {
    operationalFetch.mockResolvedValue([]);
    const r = await reportDestroyedMail(report({ failed: 3 }), "El barrido diario");
    expect(r).toEqual({ destroyed: 3, alerted: false, crossed: true });
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  // The daily cron must never fail because its alarm could not run — and the
  // count it already measured survives the failure, because reporting "nothing
  // was destroyed" about a run that destroyed mail is worse than the failure.
  it("never throws, and keeps the count it had already measured", async () => {
    operationalFetch.mockRejectedValue(new Error("groq down"));
    await expect(reportDestroyedMail(report({ failed: 2 }), "El barrido diario")).resolves.toEqual({
      destroyed: 2,
      alerted: false,
      crossed: true,
    });
  });

  // The route passes `{error}` when the sweep threw. That is not destroyed mail,
  // and the `in` narrowing — not a cast — is what keeps it from being read as 0.
  it("treats a sweep that threw as nothing destroyed", async () => {
    const r = await reportDestroyedMail({ error: "sweep_failed" }, "El barrido diario");
    expect(r).toEqual({ destroyed: 0, alerted: false, crossed: false });
    expect(sendEmailMock).not.toHaveBeenCalled();
  });
});


// 2026-12-22: the two alarms were the last Alabanza moments that only mailed. Each
// now also pushes to the ACTIVE super-admins, after its email, category `proposals`.
describe("the alarm's push", () => {
  /** The email's read answers SUPER_ADMIN (rows); the push's read answers ids. */
  const routeReads = (pushIds: string[] = ["m1"]) =>
    operationalFetch.mockImplementation(async (query: string) =>
      query === ALARM_PUSH_QUERY ? pushIds : SUPER_ADMIN,
    );

  it("pushes the destroyed-mail alarm after its email, to the active super-admins", async () => {
    routeReads(["m1", "m9"]);
    const order: string[] = [];
    sendEmailMock.mockImplementation(async () => (order.push("email"), { ok: true }));
    sendPushMock.mockImplementation(async () => void order.push("push"));
    const r = await reportDestroyedMail(report({ failed: 2 }), "Un barrido tras una edición", {
      pushDeadlineAt: Date.now() + 50_000,
    });
    expect(r).toEqual({ destroyed: 2, alerted: true, crossed: true });
    expect(order).toEqual(["email", "push"]);
    expect(sendPushMock).toHaveBeenCalledWith(["m1", "m9"], "proposals", {
      title: "Se perdieron correos",
      body: "Un barrido tras una edición no entregó 2 correos y no se van a reintentar. Revisa los logs de Vercel antes de una hora.",
      path: "/admin",
    });
  });

  it("does not push without a deadline (a caller that never opted in)", async () => {
    routeReads();
    await reportDestroyedMail(report({ failed: 3 }), "El barrido diario");
    expect(sendPushMock).not.toHaveBeenCalled();
  });

  it("does not push under the mail threshold", async () => {
    routeReads();
    await reportDestroyedMail(report({ failed: 1, skipped: 4 }), "El barrido diario", { pushDeadlineAt: Date.now() + 50_000 });
    expect(sendPushMock).not.toHaveBeenCalled();
  });

  it("still pushes when the email's read threw: the push is the second channel", async () => {
    operationalFetch.mockImplementation(async (query: string) => {
      if (query === ALARM_PUSH_QUERY) return ["m1"];
      throw new Error("email read down");
    });
    const r = await reportDestroyedMail(report({ lost: 1 }), "El barrido diario", { pushDeadlineAt: Date.now() + 50_000 });
    expect(r).toEqual({ destroyed: 1, alerted: false, crossed: true });
    expect(sendPushMock).toHaveBeenCalledTimes(1);
  });

  it("skips the push when less than 2 s of the route is left", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    routeReads();
    await reportDestroyedMail(report({ failed: 2 }), "El barrido diario", { pushDeadlineAt: Date.now() + 1_000 });
    expect(sendPushMock).not.toHaveBeenCalled();
  });

  it("the audience is active super-admins, never a system account", () => {
    expect(ALARM_PUSH_QUERY).toContain(`== "super-admin"`);
    expect(ALARM_PUSH_QUERY).toContain(`!= true`);
    expect(ALARM_PUSH_QUERY).toContain(`service-account-`);
    expect(ALARM_PUSH_QUERY).toContain(`member-dev-verify`);
  });

  it("alarmPushBound: min(8 s, deadline − now), null under 2 s", () => {
    expect(alarmPushBound(100_000, 0)).toBe(8_000);
    expect(alarmPushBound(5_000, 0)).toBe(5_000);
    expect(alarmPushBound(1_999, 0)).toBeNull();
  });

  it("sendAlarmPush never throws, and returns at its bound", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.useFakeTimers();
    try {
      const hung = sendAlarmPush(destroyedAlarmPushPayload({ destroyed: 2, source: "El barrido diario" }), 3_000, {
        readRecipients: async () => ["m1"],
        push: () => new Promise(() => {}),
      });
      await vi.advanceTimersByTimeAsync(3_000);
      await expect(hung).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
    await expect(
      sendAlarmPush(destroyedAlarmPushPayload({ destroyed: 1, source: "El barrido diario" }), 3_000, {
        readRecipients: async () => {
          throw new Error("down");
        },
        push: async () => undefined,
      }),
    ).resolves.toBeUndefined();
  });

  it("the stale alarm reports crossed, and its push says how many and how old", async () => {
    const now = new Date("2026-12-22T12:00:00Z");
    operationalFetch.mockImplementation(async (query: string) =>
      query.includes("notificationOutbox") ? { count: 3, oldest: "2026-12-22T04:30:00Z" } : SUPER_ADMIN,
    );
    const r = await reportOutboxLiveness(now);
    expect(r).toMatchObject({ count: 3, alerted: true, crossed: true });
    expect(staleAlarmPushPayload(r)).toEqual({
      title: "Los correos no están saliendo",
      body: "Hay 3 avisos sin enviar; el más antiguo lleva 7.5 h esperando.",
      path: "/admin",
    });
    expect(staleAlarmPushPayload({ count: 1, oldestHours: 6, crossed: true })?.body).toBe(
      "Hay 1 aviso sin enviar; el más antiguo lleva 6 h esperando.",
    );
    // The stale alarm never pushes itself: the cron's one push step does (D10).
    expect(sendPushMock).not.toHaveBeenCalled();
  });

  it("the stale alarm: no push under the threshold, and crossed survives a failed email", async () => {
    const now = new Date("2026-12-22T12:00:00Z");
    operationalFetch.mockImplementation(async (query: string) =>
      query.includes("notificationOutbox") ? { count: 2, oldest: "2026-12-22T11:00:00Z" } : SUPER_ADMIN,
    );
    const quiet = await reportOutboxLiveness(now);
    expect(quiet.crossed).toBe(false);
    expect(staleAlarmPushPayload(quiet)).toBeNull();

    operationalFetch.mockImplementation(async (query: string) => {
      if (query.includes("notificationOutbox")) return { count: 2, oldest: "2026-12-21T11:00:00Z" };
      throw new Error("email read down");
    });
    const failed = await reportOutboxLiveness(now);
    expect(failed).toMatchObject({ count: 2, oldestHours: 25, alerted: false, crossed: true });
    expect(staleAlarmPushPayload(failed)?.body).toBe("Hay 2 avisos sin enviar; el más antiguo lleva 25 h esperando.");
  });
});
