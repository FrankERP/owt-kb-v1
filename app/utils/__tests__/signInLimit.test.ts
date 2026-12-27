// The limit of wrong sign-ins per network, and the emails nobody has (ADR-0108, plan
// `docs/superpowers/plans/2026-12-27-sign-in-limits.md`). The store is the shared fake Content Lake: real
// revision checks and real GROQ, with a tick around every call so a crowd interleaves as in production.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));
vi.mock("@/app/appAuth/grantStore", () => ({ APP_REVOKE_REASON: { password: "password_changed" }, revokeAllAppGrants: vi.fn() }));

const lake = vi.hoisted(() => ({ ref: null as null | import("./__fixtures__/fakeLake").FakeLake }));
const io = vi.hoisted(() => ({ compares: 0, reads: 0, busy: 0, failReads: false, failCompare: false }));
const tick = () => new Promise((r) => setTimeout(r, 0));

vi.mock("bcryptjs", () => ({
  default: {
    compare: async (plain: string, hash: string) => {
      io.compares += 1;
      for (let i = 0; i < 5; i++) await tick();
      if (io.failCompare) throw new Error("compare failed");
      return hash === `h(${plain})`;
    },
  },
}));

vi.mock("@/sanity/lib/serverClient", async () => {
  const { createFakeLake } = await import("./__fixtures__/fakeLake");
  const l = createFakeLake();
  lake.ref = l;
  const fetch = async (query: string, params?: Record<string, unknown>) => {
    io.reads += 1;
    await tick();
    if (io.failReads) throw new Error("read failed");
    return l.fetch(query, params);
  };
  const write = async <T>(run: () => Promise<T>): Promise<T> => {
    await tick();
    if (io.busy > 0) {
      io.busy -= 1;
      throw Object.assign(new Error("429"), { statusCode: 429 });
    }
    return run();
  };
  return {
    serverClient: { fetch },
    writeClient: {
      fetch,
      create: (doc: Parameters<typeof l.writeClient.create>[0]) => write(() => l.writeClient.create(doc)),
      patch: (id: string) => {
        const b = l.writeClient.patch(id);
        const commit = b.commit.bind(b);
        b.commit = (() => write(commit)) as typeof b.commit;
        return b;
      },
    },
  };
});

import { MAX_ATTEMPTS, WINDOW_MS } from "../memberPasswordCommit";
import {
  BUDGET, checkSignIn, MAX_FAILED, NETWORK_BUCKETS, networkOf, reserveNetwork, SHADOW_BUCKETS, SIGN_IN_WINDOW_MS,
} from "../signInLimit";

const NOW = new Date("2026-12-27T16:00:00Z");
const now = () => NOW;
const from = (ip: string) => ({ "x-vercel-forwarded-for": ip });
const CHURCH = from("203.0.113.7");
const L = () => lake.ref!;
const counters = () => [...L().docs.values()].filter((d) => d._type === "signInAttempts");
const net = () => counters().filter((d) => d._id.startsWith("signInAttempts.net-"));
const someone = (i: number) => ({ _id: `m-${i}`, passwordHash: `h(right-${i})` });
const right = (i: number, headers = CHURCH, at = now) =>
  checkSignIn(someone(i), { email: `p${i}@example.com`, password: `right-${i}`, headers }, at);
const wrong = (i: number, headers = CHURCH, at = now) =>
  checkSignIn(someone(i), { email: `p${i}@example.com`, password: "nope", headers }, at);
const nobody = (email: string, headers = CHURCH, at = now) => checkSignIn(null, { email, password: "x", headers }, at);

beforeEach(() => {
  L().reset();
  Object.assign(io, { compares: 0, reads: 0, busy: 0, failReads: false, failCompare: false });
  vi.stubEnv("SANITY_API_READ_TOKEN", "t");
  vi.stubEnv("NEXTAUTH_SECRET", "s3cret");
  vi.stubEnv("VERCEL", "1");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a team on one wifi", () => {
  it("40 people signing in at the same instant all get in and spend nothing", async () => {
    const all = await Promise.all(Array.from({ length: 40 }, (_, i) => right(i)));
    expect(all).toEqual(Array(40).fill({ ok: true }));
    expect(net()).toHaveLength(1);
    expect(net()[0]).toMatchObject({ failed: 0, pending: 0 });
  });

  it("and still do when Sanity says «too many writes» to half of them", async () => {
    io.busy = 40;
    const all = await Promise.all(Array.from({ length: 40 }, (_, i) => right(i)));
    expect(all.every((r) => r.ok)).toBe(true);
    expect(net()[0]).toMatchObject({ failed: 0, pending: 0 });
  });

  it("someone who insists on a locked account writes nothing and takes nobody's place", async () => {
    for (let i = 0; i < MAX_ATTEMPTS; i++) expect(await wrong(1)).toEqual({ ok: false, reason: "wrong" });
    const before = L().writes.length;
    const again = await Promise.all(Array.from({ length: 100 }, () => wrong(1)));
    expect(again.every((r) => !r.ok && r.reason === "too_many")).toBe(true);
    expect(L().writes.length).toBe(before);
    expect(net()[0]).toMatchObject({ failed: MAX_ATTEMPTS, pending: 0 });
    expect(await right(2)).toEqual({ ok: true });
  });
});

describe("someone guessing", () => {
  it("is stopped after 30 wrong answers over many accounts, even with a right password next", async () => {
    for (let i = 0; i < MAX_FAILED; i++) expect((await wrong(i)).ok).toBe(false);
    expect(io.compares).toBe(MAX_FAILED);
    expect(await right(500)).toEqual({ ok: false, reason: "too_many_network" });
    expect(await nobody("who@example.com")).toEqual({ ok: false, reason: "too_many_network" });
    expect(io.compares).toBe(MAX_FAILED);
    expect(await right(501, from("198.51.100.9"))).toEqual({ ok: true });
  });

  it("never gets more than 60 compares by sending everything at once", async () => {
    await Promise.all(Array.from({ length: 300 }, (_, i) => wrong(i)));
    expect(io.compares).toBeGreaterThan(0);
    expect(io.compares).toBeLessThanOrEqual(BUDGET);
    const settled = net()[0] as unknown as { failed: number; pending: number };
    expect(settled).toMatchObject({ failed: io.compares, pending: 0 });
  });

  it("does not clear the count by signing in to an account of their own", async () => {
    for (let i = 0; i < 10; i++) await wrong(i);
    expect(await right(99)).toEqual({ ok: true });
    expect(net()[0]).toMatchObject({ failed: 10, pending: 0 });
  });

  it("starts over in the next window, on a counter of its own", async () => {
    for (let i = 0; i < MAX_FAILED; i++) await wrong(i);
    const next = () => new Date(NOW.getTime() + SIGN_IN_WINDOW_MS);
    expect(await right(1, CHURCH, next)).toEqual({ ok: true });
  });

  it("a counter from an older window is reused from zero", async () => {
    const window = Math.floor(NOW.getTime() / SIGN_IN_WINDOW_MS);
    for (let b = 0; b < NETWORK_BUCKETS; b++) {
      L().putDoc({ _id: `signInAttempts.net-${b}-${window % 2}`, _type: "signInAttempts", window: window - 2, failed: 30, pending: 4 });
    }
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => right(i)));
    expect(all.every((r) => r.ok)).toBe(true);
    expect(net().filter((d) => d.window === window)).toMatchObject([{ failed: 0, pending: 0 }]);
  });
});

describe("an email nobody has", () => {
  it("a used-up network hears the same about every email, real or not, and writes nothing", async () => {
    const ask = async (first: () => Promise<unknown>) => {
      L().reset();
      for (let i = 0; i < MAX_ATTEMPTS; i++) await first();
      for (let i = MAX_ATTEMPTS; i < MAX_FAILED; i++) await nobody(`filler${i}@example.com`);
      const before = L().writes.length;
      const heard = await Promise.all([first(), ...Array.from({ length: 300 }, (_, i) => nobody(`probe${i}@example.com`))]);
      expect(L().writes.length).toBe(before);
      return new Set(heard.map((r) => (r as { reason: string }).reason));
    };
    expect(await ask(() => wrong(1))).toEqual(new Set(["too_many_network"]));
    expect(await ask(() => nobody("x@example.com"))).toEqual(new Set(["too_many_network"]));
  });

  it("gives the same answers, reads, writes and compares as a real one", async () => {
    const trace = async (attempt: () => Promise<unknown>) => {
      L().reset();
      Object.assign(io, { compares: 0, reads: 0 });
      const out: unknown[] = [];
      for (let i = 0; i < 7; i++) out.push(await attempt(), io.reads, L().writes.length, io.compares);
      return out;
    };
    expect(await trace(() => nobody("nobody@example.com"))).toEqual(await trace(() => wrong(1)));
  });

  it("so does a network with no place free right now", async () => {
    const ask = async (first: () => Promise<unknown>) => {
      L().reset();
      for (let i = 0; i < MAX_ATTEMPTS; i++) await first();
      const counter = net()[0];
      L().docs.set(counter._id, { ...counter, pending: BUDGET - 2 * MAX_ATTEMPTS });
      const before = L().writes.length;
      const heard = await Promise.all([first(), ...Array.from({ length: 300 }, (_, i) => nobody(`probe${i}@example.com`))]);
      expect(L().writes.length).toBe(before);
      return new Set(heard.map((r) => (r as { reason: string }).reason));
    };
    expect(await ask(() => wrong(1))).toEqual(new Set(["unavailable"]));
    expect(await ask(() => nobody("x@example.com"))).toEqual(new Set(["unavailable"]));
  });

  it("counts by email whatever its case and spaces, and opens again after its window", async () => {
    for (let i = 0; i < MAX_ATTEMPTS; i++) await nobody(i % 2 ? "Who@Example.com" : " who@example.com ");
    expect(await nobody("who@example.com")).toEqual({ ok: false, reason: "too_many" });
    const later = () => new Date(NOW.getTime() + WINDOW_MS);
    expect(await nobody("who@example.com", CHURCH, later)).toEqual({ ok: false, reason: "wrong" });
  });
});

describe("what is stored", () => {
  it("a fixed number of documents, with no address and no email", async () => {
    // 600 networks and 600 emails over three windows. In small waves: the crowd is tested above.
    for (let wave = 0; wave < 60; wave++) {
      const at = () => new Date(NOW.getTime() + (wave % 3) * SIGN_IN_WINDOW_MS);
      await Promise.all(Array.from({ length: 10 }, (_, i) => nobody(`x${wave}-${i}@example.com`, from(`10.${wave}.0.${i}`), at)));
    }
    expect(counters().length).toBeLessThanOrEqual(2 * NETWORK_BUCKETS + SHADOW_BUCKETS);
    expect(new Set(counters().flatMap((d) => Object.keys(d)))).toEqual(
      new Set(["_id", "_type", "_rev", "window", "failed", "pending", "count", "windowStart"]),
    );
    for (const d of counters()) expect(d._id).toMatch(/^signInAttempts\.(net-\d{1,3}-[01]|none-\d{1,3})$/);
  }, 20_000);
});

describe("when something fails", () => {
  it("gives the place back when the compare throws", async () => {
    io.failCompare = true;
    await expect(right(1)).rejects.toThrow("compare failed");
    expect(net()[0]).toMatchObject({ failed: 0, pending: 0 });
  });

  it("refuses without comparing when the counter cannot be read", async () => {
    io.failReads = true;
    expect(await right(1)).toEqual({ ok: false, reason: "unavailable" });
    expect(io.compares).toBe(0);
  });

  it("refuses without the read token or the secret", async () => {
    vi.stubEnv("SANITY_API_READ_TOKEN", "");
    expect(await right(1)).toEqual({ ok: false, reason: "unavailable" });
    vi.stubEnv("SANITY_API_READ_TOKEN", "t");
    vi.stubEnv("NEXTAUTH_SECRET", "");
    expect(await right(1)).toEqual({ ok: false, reason: "unavailable" });
    expect(await nobody("who@example.com")).toEqual({ ok: false, reason: "unavailable" });
    expect(io.compares).toBe(0);
  });

  it("no address on Vercel: the account limit still holds and one fixed line is logged", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await checkSignIn(someone(1), { email: "a@example.com", password: "right-1", headers: {} }, now)).toEqual({ ok: true });
    expect(error.mock.calls).toEqual([["[sign-in] no usable client address: the limit per network is off"]]);
    vi.stubEnv("VERCEL", "");
    expect((await reserveNetwork(undefined, now)).ok).toBe(true);
    expect(error).toHaveBeenCalledTimes(1);
    expect(net()).toEqual([]);
  });
});

describe("networkOf", () => {
  it("reads only what Vercel writes, and the last entry of a list", () => {
    expect(networkOf({ "x-forwarded-for": "203.0.113.7" })).toBeNull();
    expect(networkOf({ "x-real-ip": "203.0.113.7" })).toBe("203.0.113.7");
    expect(networkOf({ "x-vercel-forwarded-for": "1.1.1.1, 203.0.113.7", "x-real-ip": "9.9.9.9" })).toBe("203.0.113.7");
    for (const bad of ["", "unknown", "203.0.113", "fe80::1%eth0", "<script>"]) expect(networkOf(from(bad))).toBeNull();
    expect(networkOf(undefined)).toBeNull();
  });

  it("takes an IPv6 address by its /64, however it is written", () => {
    const home = "2001:db8:1:2::/64";
    for (const ip of ["2001:db8:1:2::1", "2001:0DB8:0001:0002:aaaa:bbbb:cccc:dddd", "2001:db8:1:2:0:0:0:9"]) expect(networkOf(from(ip))).toBe(home);
    expect(networkOf(from("2001:db8:1:3::1"))).not.toBe(home);
    expect(networkOf(from("::1"))).toBe("0:0:0:0::/64");
    expect(networkOf(from("2001:db8::"))).toBe("2001:db8:0:0::/64");
    expect(networkOf(from("::ffff:203.0.113.7"))).toBe("203.0.113.7");
    expect(networkOf(from("::ffff:cb00:7107"))).toBe("203.0.113.7");
  });
});
