// The nightly backup's route and the two health routes (ADR-0098, ADR-0100).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ projectId: "p1", dataset: "production", apiVersion: "2024-07-23" }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() }, rawIntegrityClient: { fetch: vi.fn() } }));
vi.mock("@/sanity/lib/serverClient", () => ({ writeClient: {}, serverClient: {} }));
vi.mock("@/app/utils/opsAlert", () => ({ alertSuperAdmins: vi.fn() }));

import { handleSanityBackup, type BackupRouteDeps } from "@/app/api/cron/sanity-backup/route";
import { createHealth } from "@/app/api/health/route";
import { atMostEvery, handleBackupHealth } from "@/app/api/health/backup/route";
import { BackupError, type BackupReport } from "@/app/utils/sanityBackup";
import { middlewareRuns } from "@/app/utils/routeMatcher";

const REPORT: BackupReport = {
  ok: true, file: "f", documents: 1, missingReferences: 0, gzipBytes: 1, ms: 1,
  housekeeping: { images: { total: 0, copied: 0, pending: 0, failed: 0 }, kept: 1, pruned: 0, storedBytes: 1, nearLimit: false },
};
const call = (auth?: string) => new Request("https://x/api/cron/sanity-backup", { headers: auth ? { authorization: auth } : {} });
function deps(over: Partial<BackupRouteDeps> = {}) {
  return { configured: () => true, run: vi.fn(async () => REPORT), alert: vi.fn(async () => true), ...over };
}

describe("GET /api/cron/sanity-backup", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("refuses without the secret, and outside production", async () => {
    const d = deps();
    expect((await handleSanityBackup(call(), d)).status).toBe(401);
    expect((await handleSanityBackup(call("Bearer no"), d)).status).toBe(401);
    vi.stubEnv("VERCEL_ENV", "preview");
    expect((await handleSanityBackup(call("Bearer s3cret"), d)).status).toBe(403);
    expect(d.run).not.toHaveBeenCalled();
  });
  it("a good night mails nobody", async () => {
    const d = deps();
    const res = await handleSanityBackup(call("Bearer s3cret"), d);
    expect(res.status).toBe(200);
    expect(d.alert).not.toHaveBeenCalled();
  });
  it.each([
    ["a failed copy", { run: async () => { throw new BackupError("copy_differs"); } }, "copy_differs"],
    ["an unknown failure, without its text", { run: async () => { throw new Error("token abc"); } }, "internal"],
    ["a store nobody connected", { configured: () => false }, "no_store"],
  ])("mails about %s and answers 500", async (_n, over, reason) => {
    const d = deps(over as Partial<BackupRouteDeps>);
    const res = await handleSanityBackup(call("Bearer s3cret"), d);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ ok: false, error: reason });
    expect(d.alert).toHaveBeenCalledTimes(1);
  });
  it("a failure nobody could be told about becomes a logged error, which is retried", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const fail = async (): Promise<BackupReport> => { throw new BackupError("no_store"); };
    await handleSanityBackup(call("Bearer s3cret"), deps({ run: fail }));
    expect(err).not.toHaveBeenCalled();
    await handleSanityBackup(call("Bearer s3cret"), deps({ run: fail, alert: vi.fn(async () => false) }));
    expect(err).toHaveBeenCalledTimes(1);
  });
  it("warns before the free space runs out", async () => {
    const d = deps({ run: async () => ({ ...REPORT, housekeeping: { ...REPORT.housekeeping!, nearLimit: true } }) });
    expect((await handleSanityBackup(call("Bearer s3cret"), d)).status).toBe(200);
    expect(d.alert).toHaveBeenCalledWith(expect.objectContaining({ event: "sanity_backup_near_limit" }));
  });
  it("a good copy whose clean-up failed is a logged error, not a failed night", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const d = deps({ run: async () => ({ ...REPORT, housekeeping: null }) });
    expect((await handleSanityBackup(call("Bearer s3cret"), d)).status).toBe(200);
    expect(d.alert).not.toHaveBeenCalled();
    expect(err).toHaveBeenCalledTimes(1);
  });
});

describe("vercel.json", () => {
  it("runs each cron at most once a day, which is all Hobby deploys", () => {
    const { crons } = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] };
    expect(crons.map((c) => c.path)).toContain("/api/cron/sanity-backup");
    for (const c of crons) expect(c.schedule).toMatch(/^\d{1,2} \d{1,2} \* \* \*$/);
  });
});

describe("GET /api/health", () => {
  it("says yes, or a 503 when the database fails or the token sees nothing", async () => {
    const yes = await createHealth(async () => 1)();
    expect([yes.status, await yes.json()]).toEqual([200, { ok: true }]);
    expect((await createHealth(async () => 0)()).status).toBe(503);
    const no = await createHealth(async () => { throw new Error("secret detail"); })();
    expect([no.status, await no.json()]).toEqual([503, { ok: false, failed: "database" }]);
  });
  it("asks Sanity once for many callers", async () => {
    let t = 0;
    const probe = vi.fn(async () => 1);
    const health = createHealth(probe, () => t);
    await Promise.all([health(), health(), health()]);
    expect(probe).toHaveBeenCalledTimes(1);
    t = 20_000;
    await health();
    expect(probe).toHaveBeenCalledTimes(2);
  });
  it("is reachable without a session, and only it", () => {
    expect(middlewareRuns("/api/health")).toBe(false);
    expect(middlewareRuns("/api/health/backup")).toBe(false);
    expect(middlewareRuns("/api/healthz")).toBe(true);
  });
});

describe("GET /api/health/backup", () => {
  const now = Date.parse("2026-12-26T12:00:00Z");
  it("needs a recent good copy", async () => {
    const at = (iso: string) => handleBackupHealth(async () => JSON.stringify({ createdAt: iso }), now);
    expect((await at("2026-12-26T09:00:00Z")).status).toBe(200);
    expect((await at("2026-12-23T09:00:00Z")).status).toBe(503);
    expect((await handleBackupHealth(async () => { throw new Error("x"); }, now)).status).toBe(503);
  });
  it("asks the store once for many callers, whether it answers or fails", async () => {
    for (const store of [vi.fn(async () => "{}"), vi.fn(async (): Promise<string> => { throw new Error("down"); })]) {
      let t = 0;
      const read = atMostEvery(1_000, store, () => t);
      await Promise.allSettled(Array.from({ length: 20 }, () => read()));
      expect(store).toHaveBeenCalledTimes(1);
      t = 1_000;
      await Promise.allSettled([read()]);
      expect(store).toHaveBeenCalledTimes(2);
    }
  });
});
