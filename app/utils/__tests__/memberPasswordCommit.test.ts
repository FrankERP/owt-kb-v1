// N-PF1 D4 — the member's own password writer and its attempt limiter
// (`docs/superpowers/specs/2026-12-10-native-profile-design.md`). The store is an in-memory Content Lake
// with real revision semantics: `create` on an existing id and `ifRevisionId` on a moved document both
// fail with 409, so the parallel-guess cases exercise the same races production would.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

const store = vi.hoisted(() => ({ failRead: false }));
const compares = vi.hoisted(() => ({ n: 0, onCompare: null as null | (() => void) }));
const lake = vi.hoisted(() => ({ ref: null as null | import("./__fixtures__/fakeLake").FakeLake }));

const leak = vi.hoisted(() => ({ answer: "clear" as "clear" | "leaked" | "unknown", asked: [] as string[] }));
vi.mock("@/app/utils/leakedPassword", async (original) => ({
  ...(await original<typeof import("@/app/utils/leakedPassword")>()),
  checkLeakedPassword: async (p: string) => {
    leak.asked.push(p);
    return leak.answer;
  },
}));

const tick = () => new Promise((r) => setTimeout(r, 0));

vi.mock("bcryptjs", () => ({
  default: {
    // A compare takes several ticks, as a cost-12 bcrypt does: the races happen around it.
    compare: async (plain: string, hash: string) => {
      compares.n += 1;
      const hook = compares.onCompare;
      compares.onCompare = null;
      hook?.();
      for (let i = 0; i < 5; i++) await tick();
      return hash === `h(${plain})`;
    },
    hash: async (plain: string) => {
      await tick();
      return `h(${plain})`;
    },
  },
}));

// The shared fake Content Lake (real GROQ, real revision checks; `create` on an existing id is a 409),
// with a tick before every read and commit so parallel requests interleave as they would in production.
vi.mock("@/sanity/lib/serverClient", async () => {
  const { createFakeLake } = await import("./__fixtures__/fakeLake");
  const l = createFakeLake();
  lake.ref = l;
  const fetch = async (query: string, params?: Record<string, unknown>) => {
    await tick();
    if (store.failRead && query.includes("count")) throw new Error("read failed");
    return l.fetch(query, params);
  };
  const slow = <T extends { commit: (...a: never[]) => Promise<unknown> }>(b: T): T => {
    const commit = b.commit.bind(b);
    b.commit = (async (...a: never[]) => {
      await tick();
      return commit(...a);
    }) as T["commit"];
    return b;
  };
  const writeClient = {
    fetch,
    patch: (id: string) => slow(l.writeClient.patch(id)),
    create: async (doc: Parameters<typeof l.writeClient.create>[0]) => {
      await tick();
      return l.writeClient.create(doc);
    },
    transaction: () => slow(l.writeClient.transaction()),
  };
  return { serverClient: { fetch }, writeClient };
});

import { MAX_ATTEMPTS, PASSWORD_ERROR, nextReservation, passwordAttemptsDocId, setMemberPasswordAsAdmin, setOwnPassword } from "../memberPasswordCommit";

const M = "member-1";
const COUNTER = passwordAttemptsDocId(M);
const NOW = new Date("2026-12-10T12:00:00Z");
const now = () => NOW;

const L = () => lake.ref!;
const doc = (id: string) => L().docs.get(id);
const hashOf = () => L().dataDoc(M)?.passwordHash;

function seedMember(hash: string | null) {
  L().put({ _id: M, _type: "teamMembers", member_name: "Anel", ...(hash ? { passwordHash: hash } : {}) });
}

for (const mode of ["public", "moved"] as const) {
describe(`member stored ${mode}`, () => {
beforeEach(() => {
  L().reset(mode);
  store.failRead = false;
  compares.n = 0;
  compares.onCompare = null;
  leak.answer = "clear";
  leak.asked = [];
  process.env.SANITY_API_READ_TOKEN = "t";
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("setOwnPassword — the web's answers", () => {
  it("refuses a short new password before reading anything", async () => {
    seedMember("h(old)");
    const r = await setOwnPassword(M, { currentPassword: "old", newPassword: "short" }, { now });
    expect(r).toEqual({ status: 400, body: { error: PASSWORD_ERROR.tooShort } });
    expect(doc(COUNTER)).toBeUndefined();
    expect(L().writes).toEqual([]);
  });

  it("sets a FIRST password with no current and touches no counter", async () => {
    seedMember(null);
    const r = await setOwnPassword(M, { newPassword: "brand-new-1" }, { now });
    expect(r.status).toBe(200);
    expect(hashOf()).toBe("h(brand-new-1)");
    expect(doc(COUNTER)).toBeUndefined();
    expect(compares.n).toBe(0);
    if (mode === "moved") expect(doc(M)).not.toHaveProperty("passwordHash");
  });

  it("asks for the current password BEFORE reserving (A7)", async () => {
    seedMember("h(old)");
    const r = await setOwnPassword(M, { newPassword: "brand-new-1" }, { now });
    expect(r).toEqual({ status: 400, body: { error: PASSWORD_ERROR.currentRequired } });
    expect(doc(COUNTER)).toBeUndefined();
    expect(L().writes).toEqual([]);
  });

  it("refuses a wrong current password and counts it", async () => {
    seedMember("h(old)");
    const r = await setOwnPassword(M, { currentPassword: "nope", newPassword: "brand-new-1" }, { now });
    expect(r).toEqual({ status: 400, body: { error: PASSWORD_ERROR.currentWrong } });
    expect(doc(COUNTER)?.count).toBe(1);
    expect(hashOf()).toBe("h(old)");
  });

  it("changes the password with the right current one and resets the count to 0, never deleting it", async () => {
    seedMember("h(old)");
    await setOwnPassword(M, { currentPassword: "nope", newPassword: "brand-new-1" }, { now });
    const r = await setOwnPassword(M, { currentPassword: "old", newPassword: "brand-new-1" }, { now });
    expect(r).toEqual({ status: 200, body: { ok: true } });
    expect(hashOf()).toBe("h(brand-new-1)");
    expect(doc(COUNTER)?.count).toBe(0);
  });

  it("answers 404 for a member that does not exist, writing nothing", async () => {
    const r = await setOwnPassword(M, { newPassword: "brand-new-1" }, { now });
    expect(r).toEqual({ status: 404, body: { error: PASSWORD_ERROR.notFound } });
    expect(L().writes).toEqual([]);
  });
});

describe("a password found in a known leak (ADR-0109)", () => {
  it("is refused with its reason, asked about the NEW one only, and spends no try", async () => {
    seedMember("h(old)");
    leak.answer = "leaked";
    const r = await setOwnPassword(M, { currentPassword: "old", newPassword: "password123" }, { now });
    expect(r).toEqual({ status: 400, body: { error: PASSWORD_ERROR.leaked } });
    expect(leak.asked).toEqual(["password123"]);
    expect(L().writes).toEqual([]);
    expect(await setMemberPasswordAsAdmin(M, "password123")).toEqual({ ok: false, code: "leaked" });
    expect(hashOf()).toBe("h(old)");
  });

  it("is accepted when the service does not answer", async () => {
    seedMember("h(old)");
    leak.answer = "unknown";
    expect((await setOwnPassword(M, { currentPassword: "old", newPassword: "brand-new-1" }, { now })).status).toBe(200);
    expect(await setMemberPasswordAsAdmin(M, "brand-new-2")).toEqual({ ok: true });
    expect(hashOf()).toBe("h(brand-new-2)");
  });
});

describe("setOwnPassword — the limiter (D4)", () => {
  it("answers 429 after five wrong answers in the window, even for the right password", async () => {
    seedMember("h(old)");
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      expect((await setOwnPassword(M, { currentPassword: `x${i}`, newPassword: "brand-new-1" }, { now })).status).toBe(400);
    }
    const r = await setOwnPassword(M, { currentPassword: "old", newPassword: "brand-new-1" }, { now });
    expect(r).toEqual({ status: 429, body: { error: PASSWORD_ERROR.tooMany } });
    expect(compares.n).toBe(MAX_ATTEMPTS);
    expect(hashOf()).toBe("h(old)");
  });

  it("opens a new window once 15 minutes have passed", async () => {
    seedMember("h(old)");
    for (let i = 0; i < MAX_ATTEMPTS; i++) await setOwnPassword(M, { currentPassword: `x${i}`, newPassword: "brand-new-1" }, { now });
    const later = () => new Date(NOW.getTime() + 15 * 60 * 1000);
    const r = await setOwnPassword(M, { currentPassword: "old", newPassword: "brand-new-1" }, { now: later });
    expect(r.status).toBe(200);
  });

  it("N parallel wrong guesses with NO counter document yield at most five compares", async () => {
    seedMember("h(old)");
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) => setOwnPassword(M, { currentPassword: `guess${i}`, newPassword: "brand-new-1" }, { now })),
    );
    expect(compares.n).toBeLessThanOrEqual(MAX_ATTEMPTS);
    expect(results.every((r) => [400, 429, 503].includes(r.status))).toBe(true);
    expect(doc(COUNTER)?.count).toBeLessThanOrEqual(MAX_ATTEMPTS);
  });

  it("N parallel wrong guesses with a counter document yield at most the window's remainder", async () => {
    seedMember("h(old)");
    L().putDoc({ _id: COUNTER, _type: "passwordAttempts", count: 3, windowStart: NOW.toISOString() });
    await Promise.all(
      Array.from({ length: 10 }, (_, i) => setOwnPassword(M, { currentPassword: `g${i}`, newPassword: "brand-new-1" }, { now })),
    );
    expect(compares.n).toBeLessThanOrEqual(2);
  });

  it("fails closed without a read token: 503 and no compare", async () => {
    seedMember("h(old)");
    delete process.env.SANITY_API_READ_TOKEN;
    const r = await setOwnPassword(M, { currentPassword: "old", newPassword: "brand-new-1" }, { now });
    expect(r.status).toBe(503);
    expect(compares.n).toBe(0);
    expect(hashOf()).toBe("h(old)");
  });

  it("fails closed when the counter read fails: 503 and no compare", async () => {
    seedMember("h(old)");
    store.failRead = true;
    const r = await setOwnPassword(M, { currentPassword: "old", newPassword: "brand-new-1" }, { now });
    expect(r.status).toBe(503);
    expect(compares.n).toBe(0);
    expect(hashOf()).toBe("h(old)");
  });
});

describe("setOwnPassword — the pinned hash write", () => {
  it("re-reads and RE-COMPARES against the stored hash after a conflict, without a second reservation", async () => {
    seedMember("h(old)");
    // Someone else changes the password while our compare runs (a new data revision).
    compares.onCompare = () => {
      const held = L().dataDoc(M)!;
      L().docs.set(held._id, { ...held, passwordHash: "h(theirs)", _rev: "theirs-rev" });
    };
    const r = await setOwnPassword(M, { currentPassword: "old", newPassword: "mine-new-1" }, { now });
    expect(r).toEqual({ status: 400, body: { error: PASSWORD_ERROR.currentWrong } });
    expect(compares.n).toBe(2);
    expect(hashOf()).toBe("h(theirs)");
    expect(doc(COUNTER)?.count).toBe(1);
  });

  it("answers 409 when the member changes again after the re-compare", async () => {
    seedMember("h(old)");
    // Each compare is followed by an unrelated edit (a new data revision, same hash).
    const bump = (rev: string) => () => {
      const held = L().dataDoc(M)!;
      L().docs.set(held._id, { ...held, lastSeen: rev, _rev: rev });
    };
    compares.onCompare = () => {
      bump("r1")();
      compares.onCompare = bump("r2");
    };
    const r = await setOwnPassword(M, { currentPassword: "old", newPassword: "mine-new-1" }, { now });
    expect(r).toEqual({ status: 409, body: { error: PASSWORD_ERROR.changed } });
    expect(hashOf()).toBe("h(old)");
  });
});
});
}

describe("nextReservation", () => {
  it("starts a window from nothing, counts inside one, refuses at the cap, and restarts after it", () => {
    expect(nextReservation(null, NOW)).toEqual({ ok: true, count: 1, windowStart: NOW.toISOString() });
    const start = new Date(NOW.getTime() - 60_000).toISOString();
    expect(nextReservation({ count: 2, windowStart: start }, NOW)).toEqual({ ok: true, count: 3, windowStart: start });
    expect(nextReservation({ count: MAX_ATTEMPTS, windowStart: start }, NOW)).toEqual({ ok: false });
    const old = new Date(NOW.getTime() - 16 * 60_000).toISOString();
    expect(nextReservation({ count: MAX_ATTEMPTS, windowStart: old }, NOW)).toEqual({ ok: true, count: 1, windowStart: NOW.toISOString() });
    expect(nextReservation({ count: 9, windowStart: "garbage" }, NOW)).toEqual({ ok: true, count: 1, windowStart: NOW.toISOString() });
  });
});
