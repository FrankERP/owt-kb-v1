import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/serverClient", () => ({ writeClient: {}, serverClient: {} }));

import {
  MAX_DEVICES_PER_MEMBER,
  prunePushDevices,
  pushDeviceId,
  readPushDevices,
  registerPushDevice,
  unregisterPushDevice,
  type DeviceClient,
  type DevicePatch,
} from "../appPushDeviceCommit";

type Op = [string, ...unknown[]];

function fakeClient(rows: unknown, opts: { commitError?: unknown; fetchError?: unknown } = {}) {
  const commits: Op[][] = [];
  const client: DeviceClient = {
    fetch: vi.fn(async () => {
      if (opts.fetchError) throw opts.fetchError;
      return rows;
    }),
    transaction() {
      const ops: Op[] = [];
      const tx = {
        createOrReplace(doc: Record<string, unknown>) {
          ops.push(["createOrReplace", doc]);
          return tx;
        },
        delete(id: string) {
          ops.push(["delete", id]);
          return tx;
        },
        patch(id: string, fn: (p: DevicePatch) => DevicePatch) {
          const rec: Record<string, unknown> = {};
          const p: DevicePatch = {
            ifRevisionId(rev: string) {
              rec.ifRevisionId = rev;
              return p;
            },
            set(attrs: Record<string, unknown>) {
              rec.set = attrs;
              return p;
            },
          };
          fn(p);
          ops.push(["patch", id, rec]);
          return tx;
        },
        async commit() {
          if (opts.commitError) throw opts.commitError;
          commits.push(ops);
          return {};
        },
      };
      return tx;
    },
  };
  return { client, commits };
}

const NOW = new Date("2026-12-09T20:00:00Z");
const PROD = "https://owt-backstage.vercel.app";
const LOCAL = "http://localhost:3000";
const conflict = { statusCode: 409, details: { type: "mutationError", items: [{ error: { type: "documentRevisionIDDoesNotMatchError" } }] } };

beforeEach(() => {
  process.env.SANITY_WRITE_TOKEN = "sk";
});

describe("registerPushDevice (D3.1)", () => {
  it("creates the token's device with the session's member, grant and origin", async () => {
    const { client, commits } = fakeClient([]);
    const r = await registerPushDevice({ memberId: "m1", grantId: "g1", origin: PROD, token: "tok", now: NOW }, client);
    expect(r).toEqual({ ok: true });
    expect(commits).toEqual([
      [
        [
          "createOrReplace",
          {
            _id: pushDeviceId("tok"),
            _type: "appPushDevice",
            member: "m1",
            grantId: "g1",
            origin: PROD,
            platform: "ios",
            token: "tok",
            createdAt: NOW.toISOString(),
            updatedAt: NOW.toISOString(),
          },
        ],
      ],
    ]);
  });

  it("stores an Android phone's platform", async () => {
    const { client, commits } = fakeClient([]);
    await registerPushDevice({ memberId: "m1", grantId: "g1", origin: PROD, token: "tok", platform: "android", now: NOW }, client);
    expect(commits[0][0][1]).toMatchObject({ platform: "android", token: "tok" });
  });

  it("claims a token registered by another member", async () => {
    const { client, commits } = fakeClient([{ _id: pushDeviceId("tok"), member: "m2", grantId: "gX", origin: PROD, createdAt: "2026-01-01T00:00:00Z" }]);
    await registerPushDevice({ memberId: "m1", grantId: "g1", origin: PROD, token: "tok", now: NOW }, client);
    const doc = commits[0][0][1] as Record<string, unknown>;
    expect(doc.member).toBe("m1");
    expect(doc.createdAt).toBe(NOW.toISOString());
    expect(commits[0]).toHaveLength(1);
  });

  it("replaces the same grant's older token", async () => {
    const { client, commits } = fakeClient([{ _id: "appPushDevice.old", member: "m1", grantId: "g1", origin: PROD }]);
    await registerPushDevice({ memberId: "m1", grantId: "g1", origin: PROD, token: "tok", now: NOW }, client);
    expect(commits[0].slice(1)).toEqual([["delete", "appPushDevice.old"]]);
  });

  it("caps a member at 10 devices of this origin and never deletes another origin's device", async () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({
      _id: `appPushDevice.p${i}`,
      member: "m1",
      grantId: `gp${i}`,
      origin: PROD,
      updatedAt: `2026-12-0${(i % 9) + 1}T00:00:${String(i).padStart(2, "0")}Z`,
    }));
    rows.push({ _id: "appPushDevice.local", member: "m1", grantId: "gl", origin: LOCAL, updatedAt: "2020-01-01T00:00:00Z" });
    const { client, commits } = fakeClient(rows);
    await registerPushDevice({ memberId: "m1", grantId: "g1", origin: PROD, token: "tok", now: NOW }, client);
    const deleted = commits[0].filter((o) => o[0] === "delete").map((o) => o[1]);
    expect(deleted).toHaveLength(12 - (MAX_DEVICES_PER_MEMBER - 1));
    expect(deleted).not.toContain("appPushDevice.local");
  });

  it("the same-grant replacement never deletes another origin's device by member", async () => {
    const { client, commits } = fakeClient([{ _id: "appPushDevice.x", member: "m1", grantId: "gOther", origin: LOCAL }]);
    await registerPushDevice({ memberId: "m1", grantId: "g1", origin: PROD, token: "tok", now: NOW }, client);
    expect(commits[0]).toHaveLength(1);
  });

  it("a failed transaction answers not ok", async () => {
    const { client, commits } = fakeClient([], { commitError: new Error("down") });
    const r = await registerPushDevice({ memberId: "m1", grantId: "g1", origin: PROD, token: "tok", now: NOW }, client);
    expect(r.ok).toBe(false);
    expect(commits).toEqual([]);
  });

  it("refuses without the write token", async () => {
    delete process.env.SANITY_WRITE_TOKEN;
    const { client } = fakeClient([]);
    expect((await registerPushDevice({ memberId: "m1", grantId: "g1", origin: PROD, token: "tok" }, client)).ok).toBe(false);
  });
});

describe("unregisterPushDevice (D3)", () => {
  it("deletes the caller's own device, pinned to its revision", async () => {
    const { client, commits } = fakeClient({ _id: pushDeviceId("tok"), _rev: "r7", member: "m1" });
    expect(await unregisterPushDevice({ memberId: "m1", token: "tok", now: NOW }, client)).toEqual({ ok: true });
    expect(commits[0]).toEqual([
      ["patch", pushDeviceId("tok"), { ifRevisionId: "r7", set: { updatedAt: NOW.toISOString() } }],
      ["delete", pushDeviceId("tok")],
    ]);
  });

  it("refuses to delete another member's device (success, nothing deleted)", async () => {
    const { client, commits } = fakeClient({ _id: pushDeviceId("tok"), _rev: "r7", member: "m2" });
    expect(await unregisterPushDevice({ memberId: "m1", token: "tok" }, client)).toEqual({ ok: true });
    expect(commits).toEqual([]);
  });

  it("a missing device is success", async () => {
    const { client, commits } = fakeClient(null);
    expect(await unregisterPushDevice({ memberId: "m1", token: "tok" }, client)).toEqual({ ok: true });
    expect(commits).toEqual([]);
  });

  it("a claim between read and commit fails the pinned transaction: success, nothing deleted", async () => {
    const { client, commits } = fakeClient({ _id: pushDeviceId("tok"), _rev: "r7", member: "m1" }, { commitError: conflict });
    expect(await unregisterPushDevice({ memberId: "m1", token: "tok" }, client)).toEqual({ ok: true });
    expect(commits).toEqual([]);
  });
});

describe("prunePushDevices (A3)", () => {
  it("deletes each device pinned to the revision read at send time", async () => {
    const { client, commits } = fakeClient(null);
    expect(await prunePushDevices([{ _id: "appPushDevice.a", _rev: "r1" }], client)).toBe(1);
    expect(commits[0][0]).toEqual(["patch", "appPushDevice.a", expect.objectContaining({ ifRevisionId: "r1" })]);
  });
  it("never touches an id outside the type's prefix", async () => {
    const { client, commits } = fakeClient(null);
    expect(await prunePushDevices([{ _id: "teamMembers.x", _rev: "r1" }], client)).toBe(0);
    expect(commits).toEqual([]);
  });
});

describe("readPushDevices (D5.1)", () => {
  it("without the token answers not ok (fail closed)", async () => {
    delete process.env.SANITY_WRITE_TOKEN;
    const { client } = fakeClient([]);
    expect(await readPushDevices(["m1"], client)).toEqual({ ok: false });
  });
  it("a throw answers not ok", async () => {
    const { client } = fakeClient([], { fetchError: new Error("x") });
    expect(await readPushDevices(["m1"], client)).toEqual({ ok: false });
  });
  it("drops malformed rows and rows whose id does not match the token", async () => {
    const good = { _id: pushDeviceId("tok"), _rev: "r", member: "m1", grantId: "g", origin: PROD, token: "tok", updatedAt: null };
    const forged = { ...good, _id: pushDeviceId("other") };
    const { client } = fakeClient([good, forged, { _id: "x" }]);
    expect(await readPushDevices(["m1"], client)).toEqual({ ok: true, devices: [good] });
  });
});
