// `POST /api/cron/member-private-migration` (plan 2026-12-16-member-private-data §7): the bearer, the
// production-only rule, the body refusals and the wiring of the real clients, here pointed at the fake
// Content Lake. The modes themselves are covered in `app/utils/__tests__/memberPrivateMigration.test.ts`.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

const lake = vi.hoisted(() => ({ ref: null as null | import("../../utils/__tests__/__fixtures__/fakeLake").FakeLake }));
vi.mock("@/sanity/lib/operationalClient", async () => {
  const { createFakeLake } = await import("../../utils/__tests__/__fixtures__/fakeLake");
  lake.ref = lake.ref ?? createFakeLake();
  return { operationalClient: lake.ref.readClient, rawIntegrityClient: lake.ref.readClient };
});
vi.mock("@/sanity/lib/serverClient", async () => {
  const { createFakeLake } = await import("../../utils/__tests__/__fixtures__/fakeLake");
  lake.ref = lake.ref ?? createFakeLake();
  return { serverClient: lake.ref.readClient, writeClient: lake.ref.writeClient };
});
vi.mock("@/sanity/env", () => ({ projectId: "proj1", dataset: "production", apiVersion: "2024-07-23" }));
vi.mock("@/app/utils/memberPhotoCommit", () => ({
  prepareMemberPhoto: async () => ({ key: "k".repeat(22), sha256: "a".repeat(64), data: "AAAA", contentType: "image/jpeg" }),
}));

import * as route from "@/app/api/cron/member-private-migration/route";

const SECRET = "cron-secret-fixture-value";
const URL = "https://owt-backstage.vercel.app/api/cron/member-private-migration";

function req(body: unknown, auth: string | null = `Bearer ${SECRET}`, url = URL): NextRequest {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (auth !== null) headers.authorization = auth;
  return new Request(url, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) }) as unknown as NextRequest;
}

const ENV_KEYS = ["CRON_SECRET", "VERCEL_ENV", "MEMBER_PHOTO_URL_SECRET"] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  process.env.CRON_SECRET = SECRET;
  process.env.VERCEL_ENV = "production";
  process.env.MEMBER_PHOTO_URL_SECRET = "m".repeat(40);
  lake.ref!.reset("public");
  lake.ref!.put({ _id: "member-dev-verify", member_name: "Verificador Botfixture", email: "verify.bot@example.test" });
  lake.ref!.put({ _id: "3f2a9c1e-7b44-4d0e-9a51-0c6f2e8d7a11", member_name: "Anel Fixturez", email: "anel.fixturez@example.test" });
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("member private migration route", () => {
  it("declares maxDuration 60 and answers POST", () => {
    expect(route.maxDuration).toBe(60);
    expect(typeof route.POST).toBe("function");
    expect((route as Record<string, unknown>).GET).toBeUndefined();
  });

  it.each([
    ["no header", null],
    ["a wrong bearer", "Bearer nope"],
    ["the secret without the scheme", SECRET],
    ["an empty bearer", "Bearer "],
  ])("answers 401 to %s", async (_label, auth) => {
    const res = await route.POST(req({ mode: "plan" }, auth));
    expect(res.status).toBe(401);
    expect(lake.ref!.writes).toEqual([]);
  });

  it("does not take the secret from the query string", async () => {
    const res = await route.POST(req({ mode: "plan" }, null, `${URL}?secret=${SECRET}`));
    expect(res.status).toBe(401);
  });

  it("fails closed when CRON_SECRET is not configured", async () => {
    delete process.env.CRON_SECRET;
    expect((await route.POST(req({ mode: "plan" }, "Bearer undefined"))).status).toBe(401);
    expect((await route.POST(req({ mode: "plan" }, "Bearer "))).status).toBe(401);
  });

  it.each([["preview"], ["development"], [undefined]])("refuses VERCEL_ENV=%s with 403 before reading the body", async (env) => {
    if (env === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = env;
    const res = await route.POST(req("not json at all"));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ ok: false, error: "production_only" });
  });

  it("answers 400 to a body that is not JSON or not valid", async () => {
    expect((await route.POST(req("{"))).status).toBe(400);
    const bad = await route.POST(req({ mode: "copy", pick: "member-dev-verify" }));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ ok: false, error: "bad_pick" });
    expect((await route.POST(req({ mode: "copy", pick: "everyone", memberId: "x" }))).status).toBe(400);
  });

  it("wires the checks: selfcheck and a writecheck dry run answer 200 on the moved bot, writing nothing", async () => {
    // The checks module itself is covered in `app/utils/__tests__/memberPrivateChecks.test.ts`.
    const refused = await route.POST(req({ mode: "selfcheck", pick: "synthetic" }));
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ ok: false, mode: "selfcheck", refused: "group_not_moved" });
    const baseline = await route.POST(req({ mode: "selfcheck", pick: "synthetic", baseline: true }));
    expect(baseline.status).toBe(200);
    expect(await baseline.json()).toMatchObject({ mode: "selfcheck", baseline: true, pageMembers: 1, last: true });
    const dry = await route.POST(req({ mode: "writecheck", pick: "synthetic" }));
    expect(dry.status).toBe(409);
    expect(lake.ref!.writes).toEqual([]);
  });

  it("runs plan and a copy dry run against the wired clients, writing nothing", async () => {
    const plan = await route.POST(req({ mode: "plan" }));
    expect(plan.status).toBe(200);
    expect(await plan.json()).toMatchObject({ ok: true, mode: "plan", membersTotal: 2, notMoved: 2 });
    const dry = await route.POST(req({ mode: "copy", pick: "synthetic" }));
    expect(await dry.json()).toMatchObject({ ok: true, wouldMove: 1, moved: 0 });
    expect(lake.ref!.writes).toEqual([]);
    const text = JSON.stringify(await (await route.POST(req({ mode: "copy", pick: "everyone", apply: true }))).json());
    expect(text).not.toContain("Anel Fixturez");
    expect(text).not.toContain("3f2a9c1e");
    expect(lake.ref!.docs.has("memberPrivate.3f2a9c1e-7b44-4d0e-9a51-0c6f2e8d7a11")).toBe(true);
  });

  it("answers 500 with no detail when a read fails", async () => {
    const spy = vi.spyOn(lake.ref!.readClient, "fetch").mockRejectedValueOnce(new Error("boom memberPrivate.3f2a9c1e"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await route.POST(req({ mode: "plan" }));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("3f2a9c1e");
    expect(JSON.stringify(err.mock.calls)).not.toContain("3f2a9c1e");
    spy.mockRestore();
    err.mockRestore();
  });

  it("checks the bearer in constant time over equal-length digests", () => {
    expect(route.bearerMatches(`Bearer ${SECRET}`, SECRET)).toBe(true);
    expect(route.bearerMatches(`Bearer ${SECRET}x`, SECRET)).toBe(false);
    expect(route.bearerMatches(`Bearer ${SECRET}`, undefined)).toBe(false);
    expect(route.bearerMatches(null, SECRET)).toBe(false);
  });
});
