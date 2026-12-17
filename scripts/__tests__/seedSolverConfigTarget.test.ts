// `scripts/seed-solver-config.ts` — WHERE it creates and WHEN it refuses (ADR-0095, plan step 7).
//
// The rules may live under the legacy `solverConfig` or the dotted `solverConfig.rules` until the migration
// moves them. The seed refuses when EITHER exists (a create beside the legacy one would shadow it) and
// creates only `solverConfig.rules`. Run in process: `@sanity/client` is replaced by a fake whose `fetch`
// evaluates the script's real GROQ with groq-js over the given documents, so nothing reaches the network.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  docs: [] as Array<Record<string, unknown>>,
  created: [] as Array<Record<string, unknown>>,
  queries: [] as string[],
}));

vi.mock("@sanity/client", () => ({
  createClient: () => ({
    async fetch(q: string, p: Record<string, unknown> = {}) {
      h.queries.push(q);
      const { parse, evaluate } = await import("groq-js");
      return (await evaluate(parse(q, { params: p }), { dataset: structuredClone(h.docs), params: p })).get();
    },
    async create(doc: Record<string, unknown>) {
      h.created.push(doc);
      return doc;
    },
  }),
}));

const CAPTURE = { sundayLeads: [], saturdayLeads: [], support: [], restrictions: [], conflicts: [], presence: [] };

vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  const readFileSync = ((file: unknown, ...rest: unknown[]) =>
    String(file).endsWith("seed-capture.json")
      ? JSON.stringify(CAPTURE)
      : (real.readFileSync as (...a: unknown[]) => unknown)(file, ...rest)) as typeof real.readFileSync;
  return { ...real, default: { ...real, readFileSync }, readFileSync };
});

const legacy = { _id: "solverConfig", _type: "solverConfig", _rev: "rev-l", ...CAPTURE };
const dotted = { _id: "solverConfig.rules", _type: "solverConfig", _rev: "rev-d", ...CAPTURE };

let argv: string[];
let token: string | undefined;

beforeEach(() => {
  argv = process.argv;
  token = process.env.SANITY_WRITE_TOKEN;
  process.env.SANITY_WRITE_TOKEN = "dummy-not-a-token";
  h.docs = [];
  h.created = [];
  h.queries = [];
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.resetModules();
});

afterEach(() => {
  process.argv = argv;
  if (token === undefined) delete process.env.SANITY_WRITE_TOKEN;
  else process.env.SANITY_WRITE_TOKEN = token;
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

/** Runs the script's `main` (it starts on import) and answers its exit code. */
async function runSeed(apply: boolean): Promise<number> {
  process.exitCode = undefined;
  process.argv = ["node", "seed-solver-config.ts", "seed-capture.json", ...(apply ? ["--apply"] : [])];
  await import("../seed-solver-config");
  await vi.waitFor(() => expect(process.exitCode).toBeDefined());
  return Number(process.exitCode);
}

describe("seed-solver-config — the rules document's two ids (ADR-0095)", () => {
  it("refuses when only the legacy `solverConfig` exists", async () => {
    h.docs = [legacy];
    expect(await runSeed(true)).toBe(2);
    expect(h.created).toEqual([]);
  });

  it("refuses when only `solverConfig.rules` exists", async () => {
    h.docs = [dotted];
    expect(await runSeed(true)).toBe(2);
    expect(h.created).toEqual([]);
  });

  it("refuses when both exist", async () => {
    h.docs = [legacy, dotted];
    expect(await runSeed(true)).toBe(2);
    expect(h.created).toEqual([]);
  });

  it("with neither, the dry run creates nothing and --apply creates only `solverConfig.rules`", async () => {
    expect(await runSeed(false)).toBe(0);
    expect(h.created).toEqual([]);
    vi.resetModules();
    expect(await runSeed(true)).toBe(0);
    expect(h.created.map((d) => [d._id, d._type])).toEqual([["solverConfig.rules", "solverConfig"]]);
    expect(h.queries.every((q) => q.includes(`"solverConfig.rules"`) && q.includes(`"solverConfig"`))).toBe(true);
  });
});
