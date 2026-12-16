// The one member writer (plan 2026-12-16-member-private-data §4 I3, I4, I6): its two branches,
// its conflict path, and the stale-revision rule, against a small in-memory Content Lake that
// enforces `ifRevisionId` the way Sanity does.

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: {}, writeClient: {} }));

import {
  addMemberCreate,
  commitMemberGuarded,
  commitMemberUnguarded,
  locateMember,
  memberDocView,
} from "../memberPrivateWrite";

type Doc = Record<string, unknown> & { _id: string; _type: string; _rev: string };

/** Just enough of @sanity/client: fetch for the location read, a transaction with patch/create. */
function fakeLake(docs: Doc[]) {
  const store = new Map(docs.map((d) => [d._id, { ...d }]));
  let revN = 0;
  const reader = {
    fetch: vi.fn(async (_q: string, p: { ids?: string[]; prefix?: string }) => {
      if (p.ids) return p.ids.flatMap((id) => (store.has(id) ? [{ _id: id, _type: store.get(id)!._type, _rev: store.get(id)!._rev }] : []));
      return [];
    }),
  };
  const mkTx = () => {
    const ops: ((s: Map<string, Doc>) => Doc | null)[] = [];
    const tx = {
      patch(id: string, build: (p: unknown) => unknown) {
        const spec: { rev?: string; set?: Record<string, unknown>; setIfMissing?: Record<string, unknown>; unset?: string[] } = {};
        const p = {
          ifRevisionId(r: string) { spec.rev = r; return p; },
          set(v: Record<string, unknown>) { spec.set = v; return p; },
          setIfMissing(v: Record<string, unknown>) { spec.setIfMissing = v; return p; },
          unset(v: string[]) { spec.unset = v; return p; },
        };
        build(p);
        ops.push((s) => {
          const doc = s.get(id);
          if (!doc) throw Object.assign(new Error("missing"), { statusCode: 409, details: { type: "mutationError", items: [] } });
          if (spec.rev && spec.rev !== doc._rev) {
            throw Object.assign(new Error("rev"), {
              statusCode: 409,
              details: { type: "mutationError", items: [{ error: { type: "documentRevisionIDDoesNotMatchError" } }] },
            });
          }
          const next: Doc = { ...doc };
          for (const [k, v] of Object.entries(spec.setIfMissing ?? {})) if (!(k in next)) next[k] = v;
          for (const [k, v] of Object.entries(spec.set ?? {})) {
            const [root, sub] = k.split(".");
            if (sub) next[root] = { ...((next[root] as object) ?? {}), [sub]: v };
            else next[k] = v;
          }
          for (const k of spec.unset ?? []) delete next[k];
          next._rev = `r${++revN}`;
          s.set(id, next);
          return next;
        });
        return tx;
      },
      create(d: Doc) {
        ops.push((s) => {
          if (s.has(d._id)) throw Object.assign(new Error("exists"), { statusCode: 409, details: { type: "mutationError", items: [] } });
          const next = { ...d, _rev: `r${++revN}` };
          s.set(d._id, next);
          return next;
        });
        return tx;
      },
      createIfNotExists(d: Doc) {
        ops.push((s) => {
          if (s.has(d._id)) return s.get(d._id)!;
          const next = { ...d, _rev: `r${++revN}` };
          s.set(d._id, next);
          return next;
        });
        return tx;
      },
      async commit() {
        const copy = new Map(store);
        const out = ops.map((op) => op(copy));
        for (const [k, v] of copy) store.set(k, v);
        return out;
      },
    };
    return tx;
  };
  const writer = { transaction: () => mkTx() as never };
  return { store, reader: reader as never, writer };
}

const NOT_MOVED: Doc = { _id: "m1", _type: "teamMembers", _rev: "a1", member_name: "Anel", themePref: "dark" };
const MOVED_STUB: Doc = { _id: "m2", _type: "teamMembers", _rev: "s1", privateSince: "2026-12-20" };
const MOVED_PROFILE: Doc = { _id: "memberPrivate.m2", _type: "memberPrivate", _rev: "p1", memberId: "m2", member_name: "Beto", passwordHash: "$2b$x" };

describe("locateMember", () => {
  it("finds where each member's data lives", async () => {
    const { reader } = fakeLake([NOT_MOVED, MOVED_STUB, MOVED_PROFILE]);
    expect(await locateMember("m1", reader)).toEqual({ memberId: "m1", moved: false, docId: "m1", dataRev: "a1" });
    expect(await locateMember("m2", reader)).toEqual({ memberId: "m2", moved: true, docId: "memberPrivate.m2", dataRev: "p1" });
    expect(await locateMember("nope", reader)).toBeNull();
  });
});

describe("commitMemberGuarded", () => {
  it("writes a not-moved member's own document under its revision", async () => {
    const lake = fakeLake([NOT_MOVED]);
    const res = await commitMemberGuarded("m1", "a1", { set: { themePref: "light" } }, lake);
    expect(res.ok).toBe(true);
    expect(lake.store.get("m1")!.themePref).toBe("light");
  });

  it("writes a moved member's profile, never the public stub", async () => {
    const lake = fakeLake([MOVED_STUB, MOVED_PROFILE]);
    const res = await commitMemberGuarded("m2", "p1", { set: { themePref: "light" } }, lake);
    expect(res.ok).toBe(true);
    expect(lake.store.get("memberPrivate.m2")!.themePref).toBe("light");
    expect(lake.store.get("m2")).toEqual(MOVED_STUB);
    if (res.ok) {
      expect(res.doc._id).toBe("m2");
      expect(res.doc).not.toHaveProperty("passwordHash");
      expect(res.doc).not.toHaveProperty("memberId");
      expect(JSON.stringify(res.doc)).not.toContain("memberPrivate.");
    }
  });

  it("answers conflict for a revision read before the move, and the fresh data revision lets the retry land", async () => {
    const lake = fakeLake([MOVED_STUB, MOVED_PROFILE]);
    const stale = await commitMemberGuarded("m2", "a-member-rev-from-before-the-move", { set: { themePref: "light" } }, lake);
    expect(stale).toMatchObject({ ok: false, reason: "conflict" });
    const retry = await commitMemberGuarded("m2", stale.loc!.dataRev, { set: { themePref: "light" } }, lake);
    expect(retry.ok).toBe(true);
  });

  it("refuses a field that is not a member field, and the photo fields outside the photo writer", async () => {
    const lake = fakeLake([NOT_MOVED]);
    await expect(commitMemberGuarded("m1", "a1", { set: { foo: 1 } }, lake)).rejects.toThrow(/not a member field/);
    await expect(commitMemberGuarded("m1", "a1", { set: { profilePhoto: {} } }, lake)).rejects.toThrow(/photo writer/);
  });
});

describe("commitMemberUnguarded", () => {
  it("re-decides after a conflict and lands", async () => {
    const lake = fakeLake([MOVED_STUB, MOVED_PROFILE]);
    let calls = 0;
    const res = await commitMemberUnguarded(
      "m2",
      (loc) => {
        calls++;
        // A ping lands between the read and the write on the first attempt.
        if (calls === 1) lake.store.set(loc.docId, { ...lake.store.get(loc.docId)!, _rev: "bumped" });
        return { set: { themePref: "light" } };
      },
      lake,
    );
    expect(res.ok).toBe(true);
    expect(calls).toBe(2);
  });

  it("gives up after three conflicts", async () => {
    const lake = fakeLake([NOT_MOVED]);
    const res = await commitMemberUnguarded(
      "m1",
      (loc) => {
        lake.store.set(loc.docId, { ...lake.store.get(loc.docId)!, _rev: `b${Math.random()}` });
        return { set: { themePref: "light" } };
      },
      lake,
    );
    expect(res).toMatchObject({ ok: false, reason: "conflict" });
  });
});

describe("addMemberCreate", () => {
  it("writes a bare stub and the profile in one transaction", async () => {
    const lake = fakeLake([]);
    await addMemberCreate(lake.writer.transaction(), "new-1", { member_name: "Caro", email: "c@x.mx" }, "create", "2026-12-20T00:00:00Z").commit();
    expect(lake.store.get("new-1")).toMatchObject({ _id: "new-1", _type: "teamMembers", privateSince: "2026-12-20T00:00:00Z" });
    expect(Object.keys(lake.store.get("new-1")!).sort()).toEqual(["_id", "_rev", "_type", "privateSince"]);
    expect(lake.store.get("memberPrivate.new-1")).toMatchObject({ memberId: "new-1", member_name: "Caro", email: "c@x.mx" });
  });

  it("is idempotent with createIfNotExists", async () => {
    const lake = fakeLake([]);
    await addMemberCreate(lake.writer.transaction(), "new-1", { member_name: "Caro" }, "createIfNotExists").commit();
    await addMemberCreate(lake.writer.transaction(), "new-1", { member_name: "Otra" }, "createIfNotExists").commit();
    expect(lake.store.get("memberPrivate.new-1")!.member_name).toBe("Caro");
  });

  it("refuses unknown fields", () => {
    const lake = fakeLake([]);
    expect(() => addMemberCreate(lake.writer.transaction(), "n", { foo: 1 }, "create")).toThrow();
  });
});

describe("memberDocView", () => {
  it("keeps the member's own id and drops the hash", () => {
    expect(memberDocView("m2", MOVED_PROFILE)).toEqual({ _id: "m2", _type: "teamMembers", _rev: "p1", member_name: "Beto" });
  });
});
