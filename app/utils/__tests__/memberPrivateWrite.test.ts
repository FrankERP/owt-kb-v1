// The one member writer (plan 2026-12-16-member-private-data §4 I3, I4, I6): its two branches,
// its conflict path, and the stale-revision rule, against a small in-memory Content Lake that
// enforces `ifRevisionId` the way Sanity does. Reads run the module's real GROQ through groq-js
// (the engine Sanity runs), so a query that misses a document fails here, not in production.

import { describe, expect, it, vi } from "vitest";
import { evaluate, parse } from "groq-js";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: {}, writeClient: {} }));

import {
  ACCOUNT_DELETION_FIXED_UNSET,
  ACCOUNT_DELETION_KEPT_FIELDS,
  ACCOUNT_DELETION_SET_FIELDS,
  MemberDeletedError,
  accountDeletionSet,
  addAccountDeletion,
  addMemberCreate,
  addMemberPatch,
  commitMemberGuarded,
  commitMemberPhoto,
  commitMemberUnguarded,
  deleteMemberBackups,
  listAccountDeletionLeftovers,
  listRecentAccountDeletions,
  locateMember,
  memberDocView,
  readProfileForDeletion,
  type MemberLocation,
} from "../memberPrivateWrite";
import { MEMBER_FIELDS } from "../memberPrivateGroq";

type Doc = Record<string, unknown> & { _id: string; _type: string; _rev: string };

/** Just enough of @sanity/client: fetch for the location read, a transaction with patch/create. */
function fakeLake(docs: Doc[]) {
  const store = new Map(docs.map((d) => [d._id, { ...d }]));
  let revN = 0;
  // Every committed transaction, as the list of its mutations (kind, id, pinned revision, set, unset).
  const commits: { kind: string; id: string; rev?: string; set?: Record<string, unknown>; unset?: string[] }[][] = [];
  const reader = {
    fetch: vi.fn(async (q: string, params: Record<string, unknown> = {}) => {
      const res = await evaluate(parse(q), { dataset: [...store.values()], params });
      return res.get();
    }),
  };
  const mkTx = () => {
    const ops: ((s: Map<string, Doc>) => Doc | null)[] = [];
    const log: (typeof commits)[number] = [];
    const tx = {
      delete(id: string) {
        log.push({ kind: "delete", id });
        ops.push((s) => {
          s.delete(id);
          return null;
        });
        return tx;
      },
      createOrReplace(d: Doc) {
        log.push({ kind: "createOrReplace", id: d._id });
        ops.push((s) => {
          const next = { ...d, _rev: `r${++revN}` };
          s.set(d._id, next);
          return next;
        });
        return tx;
      },
      patch(id: string, build: (p: unknown) => unknown) {
        const spec: { rev?: string; set?: Record<string, unknown>; setIfMissing?: Record<string, unknown>; unset?: string[] } = {};
        const p = {
          ifRevisionId(r: string) { spec.rev = r; return p; },
          set(v: Record<string, unknown>) { spec.set = v; return p; },
          setIfMissing(v: Record<string, unknown>) { spec.setIfMissing = v; return p; },
          unset(v: string[]) { spec.unset = v; return p; },
        };
        build(p);
        log.push({ kind: "patch", id, rev: spec.rev, set: spec.set, unset: spec.unset });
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
        log.push({ kind: "create", id: d._id });
        ops.push((s) => {
          if (s.has(d._id)) throw Object.assign(new Error("exists"), { statusCode: 409, details: { type: "mutationError", items: [] } });
          const next = { ...d, _rev: `r${++revN}` };
          s.set(d._id, next);
          return next;
        });
        return tx;
      },
      createIfNotExists(d: Doc) {
        log.push({ kind: "createIfNotExists", id: d._id });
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
        // Deletions too: the copy is the new state, not a diff on top of the old one.
        store.clear();
        for (const [k, v] of copy) store.set(k, v);
        commits.push(log);
        return out;
      },
    };
    return tx;
  };
  const writer = { transaction: () => mkTx() as never };
  return { store, reader: reader as never, writer, commits };
}

const NOT_MOVED: Doc = { _id: "m1", _type: "teamMembers", _rev: "a1", member_name: "Anel", themePref: "dark" };
const MOVED_STUB: Doc = { _id: "m2", _type: "teamMembers", _rev: "s1", privateSince: "2026-12-20" };
const MOVED_PROFILE: Doc = { _id: "memberPrivate.m2", _type: "memberPrivate", _rev: "p1", memberId: "m2", member_name: "Beto", passwordHash: "$2b$x" };

describe("locateMember", () => {
  it("finds where each member's data lives", async () => {
    const { reader } = fakeLake([NOT_MOVED, MOVED_STUB, MOVED_PROFILE]);
    expect(await locateMember("m1", reader)).toEqual({ memberId: "m1", moved: false, docId: "m1", dataRev: "a1", deleted: false });
    expect(await locateMember("m2", reader)).toEqual({ memberId: "m2", moved: true, docId: "memberPrivate.m2", dataRev: "p1", deleted: false });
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

// ── Account deletion (AD1, spec 2026-12-15-account-deletion-design.md D3, D7, P3, P6) ──

const DEL_STUB: Doc = { _id: "m3", _type: "teamMembers", _rev: "s3", privateSince: "2026-12-20" };
const DEL_PROFILE: Doc = {
  _id: "memberPrivate.m3",
  _type: "memberPrivate",
  _rev: "p3",
  _createdAt: "2026-12-20T00:00:00Z",
  _updatedAt: "2026-12-21T00:00:00Z",
  memberId: "m3",
  member_name: "Carla",
  alias: "Carlita",
  email: "carla@example.com",
  passwordHash: "$2b$10$secret-hash-value",
  role: "admin",
  disabled: false,
  ministries: ["worship", "kids"],
  memberType: ["Voz"],
  slug: { _type: "slug", current: "carla" },
  themePref: "dark",
  photo: { key: "k1", sha256: "h1", updatedAt: "2026-12-21" },
  lastSeen: "2026-12-21T10:00:00Z",
  // A key the move copied from the old document although no schema declares it (profileFor copies every key).
  legacyNote: "nota vieja",
};
const DEL_PHOTO: Doc = { _id: "memberPhoto.m3", _type: "memberPhoto", _rev: "f3", memberId: "m3", key: "k1", data: "AAAA" };
const DEL_BACKUP: Doc = { _id: "memberPrivateBackup.m3", _type: "memberPrivateBackup", _rev: "b3", memberId: "m3", snapshot: "{}" };
const DEL_ARCHIVED: Doc = {
  _id: "memberPrivateBackup.m3.restored.20261222T000000Z",
  _type: "memberPrivateBackup",
  _rev: "b3a",
  memberId: "m3",
  snapshot: "{}",
};
// Another member whose id shares a prefix with m3: never touched by m3's deletion.
const OTHER_BACKUP: Doc = { _id: "memberPrivateBackup.m33", _type: "memberPrivateBackup", _rev: "b33", memberId: "m33", snapshot: "{}" };
const OTHER_ARCHIVED: Doc = {
  _id: "memberPrivateBackup.m33.restored.20261222T000000Z",
  _type: "memberPrivateBackup",
  _rev: "b33a",
  memberId: "m33",
  snapshot: "{}",
};
const NOW = "2026-12-22T12:00:00.000Z";

function deletionLake(extra: Doc[] = []) {
  return fakeLake([DEL_STUB, DEL_PROFILE, DEL_PHOTO, DEL_BACKUP, DEL_ARCHIVED, OTHER_BACKUP, OTHER_ARCHIVED, ...extra]);
}

async function commitDeletion(lake: ReturnType<typeof fakeLake>, memberId = "m3") {
  const loc = (await locateMember(memberId, lake.reader))!;
  const prof = (await readProfileForDeletion(loc, lake.reader))!;
  await addAccountDeletion(lake.writer.transaction() as never, loc, prof.rev, NOW, prof.storedKeys).commit();
  return { loc, prof };
}

describe("addAccountDeletion", () => {
  it("refuses a member that is not moved (step A answers 503 before it)", () => {
    const lake = fakeLake([NOT_MOVED]);
    const loc: MemberLocation = { memberId: "m1", moved: false, docId: "m1", dataRev: "a1" };
    expect(() => addAccountDeletion(lake.writer.transaction() as never, loc, "a1", NOW, ["member_name"])).toThrow(/moved/);
  });

  it("refuses a location whose docId is not the member's own profile", () => {
    const lake = deletionLake();
    const loc: MemberLocation = { memberId: "m3", moved: true, docId: "m3", dataRev: "s3" };
    expect(() => addAccountDeletion(lake.writer.transaction() as never, loc, "s3", NOW, [])).toThrow(/moved/);
  });

  it("is ONE patch on the profile pinned to the given revision, plus the photo delete, in one transaction", async () => {
    const lake = deletionLake();
    await commitDeletion(lake);
    expect(lake.commits).toHaveLength(1);
    const [tx] = lake.commits;
    expect(tx.map((m) => [m.kind, m.id])).toEqual([
      ["patch", "memberPrivate.m3"],
      ["delete", "memberPhoto.m3"],
    ]);
    expect(tx[0].rev).toBe("p3");
    // The stub, the backups and the other member are untouched.
    expect(lake.store.get("m3")).toEqual(DEL_STUB);
    expect(lake.store.has("memberPhoto.m3")).toBe(false);
    expect(lake.store.has("memberPrivateBackup.m3")).toBe(true);
    expect(lake.store.has("memberPrivateBackup.m33")).toBe(true);
  });

  it("writes the placeholder: set fields, kept fields, every other stored key gone (a legacy key included)", async () => {
    const lake = deletionLake();
    await commitDeletion(lake);
    const doc = lake.store.get("memberPrivate.m3")!;
    expect(doc).toMatchObject({
      member_name: "Exmiembro",
      disabled: true,
      accountDeletedAt: NOW,
      memberType: [],
      role: "member",
      memberId: "m3",
      ministries: ["worship", "kids"],
    });
    expect((doc.slug as { current: string }).current).toMatch(/^exmiembro-[0-9a-f]{10}$/);
    for (const gone of ["alias", "email", "passwordHash", "themePref", "photo", "lastSeen", "legacyNote"]) {
      expect(doc, gone).not.toHaveProperty(gone);
    }
    const userKeys = Object.keys(doc).filter((k) => !k.startsWith("_")).sort();
    expect(userKeys).toEqual([...ACCOUNT_DELETION_SET_FIELDS, ...ACCOUNT_DELETION_KEPT_FIELDS].sort());
    // System keys stay (the fake lake bumps `_rev`; the others are as stored).
    expect(doc._createdAt).toBe(DEL_PROFILE._createdAt);
  });

  it("unsets the fixed personal list even when the stored keys do not name them", async () => {
    const lake = deletionLake();
    const loc = (await locateMember("m3", lake.reader))!;
    await addAccountDeletion(lake.writer.transaction() as never, loc, "p3", NOW, []).commit();
    const patch = lake.commits[0][0];
    expect(patch.unset).toEqual(expect.arrayContaining([...ACCOUNT_DELETION_FIXED_UNSET]));
    expect(patch.unset).not.toContain("memberId");
    expect(patch.unset).not.toContain("ministries");
  });

  it("conflicts, writing nothing, when the profile moved since the revision", async () => {
    const lake = deletionLake();
    const loc = (await locateMember("m3", lake.reader))!;
    const tx = addAccountDeletion(lake.writer.transaction() as never, loc, "an-older-rev", NOW, ["legacyNote"]);
    await expect(tx.commit()).rejects.toMatchObject({ statusCode: 409 });
    expect(lake.store.get("memberPrivate.m3")).toEqual(DEL_PROFILE);
    expect(lake.store.has("memberPhoto.m3")).toBe(true);
  });

  it("throws when a SET key is not a member field (the writer guard's meaning holds)", async () => {
    vi.resetModules();
    vi.doMock("../memberPrivateGroq", async (orig) => {
      const real = await orig<typeof import("../memberPrivateGroq")>();
      // The schema list without `accountDeletedAt`: the SET list now names a key outside MEMBER_FIELDS.
      return { ...real, MEMBER_FIELDS: real.MEMBER_FIELDS.filter((f) => f !== "accountDeletedAt") };
    });
    try {
      const mod = await import("../memberPrivateWrite");
      const lake = deletionLake();
      const loc = (await mod.locateMember("m3", lake.reader))!;
      expect(() => mod.addAccountDeletion(lake.writer.transaction() as never, loc, "p3", NOW, [])).toThrow(
        /accountDeletedAt is not a member field/,
      );
      expect(lake.commits).toHaveLength(0);
    } finally {
      vi.doUnmock("../memberPrivateGroq");
      vi.resetModules();
    }
  });

  it("every SET key is a member field today", () => {
    for (const k of ACCOUNT_DELETION_SET_FIELDS) expect(MEMBER_FIELDS as readonly string[], k).toContain(k);
  });

  it("re-applied on a deleted location (the sweep) keeps working, and the slug is stable per id", async () => {
    const lake = deletionLake();
    await commitDeletion(lake);
    // A key came back (say, a stale write before P3); the sweep re-applies with the first timestamp.
    lake.store.set("memberPrivate.m3", { ...lake.store.get("memberPrivate.m3")!, alias: "volvió" });
    const loc = (await locateMember("m3", lake.reader))!;
    expect(loc.deleted).toBe(true);
    const prof = (await readProfileForDeletion(loc, lake.reader))!;
    await addAccountDeletion(lake.writer.transaction() as never, loc, prof.rev, prof.accountDeletedAt!, prof.storedKeys).commit();
    const doc = lake.store.get("memberPrivate.m3")!;
    expect(doc).not.toHaveProperty("alias");
    expect(doc.accountDeletedAt).toBe(NOW);
    expect(accountDeletionSet("m3", NOW).slug).toEqual(accountDeletionSet("m3", "later").slug);
    expect(accountDeletionSet("m3", NOW).slug).not.toEqual(accountDeletionSet("m4", NOW).slug);
  });
});

describe("readProfileForDeletion", () => {
  it("returns the revision, the role and names, and the stored KEYS, never passwordHash's value", async () => {
    const lake = deletionLake();
    const loc = (await locateMember("m3", lake.reader))!;
    const prof = (await readProfileForDeletion(loc, lake.reader))!;
    expect(prof).toMatchObject({
      docId: "memberPrivate.m3",
      rev: "p3",
      role: "admin",
      memberName: "Carla",
      alias: "Carlita",
      accountDeletedAt: null,
      photoExists: true,
    });
    expect(prof.storedKeys).toEqual(expect.arrayContaining(["passwordHash", "email", "legacyNote", "memberId", "_rev"]));
    const text = JSON.stringify(prof);
    expect(text).not.toContain("secret-hash-value");
    expect(text).not.toContain("carla@example.com");
    expect(text).not.toContain("nota vieja");
  });

  it("says whether the public stub is sealed (only system keys and privateSince)", async () => {
    const lake = deletionLake();
    const loc = (await locateMember("m3", lake.reader))!;
    expect((await readProfileForDeletion(loc, lake.reader))!.stubSealed).toBe(true);
    lake.store.set("m3", { ...DEL_STUB, member_name: "Carla" });
    expect((await readProfileForDeletion(loc, lake.reader))!.stubSealed).toBe(false);
  });

  it("answers null for a member that is not moved, without a read", async () => {
    const lake = fakeLake([NOT_MOVED]);
    const loc = (await locateMember("m1", lake.reader))!;
    (lake.reader as unknown as { fetch: ReturnType<typeof vi.fn> }).fetch.mockClear();
    expect(await readProfileForDeletion(loc, lake.reader)).toBeNull();
    expect((lake.reader as unknown as { fetch: ReturnType<typeof vi.fn> }).fetch).not.toHaveBeenCalled();
  });

  it("answers null when the profile is gone", async () => {
    const lake = fakeLake([DEL_STUB]);
    const loc: MemberLocation = { memberId: "m3", moved: true, docId: "memberPrivate.m3", dataRev: "p3" };
    expect(await readProfileForDeletion(loc, lake.reader)).toBeNull();
  });

  it("a live profile is dirty only through its photo (the deletion's own fields are not compared yet)", async () => {
    const withPhoto = deletionLake();
    const p1 = (await readProfileForDeletion((await locateMember("m3", withPhoto.reader))!, withPhoto.reader))!;
    expect(p1).toMatchObject({ dirty: true, photoExists: true });
    const noPhoto = fakeLake([DEL_STUB, DEL_PROFILE]);
    const p2 = (await readProfileForDeletion((await locateMember("m3", noPhoto.reader))!, noPhoto.reader))!;
    expect(p2).toMatchObject({ dirty: false, photoExists: false });
  });

  it("a clean placeholder is not dirty, and accountDeletedAt keeps its first value out of the comparison", async () => {
    const lake = deletionLake();
    await commitDeletion(lake);
    const prof = (await readProfileForDeletion((await locateMember("m3", lake.reader))!, lake.reader))!;
    expect(prof).toMatchObject({ accountDeletedAt: NOW, dirty: false, photoExists: false });
  });

  it("a placeholder is dirty when a key came back, a SET field differs, or the photo is back", async () => {
    const cases: [string, (d: Doc) => Doc][] = [
      ["a stored key came back", (d) => ({ ...d, email: "x@example.com" })],
      ["an unknown key came back", (d) => ({ ...d, legacyNote: "otra" })],
      ["a SET field differs", (d) => ({ ...d, member_name: "Carla" })],
      ["disabled flipped", (d) => ({ ...d, disabled: false })],
    ];
    for (const [label, mutate] of cases) {
      const lake = deletionLake();
      await commitDeletion(lake);
      lake.store.set("memberPrivate.m3", mutate(lake.store.get("memberPrivate.m3")!));
      const prof = (await readProfileForDeletion((await locateMember("m3", lake.reader))!, lake.reader))!;
      expect(prof.dirty, label).toBe(true);
      expect(prof.photoExists, label).toBe(false);
    }
    const lake = deletionLake();
    await commitDeletion(lake);
    lake.store.set("memberPhoto.m3", DEL_PHOTO);
    const prof = (await readProfileForDeletion((await locateMember("m3", lake.reader))!, lake.reader))!;
    expect(prof).toMatchObject({ dirty: true, photoExists: true });
  });
});

describe("deleteMemberBackups", () => {
  const tokens = { hasTokens: () => true };

  it("deletes the backup and the archived ones by explicit id, never the profile, the photo or another member's", async () => {
    const lake = deletionLake();
    const n = await deleteMemberBackups("m3", { reader: lake.reader, writer: lake.writer, ...tokens });
    expect(n).toBe(2);
    expect(lake.commits).toHaveLength(1);
    expect(lake.commits[0].map((m) => [m.kind, m.id])).toEqual([
      ["delete", "memberPrivateBackup.m3"],
      ["delete", "memberPrivateBackup.m3.restored.20261222T000000Z"],
    ]);
    expect(lake.store.has("memberPrivate.m3")).toBe(true);
    expect(lake.store.has("memberPhoto.m3")).toBe(true);
    expect(lake.store.has("m3")).toBe(true);
    expect(lake.store.has("memberPrivateBackup.m33")).toBe(true);
    expect(lake.store.has("memberPrivateBackup.m33.restored.20261222T000000Z")).toBe(true);
  });

  it("is idempotent: a second run finds no archived backup and deletes nothing", async () => {
    const lake = deletionLake();
    await deleteMemberBackups("m3", { reader: lake.reader, writer: lake.writer, ...tokens });
    const before = new Map(lake.store);
    const n = await deleteMemberBackups("m3", { reader: lake.reader, writer: lake.writer, ...tokens });
    // Only the fixed backup id is named again; deleting an absent id is a no-op.
    expect(n).toBe(1);
    expect(lake.commits[1].map((m) => m.id)).toEqual(["memberPrivateBackup.m3"]);
    expect(lake.store).toEqual(before);
  });

  it("keeps every backup while the public stub still holds fields (the backup is what seal needs)", async () => {
    const lake = deletionLake();
    lake.store.set("m3", { ...DEL_STUB, email: "carla@example.com" });
    await expect(deleteMemberBackups("m3", { reader: lake.reader, writer: lake.writer, ...tokens })).rejects.toThrow(/not sealed/);
    expect(lake.commits).toHaveLength(0);
    expect(lake.store.has("memberPrivateBackup.m3")).toBe(true);
  });

  it("refuses an untokened client before any read or write", async () => {
    const lake = deletionLake();
    await expect(
      deleteMemberBackups("m3", { reader: lake.reader, writer: lake.writer, hasTokens: () => false }),
    ).rejects.toThrow(/tokens/);
    expect((lake.reader as unknown as { fetch: ReturnType<typeof vi.fn> }).fetch).not.toHaveBeenCalled();
    expect(lake.commits).toHaveLength(0);
  });

  it("by default reads the two Sanity tokens from the environment, and refuses when one is missing", async () => {
    const saved = { w: process.env.SANITY_WRITE_TOKEN, r: process.env.SANITY_API_READ_TOKEN };
    try {
      process.env.SANITY_WRITE_TOKEN = "w";
      delete process.env.SANITY_API_READ_TOKEN;
      const lake = deletionLake();
      await expect(deleteMemberBackups("m3", { reader: lake.reader, writer: lake.writer })).rejects.toThrow(/tokens/);
      expect(lake.commits).toHaveLength(0);
      process.env.SANITY_API_READ_TOKEN = "r";
      expect(await deleteMemberBackups("m3", { reader: lake.reader, writer: lake.writer })).toBe(2);
    } finally {
      for (const [k, v] of [["SANITY_WRITE_TOKEN", saved.w], ["SANITY_API_READ_TOKEN", saved.r]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it("refuses an empty member id", async () => {
    const lake = deletionLake();
    await expect(deleteMemberBackups("", { reader: lake.reader, writer: lake.writer, ...tokens })).rejects.toThrow(/member id/);
  });

  it("throws when the commit fails", async () => {
    const lake = deletionLake();
    const writer = {
      transaction: () => ({
        delete() { return this; },
        commit: async () => { throw new Error("lake down"); },
      }) as never,
    };
    await expect(deleteMemberBackups("m3", { reader: lake.reader, writer, ...tokens })).rejects.toThrow(/lake down/);
  });
});

describe("listRecentAccountDeletions", () => {
  it("lists the member ids of profiles deleted after `since`, once each", async () => {
    const lake = fakeLake([
      { _id: "memberPrivate.a", _type: "memberPrivate", _rev: "1", memberId: "a", accountDeletedAt: "2026-12-20T00:00:00Z" },
      { _id: "memberPrivate.b", _type: "memberPrivate", _rev: "1", memberId: "b", accountDeletedAt: "2026-12-01T00:00:00Z" },
      { _id: "memberPrivate.c", _type: "memberPrivate", _rev: "1", memberId: "c" },
      // Not a profile: a stub carrying the field (never written, but the filter is by type).
      { _id: "d", _type: "teamMembers", _rev: "1", accountDeletedAt: "2026-12-21T00:00:00Z" },
    ]);
    expect(await listRecentAccountDeletions("2026-12-15T00:00:00Z", lake.reader)).toEqual(["a"]);
    expect(await listRecentAccountDeletions("2026-11-01T00:00:00Z", lake.reader)).toEqual(expect.arrayContaining(["a", "b"]));
    expect(await listRecentAccountDeletions("2026-12-25T00:00:00Z", lake.reader)).toEqual([]);
  });
});

describe("listAccountDeletionLeftovers", () => {
  it("lists deleted accounts of any age that still have a photo or a backup, and nobody else", async () => {
    const lake = fakeLake([
      // Deleted long ago, backups and a photo left behind.
      { _id: "memberPrivate.old", _type: "memberPrivate", _rev: "1", memberId: "old", accountDeletedAt: "2025-01-01T00:00:00Z" },
      { _id: "memberPrivateBackup.old", _type: "memberPrivateBackup", _rev: "1", memberId: "old" },
      { _id: "memberPrivateBackup.old.restored.x", _type: "memberPrivateBackup", _rev: "1", memberId: "old" },
      { _id: "memberPhoto.old", _type: "memberPhoto", _rev: "1", memberId: "old" },
      // Deleted and clean.
      { _id: "memberPrivate.clean", _type: "memberPrivate", _rev: "1", memberId: "clean", accountDeletedAt: "2026-12-20T00:00:00Z" },
      // A live member with a backup and a photo: not a leftover.
      { _id: "memberPrivate.live", _type: "memberPrivate", _rev: "1", memberId: "live" },
      { _id: "memberPrivateBackup.live", _type: "memberPrivateBackup", _rev: "1", memberId: "live" },
      { _id: "memberPhoto.live", _type: "memberPhoto", _rev: "1", memberId: "live" },
    ]);
    expect(await listAccountDeletionLeftovers(lake.reader)).toEqual(["old"]);
  });
});

describe("the writer refuses a deleted account (P3)", () => {
  it("addMemberPatch throws MemberDeletedError for a deleted location, writing nothing", async () => {
    const lake = deletionLake();
    await commitDeletion(lake);
    const loc = (await locateMember("m3", lake.reader))!;
    expect(loc).toMatchObject({ moved: true, deleted: true });
    expect(() => addMemberPatch(lake.writer.transaction() as never, loc, loc.dataRev, { set: { email: "x@example.com" } })).toThrow(
      MemberDeletedError,
    );
  });

  it("guarded and unguarded commits throw it too, and the placeholder stays as it was", async () => {
    const lake = deletionLake();
    await commitDeletion(lake);
    const before = lake.store.get("memberPrivate.m3");
    const rev = before!._rev;
    await expect(commitMemberGuarded("m3", rev, { set: { member_name: "Carla" } }, lake)).rejects.toBeInstanceOf(MemberDeletedError);
    await expect(commitMemberUnguarded("m3", () => ({ set: { lastSeen: NOW } }), lake)).rejects.toBeInstanceOf(MemberDeletedError);
    expect(lake.store.get("memberPrivate.m3")).toEqual(before);
  });

  it("locateMember reports deleted for a not-moved member whose own document carries the field", async () => {
    const lake = fakeLake([{ ...NOT_MOVED, accountDeletedAt: NOW }]);
    expect(await locateMember("m1", lake.reader)).toMatchObject({ moved: false, deleted: true });
  });

  it("commitMemberPhoto answers not_found for a deleted location and stores no photo", async () => {
    const lake = deletionLake();
    await commitDeletion(lake);
    const commitsBefore = lake.commits.length;
    const res = await commitMemberPhoto(
      "m3",
      { key: "k2", sha256: "h2", data: "BBBB", contentType: "image/jpeg" },
      { reader: lake.reader, writer: lake.writer, now: NOW },
    );
    expect(res).toEqual({ ok: false, reason: "not_found" });
    expect(lake.commits.length).toBe(commitsBefore);
    expect(lake.store.has("memberPhoto.m3")).toBe(false);
  });
});
