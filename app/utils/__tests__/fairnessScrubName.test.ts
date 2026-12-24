// AD1 (account self-deletion, spec 2026-12-15 D3 C.1 and C.4, D7): the two `fairnessMonth` owner
// functions. `scrubFairnessName` renames a deleted member's items to «Exmiembro» and nothing else: the
// record's content hash (which excludes `name`) still equals the stored one, so the month stays intact,
// and its `blocks`, roles, stamps and other people are byte-equal. `countFairnessMonthsListing` is the
// tokened count C.4 reads before a hard delete. Clients are injected (the module holds none); the lake
// runs real GROQ and applies keyed patch paths with real revision checks.

import { describe, expect, it } from "vitest";
import type { SanityClient } from "@sanity/client";

import {
  buildFairnessMonthDocument,
  contentHashOfStored,
  countFairnessMonthsListing,
  isIntact,
  personKey,
  scrubFairnessName,
} from "../fairnessMonthWriteRequest";
import type { FairnessMonthBody, RoleKey, Status } from "../fairnessVocabulary";
import { createFakeLake, type FakeLake } from "./__fixtures__/fakeLake";

const OUT: Record<RoleKey, Status> = {
  "Sun.Lead": "out", "Sat.Lead": "out", "Sun.BGV": "out", "Sat.BGV": "out", "Sun.Choir": "out", "Sat.Choir": "out",
};

const ALMA = "m-alma";
const BRUNO = "m-bruno";

function body(month: string, people: string[]): FairnessMonthBody {
  return {
    month,
    people: people.map((memberId) => ({
      memberId,
      roles: { ...OUT, "Sun.BGV": "in" },
      exactRules: [],
      exempt: false,
      blocks: [{ date: `${month}-04`, unavailable: true, excludedRoles: [] }],
    })),
    presence: [],
  };
}

function record(month: string, people: string[]) {
  return buildFairnessMonthDocument({
    body: body(month, people),
    source: "manual",
    engine: "v3",
    environment: "production",
    recordedAt: "2026-09-30T12:00:00.000Z",
    recordedBy: "m-admin",
    names: new Map([[ALMA, "Alma"], [BRUNO, "Bruno Dueñas"]]),
  }) as unknown as Record<string, unknown> & { _id: string };
}

interface Harness {
  lake: FakeLake;
  reads: string[];
  commits: number;
  /** How many of the next commits find their month moved first (a concurrent re-registration). */
  movesBeforeCommit: number;
  read: SanityClient;
  write: SanityClient;
}

function harness(docs: Array<Record<string, unknown> & { _id: string }>, opts: { readToken?: string; writeToken?: string } = {}): Harness {
  const lake = createFakeLake();
  for (const d of docs) lake.putDoc(d);
  const h = { lake, reads: [] as string[], commits: 0, movesBeforeCommit: 0 } as Harness;
  h.read = {
    config: () => ({ token: opts.readToken ?? "read-token", perspective: "published", useCdn: false }),
    fetch: async (query: string, params: Record<string, unknown>) => {
      h.reads.push(query);
      return lake.fetch(query, params);
    },
  } as unknown as SanityClient;
  h.write = {
    config: () => ({ token: opts.writeToken ?? "write-token" }),
    transaction() {
      const inner = lake.writeClient.transaction();
      const ids: string[] = [];
      const tx = {
        patch(id: string, fn: Parameters<typeof inner.patch>[1]) {
          ids.push(id);
          inner.patch(id, fn);
          return tx;
        },
        async commit() {
          if (h.movesBeforeCommit > 0) {
            h.movesBeforeCommit--;
            for (const id of ids) {
              const cur = lake.docs.get(id)!;
              lake.docs.set(id, { ...cur, _rev: `moved-${h.movesBeforeCommit}` });
            }
          }
          const out = await inner.commit();
          h.commits++;
          return out;
        },
      };
      return tx;
    },
  } as unknown as SanityClient;
  return h;
}

type Person = { _key: string; member: { _ref: string }; name: string; blocks: unknown; roles: unknown };
const peopleOf = (h: Harness, id: string) => (h.lake.docs.get(id)!.people as Person[]);

describe("scrubFairnessName (AD1 D3 C.1)", () => {
  it("renames only the member's items, keeps the content hash, blocks, stamps and other people", async () => {
    const oct = record("2026-10", [ALMA, BRUNO]);
    const nov = record("2026-11", [ALMA]);
    const dec = record("2026-12", [BRUNO]);
    const h = harness([oct, nov, dec]);
    const before = structuredClone(Object.fromEntries([...h.lake.docs].map(([k, v]) => [k, v])));

    expect(await scrubFairnessName(ALMA, { clients: { read: h.read, write: h.write } })).toBe(2);
    expect(h.commits).toBe(2);

    for (const id of [oct._id, nov._id]) {
      const stored = h.lake.docs.get(id)!;
      const prev = before[id] as Record<string, unknown>;
      // The hash excludes `name`: recomputed from what is stored now, it still equals the stored hash.
      expect(contentHashOfStored(stored)).toBe(stored.contentHash);
      expect(stored.contentHash).toBe(prev.contentHash);
      expect(isIntact(stored)).toBe(true);
      for (const stamp of ["recordedAt", "recordedBy", "source", "engine", "environment", "month", "schemaVersion", "presence"]) {
        expect(stored[stamp], stamp).toEqual(prev[stamp]);
      }
      const alma = peopleOf(h, id).find((p) => p.member._ref === ALMA)!;
      const almaBefore = (prev.people as Person[]).find((p) => p.member._ref === ALMA)!;
      expect(alma.name).toBe("Exmiembro");
      expect(alma._key).toBe(personKey(ALMA));
      expect(alma.blocks).toEqual(almaBefore.blocks);
      expect(alma.roles).toEqual(almaBefore.roles);
      expect({ ...alma, name: almaBefore.name }).toEqual(almaBefore);
    }
    expect(peopleOf(h, oct._id).find((p) => p.member._ref === BRUNO)!.name).toBe("Bruno Dueñas");
    // A month that does not list the member is untouched, revision included.
    expect(h.lake.docs.get(dec._id)).toEqual(before[dec._id]);
  });

  it("is idempotent: a second run commits nothing and answers 0", async () => {
    const h = harness([record("2026-10", [ALMA, BRUNO])]);
    await scrubFairnessName(ALMA, { clients: { read: h.read, write: h.write } });
    const commits = h.commits;
    expect(await scrubFairnessName(ALMA, { clients: { read: h.read, write: h.write } })).toBe(0);
    expect(h.commits).toBe(commits);
  });

  it("pins each write to the month's revision: one conflict re-reads that month and retries", async () => {
    const oct = record("2026-10", [ALMA]);
    const h = harness([oct]);
    h.movesBeforeCommit = 1;
    expect(await scrubFairnessName(ALMA, { clients: { read: h.read, write: h.write } })).toBe(1);
    expect(h.commits).toBe(1);
    // The list read, then the re-read of the one month.
    expect(h.reads).toHaveLength(2);
    expect(peopleOf(h, oct._id)[0].name).toBe("Exmiembro");
  });

  it("throws on a second conflict, having written nothing", async () => {
    const oct = record("2026-10", [ALMA]);
    const h = harness([oct]);
    h.movesBeforeCommit = 2;
    await expect(scrubFairnessName(ALMA, { clients: { read: h.read, write: h.write } })).rejects.toThrow(/fairness scrub/);
    expect(h.commits).toBe(0);
    expect(peopleOf(h, oct._id)[0].name).toBe("Alma");
  });

  it("throws on a failed write that is not a conflict, without retrying", async () => {
    const oct = record("2026-10", [ALMA]);
    const h = harness([oct]);
    h.lake.hooks.failCommit = Object.assign(new Error(`down for ${ALMA}`), { statusCode: 503 });
    const err = await scrubFairnessName(ALMA, { clients: { read: h.read, write: h.write } }).catch((e: Error) => e);
    expect((err as Error).message).toMatch(/write failed status=503/);
    expect((err as Error).message).not.toContain(ALMA);
    expect(h.reads).toHaveLength(1);
  });

  it("re-reads after a conflict and writes nothing when the month no longer lists the member", async () => {
    const oct = record("2026-10", [ALMA, BRUNO]);
    const h = harness([oct]);
    // The month is re-registered without Alma before the commit.
    h.lake.hooks.beforeCommit = () => {
      h.lake.docs.set(oct._id, { ...(record("2026-10", [BRUNO]) as Record<string, unknown> & { _id: string }), _rev: "replaced" });
    };
    expect(await scrubFairnessName(ALMA, { clients: { read: h.read, write: h.write } })).toBe(0);
    expect(peopleOf(h, oct._id).map((p) => p.name)).toEqual(["Bruno Dueñas"]);
  });

  it("refuses an untokened read client, or a write client without a token, BEFORE any read", async () => {
    const h1 = harness([record("2026-10", [ALMA])], { readToken: "" });
    await expect(scrubFairnessName(ALMA, { clients: { read: h1.read, write: h1.write } })).rejects.toThrow(/read token/);
    expect(h1.reads).toHaveLength(0);
    const h2 = harness([record("2026-10", [ALMA])], { writeToken: "" });
    await expect(scrubFairnessName(ALMA, { clients: { read: h2.read, write: h2.write } })).rejects.toThrow(/write token/);
    expect(h2.reads).toHaveLength(0);
  });

  it("refuses an empty or non-string member id before any read", async () => {
    const h = harness([record("2026-10", [ALMA])]);
    for (const bad of ["", undefined, 7, "has space"]) {
      await expect(scrubFairnessName(bad as string, { clients: { read: h.read, write: h.write } })).rejects.toThrow();
    }
    expect(h.reads).toHaveLength(0);
  });

  it("throws on a failed read and on a read that answers no list", async () => {
    const h = harness([]);
    const failing = { config: h.read.config, fetch: async () => { throw new Error("nope"); } } as unknown as SanityClient;
    await expect(scrubFairnessName(ALMA, { clients: { read: failing, write: h.write } })).rejects.toThrow(/read failed/);
    const noList = { config: h.read.config, fetch: async () => null } as unknown as SanityClient;
    await expect(scrubFairnessName(ALMA, { clients: { read: noList, write: h.write } })).rejects.toThrow(/no list/);
  });

  it("addresses an item whose _key cannot be spliced by its index, under the same revision pin", async () => {
    const sets: Array<{ id: string; rev?: string; set?: Record<string, unknown> }> = [];
    const read = {
      config: () => ({ token: "t", perspective: "published", useCdn: false }),
      fetch: async () => [
        { _id: "fairnessMonth.2026-10", _rev: "r1", people: [{ _key: "ok", ref: BRUNO, name: "B" }, { _key: 'x"]', ref: ALMA, name: "A" }] },
      ],
    } as unknown as SanityClient;
    const write = {
      config: () => ({ token: "w" }),
      transaction() {
        const tx = {
          patch(id: string, fn: (p: unknown) => unknown) {
            const rec: { id: string; rev?: string; set?: Record<string, unknown> } = { id };
            const p = {
              ifRevisionId(rev: string) { rec.rev = rev; return p; },
              set(v: Record<string, unknown>) { rec.set = v; return p; },
            };
            fn(p);
            sets.push(rec);
            return tx;
          },
          commit: async () => ({}),
        };
        return tx;
      },
    } as unknown as SanityClient;
    expect(await scrubFairnessName(ALMA, { clients: { read, write } })).toBe(1);
    expect(sets).toEqual([{ id: "fairnessMonth.2026-10", rev: "r1", set: { "people[1].name": "Exmiembro" } }]);
  });
});

describe("countFairnessMonthsListing (AD1 D3 C.4)", () => {
  it("counts the months whose people list the member", async () => {
    const h = harness([record("2026-10", [ALMA, BRUNO]), record("2026-11", [ALMA]), record("2026-12", [BRUNO])]);
    expect(await countFairnessMonthsListing(ALMA, { clients: { read: h.read } })).toBe(2);
    expect(await countFairnessMonthsListing("m-nobody", { clients: { read: h.read } })).toBe(0);
    expect(h.reads[0]).toContain('count(*[_type == "fairnessMonth" && $member in people[].member._ref])');
  });

  it("with a month, counts only from it on (the admin's delete); a bad month throws before any read", async () => {
    const h = harness([record("2026-10", [ALMA]), record("2026-11", [ALMA]), record("2026-12", [ALMA]), record("2027-01", [BRUNO])]);
    expect(await countFairnessMonthsListing(ALMA, { clients: { read: h.read } }, "2026-11")).toBe(2);
    expect(await countFairnessMonthsListing(ALMA, { clients: { read: h.read } }, "2027-01")).toBe(0);
    const reads = h.reads.length;
    await expect(countFairnessMonthsListing(ALMA, { clients: { read: h.read } }, "")).rejects.toThrow(/no valid month/);
    expect(h.reads).toHaveLength(reads);
  });

  it("still counts a month after the scrub (the blocks stay as history)", async () => {
    const h = harness([record("2026-10", [ALMA])]);
    await scrubFairnessName(ALMA, { clients: { read: h.read, write: h.write } });
    expect(await countFairnessMonthsListing(ALMA, { clients: { read: h.read } })).toBe(1);
  });

  it("refuses an untokened read client before the read, and throws on a failed read or a non-count", async () => {
    const h = harness([record("2026-10", [ALMA])], { readToken: "" });
    await expect(countFairnessMonthsListing(ALMA, { clients: { read: h.read } })).rejects.toThrow(/read token/);
    expect(h.reads).toHaveLength(0);
    const cfg = () => ({ token: "t", perspective: "published", useCdn: false });
    const failing = { config: cfg, fetch: async () => { throw Object.assign(new Error(ALMA), { statusCode: 500 }); } } as unknown as SanityClient;
    const err = await countFairnessMonthsListing(ALMA, { clients: { read: failing } }).catch((e: Error) => e);
    expect((err as Error).message).toBe("fairness count: the read failed status=500");
    const notCount = { config: cfg, fetch: async () => null } as unknown as SanityClient;
    await expect(countFairnessMonthsListing(ALMA, { clients: { read: notCount } })).rejects.toThrow(/no count/);
    await expect(countFairnessMonthsListing("", { clients: { read: notCount } })).rejects.toThrow();
  });
});
