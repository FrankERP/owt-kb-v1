import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/app/utils/appPushDeviceCommit", () => ({
  PUSH_TOKEN_RE: /^[A-Za-z0-9_:.-]{1,4096}$/,
  registerPushDevice: vi.fn(),
  unregisterPushDevice: vi.fn(),
}));
vi.mock("@/app/utils/push", () => ({ sendTestPush: vi.fn() }));

import { registerDevice, testPush, unregisterDevice, type PushDoorDeps } from "../pushDeviceDoor";
import type { AppSession } from "@/app/appAuth/requireAppSession";

const session = { sanityId: "m1", grantId: "appAuthGrant.g", origin: "https://owt-backstage.vercel.app", platform: "ios" } as unknown as AppSession;

function deps(over: Partial<PushDoorDeps> = {}): PushDoorDeps {
  return {
    register: vi.fn(async () => ({ ok: true as const })),
    unregister: vi.fn(async () => ({ ok: true as const })),
    test: vi.fn(async () => ({ ok: true as const, sent: 1, failures: {} })),
    ...over,
  };
}
function req(body: unknown) {
  return new Request("https://owt-backstage.vercel.app/api/app/v1/me/push-device", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("push-device doors (D4)", () => {
  it("registers with the SESSION's member, grant and origin", async () => {
    const d = deps();
    const res = await registerDevice(session, req({ token: "abc:DEF_1-2.3" }), d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(d.register).toHaveBeenCalledWith({ memberId: "m1", grantId: "appAuthGrant.g", origin: "https://owt-backstage.vercel.app", token: "abc:DEF_1-2.3" });
  });

  it("400 on bad bodies", async () => {
    for (const body of ["{", { token: "" }, { token: 'a"b' }, { token: "a", member: "m2" }, {}]) {
      const d = deps();
      const res = await registerDevice(session, req(body), d);
      expect(res.status).toBe(400);
      expect(d.register).not.toHaveBeenCalled();
    }
  });

  it("503 on a writer failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await registerDevice(session, req({ token: "t" }), deps({ register: vi.fn(async () => ({ ok: false as const, cause: 1 })) }));
    expect(res.status).toBe(503);
    const res2 = await unregisterDevice(session, req({ token: "t" }), deps({ unregister: vi.fn(async () => ({ ok: false as const, cause: 1 })) }));
    expect(res2.status).toBe(503);
  });

  it("unregisters with the session's member only", async () => {
    const d = deps();
    await unregisterDevice(session, req({ token: "t" }), d);
    expect(d.unregister).toHaveBeenCalledWith({ memberId: "m1", token: "t" });
  });

  it("the test door passes the caller's id and maps the answer", async () => {
    const d = deps({ test: vi.fn(async () => ({ ok: false as const, problem: "no_device" as const })) });
    const res = await testPush(session, d);
    expect(d.test).toHaveBeenCalledWith("m1");
    expect(await res.json()).toEqual({ ok: false, problem: "no_device" });
  });
});
