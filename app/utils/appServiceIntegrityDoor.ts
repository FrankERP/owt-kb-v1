// The iPhone's «Datos de servicios» (N-SV1, spec docs/superpowers/specs/2026-12-10-native-services-extras-design.md
// D8–D11, D9a, A5, A6, A9): `GET /api/app/v1/admin/service-integrity`, everything after the route's own
// guard. One fresh admin read (content-editors refused, as the web's integrity routes), then the queue
// /admin → Servicios builds, read through `readIntegrityQueue` (shared with the MCP tool). A failed read
// of any kind is 503: never a «Todo en orden» the server did not prove.
//
// What crosses (D9): the web's Spanish labels, built here; document ids; for a dangling assignment the
// records that hold it and a COUNT — the missing members' ids never cross, the entry `key` included
// (D9a: the queue's key is `domain|kind|sorted ids`, and a dangling entry's ids are those members).
//
// Reads only. No logging beyond the shared read's fixed tags.

import "server-only";

import { createHash } from "node:crypto";

import type { AppSession } from "@/app/appAuth/requireAppSession";
import { freshAdminAccess } from "@/app/appAuth/freshAdmin";
import { appUnavailableResponse, jsonNoStore } from "@/app/appAuth/responses";
import type { ServiceRole } from "@/app/components/admin/serviceCardModel";
import {
  INTEGRITY_ACTION_COPY,
  INTEGRITY_KIND_LABEL,
  describeIntegrityReason,
  type IntegrityQueue,
  type IntegrityQueueEntry,
} from "@/app/components/admin/serviceIntegrityQueue";
import { kindOfType, serviceLabel } from "@/app/components/admin/v3Services";
import { readIntegrityQueue, type IntegrityQueueReadDeps } from "@/app/utils/integrityQueueRead";
import { compareServiceTime } from "@/app/utils/serviceTime";

export interface AppIntegrityEntry {
  key: string;
  kind: string;
  reasons: string[];
  action: string;
  blocking: boolean;
  ids: string[];
  brokenRefs: number | null;
}

export interface AppIntegrityService {
  service: { id: string; date: string; title: string };
  entries: AppIntegrityEntry[];
}

export interface AppIntegrityBody {
  clean: boolean;
  incomplete: boolean;
  summary: string;
  general: AppIntegrityEntry[];
  inServices: AppIntegrityService[];
}

/** D9a: the queue key, hashed (it can hold missing members' ids). */
export function integrityEntryKey(rawKey: string): string {
  return createHash("sha256").update(rawKey).digest("hex").slice(0, 16);
}

/** The MCP's `presentEntry`, for the phone (D9). */
export function presentAppIntegrityEntry(e: IntegrityQueueEntry): AppIntegrityEntry {
  const dangling = e.kind === "dangling_assignment";
  return {
    key: integrityEntryKey(e.key),
    kind: INTEGRITY_KIND_LABEL[e.kind],
    reasons: e.reasons.map(describeIntegrityReason),
    action: INTEGRITY_ACTION_COPY[e.action],
    blocking: e.blocking,
    ids: dangling ? [...e.relatedIds] : [...e.ids],
    brokenRefs: dangling ? e.ids.length : null,
  };
}

/** D11's words, over ALL entries (general and in services). */
export function integritySummary(total: number, incomplete: boolean): string {
  const problems = `${total} ${total === 1 ? "problema" : "problemas"}`;
  if (!incomplete) return total === 0 ? "Todo en orden" : problems;
  return total === 0 ? "No se pudo revisar todo" : `${problems} · puede haber más`;
}

function dayOf(role: ServiceRole): string {
  return typeof role.date === "string" ? role.date.slice(0, 10) : "";
}

/** The phone's body (D9–D11), from a built queue and the roles its cards came from. */
export function presentAppIntegrity(queue: IntegrityQueue, roles: readonly ServiceRole[]): AppIntegrityBody {
  const general = queue.entries.map(presentAppIntegrityEntry);
  const owned = roles
    .filter((r) => (queue.byCard[r._id]?.length ?? 0) > 0)
    .sort((a, b) => {
      const da = dayOf(a);
      const db = dayOf(b);
      if (da !== db) return da < db ? 1 : -1; // newest first (D10)
      const t = compareServiceTime(a.time, b.time);
      return t !== 0 ? t : a._id < b._id ? -1 : a._id > b._id ? 1 : 0;
    });
  const inServices: AppIntegrityService[] = owned.map((r) => {
    const kind = kindOfType(r._type);
    const date = dayOf(r);
    return {
      service: { id: r._id, date, title: kind ? serviceLabel(kind, date, r.service_name) : date },
      entries: (queue.byCard[r._id] ?? []).map(presentAppIntegrityEntry),
    };
  });
  const total = general.length + inServices.reduce((n, s) => n + s.entries.length, 0);
  return {
    clean: !queue.incomplete && total === 0,
    incomplete: queue.incomplete,
    summary: integritySummary(total, queue.incomplete),
    general,
    inServices,
  };
}

export async function readAppServiceIntegrity(
  session: AppSession,
  deps?: IntegrityQueueReadDeps,
): Promise<Response> {
  const fresh = await freshAdminAccess(session.sanityId);
  if (!fresh.ok) return fresh.response;
  let read;
  try {
    read = await readIntegrityQueue(deps);
  } catch {
    // A failed roles/members read (D8a, A9), a thrown snapshot, or the roles rows: nothing proven.
    return appUnavailableResponse();
  }
  return jsonNoStore(presentAppIntegrity(read.queue, read.roles), 200);
}
