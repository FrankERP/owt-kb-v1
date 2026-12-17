// The people writer (slice M): D5, D6, D12, D13 on /admin, /me and the chat; §3.1 on the chat only;
// the access switch. A small in-memory Content Lake answers the writer's own queries and applies its
// patches and transactions with real revision checks, so the tests assert stored state.

import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  type Doc = Record<string, unknown> & { _id: string; _rev: string };
  const docs = new Map<string, Doc>();
  let rev = 0;
  const nextRev = () => `rev-${++rev}`;
  const conflict = () =>
    Object.assign(new Error("409"), { statusCode: 409, details: { type: "mutationError", items: [{ error: { type: "documentRevisionIDDoesNotMatchError" } }] } });
  const hooks: { beforeCommit: (() => void) | null; beforeFetch: ((q: string) => void) | null } = { beforeCommit: null, beforeFetch: null };
  const writes: string[] = [];

  /** `a[_key=="k"].b` / `a.b` paths, as the writer sends them. */
  function segments(path: string): Array<string | { key: string }> {
    const out: Array<string | { key: string }> = [];
    for (const part of path.split(/\.(?![^[]*\])/)) {
      const m = /^([^[]+)\[_key=="([^"]+)"\]$/.exec(part);
      if (m) out.push(m[1], { key: m[2] });
      else out.push(part);
    }
    return out;
  }
  function setPath(doc: Record<string, unknown>, path: string, value: unknown, unset = false) {
    const segs = segments(path);
    let cur: unknown = doc;
    for (let i = 0; i < segs.length - 1; i++) {
      const s = segs[i];
      if (typeof s === "string") {
        const o = cur as Record<string, unknown>;
        if (o[s] === undefined) o[s] = {};
        cur = o[s];
      } else {
        const arr = cur as Array<Record<string, unknown>>;
        cur = arr.find((x) => x._key === s.key);
        if (!cur) throw new Error(`no item ${s.key}`);
      }
    }
    const last = segs[segs.length - 1];
    if (typeof last === "string") {
      if (unset) delete (cur as Record<string, unknown>)[last];
      else (cur as Record<string, unknown>)[last] = structuredClone(value);
    } else {
      const arr = cur as Array<Record<string, unknown>>;
      const i = arr.findIndex((x) => x._key === last.key);
      if (unset && i >= 0) arr.splice(i, 1);
    }
  }

  type Op = { kind: "set" | "unset" | "setIfMissing"; value: unknown };
  function patchBuilder(id: string) {
    const ops: Op[] = [];
    let ifRev: string | undefined;
    const b = {
      ifRevisionId(r: string) { ifRev = r; return b; },
      set(v: Record<string, unknown>) { ops.push({ kind: "set", value: v }); return b; },
      unset(p: string[]) { ops.push({ kind: "unset", value: p }); return b; },
      setIfMissing(v: Record<string, unknown>) { ops.push({ kind: "setIfMissing", value: v }); return b; },
      check() {
        const doc = docs.get(id);
        if (!doc) throw Object.assign(new Error("missing"), { statusCode: 404 });
        if (ifRev && doc._rev !== ifRev) throw conflict();
      },
      apply() {
        const doc = structuredClone(docs.get(id)!);
        for (const op of ops) {
          if (op.kind === "set") for (const [k, v] of Object.entries(op.value as Record<string, unknown>)) setPath(doc, k, v);
          if (op.kind === "unset") for (const p of op.value as string[]) setPath(doc, p, undefined, true);
          if (op.kind === "setIfMissing") for (const [k, v] of Object.entries(op.value as Record<string, unknown>)) if (doc[k] === undefined) doc[k] = structuredClone(v);
        }
        doc._rev = nextRev();
        docs.set(id, doc);
        writes.push(id.startsWith("memberPrivate.") ? id.slice("memberPrivate.".length) : id);
        return doc;
      },
      async commit() {
        hooks.beforeCommit?.();
        hooks.beforeCommit = null;
        b.check();
        return b.apply();
      },
    };
    return b;
  }

  const memberOf = (id: string) => (id.startsWith("memberPrivate.") ? id.slice("memberPrivate.".length) : id);
  const createStep = (doc: Doc, ifMissing: boolean) => ({
    check() {
      if (!ifMissing && docs.has(doc._id)) throw Object.assign(new Error("exists"), { statusCode: 409 });
    },
    apply() {
      if (docs.has(doc._id)) return docs.get(doc._id);
      const stored = { ...structuredClone(doc), _rev: nextRev() } as Doc;
      docs.set(doc._id, stored);
      writes.push(memberOf(doc._id));
      return stored;
    },
  });
  const writeClient = {
    patch: (id: string) => patchBuilder(id),
    transaction() {
      const steps: Array<{ check(): void; apply(): unknown }> = [];
      const tx = {
        patch(id: string, fn: (p: ReturnType<typeof patchBuilder>) => ReturnType<typeof patchBuilder>) {
          steps.push(fn(patchBuilder(id)));
          return tx;
        },
        create(doc: Doc) {
          steps.push(createStep(doc, false));
          return tx;
        },
        createIfNotExists(doc: Doc) {
          steps.push(createStep(doc, true));
          return tx;
        },
        delete(id: string) {
          steps.push({ check() {}, apply() { if (docs.delete(id)) writes.push(`delete:${id}`); return null; } });
          return tx;
        },
        async commit(opts: { returnDocuments?: boolean } = {}) {
          hooks.beforeCommit?.();
          hooks.beforeCommit = null;
          for (const s of steps) s.check();
          const applied = steps.map((s) => s.apply()).filter(Boolean);
          return opts.returnDocuments ? structuredClone(applied) : { results: [] };
        },
      };
      return tx;
    },
  };

  /** The writer's queries run as real GROQ over the stored documents (priv() and its lookup included). */
  async function fetch(q: string, p: Record<string, unknown> = {}): Promise<unknown> {
    hooks.beforeFetch?.(q);
    const { parse, evaluate } = await import("groq-js");
    const value = await evaluate(parse(q, { params: p }), { dataset: structuredClone([...docs.values()]), params: p });
    return value.get();
  }
  const state: { mode: "public" | "moved" } = { mode: "public" };
  /** Seed a member as it is stored in `state.mode`: all on the member document, or a stub plus a hidden profile. */
  function put(doc: Record<string, unknown> & { _id: string }) {
    const { _id, ...fields } = doc;
    if (state.mode === "public" || _id.startsWith("drafts.")) {
      docs.set(_id, { _type: "teamMembers", _rev: `seed-${_id}`, ...structuredClone(doc) } as Doc);
      return;
    }
    docs.set(_id, { _id, _type: "teamMembers", _rev: `seed-${_id}`, privateSince: "2026-12-16T00:00:00Z" });
    docs.set(`memberPrivate.${_id}`, { _id: `memberPrivate.${_id}`, _type: "memberPrivate", _rev: `seed-p-${_id}`, memberId: _id, ...structuredClone(fields) } as Doc);
  }
  /** The document holding a member's data (the profile once moved); any other document by its id. */
  const dataDoc = (id: string) => docs.get(`memberPrivate.${id}`) ?? docs.get(id);

  return { docs, writes, hooks, writeClient, fetch, put, dataDoc, state, reset() { docs.clear(); writes.length = 0; rev = 0; hooks.beforeCommit = null; hooks.beforeFetch = null; } };
});

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/lib/serverClient", () => ({ serverClient: { fetch: h.fetch }, writeClient: h.writeClient }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: h.fetch } }));
vi.mock("@/app/utils/revalidate", () => ({ revalidateServiceViews: vi.fn() }));
vi.mock("@/app/utils/memberActivityCommit", () => ({ deleteMemberActivity: vi.fn(async () => true) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { MEMBER_ERROR, checkMemberEdits, createMember, createMembers, patchMember, patchOwnProfile, planNewMembers, saveMemberEdits, setMemberDisabled } from "../memberCommit";
import { CHAT_ACCESS } from "../memberEdits";

const put = (doc: Record<string, unknown> & { _id: string }) => h.put(doc);

function seedRules() {
  h.docs.set("solverConfig", {
    _id: "solverConfig",
    _type: "solverConfig",
    _rev: "rules-1",
    sundayLeads: [],
    saturdayLeads: [],
    support: [],
    restrictions: [
      { _type: "solverRestriction", _key: "r1", id: "r1", person: "Vale", excludedPatterns: ["Sat.*"], fairness: "future-value", fairnessSlack: 1, weekExclusions: [], caps: [], sundayCadence: "weird", extra: 7 },
    ],
    conflicts: [{ _type: "solverConflict", _key: "c1", id: "c1", personA: "Pau", personB: "Vale", pattern: "Sun.*" }],
    presence: [{ _type: "solverPresence", _key: "p1", id: "p1", persons: ["Vale", "Tony"], pattern: "Sun.BGV" }],
    updatedAt: "2026-10-01T00:00:00Z",
  } as never);
}

const stored = (id: string) => h.dataDoc(id) as Record<string, unknown>;

// Every test runs twice: members stored on their own documents (before the copy) and as a stub plus a
// hidden profile (after it, ADR-0095). Same answers, same stored data, either way.
for (const mode of ["public", "moved"] as const) {
describe(`members stored ${mode}`, () => {
beforeEach(() => {
  h.reset();
  h.state.mode = mode;
  put({ _id: "vale", member_name: "Valentina Sandoval", alias: "Vale", email: "vale@example.com", role: "member" });
  put({ _id: "pau", member_name: "Paula Ríos", alias: "Pau", email: "pau@example.com", role: "member" });
  put({ _id: "tony", member_name: "Antonio", alias: "Tony", email: "tony@example.com", role: "admin" });
  put({ _id: "frank", member_name: "Frank", email: "frank@example.com", role: "super-admin" });
  put({ _id: "boss2", member_name: "Otro", email: "boss2@example.com", role: "super-admin" });
  seedRules();
});

describe("D6 — a renamed person's rules move with them, in one transaction", () => {
  it("/admin: the alias change sets ONLY the renamed person paths and the stamp; unknown values survive", async () => {
    const before = structuredClone(stored("solverConfig"));
    const out = await patchMember("vale", { alias: "Valeria" }, "frank");
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({ alias: "Valeria", renamedRules: 3 });
    const after = stored("solverConfig");
    const r = (after.restrictions as Array<Record<string, unknown>>)[0];
    expect(r).toEqual({ ...(before.restrictions as Array<Record<string, unknown>>)[0], person: "Valeria" });
    expect((after.conflicts as Array<Record<string, unknown>>)[0].personB).toBe("Valeria");
    expect((after.presence as Array<Record<string, unknown>>)[0].persons).toEqual(["Valeria", "Tony"]);
    expect(after.updatedBy).toBe("frank");
    const { restrictions: _a, conflicts: _b, presence: _c, _rev: _d, updatedAt: _e, updatedBy: _f, ...rest } = after;
    const { restrictions: _g, conflicts: _h, presence: _i, _rev: _j, updatedAt: _k, ...restBefore } = before;
    expect(rest).toEqual(restBefore);
  });

  it("/me: a member's own alias change moves their rules too", async () => {
    const out = await patchOwnProfile("vale", { alias: "Valeria", email: "vale@example.com" });
    expect(out.status).toBe(200);
    expect((stored("solverConfig").restrictions as Array<Record<string, unknown>>)[0].person).toBe("Valeria");
  });

  it("a 409 on the rules writes neither document, and /admin says the rules moved", async () => {
    h.hooks.beforeCommit = () => { stored("solverConfig")._rev = "rules-2"; };
    const out = await patchMember("vale", { alias: "Valeria" }, "frank");
    expect(out).toMatchObject({ status: 409, body: { error: MEMBER_ERROR.rulesChanged } });
    expect(stored("vale").alias).toBe("Vale");
  });

  it("a 409 on the person writes neither document, and says the person moved", async () => {
    h.hooks.beforeCommit = () => { stored("vale")._rev = "moved"; };
    const out = await patchMember("vale", { alias: "Valeria" }, "frank");
    expect(out).toMatchObject({ status: 409, body: { error: MEMBER_ERROR.changed } });
    expect((stored("solverConfig").restrictions as Array<Record<string, unknown>>)[0].person).toBe("Vale");
  });

  it("no rules document → the person only", async () => {
    h.docs.delete("solverConfig");
    const out = await patchMember("vale", { alias: "Valeria" }, "frank");
    expect(out.status).toBe(200);
    expect(stored("vale").alias).toBe("Valeria");
  });
});

// ADR-0095 (plan step 7): the rules may live under `solverConfig.rules` or the legacy `solverConfig`. D6 reads
// whichever exists (the dotted one when both do) and patches that one, in the same transaction.
describe("D6 — the rules document under either id (ADR-0095)", () => {
  /** Move the seeded rules to the dotted id; `keepLegacy` leaves a stale copy at the legacy id. */
  function rulesAtDotted(keepLegacy = false) {
    const legacy = stored("solverConfig");
    h.docs.set("solverConfig.rules", { ...structuredClone(legacy), _id: "solverConfig.rules", _rev: "rules-d1" } as never);
    if (!keepLegacy) h.docs.delete("solverConfig");
  }

  it("only the legacy document: the rename lands on `solverConfig`", async () => {
    const out = await patchMember("vale", { alias: "Valeria" }, "frank");
    expect(out.status).toBe(200);
    expect((stored("solverConfig").restrictions as Array<Record<string, unknown>>)[0].person).toBe("Valeria");
    expect(h.docs.has("solverConfig.rules")).toBe(false);
  });

  it("only `solverConfig.rules`: the rename lands there, and no legacy document appears", async () => {
    rulesAtDotted();
    const out = await patchMember("vale", { alias: "Valeria" }, "frank");
    expect(out.status).toBe(200);
    expect((stored("solverConfig.rules").restrictions as Array<Record<string, unknown>>)[0].person).toBe("Valeria");
    expect(stored("solverConfig.rules").updatedBy).toBe("frank");
    expect(h.docs.has("solverConfig")).toBe(false);
  });

  it("both: the dotted one wins; the legacy copy is not touched", async () => {
    rulesAtDotted(true);
    const legacyBefore = structuredClone(stored("solverConfig"));
    const out = await patchOwnProfile("vale", { alias: "Valeria", email: "vale@example.com" });
    expect(out.status).toBe(200);
    expect((stored("solverConfig.rules").restrictions as Array<Record<string, unknown>>)[0].person).toBe("Valeria");
    expect(stored("solverConfig")).toEqual(legacyBefore);
  });

  it("a 409 on `solverConfig.rules` writes neither document, and says the rules moved", async () => {
    rulesAtDotted();
    h.hooks.beforeCommit = () => { stored("solverConfig.rules")._rev = "rules-d2"; };
    const out = await patchMember("vale", { alias: "Valeria" }, "frank");
    expect(out).toMatchObject({ status: 409, body: { error: MEMBER_ERROR.rulesChanged } });
    expect(stored("vale").alias).toBe("Vale");
  });
});

describe("D13 — a present field is not a changed field", () => {
  it("a form save that re-sends unchanged name, alias, email and role writes the person and nothing else", async () => {
    put({ _id: "twin", member_name: "Twin", alias: "Pau", email: "pau@example.com", role: "member" }); // a legacy collision
    const out = await patchMember("pau", { member_name: "Paula Ríos", alias: "Pau", email: "PAU@example.com", role: "member", memberType: ["voz"] }, "frank");
    expect(out.status).toBe(200);
    expect(h.writes).toEqual(["pau"]);
  });
});

describe("D5 — an email someone else has is refused", () => {
  it("case-insensitive, a disabled member, another person's draft; the person's own draft ignored", async () => {
    put({ _id: "gone", member_name: "Gone", email: "taken@example.com", disabled: true });
    expect((await patchMember("vale", { email: "TAKEN@example.com" }, "frank")).status).toBe(409);
    put({ _id: "drafts.pau", member_name: "Paula Ríos", email: "draft@example.com" });
    expect((await patchMember("vale", { email: "draft@example.com" }, "frank")).status).toBe(409);
    put({ _id: "drafts.vale", member_name: "Valentina Sandoval", email: "mine@example.com" });
    expect((await patchMember("vale", { email: "mine@example.com" }, "frank")).status).toBe(200);
  });

  it("/me answers without naming the owner", async () => {
    const out = await patchOwnProfile("vale", { email: "pau@example.com" });
    expect(out).toMatchObject({ status: 409, body: { error: MEMBER_ERROR.meEmailTaken } });
  });

  it("a create refuses an email the roster has, or the batch repeats", async () => {
    expect((await createMember({ member_name: "Nueva", email: "Pau@Example.com" })).status).toBe(409);
    const twice = await planNewMembers(
      [
        { member_name: "Uno", email: "x@example.com", ministries: ["worship"] },
        { member_name: "Dos", email: "x@example.com", ministries: ["worship"] },
      ],
      "chat",
    );
    expect(twice).toMatchObject({ ok: false, status: 409 });
  });
});

describe("D12 — a name or alias another member has is refused", () => {
  it("on a rename (/admin names the other person; /me does not)", async () => {
    const admin = await patchMember("vale", { alias: "pau" }, "frank");
    expect(admin.status).toBe(409);
    expect(String(admin.body.error)).toContain("Pau");
    expect((await patchOwnProfile("vale", { alias: "Antonio" })).body).toEqual({ error: MEMBER_ERROR.meAliasTaken, code: "name_taken" });
  });

  it("on create, against the roster and within the batch", async () => {
    expect((await createMember({ member_name: "Tony", email: "t2@example.com" })).status).toBe(409);
    const batch = await planNewMembers(
      [
        { member_name: "Uno", alias: "Mismo", email: "a@example.com", ministries: ["worship"] },
        { member_name: "mismo", email: "b@example.com", ministries: ["worship"] },
      ],
      "chat",
    );
    expect(batch).toMatchObject({ ok: false, status: 409 });
  });

  it("a new name equal to an orphaned rule text is reported on /admin, refused at /me", async () => {
    const cfg = stored("solverConfig");
    (cfg.restrictions as unknown[]).push({ _type: "solverRestriction", _key: "r9", id: "r9", person: "Gaby", excludedPatterns: ["Sat.*"], fairness: "none", fairnessSlack: 1, weekExclusions: [], caps: [] });
    expect((await patchOwnProfile("vale", { alias: "Gaby" })).body).toMatchObject({ error: MEMBER_ERROR.meAliasUnavailable });
    const admin = await patchMember("pau", { alias: "Gaby" }, "frank");
    expect(admin.status).toBe(200);
    expect((admin.body as Record<string, unknown>).ruleNotes).toEqual(["Ojo: la regla «Gaby: Nunca en sábado» hoy no nombra a nadie y empezaría a aplicarle."]);
  });
});

// ADR-0092: once the rules name people by member id, a rename has nothing to rewrite or warn about.
describe("rules keyed by member id (ADR-0092)", () => {
  function idRules() {
    const cfg = stored("solverConfig");
    cfg.personTokens = "id";
    (cfg.restrictions as Array<Record<string, unknown>>)[0].person = "vale";
    (cfg.conflicts as Array<Record<string, unknown>>)[0].personA = "pau";
    (cfg.conflicts as Array<Record<string, unknown>>)[0].personB = "vale";
    (cfg.presence as Array<Record<string, unknown>>)[0].persons = ["vale", "tony"];
    // A rule naming someone deleted: in names mode «Gaby» would warn «empezaría a aplicarle».
    (cfg.restrictions as unknown[]).push({ _type: "solverRestriction", _key: "r9", id: "r9", person: "gone-member", excludedPatterns: ["Sat.*"], fairness: "none", fairnessSlack: 1, weekExclusions: [], caps: [] });
    return structuredClone(cfg);
  }

  it("/me: an alias change of a member who has rules is accepted and leaves the rules untouched", async () => {
    const before = idRules();
    const out = await patchOwnProfile("vale", { alias: "Valeria", email: "vale@example.com" });
    expect(out.status).toBe(200);
    expect(stored("vale").alias).toBe("Valeria");
    expect(stored("solverConfig")).toEqual(before);
  });

  it("/admin and the chat: a rename plans no rule write and no «empezaría a aplicarle» line", async () => {
    const before = idRules();
    const admin = await patchMember("pau", { alias: "Paulina" }, "frank");
    expect(admin.status).toBe(200);
    expect(admin.body).not.toHaveProperty("ruleNotes");
    const checked = await checkMemberEdits("vale", [{ op: "set", field: "alias", value: "Valeria" }]);
    expect(checked.ok && checked.lines).toEqual(["Alias: «Vale» → «Valeria»"]);
    expect(stored("solverConfig")).toEqual(before);
  });

  it("creating a person whose name a gone rule once had warns about nothing", async () => {
    idRules();
    const plan = await planNewMembers([{ member_name: "gone-member", email: "g@example.com", ministries: ["worship"] }], "chat");
    expect(plan.ok && plan.plan.lines.some((l) => l.includes("empezaría a aplicarle"))).toBe(false);
  });
});

describe("the chat (§3.1, D3)", () => {
  it("check renders the field lines and the renamed rules; save writes exactly that under the token's verify", async () => {
    const edits = [{ op: "set" as const, field: "alias" as const, value: "Valeria" }];
    const checked = await checkMemberEdits("vale", edits);
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.lines[0]).toBe("Alias: «Vale» → «Valeria»");
    expect(checked.lines.filter((l) => l.startsWith("Regla: "))).toHaveLength(3);
    const seen: string[][] = [];
    const out = await saveMemberEdits("vale", edits, { actorId: "frank", verify: (lines) => (seen.push([...lines]), null) });
    expect(out.ok && out.effects.unchanged).toBe(false);
    expect(seen[0]).toEqual(checked.lines);
    expect(stored("vale").alias).toBe("Valeria");
    // A retry after the save landed: nothing to change, nothing written, verify not consulted.
    const again = await saveMemberEdits("vale", edits, { actorId: "frank", verify: () => "nope" });
    expect(again.ok && again.effects.unchanged).toBe(true);
  });

  it("a refusing verify writes nothing", async () => {
    const out = await saveMemberEdits("vale", [{ op: "add", field: "tipo", value: "voz" }], { actorId: "frank", verify: () => "cambió" });
    expect(out).toMatchObject({ ok: false, status: 409, body: { error: "cambió" } });
    expect(h.writes).toEqual([]);
  });

  it("refuses lowering an admin and changing a manager's email; the routes do not", async () => {
    const lower = await saveMemberEdits("tony", [{ op: "set", field: "role", value: "member" }], { actorId: "frank", verify: () => null });
    expect(lower).toMatchObject({ ok: false, status: 403, body: { error: CHAT_ACCESS.lowerAdmin } });
    const email = await checkMemberEdits("tony", [{ op: "set", field: "email", value: "t@example.com" }]);
    expect(email).toMatchObject({ ok: false, status: 403 });
    expect((await patchMember("tony", { role: "member" }, "frank")).status).toBe(200);
  });

  it("create: one transaction of createIfNotExists at the given ids; a super-admin is refused", async () => {
    const batch = [
      { member_name: "Nueva Uno", email: "n1@example.com", ministries: ["jovenes"], memberType: [] },
      { member_name: "Nueva Dos", email: "n2@example.com", ministries: ["jovenes"], memberType: [] },
    ];
    const out = await createMembers(batch, { ids: ["id-1", "id-2"], verify: () => null });
    expect(out.ok).toBe(true);
    expect(stored("id-1")).toMatchObject({ member_name: "Nueva Uno", email: "n1@example.com", ministries: ["jovenes"] });
    const boss = await planNewMembers([{ member_name: "Jefe", email: "j@example.com", role: "super-admin", ministries: ["worship"] }], "chat");
    expect(boss).toMatchObject({ ok: false, status: 403 });
  });
});

describe("/me's one retry (§7.4)", () => {
  it("a write that moved only the revision (a lastSeen ping) is retried once and saved", async () => {
    h.hooks.beforeCommit = () => { stored("vale").lastSeen = "2026-11-05T18:00:00Z"; stored("vale")._rev = "moved"; };
    const out = await patchOwnProfile("vale", { alias: "Valeria" });
    expect(out.status).toBe(200);
    expect(stored("vale").alias).toBe("Valeria");
  });

  it("an alias someone else changed meanwhile is never overwritten", async () => {
    h.hooks.beforeCommit = () => { stored("vale").alias = "Valen"; stored("vale")._rev = "moved"; };
    const out = await patchOwnProfile("vale", { alias: "Valeria" });
    expect(out).toMatchObject({ status: 409, body: { error: MEMBER_ERROR.meChanged } });
    expect(stored("vale").alias).toBe("Valen");
  });

  it("retries exactly once: a second conflict answers meChanged after two commits", async () => {
    let commits = 0;
    Object.defineProperty(h.hooks, "beforeCommit", {
      configurable: true,
      get: () => () => { commits++; stored("vale")._rev = `moved-${commits}`; },
      set: () => {},
    });
    try {
      const out = await patchOwnProfile("vale", { alias: "Valeria" });
      expect(out).toMatchObject({ status: 409, body: { error: MEMBER_ERROR.meChanged } });
      expect(commits).toBe(2);
      expect(stored("vale").alias).toBe("Vale");
    } finally {
      Object.defineProperty(h.hooks, "beforeCommit", { configurable: true, writable: true, value: null });
    }
  });
});

describe("setMemberDisabled", () => {
  it("someone already disabled answers the route's three fields, never the projection", async () => {
    stored("pau").disabled = true;
    const out = await setMemberDisabled("pau", true, { operatorIds: new Set(["frank"]) });
    expect(out).toMatchObject({ ok: true, status: 200 });
    expect(out.body).toEqual({ _id: "pau", _rev: stored("pau")._rev, disabled: true });
  });

  it("the chat refuses disabling a manager and enabling a super-admin; allows a member", async () => {
    expect(await setMemberDisabled("tony", true, { operatorIds: new Set(["frank"]), chat: true })).toMatchObject({ ok: false, status: 403 });
    put({ _id: "off", member_name: "Off", email: "off@example.com", role: "super-admin", disabled: true });
    expect(await setMemberDisabled("off", false, { operatorIds: new Set(["frank"]), chat: true })).toMatchObject({ ok: false, status: 403 });
    const ok = await setMemberDisabled("pau", true, { operatorIds: new Set(["frank"]), chat: true });
    expect(ok.ok).toBe(true);
    expect(stored("pau").disabled).toBe(true);
  });

  it("the route keeps its own refusals: self, and the last enabled super-admin", async () => {
    expect(await setMemberDisabled("frank", true, { operatorIds: new Set(["frank"]) })).toMatchObject({ status: 409 });
    stored("boss2").disabled = true;
    expect(await setMemberDisabled("frank", true, { operatorIds: new Set(["boss2"]) })).toMatchObject({ status: 409 });
  });

  it("the chat's verdict is judged again on the retry after a 409", async () => {
    // The first commit loses to a write that makes the target an admin; the retry must refuse.
    h.hooks.beforeCommit = () => {
      const p = stored("pau");
      p.role = "admin";
      p._rev = "moved";
    };
    const out = await setMemberDisabled("pau", true, { operatorIds: new Set(["frank"]), chat: true });
    expect(out).toMatchObject({ ok: false, status: 403 });
    expect(stored("pau").disabled).toBeUndefined();
  });
});

// ── PR 2: what is sent is what is stored (plan 2026-11-11-jovenes-per-group-leadership T6, ADR-0085)

describe("leaderOf — the request names the groups a leader leads; the writer stores exactly that", () => {
  const ON = "otro-nivel";
  const INV = "invencibles";
  const EM = "emprendedores";
  const jovenesItem = (p: Record<string, unknown>) => ({ _key: "jovenes", _type: "ministryRole", ministry: "jovenes", ...p });
  const seedLeader = (p: Record<string, unknown>) =>
    put({ _id: "jacob", member_name: "Jacob", email: "jacob@example.com", role: "member", ministries: ["jovenes"], ministryRoles: [jovenesItem({ level: "leader", ...p })] });
  const save = (level: string, groups: string[], leaderOf: string[]) =>
    patchMember("jacob", { ministries: ["jovenes"], ministryRoles: [{ ministry: "jovenes", level, groups, leaderOf }] }, "frank");
  const storedItem = () => (stored("jacob").ministryRoles as Array<Record<string, unknown>>)[0];

  it("a leader of a subset is stored as sent: leads those, is a member of the rest", async () => {
    seedLeader({ groups: [ON, INV], leaderOf: [ON, INV] });
    expect((await save("leader", [ON, INV, "adrenalin"], [ON, "adrenalin"])).status).toBe(200);
    expect(storedItem()).toEqual(jovenesItem({ level: "leader", groups: [ON, INV, "adrenalin"], leaderOf: [ON, "adrenalin"] }));
  });

  it("a stored subset is widened or narrowed only by what the request says (nothing kept from the stored item)", async () => {
    seedLeader({ groups: [ON, INV], leaderOf: [ON] });
    expect((await save("leader", [ON, INV, EM], [ON, INV, EM])).status).toBe(200);
    expect(storedItem().leaderOf).toEqual([ON, INV, EM]);
    expect((await save("leader", [ON, INV, EM], [EM])).status).toBe(200);
    expect(storedItem().leaderOf).toEqual([EM]);
  });

  it("a legacy leader (no leaderOf, read as leading nothing) is given leaderOf by the request", async () => {
    seedLeader({ groups: [ON, INV] });
    expect((await save("leader", [ON, INV], [INV])).status).toBe(200);
    expect(storedItem()).toEqual(jovenesItem({ level: "leader", groups: [ON, INV], leaderOf: [INV] }));
  });

  it("leader → member (or admin) sends leaderOf [] and stores no key (I2)", async () => {
    seedLeader({ groups: [ON, INV], leaderOf: [INV] });
    expect((await save("member", [ON], [])).status).toBe(200);
    expect(storedItem()).toEqual(jovenesItem({ level: "member", groups: [ON] }));
    seedLeader({ groups: [ON, INV], leaderOf: [INV] });
    expect((await save("admin", [], [])).status).toBe(200);
    expect(storedItem()).toEqual(jovenesItem({ level: "admin", groups: [] }));
  });

  it("refuses (400, nothing written) a PR 1 body, a leader who leads nothing, a led group outside groups, and leaderOf on a member", async () => {
    seedLeader({ groups: [ON, INV], leaderOf: [ON] });
    const before = structuredClone(stored("jacob"));
    const legacy = await patchMember("jacob", { ministries: ["jovenes"], ministryRoles: [{ ministry: "jovenes", level: "leader", groups: [ON, INV, EM] }] }, "frank");
    expect(legacy).toMatchObject({ status: 400, body: { error: "Niveles de ministerio inválidos." } });
    expect(await save("leader", [ON], [])).toMatchObject({ status: 400, body: { error: "Un líder necesita liderar al menos un grupo." } });
    expect(await save("leader", [ON], [INV])).toMatchObject({ status: 400, body: { error: "Solo puede liderar un grupo al que pertenece." } });
    expect(await save("member", [ON], [ON])).toMatchObject({ status: 400, body: { error: "Solo un líder lidera grupos; un admin ya administra todos." } });
    expect(stored("jacob")).toEqual(before);
    expect(h.writes).toEqual([]);
  });

  it("the write is pinned to the read: a concurrent change answers 409", async () => {
    seedLeader({ groups: [ON, INV], leaderOf: [ON] });
    h.hooks.beforeCommit = () => { stored("jacob")._rev = "moved"; };
    expect(await save("leader", [ON, INV, EM], [ON, EM])).toMatchObject({ status: 409, body: { error: MEMBER_ERROR.changed } });
    expect(storedItem().groups).toEqual([ON, INV]);
  });

  it("a create stores leaderOf as sent for a leader, and no key for a member", async () => {
    const out = await createMember({ member_name: "Fer", email: "fer@example.com", ministries: ["jovenes"], ministryRoles: [{ ministry: "jovenes", level: "leader", groups: ["adrenalin", EM], leaderOf: ["adrenalin"] }] });
    expect(out.status).toBe(201);
    const id = (out as { effects: { id: string } }).effects.id;
    expect((stored(id).ministryRoles as unknown[])[0]).toEqual(jovenesItem({ level: "leader", groups: ["adrenalin", EM], leaderOf: ["adrenalin"] }));
    const m = await createMember({ member_name: "Mati", email: "milo@example.com", ministries: ["jovenes"], ministryRoles: [{ ministry: "jovenes", level: "member", groups: [EM], leaderOf: [] }] });
    expect((stored((m as { effects: { id: string } }).effects.id).ministryRoles as unknown[])[0]).toEqual(jovenesItem({ level: "member", groups: [EM] }));
    const legacy = await createMember({ member_name: "Old", email: "old@example.com", ministries: ["jovenes"], ministryRoles: [{ ministry: "jovenes", level: "leader", groups: [EM] }] });
    expect(legacy.status).toBe(400);
  });

  it("the chat's edit stores the leaderOf it names, and shows it in the lines", async () => {
    seedLeader({ groups: [ON, INV], leaderOf: [ON, INV] });
    const out = await saveMemberEdits("jacob", [{ op: "jovenes", level: "leader", groups: [ON, INV, "adrenalin"], leaderOf: [ON, "Adrenalin"] }], { actorId: "frank", verify: () => null });
    expect(out.status).toBe(200);
    expect(storedItem()).toEqual(jovenesItem({ level: "leader", groups: [ON, INV, "adrenalin"], leaderOf: [ON, "adrenalin"] }));
    expect((out as { effects: { lines: string[] } }).effects.lines).toContain(
      "Jóvenes: líder de Otro Nivel e Invencibles → líder de Otro Nivel y Adrenalin; miembro de Invencibles",
    );
  });

  it("a chat change of leaderOf alone is a line and a write, never a chat_access refusal; dropping admin still is", async () => {
    seedLeader({ groups: [ON, INV], leaderOf: [ON, INV] });
    const out = await saveMemberEdits("jacob", [{ op: "jovenes", level: "leader", groups: [ON, INV], leaderOf: [ON] }], { actorId: "frank", verify: () => null });
    expect(out.status).toBe(200);
    expect(storedItem().leaderOf).toEqual([ON]);
    put({ _id: "jacob", member_name: "Jacob", email: "jacob@example.com", role: "member", ministries: ["jovenes"], ministryRoles: [jovenesItem({ level: "admin", groups: [ON] })] });
    const denied = await saveMemberEdits("jacob", [{ op: "jovenes", level: "leader", groups: [ON], leaderOf: [ON] }], { actorId: "frank", verify: () => null });
    expect(denied).toMatchObject({ status: 403, body: { code: "chat_access" } });
  });

  it("a member-level chat edit and create of a Jóvenes person succeed (the body always carries leaderOf, §11 N2)", async () => {
    put({ _id: "milo", member_name: "Mati", email: "milo@example.com", role: "member", ministries: ["worship"] });
    const out = await saveMemberEdits("milo", [{ op: "add", field: "ministries", value: "Jóvenes" }, { op: "jovenes", level: "member", groups: [EM] }], { actorId: "frank", verify: () => null });
    expect(out.status).toBe(200);
    expect((stored("milo").ministryRoles as unknown[])[0]).toEqual(jovenesItem({ level: "member", groups: [EM] }));
  });
});

// AD1 D4: a deleted account's placeholder is never brought back, from any writer that reaches planPatch
// or the access switch. Checked before writing: nothing is stored.
describe("a deleted account is refused 409, before any write", () => {
  const SENTENCE = "Esta cuenta se borró a petición de la persona; crea una nueva si vuelve.";
  beforeEach(() => {
    put({ _id: "gone", member_name: "Exmiembro", email: "gone@example.com", role: "member", disabled: true, memberType: [], accountDeletedAt: "2026-12-15T10:00:00Z" });
    h.writes.length = 0;
  });

  it("the admin form, the chat and /me", async () => {
    const want = { ok: false, status: 409, body: { error: SENTENCE, code: "member_deleted" } };
    expect(await patchMember("gone", { alias: "Vuelve" }, "frank")).toMatchObject(want);
    expect(await saveMemberEdits("gone", [{ op: "set", field: "alias", value: "Vuelve" }], { actorId: "frank", verify: () => null })).toMatchObject(want);
    expect(await patchOwnProfile("gone", { alias: "Vuelve", email: "gone@example.com" })).toMatchObject(want);
    expect(h.writes).toEqual([]);
    expect(stored("gone").alias).toBeUndefined();
  });

  it("enabling it again", async () => {
    const out = await setMemberDisabled("gone", false, { operatorIds: new Set(["frank"]) });
    expect(out).toMatchObject({ ok: false, status: 409, body: { error: SENTENCE, code: "member_deleted" } });
    expect(h.writes).toEqual([]);
    expect(stored("gone").disabled).toBe(true);
  });

  it("a deletion that lands between the read and the write answers the same 409, never a 500", async () => {
    // The writer's own location read is the last read before the write: the person deletes their account
    // just before it.
    const deleteBeforeLocate = (id: string) => (q: string) => {
      if (!q.includes("_id in $ids")) return;
      h.hooks.beforeFetch = null;
      h.dataDoc(id)!.accountDeletedAt = "2026-12-17T10:00:00Z";
    };
    const want = { ok: false, status: 409, body: { error: SENTENCE, code: "member_deleted" } };
    h.hooks.beforeFetch = deleteBeforeLocate("vale");
    expect(await patchMember("vale", { alias: "Valeria" }, "frank")).toMatchObject(want);
    stored("pau").disabled = true;
    h.hooks.beforeFetch = deleteBeforeLocate("pau");
    expect(await setMemberDisabled("pau", false, { operatorIds: new Set(["frank"]) })).toMatchObject(want);
    expect(h.writes).toEqual([]);
  });

  it("a living member is still edited and enabled as before", async () => {
    stored("pau").disabled = true;
    expect(await setMemberDisabled("pau", false, { operatorIds: new Set(["frank"]) })).toMatchObject({ ok: true });
    expect((await patchMember("vale", { alias: "Valeria" }, "frank")).status).toBe(200);
  });
});
});
}
