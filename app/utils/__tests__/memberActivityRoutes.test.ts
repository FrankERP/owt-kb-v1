// MA1 route guards (spec D3, D4, D6, D8): who may record, who is recorded, and what a refused call writes
// (nothing). The writer and the access read are fakes; the routes and the gate are real.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  activeSession: null as unknown,
  worshipSession: null as unknown,
  managerSession: null as unknown,
  access: { active: true, role: "member", ministries: ["worship"], managesMinistries: [], ministryRoles: [] } as Record<string, unknown>,
  record: vi.fn(async () => "written"),
  // The notice's read was removed with the card (2026-12-15); kept as a spy so a test can prove nothing reads.
  noticeShown: vi.fn(async () => true),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/app/utils/authGuards", () => ({
  requireActiveSession: async () => h.activeSession,
  requireMinistryMember: async () => h.worshipSession,
  requireActiveManager: async () => h.managerSession,
}));
vi.mock("@/app/utils/memberAccess", () => ({ getMemberAccess: async () => h.access }));
vi.mock("@/app/utils/memberActivityCommit", () => ({
  recordMemberActivity: h.record,
  readActivityNoticeShown: h.noticeShown,
}));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: vi.fn() } }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() } }));

import { POST as serviceView } from "@/app/api/activity/service-view/route";
import { GET as noticeGet, POST as noticePost } from "@/app/api/me/activity-notice/route";
import { GET as adminViews } from "@/app/api/admin/service-views/route";
import { recordWebActivityIfWorship } from "@/app/utils/memberActivityGate";
import { appRecordActivity } from "@/app/utils/memberActivityDoor";
import type { AppSession } from "@/app/appAuth/requireAppSession";

const session = (over: Record<string, unknown> = {}) => ({ user: { sanityId: "m-1", role: "member", ...over } });
const post = (body: unknown) =>
  new Request("http://x/api/activity/service-view", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });

beforeEach(() => {
  h.activeSession = session();
  h.worshipSession = session();
  h.managerSession = session({ role: "admin" });
  h.access = { active: true, role: "member", ministries: ["worship"], managesMinistries: [], ministryRoles: [] };
  h.record.mockClear();
  h.noticeShown.mockClear();
});

describe("POST /api/activity/service-view", () => {
  it("401 without a session, 403 for a non-worship member, 400 on a bad body; none writes", async () => {
    h.activeSession = null;
    expect((await serviceView(post({ roleId: "r1" }))).status).toBe(401);
    h.activeSession = session();
    h.worshipSession = null;
    expect((await serviceView(post({ roleId: "r1" }))).status).toBe(403);
    h.worshipSession = session();
    expect((await serviceView(post({ roleId: "r 1" }))).status).toBe(400);
    expect((await serviceView(post({ roleId: "r1", extra: 1 }))).status).toBe(400);
    expect((await serviceView(post("not json"))).status).toBe(400);
    expect(h.record).not.toHaveBeenCalled();
  });

  it("records the session's own member on the web, and answers 204", async () => {
    const res = await serviceView(post({ roleId: "r1" }));
    expect(res.status).toBe(204);
    expect(h.record).toHaveBeenCalledWith("m-1", { opened: "r1", surface: "web" });
  });

  it("an impersonated session answers 204 and records nothing", async () => {
    h.worshipSession = session({ isImpersonating: true });
    expect((await serviceView(post({ roleId: "r1" }))).status).toBe(204);
    expect(h.record).not.toHaveBeenCalled();
  });
});

describe("the gate", () => {
  it("skips a Kids-only member (availability stays theirs, nothing recorded)", async () => {
    h.access = { active: true, role: "member", ministries: ["kids"], managesMinistries: [], ministryRoles: [] };
    expect(await recordWebActivityIfWorship(session() as never, { availabilityChanged: true })).toBe("skipped");
    expect(h.record).not.toHaveBeenCalled();
  });

  it("records a super-admin outside worship (super-admins span every ministry)", async () => {
    h.access = { active: true, role: "super-admin", ministries: ["kids"], managesMinistries: [], ministryRoles: [] };
    expect(await recordWebActivityIfWorship(session() as never)).toBe("written");
  });

  it("never throws when the access read fails", async () => {
    h.access = null as never;
    expect(await recordWebActivityIfWorship(session() as never)).toBe("failed");
  });
});

describe("/api/me/activity-notice", () => {
  it("an impersonated session neither reads nor dismisses for the target", async () => {
    h.worshipSession = session({ isImpersonating: true });
    expect(await (await noticeGet(new Request("http://x/api/me/activity-notice"))).json()).toEqual({ show: false });
    expect(await (await noticePost(new Request("http://x/api/me/activity-notice", { method: "POST" }))).json()).toEqual({ ok: true });
    expect(h.noticeShown).not.toHaveBeenCalled();
    expect(h.record).not.toHaveBeenCalled();
  });

  it("GET always answers show false now that the card is gone (2026-12-15), and reads nothing", async () => {
    expect(await (await noticeGet(new Request("http://x/api/me/activity-notice?version=2"))).json()).toEqual({ show: false });
    expect(await (await noticeGet(new Request("http://x/api/me/activity-notice"))).json()).toEqual({ show: false });
    expect((await noticeGet(new Request("http://x/api/me/activity-notice?version=9"))).status).toBe(400);
    expect(h.noticeShown).not.toHaveBeenCalled();
  });

  it("403 for a non-worship member", async () => {
    h.worshipSession = null;
    expect((await noticeGet(new Request("http://x/api/me/activity-notice"))).status).toBe(403);
    expect((await noticePost(new Request("http://x/api/me/activity-notice", { method: "POST" }))).status).toBe(403);
  });

  it("the dismissal answers 503 when it did not save", async () => {
    h.record.mockResolvedValueOnce("failed" as never);
    expect((await noticePost(new Request("http://x/api/me/activity-notice", { method: "POST" }))).status).toBe(503);
  });
});

describe("the app's activity door", () => {
  const appSession = { sanityId: "m-1" } as AppSession;
  it("refuses a body with anything but `opened`, writing nothing", async () => {
    const res = await appRecordActivity(appSession, new Request("http://x", { method: "POST", body: JSON.stringify({ member: "m-2" }) }), {
      record: h.record as never,
    });
    expect(res.status).toBe(400);
    expect(h.record).not.toHaveBeenCalled();
  });
  it("an empty body is the day ping", async () => {
    const res = await appRecordActivity(appSession, new Request("http://x", { method: "POST" }), { record: h.record as never });
    expect(res.status).toBe(204);
    expect(h.record).toHaveBeenCalledWith("m-1", { surface: "app" });
  });
});

describe("GET /api/admin/service-views", () => {
  it("refuses a content-editor and a bad id list", async () => {
    h.managerSession = session({ role: "content-editor" });
    expect((await adminViews(new Request("http://x/api/admin/service-views?ids=r1"))).status).toBe(403);
    h.managerSession = session({ role: "admin" });
    expect((await adminViews(new Request("http://x/api/admin/service-views?ids="))).status).toBe(400);
    expect((await adminViews(new Request("http://x/api/admin/service-views?ids=a%22%5D"))).status).toBe(400);
  });
  it("fails closed without the read token", async () => {
    const saved = process.env.SANITY_API_READ_TOKEN;
    delete process.env.SANITY_API_READ_TOKEN;
    try {
      const res = await adminViews(new Request("http://x/api/admin/service-views?ids=r1"));
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "activity_unavailable" });
    } finally {
      if (saved !== undefined) process.env.SANITY_API_READ_TOKEN = saved;
    }
  });
});
