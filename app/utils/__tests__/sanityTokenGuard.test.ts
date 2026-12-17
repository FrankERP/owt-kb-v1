// app/utils/__tests__/sanityTokenGuard.test.ts — ADR-0095 I5 and I5b. Member data lives in hidden
// documents that only a token can read, and an untokened read of one answers «no record» instead of
// failing. So on Vercel every app client refuses to run without its token, at the moment a query runs
// (queries are built in one module and run in another), and no code may make a client of its own.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MissingSanityTokenError, guardClient, tokenRequired } from "@/sanity/lib/tokenGuard";

vi.mock("server-only", () => ({}));

const REPO_ROOT = path.resolve(__dirname, "../../..");

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

/** A stand-in client: records calls, answers `config()` with the token it was built with. */
function fakeClient(token: string | undefined) {
  const calls: string[] = [];
  const client = {
    calls,
    config: () => ({ token }),
    fetch: (q: string) => {
      calls.push(q);
      return Promise.resolve([]);
    },
    patch: (id: string) => {
      calls.push(`patch ${id}`);
      return { id };
    },
    withConfig: () => fakeClient(token),
    projectId: "p",
  };
  return client;
}

describe("guardClient", () => {
  it.each(["production", "preview"])("throws a named error without a token on %s", (env) => {
    vi.stubEnv("VERCEL_ENV", env);
    const c = guardClient(fakeClient(""), "SANITY_API_READ_TOKEN");
    expect(() => c.fetch("*")).toThrow(MissingSanityTokenError);
    expect(() => c.fetch("*")).toThrow(/SANITY_API_READ_TOKEN/);
    expect(() => c.patch("x")).toThrow(MissingSanityTokenError);
    expect(c.calls).toEqual([]);
  });

  it("runs normally with a token on Vercel", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const c = guardClient(fakeClient("tok"), "SANITY_API_READ_TOKEN");
    await expect(c.fetch("*")).resolves.toEqual([]);
    expect(c.patch("x")).toEqual({ id: "x" });
  });

  it("runs normally without a token off Vercel (local, CI)", async () => {
    vi.stubEnv("VERCEL_ENV", "");
    expect(tokenRequired()).toBe(false);
    const c = guardClient(fakeClient(undefined), "SANITY_API_READ_TOKEN");
    await expect(c.fetch("*")).resolves.toEqual([]);
  });

  it("guards a client derived with withConfig too", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const c = guardClient(fakeClient(""), "SANITY_WRITE_TOKEN");
    expect(() => c.withConfig().fetch("*")).toThrow(MissingSanityTokenError);
  });

  it("leaves plain properties alone", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    expect(guardClient(fakeClient(""), "SANITY_API_READ_TOKEN").projectId).toBe("p");
  });
});

describe("the app's clients", () => {
  async function load(tokens: { read?: string; write?: string }) {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SANITY_PROJECT_ID", "test");
    vi.stubEnv("NEXT_PUBLIC_SANITY_DATASET", "test");
    vi.stubEnv("SANITY_API_READ_TOKEN", tokens.read ?? "");
    vi.stubEnv("SANITY_WRITE_TOKEN", tokens.write ?? "");
    vi.resetModules();
    const server = await import("@/sanity/lib/serverClient");
    const operational = await import("@/sanity/lib/operationalClient");
    const queries = await import("@/app/utils/serviceReadQueries");
    return { ...server, ...operational, queries };
  }

  it("each refuses to run without its token, through a query built in another module", async () => {
    const { serverClient, writeClient, operationalClient, rawIntegrityClient, queries } = await load({});
    const q = queries.canonicalMembersByIdsQuery(["m-1"]);
    // The modules were loaded fresh (resetModules), so their error class is not this file's: match the message.
    for (const client of [serverClient, operationalClient, rawIntegrityClient]) {
      expect(() => client.fetch(q.query, q.params)).toThrow(/SANITY_API_READ_TOKEN is empty/);
    }
    expect(() => writeClient.patch("m-1")).toThrow(/SANITY_WRITE_TOKEN is empty/);
    expect(() => writeClient.transaction()).toThrow(/SANITY_WRITE_TOKEN is empty/);
  });

  it("the write client checks its own token, not the read token", async () => {
    const { writeClient, serverClient } = await load({ read: "r" });
    expect(() => writeClient.patch("m-1")).toThrow(/SANITY_WRITE_TOKEN/);
    expect(serverClient.config().token).toBe("r");
  });
});

describe("no client escapes the guard (static)", () => {
  const tracked = execFileSync("git", ["ls-files", "app", "sanity", "auth.ts", "proxy.ts"], { cwd: REPO_ROOT, encoding: "utf8" })
    .split("\n")
    .filter((f) => /\.(ts|tsx|js|mjs)$/.test(f) && !f.includes("/__tests__/"));
  const code = (f: string) => readFileSync(path.join(REPO_ROOT, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  it("scans a real inventory", () => {
    expect(tracked.length).toBeGreaterThan(100);
  });

  it("only sanity/lib makes clients", () => {
    expect(tracked.filter((f) => !f.startsWith("sanity/lib/") && /\bcreateClient\(/.test(code(f)))).toEqual([]);
  });

  it("nothing swaps a token in with withConfig or config", () => {
    expect(tracked.filter((f) => /\.(withConfig|config)\(\s*\{[^}]*\btoken\b/.test(code(f)))).toEqual([]);
  });

  it("only the three public pages use the untokened client", () => {
    const importers = tracked.filter((f) => /from\s+["'][^"']*sanity\/lib\/client["']/.test(code(f))).sort();
    expect(importers).toEqual(["app/(client)/biblioteca/page.tsx", "app/(client)/posts/[slug]/page.tsx", "app/api/practice-playlist/route.ts"]);
  });
});
