// `GET|POST /api/admin/solver-config` — the shared planner rule set (P6).
//
// Four properties, each of which is a way the live rules could have been lost:
//
//   · the route can never CREATE the document — only the seed script may, so the
//     first Guardar from a browser holding no rules cannot mint the shared
//     document out of `DEFAULT_SOLVER_CONFIG`;
//   · a stale `_rev` is rejected — two admins with the panel open must not
//     silently overwrite each other's whole rule set;
//   · what it stores carries a `_key` on every array item, minted from the `id`
//     a freshly `uid()`ed rule already has;
//   · "absent" and "read failed" are different answers, so the client cannot
//     collapse them into one `?? DEFAULT_SOLVER_CONFIG`.

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  requireActiveManager: vi.fn(),
  fetch: vi.fn(),
  /** Every `.set()` payload committed, in order. */
  sets: [] as Record<string, unknown>[],
  patchedIds: [] as string[],
  revisions: [] as (string | undefined)[],
  commit: vi.fn(),
  created: [] as unknown[],
  /** ADR-0092: the rule-person roster read beside the document. */
  roster: [] as Array<Record<string, unknown>>,
  unsets: [] as unknown[],
}));

vi.mock("server-only", () => ({}));

vi.mock("@/app/utils/authGuards", () => ({
  requireActiveManager: () => h.requireActiveManager(),
}));

// ADR-0092: the rule-person roster is read beside the document; every member here is worship and
// named in the fixtures' rules, so names mode round-trips them unchanged.
const ROSTER = ["Frank", "Lilí", "Naye", "Hans", "Jaime"].map((n) => ({ _id: `m-${n}-000000000000000`, member_name: n }));

vi.mock("@/sanity/lib/operationalClient", () => ({
  operationalClient: {
    fetch: (...a: unknown[]) =>
      typeof a[0] === "string" && a[0].includes(`_type == "teamMembers"`) ? Promise.resolve(h.roster) : h.fetch(...a),
  },
}));

vi.mock("@/sanity/lib/serverClient", () => {
  const chain: Record<string, unknown> = {};
  chain.ifRevisionId = (rev: string) => { h.revisions.push(rev); return chain; };
  chain.set = (v: Record<string, unknown>) => { h.sets.push(v); return chain; };
  chain.unset = (v: unknown) => { h.unsets.push(v); return chain; };
  chain.commit = () => h.commit();
  return {
    serverClient: { fetch: vi.fn() },
    writeClient: {
      patch: (id: string) => { h.patchedIds.push(id); return chain; },
      create: (doc: unknown) => { h.created.push(doc); return Promise.resolve(doc); },
    },
  };
});

import { GET, POST } from "@/app/api/admin/solver-config/route";
import { SOLVER_CONFIG_VERSION } from "@/app/utils/solverConfigWriteRequest";

const uid = () => Math.random().toString(36).slice(2, 9);

function req(body: unknown): NextRequest {
  return { json: async () => body } as unknown as NextRequest;
}

function config(overrides: Record<string, unknown> = {}) {
  return {
    sundayLeads: ["Frank"],
    saturdayLeads: [],
    support: [],
    restrictions: [
      {
        id: "r1",
        person: "Frank",
        excludedPatterns: ["Sat.*"],
        fairness: "exempt",
        fairnessSlack: 1,
        weekExclusions: [{ id: "w1", week: 3, pattern: "*.*" }],
        caps: [{ id: "c1", pattern: "Sun.BGV", op: "<=", value: 0, relative: true, relOffset: 2 }],
      },
    ],
    conflicts: [{ id: "x1", personA: "Lilí", personB: "Naye", pattern: "*.LeadBGV" }],
    presence: [{ id: "p1", persons: ["Hans", "Jaime"], pattern: "Sun.BGV" }],
    ...overrides,
  };
}

/** A stored document as the route's own read would return it. */
const STORED = { _id: "solverConfig", _type: "solverConfig", _rev: "rev-1", ...config() };

/** A real lost race, in the shape the Content Lake actually throws it. */
function contentLakeConflict() {
  return Object.assign(new Error("conflict"), {
    statusCode: 409,
    details: {
      type: "mutationError",
      items: [{ error: { type: "documentRevisionIDDoesNotMatchError" } }],
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  h.sets.length = 0;
  h.patchedIds.length = 0;
  h.revisions.length = 0;
  h.created.length = 0;
  h.unsets.length = 0;
  h.roster = ROSTER;
  h.requireActiveManager.mockResolvedValue({
    user: { sanityId: "admin-1", role: "admin" },
  });
  h.fetch.mockResolvedValue(STORED);
  h.commit.mockResolvedValue({ _id: "solverConfig", _rev: "rev-2" });
});

describe("auth", () => {
  it("rejects an unauthenticated POST before reading or writing anything", async () => {
    h.requireActiveManager.mockResolvedValue(null);
    const res = await POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-1", config: config() }));
    expect(res.status).toBe(403);
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.patchedIds).toEqual([]);
  });

  it("rejects an unauthenticated GET", async () => {
    h.requireActiveManager.mockResolvedValue(null);
    expect((await GET()).status).toBe(403);
  });

  it("rejects a content-editor, who may edit content but not the rules", async () => {
    h.requireActiveManager.mockResolvedValue({ user: { sanityId: "ce", role: "content-editor" } });
    expect((await POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-1", config: config() }))).status).toBe(403);
    expect((await GET()).status).toBe(403);
    expect(h.patchedIds).toEqual([]);
  });
});

describe("GET", () => {
  it("returns the config and its revision when the document exists", async () => {
    const body = await (await GET()).json();
    expect(body.present).toBe(true);
    expect(body.rev).toBe("rev-1");
    expect(body.config.conflicts).toEqual([
      { id: "x1", personA: "Lilí", personB: "Naye", pattern: "*.LeadBGV" },
    ]);
  });

  it("says `present: false` with NO config when the document is absent", async () => {
    // Absent must be distinguishable from "read failed": the client falls back to
    // the defaults IN MEMORY on this answer, and refuses to save on an error. One
    // `config ?? DEFAULT_SOLVER_CONFIG` over both is how a transient failure
    // becomes "your rules are the defaults" — and then overwrites them.
    h.fetch.mockResolvedValue(null);
    const res = await GET();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toEqual({ present: false, rev: null, config: null, configVersion: SOLVER_CONFIG_VERSION });
  });

  it("propagates a failed read as a throw, never as an empty config", async () => {
    h.fetch.mockRejectedValue(new Error("network"));
    await expect(GET()).rejects.toThrow();
  });
});

describe("POST — the route may never CREATE", () => {
  it("refuses to create the document and states the reason", async () => {
    h.fetch.mockResolvedValue(null);
    const res = await POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-1", config: config() }));
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error).toBe("not_found");
    expect(body.details.detail).toBe("create_not_allowed_here");
    // Nothing was written by any mechanism.
    expect(h.patchedIds).toEqual([]);
    expect(h.created).toEqual([]);
    expect(h.commit).not.toHaveBeenCalled();
  });
});

describe("POST — revisions", () => {
  it("rejects a stale `_rev` without writing", async () => {
    const res = await POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-OLD", config: config() }));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("stale_revision");
    expect(body.details).toMatchObject({ observed: "rev-OLD", current: "rev-1" });
    expect(h.patchedIds).toEqual([]);
  });

  it("rejects a missing `_rev` as an invalid request", async () => {
    const res = await POST(req({ configVersion: SOLVER_CONFIG_VERSION, config: config() }));
    expect(res.status).toBe(400);
    expect((await res.json()).details.issues).toContain("rev");
    expect(h.patchedIds).toEqual([]);
  });

  it("threads the observed revision into `ifRevisionId`", async () => {
    await POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-1", config: config() }));
    expect(h.patchedIds).toEqual(["solverConfig"]);
    expect(h.revisions).toEqual(["rev-1"]);
  });

  it("reports a lost commit race — a GENUINE 409 — as a stale revision, not a 500", async () => {
    h.commit.mockRejectedValue(contentLakeConflict());
    const res = await POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-1", config: config() }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("stale_revision");
  });

  it("does NOT dress a non-conflict failure up as a stale revision", async () => {
    // This is the difference between one bad save and an unbreakable loop. A
    // missing or expired `SANITY_WRITE_TOKEN`, a network fault or a validation
    // complaint reported as `stale_revision` tells the admin "Alguien más lo
    // cambió primero. Recarga y reintenta." — so they reload, get the SAME
    // `_rev` back (nothing was written), retry, and fail identically, with the
    // real cause swallowed. Only `sanityConflictKind` may produce that answer;
    // everything else propagates. Same rule as `roles/[id]/route.ts:283`.
    for (const err of [
      Object.assign(new Error("Unauthorized"), { statusCode: 401 }),
      new Error("network"),
      // A 409 that is NOT a mutation conflict is still not a lost race.
      Object.assign(new Error("nope"), { statusCode: 409, details: { type: "somethingElse" } }),
    ]) {
      h.commit.mockRejectedValue(err);
      await expect(POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-1", config: config() }))).rejects.toThrow();
    }
  });
});

describe("POST — what it stores", () => {
  it("stores a freshly `uid()`ed rule WITH a `_key`", async () => {
    const fresh = { id: uid(), personA: "Hans", personB: "Jaime", pattern: "*.Lead" };
    expect(fresh).not.toHaveProperty("_key");
    await POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-1", config: config({ conflicts: [fresh] }) }));
    const set = h.sets[0];
    const stored = (set.conflicts as Record<string, unknown>[])[0];
    expect(stored._key).toBe(fresh.id);
  });

  it("mints a `_key` at all five array levels", async () => {
    await POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-1", config: config() }));
    const set = h.sets[0];
    const r = (set.restrictions as Record<string, unknown>[])[0];
    expect(r._key).toBe("r1");
    expect((r.weekExclusions as Record<string, unknown>[])[0]._key).toBe("w1");
    expect((r.caps as Record<string, unknown>[])[0]._key).toBe("c1");
    expect((set.conflicts as Record<string, unknown>[])[0]._key).toBe("x1");
    expect((set.presence as Record<string, unknown>[])[0]._key).toBe("p1");
  });

  it("records who saved and when", async () => {
    await POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-1", config: config() }));
    expect(h.sets[0].updatedBy).toBe("admin-1");
    expect(typeof h.sets[0].updatedAt).toBe("string");
  });

  it("rejects a duplicate rule id before any write", async () => {
    const dup = config({
      conflicts: [
        { id: "same", personA: "A", personB: "B", pattern: "*.Lead" },
        { id: "same", personA: "C", personB: "D", pattern: "*.BGV" },
      ],
    });
    const res = await POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-1", config: dup }));
    expect(res.status).toBe(400);
    expect((await res.json()).details.issues).toContain("conflicts[1].id:duplicate");
    expect(h.patchedIds).toEqual([]);
  });

  it("rejects a rule with no id before any write", async () => {
    const missing = config({ conflicts: [{ personA: "A", personB: "B", pattern: "*.Lead" }] });
    const res = await POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-1", config: missing }));
    expect(res.status).toBe(400);
    expect((await res.json()).details.issues).toContain("conflicts[0].id:missing");
    expect(h.patchedIds).toEqual([]);
  });

  it("rejects an unparseable body", async () => {
    const res = await POST({ json: async () => { throw new Error("bad json"); } } as unknown as NextRequest);
    expect(res.status).toBe(400);
    expect(h.patchedIds).toEqual([]);
  });
});

// ─── Solver v3 C3 · the config version guard (§6.2) — T4, T5 ──────────────────
//
// The POST is a whole-document serializer and the reader keeps only the fields
// it knows, so a tab whose bundle predates a field reads it away and its next
// save erases it for everyone. The route therefore refuses any body whose
// `configVersion` is not exactly its own — after auth, before it reads the
// stored document or parses the config.
const OUTDATED_TAB =
  "Esta pestaña tiene una versión anterior de las reglas. Recarga la página; no se guardó nada.";

describe("POST — the config version guard (C3 T4)", () => {
  const cases: [string, Record<string, unknown>, unknown][] = [
    ["absent", {}, null],
    ["null", { configVersion: null }, null],
    ['the string "2"', { configVersion: "2" }, "2"],
    ["1 (a pre-C3 shape)", { configVersion: 1 }, 1],
    ["2 (before instrument rules, ADR-0103)", { configVersion: 2 }, 2],
    ["4 (a newer shape)", { configVersion: 4 }, 4],
  ];
  for (const [label, version, received] of cases) {
    it(`refuses a configVersion that is ${label}, reading and writing nothing`, async () => {
      const res = await POST(req({ rev: "rev-1", config: config(), ...version }));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: "invalid_request",
        conflict: false,
        message: OUTDATED_TAB,
        details: { issues: ["configVersion"], expected: SOLVER_CONFIG_VERSION, received },
      });
      expect(h.fetch).not.toHaveBeenCalled();
      expect(h.patchedIds).toEqual([]);
      expect(h.commit).not.toHaveBeenCalled();
    });
  }

  it("still answers 403, not 400, to a non-manager with no version (auth comes first)", async () => {
    h.requireActiveManager.mockResolvedValue(null);
    expect((await POST(req({ rev: "rev-1", config: config() }))).status).toBe(403);
  });

  it("checks the version before `rev`: a body missing both names the version", async () => {
    const res = await POST(req({ config: config() }));
    expect((await res.json()).details.issues).toEqual(["configVersion"]);
  });

  it("with the current version behaves as before, and its echo carries the version", async () => {
    const res = await POST(req({ rev: "rev-1", config: config(), configVersion: SOLVER_CONFIG_VERSION }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ present: true, configVersion: SOLVER_CONFIG_VERSION });
    expect(h.revisions).toEqual(["rev-1"]);
  });

  it("the GET carries the version", async () => {
    expect(await (await GET()).json()).toMatchObject({ present: true, rev: "rev-1", configVersion: SOLVER_CONFIG_VERSION });
  });
});

describe("POST — «Mes por medio» survives every path (C3 T5)", () => {
  const cadenceRestriction = {
    id: "r-anel", person: "Anel", excludedPatterns: [], fairness: "none", fairnessSlack: 1,
    weekExclusions: [], caps: [], sundayCadence: "alternate",
  };
  const STORED_WITH_CADENCE = {
    ...STORED,
    restrictions: [...config().restrictions, { _type: "solverRestriction", _key: "r-anel", ...cadenceRestriction }],
  };

  it("refuses a body exactly as a pre-C3 tab sends it, leaving the stored «Mes por medio» alone", async () => {
    h.fetch.mockResolvedValue(STORED_WITH_CADENCE);
    // `{ rev, config }`, the restriction without the field — what a pre-C3
    // bundle's reader turned the stored document into.
    const { sundayCadence: _dropped, ...withoutField } = cadenceRestriction;
    void _dropped;
    const preC3Body = { rev: "rev-1", config: config({ restrictions: [...config().restrictions, withoutField] }) };
    const res = await POST({ json: async () => preC3Body } as unknown as NextRequest);
    expect(res.status).toBe(400);
    expect((await res.json()).details.issues).toEqual(["configVersion"]);
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.sets).toEqual([]);
  });

  it("the GET reads it, and a current tab's save writes it back", async () => {
    h.fetch.mockResolvedValue(STORED_WITH_CADENCE);
    const got = await (await GET()).json();
    expect(got.config.restrictions[1]).toMatchObject({ id: "r-anel", sundayCadence: "alternate" });

    await POST(req({ rev: "rev-1", config: got.config, configVersion: SOLVER_CONFIG_VERSION }));
    const written = (h.sets[0].restrictions as Record<string, unknown>[])[1];
    expect(written).toMatchObject({ _key: "r-anel", sundayCadence: "alternate" });
    expect((h.sets[0].restrictions as Record<string, unknown>[])[0]).not.toHaveProperty("sundayCadence");
  });

  it("refuses an invalid cadence value at its issue path, writing nothing", async () => {
    const res = await POST(req({
      rev: "rev-1",
      configVersion: SOLVER_CONFIG_VERSION,
      config: config({ restrictions: [{ ...cadenceRestriction, sundayCadence: "normal" }] }),
    }));
    expect(res.status).toBe(400);
    expect((await res.json()).details.issues).toEqual(["restrictions[0].sundayCadence"]);
    expect(h.patchedIds).toEqual([]);
  });
});

describe("POST — one exact count per person per role (C3 T14, parent A38)", () => {
  it("refuses two `==` caps covering Sun.Lead for one person, naming the later cap, writing nothing", async () => {
    const res = await POST(req({
      rev: "rev-1",
      configVersion: SOLVER_CONFIG_VERSION,
      config: config({
        restrictions: [{
          id: "r-anel", person: "Anel", excludedPatterns: [], fairness: "none", fairnessSlack: 1, weekExclusions: [],
          caps: [
            { id: "c-1", pattern: "Sun.Lead", op: "==", value: 2, relative: false, relOffset: 0 },
            { id: "c-2", pattern: "*.Lead", op: "==", value: 1, relative: false, relOffset: 0 },
          ],
        }],
      }),
    }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toMatchObject({ error: "invalid_request", conflict: false });
    expect(body.details.issues).toEqual(["restrictions[0].caps[1]:exact_overlap"]);
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.patchedIds).toEqual([]);
  });
});

// ─── ADR-0092: rule people stored as member ids ─────────────────────────────

describe("rule people as member ids (ADR-0092)", () => {
  const id = (n: string) => `m-${n}-000000000000000`;
  const ID_STORED = {
    ...STORED,
    personTokens: "id",
    restrictions: STORED.restrictions.map((r) => ({ ...r, _key: r.id, person: id("Frank") })),
    conflicts: STORED.conflicts.map((c) => ({ ...c, _key: c.id, personA: id("Lilí"), personB: id("Naye") })),
    presence: STORED.presence.map((p) => ({ ...p, _key: p.id, persons: [id("Hans"), id("Jaime")] })),
  };

  it("the GET answers names, never an id", async () => {
    h.fetch.mockResolvedValue(ID_STORED);
    const body = await (await GET()).json();
    expect(body.config.conflicts[0]).toMatchObject({ personA: "Lilí", personB: "Naye" });
    expect(JSON.stringify(body)).not.toContain("000000000000000");
  });

  it("a save of the names writes the ids back, keeps the marker untouched, and answers names", async () => {
    h.fetch.mockResolvedValue(ID_STORED);
    const res = await POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-1", config: config() }));
    expect(res.status).toBe(200);
    const set = h.sets[0];
    expect((set.restrictions as Array<{ person: string }>)[0].person).toBe(id("Frank"));
    expect((set.presence as Array<{ persons: string[] }>)[0].persons).toEqual([id("Hans"), id("Jaime")]);
    expect(set.personTokens).toBeUndefined();
    expect(h.unsets).toEqual([]);
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain("000000000000000");
    expect(body.config.restrictions[0].person).toBe("Frank");
  });

  it("a name renamed away while the tab was open refuses as a stale revision, writing nothing", async () => {
    h.fetch.mockResolvedValue(ID_STORED);
    h.roster = ROSTER.map((m) => (m.member_name === "Frank" ? { ...m, member_name: "Francisco" } : m));
    const res = await POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-1", config: config() }));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe("stale_revision");
    expect(body.details.detail).toBe("person_changed");
    expect(h.sets).toEqual([]);
  });

  it("a name outside Alabanza is refused with its own issue", async () => {
    h.fetch.mockResolvedValue(ID_STORED);
    h.roster = [...ROSTER, { _id: "kids-anel", member_name: "Anel", ministries: ["kids"] }];
    const res = await POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-1", config: config({ conflicts: [{ id: "x1", personA: "Anel", personB: "Naye", pattern: "*.LeadBGV" }] }) }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.details.issues).toEqual(["conflicts[0].personA:not_worship"]);
    expect(body.details.person).toBe("Anel");
    expect(h.sets).toEqual([]);
  });

  it("a failed roster read fails the save closed, writing nothing", async () => {
    h.fetch.mockResolvedValue(ID_STORED);
    h.roster = null as unknown as Array<Record<string, unknown>>;
    await expect(POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-1", config: config() }))).rejects.toThrow();
    expect(h.sets).toEqual([]);
  });
});

// ADR-0095 (plan step 7): the rules may live under `solverConfig.rules` or the legacy `solverConfig`. The
// read runs here as real GROQ (groq-js) over the stored documents, so the pick itself is exercised.
describe("POST — the rules document under either id (ADR-0095)", () => {
  async function useLake(docs: Array<Record<string, unknown>>) {
    const { parse, evaluate } = await import("groq-js");
    h.fetch.mockImplementation(async (q: string, p: Record<string, unknown> = {}) =>
      (await evaluate(parse(q, { params: p }), { dataset: structuredClone(docs), params: p })).get(),
    );
  }
  const legacy = { ...STORED, _id: "solverConfig", _rev: "rev-legacy" };
  const dotted = { ...STORED, _id: "solverConfig.rules", _rev: "rev-dotted" };

  it("only the legacy document: reads it and writes to `solverConfig` under its revision", async () => {
    await useLake([legacy]);
    const res = await POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-legacy", config: config() }));
    expect(res.status).toBe(200);
    expect(h.patchedIds).toEqual(["solverConfig"]);
    expect(h.revisions).toEqual(["rev-legacy"]);
  });

  it("only `solverConfig.rules`: reads it and writes there under its revision", async () => {
    await useLake([dotted]);
    const res = await POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-dotted", config: config() }));
    expect(res.status).toBe(200);
    expect(h.patchedIds).toEqual(["solverConfig.rules"]);
    expect(h.revisions).toEqual(["rev-dotted"]);
  });

  it("both: the dotted one wins; the legacy revision is stale", async () => {
    await useLake([legacy, dotted]);
    const stale = await POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-legacy", config: config() }));
    expect(stale.status).toBe(409);
    expect((await stale.json()).details).toMatchObject({ id: "solverConfig.rules", observed: "rev-legacy", current: "rev-dotted" });
    expect(h.patchedIds).toEqual([]);
    const res = await POST(req({ configVersion: SOLVER_CONFIG_VERSION, rev: "rev-dotted", config: config() }));
    expect(res.status).toBe(200);
    expect(h.patchedIds).toEqual(["solverConfig.rules"]);
  });

  it("the GET reads the dotted one too", async () => {
    await useLake([legacy, dotted]);
    const res = await GET();
    expect((await res.json()).rev).toBe("rev-dotted");
  });
});
