// The «Integridad de datos» queue built on the server (N-SV1 D8, D8a): the MCP `get_integrity_queue`
// and the native app's `GET /api/app/v1/admin/service-integrity` both call this, so the two cannot
// drift. It is the read /admin → Servicios makes: the admin roles rows (the cards), then one service
// snapshot (the three integrity summaries), then `integrityQueueFor`.
//
// D8a — fail closed on the two reads the queue does not judge. `buildIntegrityQueue` decides whether it
// is complete from `roleTargets`, `setlistTargets` and `proposals` only, but the snapshot's canonical
// roles read and its members read feed every summary: with roles failed the summaries are built over
// nothing (a false «Sin problemas»), with members failed every seated person reads as missing (invented
// «Asignación a un miembro inexistente»). The web's roles route answers 500 for the whole domain in both
// cases, so here either one THROWS `IntegrityReadFailed` before a queue exists.

import "server-only";

import { integrityQueueFor } from "@/app/components/admin/monthPreflight";
import type { ServiceRole } from "@/app/components/admin/serviceCardModel";
import type { IntegrityQueue } from "@/app/components/admin/serviceIntegrityQueue";
import { loadServiceSnapshot, type ServiceSnapshot } from "@/app/mcp/reads/serviceSnapshot";
import { adminRolesQuery } from "@/app/utils/serviceReadQueries";
import { operationalClient } from "@/sanity/lib/operationalClient";

export interface IntegrityQueueReadDeps {
  roles: () => Promise<ServiceRole[]>;
  snapshot: () => Promise<ServiceSnapshot>;
}

export const defaultIntegrityQueueReadDeps: IntegrityQueueReadDeps = {
  roles: async () => {
    const q = adminRolesQuery();
    const rows: unknown = await operationalClient.fetch(q.query, q.params);
    if (!Array.isArray(rows)) throw new Error("roles");
    return JSON.parse(JSON.stringify(rows)) as ServiceRole[];
  },
  snapshot: loadServiceSnapshot,
};

/** A read the queue cannot be built from honestly. Carries no Sanity text. */
export class IntegrityReadFailed extends Error {
  constructor(readonly source: "roles" | "members") {
    super(`integrity_read_failed:${source}`);
  }
}

export interface IntegrityQueueRead {
  queue: IntegrityQueue;
  /** The admin roles rows the cards were built from. */
  roles: ServiceRole[];
}

/** Throws on any failed read (the roles rows, a thrown snapshot, or D8a's two snapshot sources). */
export async function readIntegrityQueue(deps: IntegrityQueueReadDeps = defaultIntegrityQueueReadDeps): Promise<IntegrityQueueRead> {
  // The roles rows first, the snapshot after (`v3MonthPlanReads.ts`'s order).
  const roles = await deps.roles();
  const snapshot = await deps.snapshot();
  const sources = snapshot.readiness.sources;
  if (sources.roles !== "ready") throw new IntegrityReadFailed("roles");
  if (sources.members !== "ready") throw new IntegrityReadFailed("members");
  const summaries = {
    roles: snapshot.readiness.roleSummary,
    setlists: snapshot.readiness.setlistSummary,
    proposals: snapshot.readiness.proposalSummary,
  };
  return { queue: integrityQueueFor({ sources, roles, summaries }), roles };
}
