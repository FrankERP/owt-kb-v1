import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// `push.ts` now consults the A3 §3 delivery firewall, which is `import
// "server-only"` guarded; neutralize the marker under vitest's node environment.
vi.mock("server-only", () => ({}));

const sendEachForMulticast = vi.fn();
const getMessagingMock = vi.fn(() => ({ sendEachForMulticast }));
vi.mock("../firebaseAdmin", () => ({
  getMessaging: () => getMessagingMock(),
}));
const fetchMock = vi.fn();
vi.mock("@/sanity/lib/serverClient", () => ({
  serverClient: { fetch: (...a: unknown[]) => fetchMock(...a) },
}));
const readPushDevices = vi.fn();
const prunePushDevices = vi.fn();
vi.mock("../appPushDeviceCommit", () => ({
  readPushDevices: (...a: unknown[]) => readPushDevices(...a),
  prunePushDevices: (...a: unknown[]) => prunePushDevices(...a),
}));
const readAppGrantsForPush = vi.fn();
vi.mock("@/app/appAuth/grantStore", () => ({
  APP_GRANT_LIFETIME_MS: 90 * 24 * 60 * 60 * 1000,
  readAppGrantsForPush: (...a: unknown[]) => readAppGrantsForPush(...a),
}));

// N-N1 D1: every send also keeps an aviso; the writer is mocked here (its own suite tests it).
const recordNotice = vi.fn();
vi.mock("../memberNoticeCommit", () => ({
  recordNotice: (...a: unknown[]) => recordNotice(...a),
}));

import { sendPush, sendTestPush, judgeNativeDevices, FCM_TIMEOUT_MS, NOTICE_RECORD_TIMEOUT_MS } from "../push";
import { memberFields } from "../memberPrivateGroq";
import type { AppGrant } from "@/app/appAuth/grantDocument";
import type { PushDevice } from "../appPushDeviceCommit";

const PROD = "https://owt-backstage.vercel.app";
const LOCAL = "http://localhost:3000";
const NOW = new Date("2026-12-09T20:00:00Z");

function device(over: Partial<PushDevice> = {}): PushDevice {
  return {
    _id: "appPushDevice.d1",
    _rev: "r1",
    member: "m1",
    grantId: "appAuthGrant.g1",
    origin: PROD,
    token: "n1",
    updatedAt: "2026-12-09T10:00:00Z",
    ...over,
  };
}
function grant(over: Partial<AppGrant> = {}): AppGrant {
  return {
    _id: "appAuthGrant.g1",
    _rev: "gr",
    sub: "m1",
    clientId: "backstage-ios",
    platform: "ios",
    origin: PROD,
    createdAt: "2026-12-01T00:00:00Z",
    lastRefreshAt: "2026-12-09T00:00:00Z",
    currentRefreshJti: "j",
    revoked: false,
    ...over,
  } as AppGrant;
}

/** Live native devices of one member (one live grant each): the only way a push reaches a phone. */
function liveDevices(tokens: string[], member = "m1"): void {
  const devices = tokens.map((token, i) =>
    device({ _id: `appPushDevice.${member}.${i}`, member, token, grantId: `appAuthGrant.${member}.${i}` }),
  );
  readPushDevices.mockResolvedValueOnce({ ok: true, devices });
  readAppGrantsForPush.mockResolvedValueOnce({
    ok: true,
    grants: new Map(devices.map((d) => [d.grantId, grant({ _id: d.grantId, sub: member })])),
  });
}

const savedEnv = { ...process.env };
beforeEach(() => {
  vi.useRealTimers();
  sendEachForMulticast.mockReset();
  getMessagingMock.mockClear();
  fetchMock.mockReset();
  readPushDevices.mockReset();
  readPushDevices.mockResolvedValue({ ok: true, devices: [] });
  prunePushDevices.mockReset();
  prunePushDevices.mockImplementation(async (d: unknown[]) => d.length);
  readAppGrantsForPush.mockReset();
  readAppGrantsForPush.mockResolvedValue({ ok: true, grants: new Map() });
  recordNotice.mockReset();
  recordNotice.mockResolvedValue({ recorded: true, id: "memberNotice.x" });
  process.env.FIREBASE_SERVICE_ACCOUNT = '{"project_id":"p"}';
  process.env.VERCEL_ENV = "production";
  delete process.env.SERVICE_READINESS_DELIVERY_MODE;
});
afterEach(() => {
  process.env = { ...savedEnv };
  vi.useRealTimers();
});

describe("sendPush — the member read, preferences and failures", () => {
  it("reads only the preferences and the disabled flag, through the hidden profile", async () => {
    fetchMock.mockResolvedValueOnce([]);
    await sendPush(["m1"], "assignments", { title: "x", body: "y", path: "/" });
    const query = String(fetchMock.mock.calls[0][0]);
    expect(query).toBe(`*[_type == "teamMembers" && _id in $ids]{ _id, ${memberFields(["notifPrefs", "disabled"])} }`);
    expect(query).not.toContain("deviceTokens");
  });

  it("skips members who opted out of the category", async () => {
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: { assignments: false } }]);
    const r = await sendPush(["m1"], "assignments", { title: "x", body: "y", path: "/" });
    expect(readPushDevices).not.toHaveBeenCalled();
    expect(sendEachForMulticast).not.toHaveBeenCalled();
    expect(r.sent).toBe(0);
  });

  it("sends to opted-in members' devices with the apns sound", async () => {
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: { assignments: true } }]);
    liveDevices(["t1", "t2"]);
    sendEachForMulticast.mockResolvedValueOnce({ responses: [{ success: true }, { success: true }] });
    const r = await sendPush(["m1"], "assignments", { title: "x", body: "y", path: "/" });
    expect(sendEachForMulticast).toHaveBeenCalledTimes(1);
    expect(sendEachForMulticast).toHaveBeenCalledWith({
      tokens: ["t1", "t2"],
      notification: { title: "x", body: "y" },
      data: { path: "/", ministry: "worship", kind: "assignments", title: "x" },
      apns: { payload: { aps: { sound: "default" } } },
      android: { priority: "high", notification: { channelId: "avisos" } },
    });
    expect(r.sent).toBe(2);
  });

  it("never throws on send failure", async () => {
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: {} }]);
    liveDevices(["t1"]);
    sendEachForMulticast.mockRejectedValueOnce(new Error("boom"));
    await expect(sendPush(["m1"], "assignments", { title: "x", body: "y", path: "/" })).resolves.toEqual(
      expect.objectContaining({ sent: 0 })
    );
  });

  it("never throws on a member read failure", async () => {
    fetchMock.mockRejectedValueOnce(new Error("sanity"));
    await expect(sendPush(["m1"], "assignments", { title: "x", body: "y", path: "/" })).resolves.toEqual({ sent: 0, pruned: 0 });
  });

  it("respects the setlist tri-state (off = skip, non-off = send)", async () => {
    fetchMock.mockResolvedValueOnce([
      { _id: "m1", notifPrefs: { setlist: "off" } },
      { _id: "m2", notifPrefs: { setlist: "assigned" } },
    ]);
    liveDevices(["t2"], "m2");
    sendEachForMulticast.mockResolvedValueOnce({ responses: [{ success: true }] });
    const r = await sendPush(["m1", "m2"], "setlist", { title: "x", body: "y", path: "/" });
    expect(readPushDevices).toHaveBeenCalledWith(["m2"]);
    expect(sendEachForMulticast).toHaveBeenCalledWith(expect.objectContaining({ tokens: ["t2"] }));
    expect(r.sent).toBe(1);
  });
});

describe("sendPush — native devices (N-P1 D5)", () => {
  it("sends a native device of an opted-in member whose grant is live", async () => {
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: {} }]);
    readPushDevices.mockResolvedValueOnce({ ok: true, devices: [device()] });
    readAppGrantsForPush.mockResolvedValueOnce({ ok: true, grants: new Map([["appAuthGrant.g1", grant()]]) });
    sendEachForMulticast.mockResolvedValueOnce({ responses: [{ success: true }] });
    const r = await sendPush(["m1"], "assignments", { title: "x", body: "y", path: "/me" });
    expect(readPushDevices).toHaveBeenCalledWith(["m1"]);
    expect(sendEachForMulticast).toHaveBeenCalledWith(expect.objectContaining({ tokens: ["n1"] }));
    expect(r).toEqual({ sent: 1, pruned: 0 });
  });

  it("a disabled member gets nothing", async () => {
    fetchMock.mockResolvedValueOnce([{ _id: "m1", disabled: true, notifPrefs: {} }]);
    const r = await sendPush(["m1"], "assignments", { title: "x", body: "y", path: "/" });
    expect(readPushDevices).not.toHaveBeenCalled();
    expect(sendEachForMulticast).not.toHaveBeenCalled();
    expect(r.sent).toBe(0);
  });

  it("a token on two live devices is sent once", async () => {
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: {} }]);
    readPushDevices.mockResolvedValueOnce({
      ok: true,
      devices: [device(), device({ _id: "appPushDevice.d2", grantId: "appAuthGrant.g2" })],
    });
    readAppGrantsForPush.mockResolvedValueOnce({
      ok: true,
      grants: new Map([
        ["appAuthGrant.g1", grant()],
        ["appAuthGrant.g2", grant({ _id: "appAuthGrant.g2" })],
      ]),
    });
    sendEachForMulticast.mockResolvedValueOnce({ responses: [{ success: true }] });
    await sendPush(["m1"], "assignments", { title: "x", body: "y", path: "/" });
    expect(sendEachForMulticast.mock.calls[0][0].tokens).toEqual(["n1"]);
  });

  it("a device whose grant is revoked is not sent and is pruned", async () => {
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: {} }]);
    readPushDevices.mockResolvedValueOnce({ ok: true, devices: [device()] });
    readAppGrantsForPush.mockResolvedValueOnce({ ok: true, grants: new Map([["appAuthGrant.g1", grant({ revoked: true })]]) });
    const r = await sendPush(["m1"], "assignments", { title: "x", body: "y", path: "/" });
    expect(sendEachForMulticast).not.toHaveBeenCalled();
    expect(prunePushDevices).toHaveBeenCalledWith([expect.objectContaining({ _id: "appPushDevice.d1" })]);
    expect(r.pruned).toBe(1);
  });

  it("a FAILED grant read skips every native device and prunes none", async () => {
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: {} }]);
    readPushDevices.mockResolvedValueOnce({ ok: true, devices: [device()] });
    readAppGrantsForPush.mockResolvedValueOnce({ ok: false });
    const r = await sendPush(["m1"], "assignments", { title: "x", body: "y", path: "/" });
    expect(sendEachForMulticast).not.toHaveBeenCalled();
    expect(prunePushDevices).not.toHaveBeenCalled();
    expect(r).toEqual({ sent: 0, pruned: 0 });
  });

  it("a failed device read sends nothing and reads no grant", async () => {
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: {} }]);
    readPushDevices.mockResolvedValueOnce({ ok: false });
    const r = await sendPush(["m1"], "assignments", { title: "x", body: "y", path: "/" });
    expect(r.sent).toBe(0);
    expect(sendEachForMulticast).not.toHaveBeenCalled();
    expect(readAppGrantsForPush).not.toHaveBeenCalled();
  });

  it("invalid-argument on a native token prunes nothing; not-registered prunes it", async () => {
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: {} }]);
    readPushDevices.mockResolvedValueOnce({
      ok: true,
      devices: [device(), device({ _id: "appPushDevice.d2", token: "n2", grantId: "appAuthGrant.g2" })],
    });
    readAppGrantsForPush.mockResolvedValueOnce({
      ok: true,
      grants: new Map([
        ["appAuthGrant.g1", grant()],
        ["appAuthGrant.g2", grant({ _id: "appAuthGrant.g2" })],
      ]),
    });
    sendEachForMulticast.mockResolvedValueOnce({
      responses: [
        { success: false, error: { code: "messaging/invalid-argument" } },
        { success: false, error: { code: "messaging/registration-token-not-registered" } },
      ],
    });
    const r = await sendPush(["m1"], "assignments", { title: "x", body: "y", path: "/" });
    expect(prunePushDevices).toHaveBeenCalledTimes(1);
    expect(prunePushDevices.mock.calls[0][0]).toEqual([expect.objectContaining({ _id: "appPushDevice.d2" })]);
    expect(r.pruned).toBe(1);
  });

  it("the fcm firewall block fires before the Preview return", async () => {
    process.env.SERVICE_READINESS_DELIVERY_MODE = "disabled";
    process.env.VERCEL_ENV = "preview";
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const r = await sendTestPush("m1");
    expect(r).toEqual({ ok: false, problem: "blocked" });
    info.mockRestore();
  });

  it("Preview sends nothing, reads nothing and never initializes Firebase", async () => {
    process.env.VERCEL_ENV = "preview";
    const r = await sendPush(["m1"], "assignments", { title: "x", body: "y", path: "/" });
    expect(r).toEqual({ sent: 0, pruned: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getMessagingMock).not.toHaveBeenCalled();
    expect(await sendTestPush("m1")).toEqual({ ok: false, problem: "not_production" });
  });

  it("chunks at 500", async () => {
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: {} }]);
    liveDevices(Array.from({ length: 501 }, (_, i) => `t${i}`));
    sendEachForMulticast.mockImplementation(async ({ tokens: t }: { tokens: string[] }) => ({
      responses: t.map(() => ({ success: true })),
    }));
    const r = await sendPush(["m1"], "assignments", { title: "x", body: "y", path: "/" });
    expect(sendEachForMulticast).toHaveBeenCalledTimes(2);
    expect(sendEachForMulticast.mock.calls[0][0].tokens).toHaveLength(500);
    expect(sendEachForMulticast.mock.calls[1][0].tokens).toHaveLength(1);
    expect(r.sent).toBe(501);
  });

  it("logs one line counting every failure code", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: {} }]);
    liveDevices(["a", "b", "c"]);
    sendEachForMulticast.mockResolvedValueOnce({
      responses: [
        { success: true },
        { success: false, error: { code: "messaging/third-party-auth-error" } },
        { success: false, error: { code: "messaging/third-party-auth-error" } },
      ],
    });
    await sendPush(["m1"], "setlist", { title: "x", body: "y", path: "/" });
    const lines = info.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith("[push]"));
    expect(lines).toEqual(["[push] setlist sent=1 failed=2 pruned=0 codes={messaging/third-party-auth-error: 2}"]);
    info.mockRestore();
  });

  it("a missing credential logs `not configured` and sends nothing", async () => {
    delete process.env.FIREBASE_SERVICE_ACCOUNT;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: {} }]);
    liveDevices(["t1"]);
    await sendPush(["m1"], "assignments", { title: "x", body: "y", path: "/" });
    expect(warn).toHaveBeenCalledWith("[push] not configured; 1 tokens not sent");
    expect(getMessagingMock).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("an FCM call past 10 s returns zero and prunes nothing", async () => {
    vi.useFakeTimers();
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: {} }]);
    liveDevices(["t1"]);
    sendEachForMulticast.mockReturnValueOnce(new Promise(() => {}));
    const p = sendPush(["m1"], "assignments", { title: "x", body: "y", path: "/" });
    await vi.advanceTimersByTimeAsync(FCM_TIMEOUT_MS + 10);
    expect(await p).toEqual({ sent: 0, pruned: 0 });
    expect(prunePushDevices).not.toHaveBeenCalled();
    expect(info.mock.calls.some((c) => String(c[0]).includes("timedOut=true"))).toBe(true);
    info.mockRestore();
  });
});

describe("sendPush — the aviso (N-N1 D1/D2)", () => {
  const payload = { title: "Setlist de la semana", body: "Ya están las canciones.", path: "/?service=r1" };

  it("records one aviso for exactly the ids passed, before the preference filter", async () => {
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: { setlist: "off" } }]);
    const r = await sendPush(["m1", "m2", "m1"], "setlist", payload);
    expect(sendEachForMulticast).not.toHaveBeenCalled(); // m1's setlist push is off
    expect(r).toEqual({ sent: 0, pruned: 0 });
    expect(recordNotice).toHaveBeenCalledTimes(1);
    expect(recordNotice).toHaveBeenCalledWith({
      recipients: ["m1", "m2", "m1"], // the writer deduplicates
      ministry: "worship",
      kind: "setlist",
      title: payload.title,
      body: payload.body,
      path: payload.path,
    });
  });

  it("N-N2: a Jóvenes category keeps a Jóvenes aviso, its switch filters the buzz, and the tap carries the ministry", async () => {
    fetchMock.mockResolvedValueOnce([
      { _id: "m1", notifPrefs: {} },
      { _id: "m2", notifPrefs: { jovenesAssigned: false } },
    ]);
    liveDevices(["t1"]);
    sendEachForMulticast.mockResolvedValueOnce({ responses: [{ success: true }] });
    await sendPush(["m1", "m2"], "jovenesAssigned", { title: "Te toca", body: "18:00", path: "/jovenes/reunion/x" });
    expect(recordNotice).toHaveBeenCalledWith(expect.objectContaining({ ministry: "jovenes", kind: "jovenesAssigned", recipients: ["m1", "m2"] }));
    expect(sendEachForMulticast).toHaveBeenCalledWith(expect.objectContaining({ data: { path: "/jovenes/reunion/x", ministry: "jovenes", kind: "jovenesAssigned", title: "Te toca" } }));
  });

  it.each([
    ["assignments", "avisos"],
    ["kidsAssigned", "avisos_kids"],
    ["jovenesReminders", "avisos_jovenes"],
  ] as const)("each ministry has its own Android channel (%s on %s)", async (category, channelId) => {
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: {} }]);
    liveDevices(["t1"]);
    sendEachForMulticast.mockResolvedValueOnce({ responses: [{ success: true }] });
    await sendPush(["m1"], category, payload);
    expect(sendEachForMulticast.mock.calls[0][0].android.notification.channelId).toBe(channelId);
  });

  it("the channel a phone without the new ones falls back to is the app's default one", () => {
    const manifest = readFileSync(join(process.cwd(), "native/android/app/src/main/AndroidManifest.xml"), "utf8");
    expect(manifest).toMatch(/default_notification_channel_id"\s+android:value="avisos"/);
  });

  it("records on Preview, where the push itself stops", async () => {
    process.env.VERCEL_ENV = "preview";
    await sendPush(["m1"], "assignments", payload);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(recordNotice).toHaveBeenCalledTimes(1);
  });

  it("starts the record in parallel with the delivery, not after it", async () => {
    let release!: (rows: unknown) => void;
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
    const p = sendPush(["m1"], "reminders", payload);
    await Promise.resolve();
    expect(recordNotice).toHaveBeenCalledTimes(1);
    release([]);
    await p;
  });

  it("silent: records and delivers nothing (no member read, no Firebase, no firewall line)", async () => {
    process.env.SERVICE_READINESS_DELIVERY_MODE = "disabled";
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const r = await sendPush(["m5"], "setlist", payload, { silent: true });
    expect(r).toEqual({ sent: 0, pruned: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getMessagingMock).not.toHaveBeenCalled();
    expect([...log.mock.calls, ...info.mock.calls].some((c) => String(c[0]).includes("delivery_blocked"))).toBe(false);
    expect(recordNotice).toHaveBeenCalledWith(expect.objectContaining({ recipients: ["m5"], kind: "setlist" }));
    log.mockRestore();
    info.mockRestore();
  });

  it("a record slower than its bound is abandoned and logged once; the push answer is unchanged", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    recordNotice.mockReturnValueOnce(new Promise(() => {}));
    fetchMock.mockResolvedValueOnce([]);
    const p = sendPush(["m1"], "assignments", payload);
    await vi.advanceTimersByTimeAsync(NOTICE_RECORD_TIMEOUT_MS + 10);
    expect(await p).toEqual({ sent: 0, pruned: 0 });
    expect(warn.mock.calls.filter((c) => c[0] === "[notice] record failed reason=timeout")).toHaveLength(1);
    expect(NOTICE_RECORD_TIMEOUT_MS).toBe(1500);
    warn.mockRestore();
  });

  it("a record that rejects never makes sendPush throw or lose the delivery", async () => {
    recordNotice.mockRejectedValueOnce(new Error("boom"));
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: {} }]);
    liveDevices(["t1"]);
    sendEachForMulticast.mockResolvedValueOnce({ responses: [{ success: true }] });
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await expect(sendPush(["m1"], "assignments", payload)).resolves.toEqual({ sent: 1, pruned: 0 });
    info.mockRestore();
  });

  it("the test push is never recorded", async () => {
    readPushDevices.mockResolvedValueOnce({ ok: true, devices: [] });
    await sendTestPush("m1");
    expect(recordNotice).not.toHaveBeenCalled();
  });
});

describe("sendTestPush (D4/D5.7)", () => {
  it("sends only to the caller's own native devices and ignores preferences", async () => {
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: { assignments: false, setlist: "off" } }]);
    readPushDevices.mockResolvedValueOnce({ ok: true, devices: [device()] });
    readAppGrantsForPush.mockResolvedValueOnce({ ok: true, grants: new Map([["appAuthGrant.g1", grant()]]) });
    sendEachForMulticast.mockResolvedValueOnce({ responses: [{ success: true }] });
    const r = await sendTestPush("m1");
    expect(fetchMock.mock.calls[0][1]).toEqual({ ids: ["m1"] });
    expect(sendEachForMulticast.mock.calls[0][0]).toEqual(
      expect.objectContaining({ tokens: ["n1"], notification: { title: "Prueba", body: "Así te llegarán los avisos de tus servicios." }, data: { path: "/me", ministry: "worship", title: "Prueba" } }),
    );
    // It is about nothing in particular, so it names no part to land on.
    expect(sendEachForMulticast.mock.calls[0][0].data).not.toHaveProperty("kind");
    expect(r).toEqual({ ok: true, sent: 1, failures: {} });
  });

  it("answers no_device when the caller has no live native device", async () => {
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: {} }]);
    expect(await sendTestPush("m1")).toEqual({ ok: false, problem: "no_device" });
    expect(sendEachForMulticast).not.toHaveBeenCalled();
  });

  it("answers not_configured without the credential", async () => {
    delete process.env.FIREBASE_SERVICE_ACCOUNT;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: {} }]);
    readPushDevices.mockResolvedValueOnce({ ok: true, devices: [device()] });
    readAppGrantsForPush.mockResolvedValueOnce({ ok: true, grants: new Map([["appAuthGrant.g1", grant()]]) });
    expect(await sendTestPush("m1")).toEqual({ ok: false, problem: "not_configured" });
  });

  it("reports FCM codes as failures", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce([{ _id: "m1", notifPrefs: {} }]);
    readPushDevices.mockResolvedValueOnce({ ok: true, devices: [device()] });
    readAppGrantsForPush.mockResolvedValueOnce({ ok: true, grants: new Map([["appAuthGrant.g1", grant()]]) });
    sendEachForMulticast.mockResolvedValueOnce({ responses: [{ success: false, error: { code: "messaging/mismatched-credential" } }] });
    expect(await sendTestPush("m1")).toEqual({ ok: true, sent: 0, failures: { "messaging/mismatched-credential": 1 } });
  });
});

describe("judgeNativeDevices (D5.3)", () => {
  const live = new Map([["appAuthGrant.g1", grant()]]);
  it("sends a live grant of this origin belonging to the device's member", () => {
    expect(judgeNativeDevices({ devices: [device()], grants: live, origin: PROD, now: NOW }).send).toHaveLength(1);
  });
  it("skips and prunes a revoked, lapsed or other-member grant of THIS origin", () => {
    for (const g of [
      grant({ revoked: true }),
      grant({ lastRefreshAt: null, createdAt: "2026-08-01T00:00:00Z" }),
      grant({ lastRefreshAt: "2026-08-01T00:00:00Z" }),
      grant({ sub: "m2" }),
    ]) {
      const j = judgeNativeDevices({ devices: [device()], grants: new Map([[g._id, g]]), origin: PROD, now: NOW });
      expect(j.send).toHaveLength(0);
      expect(j.prune).toHaveLength(1);
    }
  });
  it("an other-origin grant, live or not, is skipped and NOT pruned", () => {
    for (const g of [grant({ origin: LOCAL }), grant({ origin: LOCAL, revoked: true })]) {
      const j = judgeNativeDevices({ devices: [device()], grants: new Map([[g._id, g]]), origin: PROD, now: NOW });
      expect(j).toEqual({ send: [], skip: [device()], prune: [] });
    }
  });
  it("an absent grant prunes only a same-origin device older than 10 minutes", () => {
    const none = new Map<string, AppGrant>();
    const old = device({ updatedAt: "2026-12-09T19:00:00Z" });
    const fresh = device({ updatedAt: "2026-12-09T19:55:00Z" });
    const other = device({ updatedAt: "2026-12-09T19:00:00Z", origin: LOCAL });
    expect(judgeNativeDevices({ devices: [old], grants: none, origin: PROD, now: NOW }).prune).toHaveLength(1);
    expect(judgeNativeDevices({ devices: [fresh], grants: none, origin: PROD, now: NOW }).prune).toHaveLength(0);
    expect(judgeNativeDevices({ devices: [other], grants: none, origin: PROD, now: NOW }).prune).toHaveLength(0);
  });
  it("a null canonical origin skips natives and prunes none", () => {
    expect(judgeNativeDevices({ devices: [device()], grants: live, origin: null, now: NOW })).toEqual({
      send: [],
      skip: [device()],
      prune: [],
    });
  });
});
