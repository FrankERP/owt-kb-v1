// A small in-memory Content Lake for tests of member writers (ADR-0095). Queries run as real GROQ
// (groq-js), so priv() and its profile lookup answer exactly as in production; patches and
// transactions apply with real revision checks. `put` seeds a member in either storage shape, so a
// test can run its cases once per shape (`for (const mode of LAKE_MODES)`).
//
// Use from a test:
//   const lake = vi.hoisted(() => ({ ref: null as null | import("./__fixtures__/fakeLake").FakeLake }));
//   vi.mock("@/sanity/lib/serverClient", async () => {
//     const { createFakeLake } = await import("./__fixtures__/fakeLake");
//     lake.ref = createFakeLake();
//     return { serverClient: lake.ref.readClient, writeClient: lake.ref.writeClient };
//   });

export const LAKE_MODES = ["public", "moved"] as const;
export type LakeMode = (typeof LAKE_MODES)[number];

type Doc = Record<string, unknown> & { _id: string; _rev: string; _type?: string };

const PRIVATE_PREFIX = "memberPrivate.";

/** `a[_key=="k"].b` / `a.b` paths, as writers send them. */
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
      if (o[s] === undefined) {
        if (unset) return; // Sanity: unsetting under a missing path is a no-op
        o[s] = {};
      }
      cur = o[s];
    } else {
      const arr = cur as Array<Record<string, unknown>>;
      cur = Array.isArray(arr) ? arr.find((x) => x._key === s.key) : undefined;
      if (!cur) {
        if (unset) return;
        throw new Error(`no item ${s.key}`);
      }
    }
  }
  const last = segs[segs.length - 1];
  if (typeof last === "string") {
    if (unset) delete (cur as Record<string, unknown>)[last];
    else (cur as Record<string, unknown>)[last] = structuredClone(value);
  } else {
    const arr = cur as Array<Record<string, unknown>>;
    if (!Array.isArray(arr)) return; // a keyed unset of a missing array is a no-op, as in Sanity
    const i = arr.findIndex((x) => x._key === last.key);
    if (unset && i >= 0) arr.splice(i, 1);
  }
}

export function conflictError() {
  return Object.assign(new Error("409"), {
    statusCode: 409,
    details: { type: "mutationError", items: [{ error: { type: "documentRevisionIDDoesNotMatchError" } }] },
  });
}

export function createFakeLake() {
  const docs = new Map<string, Doc>();
  let rev = 0;
  const nextRev = () => `rev-${++rev}`;
  const hooks: { beforeCommit: (() => void) | null; failCommit: Error | null } = { beforeCommit: null, failCommit: null };
  /** Member ids (a profile write counts as its member) and `delete:<id>`, in commit order. */
  const writes: string[] = [];
  /** `enforceReferences`: a transaction that would leave a strong reference to a deleted id fails whole, as in Sanity. */
  const state: { mode: LakeMode; enforceReferences: boolean } = { mode: "public", enforceReferences: false };
  const memberOf = (id: string) => (id.startsWith(PRIVATE_PREFIX) ? id.slice(PRIVATE_PREFIX.length) : id);

  function strongRefs(value: unknown, out: Set<string>): Set<string> {
    if (Array.isArray(value)) for (const v of value) strongRefs(v, out);
    else if (value && typeof value === "object") {
      const o = value as Record<string, unknown>;
      if (typeof o._ref === "string" && o._weak !== true) out.add(o._ref);
      for (const v of Object.values(o)) strongRefs(v, out);
    }
    return out;
  }

  /** The documents a transaction deletes must not be strongly referenced by any that stays. */
  function assertUnreferenced(deleting: ReadonlySet<string>) {
    for (const doc of docs.values()) {
      if (deleting.has(doc._id)) continue;
      for (const ref of strongRefs(doc, new Set())) {
        if (deleting.has(ref)) {
          throw Object.assign(new Error(`Document "${ref}" cannot be deleted as there are references to it from "${doc._id}"`), { statusCode: 409 });
        }
      }
    }
  }

  type Op = { kind: "set" | "unset" | "setIfMissing" | "inc"; value: unknown };
  function patchBuilder(id: string) {
    const ops: Op[] = [];
    let ifRev: string | undefined;
    const b = {
      ifRevisionId(r: string) { ifRev = r; return b; },
      set(v: Record<string, unknown>) { ops.push({ kind: "set", value: v }); return b; },
      unset(p: string[]) { ops.push({ kind: "unset", value: p }); return b; },
      setIfMissing(v: Record<string, unknown>) { ops.push({ kind: "setIfMissing", value: v }); return b; },
      inc(v: Record<string, number>) { ops.push({ kind: "inc", value: v }); return b; },
      check() {
        const doc = docs.get(id);
        if (!doc) throw Object.assign(new Error(`missing ${id}`), { statusCode: 404 });
        if (ifRev && doc._rev !== ifRev) throw conflictError();
      },
      apply() {
        const doc = structuredClone(docs.get(id)!);
        for (const op of ops) {
          const v = op.value as Record<string, unknown>;
          if (op.kind === "set") for (const [k, x] of Object.entries(v)) setPath(doc, k, x);
          if (op.kind === "unset") for (const p of op.value as string[]) setPath(doc, p, undefined, true);
          if (op.kind === "setIfMissing") for (const [k, x] of Object.entries(v)) if (doc[k] === undefined) doc[k] = structuredClone(x);
          if (op.kind === "inc") for (const [k, x] of Object.entries(v)) doc[k] = (Number(doc[k]) || 0) + Number(x);
        }
        doc._rev = nextRev();
        docs.set(id, doc);
        writes.push(memberOf(id));
        return structuredClone(doc);
      },
      async commit() {
        runHooks();
        b.check();
        return b.apply();
      },
    };
    return b;
  }

  function runHooks() {
    hooks.beforeCommit?.();
    hooks.beforeCommit = null;
    if (hooks.failCommit) {
      const err = hooks.failCommit;
      hooks.failCommit = null;
      throw err;
    }
  }

  const createStep = (doc: Doc, mode: "create" | "createIfNotExists" | "createOrReplace") => ({
    check() {
      if (mode === "create" && docs.has(doc._id)) throw Object.assign(new Error("exists"), { statusCode: 409 });
    },
    apply() {
      if (mode === "createIfNotExists" && docs.has(doc._id)) return structuredClone(docs.get(doc._id));
      const stored = { ...structuredClone(doc), _rev: nextRev() } as Doc;
      docs.set(doc._id, stored);
      writes.push(memberOf(doc._id));
      return structuredClone(stored);
    },
  });

  const writeClient = {
    patch: (id: string) => patchBuilder(id),
    async create(doc: Doc) {
      runHooks();
      const step = createStep({ ...doc, _id: doc._id ?? `rand-${++rev}` } as Doc, "create");
      step.check();
      return step.apply();
    },
    async createIfNotExists(doc: Doc) {
      runHooks();
      return createStep(doc, "createIfNotExists").apply();
    },
    async delete(id: string) {
      runHooks();
      if (docs.delete(id)) writes.push(`delete:${id}`);
      return { results: [] };
    },
    fetch: (q: string, p?: Record<string, unknown>) => fetch(q, p),
    transaction() {
      const steps: Array<{ check(): void; apply(): unknown }> = [];
      const deleting = new Set<string>();
      const tx = {
        patch(id: string, fn?: (p: ReturnType<typeof patchBuilder>) => ReturnType<typeof patchBuilder>) {
          const p = patchBuilder(id);
          steps.push(fn ? fn(p) : p);
          return tx;
        },
        create(doc: Doc) { steps.push(createStep(doc, "create")); return tx; },
        createIfNotExists(doc: Doc) { steps.push(createStep(doc, "createIfNotExists")); return tx; },
        createOrReplace(doc: Doc) { steps.push(createStep(doc, "createOrReplace")); return tx; },
        delete(id: string) {
          deleting.add(id);
          steps.push({ check() {}, apply() { if (docs.delete(id)) writes.push(`delete:${id}`); return null; } });
          return tx;
        },
        async commit(opts: { returnDocuments?: boolean } = {}) {
          runHooks();
          for (const s of steps) s.check();
          if (state.enforceReferences) assertUnreferenced(deleting);
          const applied = steps.map((s) => s.apply()).filter(Boolean);
          return opts.returnDocuments ? applied : { results: [] };
        },
      };
      return tx;
    },
  };

  /** Real GROQ over the stored documents. */
  async function fetch(q: string, p: Record<string, unknown> = {}): Promise<unknown> {
    const { parse, evaluate } = await import("groq-js");
    const value = await evaluate(parse(q, { params: p }), { dataset: structuredClone([...docs.values()]), params: p });
    return value.get();
  }

  /** Seed a member in `state.mode`: everything on the member document, or a stub plus a hidden profile. */
  function put(doc: Record<string, unknown> & { _id: string }) {
    const { _id, ...fields } = doc;
    if (state.mode === "public" || _id.startsWith("drafts.")) {
      docs.set(_id, { _type: "teamMembers", _rev: `seed-${_id}`, ...structuredClone(doc) } as Doc);
      return;
    }
    const { _type: _t, _rev: _r, ...data } = fields as Record<string, unknown>;
    docs.set(_id, { _id, _type: "teamMembers", _rev: `seed-${_id}`, privateSince: "2026-12-16T00:00:00Z" });
    docs.set(`${PRIVATE_PREFIX}${_id}`, {
      _id: `${PRIVATE_PREFIX}${_id}`,
      _type: "memberPrivate",
      _rev: (_r as string) ?? `seed-p-${_id}`,
      memberId: _id,
      ...structuredClone(data),
    } as Doc);
  }

  /** Seed any other document as is. */
  function putDoc(doc: Record<string, unknown> & { _id: string }) {
    docs.set(doc._id, { _rev: `seed-${doc._id}`, ...structuredClone(doc) } as Doc);
  }

  /** The document holding a member's data (the profile once moved); any other document by its id. */
  const dataDoc = (id: string) => docs.get(`${PRIVATE_PREFIX}${id}`) ?? docs.get(id);

  function reset(mode: LakeMode = "public") {
    docs.clear();
    writes.length = 0;
    rev = 0;
    hooks.beforeCommit = null;
    hooks.failCommit = null;
    state.mode = mode;
    state.enforceReferences = false;
  }

  const readClient = { fetch };
  return { docs, writes, hooks, state, writeClient, readClient, fetch, put, putDoc, dataDoc, reset };
}

export type FakeLake = ReturnType<typeof createFakeLake>;
