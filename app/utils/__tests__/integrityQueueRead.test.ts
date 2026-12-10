// app/utils/__tests__/integrityQueueRead.test.ts — the integrity queue's one server read (N-SV1 D8, D8a),
// shared by the MCP `get_integrity_queue` and the native app's «Datos de servicios»: a failed snapshot
// roles or members read is a FAILED read, never a queue (the queue itself judges only three sources, so
// it would read clean over nothing, or invent a missing member for every seat).
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/sanity/env", () => ({ apiVersion: "2024-07-23", dataset: "test", projectId: "test" }));
vi.mock("@/sanity/lib/operationalClient", () => ({ operationalClient: { fetch: vi.fn() }, rawIntegrityClient: { fetch: vi.fn() } }));

import { IntegrityReadFailed, readIntegrityQueue, type IntegrityQueueReadDeps } from "../integrityQueueRead";
import { getIntegrityQueueResult } from "@/app/mcp/tools/getIntegrityQueue";

type Sources = Record<"roles" | "members" | "proposals" | "roleTargets" | "setlistTargets", "ready" | "error">;
const READY: Sources = { roles: "ready", members: "ready", proposals: "ready", roleTargets: "ready", setlistTargets: "ready" };

function deps(sources: Partial<Sources> = {}): IntegrityQueueReadDeps {
  return {
    roles: async () => [],
    snapshot: async () =>
      ({
        readiness: {
          sources: { ...READY, ...sources },
          roleSummary: { targets: [], recordIssues: [], lockIssues: [] },
          setlistSummary: { targets: [], recordIssues: [] },
          proposalSummary: { records: [], serviceRefConflicts: [], targetKeyConflicts: [], recordIssues: [], draftIds: [] },
        },
      }) as never,
  };
}

describe("readIntegrityQueue (D8a)", () => {
  it("builds the queue when every read landed", async () => {
    const { queue } = await readIntegrityQueue(deps());
    expect(queue.incomplete).toBe(false);
    expect(queue.entries).toEqual([]);
  });

  it.each(["roles", "members"] as const)("throws when the snapshot's %s read failed", async (source) => {
    await expect(readIntegrityQueue(deps({ [source]: "error" }))).rejects.toBeInstanceOf(IntegrityReadFailed);
  });

  it("keeps a failed judged source as an incomplete queue (E5), not a throw", async () => {
    const { queue } = await readIntegrityQueue(deps({ proposals: "error" }));
    expect(queue.incomplete).toBe(true);
  });

  it("throws when the roles rows read throws", async () => {
    const d = deps();
    await expect(readIntegrityQueue({ ...d, roles: async () => Promise.reject(new Error("x")) })).rejects.toThrow();
  });
});

describe("get_integrity_queue uses the shared read", () => {
  it("answers the tool's failure, never «sin problemas», when the members read failed", async () => {
    const r = await getIntegrityQueueResult({}, deps({ members: "error" }));
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r)).not.toContain("Sin problemas");
  });

  it("answers the queue when every read landed", async () => {
    const r = await getIntegrityQueueResult({}, deps());
    expect(r.isError).toBeFalsy();
    expect(JSON.stringify(r.structuredContent)).toContain("Sin problemas de integridad");
  });
});
