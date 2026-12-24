// AD1 (account self-deletion, spec docs/superpowers/specs/2026-12-15-account-deletion-design.md D3 C.1,
// C.3, D7): the owner functions that erase a deleted member's private records, one per module that owns
// the type. Each one is run against the in-memory Content Lake (real GROQ) through a client that records
// every read and every transaction, so each test can assert: the member's documents go and nobody
// else's; the delete is by explicit id, in ONE transaction; a re-run finds nothing and commits nothing;
// an untokened client is refused before any read; every failure throws.
//
// `scrubFairnessName` and `countFairnessMonthsListing` (injected clients, no module-level client) have
// their own file, `fairnessScrubName.test.ts`.

import { readFileSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));
vi.mock("@/sanity/lib/serverClient", () => ({ writeClient: {}, serverClient: {} }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() }, rawIntegrityClient: { fetch: vi.fn() } }));
// Their own writers are not under test here (and other work edits them): keep them out of the import graph.
vi.mock("@/app/utils/memberAccess", () => ({ getMemberAccess: vi.fn() }));
vi.mock("@/app/utils/memberPrivateWrite", () => ({ commitMemberGuarded: vi.fn(), commitMemberUnguarded: vi.fn() }));

import { createFakeLake, type FakeLake } from "./__fixtures__/fakeLake";
import { deleteMemberChatUsage } from "@/app/utils/adminChatServer";
import { deleteMemberLoginEvents } from "@/app/utils/loginEventCommit";
import { deleteOwnFeed } from "@/app/utils/calendarFeedCommit";
import { deletePasswordAttempts } from "@/app/utils/memberPasswordCommit";
import { forgetMemberDevices } from "@/app/utils/appPushDeviceCommit";
import { deleteMemberNoticeState } from "@/app/utils/memberNoticeCommit";

const M = "m-1";
const OTHER = "m-2";

interface Recorder {
  reads: number;
  /** Transactions opened. */
  opened: number;
  /** Each committed transaction's deleted ids, in order. */
  commits: string[][];
  failRead: unknown;
  readAnswer: unknown;
}

/** A client over the lake that records reads and transactions and refuses a delete that is not an id. */
function recordingClient(lake: FakeLake, rec: Recorder) {
  return {
    async fetch(query: string, params: Record<string, unknown>) {
      rec.reads++;
      if (rec.failRead) throw rec.failRead;
      if (rec.readAnswer !== undefined) return rec.readAnswer;
      return lake.fetch(query, params);
    },
    transaction() {
      rec.opened++;
      const inner = lake.writeClient.transaction();
      const ids: string[] = [];
      const tx = {
        delete(id: string) {
          // A delete-by-query (`{ query }`) would land here as an object.
          if (typeof id !== "string") throw new Error("delete by query");
          ids.push(id);
          inner.delete(id);
          return tx;
        },
        async commit() {
          const out = await inner.commit();
          rec.commits.push(ids);
          return out;
        },
      };
      return tx;
    },
  };
}

interface Case {
  name: string;
  run: (memberId: string, deps: { client: ReturnType<typeof recordingClient>; hasWriteToken: () => boolean }) => Promise<number>;
  /** Seeded documents: the member's (`mine`) and everyone else's (`theirs`, which must survive). */
  mine: Array<Record<string, unknown> & { _id: string }>;
  theirs: Array<Record<string, unknown> & { _id: string }>;
}

const ref = (id: string) => ({ _type: "reference", _ref: id, _weak: true });

const CASES: Case[] = [
  {
    name: "deleteMemberChatUsage (adminChatServer.ts): adminChatUsage.<id>.*",
    run: (id, deps) => deleteMemberChatUsage(id, deps),
    mine: [
      { _id: `adminChatUsage.${M}.2026-10`, _type: "adminChatUsage", member: ref(M), month: "2026-10" },
      { _id: `adminChatUsage.${M}.2026-11`, _type: "adminChatUsage", member: ref(M), month: "2026-11" },
    ],
    theirs: [
      { _id: `adminChatUsage.${OTHER}.2026-10`, _type: "adminChatUsage", member: ref(OTHER), month: "2026-10" },
      // A longer id that starts with this member's: the prefix alone would match it.
      { _id: `adminChatUsage.${M}.x.2026-10`, _type: "adminChatUsage", member: ref(`${M}.x`), month: "2026-10" },
    ],
  },
  {
    name: "deleteMemberLoginEvents (loginEventCommit.ts): every loginEvent with member._ref == id",
    run: (id, deps) => deleteMemberLoginEvents(id, deps),
    mine: [
      { _id: "loginEvent.11111111-1111-4111-8111-111111111111", _type: "loginEvent", member: { _type: "reference", _ref: M }, email: "a@example.com" },
      // A legacy public id, from before the dotted ids.
      { _id: "ev-legacy-1", _type: "loginEvent", member: { _type: "reference", _ref: M }, email: "a@example.com" },
    ],
    theirs: [
      { _id: "loginEvent.22222222-2222-4222-8222-222222222222", _type: "loginEvent", member: { _type: "reference", _ref: OTHER } },
    ],
  },
  {
    name: "deleteOwnFeed (calendarFeedCommit.ts): calendarFeed.<id>",
    run: (id, deps) => deleteOwnFeed(id, deps),
    mine: [{ _id: `calendarFeed.${M}`, _type: "calendarFeed", member: ref(M), generation: 3 }],
    theirs: [{ _id: `calendarFeed.${OTHER}`, _type: "calendarFeed", member: ref(OTHER), generation: 1 }],
  },
  {
    name: "deletePasswordAttempts (memberPasswordCommit.ts): passwordAttempts.<id>",
    run: (id, deps) => deletePasswordAttempts(id, deps),
    mine: [{ _id: `passwordAttempts.${M}`, _type: "passwordAttempts", member: ref(M), count: 4 }],
    theirs: [{ _id: `passwordAttempts.${OTHER}`, _type: "passwordAttempts", member: ref(OTHER), count: 1 }],
  },
  {
    name: "forgetMemberDevices (appPushDeviceCommit.ts): every appPushDevice with member == id",
    run: (id, deps) => forgetMemberDevices(id, deps),
    mine: [
      { _id: "appPushDevice.aaa", _type: "appPushDevice", member: M, origin: "https://a.example", token: "t1" },
      { _id: "appPushDevice.bbb", _type: "appPushDevice", member: M, origin: "https://b.example", token: "t2" },
    ],
    theirs: [{ _id: "appPushDevice.ccc", _type: "appPushDevice", member: OTHER, origin: "https://a.example", token: "t3" }],
  },
  {
    name: "deleteMemberNoticeState (memberNoticeCommit.ts): every memberNoticeState with member == id",
    run: (id, deps) => deleteMemberNoticeState(id, deps),
    mine: [
      { _id: `memberNoticeState.production.${M}`, _type: "memberNoticeState", member: M, readIds: [] },
      { _id: `memberNoticeState.preview.${M}`, _type: "memberNoticeState", member: M, readIds: [] },
      // Found by its id alone, in case a state document ever lacked the field.
      { _id: `memberNoticeState.local.${M}`, _type: "memberNoticeState", readIds: [] },
    ],
    theirs: [
      { _id: `memberNoticeState.production.${OTHER}`, _type: "memberNoticeState", member: OTHER, readIds: [] },
      // The avisos are shared history: they stay.
      { _id: "memberNotice.00000000-0000-4000-8000-000000000001", _type: "memberNotice", recipients: [M, OTHER] },
    ],
  },
];

for (const c of CASES) {
  describe(c.name, () => {
    let lake: FakeLake;
    let rec: Recorder;
    let client: ReturnType<typeof recordingClient>;
    const tokened = () => true;

    beforeEach(() => {
      lake = createFakeLake();
      for (const d of [...c.mine, ...c.theirs]) lake.putDoc(d);
      rec = { reads: 0, opened: 0, commits: [], failRead: null, readAnswer: undefined };
      client = recordingClient(lake, rec);
    });

    it("deletes the member's documents by explicit id in ONE transaction, and nobody else's", async () => {
      const n = await c.run(M, { client, hasWriteToken: tokened });
      expect(n).toBe(c.mine.length);
      expect(rec.commits).toHaveLength(1);
      expect([...rec.commits[0]].sort()).toEqual(c.mine.map((d) => d._id).sort());
      for (const d of c.mine) expect(lake.docs.has(d._id), d._id).toBe(false);
      for (const d of c.theirs) expect(lake.docs.has(d._id), d._id).toBe(true);
    });

    it("is idempotent: a second run reads, finds nothing, opens no transaction and answers 0", async () => {
      await c.run(M, { client, hasWriteToken: tokened });
      const before = { reads: rec.reads, opened: rec.opened, commits: rec.commits.length };
      expect(await c.run(M, { client, hasWriteToken: tokened })).toBe(0);
      expect(rec.reads).toBe(before.reads + 1);
      expect(rec.opened).toBe(before.opened);
      expect(rec.commits).toHaveLength(before.commits);
    });

    it("refuses an untokened client BEFORE any read", async () => {
      await expect(c.run(M, { client, hasWriteToken: () => false })).rejects.toThrow(/SANITY_WRITE_TOKEN/);
      expect(rec.reads).toBe(0);
      expect(rec.opened).toBe(0);
      for (const d of c.mine) expect(lake.docs.has(d._id)).toBe(true);
    });

    it("refuses an empty or non-string member id before any read", async () => {
      await expect(c.run("", { client, hasWriteToken: tokened })).rejects.toThrow();
      await expect(c.run(undefined as unknown as string, { client, hasWriteToken: tokened })).rejects.toThrow();
      await expect(c.run(42 as unknown as string, { client, hasWriteToken: tokened })).rejects.toThrow();
      expect(rec.reads).toBe(0);
    });

    it("throws on a failed read, with a message that names no id", async () => {
      rec.failRead = Object.assign(new Error(`boom on ${M}`), { statusCode: 503 });
      const err = await c.run(M, { client, hasWriteToken: tokened }).catch((e: Error) => e);
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).not.toContain(M);
      expect(rec.opened).toBe(0);
    });

    it("throws when the read answers no list", async () => {
      rec.readAnswer = null;
      await expect(c.run(M, { client, hasWriteToken: tokened })).rejects.toThrow();
      expect(rec.opened).toBe(0);
    });

    it("throws on a failed commit, with a message that names no id, and deletes nothing", async () => {
      lake.hooks.failCommit = Object.assign(new Error(`commit failed for ${c.mine[0]._id}`), { statusCode: 500 });
      const err = await c.run(M, { client, hasWriteToken: tokened }).catch((e: Error) => e);
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).not.toContain(M);
      expect(rec.commits).toHaveLength(0);
      for (const d of c.mine) expect(lake.docs.has(d._id)).toBe(true);
    });

    it("answers 0 with no transaction for a member who has none", async () => {
      expect(await c.run("m-nobody", { client, hasWriteToken: tokened })).toBe(0);
      expect(rec.opened).toBe(0);
    });
  });
}

// Every owner function is the account deletion's: its only caller outside its own module is the
// orchestrator (subset now, so this stays green while that file is written).
describe("the AD1 owner functions are called only by the account self-deletion", () => {
  const REPO = path.resolve(__dirname, "../../..");
  const OWNERS: Record<string, string> = {
    scrubFairnessName: "app/utils/fairnessMonthWriteRequest.ts",
    countFairnessMonthsListing: "app/utils/fairnessMonthWriteRequest.ts",
    deleteMemberChatUsage: "app/utils/adminChatServer.ts",
    deleteMemberLoginEvents: "app/utils/loginEventCommit.ts",
    deleteOwnFeed: "app/utils/calendarFeedCommit.ts",
    deletePasswordAttempts: "app/utils/memberPasswordCommit.ts",
    forgetMemberDevices: "app/utils/appPushDeviceCommit.ts",
    deleteMemberNoticeState: "app/utils/memberNoticeCommit.ts",
  };
  // «Eliminar miembro» (`deleteMember`) asks the fairness records of this month on before it deletes; a read.
  const ALSO: Record<string, string[]> = { countFairnessMonthsListing: ["app/utils/memberCommit.ts"] };
  // Working-tree files (not only tracked ones), so a new caller fails before it is staged.
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "app", "scripts", "auth.ts"], {
    cwd: REPO,
    encoding: "utf8",
  })
    .split("\n")
    .filter((f) => /\.(ts|tsx|mjs|js)$/.test(f) && !/(^|\/)__tests__\//.test(f) && !/\.test\./.test(f));

  it("reads a real inventory", () => {
    expect(files.length).toBeGreaterThan(100);
  });

  for (const [fn, owner] of Object.entries(OWNERS)) {
    it(`${fn} is declared in ${owner} and called only by ${["app/utils/memberSelfDeleteCommit.ts", ...(ALSO[fn] ?? [])].join(" and ")}`, () => {
      expect(readFileSync(path.join(REPO, owner), "utf8")).toMatch(new RegExp(`export async function ${fn}\\(`));
      const callers: string[] = [];
      for (const f of files) {
        if (f === owner) continue;
        let src: string;
        try {
          src = readFileSync(path.join(REPO, f), "utf8");
        } catch {
          continue; // listed but removed from the working tree
        }
        const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
        if (new RegExp(`\\b${fn}\\s*\\(`).test(code)) callers.push(f);
      }
      expect(callers.filter((f) => f !== "app/utils/memberSelfDeleteCommit.ts")).toEqual(ALSO[fn] ?? []);
    });
  }
});
