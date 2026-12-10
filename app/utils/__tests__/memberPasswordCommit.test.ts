// N-PF1 D4 — the member's own password writer and its attempt limiter
// (`docs/superpowers/specs/2026-12-10-native-profile-design.md`). The store is an in-memory Content Lake
// with real revision semantics: `create` on an existing id and `ifRevisionId` on a moved document both
// fail with 409, so the parallel-guess cases exercise the same races production would.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));

type Doc = Record<string, unknown> & { _id: string; _rev: string };
const store = vi.hoisted(() => ({ docs: new Map<string, Doc>(), revs: 0, fail: { read: false, write: false } }));
const compares = vi.hoisted(() => ({ n: 0 }));

function conflict(): Error {
  return Object.assign(new Error("conflict"), { statusCode: 409 });
}
function nextRev(): string {
  store.revs += 1;
  return `rev${store.revs}`;
}
const tick = () => new Promise((r) => setTimeout(r, 0));

vi.mock("bcryptjs", () => ({
  default: {
    // A compare takes several ticks, as a cost-12 bcrypt does: the races happen around it.
    compare: async (plain: string, hash: string) => {
      compares.n += 1;
      for (let i = 0; i < 5; i++) await tick();
      return hash === `h(${plain})`;
    },
    hash: async (plain: string) => {
      await tick();
      return `h(${plain})`;
    },
  },
}));

vi.mock("@/sanity/lib/serverClient", () => {
  const fetch = async (query: string, params: { id: string }) => {
    await tick();
    if (store.fail.read && query.includes("count")) throw new Error("read failed");
    const doc = store.docs.get(params.id);
    if (!doc) return null;
    if (query.includes("passwordHash")) return { _rev: doc._rev, passwordHash: (doc.passwordHash as string) ?? null };
    return { _rev: doc._rev, count: doc.count, windowStart: doc.windowStart };
  };
  const patch = (id: string) => {
    let pinned: string | null = null;
    let fields: Record<string, unknown> = {};
    const builder = {
      ifRevisionId(rev: string) {
        pinned = rev;
        return builder;
      },
      set(f: Record<string, unknown>) {
        fields = f;
        return builder;
      },
      async commit() {
        await tick();
        if (store.fail.write) throw new Error("write failed");
        const doc = store.docs.get(id);
        if (!doc) throw Object.assign(new Error("missing"), { statusCode: 404 });
        if (pinned !== null && doc._rev !== pinned) throw conflict();
        const next = { ...doc, ...fields, _rev: nextRev() };
        store.docs.set(id, next);
        return next;
      },
    };
    return builder;
  };
  const create = async (doc: Record<string, unknown> & { _id: string }) => {
    await tick();
    if (store.fail.write) throw new Error("write failed");
    if (store.docs.has(doc._id)) throw conflict();
    const next = { ...doc, _rev: nextRev() } as Doc;
    store.docs.set(doc._id, next);
    return next;
  };
  return { serverClient: { fetch }, writeClient: { patch, create } };
});

import { MAX_ATTEMPTS, PASSWORD_ERROR, nextReservation, passwordAttemptsDocId, setOwnPassword } from "../memberPasswordCommit";

const M = "member-1";
const COUNTER = passwordAttemptsDocId(M);
const NOW = new Date("2026-12-10T12:00:00Z");
const now = () => NOW;

function seedMember(hash: string | null) {
  store.docs.set(M, { _id: M, _rev: nextRev(), _type: "teamMembers", ...(hash ? { passwordHash: hash } : {}) });
}

beforeEach(() => {
  store.docs.clear();
  store.revs = 0;
  store.fail.read = false;
  store.fail.write = false;
  compares.n = 0;
  process.env.SANITY_API_READ_TOKEN = "t";
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("setOwnPassword — the web's answers", () => {
  it("refuses a short new password before reading anything", async () => {
    seedMember("h(old)");
    const r = await setOwnPassword(M, { currentPassword: "old", newPassword: "short" }, { now });
    expect(r).toEqual({ status: 400, body: { error: PASSWORD_ERROR.tooShort } });
    expect(store.docs.has(COUNTER)).toBe(false);
  });

  it("sets a FIRST password with no current and touches no counter", async () => {
    seedMember(null);
    const r = await setOwnPassword(M, { newPassword: "brand-new-1" }, { now });
    expect(r.status).toBe(200);
    expect(store.docs.get(M)?.passwordHash).toBe("h(brand-new-1)");
    expect(store.docs.has(COUNTER)).toBe(false);
    expect(compares.n).toBe(0);
  });

  it("asks for the current password BEFORE reserving (A7)", async () => {
    seedMember("h(old)");
    const r = await setOwnPassword(M, { newPassword: "brand-new-1" }, { now });
    expect(r).toEqual({ status: 400, body: { error: PASSWORD_ERROR.currentRequired } });
    expect(store.docs.has(COUNTER)).toBe(false);
  });

  it("refuses a wrong current password and counts it", async () => {
    seedMember("h(old)");
    const r = await setOwnPassword(M, { currentPassword: "nope", newPassword: "brand-new-1" }, { now });
    expect(r).toEqual({ status: 400, body: { error: PASSWORD_ERROR.currentWrong } });
    expect(store.docs.get(COUNTER)?.count).toBe(1);
    expect(store.docs.get(M)?.passwordHash).toBe("h(old)");
  });

  it("changes the password with the right current one and resets the count to 0, never deleting it", async () => {
    seedMember("h(old)");
    await setOwnPassword(M, { currentPassword: "nope", newPassword: "brand-new-1" }, { now });
    const r = await setOwnPassword(M, { currentPassword: "old", newPassword: "brand-new-1" }, { now });
    expect(r).toEqual({ status: 200, body: { ok: true } });
    expect(store.docs.get(M)?.passwordHash).toBe("h(brand-new-1)");
    expect(store.docs.get(COUNTER)?.count).toBe(0);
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
    expect(store.docs.get(COUNTER)?.count).toBeLessThanOrEqual(MAX_ATTEMPTS);
  });

  it("N parallel wrong guesses with a counter document yield at most the window's remainder", async () => {
    seedMember("h(old)");
    store.docs.set(COUNTER, { _id: COUNTER, _rev: nextRev(), count: 3, windowStart: NOW.toISOString() });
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
  });

  it("fails closed when the counter read fails: 503 and no compare", async () => {
    seedMember("h(old)");
    store.fail.read = true;
    const r = await setOwnPassword(M, { currentPassword: "old", newPassword: "brand-new-1" }, { now });
    expect(r.status).toBe(503);
    expect(compares.n).toBe(0);
  });
});

describe("setOwnPassword — the pinned hash write", () => {
  it("re-reads and RE-COMPARES against the stored hash after a conflict, without a second reservation", async () => {
    seedMember("h(old)");
    // Someone else changes the password while our compare runs.
    const ours = setOwnPassword(M, { currentPassword: "old", newPassword: "mine-new-1" }, { now });
    await tick();
    await tick();
    const doc = store.docs.get(M)!;
    store.docs.set(M, { ...doc, passwordHash: "h(theirs)", _rev: nextRev() });
    const r = await ours;
    expect(r).toEqual({ status: 400, body: { error: PASSWORD_ERROR.currentWrong } });
    expect(store.docs.get(M)?.passwordHash).toBe("h(theirs)");
    expect(store.docs.get(COUNTER)?.count).toBe(1);
  });
});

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
